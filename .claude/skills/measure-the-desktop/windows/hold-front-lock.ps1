# Hold Windows' foreground lock on purpose, with nobody at the PC, so "opens
# behind, its taskbar button flashing" can be staged. A small window takes the
# front and calls LockSetForegroundWindow(LSFW_LOCK); for -Seconds no other
# process may take the front by SetForegroundWindow. An ALT press ends it,
# which is front-win.ps1's unlock. Prints front=True locked=True when it holds;
# any other answer is no reading. Measured on Windows 11, 2026-12-12: under it
# a plain `Code.exe <folder>` stayed behind.
#   powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File hold-front-lock.ps1 -Seconds 14
# Run it in the background, wait about 4 s, then open the thing being measured.
param([int]$Seconds=25)
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class K { [DllImport("user32.dll",SetLastError=true)] public static extern bool LockSetForegroundWindow(uint c); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); [DllImport("user32.dll")] public static extern void keybd_event(byte a,byte b,uint c,UIntPtr d); [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();}
'@
$f=New-Object Windows.Forms.Form; $f.Text='QA lock'; $f.Width=320; $f.Height=120; $f.StartPosition='Manual'; $f.Left=20; $f.Top=20
$script:n=0; $t=New-Object Windows.Forms.Timer; $t.Interval=500
$t.add_Tick({ $script:n++; if($script:n -eq 1){ [K]::keybd_event(0x12,0,0,[UIntPtr]::Zero);[K]::keybd_event(0x12,0,2,[UIntPtr]::Zero);[void][K]::SetForegroundWindow($f.Handle) }
 if($script:n -eq 3){ [Console]::WriteLine("front=$([K]::GetForegroundWindow() -eq $f.Handle) locked=$([K]::LockSetForegroundWindow(1))") } ; if($script:n -ge $Seconds*2){ $f.Close() } })
$t.Start(); [Windows.Forms.Application]::Run($f)
