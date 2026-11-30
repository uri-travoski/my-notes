param(
  [ValidateSet("x86_64", "aarch64")]
  [string]$Arch = "x86_64"
)

$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)

switch ($Arch) {
  "x86_64" { $RustTarget = "x86_64-pc-windows-msvc" }
  "aarch64" { $RustTarget = "aarch64-pc-windows-msvc" }
}

$TargetDir = Join-Path $RootDir "application\packages\desktop\src-tauri\target\$RustTarget\release"
$ExePath = Join-Path $TargetDir "my-notes.exe"
if (-not (Test-Path $ExePath)) {
  $FallbackExe = Join-Path $RootDir "application\packages\desktop\src-tauri\target\release\my-notes.exe"
  if (Test-Path $FallbackExe) {
    $TargetDir = Split-Path -Parent $FallbackExe
    $ExePath = $FallbackExe
  } else {
    throw "my-notes.exe not found in $TargetDir or release/"
  }
}

$OutDir = Join-Path $RootDir "dist\MyNotes-Windows-$Arch-Portable"
$ZipPath = Join-Path $RootDir "dist\MyNotes-Windows-$Arch-Portable.zip"

if (Test-Path $OutDir) { Remove-Item -Recurse -Force $OutDir }
if (Test-Path $ZipPath) { Remove-Item -Force $ZipPath }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $OutDir "data") | Out-Null

Copy-Item $ExePath (Join-Path $OutDir "my-notes.exe")
Set-Content -Path (Join-Path $OutDir "portable.flag") -Value "portable=true`n" -NoNewline

$CliMjs = Join-Path $RootDir "application\packages\cli\dist\pn.mjs"
if (Test-Path $CliMjs) {
  Copy-Item $CliMjs (Join-Path $OutDir "pn.mjs")
}

Compress-Archive -Path "$OutDir\*" -DestinationPath $ZipPath -CompressionLevel Optimal
Write-Host "Created portable Windows package: $ZipPath"
