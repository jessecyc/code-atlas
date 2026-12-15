import pytest

from filingqa.ingest.chunker import Chunk
from filingqa.retrieval.hybrid import RRF_K, HybridRetriever, reciprocal_rank_fusion


def test_rrf_uses_k_60_by_default():
    assert RRF_K == 60
    assert dict(reciprocal_rank_fusion([[7]]))[7] == pytest.approx(1 / 61)


def test_rrf_rewards_items_ranked_by_both_lists():
    fused = [item for item, _ in reciprocal_rank_fusion([[1, 2, 3], [3, 1, 4]])]
    # 1: 1/61 + 1/62, 3: 1/63 + 1/61, 2: 1/62, 4: 1/63
    assert fused == [1, 3, 2, 4]


def test_rrf_rejects_non_positive_k():
    with pytest.raises(ValueError):
        reciprocal_rank_fusion([[1]], k=0)


def _chunk(n: int, text: str) -> Chunk:
    return Chunk(chunk_id=f"doc#{n}", doc_id="doc", title="Test filing", text=text, start_word=0)


def test_hybrid_search_returns_relevant_chunk_with_component_ranks():
    chunks = [
        _chunk(0, "Revenue grew 31% to $412.6 million"),
        _chunk(1, "The board declared a dividend of $0.42 per share"),
        _chunk(2, "Electricity represented 11% of operating costs"),
    ]
    retriever = HybridRetriever.from_chunks(chunks)
    hits = retriever.search("dividend per share", top_k=2)
    assert hits[0].chunk.chunk_id == "doc#1"
    assert hits[0].bm25_rank == 1
    assert hits[0].vector_rank is not None


def test_single_retriever_modes_and_invalid_mode():
    retriever = HybridRetriever.from_chunks([_chunk(0, "net interest margin declined")])
    assert retriever.search("interest margin", mode="bm25")[0].vector_rank is None
    assert retriever.search("interest margin", mode="vector")[0].bm25_rank is None
    with pytest.raises(ValueError):
        retriever.search("interest", mode="rerank")
