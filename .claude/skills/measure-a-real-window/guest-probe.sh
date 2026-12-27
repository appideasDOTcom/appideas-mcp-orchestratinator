#!/bin/bash
# A guest acting on the owner's REAL Claude Code desk (0.17.4, task 446 items
# 2 and 3): a scratch board with a relay secret, this tree's host, one
# `claude -p` desk on haiku, and relay-hop.mjs twice (the owner, and a guest
# whose card opens the default building). About 2 minutes, nothing on screen.
#
#   .claude/skills/measure-a-real-window/guest-probe.sh [port]   # default 8990; uses port, +1, +2
#
# Prints, in order: the guest's /api/floor under six spellings of the path
# (no `guests` key in any), the owner's people list, the guest's bell on the
# owner's idle desk with mail (delivered once, a nudge-all right after sends
# nothing), every own-operator route the guest is refused (desk_not_yours),
# and the cut: a revoke and a disconnect (paused) leave the owner's list at
# once. 2026-12-03 reading at 5c509b5: all as said; the agent read
# "From Guesty:\n\nnudge" as mail it expected from Guesty, and polled anyway.
# Read it against guest-probe.mjs; there is no verdict.
set -u
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"; PORT="${1:-8990}"; HOPO=$((PORT+1)); HOPG=$((PORT+2))
. "$REPO/scripts/node-floor.sh" >/dev/null || exit 2
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+' | command grep -v -x -E 'ORCH_(ADDONS_LIST|OPEN_URL)'); do unset "$v"; done
export TMPDIR="$(getconf DARWIN_USER_TEMP_DIR)"
for p in $PORT $HOPO $HOPG; do curl -s -m 1 -o /dev/null "localhost:$p/health" && { echo "refusing: $p answers"; exit 2; }; done
ST="$TMPDIR/guest-probe"; rm -rf "$ST"; mkdir -p "$ST/folders/alpha/.claude"; ST="$(cd "$ST" && pwd -P)"
DIR="$ST/folders/alpha"; B="http://127.0.0.1:$PORT"; H=guest-probe-host
printf '%s\n' '{"model":"haiku","permissions":{"allow":["mcp__orchestratinator"]}}' > "$DIR/.claude/settings.json"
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
node "$(dirname "$0")/guest-probe.mjs" "$REPO" "$B" "http://owner.localhost:$HOPO" "http://guest.localhost:$HOPG" "$H" "$DIR" "$ST/state.json" | tee "$ST/probe.out"
echo "-- logs in $ST"
