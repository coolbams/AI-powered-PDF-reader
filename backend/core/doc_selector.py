from fastapi import HTTPException
import logging

from .filenames import ensure_pdf_filename, reject_path_traversal
from .supabase_service import create_signed_url, get_document_record

log = logging.getLogger(__name__)


def set_document(selected_file: str, user_id: str) -> dict:
    """Validates the requested PDF for user_id and returns a short-lived signed Supabase URL."""

    reject_path_traversal(selected_file)
    safe_name = ensure_pdf_filename(selected_file)

    expected_path = f"pdfs/{user_id}/{safe_name}"
    try:
        signed_url = create_signed_url(expected_path)

        if not signed_url:
            doc = get_document_record(selected_file, user_id)
            if doc and doc.get("file_path") and doc["file_path"] != expected_path:
                signed_url = create_signed_url(doc["file_path"])
    except Exception:
        log.exception("Failed to load document '%s' from storage for user %s", selected_file, user_id)
        raise HTTPException(status_code=502, detail="Failed to load document from storage.")

    if not signed_url:
        log.warning('File "%s" not found in Supabase Storage for user %s', selected_file, user_id)
        raise HTTPException(
            status_code=404, detail=f"File '{selected_file}' not found."
        )

    return {"url": signed_url}
