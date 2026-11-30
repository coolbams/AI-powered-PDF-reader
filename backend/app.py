import asyncio
import json
import logging
import os
from pathlib import Path
from typing import Literal

from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, field_validator
from applog import setup_logging
from applog.middleware import RequestLoggingMiddleware

try:
    from core import orchestrator
    from core.doc_selector import set_document
    from core.supabase_service import (
        delete_document_record,
        download_bytes,
        list_document_filenames,
    )
except ImportError:
    from backend.core import orchestrator
    from backend.core.doc_selector import set_document
    from backend.core.supabase_service import (
        delete_document_record,
        download_bytes,
        list_document_filenames,
    )

load_dotenv()
setup_logging(level="INFO", log_dir="logs")
logger = logging.getLogger(__name__)

BASE_DIR = Path(__file__).resolve().parent


class HistoryMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class AskRequest(BaseModel):
    query: str
    doc_name: str | None = None
    history: list[HistoryMessage] | None = None

    @field_validator("query")
    @classmethod
    def query_must_not_be_blank(cls, v: str) -> str:
        if not v or not v.strip():
            raise ValueError("Query must not be empty.")
        return v


debug_mode = os.getenv("DEBUG", "false").strip().lower() in {"1", "true", "yes", "on"}
app = FastAPI(debug=debug_mode, title="Bud's Rag Server")

origins_env = os.getenv("CORS_ORIGINS", "*")
allowed_origins = [o.strip() for o in origins_env.split(",") if o.strip()]

app.add_middleware(RequestLoggingMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials="*" not in allowed_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
def home():
    """Returns a simple health-check string to confirm the server is running."""
    return " Bud's Backend is 200 "


@app.post("/upload")
async def upload(file: UploadFile = File(...)):
    """Streams the uploaded PDF to a temp directory, parses/embeds it, and uploads to Supabase."""
    pdf_path, filename, file_size = await orchestrator.save(file)
    return await asyncio.to_thread(orchestrator.process, pdf_path, filename, file_size)


@app.post("/ask/stream")
async def query_stream(body: AskRequest):
    """Streams LLM tokens and sources back to the client using Server-Sent Events."""
    history = [msg.model_dump() for msg in body.history] if body.history is not None else None
    return StreamingResponse(
        orchestrator.stream_query(body.query, body.doc_name, history),
        media_type="text/event-stream",
    )


@app.get("/list_files")
def get_uploaded_files():
    """Returns a JSON list of all PDF filenames from Supabase PostgreSQL."""
    try:
        file_list = list_document_filenames()
        return {"files": file_list}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/files/{filename}")
def get_selected_doc(filename: str):
    """Fetches and streams the named PDF from Supabase Storage."""
    return set_document(filename)



@app.delete("/files/{filename}")
def delete_selected_doc(filename: str):
    """Deletes a document, its storage assets, and its cascaded pgvector chunks."""
    if ".." in filename or "/" in filename or "\\" in filename:
        raise HTTPException(
            status_code=400,
            detail="Invalid filename: path traversal characters are not permitted.",
        )

    if not delete_document_record(filename):
        raise HTTPException(status_code=404, detail=f"File '{filename}' not found.")

    return {"filename": filename, "status": "deleted"}



@app.get("/markdown/{filename}")
def get_extracted_markdown(filename: str):
    """Returns the parsed per-page markdown list from Supabase Storage."""
    if ".." in filename or "/" in filename or "\\" in filename:
        raise HTTPException(status_code=400, detail="Invalid filename: path traversal characters are not permitted.")

    safe_name = Path(filename).name
    if safe_name.lower().endswith(".pdf"):
        safe_name = Path(safe_name).stem

    raw_json = download_bytes(f"extracts/{safe_name}.json")
    if raw_json:
        try:
            pages = json.loads(raw_json.decode("utf-8"))
            return {"filename": safe_name, "pages": pages}
        except Exception:
            pass

    raise HTTPException(status_code=404, detail=f"Markdown extract for '{filename}' not found.")
