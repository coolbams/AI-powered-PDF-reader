from .filenames import ensure_pdf_filename, strip_pdf_suffix
from .inference_client import embed_texts
from .supabase_service import get_supabase_client

UPSERT_BATCH_SIZE = 100
DELETE_BATCH_SIZE = 25
EXISTING_IDS_PAGE_SIZE = 1000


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
    """Generates embeddings via the inference service and stores them in Supabase pgvector."""
    try:
        if not chunks:
            return

        stem = strip_pdf_suffix(filename)
        document_filename = ensure_pdf_filename(filename)

        texts = [chunk["text"] for chunk in chunks]
        ids = generate_ids(chunks, stem, user_id=user_id)
        embeddings = embed_texts(texts, mode="document")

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
        for batch_ids in _iter_batches(obsolete_ids, DELETE_BATCH_SIZE):
            client.table("document_chunks").delete().eq("user_id", user_id).in_("id", batch_ids).execute()

    except Exception as e:
        print(f"Error during embedding: {e}")
        raise
