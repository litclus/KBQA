FROM python:3.11-slim

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    MODEL_ROOT=/models \
    TORCH_NUM_THREADS=2

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends git curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

RUN pip install --upgrade pip \
    && pip install torch==2.5.1 --index-url https://download.pytorch.org/whl/cpu

COPY requirements.txt ./requirements.txt
RUN pip install -r requirements.txt

COPY app.py ./app.py

ARG EMBEDDING_MODEL=Qwen/Qwen3-Embedding-0.6B
ARG RERANK_MODEL=Qwen/Qwen3-Reranker-0.6B
ARG SKIP_MODEL_DOWNLOAD=0

RUN if [ "$SKIP_MODEL_DOWNLOAD" = "1" ]; then \
      echo "Skipping model download"; \
    else \
      modelscope download --model ${EMBEDDING_MODEL} --local_dir ${MODEL_ROOT}/Qwen3-Embedding-0.6B && \
      modelscope download --model ${RERANK_MODEL} --local_dir ${MODEL_ROOT}/Qwen3-Reranker-0.6B; \
    fi

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=10s --start-period=120s --retries=5 \
  CMD curl -fsS http://localhost:8000/healthz || exit 1

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
