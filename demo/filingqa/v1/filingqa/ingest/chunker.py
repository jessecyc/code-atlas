"""Split documents into fixed-size, overlapping word windows.

Fixed-size chunking is simple and predictable: every chunk has at most ``size``
words and consecutive chunks share ``overlap`` words, so a phrase that is cut at
a chunk boundary still appears whole in one of the two neighbouring chunks (as
long as it is shorter than the overlap). The trade-off is that chunks ignore
sentence and section boundaries.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Iterable

from .loader import Document


@dataclass(frozen=True)
class Chunk:
    chunk_id: str
    """``<doc_id>#<n>``, stable as long as the document and chunk settings do not change."""
    doc_id: str
    title: str
    text: str
    start_word: int

    def to_dict(self) -> dict:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict) -> "Chunk":
        return cls(**data)


def chunk_document(doc: Document, size: int = 80, overlap: int = 20) -> list[Chunk]:
    """Cuts ``doc.text`` into windows of ``size`` words that overlap by ``overlap`` words."""
    if size <= 0:
        raise ValueError("size must be positive")
    if not 0 <= overlap < size:
        raise ValueError("overlap must be >= 0 and smaller than size")

    words = doc.text.split()
    step = size - overlap
    chunks: list[Chunk] = []
    # A new window only starts while it still adds words the previous window did not cover.
    for n, start in enumerate(range(0, max(len(words) - overlap, 1), step)):
        window = words[start : start + size]
        if not window:
            break
        chunks.append(
            Chunk(
                chunk_id=f"{doc.doc_id}#{n}",
                doc_id=doc.doc_id,
                title=doc.title,
                text=" ".join(window),
                start_word=start,
            )
        )
    return chunks


def chunk_documents(docs: Iterable[Document], size: int = 80, overlap: int = 20) -> list[Chunk]:
    """Chunks every document; the result keeps document order."""
    return [chunk for doc in docs for chunk in chunk_document(doc, size, overlap)]
