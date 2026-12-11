import logging

import httpx
from fastapi import Header, HTTPException
from supabase_auth.errors import AuthApiError, AuthRetryableError

from .exceptions import ConfigurationError
from .supabase_service import get_supabase_client

logger = logging.getLogger(__name__)


def _extract_bearer_token(authorization: str | None) -> str:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing or invalid Authorization header.")

    token = authorization.removeprefix("Bearer ").strip()
    if not token:
        raise HTTPException(status_code=401, detail="Missing access token.")
    return token


def _call_supabase_auth(fn):
    try:
        return fn()
    except ConfigurationError as e:
        logger.error("Auth configuration error: %s", e)
        raise HTTPException(status_code=500, detail="Authentication service is not configured.")
    except (AuthRetryableError, httpx.HTTPError, ConnectionError, TimeoutError, OSError) as e:
        logger.warning("Auth service unavailable: %s", e)
        raise HTTPException(status_code=503, detail="Authentication service temporarily unavailable. Please try again.")
    except AuthApiError as e:
        logger.warning("Auth API error: %s", e)
        status = getattr(e, "status", 0)
        if status == 429 or status >= 500:
            raise HTTPException(status_code=503, detail="Authentication service temporarily unavailable. Please try again.")
        raise HTTPException(status_code=401, detail="Invalid or expired session. Please sign in again.")
    except Exception as e:
        logger.warning("Auth token verification failed: %s", e)
        raise HTTPException(status_code=401, detail="Invalid or expired session. Please sign in again.")


def get_current_user(authorization: str | None = Header(default=None)) -> str:
    """Validates a Supabase Bearer JWT via cached JWKS claims and returns the user's UUID."""
    token = _extract_bearer_token(authorization)
    res = _call_supabase_auth(lambda: get_supabase_client().auth.get_claims(jwt=token))

    claims = res.get("claims") if isinstance(res, dict) else getattr(res, "claims", None)
    if not isinstance(claims, dict):
        raise HTTPException(status_code=401, detail="Invalid or expired session. Please sign in again.")

    role = claims.get("role")
    if role is not None and role != "authenticated":
        raise HTTPException(status_code=401, detail="Invalid or expired session. Please sign in again.")

    user_id = claims.get("sub")
    if not user_id:
        raise HTTPException(status_code=401, detail="Invalid or expired session. Please sign in again.")

    return str(user_id)


def get_verified_current_user(authorization: str | None = Header(default=None)) -> str:
    """Validates a Supabase Bearer JWT live against Supabase Auth (used for sensitive actions)."""
    token = _extract_bearer_token(authorization)
    res = _call_supabase_auth(lambda: get_supabase_client().auth.get_user(token))

    user = getattr(res, "user", None)
    user_id = getattr(user, "id", None)
    if not user_id:
        raise HTTPException(status_code=401, detail="Invalid or expired session. Please sign in again.")

    return str(user_id)
