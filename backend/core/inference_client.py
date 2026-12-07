import os
import threading
from typing import Literal

import httpx
from dotenv import load_dotenv

from .exceptions import ConfigurationError

load_dotenv()

DEFAULT_EMBED_MODEL = "@cf/baai/bge-small-en-v1.5"
DEFAULT_RERANK_MODEL = "@cf/baai/bge-reranker-base"
BGE_QUERY_PREFIX = "Represent this sentence for searching relevant passages: "
EMBED_BATCH_SIZE = 100

_http_client: httpx.Client | None = None
_http_client_lock = threading.Lock()


def get_http_client() -> httpx.Client:
    """Returns a shared httpx.Client singleton with connection pooling."""
    global _http_client
    if _http_client is None:
        with _http_client_lock:
            if _http_client is None:
                _http_client = httpx.Client(
                    timeout=httpx.Timeout(connect=10.0, read=120.0, write=30.0, pool=10.0)
                )
    return _http_client


def _get_cloudflare_config() -> tuple[str, str, str, str]:
    account_id = (os.getenv("CLOUDFLARE_ACCOUNT_ID") or "").strip()
    if not account_id or "your-cloudflare" in account_id:
        raise ConfigurationError(
            "CLOUDFLARE_ACCOUNT_ID is not configured. Please set it in your .env file."
        )
    api_token = (os.getenv("CLOUDFLARE_API_TOKEN") or "").strip()
    if not api_token or "your-cloudflare" in api_token:
        raise ConfigurationError(
            "CLOUDFLARE_API_TOKEN is not configured. Please set it in your .env file."
        )

    embed_model = (os.getenv("CLOUDFLARE_EMBED_MODEL") or DEFAULT_EMBED_MODEL).strip()
    rerank_model = (os.getenv("CLOUDFLARE_RERANK_MODEL") or DEFAULT_RERANK_MODEL).strip()
    base_url = f"https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run"
    return base_url, api_token, embed_model, rerank_model


def _raise_if_unsuccessful(payload: dict, action: str) -> None:
    if payload.get("success") is False:
        errors = payload.get("errors") or []
        raise RuntimeError(f"Cloudflare Workers AI {action} failed: {errors}")


def embed_texts(
    texts: list[str],
    mode: Literal["document", "query"] = "document",
) -> list[list[float]]:
    """Calls Cloudflare Workers AI to generate 384-dim embeddings in bounded batches."""
    if not texts:
        return []

    base_url, api_token, embed_model, _ = _get_cloudflare_config()
    headers = {"Authorization": f"Bearer {api_token}"}
    client = get_http_client()

    inputs = (
        [f"{BGE_QUERY_PREFIX}{t}" for t in texts]
        if mode == "query" and "bge-" in embed_model.lower()
        else list(texts)
    )

    all_vectors: list[list[float]] = []
    for start in range(0, len(inputs), EMBED_BATCH_SIZE):
        batch = inputs[start : start + EMBED_BATCH_SIZE]
        res = client.post(
            f"{base_url}/{embed_model}",
            json={"text": batch},
            headers=headers,
        )
        res.raise_for_status()
        payload = res.json()
        _raise_if_unsuccessful(payload, "embedding")
        vectors = payload.get("result", {}).get("data", [])
        if len(vectors) != len(batch):
            raise RuntimeError(
                f"Cloudflare Workers AI returned {len(vectors)} embeddings for {len(batch)} texts."
            )
        all_vectors.extend(vectors)

    return all_vectors


def rerank_texts(query: str, documents: list[str], top_k: int = 5) -> list[dict]:
    """Calls Cloudflare Workers AI reranker and returns top_k {index, score} items sorted descending."""
    if not documents:
        return []

    base_url, api_token, _, rerank_model = _get_cloudflare_config()
    headers = {"Authorization": f"Bearer {api_token}"}
    res = get_http_client().post(
        f"{base_url}/{rerank_model}",
        json={
            "query": query,
            "contexts": [{"text": doc} for doc in documents],
            "top_k": top_k,
        },
        headers=headers,
    )
    res.raise_for_status()
    payload = res.json()
    _raise_if_unsuccessful(payload, "reranking")
    raw_results = payload.get("result", {}).get("response", [])

    mapped = [
        {"index": int(item["id"]), "score": float(item["score"])}
        for item in raw_results
        if "id" in item and "score" in item
    ]
    mapped.sort(key=lambda item: item["score"], reverse=True)
    return mapped[:top_k]
