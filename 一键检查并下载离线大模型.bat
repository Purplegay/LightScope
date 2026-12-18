@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
title 光谱暗房 · 可选 7B 视觉模型
echo 人脸、分割、景深已随程序提供，快速分析无需 7B。
echo 本工具仅检查和补齐 7B 视觉模型与推理引擎，首次下载约 6 GB。
set "VLM_DIR=%USERPROFILE%\.lightscope-vlm"
if exist "%~dp0vlm\qwen2.5vl-7b-q4.gguf" set "VLM_DIR=%~dp0vlm"
powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0fetch-vlm-7b.ps1" -TargetDir "%VLM_DIR%"
set "rc=%errorlevel%"
if "%rc%"=="0" (
    echo [成功] 可以在灯位图或复现教学中使用深度推理。
) else (
    echo [失败] 请检查网络与磁盘空间后重试。仍可使用快速分析。
)
if "%~1"=="" pause
exit /b %rc%
