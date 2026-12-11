import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
import httpx
from fastapi import HTTPException
from supabase_auth.errors import AuthApiError, AuthInvalidJwtError, AuthRetryableError

from core.auth import get_current_user, get_verified_current_user
from core.exceptions import ConfigurationError


class TestAuth(unittest.TestCase):
    def test_missing_or_malformed_header_raises_401(self):
        for fn in (get_current_user, get_verified_current_user):
            for header in (None, "", "Token abc", "Bearer ", "Bearer   "):
                with self.assertRaises(HTTPException) as ctx:
                    fn(header)
                self.assertEqual(ctx.exception.status_code, 401)

    @patch("core.auth.get_supabase_client")
    def test_invalid_or_expired_claims_raises_401(self, mock_get_client):
        mock_client = MagicMock()
        mock_get_client.return_value = mock_client

        for bad_err in (AuthInvalidJwtError("Invalid JWT signature"), RuntimeError("JWT expired")):
            mock_client.auth.get_claims.side_effect = bad_err
            with self.assertRaises(HTTPException) as ctx:
                get_current_user("Bearer bad-jwt")
            self.assertEqual(ctx.exception.status_code, 401)

        mock_client.auth.get_claims.side_effect = None
        for bad_res in (
            None,
            {"claims": {}},
            {"claims": {"sub": "user-uuid-123", "role": "anon"}},
        ):
            mock_client.auth.get_claims.return_value = bad_res
            with self.assertRaises(HTTPException) as ctx2:
                get_current_user("Bearer invalid-claims-jwt")
            self.assertEqual(ctx2.exception.status_code, 401)

    @patch("core.auth.get_supabase_client")
    def test_valid_claims_returns_user_id_without_remote_get_user(self, mock_get_client):
        mock_client = MagicMock()
        mock_client.auth.get_claims.return_value = {
            "claims": {"sub": "user-uuid-123", "role": "authenticated"}
        }
        mock_get_client.return_value = mock_client

        user_id = get_current_user("Bearer valid-jwt")
        self.assertEqual(user_id, "user-uuid-123")
        mock_client.auth.get_claims.assert_called_once_with(jwt="valid-jwt")
        mock_client.auth.get_user.assert_not_called()

    @patch("core.auth.get_supabase_client", side_effect=ConfigurationError("Supabase not configured"))
    def test_missing_config_raises_500(self, mock_get_client):
        for fn in (get_current_user, get_verified_current_user):
            with self.assertRaises(HTTPException) as ctx:
                fn("Bearer valid-jwt")
            self.assertEqual(ctx.exception.status_code, 500)

    @patch("core.auth.get_supabase_client")
    def test_auth_outage_raises_503_while_auth_rejection_raises_401(self, mock_get_client):
        mock_client = MagicMock()
        mock_get_client.return_value = mock_client

        for err in (
            AuthRetryableError("upstream timeout", 504),
            httpx.ConnectError("connection refused"),
            AuthApiError("rate limit exceeded", 429, None),
            AuthApiError("internal auth failure", 500, None),
        ):
            mock_client.auth.get_claims.side_effect = err
            with self.assertRaises(HTTPException) as ctx:
                get_current_user("Bearer valid-jwt")
            self.assertEqual(ctx.exception.status_code, 503)

            mock_client.auth.get_user.side_effect = err
            with self.assertRaises(HTTPException) as ctx_v:
                get_verified_current_user("Bearer valid-jwt")
            self.assertEqual(ctx_v.exception.status_code, 503)

        mock_client.auth.get_claims.side_effect = AuthApiError("invalid jwt", 401, None)
        with self.assertRaises(HTTPException) as ctx_401:
            get_current_user("Bearer bad-jwt")
        self.assertEqual(ctx_401.exception.status_code, 401)

        mock_client.auth.get_user.side_effect = AuthApiError("invalid jwt", 401, None)
        with self.assertRaises(HTTPException) as ctx_v401:
            get_verified_current_user("Bearer bad-jwt")
        self.assertEqual(ctx_v401.exception.status_code, 401)

    @patch("core.auth.get_supabase_client")
    def test_verified_current_user_calls_get_user_and_rejects_missing_user(self, mock_get_client):
        mock_client = MagicMock()
        mock_client.auth.get_user.return_value = SimpleNamespace(
            user=SimpleNamespace(id="user-uuid-123")
        )
        mock_get_client.return_value = mock_client

        user_id = get_verified_current_user("Bearer valid-jwt")
        self.assertEqual(user_id, "user-uuid-123")
        mock_client.auth.get_user.assert_called_once_with("valid-jwt")

        mock_client.auth.get_user.return_value = SimpleNamespace(user=None)
        with self.assertRaises(HTTPException) as ctx:
            get_verified_current_user("Bearer missing-user-jwt")
        self.assertEqual(ctx.exception.status_code, 401)


if __name__ == "__main__":
    unittest.main()
