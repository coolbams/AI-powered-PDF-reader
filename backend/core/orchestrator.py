"""
orchestrator.py
Coordinates the upload & ingestion pipeline using an ephemeral temporary directory:
  1. Stream incoming PDF to a temporary directory in bounded chunks (30 MB max).
  2. Parse pages, embed chunks, and upload only the PDF and per-page JSON extract to Supabase.
  3. Always remove the temporary directory in `finally`.
"""

import json
import logging
import shutil
import tempfile
import threading
from pathlib import Path

from fastapi import HTTPException, UploadFile

from .embeddings import embed
from .exceptions import (
    ConfigurationError,
    DocumentNotFoundError,
    EmptyCollectionError,
    UnextractableDocumentError,
)
from .filenames import ensure_pdf_filename, reject_path_traversal, strip_pdf_suffix
from .generate import stream_response
from .parser import parse_pdf
from .prompt_builder import build_prompt
from .reranker import rerank
from .retrieval import Retrieval
from .supabase_service import (
    delete_document_record,
    delete_storage_files,
    get_document_record,
    record_document,
    upload_bytes,
)

logger = logging.getLogger(__name__)
_retrieval = None
_retrieval_lock = threading.Lock()


def get_retrieval() -> Retrieval:
    """Returns the lazily-initialized Retrieval singleton."""
    global _retrieval
    if _retrieval is None:
        with _retrieval_lock:
            if _retrieval is None:
                _retrieval = Retrieval()
    return _retrieval


MAX_UPLOAD_SIZE = 30 * 1024 * 1024   # 30 MB
UPLOAD_READ_SIZE = 1 * 1024 * 1024   # 1 MB per read chunk
PDF_MAGIC_BYTES = b"%PDF-"


def validate(file: UploadFile, header: bytes | None = None) -> None:
    """Raises 400 if the filename is not a .pdf or its header lacks the %PDF- magic bytes."""
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF files are accepted")
    raw_name = Path(file.filename).name
    stem = strip_pdf_suffix(raw_name)
    if not stem.strip() or stem.strip() in {".", ".."} or ".." in raw_name:
        raise HTTPException(status_code=400, detail="Invalid PDF filename")
    reject_path_traversal(raw_name)
    if header is not None and not header.startswith(PDF_MAGIC_BYTES):
        raise HTTPException(
            status_code=400,
            detail="Invalid PDF file: file content does not start with %PDF- signature",
        )


async def save(file: UploadFile) -> tuple[Path, str, int]:
    """
    Validates extension and PDF magic bytes, then streams the PDF in bounded
    chunks into a temporary directory. Returns `(pdf_path, safe_name, size)`.
    """
    validate(file)

    header_buf = bytearray()
    size = 0
    while len(header_buf) < len(PDF_MAGIC_BYTES):
        chunk = await file.read(min(UPLOAD_READ_SIZE, MAX_UPLOAD_SIZE - size + 1))
        if not chunk:
            break
        size += len(chunk)
        if size > MAX_UPLOAD_SIZE:
            raise HTTPException(status_code=413, detail="File too large (max 30MB)")
        header_buf.extend(chunk)

    if size == 0:
        raise HTTPException(status_code=400, detail="File is empty")

    validate(file, header=bytes(header_buf[:len(PDF_MAGIC_BYTES)]))

    safe_name = ensure_pdf_filename(file.filename)
    tmp_dir = Path(tempfile.mkdtemp(prefix="bud_upload_"))
    pdf_path = tmp_dir / safe_name

    try:
        with open(pdf_path, "wb") as out:
            out.write(header_buf)
            while chunk := await file.read(min(UPLOAD_READ_SIZE, MAX_UPLOAD_SIZE - size + 1)):
                size += len(chunk)
                if size > MAX_UPLOAD_SIZE:
                    raise HTTPException(status_code=413, detail="File too large (max 30MB)")
                out.write(chunk)

        logger.info("[Orchestrator] Streamed '%s' (%d bytes) to temp file.", safe_name, size)
        return pdf_path, safe_name, size
    except BaseException:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise


def process(pdf_path: Path, filename: str, file_size: int, user_id: str) -> dict:
    """
    Parses the PDF, uploads the PDF + per-page JSON extract to Supabase Storage,
    records metadata in PostgreSQL, embeds chunks into Supabase pgvector, and
    always removes the temporary directory.
    """
    tmp_dir = pdf_path.parent
    try:
        try:
            pages_metadata, chunks_data, page_count = parse_pdf(pdf_path, filename)
        except ConfigurationError as e:
            logger.error("[Orchestrator] Parser configuration error for '%s': %s", filename, e)
            raise HTTPException(status_code=500, detail="Server configuration error.")
        except UnextractableDocumentError as e:
            logger.warning("[Orchestrator] Unextractable PDF '%s': %s", filename, e)
            raise HTTPException(status_code=422, detail="No extractable text was found in this PDF.")
        except Exception as e:
            logger.exception("[Orchestrator] LlamaParse failed for '%s': %s", filename, e)
            raise HTTPException(status_code=502, detail="Failed to parse PDF. Please retry.")

        uploaded_paths: list[str] = []
        recorded = False
        is_existing = False
        try:
            is_existing = get_document_record(filename, user_id) is not None
            stem = strip_pdf_suffix(filename)
            pdf_storage_path = f"pdfs/{user_id}/{filename}"
            extract_storage_path = f"extracts/{user_id}/{stem}.json"

            upload_bytes(pdf_storage_path, pdf_path.read_bytes(), content_type="application/pdf")
            uploaded_paths.append(pdf_storage_path)
            pages_bytes = json.dumps(pages_metadata, indent=2, ensure_ascii=False).encode("utf-8")
            upload_bytes(extract_storage_path, pages_bytes, content_type="application/json")
            uploaded_paths.append(extract_storage_path)

            record_document(
                user_id=user_id,
                filename=filename,
                file_path=pdf_storage_path,
                json_extract_path=extract_storage_path,
                file_size_bytes=file_size,
                page_count=page_count,
                status="processed",
            )
            recorded = True
            embed(chunks_data, filename, user_id)
        except Exception as e:
            logger.exception("[Orchestrator] Supabase upload/embedding failed for '%s': %s", filename, e)
            # shortcut: re-upload overwrites storage in place; skip destructive rollback on failure until versioned keys are needed
            if not is_existing:
                try:
                    if recorded:
                        delete_document_record(filename, user_id)
                    elif uploaded_paths:
                        delete_storage_files(uploaded_paths)
                except Exception as rollback_err:
                    logger.warning("[Orchestrator] Rollback cleanup failed for '%s': %s", filename, rollback_err)
            raise HTTPException(
                status_code=502,
                detail="PDF processed but could not upload to storage. Please retry.",
            )

        return {
            "filename": filename,
            "page_count": page_count,
            "status": "processed",
        }
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


def stream_query(request: str, user_id: str, doc_name: str | None = None, history: list[dict] | None = None):
    """Performs retrieval and yields SSE events: sources, token chunks, and done."""
    try:
        candidates = get_retrieval().search(request, user_id=user_id, doc_name=doc_name)
        chunks = rerank(request, candidates, top_k=4)
    except EmptyCollectionError:
        yield f"data: {json.dumps({'type': 'error', 'detail': 'No documents have been uploaded yet. Please upload a PDF first.'})}\n\n"
        return
    except DocumentNotFoundError as e:
        yield f"data: {json.dumps({'type': 'error', 'detail': str(e)})}\n\n"
        return
    except Exception as e:
        logger.exception("Retrieval failed: %s", e)
        yield f"data: {json.dumps({'type': 'error', 'detail': 'Failed to search documents. Are any PDFs embedded?'})}\n\n"
        return

    if not chunks:
        yield f"data: {json.dumps({'type': 'error', 'detail': 'No relevant content found in the documents.'})}\n\n"
        return

    sources = [{"page": p} for p in dict.fromkeys(c["metadata"]["page_number"] for c in chunks)]
    yield f"data: {json.dumps({'type': 'sources', 'sources': sources})}\n\n"

    prompt = build_prompt(request, chunks)

    try:
        for token in stream_response(prompt, history=history):
            yield f"data: {json.dumps({'type': 'token', 'token': token})}\n\n"
    except Exception as e:
        logger.exception("Streaming generation failed: %s", e)
        yield f"data: {json.dumps({'type': 'error', 'detail': 'LLM streaming failed.'})}\n\n"
        return

    yield f"data: {json.dumps({'type': 'done'})}\n\n"
