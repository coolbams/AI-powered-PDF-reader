from .inference_client import rerank_texts


def rerank(query: str, chunks: list[dict], top_k: int = 5) -> list[dict]:
    """Reranks chunks via the inference service and returns top_k sorted descending."""
    if not chunks:
        return []

    ranked = rerank_texts(query, [chunk["text"] for chunk in chunks], top_k=top_k)
    results = []
    for item in ranked:
        idx = item.get("index")
        if isinstance(idx, int) and 0 <= idx < len(chunks):
            chunk = dict(chunks[idx])
            chunk["rerank_score"] = float(item["score"])
            results.append(chunk)
    return results[:top_k]
