#!/bin/bash
# A desk's turn state on a REAL Claude Code (state-probe.mjs says the
# phases): L2's permission wait, a long turn with no tool across the host's
# registrations and a board restart, working outranking waiting, and a
# crash-looping second session. A scratch board of its own, this tree's
# host with a heartbeat of HB ms (10 s by default, so a registration lands
# inside a turn), a proxy between them that logs what the host says, and the
# crash-loop wrapper as the host's Claude Code. About 8 minutes of haiku
# turns, nothing on screen; torn down after, the restarted board included.
#
#   .claude/skills/measure-a-real-window/state-probe.sh [port]   # default 8985; the proxy is port+1
set -u
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
HERE="$REPO/.claude/skills/measure-a-real-window"
. "$REPO/scripts/node-floor.sh" >/dev/null || exit 2
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+' | command grep -v -x -E 'ORCH_(ADDONS_LIST|OPEN_URL)'); do unset "$v"; done
export TMPDIR="${TMPDIR:-$(getconf DARWIN_USER_TEMP_DIR 2>/dev/null || echo /tmp)}"
PORT="${1:-8985}"; PX=$((PORT + 1))
case "$PORT" in 8787|6724) echo "refusing: $PORT is a live board"; exit 2;; esac
for p in $PORT $PX; do curl -s -m 1 -o /dev/null "localhost:$p/health" && { echo "refusing: something answers on $p"; exit 2; }; done
REAL="$(command -v claude)" || { echo "no claude on PATH"; exit 2; }

ST="$(mktemp -d "$TMPDIR/state-probe.XXXXXX")"; ST="$(cd "$ST" && pwd -P)"
DIR="$ST/folders/alpha"; mkdir -p "$DIR/.claude"
# default mode, so L2's command asks; node allowed (it asks anyway, which
# is why the probe allows prompts itself from phase D on).
printf '%s\n' '{"model":"haiku","permissions":{"defaultMode":"default","allow":["Bash(node:*)","mcp__orchestratinator"]}}' > "$DIR/.claude/settings.json"
sed "s#@REAL_CLAUDE@#$REAL#" "$HERE/crashloop-claude.sh" > "$ST/claude"; chmod +x "$ST/claude"
B="http://127.0.0.1:$PORT"; H=state-probe; K=$(openssl rand -hex 16)

teardown() {
  [ -s "$ST/host.pid" ] && kill -TERM "$(cat "$ST/host.pid")" 2>/dev/null; sleep 4
  [ -s "$ST/proxy.pid" ] && kill "$(cat "$ST/proxy.pid")" 2>/dev/null
  [ -s "$ST/board.pid" ] && kill "$(cat "$ST/board.pid")" 2>/dev/null
  ( cd "$DIR" && claude mcp remove -s local orchestratinator >/dev/null 2>&1 )
}
trap teardown EXIT

( cd "$REPO" && PORT=$PORT DB_PATH="$ST/board.db" ORCH_AUTH_TOKEN=$K ORCH_WAKE_SPACING_MS=0 exec node src/server.js > "$ST/board.log" 2>&1 ) & echo $! > "$ST/board.pid"
node "$HERE/state-proxy.mjs" $PX "$B" "$ST/events.jsonl" > "$ST/proxy.log" 2>&1 & echo $! > "$ST/proxy.pid"
for _ in $(seq 1 40); do curl -s -m 1 -o /dev/null "$B/health" && break; sleep 0.25; done
( cd "$REPO" && ORCH_URL="http://127.0.0.1:$PX" ORCH_AUTH_TOKEN=$K ORCH_HOST_ID=$H ORCH_HOST_NAME=$H ORCH_HOST_ROOTS="$ST/folders" \
    ORCH_HOST_CONFIG="$ST/host.json" ORCH_CANARY=off ORCH_TMUX=/nonexistent/tmux ORCH_HOST_HEARTBEAT_MS="${HB:-10000}" \
    ORCH_HOST_CLAUDE="$ST/claude" exec node host/index.js > "$ST/host.log" 2>&1 ) & echo $! > "$ST/host.pid"
sleep 4
echo "### $(cd "$REPO" && git rev-parse --short HEAD) · $(claude --version) · load $(uptime | sed 's/.*averages: //')"
node "$HERE/state-probe.mjs" "$B" "$H" "$DIR" "$ST/events.jsonl" "$ST" "$REPO" "$PORT" "$K" | tee "$ST/probe.out"
echo "-- logs in $ST (board.log, host.log, events.jsonl, starts.log, probe.out)"
