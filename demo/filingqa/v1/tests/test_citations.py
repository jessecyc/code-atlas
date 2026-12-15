from filingqa.agent.citations import INSUFFICIENT_EVIDENCE, check_citations


def test_valid_citations_are_supported():
    report = check_citations("Revenue was $412.6 million [1], up 31% [2].", {1, 2, 3})
    assert report.supported
    assert report.cited == (1, 2)
    assert report.problems == ()


def test_citation_to_unretrieved_passage_is_flagged():
    report = check_citations("Revenue was $412.6 million [4].", {1, 2})
    assert not report.supported
    assert report.invalid == (4,)


def test_answer_without_citations_is_unsupported():
    report = check_citations("Revenue was $412.6 million.", {1})
    assert not report.supported
    assert report.problems


def test_insufficient_evidence_reply():
    report = check_citations(INSUFFICIENT_EVIDENCE, {1})
    assert report.insufficient_evidence
    assert not report.supported
