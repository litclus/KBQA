#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "==> building kbqa/node-playwright:local"
docker build -t kbqa/node-playwright:local -f docker/node-playwright.Dockerfile .

echo "==> building kbqa/app:local (api + ws + ingest)"
docker build -t kbqa/app:local -f docker/app.Dockerfile .

echo "==> building kbqa/worker:local (Playwright crawler)"
docker build -t kbqa/worker:local -f docker/worker.Dockerfile .

echo "==> building kbqa/parser:local (pdfplumber)"
docker build -t kbqa/parser:local -f Services/parser/Dockerfile Services/parser

docker images --filter "reference=kbqa/*"
