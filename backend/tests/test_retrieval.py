import unittest
from unittest.mock import MagicMock, patch

from core.exceptions import DocumentNotFoundError, EmptyCollectionError
from core.retrieval import Retrieval


class TestRetrieval(unittest.TestCase):
    @patch("core.retrieval.get_supabase_client")
    def test_search_queries_match_chunks_rpc_and_maps_rows(self, mock_get_client):
        mock_client = MagicMock()
        mock_table = MagicMock()
        mock_client.table.return_value = mock_table
        mock_table.select.return_value.eq.return_value.eq.return_value.limit.return_value.execute.return_value = (
            MagicMock(data=[{"id": "sample_page1_chunk0"}])
        )
        mock_client.rpc.return_value.execute.return_value = MagicMock(
            data=[
                {
                    "id": "sample_page2_chunk1",
                    "doc_name": "sample",
                    "page_number": 2,
                    "content": "Relevant passage",
                    "similarity": 0.87,
                }
            ]
        )
        mock_get_client.return_value = mock_client

        mock_embed = MagicMock(return_value=[0.5, 0.5])

        retrieval = Retrieval(embed_fn=mock_embed)
        results = retrieval.search("What is this?", user_id="user-123", top_k=10, doc_name="sample.pdf")

        mock_embed.assert_called_once_with("What is this?")
        mock_client.table.assert_not_called()
        mock_client.rpc.assert_called_once_with(
            "match_chunks",
            {
                "query_embedding": [0.5, 0.5],
                "filter_user_id": "user-123",
                "match_count": 10,
                "filter_doc_name": "sample",
            },
        )
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["id"], "sample_page2_chunk1")
        self.assertEqual(results[0]["text"], "Relevant passage")
        self.assertEqual(results[0]["metadata"], {"page_number": 2, "doc_name": "sample"})
        self.assertAlmostEqual(results[0]["distance"], 0.13)

    @patch("core.retrieval.embed_texts", return_value=[[0.25, 0.75]])
    @patch("core.retrieval.get_supabase_client")
    def test_search_uses_remote_inference_client_by_default(self, mock_get_client, mock_embed_texts):
        mock_client = MagicMock()
        mock_table = MagicMock()
        mock_client.table.return_value = mock_table
        mock_table.select.return_value.eq.return_value.limit.return_value.execute.return_value = (
            MagicMock(data=[{"id": "c1"}])
        )
        mock_client.rpc.return_value.execute.return_value = MagicMock(data=[])
        mock_get_client.return_value = mock_client

        retrieval = Retrieval()
        retrieval.search("remote query", user_id="user-123")

        mock_embed_texts.assert_called_once_with(["remote query"], mode="query")
        self.assertEqual(mock_client.rpc.call_args[0][1]["query_embedding"], [0.25, 0.75])

    @patch("core.retrieval.get_supabase_client")
    def test_search_raises_empty_collection_when_no_matches_and_no_docs(self, mock_get_client):
        mock_client = MagicMock()
        mock_table = MagicMock()
        mock_client.table.return_value = mock_table
        mock_client.rpc.return_value.execute.return_value = MagicMock(data=[])
        mock_table.select.return_value.eq.return_value.limit.return_value.execute.return_value = MagicMock(data=[])
        mock_get_client.return_value = mock_client

        mock_embed = MagicMock(return_value=[0.5, 0.5])
        retrieval = Retrieval(embed_fn=mock_embed)

        with self.assertRaises(EmptyCollectionError):
            retrieval.search("anything", user_id="user-123", doc_name="missing")

    @patch("core.retrieval.get_supabase_client")
    def test_search_raises_document_not_found_when_other_docs_exist(self, mock_get_client):
        mock_client = MagicMock()
        mock_table = MagicMock()
        mock_client.table.return_value = mock_table
        mock_client.rpc.return_value.execute.return_value = MagicMock(data=[])
        mock_table.select.return_value.eq.return_value.limit.return_value.execute.return_value = MagicMock(
            data=[{"id": "other_page1_chunk0"}]
        )
        mock_table.select.return_value.eq.return_value.eq.return_value.limit.return_value.execute.return_value = (
            MagicMock(data=[])
        )
        mock_get_client.return_value = mock_client

        mock_embed = MagicMock(return_value=[0.5, 0.5])
        retrieval = Retrieval(embed_fn=mock_embed)

        with self.assertRaises(DocumentNotFoundError):
            retrieval.search("anything", user_id="user-123", doc_name="missing")

    @patch("core.retrieval.get_supabase_client")
    def test_search_preserves_dots_in_doc_name(self, mock_get_client):
        for raw_name in ("Chapter 2.1 Notes", "Chapter 2.1 Notes.pdf"):
            mock_client = MagicMock()
            mock_table = MagicMock()
            mock_client.table.return_value = mock_table
            mock_table.select.return_value.eq.return_value.eq.return_value.limit.return_value.execute.return_value = (
                MagicMock(data=[{"id": "c1"}])
            )
            mock_client.rpc.return_value.execute.return_value = MagicMock(data=[])
            mock_get_client.return_value = mock_client

            mock_embed = MagicMock(return_value=[0.1, 0.2])

            retrieval = Retrieval(embed_fn=mock_embed)
            retrieval.search("query", user_id="user-123", doc_name=raw_name)

            mock_table.select.return_value.eq.assert_called_with("user_id", "user-123")
            mock_table.select.return_value.eq.return_value.eq.assert_called_with("doc_name", "Chapter 2.1 Notes")
            self.assertEqual(mock_client.rpc.call_args[0][1]["filter_doc_name"], "Chapter 2.1 Notes")


if __name__ == "__main__":
    unittest.main()
