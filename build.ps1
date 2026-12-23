# SPDX-License-Identifier: GPL-3.0-only
[CmdletBinding()]
param([switch]$AI, [switch]$Legacy, [switch]$Test)
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    node shared/build.cjs
    if ($LASTEXITCODE) { throw 'Web build failed' }
    if ($AI) {
        node shared/build.cjs --ai
        if ($LASTEXITCODE) { throw 'AI build failed. Run ./fetch-ai.ps1 first.' }
    }
    $projects = @{desktop = 'desktop'}
    if ($Legacy) { $projects.legacy = 'src' }
    foreach ($name in $projects.Keys) {
        $source = $projects[$name]
        $out = Join-Path 'artifacts' $name
        dotnet restore "$source/LightScope.csproj" --configfile "$source/NuGet.Config"
        if ($LASTEXITCODE) { throw "Restore failed for $name" }
        dotnet publish "$source/LightScope.csproj" -c Release --no-restore --disable-build-servers -o $out
        if ($LASTEXITCODE) { throw "Publish failed for $name" }
        Copy-Item -LiteralPath LICENSE, README.md, shared/Lucide-LICENSE.txt -Destination $out -Force
    }
    Copy-Item -LiteralPath '一键检查并下载离线大模型.bat','仅校验离线大模型.bat','fetch-vlm-7b.ps1','LightScope-离线大模型手动下载说明.txt','一键安装小红书群聊自动收藏插件.bat','install-xhs-collector.ps1' -Destination artifacts/desktop -Force
    if (Test-Path 'extensions') { Copy-Item -Path 'extensions' -Destination 'artifacts/desktop/extensions' -Recurse -Force }
    if ($AI) {
        node shared/build.cjs --ai-dir
        if ($LASTEXITCODE) { throw 'AI dir build failed. Run ./fetch-ai.ps1 first.' }
    } else {
        Copy-Item -LiteralPath 'LightScope-Web.html' -Destination artifacts/desktop/LightScope-Web.html -Force
    }
    Copy-Item -LiteralPath artifacts/desktop/LightScope.exe -Destination artifacts/desktop/手机连接.exe -Force
    Copy-Item -LiteralPath artifacts/desktop/LightScope.exe -Destination artifacts/desktop/启动网页版.exe -Force
    if (!$Test) { return }
    $run = "artifacts/test-" + [guid]::NewGuid().ToString('N')
    New-Item -ItemType Directory -Path $run | Out-Null
    foreach ($name in $projects.Keys) {
        $params = if ($name -eq 'desktop') { '--test' } else { "--self-test $run/legacy" }
        $process = Start-Process -FilePath (Resolve-Path "artifacts/$name/LightScope.exe") -ArgumentList $params -Wait -WindowStyle Hidden -PassThru
        if ($process.ExitCode -ne 0) { throw "$name self-test failed. Check $run" }
        Write-Output "PASS $name"
    }
    node shared/transfer-check.cjs
    if ($LASTEXITCODE) { throw 'Color transfer verification failed' }
    node shared/desktop-check.cjs "$run/window"
    if ($LASTEXITCODE) { throw 'Desktop window check failed' }
    $page = if ($AI) { "LightScope-AI.html" } else { "LightScope-Web.html" }
    node shared/verify.cjs "$run/web" $page
    if ($LASTEXITCODE) { throw 'Web verification failed' }
    Write-Output "PASS $run"
} finally {
    Pop-Location
}
