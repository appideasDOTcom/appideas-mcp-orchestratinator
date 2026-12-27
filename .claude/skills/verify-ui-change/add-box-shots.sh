#!/bin/bash
# What the Add box says of an add-on, read and photographed on the real page
# in light and dark, and the same for an update that asks for more.
# About 30 seconds, one headless Chrome.
#
#   PORT=9960 CDP=9371 add-box-shots.sh <dir> <index.json> <pictures folder> <id> [<id> …]
#
# <index.json> is a public list (the add-ons repository's, or one with a
# submission in it); add-box-shots.mjs says how it is used. PORT is the board,
# PORT+1 the stand-in that serves the list, so GitHub is not asked.
set -u
[ $# -ge 4 ] || { sed -n '2,11p' "$0"; exit 64; }
D="$(cd "$(dirname "$0")" && pwd)"; C="$(cd "$1" && pwd)"; I="$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"; mkdir -p "$3"; O="$(cd "$3" && pwd)"; shift 3
PORT="${PORT:-9960}"; CDP="${CDP:-9371}"
. "$D/../../../scripts/node-floor.sh" || exit 2
. "$D/own-pids.sh" || exit 2
taken() { curl -s -m 1 -o /dev/null "localhost:$1/$2"; [ $? -ne 7 ]; }
for P in "$PORT" "$((PORT + 1))"; do if taken "$P" health; then echo "refusing: PORT $P is taken"; exit 2; fi; done
if taken "$CDP" json/version; then echo "refusing: CDP $CDP is taken (another session's Chrome?)"; exit 2; fi
S="$(mktemp -d "${TMPDIR:-/tmp}/add-box-shots.XXXXXX")"
export ORCH_CDP_PIDFILE="$S/chrome.pids"
cd "$C" || exit 2
PORT=$PORT DB_PATH="$S/b.db" ORCH_AUTH_TOKEN=k ORCH_RELAY_SECRET= ORCH_GITHUB_API=http://127.0.0.1:1 ORCH_ADDONS_LIST="http://127.0.0.1:$((PORT + 1))/list" node src/server.js > "$S/server.log" 2>&1 & SRV=$!
for _ in $(seq 1 60); do curl -s -m 1 -o /dev/null "localhost:$PORT/health" && break; sleep 0.25; done
ORCH_SHOT_BASE="http://localhost:$PORT" LIST_PORT=$((PORT + 1)) ORCH_CDP_PORT=$CDP node --experimental-websocket .claude/skills/verify-ui-change/add-box-shots.mjs "$I" "$O" "$@"; rc=$?
kill $SRV 2>/dev/null; wait $SRV 2>/dev/null
end_chrome "$S/chrome.pids"
echo "-- exit $rc · pictures in $O · logs in $S"
exit $rc
