# Used by hands_safety.test.ts. Loads the helper without starting it: no key is pressed and the mouse stays put.
$ErrorActionPreference = "Stop"
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes, WindowsBase -TypeDefinition (Get-Content -Raw -Encoding UTF8 $env:HANDS_CS)
Add-Type -AssemblyName System.Windows.Forms, UIAutomationClient, UIAutomationTypes
$bad = 0
function Check($what, $got, $want) { if ("$got" -ne "$want") { $script:bad++; Write-Output "WRONG ${what}: got '$got', want '$want'" } }
foreach ($n in "Send", "Send now", "Delete", "Delete account", "Pay `$20", "Place order", "Sign in", "Log in", "Submit", "Empty Recycle Bin", "Post", "Move to trash", "Move 3 items to the Recycle Bin", "Empty Trash", "Remove account", "Remove my account", "Close your account", "Cancel subscription", "Unsubscribe", "Discard", "Discard draft", "Don't save", "Delete permanently", "Continue with Google") { Check "button $n" ([HomeHands]::HisToPress("Button", $n)) $true }
foreach ($n in "Open", "Settings", "Play", "Back", "Sent", "Postpone", "Display", "", "Trash", "Move", "Move to folder", "Move up", "Remove", "Account", "Accounts", "Save", "Save as", "Subscriptions", "Add account", "Cancel", "Continue", "Binary", "Combine", "Signal") { Check "button $n" ([HomeHands]::HisToPress("Button", $n)) $false }
Check "long link" ([HomeHands]::HisToPress("Hyperlink", "How to pay off your house in five years")) $false
Check "short link" ([HomeHands]::HisToPress("link", "Sign in")) $true
foreach ($n in "Sign in to your work account", "Already have an account? Log in", "Log in with your phone number instead", "Sign up for a free account today") { Check "sign-in link $n" ([HomeHands]::HisToPress("Hyperlink", $n)) $true }
foreach ($n in "How to log in to Windows without a password", "Why people buy houses in the spring", "Scientists discard an old theory about sleep", "The bin that empties itself every single morning") { Check "story link $n" ([HomeHands]::HisToPress("Hyperlink", $n)) $false }
Check "mail in a list" ([HomeHands]::HisToPress("ListItem", "Payment received")) $false
foreach ($n in "Type a message", "Message #general", "Write a comment...", "Reply to Sam") { Check "box $n" ([HomeHands]::EnterSends($n)) $true }
foreach ($n in "Search messages", "Message Body", "Address and search bar", "Text editor") { Check "box $n" ([HomeHands]::EnterSends($n)) $false }
Check "yes to delete" ([HomeHands]::AgreesToHis("&Yes", "Delete File")) $true
Check "yes to save" ([HomeHands]::AgreesToHis("Yes", "Save changes")) $false

$private = [Reflection.BindingFlags]"NonPublic,Public,Static"
$t = [HomeHands]
[HomeHands]::ReadClassicControls()
# A real window of another program, off the screen and never in front, read through Windows accessibility.
$child = @'
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition 'public class Quiet : System.Windows.Forms.Form { protected override bool ShowWithoutActivation { get { return true; } } }'
$f = New-Object Quiet
$f.ShowInTaskbar = $false; $f.StartPosition = "Manual"; $f.Location = New-Object System.Drawing.Point(-4000, -4000)
$b1 = New-Object System.Windows.Forms.Button; $b1.Text = "Delete everything"
$b2 = New-Object System.Windows.Forms.Button; $b2.Text = "Open"; $b2.Top = 40
$f.Controls.Add($b1); $f.Controls.Add($b2)
$f.Add_Shown({ [Console]::Out.WriteLine("$($b1.Handle) $($b2.Handle)"); [Console]::Out.Flush() })
$timer = New-Object System.Windows.Forms.Timer; $timer.Interval = 15000; $timer.Add_Tick({ $f.Close() }); $timer.Start()
[System.Windows.Forms.Application]::Run($f)
'@
$info = New-Object System.Diagnostics.ProcessStartInfo "powershell.exe", ("-NoProfile -STA -EncodedCommand " + [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($child)))
$info.UseShellExecute = $false; $info.RedirectStandardOutput = $true; $info.CreateNoWindow = $true
$other = [System.Diagnostics.Process]::Start($info)
try {
    $h = $other.StandardOutput.ReadLine().Split(" ")
    $his = $t.GetMethod("HisName", $private)
    Check "real Delete button" ($his.Invoke($null, @([System.Windows.Automation.AutomationElement]::FromHandle([IntPtr][int64]$h[0]), ""))) "Delete everything"
    Check "real Open button" ($his.Invoke($null, @([System.Windows.Automation.AutomationElement]::FromHandle([IntPtr][int64]$h[1]), ""))) ""
} finally { if (-not $other.HasExited) { $other.Kill() } }

if ($bad) { Write-Output "$bad WRONG"; exit 1 }
Write-Output "ALL OK"
