# FilingQA

Ask questions about company annual reports and get short answers that cite the
passages they are based on.

The three filings in `data/filings/` are **fictional** (invented companies and
figures) so the demo can be shared freely.

## How it works

```
data/filings/*.txt
   -> filingqa/ingest      load files, split into overlapping 80-word chunks
   -> filingqa/retrieval   BM25 (exact words) + hashing vectors (similar wording)
                           fused with reciprocal rank fusion (k = 60)
   -> filingqa/agent       prompt Claude with numbered passages; Claude may call the
                           search_filings tool at most 2 more times; then the [n]
                           citations in the answer are checked against what was retrieved
   -> filingqa/api         FastAPI: POST /ask, GET /health
      cli.py               ingest / ask (with --retrieve-only for offline use)
      eval/run_eval.py     recall@k of retrieval for bm25 / vector / hybrid
```

Things this project deliberately does **not** have:

- no reranking step after fusion;
- no SQL database or SQL tool - the corpus is three text files kept in memory;
- no real embedding model: `filingqa/retrieval/embeddings.py` uses feature
  hashing as a stand-in, so "vector search" here matches similar wording, not meaning;
- exact (brute-force) vector search, not an approximate nearest-neighbour index.

The citation check confirms that each `[n]` refers to a passage the model was
shown. It does not prove that the passage supports the sentence.

## Setup

Python 3.10 or newer.

```bash
python -m venv .venv
. .venv/bin/activate            # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
```

The answer step calls the Anthropic API and needs `ANTHROPIC_API_KEY` in the
environment (see `.env.example`). Everything else works without a key.

## Usage

```bash
python cli.py ingest                                   # optional: saves data/processed/chunks.jsonl
python cli.py ask "What dividend did Larkspur declare?" --retrieve-only
python cli.py ask "What dividend did Larkspur declare?"    # needs ANTHROPIC_API_KEY

uvicorn filingqa.api.main:app --reload
curl -X POST localhost:8000/ask -H "Content-Type: application/json" \
     -d '{"question": "What was Quillfeather net interest margin?"}'

python eval/run_eval.py                                # retrieval recall@1/3/5 per mode
pytest
```

API errors: `400` for an empty question, `503` when no API key is configured,
`502` when the Anthropic API call fails.

## Configuration

| Variable | Default |
|---|---|
| `ANTHROPIC_API_KEY` | - (required for answers) |
| `FILINGQA_MODEL` | `claude-opus-5-5` |
| `FILINGQA_CHUNK_SIZE` / `FILINGQA_CHUNK_OVERLAP` | `80` / `20` words |
| `FILINGQA_TOP_K` | `5` |
| `FILINGQA_FILINGS_DIR` | `data/filings` |
| `FILINGQA_CHUNKS_PATH` | `data/processed/chunks.jsonl` |

`pandas` is listed in `requirements.txt` for planned table extraction but is
not used by the code yet.
