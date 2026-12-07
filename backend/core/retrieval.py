from collections.abc import Callable

from .exceptions import DocumentNotFoundError, EmptyCollectionError
from .filenames import strip_pdf_suffix
from .inference_client import embed_texts
from .supabase_service import get_supabase_client


class Retrieval:
    """Connects to Supabase pgvector and performs semantic search over embedded PDF chunks."""

    def __init__(self, embed_fn: Callable[[str], list[float]] | None = None):
        """Stores an optional query embedding callable for testing; defaults to remote inference."""
        self._embed_fn = embed_fn

    def search(self, query: str, user_id: str, top_k: int = 20, doc_name: str | None = None) -> list[dict]:
        """Embeds the query and returns the top-k most relevant chunks from Supabase pgvector for user_id.
        If doc_name is provided, filters results to that document only."""
        client = get_supabase_client()
        normalized_doc = strip_pdf_suffix(doc_name) if doc_name else None

        if normalized_doc:
            doc_check = (
                client.table("document_chunks")
                .select("id")
                .eq("user_id", user_id)
                .eq("doc_name", normalized_doc)
                .limit(1)
                .execute()
            )
            if not doc_check.data:
                any_check = (
                    client.table("document_chunks")
                    .select("id")
                    .eq("user_id", user_id)
                    .limit(1)
                    .execute()
                )
                if not any_check.data:
                    raise EmptyCollectionError("No documents have been uploaded yet.")
                raise DocumentNotFoundError(f"Document '{doc_name}' not found in the collection.")
        else:
            any_check = (
                client.table("document_chunks")
                .select("id")
                .eq("user_id", user_id)
                .limit(1)
                .execute()
            )
            if not any_check.data:
                raise EmptyCollectionError("No documents have been uploaded yet.")

        query_embedding = (
            self._embed_fn(query)
            if self._embed_fn is not None
            else embed_texts([query], mode="query")[0]
        )
        res = client.rpc(
            "match_chunks",
            {
                "query_embedding": query_embedding,
                "filter_user_id": user_id,
                "match_count": top_k,
                "filter_doc_name": normalized_doc,
            },
        ).execute()

        chunks = []
        for row in res.data or []:
            chunks.append({
                "text": row["content"],
                "metadata": {
                    "page_number": row["page_number"],
                    "doc_name": row["doc_name"],
                },
                "id": row["id"],
                "distance": 1.0 - float(row.get("similarity", 0.0)),
            })

        return chunks
