# Removes the Hands by Tary Start menu shortcuts for this user. Does not stop a talk that is already open.
$ErrorActionPreference = "Stop"
$folder = Join-Path ([Environment]::GetFolderPath("Programs")) "Hands by Tary"
if (Test-Path $folder) {
    Remove-Item -LiteralPath $folder -Recurse -Force
    Write-Host "Removed $folder"
} else {
    Write-Host "No Hands by Tary Start menu folder was found."
}
