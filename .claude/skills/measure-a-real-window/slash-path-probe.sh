#!/bin/bash
# A message that begins with "/" and is not a command, on a REAL Claude Code
# desk (OR-227), on a scratch board and a dev host of its own. About two minutes,
# five haiku turns, nothing on screen; tears down after (board, host, and the
# scratch folder's local-scope binding through the desk's Leave).
#
#   .claude/skills/measure-a-real-window/slash-path-probe.sh [port]     # default 8992
#
# Prints slash-path-probe.mjs's RESULT lines and the working spell's turns in
# order. Read them against the header of slash-path-probe.mjs; there is no
# verdict. The folder's project settings pick haiku and allow `sleep` and the
# board's tools, so no /model touches the machine's default and nothing
# asks; the desk otherwise runs in the host's default mode (auto).
set -u
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
HERE="$REPO/.claude/skills/measure-a-real-window"
. "$REPO/scripts/node-floor.sh" >/dev/null || exit 2
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+' | command grep -v -x -E 'ORCH_(ADDONS_LIST|OPEN_URL)'); do unset "$v"; done
export TMPDIR="${TMPDIR:-$(getconf DARWIN_USER_TEMP_DIR 2>/dev/null || echo /tmp)}"
PORT="${1:-8992}"
case "$PORT" in 8787|6724) echo "refusing: $PORT is a live board"; exit 2;; esac
curl -s -m 1 -o /dev/null "localhost:$PORT/health" && { echo "refusing: something answers on $PORT"; exit 2; }

ST="$TMPDIR/slash-path-probe"; rm -rf "$ST"; mkdir -p "$ST/folders/alpha/.claude"; ST="$(cd "$ST" && pwd -P)"
DIR="$ST/folders/alpha"; B="http://127.0.0.1:$PORT"; H=slash-path-probe
printf '%s\n' '{"model":"haiku","permissions":{"allow":["Bash(sleep:*)","mcp__orchestratinator"]}}' > "$DIR/.claude/settings.json"
K=$(openssl rand -hex 16)
printf '{"port":%s,"key":"%s"}\n' "$PORT" "$K" > "$ST/state.json"

teardown() {
  [ -s "$ST/host.pid" ] && kill -TERM "$(cat "$ST/host.pid")" 2>/dev/null; sleep 3
  [ -s "$ST/board.pid" ] && kill "$(cat "$ST/board.pid")" 2>/dev/null
  ( cd "$DIR" && claude mcp remove -s local orchestratinator >/dev/null 2>&1 )
}
trap teardown EXIT

( cd "$REPO" && PORT=$PORT DB_PATH="$ST/board.db" ORCH_AUTH_TOKEN=$K ORCH_WAKE_SPACING_MS=0 \
    exec node src/server.js > "$ST/board.log" 2>&1 ) & echo $! > "$ST/board.pid"
for _ in $(seq 1 40); do curl -s -m 1 -o /dev/null "$B/health" && break; sleep 0.25; done
( cd "$REPO" && ORCH_URL=$B ORCH_AUTH_TOKEN=$K ORCH_HOST_ID=$H ORCH_HOST_NAME=$H ORCH_HOST_ROOTS="$ST/folders" \
    ORCH_HOST_CONFIG="$ST/host.json" ORCH_CANARY=off ORCH_TMUX=/nonexistent/tmux \
    exec node host/index.js > "$ST/host.log" 2>&1 ) & echo $! > "$ST/host.pid"
sleep 4
# The page routes need no key on loopback; the MCP calls (mail) carry it.
node "$HERE/slash-path-probe.mjs" "$B" "$H" "$DIR" "$ST/state.json" | tee "$ST/probe.out"
echo "-- logs in $ST (board.log, host.log, probe.out)"
