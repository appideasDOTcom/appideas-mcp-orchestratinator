#!/bin/bash
# Select desks' Model… then New session on a REAL Claude Code (0.17.15;
# SKILL.md, item 16). Two `claude -p` desks on haiku, a scratch board and a
# dev host of their own, run from a COPY of this tree whose saveDefaults
# writes a scratch file: Model… sends /model and /effort, which the host
# saves as the machine's default (host/claude.js saveDefaults), and that
# must never reach ~/.claude/settings.json. About two minutes, nothing on
# screen; tears down after.
#
#   .claude/skills/measure-a-real-window/bulk-session-probe.sh [port]     # default 8996
#
# Why a real host and not the Agent alone: BREAK 1 (set_model's echo read as
# a message taken) did not show when the Agent was driven directly, with or
# without --model, fresh, after a turn or resumed. Only the host's own order
# (a turn, its result, then set_model) showed it.
set -u
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
HERE="$REPO/.claude/skills/measure-a-real-window"
. "$REPO/scripts/node-floor.sh" >/dev/null || exit 2
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+' | command grep -v -x -E 'ORCH_(ADDONS_LIST|OPEN_URL)'); do unset "$v"; done
export TMPDIR="${TMPDIR:-$(getconf DARWIN_USER_TEMP_DIR 2>/dev/null || echo /tmp)}"
PORT="${1:-8996}"
case "$PORT" in 8787|6724) echo "refusing: $PORT is a live board"; exit 2;; esac
curl -s -m 1 -o /dev/null "localhost:$PORT/health" && { echo "refusing: something answers on $PORT"; exit 2; }

ST="$TMPDIR/bulk-session-probe"; rm -rf "$ST"; mkdir -p "$ST/folders"; ST="$(cd "$ST" && pwd -P)"
B="http://127.0.0.1:$PORT"; H=bulk-session-probe
K=$(openssl rand -hex 16)
SETTINGS="$HOME/.claude/settings.json"
BEFORE=$( [ -f "$SETTINGS" ] && shasum -a 256 "$SETTINGS" | cut -d' ' -f1 || echo none )

# The copy: this tree without node_modules (linked), saveDefaults pointed at
# $ST/defaults.json. Refuses if the line it rewrites has moved.
CP="$ST/repo"
rsync -a --exclude node_modules --exclude .git --exclude data "$REPO/" "$CP/" && ln -s "$REPO/node_modules" "$CP/node_modules" && mkdir -p "$CP/data"
OLD="file = join(CLAUDE_HOME, 'settings.json')) {"
command grep -c -F "$OLD" "$CP/host/claude.js" | command grep -qx 1 || { echo "refusing: saveDefaults' default file is not where this script expects (host/claude.js)"; exit 2; }
OLD="$OLD" NEW="file = '$ST/defaults.json') {" node -e 'const fs=require("fs");const p=process.argv[1];fs.writeFileSync(p,fs.readFileSync(p,"utf8").replace(process.env.OLD,process.env.NEW))' "$CP/host/claude.js"

teardown() {
  [ -s "$ST/host.pid" ] && kill -TERM "$(cat "$ST/host.pid")" 2>/dev/null; sleep 3
  [ -s "$ST/board.pid" ] && kill "$(cat "$ST/board.pid")" 2>/dev/null
  for d in "$ST"/folders/*/; do ( cd "$d" && claude mcp remove -s local orchestratinator >/dev/null 2>&1 ); done
  AFTER=$( [ -f "$SETTINGS" ] && shasum -a 256 "$SETTINGS" | cut -d' ' -f1 || echo none )
  echo "-- ~/.claude/settings.json sha256 before $BEFORE, after $AFTER: $( [ "$BEFORE" = "$AFTER" ] && echo unchanged || echo CHANGED )"
  echo "-- what the host saved as the default instead: $(cat "$ST/defaults.json" 2>/dev/null || echo nothing)"
  echo "-- logs in $ST (board.log, host.log, probe.out)"
}
trap teardown EXIT

( cd "$CP" && PORT=$PORT DB_PATH="$ST/board.db" ORCH_AUTH_TOKEN=$K \
    exec node src/server.js > "$ST/board.log" 2>&1 ) & echo $! > "$ST/board.pid"
for _ in $(seq 1 40); do curl -s -m 1 -o /dev/null "$B/health" && break; sleep 0.25; done
( cd "$CP" && ORCH_URL=$B ORCH_AUTH_TOKEN=$K ORCH_HOST_ID=$H ORCH_HOST_NAME=$H ORCH_HOST_ROOTS="$ST/folders" \
    ORCH_HOST_CONFIG="$ST/host.json" ORCH_CANARY=off ORCH_TMUX=/nonexistent/tmux \
    exec node host/index.js > "$ST/host.log" 2>&1 ) & echo $! > "$ST/host.pid"
sleep 4
node "$HERE/bulk-session-probe.mjs" "$B" "$H" "$ST/folders" "$ST/host.log" | tee "$ST/probe.out"
