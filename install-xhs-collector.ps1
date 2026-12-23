# SPDX-License-Identifier: GPL-3.0-only
[CmdletBinding()]
param(
    [switch]$Quiet
)

$ErrorActionPreference = 'Stop'
try {
    [Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
    [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
} catch {}

$root = $PSScriptRoot
$srcExt = Join-Path $root 'extensions\xhs-group-collector'
$srcUserJs = Join-Path $root 'extensions\lightscope-xhs-collector.user.js'
$destBase = Join-Path $env:LOCALAPPDATA 'LightScope\Extension'
$destExt = Join-Path $destBase 'xhs-group-collector'
$destUserJs = Join-Path $destBase 'lightscope-xhs-collector.user.js'
$inboxDir = Join-Path $env:LOCALAPPDATA 'LightScope\Vault\inbox'

Write-Host '============================================================' -ForegroundColor Cyan
Write-Host '  LightScope 小红书群聊离线自动收藏插件 · 一键安装助手' -ForegroundColor Cyan
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host ''

if (-not (Test-Path (Join-Path $srcExt 'manifest.json'))) {
    Write-Host "[错误] 未找到扩展源文件：$srcExt\manifest.json" -ForegroundColor Red
    Write-Host '请确认在 LightScope 目录内运行本脚本。'
    exit 1
}

Write-Host '[1/3] 正在部署离线扩展与本地收件箱目录...'
New-Item -ItemType Directory -Path $destExt -Force | Out-Null
New-Item -ItemType Directory -Path $inboxDir -Force | Out-Null
Copy-Item -Path (Join-Path $srcExt '*') -Destination $destExt -Recurse -Force
if (Test-Path $srcUserJs) {
    Copy-Item -LiteralPath $srcUserJs -Destination $destUserJs -Force
}
$srcBiliJs = Join-Path $root 'extensions\lightscope-bili-collector.user.js'
if (Test-Path $srcBiliJs) {
    Copy-Item -LiteralPath $srcBiliJs -Destination (Join-Path $destBase 'lightscope-bili-collector.user.js') -Force
}

Write-Host "      扩展目录：$destExt"
Write-Host "      离线投递目录：$inboxDir"
Write-Host ''

try {
    Set-Clipboard -Value $destExt
    Write-Host '[2/3] 已自动将扩展路径复制到剪贴板！' -ForegroundColor Green
} catch {
    Write-Host '[2/3] 请手动复制上方扩展目录路径。' -ForegroundColor Yellow
}

if ($Quiet) {
    Write-Host '[3/3] 静默部署完成。'
    exit 0
}

Write-Host ''
Write-Host '[3/3] 请选择安装方式（完全离线本机运行，不上传任何数据）：'
Write-Host ''
Write-Host '  [1] 安装到 Chrome（打开扩展管理页 + 弹出扩展文件夹，推荐）'
Write-Host '  [2] 安装到 Edge  （打开扩展管理页 + 弹出扩展文件夹）'
Write-Host '  [3] 使用油猴脚本（Tampermonkey，打开脚本所在目录）'
Write-Host '  [4] 打开离线链接投递目录（丢入 .txt 链接清单自动收藏）'
Write-Host '  [0] 仅完成本地部署并退出'
Write-Host ''

$choice = (Read-Host '请输入数字 [1-4/0] 后回车').Trim()

function Find-Browser([string[]]$paths) {
    foreach ($p in $paths) {
        if ($p -and (Test-Path $p)) { return $p }
    }
    return $null
}

switch ($choice) {
    '1' {
        Write-Host ''
        Write-Host '正在打开 Chrome 扩展管理页与扩展目录...' -ForegroundColor Cyan
        Write-Host '【操作步骤】'
        Write-Host '  1. 打开 Chrome 右上角「开发者模式」开关'
        Write-Host '  2. 点击左上角「加载已解压的扩展程序」'
        Write-Host '  3. 直接按 Ctrl+V 粘贴路径（已自动复制）并选择文件夹即可！'
        Write-Host '  4. 启动 LightScope.exe，打开小红书网页版群聊即可看到右下角「★ LightScope 群聊收藏」浮窗。'
        Start-Process explorer.exe -ArgumentList $destExt
        $chrome = Find-Browser @(
            (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
            (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
            (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
        )
        if ($chrome) {
            Start-Process $chrome -ArgumentList 'chrome://extensions/'
        } else {
            Write-Host '[提示] 未自动定位到 chrome.exe，请手动在 Chrome 地址栏打开 chrome://extensions/' -ForegroundColor Yellow
        }
    }
    '2' {
        Write-Host ''
        Write-Host '正在打开 Edge 扩展管理页与扩展目录...' -ForegroundColor Cyan
        Write-Host '【操作步骤】'
        Write-Host '  1. 打开 Edge 左侧「开发人员模式」开关'
        Write-Host '  2. 点击「加载解压缩的扩展」'
        Write-Host '  3. 直接按 Ctrl+V 粘贴路径（已自动复制）并选择文件夹即可！'
        Start-Process explorer.exe -ArgumentList $destExt
        $edge = Find-Browser @(
            (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
            (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe')
        )
        if ($edge) {
            Start-Process $edge -ArgumentList 'edge://extensions/'
        } else {
            Write-Host '[提示] 未自动定位到 msedge.exe，请手动在 Edge 地址栏打开 edge://extensions/' -ForegroundColor Yellow
        }
    }
    '3' {
        Write-Host ''
        Write-Host "油猴脚本位置：$destUserJs"
        Write-Host '请在 Tampermonkey 面板点击「添加新脚本」，粘贴该文件内容并保存即可。'
        Start-Process explorer.exe -ArgumentList "/select,`"$destUserJs`""
    }
    '4' {
        Write-Host ''
        Write-Host '将任意包含小红书/B站/抖音分享链接的 .txt 文件放入此目录，'
        Write-Host '运行 LightScope.exe 后将每 6 秒自动扫描入库，处理完自动归档到 done\。'
        Start-Process explorer.exe -ArgumentList $inboxDir
    }
    default {
        Write-Host ''
        Write-Host '已完成本地部署。'
    }
}

Write-Host ''
Write-Host '完成！' -ForegroundColor Green
