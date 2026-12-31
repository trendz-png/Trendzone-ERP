@echo off
title TrendzOne ERP - Start Demo
echo Checking isolated demo database (trendzone_demo)...
call npm run demo:verify --prefix "%~dp0"
call "%~dp0START-ERP.bat"
