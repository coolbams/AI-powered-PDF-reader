# shortcut: single-process in-memory store (resets on restart); move to a Supabase table if scaling to multiple backend workers

import threading
import time
from collections.abc import Callable

from fastapi import HTTPException

UPLOAD_COOLDOWN_SECONDS = 3 * 60
UPLOAD_MAX_COUNT = 3
UPLOAD_TIMEOUT_SECONDS = 3 * 60 * 60
CHAT_MAX_QUESTIONS = 20
CHAT_WINDOW_SECONDS = 60 * 60


def _format_wait(seconds: int) -> str:
    """Formats a wait duration in seconds into a concise human-readable string."""
    seconds = max(1, int(seconds))
    hours, rem = divmod(seconds, 3600)
    minutes, secs = divmod(rem, 60)
    if hours > 0:
        return f"{hours}h {minutes}m" if minutes else f"{hours}h"
    if minutes > 0:
        return f"{minutes}m {secs}s" if secs else f"{minutes}m"
    return f"{secs}s"


class UserRateLimiter:
    """Thread-safe per-user upload and chat rate limiter."""

    def __init__(self, clock: Callable[[], float] = time.monotonic):
        self._clock = clock
        self._lock = threading.Lock()
        self._uploads: dict[str, list[float]] = {}
        self._in_flight_uploads: set[str] = set()
        self._deleting_users: set[str] = set()
        self._chats: dict[str, list[float]] = {}

    def _prune_stale_uploads(self, now: float) -> None:
        for uid in list(self._uploads):
            stamps = self._uploads[uid]
            if not stamps or now - stamps[-1] >= UPLOAD_TIMEOUT_SECONDS:
                del self._uploads[uid]
            elif len(stamps) < UPLOAD_MAX_COUNT:
                fresh = [t for t in stamps if now - t < UPLOAD_TIMEOUT_SECONDS]
                if fresh:
                    self._uploads[uid] = fresh
                else:
                    del self._uploads[uid]

    def reserve_upload(self, user_id: str) -> None:
        """Checks upload cooldown/cap and marks user_id as having an upload in flight."""
        with self._lock:
            now = self._clock()
            self._prune_stale_uploads(now)

            if user_id in self._deleting_users:
                raise HTTPException(
                    status_code=409,
                    detail="Account deletion is in progress.",
                )

            if user_id in self._in_flight_uploads:
                raise HTTPException(
                    status_code=429,
                    detail="An upload is already in progress. Please wait.",
                    headers={"Retry-After": "10"},
                )

            timestamps = self._uploads.get(user_id, [])
            if len(timestamps) >= UPLOAD_MAX_COUNT:
                elapsed = now - timestamps[-1]
                if elapsed < UPLOAD_TIMEOUT_SECONDS:
                    retry_after = max(1, int(UPLOAD_TIMEOUT_SECONDS - elapsed))
                    raise HTTPException(
                        status_code=429,
                        detail=(
                            f"Upload limit reached ({UPLOAD_MAX_COUNT} PDFs). "
                            f"You can still read PDFs and ask questions. "
                            f"Try again in {_format_wait(retry_after)}."
                        ),
                        headers={"Retry-After": str(retry_after)},
                    )
                self._uploads.pop(user_id, None)
                timestamps = []

            if timestamps:
                since_last = now - timestamps[-1]
                if since_last < UPLOAD_COOLDOWN_SECONDS:
                    retry_after = max(1, int(UPLOAD_COOLDOWN_SECONDS - since_last))
                    raise HTTPException(
                        status_code=429,
                        detail=f"Please wait {_format_wait(retry_after)} before uploading another PDF.",
                        headers={"Retry-After": str(retry_after)},
                    )

            self._in_flight_uploads.add(user_id)

    def finish_upload(self, user_id: str, succeeded: bool) -> None:
        """Clears the in-flight flag and records the upload timestamp if succeeded."""
        with self._lock:
            self._in_flight_uploads.discard(user_id)
            if succeeded:
                self._uploads.setdefault(user_id, []).append(self._clock())

    def check_chat(self, user_id: str) -> None:
        """Enforces the sliding hourly chat question limit for user_id."""
        with self._lock:
            now = self._clock()
            stale = [
                uid
                for uid, stamps in self._chats.items()
                if not stamps or now - stamps[-1] >= CHAT_WINDOW_SECONDS
            ]
            for uid in stale:
                del self._chats[uid]

            timestamps = [t for t in self._chats.get(user_id, []) if now - t < CHAT_WINDOW_SECONDS]
            if len(timestamps) >= CHAT_MAX_QUESTIONS:
                self._chats[user_id] = timestamps
                retry_after = max(1, int(CHAT_WINDOW_SECONDS - (now - timestamps[0])))
                raise HTTPException(
                    status_code=429,
                    detail=f"Chat limit reached ({CHAT_MAX_QUESTIONS} questions per hour). Try again in {_format_wait(retry_after)}.",
                    headers={"Retry-After": str(retry_after)},
                )

            timestamps.append(now)
            self._chats[user_id] = timestamps

    def has_in_flight_upload(self, user_id: str) -> bool:
        """Returns True if user_id currently has an upload in flight."""
        with self._lock:
            return user_id in self._in_flight_uploads

    def reserve_account_deletion(self, user_id: str) -> None:
        """Blocks concurrent uploads/deletions while account deletion runs for user_id."""
        with self._lock:
            if user_id in self._in_flight_uploads:
                raise HTTPException(
                    status_code=409,
                    detail="Cannot delete account while an upload is in progress. Please wait and try again.",
                )
            if user_id in self._deleting_users:
                raise HTTPException(
                    status_code=409,
                    detail="Account deletion is already in progress.",
                )
            self._deleting_users.add(user_id)

    def finish_account_deletion(self, user_id: str, deleted: bool) -> None:
        """Releases the deletion lock and clears user rate-limit state when deleted."""
        with self._lock:
            self._deleting_users.discard(user_id)
            if deleted:
                self._uploads.pop(user_id, None)
                self._in_flight_uploads.discard(user_id)
                self._chats.pop(user_id, None)

    def clear_user(self, user_id: str) -> None:
        """Removes all in-memory rate-limit state for user_id."""
        with self._lock:
            self._uploads.pop(user_id, None)
            self._in_flight_uploads.discard(user_id)
            self._deleting_users.discard(user_id)
            self._chats.pop(user_id, None)

    def reset(self) -> None:
        """Clears all recorded state (used by unit tests)."""
        with self._lock:
            self._uploads.clear()
            self._in_flight_uploads.clear()
            self._deleting_users.clear()
            self._chats.clear()


rate_limiter = UserRateLimiter()
