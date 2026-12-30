#!/bin/bash
# check-meeting-add.mjs (OR-231: "Add a desk…" in a meeting room also offers
# agents that are in another meeting) with its whole fixture, served from any
# directory: the repo, or a copy holding a mutant.
#
#   PORT=8953 CDP=9293 run-check-meeting-add.sh <dir>     # → the check's lines on stdout
#
# run-check-sessions.sh's fixture (seed-sessions.mjs's floor and host) and its
# own Chrome. Under a minute. A PORT or CDP that anything answers on is
# refused. Announce PORT and CDP on the channel first.
set -u
. "$(cd "$(dirname "$0")/../../.." && pwd)/scripts/node-floor.sh" || exit 2
. "$(dirname "$0")/own-pids.sh" || exit 2
C="$(cd "$1" && pwd)"; PORT="${PORT:-8953}"; CDP="${CDP:-9293}"
S="$(mktemp -d "${TMPDIR:-/tmp}/check-meeting-add.XXXXXX")"; mkdir -p "$S/shots"
export ORCH_CDP_PIDFILE="$S/chrome.pids"
taken() { curl -s -m 1 -o /dev/null "localhost:$1/$2"; [ $? -ne 7 ]; }
if taken "$PORT" health; then echo "refusing: PORT $PORT is taken"; exit 2; fi
if taken "$CDP" json/version; then echo "refusing: CDP $CDP is taken (another session's Chrome?)"; exit 2; fi
cd "$C" || exit 2
HERE=.claude/skills/verify-ui-change
echo "### $C · floor.js $(shasum -a 256 src/ui/floor.js | cut -c1-8) · app.js $(shasum -a 256 src/ui/app.js | cut -c1-8) · $(date -u +%FT%TZ)"
PORT=$PORT DB_PATH="$S/r.db" ORCH_AUTH_TOKEN=k node src/server.js > "$S/server.log" 2>&1 & SRV=$!
for _ in $(seq 1 40); do curl -s -m 1 "localhost:$PORT/health" >/dev/null && break; sleep 0.25; done
echo '{}' > "$S/ctl.json"
node $HERE/seed-sessions.mjs "http://localhost:$PORT" --ctl "$S/ctl.json" > "$S/work.jsonl" 2> "$S/seed.err" & SEED=$!
sleep 3
ORCH_CDP_PORT=$CDP node --experimental-websocket $HERE/check-meeting-add.mjs \
  "http://localhost:$PORT" "$S/shots" "$S/work.jsonl" "$S/r.db" "$S/ctl.json" 2> "$S/check.err" | tee "$S/out.txt"; rc=${PIPESTATUS[0]}
kill $SEED $SRV 2>/dev/null; wait $SEED $SRV 2>/dev/null
end_chrome "$S/chrome.pids"
for _ in $(seq 1 40); do taken "$CDP" json/version || break; sleep 0.25; done
grep -qE '^(PASS|FAIL) · ' "$S/out.txt" || { echo "-- THE CHECK DID NOT FINISH; its stderr:"; tail -5 "$S/check.err"; rc=3; }
echo "-- exit $rc · fixture logs and shots in $S"
exit $rc
