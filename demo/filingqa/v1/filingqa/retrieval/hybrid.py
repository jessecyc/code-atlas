"""Hybrid retrieval: combine BM25 and vector rankings with reciprocal rank fusion (RRF).

RRF gives every chunk the score

    sum over rankings of 1 / (k + rank)        (rank starts at 1)

It looks only at positions, never at raw scores, so BM25 scores and cosine
similarities never have to be put on a common scale. ``k = 60`` is the value
proposed by Cormack, Clarke and Buettcher (2009); a larger ``k`` flattens the
advantage of the very top positions.

There is no reranking stage: the fused order is the final order.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Sequence

from ..ingest.chunker import Chunk
from .bm25 import BM25Index
from .embeddings import HashingEmbedder
from .vector_index import VectorIndex

RRF_K = 60


@dataclass(frozen=True)
class SearchHit:
    chunk: Chunk
    score: float
    """RRF score in hybrid mode; BM25 score or cosine similarity in single-retriever modes."""
    bm25_rank: int | None
    vector_rank: int | None


def reciprocal_rank_fusion(rankings: Sequence[Sequence[int]], k: int = RRF_K) -> list[tuple[int, float]]:
    """Fuses several best-first rankings of item ids; returns (id, score) best first."""
    if k <= 0:
        raise ValueError("k must be positive")
    scores: dict[int, float] = {}
    for ranking in rankings:
        for rank, item in enumerate(ranking, start=1):
            scores[item] = scores.get(item, 0.0) + 1.0 / (k + rank)
    return sorted(scores.items(), key=lambda pair: (-pair[1], pair[0]))


def _index_text(chunk: Chunk) -> str:
    # The title carries the company name, which the chunk body may not repeat.
    return f"{chunk.title}. {chunk.text}"


class HybridRetriever:
    MODES = ("hybrid", "bm25", "vector")

    def __init__(self, chunks: Sequence[Chunk], bm25: BM25Index, vectors: VectorIndex, candidate_k: int = 20) -> None:
        if len(bm25) != len(chunks) or len(vectors) != len(chunks):
            raise ValueError("indexes must contain exactly one entry per chunk")
        self.chunks = list(chunks)
        self.bm25 = bm25
        self.vectors = vectors
        self.candidate_k = candidate_k

    @classmethod
    def from_chunks(cls, chunks: Sequence[Chunk], embedder: HashingEmbedder | None = None, candidate_k: int = 20) -> "HybridRetriever":
        """Builds both indexes in memory (nothing is persisted)."""
        texts = [_index_text(chunk) for chunk in chunks]
        return cls(chunks, BM25Index(texts), VectorIndex(embedder or HashingEmbedder(), texts), candidate_k)

    def search(self, query: str, top_k: int = 5, mode: str = "hybrid") -> list[SearchHit]:
        """Top ``top_k`` chunks for ``query``. ``mode`` = hybrid | bm25 | vector (for comparisons)."""
        if mode not in self.MODES:
            raise ValueError(f"mode must be one of {self.MODES}")
        bm25_hits = self.bm25.search(query, self.candidate_k) if mode in ("hybrid", "bm25") else []
        vector_hits = self.vectors.search(query, self.candidate_k) if mode in ("hybrid", "vector") else []
        bm25_rank = {index: rank for rank, (index, _) in enumerate(bm25_hits, start=1)}
        vector_rank = {index: rank for rank, (index, _) in enumerate(vector_hits, start=1)}

        if mode == "bm25":
            ranked = bm25_hits
        elif mode == "vector":
            ranked = vector_hits
        else:
            ranked = reciprocal_rank_fusion([[i for i, _ in bm25_hits], [i for i, _ in vector_hits]], k=RRF_K)

        return [
            SearchHit(chunk=self.chunks[i], score=score, bm25_rank=bm25_rank.get(i), vector_rank=vector_rank.get(i))
            for i, score in ranked[:top_k]
        ]
