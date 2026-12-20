# Adds Hands by Tary to this user's Start menu. Does not start talk, listen or a job.
# Per-user only: no administrator prompt. Run remove_start_menu.ps1 to take the shortcuts away.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$built = Join-Path $root "dist\hands.js"
if (-not (Test-Path $built)) { throw "Build first: npm run build" }

$folder = Join-Path ([Environment]::GetFolderPath("Programs")) "Hands by Tary"
New-Item -ItemType Directory -Force -Path $folder | Out-Null
$shell = New-Object -ComObject WScript.Shell

function Add-Shortcut([string]$name, [string]$script, [string]$about) {
    $lnk = $shell.CreateShortcut((Join-Path $folder "$name.lnk"))
    $lnk.TargetPath = "powershell.exe"
    $lnk.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$script`""
    $lnk.WorkingDirectory = $root
    $lnk.WindowStyle = 1
    $lnk.Description = $about
    $lnk.Save()
}

Add-Shortcut "Talk to Tary" (Join-Path $PSScriptRoot "talk_to_tary.ps1") "Talk to Tary. She watches the screen and works the mouse and keyboard."
Add-Shortcut "Wait for Hey Tary" (Join-Path $PSScriptRoot "listen_to_tary.ps1") "Wait for Hey Tary, then start a talk."
Add-Shortcut "Check Hands by Tary setup" (Join-Path $PSScriptRoot "check_setup.ps1") "Check that Hands by Tary is ready. Does not start a talk."

Write-Host "Start menu folder: $folder"
Write-Host "Talk to Tary, Wait for Hey Tary, and Check Hands by Tary setup are there."
Write-Host "Nothing was started. Open a shortcut when you want her hands on this PC."
