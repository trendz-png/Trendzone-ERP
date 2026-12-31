@echo off
title TrendzOne ERP - Backup
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\backup.ps1"
pause
