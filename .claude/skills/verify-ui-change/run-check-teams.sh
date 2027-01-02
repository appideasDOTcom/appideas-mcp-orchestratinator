#!/bin/bash
# check-teams.mjs (the Teams view, 0.18.4) on a mobile scratch board of its
# own: this tree's server and host, the suites' stand-in Claude Code, six
# teams in the default building (seed-teams.mjs), mail for five agents (one
# in a meeting), and carol asking a permission. About three minutes.
#
#   PORT=8984 CDP=9384 run-check-teams.sh <dir> [shots-dir]
set -u
. "$(cd "$(dirname "$0")/../../.." && pwd)/scripts/node-floor.sh" || exit 2
. "$(dirname "$0")/own-pids.sh" || exit 2
C="$(cd "$1" && pwd)"; PORT="${PORT:-8984}"; CDP="${CDP:-9384}"
S="$(mktemp -d "${TMPDIR:-/tmp}/check-teams.XXXXXX")"; SHOTS="${2:-$S/shots}"; mkdir -p "$SHOTS"
taken() { curl -s -m 1 -o /dev/null "localhost:$1/$2"; [ $? -ne 7 ]; }
for p in "$PORT" "$((PORT + 1))"; do if taken "$p" health; then echo "refusing: PORT $p is taken"; exit 2; fi; done
if taken "$CDP" json/version; then echo "refusing: CDP $CDP is taken (another session's Chrome?)"; exit 2; fi
cd "$C" || exit 2
echo "### $C · teams.js $(shasum -a 256 src/ui/teams.js | cut -c1-8) · floor.js $(shasum -a 256 src/ui/floor.js | cut -c1-8) · $(date -u +%FT%TZ)"
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+' | command grep -v -x -E 'ORCH_(ADDONS_LIST|OPEN_URL)'); do unset "$v"; done
export ORCH_CDP_PIDFILE="$S/chrome.pids" # after the unset, which would take it
export MOBILE_SCRATCH_DIR="$S/board"
B=".claude/skills/mobile-scratch-board/board.sh"
sh "$B" up --port "$PORT" > "$S/up.log" 2>&1 || { echo "the scratch board did not come up:"; tail -5 "$S/up.log"; exit 3; }
node .claude/skills/verify-ui-change/seed-teams.mjs "$S/board/state.json" > "$S/seed.log" 2>&1 || { echo "the teams were not seeded:"; tail -5 "$S/seed.log"; sh "$B" down >/dev/null 2>&1; exit 3; }
sh "$B" mail web-team designer >/dev/null 2>&1
sh "$B" say api-team carol 'PERMIT Bash' >/dev/null 2>&1
# Carol's permission stands once her host says so.
for i in $(seq 1 40); do curl -s "localhost:$((PORT + 1))/api/floor" | node -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>{const f=JSON.parse(s);process.exit(f.channels.find((c)=>c.channel==="api-team")?.desks.find((d)=>d.agent==="carol")?.permission?0:1)})' && break; sleep 0.5; done
ORCH_CDP_PORT=$CDP node --experimental-websocket .claude/skills/verify-ui-change/check-teams.mjs \
  "http://127.0.0.1:$((PORT + 1))" "$SHOTS" 2> "$S/check.err" | tee "$S/out.txt"; rc=${PIPESTATUS[0]}
sh "$B" down >/dev/null 2>&1
end_chrome "$S/chrome.pids"
grep -qE '^(PASS|FAIL) · ' "$S/out.txt" || { echo "-- THE CHECK DID NOT FINISH; its stderr:"; tail -5 "$S/check.err"; rc=3; }
echo "-- exit $rc · fixture logs in $S · shots in $SHOTS"
exit $rc
