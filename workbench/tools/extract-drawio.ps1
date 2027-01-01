# 从 draw.war 解出内置 drawio 网页版到 vendor/drawio。
# 用法：powershell -ExecutionPolicy Bypass -File tools/extract-drawio.ps1 [-War <draw.war 路径>]
# 默认在当前 workbench 目录下找 draw.war；可从 jgraph/drawio 的 releases 下载官方 draw.war（约 50 MB）。
param(
  [string]$War = (Join-Path (Split-Path $PSScriptRoot -Parent) 'draw.war'),
  [string]$Out = (Join-Path $PSScriptRoot '..\vendor\drawio')
)

if (-not (Test-Path $War)) {
  Write-Error "找不到 $War。先下载官方 draw.war（jgraph/drawio releases，约 50 MB），再用 -War 指定它的路径。"
  exit 1
}

$Out = [System.IO.Path]::GetFullPath($Out)
if (Test-Path $Out) { Remove-Item -Recurse -Force $Out }
New-Item -ItemType Directory -Force $Out | Out-Null

Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead($War)
$kept = 0
$skipped = 0
try {
  foreach ($entry in $zip.Entries) {
    $name = $entry.FullName
    if ($name.EndsWith('/')) { continue }
    # 只留网页版静态文件：服务端 WEB-INF、源码映射、构建期文件都不要
    if ($name -like 'WEB-INF/*' -or $name -match '\.(map|jsp|java|class|jar|properties)$') { $skipped++; continue }
    $target = Join-Path $Out $name
    $dir = Split-Path $target -Parent
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force $dir | Out-Null }
    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $target, $true)
    $kept++
  }
} finally {
  $zip.Dispose()
}

$sizeMb = [math]::Round(((Get-ChildItem $Out -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), 1)
Write-Host "drawio -> $Out"
Write-Host "文件 $kept 个（跳过 $skipped 个），共 $sizeMb MB"
Write-Host "开发版直接用 vendor/drawio；打包时 npm run package 会把它放进 resources/drawio"
