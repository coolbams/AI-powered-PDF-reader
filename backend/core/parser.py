"""
parser.py
Parses PDFs using LlamaParse via the unified `llama_cloud` SDK (`expand=["markdown"]`),
returning per-page JSON metadata and LangChain-compatible chunk dicts in memory.
"""

import logging
import os
import threading
from pathlib import Path

from dotenv import load_dotenv
from llama_cloud import LlamaCloud

from .chunker import chunk_pages
from .exceptions import ConfigurationError, UnextractableDocumentError
from .filenames import strip_pdf_suffix

load_dotenv()

logger = logging.getLogger(__name__)

DEFAULT_LLAMA_PARSE_TIER = "cost_effective"
DEFAULT_LLAMA_PARSE_VERSION = "latest"

_llama_client = None
_llama_client_lock = threading.Lock()


def get_llama_client() -> LlamaCloud:
    """Returns the lazily-initialized LlamaCloud singleton using LLAMA_CLOUD_API_KEY."""
    global _llama_client
    if _llama_client is None:
        with _llama_client_lock:
            if _llama_client is None:
                api_key = os.getenv("LLAMA_CLOUD_API_KEY")
                if not api_key or "your-llama-cloud" in api_key:
                    raise ConfigurationError(
                        "LLAMA_CLOUD_API_KEY is not configured. Please set it in your .env file."
                    )
                _llama_client = LlamaCloud(api_key=api_key)
    return _llama_client


def parse_pdf(pdf_path: Path, filename: str) -> tuple[list[dict], list[dict], int]:
    """
    Uploads `pdf_path` to LlamaCloud, parses per-page Markdown with LlamaParse,
    deletes the remote file in `finally`, chunks each page in memory, and returns
    `(pages_metadata, chunks_data, page_count)`.
    """
    stem = strip_pdf_suffix(filename)
    tier = os.getenv("LLAMA_PARSE_TIER") or DEFAULT_LLAMA_PARSE_TIER
    version = os.getenv("LLAMA_PARSE_VERSION") or DEFAULT_LLAMA_PARSE_VERSION

    client = get_llama_client()
    logger.info("[Parser] Uploading '%s' to LlamaCloud (tier=%s, version=%s)...", filename, tier, version)
    file_obj = client.files.create(file=pdf_path, purpose="parse")

    try:
        result = client.parsing.parse(
            file_id=file_obj.id,
            tier=tier,
            version=version,
            expand=["markdown"],
        )
    finally:
        try:
            client.files.delete(file_obj.id)
        except Exception as cleanup_err:
            logger.warning("[Parser] Failed to delete LlamaCloud file '%s': %s", file_obj.id, cleanup_err)

    raw_pages = result.markdown.pages if (result.markdown and result.markdown.pages) else []

    pages_metadata = []
    chunker_pages = []
    for page in raw_pages:
        if not getattr(page, "success", True):
            logger.warning(
                "[Parser] Skipping failed page %s in '%s': %s",
                getattr(page, "page_number", "?"),
                filename,
                getattr(page, "error", "unknown error"),
            )
            continue

        page_num = page.page_number
        markdown_text = page.markdown or ""
        pages_metadata.append({"page_number": page_num, "text": markdown_text})
        chunker_pages.append({"metadata": {"page_number": page_num}, "text": markdown_text})

    if not pages_metadata:
        raise UnextractableDocumentError(f"LlamaParse returned no parseable pages for '{filename}'.")

    page_count = len(pages_metadata)
    logger.info("[Parser] Parsed %d pages from '%s' via LlamaParse", page_count, filename)

    chunks_results = chunk_pages(chunker_pages, stem)
    chunks_data = [
        {"text": c.page_content, "metadata": c.metadata}
        for c in chunks_results
    ]
    if not chunks_data:
        raise UnextractableDocumentError(f"No extractable text found in '{filename}'.")

    return pages_metadata, chunks_data, page_count
