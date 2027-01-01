param(
    [string]$HomeDir = $env:USERPROFILE,
    [string]$DesktopDir = '',
    [switch]$Force
)
$ErrorActionPreference = 'Stop'
$source = $PSScriptRoot
$items = @('SKILL.md', 'LICENSE', 'references', 'scripts', 'model-library', 'builtin-prototypes', 'vendor')

function Install-Skill([string]$dest) {
    if (Test-Path $dest) {
        if (-not $Force) {
            Write-Host "检测到已安装的旧版技能：$dest" -ForegroundColor Yellow
            $answer = Read-Host '是否覆盖更新？(Y/N)'
            if ($answer -notin @('y', 'Y', 'yes')) {
                Write-Host '已跳过技能文件更新。'
                return
            }
        }
        Remove-Item -Recurse -Force $dest
    }
    New-Item -ItemType Directory -Force -Path $dest | Out-Null
    foreach ($name in $items) {
        $src = Join-Path $source $name
        if (-not (Test-Path $src)) { throw "缺少 $name：$src" }
        Copy-Item -Path $src -Destination $dest -Recurse -Force
    }
    Get-ChildItem -Path $dest -Recurse -Directory -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -in @('__pycache__', 'node_modules') } |
        Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host "技能已安装到：$dest" -ForegroundColor Green
}

$targets = @()
if ($HomeDir) {
    $dshDir = Join-Path $HomeDir '.dsh'
    $claudeDir = Join-Path $HomeDir '.claude'
    $hasDsh = (Test-Path $dshDir) -or [bool]$env:DSH_INSTALL_DIR -or [bool](Get-Command dsh -ErrorAction SilentlyContinue)
    $hasClaude = (Test-Path $claudeDir) -or [bool](Get-Command claude -ErrorAction SilentlyContinue)
    if ($hasDsh) { $targets += (Join-Path $dshDir 'skills\level-whitebox') }
    if ($hasClaude) { $targets += (Join-Path $claudeDir 'skills\level-whitebox') }
}

if ($targets.Count -eq 0) {
    Write-Host ''
    Write-Host '没有检测到 DSH 或 Claude 技能目录。' -ForegroundColor Yellow
    Write-Host '请先安装其中一个 AI 助手（DSH 或 Claude），再重新双击本脚本。'
} else {
    foreach ($t in $targets) { Install-Skill $t }
}

$exe = Join-Path $source 'workbench\dist\白盒工作台-win32-x64\白盒工作台.exe'
if (Test-Path $exe) {
    $desktop = if ($DesktopDir) { $DesktopDir } else { [Environment]::GetFolderPath('Desktop') }
    if ($desktop -and (Test-Path $desktop)) {
        $lnkPath = Join-Path $desktop '白盒工作台.lnk'
        $shell = New-Object -ComObject WScript.Shell
        $shortcut = $shell.CreateShortcut($lnkPath)
        $shortcut.TargetPath = $exe
        $shortcut.WorkingDirectory = Split-Path $exe -Parent
        $shortcut.Description = '关卡白盒工作台'
        $shortcut.Save()
        Write-Host "桌面快捷方式已创建：$lnkPath" -ForegroundColor Green
    }
} else {
    Write-Host ''
    Write-Host '工作台还没有打包。请按 README 让 AI 助手打包一次（或双击 打包工作台.cmd）；完成后再次双击本脚本，就能生成桌面快捷方式。' -ForegroundColor Yellow
}
Write-Host ''
Write-Host '下一步：打开 AI 助手，输入 /level-whitebox 或说“关卡白盒”。'
