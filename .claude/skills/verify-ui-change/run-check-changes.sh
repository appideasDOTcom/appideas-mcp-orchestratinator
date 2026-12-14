#!/bin/bash
# check-changes.mjs (only what changed travels, 0.19.2) with its fixture: a
# server from <dir> on a scratch DB, seed-meeting.mjs's floor, its own Chrome.
# The runner stops and starts the server when the check asks (a control file).
#
#   PORT=8967 CDP=9301 run-check-changes.sh <dir>
#
# The long run (0.19.2: 50 minutes, 2,408 comparisons, 0 differed), for a change
# to what travels: BUSY_S=3000 is how long the work goes on, and FREEZE_AT=1500
# stops its Chrome that many seconds in, for FREEZE_S (120), as a sleep does.
#   BUSY_S=3000 FREEZE_AT=1500 PORT=9161 CDP=9507 run-check-changes.sh <dir>
set -u
. "$(cd "$(dirname "$0")/../../.." && pwd)/scripts/node-floor.sh" || exit 2
C="$(cd "$1" && pwd)"; PORT="${PORT:-8967}"; CDP="${CDP:-9301}"
S="$(mktemp -d "${TMPDIR:-/tmp}/check-changes.XXXXXX")"; mkdir -p "$S/shots"
taken() { curl -s -m 1 -o /dev/null "localhost:$1/$2"; [ $? -ne 7 ]; }
if taken "$PORT" health; then echo "refusing: PORT $PORT is taken"; exit 2; fi
if taken "$CDP" json/version; then echo "refusing: CDP $CDP is taken"; exit 2; fi
cd "$C" || exit 2
echo "### $C · app.js $(shasum -a 256 src/ui/app.js | cut -c1-8) · $(date -u +%FT%TZ)"
serve() { PORT=$PORT DB_PATH="$S/r.db" ORCH_AUTH_TOKEN=k node src/server.js >> "$S/server.log" 2>&1 & SRV=$!; for _ in $(seq 1 40); do curl -s -m 1 "localhost:$PORT/health" >/dev/null && break; sleep 0.25; done; }
serve
echo '{}' > "$S/ctl.json"
node .claude/skills/verify-ui-change/seed-meeting.mjs "http://localhost:$PORT" --db "$S/r.db" --ctl "$S/ctl.json" > "$S/work.jsonl" 2> "$S/seed.err" & SEED=$!
sleep 2
: > "$S/power"
( last=""; while :; do w=$(cat "$S/power" 2>/dev/null); if [ "$w" != "$last" ]; then last=$w; [ "$w" = restart ] && { kill $SRV 2>/dev/null; wait $SRV 2>/dev/null; pkill -f "$S/none"; for pid in $(ps -Ao pid,command | command grep "src/server.js" | command grep -v grep | awk "{print \$1}"); do ps -p $pid -o command= -E 2>/dev/null | command grep -q "$S/r.db" && kill $pid; done; sleep 1; serve; }; fi; sleep 0.2; done ) & WATCH=$!
FRZ=""
if [ -n "${FREEZE_AT:-}" ]; then
  ( sleep "$FREEZE_AT"; P=$(ps -Ao pid,command | command grep -e "remote-debugging-port=$CDP " | command grep -v -e grep -e '--type=' | awk '{print $1}')
    K="$P $(pgrep -P "$P" | tr '\n' ' ')"; echo "-- frozen $(date +%T)" >> "$S/freeze.log"; echo "$K" | xargs kill -STOP
    sleep "${FREEZE_S:-120}"; echo "$K" | xargs kill -CONT; echo "-- woken $(date +%T)" >> "$S/freeze.log" ) & FRZ=$!
fi
ORCH_CDP_PORT=$CDP node --experimental-websocket .claude/skills/verify-ui-change/check-changes.mjs \
  "http://localhost:$PORT" "$S/power" "$S/shots" 2> "$S/check.err" | tee "$S/out.txt"; rc=${PIPESTATUS[0]}
kill -CONT $SEED 2>/dev/null; kill $WATCH $SEED 2>/dev/null; pkill -f "DB_PATH=$S" 2>/dev/null
for pid in $(ps -Ao pid,command | command grep "src/server.js" | command grep -v grep | awk '{print $1}'); do ps -p $pid -o command= -E 2>/dev/null | command grep -q "$S/r.db" && kill $pid; done
pkill -f "remote-debugging-port=$CDP( |\$)" 2>/dev/null
[ -n "$FRZ" ] && { kill $FRZ 2>/dev/null; cat "$S/freeze.log" 2>/dev/null || echo "-- never frozen: the run ended first"; }
grep -qE '^(PASS|FAIL) · ' "$S/out.txt" || { echo "-- THE CHECK DID NOT FINISH; its stderr:"; tail -5 "$S/check.err"; rc=3; }
echo "-- exit $rc · logs and shots in $S"
exit $rc
