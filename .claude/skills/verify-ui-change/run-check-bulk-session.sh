#!/bin/bash
# check-bulk-session.mjs (0.17.15: Select desks' New session and Model…) with its whole fixture, served from any
# directory: the repo, or a copy holding a mutant.
#
#   PORT=9141 CDP=9481 run-check-bulk-session.sh <dir>
#
# A server from <dir> on a scratch DB, seed-select.mjs's floor and host on
# it, its own Chrome, the check, then all of it killed. A PORT or CDP
# that anything answers on is refused (drive.mjs reuses a Chrome already on
# its port), and its Chrome is ended by its pid. Announce PORT and CDP
# on the channel first.
set -u
. "$(cd "$(dirname "$0")/../../.." && pwd)/scripts/node-floor.sh" || exit 2
. "$(dirname "$0")/own-pids.sh" || exit 2
C="$(cd "$1" && pwd)"; PORT="${PORT:-9141}"; CDP="${CDP:-9481}"
S="$(mktemp -d "${TMPDIR:-/tmp}/check-bulk-session.XXXXXX")"; mkdir -p "$S/shots"
export ORCH_CDP_PIDFILE="$S/chrome.pids"
taken() { curl -s -m 1 -o /dev/null "localhost:$1/$2"; [ $? -ne 7 ]; }
if taken "$PORT" health; then echo "refusing: PORT $PORT is taken"; exit 2; fi
if taken "$CDP" json/version; then echo "refusing: CDP $CDP is taken (another session's Chrome?)"; exit 2; fi
cd "$C" || exit 2
echo "### $C · floor.js $(shasum -a 256 src/ui/floor.js | cut -c1-8) · $(date -u +%FT%TZ)"
PORT=$PORT DB_PATH="$S/r.db" ORCH_AUTH_TOKEN=k node src/server.js > "$S/server.log" 2>&1 & SRV=$!
for _ in $(seq 1 40); do curl -s -m 1 "localhost:$PORT/health" >/dev/null && break; sleep 0.25; done
# bo's host refuses its new session as a real host does for a desk it reads
# as mid-turn (seed-select.mjs, refuseReopen); ann's and cy's move.
echo '{"refuseReopen":["bo"]}' > "$S/host.json"
node .claude/skills/verify-ui-change/seed-select.mjs "http://localhost:$PORT" "$S/r.db" "$S/host.json" > "$S/work.jsonl" 2> "$S/seed.err" & SEED=$!
sleep 2
ORCH_CDP_PORT=$CDP node --experimental-websocket .claude/skills/verify-ui-change/check-bulk-session.mjs \
  "http://localhost:$PORT" "$S/shots" "$S/work.jsonl" 2> "$S/check.err" | tee "$S/out.txt"; rc=${PIPESTATUS[0]}
kill $SEED $SRV 2>/dev/null; wait $SEED $SRV 2>/dev/null
end_chrome "$S/chrome.pids"
for _ in $(seq 1 40); do taken "$CDP" json/version || break; sleep 0.25; done
grep -qE '^(PASS|FAIL) · ' "$S/out.txt" || { echo "-- THE CHECK DID NOT FINISH; its stderr:"; tail -5 "$S/check.err"; rc=3; }
echo "-- exit $rc · fixture logs and shots in $S"
exit $rc
