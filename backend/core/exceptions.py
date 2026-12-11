

class EmptyCollectionError(Exception):
    """Raised when the ChromaDB collection has no documents embedded."""

class DocumentNotFoundError(Exception):
    """Raised when the requested doc_name has no chunks in the collection."""

class ConfigurationError(Exception):
    """Raised when a required configuration or service credential is missing."""


class UnextractableDocumentError(RuntimeError):
    """Raised when a PDF has no parseable pages or extractable text."""

