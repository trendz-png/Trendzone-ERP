@echo off
title TrendzOne ERP - Stop
echo Stopping TrendzOne ERP windows started by START-ERP.bat...
taskkill /FI "WINDOWTITLE eq TrendzOne-Web*" /T /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq TrendzOne-API*" /T /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq TrendzOne-DB*" /T /F >nul 2>&1
echo Stopped TrendzOne ERP processes (unrelated applications untouched).
pause
