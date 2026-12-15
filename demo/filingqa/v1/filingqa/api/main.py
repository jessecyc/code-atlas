"""HTTP API for FilingQA (FastAPI).

Run with:
    uvicorn filingqa.api.main:app --reload

Endpoints:
    GET  /health  liveness + whether the answer step is configured
    POST /ask     answer a question with cited passages
"""
from __future__ import annotations

from functools import lru_cache

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from filingqa.agent.llm import ClaudeClient, LLMError
from filingqa.agent.orchestrator import answer_question
from filingqa.config import load_settings
from filingqa.ingest.corpus import load_or_build_chunks
from filingqa.retrieval.hybrid import HybridRetriever

settings = load_settings()

app = FastAPI(
    title="FilingQA",
    version="0.1.0",
    description="Question answering over a small set of fictional company filings.",
)


class AskRequest(BaseModel):
    question: str = Field(..., max_length=1000, description="Question about the filings")
    top_k: int = Field(5, ge=1, le=10, description="Passages retrieved per search")


class Passage(BaseModel):
    number: int
    chunk_id: str
    title: str
    text: str
    cited: bool


class AskResponse(BaseModel):
    answer: str
    supported: bool
    insufficient_evidence: bool
    problems: list[str]
    passages: list[Passage]
    tool_calls: int


@lru_cache(maxsize=1)
def get_retriever() -> HybridRetriever:
    """Builds the in-memory search indexes once, on first use."""
    return HybridRetriever.from_chunks(load_or_build_chunks(settings))


@lru_cache(maxsize=1)
def get_llm() -> ClaudeClient:
    return ClaudeClient(api_key=settings.anthropic_api_key or "", model=settings.model)


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "llm_configured": settings.llm_configured, "model": settings.model}


@app.post("/ask", response_model=AskResponse)
def ask(request: AskRequest) -> AskResponse:
    question = request.question.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Question must not be empty.")
    if not settings.llm_configured:
        raise HTTPException(
            status_code=503,
            detail="ANTHROPIC_API_KEY is not set, so the answer step is unavailable. "
            "Use `python cli.py ask --retrieve-only` to inspect retrieval without a key.",
        )
    try:
        result = answer_question(question, get_retriever(), get_llm(), top_k=request.top_k)
    except LLMError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    cited = set(result.citations.cited)
    return AskResponse(
        answer=result.answer,
        supported=result.citations.supported,
        insufficient_evidence=result.citations.insufficient_evidence,
        problems=list(result.citations.problems),
        passages=[
            Passage(number=e.number, chunk_id=e.chunk.chunk_id, title=e.chunk.title, text=e.chunk.text, cited=e.number in cited)
            for e in result.evidence
        ],
        tool_calls=result.tool_calls,
    )
