"""Deterministic "hashing trick" embeddings - a stand-in for a real embedding model.

Production RAG systems embed text with a trained neural model so that
paraphrases ("revenue" / "sales") end up close together. This demo has no model
dependency, so it uses feature hashing instead: each token and each pair of
adjacent tokens is hashed into one of ``dim`` buckets with a +1/-1 sign, and the
resulting vector is scaled to unit length.

Texts with similar wording get similar vectors, but there is NO semantic
understanding: synonyms with different spelling do not match. Replace
``HashingEmbedder`` with a real embedding model to get semantic search.

blake2b is used instead of Python's built-in ``hash()`` because ``hash()`` is
randomised per process, which would make vectors differ between runs.
"""
from __future__ import annotations

import hashlib
from typing import Sequence

import numpy as np

from .text import tokenize


class HashingEmbedder:
    def __init__(self, dim: int = 512) -> None:
        if dim <= 0:
            raise ValueError("dim must be positive")
        self.dim = dim

    @staticmethod
    def _features(text: str) -> list[str]:
        tokens = tokenize(text)
        bigrams = [f"{left}_{right}" for left, right in zip(tokens, tokens[1:])]
        return tokens + bigrams

    def embed(self, text: str) -> np.ndarray:
        """Unit-length vector for ``text`` (all zeros when it has no tokens)."""
        vector = np.zeros(self.dim, dtype=np.float32)
        for feature in self._features(text):
            value = int.from_bytes(hashlib.blake2b(feature.encode("utf-8"), digest_size=8).digest(), "little")
            sign = 1.0 if (value >> 63) == 0 else -1.0
            vector[value % self.dim] += sign
        norm = float(np.linalg.norm(vector))
        return vector / norm if norm > 0 else vector

    def embed_many(self, texts: Sequence[str]) -> np.ndarray:
        """Matrix with one row per text, shape (len(texts), dim)."""
        if not texts:
            return np.zeros((0, self.dim), dtype=np.float32)
        return np.vstack([self.embed(text) for text in texts])
