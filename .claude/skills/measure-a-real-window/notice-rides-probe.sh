#!/bin/bash
# A board note riding in front of a message (OR-222): what real Claude Code files.
# Three REAL Claude Code desks on a scratch board and a dev host of its own,
# nothing on screen; tears down after.
#
#
#   .claude/skills/measure-a-real-window/notice-rides-probe.sh [port]     # default 8994
#
# Prints its RESULT lines; no verdict. PROBE_MODEL=sonnet picks the model in
# the folders' own settings; PROBE_ROUNDS the rounds. About 4 minutes a round pair.
set -u
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
HERE="$REPO/.claude/skills/measure-a-real-window"
. "$REPO/scripts/node-floor.sh" >/dev/null || exit 2
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+' | command grep -v -x -E 'ORCH_(ADDONS_LIST|OPEN_URL)'); do unset "$v"; done
export TMPDIR="${TMPDIR:-$(getconf DARWIN_USER_TEMP_DIR 2>/dev/null || echo /tmp)}"
PORT="${1:-8994}"
case "$PORT" in 8787|6724) echo "refusing: $PORT is a live board"; exit 2;; esac
curl -s -m 1 -o /dev/null "localhost:$PORT/health" && { echo "refusing: something answers on $PORT"; exit 2; }

ST="$TMPDIR/notice-rides-probe"; rm -rf "$ST"; mkdir -p "$ST/folders"; ST="$(cd "$ST" && pwd -P)"
B="http://127.0.0.1:$PORT"; H=notice-rides-probe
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
    ORCH_HOST_CONFIG="$ST/host.json" ORCH_HOST_UPLOADS="$ST/host-uploads" ORCH_CANARY=off ORCH_TMUX=/nonexistent/tmux \
    exec node host/index.js > "$ST/host.log" 2>&1 ) & echo $! > "$ST/host.pid"
sleep 4
node "$HERE/notice-rides-probe.mjs" "$B" "$H" "$ST/folders" "$ST/board.db" | tee "$ST/probe.out"
echo "-- logs in $ST (board.log, host.log, probe.out)"
