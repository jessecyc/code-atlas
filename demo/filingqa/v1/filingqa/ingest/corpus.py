"""Build, save and load the chunk corpus (the "ingest" step).

``cli.py ingest`` writes the chunks to a JSON Lines file. The API and the
``ask`` command reuse that file when it exists and otherwise chunk the filings
on the fly, so the project also works without running ingest first.
"""
from __future__ import annotations

import json
from pathlib import Path

from ..config import Settings
from .chunker import Chunk, chunk_documents
from .loader import load_filings


def build_chunks(settings: Settings) -> list[Chunk]:
    """Loads the filings and chunks them with the configured size and overlap."""
    documents = load_filings(settings.filings_dir)
    return chunk_documents(documents, settings.chunk_size, settings.chunk_overlap)


def save_chunks(chunks: list[Chunk], path: Path) -> None:
    """Writes one JSON object per line."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as handle:
        for chunk in chunks:
            handle.write(json.dumps(chunk.to_dict(), ensure_ascii=False) + "\n")


def load_chunks(path: Path) -> list[Chunk]:
    with path.open(encoding="utf-8") as handle:
        return [Chunk.from_dict(json.loads(line)) for line in handle if line.strip()]


def load_or_build_chunks(settings: Settings) -> list[Chunk]:
    """Uses the saved corpus from ``cli.py ingest`` if present, else chunks the filings now."""
    if settings.chunks_path.exists():
        return load_chunks(settings.chunks_path)
    return build_chunks(settings)
