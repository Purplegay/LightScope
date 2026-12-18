# SPDX-License-Identifier: GPL-3.0-only
[CmdletBinding()]
param([switch]$SkipModels)
$ErrorActionPreference = 'Stop'
$dest = Join-Path $PSScriptRoot 'artifacts/ai-assets'
New-Item -ItemType Directory -Force -Path $dest | Out-Null
$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'shared/ai-assets.json') -Raw | ConvertFrom-Json -AsHashtable
foreach ($item in $manifest.GetEnumerator()) {
    if ($SkipModels -and $item.Value.model) { continue }
    $file = Join-Path $dest $item.Key
    if (!(Test-Path -LiteralPath $file) -or (Get-FileHash -LiteralPath $file).Hash -ne $item.Value.sha256) {
        Invoke-WebRequest -Uri $item.Value.url -OutFile "$file.part" -TimeoutSec 240
        if ((Get-FileHash -LiteralPath "$file.part").Hash -ne $item.Value.sha256) { throw "SHA-256 mismatch for $file" }
        Move-Item -LiteralPath "$file.part" -Destination $file -Force
    }
    Write-Output "Verified $($item.Key)"
}
