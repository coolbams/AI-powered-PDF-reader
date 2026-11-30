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

-- 2. Create the storage bucket 'pdf-reader' (if not already existing)
INSERT INTO storage.buckets (id, name, public)
VALUES ('pdf-reader', 'pdf-reader', true)
ON CONFLICT (id) DO NOTHING;

-- 3. Storage Policies (Adjust as needed for public read or authenticated access)
-- Allow public access to view/download files from the pdf-reader bucket
CREATE POLICY "Public Read Access"
ON storage.objects FOR SELECT
USING (bucket_id = 'pdf-reader');

-- Allow service role or authenticated uploads
CREATE POLICY "Public/Service Upload Access"
ON storage.objects FOR INSERT
WITH CHECK (bucket_id = 'pdf-reader');

CREATE POLICY "Public/Service Update Access"
ON storage.objects FOR UPDATE
USING (bucket_id = 'pdf-reader');

CREATE POLICY "Public/Service Delete Access"
ON storage.objects FOR DELETE
USING (bucket_id = 'pdf-reader');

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

CREATE INDEX IF NOT EXISTS idx_document_chunks_doc_name
ON public.document_chunks(doc_name);

CREATE INDEX IF NOT EXISTS idx_document_chunks_document_filename
ON public.document_chunks(document_filename);

CREATE INDEX IF NOT EXISTS idx_document_chunks_embedding
ON public.document_chunks
USING hnsw (embedding vector_cosine_ops);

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
       OR dc.document_filename = filter_doc_name
    ORDER BY dc.embedding <=> query_embedding
    LIMIT match_count;
END;
$$;
