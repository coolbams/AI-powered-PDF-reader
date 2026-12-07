import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from fastapi import HTTPException

from core.auth import get_current_user


class TestAuth(unittest.TestCase):
    def test_missing_or_malformed_header_raises_401(self):
        for header in (None, "", "Token abc", "Bearer ", "Bearer   "):
            with self.assertRaises(HTTPException) as ctx:
                get_current_user(header)
            self.assertEqual(ctx.exception.status_code, 401)

    @patch("core.auth.get_supabase_client")
    def test_invalid_or_expired_token_raises_401(self, mock_get_client):
        mock_client = MagicMock()
        mock_client.auth.get_user.side_effect = RuntimeError("JWT expired")
        mock_get_client.return_value = mock_client

        with self.assertRaises(HTTPException) as ctx:
            get_current_user("Bearer bad-jwt")
        self.assertEqual(ctx.exception.status_code, 401)

        mock_client.auth.get_user.side_effect = None
        mock_client.auth.get_user.return_value = SimpleNamespace(user=None)
        with self.assertRaises(HTTPException) as ctx2:
            get_current_user("Bearer missing-user-jwt")
        self.assertEqual(ctx2.exception.status_code, 401)

    @patch("core.auth.get_supabase_client")
    def test_valid_token_returns_user_id(self, mock_get_client):
        mock_client = MagicMock()
        mock_client.auth.get_user.return_value = SimpleNamespace(
            user=SimpleNamespace(id="user-uuid-123")
        )
        mock_get_client.return_value = mock_client

        user_id = get_current_user("Bearer valid-jwt")
        self.assertEqual(user_id, "user-uuid-123")
        mock_client.auth.get_user.assert_called_once_with("valid-jwt")


if __name__ == "__main__":
    unittest.main()
