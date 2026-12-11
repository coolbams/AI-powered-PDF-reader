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
        self.assertEqual(call_order, ["storage_delete", "db_delete"])
        mock_del_files.assert_called_once_with(["pdfs/user-123/report.pdf", "extracts/user-123/report.json"])
        mock_table.delete.return_value.eq.assert_called_once_with("user_id", "user-123")
        mock_table.delete.return_value.eq.return_value.eq.assert_called_once_with("filename", "report.pdf")

    def test_delete_document_record_raises_when_db_delete_fails_after_storage_delete(self):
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
             patch("core.supabase_service.delete_storage_files", return_value=True) as mock_del_files:
            with self.assertRaises(RuntimeError):
                supabase_service.delete_document_record("report", "user-123")

        mock_del_files.assert_called_once_with(["pdfs/user-123/report.pdf", "extracts/user-123/report.json"])

    def test_delete_document_record_returns_false_when_missing(self):
        mock_client = MagicMock()
        with patch("core.supabase_service.get_supabase_client", return_value=mock_client), \
             patch("core.supabase_service.get_document_record", return_value=None):
            result = supabase_service.delete_document_record("missing", "user-123")

        self.assertFalse(result)
        mock_client.table.assert_not_called()

    def test_delete_document_record_raises_and_keeps_db_when_storage_delete_fails(self):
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

        mock_table.delete.assert_not_called()

    def test_list_storage_prefix_paginates_skips_folders_and_handles_not_found(self):
        mock_client = MagicMock()
        mock_bucket = MagicMock()
        mock_client.storage.from_.return_value = mock_bucket

        first_page = [{"name": f"file_{i}.pdf", "id": f"id_{i}"} for i in range(99)]
        first_page.append({"name": "nested-folder", "id": None})
        second_page = [{"name": "file_99.pdf", "id": "id_99"}, {"name": "file_100.pdf", "id": "id_100"}]
        mock_bucket.list.side_effect = [first_page, second_page]

        with patch("core.supabase_service.get_supabase_client", return_value=mock_client):
            paths = supabase_service.list_storage_prefix("/pdfs/user-123/")

        self.assertEqual(len(paths), 101)
        self.assertEqual(paths[0], "pdfs/user-123/file_0.pdf")
        self.assertEqual(paths[-1], "pdfs/user-123/file_100.pdf")
        self.assertNotIn("pdfs/user-123/nested-folder", paths)
        self.assertEqual(mock_bucket.list.call_count, 2)
        self.assertEqual(mock_bucket.list.call_args_list[0][0], ("pdfs/user-123", {"limit": 100, "offset": 0}))
        self.assertEqual(mock_bucket.list.call_args_list[1][0], ("pdfs/user-123", {"limit": 100, "offset": 100}))

        mock_bucket.list.side_effect = RuntimeError("404 Not Found")
        with patch("core.supabase_service.get_supabase_client", return_value=mock_client):
            self.assertEqual(supabase_service.list_storage_prefix("pdfs/missing"), [])

        mock_bucket.list.side_effect = ConnectionError("Storage unreachable")
        with patch("core.supabase_service.get_supabase_client", return_value=mock_client):
            with self.assertRaises(ConnectionError):
                supabase_service.list_storage_prefix("pdfs/user-123")

    def test_delete_storage_files_batches_large_lists(self):
        mock_client = MagicMock()
        mock_bucket = MagicMock()
        mock_client.storage.from_.return_value = mock_bucket

        paths = [f"/pdfs/user-123/doc_{i}.pdf" for i in range(120)] + ["pdfs/user-123/doc_0.pdf"]
        with patch("core.supabase_service.get_supabase_client", return_value=mock_client):
            ok = supabase_service.delete_storage_files(paths)

        self.assertTrue(ok)
        self.assertEqual(mock_bucket.remove.call_count, 2)
        self.assertEqual(len(mock_bucket.remove.call_args_list[0][0][0]), 100)
        self.assertEqual(len(mock_bucket.remove.call_args_list[1][0][0]), 20)

    def test_delete_user_account_cleans_storage_before_auth_delete(self):
        call_order = []
        mock_client = MagicMock()
        mock_table = MagicMock()
        mock_client.table.return_value = mock_table
        mock_table.select.return_value.eq.return_value.execute.return_value = MagicMock(
            data=[
                {
                    "file_path": "pdfs/user-123/report.pdf",
                    "json_extract_path": "extracts/user-123/report.json",
                }
            ]
        )
        mock_client.auth.admin.delete_user.side_effect = lambda *args, **kwargs: call_order.append("auth_delete")

        with patch("core.supabase_service.get_supabase_client", return_value=mock_client), \
             patch(
                 "core.supabase_service.list_storage_prefix",
                 side_effect=[
                     ["pdfs/user-123/report.pdf", "pdfs/user-123/orphan.pdf"],
                     ["extracts/user-123/report.json"],
                 ],
             ), \
             patch(
                 "core.supabase_service.delete_storage_files",
                 side_effect=lambda paths: call_order.append(("storage_delete", paths)) or True,
             ) as mock_del_files:
            supabase_service.delete_user_account("user-123")

        self.assertEqual(call_order[0][0], "storage_delete")
        self.assertEqual(call_order[1], "auth_delete")
        mock_del_files.assert_called_once_with([
            "pdfs/user-123/report.pdf",
            "extracts/user-123/report.json",
            "pdfs/user-123/orphan.pdf",
        ])
        mock_client.auth.admin.delete_user.assert_called_once_with("user-123", should_soft_delete=False)

    def test_delete_user_account_aborts_auth_delete_when_storage_fails(self):
        mock_client = MagicMock()
        mock_table = MagicMock()
        mock_client.table.return_value = mock_table
        mock_table.select.return_value.eq.return_value.execute.return_value = MagicMock(
            data=[{"file_path": "pdfs/user-123/report.pdf", "json_extract_path": None}]
        )

        with patch("core.supabase_service.get_supabase_client", return_value=mock_client), \
             patch("core.supabase_service.list_storage_prefix", return_value=[]), \
             patch("core.supabase_service.delete_storage_files", return_value=False):
            with self.assertRaises(RuntimeError):
                supabase_service.delete_user_account("user-123")

        mock_client.auth.admin.delete_user.assert_not_called()

    def test_delete_user_account_succeeds_with_no_files(self):
        mock_client = MagicMock()
        mock_table = MagicMock()
        mock_client.table.return_value = mock_table
        mock_table.select.return_value.eq.return_value.execute.return_value = MagicMock(data=[])

        with patch("core.supabase_service.get_supabase_client", return_value=mock_client), \
             patch("core.supabase_service.list_storage_prefix", return_value=[]), \
             patch("core.supabase_service.delete_storage_files") as mock_del_files:
            supabase_service.delete_user_account("user-123")

        mock_del_files.assert_not_called()
        mock_client.auth.admin.delete_user.assert_called_once_with("user-123", should_soft_delete=False)


if __name__ == "__main__":
    unittest.main()
