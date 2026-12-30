#!/bin/bash
# check-refused-send.mjs (OR-240) with its whole fixture, served from any directory:
# the repo, or a copy holding a mutant.
#
#   PORT=8967 CDP=9347 run-check-refused-send.sh <dir>     # → the check's lines on stdout
#
# It starts a server from <dir> on a scratch DB, seed-desk.mjs's desk on that
# DB, runs the check (which ends the seed by its pid, to take the host
# offline) and kills all of it. SHOT=<file.png> keeps a picture. About 25 s. Same port rules as
# run-check-chatbox.sh: a PORT or CDP anything answers on is refused, and its Chrome is ended
# by its pid. Announce PORT and CDP first.
set -u
. "$(cd "$(dirname "$0")/../../.." && pwd)/scripts/node-floor.sh" || exit 2
. "$(dirname "$0")/own-pids.sh" || exit 2
C="$(cd "$1" && pwd)"; PORT="${PORT:-8967}"; CDP="${CDP:-9347}"
S="$(mktemp -d "${TMPDIR:-/tmp}/check-refused-send.XXXXXX")"
export ORCH_CDP_PIDFILE="$S/chrome.pids"
taken() { curl -s -m 1 -o /dev/null "localhost:$1/$2"; [ $? -ne 7 ]; }
if taken "$PORT" health; then echo "refusing: PORT $PORT is taken"; exit 2; fi
if taken "$CDP" json/version; then echo "refusing: CDP $CDP is taken (another session's Chrome?)"; exit 2; fi
cd "$C" || exit 2
echo "### $C · floor.js $(shasum -a 256 src/ui/floor.js | cut -c1-8) · $(date -u +%FT%TZ)"
PORT=$PORT DB_PATH="$S/r.db" ORCH_UPLOAD_DIR="$S/staged" ORCH_AUTH_TOKEN=k node src/server.js > "$S/server.log" 2>&1 & SRV=$!
for _ in $(seq 1 40); do curl -s -m 1 "localhost:$PORT/health" >/dev/null && break; sleep 0.25; done
node .claude/skills/verify-ui-change/seed-desk.mjs "http://localhost:$PORT" --db "$S/r.db" > "$S/seed.log" 2>&1 & SB=$!
sleep 2
echo $SB > "$S/seed.pid"
ORCH_CDP_PORT=$CDP node --experimental-websocket .claude/skills/verify-ui-change/check-refused-send.mjs \
  "http://localhost:$PORT" "$S/r.db" "$S/seed.pid" "${SHOT:-}" 2> "$S/check.err" | tee "$S/out.txt"; rc=${PIPESTATUS[0]}
kill $SB $SRV 2>/dev/null; wait $SB $SRV 2>/dev/null
end_chrome "$S/chrome.pids"
for _ in $(seq 1 40); do taken "$CDP" json/version || break; sleep 0.25; done
grep -qE '^(PASS|FAIL) ' "$S/out.txt" || { echo "-- THE CHECK DID NOT FINISH; its stderr:"; tail -5 "$S/check.err"; rc=3; }
echo "-- exit $rc · fixture logs in $S"
exit $rc
