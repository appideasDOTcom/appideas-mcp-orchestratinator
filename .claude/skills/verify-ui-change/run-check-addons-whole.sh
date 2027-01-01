#!/bin/bash
# check-addons.mjs whole, in two halves, with check-addon-browsers.mjs beside
# them: 8 minutes, where the check in one piece took 13 on the same Mac. A heavy
# run, one at a time on a Mac.
#
#   PORT=9980 CDP=9381 run-check-addons-whole.sh <dir> [logs folder]
#
# Ports: PORT to PORT+4 and CDP (`board`, `save`, `reads`, `window`), PORT+10 to PORT+14
# and CDP+10 (the other parts), PORT+20 and PORT+21 (the three browsers).
# Any one half alone is run-check-addons.sh with its PARTS. BASE_TREE and
# TEMPLATE_DIR are passed on; the browsers are found as
# check-addon-browsers.mjs says at its top (PLAYWRIGHT, PLAYWRIGHT_BROWSERS_PATH).
#
# Exit 0 only when all three passed. A part added to the check and to neither
# list here is refused: it would be run by nobody.
set -u
C="$(cd "$1" && pwd)"; PORT="${PORT:-9980}"; CDP="${CDP:-9381}"; D="$(cd "$(dirname "$0")" && pwd)"
L="${2:-$(mktemp -d "${TMPDIR:-/tmp}/check-addons-whole.XXXXXX")}"; mkdir -p "$L"; L="$(cd "$L" && pwd)"
. "$D/../../../scripts/node-floor.sh" || exit 2
. "$D/own-pids.sh" || exit 2
A=board,save,reads,window
B=screen,cards,setup,add,box,again,update,check,everyday,hosts,signin,feet,press,place
HAS=$(grep -oE "PART\('[a-z-]+'\)" "$C/.claude/skills/verify-ui-change/check-addons.mjs" | sed "s/.*('//;s/').*//" | sort -u)
WANT=$(echo "$A,$B" | tr ',' '\n' | sort -u)
[ "$HAS" = "$WANT" ] || { echo "refusing: the parts of check-addons.mjs are not the ones listed here:"; diff <(echo "$WANT") <(echo "$HAS"); exit 2; }
NO_SHOTS=1 PARTS=$A PORT=$PORT CDP=$CDP "$D/run-check-addons.sh" "$C" > "$L/a.log" 2>&1 & PA=$!
NO_SHOTS=1 PARTS=$B PORT=$((PORT + 10)) CDP=$((CDP + 10)) "$D/run-check-addons.sh" "$C" > "$L/b.log" 2>&1 & PB=$!
(cd "$C" && PORT=$((PORT + 20)) node .claude/skills/verify-ui-change/check-addon-browsers.mjs) > "$L/browsers.log" 2>&1 & PC=$!
rc=0; wait $PA || rc=1; wait $PB || rc=1; wait $PC || rc=1
for f in a b browsers; do echo "== $f"; grep '✗' "$L/$f.log" | cut -c1-400; grep -E '^(PASS|FAIL|NOT RUN)|DID NOT FINISH|^refusing' "$L/$f.log" || tail -3 "$L/$f.log"; done
echo "-- exit $rc · logs in $L"
exit $rc
