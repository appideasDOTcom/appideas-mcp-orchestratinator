#!/bin/bash
# check-empty-lists.mjs (0.17.13 item 14): the Needs you and Meetings windows
# on a fresh board with nothing in it. A server from <dir> on a scratch DB, its
# own Chrome, then both killed. About fifteen seconds.
#
#   PORT=8953 CDP=9293 run-check-empty-lists.sh <dir>
set -u
. "$(cd "$(dirname "$0")/../../.." && pwd)/scripts/node-floor.sh" || exit 2
. "$(dirname "$0")/own-pids.sh" || exit 2
C="$(cd "$1" && pwd)"; PORT="${PORT:-8953}"; CDP="${CDP:-9293}"
S="$(mktemp -d "${TMPDIR:-/tmp}/check-empty-lists.XXXXXX")"; mkdir -p "$S/shots"
taken() { curl -s -m 1 -o /dev/null "localhost:$1/$2"; [ $? -ne 7 ]; }
if taken "$PORT" health; then echo "refusing: PORT $PORT is taken"; exit 2; fi
if taken "$CDP" json/version; then echo "refusing: CDP $CDP is taken (another session's Chrome?)"; exit 2; fi
cd "$C" || exit 2
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+' | command grep -v -x -E 'ORCH_(ADDONS_LIST|OPEN_URL)'); do unset "$v"; done
export ORCH_CDP_PIDFILE="$S/chrome.pids" # after the unset, which would take it
echo "### $C · floor.js $(shasum -a 256 src/ui/floor.js | cut -c1-8) · $(date -u +%FT%TZ)"
PORT=$PORT DB_PATH="$S/r.db" node src/server.js > "$S/server.log" 2>&1 & SRV=$!
for _ in $(seq 1 40); do curl -s -m 1 "localhost:$PORT/health" >/dev/null && break; sleep 0.25; done
ORCH_CDP_PORT=$CDP node --experimental-websocket .claude/skills/verify-ui-change/check-empty-lists.mjs "http://localhost:$PORT" "$S/shots" 2> "$S/check.err" | tee "$S/out.txt"; rc=${PIPESTATUS[0]}
kill $SRV 2>/dev/null; wait $SRV 2>/dev/null
end_chrome "$S/chrome.pids"
grep -qE '^(PASS|FAIL) · ' "$S/out.txt" || { echo "-- THE CHECK DID NOT FINISH; its stderr:"; tail -5 "$S/check.err"; rc=3; }
echo "-- exit $rc · fixture logs and shots in $S"
exit $rc
