import json
import unittest
from unittest.mock import MagicMock, patch

from core.chunker import CHUNK_SIZE, chunk_pages, split_text
from core.exceptions import DocumentNotFoundError, EmptyCollectionError
from core.generate import stream_response
from core.orchestrator import stream_query
from core.prompt_builder import build_prompt
from core.reranker import rerank


class TestChunker(unittest.TestCase):
    def test_chunk_pages_splits_with_page_and_doc_metadata(self):
        pages = [
            {"page_number": 1, "metadata": {"page_number": 1}, "text": "A " * 800},
            {"page_number": 2, "metadata": {"page_number": 2}, "text": "Short page."},
            {"page_number": 3, "metadata": {"page_number": 3}, "text": "   \n  "},
        ]
        chunks = chunk_pages(pages, "book.v1")
        self.assertGreater(len(chunks), 2)
        self.assertEqual(chunks[0]["metadata"], {"page_number": 1, "doc_name": "book.v1"})
        self.assertEqual(chunks[-1]["metadata"], {"page_number": 2, "doc_name": "book.v1"})
        self.assertEqual(chunks[-1]["text"], "Short page.")
        self.assertTrue(all(0 < len(c["text"]) <= CHUNK_SIZE for c in chunks))

    def test_chunk_pages_handles_empty_input(self):
        self.assertEqual(chunk_pages([], "empty"), [])

    def test_split_text_preserves_word_boundaries_overlap_and_long_tokens(self):
        chunks = split_text("The quick brown fox jumps over", chunk_size=20, chunk_overlap=5)
        self.assertEqual(chunks, ["The quick brown fox", "fox jumps over"])

        long_token_chunks = split_text("abcdefghij", chunk_size=4, chunk_overlap=1)
        self.assertEqual(long_token_chunks, ["abcd", "defg", "ghij"])

        self.assertEqual(split_text("   \n\t "), [])


class TestReranker(unittest.TestCase):
    @patch("core.reranker.rerank_texts")
    def test_rerank_sorts_descending_and_respects_top_k(self, mock_rerank_texts):
        mock_rerank_texts.return_value = [
            {"index": 1, "score": 0.9},
            {"index": 2, "score": 0.5},
        ]

        chunks = [
            {"text": "low", "metadata": {"page_number": 1}},
            {"text": "high", "metadata": {"page_number": 2}},
            {"text": "mid", "metadata": {"page_number": 3}},
        ]
        top = rerank("my question", chunks, top_k=2)

        mock_rerank_texts.assert_called_once_with(
            "my question", ["low", "high", "mid"], top_k=2
        )
        self.assertEqual([c["text"] for c in top], ["high", "mid"])
        self.assertAlmostEqual(top[0]["rerank_score"], 0.9)


class TestPromptBuilder(unittest.TestCase):
    def test_build_prompt_wraps_context_and_question_in_tags(self):
        chunks = [
            {"text": "First passage.", "metadata": {"page_number": 3}},
            {"text": "Second passage.", "metadata": {"page_number": 7}},
        ]
        rendered = build_prompt("What happened?", chunks)
        self.assertIn("<context>\n[Page 3]\nFirst passage.\n\n[Page 7]\nSecond passage.\n</context>", rendered)
        self.assertIn("<question>\nWhat happened?\n</question>", rendered)


class TestStreamQueryPipeline(unittest.TestCase):
    @patch("core.orchestrator.stream_response", return_value=iter(["Hello ", "world"]))
    @patch("core.orchestrator.rerank")
    @patch("core.orchestrator.search")
    def test_stream_query_emits_sources_tokens_and_done(self, mock_search, mock_rerank, mock_stream):
        mock_search.return_value = [
            {"text": "ctx", "metadata": {"page_number": 4}}
        ]
        mock_rerank.return_value = [{"text": "ctx", "metadata": {"page_number": 4}}]

        events = [json.loads(line.removeprefix("data: ").strip()) for line in stream_query("q", user_id="user-123", doc_name="doc")]
        self.assertEqual(
            events,
            [
                {"type": "sources", "sources": [{"page": 4}]},
                {"type": "token", "token": "Hello "},
                {"type": "token", "token": "world"},
                {"type": "done"},
            ],
        )

    @patch("core.orchestrator.search")
    def test_stream_query_emits_error_on_empty_collection_or_missing_doc(self, mock_search):
        mock_search.side_effect = EmptyCollectionError("empty")
        events = [json.loads(line.removeprefix("data: ").strip()) for line in stream_query("q", user_id="user-123")]
        self.assertEqual(events[0]["type"], "error")
        self.assertIn("No documents", events[0]["detail"])

        mock_search.side_effect = DocumentNotFoundError("Missing book")
        events2 = [json.loads(line.removeprefix("data: ").strip()) for line in stream_query("q", user_id="user-123", doc_name="x")]
        self.assertEqual(events2, [{"type": "error", "detail": "Missing book"}])

    @patch("core.orchestrator.rerank", return_value=[])
    @patch("core.orchestrator.search")
    def test_stream_query_emits_error_when_rerank_returns_empty(self, mock_search, mock_rerank):
        mock_search.return_value = []
        events = [json.loads(line.removeprefix("data: ").strip()) for line in stream_query("q", user_id="user-123")]
        self.assertEqual(events, [{"type": "error", "detail": "No relevant content found in the documents."}])

    @patch("core.orchestrator.stream_response")
    @patch("core.orchestrator.rerank")
    @patch("core.orchestrator.search")
    def test_stream_query_emits_error_on_mid_stream_failure(self, mock_search, mock_rerank, mock_stream):
        def failing_stream(*args, **kwargs):
            yield "partial"
            raise RuntimeError("Groq dropped")

        mock_search.return_value = [{"text": "ctx", "metadata": {"page_number": 2}}]
        mock_rerank.return_value = [{"text": "ctx", "metadata": {"page_number": 2}}]
        mock_stream.side_effect = failing_stream

        events = [json.loads(line.removeprefix("data: ").strip()) for line in stream_query("q", user_id="user-123")]
        self.assertEqual(
            events,
            [
                {"type": "sources", "sources": [{"page": 2}]},
                {"type": "token", "token": "partial"},
                {"type": "error", "detail": "LLM streaming failed."},
            ],
        )


class TestStreamResponseSafety(unittest.TestCase):
    @patch("core.generate.get_client")
    def test_stream_response_skips_empty_choices_and_none_content(self, mock_get_client):
        chunk_empty = MagicMock(choices=[])
        chunk_none = MagicMock(choices=[MagicMock(delta=MagicMock(content=None))])
        chunk_ok = MagicMock(choices=[MagicMock(delta=MagicMock(content="ok"))])

        mock_client = MagicMock()
        mock_client.chat.completions.create.return_value = [chunk_empty, chunk_none, chunk_ok]
        mock_get_client.return_value = mock_client

        self.assertEqual(list(stream_response("hi")), ["ok"])


if __name__ == "__main__":
    unittest.main()
