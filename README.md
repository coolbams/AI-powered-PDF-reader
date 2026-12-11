# Bud

A RAG (Retrieval-Augmented Generation) PDF reader with a React 19 + Vite frontend and a FastAPI backend. Upload PDFs, view rendered pages or extracted Markdown side-by-side, and ask grounded questions streamed from Groq with clickable page citations.

## Architecture

- **Auth & Rate Limiting:** Email/Password and Google OAuth via Supabase Auth, plus Account Settings (display name, password management, and account deletion); all API endpoints (except `GET /`) validate a Bearer JWT (`backend/core/auth.py`) and isolate database rows and private Storage paths by `user_id`. Per-user in-memory rate limits (`backend/core/rate_limit.py`) enforce 1 concurrent upload, a 3-minute upload cooldown, 3 PDFs per 3 hours, and 20 chat questions per hour (`429` + `Retry-After`).
- **Ingestion (`POST /upload`):** Validates `.pdf` extension, non-empty filename stem, 30 MB max size, and `%PDF-` magic bytes in an ephemeral temp directory → parses per-page Markdown via LlamaParse (`llama-cloud`, `cost_effective` default; rejects blank/image-only PDFs) → uploads the PDF and per-page JSON extract to private Supabase Storage (`pdfs/<user_id>/<name>.pdf`, `extracts/<user_id>/<stem>.json`) → records metadata in PostgreSQL (`public.documents`) → splits text (`CHUNK_SIZE=1200`, `CHUNK_OVERLAP=200`) → embeds with Cloudflare Workers AI (`@cf/baai/bge-small-en-v1.5`, 384 dimensions) into Supabase `pgvector` (`public.document_chunks`).
- **Retrieval & Streaming Chat (`POST /ask/stream`):** Searches `public.match_chunks` RPC scoped to `filter_user_id` (top 20 candidates) → reranks with Cloudflare Workers AI (`@cf/baai/bge-reranker-base`, top 4 chunks, deduplicated page citations) → sends a `system`-grounded prompt to Groq (`openai/gpt-oss-20b`) and streams SSE events (`sources`, `token`, `done`, `error`).

## Monorepo Structure

```
AI-powered-PDF-reader/
├── backend/
│   ├── app.py                        # FastAPI server & route handlers
│   ├── core/                         # Auth, rate limiting, parser, chunker, Cloudflare inference, retrieval, orchestrator
│   ├── scripts/supabase_schema.sql   # PostgreSQL, pgvector, RLS, and private Storage bucket setup
│   ├── tests/                        # Unit test suite (python -m unittest)
│   ├── pyproject.toml                # Python dependencies (uv)
│   └── .env.example                  # Environment variables template
├── frontend/
│   ├── src/
│   │   ├── App.jsx                   # Top-level app state
│   │   ├── lib/supabase.js           # Supabase Auth browser client
│   │   └── components/               # AuthGate, Header, ThreeBodiedPane, UploadSidebar, viewer/, ChatbotPane
│   ├── .env.example                  # Frontend environment variables template
│   ├── package.json                  # Frontend scripts & dependencies
│   └── vite.config.js                # Vite + Tailwind CSS v4 configuration
└── README.md
```

## API Reference

All routes except `GET /` require `Authorization: Bearer <supabase_access_token>`.

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/` | Health check |
| `POST` | `/upload` | Upload, parse, store, and embed a PDF (max 30 MB) |
| `POST` | `/ask/stream` | Stream grounded LLM answers and page citations over SSE |
| `GET` | `/list_files` | List stored document names for the authenticated user |
| `GET` | `/files/{filename}` | Return `{"url": "<signed_url>"}` for short-lived private PDF viewing |
| `DELETE` | `/files/{filename}` | Delete document metadata, cascaded vector chunks, and storage objects |
| `DELETE` | `/account` | Permanently delete the authenticated user's storage assets, cascaded documents/chunks, and auth account |
| `GET` | `/markdown/{filename}` | Return parsed per-page Markdown JSON from Supabase Storage |

## Setup

### Prerequisites
- Python 3.14+ and [uv](https://docs.astral.sh/uv/)
- Node.js 22+ and npm
- [Supabase](https://supabase.com/) project (Auth with Email/Password and Google OAuth, Storage, and PostgreSQL with `pgvector`)
- [Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/) account ID & API token
- [LlamaCloud API key](https://cloud.llamaindex.ai/)
- [Groq API key](https://console.groq.com/)

**Install `uv`** (if not already installed):

```bash
# macOS / Linux
curl -LsSf https://astral.sh/uv/install.sh | sh

# Windows (PowerShell)
powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"

# Or via pip (any OS)
pip install uv
```

### 1. Supabase Schema
Run [`backend/scripts/supabase_schema.sql`](backend/scripts/supabase_schema.sql) in the Supabase SQL Editor to create `public.documents`, the `pdf-reader` storage bucket, `pgvector` extension, `public.document_chunks` (`VECTOR(384)`), and `public.match_chunks`.

### 2. Backend

```bash
cd backend
cp .env.example .env
# Fill in CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, SUPABASE_URL,
# SUPABASE_SERVICE_ROLE_KEY, LLAMA_CLOUD_API_KEY, and GROQ_API_KEY
uv sync
uv run uvicorn app:app --reload --port 8000
```

**Environment variables** (see `backend/.env.example`):

| Variable | Default | Description |
|----------|---------|-------------|
| `SUPABASE_URL` | — | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | — | Service role key for backend Storage & DB operations |
| `SUPABASE_STORAGE_BUCKET` | `pdf-reader` | Storage bucket name |
| `LLAMA_CLOUD_API_KEY` | — | LlamaCloud API key for LlamaParse |
| `LLAMA_PARSE_TIER` | `cost_effective` | LlamaParse tier |
| `GROQ_API_KEY` | — | Groq API key |
| `LLM` | `openai/gpt-oss-20b` | Groq chat completion model |
| `CLOUDFLARE_ACCOUNT_ID` | — | Cloudflare account ID for Workers AI (`bge-small-en-v1.5` & `bge-reranker-base`) |
| `CLOUDFLARE_API_TOKEN` | — | Cloudflare API token with Workers AI Read permission |
| `CHUNK_SIZE` | `1200` | Text splitter chunk size |
| `CHUNK_OVERLAP` | `200` | Text splitter chunk overlap |
| `CORS_ORIGINS` | `http://localhost:5173` | Comma-separated allowed browser origins |
| `DEBUG` | `false` | FastAPI debug mode |

### 3. Frontend

```bash
cd frontend
cp .env.example .env
# Fill in VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (plus optional VITE_API_URL)
npm install
npm run dev
```

Runs on `http://localhost:5173` (configurable backend URL via `VITE_API_URL`, defaults to `http://localhost:8000`).

## Tests & Checks

```bash
# Backend unit tests
cd backend && uv run python -m unittest discover -s tests -p "test_*.py" -v

# Frontend lint, tests & build
cd frontend && npm run lint && npm test && npm run build
```

## License

MIT
