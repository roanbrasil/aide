$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AideHome = Resolve-Path (Join-Path $ScriptDir "..")

Write-Host "1/3 Building AIDE core, studio, and CLI..."
Push-Location $AideHome
npm install
npm run build
Pop-Location

Write-Host "2/3 Building Windows NSIS Installer (.exe) and Portable executable..."
Push-Location (Join-Path $AideHome "packages\desktop")
npm install
npm run dist:win
Pop-Location

Write-Host "3/3 Linking global CLI command (aide)..."
Push-Location (Join-Path $AideHome "packages\cli")
npm link
Pop-Location

Write-Host ""
Write-Host "Windows installers generated in: $AideHome\packages\desktop\release\"
Write-Host "  - Run AIDE Setup 0.1.0.exe to install with Start Menu & Desktop shortcuts"
Write-Host "  - Or run the standalone portable .exe directly"
