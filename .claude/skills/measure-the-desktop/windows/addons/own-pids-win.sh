# verify-ui-change's own-pids.sh for Windows (Git Bash). check-addons-win-adapt.mjs
# copies it over own-pids.sh in a scratch tree; the runners source it as before.
#
# Sourced by the runners: end only what this run started, by its pid, never
# by a match on a command line (CLAUDE.md, "On this machine": one such match
# ended two of costmo's Chrome processes on the PC). A pid is written down
# when it starts; before it is ended, the pid must still run what was
# started, so a pid the system has since given to something else is left.
#
#   . "$(dirname "$0")/own-pids.sh"
#   ORCH_CDP_PIDFILE="$S/chrome.pids" node … check-x.mjs   # drive.mjs writes "<pid> <port>"
#   end_chrome "$S/chrome.pids"
#   end_pids "$S/server.pids" src/server.js                  # one pid a line

# end_chrome <file>: each "<pid> <port>" line is a Chrome drive.mjs launched.
# On Windows that pid is Chrome's launcher, which exits at once; the browser
# that holds the port is its child (measured 2026-12-26: launcher 13456 gone,
# browser 24856 with ParentProcessId 13456 on --remote-debugging-port=9361).
# Git Bash's ps knows no Windows pid, so CIM reads it: the pid itself or its
# child, and only one whose command line still names this run's port, is
# ended with its tree.
end_chrome() {
  local p port
  [ -s "$1" ] || return 0
  while read -r p port; do
    [ -n "$p" ] || continue
    powershell -NoProfile -Command "\$p=$p; \$k = @(Get-CimInstance Win32_Process | Where-Object { (\$_.ProcessId -eq \$p -or \$_.ParentProcessId -eq \$p) -and \$_.CommandLine -like '*--remote-debugging-port=$port*' }); foreach (\$x in \$k) { taskkill /PID \$x.ProcessId /T /F | Out-Null; 'ended chrome ' + \$x.ProcessId }"
  done < "$1"
  return 0
}

# end_pids <file> <words its command line holds>: one pid a line. Unchanged:
# the pids a runner writes are bash's own $!, which Git Bash's ps does know.
end_pids() {
  local p
  [ -s "$1" ] || return 0
  while read -r p; do
    [ -n "$p" ] || continue
    ps -p "$p" -o command= 2>/dev/null | grep -qF -- "$2" && kill "$p" 2>/dev/null
  done < "$1"
  return 0
}
