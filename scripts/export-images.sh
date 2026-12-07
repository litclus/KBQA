#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

OUTPUT="${1:-dist/images/kbqa-images.tar}"
IMAGES=()

for image in \
  kbqa/node-playwright:local \
  kbqa/parser:local \
  kbqa/models:cpu \
  kbqa/api:local \
  kbqa/web:local \
  kbqa/crawler:local \
  kbqa/ws:local \
  kbqa/mcp:local; do
  if docker image inspect "$image" >/dev/null 2>&1; then
    IMAGES+=("$image")
  fi
done

if [ "${#IMAGES[@]}" -eq 0 ]; then
  echo "No kbqa images found to export." >&2
  exit 1
fi

mkdir -p "$(dirname "$OUTPUT")"
echo "==> saving ${#IMAGES[@]} images to $OUTPUT"
docker save -o "$OUTPUT" "${IMAGES[@]}"
echo "==> done: $OUTPUT"
