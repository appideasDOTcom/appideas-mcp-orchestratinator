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
end_chrome() {
  local p port
  [ -s "$1" ] || return 0
  while read -r p port; do
    [ -n "$p" ] || continue
    ps -p "$p" -o command= 2>/dev/null | grep -qF -- "--remote-debugging-port=$port" && kill "$p" 2>/dev/null
  done < "$1"
  return 0
}

# end_pids <file> <words its command line holds>: one pid a line.
end_pids() {
  local p
  [ -s "$1" ] || return 0
  while read -r p; do
    [ -n "$p" ] || continue
    ps -p "$p" -o command= 2>/dev/null | grep -qF -- "$2" && kill "$p" 2>/dev/null
  done < "$1"
  return 0
}

# However the run ends (finished, failed, Ctrl-C, a task stopped halfway), what
# it started ends with it. The runners' own kills are on their last lines, and
# one stopped before them left its server, its seeder and its Chrome running
# (measured 2026-12-31, the day costmo said he kept finding such leftovers).
# `jobs -p` is this shell's own children. A runner with more to do at its end
# (a copy to delete) defines at_end; one with an EXIT trap of its own set
# before this is sourced keeps that.
end_started() {
  local rc=$? kids
  trap - EXIT
  kids="$(jobs -p)"
  [ -n "$kids" ] && { kill -CONT $kids; kill $kids; } 2>/dev/null
  if [ -n "${S:-}" ]; then end_pids "$S/server.pids" src/server.js; end_chrome "$S/chrome.pids"; fi
  [ -n "${ORCH_CDP_PIDFILE:-}" ] && end_chrome "$ORCH_CDP_PIDFILE"
  if [ "$(type -t at_end)" = function ]; then at_end; fi
  exit "$rc"
}
if [ -z "$(trap -p EXIT)" ]; then trap end_started EXIT; trap 'exit 130' INT; trap 'exit 143' TERM HUP; fi
