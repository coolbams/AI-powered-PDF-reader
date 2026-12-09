import unittest
from unittest.mock import MagicMock, patch
from pathlib import Path
import json

from core import supabase_service


class TestSupabaseService(unittest.TestCase):

    def setUp(self):
        # Reset cached client between tests
        supabase_service._supabase_client = None

    def test_require_supabase_raises_when_disabled(self):
        from core.exceptions import ConfigurationError
        with patch.object(supabase_service, "SUPABASE_URL", None):
            with self.assertRaises(ConfigurationError):
                supabase_service.require_supabase()

    def test_is_supabase_enabled_false_when_placeholder(self):
        with patch.object(supabase_service, "SUPABASE_URL", "https://your-project-ref.supabase.co"), \
             patch.object(supabase_service, "SUPABASE_KEY", "your-supabase-key"):
            self.assertFalse(supabase_service.is_supabase_enabled())

    def test_is_supabase_enabled_true_when_valid(self):
        with patch.object(supabase_service, "SUPABASE_URL", "https://abcxyz.supabase.co"), \
             patch.object(supabase_service, "SUPABASE_KEY", "sb_valid_service_role_key"):
            self.assertTrue(supabase_service.is_supabase_enabled())

    @patch("core.supabase_service.is_supabase_enabled", return_value=True)
    def test_upload_and_download_bytes_mocked(self, mock_enabled):
        mock_client = MagicMock()
        mock_storage = MagicMock()
        mock_bucket = MagicMock()

        mock_client.storage = mock_storage
        mock_storage.from_.return_value = mock_bucket
        mock_bucket.download.return_value = b"sample pdf content"

        with patch("core.supabase_service.get_supabase_client", return_value=mock_client):
            # Test upload
            uploaded_path = supabase_service.upload_bytes("pdfs/test.pdf", b"sample pdf content", "application/pdf")
            self.assertEqual(uploaded_path, "pdfs/test.pdf")
            mock_bucket.upload.assert_called_once()

            # Test download
            content = supabase_service.download_bytes("pdfs/test.pdf")
            self.assertEqual(content, b"sample pdf content")
            mock_bucket.download.assert_called_once_with("pdfs/test.pdf")

    @patch("core.supabase_service.is_supabase_enabled", return_value=True)
    def test_record_and_get_document(self, mock_enabled):
        mock_client = MagicMock()
        mock_table = MagicMock()
        mock_client.table.return_value = mock_table

        mock_res = MagicMock()
        mock_res.data = [{
            "user_id": "user-123",
            "filename": "test.pdf",
            "file_path": "pdfs/user-123/test.pdf",
            "page_count": 5
        }]
        mock_table.upsert.return_value.execute.return_value = mock_res
        mock_table.select.return_value.eq.return_value.in_.return_value.limit.return_value.execute.return_value = mock_res

        with patch("core.supabase_service.get_supabase_client", return_value=mock_client):
            rec = supabase_service.record_document(
                user_id="user-123",
                filename="test.pdf",
                file_path="pdfs/user-123/test.pdf",
                page_count=5
            )
            self.assertEqual(rec["filename"], "test.pdf")
            self.assertEqual(rec["page_count"], 5)
            self.assertEqual(mock_table.upsert.call_args.kwargs["on_conflict"], "user_id,filename")

            fetched = supabase_service.get_document_record("test.pdf", "user-123")
            self.assertIsNotNone(fetched)
            self.assertEqual(fetched["filename"], "test.pdf")
            mock_table.select.return_value.eq.assert_called_with("user_id", "user-123")
            mock_table.select.return_value.eq.return_value.in_.assert_called_with("filename", ["test.pdf", "test"])

    @patch("core.supabase_service.is_supabase_enabled", return_value=True)
    def test_list_document_filenames(self, mock_enabled):
        mock_client = MagicMock()
        mock_table = MagicMock()
        mock_client.table.return_value = mock_table

        mock_res = MagicMock()
        mock_res.data = [
            {"filename": "document_a.pdf"},
            {"filename": "document_b.pdf"},
            {"filename": "Ch. 2.1.PDF"},
        ]
        mock_table.select.return_value.eq.return_value.order.return_value.execute.return_value = mock_res

        with patch("core.supabase_service.get_supabase_client", return_value=mock_client):
            names = supabase_service.list_document_filenames("user-123")
            self.assertEqual(names, ["document_a", "document_b", "Ch. 2.1"])
            mock_table.select.return_value.eq.assert_called_with("user_id", "user-123")

    @patch("core.supabase_service.is_supabase_enabled", return_value=True)
    def test_create_signed_url_returns_url_and_handles_errors(self, mock_enabled):
        mock_client = MagicMock()
        mock_bucket = MagicMock()
        mock_client.storage.from_.return_value = mock_bucket
        mock_bucket.create_signed_url.return_value = {"signedURL": "https://signed.example/doc.pdf"}

        with patch("core.supabase_service.get_supabase_client", return_value=mock_client):
            url = supabase_service.create_signed_url("/pdfs/doc.pdf", expires_in=120)
            self.assertEqual(url, "https://signed.example/doc.pdf")
            mock_bucket.create_signed_url.assert_called_once_with("pdfs/doc.pdf", 120)

            mock_bucket.create_signed_url.side_effect = RuntimeError("not found")
            self.assertIsNone(supabase_service.create_signed_url("pdfs/missing.pdf"))

            mock_bucket.create_signed_url.side_effect = ConnectionError("Storage unreachable")
            with self.assertRaises(ConnectionError):
                supabase_service.create_signed_url("pdfs/doc.pdf")

            mock_bucket.download.side_effect = RuntimeError("404 Not Found")
            self.assertIsNone(supabase_service.download_bytes("pdfs/missing.pdf"))

            mock_bucket.download.side_effect = ConnectionError("Storage unreachable")
            with self.assertRaises(ConnectionError):
                supabase_service.download_bytes("pdfs/doc.pdf")

    @patch("core.supabase_service.is_supabase_enabled", return_value=True)
    def test_list_document_filenames_raises_on_error(self, mock_enabled):
        mock_client = MagicMock()
        mock_client.table.side_effect = RuntimeError("Supabase outage")

        with patch("core.supabase_service.get_supabase_client", return_value=mock_client):
            with self.assertRaises(RuntimeError):
                supabase_service.list_document_filenames("user-123")

    def test_delete_document_record_deletes_storage_and_resolved_filename(self):
        call_order = []
        mock_client = MagicMock()
        mock_table = MagicMock()
        mock_client.table.return_value = mock_table
        mock_table.delete.return_value.eq.return_value.eq.return_value.execute.side_effect = (
            lambda: call_order.append("db_delete") or MagicMock()
        )

        doc = {
            "filename": "report.pdf",
            "file_path": "pdfs/user-123/report.pdf",
            "json_extract_path": "extracts/user-123/report.json",
        }
        with patch("core.supabase_service.get_supabase_client", return_value=mock_client), \
             patch("core.supabase_service.get_document_record", return_value=doc), \
             patch("core.supabase_service.delete_storage_files", side_effect=lambda paths: call_order.append("storage_delete") or True) as mock_del_files:
            result = supabase_service.delete_document_record("report", "user-123")

        self.assertTrue(result)
        self.assertEqual(call_order, ["db_delete", "storage_delete"])
        mock_del_files.assert_called_once_with(["pdfs/user-123/report.pdf", "extracts/user-123/report.json"])
        mock_table.delete.return_value.eq.assert_called_once_with("user_id", "user-123")
        mock_table.delete.return_value.eq.return_value.eq.assert_called_once_with("filename", "report.pdf")

    def test_delete_document_record_raises_and_keeps_storage_when_db_delete_fails(self):
        mock_client = MagicMock()
        mock_table = MagicMock()
        mock_client.table.return_value = mock_table
        mock_table.delete.return_value.eq.return_value.eq.return_value.execute.side_effect = RuntimeError("DB delete failed")

        doc = {
            "filename": "report.pdf",
            "file_path": "pdfs/user-123/report.pdf",
            "json_extract_path": "extracts/user-123/report.json",
        }
        with patch("core.supabase_service.get_supabase_client", return_value=mock_client), \
             patch("core.supabase_service.get_document_record", return_value=doc), \
             patch("core.supabase_service.delete_storage_files") as mock_del_files:
            with self.assertRaises(RuntimeError):
                supabase_service.delete_document_record("report", "user-123")

        mock_del_files.assert_not_called()

    def test_delete_document_record_returns_false_when_missing(self):
        mock_client = MagicMock()
        with patch("core.supabase_service.get_supabase_client", return_value=mock_client), \
             patch("core.supabase_service.get_document_record", return_value=None):
            result = supabase_service.delete_document_record("missing", "user-123")

        self.assertFalse(result)
        mock_client.table.assert_not_called()

    def test_delete_document_record_raises_when_storage_delete_fails(self):
        mock_client = MagicMock()
        mock_table = MagicMock()
        mock_client.table.return_value = mock_table
        doc = {
            "filename": "report.pdf",
            "file_path": "pdfs/user-123/report.pdf",
            "json_extract_path": "extracts/user-123/report.json",
        }
        with patch("core.supabase_service.get_supabase_client", return_value=mock_client), \
             patch("core.supabase_service.get_document_record", return_value=doc), \
             patch("core.supabase_service.delete_storage_files", return_value=False):
            with self.assertRaises(RuntimeError):
                supabase_service.delete_document_record("report", "user-123")


if __name__ == "__main__":
    unittest.main()
