import os

from dotenv import load_dotenv

load_dotenv()

CHUNK_SIZE = int(os.getenv("CHUNK_SIZE", 1200))
CHUNK_OVERLAP = int(os.getenv("CHUNK_OVERLAP", 200))
SEPARATORS = ("\n\n", "\n", " ", "")


def split_text(
    text: str,
    chunk_size: int = CHUNK_SIZE,
    chunk_overlap: int = CHUNK_OVERLAP,
    separators: tuple[str, ...] = SEPARATORS,
) -> list[str]:
    """Recursively splits text along coarsest separators and packs overlapping chunks."""
    chunk_size = max(1, chunk_size)
    overlap = max(0, min(chunk_overlap, chunk_size - 1))

    text = text.strip()
    if not text:
        return []
    if len(text) <= chunk_size:
        return [text]

    sep = ""
    rest: tuple[str, ...] = ()
    for i, candidate in enumerate(separators):
        if candidate == "" or candidate in text:
            sep = candidate
            rest = separators[i + 1 :]
            break

    if sep == "":
        step = max(1, chunk_size - overlap)
        slices = []
        for i in range(0, len(text), step):
            slices.append(text[i : i + chunk_size])
            if i + chunk_size >= len(text):
                break
        return slices

    pieces: list[str] = []
    for part in text.split(sep):
        if len(part) <= chunk_size:
            pieces.append(part)
        else:
            pieces.extend(split_text(part, chunk_size, overlap, rest))

    chunks: list[str] = []
    current: list[str] = []
    current_len = 0

    for piece in pieces:
        if not piece:
            continue
        sep_len = len(sep) if current else 0

        if current and current_len + sep_len + len(piece) > chunk_size:
            chunks.append(sep.join(current).strip())
            while current and (
                current_len > overlap
                or current_len + len(sep) + len(piece) > chunk_size
            ):
                removed = current.pop(0)
                current_len -= len(removed) + (len(sep) if current else 0)
            sep_len = len(sep) if current else 0

        current.append(piece)
        current_len += sep_len + len(piece)

    if current:
        chunks.append(sep.join(current).strip())

    return [c for c in chunks if c]


def chunk_pages(pages: list[dict], doc_name: str) -> list[dict]:
    """Splits each page's text into overlapping chunks tagged with page number and document name."""
    chunks: list[dict] = []
    for page in pages:
        page_number = page["metadata"]["page_number"]
        for chunk_text in split_text(page.get("text") or "", CHUNK_SIZE, CHUNK_OVERLAP):
            chunks.append(
                {
                    "text": chunk_text,
                    "metadata": {
                        "page_number": page_number,
                        "doc_name": doc_name,
                    },
                }
            )
    return chunks
