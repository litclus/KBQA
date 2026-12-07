#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "==> building kbqa/app:local (requires kbqa/node-playwright:local)"
docker build -t kbqa/app:local -f docker/app.Dockerfile .
docker images --filter "reference=kbqa/app"
