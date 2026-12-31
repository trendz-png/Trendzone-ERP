# TrendzOne ERP — Safe Isolated Restore Script
# Refuses to overwrite the active database ('trendzone' on port 54329).
param(
  [Parameter(Mandatory=$true)][string]$DumpFile,
  [Parameter(Mandatory=$true)][string]$TargetDatabaseUrl
)
$ErrorActionPreference = "Stop"

if (-not (Test-Path $DumpFile)) {
  throw "Dump file not found: $DumpFile"
}
if ($TargetDatabaseUrl -match "127\.0\.0\.1:54329/trendzone($|\?)" -or $TargetDatabaseUrl -match "localhost:54329/trendzone($|\?)") {
  throw "REFUSED: TargetDatabaseUrl points to the active development database. Specify an isolated restore database URL."
}
if (-not (Get-Command pg_restore -ErrorAction SilentlyContinue)) {
  throw "pg_restore is not on PATH. Install PostgreSQL client tools or run pg_restore from PostgreSQL bin/."
}

Write-Host "Restoring $DumpFile into isolated target database..."
pg_restore --no-owner --clean --if-exists --dbname="$TargetDatabaseUrl" "$DumpFile"
Write-Host "Restore complete. Verify schema_migrations, table counts, stock_balances, and journal_entries before use."
