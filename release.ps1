#requires -Version 7.2
# SPDX-License-Identifier: GPL-3.0-only
[CmdletBinding()]
param(
    [ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version,
    [switch]$WebTest
)
$ErrorActionPreference='Stop'
if (!$IsWindows) { throw 'Run on Windows x64 with .NET 10 SDK.' }
$project='desktop/LightScope.csproj'
$build=Join-Path $PSScriptRoot 'artifacts/release-build'
$work=Join-Path $build ([guid]::NewGuid().ToString('N'))
$dist=Join-Path $PSScriptRoot 'dist'

function Invoke-ReleaseTool([string]$Tool, [string[]]$Arguments) {
    & $Tool @Arguments
    if ($LASTEXITCODE) { throw "$Tool $Arguments failed ($LASTEXITCODE)" }
}
function Test-Launcher([string]$Folder, [string[]]$Arguments, [string]$Cache, [int]$Expected=0) {
    $info=[System.Diagnostics.ProcessStartInfo]::new((Join-Path $Folder 'LightScope.exe'))
    $info.UseShellExecute=$false
    $info.CreateNoWindow=$true
    $info.WindowStyle='Hidden'
    $info.Environment['LIGHTSCOPE_MODEL_DIR']=$Cache
    foreach ($arg in $Arguments) { $info.ArgumentList.Add($arg) }
    # The corrupt-model test deliberately emits an error. Keep it out of successful build logs.
    $info.RedirectStandardError=$Expected -ne 0
    $proc=[System.Diagnostics.Process]::Start($info)
    try {
        if ($info.RedirectStandardError) { $proc.BeginErrorReadLine() }
        if (!$proc.WaitForExit(60000)) { $proc.Kill($true); throw 'Launcher test timed out' }
        if ($proc.ExitCode -ne $Expected) { throw "Launcher $Arguments returned $($proc.ExitCode), expected $Expected" }
    } finally { $proc.Dispose() }
    if ($Expected -ne 0) { Write-Output 'PASS invalid model rejected' }
    else { Write-Output "PASS $Arguments" }
}
# Install the exact build that passed the ZIP tests. Do not mirror/delete
# the directory: downloaded weights and user files may also live here.
function Publish-Release([string]$Base, [string]$Archive, [string]$Desktop, [string]$Output) {
    foreach ($dir in @($Desktop, "$Desktop/ai", $Output)) {
        $folder = New-Item -ItemType Directory -Path $dir -Force
        if ($folder.LinkType -or $folder.Parent.LinkType) { throw "Refusing linked release directory: $dir" }
    }
    $running = Get-Process -Name LightScope,启动网页版,手机连接 -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -and (Split-Path -Parent $_.Path) -eq $Desktop }
    if ($running) { throw "请先退出 $Desktop 中运行的光谱暗房服务，再重新打包。原版本已保留。" }

    # Keep the historical shortcuts local and outside the ZIP.
    Copy-Item -LiteralPath "$PSScriptRoot/README.md" -Destination $Base
    foreach ($alias in '启动网页版.exe','手机连接.exe') {
        Copy-Item -LiteralPath "$Base/LightScope.exe" -Destination "$Base/$alias"
    }
    $files = [ordered]@{}
    foreach ($file in Get-ChildItem -LiteralPath $Base -Recurse -File) {
        $dest = Join-Path $Desktop ([IO.Path]::GetRelativePath($Base, $file.FullName))
        $files[$dest] = $file.FullName
    }
    # Retire the old framework-dependent launcher's sidecars.
    foreach ($name in 'LightScope.dll','LightScope.deps.json','LightScope.runtimeconfig.json') {
        $dest = Join-Path $Desktop $name
        if (!$files.Contains($dest) -and (Test-Path -LiteralPath $dest -PathType Leaf)) { $files[$dest] = $null }
    }
    foreach ($file in $Archive, "$Archive.sha256") {
        $files[(Join-Path $Output (Split-Path -Leaf $file))] = $file
    }
    $backup = Join-Path (Split-Path -Parent $Desktop) ('release-backup-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $backup | Out-Null
    $saved = @{}
    $installed = [Collections.Generic.List[string]]::new()
    try {
        foreach ($dest in $files.Keys) {
            if (Test-Path -LiteralPath $dest) {
                $old = Get-Item -LiteralPath $dest -Force
                if ($old.LinkType -or $old.PSIsContainer) { throw "Unexpected release target: $dest" }
                $previous = Join-Path $backup "$($saved.Count)-$($old.Name)"
                [IO.File]::Move($dest, $previous)
                $saved[$dest] = $previous
            }
            if ($files[$dest]) {
                [IO.File]::Move($files[$dest], $dest)
                $installed.Add($dest)
            }
        }
    } catch {
        $failure = $_
        try {
            foreach ($dest in $installed) { [IO.File]::Move($dest, $files[$dest]) }
            foreach ($dest in $saved.Keys) { [IO.File]::Move($saved[$dest], $dest) }
        } catch {
            throw "发布失败，自动恢复未完成，请保留备份 $backup 。$failure / $_"
        }
        Remove-Item -LiteralPath $backup
        throw $failure
    }
    try {
        foreach ($old in $saved.Values) { Remove-Item -LiteralPath $old -ErrorAction Stop }
        [IO.Directory]::Delete($backup, $false)
    } catch { Write-Warning "新版已同步，旧文件备份未能清理：$backup" }
    Write-Output "Desktop ready: $Desktop\LightScope.exe"
}
Push-Location -LiteralPath $PSScriptRoot
try {
    if (!$Version) { $Version=([xml](Get-Content -Raw $project)).Project.PropertyGroup.Version }
    if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected version X.Y.Z' }
    $manifest=Get-Content -Raw shared/ai-assets.json | ConvertFrom-Json -AsHashtable
    $models=@($manifest.Keys | Where-Object { $manifest[$_].model })
    foreach ($required in 'face.task','segment.tflite','depth-v2-small.onnx') {
        if ($required -notin $models) { throw "Missing required model: $required" }
    }
    if ($models.Count -ne 3) { throw 'Expected exactly three base models. Review the release manifest.' }
    foreach ($key in $manifest.Keys) {
        $item=$manifest[$key]
        if ($key -notmatch '^[\w.-]+$' -or $key -match '\.\.' -or $item.url -notmatch '^https://' -or $item.sha256 -notmatch '^[0-9a-f]{64}$' -or ($item.model -and $item.bytes -le 0)) { throw "Invalid asset: $key" }
    }
    New-Item -ItemType Directory -Path $work,$dist -Force | Out-Null
    ./fetch-ai.ps1
    Invoke-ReleaseTool node @('shared/transfer-check.cjs')
    $name="LightScope-$Version-win-x64"
    $base=Join-Path $work $name
    $common=@($project,'-r','win-x64','--artifacts-path',(Join-Path $work 'build'),
        '-p:LightScopeRelease=true','-p:PublishSingleFile=true','-p:SelfContained=true',"-p:Version=$Version")
    Invoke-ReleaseTool dotnet (@('restore')+$common+'-p:RestoreSources=https://api.nuget.org/v3/index.json')
    Invoke-ReleaseTool dotnet (@('publish')+$common+@('-c','Release','--no-restore','--disable-build-servers',
        '-p:IncludeNativeLibrariesForSelfExtract=true','-p:EnableCompressionInSingleFile=true','-o',$base))
    Invoke-ReleaseTool node @('shared/build.cjs','--out-dir',$base)
    Rename-Item -LiteralPath "$base/LightScope-Web.html" -NewName LightScope-Basic.html
    Invoke-ReleaseTool node @('shared/build.cjs','--ai-dir','--out-dir',$base)
    Copy-Item -LiteralPath LICENSE,shared/ai-assets.json,artifacts/ai-assets/apache.txt,desktop/使用说明.txt,desktop/THIRD-PARTY.txt -Destination $base
    $vlmFiles = @('一键检查并下载离线大模型.bat','仅校验离线大模型.bat','fetch-vlm-7b.ps1','LightScope-离线大模型手动下载说明.txt')
    Copy-Item -LiteralPath $vlmFiles -Destination $base
    $runtimePacks=Get-ChildItem -LiteralPath "$work/build" -Recurse -Filter project.assets.json | Select-Object -First 1
    $assetsJson=Get-Content -Raw -LiteralPath $runtimePacks.FullName | ConvertFrom-Json -AsHashtable
    foreach ($pack in $assetsJson.project.frameworks.Values.downloadDependencies) {
        if ($pack.name -notmatch '^microsoft\.(windowsdesktop|netcore)\.app\.runtime\.win-x64$') { continue }
        $component=$Matches[1]
        $packVersion=$pack.version.TrimStart('[').Split(',')[0]
        foreach ($source in $assetsJson.packageFolders.Keys) {
            $dir=Join-Path $source $pack.name $packVersion
            if (Test-Path -LiteralPath $dir) {
                foreach ($notice in Get-ChildItem -LiteralPath $dir -File | Where-Object { $_.Name -match '^(LICENSE(\.TXT)?|THIRD-PARTY-NOTICES\.TXT)$' }) {
                    Copy-Item -LiteralPath $notice.FullName -Destination "$base/$component-$($notice.Name)"
                }
                break
            }
        }
    }
    if ($WebTest) {
        Invoke-ReleaseTool node @('shared/desktop-check.cjs',"$work/window","$base/LightScope-Web.html")
        Invoke-ReleaseTool node @('shared/verify.cjs',"$work/web","$base/LightScope-Basic.html")
        Invoke-ReleaseTool node @('shared/verify.cjs',"$work/edits",'--review-live',"$base/LightScope.exe",'--edits')
    }
    $zip=Join-Path $work "$name.zip"
    [IO.Compression.ZipFile]::CreateFromDirectory($base,$zip,[IO.Compression.CompressionLevel]::Optimal,$true)
    $extract=Join-Path $work 'verify'
    [IO.Compression.ZipFile]::ExtractToDirectory($zip,$extract)
    $unpacked=Join-Path $extract $name
    $cache=Join-Path $work 'cache'
    foreach ($file in $models) {
        $path=Join-Path $unpacked "ai/$file"
        if ((Get-FileHash -LiteralPath $path).Hash -ne $manifest[$file].sha256) { throw "Model mismatch: $file" }
    }
    foreach ($file in $vlmFiles) {
        $path=Join-Path $unpacked $file
        if (!(Test-Path -LiteralPath $path -PathType Leaf)) { throw "Missing 7B file: $file" }
        if ((Get-FileHash -LiteralPath $path).Hash -ne (Get-FileHash -LiteralPath $file).Hash) {
            throw "7B file mismatch: $file"
        }
        if ($file -like '*.bat' -and [IO.File]::ReadAllText($path) -match '(?<!\r)\n') {
            throw "Use Windows CRLF line endings: $file"
        }
    }
    $installer=[IO.File]::ReadAllText((Join-Path $unpacked '一键检查并下载离线大模型.bat'))
    $checker=[IO.File]::ReadAllText((Join-Path $unpacked '仅校验离线大模型.bat'))
    if (!$installer.Contains('fetch-vlm-7b.ps1') -or !$installer.Contains('-CheckOnly') -or
        !$checker.Contains('一键检查并下载离线大模型.bat" check')) {
        throw 'Invalid 7B download or offline verification launcher.'
    }
    Write-Output 'PASS 7B download, offline verification and manual guide'
    if (Get-ChildItem -LiteralPath $unpacked -Recurse -File | Where-Object { $_.Extension -eq '.gguf' -or $_.Name -eq 'llama-server.exe' }) {
        throw 'Optional 7B runtime or weights found in release'
    }
    Test-Launcher $unpacked @('--test','--expect-full') $cache
    # Simulate a damaged installation in the extracted test copy only.
    $bad=Join-Path $work 'damaged'
    New-Item -Path $bad -ItemType Directory | Out-Null
    foreach ($file in $models) {
        [IO.File]::WriteAllBytes((Join-Path $unpacked "ai/$file"),[byte[]](0,1))
        [IO.File]::WriteAllBytes((Join-Path $bad $file),[byte[]](0,1))
    }
    Test-Launcher $unpacked @('--test','--expect-basic') $cache
    Test-Launcher $unpacked @('--import-models',$bad) $cache 1
    if (Get-ChildItem -LiteralPath $cache -File -Recurse) { throw 'Invalid model accepted' }
    Test-Launcher $unpacked @('--import-models',(Join-Path $base 'ai'),'--test','--expect-full') $cache
    Test-Launcher $unpacked @('--test','--expect-full') $cache
    $hash=(Get-FileHash -LiteralPath $zip).Hash.ToLowerInvariant()
    Set-Content -LiteralPath "$zip.sha256" -Value "$hash  $name.zip" -Encoding ascii
    Write-Output "PASS $name.zip $hash"
    Publish-Release $base $zip (Join-Path $PSScriptRoot 'artifacts/desktop') $dist
    Write-Output "Release ready: $dist\$name.zip"
} finally {
    Pop-Location
    if (Test-Path -LiteralPath $work) {
        $target=Get-Item -LiteralPath $work -Force
        if ($target.Parent.FullName -eq $build -and $target.Name -match '^[0-9a-f]{32}$' -and
            !$target.LinkType -and !(Get-Item -LiteralPath $build).LinkType -and !(Get-Item -LiteralPath "$PSScriptRoot/artifacts").LinkType) {
            Remove-Item -LiteralPath $target.FullName -Recurse -Force
        }
    }
}
