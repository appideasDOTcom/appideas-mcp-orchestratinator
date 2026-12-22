#!/bin/bash
# check-board-rename.mjs (0.18.4: the board view's bells and the inline
# rename of an id, SPEC B and C) with its whole fixture.
#
#   PORT=8958 CDP=9298 run-check-board-rename.sh <dir>
#
# A server from <dir> on a scratch DB, seed-select.mjs's floor and host on
# it, its own headless Chrome, the check, then all of it killed. Shots are
# left in the fixture folder's shots/.
set -u
. "$(cd "$(dirname "$0")/../../.." && pwd)/scripts/node-floor.sh" || exit 2
. "$(dirname "$0")/own-pids.sh" || exit 2
C="$(cd "$1" && pwd)"; PORT="${PORT:-8958}"; CDP="${CDP:-9298}"
S="$(mktemp -d "${TMPDIR:-/tmp}/check-board-rename.XXXXXX")"; mkdir -p "$S/shots"
export ORCH_CDP_PIDFILE="$S/chrome.pids"
taken() { curl -s -m 1 -o /dev/null "localhost:$1/$2"; [ $? -ne 7 ]; }
if taken "$PORT" health; then echo "refusing: PORT $PORT is taken"; exit 2; fi
if taken "$CDP" json/version; then echo "refusing: CDP $CDP is taken (another session's Chrome?)"; exit 2; fi
cd "$C" || exit 2
echo "### $C · floor.js $(shasum -a 256 src/ui/floor.js | cut -c1-8) · $(date -u +%FT%TZ)"
PORT=$PORT DB_PATH="$S/r.db" ORCH_AUTH_TOKEN=k ORCH_FLOOR_TICK_MS=400 ORCH_WAKE_SPACING_MS=0 node src/server.js > "$S/server.log" 2>&1 & SRV=$!
for _ in $(seq 1 40); do curl -s -m 1 "localhost:$PORT/health" >/dev/null && break; sleep 0.25; done
echo '{}' > "$S/host.json"
node .claude/skills/verify-ui-change/seed-select.mjs "http://localhost:$PORT" "$S/r.db" "$S/host.json" > "$S/work.jsonl" 2> "$S/seed.err" & SEED=$!
sleep 2
ORCH_CDP_PORT=$CDP node --experimental-websocket .claude/skills/verify-ui-change/check-board-rename.mjs \
  "http://localhost:$PORT" "$S/shots" "$S/r.db" "$S/host.json" "$S/work.jsonl" 2> "$S/check.err" | tee "$S/out.txt"; rc=${PIPESTATUS[0]}
kill $SEED $SRV 2>/dev/null; wait $SEED $SRV 2>/dev/null
end_chrome "$S/chrome.pids"
for _ in $(seq 1 40); do taken "$CDP" json/version || break; sleep 0.25; done
grep -qE '^(PASS|FAIL) · ' "$S/out.txt" || { echo "-- THE CHECK DID NOT FINISH; its stderr:"; tail -5 "$S/check.err"; rc=3; }
echo "-- exit $rc · fixture logs and shots in $S"
exit $rc
