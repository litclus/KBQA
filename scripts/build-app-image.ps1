$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

Write-Host '==> building kbqa/node-playwright:local'
docker build -t kbqa/node-playwright:local -f docker/node-playwright.Dockerfile .

Write-Host '==> building kbqa/app:local (api + ws + ingest)'
docker build -t kbqa/app:local -f docker/app.Dockerfile .

Write-Host '==> building kbqa/worker:local (Playwright crawler)'
docker build -t kbqa/worker:local -f docker/worker.Dockerfile .

Write-Host '==> building kbqa/parser:local (pdfplumber)'
docker build -t kbqa/parser:local -f Services/parser/Dockerfile Services/parser

docker images --filter "reference=kbqa/*"
