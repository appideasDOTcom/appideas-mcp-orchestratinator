#!/bin/bash
# The last release against this tree, both ways (0.19.2): its own test:host,
# test:seats and test:update, run once with this tree's host/ on its board and
# once with its host on this tree's src/. About 12 minutes a half since
# 0.20.11: the three suites of a half run side by side, each in a copy of its
# own. Part of every release (lead-a-round, "The end").
#
#   .claude/skills/mutate-in-a-copy/version-mixes.sh [v<previous>] [first port]
#   MIX=new-board …/version-mixes.sh      # one half only (or MIX=new-host)
#
# One half is enough when the other's folder is the last release's own but for
# its version: `git diff --stat v<last> -- src host` says (0.20.11: host/ only
# moved its number, so new-board alone). It says so below too.
#
# Default: the highest v<x.y.z> tag below this tree's own version; ports 8971
# to 8973. (Not simply the highest other tag: the mini's clone had a v1.9.1.)
# test:host takes most of it.
# Say the ports on the channel first. A red: read the row and the old suite
# before this tree (CLAUDE.md, "Released as v0.19.2": v0.18.6's test:host has a
# race of its own). What no suite covers is the new kinds of host work: run the
# probe for them with the old host, from the second copy.
set -u
cd "$(dirname "$0")/../../.." || exit 2; R="$PWD"
. scripts/node-floor.sh || exit 2
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+' | command grep -v -x -E 'ORCH_(ADDONS_LIST|OPEN_URL)'); do unset "$v"; done
[ "$(uname)" = Darwin ] && export TMPDIR="$(getconf DARWIN_USER_TEMP_DIR)"
PREV="${1:-$(git tag | node -e "
  const n = (v) => v.split('.').map(Number), cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  const own = n(require('./package.json').version);
  const below = require('fs').readFileSync(0, 'utf8').split('\n').filter((t) => /^v\d+\.\d+\.\d+\$/.test(t)).map((t) => n(t.slice(1))).filter((v) => cmp(v, own) < 0).sort(cmp);
  if (below.length) console.log('v' + below.at(-1).join('.'));")}"; P="${2:-8971}"
[ -n "$PREV" ] || { echo "no release tag below this tree's version: name one"; exit 2; }
for i in 0 1 2; do curl -s -m 1 -o /dev/null "localhost:$((P+i))/health"; [ $? -ne 7 ] && { echo "refusing: port $((P+i)) answers"; exit 2; }; done
W="$(mktemp -d "${TMPDIR:-/tmp}/version-mixes.XXXXXX")"; bad=0
trap 'kill $(jobs -p) 2>/dev/null' EXIT; trap 'exit 130' INT TERM HUP  # also when it is stopped halfway
git diff --quiet "$PREV" -- src && echo "src/ is $PREV's own: the new-board half is $PREV against itself, and a red there is not this tree's"
git diff --quiet "$PREV" -- host/*.js host/*.mjs && echo "host/ is $PREV's own: the new-host half is $PREV against itself"
for m in ${MIX:-new-host new-board}; do
  case $m in new-host) d=host;; new-board) d=src;; *) echo "MIX is new-host or new-board, not $m"; exit 2;; esac
  echo "### $PREV with this tree's $d/ · $(date +%T) · load $(uptime | sed 's/.*averages*: //')"
  lanes=()
  for s in host seats update; do
    c="$W/$m-$s"; mkdir -p "$c/data"; git archive "$PREV" | tar -x --exclude "$d" --exclude "$d/*" -C "$c" || exit 2
    [ -e "$c/$d" ] && { echo "$PREV's own $d/ came along"; exit 2; }
    cp -R "$d" "$c/$d"; ln -s "$R/node_modules" "$c/node_modules"
    (cd "$c" && HOST_TEST_PORT=$P SEATS_TEST_PORT=$((P+1)) UPDATE_TEST_PORT=$((P+2)) exec npm run "test:$s" > "$c.log" 2>&1) & lanes+=("$s:$!")
  done
  for l in "${lanes[@]}"; do
    s="${l%%:*}"; wait "${l##*:}"; rc=$?; [ $rc -ne 0 ] && bad=1
    echo "$m test:$s EXIT=$rc ok=$(grep -c '✓' "$W/$m-$s.log") red=$(grep -c '✗' "$W/$m-$s.log")"; grep '✗' "$W/$m-$s.log" | head -5 | cut -c1-240
  done
done
echo "EXIT=$bad · logs and copies in $W (delete it when read)"; exit $bad
