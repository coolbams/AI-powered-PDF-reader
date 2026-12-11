import unittest
from fastapi import HTTPException

from core.rate_limit import (
    CHAT_MAX_QUESTIONS,
    CHAT_WINDOW_SECONDS,
    UPLOAD_COOLDOWN_SECONDS,
    UPLOAD_MAX_COUNT,
    UPLOAD_TIMEOUT_SECONDS,
    UserRateLimiter,
)


class FakeClock:
    def __init__(self, initial: float = 1000.0):
        self.now = initial

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


class TestUserRateLimiter(unittest.TestCase):
    def test_concurrent_and_failed_uploads(self):
        clock = FakeClock()
        limiter = UserRateLimiter(clock=clock)

        limiter.reserve_upload("user-a")
        with self.assertRaises(HTTPException) as ctx:
            limiter.reserve_upload("user-a")
        self.assertEqual(ctx.exception.status_code, 429)

        # Failed upload clears in-flight without consuming quota
        limiter.finish_upload("user-a", succeeded=False)
        limiter.reserve_upload("user-a")
        limiter.finish_upload("user-a", succeeded=True)

        # Immediate second upload hits 3-minute cooldown
        with self.assertRaises(HTTPException) as ctx2:
            limiter.reserve_upload("user-a")
        self.assertEqual(ctx2.exception.status_code, 429)
        self.assertEqual(int(ctx2.exception.headers["Retry-After"]), UPLOAD_COOLDOWN_SECONDS)

    def test_upload_cap_timeout_and_reset_and_user_isolation(self):
        clock = FakeClock()
        limiter = UserRateLimiter(clock=clock)

        for i in range(UPLOAD_MAX_COUNT):
            limiter.reserve_upload("user-a")
            limiter.finish_upload("user-a", succeeded=True)
            if i < UPLOAD_MAX_COUNT - 1:
                clock.advance(UPLOAD_COOLDOWN_SECONDS)

        # 4th upload blocked for 3 hours, even after the 3-min gap
        clock.advance(UPLOAD_COOLDOWN_SECONDS)
        with self.assertRaises(HTTPException) as ctx:
            limiter.reserve_upload("user-a")
        self.assertEqual(ctx.exception.status_code, 429)
        self.assertIn("read PDFs and ask questions", ctx.exception.detail)
        self.assertEqual(
            int(ctx.exception.headers["Retry-After"]),
            UPLOAD_TIMEOUT_SECONDS - UPLOAD_COOLDOWN_SECONDS,
        )

        # Independent user is unaffected
        limiter.reserve_upload("user-b")
        limiter.finish_upload("user-b", succeeded=True)

        # After 3 hours total from the 3rd upload, user-a resets cleanly
        clock.advance(UPLOAD_TIMEOUT_SECONDS - UPLOAD_COOLDOWN_SECONDS)
        limiter.reserve_upload("user-a")
        limiter.finish_upload("user-a", succeeded=True)

    def test_chat_hourly_window_limit_and_recovery(self):
        clock = FakeClock()
        limiter = UserRateLimiter(clock=clock)

        for _ in range(CHAT_MAX_QUESTIONS):
            limiter.check_chat("user-a")

        with self.assertRaises(HTTPException) as ctx:
            limiter.check_chat("user-a")
        self.assertEqual(ctx.exception.status_code, 429)
        self.assertEqual(int(ctx.exception.headers["Retry-After"]), CHAT_WINDOW_SECONDS)

        # Other user unaffected
        limiter.check_chat("user-b")

        # Once oldest timestamp ages past 1 hour, another question is allowed
        clock.advance(CHAT_WINDOW_SECONDS)
        limiter.check_chat("user-a")

    def test_spaced_uploads_expire_old_timestamps_before_lockout(self):
        clock = FakeClock()
        limiter = UserRateLimiter(clock=clock)

        # t=0: upload 1
        limiter.reserve_upload("user-a")
        limiter.finish_upload("user-a", succeeded=True)

        # t=2.5h: upload 2
        clock.advance(2.5 * 3600)
        limiter.reserve_upload("user-a")
        limiter.finish_upload("user-a", succeeded=True)

        # t=5h: upload 3 (t=0 upload is 5h old and expires, leaving [2.5h, 5h])
        clock.advance(2.5 * 3600)
        limiter.reserve_upload("user-a")
        limiter.finish_upload("user-a", succeeded=True)

        # t=5h05m: upload 4 succeeds (only 2 prior uploads inside the 3h window)
        clock.advance(5 * 60)
        limiter.reserve_upload("user-a")
        limiter.finish_upload("user-a", succeeded=True)

        # Now 3 uploads exist inside the 3h window (2.5h, 5h, 5h05m), so a 5th locks out
        clock.advance(UPLOAD_COOLDOWN_SECONDS)
        with self.assertRaises(HTTPException) as ctx:
            limiter.reserve_upload("user-a")
        self.assertEqual(ctx.exception.status_code, 429)
        self.assertEqual(
            int(ctx.exception.headers["Retry-After"]),
            UPLOAD_TIMEOUT_SECONDS - UPLOAD_COOLDOWN_SECONDS,
        )

    def test_has_in_flight_upload_and_clear_user_isolated(self):
        clock = FakeClock()
        limiter = UserRateLimiter(clock=clock)

        self.assertFalse(limiter.has_in_flight_upload("user-a"))
        limiter.reserve_upload("user-a")
        self.assertTrue(limiter.has_in_flight_upload("user-a"))

        limiter.reserve_upload("user-b")
        limiter.finish_upload("user-b", succeeded=True)
        limiter.check_chat("user-a")
        limiter.check_chat("user-b")

        limiter.clear_user("user-a")
        self.assertFalse(limiter.has_in_flight_upload("user-a"))
        # user-a can immediately reserve upload again (no cooldown/in-flight leftover)
        limiter.reserve_upload("user-a")
        limiter.finish_upload("user-a", succeeded=True)

        # user-b's cooldown remains intact
        with self.assertRaises(HTTPException) as ctx:
            limiter.reserve_upload("user-b")
        self.assertEqual(ctx.exception.status_code, 429)

    def test_account_deletion_blocks_uploads_and_concurrent_deletions(self):
        clock = FakeClock()
        limiter = UserRateLimiter(clock=clock)

        limiter.reserve_upload("user-a")
        with self.assertRaises(HTTPException) as ctx_in_flight:
            limiter.reserve_account_deletion("user-a")
        self.assertEqual(ctx_in_flight.exception.status_code, 409)
        limiter.finish_upload("user-a", succeeded=True)

        limiter.check_chat("user-a")
        limiter.reserve_account_deletion("user-a")

        with self.assertRaises(HTTPException) as ctx_upload:
            limiter.reserve_upload("user-a")
        self.assertEqual(ctx_upload.exception.status_code, 409)

        with self.assertRaises(HTTPException) as ctx_dup_del:
            limiter.reserve_account_deletion("user-a")
        self.assertEqual(ctx_dup_del.exception.status_code, 409)

        # Failed deletion releases the lock while keeping prior upload/chat quotas
        limiter.finish_account_deletion("user-a", deleted=False)
        with self.assertRaises(HTTPException) as ctx_cooldown:
            limiter.reserve_upload("user-a")
        self.assertEqual(ctx_cooldown.exception.status_code, 429)

        # Successful deletion clears both lock and quotas
        limiter.reserve_account_deletion("user-a")
        limiter.finish_account_deletion("user-a", deleted=True)
        limiter.reserve_upload("user-a")
        limiter.finish_upload("user-a", succeeded=True)


if __name__ == "__main__":
    unittest.main()
