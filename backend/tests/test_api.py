import asyncio
import json
import shutil
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch, MagicMock
from fastapi.testclient import TestClient
from fastapi import HTTPException

from app import app
from core.auth import get_current_user, get_verified_current_user
from core.exceptions import ConfigurationError, UnextractableDocumentError
from core.orchestrator import process, save
from core.rate_limit import rate_limiter


class TestUploadSave(unittest.TestCase):
    class ChunkedUpload:
        filename = "sample.pdf"

        def __init__(self, content):
            self.content = content
            self.read_sizes = []

        async def read(self, size=-1):
            self.read_sizes.append(size)
            if size < 0:
                size = len(self.content)
            chunk, self.content = self.content[:size], self.content[size:]
            return chunk

    def test_oversized_upload_is_read_only_to_limit_and_removed(self):
        """413 is raised and temp dir is cleaned up when file exceeds the limit."""
        upload = self.ChunkedUpload(b"%PDF-1.4" + b"x" * 4)
        tmp = Path(tempfile.mkdtemp())

        with patch("core.orchestrator.MAX_UPLOAD_SIZE", 8), \
             patch("core.orchestrator.UPLOAD_READ_SIZE", 6), \
             patch("core.orchestrator.tempfile.mkdtemp", return_value=str(tmp)):
            try:
                with self.assertRaises(HTTPException) as ctx:
                    asyncio.run(save(upload))
                self.assertEqual(ctx.exception.status_code, 413)
                self.assertFalse(tmp.exists())
            finally:
                shutil.rmtree(tmp, ignore_errors=True)

    def test_upload_at_size_limit_is_saved(self):
        """save() streams the file into a temp dir and returns (pdf_path, filename, size)."""
        upload = self.ChunkedUpload(b"%PDF-1.4")
        tmp = Path(tempfile.mkdtemp())

        with patch("core.orchestrator.MAX_UPLOAD_SIZE", 8), \
             patch("core.orchestrator.tempfile.mkdtemp", return_value=str(tmp)):
            try:
                pdf_path, filename, size = asyncio.run(save(upload))
                self.assertEqual(pdf_path, tmp / "sample.pdf")
                self.assertEqual(filename, "sample.pdf")
                self.assertEqual(size, 8)
                self.assertEqual(pdf_path.read_bytes(), b"%PDF-1.4")
            finally:
                shutil.rmtree(tmp, ignore_errors=True)

    def test_spoofed_pdf_extension_is_rejected_without_creating_temp_dir(self):
        """Renamed non-PDF files fail magic-byte validation before creating a temp dir."""
        upload = self.ChunkedUpload(b"not a real pdf")

        with patch("core.orchestrator.tempfile.mkdtemp") as mock_mkdtemp:
            with self.assertRaises(HTTPException) as ctx:
                asyncio.run(save(upload))
            self.assertEqual(ctx.exception.status_code, 400)
            self.assertIn("Invalid PDF file", ctx.exception.detail)
            mock_mkdtemp.assert_not_called()

    def test_upload_normalizes_uppercase_pdf_extension(self):
        """Uppercase .PDF extensions are normalized to lowercase .pdf on save()."""
        upload = self.ChunkedUpload(b"%PDF-1.4")
        upload.filename = "REPORT.PDF"
        tmp = Path(tempfile.mkdtemp())

        with patch("core.orchestrator.tempfile.mkdtemp", return_value=str(tmp)):
            try:
                pdf_path, filename, size = asyncio.run(save(upload))
                self.assertEqual(filename, "REPORT.pdf")
                self.assertEqual(pdf_path, tmp / "REPORT.pdf")
                self.assertEqual(size, 8)
            finally:
                shutil.rmtree(tmp, ignore_errors=True)

    def test_upload_normalizes_repeated_pdf_suffixes(self):
        """Repeated .pdf.pdf extensions collapse to a single .pdf on save()."""
        upload = self.ChunkedUpload(b"%PDF-1.4")
        upload.filename = "notes.pdf.pdf"
        tmp = Path(tempfile.mkdtemp())

        with patch("core.orchestrator.tempfile.mkdtemp", return_value=str(tmp)):
            try:
                pdf_path, filename, size = asyncio.run(save(upload))
                self.assertEqual(filename, "notes.pdf")
                self.assertEqual(pdf_path, tmp / "notes.pdf")
                self.assertEqual(size, 8)
            finally:
                shutil.rmtree(tmp, ignore_errors=True)

    def test_upload_cancellation_cleans_up_temp_dir(self):
        """save() removes tmp_dir when upload is cancelled mid-stream."""
        class CancellingUpload:
            filename = "cancelled.pdf"

            def __init__(self):
                self.calls = 0

            async def read(self, size=-1):
                self.calls += 1
                if self.calls == 1:
                    return b"%PDF-1.4"
                raise asyncio.CancelledError()

        tmp = Path(tempfile.mkdtemp())
        with patch("core.orchestrator.tempfile.mkdtemp", return_value=str(tmp)):
            try:
                with self.assertRaises(asyncio.CancelledError):
                    asyncio.run(save(CancellingUpload()))
                self.assertFalse(tmp.exists())
            finally:
                shutil.rmtree(tmp, ignore_errors=True)


class TestUploadProcess(unittest.TestCase):
    @patch("core.orchestrator.get_document_record", return_value=None)
    @patch("core.orchestrator.embed")
    @patch("core.orchestrator.record_document")
    @patch("core.orchestrator.upload_bytes")
    @patch("core.orchestrator.parse_pdf")
    def test_process_uploads_two_files_embeds_after_record_and_cleans_temp_dir(
        self, mock_parse, mock_upload, mock_record, mock_embed, mock_get_record
    ):
        """process() uploads PDF + extracts JSON, commits DB row, embeds into pgvector, and deletes temp dir."""
        tmp = Path(tempfile.mkdtemp())
        pdf_path = tmp / "sample.pdf"
        pdf_path.write_bytes(b"%PDF-1.4 mock")
        chunks = [{"text": "Hello", "metadata": {"page_number": 1, "doc_name": "sample"}}]
        mock_parse.return_value = ([{"page_number": 1, "text": "Hello"}], chunks, 1)

        call_order = []
        mock_record.side_effect = lambda **kw: call_order.append("record")
        mock_embed.side_effect = lambda c, fn, uid: call_order.append("embed")

        try:
            result = process(pdf_path, "sample.pdf", 13, "user-123")
            self.assertEqual(result, {"filename": "sample.pdf", "page_count": 1, "status": "processed"})
            self.assertEqual(mock_upload.call_count, 2)
            self.assertEqual(mock_upload.call_args_list[0][0][0], "pdfs/user-123/sample.pdf")
            self.assertEqual(mock_upload.call_args_list[0][0][1], pdf_path)
            self.assertEqual(mock_upload.call_args_list[1][0][0], "extracts/user-123/sample.json")
            mock_record.assert_called_once_with(
                user_id="user-123",
                filename="sample.pdf",
                file_path="pdfs/user-123/sample.pdf",
                json_extract_path="extracts/user-123/sample.json",
                file_size_bytes=13,
                page_count=1,
                status="processed",
            )
            mock_embed.assert_called_once_with(chunks, "sample.pdf", "user-123")
            self.assertEqual(call_order, ["record", "embed"])
            self.assertFalse(tmp.exists())
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    @patch("core.orchestrator.get_document_record", return_value=None)
    @patch("core.orchestrator.upload_bytes", side_effect=ConnectionError("Network down"))
    @patch("core.orchestrator.parse_pdf", return_value=([{"page_number": 1, "text": "Hello"}], [], 1))
    def test_process_cleans_temp_dir_on_upload_failure(self, mock_parse, mock_upload, mock_get_record):
        """process() raises 502 and still deletes temp dir if Supabase upload fails."""
        tmp = Path(tempfile.mkdtemp())
        pdf_path = tmp / "sample.pdf"
        pdf_path.write_bytes(b"%PDF-1.4 mock")

        try:
            with self.assertRaises(HTTPException) as ctx:
                process(pdf_path, "sample.pdf", 13, "user-123")
            self.assertEqual(ctx.exception.status_code, 502)
            self.assertFalse(tmp.exists())
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    @patch("core.orchestrator.parse_pdf", side_effect=UnextractableDocumentError("No text"))
    def test_process_returns_422_on_unextractable_pdf(self, mock_parse):
        """process() raises 422 when PDF has no extractable text."""
        tmp = Path(tempfile.mkdtemp())
        pdf_path = tmp / "blank.pdf"
        pdf_path.write_bytes(b"%PDF-1.4 mock")

        try:
            with self.assertRaises(HTTPException) as ctx:
                process(pdf_path, "blank.pdf", 13, "user-123")
            self.assertEqual(ctx.exception.status_code, 422)
            self.assertIn("No extractable text", ctx.exception.detail)
            self.assertFalse(tmp.exists())
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    @patch("core.orchestrator.parse_pdf", side_effect=ConfigurationError("LLAMA_CLOUD_API_KEY missing"))
    def test_process_hides_internal_details_on_config_and_parse_errors(self, mock_parse):
        """process() hides internal config and upstream error messages from clients."""
        tmp = Path(tempfile.mkdtemp())
        pdf_path = tmp / "sample.pdf"
        pdf_path.write_bytes(b"%PDF-1.4 mock")

        try:
            with self.assertRaises(HTTPException) as ctx_cfg:
                process(pdf_path, "sample.pdf", 13, "user-123")
            self.assertEqual(ctx_cfg.exception.status_code, 500)
            self.assertNotIn("LLAMA_CLOUD_API_KEY", ctx_cfg.exception.detail)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

        tmp2 = Path(tempfile.mkdtemp())
        pdf_path2 = tmp2 / "sample.pdf"
        pdf_path2.write_bytes(b"%PDF-1.4 mock")
        mock_parse.side_effect = RuntimeError("internal stack secret")

        try:
            with self.assertRaises(HTTPException) as ctx_up:
                process(pdf_path2, "sample.pdf", 13, "user-123")
            self.assertEqual(ctx_up.exception.status_code, 502)
            self.assertNotIn("internal stack secret", ctx_up.exception.detail)
        finally:
            shutil.rmtree(tmp2, ignore_errors=True)

    @patch("core.orchestrator.get_document_record", return_value=None)
    @patch("core.orchestrator.delete_document_record")
    @patch("core.orchestrator.embed", side_effect=RuntimeError("Embed failed"))
    @patch("core.orchestrator.record_document")
    @patch("core.orchestrator.upload_bytes")
    @patch("core.orchestrator.parse_pdf", return_value=([{"page_number": 1, "text": "Hello"}], [], 1))
    def test_process_rolls_back_document_record_when_embed_fails(
        self, mock_parse, mock_upload, mock_record, mock_embed, mock_delete_record, mock_get_record
    ):
        """process() deletes the DB row and storage objects if embed() fails after recording."""
        tmp = Path(tempfile.mkdtemp())
        pdf_path = tmp / "sample.pdf"
        pdf_path.write_bytes(b"%PDF-1.4 mock")

        try:
            with self.assertRaises(HTTPException) as ctx:
                process(pdf_path, "sample.pdf", 13, "user-123")
            self.assertEqual(ctx.exception.status_code, 502)
            mock_delete_record.assert_called_once_with("sample.pdf", "user-123")
            self.assertFalse(tmp.exists())
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    @patch("core.orchestrator.get_document_record", return_value=None)
    @patch("core.orchestrator.delete_storage_files")
    @patch("core.orchestrator.upload_bytes", side_effect=[None, ConnectionError("JSON upload failed")])
    @patch("core.orchestrator.parse_pdf", return_value=([{"page_number": 1, "text": "Hello"}], [], 1))
    def test_process_rolls_back_uploaded_files_when_second_upload_fails(
        self, mock_parse, mock_upload, mock_delete_files, mock_get_record
    ):
        """process() removes partial storage uploads if failure happens before record_document()."""
        tmp = Path(tempfile.mkdtemp())
        pdf_path = tmp / "sample.pdf"
        pdf_path.write_bytes(b"%PDF-1.4 mock")

        try:
            with self.assertRaises(HTTPException) as ctx:
                process(pdf_path, "sample.pdf", 13, "user-123")
            self.assertEqual(ctx.exception.status_code, 502)
            mock_delete_files.assert_called_once_with(["pdfs/user-123/sample.pdf"])
            self.assertFalse(tmp.exists())
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    @patch("core.orchestrator.delete_storage_files")
    @patch("core.orchestrator.delete_document_record")
    @patch("core.orchestrator.embed", side_effect=RuntimeError("Embed failed"))
    @patch("core.orchestrator.record_document")
    @patch("core.orchestrator.upload_bytes")
    @patch("core.orchestrator.get_document_record", return_value={"filename": "sample.pdf"})
    @patch("core.orchestrator.parse_pdf", return_value=([{"page_number": 1, "text": "Hello"}], [], 1))
    def test_process_does_not_delete_existing_document_on_reupload_failure(
        self, mock_parse, mock_get_record, mock_upload, mock_record, mock_embed, mock_delete_record, mock_delete_files
    ):
        """process() preserves an existing document instead of deleting it when re-upload fails."""
        tmp = Path(tempfile.mkdtemp())
        pdf_path = tmp / "sample.pdf"
        pdf_path.write_bytes(b"%PDF-1.4 mock")

        try:
            with self.assertRaises(HTTPException) as ctx:
                process(pdf_path, "sample.pdf", 13, "user-123")
            self.assertEqual(ctx.exception.status_code, 502)
            mock_delete_record.assert_not_called()
            mock_delete_files.assert_not_called()
            self.assertFalse(tmp.exists())
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


class TestAppEndpoints(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)
        cls.test_doc_name = "__ci_test_api_doc__"
        cls.user_id = "user-123"

    def setUp(self):
        app.dependency_overrides[get_current_user] = lambda: self.user_id
        app.dependency_overrides[get_verified_current_user] = lambda: self.user_id
        rate_limiter.reset()

    def tearDown(self):
        app.dependency_overrides.clear()
        rate_limiter.reset()

    def test_health_check(self):
        """GET / returns 200 with server status string without requiring auth."""
        app.dependency_overrides.clear()
        response = self.client.get("/")
        self.assertEqual(response.status_code, 200)
        self.assertIn("Bud's Backend is 200", response.text)

    def test_protected_endpoints_require_auth(self):
        """Protected endpoints return 401 when Authorization header is missing."""
        app.dependency_overrides.clear()
        self.assertEqual(self.client.get("/list_files").status_code, 401)
        self.assertEqual(self.client.get("/files/sample").status_code, 401)
        self.assertEqual(self.client.delete("/files/sample").status_code, 401)
        self.assertEqual(self.client.get("/markdown/sample").status_code, 401)
        self.assertEqual(self.client.delete("/account").status_code, 401)
        self.assertEqual(self.client.post("/ask/stream", json={"query": "hi"}).status_code, 401)
        self.assertEqual(
            self.client.post("/upload", files={"file": ("sample.pdf", b"%PDF-1.4", "application/pdf")}).status_code,
            401,
        )

    @patch("app.list_document_filenames")
    def test_list_files(self, mock_list):
        """GET /list_files returns JSON with files list from Supabase."""
        mock_list.return_value = [self.test_doc_name]
        response = self.client.get("/list_files")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertIn("files", data)
        self.assertIsInstance(data["files"], list)
        self.assertIn(self.test_doc_name, data["files"])
        mock_list.assert_called_once_with(self.user_id)

    @patch("app.list_document_filenames", side_effect=RuntimeError("DB down"))
    def test_list_files_returns_500_on_error(self, mock_list):
        """GET /list_files returns 500 without leaking raw exception text."""
        response = self.client.get("/list_files")
        self.assertEqual(response.status_code, 500)
        self.assertNotIn("DB down", response.text)

    @patch("core.doc_selector.create_signed_url")
    def test_get_file_success(self, mock_sign):
        """GET /files/{filename} returns a signed Supabase Storage URL in JSON."""
        mock_url = "https://signed.example/pdf-reader/pdfs/sample.pdf?token=xyz"
        mock_sign.return_value = mock_url
        response = self.client.get(f"/files/{self.test_doc_name}")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"url": mock_url})
        mock_sign.assert_called_once_with(f"pdfs/{self.user_id}/{self.test_doc_name}.pdf")

    @patch("core.doc_selector.get_document_record", return_value=None)
    @patch("core.doc_selector.create_signed_url", return_value=None)
    def test_get_file_not_found(self, mock_sign, mock_get_record):
        """GET /files/{filename} returns 404 for missing file in Supabase Storage."""
        response = self.client.get("/files/non_existent_file_abc")
        self.assertEqual(response.status_code, 404)

    def test_get_file_traversal_blocked(self):
        """GET /files/{filename} returns 400 when path traversal is attempted."""
        response = self.client.get("/files/..invalid_traversal")
        self.assertEqual(response.status_code, 400)

    @patch("app.delete_document_record", return_value=True)
    def test_delete_file_success(self, mock_delete):
        """DELETE /files/{filename} deletes document and returns 200."""
        response = self.client.delete(f"/files/{self.test_doc_name}")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"filename": self.test_doc_name, "status": "deleted"})
        mock_delete.assert_called_once_with(self.test_doc_name, self.user_id)

    @patch("app.delete_document_record", return_value=False)
    def test_delete_file_not_found(self, mock_delete):
        """DELETE /files/{filename} returns 404 when document does not exist."""
        response = self.client.delete("/files/non_existent_doc")
        self.assertEqual(response.status_code, 404)

    def test_delete_file_traversal_blocked(self):
        """DELETE /files/{filename} blocks path traversal attempts."""
        response = self.client.delete("/files/..invalid")
        self.assertEqual(response.status_code, 400)

    @patch("app.delete_document_record", side_effect=RuntimeError("DB down"))
    def test_delete_file_returns_502_on_supabase_error(self, mock_delete):
        """DELETE /files/{filename} returns 502 when Supabase deletion errors."""
        response = self.client.delete("/files/sample")
        self.assertEqual(response.status_code, 502)

    def test_upload_rejects_non_pdf(self):
        """POST /upload rejects files without .pdf extension."""
        files = {"file": ("malicious.txt", b"plain text", "text/plain")}
        response = self.client.post("/upload", files=files)
        self.assertEqual(response.status_code, 400)
        self.assertIn("Only PDF files are accepted", response.text)

    def test_upload_rejects_empty_or_invalid_pdf_stem(self):
        """POST /upload rejects empty or dot-only PDF stems."""
        for bad_name in (".pdf", "  .pdf", ".pdf.pdf", "..pdf"):
            files = {"file": (bad_name, b"%PDF-1.4", "application/pdf")}
            response = self.client.post("/upload", files=files)
            self.assertEqual(response.status_code, 400)
            self.assertIn("Invalid PDF filename", response.text)

    def test_upload_rejects_backslash_in_filename(self):
        """POST /upload rejects filenames containing backslashes."""
        files = {"file": ("dir\\evil.pdf", b"%PDF-1.4", "application/pdf")}
        response = self.client.post("/upload", files=files)
        self.assertEqual(response.status_code, 400)

    def test_upload_rejects_empty_file(self):
        """POST /upload rejects empty files."""
        files = {"file": ("empty.pdf", b"", "application/pdf")}
        response = self.client.post("/upload", files=files)
        self.assertEqual(response.status_code, 400)
        self.assertIn("File is empty", response.text)

    def test_upload_rejects_spoofed_pdf(self):
        """POST /upload rejects files with .pdf extension whose bytes lack %PDF- header."""
        files = {"file": ("fake.pdf", b"plain text pretending to be pdf", "application/pdf")}
        response = self.client.post("/upload", files=files)
        self.assertEqual(response.status_code, 400)
        self.assertIn("Invalid PDF file", response.text)

    @patch("app.orchestrator.process", return_value={"filename": "ok.pdf", "page_count": 1, "status": "processed"})
    @patch("app.orchestrator.save", return_value=(Path("/tmp/ok.pdf"), "ok.pdf", 10))
    def test_upload_rate_limit_returns_429_with_retry_after(self, mock_save, mock_process):
        """Second immediate upload returns 429 with Retry-After header without saving."""
        files = {"file": ("ok.pdf", b"%PDF-1.4", "application/pdf")}
        first = self.client.post("/upload", files=files)
        self.assertEqual(first.status_code, 200)

        second = self.client.post("/upload", files=files)
        self.assertEqual(second.status_code, 429)
        self.assertIn("Retry-After", second.headers)
        mock_save.assert_called_once()

    @patch("app.download_bytes", return_value=None)
    def test_markdown_endpoint_not_found(self, mock_download):
        """GET /markdown/{filename} returns 404 for missing markdown file."""
        response = self.client.get("/markdown/non_existent_doc")
        self.assertEqual(response.status_code, 404)

    def test_markdown_endpoint_traversal_blocked(self):
        """GET /markdown/{filename} returns 400 when traversal is attempted."""
        response = self.client.get("/markdown/..invalid")
        self.assertEqual(response.status_code, 400)

    @patch("app.download_bytes", side_effect=ConnectionError("Storage unreachable"))
    def test_markdown_endpoint_returns_502_on_storage_outage(self, mock_download):
        """GET /markdown/{filename} returns 502 when storage download fails."""
        response = self.client.get("/markdown/sample")
        self.assertEqual(response.status_code, 502)

    @patch("app.download_bytes", return_value=b"{bad json")
    def test_markdown_endpoint_returns_502_on_corrupted_json(self, mock_download):
        """GET /markdown/{filename} returns 502 when extracted JSON is corrupted."""
        response = self.client.get("/markdown/sample")
        self.assertEqual(response.status_code, 502)

    @patch("app.download_bytes")
    def test_markdown_endpoint_success(self, mock_download):
        """GET /markdown/{filename} returns structured pages list from Supabase Storage."""
        mock_download.return_value = json.dumps(
            [{"page_number": 1, "text": "# Test Markdown Header\nSome content"}]
        ).encode("utf-8")

        response = self.client.get("/markdown/__test_sample__")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertIn("pages", data)
        self.assertEqual(data["pages"][0]["page_number"], 1)
        self.assertIn("# Test Markdown Header", data["pages"][0]["text"])
        mock_download.assert_called_once_with(f"extracts/{self.user_id}/__test_sample__.json")

    @patch("app.orchestrator.stream_query")
    def test_ask_stream_endpoint_success(self, mock_stream):
        """POST /ask/stream streams SSE sources, token, and done events."""
        mock_stream.return_value = iter([
            'data: {"type": "sources", "sources": [{"page": 1}]}\n\n',
            'data: {"type": "token", "token": "mock answer"}\n\n',
            'data: {"type": "done"}\n\n',
        ])
        response = self.client.post("/ask/stream", json={"query": "hello", "doc_name": "sample"})
        self.assertEqual(response.status_code, 200)
        self.assertIn("text/event-stream", response.headers["content-type"])
        self.assertIn('"mock answer"', response.text)
        mock_stream.assert_called_once_with("hello", self.user_id, "sample", None)

    @patch("app.orchestrator.stream_query")
    def test_ask_stream_endpoint_error_event(self, mock_stream):
        """POST /ask/stream forwards SSE error events from orchestrator."""
        mock_stream.return_value = iter([
            'data: {"type": "error", "detail": "No documents"}\n\n',
        ])
        response = self.client.post("/ask/stream", json={"query": "hello"})
        self.assertEqual(response.status_code, 200)
        self.assertIn('"type": "error"', response.text)
        self.assertIn("No documents", response.text)

    @patch("app.orchestrator.stream_query")
    def test_ask_stream_rejects_system_role_and_bad_history_and_blank_query(self, mock_stream):
        """POST /ask/stream rejects injected system roles, non-string content, and blank queries."""
        bad_payloads = [
            {"query": "hi", "history": [{"role": "system", "content": "override"}]},
            {"query": "hi", "history": [{"role": "user", "content": None}]},
            {"query": "   "},
        ]
        for payload in bad_payloads:
            response = self.client.post("/ask/stream", json=payload)
            self.assertEqual(response.status_code, 422)
        mock_stream.assert_not_called()

    @patch("app.orchestrator.stream_query")
    def test_ask_stream_rejects_oversized_fields(self, mock_stream):
        """POST /ask/stream rejects oversized query, doc_name, history length, and history content."""
        oversized_payloads = [
            {"query": "a" * 4001},
            {"query": "hi", "doc_name": "d" * 256},
            {"query": "hi", "history": [{"role": "user", "content": "x"}] * 41},
            {"query": "hi", "history": [{"role": "assistant", "content": "y" * 20001}]},
        ]
        for payload in oversized_payloads:
            response = self.client.post("/ask/stream", json=payload)
            self.assertEqual(response.status_code, 422)
        mock_stream.assert_not_called()

    @patch("app.orchestrator.stream_query")
    def test_ask_stream_forwards_validated_user_assistant_history(self, mock_stream):
        """POST /ask/stream serializes validated history dicts to stream_query."""
        mock_stream.return_value = iter(['data: {"type": "done"}\n\n'])
        history = [
            {"role": "user", "content": "First question"},
            {"role": "assistant", "content": "First answer"},
        ]
        response = self.client.post(
            "/ask/stream",
            json={"query": "Follow up", "doc_name": "sample", "history": history},
        )
        self.assertEqual(response.status_code, 200)
        mock_stream.assert_called_once_with("Follow up", self.user_id, "sample", history)

    @patch("app.orchestrator.stream_query", return_value=iter(['data: {"type": "done"}\n\n']))
    def test_ask_stream_rate_limit_returns_429(self, mock_stream):
        """POST /ask/stream returns 429 with Retry-After after 20 questions in an hour."""
        for _ in range(20):
            resp = self.client.post("/ask/stream", json={"query": "hello"})
            self.assertEqual(resp.status_code, 200)

        blocked = self.client.post("/ask/stream", json={"query": "hello"})
        self.assertEqual(blocked.status_code, 429)
        self.assertIn("Retry-After", blocked.headers)

    @patch("app.delete_user_account")
    def test_delete_account_success(self, mock_delete_account):
        """DELETE /account deletes user assets/account and clears user rate-limit state."""
        rate_limiter.check_chat(self.user_id)
        response = self.client.delete("/account")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "deleted"})
        mock_delete_account.assert_called_once_with(self.user_id)
        self.assertFalse(rate_limiter.has_in_flight_upload(self.user_id))
        self.assertNotIn(self.user_id, rate_limiter._chats)

    @patch("app.delete_user_account")
    def test_delete_account_returns_409_during_in_flight_upload(self, mock_delete_account):
        """DELETE /account returns 409 when user currently has an upload in flight."""
        rate_limiter.reserve_upload(self.user_id)
        response = self.client.delete("/account")
        self.assertEqual(response.status_code, 409)
        mock_delete_account.assert_not_called()

    @patch("app.delete_user_account", side_effect=ConfigurationError("secret key missing"))
    def test_delete_account_returns_500_on_configuration_error(self, mock_delete_account):
        """DELETE /account returns 500 without leaking config details."""
        response = self.client.delete("/account")
        self.assertEqual(response.status_code, 500)
        self.assertNotIn("secret key missing", response.text)

    @patch("app.delete_user_account", side_effect=RuntimeError("internal stack"))
    def test_delete_account_returns_502_on_supabase_error(self, mock_delete_account):
        """DELETE /account returns 502 without leaking internal error details and releases lock."""
        response = self.client.delete("/account")
        self.assertEqual(response.status_code, 502)
        self.assertNotIn("internal stack", response.text)

        # Retry is not stuck behind a stale deletion lock
        retry = self.client.delete("/account")
        self.assertEqual(retry.status_code, 502)

    @patch("app.delete_user_account")
    def test_upload_returns_409_while_account_deletion_in_progress(self, mock_delete_account):
        """POST /upload returns 409 when account deletion is currently in progress."""
        rate_limiter.reserve_account_deletion(self.user_id)
        try:
            files = {"file": ("ok.pdf", b"%PDF-1.4", "application/pdf")}
            response = self.client.post("/upload", files=files)
            self.assertEqual(response.status_code, 409)
        finally:
            rate_limiter.finish_account_deletion(self.user_id, deleted=False)

    def test_upload_cancellation_during_process_keeps_lock_until_thread_finishes(self):
        """Client disconnect mid-process keeps in-flight lock until worker thread completes."""
        from app import upload

        started = threading.Event()
        allow_finish = threading.Event()
        finished = threading.Event()

        def slow_process(pdf_path, filename, file_size, user_id):
            started.set()
            allow_finish.wait(timeout=5)
            finished.set()
            return {"filename": filename, "page_count": 1, "status": "processed"}

        async def run_scenario():
            with patch("app.orchestrator.save", return_value=(Path("/tmp/slow.pdf"), "slow.pdf", 10)), \
                 patch("app.orchestrator.process", side_effect=slow_process):
                task = asyncio.create_task(upload(file=MagicMock(), user_id=self.user_id))
                while not started.is_set():
                    await asyncio.sleep(0.01)

                task.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await task

                self.assertTrue(rate_limiter.has_in_flight_upload(self.user_id))
                allow_finish.set()
                while not finished.is_set():
                    await asyncio.sleep(0.01)
                # Let the worker thread's finally block release the lock
                for _ in range(50):
                    if not rate_limiter.has_in_flight_upload(self.user_id):
                        break
                    await asyncio.sleep(0.01)

        asyncio.run(run_scenario())
        self.assertFalse(rate_limiter.has_in_flight_upload(self.user_id))
        # Completed upload still counts toward cooldown
        files = {"file": ("ok.pdf", b"%PDF-1.4", "application/pdf")}
        self.assertEqual(self.client.post("/upload", files=files).status_code, 429)


class TestStreamQueryCitations(unittest.TestCase):
    @patch("core.orchestrator.stream_response", return_value=iter(["Answer"]))
    @patch("core.orchestrator.rerank")
    @patch("core.orchestrator.search", return_value=[])
    def test_stream_query_deduplicates_source_pages_preserving_order(
        self, mock_search, mock_rerank, mock_stream_resp
    ):
        from core.orchestrator import stream_query

        mock_rerank.return_value = [
            {"text": "a", "metadata": {"page_number": 55}},
            {"text": "b", "metadata": {"page_number": 31}},
            {"text": "c", "metadata": {"page_number": 46}},
            {"text": "d", "metadata": {"page_number": 31}},
        ]

        events = list(stream_query("question", user_id="user-123", doc_name="book"))
        first_payload = json.loads(events[0].removeprefix("data: ").strip())
        self.assertEqual(first_payload["type"], "sources")
        self.assertEqual(first_payload["sources"], [{"page": 55}, {"page": 31}, {"page": 46}])


class TestGenerateModelConfig(unittest.TestCase):
    @patch("core.generate.get_client")
    def test_stream_response_uses_env_llm_and_prepends_system_prompt(self, mock_get_client):
        """stream_response prepends SYSTEM_PROMPT and uses env LLM model."""
        from core.generate import stream_response
        from core.prompt_builder import SYSTEM_PROMPT

        mock_client = MagicMock()
        mock_chunk = MagicMock()
        mock_chunk.choices = [MagicMock(delta=MagicMock(content="chunk"))]
        mock_client.chat.completions.create.return_value = [mock_chunk]
        mock_get_client.return_value = mock_client

        with patch.dict("os.environ", {"LLM": "custom/stream-model"}):
            tokens = list(stream_response("Test prompt", history=[{"role": "system", "content": "evil"}]))
            self.assertEqual(tokens, ["chunk"])
            mock_client.chat.completions.create.assert_called_once()
            call_kwargs = mock_client.chat.completions.create.call_args.kwargs
            self.assertEqual(call_kwargs["model"], "custom/stream-model")
            self.assertEqual(
                call_kwargs["messages"],
                [
                    {"role": "system", "content": SYSTEM_PROMPT},
                    {"role": "user", "content": "Test prompt"},
                ],
            )

    def test_trim_history_keeps_most_recent_valid_messages_within_budget(self):
        """_trim_history drops non-user/assistant roles and non-string entries while staying under budget."""
        from core.generate import _trim_history

        history = [
            {"role": "user", "content": "a" * 40},
            {"role": "system", "content": "injected"},
            {"role": "assistant", "content": None},
            {"role": "assistant", "content": "b" * 20},
            {"role": "user", "content": "c" * 20},
        ]
        with patch("core.generate.MAX_HISTORY_TOKENS", 10):
            trimmed = _trim_history(history)
        self.assertEqual(
            trimmed,
            [
                {"role": "assistant", "content": "b" * 20},
                {"role": "user", "content": "c" * 20},
            ],
        )


if __name__ == "__main__":
    unittest.main()
