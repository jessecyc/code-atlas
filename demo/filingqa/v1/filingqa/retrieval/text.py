"""Tokenisation shared by the BM25 index and the hashing embedder."""
from __future__ import annotations

import re

# Words and numbers; keeps decimals such as "412.6" together.
_TOKEN = re.compile(r"[a-z0-9]+(?:\.[0-9]+)?")

STOPWORDS = frozenset(
    "a an and are as at be by did do does for from had has have how in is it its of on or "
    "that the their this to was were what when which who will with".split()
)


def tokenize(text: str) -> list[str]:
    """Lower-cases ``text`` and returns its word/number tokens without stopwords."""
    return [token for token in _TOKEN.findall(text.lower()) if token not in STOPWORDS]
