import logging

import httpx
from fastapi import Header, HTTPException
from supabase_auth.errors import AuthApiError, AuthRetryableError

from .exceptions import ConfigurationError
from .supabase_service import get_supabase_client

logger = logging.getLogger(__name__)


def get_current_user(authorization: str | None = Header(default=None)) -> str:
    """Validates a Supabase Bearer JWT and returns the authenticated user's UUID."""
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing or invalid Authorization header.")

    token = authorization.removeprefix("Bearer ").strip()
    if not token:
        raise HTTPException(status_code=401, detail="Missing access token.")

    try:
        res = get_supabase_client().auth.get_user(token)
    except ConfigurationError as e:
        logger.error("Auth configuration error: %s", e)
        raise HTTPException(status_code=500, detail="Authentication service is not configured.")
    except (AuthRetryableError, httpx.HTTPError, ConnectionError, TimeoutError, OSError) as e:
        logger.warning("Auth service unavailable: %s", e)
        raise HTTPException(status_code=503, detail="Authentication service temporarily unavailable. Please try again.")
    except AuthApiError as e:
        logger.warning("Auth API error: %s", e)
        if getattr(e, "status", 0) >= 500:
            raise HTTPException(status_code=503, detail="Authentication service temporarily unavailable. Please try again.")
        raise HTTPException(status_code=401, detail="Invalid or expired session. Please sign in again.")
    except Exception as e:
        logger.warning("Auth token verification failed: %s", e)
        raise HTTPException(status_code=401, detail="Invalid or expired session. Please sign in again.")

    user = getattr(res, "user", None)
    user_id = getattr(user, "id", None)
    if not user_id:
        raise HTTPException(status_code=401, detail="Invalid or expired session. Please sign in again.")

    return str(user_id)
