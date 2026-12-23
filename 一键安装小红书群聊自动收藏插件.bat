@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
title LightScope 小红书群聊自动收藏插件 - 一键安装助手

set "ROOT=%~dp0"
set "SRC_EXT=%ROOT%extensions\xhs-group-collector"
set "SRC_USERJS=%ROOT%extensions\lightscope-xhs-collector.user.js"
set "DEST_EXT=%LOCALAPPDATA%\LightScope\Extension\xhs-group-collector"
set "INBOX_DIR=%LOCALAPPDATA%\LightScope\Vault\inbox"

echo ============================================================
echo   LightScope 小红书群聊离线自动收藏插件 · 一键安装助手
echo ============================================================
echo.

if not exist "%SRC_EXT%\manifest.json" (
  echo [错误] 未找到扩展源文件：%SRC_EXT%\manifest.json
  echo 请确认在 LightScope 目录内运行本脚本。
  pause
  exit /b 1
)

echo [1/3] 正在部署离线扩展与本地收件箱目录...
if not exist "%DEST_EXT%" mkdir "%DEST_EXT%"
if not exist "%INBOX_DIR%" mkdir "%INBOX_DIR%"
xcopy /E /I /Y "%SRC_EXT%\*" "%DEST_EXT%\" >nul
if exist "%SRC_USERJS%" copy /Y "%SRC_USERJS%" "%LOCALAPPDATA%\LightScope\Extension\lightscope-xhs-collector.user.js" >nul

echo       扩展目录：%DEST_EXT%
echo       离线投递目录：%INBOX_DIR%
echo.

echo [2/3] 已自动将扩展路径复制到剪贴板！
powershell -NoProfile -Command "Set-Clipboard -Value '%DEST_EXT%'" >nul 2>&1

echo [3/3] 请选择安装方式（完全离线本机运行，不上传任何数据）：
echo.
echo   [1] 安装到 Chrome（打开扩展管理页 + 弹出扩展文件夹，推荐）
echo   [2] 安装到 Edge  （打开扩展管理页 + 弹出扩展文件夹）
echo   [3] 使用油猴脚本（Tampermonkey，打开脚本所在目录）
echo   [4] 打开离线链接投递目录（丢入 .txt 链接清单自动收藏）
echo   [0] 仅完成本地部署并退出
echo.
set /p "CHOICE=请输入数字 [1-4/0] 后回车: "

if "%CHOICE%"=="1" goto :OPEN_CHROME
if "%CHOICE%"=="2" goto :OPEN_EDGE
if "%CHOICE%"=="3" goto :OPEN_USERJS
if "%CHOICE%"=="4" goto :OPEN_INBOX
goto :DONE

:OPEN_CHROME
echo.
echo 正在打开 Chrome 扩展管理页与扩展目录...
echo 【操作步骤】
echo   1. 打开 Chrome 右上角「开发者模式」开关
echo   2. 点击左上角「加载已解压的扩展程序」
echo   3. 直接按 Ctrl+V 粘贴路径（已自动复制）并选择文件夹即可！
echo   4. 启动 LightScope.exe，打开小红书网页版群聊即可看到右下角「★ LightScope 群聊收藏」浮窗。
start "" explorer "%DEST_EXT%"
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
  start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" "chrome://extensions/"
) else if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" (
  start "" "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" "chrome://extensions/"
) else if exist "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe" (
  start "" "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe" "chrome://extensions/"
) else (
  echo [提示] 未自动定位到 chrome.exe，请手动在 Chrome 地址栏打开 chrome://extensions/
)
goto :DONE

:OPEN_EDGE
echo.
echo 正在打开 Edge 扩展管理页与扩展目录...
echo 【操作步骤】
echo   1. 打开 Edge 左侧「开发人员模式」开关
echo   2. 点击「加载解压缩的扩展」
echo   3. 直接按 Ctrl+V 粘贴路径（已自动复制）并选择文件夹即可！
start "" explorer "%DEST_EXT%"
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" (
  start "" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" "edge://extensions/"
) else if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" (
  start "" "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" "edge://extensions/"
) else (
  echo [提示] 未自动定位到 msedge.exe，请手动在 Edge 地址栏打开 edge://extensions/
)
goto :DONE

:OPEN_USERJS
echo.
echo 已复制油猴脚本位置：%LOCALAPPDATA%\LightScope\Extension\lightscope-xhs-collector.user.js
echo 请在 Tampermonkey 面板点击「添加新脚本」，粘贴该文件内容并保存即可。
start "" explorer /select,"%LOCALAPPDATA%\LightScope\Extension\lightscope-xhs-collector.user.js"
goto :DONE

:OPEN_INBOX
echo.
echo 将任意包含小红书/B站/抖音分享链接的 .txt 文件放入此目录，
echo 运行 LightScope.exe 后将每 6 秒自动扫描入库，处理完自动归档到 done\。
start "" explorer "%INBOX_DIR%"
goto :DONE

:DONE
echo.
echo 完成！按任意键关闭窗口...
pause >nul
