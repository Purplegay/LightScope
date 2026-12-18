# SPDX-License-Identifier: GPL-3.0-only
[CmdletBinding()]
param([switch]$Legacy, [switch]$Test)
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    node shared/build.cjs
    if ($LASTEXITCODE) { throw 'Web build failed' }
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
    Copy-Item -LiteralPath artifacts/desktop/LightScope.exe -Destination artifacts/desktop/手机连接.exe -Force
    if (!$Test) { return }
    $run = "artifacts/test-" + [guid]::NewGuid().ToString('N')
    New-Item -ItemType Directory -Path $run | Out-Null
    foreach ($name in $projects.Keys) {
        $params = if ($name -eq 'desktop') { '--test' } else { "--self-test $run/legacy" }
        $process = Start-Process -FilePath (Resolve-Path "artifacts/$name/LightScope.exe") -ArgumentList $params -Wait -WindowStyle Hidden -PassThru
        if ($process.ExitCode -ne 0) { throw "$name self-test failed. Check $run" }
        Write-Output "PASS $name"
    }
    node shared/desktop-check.cjs "$run/window"
    if ($LASTEXITCODE) { throw 'Desktop window check failed' }
    node shared/verify.cjs "$run/web"
    if ($LASTEXITCODE) { throw 'Web verification failed' }
    Write-Output "PASS $run"
} finally {
    Pop-Location
}
