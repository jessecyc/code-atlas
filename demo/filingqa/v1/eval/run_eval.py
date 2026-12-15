"""Measure retrieval quality (recall@k) on a small labelled question set.

Each line of eval/questions.jsonl is a JSON object:
    {"question": "...", "doc_id": "<filing file stem>", "answer_contains": "<exact text>"}

A question is a hit at k when one of the top-k retrieved chunks comes from
``doc_id`` AND contains ``answer_contains`` (case-insensitive). Each question
has exactly one relevant fact, so recall@k here equals the hit rate at k.

This evaluates retrieval only. It makes no LLM calls and does not grade answers.

Usage:
    python eval/run_eval.py [--k 1 3 5] [--questions eval/questions.jsonl]
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))  # so `python eval/run_eval.py` works from any directory

from filingqa.config import load_settings  # noqa: E402
from filingqa.ingest.corpus import load_or_build_chunks  # noqa: E402
from filingqa.retrieval.hybrid import HybridRetriever, SearchHit  # noqa: E402


def load_questions(path: Path) -> list[dict]:
    with path.open(encoding="utf-8") as handle:
        return [json.loads(line) for line in handle if line.strip()]


def first_hit_rank(hits: list[SearchHit], item: dict) -> int | None:
    """1-based rank of the first relevant chunk, or None if none was retrieved."""
    needle = item["answer_contains"].lower()
    for rank, hit in enumerate(hits, start=1):
        if hit.chunk.doc_id == item["doc_id"] and needle in hit.chunk.text.lower():
            return rank
    return None


def recall_at_k(ranks: list[int | None], k: int) -> float:
    """Share of questions whose relevant chunk was ranked within the top k."""
    if not ranks:
        return 0.0
    return sum(1 for rank in ranks if rank is not None and rank <= k) / len(ranks)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Retrieval recall@k for BM25, vector and hybrid search.")
    parser.add_argument("--questions", type=Path, default=PROJECT_ROOT / "eval" / "questions.jsonl")
    parser.add_argument("--k", type=int, nargs="+", default=[1, 3, 5])
    args = parser.parse_args(argv)

    questions = load_questions(args.questions)
    retriever = HybridRetriever.from_chunks(load_or_build_chunks(load_settings()))
    max_k = max(args.k)

    print(f"{len(questions)} questions, {len(retriever.chunks)} chunks")
    print("mode     " + "  ".join(f"R@{k:<3}" for k in args.k))
    for mode in HybridRetriever.MODES:
        ranks = [first_hit_rank(retriever.search(q["question"], top_k=max_k, mode=mode), q) for q in questions]
        print(f"{mode:<8} " + "  ".join(f"{recall_at_k(ranks, k):.2f} " for k in args.k))
        for q, rank in zip(questions, ranks):
            if rank is None:
                print(f"         miss: {q['question']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
