# Tary's ears and voice on the home PC (talk mode). Started by src/services/home_desktop/ears.ts.
# Raw audio on stdin/stdout; see HomeEars.cs. Only this PC's own microphone and speakers.
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
Add-Type -TypeDefinition (Get-Content -Raw -Encoding UTF8 (Join-Path $here "HomeEars.cs"))
[HomeEars]::Run()
