# Build ModAVD.exe (with the Nuxt UI v4 standalone frontend embedded) and tools\modavd.exe reproducibly.
#
#   pwsh -NoProfile -File build-nuxtui.ps1                     # builds frontend + out\ModAVD.exe + out\tools\modavd.exe
#   pwsh -NoProfile -File build-nuxtui.ps1 -SkipFrontend       # reuses existing internal/ui/ModAVD-NuxtUI/dist-standalone
#   pwsh -NoProfile -File build-nuxtui.ps1 -Out <dir> -Test    # runs go vet + go test before embedding Nuxt UI

param(
    # Output directory (default: out)
    [string]$Out,
    # go.exe to use; passed through to build.ps1
    [string]$Go,
    # Skip pnpm build:standalone when dist-standalone is already prepared
    [switch]$SkipFrontend,
    # Run go vet + go test on the unmodified tree before embedding the Nuxt UI bundle
    [switch]$Test
)

$ErrorActionPreference = 'Stop'
$src = $PSScriptRoot
if (-not $Out) { $Out = Join-Path $src 'out' }
$uiDir = Join-Path $src 'internal\ui\ModAVD-NuxtUI'
$distDir = Join-Path $uiDir 'dist-standalone'
$webDir = Join-Path $src 'internal\ui\web'

if (-not $SkipFrontend) {
    Push-Location $uiDir
    try {
        pnpm run build:standalone
        if ($LASTEXITCODE -ne 0) { throw "pnpm run build:standalone failed ($LASTEXITCODE)" }
    } finally {
        Pop-Location
    }
}

if (-not (Test-Path -LiteralPath (Join-Path $distDir 'index.html'))) {
    throw "Missing standalone frontend bundle at $distDir (run without -SkipFrontend first)"
}

if ($Test) {
    $goExe = if ($Go) { $Go } elseif ($env:MODAVD_GO) { $env:MODAVD_GO } else { (Get-Command go -ErrorAction Stop).Source }
    Push-Location $src
    try {
        & $goExe vet ./...
        if ($LASTEXITCODE -ne 0) { throw "go vet failed ($LASTEXITCODE)" }
        & $goExe test ./...
        if ($LASTEXITCODE -ne 0) { throw "go test failed ($LASTEXITCODE)" }
    } finally {
        Pop-Location
    }
}

$backupDir = Join-Path ([System.IO.Path]::GetTempPath()) ("modavd-web-backup-" + [System.Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null

try {
    # Snapshot internal/ui/web so the git working tree is always restored after compilation.
    Copy-Item -Path (Join-Path $webDir '*') -Destination $backupDir -Recurse -Force

    # Replace internal/ui/web with the standalone Nuxt UI build while preserving static icon files.
    Get-ChildItem -LiteralPath $webDir -Force | Remove-Item -Recurse -Force
    Copy-Item -Path (Join-Path $distDir '*') -Destination $webDir -Recurse -Force

    $assetsOut = Join-Path $webDir 'assets'
    New-Item -ItemType Directory -Force -Path $assetsOut | Out-Null
    foreach ($icon in @('modavd.ico', 'icon-16.png', 'icon-32.png', 'icon-48.png', 'icon-256.png')) {
        $iconSrc = Join-Path $backupDir (Join-Path 'assets' $icon)
        if (Test-Path -LiteralPath $iconSrc) {
            Copy-Item -LiteralPath $iconSrc -Destination (Join-Path $assetsOut $icon) -Force
        }
    }

    $buildArgs = @('-NoProfile', '-File', (Join-Path $src 'build.ps1'), '-Out', $Out)
    if ($Go) { $buildArgs += @('-Go', $Go) }
    pwsh @buildArgs
    if ($LASTEXITCODE -ne 0) { throw "build.ps1 failed ($LASTEXITCODE)" }

    $guiSrc = Join-Path $Out 'ModAVD.exe'
    $guiDst = Join-Path $Out 'ModAVD-NuxtUI(beta).exe'
    if (Test-Path -LiteralPath $guiDst) { Remove-Item -LiteralPath $guiDst -Force }
    Move-Item -LiteralPath $guiSrc -Destination $guiDst -Force
    $guiHash = (Get-FileHash -LiteralPath $guiDst -Algorithm SHA256).Hash.ToLowerInvariant()
    Write-Host ("{0}  {1} bytes  sha256 {2}" -f $guiDst, (Get-Item -LiteralPath $guiDst).Length, $guiHash)
} finally {
    # Always restore original internal/ui/web contents.
    if (Test-Path -LiteralPath $backupDir) {
        Get-ChildItem -LiteralPath $webDir -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force
        Copy-Item -Path (Join-Path $backupDir '*') -Destination $webDir -Recurse -Force
        Remove-Item -LiteralPath $backupDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
