@echo off
call "%~dp0STOP-ERP.bat"
timeout /t 2 /nobreak >nul
call "%~dp0START-ERP.bat"
