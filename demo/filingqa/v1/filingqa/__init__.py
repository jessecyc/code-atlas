"""FilingQA: question answering over a small set of (fictional) company filings.

Pipeline:
    load filings -> split into overlapping chunks -> index with BM25 and a
    hashing-based vector index -> fuse both rankings with reciprocal rank
    fusion -> ask Claude to answer from numbered evidence -> check the
    answer's [n] citations against the evidence that was actually retrieved.
"""

__version__ = "0.1.0"
