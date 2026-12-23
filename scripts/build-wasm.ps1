# Build the Rust CPU physics/fluid core into webassembly and regenerate src/wasm/goo_core.js.
# Usage: powershell -ExecutionPolicy Bypass -File scripts\build-wasm.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not (Test-Path -LiteralPath "$root\.tmp")) { New-Item -ItemType Directory -Path "$root\.tmp" | Out-Null }
$env:TEMP = "$root\.tmp"
$env:TMP = "$root\.tmp"

# Keep cargo cache/temp inside the project. If a project-local mirror cache exists (pre-seeded
# on the build machine), use it; otherwise cargo falls back to the user's normal CARGO_HOME.
if (Test-Path -LiteralPath "$root\.cargo-home") {
    $env:CARGO_HOME = "$root\.cargo-home"
}
$cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
if (Test-Path -LiteralPath $cargoBin) { $env:Path = "$cargoBin;$env:Path" }

Write-Host '[1/2] cargo build --release --target wasm32-unknown-unknown'
& cargo build --offline --release --target wasm32-unknown-unknown -p goo-core
if ($LASTEXITCODE -ne 0) { throw 'cargo wasm build failed' }

Write-Host '[2/2] wasm-bindgen -> src/wasm'
& wasm-bindgen --target web --no-typescript --out-dir src\wasm --out-name goo_core `
    target\wasm32-unknown-unknown\release\goo_core.wasm
if ($LASTEXITCODE -ne 0) { throw 'wasm-bindgen failed' }

$wasm = Get-Item -LiteralPath "$root\src\wasm\goo_core_bg.wasm"
Write-Host ("OK: {0} ({1:N0} bytes)" -f $wasm.FullName, $wasm.Length)