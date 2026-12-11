import asyncio
import json
import logging
import os
import shutil
from typing import Literal

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, field_validator
from applog import setup_logging
from applog.middleware import RequestLoggingMiddleware

try:
    from core import orchestrator
    from core.auth import get_current_user, get_verified_current_user
    from core.doc_selector import set_document
    from core.exceptions import ConfigurationError
    from core.filenames import reject_path_traversal, strip_pdf_suffix
    from core.rate_limit import rate_limiter
    from core.supabase_service import (
        delete_document_record,
        delete_user_account,
        download_bytes,
        list_document_filenames,
    )
except ImportError:
    from backend.core import orchestrator
    from backend.core.auth import get_current_user, get_verified_current_user
    from backend.core.doc_selector import set_document
    from backend.core.exceptions import ConfigurationError
    from backend.core.filenames import reject_path_traversal, strip_pdf_suffix
    from backend.core.rate_limit import rate_limiter
    from backend.core.supabase_service import (
        delete_document_record,
        delete_user_account,
        download_bytes,
        list_document_filenames,
    )

load_dotenv()
setup_logging(level="INFO", log_dir="logs")
logger = logging.getLogger(__name__)


MAX_QUERY_LENGTH = 4000
MAX_DOC_NAME_LENGTH = 255
MAX_HISTORY_MESSAGES = 40
MAX_HISTORY_CONTENT_LENGTH = 20000


class HistoryMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=MAX_HISTORY_CONTENT_LENGTH)


class AskRequest(BaseModel):
    query: str = Field(max_length=MAX_QUERY_LENGTH)
    doc_name: str | None = Field(default=None, max_length=MAX_DOC_NAME_LENGTH)
    history: list[HistoryMessage] | None = Field(default=None, max_length=MAX_HISTORY_MESSAGES)

    @field_validator("query")
    @classmethod
    def query_must_not_be_blank(cls, v: str) -> str:
        if not v or not v.strip():
            raise ValueError("Query must not be empty.")
        return v


debug_mode = os.getenv("DEBUG", "false").strip().lower() in {"1", "true", "yes", "on"}
app = FastAPI(debug=debug_mode, title="Bud's Rag Server")

origins_env = os.getenv("CORS_ORIGINS") or "http://localhost:5173"
allowed_origins = [o.strip() for o in origins_env.split(",") if o.strip()]

app.add_middleware(RequestLoggingMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials="*" not in allowed_origins,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Retry-After"],
)


@app.get("/")
def home():
    """Returns a simple health-check string to confirm the server is running."""
    return " Bud's Backend is 200 "


@app.post("/upload")
async def upload(file: UploadFile = File(...), user_id: str = Depends(get_current_user)):
    """Streams the uploaded PDF to a temp directory, parses/embeds it, and uploads to Supabase."""
    rate_limiter.reserve_upload(user_id)
    pdf_path = None
    thread_started = False

    def _run_process(path, fname, fsize):
        succeeded = False
        try:
            result = orchestrator.process(path, fname, fsize, user_id)
            succeeded = True
            return result
        finally:
            rate_limiter.finish_upload(user_id, succeeded=succeeded)

    try:
        pdf_path, filename, file_size = await orchestrator.save(file)
        loop = asyncio.get_running_loop()
        fut = loop.run_in_executor(None, _run_process, pdf_path, filename, file_size)
        fut.add_done_callback(lambda f: f.exception() if not f.cancelled() else None)
        thread_started = True
        return await asyncio.shield(fut)
    except BaseException:
        if not thread_started:
            if pdf_path is not None:
                shutil.rmtree(pdf_path.parent, ignore_errors=True)
            rate_limiter.finish_upload(user_id, succeeded=False)
        raise


@app.post("/ask/stream")
async def query_stream(body: AskRequest, user_id: str = Depends(get_current_user)):
    """Streams LLM tokens and sources back to the client using Server-Sent Events."""
    rate_limiter.check_chat(user_id)
    history = [msg.model_dump() for msg in body.history] if body.history is not None else None
    return StreamingResponse(
        orchestrator.stream_query(body.query, user_id, body.doc_name, history),
        media_type="text/event-stream",
    )


@app.get("/list_files")
def get_uploaded_files(user_id: str = Depends(get_current_user)):
    """Returns a JSON list of all PDF filenames for the authenticated user."""
    try:
        file_list = list_document_filenames(user_id)
        return {"files": file_list}
    except Exception:
        logger.exception("Failed to list documents for user '%s'", user_id)
        raise HTTPException(status_code=500, detail="Failed to load documents.")


@app.get("/files/{filename}")
def get_selected_doc(filename: str, user_id: str = Depends(get_current_user)):
    """Returns a short-lived signed Supabase Storage URL for the named PDF."""
    return set_document(filename, user_id)


@app.delete("/files/{filename}")
def delete_selected_doc(filename: str, user_id: str = Depends(get_current_user)):
    """Deletes a document, its storage assets, and its cascaded pgvector chunks."""
    reject_path_traversal(filename)

    try:
        deleted = delete_document_record(filename, user_id)
    except Exception:
        logger.exception("Failed to delete document '%s'", filename)
        raise HTTPException(status_code=502, detail="Failed to delete document from storage.")

    if not deleted:
        raise HTTPException(status_code=404, detail=f"File '{filename}' not found.")

    return {"filename": filename, "status": "deleted"}


@app.get("/markdown/{filename}")
def get_extracted_markdown(filename: str, user_id: str = Depends(get_current_user)):
    """Returns the parsed per-page markdown list from Supabase Storage."""
    reject_path_traversal(filename)
    safe_name = strip_pdf_suffix(filename)

    try:
        raw_json = download_bytes(f"extracts/{user_id}/{safe_name}.json")
    except Exception:
        logger.exception("Failed to download markdown extract for '%s'", filename)
        raise HTTPException(status_code=502, detail="Failed to load markdown from storage.")

    if raw_json:
        try:
            pages = json.loads(raw_json.decode("utf-8"))
            return {"filename": safe_name, "pages": pages}
        except Exception:
            logger.exception("Corrupted markdown extract for '%s'", filename)
            raise HTTPException(status_code=502, detail=f"Corrupted markdown extract for '{filename}'.")

    raise HTTPException(status_code=404, detail=f"Markdown extract for '{filename}' not found.")


@app.delete("/account")
def delete_account(user_id: str = Depends(get_verified_current_user)):
    """Deletes the authenticated user's storage assets, cascaded DB rows, and auth account."""
    rate_limiter.reserve_account_deletion(user_id)
    deleted = False
    try:
        delete_user_account(user_id)
        deleted = True
        return {"status": "deleted"}
    except ConfigurationError:
        logger.exception("Auth/storage service not configured while deleting account '%s'", user_id)
        raise HTTPException(status_code=500, detail="Account deletion service is not configured.")
    except Exception:
        logger.exception("Failed to delete account for user '%s'", user_id)
        raise HTTPException(status_code=502, detail="Failed to delete account. Please try again.")
    finally:
        rate_limiter.finish_account_deletion(user_id, deleted=deleted)
