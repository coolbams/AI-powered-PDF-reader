import os
import threading
from pathlib import Path
from dotenv import load_dotenv
from sentence_transformers import SentenceTransformer

from .filenames import ensure_pdf_filename, strip_pdf_suffix
from .supabase_service import get_supabase_client

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent.parent

EMBEDDINGS_MODEL_PATH = BASE_DIR / "Embedding_Model"
EMBEDDINGS_MODEL_PATH.mkdir(parents=True, exist_ok=True)

DEFAULT_EMBEDDING_MODEL = "BAAI/bge-small-en-v1.5"
UPSERT_BATCH_SIZE = 100
EXISTING_IDS_PAGE_SIZE = 1000

_embed_model = None
_embed_model_lock = threading.Lock()


def get_configured_embedding_model_name() -> str:
    """Returns the configured embedding model name from the environment."""
    return os.getenv("EMBEDDING_MODEL") or DEFAULT_EMBEDDING_MODEL


def get_embed_model() -> "EmbeddingModel":
    """Returns the cached EmbeddingModel instance, instantiating it on first call."""
    global _embed_model
    if _embed_model is None:
        with _embed_model_lock:
            if _embed_model is None:
                _embed_model = EmbeddingModel()
    return _embed_model


class EmbeddingModel:
    """Wraps a SentenceTransformer model to embed documents and queries with model-specific prefixes."""

    def __init__(self, model_name=None, cache_folder=str(EMBEDDINGS_MODEL_PATH)):
        """Loads the SentenceTransformer model from the local cache folder."""
        resolved_model = model_name or get_configured_embedding_model_name()
        self.model_name = resolved_model
        self.model = SentenceTransformer(
            resolved_model,
            local_files_only=False,
            trust_remote_code=False,
            cache_folder=cache_folder,
        )

    def _prefixes(self) -> tuple[str, str]:
        lowered = self.model_name.lower()
        if "bge-" in lowered:
            return "", "Represent this sentence for searching relevant passages: "
        return "", ""

    def embed_documents(self, texts):
        """Encodes document chunks into normalized vector embeddings."""
        doc_prefix, _ = self._prefixes()
        inputs = [f"{doc_prefix}{t}" for t in texts] if doc_prefix else list(texts)
        return self.model.encode(
            inputs,
            show_progress_bar=True,
            normalize_embeddings=True,
        ).tolist()

    def embed_query(self, query):
        """Encodes a search query into a normalized vector embedding."""
        _, query_prefix = self._prefixes()
        prefixed = f"{query_prefix}{query}" if query_prefix else query
        return self.model.encode([prefixed], normalize_embeddings=True).tolist()[0]


def generate_ids(chunks, doc_name, user_id: str | None = None):
    """Creates a unique string ID for each chunk scoped to user, document, page, and chunk index."""
    prefix = f"{user_id}_" if user_id else ""
    ids = []
    for i, chunk in enumerate(chunks):
        page_number = chunk["metadata"]["page_number"]
        chunk_id = f"{prefix}{doc_name}_page{page_number}_chunk{i}"
        ids.append(chunk_id)
    return ids


def _iter_batches(items: list, batch_size: int):
    """Yields fixed-size slices from a list."""
    for start in range(0, len(items), batch_size):
        yield items[start:start + batch_size]


def _fetch_existing_chunk_ids(client, doc_name: str, user_id: str) -> set[str]:
    """Fetches all existing chunk IDs for a user's document across PostgREST 1,000-row pages."""
    existing_ids: set[str] = set()
    offset = 0
    while True:
        res = (
            client.table("document_chunks")
            .select("id")
            .eq("user_id", user_id)
            .eq("doc_name", doc_name)
            .order("id")
            .range(offset, offset + EXISTING_IDS_PAGE_SIZE - 1)
            .execute()
        )
        batch = res.data or []
        for row in batch:
            if "id" in row:
                existing_ids.add(row["id"])
        if len(batch) < EXISTING_IDS_PAGE_SIZE:
            break
        offset += EXISTING_IDS_PAGE_SIZE
    return existing_ids


def embed(chunks: list[dict], filename: str, user_id: str) -> None:
    """Generates embeddings for chunks and stores them in Supabase pgvector for user_id."""
    try:
        if not chunks:
            return

        stem = strip_pdf_suffix(filename)
        document_filename = ensure_pdf_filename(filename)

        embeder = get_embed_model()
        texts = [chunk["text"] for chunk in chunks]
        ids = generate_ids(chunks, stem, user_id=user_id)
        embeddings = embeder.embed_documents(texts)

        client = get_supabase_client()
        existing_ids = _fetch_existing_chunk_ids(client, stem, user_id)

        rows = [
            {
                "id": chunk_id,
                "user_id": user_id,
                "document_filename": document_filename,
                "doc_name": stem,
                "page_number": chunk["metadata"]["page_number"],
                "chunk_index": idx,
                "content": chunk["text"],
                "embedding": embedding,
            }
            for idx, (chunk_id, chunk, embedding) in enumerate(zip(ids, chunks, embeddings))
        ]

        for batch in _iter_batches(rows, UPSERT_BATCH_SIZE):
            client.table("document_chunks").upsert(batch, on_conflict="id").execute()

        obsolete_ids = list(existing_ids - set(ids))
        for batch_ids in _iter_batches(obsolete_ids, UPSERT_BATCH_SIZE):
            client.table("document_chunks").delete().eq("user_id", user_id).in_("id", batch_ids).execute()

    except Exception as e:
        print(f"Error during embedding: {e}")
        raise
