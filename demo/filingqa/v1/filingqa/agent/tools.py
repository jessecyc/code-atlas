"""The ``search_filings`` tool: hybrid retrieval exposed in a shape Claude can call.

``SEARCH_FILINGS_TOOL`` is the JSON-schema tool definition sent with each
request; ``search_filings`` runs a search. The orchestrator also calls
``search_filings`` directly for the first retrieval, so every answer starts from
the same evidence even if the model never uses the tool.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Iterable, Sequence

from ..ingest.chunker import Chunk
from ..retrieval.hybrid import HybridRetriever, SearchHit

SEARCH_FILINGS_TOOL = {
    "name": "search_filings",
    "description": (
        "Search the indexed company filings (hybrid BM25 + vector search) and return the most relevant "
        "passages, numbered so they can be cited. Use it when the passages you already have do not answer "
        "the question, for example to look up a different company, metric or year."
    ),
    "input_schema": {
        "type": "object",
        "properties": {
            "query": {
                "type": "string",
                "description": "Search query, e.g. 'Larkspur Cold Chain dividend per share'",
            }
        },
        "required": ["query"],
        "additionalProperties": False,
    },
    "strict": True,
}


@dataclass(frozen=True)
class Evidence:
    number: int
    """The number the model must use when citing this passage, e.g. [3]."""
    chunk: Chunk


class EvidenceList:
    """Numbered, de-duplicated passages shown to the model during one question."""

    def __init__(self) -> None:
        self.items: list[Evidence] = []
        self._seen: set[str] = set()

    def add(self, hits: Iterable[SearchHit]) -> list[Evidence]:
        """Adds passages not seen before; numbering continues from the current list. Returns the new ones."""
        added: list[Evidence] = []
        for hit in hits:
            if hit.chunk.chunk_id in self._seen:
                continue
            self._seen.add(hit.chunk.chunk_id)
            evidence = Evidence(number=len(self.items) + 1, chunk=hit.chunk)
            self.items.append(evidence)
            added.append(evidence)
        return added

    def numbers(self) -> set[int]:
        return {item.number for item in self.items}


def search_filings(retriever: HybridRetriever, query: str, top_k: int = 5) -> list[SearchHit]:
    """Runs a hybrid search; an empty query returns nothing."""
    query = query.strip()
    if not query:
        return []
    return retriever.search(query, top_k=top_k, mode="hybrid")


def format_evidence(evidence: Sequence[Evidence]) -> str:
    """Renders passages as ``[n] (title, chunk id)`` followed by the passage text."""
    return "\n\n".join(f"[{item.number}] ({item.chunk.title}, {item.chunk.chunk_id})\n{item.chunk.text}" for item in evidence)
