#!/bin/bash
# 0.17.8's push summary (contract board.push) on a REAL Claude Code (QA task
# 466 item 3): what GET /api/push/summary says for a permission, a question,
# mail on an idle desk, each answered, a permission answered before the
# service's next look, and a desk that ends while asking; and that no body
# carries an agent's or a person's words. Scratch board, this tree's host,
# one `claude -p` desk on haiku whose folder makes Bash always ask. No relay
# hop: the service reads the summary as the owner, which a local request is.
# About 4 minutes.
#
#   .claude/skills/measure-a-real-window/push-probe.sh [port]   # default 8996; uses port only
#
# Prints ✓/✗ rows and a FAILS count; logs stay in $TMPDIR/push-probe.
set -u
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"; PORT="${1:-8996}"
. "$REPO/scripts/node-floor.sh" >/dev/null || exit 2
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+' | command grep -v -x -E 'ORCH_(ADDONS_LIST|OPEN_URL)'); do unset "$v"; done
export TMPDIR="$(getconf DARWIN_USER_TEMP_DIR)"
for p in $PORT; do curl -s -m 1 -o /dev/null "localhost:$p/health" && { echo "refusing: $p answers"; exit 2; }; done
ST="$TMPDIR/push-probe"; rm -rf "$ST"; mkdir -p "$ST/folders/alpha/.claude"; ST="$(cd "$ST" && pwd -P)"
DIR="$ST/folders/alpha"; B="http://127.0.0.1:$PORT"; H=push-probe-host
printf '%s\n' '{"model":"haiku","permissions":{"defaultMode":"default","allow":["mcp__orchestratinator"],"ask":["Bash"]}}' > "$DIR/.claude/settings.json"
K=$(openssl rand -hex 16);
printf '{"port":%s,"key":"%s"}\n' "$PORT" "$K" > "$ST/state.json"
teardown() { for f in host; do [ -s "$ST/$f.pid" ] && kill -TERM "$(cat "$ST/$f.pid")" 2>/dev/null; done; sleep 3; [ -s "$ST/board.pid" ] && kill "$(cat "$ST/board.pid")" 2>/dev/null; ( cd "$DIR" && claude mcp remove -s local orchestratinator >/dev/null 2>&1 ); }
trap teardown EXIT
( cd "$REPO" && PORT=$PORT DB_PATH="$ST/board.db" ORCH_AUTH_TOKEN=$K exec node src/server.js > "$ST/board.log" 2>&1 ) & echo $! > "$ST/board.pid"
for _ in $(seq 1 40); do curl -s -m 1 -o /dev/null "$B/health" && break; sleep 0.25; done
( cd "$REPO" && ORCH_URL=$B ORCH_AUTH_TOKEN=$K ORCH_HOST_ID=$H ORCH_HOST_NAME=$H ORCH_HOST_ROOTS="$ST/folders" ORCH_HOST_CONFIG="$ST/host.json" ORCH_CANARY=off ORCH_TMUX=/nonexistent/tmux exec node host/index.js > "$ST/host.log" 2>&1 ) & echo $! > "$ST/host.pid"
sleep 4
node "$(dirname "$0")/push-probe.mjs" "$REPO" "$B" "$H" "$DIR" "$ST/state.json" | tee "$ST/probe.out"
echo "-- logs in $ST"
