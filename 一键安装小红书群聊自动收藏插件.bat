@echo off
setlocal
chcp 65001 >nul
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-xhs-collector.ps1" %*
set "rc=%errorlevel%"
if "%~1"=="" pause
exit /b %rc%
