@echo off
title TrendzOne ERP - Verify
echo Running typecheck, lint, and API test suites...
call npm run typecheck --prefix "%~dp0" && call npm run lint --prefix "%~dp0" && call npm test --prefix "%~dp0"
pause
