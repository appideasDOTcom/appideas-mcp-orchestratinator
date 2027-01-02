#!/bin/bash
# A board's database as an old release left it, kept as SQL text beside this file
# (test/old-boards.mjs opens each with today's code; OR-144).
#
#   test/fixtures/boards/make.sh v0.20.2 [<port>]        # writes 0.20.2.sql; about 20 s; port and port+1, default 7860
#
# The release's own server, host and practice board make the rows, from `git archive`
# in a scratch folder: real shapes, not rows typed here. left-every.sql then adds
# what people keep and a practice board has none of, and left-<version>.sql, where there
# is one, what that release alone could leave.
# A kept file is not made again: it is what the release wrote, and a second run has
# other times and ids. Make one for a release whose database no kept file has.
set -eu
HERE="$(cd "$(dirname "$0")" && pwd)"; REPO="$(cd "$HERE/../../.." && pwd)"
TAG="${1:?the release tag, e.g. v0.20.2}"; PORT="${2:-7860}"; V="${TAG#v}"; OUT="$HERE/$V.sql"
[ ! -e "$OUT" ] || { echo "refusing: $OUT is kept already" >&2; exit 2; }
. "$REPO/scripts/node-floor.sh" || exit 2
export ORCH_ADDONS_LIST=off
# A fixed, short path, since the rows hold it: no account's name goes into the file.
W=/tmp/old-board; [ ! -e "$W" ] || { echo "refusing: $W is there already" >&2; exit 2; }
mkdir -p "$W/tree"; W="$(cd "$W" && pwd -P)"
B="$W/tree/.claude/skills/mobile-scratch-board/board.sh"; export MOBILE_SCRATCH_DIR="$W/board"
trap '"$B" down >/dev/null 2>&1 || true; rm -rf "${W:?}"' EXIT
git -C "${CORE_GIT:-$REPO}" archive "$TAG" | tar -x -C "$W/tree"; ln -s "$(cd "$REPO/node_modules" && pwd -P)" "$W/tree/node_modules"
"$B" reset --port "$PORT" > "$W/up.log" 2>&1 || { echo "the $TAG board did not come up" >&2; tail -5 "$W/up.log" >&2; exit 1; }
sleep 3; "$B" down > /dev/null
for f in left-every left-"$V"; do [ ! -e "$HERE/$f.sql" ] || sqlite3 -bail "$W/board/board.db" < "$HERE/$f.sql"; done
{ echo "-- The database of a $V board: made by make.sh $TAG, never edited by hand."; sqlite3 "$W/board/board.db" .dump | grep -v '^CREATE TABLE.* sqlite_sequence'; } > "$OUT"
echo "$OUT: $(wc -c < "$OUT" | tr -d ' ') bytes, $(grep -c '^INSERT' "$OUT") rows"
