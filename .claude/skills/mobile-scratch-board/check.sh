#!/bin/sh
# board.mobile's promises, checked on a freshly seeded scratch board
# (check-contract.mjs has the why). Leaves the board up, at the state the
# check left it; `board.sh reset` puts the seed back, `board.sh down` stops it.
HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/../../../scripts/node-floor.sh" || exit 2
[ -n "$TMPDIR" ] || TMPDIR="$(getconf DARWIN_USER_TEMP_DIR 2>/dev/null || echo /tmp)"; export TMPDIR
node "$HERE/board.mjs" reset "$@" >/dev/null || { echo "check: the scratch board did not come up (board.sh reset)"; exit 2; }
exec node "$HERE/check-contract.mjs"
