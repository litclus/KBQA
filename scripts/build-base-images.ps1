param(
  [switch]$SkipModels,
  [switch]$SkipNode,
  [switch]$SkipParser
)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

if (-not $SkipNode) {
  Write-Host '==> building kbqa/node-playwright:local'
  docker build -t kbqa/node-playwright:local -f docker/node-playwright.Dockerfile .
}

if (-not $SkipParser) {
  Write-Host '==> building kbqa/parser:local'
  docker build -t kbqa/parser:local -f Services/parser/Dockerfile Services/parser
}

if (-not $SkipModels) {
  Write-Host '==> building kbqa/models:cpu (downloads ~2.5GB of Qwen3 weights)'
  docker build -t kbqa/models:cpu -f Services/models/Dockerfile Services/models
}

Write-Host '==> images'
docker images --filter "reference=kbqa/*"
