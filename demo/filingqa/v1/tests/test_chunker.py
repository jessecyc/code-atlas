import pytest

from filingqa.ingest.chunker import chunk_document
from filingqa.ingest.loader import Document, parse_filing


def _doc(n_words: int) -> Document:
    return Document(doc_id="d", title="D", text=" ".join(f"w{i}" for i in range(n_words)))


def test_chunks_overlap_and_cover_every_word():
    chunks = chunk_document(_doc(10), size=4, overlap=1)
    assert [c.start_word for c in chunks] == [0, 3, 6]
    covered = {word for c in chunks for word in c.text.split()}
    assert covered == {f"w{i}" for i in range(10)}
    assert chunks[0].text.split()[-1] == chunks[1].text.split()[0]


def test_empty_document_has_no_chunks():
    assert chunk_document(_doc(0), size=4, overlap=1) == []


def test_invalid_overlap_is_rejected():
    with pytest.raises(ValueError):
        chunk_document(_doc(5), size=4, overlap=4)


def test_parse_filing_reads_header_fields():
    doc = parse_filing("x", "Company: Example Corp.\nFiscal year: FY2025\n\nBody text here.")
    assert doc.title == "Example Corp. FY2025"
    assert doc.text == "Body text here."
    assert doc.metadata["fiscal_year"] == "FY2025"
