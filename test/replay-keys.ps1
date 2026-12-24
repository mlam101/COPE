param(
  [Parameter(Mandatory)][int]$TargetPid,
  [Parameter(Mandatory)][ValidateSet('Up','Down','Left','Right','O','E','H','R','AltTab')][string]$Action
)
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class ReplayKeys {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, System.Text.StringBuilder text, int length);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, int flags, UIntPtr extra);
  public static int Active() { uint pid; GetWindowThreadProcessId(GetForegroundWindow(), out pid); return (int)pid; }
  public static bool TaskbarActive() {
    var name = new System.Text.StringBuilder(100);
    GetClassName(GetForegroundWindow(), name, name.Capacity);
    return name.ToString() == "Shell_SecondaryTrayWnd" || name.ToString() == "Shell_TrayWnd";
  }
  public static void Chord(int[] keys) {
    foreach(int k in keys) keybd_event((byte)k,0,k>=37 && k<=40 ? 1 : 0, UIntPtr.Zero);
    for(int i=keys.Length-1;i>=0;i--) keybd_event((byte)keys[i],0,keys[i]>=37 && keys[i]<=40 ? 3 : 2, UIntPtr.Zero);
  }
}
'@

$game = Get-Process -Name cs2
function Wait-ForWindow([int]$expected) {
  # A taskbar notification can interrupt the replay on multi-monitor desktops.
  # Never take focus from an app the tester has switched to.
  if ($expected -eq $game.Id -and [ReplayKeys]::TaskbarActive()) {
    [void][ReplayKeys]::SetForegroundWindow($game.MainWindowHandle)
    Start-Sleep -Milliseconds 250
  }
  $timer = [Diagnostics.Stopwatch]::StartNew()
  while ([ReplayKeys]::Active() -ne $expected -and $timer.ElapsedMilliseconds -lt 8000) {
    if ($Action -eq 'AltTab') { [System.Windows.Forms.Application]::DoEvents() }
    Start-Sleep -Milliseconds 1
  }
  if ([ReplayKeys]::Active() -ne $expected) {
    throw "Unexpected window $([ReplayKeys]::Active()) instead of $expected"
  }
}
if ($Action -eq 'AltTab') {
  if ($game.Id -ne $TargetPid) { throw 'Expected CS2' }
  Add-Type -AssemblyName System.Windows.Forms
  $form=New-Object System.Windows.Forms.Form
  $form.Text='DuelLens Alt+Tab test'
  $box=New-Object System.Windows.Forms.TextBox
  $box.Text='alpha beta gamma'
  $box.Dock='Fill'
  $form.Controls.Add($box)
  function Test-Selection([int]$delay,[int]$key) {
    $box.Select(11,0)
    if ([ReplayKeys]::Active() -ne $PID) {throw 'Expected test window'}
    [void][ReplayKeys]::SetForegroundWindow($game.MainWindowHandle)
    Wait-ForWindow $game.Id
    Start-Sleep -Milliseconds 500
    if([ReplayKeys]::Active() -ne $game.Id) {throw 'Expected game'}
    [ReplayKeys]::Chord(@(18,9))
    Wait-ForWindow $PID
    $timer=[Diagnostics.Stopwatch]::StartNew()
    while($timer.ElapsedMilliseconds -lt $delay) {[System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 1}
    if([ReplayKeys]::Active() -ne $PID) {throw 'Expected test window'}
    [ReplayKeys]::Chord(@(17,16,$key))
    $actual=$timer.ElapsedMilliseconds
    for($i=0;$i -lt 25;$i++){[System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 5}
    $word = if ($key -eq 37) {'beta'} else {'gamma'}
    if ($box.SelectedText.Trim() -ne $word) {throw "Missing selection at $actual ms, key $key"}
    "Alt+Tab + $actual ms, key $key, selected $word"
  }
  try {
    if ([ReplayKeys]::Active() -ne $game.Id) {throw 'Expected game'}
    [ReplayKeys]::Chord(@(18))
    $form.Show()
    # The hidden console startup flag can suppress the first ShowWindow call.
    [void][ReplayKeys]::ShowWindowAsync($form.Handle,5)
    [System.Windows.Forms.Application]::DoEvents()
    [void][ReplayKeys]::SetForegroundWindow($form.Handle)
    $form.Activate()
    [void]$box.Focus()
    Wait-ForWindow $PID
    [System.Windows.Forms.Application]::DoEvents()
    Start-Sleep -Milliseconds 400
    foreach($d in @(0,10,40,60,90,300)){
      Test-Selection $d 37
      Test-Selection $d 39
    }
  } finally {$form.Dispose()}
} else {
  $key = @{Left=37;Right=39;Up=38;Down=40;O=79;E=69;H=72;R=82}[$Action]
  Wait-ForWindow $TargetPid
  [ReplayKeys]::Chord(@(17,16,$key))
}
