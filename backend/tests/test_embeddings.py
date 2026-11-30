import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from core import embeddings as embeddings_module
from core.embeddings import (
    DEFAULT_EMBEDDING_MODEL,
    EmbeddingModel,
    embed,
    generate_ids,
    get_configured_embedding_model_name,
)


def _mock_supabase_with_existing(existing_ids=None):
    mock_client = MagicMock()
    mock_table = MagicMock()
    mock_client.table.return_value = mock_table

    existing_rows = [{"id": cid} for cid in (existing_ids or [])]
    mock_select_res = MagicMock()
    mock_select_res.data = existing_rows
    mock_table.select.return_value.eq.return_value.range.return_value.execute.return_value = mock_select_res
    mock_table.upsert.return_value.execute.return_value = MagicMock(data=[])
    mock_table.delete.return_value.in_.return_value.execute.return_value = MagicMock(data=[])
    return mock_client, mock_table


class TestEmbeddings(unittest.TestCase):
    def setUp(self):
        embeddings_module._embed_model = None

    def tearDown(self):
        embeddings_module._embed_model = None

    def test_generate_ids(self):
        chunks = [
            {"metadata": {"page_number": 1}},
            {"metadata": {"page_number": 2}},
        ]
        ids = generate_ids(chunks, "docA")
        self.assertEqual(ids, ["docA_page1_chunk0", "docA_page2_chunk1"])

    def test_model_name_reads_from_env_and_defaults_to_bge(self):
        with patch.dict(os.environ, {"EMBEDDING_MODEL": "custom/embed-model"}):
            self.assertEqual(get_configured_embedding_model_name(), "custom/embed-model")

        with patch.dict(os.environ, {"EMBEDDING_MODEL": ""}):
            self.assertEqual(get_configured_embedding_model_name(), DEFAULT_EMBEDDING_MODEL)
            self.assertEqual(DEFAULT_EMBEDDING_MODEL, "BAAI/bge-small-en-v1.5")

    @patch("core.embeddings.SentenceTransformer")
    def test_bge_model_uses_no_trust_remote_code_and_bge_prefixes(self, mock_st):
        mock_st_instance = MagicMock()
        mock_st_instance.encode.return_value.tolist.return_value = [[0.1, 0.2]]
        mock_st.return_value = mock_st_instance

        with patch.dict(
            os.environ,
            {"EMBEDDING_MODEL": "BAAI/bge-small-en-v1.5", "EMBEDDING_TRUST_REMOTE_CODE": ""},
        ):
            model = EmbeddingModel()
            mock_st.assert_called_once()
            args, kwargs = mock_st.call_args
            self.assertEqual(args[0], "BAAI/bge-small-en-v1.5")
            self.assertFalse(kwargs["trust_remote_code"])

            model.embed_documents(["doc chunk"])
            self.assertEqual(mock_st_instance.encode.call_args[0][0], ["doc chunk"])
            self.assertTrue(mock_st_instance.encode.call_args[1]["normalize_embeddings"])

            model.embed_query("what is this?")
            self.assertEqual(
                mock_st_instance.encode.call_args[0][0],
                ["Represent this sentence for searching relevant passages: what is this?"],
            )

    @patch("core.embeddings.get_supabase_client")
    @patch("core.embeddings.get_embed_model")
    def test_embed_with_in_memory_list(self, mock_get_model, mock_get_client):
        mock_embeder = MagicMock()
        mock_embeder.embed_documents.return_value = [[0.1, 0.2]]
        mock_get_model.return_value = mock_embeder

        mock_client, mock_table = _mock_supabase_with_existing([])
        mock_get_client.return_value = mock_client

        sample_chunks = [
            {"text": "Hello world", "metadata": {"page_number": 1}}
        ]

        embed(sample_chunks, "test_doc")

        mock_get_model.assert_called_once()
        mock_embeder.embed_documents.assert_called_once_with(["Hello world"])
        mock_client.table.assert_called_with("document_chunks")
        mock_table.upsert.assert_called_once()
        rows, kwargs = mock_table.upsert.call_args
        self.assertEqual(kwargs["on_conflict"], "id")
        self.assertEqual(
            rows[0],
            [
                {
                    "id": "test_doc_page1_chunk0",
                    "document_filename": "test_doc.pdf",
                    "doc_name": "test_doc",
                    "page_number": 1,
                    "chunk_index": 0,
                    "content": "Hello world",
                    "embedding": [0.1, 0.2],
                }
            ],
        )

    @patch("core.embeddings.get_supabase_client")
    @patch("core.embeddings.get_embed_model")
    def test_embed_with_file_path(self, mock_get_model, mock_get_client):
        mock_embeder = MagicMock()
        mock_embeder.embed_documents.return_value = [[0.3, 0.4]]
        mock_get_model.return_value = mock_embeder

        mock_client, mock_table = _mock_supabase_with_existing([])
        mock_get_client.return_value = mock_client

        sample_chunks = [
            {"text": "From file", "metadata": {"page_number": 3}}
        ]

        with tempfile.NamedTemporaryFile("w+", suffix=".json", delete=False) as tmp:
            json.dump(sample_chunks, tmp)
            tmp_path = tmp.name

        try:
            embed(tmp_path, "file_doc.pdf")
            mock_embeder.embed_documents.assert_called_once_with(["From file"])
            mock_table.upsert.assert_called_once()
            upserted_row = mock_table.upsert.call_args[0][0][0]
            self.assertEqual(upserted_row["document_filename"], "file_doc.pdf")
            self.assertEqual(upserted_row["doc_name"], "file_doc")
        finally:
            Path(tmp_path).unlink(missing_ok=True)

    @patch("core.embeddings.get_supabase_client")
    @patch("core.embeddings.get_embed_model")
    def test_embed_empty_chunks(self, mock_get_model, mock_get_client):
        embed([], "empty_doc")
        mock_get_model.assert_not_called()
        mock_get_client.assert_not_called()

    @patch("core.embeddings.get_supabase_client")
    @patch("core.embeddings.get_embed_model")
    def test_reupload_removes_stale_chunks(self, mock_get_model, mock_get_client):
        mock_embeder = MagicMock()
        mock_embeder.embed_documents.return_value = [[0.1], [0.2]]
        mock_get_model.return_value = mock_embeder

        mock_client, mock_table = _mock_supabase_with_existing(
            [
                "sample_page1_chunk0",
                "sample_page1_chunk1",
                "sample_page2_chunk2",
                "sample_page2_chunk3",
            ]
        )
        mock_get_client.return_value = mock_client

        shorter_chunks = [
            {"text": "Page 1 line 1", "metadata": {"page_number": 1}},
            {"text": "Page 1 line 2", "metadata": {"page_number": 1}},
        ]

        embed(shorter_chunks, "sample")

        mock_table.upsert.assert_called_once()
        mock_table.delete.return_value.in_.assert_called_once()
        col_name, deleted_ids = mock_table.delete.return_value.in_.call_args[0]
        self.assertEqual(col_name, "id")
        self.assertEqual(
            sorted(deleted_ids),
            sorted(["sample_page2_chunk2", "sample_page2_chunk3"]),
        )

    @patch("core.embeddings.get_supabase_client")
    @patch("core.embeddings.get_embed_model")
    def test_upload_new_document_does_not_call_delete(self, mock_get_model, mock_get_client):
        mock_embeder = MagicMock()
        mock_embeder.embed_documents.return_value = [[0.1], [0.2]]
        mock_get_model.return_value = mock_embeder

        mock_client, mock_table = _mock_supabase_with_existing([])
        mock_get_client.return_value = mock_client

        chunks = [
            {"text": "Page 1 line 1", "metadata": {"page_number": 1}},
            {"text": "Page 1 line 2", "metadata": {"page_number": 1}},
        ]

        embed(chunks, "brand_new_doc")

        mock_table.upsert.assert_called_once()
        mock_table.delete.assert_not_called()

    @patch("core.embeddings.UPSERT_BATCH_SIZE", 2)
    @patch("core.embeddings.get_supabase_client")
    @patch("core.embeddings.get_embed_model")
    def test_embed_batches_large_chunk_lists(self, mock_get_model, mock_get_client):
        mock_embeder = MagicMock()
        mock_embeder.embed_documents.return_value = [[0.1], [0.2], [0.3]]
        mock_get_model.return_value = mock_embeder

        mock_client, mock_table = _mock_supabase_with_existing([])
        mock_get_client.return_value = mock_client

        chunks = [
            {"text": "C1", "metadata": {"page_number": 1}},
            {"text": "C2", "metadata": {"page_number": 1}},
            {"text": "C3", "metadata": {"page_number": 2}},
        ]

        embed(chunks, "batch_doc")
        self.assertEqual(mock_table.upsert.call_count, 2)

    @patch("core.embeddings.get_supabase_client")
    @patch("core.embeddings.get_embed_model")
    def test_embed_preserves_dots_in_filename(self, mock_get_model, mock_get_client):
        mock_embeder = MagicMock()
        mock_embeder.embed_documents.return_value = [[0.1, 0.2]]
        mock_get_model.return_value = mock_embeder

        mock_client, mock_table = _mock_supabase_with_existing([])
        mock_get_client.return_value = mock_client

        embed([{"text": "Note", "metadata": {"page_number": 1}}], "Dr. Smith")
        upserted_row = mock_table.upsert.call_args[0][0][0]
        self.assertEqual(upserted_row["doc_name"], "Dr. Smith")
        self.assertEqual(upserted_row["document_filename"], "Dr. Smith.pdf")

    @patch("core.embeddings.EXISTING_IDS_PAGE_SIZE", 2)
    @patch("core.embeddings.get_supabase_client")
    @patch("core.embeddings.get_embed_model")
    def test_reupload_paginates_existing_chunk_ids_past_one_page(self, mock_get_model, mock_get_client):
        mock_embeder = MagicMock()
        mock_embeder.embed_documents.return_value = [[0.1]]
        mock_get_model.return_value = mock_embeder

        mock_client = MagicMock()
        mock_table = MagicMock()
        mock_client.table.return_value = mock_table
        mock_table.select.return_value.eq.return_value.range.return_value.execute.side_effect = [
            MagicMock(data=[{"id": "big_doc_page1_chunk0"}, {"id": "big_doc_page2_chunk1"}]),
            MagicMock(data=[{"id": "big_doc_page3_chunk2"}]),
        ]
        mock_table.upsert.return_value.execute.return_value = MagicMock(data=[])
        mock_table.delete.return_value.in_.return_value.execute.return_value = MagicMock(data=[])
        mock_get_client.return_value = mock_client

        embed([{"text": "Only chunk", "metadata": {"page_number": 1}}], "big_doc")

        range_calls = mock_table.select.return_value.eq.return_value.range.call_args_list
        self.assertEqual(range_calls[0][0], (0, 1))
        self.assertEqual(range_calls[1][0], (2, 3))
        _, deleted_ids = mock_table.delete.return_value.in_.call_args[0]
        self.assertEqual(sorted(deleted_ids), ["big_doc_page2_chunk1", "big_doc_page3_chunk2"])


if __name__ == "__main__":
    unittest.main()
