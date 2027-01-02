#!/bin/bash
# files-e2e.mjs with its scratch board and host (0.19.4): one real Claude Code
# asked in plain words to send another a file, and the other to read it. About
# a minute, nothing on screen, ends what it started. Run it when host/uploads.js,
# send_file or the delivery of attachments changed.  [port], default 8861.
set -u
cd "$(dirname "$0")/../../.." || exit 2
. scripts/node-floor.sh >/dev/null || exit 2
# This session's own Claude Code variables would mark the desks' conversations as nested.
for v in $(env | command grep -o -E '^(ORCH_[A-Z_]+|CLAUDE_CODE_[A-Z_]+|CLAUDECODE|AI_AGENT|CLAUDE_PID|CLAUDE_EFFORT)' | command grep -v -x 'ORCH_ADDONS_LIST'); do unset "$v"; done
P="${1:-8861}"; curl -s -m 1 -o /dev/null "localhost:$P/health"; [ $? -ne 7 ] && { echo "refusing: $P answers"; exit 2; }
T="$(mktemp -d "$(getconf DARWIN_USER_TEMP_DIR 2>/dev/null || echo /tmp/)files-e2e.XXXXXX")"; mkdir -p "$T/board" "$T/host" "$T/folders"
trap 'kill $(jobs -p) 2>/dev/null' EXIT; trap 'exit 130' INT TERM HUP  # also when it is stopped halfway
PORT=$P HOST=127.0.0.1 DB_PATH="$T/board/b.db" ORCH_AUTH_TOKEN=k1 node src/server.js > "$T/board.log" 2>&1 & B=$!
for _ in $(seq 1 40); do curl -s -m 1 -o /dev/null "localhost:$P/health" && break; sleep 0.25; done
ORCH_URL=http://localhost:$P ORCH_AUTH_TOKEN=k1 ORCH_HOST_ID=files-e2e ORCH_HOST_NAME=files-e2e ORCH_HOST_ROOTS="$T/folders" ORCH_HOST_CONFIG="$T/host/host.json" ORCH_CANARY=off node host/index.js > "$T/host.log" 2>&1 & H=$!
sleep 5
node .claude/skills/measure-a-real-window/files-e2e.mjs "http://localhost:$P" files-e2e "$T/folders"; rc=$?
kill $H; wait $H 2>/dev/null; kill $B; wait $B 2>/dev/null
if [ $rc -eq 0 ]; then rm -rf "$T"; else echo "logs in $T"; fi
exit $rc
