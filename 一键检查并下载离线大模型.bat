@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
title 光谱暗房 · 可选 7B 视觉模型
set "VLM_DIR=%USERPROFILE%\.lightscope-vlm"
if exist "%~dp0vlm\qwen2.5vl-7b-q4.gguf" set "VLM_DIR=%~dp0vlm"
if exist "%~dp0vlm\Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf" set "VLM_DIR=%~dp0vlm"
set "MODE="
if /i "%~1"=="check" (
    set "MODE=-CheckOnly"
    echo 仅在本地校验，不联网、不下载、不修改文件。
) else (
    echo 已下载的模型只校验 SHA-256，缺失或未完成时才下载或续传。
)
powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0fetch-vlm-7b.ps1" -TargetDir "%VLM_DIR%" %MODE%
set "rc=%errorlevel%"
if "%rc%"=="0" (
    echo [成功] 可以在灯位图或复现教学中使用深度推理。
) else (
    echo [失败] 请查看上方提示。仍可使用快速分析。
)
if "%~1"=="" pause
exit /b %rc%
