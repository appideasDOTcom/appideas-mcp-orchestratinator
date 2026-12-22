# Read-only watch of a scratch app's board and its desks' Claude Code, once a second; logs a block only when it changes.
# watch.ps1 -Port <the copy's board port> -MainPid <the copy's Electron main pid> -Log <file>. Stop it by its own pid.
# Only the copy's own descendants are read, never costmo's app beside it (its desks speak stream-json too).
param([Parameter(Mandatory)][int]$Port,[Parameter(Mandatory)][int]$MainPid,[Parameter(Mandatory)][string]$Log)
if ($Port -eq 6724 -or $Port -eq 8787) { 'REFUSED: a live board'; exit 1 }
$last = ''; $seen = @{}
while ($true) {
  $lines = @()
  try {
    $f = Invoke-RestMethod -TimeoutSec 2 "http://127.0.0.1:$Port/api/floor"
    foreach ($c in $f.channels) { foreach ($d in $c.desks) { $h = $d.hosted
      $lines += "$($c.channel)/$($d.agent) state=$($h.state) held=$($h.held) holders=$($h.holders) working=$($d.working) waiting=$($d.waiting) session=$($h.session_id)" } }
  } catch { $lines += 'floor: no answer' }
  $all = Get-CimInstance Win32_Process
  $ids = @{ $MainPid = $true }
  do { $n = $ids.Count; foreach ($p in $all) { if ($ids.ContainsKey([int]$p.ParentProcessId)) { $ids[[int]$p.ProcessId] = $true } } } while ($ids.Count -gt $n)
  # A desk whose host ended lives on re-parented: keep a Claude Code once seen under the copy.
  foreach ($p in $all) {
    $cl = [string]$p.CommandLine
    if ($cl -notmatch 'stream-json') { continue }
    if (-not ($ids.ContainsKey([int]$p.ProcessId) -or $seen.ContainsKey([int]$p.ProcessId))) { continue }
    $seen[[int]$p.ProcessId] = $true
    $resume = if ($cl -match '--resume\s+"?([0-9a-f-]{36})') { $Matches[1] } else { '-' }
    $mcp = if ($cl -match '--mcp-config\s+"?([^"]+?\.mcp\.json)') { $Matches[1] } else { '-' }
    $lines += "claude pid=$($p.ProcessId) ppid=$($p.ParentProcessId) $($p.Name) resume=$resume mcp-config=$mcp"
  }
  $now = ($lines | Sort-Object) -join "`n"
  if ($now -ne $last) { Add-Content -LiteralPath $Log -Value ("=== " + (Get-Date).ToUniversalTime().ToString('HH:mm:ss') + "Z`n" + $now) -Encoding utf8; $last = $now }
  Start-Sleep -Seconds 1
}
