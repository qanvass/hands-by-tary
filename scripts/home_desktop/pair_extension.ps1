# Pairs Tary's hands on this PC with her Chrome extension: makes one secret key in the extension's own folder.
# Reload the extension in Chrome afterwards. Delete link-key.json to unpair. The key is never printed.
param([string]$ExtensionFolder = (Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) "extension"), [int]$Port = 48918)
$ErrorActionPreference = "Stop"
if (-not (Test-Path (Join-Path $ExtensionFolder "lib\pc-link.js"))) { throw "That folder does not hold her extension: $ExtensionFolder" }
$file = Join-Path $ExtensionFolder "link-key.json"
if (Test-Path $file) { Write-Host "Already paired: $file"; exit 0 }
$bytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes); $rng.Dispose()
$key = -join ($bytes | ForEach-Object { $_.ToString("x2") })
[IO.File]::WriteAllText($file, "{`"key`":`"$key`",`"port`":$Port}")
Write-Host "Paired: $file"
Write-Host "Now reload the extension on Chrome's extensions page."
