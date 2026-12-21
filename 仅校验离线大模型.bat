@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
call "%~dp0一键检查并下载离线大模型.bat" check
set "rc=%errorlevel%"
if "%~1"=="" pause
exit /b %rc%
