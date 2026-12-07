$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

Write-Host '==> building kbqa/app:local (requires kbqa/node-playwright:local)'
docker build -t kbqa/app:local -f docker/app.Dockerfile .
docker images --filter "reference=kbqa/app"
