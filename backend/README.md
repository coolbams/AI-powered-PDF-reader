# Bud Backend (`bud`)

FastAPI backend for **Bud**, an AI-powered PDF reader and RAG assistant using Supabase (Auth, PostgreSQL + `pgvector`, private Storage), LlamaParse, Cloudflare Workers AI, and Groq.

## Features

- **Per-User Authentication (`backend/core/auth.py`):** All API endpoints except `GET /` require a Supabase Bearer JWT validated via `get_current_user`. Data and storage objects are isolated per `user_id`.
- **Per-User Rate Limiting (`backend/core/rate_limit.py`):** Single-process in-memory limiter (`429` with `Retry-After` header) enforcing 1 concurrent upload, a 3-minute cooldown between uploads, 3 PDF uploads per 3-hour window, and 20 chat questions per hour.
- **PDF Ingestion (`POST /upload`):** Validates `.pdf` extension, non-empty filename stem, 30 MB max file size, and `%PDF-` magic bytes in an ephemeral temp directory → parses per-page Markdown with LlamaParse (`llama-cloud`, `cost_effective` tier default; rejects blank/image-only PDFs) → stores PDF (`pdfs/<user_id>/<filename>`) and page Markdown JSON (`extracts/<user_id>/<stem>.json`) in a private Supabase Storage bucket → writes document metadata (`public.documents`) → splits text (`CHUNK_SIZE=1200`, `CHUNK_OVERLAP=200`) → embeds chunks via Cloudflare Workers AI (`@cf/baai/bge-small-en-v1.5`, 384 dimensions) into `public.document_chunks`.
- **Hybrid Retrieval & Streaming Chat (`POST /ask/stream`):** Searches `public.match_chunks` RPC scoped to `filter_user_id` (top 20 candidates) → reranks via Cloudflare Workers AI (`@cf/baai/bge-reranker-base`, top 4 chunks with deduplicated page citations) → streams SSE events (`sources`, `token`, `done`, `error`) from Groq (`openai/gpt-oss-20b` default).

## Prerequisites

- Python 3.14+ and [uv](https://docs.astral.sh/uv/)
- [Supabase](https://supabase.com/) project with Auth (Google/GitHub OAuth), PostgreSQL (`pgvector`), and Storage (`backend/scripts/supabase_schema.sql`)
- [Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/) account ID & API token
- [LlamaCloud API key](https://cloud.llamaindex.ai/)
- [Groq API key](https://console.groq.com/)

## Setup & Run

```bash
cd backend
cp .env.example .env
# Fill in CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, GROQ_API_KEY,
# LLAMA_CLOUD_API_KEY, SUPABASE_URL, and SUPABASE_SERVICE_ROLE_KEY
uv sync
uv run uvicorn app:app --reload --port 8000
```

### Environment Variables (`backend/.env.example`)

| Variable | Default / Purpose |
|---|---|
| `LLM` | `openai/gpt-oss-20b` (Groq chat model) |
| `GROQ_API_KEY` | Groq API key |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID for Workers AI |
| `CLOUDFLARE_API_TOKEN` | Cloudflare API token for Workers AI |
| `LLAMA_CLOUD_API_KEY` | LlamaCloud API key for PDF parsing |
| `LLAMA_PARSE_TIER` | `cost_effective` (LlamaParse parsing tier) |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role key (server-side DB, RPC, Storage, Auth checks) |
| `SUPABASE_STORAGE_BUCKET` | `pdf-reader` (private Storage bucket) |
| `CHUNK_SIZE` | `1200` |
| `CHUNK_OVERLAP` | `200` |
| `CORS_ORIGINS` | `http://localhost:5173` (comma-separated allowed origins) |
| `DEBUG` | `false` |

Optional Workers AI overrides supported by `backend/core/inference_client.py`: `CLOUDFLARE_EMBED_MODEL` (`@cf/baai/bge-small-en-v1.5`) and `CLOUDFLARE_RERANK_MODEL` (`@cf/baai/bge-reranker-base`).

## API Endpoints

All routes except `GET /` require `Authorization: Bearer <supabase_access_token>`.

| Method | Path | Description |
|---|---|---|
| `GET` | `/` | Health check (`{"status": "ok"}`) |
| `POST` | `/upload` | Validate, parse, store, and embed a PDF (max 30 MB) |
| `POST` | `/ask/stream` | Stream RAG answer and page citations via SSE (`text/event-stream`) |
| `GET` | `/list_files` | List stored PDF filenames for the authenticated user |
| `GET` | `/files/{filename}` | Return `{"url": "<signed_url>"}` for private PDF viewing |
| `DELETE` | `/files/{filename}` | Delete document metadata, cascaded chunks, and storage objects |
| `GET` | `/markdown/{filename}` | Return parsed per-page Markdown JSON for the authenticated user |

## Tests

```bash
cd backend
uv run python -m unittest discover -s tests -p "test_*.py" -v
```
