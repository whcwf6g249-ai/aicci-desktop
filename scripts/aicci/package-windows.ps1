# AICCI Windows 一键打包脚本
# 在任意一台 Windows 10/11（x64）上以普通用户身份运行即可，不需要管理员权限。
#
# 用法：
#   powershell -ExecutionPolicy Bypass -File scripts\aicci\package-windows.ps1 -Version 2.0.2
#   powershell -ExecutionPolicy Bypass -File scripts\aicci\package-windows.ps1 -Version 2.0.2 -Upload
#
# 前置条件（脚本会逐项检查并给出安装地址）：
#   1. Bun 1.4.5          https://bun.sh
#   2. Visual Studio 2022 生成工具，勾选「使用 C++ 的桌面开发」
#   3. NSIS 3.x           https://nsis.sourceforge.io/Download

param(
  [Parameter(Mandatory = $true)]
  [string]$Version,
  [switch]$Upload,
  [string]$Server = "47.83.157.89",
  [string]$KeyPath = "$HOME\.ssh\aicci_deploy"
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

function Write-Step($message) {
  Write-Host ""
  Write-Host "==> $message" -ForegroundColor Cyan
}

function Fail($message) {
  Write-Host ""
  Write-Host "失败：$message" -ForegroundColor Red
  exit 1
}

if ($Version -notmatch '^\d+\.\d+\.\d+$') {
  Fail "版本号必须为 X.Y.Z，当前为：$Version"
}

$projectDir = Resolve-Path (Join-Path $PSScriptRoot "..\..")
Set-Location $projectDir
Write-Host "项目目录：$projectDir"
Write-Host "构建版本：$Version"

Write-Step "1/6 检查 Bun"
$bun = Get-Command bun -ErrorAction SilentlyContinue
if (-not $bun) {
  Fail "未找到 bun。请先安装：powershell -c `"irm bun.sh/install.ps1 | iex`"，然后重开终端。"
}
$bunVersion = (& bun --version).Trim()
Write-Host "Bun $bunVersion"
if ($bunVersion -ne "1.4.5") {
  Write-Host "提示：项目锁定 Bun 1.4.5，当前为 $bunVersion，可能仍可构建。" -ForegroundColor Yellow
}

Write-Step "2/6 检查 Visual Studio C++ 工具链"
$vswhere = Join-Path ${env:ProgramFiles(x86)} "Microsoft Visual Studio\Installer\vswhere.exe"
if (-not (Test-Path $vswhere)) {
  Fail "未找到 Visual Studio 安装器。请安装 Visual Studio 2022 生成工具，勾选「使用 C++ 的桌面开发」：https://visualstudio.microsoft.com/zh-hans/downloads/"
}
$vsPath = (& $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath).Trim()
if (-not $vsPath) {
  Fail "Visual Studio 缺少「使用 C++ 的桌面开发」组件，请在安装器里勾选后重试。"
}
Write-Host "Visual Studio：$vsPath"

Write-Step "3/6 检查 NSIS"
$nsis = "C:\Program Files (x86)\NSIS\makensis.exe"
if (-not (Test-Path $nsis)) {
  Fail "未找到 NSIS。请安装 3.x 版本：https://nsis.sourceforge.io/Download"
}
Write-Host "NSIS：$nsis"

Write-Step "4/6 安装依赖"
& bun install --frozen-lockfile
if ($LASTEXITCODE -ne 0) { Fail "bun install 失败" }

Write-Step "5/6 构建安装包（约 10-20 分钟）"
$env:NODE_OPTIONS = "--experimental-strip-types"
$env:appVersion = $Version
& bun run package:desktop
if ($LASTEXITCODE -ne 0) { Fail "构建失败，请把上方最后 20 行日志发给我" }

$artifactDir = Join-Path $projectDir "build\desktop\artifacts\windowsX64"
if (-not (Test-Path $artifactDir)) { Fail "构建完成但未找到产物目录：$artifactDir" }

$files = Get-ChildItem $artifactDir -File | Where-Object { $_.Extension -eq ".exe" -or $_.Name -like "*-update.json" }
if (-not $files) { Fail "产物目录里没有 Setup.exe" }

Write-Step "6/6 构建完成"
$files | Select-Object Name, @{N = "大小(MB)"; E = { [math]::Round($_.Length / 1MB, 1) } } | Format-Table -AutoSize
Write-Host "产物目录：$artifactDir" -ForegroundColor Green

if (-not $Upload) {
  Write-Host ""
  Write-Host "需要自动上传到更新服务器时，加 -Upload 参数重跑，或手动执行：" -ForegroundColor Yellow
  Write-Host "  scp -i `"$KeyPath`" `"$artifactDir\*.exe`" root@${Server}:/root/aicci-update/public/"
  exit 0
}

Write-Step "上传到更新服务器"
if (-not (Test-Path $KeyPath)) {
  Fail "未找到部署私钥：$KeyPath。请把 aicci_deploy 私钥放到该位置，或加 -KeyPath 指定。"
}
foreach ($file in $files) {
  Write-Host "上传 $($file.Name)（$([math]::Round($file.Length / 1MB, 1)) MB）"
  & scp -i $KeyPath -o StrictHostKeyChecking=accept-new -o BatchMode=yes $file.FullName "root@${Server}:/root/aicci-update/public/"
  if ($LASTEXITCODE -ne 0) { Fail "上传失败：$($file.Name)" }
}
& ssh -i $KeyPath -o StrictHostKeyChecking=accept-new -o BatchMode=yes "root@$Server" "chmod 644 /root/aicci-update/public/*.exe /root/aicci-update/public/*-update.json"
if ($LASTEXITCODE -ne 0) { Fail "设置文件权限失败" }

Write-Host ""
Write-Host "已发布。打开 https://api.lolol1010.icu/download 即可看到 Windows 下载项。" -ForegroundColor Green
