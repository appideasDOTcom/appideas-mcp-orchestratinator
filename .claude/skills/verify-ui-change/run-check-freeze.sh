#!/bin/bash
# check-freeze.mjs (a short outage freezes the page) with its fixture: a
# server from <dir> on a scratch DB, seed-meeting.mjs's floor, its own Chrome.
# The runner stops and starts the server when the check asks (a control file).
#
#   PORT=8965 CDP=9299 run-check-freeze.sh <dir>
set -u
. "$(cd "$(dirname "$0")/../../.." && pwd)/scripts/node-floor.sh" || exit 2
. "$(dirname "$0")/own-pids.sh" || exit 2
C="$(cd "$1" && pwd)"; PORT="${PORT:-8965}"; CDP="${CDP:-9299}"
S="$(mktemp -d "${TMPDIR:-/tmp}/check-freeze.XXXXXX")"; mkdir -p "$S/shots"
export ORCH_CDP_PIDFILE="$S/chrome.pids"
taken() { curl -s -m 1 -o /dev/null "localhost:$1/$2"; [ $? -ne 7 ]; }
if taken "$PORT" health; then echo "refusing: PORT $PORT is taken"; exit 2; fi
if taken "$CDP" json/version; then echo "refusing: CDP $CDP is taken"; exit 2; fi
cd "$C" || exit 2
echo "### $C · app.js $(shasum -a 256 src/ui/app.js | cut -c1-8) · $(date -u +%FT%TZ)"
serve() { PORT=$PORT DB_PATH="$S/r.db" ORCH_AUTH_TOKEN=k node src/server.js >> "$S/server.log" 2>&1 & SRV=$!; echo $SRV >> "$S/server.pids"; for _ in $(seq 1 40); do curl -s -m 1 "localhost:$PORT/health" >/dev/null && break; sleep 0.25; done; }
serve
echo '{}' > "$S/ctl.json"
node .claude/skills/verify-ui-change/seed-meeting.mjs "http://localhost:$PORT" --db "$S/r.db" --ctl "$S/ctl.json" > "$S/work.jsonl" 2> "$S/seed.err" & SEED=$!
sleep 2
: > "$S/power"
( last=''; while :; do w=$(cat "$S/power" 2>/dev/null); if [ "$w" != "$last" ]; then last=$w; case $w in stop) kill -STOP $SEED 2>/dev/null; kill $SRV 2>/dev/null; wait $SRV 2>/dev/null;; start) serve;; host) kill -CONT $SEED 2>/dev/null;; esac; fi; sleep 0.2; done ) & WATCH=$!
ORCH_CDP_PORT=$CDP node --experimental-websocket .claude/skills/verify-ui-change/check-freeze.mjs \
  "http://localhost:$PORT" "$S/power" "$S/shots" 2> "$S/check.err" | tee "$S/out.txt"; rc=${PIPESTATUS[0]}
kill -CONT $SEED 2>/dev/null; kill $WATCH $SEED 2>/dev/null
end_pids "$S/server.pids" src/server.js
end_chrome "$S/chrome.pids"
grep -qE '^(PASS|FAIL) · ' "$S/out.txt" || { echo "-- THE CHECK DID NOT FINISH; its stderr:"; tail -5 "$S/check.err"; rc=3; }
echo "-- exit $rc · logs and shots in $S"
exit $rc
