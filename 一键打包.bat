@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
set "rc=1"
if not exist "release.ps1" (
    echo [错误] 请把此文件和 release.ps1 放在同一个项目根目录。
    goto finish
)

set "runtimeDir="
rem Explorer may not inherit the tools available inside Codex.
where.exe /q node.exe || goto findRuntime
where.exe /q pwsh.exe && goto build
:findRuntime
for /f "usebackq delims=" %%D in (`powershell.exe -NoLogo -NoProfile -NonInteractive -Command "Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' | Sort-Object Version -Descending | Select-Object -First 1 -ExpandProperty InstallLocation"`) do set "runtimeDir=%%D\dependencies"
if defined runtimeDir (
    where.exe /q node.exe || set "PATH=%PATH%;%runtimeDir%\node\bin"
)
if defined runtimeDir (
    where.exe /q pwsh.exe || set "PATH=%PATH%;%runtimeDir%\native\powershell"
)

:build
for %%T in (pwsh.exe node.exe dotnet.exe tar.exe) do (
    where.exe /q %%T || (
        echo [错误] 找不到 %%T，请检查 README.md 中的打包环境。
        goto finish
    )
)
echo 正在生成 Windows x64 发布包，内置三个基础模型，7B 按需下载...
pwsh.exe -NoLogo -NoProfile -NonInteractive -File "%~dp0release.ps1" %*
set "rc=%errorlevel%"
if "%rc%"=="0" (
    echo [成功] 发布文件位于 "%~dp0dist"
    echo [成功] 已同步更新 "%~dp0artifacts\desktop\LightScope.exe"
) else (
    echo [失败] 打包退出码 %rc%，请查看上方错误信息。
)
:finish
popd
if "%~1"=="" pause
exit /b %rc%
