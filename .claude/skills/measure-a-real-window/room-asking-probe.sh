#!/bin/bash
# Issue #74 on a REAL Claude Code: a meeting-room message to a desk that is
# asking, on a scratch board and a dev host of its own (SKILL.md, item 8).
# About a minute of haiku turns, nothing on screen; tears down after (board,
# host, and both folders' bindings through each desk's Leave).
#
#   .claude/skills/measure-a-real-window/room-asking-probe.sh [port]     # default 8988
#
# Prints room-asking-probe.mjs's rows and PASS or FAIL. The folders' settings
# put Bash on ask in default mode, so the permission is real on any machine.
set -u
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
HERE="$REPO/.claude/skills/measure-a-real-window"
. "$REPO/scripts/node-floor.sh" >/dev/null || exit 2
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+' | command grep -v -x -E 'ORCH_(ADDONS_LIST|OPEN_URL)'); do unset "$v"; done
export TMPDIR="${TMPDIR:-$(getconf DARWIN_USER_TEMP_DIR 2>/dev/null || echo /tmp)}"
PORT="${1:-8988}"
case "$PORT" in 8787|6724) echo "refusing: $PORT is a live board"; exit 2;; esac
curl -s -m 1 -o /dev/null "localhost:$PORT/health" && { echo "refusing: something answers on $PORT"; exit 2; }

ST="$TMPDIR/room-asking-probe"; rm -rf "$ST"; mkdir -p "$ST/folders"; ST="$(cd "$ST" && pwd -P)"
B="http://127.0.0.1:$PORT"; H=room-asking-probe
K=$(openssl rand -hex 16)

teardown() {
  [ -s "$ST/host.pid" ] && kill -TERM "$(cat "$ST/host.pid")" 2>/dev/null; sleep 3
  [ -s "$ST/board.pid" ] && kill "$(cat "$ST/board.pid")" 2>/dev/null
  for d in "$ST"/folders/*/; do ( cd "$d" && claude mcp remove -s local orchestratinator >/dev/null 2>&1 ); done
}
trap teardown EXIT

( cd "$REPO" && PORT=$PORT DB_PATH="$ST/board.db" ORCH_AUTH_TOKEN=$K \
    exec node src/server.js > "$ST/board.log" 2>&1 ) & echo $! > "$ST/board.pid"
for _ in $(seq 1 40); do curl -s -m 1 -o /dev/null "$B/health" && break; sleep 0.25; done
( cd "$REPO" && ORCH_URL=$B ORCH_AUTH_TOKEN=$K ORCH_HOST_ID=$H ORCH_HOST_NAME=$H ORCH_HOST_ROOTS="$ST/folders" \
    ORCH_HOST_CONFIG="$ST/host.json" ORCH_CANARY=off ORCH_TMUX=/nonexistent/tmux \
    exec node host/index.js > "$ST/host.log" 2>&1 ) & echo $! > "$ST/host.pid"
sleep 4
node "$HERE/room-asking-probe.mjs" "$B" "$H" "$ST/folders" | tee "$ST/probe.out"
echo "-- logs in $ST (board.log, host.log, probe.out)"
