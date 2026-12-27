#!/bin/bash
# A guest seats a folder bound to its own board, on an owner's board (G1,
# 0.19.9), with real Claude Code on haiku. No service and no app: the guest
# goes through verify-ui-change/relay-hop.mjs, which stands in for both.
# Scratch boards, three hosts, scratch folders under TMPDIR; local-scope
# bindings are added with `claude mcp add` and removed on the way out. About
# half a minute, nothing on screen. 18 rows, exit 1 if one fails.
#
#   .claude/skills/walk-the-service/guest-seat.sh [first port]   # default 8991; uses port, +2, +4
#
# 2026-12-20, tree3 of 0.19.9 on a Mac, Claude Code 2.1.349: 18 of 18. The
# transcripts it leaves in ~/.claude/projects are not removed.
set -u
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"; FIRST="${1:-8991}"; . "$REPO/scripts/node-floor.sh" >/dev/null || exit 2
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+' | command grep -v -x -E 'ORCH_(ADDONS_LIST|OPEN_URL)'); do unset "$v"; done
export TMPDIR="$(getconf DARWIN_USER_TEMP_DIR)"
P=$FIRST; HP=$((FIRST+2)); Q=$((FIRST+4))
for p in $P $HP $Q; do curl -s -m 1 -o /dev/null "localhost:$p/health" && { echo "refusing: $p answers"; exit 2; }; done
ST="$TMPDIR/guest-seat-walk"; rm -rf "$ST"; mkdir -p "$ST"; ST="$(cd "$ST" && pwd -P)"
K=$(openssl rand -hex 16); S=$(openssl rand -hex 32); K2=$(openssl rand -hex 16)
for d in owner/solo owner/bound guest/solo guest/pal guest/odev; do mkdir -p "$ST/$d/.claude"; printf '%s\n' '{"model":"haiku","permissions":{"allow":["mcp__orchestratinator"]}}' > "$ST/$d/.claude/settings.json"; done
bind() { ( cd "$ST/$1" && claude mcp add -s local --transport http orchestratinator "http://127.0.0.1:$Q/mcp" -H "X-Channel: gteam" -H "X-Agent: $2" -H "X-Orchestratinator-Key: $K2" >/dev/null ) || exit 3; }
teardown() {
  for f in h-owner h-own h-guest hop; do [ -s "$ST/$f.pid" ] && kill -TERM "$(cat "$ST/$f.pid")" 2>/dev/null; done; sleep 5
  for f in board-o board-g; do [ -s "$ST/$f.pid" ] && kill "$(cat "$ST/$f.pid")" 2>/dev/null; done
  for d in owner/bound guest/solo guest/pal guest/odev owner/solo; do ( cd "$ST/$d" && claude mcp remove -s local orchestratinator >/dev/null 2>&1 ); done
}
trap teardown EXIT
bind guest/solo solo; bind guest/pal pal; bind guest/odev odev; bind owner/bound bound
( cd "$REPO" && PORT=$P DB_PATH="$ST/o.db" ORCH_AUTH_TOKEN=$K ORCH_RELAY_SECRET=$S exec node src/server.js > "$ST/board-o.log" 2>&1 ) & echo $! > "$ST/board-o.pid"
( cd "$REPO" && PORT=$Q DB_PATH="$ST/g.db" ORCH_AUTH_TOKEN=$K2 exec node src/server.js > "$ST/board-g.log" 2>&1 ) & echo $! > "$ST/board-g.pid"
for p in $P $Q; do for _ in $(seq 1 40); do curl -s -m 1 -o /dev/null "localhost:$p/health" && break; sleep 0.25; done; done
BID=$(curl -s "localhost:$P/api/floor" | node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>console.log((JSON.parse(s).buildings??[]).map(x=>x.id).join(",")))')
HOP_ROLE=guest HOP_OP=op_guest HOP_BUILDINGS="$BID" node "$REPO/.claude/skills/verify-ui-change/relay-hop.mjs" $HP "http://127.0.0.1:$P" "$K" "$S" Guesty > "$ST/hop.log" 2>&1 & echo $! > "$ST/hop.pid"
host() { # tag url key id roots cfgdir
  mkdir -p "$ST/$6"
  ( cd "$REPO" && ORCH_URL=$2 ORCH_AUTH_TOKEN=$3 ORCH_HOST_ID=$4 ORCH_HOST_NAME="$4" ORCH_HOST_ROOTS="$ST/$5" ORCH_HOST_CONFIG="$ST/$6/host.json" ORCH_CANARY=off exec node host/index.js > "$ST/$1.log" 2>&1 ) & echo $! > "$ST/$1.pid"
}
host h-owner "http://127.0.0.1:$P" "$K" walk-owner owner cfg-owner
host h-own "http://127.0.0.1:$Q" "$K2" walk-guest-own guest cfg-own
host h-guest "http://127.0.0.1:$HP" "$K" 'op_guest~walk' guest cfg-guest
WALK_REPO="$REPO" WALK_KEY="$K" node "$(dirname "$0")/guest-seat.mjs" "http://127.0.0.1:$P" "http://127.0.0.1:$Q" "http://127.0.0.1:$HP" "$ST" 2>&1
rc=$?
echo "-- seat lines in the guest's host log"; command grep -E 'new desk|seat|refus|error' "$ST/h-guest.log" | cut -c1-200 | head -15
echo "-- logs in $ST"; exit $rc
