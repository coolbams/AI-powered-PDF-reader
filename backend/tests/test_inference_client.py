import os
import unittest
from unittest.mock import MagicMock, patch

import httpx

from core import inference_client
from core.exceptions import ConfigurationError
from core.inference_client import BGE_QUERY_PREFIX, embed_texts, rerank_texts


class TestInferenceClient(unittest.TestCase):
    def setUp(self):
        inference_client._http_client = None

    def tearDown(self):
        inference_client._http_client = None

    def test_missing_config_raises_configuration_error(self):
        for bad_id in ("", "your-cloudflare-account-id"):
            with patch.dict(
                os.environ,
                {"CLOUDFLARE_ACCOUNT_ID": bad_id, "CLOUDFLARE_API_TOKEN": "cf-token"},
            ):
                with self.assertRaises(ConfigurationError):
                    embed_texts(["hello"])

        for bad_token in ("", "your-cloudflare-api-token"):
            with patch.dict(
                os.environ,
                {"CLOUDFLARE_ACCOUNT_ID": "acct-123", "CLOUDFLARE_API_TOKEN": bad_token},
            ):
                with self.assertRaises(ConfigurationError):
                    embed_texts(["hello"])

    @patch("core.inference_client.get_http_client")
    def test_embed_texts_empty_skips_http(self, mock_get_client):
        self.assertEqual(embed_texts([]), [])
        mock_get_client.assert_not_called()

    @patch("core.inference_client.EMBED_BATCH_SIZE", 2)
    @patch("core.inference_client.get_http_client")
    def test_embed_texts_batches_documents_and_prefixes_queries(self, mock_get_client):
        mock_client = MagicMock()
        res1 = MagicMock()
        res1.json.return_value = {"success": True, "result": {"data": [[0.1], [0.2]]}}
        res2 = MagicMock()
        res2.json.return_value = {"success": True, "result": {"data": [[0.3]]}}
        res_query = MagicMock()
        res_query.json.return_value = {"success": True, "result": {"data": [[0.9]]}}
        mock_client.post.side_effect = [res1, res2, res_query]
        mock_get_client.return_value = mock_client

        with patch.dict(
            os.environ,
            {"CLOUDFLARE_ACCOUNT_ID": "acct-123", "CLOUDFLARE_API_TOKEN": "cf-token"},
        ):
            vectors = embed_texts(["a", "b", "c"], mode="document")
            q_vectors = embed_texts(["what is this?"], mode="query")

        self.assertEqual(vectors, [[0.1], [0.2], [0.3]])
        self.assertEqual(q_vectors, [[0.9]])
        self.assertEqual(mock_client.post.call_count, 3)

        first_call = mock_client.post.call_args_list[0]
        self.assertEqual(
            first_call.args[0],
            "https://api.cloudflare.com/client/v4/accounts/acct-123/ai/run/@cf/baai/bge-small-en-v1.5",
        )
        self.assertEqual(first_call.kwargs["json"], {"text": ["a", "b"]})
        self.assertEqual(first_call.kwargs["headers"], {"Authorization": "Bearer cf-token"})

        query_call = mock_client.post.call_args_list[2]
        self.assertEqual(
            query_call.kwargs["json"],
            {"text": [f"{BGE_QUERY_PREFIX}what is this?"]},
        )

    @patch("core.inference_client.get_http_client")
    def test_embed_texts_raises_on_length_mismatch_api_failure_or_http_error(self, mock_get_client):
        mock_client = MagicMock()
        bad_len = MagicMock()
        bad_len.json.return_value = {"success": True, "result": {"data": [[0.1]]}}
        api_fail = MagicMock()
        api_fail.json.return_value = {"success": False, "errors": [{"message": "quota exceeded"}]}
        err_res = MagicMock()
        err_res.raise_for_status.side_effect = httpx.HTTPStatusError(
            "429", request=MagicMock(), response=MagicMock(status_code=429)
        )
        mock_client.post.side_effect = [bad_len, api_fail, err_res]
        mock_get_client.return_value = mock_client

        with patch.dict(
            os.environ,
            {"CLOUDFLARE_ACCOUNT_ID": "acct-123", "CLOUDFLARE_API_TOKEN": "cf-token"},
        ):
            with self.assertRaises(RuntimeError):
                embed_texts(["a", "b"])
            with self.assertRaises(RuntimeError):
                embed_texts(["a"])
            with self.assertRaises(httpx.HTTPStatusError):
                embed_texts(["a"])

    @patch("core.inference_client.get_http_client")
    def test_rerank_texts_empty_and_maps_sorted_indices(self, mock_get_client):
        self.assertEqual(rerank_texts("q", []), [])
        mock_get_client.assert_not_called()

        mock_client = MagicMock()
        ok_res = MagicMock()
        ok_res.json.return_value = {
            "success": True,
            "result": {
                "response": [
                    {"id": 0, "score": 0.2},
                    {"id": 2, "score": 0.95},
                    {"id": 1, "score": 0.7},
                ]
            },
        }
        mock_client.post.return_value = ok_res
        mock_get_client.return_value = mock_client

        with patch.dict(
            os.environ,
            {"CLOUDFLARE_ACCOUNT_ID": "acct-123", "CLOUDFLARE_API_TOKEN": "cf-token"},
        ):
            results = rerank_texts("question", ["d0", "d1", "d2"], top_k=2)

        self.assertEqual(
            results,
            [{"index": 2, "score": 0.95}, {"index": 1, "score": 0.7}],
        )
        mock_client.post.assert_called_once_with(
            "https://api.cloudflare.com/client/v4/accounts/acct-123/ai/run/@cf/baai/bge-reranker-base",
            json={
                "query": "question",
                "contexts": [{"text": "d0"}, {"text": "d1"}, {"text": "d2"}],
                "top_k": 2,
            },
            headers={"Authorization": "Bearer cf-token"},
        )


if __name__ == "__main__":
    unittest.main()
