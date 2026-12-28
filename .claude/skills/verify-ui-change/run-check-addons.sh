#!/bin/bash
# check-addons.mjs (add-ons on the page: the one Add-ons screen in Settings
# with the public list on it, its cards, adding one in one step, a zip or a
# folder, an update, signing in, the header icon, a view's window and its message API, an add-on's
# tool on a permission; 0.20) with its whole fixture, served from any
# directory: the repo, or a copy holding a mutant.
#
#   PORT=9980 CDP=9381 run-check-addons.sh <dir>
#   PARTS=setup,box PORT=… run-check-addons.sh <dir>     # only these: board, screen, cards, setup,
#                                                        # add, box, again, update, check, everyday, hosts, signin,
#                                                        # feet, press, save, reads, window, place
#   PARTS=setup NO_SHOTS=1 PORT=… run-check-addons.sh <dir>   # and no pictures, for a mutant: about half a minute
#   STOP_AT_RED=1 …                                         # ended at the first red, or at the row with these words
#   SHOTS=<folder> run-check-addons.sh <dir>             # the pictures there, not in the fixture's own folder
#   BASE_TREE=<a copy of the tree before the change> PORT=… run-check-addons.sh <dir>
#
# From <dir>, on scratch DBs: the board under test on PORT, and a second
# board on PORT+4 with a relay secret, one floor in a building "Shared" and
# a relay-hop.mjs on PORT+3 signing as a guest with that building on its
# card (what a guest sees of add-ons: nothing). With BASE_TREE, a board from
# that tree on PORT+1, which the check reads the header and Settings of to
# say that nothing else on screen changed; without it the check uses the
# reading recorded in it and says so. PORT+2 is the check's own second
# origin, for what a view's frame can reach. The owner's computers are
# stand-in hosts inside the check. Its own Chrome, the check, then all of it
# ended by pid. About ten minutes, most of it `board` (the rows from before
# the one screen): three of its rows are waits the page
# itself makes (10 s with no word from a view, 30 s for a call, 30 s for a
# removed add-on's window). A port anything answers on is refused.
#
# The board under test is told it runs in a container (ORCH_BOARD_CONTAINER),
# so that a stand-in computer can be the one its own update reaches, and
# its update checks are pointed at nothing (ORCH_GITHUB_API): no check here
# asks GitHub anything. The public list is the same: the board under test
# reads it from the check's own stand-in on 127.0.0.1 (ORCH_ADDONS_LIST, at
# PORT+2 under /list), and the guest's board and the base tree's are given
# `off`, which is no list at all and never the public one. TEMPLATE_DIR,
# when it holds the add-ons template (read only), has its own view opened
# and shot too.
set -u
C="$(cd "$1" && pwd)"; PORT="${PORT:-9980}"; CDP="${CDP:-9381}"
BASE_PORT=$((PORT + 1)); PROBE_PORT=$((PORT + 2)); GHOP=$((PORT + 3)); GPORT=$((PORT + 4))
. "$(cd "$(dirname "$0")/../../.." && pwd)/scripts/node-floor.sh" || exit 2
. "$(dirname "$0")/own-pids.sh" || exit 2
S="$(mktemp -d "${TMPDIR:-/tmp}/check-addons.XXXXXX")"; SHOTS="${SHOTS:-$S/shots}"; mkdir -p "$SHOTS"
export ORCH_CDP_PIDFILE="$S/chrome.pids"
taken() { curl -s -m 1 -o /dev/null "localhost:$1/$2"; [ $? -ne 7 ]; }
for P in "$PORT" "$BASE_PORT" "$PROBE_PORT" "$GHOP" "$GPORT"; do if taken "$P" health; then echo "refusing: PORT $P is taken"; exit 2; fi; done
if taken "$CDP" json/version; then echo "refusing: CDP $CDP is taken (another session's Chrome?)"; exit 2; fi
cd "$C" || exit 2
HERE=.claude/skills/verify-ui-change
SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
echo "### $C · app.js $(shasum -a 256 src/ui/app.js | cut -c1-8) · addon.js $(shasum -a 256 src/ui/addon.js 2>/dev/null | cut -c1-8) · $(date -u +%FT%TZ) · load $(uptime | sed 's/.*load averages*: //')"
PIDS=()
CONTAINER=c0ffee000000
export ORCH_GITHUB_API="http://127.0.0.1:1"
PORT=$PORT DB_PATH="$S/b.db" ORCH_AUTH_TOKEN=k ORCH_RELAY_SECRET= ORCH_BOARD_CONTAINER=$CONTAINER ORCH_ADDONS_LIST="http://127.0.0.1:$PROBE_PORT/list" node src/server.js > "$S/server.log" 2>&1 & PIDS+=($!)
PORT=$GPORT DB_PATH="$S/g.db" ORCH_AUTH_TOKEN=k ORCH_RELAY_SECRET=$SECRET ORCH_ADDONS_LIST=off node src/server.js > "$S/guest-server.log" 2>&1 & PIDS+=($!)
BASE_BOARD=
if [ -n "${BASE_TREE:-}" ]; then
  ( cd "$BASE_TREE" && PORT=$BASE_PORT DB_PATH="$S/base.db" ORCH_AUTH_TOKEN=k ORCH_RELAY_SECRET= ORCH_BOARD_CONTAINER=$CONTAINER ORCH_ADDONS_LIST=off exec node src/server.js ) > "$S/base-server.log" 2>&1 & PIDS+=($!)
  BASE_BOARD="http://localhost:$BASE_PORT"
fi
for P in "$PORT" "$GPORT" ${BASE_BOARD:+$BASE_PORT}; do for _ in $(seq 1 60); do curl -s -m 1 "localhost:$P/health" >/dev/null && break; sleep 0.25; done; done
# The guest's board: one floor, made as an agent makes one, in a building on the guest's card.
BASE="http://localhost:$GPORT" node -e '
const base = process.env.BASE;
const h = (sid) => ({ "content-type": "application/json", accept: "application/json, text/event-stream", "x-orchestratinator-key": "k", "x-channel": "beta", "x-agent": "dev", ...(sid ? { "mcp-session-id": sid } : {}) });
(async () => {
  const i = await fetch(`${base}/mcp`, { method: "POST", headers: h(), body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "seed", version: "1" } } }) });
  const sid = i.headers.get("mcp-session-id"); await i.text();
  await (await fetch(`${base}/mcp`, { method: "POST", headers: h(sid), body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "send_message", arguments: { body: "seed" } } }) })).text();
})();' || { echo "seed failed"; kill "${PIDS[@]}" 2>/dev/null; exit 2; }
SHARED=$(curl -s -X POST -H 'content-type: application/json' -d '{"name":"Shared"}' "localhost:$GPORT/api/admin/building/create" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>console.log(JSON.parse(d).id))")
curl -s -o /dev/null -X POST -H 'content-type: application/json' -d "{\"channel\":\"beta\",\"building\":\"$SHARED\"}" "localhost:$GPORT/api/admin/floor/building"
HOP_ROLE=guest HOP_OP=op_guest HOP_BUILDINGS=$SHARED node $HERE/relay-hop.mjs "$GHOP" "http://127.0.0.1:$GPORT" k "$SECRET" Gail > "$S/ghop.log" 2>&1 & PIDS+=($!)
sleep 1
DB_FILE="$S/b.db" PROBE_PORT=$PROBE_PORT GUEST_BASE="http://g9q4.localhost:$GHOP" BASE_BOARD="$BASE_BOARD" BOARD_CONTAINER=$CONTAINER TEMPLATE_DIR="${TEMPLATE_DIR:-}" ORCH_CDP_PORT=$CDP \
  node --experimental-websocket $HERE/check-addons.mjs "http://localhost:$PORT" "$SHOTS" 2> "$S/check.err" | tee "$S/out.txt"; rc=${PIPESTATUS[0]}
kill "${PIDS[@]}" 2>/dev/null; wait "${PIDS[@]}" 2>/dev/null
end_chrome "$S/chrome.pids"
for _ in $(seq 1 40); do taken "$CDP" json/version || break; sleep 0.25; done
grep -qE '^(PASS|FAIL) · ' "$S/out.txt" || { echo "-- THE CHECK DID NOT FINISH; its stderr:"; tail -5 "$S/check.err"; rc=3; }
echo "-- exit $rc · load $(uptime | sed 's/.*load averages*: //') · fixture logs in $S, shots in $SHOTS"
exit $rc
