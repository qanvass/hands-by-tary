# Used by hands_windows.test.ts. Reads a real window of another program, off the screen and never in
# front, through Windows accessibility. No key is pressed and the mouse stays put: every check here refuses first.
$ErrorActionPreference = "Stop"
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes, WindowsBase -TypeDefinition (Get-Content -Raw -Encoding UTF8 $env:HANDS_CS)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
$bad = 0
function Check($what, $got, $want) { if (-not "$got".Contains($want)) { $script:bad++; Write-Output "WRONG ${what}: got '$got', want '$want'" } }
$t = [HomeHands]; $any = [Reflection.BindingFlags]"NonPublic,Public,Static"
[HomeHands]::ReadClassicControls()
$child = @'
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition 'public class Quiet : System.Windows.Forms.Form { protected override bool ShowWithoutActivation { get { return true; } } }'
$f = New-Object Quiet
$f.ShowInTaskbar = $false; $f.StartPosition = "Manual"; $f.Location = New-Object System.Drawing.Point(-4000, -4000)
$b = New-Object System.Windows.Forms.Button; $b.Text = "Delete everything"
$g = New-Object System.Windows.Forms.Button; $g.Text = "Grey"; $g.Top = 40; $g.Enabled = $false
$p = New-Object System.Windows.Forms.TextBox; $p.Top = 80; $p.UseSystemPasswordChar = $true
$f.Controls.Add($b); $f.Controls.Add($g); $f.Controls.Add($p)
$f.Add_Shown({ [Console]::Out.WriteLine("$($b.Handle) $($g.Handle) $($p.Handle)"); [Console]::Out.Flush() })
$timer = New-Object System.Windows.Forms.Timer; $timer.Interval = 20000; $timer.Add_Tick({ $f.Close() }); $timer.Start()
[System.Windows.Forms.Application]::Run($f)
'@
$info = New-Object System.Diagnostics.ProcessStartInfo "powershell.exe", ("-NoProfile -STA -EncodedCommand " + [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($child)))
$info.UseShellExecute = $false; $info.RedirectStandardOutput = $true; $info.CreateNoWindow = $true
$other = [System.Diagnostics.Process]::Start($info)
function Use-Listed($name) { try { [HomeHands]::Use(0, "click", "", $name, 500) } catch { $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }; $e.Message } }
function Set-List($el, $name, $kind) {
    $els = New-Object "System.Collections.Generic.List[System.Windows.Automation.AutomationElement]"; $els.Add($el)
    $names = New-Object "System.Collections.Generic.List[string]"; $names.Add($name)
    $kinds = New-Object "System.Collections.Generic.List[string]"; $kinds.Add($kind)
    $t.GetField("listed", $any).SetValue($null, $els); $t.GetField("listedNames", $any).SetValue($null, $names); $t.GetField("listedKinds", $any).SetValue($null, $kinds)
}
try {
    $h = $other.StandardOutput.ReadLine().Split(" ")
    $button, $grey, $secret = foreach ($one in $h) { [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr][int64]$one) }
    Set-List $button "Open" "button"
    Check "an old name" (Use-Listed "Open") 'control [0] is now button "Delete everything", not "Open": look at the new list'
    Check "no name" (Use-Listed "") "give the control's name"
    Check "another name" (Use-Listed "Close") 'control [0] is "Open", not "Close"'
    Set-List $grey "Grey" "button"
    Check "disabled" (Use-Listed "Grey") '"Grey" is disabled'
    $live = $t.GetMethod("ReadLive", $any).Invoke($null, @($secret))
    Check "a password box is known as one" $live.GetType().GetField("Secret").GetValue($live) "True"
    $other.Kill(); $other.WaitForExit()
    $said = Use-Listed "Grey"
    if ($said -notlike "that control is gone*" -and $said -notlike "I could not read that control*") { Check "gone" $said "that control is gone" }
} finally { if (-not $other.HasExited) { $other.Kill() } }
if ($bad) { Write-Output "$bad WRONG"; exit 1 }
Write-Output "ALL OK"
