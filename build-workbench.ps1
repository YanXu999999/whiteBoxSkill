$ErrorActionPreference = 'Stop'
$source = $PSScriptRoot
$wb = Join-Path $source 'workbench'
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
$npmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $npmCmd) { $npmCmd = Get-Command npm -ErrorAction SilentlyContinue }

if (-not $nodeCmd -or -not $npmCmd) {
    Write-Host '没有找到 Node.js / npm。' -ForegroundColor Yellow
    Write-Host '请先安装 Node.js 18 或更高版本（https://nodejs.org），重新打开窗口后再试；也可以请 AI 助手帮你检查。'
    exit 1
}

Set-Location $wb
if (-not (Test-Path (Join-Path $wb 'node_modules'))) {
    Write-Host '首次安装依赖（需要联网，可能要几分钟）...' -ForegroundColor Cyan
    & $npmCmd.Source ci
    if ($LASTEXITCODE -ne 0) {
        Write-Host 'npm ci 没成功，改用 npm install 再试一次...' -ForegroundColor Yellow
        & $npmCmd.Source install
    }
    if ($LASTEXITCODE -ne 0) {
        Write-Host '依赖安装失败。请把上面的报错发给 AI 助手。' -ForegroundColor Red
        exit 1
    }
}

Write-Host '开始打包工作台（先构建渲染层，再打包成 exe）...' -ForegroundColor Cyan
& $npmCmd.Source run package
if ($LASTEXITCODE -ne 0) {
    Write-Host '打包失败。请把上面的报错发给 AI 助手。' -ForegroundColor Red
    exit 1
}

$exe = Join-Path $wb 'dist\白盒工作台-win32-x64\白盒工作台.exe'
if (-not (Test-Path $exe)) {
    Write-Host '打包命令结束了，但没有找到输出文件，请把上面的信息发给 AI 助手。' -ForegroundColor Red
    exit 1
}
Write-Host ''
Write-Host "打包完成：$exe" -ForegroundColor Green
Write-Host '请再双击一次「准备.cmd」生成桌面快捷方式，或直接双击上面的 exe。'
