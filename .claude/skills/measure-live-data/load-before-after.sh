#!/bin/bash
# What the board costs with real windows open on a real-sized board, one
# version against this tree (0.19.2's "before" and "after").
#
#   load-before-after.sh <previous tag> <a copy of a board database> [seconds] [work|quiet]
#
# For each version: its own server on a fresh copy of the database, a counting
# proxy in front, three page windows in a headless Chrome (floor, board and
# floor views) and one phone reading /api/floor every 4 s (whole against the
# old version, `since` against one that answers it). `work` (the default) has
# a pretend host keep five desks working: a tool or a reply every second, a
# board message every ten. Reports bytes and reads by address, the server's
# processor time, and the windows'. Never his live board: pass a copy made
# with better-sqlite3's backup() (upgrade-on-a-copy.sh has it), and delete it
# after. Ports 9960 (board), 9961 (proxy), 9962 (Chrome).
set -u
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
. "$REPO/scripts/node-floor.sh" >/dev/null || exit 2
. "$REPO/.claude/skills/verify-ui-change/own-pids.sh" || exit 2
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+' | command grep -v -x -E 'ORCH_(ADDONS_LIST|OPEN_URL)'); do unset "$v"; done
PREV="${1:?previous tag}"; DB="${2:?a copy of a board database}"; SECS="${3:-120}"; MODE="${4:-work}"
case "$DB" in *"Application Support"*) echo "refusing: that is a live board's database; pass a copy"; exit 2;; esac
for p in 9960 9961 9962; do curl -s -m 1 -o /dev/null "localhost:$p/"; [ $? -eq 7 ] || { echo "refusing: port $p is taken"; exit 2; }; done
W="$(mktemp -d "${TMPDIR:-/tmp}/load-ba.XXXXXX")"; at_end() { end_chrome "$W/chrome.pids"; rm -rf "${W:?}"; }  # own-pids.sh runs it
mkdir -p "$W/prev"; git -C "$REPO" archive "$PREV" | tar -x -C "$W/prev"; ln -s "$REPO/node_modules" "$W/prev/node_modules"
echo "load $(/usr/sbin/sysctl -n vm.loadavg) · ${SECS} s each · $MODE · 3 windows and a phone"
for side in "$PREV:$W/prev" "this tree:$REPO"; do
  name="${side%%:*}"; dir="${side#*:}"
  cp "$DB" "$W/run.db"; rm -f "${W:?}/run.db-wal" "${W:?}/run.db-shm"
  ( cd "$dir" && PORT=9960 DB_PATH="$W/run.db" ORCH_AUTH_TOKEN=k exec node src/server.js ) > "$W/server.log" 2>&1 & SRV=$!
  for _ in $(seq 1 60); do curl -s -m 1 localhost:9960/health >/dev/null && break; sleep 0.25; done
  ORCH_CDP_PIDFILE="$W/chrome.pids" ORCH_CDP_PORT=9962 ORCH_CHROME_ARGS="--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows" \
    node --experimental-websocket "$REPO/.claude/skills/measure-live-data/load-run.mjs" "$name" "$SRV" "$SECS" "$MODE" 2>"$W/run.err" || { echo "the run for $name did not finish:"; tail -5 "$W/run.err" "$W/server.log"; }
  end_chrome "$W/chrome.pids"; : > "$W/chrome.pids"
  kill $SRV 2>/dev/null; wait $SRV 2>/dev/null; sleep 2
done
