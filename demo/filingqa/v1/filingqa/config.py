"""Settings for FilingQA, read from environment variables.

The only secret is ANTHROPIC_API_KEY. It is read from the environment and is
never written to disk or logged.
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent

DEFAULT_MODEL = "claude-opus-5-5"


@dataclass(frozen=True)
class Settings:
    anthropic_api_key: str | None
    model: str
    filings_dir: Path
    chunks_path: Path
    chunk_size: int
    chunk_overlap: int
    top_k: int

    @property
    def llm_configured(self) -> bool:
        """True when an API key is available, i.e. the answer step can run."""
        return bool(self.anthropic_api_key)


def _int_env(name: str, default: int) -> int:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        return int(raw)
    except ValueError as exc:
        raise ValueError(f"{name} must be an integer, got {raw!r}") from exc


def load_settings() -> Settings:
    """Build Settings from the current environment."""
    return Settings(
        anthropic_api_key=os.environ.get("ANTHROPIC_API_KEY") or None,
        model=os.environ.get("FILINGQA_MODEL", DEFAULT_MODEL),
        filings_dir=Path(os.environ.get("FILINGQA_FILINGS_DIR", PROJECT_ROOT / "data" / "filings")),
        chunks_path=Path(
            os.environ.get("FILINGQA_CHUNKS_PATH", PROJECT_ROOT / "data" / "processed" / "chunks.jsonl")
        ),
        chunk_size=_int_env("FILINGQA_CHUNK_SIZE", 80),
        chunk_overlap=_int_env("FILINGQA_CHUNK_OVERLAP", 20),
        top_k=_int_env("FILINGQA_TOP_K", 5),
    )
