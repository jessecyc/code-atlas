"""Load filing text files from disk.

Each filing is a UTF-8 ``.txt`` file. It starts with ``Key: value`` header lines
(Company, Form, Fiscal year, ...), then a blank line, then the body text. A file
without a header block is loaded as body text only.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path


@dataclass(frozen=True)
class Document:
    doc_id: str
    """File name without extension, e.g. ``bramblewood-robotics-fy2025``."""
    title: str
    """Human-readable title built from the header, e.g. ``Bramblewood Robotics Corp. Annual Report FY2025``."""
    text: str
    """Body text without the header block."""
    metadata: dict[str, str] = field(default_factory=dict)
    source_path: str = ""


def _parse_header(block: str) -> dict[str, str] | None:
    """Returns header fields, or None when the block is not made of ``Key: value`` lines."""
    metadata: dict[str, str] = {}
    for line in block.splitlines():
        key, sep, value = line.partition(":")
        if not sep or not key.strip():
            return None
        metadata[key.strip().lower().replace(" ", "_")] = value.strip()
    return metadata


def parse_filing(doc_id: str, raw: str, source_path: str = "") -> Document:
    """Splits a filing into header metadata and body text."""
    head, sep, body = raw.strip().partition("\n\n")
    metadata = _parse_header(head) if sep else None
    if metadata is None:
        metadata, body = {}, raw
    parts = [metadata.get("company"), metadata.get("form"), metadata.get("fiscal_year")]
    title = " ".join(part for part in parts if part) or doc_id
    return Document(doc_id=doc_id, title=title, text=body.strip(), metadata=metadata, source_path=source_path)


def load_filings(directory: Path) -> list[Document]:
    """Loads every ``*.txt`` filing in ``directory`` (sorted by name for stable chunk ids)."""
    paths = sorted(Path(directory).glob("*.txt"))
    if not paths:
        raise FileNotFoundError(f"No .txt filings found in {directory}")
    return [parse_filing(path.stem, path.read_text(encoding="utf-8"), str(path)) for path in paths]
