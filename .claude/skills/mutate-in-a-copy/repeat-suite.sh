#!/bin/bash
# One suite, over and over, in a copy of the tree: for a red seen once, and to
# look for faults that only timing shows. Stops at the first red and keeps its
# whole log. With lanes, under a load of its own (load.mjs).
#
#   repeat-suite.sh <suite> <times> [lanes]        # repeat-suite.sh host 20 80
#
# 0.19.2 ran test:host this way for an afternoon and found three faults older
# than the round (a program that will not stop holding the host's whole line, a
# line filed twice at a stop, a pick showing another conversation for a
# moment), each of which had been one unexplained red. Read SKILL.md, "A suite
# repeated", before calling what it finds load. PORT (9760) is the suite's own
# port, so it runs beside another run of the same suite.
set -u
SUITE="${1:?suite, as in npm run test:<suite>}"; TIMES="${2:?times}"; LANES="${3:-0}"
HERE="$(cd "$(dirname "$0")" && pwd)"; REPO="$(cd "$HERE/../../.." && pwd)"
. "$REPO/scripts/node-floor.sh" || exit 2
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+' | command grep -v -x -E 'ORCH_(ADDONS_LIST|OPEN_URL)'); do unset "$v"; done
PORT="${PORT:-9760}"; export HOST_TEST_PORT=$PORT SEATS_TEST_PORT=$PORT FLOOR_TEST_PORT=$PORT
COPY="$("$HERE/copy-repo.sh" "${TMPDIR:-/tmp}/orch-repeat-$SUITE")" || exit 2
LOGS="$(mktemp -d "${TMPDIR:-/tmp}/repeat-$SUITE.XXXXXX")"; L=""
[ "$LANES" -gt 0 ] && { node "$HERE/load.mjs" "$LANES" 14400 & L=$!; }
cleanup() { [ -n "$L" ] && kill "$L" 2>/dev/null; rm -rf "$COPY"; }
trap cleanup EXIT; trap 'exit 130' INT TERM
cd "$COPY" || exit 2
for i in $(seq 1 "$TIMES"); do
  T0=$SECONDS; npm run -s "test:$SUITE" > "$LOGS/$i.log" 2>&1; rc=$?
  echo "$i of $TIMES · exit $rc · $(command grep -c '✓' "$LOGS/$i.log") ✓ · $((SECONDS - T0)) s · load $(/usr/sbin/sysctl -n vm.loadavg)"
  [ $rc -eq 0 ] || { command grep '✗' "$LOGS/$i.log" | head -5 | cut -c1-240; echo "red: the whole run is $LOGS/$i.log"; exit 1; }
  rm -f "$LOGS/$i.log"
done
rmdir "$LOGS"; echo "green, $TIMES of $TIMES"
