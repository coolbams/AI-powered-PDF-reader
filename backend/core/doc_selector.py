from pathlib import Path
from fastapi import HTTPException
from fastapi.responses import RedirectResponse
import logging

from .supabase_service import create_signed_url, get_document_record

log = logging.getLogger(__name__)


def set_document(selected_file: str) -> RedirectResponse:
    """Validates the requested PDF, guards against path traversal, and redirects to a signed Supabase URL."""

    # Guard against directory traversal attempts
    if ".." in selected_file or "/" in selected_file or "\\" in selected_file:
        raise HTTPException(
            status_code=400,
            detail="Invalid filename: path traversal characters are not permitted.",
        )

    safe_name = Path(selected_file).name
    if not safe_name.lower().endswith(".pdf"):
        safe_name = f"{safe_name}.pdf"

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
