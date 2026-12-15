"""Check that an answer's [n] citations point at evidence that was actually retrieved.

This is a structural check. It confirms that every cited number refers to a
passage the model was shown and flags answers without any citation. It does
NOT verify that the cited passage really supports the sentence it is attached to.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Iterable

CITATION_PATTERN = re.compile(r"\[(\d+)\]")

INSUFFICIENT_EVIDENCE = "INSUFFICIENT_EVIDENCE"


@dataclass(frozen=True)
class CitationReport:
    cited: tuple[int, ...]
    invalid: tuple[int, ...]
    """Cited numbers that do not match any retrieved passage."""
    insufficient_evidence: bool
    """The model said the filings do not contain the answer."""
    supported: bool
    """True only when the answer cites at least one passage and every citation is valid."""
    problems: tuple[str, ...]


def check_citations(answer: str, valid_numbers: Iterable[int]) -> CitationReport:
    valid = set(valid_numbers)
    text = answer.strip()
    if not text:
        return CitationReport((), (), False, False, ("The model returned an empty answer.",))
    if text == INSUFFICIENT_EVIDENCE:
        return CitationReport((), (), True, False, ("The retrieved filings do not contain enough evidence to answer.",))

    cited = sorted({int(number) for number in CITATION_PATTERN.findall(text)})
    invalid = [number for number in cited if number not in valid]
    problems: list[str] = []
    if not cited:
        problems.append("The answer does not cite any evidence passage.")
    if invalid:
        problems.append("The answer cites passages that were not retrieved: " + ", ".join(f"[{n}]" for n in invalid))
    return CitationReport(tuple(cited), tuple(invalid), False, not problems, tuple(problems))
