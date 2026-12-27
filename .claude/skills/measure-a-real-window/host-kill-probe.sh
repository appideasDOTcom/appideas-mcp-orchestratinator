#!/bin/bash
# What a SIGKILL of the host does to a desk's messages, on a real Claude Code
# (0.19.7, item 6). A scratch board, this tree's host, haiku turns, nothing on
# screen, about 4 minutes. Phases in the .mjs: K1 a long turn with a message
# queued behind it, the host killed and started again; K2 a first message to
# a stopped desk, the host killed as its Claude Code starts; K3 the next
# message. Each prints what the board, the transcript and ps say; read them.
# On 0.19.6's host: K1's answer and queued message never reach the floor and
# its note stands "queued"; K2 is in the transcript and not on the floor.
#   .claude/skills/measure-a-real-window/host-kill-probe.sh [port]   # default 8987
set -u
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"; PORT="${1:-8987}"
. "$REPO/scripts/node-floor.sh" >/dev/null || exit 2
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+' | command grep -v -x -E 'ORCH_(ADDONS_LIST|OPEN_URL)'); do unset "$v"; done
case "$PORT" in 8787|6724) echo "refusing: live board"; exit 2;; esac
curl -s -m 1 -o /dev/null "localhost:$PORT/health" && { echo "refusing: $PORT answers"; exit 2; }
ST="$(mktemp -d "$TMPDIR/host-kill-probe.XXXXXX")"; ST="$(cd "$ST" && pwd -P)"
DIR="$ST/folders/alpha"; mkdir -p "$DIR/.claude"
printf '%s\n' '{"model":"haiku","permissions":{"allow":["Bash(perl:*)","mcp__orchestratinator"]}}' > "$DIR/.claude/settings.json"
B="http://127.0.0.1:$PORT"; H=host-kill-probe; K=$(openssl rand -hex 16)
cat > "$ST/host.sh" <<EOS
cd "$REPO" && ORCH_URL="$B" ORCH_AUTH_TOKEN=$K ORCH_HOST_ID=$H ORCH_HOST_NAME=$H ORCH_HOST_ROOTS="$ST/folders" \
  ORCH_HOST_CONFIG="$ST/host.json" ORCH_CANARY=off ORCH_TMUX=/nonexistent/tmux exec node host/index.js >> "$ST/host.log" 2>&1
EOS
teardown() {
  [ -s "$ST/host.pid" ] && kill -TERM "$(cat "$ST/host.pid")" 2>/dev/null; sleep 4
  for p in $(cat "$ST/cc.pids" 2>/dev/null); do kill "$p" 2>/dev/null; done
  [ -s "$ST/board.pid" ] && kill "$(cat "$ST/board.pid")" 2>/dev/null
  ( cd "$DIR" && claude mcp remove -s local orchestratinator >/dev/null 2>&1 )
}
trap teardown EXIT
( cd "$REPO" && PORT=$PORT DB_PATH="$ST/board.db" ORCH_AUTH_TOKEN=$K ORCH_WAKE_SPACING_MS=0 exec node src/server.js > "$ST/board.log" 2>&1 ) & echo $! > "$ST/board.pid"
for _ in $(seq 1 40); do curl -s -m 1 -o /dev/null "$B/health" && break; sleep 0.25; done
( bash "$ST/host.sh" ) & echo $! > "$ST/host.pid"
sleep 4
echo "### $(cd "$REPO" && git rev-parse --short HEAD) · $(claude --version) · load $(uptime | sed 's/.*averages: //')"
node "$(dirname "$0")/host-kill-probe.mjs" "$B" "$H" "$DIR" "$ST" | tee "$ST/probe.out"
echo "-- logs in $ST"
