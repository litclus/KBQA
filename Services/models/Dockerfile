FROM python:3.11-slim

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_DEFAULT_TIMEOUT=120 \
    PIP_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple \
    MODEL_ROOT=/models \
    TORCH_NUM_THREADS=2

WORKDIR /app

RUN if [ -f /etc/apt/sources.list.d/debian.sources ]; then \
      sed -i 's|deb.debian.org|mirrors.aliyun.com|g' /etc/apt/sources.list.d/debian.sources; \
    fi \
    && apt-get update \
    && apt-get install -y --no-install-recommends git curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Torch CPU wheel from the Aliyun PyTorch mirror; dependencies come from the
# Tsinghua PyPI mirror configured above.
ARG TORCH_FIND_LINKS=https://mirrors.aliyun.com/pytorch-wheels/cpu
RUN pip install --upgrade pip \
    && pip install "torch==2.5.1+cpu" --find-links ${TORCH_FIND_LINKS}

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
