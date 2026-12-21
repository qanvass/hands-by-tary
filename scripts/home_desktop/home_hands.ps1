# Tary's hands on the home PC. One JSON request per stdin line, one JSON answer per stdout line.
# Started by src/services/home_desktop/windows_desktop.ts. Only acts on this PC's own screen.
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
# Plain UTF-8 both ways, without a byte-order mark: Windows' own code page would garble an accent or an emoji.
$utf8 = New-Object System.Text.UTF8Encoding $false
$answers = New-Object System.IO.StreamWriter ([Console]::OpenStandardOutput()), $utf8
function Send-Answer($obj) {
    $answers.Write(($obj | ConvertTo-Json -Compress -Depth 4) + "`n")
    $answers.Flush()
}

try {
    $csPath = Join-Path $here "HomeHands.cs"
    $csSrc = Get-Content -Raw -Encoding UTF8 $csPath
    $refs = @("System.Windows.Forms", "System.Drawing", "UIAutomationClient", "UIAutomationTypes", "WindowsBase")
    $loaded = $false
    try {
        $cacheRoot = if ($env:LOCALAPPDATA) { $env:LOCALAPPDATA } else { [IO.Path]::GetTempPath() }
        $cacheDir = Join-Path $cacheRoot "HandsByTary\cache"
        if (-not (Test-Path $cacheDir)) { $null = New-Item -ItemType Directory -Path $cacheDir -Force }
        $sha = [Security.Cryptography.SHA256]::Create()
        $hashBytes = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($csSrc))
        $hash = ([BitConverter]::ToString($hashBytes) -replace "-", "").Substring(0, 16).ToLowerInvariant()
        $dllPath = Join-Path $cacheDir "HomeHands_$hash.dll"
        if (-not (Test-Path $dllPath)) {
            $tmpDll = Join-Path $cacheDir ("HomeHands_" + $hash + "_" + $PID + ".dll")
            Add-Type -ReferencedAssemblies $refs -TypeDefinition $csSrc -OutputAssembly $tmpDll
            try { Move-Item -Path $tmpDll -Destination $dllPath -Force } catch { Remove-Item -Path $tmpDll -Force -ErrorAction SilentlyContinue }
        }
        if (Test-Path $dllPath) {
            Add-Type -Path $dllPath
            $loaded = $true
        }
    } catch { $loaded = $false }
    if (-not $loaded) {
        Add-Type -ReferencedAssemblies $refs -TypeDefinition $csSrc
    }
    $handPng = Join-Path $here "home_hands_cursor.png"
    if ($env:HOME_HANDS_NO_CURSOR -eq "1") { $handPng = "" }
    [HomeHands]::Init($handPng)
    [HandsInput]::Start([Console]::OpenStandardInput())
} catch {
    $e = $_.Exception
    while ($e.InnerException) { $e = $e.InnerException }
    Send-Answer @{ ready = $false; error = "$($e.Message)" }
    exit 1
}

$vk = @{
    "enter" = 0x0D; "return" = 0x0D; "tab" = 0x09; "escape" = 0x1B; "esc" = 0x1B; "space" = 0x20; "backspace" = 0x08
    "delete" = 0x2E; "del" = 0x2E; "insert" = 0x2D; "home" = 0x24; "end" = 0x23; "pageup" = 0x21; "page_up" = 0x21
    "pagedown" = 0x22; "page_down" = 0x22; "up" = 0x26; "down" = 0x28; "left" = 0x25; "right" = 0x27
    "arrowup" = 0x26; "arrowdown" = 0x28; "arrowleft" = 0x25; "arrowright" = 0x27
    "shift" = 0x10; "control" = 0x11; "ctrl" = 0x11; "alt" = 0x12; "menu" = 0x12; "win" = 0x5B; "windows" = 0x5B
    "meta" = 0x5B; "super" = 0x5B; "cmd" = 0x5B; "command" = 0x5B; "capslock" = 0x14; "printscreen" = 0x2C
    ";" = 0xBA; "=" = 0xBB; "+" = 0xBB; "," = 0xBC; "-" = 0xBD; "." = 0xBE; "/" = 0xBF; "``" = 0xC0; "[" = 0xDB; "\" = 0xDC; "]" = 0xDD; "'" = 0xDE
}
for ($n = 1; $n -le 12; $n++) { $vk["f$n"] = 0x6F + $n }

function Get-Vk([string]$name) {
    $k = $name.Trim().ToLower()
    if ($k.Length -gt 1) { $k = $k -replace "[\s_-]", "" }
    if ($k -eq "pageup") { return 0x21 }
    if ($k -eq "pagedown") { return 0x22 }
    if ($vk.ContainsKey($k)) { return $vk[$k] }
    if ($k.Length -eq 1) {
        $c = [char]::ToUpper($k[0])
        if (($c -ge 'A' -and $c -le 'Z') -or ($c -ge '0' -and $c -le '9')) { return [int]$c }
    }
    throw "unknown key '$name'"
}

# The steps that touch his PC. "may_act" touches nothing: it asks whether something outside this helper (opening an app) may go ahead.
$actOps = @("move", "click", "down", "up", "drag", "scroll", "type", "press", "use", "may_act")
$lookOps = @("screenshot", "frame", "elements", "observe")

Send-Answer @{ ready = $true; width = [HomeHands]::Width; height = [HomeHands]::Height }

while ($true) {
    $line = [HandsInput]::Next()
    if ($null -eq $line) { break }
    if (-not $line.Trim()) { continue }
    $id = $null
    try {
        $r = $line | ConvertFrom-Json
        $id = $r.id
        $x = [int]$r.x; $y = [int]$r.y
        $out = @{ id = $id; ok = $true }
        # True only for the one step he said yes to.
        [HomeHands]::Approved = ($r.approved -eq $true)
        $acts = $actOps -contains [string]$r.op
        $refused = ""
        if ($acts -or ($lookOps -contains [string]$r.op)) {
            # He pressed Escape twice on his real keyboard: no step and no picture until the next job.
            # Never on a locked screen or a Windows security prompt either.
            if ([HomeHands]::Stopped()) { $refused = "owner_stopped" }
            elseif ([HomeHands]::Locked()) { $refused = "locked" }
        }
        # He spoke after this was asked for, or took the mouse.
        if ($acts -and -not $refused) {
            if ([HomeHands]::Halted()) { $refused = "he_spoke" }
            elseif ([HomeHands]::OwnerMoved()) { $refused = if ([HomeHands]::PhysicalTakeover()) { "owner_physical_input" } else { "owner_moved" } }
            elseif ([HomeHands]::NeedsFreshPicture()) { $refused = "fresh_picture_required" }
        }
        if ($refused) {
            if ($acts) { $null = [HomeHands]::LetGo() }
            if ($refused -in @("owner_moved", "owner_physical_input")) { [HomeHands]::HandVisible($false) }
            Send-Answer @{ id = $id; ok = $false; error = $refused }
            continue
        }
        switch ($r.op) {
            "screenshot" { $out.png = [HomeHands]::Screenshot([int]$r.maxW) }
            "frame" { $out.jpg = [HomeHands]::Frame([int]$r.maxW, [int]$r.quality) }
            "observe" {
                $obs = [HomeHands]::Observe([int]$r.maxW, [int]$r.quality, [Math]::Max(10, [int]$r.max), $(if ($r.timeoutMs) { [Math]::Min(3000, [Math]::Max(200, [int]$r.timeoutMs)) } else { 800 }))
                $out.jpg = $obs["jpg"]
                $out.elements = $obs["elements"]
                $out.foreground = $obs["foreground"]
            }
            "move" { [HomeHands]::Move($x, $y) }
            "click" { [HomeHands]::Click($x, $y, [string]$r.button, [Math]::Max(1, [int]$r.count)) }
            "down" { [HomeHands]::Down($x, $y) }
            "up" { [HomeHands]::Up($x, $y) }
            "drag" { [HomeHands]::Drag($x, $y, [int]$r.x2, [int]$r.y2) }
            "scroll" { [HomeHands]::Scroll($x, $y, [string]$r.direction, [int]$r.pixels) }
            "type" { [HomeHands]::Type([string]$r.text, ($r.more -ne $true)) }
            "press" {
                # Enter straight after typing: only in the window and the box the text went into.
                if ($r.afterTyping -eq $true) { [HomeHands]::EnterAfterTyping() }
                else {
                    $keys = @(foreach ($k in @($r.keys)) { if ("$k".Trim()) { Get-Vk "$k" } })
                    if (-not $keys.Count) { throw "no key was given" }
                    # Ctrl+Alt+Delete and Win+L would lock him out of his own session.
                    if (($keys -contains 0x11) -and ($keys -contains 0x12) -and ($keys -contains 0x2E)) { throw "that key combination is not allowed" }
                    if (($keys -contains 0x5B) -and ($keys -contains 0x4C)) { throw "that key combination is not allowed" }
                    [HomeHands]::Press([int[]]$keys)
                }
            }
            "may_act" { }
            "elements" { $out.elements = [HomeHands]::Elements([Math]::Max(10, [int]$r.max), $(if ($r.timeoutMs) { [Math]::Min(3000, [Math]::Max(200, [int]$r.timeoutMs)) } else { 1500 })) }
            "element_at" { $out.element = [HomeHands]::ElementAt($x, $y, 120) }
            "use" { $out.did = [HomeHands]::Use([int]$r.index, [string]$r.action, [string]$r.text, [string]$r.name, 4000) }
            "reset" { [HomeHands]::ResetStop() }
            "resume" { [HomeHands]::Forget() }
            "window_at" { $out.window = [HomeHands]::WindowAt($x, $y) }
            "mouse_busy" { $out.busy = [HomeHands]::MouseBusy(250) }
            "stopped" { $out.stopped = [HomeHands]::Stopped() }
            "foreground" { $out.foreground = [HomeHands]::Foreground($r.look -eq $true) }
            "settle" { $out.ms = [HomeHands]::Settle([int]$r.minMs, [int]$r.maxMs) }
            "hand" { [HomeHands]::HandVisible([bool]$r.visible) }
            "annotate" {
                [HomeHands]::Annotate([string]$r.kind, $x, $y, [int]$r.x2, [int]$r.y2, [string]$r.text, [string]$r.color, [int]$r.durationMs)
            }
            "clear_annotations" { [HomeHands]::ClearAnnotations() }
            "needs_fresh_picture" { $out.needsFreshPicture = [HomeHands]::NeedsFreshPicture() }
            "quit" { $null = [HomeHands]::LetGo(); [HomeHands]::ClearAnnotations(); Send-Answer $out; exit 0 }
            default { throw "unknown op '$($r.op)'" }
        }
        Send-Answer $out
    } catch {
        $e = $_.Exception
        while ($e.InnerException) { $e = $e.InnerException }
        # A step that went wrong never leaves the mouse button down.
        $null = [HomeHands]::LetGo()
        if ("$($e.Message)" -like "owner_*") { [HomeHands]::HandVisible($false) }
        Send-Answer @{ id = $id; ok = $false; error = "$($e.Message)" }
    }
}
$null = [HomeHands]::LetGo()
