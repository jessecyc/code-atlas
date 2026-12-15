"""Okapi BM25 lexical ranking in pure Python.

BM25 scores a document for a query by summing, over the query terms it contains:

    idf(term) * tf * (k1 + 1) / (tf + k1 * (1 - b + b * doc_len / avg_doc_len))

- ``tf`` is how often the term occurs in the document; extra occurrences help
  less and less (saturation controlled by ``k1``).
- ``b`` controls how much long documents are penalised.
- ``idf`` makes rare terms count more than common ones.

It matches exact tokens only: "revenue" does not match "sales".
"""
from __future__ import annotations

import math
from collections import Counter
from typing import Sequence

from .text import tokenize


class BM25Index:
    def __init__(self, documents: Sequence[str], k1: float = 1.5, b: float = 0.75) -> None:
        if k1 < 0:
            raise ValueError("k1 must be >= 0")
        if not 0.0 <= b <= 1.0:
            raise ValueError("b must be between 0 and 1")
        self.k1 = k1
        self.b = b
        tokenized = [tokenize(doc) for doc in documents]
        self._term_freqs = [Counter(tokens) for tokens in tokenized]
        self._doc_lengths = [len(tokens) for tokens in tokenized]
        self._avg_len = sum(self._doc_lengths) / len(tokenized) if tokenized else 0.0

        doc_freq: Counter[str] = Counter()
        for freqs in self._term_freqs:
            doc_freq.update(freqs.keys())
        n = len(tokenized)
        # The "1 +" inside the log keeps idf positive even for terms found in most documents.
        self._idf = {term: math.log(1 + (n - df + 0.5) / (df + 0.5)) for term, df in doc_freq.items()}

    def __len__(self) -> int:
        return len(self._term_freqs)

    def score(self, query_terms: Sequence[str], index: int) -> float:
        """BM25 score of document ``index`` for already-tokenised query terms."""
        freqs = self._term_freqs[index]
        length_norm = 1 - self.b + self.b * (self._doc_lengths[index] / self._avg_len) if self._avg_len else 1.0
        total = 0.0
        for term in query_terms:
            tf = freqs.get(term, 0)
            if tf:
                total += self._idf[term] * tf * (self.k1 + 1) / (tf + self.k1 * length_norm)
        return total

    def search(self, query: str, top_k: int = 10) -> list[tuple[int, float]]:
        """Returns up to ``top_k`` (document index, score) pairs with score > 0, best first."""
        terms = tokenize(query)
        if not terms or not self._term_freqs:
            return []
        scored = [(i, self.score(terms, i)) for i in range(len(self._term_freqs))]
        hits = [(i, s) for i, s in scored if s > 0]
        hits.sort(key=lambda pair: (-pair[1], pair[0]))
        return hits[:top_k]
