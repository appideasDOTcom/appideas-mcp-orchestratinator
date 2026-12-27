#!/bin/bash
# What the floor files when a desk's REAL Claude Code ends, three ways, on a
# scratch board and a dev host of its own (SKILL.md, item 6). About two
# minutes and a handful of haiku turns; nothing on screen; tears down after.
#
#   .claude/skills/measure-a-real-window/desk-exit-probe.sh [port]     # default 8991
#   ONLY=midkill …desk-exit-probe.sh [port]                            # a kill mid-turn alone
#
# Rows: a real `claude -p` sent SIGTERM exits with code 143 (raw, no host);
# then on the floor: SIGTERM files nothing, SIGKILL files one quiet host
# line (agent_exited), the host's own stop (an app quit) files nothing, and
# each time the next message starts it again. Exit 0 = every row green.
#
# Two things the first hand-built run met (task 430): a board started with
# ORCH_AUTH_MODE=off seats nothing (the host refuses to bind with "no shared
# secret"), so the board and host share a key here; and the take must name
# the folder's real path (/private/var/…, not /var/…).
set -u
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
HERE="$REPO/.claude/skills/measure-a-real-window"
. "$REPO/scripts/node-floor.sh" >/dev/null || exit 2
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+' | command grep -v -x -E 'ORCH_(ADDONS_LIST|OPEN_URL)'); do unset "$v"; done
export TMPDIR="${TMPDIR:-$(getconf DARWIN_USER_TEMP_DIR 2>/dev/null || echo /tmp)}"
PORT="${1:-8991}"
case "$PORT" in 8787|6724) echo "refusing: $PORT is a live board"; exit 2;; esac
curl -s -m 1 -o /dev/null "localhost:$PORT/health" && { echo "refusing: something answers on $PORT"; exit 2; }

ST="$TMPDIR/desk-exit-probe"; rm -rf "$ST"; mkdir -p "$ST/folders/alpha/.claude"; ST="$(cd "$ST" && pwd -P)"
DIR="$ST/folders/alpha"; B="http://127.0.0.1:$PORT"; H=desk-exit-probe; LOG="$ST/host.log"
printf '{"model":"haiku"}\n' > "$DIR/.claude/settings.json"   # project settings, so no /model touches the machine's default
K=$(openssl rand -hex 16)
FAIL=0

teardown() {
  [ -s "$ST/host.pid" ] && kill -TERM "$(cat "$ST/host.pid")" 2>/dev/null; sleep 3
  [ -s "$ST/board.pid" ] && kill "$(cat "$ST/board.pid")" 2>/dev/null
  ( cd "$DIR" && claude mcp remove -s local orchestratinator >/dev/null 2>&1 )
}
trap teardown EXIT
start_host() {
  # A scratch sign-in (CLAUDE_CONFIG_DIR) is the host's Claude home too, or it reads ~/.claude and relays no turn.
  ( cd "$REPO" && { [ -z "${CLAUDE_CONFIG_DIR:-}" ] || export ORCH_CLAUDE_HOME="$CLAUDE_CONFIG_DIR"; } && ORCH_AUTH_TOKEN=$K ORCH_URL=$B ORCH_HOST_ID=$H ORCH_HOST_NAME=$H ORCH_HOST_ROOTS="$ST/folders" \
      ORCH_HOST_CONFIG="$ST/host.json" ORCH_CANARY=off ORCH_TMUX=/nonexistent/tmux exec node host/index.js ) >> "$LOG" 2>&1 < /dev/null &
  echo $! > "$ST/host.pid"
}
drive() { node "$HERE/desk-exit-probe.mjs" "$B" "$H" "$DIR" "$LOG" "$@" || FAIL=1; }

echo "desk-exit-probe: $(claude --version), board :$PORT, folder $DIR"
echo "raw: a real claude -p sent SIGTERM"
RAW=$(cd "$DIR" && node -e "
const c = require('node:child_process').spawn(process.env.SHELL || '/bin/sh', ['-c', 'exec \"\$0\" \"\$@\"', 'claude', '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--permission-prompt-tool', 'stdio', '--replay-user-messages'], { stdio: ['pipe', 'ignore', 'ignore'] });
c.on('exit', (code, signal) => { console.log(code + ' ' + signal); process.exit(0); });
setTimeout(() => c.kill('SIGTERM'), 3000);")
[ "$RAW" = "143 null" ] && echo "  ✓ exits with code 143, no signal (the half of ENDED_ON_PURPOSE the suites' stand-in never reaches)" \
  || { echo "  ✗ exit was '$RAW', not '143 null': read host/desk.js's onPurpose before trusting the rows below"; FAIL=1; }

( cd "$REPO" && PORT=$PORT DB_PATH="$ST/board.db" ORCH_AUTH_TOKEN=$K exec node src/server.js ) >> "$ST/board.log" 2>&1 < /dev/null &
echo $! > "$ST/board.pid"
for _ in $(seq 1 40); do curl -s -m 1 -o /dev/null "localhost:$PORT/health" && break; sleep 0.25; done
start_host; sleep 4

echo "take"; drive take
# ONLY=midkill: the take, then a SIGKILL in the middle of a turn, alone.
if [ "${ONLY:-}" = midkill ]; then
  echo "SIGKILL mid-turn"; drive midkill
  [ $FAIL = 0 ] && echo "desk-exit-probe: every row green" || echo "desk-exit-probe: RED (logs in $ST)"
  exit $FAIL
fi
echo "SIGTERM"; drive term
echo "SIGKILL"; drive kill
echo "the host's own stop, then a restart"
M=$(node "$HERE/desk-exit-probe.mjs" "$B" "$H" "$DIR" "$LOG" mark)
kill -TERM "$(cat "$ST/host.pid")"; for _ in $(seq 1 40); do kill -0 "$(cat "$ST/host.pid")" 2>/dev/null || break; sleep 0.5; done
start_host; sleep 6
drive show "$M"; drive talk PROBE-AFTER-QUIT

[ $FAIL = 0 ] && echo "desk-exit-probe: every row green" || echo "desk-exit-probe: RED (logs in $ST)"
exit $FAIL
