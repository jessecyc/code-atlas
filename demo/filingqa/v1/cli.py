"""Command-line interface for FilingQA.

    python cli.py ingest
        Chunk the filings in data/filings/ and save data/processed/chunks.jsonl.

    python cli.py ask "What was Bramblewood's revenue in fiscal 2025?" [--top-k 5]
        Answer with citations (needs ANTHROPIC_API_KEY).

    python cli.py ask "..." --retrieve-only [--mode hybrid|bm25|vector]
        Show the retrieved passages only; no API key or network needed.
"""
from __future__ import annotations

import argparse
import sys

from filingqa.agent.llm import ClaudeClient, LLMError
from filingqa.agent.orchestrator import answer_question
from filingqa.config import Settings, load_settings
from filingqa.ingest.corpus import build_chunks, load_or_build_chunks, save_chunks
from filingqa.retrieval.hybrid import HybridRetriever


def cmd_ingest(args: argparse.Namespace, settings: Settings) -> int:
    chunks = build_chunks(settings)
    save_chunks(chunks, settings.chunks_path)
    documents = len({chunk.doc_id for chunk in chunks})
    print(f"Ingested {documents} filings into {len(chunks)} chunks -> {settings.chunks_path}")
    return 0


def cmd_ask(args: argparse.Namespace, settings: Settings) -> int:
    retriever = HybridRetriever.from_chunks(load_or_build_chunks(settings))

    if args.retrieve_only:
        for rank, hit in enumerate(retriever.search(args.question, top_k=args.top_k, mode=args.mode), start=1):
            print(f"{rank}. [{hit.chunk.chunk_id}] score={hit.score:.4f} bm25_rank={hit.bm25_rank} vector_rank={hit.vector_rank}")
            print(f"   {hit.chunk.text[:200]}...")
        return 0

    if not settings.llm_configured:
        print("ANTHROPIC_API_KEY is not set. Use --retrieve-only to see retrieved passages without an LLM.", file=sys.stderr)
        return 2

    llm = ClaudeClient(api_key=settings.anthropic_api_key or "", model=settings.model)
    try:
        result = answer_question(args.question, retriever, llm, top_k=args.top_k)
    except LLMError as exc:
        print(f"LLM call failed: {exc}", file=sys.stderr)
        return 1

    print(result.answer)
    print()
    for item in result.evidence:
        marker = "*" if item.number in result.citations.cited else " "
        print(f"{marker}[{item.number}] {item.chunk.title} ({item.chunk.chunk_id})")
    for problem in result.citations.problems:
        print(f"WARNING: {problem}", file=sys.stderr)
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="filingqa", description="Question answering over company filings.")
    commands = parser.add_subparsers(dest="command", required=True)

    ingest = commands.add_parser("ingest", help="chunk the filings and save the corpus")
    ingest.set_defaults(handler=cmd_ingest)

    ask = commands.add_parser("ask", help="answer a question (or only show retrieval)")
    ask.add_argument("question")
    ask.add_argument("--top-k", type=int, default=5)
    ask.add_argument("--retrieve-only", action="store_true", help="print retrieved passages; do not call the LLM")
    ask.add_argument("--mode", choices=HybridRetriever.MODES, default="hybrid", help="retrieval mode for --retrieve-only")
    ask.set_defaults(handler=cmd_ask)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    return args.handler(args, load_settings())


if __name__ == "__main__":
    sys.exit(main())
