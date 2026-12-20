# Wait for "Hey Tary", then start a talk. Ends when you close this window.
$Host.UI.RawUI.WindowTitle = "Waiting for Hey Tary"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $root
Write-Host "Waiting for Hey Tary. Close this window to stop."
Write-Host ""
& node (Join-Path $root "dist\hands.js") --listen
Start-Sleep 3
