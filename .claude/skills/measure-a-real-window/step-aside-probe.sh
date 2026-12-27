#!/bin/bash
# A desk nobody has spoken to steps aside for a conversation begun in its
# folder after it, on a REAL Claude Code (0.18.6; SKILL.md, item 17). A
# scratch board and a dev host of its own; beside the desk, a script's
# `claude -p` (which must take nothing) and then a person's interactive
# Claude Code on a pty, silent first, and a silent second one left open as the
# first closes (0.19.9, P1). About three minutes of haiku turns; nothing on screen; tears down.
#
#   .claude/skills/measure-a-real-window/step-aside-probe.sh [port]     # default 8993
#
# Exit 0 = every row green.
set -u
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
HERE="$REPO/.claude/skills/measure-a-real-window"
. "$REPO/scripts/node-floor.sh" >/dev/null || exit 2
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+' | command grep -v -x -E 'ORCH_(ADDONS_LIST|OPEN_URL)'); do unset "$v"; done
export TMPDIR="${TMPDIR:-$(getconf DARWIN_USER_TEMP_DIR 2>/dev/null || echo /tmp)}"
PORT="${1:-8993}"
case "$PORT" in 8787|6724) echo "refusing: $PORT is a live board"; exit 2;; esac
curl -s -m 1 -o /dev/null "localhost:$PORT/health" && { echo "refusing: something answers on $PORT"; exit 2; }

ST="$TMPDIR/step-aside-probe"; rm -rf "${ST:?}"; mkdir -p "$ST/folders/strategist/.claude"; ST="$(cd "$ST" && pwd -P)"
DIR="$ST/folders/strategist"; B="http://127.0.0.1:$PORT"; H=step-aside-probe; LOG="$ST/host.log"
printf '{"model":"haiku"}\n' > "$DIR/.claude/settings.json"   # project settings, so no /model touches the machine's default
K=$(openssl rand -hex 16)

teardown() {
  [ -s "$ST/host.pid" ] && kill -TERM "$(cat "$ST/host.pid")" 2>/dev/null; sleep 3
  [ -s "$ST/board.pid" ] && kill "$(cat "$ST/board.pid")" 2>/dev/null
  ( cd "$DIR" && claude mcp remove -s local orchestratinator >/dev/null 2>&1 )
}
trap teardown EXIT

echo "step-aside-probe: $(claude --version), board :$PORT, folder $DIR"
( cd "$REPO" && PORT=$PORT DB_PATH="$ST/board.db" ORCH_AUTH_TOKEN=$K exec node src/server.js ) >> "$ST/board.log" 2>&1 < /dev/null &
echo $! > "$ST/board.pid"
for _ in $(seq 1 40); do curl -s -m 1 -o /dev/null "localhost:$PORT/health" && break; sleep 0.25; done
( cd "$REPO" && ORCH_AUTH_TOKEN=$K ORCH_URL=$B ORCH_HOST_ID=$H ORCH_HOST_NAME=$H ORCH_HOST_ROOTS="$ST/folders" \
    ORCH_HOST_CONFIG="$ST/host.json" ORCH_CANARY=off ORCH_TMUX=/nonexistent/tmux exec node host/index.js ) >> "$LOG" 2>&1 < /dev/null &
echo $! > "$ST/host.pid"; sleep 4

node "$HERE/step-aside-probe.mjs" "$B" "$H" "$DIR" "$LOG"; FAIL=$?
[ $FAIL = 0 ] && echo "step-aside-probe: every row green" || echo "step-aside-probe: RED (logs in $ST)"
exit $FAIL
