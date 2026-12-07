"""Qwen3 embedding + reranker service.

CPU-first, OpenAI/Cohere compatible enough for LangChain and the crawler.
Models are baked into the image at build time by default.
"""

from __future__ import annotations

import os
import threading
from typing import Any, Iterable

import torch
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from transformers import AutoModel, AutoModelForCausalLM, AutoTokenizer

MODEL_ROOT = os.getenv("MODEL_ROOT", "/models")
EMBEDDING_PATH = os.getenv("EMBEDDING_MODEL_PATH", os.path.join(MODEL_ROOT, "Qwen3-Embedding-0.6B"))
RERANK_PATH = os.getenv("RERANK_MODEL_PATH", os.path.join(MODEL_ROOT, "Qwen3-Reranker-0.6B"))
MODEL_DTYPE = os.getenv("MODEL_DTYPE", "float32")
MAX_EMBED_LENGTH = int(os.getenv("MAX_EMBED_LENGTH", "8192"))
MAX_RERANK_LENGTH = int(os.getenv("MAX_RERANK_LENGTH", "2048"))
TORCH_THREADS = int(os.getenv("TORCH_NUM_THREADS", "2"))
PRELOAD_RERANKER = os.getenv("PRELOAD_RERANKER", "0") == "1"
DEFAULT_INSTRUCTION = os.getenv(
    "EMBEDDING_INSTRUCTION",
    "Given a web search query, retrieve relevant passages that answer the query",
)

torch.set_num_threads(TORCH_THREADS)
try:
    torch.set_num_interop_threads(1)
except RuntimeError:
    pass

DTYPES = {
    "float32": torch.float32,
    "bf16": torch.bfloat16,
    "bfloat16": torch.bfloat16,
}
TORCH_DTYPE = DTYPES.get(MODEL_DTYPE, torch.float32)


class EmbeddingRequest(BaseModel):
    model: str | None = None
    input: str | list[str]
    input_type: str = "document"  # query | document
    instruction: str | None = None
    dimensions: int | None = None
    encoding_format: str = "float"


class RerankRequest(BaseModel):
    model: str | None = None
    query: str
    documents: list[str] | list[dict[str, Any]]
    top_n: int | None = None
    instruction: str | None = None
    return_documents: bool = False


class ModelState:
    def __init__(self) -> None:
        self.embedding_tokenizer: Any = None
        self.embedding_model: Any = None
        self.rerank_tokenizer: Any = None
        self.rerank_model: Any = None
        self.rerank_lock = threading.Lock()
        self.embedding_loaded = False
        self.rerank_loaded = False


state = ModelState()


def load_embedding() -> None:
    if state.embedding_loaded:
        return
    tokenizer = AutoTokenizer.from_pretrained(EMBEDDING_PATH, trust_remote_code=False)
    model = AutoModel.from_pretrained(
        EMBEDDING_PATH,
        torch_dtype=TORCH_DTYPE,
        low_cpu_mem_usage=True,
        trust_remote_code=False,
    )
    model.eval()
    state.embedding_tokenizer = tokenizer
    state.embedding_model = model
    state.embedding_loaded = True


def load_reranker() -> None:
    if state.rerank_loaded:
        return
    with state.rerank_lock:
        if state.rerank_loaded:
            return
        tokenizer = AutoTokenizer.from_pretrained(RERANK_PATH, trust_remote_code=False)
        model = AutoModelForCausalLM.from_pretrained(
            RERANK_PATH,
            torch_dtype=TORCH_DTYPE,
            low_cpu_mem_usage=True,
            trust_remote_code=False,
        )
        model.eval()
        state.rerank_tokenizer = tokenizer
        state.rerank_model = model
        state.rerank_loaded = True


def as_list(value: str | list[str]) -> list[str]:
    return [value] if isinstance(value, str) else list(value)


def format_query(text: str, instruction: str | None) -> str:
    task = instruction or DEFAULT_INSTRUCTION
    return f"Instruct: {task}\nQuery: {text}"


def embed(texts: list[str], input_type: str, instruction: str | None, dimensions: int | None) -> list[list[float]]:
    load_embedding()
    tokenizer = state.embedding_tokenizer
    model = state.embedding_model
    prepared = [format_query(text, instruction) if input_type == "query" else text for text in texts]

    batches: list[list[float]] = []
    batch_size = int(os.getenv("EMBED_BATCH_SIZE", "8"))
    with torch.inference_mode():
        for start in range(0, len(prepared), batch_size):
            chunk = prepared[start : start + batch_size]
            inputs = tokenizer(
                chunk,
                padding=True,
                truncation=True,
                max_length=MAX_EMBED_LENGTH,
                return_tensors="pt",
            )
            output = model(**inputs)
            hidden = output.last_hidden_state
            mask = inputs["attention_mask"]
            last_index = mask.sum(dim=1) - 1
            pooled = hidden[torch.arange(hidden.size(0)), last_index]
            pooled = torch.nn.functional.normalize(pooled, p=2, dim=1)
            if dimensions:
                if dimensions < 32 or dimensions > pooled.size(1):
                    raise HTTPException(status_code=400, detail="dimensions out of range")
                pooled = pooled[:, :dimensions]
                pooled = torch.nn.functional.normalize(pooled, p=2, dim=1)
            batches.extend(pooled.to(torch.float32).tolist())
    return batches


def rerank(query: str, documents: list[str], instruction: str | None, top_n: int | None) -> list[dict[str, Any]]:
    load_reranker()
    tokenizer = state.rerank_tokenizer
    model = state.rerank_model
    task = instruction or DEFAULT_INSTRUCTION

    prefix = (
        "<|im_start|>system\n"
        "Judge whether the Document meets the requirements based on the Query and the Instruct provided. "
        'Note that the answer can only be "yes" or "no".'
        "<|im_end|>\n<|im_start|>user\n"
    )
    suffix = "<|im_end|>\n<|im_start|>assistant\n"
    prefix_ids = tokenizer.encode(prefix, add_special_tokens=False)
    suffix_ids = tokenizer.encode(suffix, add_special_tokens=False)
    yes_id = tokenizer.convert_tokens_to_ids("yes")
    no_id = tokenizer.convert_tokens_to_ids("no")

    scores: list[float] = []
    batch_size = int(os.getenv("RERANK_BATCH_SIZE", "4"))
    with torch.inference_mode():
        for start in range(0, len(documents), batch_size):
            chunk = documents[start : start + batch_size]
            rows: list[list[int]] = []
            for doc in chunk:
                body = f"<Instruct>: {task}\n<Query>: {query}\n<Document>: {doc}"
                body_ids = tokenizer.encode(body, add_special_tokens=False)
                budget = MAX_RERANK_LENGTH - len(prefix_ids) - len(suffix_ids)
                body_ids = body_ids[: max(1, budget)]
                rows.append(prefix_ids + body_ids + suffix_ids)
            max_len = max(len(row) for row in rows)
            input_ids = torch.full((len(rows), max_len), tokenizer.pad_token_id or 0, dtype=torch.long)
            attention = torch.zeros((len(rows), max_len), dtype=torch.long)
            for index, row in enumerate(rows):
                input_ids[index, : len(row)] = torch.tensor(row, dtype=torch.long)
                attention[index, : len(row)] = 1
            logits = model(input_ids=input_ids, attention_mask=attention).logits[:, -1, :]
            pair = torch.stack([logits[:, no_id], logits[:, yes_id]], dim=1)
            probs = torch.softmax(pair.to(torch.float32), dim=1)[:, 1]
            scores.extend(probs.tolist())

    ranked = sorted(
        ({"index": index, "relevance_score": score} for index, score in enumerate(scores)),
        key=lambda item: item["relevance_score"],
        reverse=True,
    )
    if top_n:
        ranked = ranked[:top_n]
    return ranked


app = FastAPI(title="KBQA Models", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def startup() -> None:
    load_embedding()
    if PRELOAD_RERANKER:
        load_reranker()


@app.get("/healthz")
def healthz() -> dict[str, Any]:
    return {
        "ok": state.embedding_loaded,
        "embedding": state.embedding_loaded,
        "reranker": state.rerank_loaded,
        "dtype": MODEL_DTYPE,
        "embedding_path": EMBEDDING_PATH,
        "rerank_path": RERANK_PATH,
    }


@app.get("/v1/models")
def models() -> dict[str, Any]:
    return {
        "data": [
            {"id": "Qwen3-Embedding-0.6B", "object": "model"},
            {"id": "Qwen3-Reranker-0.6B", "object": "model"},
        ]
    }


@app.post("/v1/embeddings")
def embeddings(request: EmbeddingRequest) -> dict[str, Any]:
    texts = as_list(request.input)
    if not texts:
        raise HTTPException(status_code=400, detail="input is empty")
    vectors = embed(texts, request.input_type, request.instruction, request.dimensions)
    data = [
        {"object": "embedding", "index": index, "embedding": vector}
        for index, vector in enumerate(vectors)
    ]
    return {
        "object": "list",
        "model": request.model or "Qwen3-Embedding-0.6B",
        "data": data,
        "usage": {"prompt_tokens": 0, "total_tokens": 0},
    }


@app.post("/v1/rerank")
def rerank_endpoint(request: RerankRequest) -> dict[str, Any]:
    if not request.documents:
        return {"results": [], "model": request.model or "Qwen3-Reranker-0.6B"}
    documents = [
        doc if isinstance(doc, str) else str(doc.get("text", ""))
        for doc in request.documents
    ]
    results = rerank(request.query, documents, request.instruction, request.top_n)
    if request.return_documents:
        for item in results:
            item["document"] = {"text": documents[item["index"]]}
    return {"results": results, "model": request.model or "Qwen3-Reranker-0.6B"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app:app", host="0.0.0.0", port=int(os.getenv("PORT", "8000")))
