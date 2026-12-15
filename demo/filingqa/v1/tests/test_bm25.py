from filingqa.retrieval.bm25 import BM25Index

DOCS = [
    "Warehouse robots increased subscription revenue",
    "Refrigerated trucks deliver frozen food and medicine",
    "The bank reported net interest income and deposits",
    "",
]


def test_matching_document_ranks_first():
    hits = BM25Index(DOCS).search("frozen food trucks")
    assert hits[0][0] == 1


def test_documents_without_query_terms_are_not_returned():
    hits = BM25Index(DOCS).search("robots")
    assert [index for index, _ in hits] == [0]


def test_rare_terms_weigh_more_than_common_terms():
    docs = ["revenue grew", "revenue fell", "revenue was flat", "dividend declared"]
    index = BM25Index(docs)
    common = index.search("revenue")[0][1]
    rare = index.search("dividend")[0][1]
    assert rare > common


def test_empty_or_stopword_query_returns_nothing():
    index = BM25Index(DOCS)
    assert index.search("") == []
    assert index.search("the of and") == []


def test_invalid_parameters_are_rejected():
    import pytest

    with pytest.raises(ValueError):
        BM25Index(DOCS, k1=-1)
    with pytest.raises(ValueError):
        BM25Index(DOCS, b=1.5)
