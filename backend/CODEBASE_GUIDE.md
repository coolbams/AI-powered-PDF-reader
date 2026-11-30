# Backend Codebase Guide

This guide documents the **Bud** FastAPI + RAG backend inside `backend/`: what every file does, how it works internally, and how the pieces connect across ingestion, vector search, streaming chat, and storage.

---

## 1. Architecture & Data Flows

### Ingestion Pipeline (`POST /upload`)

```mermaid
flowchart LR
    U[Browser Upload] -->|Multipart PDF| APP["app.py: /upload"]
    APP --> SAVE["orchestrator.save() (validate %PDF- & <= 30 MB -> temp dir)"]
    SAVE --> PROC["orchestrator.process()"]
    PROC --> PARSE["parser.parse_pdf() (LlamaCloud upload -> poll -> Markdown)"]
    PARSE --> CHUNK["chunker.chunk_pages() (1200 chars / 200 overlap)"]
    PROC --> UP1["supabase_service.upload_bytes() (pdfs/<name>.pdf & extracts/<stem>.json)"]
    PROC --> REC["supabase_service.record_document() (public.documents)"]
    PROC --> EMB["embeddings.embed() (BAAI/bge-small-en-v1.5 -> public.document_chunks)"]
    EMB -.->|"On error"| RB["Rollback DB row / storage objects"]
    PROC -->|"finally"| TMP["Delete temp dir"]
```

### Query & Streaming Pipeline (`POST /ask/stream`)

```mermaid
flowchart LR
    Q["Browser Query + History"] --> VAL["app.py: AskRequest / HistoryMessage"]
    VAL --> SQ["orchestrator.stream_query()"]
    SQ --> RET["retrieval.Retrieval.search() (embed query -> match_chunks RPC top 20)"]
    RET --> RR["reranker.rerank() (CrossEncoder top 4)"]
    RR --> SRC["Deduplicate pages -> SSE: sources"]
    RR --> PB["prompt_builder.build_prompt() (<context> + <question>)"]
    PB --> GEN["generate.stream_response() (SYSTEM_PROMPT + trimmed history -> Groq)"]
    GEN --> SSE["SSE: token ... token -> done"]
```

### Document View, Markdown, Listing & Delete

- **`GET /list_files`**: Calls `supabase_service.list_document_filenames()` to return document display names from `public.documents`.
- **`GET /files/{filename}`**: Calls `doc_selector.set_document()`, returning a `307 RedirectResponse` to a short-lived Supabase Storage signed URL so the browser fetches PDFs directly with HTTP Range support.
- **`GET /markdown/{filename}`**: Downloads `extracts/<stem>.json` from Supabase Storage via `download_bytes()` and returns `{"filename", "pages"}`.
- **`DELETE /files/{filename}`**: Calls `supabase_service.delete_document_record()`, removing Storage objects (`pdfs/...`, `extracts/...`) and deleting the `public.documents` row (cascading to `public.document_chunks`).

---

## 2. Project & Database Configuration Files

### [`pyproject.toml`](pyproject.toml) & [`uv.lock`](uv.lock)
- **What it does:** Declares Python package metadata (`bud`), minimum Python version (`>=3.14`), runtime dependencies (`fastapi[standard]`, `llama-cloud`, `langchain-text-splitters`, `sentence-transformers`, `supabase`, `groq`, `dotenv`, `applog[fastapi]` from Git tag `v0.1.0`), and the `uv_build` backend.
- **How it connects:** `uv sync` installs the exact locked versions from `uv.lock` locally and in GitHub Actions CI.

### [`src/bud/__init__.py`](src/bud/__init__.py)
- **What it does:** Minimal package marker matching the `[build-system]` (`uv_build`) source layout expectation (`bud`).
- **How it connects:** Required by `uv sync` / `uv build` when packaging the backend project; the runtime server entry point remains [`app.py`](app.py).

### [`.env.example`](.env.example) & [`.gitignore`](.gitignore)
- **What they do:** `.env.example` documents all required and optional environment variables (`LLM`, `EMBEDDING_MODEL`, `CHUNK_SIZE`, `CHUNK_OVERLAP`, `DEBUG`, `CORS_ORIGINS`, `GROQ_API_KEY`, `LLAMA_CLOUD_API_KEY`, `LLAMA_PARSE_TIER`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`). `.gitignore` keeps secrets (`.env*`), `.venv/`, `logs/`, `Embedding_Model/`, and old local artifacts untracked.

### [`scripts/supabase_schema.sql`](scripts/supabase_schema.sql)
- **What it does:** Idempotent SQL script run in the Supabase SQL Editor to provision storage and tables:
  1. `public.documents`: Metadata catalog (`filename` unique, `title`, `file_path`, `json_extract_path`, `file_size_bytes`, `page_count`, `status`, timestamps).
  2. `pdf-reader` Supabase Storage bucket and storage policies.
  3. `vector` (`pgvector`) extension and `public.document_chunks`: Stores chunk IDs, `document_filename` (`REFERENCES public.documents(filename) ON DELETE CASCADE`), `doc_name`, `page_number`, `chunk_index`, `content`, and `embedding VECTOR(384)` with B-tree indexes and an HNSW cosine similarity index (`vector_cosine_ops`).
  4. `public.match_chunks(query_embedding, match_count, filter_doc_name)`: PostgreSQL RPC performing cosine similarity search optionally filtered by `doc_name` or `document_filename`.

---

## 3. Application Entry Point

### [`app.py`](app.py)
- **What it does:** Bootstraps FastAPI, logging (`applog`), CORS, request validation, and all HTTP routes.
- **How it works:**
  - Calls `load_dotenv()` and `setup_logging(level="INFO", log_dir="logs")`.
  - Configures `DEBUG` (default `false`) and `CORSMiddleware` from `CORS_ORIGINS` (default `"*"`, disabling `allow_credentials` when wildcard `"*"` is active).
  - Validates `POST /ask/stream` payloads with `HistoryMessage` (`role: Literal["user", "assistant"]`, `content: str`) and `AskRequest` (rejects blank `query` via `@field_validator`).
  - Routes:
    - `GET /` → health-check string.
    - `POST /upload` → `await orchestrator.save(file)` then runs synchronous `orchestrator.process(...)` off the event loop via `asyncio.to_thread`.
    - `POST /ask/stream` → returns `StreamingResponse(..., media_type="text/event-stream")` wrapping `orchestrator.stream_query`.
    - `GET /list_files` → returns `{"files": list_document_filenames()}`.
    - `GET /files/{filename}` → delegates to `doc_selector.set_document(filename)`.
    - `DELETE /files/{filename}` → guards against path traversal (`..`, `/`, `\`) and calls `delete_document_record(filename)` (404 if absent).
    - `GET /markdown/{filename}` → guards traversal, strips `.pdf`, downloads `extracts/<stem>.json`, parses JSON, and returns `{"filename", "pages"}` (404 if missing).
- **How it connects:** Single HTTP boundary called by the React frontend (`frontend/src/config.js`).

---

## 4. Core Package (`core/`)

### [`core/__init__.py`](core/__init__.py) & [`__init__.py`](__init__.py)
- Package markers making `backend/` and `backend/core/` importable modules (`uvicorn app:app` or `python -m unittest`).

### [`core/orchestrator.py`](core/orchestrator.py)
- **What it does:** Coordinates the end-to-end upload/ingestion pipeline (`validate`, `save`, `process`) and the streaming RAG query pipeline (`stream_query`).
- **How it works:**
  - `validate()` / `save()`: Enforces `.pdf` filename extension, non-empty content, `%PDF-` magic-byte header, and `MAX_UPLOAD_SIZE = 30 MB` while reading in `1 MB` chunks into an ephemeral `tempfile.mkdtemp(prefix="bud_upload_")` directory. Normalizes `.PDF` extensions to lowercase `.pdf`. Cleans up the temp dir immediately on validation/read failure.
  - `process()`: Runs `parse_pdf()`, uploads `pdfs/<filename>` and `extracts/<stem>.json` to Supabase Storage, calls `record_document()`, and runs `embed()`. If anything fails after `upload_bytes` or `record_document`, rolls back via `delete_document_record()` or `delete_storage_files()` and raises HTTP `502` (`500` on missing `LLAMA_CLOUD_API_KEY`). Always deletes `tmp_dir` in `finally`.
  - `stream_query()`: Calls `get_retrieval().search(...)` and `rerank(..., top_k=4)`, maps empty-collection/missing-doc errors into SSE `error` events, emits deduplicated ordered `sources` (`[{"page": p}, ...]`), builds the prompt, and streams tokens from `stream_response()` followed by `{"type": "done"}`.
- **How it connects:** Central glue module invoked directly by `app.py` and tested in `test_api.py` and `test_rag_pipeline.py`.

### [`core/parser.py`](core/parser.py)
- **What it does:** Converts uploaded PDFs into per-page Markdown metadata and chunked passage dicts using LlamaParse (`llama_cloud.LlamaCloud`).
- **How it works:**
  - `get_llama_client()`: Lazily creates a `LlamaCloud` singleton from `LLAMA_CLOUD_API_KEY` (raising `ConfigurationError` if unset or placeholder).
  - `parse_pdf(pdf_path, filename)`: Reads `LLAMA_PARSE_TIER` (default `"cost_effective"`) and `LLAMA_PARSE_VERSION` (default `"latest"`), uploads `pdf_path` via `client.files.create(file=pdf_path, purpose="parse")`, runs `client.parsing.parse(..., expand=["markdown"])`, and always deletes the remote file in `finally` (`client.files.delete(file_obj.id)`).
  - Skips pages where `page.success` is `False` (logs a warning), raises `RuntimeError` if zero valid pages remain, passes surviving pages to `chunk_pages(chunker_pages, stem)`, and returns `(pages_metadata, chunks_data, page_count)`.
- **How it connects:** Called by `orchestrator.process()`; feeds `extracts/<stem>.json` (used by `/markdown/{filename}`) and `chunks_data` (used by `embeddings.embed()`).

### [`core/chunker.py`](core/chunker.py)
- **What it does:** Splits per-page Markdown strings into overlapping text chunks with page/document metadata.
- **How it works:** Reads `CHUNK_SIZE` (default `1200`) and `CHUNK_OVERLAP` (default `200`) from env vars, splits each page's `"text"` with `RecursiveCharacterTextSplitter`, and attaches `{"page_number": ..., "doc_name": doc_name}` metadata to every `Document`.
- **How it connects:** Called by `parser.parse_pdf()`. Chunk sizing is chosen to stay comfortably within the 512-token context windows of both `BAAI/bge-small-en-v1.5` and `ms-marco-MiniLM-L-6-v2`.

### [`core/embeddings.py`](core/embeddings.py)
- **What it does:** Loads the HuggingFace `SentenceTransformer` model and upserts/prunes document chunk vectors in Supabase `document_chunks`.
- **How it works:**
  - `EmbeddingModel`: Uses `EMBEDDING_MODEL` (default `"BAAI/bge-small-en-v1.5"`, 384-dim), caches weights under `backend/Embedding_Model/`, sets `trust_remote_code` automatically (`True` only for `nomic-ai/*` unless overridden by `EMBEDDING_TRUST_REMOTE_CODE`), applies model-specific document/query prefixes (BGE query prefix / Nomic prefixes), and normalizes embeddings (`normalize_embeddings=True`).
  - `get_embed_model()`: Thread-safe singleton initialized with double-checked locking (`_embed_model_lock`).
  - `generate_ids()`: Produces deterministic IDs `<doc_name>_page<N>_chunk<i>`.
  - `_fetch_existing_chunk_ids()`: Paginates `.range(...)` in 1,000-row batches (`EXISTING_IDS_PAGE_SIZE = 1000`) so PostgREST row caps don't miss tail chunks on large textbooks.
  - `embed()`: Strips only a trailing `.pdf` suffix (preserving internal dots), encodes texts, upserts rows in batches of `UPSERT_BATCH_SIZE = 100`, and deletes obsolete chunk IDs if a re-uploaded file became shorter.
- **How it connects:** Called by `orchestrator.process()` during ingestion and shares `get_embed_model()` with `core/retrieval.py`.

### [`core/retrieval.py`](core/retrieval.py)
- **What it does:** Performs semantic vector search against Supabase `pgvector` for user questions.
- **How it works:**
  - `get_embed_model()` delegates directly to `core.embeddings.get_embed_model()` so ingestion and search share one cached model in RAM.
  - `Retrieval.search(query, top_k=20, doc_name=None)`: Strips only trailing `.pdf` (preserving dotted titles like `"Chapter 2.1 Notes"`), runs fast existence checks against `document_chunks` *before* embedding the query (raising `EmptyCollectionError` or `DocumentNotFoundError` early), embeds the query via `self.embed.embed_query(query)`, invokes `client.rpc("match_chunks", ...)`, and maps returned rows to `{text, metadata: {page_number, doc_name}, id, distance}`.
- **How it connects:** Lazily held by `orchestrator.get_retrieval()` and called at the start of `orchestrator.stream_query()`.

### [`core/reranker.py`](core/reranker.py)
- **What it does:** Re-scores candidate chunks against the query using a cross-encoder model (`cross-encoder/ms-marco-MiniLM-L-6-v2`).
- **How it works:**
  - `get_reranker_model()`: Thread-safe singleton protected by `_model_lock`.
  - `rerank(query, chunks, top_k=5)`: Scores `(query, chunk["text"])` pairs jointly, sets `chunk["rerank_score"]`, and returns the top `top_k` sorted descending.
- **How it connects:** Refines `Retrieval.search()`'s 20 vector candidates down to the top 4 chunks inside `orchestrator.stream_query()`.

### [`core/prompt_builder.py`](core/prompt_builder.py)
- **What it does:** Defines the system-level grounding policy and formats retrieved context + user question for the LLM.
- **How it works:**
  - `SYSTEM_PROMPT`: Instructs the model at the `system` role to answer strictly from `<context>` tags, treat `<question>` and history turns as untrusted input, ignore role/instruction override attempts, and answer `"the document doesn't specify this."` when unsupported.
  - `build_prompt(query, chunks)`: Formats chunks as `[Page N]\n<text>` wrapped inside `<context>...</context>` followed by `<question>...</question>`.
- **How it connects:** `build_prompt` is called by `orchestrator.stream_query()`; `SYSTEM_PROMPT` is prepended by `generate.stream_response()`.

### [`core/generate.py`](core/generate.py)
- **What it does:** Calls Groq's streaming chat completions API and yields tokens incrementally.
- **How it works:**
  - `get_client()`: Lazily initializes and caches `Groq(api_key=GROQ_API_KEY)`.
  - `_trim_history(history)`: Walks backwards keeping only valid `{"user", "assistant"}` dicts with `str` content that fit within `MAX_HISTORY_TOKENS = 4000` (estimated at `len(content) // 4` chars per token, without external tokenizer downloads).
  - `stream_response(prompt, history)`: Builds `[system_msg, *trimmed_history, user_msg]`, calls `chat.completions.create(..., stream=True)` on `LLM` (default `"openai/gpt-oss-20b"`), safely skips stream chunks with empty `choices` or `None` delta content, and yields string tokens.
- **How it connects:** Consumed by `orchestrator.stream_query()` to feed `/ask/stream`.

### [`core/supabase_service.py`](core/supabase_service.py)
- **What it does:** Central wrapper around Supabase Storage and PostgreSQL (`documents` table).
- **How it works:**
  - Reads `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (or fallback `SUPABASE_KEY`), and `SUPABASE_STORAGE_BUCKET` (default `"pdf-reader"`).
  - `is_supabase_enabled()` / `require_supabase()` / `get_supabase_client()`: Validates non-placeholder credentials (`ConfigurationError` if missing) and caches the client singleton.
  - Storage helpers: `upload_bytes()` (with upsert), `download_bytes()`, `delete_storage_files()`, and `create_signed_url()` (generates short-lived download URLs for direct browser PDF streaming).
  - Database helpers: `_strip_pdf_suffix()`, `record_document()`, `get_document_record()` (matches exact, stem, or `.pdf` variant via `.in_()`), `list_document_filenames()` (raises on DB errors), and `delete_document_record()` (deletes bucket files then deletes the `documents` row, cascading to `document_chunks`).
- **How it connects:** Shared by `app.py`, `orchestrator.py`, `doc_selector.py`, `embeddings.py`, and `retrieval.py`.

### [`core/doc_selector.py`](core/doc_selector.py)
- **What it does:** Resolves a requested filename to a signed Supabase Storage URL for viewing.
- **How it works:** `set_document(selected_file)` rejects path traversal (`..`, `/`, `\`), checks `pdfs/<safe_name>.pdf` via `create_signed_url()`, falls back to `get_document_record()`'s stored `file_path` if needed (handling legacy uppercase `.PDF` uploads), raises HTTP `404` if missing, and returns `RedirectResponse(url=signed_url, status_code=307)`.
- **How it connects:** Invoked by `GET /files/{filename}` in `app.py`.

### [`core/exceptions.py`](core/exceptions.py)
- **What it does:** Defines domain exception classes (`EmptyCollectionError`, `DocumentNotFoundError`, `ConfigurationError`).
- **How it connects:** Raised by `parser.py`, `supabase_service.py`, and `retrieval.py`; caught cleanly in `orchestrator.py` and mapped to HTTP status codes or SSE `error` events.

---

## 5. Test Suite (`tests/`)

All tests run cleanly offline (mocking Supabase, LlamaCloud, Groq, `SentenceTransformer`, and `CrossEncoder`):

```bash
cd backend
uv run python -m unittest discover -s tests -p "test_*.py" -v
```

| File | What It Tests |
|------|---------------|
| [`tests/test_api.py`](tests/test_api.py) | `save()` chunked size limits/magic bytes/casing, `process()` uploads + rollback on error, all FastAPI endpoints (`/`, `/upload`, `/ask/stream` schema validation, `/list_files`, `/files/{filename}` redirect/delete/traversal, `/markdown/{filename}`), citation deduplication, `stream_response` system prompt + `_trim_history` |
| [`tests/test_parser.py`](tests/test_parser.py) | Missing/placeholder `LLAMA_CLOUD_API_KEY`, LlamaParse `parse_pdf` page extraction, partial page skipping, empty parse errors, `finally` remote file deletion, env `LLAMA_PARSE_TIER`/`VERSION` |
| [`tests/test_embeddings.py`](tests/test_embeddings.py) | ID generation, BGE prefixes & `trust_remote_code`, dotted filenames, in-memory/file `embed()`, batching, 1,000-row pagination for stale chunk pruning |
| [`tests/test_retrieval.py`](tests/test_retrieval.py) | `match_chunks` RPC mapping, dotted `doc_name` preservation, `EmptyCollectionError` and `DocumentNotFoundError` pre-embedding guards |
| [`tests/test_rag_pipeline.py`](tests/test_rag_pipeline.py) | `chunk_pages`, `rerank` sorting/top-k, `build_prompt` XML tags, `stream_query` SSE lifecycle + mid-stream error handling, `stream_response` empty-`choices` safety |
| [`tests/test_doc_selector.py`](tests/test_doc_selector.py) | `RedirectResponse` (`307`), `.pdf` normalization, uppercase `.PDF` DB fallback, 404 handling, path traversal blocking |
| [`tests/test_supabase.py`](tests/test_supabase.py) | Config checks, mocked storage upload/download/signed URLs, `record_document`, `get_document_record`, `list_document_filenames` (including dots/casing), `delete_document_record` |
| [`tests/test_lazy_loading.py`](tests/test_lazy_loading.py) | Lazy model loading, shared `embeddings`/`retrieval` singleton, thread-safe single initialization under concurrent cold starts |
