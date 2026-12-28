#!/bin/bash
# The whole `npm test` in about ten minutes, where the chain takes 25: four
# lists side by side, each suite on ports of its own (run-suites.sh), in a
# copy, so that the tree can be read and written meanwhile.
#
#   run-all-suites.sh [<copy>] [--from <port>]     # copy: $TMPDIR/all-suites.<pid>, ports from 9700
#
# It is the release's full run (CLAUDE.md, "Conventions") and counts as it.
# 0.20.5, 2026-12-27: 23 runs, 9.5 minutes, load 5 to 16. test:host is the
# longest and decides the time. Four lists, not more: past that the timing
# rows of host and floor go red on this Mac.
#
# A suite in package.json's `test` and in no list here is refused, or it
# would be run by nobody. addons runs in three time zones.
# Prints one line a suite and every red row; exits 1 on any red. The copy's
# source is named by one sum, to say what was tested.
set -u
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; REPO="$(cd "$HERE/../../.." && pwd)"
FROM=9700; COPY=""
while [ $# -gt 0 ]; do case "$1" in --from) FROM="${2:?--from <port>}"; shift 2 ;; *) COPY="$1"; shift ;; esac; done
A="floor"
B="host addon-host"
C="addons addons@Europe/Berlin addons@UTC"
# Two at a time, in this order.
D="smoke admin auth board-log capture autopilot traffic rename markdown plugin update seats addon-signin addon-both agent claude service"
HAVE="$(echo "$A $B $C $D" | tr ' ' '\n' | sed 's/@.*//' | sort -u)"
WANT="$(node -e '
  const s = require(process.argv[1]).scripts;
  for (const m of s.test.matchAll(/npm run ([\w:-]+)/g)) console.log(/test\/([\w-]+)\.mjs/.exec(s[m[1]])[1]);' "$REPO/package.json" | sort -u)" || exit 2
[ "$HAVE" = "$WANT" ] || { echo "refusing: the suites here are not package.json's (< there, > here):"; diff <(echo "$WANT") <(echo "$HAVE"); exit 2; }
COPY="$("$HERE/copy-repo.sh" "${COPY:-${TMPDIR:-/tmp}/all-suites.$$}")" || exit 2
L="$(mktemp -d "${TMPDIR:-/tmp}/all-suites-logs.XXXXXX")"
echo "copy: $COPY"
echo "source: $(cd "$COPY" && find src host plugin test package.json package-lock.json server.json -type f -not -path '*/node_modules/*' | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256 | cut -c1-16)"
run() { "$HERE/run-suites.sh" --from "$1" "$COPY" "${@:2}"; }
( run "$FROM" $A || echo LIST-RED ) > "$L/a" 2>&1 &
( for s in $B; do run $((FROM + 20)) "$s" || echo LIST-RED; done ) > "$L/b" 2>&1 &
( for s in $C; do run $((FROM + 40)) "$s" || echo LIST-RED; done ) > "$L/c" 2>&1 &
( set -- $D; while [ $# -gt 0 ]; do run $((FROM + 60)) "$1" ${2:-} || echo LIST-RED; shift; [ $# -gt 0 ] && shift; done ) > "$L/d" 2>&1 &
wait
grep -hE ': exit |✗|is in use|^no ' "$L"/[abcd]
N="$(cat "$L"/[abcd] | grep -c ': exit ')"; GOAL="$(echo "$A $B $C $D" | wc -w | tr -d ' ')"
echo "$N of $GOAL runs ended · logs: $L · delete the copy when read"
[ "$N" = "$GOAL" ] && ! grep -q LIST-RED "$L"/[abcd]
