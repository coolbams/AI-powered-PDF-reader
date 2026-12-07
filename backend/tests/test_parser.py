import os
import shutil
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from core import parser as parser_module
from core.exceptions import ConfigurationError
from core.parser import get_llama_client, parse_pdf


class TestParser(unittest.TestCase):
    def setUp(self):
        parser_module._llama_client = None

    def tearDown(self):
        parser_module._llama_client = None

    def test_get_llama_client_raises_configuration_error_when_missing_key(self):
        with patch.dict(os.environ, {"LLAMA_CLOUD_API_KEY": ""}):
            with self.assertRaises(ConfigurationError):
                get_llama_client()

        with patch.dict(os.environ, {"LLAMA_CLOUD_API_KEY": "your-llama-cloud-api-key"}):
            with self.assertRaises(ConfigurationError):
                get_llama_client()

    @patch("core.parser.chunk_pages")
    @patch("core.parser.get_llama_client")
    def test_parse_pdf_returns_pages_chunks_and_deletes_remote_file(
        self, mock_get_client, mock_chunk
    ):
        tmp = Path(tempfile.mkdtemp())
        pdf_path = tmp / "sample.pdf"
        pdf_path.write_bytes(b"%PDF-1.4")

        mock_client = MagicMock()
        mock_client.files.create.return_value = SimpleNamespace(id="file-123")
        mock_client.parsing.parse.return_value = SimpleNamespace(
            markdown=SimpleNamespace(
                pages=[
                    SimpleNamespace(page_number=1, markdown="# Page 1", success=True),
                    SimpleNamespace(page_number=2, markdown="Page 2 text", success=True),
                ]
            )
        )
        mock_get_client.return_value = mock_client
        mock_chunk.return_value = [
            SimpleNamespace(page_content="# Page 1", metadata={"page_number": 1, "doc_name": "sample"})
        ]

        try:
            with patch.dict(os.environ, {"LLAMA_PARSE_TIER": "", "LLAMA_PARSE_VERSION": ""}):
                pages_metadata, chunks_data, page_count = parse_pdf(pdf_path, "sample.pdf")

            self.assertEqual(page_count, 2)
            self.assertEqual(
                pages_metadata,
                [
                    {"page_number": 1, "text": "# Page 1"},
                    {"page_number": 2, "text": "Page 2 text"},
                ],
            )
            self.assertEqual(
                chunks_data,
                [{"text": "# Page 1", "metadata": {"page_number": 1, "doc_name": "sample"}}],
            )
            mock_client.files.create.assert_called_once_with(file=pdf_path, purpose="parse")
            mock_client.parsing.parse.assert_called_once_with(
                file_id="file-123",
                tier="cost_effective",
                version="latest",
                expand=["markdown"],
            )
            mock_client.files.delete.assert_called_once_with("file-123")
            mock_chunk.assert_called_once_with(
                [
                    {"metadata": {"page_number": 1}, "text": "# Page 1"},
                    {"metadata": {"page_number": 2}, "text": "Page 2 text"},
                ],
                "sample",
            )
            self.assertEqual([p.name for p in tmp.iterdir()], ["sample.pdf"])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    @patch(
        "core.parser.chunk_pages",
        return_value=[SimpleNamespace(page_content="# Good", metadata={"page_number": 1, "doc_name": "partial"})],
    )
    @patch("core.parser.get_llama_client")
    def test_parse_pdf_skips_failed_pages(self, mock_get_client, mock_chunk):
        tmp = Path(tempfile.mkdtemp())
        pdf_path = tmp / "partial.pdf"
        pdf_path.write_bytes(b"%PDF-1.4")

        mock_client = MagicMock()
        mock_client.files.create.return_value = SimpleNamespace(id="file-456")
        mock_client.parsing.parse.return_value = SimpleNamespace(
            markdown=SimpleNamespace(
                pages=[
                    SimpleNamespace(page_number=1, markdown="# Good", success=True),
                    SimpleNamespace(page_number=2, error="OCR timeout", success=False),
                ]
            )
        )
        mock_get_client.return_value = mock_client

        try:
            pages_metadata, _, page_count = parse_pdf(pdf_path, "partial.pdf")
            self.assertEqual(page_count, 1)
            self.assertEqual(pages_metadata, [{"page_number": 1, "text": "# Good"}])
            mock_client.files.delete.assert_called_once_with("file-456")
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    @patch("core.parser.get_llama_client")
    def test_parse_pdf_raises_when_no_pages_parsed(self, mock_get_client):
        tmp = Path(tempfile.mkdtemp())
        pdf_path = tmp / "empty_parse.pdf"
        pdf_path.write_bytes(b"%PDF-1.4")

        mock_client = MagicMock()
        mock_client.files.create.return_value = SimpleNamespace(id="file-789")
        mock_client.parsing.parse.return_value = SimpleNamespace(
            markdown=SimpleNamespace(pages=[])
        )
        mock_get_client.return_value = mock_client

        try:
            with self.assertRaises(RuntimeError):
                parse_pdf(pdf_path, "empty_parse.pdf")
            mock_client.files.delete.assert_called_once_with("file-789")
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    @patch("core.parser.get_llama_client")
    def test_parse_pdf_deletes_remote_file_on_parse_error(self, mock_get_client):
        tmp = Path(tempfile.mkdtemp())
        pdf_path = tmp / "bad.pdf"
        pdf_path.write_bytes(b"%PDF-1.4")

        mock_client = MagicMock()
        mock_client.files.create.return_value = SimpleNamespace(id="file-err")
        mock_client.parsing.parse.side_effect = RuntimeError("Upstream 500")
        mock_get_client.return_value = mock_client

        try:
            with self.assertRaises(RuntimeError):
                parse_pdf(pdf_path, "bad.pdf")
            mock_client.files.delete.assert_called_once_with("file-err")
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    @patch(
        "core.parser.chunk_pages",
        return_value=[SimpleNamespace(page_content="Content", metadata={"page_number": 1, "doc_name": "agentic"})],
    )
    @patch("core.parser.get_llama_client")
    def test_parse_pdf_respects_env_tier_and_version(self, mock_get_client, mock_chunk):
        tmp = Path(tempfile.mkdtemp())
        pdf_path = tmp / "agentic.pdf"
        pdf_path.write_bytes(b"%PDF-1.4")

        mock_client = MagicMock()
        mock_client.files.create.return_value = SimpleNamespace(id="file-env")
        mock_client.parsing.parse.return_value = SimpleNamespace(
            markdown=SimpleNamespace(
                pages=[SimpleNamespace(page_number=1, markdown="Content", success=True)]
            )
        )
        mock_get_client.return_value = mock_client

        try:
            with patch.dict(
                os.environ,
                {"LLAMA_PARSE_TIER": "agentic", "LLAMA_PARSE_VERSION": "2026-07-24"},
            ):
                parse_pdf(pdf_path, "agentic.pdf")

            mock_client.parsing.parse.assert_called_once_with(
                file_id="file-env",
                tier="agentic",
                version="2026-07-24",
                expand=["markdown"],
            )
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    @patch("core.parser.get_llama_client")
    def test_parse_pdf_raises_when_all_pages_have_blank_text(self, mock_get_client):
        tmp = Path(tempfile.mkdtemp())
        pdf_path = tmp / "blank.pdf"
        pdf_path.write_bytes(b"%PDF-1.4")

        mock_client = MagicMock()
        mock_client.files.create.return_value = SimpleNamespace(id="file-blank")
        mock_client.parsing.parse.return_value = SimpleNamespace(
            markdown=SimpleNamespace(
                pages=[SimpleNamespace(page_number=1, markdown="   \n  ", success=True)]
            )
        )
        mock_get_client.return_value = mock_client

        try:
            with self.assertRaises(RuntimeError):
                parse_pdf(pdf_path, "blank.pdf")
            mock_client.files.delete.assert_called_once_with("file-blank")
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
