import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import MagicMock, patch


class TestLazyLoading(unittest.TestCase):
    def setUp(self):
        import core.embeddings as embeddings
        import core.reranker as reranker

        embeddings._embed_model = None
        reranker._model = None

    def tearDown(self):
        import core.embeddings as embeddings
        import core.reranker as reranker

        embeddings._embed_model = None
        reranker._model = None

    def test_reranker_module_lazy_by_default(self):
        """core.reranker should have _model as None until get_reranker_model is invoked."""
        import core.reranker as reranker

        result = reranker.rerank("query", [])
        self.assertEqual(result, [])
        self.assertIsNone(reranker._model)

    def test_reranker_loads_when_needed(self):
        """Calling get_reranker_model should load and cache the model."""
        import core.reranker as reranker

        with patch("core.reranker.CrossEncoder") as mock_cls:
            mock_instance = MagicMock()
            mock_cls.return_value = mock_instance

            model = reranker.get_reranker_model()
            self.assertEqual(model, mock_instance)
            mock_cls.assert_called_once()

            model2 = reranker.get_reranker_model()
            self.assertEqual(model2, mock_instance)
            self.assertEqual(mock_cls.call_count, 1)

    def test_reranker_initializes_once_across_concurrent_threads(self):
        """Concurrent cold-start callers should instantiate CrossEncoder only once."""
        import core.reranker as reranker

        mock_instance = MagicMock()

        def slow_init(*args, **kwargs):
            time.sleep(0.02)
            return mock_instance

        with patch("core.reranker.CrossEncoder", side_effect=slow_init) as mock_cls:
            with ThreadPoolExecutor(max_workers=4) as pool:
                results = list(pool.map(lambda _: reranker.get_reranker_model(), range(4)))

        self.assertEqual(mock_cls.call_count, 1)
        for res in results:
            self.assertIs(res, mock_instance)

    def test_retrieval_module_lazy_by_default(self):
        """core.retrieval should have _embed_model as None until requested."""
        import core.retrieval as retrieval

        retrieval_instance = retrieval.Retrieval()
        self.assertIsNone(retrieval_instance._embed_model)

    def test_retrieval_and_embeddings_share_singleton(self):
        """get_embed_model in retrieval and embeddings should share one EmbeddingModel instance."""
        import core.embeddings as embeddings
        import core.retrieval as retrieval

        with patch("core.embeddings.EmbeddingModel") as mock_cls:
            mock_instance = MagicMock()
            mock_cls.return_value = mock_instance

            model1 = retrieval.get_embed_model()
            model2 = embeddings.get_embed_model()
            self.assertIs(model1, mock_instance)
            self.assertIs(model2, model1)
            mock_cls.assert_called_once()

    def test_embeddings_initializes_once_across_concurrent_threads(self):
        """Concurrent cold-start callers should instantiate EmbeddingModel only once."""
        import core.embeddings as embeddings

        mock_instance = MagicMock()

        def slow_init(*args, **kwargs):
            time.sleep(0.02)
            return mock_instance

        with patch("core.embeddings.EmbeddingModel", side_effect=slow_init) as mock_cls:
            with ThreadPoolExecutor(max_workers=4) as pool:
                results = list(pool.map(lambda _: embeddings.get_embed_model(), range(4)))

        self.assertEqual(mock_cls.call_count, 1)
        for res in results:
            self.assertIs(res, mock_instance)


if __name__ == "__main__":
    unittest.main()
