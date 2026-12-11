import os
import logging
import threading
from pathlib import Path
from dotenv import load_dotenv

from .exceptions import ConfigurationError
from .filenames import ensure_pdf_filename, strip_pdf_suffix

load_dotenv()

logger = logging.getLogger(__name__)

SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY") or os.getenv("SUPABASE_KEY")
SUPABASE_BUCKET = os.getenv("SUPABASE_STORAGE_BUCKET") or "pdf-reader"

_supabase_client = None
_supabase_client_lock = threading.Lock()
_STORAGE_REMOVE_BATCH_SIZE = 100
_STORAGE_LIST_PAGE_SIZE = 100


def is_supabase_enabled() -> bool:
    """Returns True if Supabase URL and Key are set and not placeholder values."""
    if not SUPABASE_URL or not SUPABASE_KEY:
        return False
    if "your-project-ref" in SUPABASE_URL or "your-supabase" in SUPABASE_KEY:
        return False
    return True


def require_supabase():
    """Validates that Supabase credentials are configured, raising ConfigurationError otherwise."""
    if not is_supabase_enabled():
        raise ConfigurationError(
            "Supabase is required as the primary storage engine. "
            "Please configure SUPABASE_URL and SUPABASE_KEY in your .env file."
        )


def get_supabase_client():
    """Initializes and returns the singleton Supabase client. Raises ConfigurationError if unconfigured."""
    global _supabase_client
    require_supabase()

    if _supabase_client is None:
        with _supabase_client_lock:
            if _supabase_client is None:
                try:
                    from supabase import create_client
                    _supabase_client = create_client(SUPABASE_URL, SUPABASE_KEY)
                    logger.info("Connected to Supabase client successfully.")
                except Exception as e:
                    logger.exception("Failed to initialize Supabase client: %s", e)
                    raise

    return _supabase_client


def upload_bytes(
    storage_path: str,
    data: bytes | Path,
    content_type: str = "application/octet-stream",
    bucket_name: str | None = None,
) -> str:
    """Uploads bytes or a local file Path to Supabase Storage at the specified path (upsert enabled)."""
    client = get_supabase_client()
    bucket = bucket_name or SUPABASE_BUCKET
    normalized_path = storage_path.lstrip("/")

    client.storage.from_(bucket).upload(
        path=normalized_path,
        file=data,
        file_options={"content-type": content_type, "upsert": "true"},
    )
    logger.info("Uploaded %s to Supabase bucket '%s'", normalized_path, bucket)
    return normalized_path


def _is_storage_not_found(err: Exception) -> bool:
    """Returns True when a Supabase Storage exception represents a missing object (404)."""
    status = str(getattr(err, "status", "") or getattr(err, "status_code", ""))
    if status == "404":
        return True
    text = str(err).lower()
    return "not found" in text or "not_found" in text or "nosuchkey" in text or "404" in text


def download_bytes(storage_path: str, bucket_name: str | None = None) -> bytes | None:
    """Downloads file bytes from Supabase Storage. Returns None if not found."""
    client = get_supabase_client()
    bucket = bucket_name or SUPABASE_BUCKET
    try:
        normalized_path = storage_path.lstrip("/")
        return client.storage.from_(bucket).download(normalized_path)
    except Exception as e:
        logger.warning("Failed to download %s from Supabase Storage: %s", storage_path, e)
        if _is_storage_not_found(e):
            return None
        raise


def delete_storage_files(storage_paths: list[str], bucket_name: str | None = None) -> bool:
    """Deletes files from Supabase Storage in batches."""
    client = get_supabase_client()
    paths = list(dict.fromkeys(p.lstrip("/") for p in storage_paths if p and p.lstrip("/")))
    if not paths:
        return False

    bucket = bucket_name or SUPABASE_BUCKET
    try:
        storage_bucket = client.storage.from_(bucket)
        for i in range(0, len(paths), _STORAGE_REMOVE_BATCH_SIZE):
            storage_bucket.remove(paths[i:i + _STORAGE_REMOVE_BATCH_SIZE])
        return True
    except Exception as e:
        logger.warning("Failed to delete files %s from Supabase Storage: %s", paths, e)
        return False


def list_storage_prefix(prefix: str, bucket_name: str | None = None) -> list[str]:
    """Lists all file object paths under a Supabase Storage prefix using pagination."""
    client = get_supabase_client()
    bucket = bucket_name or SUPABASE_BUCKET
    normalized_prefix = prefix.strip("/")
    storage_bucket = client.storage.from_(bucket)
    paths: list[str] = []
    offset = 0

    while True:
        try:
            entries = storage_bucket.list(
                normalized_prefix,
                {"limit": _STORAGE_LIST_PAGE_SIZE, "offset": offset},
            )
        except Exception as e:
            if _is_storage_not_found(e):
                return paths
            logger.warning("Failed to list Supabase Storage prefix '%s': %s", normalized_prefix, e)
            raise

        if not entries or not isinstance(entries, list):
            break

        for entry in entries:
            if not isinstance(entry, dict):
                continue
            name = entry.get("name")
            if not name or entry.get("id") is None:
                continue
            paths.append(f"{normalized_prefix}/{name}" if normalized_prefix else name)

        if len(entries) < _STORAGE_LIST_PAGE_SIZE:
            break
        offset += len(entries)

    return paths


def create_signed_url(
    storage_path: str,
    expires_in: int = 3600,
    bucket_name: str | None = None,
) -> str | None:
    """Creates a short-lived signed URL for a Supabase Storage object. Returns None if not found."""
    client = get_supabase_client()
    bucket = bucket_name or SUPABASE_BUCKET
    try:
        normalized_path = storage_path.lstrip("/")
        res = client.storage.from_(bucket).create_signed_url(normalized_path, expires_in)
        if isinstance(res, dict):
            return res.get("signedURL") or res.get("signedUrl")
        return None
    except Exception as e:
        logger.warning("Failed to create signed URL for %s in Supabase Storage: %s", storage_path, e)
        if _is_storage_not_found(e):
            return None
        raise


def record_document(
    user_id: str,
    filename: str,
    file_path: str,
    json_extract_path: str | None = None,
    file_size_bytes: int = 0,
    page_count: int = 0,
    status: str = "processed",
) -> dict:
    """Upserts document metadata into the Supabase 'documents' table."""
    client = get_supabase_client()
    payload = {
        "user_id": user_id,
        "filename": filename,
        "title": strip_pdf_suffix(filename),
        "file_path": file_path.lstrip("/"),
        "json_extract_path": json_extract_path.lstrip("/") if json_extract_path else None,
        "file_size_bytes": file_size_bytes,
        "page_count": page_count,
        "status": status,
    }

    res = client.table("documents").upsert(payload, on_conflict="user_id,filename").execute()
    return res.data[0] if (res.data and len(res.data) > 0) else payload


def get_document_record(filename: str, user_id: str) -> dict | None:
    """Fetches document metadata from the 'documents' table for a given user."""
    client = get_supabase_client()
    try:
        safe_name = Path(filename).name
        stem_name = strip_pdf_suffix(safe_name)
        pdf_name = ensure_pdf_filename(safe_name)
        candidates = list(dict.fromkeys([safe_name, stem_name, pdf_name]))

        res = (
            client.table("documents")
            .select("*")
            .eq("user_id", user_id)
            .in_("filename", candidates)
            .limit(1)
            .execute()
        )
        if res.data and len(res.data) > 0:
            return res.data[0]
        return None
    except Exception as e:
        logger.warning("Failed to fetch document record for '%s': %s", filename, e)
        raise


def list_document_filenames(user_id: str) -> list[str]:
    """Retrieves list of document filenames from the 'documents' table for a given user."""
    client = get_supabase_client()
    try:
        res = (
            client.table("documents")
            .select("filename")
            .eq("user_id", user_id)
            .order("created_at", desc=True)
            .execute()
        )
        if res.data:
            return [strip_pdf_suffix(item["filename"]) for item in res.data if "filename" in item]
        return []
    except Exception as e:
        logger.warning("Failed to list documents from Supabase: %s", e)
        raise


def delete_document_record(filename: str, user_id: str) -> bool:
    """Deletes document row from Supabase database (cascading chunks) and associated bucket assets."""
    client = get_supabase_client()
    try:
        doc = get_document_record(filename, user_id)
        if not doc:
            return False

        target_filename = doc.get("filename") or filename
        storage_paths = [
            doc.get("file_path"),
            doc.get("json_extract_path"),
        ]
        valid_paths = [p for p in storage_paths if p]
        if valid_paths and not delete_storage_files(valid_paths):
            logger.error(
                "Failed to remove storage files %s for '%s' (user %s); keeping DB record for retry",
                valid_paths,
                target_filename,
                user_id,
            )
            raise RuntimeError(f"Failed to delete storage assets for '{target_filename}'.")

        client.table("documents").delete().eq("user_id", user_id).eq("filename", target_filename).execute()

        return True
    except Exception as e:
        logger.warning("Failed to delete document '%s' from Supabase: %s", filename, e)
        raise


def delete_user_account(user_id: str) -> None:
    """Deletes all Supabase Storage objects for user_id and hard-deletes the auth user."""
    client = get_supabase_client()
    res = (
        client.table("documents")
        .select("file_path, json_extract_path")
        .eq("user_id", user_id)
        .execute()
    )
    collected: list[str] = []
    for row in res.data or []:
        if row.get("file_path"):
            collected.append(row["file_path"])
        if row.get("json_extract_path"):
            collected.append(row["json_extract_path"])

    collected.extend(list_storage_prefix(f"pdfs/{user_id}"))
    collected.extend(list_storage_prefix(f"extracts/{user_id}"))

    all_paths = list(dict.fromkeys(p.lstrip("/") for p in collected if p and p.lstrip("/")))
    if all_paths and not delete_storage_files(all_paths):
        raise RuntimeError(f"Failed to delete storage assets for user '{user_id}'.")

    client.auth.admin.delete_user(user_id, should_soft_delete=False)
    logger.info("Deleted user account '%s' and %d storage objects.", user_id, len(all_paths))
