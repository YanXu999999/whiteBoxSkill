param(
    [ValidateSet('dsh', 'claude', 'custom')]
    [string]$Target = 'dsh',
    [string]$Path = '',
    [switch]$Force
)

$ErrorActionPreference = 'Stop'

$source = $PSScriptRoot
switch ($Target) {
    'dsh'    { $dest = Join-Path $env:USERPROFILE '.dsh\skills\level-whitebox' }
    'claude' { $dest = Join-Path $env:USERPROFILE '.claude\skills\level-whitebox' }
    'custom' {
        if (-not $Path) { throw 'Use -Target custom together with -Path' }
        $dest = $Path
    }
}

if (Test-Path $dest) {
    if (-not $Force) {
        Write-Host "Target already exists: $dest" -ForegroundColor Yellow
        $answer = Read-Host 'Overwrite? (y/N)'
        if ($answer -notin @('y', 'Y', 'yes')) {
            Write-Host 'Cancelled.'
            exit 1
        }
    }
    Remove-Item -Recurse -Force $dest
}

New-Item -ItemType Directory -Force -Path $dest | Out-Null

# Install only what the skill needs to work: instructions, references, scripts,
# model library, built-in prototype library, bundled modeling engine and license.
# Workbench source, tests, dev docs, temp artifacts and repo config stay in the dev directory.
$items = @('SKILL.md', 'LICENSE', 'references', 'scripts', 'model-library', 'builtin-prototypes', 'vendor')
foreach ($name in $items) {
    $src = Join-Path $source $name
    if (Test-Path $src) {
        Copy-Item -Path $src -Destination $dest -Recurse -Force
    } else {
        throw "Missing $name : $src"
    }
}

Get-ChildItem -Path $dest -Recurse -Directory -Force |
    Where-Object { $_.Name -in @('__pycache__', 'node_modules') } |
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue

Write-Host "Installed to: $dest" -ForegroundColor Green
Write-Host ''
Write-Host 'Next:'
Write-Host '  1) Let the agent load the level-whitebox skill'
Write-Host '  2) python scripts/env_check.py --project <project> --engine-root <engine>'
Write-Host '  3) python scripts/mcp_probe.py --toolsets   # UE 5.9+: MCP path if reachable'
