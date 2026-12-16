# Start a talk with Tary's hands on this PC: you talk, she works and answers out loud.
# Ends when you press Escape twice, say "that's all", or close this window.
$Host.UI.RawUI.WindowTitle = "Talking to Tary's hands"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $root
Write-Host "Tary is listening. Just talk to her."
Write-Host "To stop: press Escape twice, say ""that's all"", or close this window."
Write-Host ""
& node (Join-Path $root "dist\hands.js") --talk
Start-Sleep 3
