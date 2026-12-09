from pathlib import Path
from fastapi import HTTPException


def reject_path_traversal(filename: str) -> None:
    """Raises 400 if filename contains path traversal or directory separator characters."""
    if ".." in filename or "/" in filename or "\\" in filename:
        raise HTTPException(
            status_code=400,
            detail="Invalid filename: path traversal characters are not permitted.",
        )


def strip_pdf_suffix(filename: str) -> str:
    """Returns the basename without trailing case-insensitive .pdf extension(s)."""
    safe = Path(filename).name
    while safe.lower().endswith(".pdf"):
        safe = safe[:-4]
    return safe


def ensure_pdf_filename(filename: str) -> str:
    """Returns the basename normalized with a lowercase .pdf extension."""
    return f"{strip_pdf_suffix(filename)}.pdf"
