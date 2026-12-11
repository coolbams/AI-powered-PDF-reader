# Bud Backend Codebase Guide

Welcome to the backend codebase for **Bud** — an AI-powered PDF reader and Retrieval-Augmented Generation (RAG) assistant.

This guide explains the backend architecture, external service boundaries, module-by-module responsibilities, database/storage layout, and test coverage.

---

## 1. High-Level Architecture

The backend is a **FastAPI** application (`app.py`) organized around modular pipeline stages inside `core/`. Rather than storing files on local disk or running heavy ML weights in-process, all persistent state lives in **Supabase** (Auth, PostgreSQL + `pgvector`, and private Storage) and all model inference runs remotely via **LlamaCloud**, **Cloudflare Workers AI**, and **Groq**.

### Core Request Pipelines

1. **Auth & Isolation (`auth.py`):** Every endpoint except `GET /` requires a valid Supabase Bearer JWT (`get_current_user`), scoping database queries, RPC calls, and Storage object prefixes by `user_id`.
2. **Per-User Rate Limiting (`rate_limit.py`):** An in-memory single-process `UserRateLimiter` (`429` + `Retry-After`) protects expensive endpoints: 1 concurrent upload, 3-minute cooldown between uploads, 3 PDFs per 3-hour window, and 20 chat questions per hour.
3. **Ingestion Pipeline (`POST /upload`):**
   `Upload` → `Validate (.pdf, non-empty stem, ≤30 MB, %PDF-)` → `LlamaParse (cloud Markdown)` → `Supabase Storage (pdfs/<user_id>/ & extracts/<user_id>/)` → `Supabase PostgreSQL (public.documents)` → `Split Chunks` → `Cloudflare Workers AI Embed (@cf/baai/bge-small-en-v1.5)` → `Supabase pgvector (public.document_chunks)`.
4. **RAG Chat Pipeline (`POST /ask/stream`):**
   `User Query` → `Cloudflare Workers AI Query Embed` → `Supabase pgvector RPC (public.match_chunks, top 20)` → `Cloudflare Workers AI Rerank (@cf/baai/bge-reranker-base, top 4)` → `System-Grounded Prompt Builder` → `Groq Streaming LLM` → `SSE Stream`.

```mermaid
flowchart LR
    U[User Request + Bearer JWT] --> AUTH[auth.py\nget_current_user]
    AUTH --> RL[rate_limit.py\nUserRateLimiter]
    RL --> ORCH[orchestrator.py\nOrchestrator]

    ORCH -- "/upload" --> VAL[Validate PDF]
    VAL --> PARSE[parser.py\nLlamaParse]
    PARSE --> STORE[(Supabase Storage\nprivate bucket)]
    PARSE --> CHUNK[chunker.py\nText Splitters]
    CHUNK --> EMB[embeddings.py + inference_client.py\nCloudflare BGE-Small]
    EMB --> VDB[(Supabase pgvector\ndocuments & chunks)]

    ORCH -- "/ask/stream" --> RET[retrieval.py + inference_client.py\nmatch_chunks RPC]
    VDB -. Top 20 .-> RET
    RET --> RER[reranker.py + inference_client.py\nCloudflare BGE-Reranker]
    RER -. Top 4 .-> PB[prompt_builder.py]
    PB --> GEN[generate.py\nGroq SSE Stream]
    GEN --> SSE[Client SSE Events]
```

---

## 2. Project Configuration & Database Setup

* **[`pyproject.toml`](pyproject.toml):** Managed via **`uv`** (Python 3.14+). Key dependencies: `fastapi[standard]`, `applog[fastapi]`, `python-dotenv`, `httpx`, `groq`, `langchain-text-splitters`, `llama-cloud`, and `supabase`. Embeddings and reranking run through Cloudflare Workers AI HTTP APIs rather than local PyTorch/`sentence-transformers`.
* **[`.env.example`](.env.example):** Documents required and configurable environment variables:
  * **Inference / LLM:** `LLM` (`openai/gpt-oss-20b`), `GROQ_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `LLAMA_CLOUD_API_KEY`, `LLAMA_PARSE_TIER` (`cost_effective`). (`inference_client.py` also reads optional `CLOUDFLARE_EMBED_MODEL` and `CLOUDFLARE_RERANK_MODEL` overrides.)
  * **Chunking & Runtime:** `CHUNK_SIZE` (`1200`), `CHUNK_OVERLAP` (`200`), `CORS_ORIGINS` (`http://localhost:5173`), `DEBUG` (`false`).
  * **Supabase:** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET` (`pdf-reader`).
* **[`scripts/supabase_schema.sql`](scripts/supabase_schema.sql):** Declarative schema setup for Supabase:
  * Creates private Storage bucket `pdf-reader` (`public = false`) and drops permissive public storage policies.
  * Enables the `pgvector` extension (`VECTOR(384)`).
  * Creates `public.documents` (`user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`, `UNIQUE (user_id, filename)`, `idx_documents_user_id`) and enables Row Level Security (RLS).
  * Creates `public.document_chunks` with `user_id`, composite foreign key `FOREIGN KEY (user_id, document_filename) REFERENCES public.documents(user_id, filename) ON DELETE CASCADE`, per-user lookup indexes (`idx_document_chunks_user_doc`, `idx_document_chunks_user_filename`), and RLS enabled. Drops unused `idx_document_chunks_embedding` (`IVFFlat` created on an empty table; query-time `user_id` equality filtering keeps per-user scans small).
  * Defines the `match_chunks(query_embedding VECTOR(384), filter_user_id UUID, match_count INT DEFAULT 20, filter_doc_name TEXT DEFAULT NULL)` SQL function used for user-scoped cosine similarity search (`1 - (dc.embedding <=> query_embedding)`).

---

## 3. Server Entrypoint (`app.py`)

[`app.py`](app.py) initializes `applog` logging, loads `.env` via `python-dotenv`, configures `CORSMiddleware` (`CORS_ORIGINS`, defaulting to `http://localhost:5173`, with `expose_headers=["Retry-After"]`), registers global exception handlers, and instantiates the `Orchestrator` singleton.

| Route | Auth / Limit | Responsibilities |
|---|---|---|
| `GET /` | Public | Health check returning `{"status": "ok"}`. |
| `POST /upload` | Bearer JWT + `reserve_upload` | Receives an uploaded file, runs `Orchestrator.validate` → `save` → `process` inside an ephemeral `tempfile.TemporaryDirectory`, and calls `finish_upload` in `finally`. |
| `POST /ask/stream` | Bearer JWT + `check_chat` | Streams `text/event-stream` SSE events (`sources`, `token`, `done`, `error`) from `Orchestrator.stream_query`. |
| `GET /list_files` | Bearer JWT | Lists stored PDF filenames for `user_id` via `list_document_filenames(user_id)`. |
| `GET /files/{filename}` | Bearer JWT | Rejects path traversal via `reject_path_traversal` and returns JSON `{"url": "<signed_url>"}` from `set_document(filename, user_id)` (`404` if missing). |
| `DELETE /files/{filename}` | Bearer JWT | Rejects path traversal, calls `delete_document_record(filename, user_id)` (`200` deleted, `404` missing, `502` backend error). |
| `GET /markdown/{filename}` | Bearer JWT | Rejects path traversal, downloads `extracts/{user_id}/{stem}.json` from Supabase Storage, returns parsed JSON (`404` if missing, `502` on corrupted JSON). |

---

## 4. Core Modules (`core/`)

The `core/` package splits authentication, limiting, filename hygiene, parsing, storage, inference, retrieval, and generation into focused modules:

### Request Hygiene, Auth & Rate Limiting

* **[`core/auth.py`](core/auth.py):** Implements `get_current_user` FastAPI dependency. Extracts the `Authorization: Bearer <token>` header, verifies the JWT with Supabase Auth (`get_supabase_client().auth.get_user(token)`), and raises `401` on missing/invalid tokens.
* **[`core/rate_limit.py`](core/rate_limit.py):** Defines `UserRateLimiter` and module singleton `rate_limiter` (single-process `threading.Lock` in-memory tracker) enforcing: 1 active upload, 180s upload cooldown, 3 uploads per 10,800s (3h) window, and 20 chat questions per 3,600s (1h) window, raising `429` with `Retry-After`.
* **[`core/filenames.py`](core/filenames.py):** Shared helpers `reject_path_traversal(filename)`, `strip_pdf_suffix(filename)`, and `ensure_pdf_filename(filename)`.
* **[`core/exceptions.py`](core/exceptions.py):** Defines domain exceptions (`FileNotValidError`, `FileSizeError`, `FileSaveError`) mapped to clean HTTP status codes.

### Orchestration & Inference Client

* **[`core/orchestrator.py`](core/orchestrator.py):** Central pipeline coordinator.
  * `validate()`: Enforces `.pdf` suffix and rejects empty/dot-only stems (`""`, `"."`, `".."`).
  * `save()`: Enforces `ensure_pdf_filename`, 30 MB max size, and `%PDF-` header bytes.
  * `process()`: Checks `get_document_record(filename, user_id)` so failed re-uploads do not wipe pre-existing documents; parses PDF, uploads PDF & JSON extract under `{user_id}/`, records metadata, and embeds chunks. Rolls back newly created storage/document state if parsing, DB write, or embedding fails for a fresh upload.
  * `stream_query()`: Retrieves top candidates scoped to `user_id`, reranks them, builds a grounded prompt with recent chat history (`MAX_HISTORY_TURNS = 5`), and streams SSE events.
* **[`core/inference_client.py`](core/inference_client.py):** Shared `httpx.Client` singleton (`10s` connect, `120s` read timeout) calling Cloudflare Workers AI REST endpoints (`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`):
  * `embed_texts(texts, mode="document"|"query")`: Applies the BGE query instruction prefix when `mode="query"` and batches up to `EMBED_BATCH_SIZE = 100` inputs against `@cf/baai/bge-small-en-v1.5`.
  * `rerank_texts(query, documents, top_k=5)`: Calls `@cf/baai/bge-reranker-base` and sorts `{index, score}` results descending.

### Ingestion Pipeline

* **[`core/parser.py`](core/parser.py):** Calls LlamaParse (`llama_cloud.LlamaCloud`) with configurable `LLAMA_PARSE_TIER` (default `cost_effective`). Produces page-tagged chunks (`chunks_data`) and per-page Markdown metadata (`pages_metadata`), rejects blank/image-only PDFs if either is empty, and deletes the remote LlamaCloud file in `finally`.
* **[`core/chunker.py`](core/chunker.py):** Splits parsed page text via `RecursiveCharacterTextSplitter` (`CHUNK_SIZE=1200`, `CHUNK_OVERLAP=200`) while preserving `doc_name` and `page_number`.
* **[`core/embeddings.py`](core/embeddings.py):** Generates deterministic IDs (`{user_id}_{doc_name}_page{N}_chunk{i}` via `generate_ids`), embeds chunk text via `embed_texts(..., mode="document")`, upserts vectors into `public.document_chunks`, and paginates existing chunk IDs to prune stale tail chunks on re-upload.

### Retrieval & Generation Pipeline

* **[`core/retrieval.py`](core/retrieval.py):** Embeds queries via `embed_texts([query], mode="query")[0]` (or an injected `embed_fn`), verifies user chunks exist when scoped to `doc_name`, calls Supabase `match_chunks` RPC with `filter_user_id`, and returns top 20 candidates.
* **[`core/reranker.py`](core/reranker.py):** Wraps `rerank_texts()` to score candidates against the query, attaches `rerank_score` to shallow copies, and returns the top `k` results (top 4 in chat).
* **[`core/prompt_builder.py`](core/prompt_builder.py):** Separates grounding rules and retrieved snippets into a strict `system` message while appending validated chat history turns and the raw `user` query separately to mitigate prompt injection.
* **[`core/generate.py`](core/generate.py):** Streams chat completions from the Groq Python SDK (`LLM`, default `openai/gpt-oss-20b`), translating SDK errors cleanly for SSE error handling.

### Supabase Data & Storage Access

* **[`core/supabase_service.py`](core/supabase_service.py):** Lazily initializes a singleton Supabase client (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`). Handles private Storage uploads/downloads (`pdf-reader` bucket), `record_document()`, `get_document_record()`, `list_document_filenames()`, signed URL generation (`create_signed_url`), and `delete_document_record()` (deletes the `documents` row first to cascade `document_chunks`, then removes PDF and extract storage objects).
* **[`core/doc_selector.py`](core/doc_selector.py):** `set_document(selected_file, user_id)` verifies ownership/presence in `pdfs/{user_id}/{safe_name}` (with DB `file_path` fallback) and returns `{"url": signed_url}` (`600s` TTL).

---

## 5. Test Suite (`tests/`)

The backend maintains a unit test suite built on `unittest` and `unittest.mock` so all tests run cleanly offline without external API keys or network access.

```bash
cd backend && uv run python -m unittest discover -s tests -p "test_*.py" -v
```

| Test File | Focus Area |
|---|---|
| [`test_api.py`](tests/test_api.py) | FastAPI endpoints, auth/rate-limit wiring, path traversal rejection, JSON signed URLs, SSE error statuses, and exception handlers. |
| [`test_auth.py`](tests/test_auth.py) | `get_current_user` Bearer header parsing and Supabase token verification error handling. |
| [`test_rate_limit.py`](tests/test_rate_limit.py) | Concurrency lock, upload cooldown, upload window cap, chat sliding window, and `Retry-After` responses. |
| [`test_inference_client.py`](tests/test_inference_client.py) | Cloudflare Workers AI embedding batching, BGE query prefixing, reranking normalization, and HTTP/config errors. |
| [`test_parser.py`](tests/test_parser.py) | LlamaParse response extraction, blank/empty PDF rejection, and remote file cleanup in `finally`. |
| [`test_embeddings.py`](tests/test_embeddings.py) | Deterministic per-user chunk IDs, paginated stale-chunk pruning, and Cloudflare embedding batch upserts. |
| [`test_retrieval.py`](tests/test_retrieval.py) | Query embedding forwarding, `filter_user_id` scoping on `match_chunks`, and `doc_name` short-circuiting. |
| [`test_supabase.py`](tests/test_supabase.py) | `supabase_service.py` DB record CRUD, storage operations, and delete ordering/error propagation. |
| [`test_doc_selector.py`](tests/test_doc_selector.py) | Private PDF signed-URL lookup (`{"url": ...}`), path traversal guards, and DB fallback behavior. |
| [`test_rag_pipeline.py`](tests/test_rag_pipeline.py) | End-to-end mocked `Orchestrator` validation, re-upload rollback protection, retrieval/reranking flow, and `PromptBuilder` injection guards. |
