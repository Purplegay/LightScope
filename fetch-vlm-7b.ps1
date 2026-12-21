param(
  [string]$TargetDir = (Join-Path $env:USERPROFILE '.lightscope-vlm'),
  [switch]$OnlyEngine,
  [switch]$OnlyModel,
  [switch]$CheckOnly
)
$ErrorActionPreference = 'Stop'
if (-not $CheckOnly) { New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null }
Write-Host "Target: $TargetDir"

function Get-AssetPaths([string]$Name, [string]$OriginalName) {
  $path = Join-Path $TargetDir $Name
  $original = Join-Path $TargetDir $OriginalName
  if (Test-Path -LiteralPath $original -PathType Leaf) {
    if (Test-Path -LiteralPath $path -PathType Leaf) { return $path, $original }
    return $original
  }
  return $path
}

function Confirm-AssetHash([string]$Path, [string]$ExpectedHash) {
  Write-Host "  [本地校验 SHA-256] $Path"
  $sha = [Security.Cryptography.SHA256]::Create()
  try {
    $stream = [IO.File]::OpenRead((Get-Item -LiteralPath $Path).FullName)
    try { $actual = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '') }
    finally { $stream.Dispose() }
  } finally { $sha.Dispose() }
  if ($actual -ne $ExpectedHash) {
    throw "SHA-256 不匹配，已保留原文件，不会重新下载。$Path`n预期 $ExpectedHash`n实际 $actual"
  }
  Write-Host "  [SHA-256 通过] $actual" -ForegroundColor Green
}

function Fetch-File([string[]]$Urls, [string[]]$Paths, [string]$Label, [long]$ExpectedBytes, [string]$ExpectedHash) {
  Write-Host "`n[检查] $Label" -ForegroundColor Cyan
  # 手动下载名和自动下载名可能同时存在。先只读校验，避免向任何一份追加数据。
  if ($Paths.Count -gt 1) {
    $failures = @()
    foreach ($candidate in $Paths) {
      try {
        $size = (Get-Item -LiteralPath $candidate).Length
        if ($size -ne $ExpectedBytes) {
          $failures += "文件大小不符 ($size / $ExpectedBytes 字节) $candidate"
          continue
        }
        Confirm-AssetHash $candidate $ExpectedHash
        Write-Host "  已找到校验通过的文件，两份文件均保留原样。"
        return $candidate
      } catch {
        $failures += $_.Exception.Message
      }
    }
    throw "两份文件均未通过校验，已保留原文件。未下载或续传。`n$($failures -join [Environment]::NewLine)"
  }

  $OutFile = $Paths[0]
  $stalls = 0
  $attempt = 0
  while ($stalls -lt (3 * $Urls.Count)) {
    $before = if (Test-Path -LiteralPath $OutFile) { (Get-Item -LiteralPath $OutFile).Length } else { 0L }
    if ($before -ge $ExpectedBytes) {
      Confirm-AssetHash $OutFile $ExpectedHash
      return $OutFile
    }
    if ($CheckOnly) { throw "仅校验，未下载。文件缺失或不完整 ($before / $ExpectedBytes 字节) $OutFile" }
    if ($attempt -eq 0) {
      $proxy = [System.Net.WebRequest]::GetSystemWebProxy().GetProxy([Uri]'https://github.com').AbsoluteUri
      $pArgs = if ($proxy -and $proxy -ne 'https://github.com/') { @('-x', $proxy) } else { @() }
    }

    $u = $Urls[$attempt % $Urls.Count]
    $attempt++
    # curl 内部重试会回退到本次调用的起点。每次单独启动，让 -C - 读取最新文件长度。
    $curlArgs = @('-q', '--fail', '-L', '-C', '-', '--progress-bar', '--connect-timeout', '15',
                  '--speed-limit', '1', '--speed-time', '120', '-o', $OutFile, $u)
    if ($u -notmatch 'hf-mirror\.com|gh-proxy\.|ghproxy\.' -and $pArgs.Count) { $curlArgs += $pArgs }
    Write-Host "  从 $before 字节开始，源: $u" -ForegroundColor DarkGray
    & curl.exe @curlArgs
    $code = $LASTEXITCODE
    $after = if (Test-Path -LiteralPath $OutFile) { (Get-Item -LiteralPath $OutFile).Length } else { 0L }
    if ($after -ge $ExpectedBytes) {
      Confirm-AssetHash $OutFile $ExpectedHash
      return $OutFile
    }
    if ($code -eq 23) { throw "写入失败，请检查磁盘空间和权限: $OutFile" }
    if ($after -gt $before) { $stalls = 0 } else { $stalls++ }
    if ($stalls -lt (3 * $Urls.Count)) {
      Write-Host "  下载未完成 (curl $code)，已保留 $after 字节，2 秒后续传。" -ForegroundColor Yellow
      Start-Sleep -Seconds 2
    }
  }
  throw "各下载源均无进展，已保留 $after 字节。稍后重新运行即可续传: $Label"
}

if (-not $OnlyModel) {
  if (-not (Test-Path -LiteralPath (Join-Path $TargetDir 'llama-server.exe') -PathType Leaf)) {
    $zipPaths = @(Get-AssetPaths 'llama-win-vulkan.zip' 'llama-b13435-bin-win-vulkan-x64.zip')
    $keepZip = Test-Path -LiteralPath $zipPaths[0] -PathType Leaf
    $zip = Fetch-File @(
      'https://gh-proxy.com/https://github.com/ggml-org/llama.cpp/releases/download/b13435/llama-b13435-bin-win-vulkan-x64.zip',
      'https://github.com/ggml-org/llama.cpp/releases/download/b13435/llama-b13435-bin-win-vulkan-x64.zip'
    ) $zipPaths 'llama.cpp Vulkan (b13435)' 30929806 '3944d9c22ea564b768eff65086dd701686912b9d4c4f88306dff6fe9c35fffc4'
    if ($CheckOnly) { throw '引擎压缩包校验通过，请先解压并放好 llama-server.exe 和全部 DLL。' }
    $tmp = Join-Path $TargetDir '_extract'
    if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }
    Expand-Archive -Path $zip -DestinationPath $tmp -Force
    Get-ChildItem -Path $tmp -Recurse -File | Where-Object { $_.Name -eq 'llama-server.exe' -or $_.Extension -eq '.dll' } | ForEach-Object {
      Copy-Item $_.FullName -Destination (Join-Path $TargetDir $_.Name) -Force
    }
    Remove-Item -Recurse -Force $tmp
    if (-not $keepZip) { Remove-Item -LiteralPath $zip -Force }
  } else {
    Write-Host 'llama-server.exe already present.'
  }

  $mmproj = Get-AssetPaths 'mmproj-qwen2.5vl-7b-f16.gguf' 'mmproj-F16.gguf'
  [void](Fetch-File @(
    'https://hf-mirror.com/unsloth/Qwen2.5-VL-7B-Instruct-GGUF/resolve/main/mmproj-F16.gguf',
    'https://huggingface.co/unsloth/Qwen2.5-VL-7B-Instruct-GGUF/resolve/main/mmproj-F16.gguf'
  ) $mmproj 'Qwen2.5-VL-7B mmproj (F16)' 1354163040 '987dd0733033fb5dd9b124d1ca926ae865572e432384eee7618b2eec3e735e17')
}

if (-not $OnlyEngine) {
  $model = Get-AssetPaths 'qwen2.5vl-7b-q4.gguf' 'Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf'
  [void](Fetch-File @(
    'https://hf-mirror.com/unsloth/Qwen2.5-VL-7B-Instruct-GGUF/resolve/main/Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf',
    'https://huggingface.co/unsloth/Qwen2.5-VL-7B-Instruct-GGUF/resolve/main/Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf'
  ) $model 'Qwen2.5-VL-7B-Instruct (Q4_K_M)' 4683072384 'd16776dcd9a28d42758c2958ed3a752aabf20a305252cd64ff2be72b4a78c503')
}
if (-not $OnlyModel -and !(Test-Path -LiteralPath (Join-Path $TargetDir 'llama-server.exe') -PathType Leaf)) {
  throw 'Missing llama-server.exe'
}
Write-Host 'ALL_VLM_7B_READY'
