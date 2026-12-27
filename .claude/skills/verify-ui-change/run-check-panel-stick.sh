#!/bin/bash
# check-panel-stick.mjs (a desk's chat stays in the window however far the floor
# is scrolled) with its whole fixture, served from any directory: the repo,
# or a copy holding a mutant.
#
#   PORT=8970 CDP=9310 run-check-panel-stick.sh <dir>     # → the check's lines on stdout
#
# A server from <dir> on a scratch DB, seed-meeting.mjs's floor and host on
# it with `--more` (nine desks on lab), seed-form.mjs's desk on a host of its
# own, its own Chrome, the check, then all of it killed. About a minute. A
# PORT or CDP that anything answers on is refused, and its Chrome is ended by
# its pid. Announce PORT and CDP on the channel first.
set -u
. "$(cd "$(dirname "$0")/../../.." && pwd)/scripts/node-floor.sh" || exit 2
. "$(dirname "$0")/own-pids.sh" || exit 2
C="$(cd "$1" && pwd)"; PORT="${PORT:-8970}"; CDP="${CDP:-9310}"
S="$(mktemp -d "${TMPDIR:-/tmp}/check-panel-stick.XXXXXX")"; mkdir -p "$S/shots"
export ORCH_CDP_PIDFILE="$S/chrome.pids"
taken() { curl -s -m 1 -o /dev/null "localhost:$1/$2"; [ $? -ne 7 ]; }
if taken "$PORT" health; then echo "refusing: PORT $PORT is taken"; exit 2; fi
if taken "$CDP" json/version; then echo "refusing: CDP $CDP is taken (another session's Chrome?)"; exit 2; fi
cd "$C" || exit 2
echo "### $C · floor.js $(shasum -a 256 src/ui/floor.js | cut -c1-8) · $(date -u +%FT%TZ)"
PORT=$PORT DB_PATH="$S/r.db" ORCH_AUTH_TOKEN=k node src/server.js > "$S/server.log" 2>&1 & SRV=$!
for _ in $(seq 1 40); do curl -s -m 1 "localhost:$PORT/health" >/dev/null && break; sleep 0.25; done
echo '{}' > "$S/ctl.json"
node .claude/skills/verify-ui-change/seed-meeting.mjs "http://localhost:$PORT" --db "$S/r.db" --ctl "$S/ctl.json" --more > "$S/work.jsonl" 2> "$S/seed.err" & SEED=$!
node .claude/skills/verify-ui-change/seed-form.mjs "http://localhost:$PORT" --channel lab --agent typist --host h-form > "$S/form.log" 2>&1 & FORM=$!
sleep 2
ORCH_CDP_PORT=$CDP node --experimental-websocket .claude/skills/verify-ui-change/check-panel-stick.mjs \
  "http://localhost:$PORT" "$S/shots" 2> "$S/check.err" | tee "$S/out.txt"; rc=${PIPESTATUS[0]}
kill $FORM $SEED $SRV 2>/dev/null; wait $FORM $SEED $SRV 2>/dev/null
end_chrome "$S/chrome.pids"
for _ in $(seq 1 40); do taken "$CDP" json/version || break; sleep 0.25; done
grep -qE '^(PASS|FAIL) · ' "$S/out.txt" || { echo "-- THE CHECK DID NOT FINISH; its stderr:"; tail -5 "$S/check.err"; rc=3; }
echo "-- exit $rc · fixture logs and shots in $S"
exit $rc
