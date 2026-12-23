#!/bin/bash
# History and Sessions walked in Chrome on a scratch board with the real host
# (walk-history.mjs says what). About a minute; ports PORT and the next, CDP.
#
#   PORT=8981 CDP=9381 .claude/skills/verify-ui-change/walk-history.sh
#
# Run it in a copy without the change too: a walk green on both proves nothing.
set -u
cd "$(dirname "$0")/../../.." || exit 2
. scripts/node-floor.sh || exit 2
[ "$(uname)" = Darwin ] && export TMPDIR="$(getconf DARWIN_USER_TEMP_DIR)"
PORT="${PORT:-8981}"; F="$(mktemp -d "${TMPDIR:-/tmp}/walk-history.XXXXXX")"
export MOBILE_SCRATCH_DIR="$F/board" ORCH_CDP_PORT="${CDP:-9381}"
curl -s -m 1 -o /dev/null "localhost:$ORCH_CDP_PORT/json/version"; [ $? -ne 7 ] && { echo "refusing: CDP $ORCH_CDP_PORT is taken"; exit 2; }
B=.claude/skills/mobile-scratch-board/board.mjs
node $B up --port "$PORT" > "$F/up.log" 2>&1 || { tail -5 "$F/up.log"; exit 2; }
node --experimental-websocket .claude/skills/verify-ui-change/walk-history.mjs "$F/board" "$F/shots"; rc=$?
node $B down --port "$PORT"; rm -rf "$F/board/home/.claude/projects"
echo "-- exit $rc · shots and logs in $F"; exit $rc
