# Checks that Hands by Tary is ready. Does not start talk, listen or a job, and never prints a key.
$Host.UI.RawUI.WindowTitle = "Hands by Tary setup check"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $root
if (-not (Test-Path (Join-Path $root "dist\hands.js"))) {
    Write-Host "The package is not built. Run npm run build first."
    Start-Sleep 4
    exit 1
}
& node (Join-Path $root "dist\hands.js") --doctor
$code = $LASTEXITCODE
Write-Host ""
Write-Host "This window closes in a few seconds."
Start-Sleep 6
exit $code
