param(
  [string]$TargetDir = (Join-Path $env:USERPROFILE '.lightscope-vlm'),
  [switch]$OnlyEngine,
  [switch]$OnlyModel
)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null

$proxy = [System.Net.WebRequest]::GetSystemWebProxy().GetProxy([Uri]'https://github.com').AbsoluteUri
$pArgs = if ($proxy -and $proxy -ne 'https://github.com/') { @('-x', $proxy) } else { @() }
Write-Host "Target: $TargetDir"
if ($pArgs.Count) { Write-Host "Using system proxy: $proxy" }

function Fetch-File([string[]]$Urls, [string]$OutFile, [string]$Label) {
  Write-Host "`n[下载中] $Label" -ForegroundColor Cyan
  foreach ($u in $Urls) {
    $useProxy = $u -notmatch 'hf-mirror\.com|gh-proxy\.|ghproxy\.'
    $args = @('--fail', '-L', '-C', '-', '--progress-bar', '--retry', '2', '--retry-delay', '2', '--connect-timeout', '15', '--speed-limit', '100000', '--speed-time', '15', '-o', $OutFile, $u)
    if ($useProxy -and $pArgs.Count) { $args += $pArgs }
    Write-Host "  源: $u" -ForegroundColor DarkGray
    & curl.exe @args
    if ($LASTEXITCODE -eq 0 -and (Test-Path $OutFile) -and (Get-Item $OutFile).Length -gt 1000000) {
      $sz = (Get-Item $OutFile).Length
      Write-Host ("  [完成] {0} ({1:N1} MB)" -f $Label, ($sz / 1MB)) -ForegroundColor Green
      return
    }
  }
  throw "All mirrors failed for: $Label"
}

if (-not $OnlyModel) {
  $zip = Join-Path $TargetDir 'llama-win-vulkan.zip'
  if (-not (Test-Path (Join-Path $TargetDir 'llama-server.exe'))) {
    Fetch-File @(
      'https://gh-proxy.com/https://github.com/ggml-org/llama.cpp/releases/download/b13435/llama-b13435-bin-win-vulkan-x64.zip',
      'https://github.com/ggml-org/llama.cpp/releases/download/b13435/llama-b13435-bin-win-vulkan-x64.zip'
    ) $zip 'llama.cpp Vulkan (b13435)'
    $tmp = Join-Path $TargetDir '_extract'
    if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }
    Expand-Archive -Path $zip -DestinationPath $tmp -Force
    Get-ChildItem -Path $tmp -Recurse -File | Where-Object { $_.Name -eq 'llama-server.exe' -or $_.Extension -eq '.dll' } | ForEach-Object {
      Copy-Item $_.FullName -Destination (Join-Path $TargetDir $_.Name) -Force
    }
    Remove-Item -Recurse -Force $tmp
    Remove-Item -Force $zip
  } else {
    Write-Host 'llama-server.exe already present.'
  }

  $mmproj = Join-Path $TargetDir 'mmproj-qwen2.5vl-7b-f16.gguf'
  if (-not (Test-Path $mmproj) -or (Get-Item $mmproj).Length -lt 1000000000) {
    Fetch-File @(
      'https://hf-mirror.com/unsloth/Qwen2.5-VL-7B-Instruct-GGUF/resolve/main/mmproj-F16.gguf',
      'https://huggingface.co/unsloth/Qwen2.5-VL-7B-Instruct-GGUF/resolve/main/mmproj-F16.gguf'
    ) $mmproj 'Qwen2.5-VL-7B mmproj (F16)'
  } else {
    Write-Host 'mmproj-qwen2.5vl-7b-f16.gguf already present.'
  }
}

if (-not $OnlyEngine) {
  $model = Join-Path $TargetDir 'qwen2.5vl-7b-q4.gguf'
  if (-not (Test-Path $model) -or (Get-Item $model).Length -lt 4650000000) {
    Fetch-File @(
      'https://hf-mirror.com/unsloth/Qwen2.5-VL-7B-Instruct-GGUF/resolve/main/Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf',
      'https://huggingface.co/unsloth/Qwen2.5-VL-7B-Instruct-GGUF/resolve/main/Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf'
    ) $model 'Qwen2.5-VL-7B-Instruct (Q4_K_M)'
  } else {
    Write-Host 'qwen2.5vl-7b-q4.gguf already present.'
  }
}
if (-not $OnlyModel) {
  if (!(Test-Path -LiteralPath (Join-Path $TargetDir 'llama-server.exe') -PathType Leaf)) { throw 'Missing llama-server.exe' }
  if ((Get-Item -LiteralPath $mmproj).Length -lt 1000000000) { throw 'Incomplete visual projector. Retry to resume.' }
}
if (-not $OnlyEngine -and (Get-Item -LiteralPath $model).Length -lt 4650000000) { throw 'Incomplete 7B weights. Retry to resume.' }
Write-Host 'ALL_VLM_7B_READY'
