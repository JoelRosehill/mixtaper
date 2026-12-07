$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$toolsDirectory = Join-Path $projectRoot '.tools'
$spotdlPath = Join-Path $toolsDirectory 'spotdl.exe'

New-Item -ItemType Directory -Force -Path $toolsDirectory | Out-Null

$release = Invoke-RestMethod `
  -Uri 'https://api.github.com/repos/spotDL/spotify-downloader/releases/latest' `
  -Headers @{ 'User-Agent' = 'MixTaper-Setup' }

$asset = $release.assets | Where-Object { $_.name -like '*-win32.exe' } | Select-Object -First 1
if (-not $asset) {
  throw 'The latest spotDL release does not contain a Windows executable.'
}

Write-Host "Downloading spotDL $($release.tag_name)..."
Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $spotdlPath

& $spotdlPath --download-ffmpeg
& $spotdlPath --download-deno
& $spotdlPath --version

Write-Host "spotDL is ready at $spotdlPath"
