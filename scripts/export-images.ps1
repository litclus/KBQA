param(
  [string]$Output = 'dist/images/kbqa-images.tar'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

$images = @(
  'kbqa/node-playwright:local',
  'kbqa/parser:local',
  'kbqa/models:cpu',
  'kbqa/api:local',
  'kbqa/web:local',
  'kbqa/crawler:local',
  'kbqa/ws:local',
  'kbqa/mcp:local'
) | Where-Object {
  docker image inspect $_ 2>$null | Out-Null
  $LASTEXITCODE -eq 0
}

if (-not $images) {
  throw 'No kbqa images found to export.'
}

$outputPath = Join-Path $root $Output
New-Item -ItemType Directory -Force -Path (Split-Path $outputPath -Parent) | Out-Null

Write-Host "==> saving $($images.Count) images to $outputPath"
docker save -o $outputPath @images
Write-Host "==> done: $outputPath"
