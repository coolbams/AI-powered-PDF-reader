from fastapi import HTTPException
from fastapi.responses import RedirectResponse
import logging

from .filenames import ensure_pdf_filename, reject_path_traversal
from .supabase_service import create_signed_url, get_document_record

log = logging.getLogger(__name__)


def set_document(selected_file: str) -> RedirectResponse:
    """Validates the requested PDF, guards against path traversal, and redirects to a signed Supabase URL."""

    reject_path_traversal(selected_file)
    safe_name = ensure_pdf_filename(selected_file)

    expected_path = f"pdfs/{safe_name}"
    signed_url = create_signed_url(expected_path)

    if not signed_url:
        try:
            doc = get_document_record(selected_file)
        except Exception:
            doc = None
        if doc and doc.get("file_path") and doc["file_path"] != expected_path:
            signed_url = create_signed_url(doc["file_path"])

    if not signed_url:
        log.warning('File "%s" not found in Supabase Storage', selected_file)
        raise HTTPException(
            status_code=404, detail=f"File '{selected_file}' not found."
        )

    return RedirectResponse(url=signed_url, status_code=307)
