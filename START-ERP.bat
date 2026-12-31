@echo off
title TrendzOne ERP - Start
echo Starting TrendzOne ERP (PostgreSQL, API, Web)...
node -v >nul 2>&1 || (echo ERROR: Node.js 22+ is required. & pause & exit /b 1)
if not exist "%~dp0node_modules" (
  echo Installing dependencies...
  call npm install --prefix "%~dp0"
)
powershell -NoProfile -Command "if (-not (Get-NetTCPConnection -State Listen -LocalPort 54329 -ErrorAction SilentlyContinue)) { Start-Process -FilePath 'cmd.exe' -ArgumentList '/k title TrendzOne-DB && cd /d %~dp0 && npm run db' }"
powershell -NoProfile -Command "if (-not (Get-NetTCPConnection -State Listen -LocalPort 4100 -ErrorAction SilentlyContinue)) { Start-Process -FilePath 'cmd.exe' -ArgumentList '/k title TrendzOne-API && cd /d %~dp0 && npm run dev:api' }"
powershell -NoProfile -Command "if (-not (Get-NetTCPConnection -State Listen -LocalPort 3100 -ErrorAction SilentlyContinue)) { Start-Process -FilePath 'cmd.exe' -ArgumentList '/k title TrendzOne-Web && cd /d %~dp0 && npm run dev:web' }"
echo Waiting for health check at http://localhost:4100/api/health ...
powershell -NoProfile -Command "for ($i=0; $i -lt 30; $i++) { try { if ((Invoke-WebRequest http://localhost:4100/api/health -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200) { exit 0 } } catch {}; Start-Sleep -Seconds 2 }; exit 1"
if errorlevel 1 (
  echo WARNING: API health check timed out. Check the TrendzOne-API window for errors.
) else (
  echo TrendzOne ERP is running!
  start http://localhost:3100
)
pause
