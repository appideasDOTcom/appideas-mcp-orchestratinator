#!/bin/bash
# Several suites at once, each on ports of its own, with one line for each.
#
#   run-suites.sh [--from <port>] <tree> <suite>[@<TZ>] …
#   run-suites.sh /tmp/fix auth service smoke addons addons@Europe/Berlin addons@UTC
#
# <tree> is this folder or a copy (copy-repo.sh). <suite> is test/<suite>.mjs.
# Ports are ten apart from 9700 (--from), because a suite takes more than the
# one it is given: service also its port +1, +2 and +3, smoke and update +1
# and +2. Two suites on ports three apart read as product faults (401s, a 400
# for a 404), twice so far (0.19.9 and 0.20.3). A port in use is said, and
# nothing is run. The logs are kept, and their folder is the last line.
# Exits 1 if any suite did. Five at a time is about right on costmo's Mac.
set -u
FROM=9700
[ "${1:-}" = --from ] && { FROM="$2"; shift 2; }
TREE="$(cd "${1:?usage: run-suites.sh [--from port] <tree> <suite>[@TZ] …}" && pwd)" || exit 2; shift
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)/scripts/node-floor.sh" || exit 2
LOGS="$(mktemp -d "${TMPDIR:-/tmp}/run-suites.XXXXXX")"
cd "$TREE" || exit 2
port=$FROM
for s in "$@"; do
  f="test/${s%%@*}.mjs"
  [ -f "$f" ] || { echo "no $f in $TREE" >&2; exit 2; }
  for p in 0 1 2 3; do
    if lsof -nP -iTCP:$((port + p)) -sTCP:LISTEN >/dev/null 2>&1; then echo "port $((port + p)) is in use: give --from another" >&2; exit 2; fi
  done
  port=$((port + 10))
done
one() {
  local s="$1" port="$2" name="${1%%@*}" zone="" var log start code
  case "$s" in *@*) zone="${s#*@}" ;; esac
  var="$(command grep -o 'process\.env\.[A-Z_]*PORT' "test/$name.mjs" | head -1 | sed 's/.*\.//')"
  log="$LOGS/$(echo "$s" | tr '/@' '--').log"; start=$(date +%s)
  env ${var:+"$var=$port"} ${zone:+"TZ=$zone"} node "test/$name.mjs" > "$log" 2>&1; code=$?
  echo "$s: exit $code, $(command grep -c '✓' "$log") green, $(command grep -c '✗' "$log") red, $(( $(date +%s) - start )) s${var:+, $var=$port}"
  command grep -A3 '✗' "$log" | head -20
  return $code
}
port=$FROM; pids=""; bad=0
for s in "$@"; do one "$s" "$port" & pids="$pids $!"; port=$((port + 10)); done
for p in $pids; do wait "$p" || bad=1; done
uptime | sed 's/.*load/load/'
echo "logs: $LOGS"
exit $bad
