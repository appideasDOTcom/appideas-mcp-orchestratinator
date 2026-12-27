#!/bin/bash
# check-addons-shared.mjs: an add-on whose manifest says `shared_floors: false`
# on the page, while guests come and go (designer, SPEC 2e; costmo, 2026-12-26,
# for Canva: "Keep it off shared floors"). Its own board on PORT with a relay
# secret, a stand-in list on PORT+1, a stand-in computer and a guest's signed
# requests inside the check. Nothing asks GitHub. About half a minute.
#
#   PORT=9960 CDP=9371 run-check-addons-shared.sh <dir>
#   SHOTS=<folder> …      # the pictures there; NO_SHOTS=1 for none, for a mutant
set -u
C="$(cd "$1" && pwd)"; PORT="${PORT:-9960}"; CDP="${CDP:-9371}"; LIST=$((PORT + 1))
. "$(cd "$(dirname "$0")/../../.." && pwd)/scripts/node-floor.sh" || exit 2
. "$(dirname "$0")/own-pids.sh" || exit 2
S="$(mktemp -d "${TMPDIR:-/tmp}/check-addons-shared.XXXXXX")"; SHOTS="${SHOTS:-$S/shots}"; mkdir -p "$SHOTS"
export ORCH_CDP_PIDFILE="$S/chrome.pids"
for P in "$PORT" "$LIST" "$CDP"; do curl -s -m 1 -o /dev/null "localhost:$P/"; [ $? -eq 7 ] || { echo "refusing: port $P is taken"; exit 2; }; done
cd "$C" || exit 2
SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
PORT=$PORT DB_PATH="$S/b.db" ORCH_AUTH_TOKEN=k ORCH_RELAY_SECRET=$SECRET ORCH_GITHUB_API=http://127.0.0.1:1 ORCH_ADDONS_LIST="http://127.0.0.1:$LIST/list" node src/server.js > "$S/server.log" 2>&1 & B=$!
for _ in $(seq 1 80); do curl -s -m 1 "localhost:$PORT/health" >/dev/null && break; sleep 0.25; done
RELAY_SECRET=$SECRET LIST_PORT=$LIST ORCH_CDP_PORT=$CDP node --experimental-websocket .claude/skills/verify-ui-change/check-addons-shared.mjs "http://localhost:$PORT" "$SHOTS" 2> "$S/check.err" | tee "$S/out.txt"; rc=${PIPESTATUS[0]}
kill "$B" 2>/dev/null; wait "$B" 2>/dev/null
end_chrome "$S/chrome.pids"
grep -qE '^(PASS|FAIL) · ' "$S/out.txt" || { echo "-- THE CHECK DID NOT FINISH; its stderr:"; tail -5 "$S/check.err"; rc=3; }
echo "-- exit $rc · logs in $S, shots in $SHOTS"
exit $rc
