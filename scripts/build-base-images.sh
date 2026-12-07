#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

BUILD_NODE=1
BUILD_PARSER=1
BUILD_MODELS=1

for arg in "$@"; do
  case "$arg" in
    --skip-node) BUILD_NODE=0 ;;
    --skip-parser) BUILD_PARSER=0 ;;
    --skip-models) BUILD_MODELS=0 ;;
  esac
done

if [ "$BUILD_NODE" = "1" ]; then
  echo "==> building kbqa/node-playwright:local"
  docker build -t kbqa/node-playwright:local -f docker/node-playwright.Dockerfile .
fi

if [ "$BUILD_PARSER" = "1" ]; then
  echo "==> building kbqa/parser:local"
  docker build -t kbqa/parser:local -f Services/parser/Dockerfile Services/parser
fi

if [ "$BUILD_MODELS" = "1" ]; then
  echo "==> building kbqa/models:cpu (downloads ~2.5GB of Qwen3 weights)"
  docker build -t kbqa/models:cpu -f Services/models/Dockerfile Services/models
fi

docker images --filter "reference=kbqa/*"
