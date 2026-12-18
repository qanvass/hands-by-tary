# Tary's ears and voice on the home PC (talk mode). Started by src/services/home_desktop/ears.ts.
# Raw audio on stdin/stdout; see HomeEars.cs. Only this PC's own microphone and speakers.
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$csPath = Join-Path $here "HomeEars.cs"
$csSrc = Get-Content -Raw -Encoding UTF8 $csPath
$loaded = $false
try {
    $cacheRoot = if ($env:LOCALAPPDATA) { $env:LOCALAPPDATA } else { [IO.Path]::GetTempPath() }
    $cacheDir = Join-Path $cacheRoot "HandsByTary\cache"
    if (-not (Test-Path $cacheDir)) { $null = New-Item -ItemType Directory -Path $cacheDir -Force }
    $sha = [Security.Cryptography.SHA256]::Create()
    $hashBytes = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($csSrc))
    $hash = ([BitConverter]::ToString($hashBytes) -replace "-", "").Substring(0, 16).ToLowerInvariant()
    $dllPath = Join-Path $cacheDir "HomeEars_$hash.dll"
    if (-not (Test-Path $dllPath)) {
        $tmpDll = Join-Path $cacheDir ("HomeEars_" + $hash + "_" + $PID + ".dll")
        Add-Type -TypeDefinition $csSrc -OutputAssembly $tmpDll
        try { Move-Item -Path $tmpDll -Destination $dllPath -Force } catch { Remove-Item -Path $tmpDll -Force -ErrorAction SilentlyContinue }
    }
    if (Test-Path $dllPath) {
        Add-Type -Path $dllPath
        $loaded = $true
    }
} catch { $loaded = $false }
if (-not $loaded) {
    Add-Type -TypeDefinition $csSrc
}
[HomeEars]::Run()
