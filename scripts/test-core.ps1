# Run the native Rust unit tests for goo-core without touching C:\ temp space.
# Usage:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/test-core.ps1
#         npm run test:core
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$tmp = Join-Path $root '.tmp'
New-Item -ItemType Directory -Force -Path $tmp | Out-Null

$env:TEMP = $tmp
$env:TMP = $tmp
$env:CARGO_HOME = Join-Path $root '.cargo-home'

# Make sure the MSVC stable toolchain and cargo are on PATH even in a fresh shell.
$candidates = @(
  (Join-Path $env:USERPROFILE '.rustup\toolchains\stable-x86_64-pc-windows-msvc\bin'),
  (Join-Path $env:USERPROFILE '.cargo\bin')
)
foreach ($dir in $candidates) {
  if ((Test-Path -LiteralPath $dir) -and ($env:Path -notlike "*$dir*")) {
    $env:Path = "$dir;$env:Path"
  }
}

Push-Location $root
try {
  & cargo test --offline -p goo-core
  $code = $LASTEXITCODE
  if ($code -ne 0) {
    Write-Host "goo-core tests FAILED (exit $code)" -ForegroundColor Red
  } else {
    Write-Host "goo-core tests passed" -ForegroundColor Green
  }
  exit $code
} finally {
  Pop-Location
}