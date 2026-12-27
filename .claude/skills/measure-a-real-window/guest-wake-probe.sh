#!/bin/bash
# Does a guest's nudge, or plain message, start the owner's agent when its
# Claude Code is not running? (0.17.4 C6; costmo ruled yes, "Guest's message
# wakes it (as today)".) The same rig as guest-probe.sh; the desk's own
# process is ended by its roster pid between the two halves. About 1 minute.
#
#   .claude/skills/measure-a-real-window/guest-wake-probe.sh [port]   # default 8993; uses port, +1, +2
#
# 2026-12-03 reading at 37e49a6: bell → started:true, Claude Code up in 1.1 s;
# chat → up in 0.5 s, replied HELLO-GUEST.
#
# The desk's pid is found from Claude Code's roster (~/.claude/sessions/*.json,
# `cwd` = the scratch folder), NEVER by grepping `ps` for stream-json: the
# command line carries no folder, and that grep matched the operator's own
# app desks. A scratch host's `hosted.window` is the folder's name, not
# `proc:<pid>`, so it cannot be read there either.
set -u
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"; PORT="${1:-8993}"; HOPO=$((PORT+1)); HOPG=$((PORT+2))
. "$REPO/scripts/node-floor.sh" >/dev/null || exit 2
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+' | command grep -v -x -E 'ORCH_(ADDONS_LIST|OPEN_URL)'); do unset "$v"; done
export TMPDIR="$(getconf DARWIN_USER_TEMP_DIR)"
for p in $PORT $HOPO $HOPG; do curl -s -m 1 -o /dev/null "localhost:$p/health" && { echo "refusing: $p answers"; exit 2; }; done
ST="$TMPDIR/guest-wake-probe"; rm -rf "$ST"; mkdir -p "$ST/folders/wakeprobe/.claude"; ST="$(cd "$ST" && pwd -P)"
DIR="$ST/folders/wakeprobe"; B="http://127.0.0.1:$PORT"; H=guest-wake-host
printf '%s\n' '{"model":"haiku","permissions":{"allow":["mcp__orchestratinator"]}}' > "$DIR/.claude/settings.json"
K=$(openssl rand -hex 16); S=$(openssl rand -hex 32)
printf '{"port":%s,"key":"%s"}\n' "$PORT" "$K" > "$ST/state.json"
cat > "$ST/host.sh" <<EOF
#!/bin/bash
[ -s "$ST/host.pid" ] && kill -TERM "\$(cat "$ST/host.pid")" 2>/dev/null
while [ -s "$ST/host.pid" ] && kill -0 "\$(cat "$ST/host.pid")" 2>/dev/null; do sleep 0.5; done
cd "$REPO" && ORCH_URL=$B ORCH_AUTH_TOKEN=$K ORCH_HOST_ID=$H ORCH_HOST_NAME=$H ORCH_HOST_ROOTS="$ST/folders" ORCH_HOST_CONFIG="$ST/host.json" ORCH_CANARY=off ORCH_TMUX=/nonexistent/tmux nohup node host/index.js >> "$ST/host.log" 2>&1 &
echo \$! > "$ST/host.pid"
EOF
chmod +x "$ST/host.sh"
teardown() { for f in host hopo hopg; do [ -s "$ST/$f.pid" ] && kill -TERM "$(cat "$ST/$f.pid")" 2>/dev/null; done; sleep 3; [ -s "$ST/board.pid" ] && kill "$(cat "$ST/board.pid")" 2>/dev/null; ( cd "$DIR" && claude mcp remove -s local orchestratinator >/dev/null 2>&1 ); }
trap teardown EXIT
( cd "$REPO" && PORT=$PORT DB_PATH="$ST/board.db" ORCH_AUTH_TOKEN=$K ORCH_RELAY_SECRET=$S exec node src/server.js > "$ST/board.log" 2>&1 ) & echo $! > "$ST/board.pid"
for _ in $(seq 1 40); do curl -s -m 1 -o /dev/null "$B/health" && break; sleep 0.25; done
BID=$(curl -s "$B/api/floor" | node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{console.log((JSON.parse(s).buildings??[]).map(x=>x.id).join(","))})')
HOP="$REPO/.claude/skills/verify-ui-change/relay-hop.mjs"
node "$HOP" $HOPO "$B" "$K" "$S" "Owner" > "$ST/hopo.log" 2>&1 & echo $! > "$ST/hopo.pid"
HOP_ROLE=guest HOP_OP=op_guest HOP_BUILDINGS="$BID" node "$HOP" $HOPG "$B" "$K" "$S" "Guesty" > "$ST/hopg.log" 2>&1 & echo $! > "$ST/hopg.pid"
"$ST/host.sh"; sleep 4
node "$(dirname "$0")/guest-wake-probe.mjs" "$REPO" "$B" "http://owner.localhost:$HOPO" "http://guest.localhost:$HOPG" "$H" "$DIR" "$ST/state.json" "$ST/host.sh" | tee "$ST/probe.out"
echo "-- logs in $ST"
