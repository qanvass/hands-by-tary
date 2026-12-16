# Listens for "Hey Tary" on this PC, for src/services/home_desktop/wake.ts.
# Windows' own speech recognizer, working on this PC only. Each time it thinks it heard her name it
# prints one line: {"c": how sure it is, "at": seconds, "wav": that second or two of sound}. Nothing else
# it hears is passed on, and nothing is saved. wake.ts checks the sound before anything opens.
#   -Wav file   (testing) judge a sound file instead of the microphone
param([int]$ParentId = 0, [string]$Wav = "", [double]$MinConfidence = 0.85)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech

$engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine ([Globalization.CultureInfo]"en-US")
# Windows tunes its speech model to whoever it hears. Not here: a TV would teach it the wrong voice, and
# this listener must leave his own speech profile as it is.
foreach ($off in "AdaptationOn", "PersistedBackgroundAdaptation") { try { $engine.UpdateRecognizerSetting($off, 0) } catch { } }
function Add-Phrases([string]$name, [string[]]$phrases) {
    $b = New-Object System.Speech.Recognition.GrammarBuilder
    $b.Culture = $engine.RecognizerInfo.Culture
    $b.Append((New-Object System.Speech.Recognition.Choices (,$phrases)))
    $g = New-Object System.Speech.Recognition.Grammar $b
    $g.Name = $name
    $engine.LoadGrammar($g)
}
# Her name is said like "Terry".
Add-Phrases "wake" @("hey terry", "hey tary", "hey tarry")
# Near misses, so they are heard as themselves and not bent into her name.
# No general dictation beside these: tried in testing, it swallowed nearly every real "Hey Tary".
Add-Phrases "other" @("hey there", "hey carrie", "hey jerry", "hey harry", "hey barry", "hey larry", "hey mary", "hey siri", "hey google",
    "hey baby", "hey daddy", "hey terrence", "hey tara", "hey kerry", "hey perry", "terry", "they carry", "they vary", "they're ready", "very", "hey")

# Listens without a break: each thing heard arrives as an event.
$null = Register-ObjectEvent $engine SpeechRecognized -SourceIdentifier heard
$null = Register-ObjectEvent $engine RecognizeCompleted -SourceIdentifier ended
if ($Wav) { $engine.SetInputToWaveFile($Wav) } else { $engine.SetInputToDefaultAudioDevice() }
$engine.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)
[Console]::Out.WriteLine('{"ready":true}'); [Console]::Out.Flush()
while ($true) {
    if ($ParentId -and -not (Get-Process -Id $ParentId -ErrorAction SilentlyContinue)) { exit 0 }
    $e = Wait-Event -Timeout 5
    if (-not $e) { continue }
    Remove-Event -EventIdentifier $e.EventIdentifier
    # End of the test file, or the microphone went away (wake.ts starts it again).
    if ($e.SourceIdentifier -eq "ended") { exit 0 }
    $r = $e.SourceEventArgs.Result
    if ($r.Grammar.Name -ne "wake" -or $r.Confidence -lt $MinConfidence -or -not $r.Audio) { continue }
    $m = New-Object System.IO.MemoryStream
    $r.Audio.WriteToWaveStream($m)
    $line = @{ c = [Math]::Round($r.Confidence, 2); at = [Math]::Round($r.Audio.AudioPosition.TotalSeconds, 1); wav = [Convert]::ToBase64String($m.ToArray()) } | ConvertTo-Json -Compress
    [Console]::Out.WriteLine($line); [Console]::Out.Flush()
}
