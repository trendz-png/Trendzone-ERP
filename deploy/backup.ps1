# TrendzOne ERP — Local PostgreSQL backup script (non-destructive snapshot via pg_dump)
param(
  [string]$OutDir = "apps/api/.backups"
)
$ErrorActionPreference = "Stop"
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$dest = Join-Path $OutDir "backup-$stamp"
New-Item -ItemType Directory -Force -Path $dest | Out-Null
Write-Host "Saving database metadata and secrets backup to $dest ..."
Copy-Item -Recurse -Force "apps/api/.secrets" (Join-Path $dest "secrets") -ErrorAction SilentlyContinue
$env:PGPASSWORD = $env:POSTGRES_PASSWORD ?? "trendz-dev-only"
if (Get-Command pg_dump -ErrorAction SilentlyContinue) {
  pg_dump -h 127.0.0.1 -p 54329 -U trendz -d trendzone -Fc -f (Join-Path $dest "trendzone.dump")
  Write-Host "Backup complete: $(Join-Path $dest 'trendzone.dump')"
} else {
  Write-Host "pg_dump not on PATH. Stop dev DB before copying apps/api/.data/pg for a cold backup, or run pg_dump from PostgreSQL bin/."
}
