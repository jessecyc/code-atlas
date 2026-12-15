"""Exact (brute-force) cosine-similarity search over a numpy matrix.

Every query is compared with every chunk vector. That is fine for a few
thousand chunks; large corpora would need an approximate nearest-neighbour
index, which this project does not use.
"""
from __future__ import annotations

from typing import Sequence

import numpy as np

from .embeddings import HashingEmbedder


class VectorIndex:
    def __init__(self, embedder: HashingEmbedder, texts: Sequence[str]) -> None:
        self.embedder = embedder
        # Shape (n_chunks, dim); every row has unit length (or is all zeros).
        self._matrix = embedder.embed_many(list(texts))

    def __len__(self) -> int:
        return int(self._matrix.shape[0])

    def search(self, query: str, top_k: int = 10) -> list[tuple[int, float]]:
        """Returns up to ``top_k`` (row index, cosine similarity) pairs with similarity > 0."""
        if len(self) == 0:
            return []
        query_vector = self.embedder.embed(query)
        if not query_vector.any():
            return []
        # Rows and query have unit length, so the dot product equals the cosine similarity.
        similarities = self._matrix @ query_vector
        order = np.argsort(-similarities, kind="stable")[: min(top_k, len(similarities))]
        return [(int(i), float(similarities[i])) for i in order if similarities[i] > 0]
