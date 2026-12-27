#!/bin/bash
# 0.17.5 item 4 on a REAL Claude Code (QA task 453 step 3a-c): a guest answers
# a QUESTION on the owner's agent; a guest is refused a PERMISSION through
# /api/floor/answer and /api/floor/permission; owner and guest answer one
# question at once (one wins, the other 409 answered with by). Scratch board
# with a relay secret, this tree's host, one `claude -p` desk on haiku whose
# folder makes Bash always ask, and relay-hop.mjs twice. About 3 minutes.
#
#   .claude/skills/measure-a-real-window/answer-probe.sh [port]   # default 8993; uses port, +1, +2
#
# Prints ✓/✗ rows and a FAILS count; logs stay in $TMPDIR/answer-probe.
set -u
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"; PORT="${1:-8993}"; HOPO=$((PORT+1)); HOPG=$((PORT+2))
. "$REPO/scripts/node-floor.sh" >/dev/null || exit 2
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+' | command grep -v -x -E 'ORCH_(ADDONS_LIST|OPEN_URL)'); do unset "$v"; done
export TMPDIR="$(getconf DARWIN_USER_TEMP_DIR)"
for p in $PORT $HOPO $HOPG; do curl -s -m 1 -o /dev/null "localhost:$p/health" && { echo "refusing: $p answers"; exit 2; }; done
ST="$TMPDIR/answer-probe"; rm -rf "$ST"; mkdir -p "$ST/folders/alpha/.claude"; ST="$(cd "$ST" && pwd -P)"
DIR="$ST/folders/alpha"; B="http://127.0.0.1:$PORT"; H=answer-probe-host
printf '%s\n' '{"model":"haiku","permissions":{"defaultMode":"default","allow":["mcp__orchestratinator"],"ask":["Bash"]}}' > "$DIR/.claude/settings.json"
K=$(openssl rand -hex 16); S=$(openssl rand -hex 32)
printf '{"port":%s,"key":"%s"}\n' "$PORT" "$K" > "$ST/state.json"
teardown() { for f in host hopo hopg; do [ -s "$ST/$f.pid" ] && kill -TERM "$(cat "$ST/$f.pid")" 2>/dev/null; done; sleep 3; [ -s "$ST/board.pid" ] && kill "$(cat "$ST/board.pid")" 2>/dev/null; ( cd "$DIR" && claude mcp remove -s local orchestratinator >/dev/null 2>&1 ); }
trap teardown EXIT
( cd "$REPO" && PORT=$PORT DB_PATH="$ST/board.db" ORCH_AUTH_TOKEN=$K ORCH_RELAY_SECRET=$S exec node src/server.js > "$ST/board.log" 2>&1 ) & echo $! > "$ST/board.pid"
for _ in $(seq 1 40); do curl -s -m 1 -o /dev/null "$B/health" && break; sleep 0.25; done
BID=$(curl -s "$B/api/floor" | node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{const b=JSON.parse(s).buildings??[];console.log(b.map(x=>x.id).join(","))})')
echo "buildings: $BID"
HOP="$REPO/.claude/skills/verify-ui-change/relay-hop.mjs"
node "$HOP" $HOPO "$B" "$K" "$S" "Owner" > "$ST/hopo.log" 2>&1 & echo $! > "$ST/hopo.pid"
HOP_ROLE=guest HOP_OP=op_guest HOP_BUILDINGS="$BID" node "$HOP" $HOPG "$B" "$K" "$S" "Guesty" > "$ST/hopg.log" 2>&1 & echo $! > "$ST/hopg.pid"
( cd "$REPO" && ORCH_URL=$B ORCH_AUTH_TOKEN=$K ORCH_HOST_ID=$H ORCH_HOST_NAME=$H ORCH_HOST_ROOTS="$ST/folders" ORCH_HOST_CONFIG="$ST/host.json" ORCH_CANARY=off ORCH_TMUX=/nonexistent/tmux exec node host/index.js > "$ST/host.log" 2>&1 ) & echo $! > "$ST/host.pid"
sleep 4
node "$(dirname "$0")/answer-probe.mjs" "$REPO" "$B" "http://owner.localhost:$HOPO" "http://guest.localhost:$HOPG" "$H" "$DIR" "$ST/state.json" | tee "$ST/probe.out"
echo "-- logs in $ST"
