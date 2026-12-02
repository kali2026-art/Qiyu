$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$projectRoot = Split-Path -Parent $PSScriptRoot
$package = Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw | ConvertFrom-Json
$version = $package.version
$dist = Join-Path $projectRoot 'dist'
$destination = Join-Path $dist 'release'
$names = @(
  "Qiyu-$version-x64-setup.exe",
  "Qiyu-$version-x64-setup.exe.blockmap",
  "Qiyu-$version-x64.zip"
)

# Validate before staging: never publish a partially built release.
foreach ($name in $names) {
  $file = Get-Item -LiteralPath (Join-Path $dist $name)
  if ($file.Length -eq 0) { throw "Empty build artifact: $name" }
}
$screenshots = @(Get-ChildItem -LiteralPath (Join-Path $projectRoot '.screenshots') -File -Filter '*.png')
if ($screenshots.Count -eq 0) { throw 'No PNG screenshots were generated.' }

New-Item -ItemType Directory -Path $destination -Force | Out-Null
# Only remove files owned by this staging script; leave other dist contents intact.
Get-ChildItem -LiteralPath $destination -File | Where-Object {
  $_.Name -like 'Qiyu-*' -or $_.Name -eq 'SHA256SUMS.txt'
} | Remove-Item -Force
foreach ($name in $names) {
  Copy-Item -LiteralPath (Join-Path $dist $name) -Destination $destination
}
$screenshotArchive = Join-Path $destination "Qiyu-$version-screenshots.zip"
Compress-Archive -LiteralPath $screenshots.FullName -DestinationPath $screenshotArchive -CompressionLevel Optimal
$checksums = Get-ChildItem -LiteralPath $destination -File -Filter 'Qiyu-*' | Sort-Object Name | ForEach-Object {
  $stream = [System.IO.File]::OpenRead($_.FullName)
  $algorithm = [System.Security.Cryptography.SHA256]::Create()
  try {
    $hash = [System.BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-', '').ToLowerInvariant()
  } finally {
    $stream.Dispose()
    $algorithm.Dispose()
  }
  "$hash  $($_.Name)"
}
[System.IO.File]::WriteAllLines((Join-Path $destination 'SHA256SUMS.txt'), [string[]]$checksums, [System.Text.UTF8Encoding]::new($false))
Get-ChildItem -LiteralPath $destination -File | Select-Object Name, Length
