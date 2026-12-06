-- Supabase SQL Schema for Bud PDF Reader
-- Run this in your Supabase SQL Editor: Dashboard -> SQL Editor -> New Query

-- 1. Create documents tracking table
CREATE TABLE IF NOT EXISTS public.documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    filename TEXT NOT NULL UNIQUE,
    title TEXT,
    file_path TEXT NOT NULL,         -- Path in Supabase bucket, e.g. "pdfs/sample.pdf"
    json_extract_path TEXT,          -- Path in bucket, e.g. "extracts/sample.json"
    file_size_bytes BIGINT DEFAULT 0,
    page_count INTEGER DEFAULT 0,
    status TEXT DEFAULT 'processed', -- 'processing', 'processed', 'error'
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Index for fast filename lookups
CREATE INDEX IF NOT EXISTS idx_documents_filename ON public.documents(filename);

-- 2. Create the private storage bucket 'pdf-reader' (or lock it down if it already exists)
INSERT INTO storage.buckets (id, name, public)
VALUES ('pdf-reader', 'pdf-reader', false)
ON CONFLICT (id) DO UPDATE SET public = false;

-- 3. Lock down storage & tables: backend uses service_role (bypasses RLS) and mints signed URLs
DROP POLICY IF EXISTS "Public Read Access" ON storage.objects;
DROP POLICY IF EXISTS "Public/Service Upload Access" ON storage.objects;
DROP POLICY IF EXISTS "Public/Service Update Access" ON storage.objects;
DROP POLICY IF EXISTS "Public/Service Delete Access" ON storage.objects;

ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;

-- 4. Enable pgvector and create document_chunks table + match_chunks RPC (384-dim for BAAI/bge-small-en-v1.5)
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS public.document_chunks (
    id TEXT PRIMARY KEY,
    document_filename TEXT NOT NULL REFERENCES public.documents(filename) ON DELETE CASCADE,
    doc_name TEXT NOT NULL,
    page_number INTEGER NOT NULL,
    chunk_index INTEGER NOT NULL,
    content TEXT NOT NULL,
    embedding VECTOR(384) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.document_chunks ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_document_chunks_doc_name
ON public.document_chunks(doc_name);

CREATE INDEX IF NOT EXISTS idx_document_chunks_document_filename
ON public.document_chunks(document_filename);

-- shortcut: exact per-doc cosine scan via idx_document_chunks_doc_name; add HNSW + iterative_scan if searching across all docs past ~50k chunks
DROP INDEX IF EXISTS public.idx_document_chunks_embedding;

CREATE OR REPLACE FUNCTION public.match_chunks (
    query_embedding VECTOR(384),
    match_count INT DEFAULT 20,
    filter_doc_name TEXT DEFAULT NULL
)
RETURNS TABLE (
    id TEXT,
    doc_name TEXT,
    page_number INTEGER,
    content TEXT,
    similarity FLOAT
)
LANGUAGE plpgsql
AS $$
BEGIN
    RETURN QUERY
    SELECT
        dc.id,
        dc.doc_name,
        dc.page_number,
        dc.content,
        1 - (dc.embedding <=> query_embedding) AS similarity
    FROM public.document_chunks dc
    WHERE filter_doc_name IS NULL
       OR dc.doc_name = filter_doc_name
    ORDER BY dc.embedding <=> query_embedding
    LIMIT match_count;
END;
$$;
