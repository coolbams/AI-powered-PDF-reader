import unittest
from unittest.mock import patch
from fastapi import HTTPException

from core.doc_selector import set_document


class TestDocSelector(unittest.TestCase):
    def setUp(self):
        self.user_id = "user-123"
        self.test_pdf_name = "__ci_test_dummy_doc__"
        self.mock_url = "https://signed.example/pdf-reader/pdfs/sample.pdf?token=abc"

    @patch("core.doc_selector.create_signed_url")
    def test_valid_file_without_extension(self, mock_sign):
        """Requesting filename without .pdf returns signed URL dict."""
        mock_sign.return_value = self.mock_url
        response = set_document(self.test_pdf_name, self.user_id)
        self.assertEqual(response, {"url": self.mock_url})
        mock_sign.assert_called_once_with(f"pdfs/{self.user_id}/{self.test_pdf_name}.pdf")

    @patch("core.doc_selector.create_signed_url")
    def test_valid_file_with_extension(self, mock_sign):
        """Requesting filename with .pdf returns signed URL dict."""
        mock_sign.return_value = self.mock_url
        response = set_document(f"{self.test_pdf_name}.pdf", self.user_id)
        self.assertEqual(response, {"url": self.mock_url})
        mock_sign.assert_called_once_with(f"pdfs/{self.user_id}/{self.test_pdf_name}.pdf")

    @patch("core.doc_selector.get_document_record", return_value=None)
    @patch("core.doc_selector.create_signed_url", return_value=None)
    def test_file_not_found(self, mock_sign, mock_get_record):
        """Requesting a nonexistent file raises 404."""
        with self.assertRaises(HTTPException) as ctx:
            set_document("nonexistent_file_xyz_123", self.user_id)
        self.assertEqual(ctx.exception.status_code, 404)

    @patch("core.doc_selector.get_document_record", return_value={"file_path": "pdfs/user-123/REPORT.PDF"})
    @patch("core.doc_selector.create_signed_url")
    def test_fallback_to_document_record_file_path(self, mock_sign, mock_get_record):
        """Falls back to stored file_path (e.g. uppercase .PDF) when lowercase lookup misses."""
        mock_sign.side_effect = [None, self.mock_url]
        response = set_document("REPORT", self.user_id)
        self.assertEqual(response, {"url": self.mock_url})
        self.assertEqual(mock_sign.call_args_list[0][0][0], f"pdfs/{self.user_id}/REPORT.pdf")
        self.assertEqual(mock_sign.call_args_list[1][0][0], f"pdfs/{self.user_id}/REPORT.PDF")

    def test_path_traversal_dot_dot_blocked(self):
        """Directory traversal using .. is rejected with 400."""
        with self.assertRaises(HTTPException) as ctx:
            set_document("../../app.py", self.user_id)
        self.assertEqual(ctx.exception.status_code, 400)

    def test_path_traversal_absolute_slash_blocked(self):
        """Directory traversal using root slash is rejected with 400."""
        with self.assertRaises(HTTPException) as ctx:
            set_document("/etc/passwd", self.user_id)
        self.assertEqual(ctx.exception.status_code, 400)

    @patch("core.doc_selector.create_signed_url", side_effect=ConnectionError("Storage unreachable"))
    def test_storage_outage_raises_502(self, mock_sign):
        """Upstream storage failure raises 502 instead of 404 or 500."""
        with self.assertRaises(HTTPException) as ctx:
            set_document(self.test_pdf_name, self.user_id)
        self.assertEqual(ctx.exception.status_code, 502)

    @patch("core.doc_selector.get_document_record", side_effect=ConnectionError("DB unreachable"))
    @patch("core.doc_selector.create_signed_url", return_value=None)
    def test_db_outage_on_fallback_raises_502(self, mock_sign, mock_get_record):
        """Database failure during fallback lookup raises 502 instead of 404."""
        with self.assertRaises(HTTPException) as ctx:
            set_document(self.test_pdf_name, self.user_id)
        self.assertEqual(ctx.exception.status_code, 502)


if __name__ == "__main__":
    unittest.main()
