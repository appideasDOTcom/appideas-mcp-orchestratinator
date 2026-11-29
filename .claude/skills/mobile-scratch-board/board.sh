#!/bin/sh
# The mobile scratch board (board.mjs has the commands and what is on it).
# A Node that can load this tree's better-sqlite3 goes first on PATH here,
# and nowhere else (CLAUDE.md, "The host under the desktop app").
HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/../../../scripts/node-floor.sh" || exit 2
exec node "$HERE/board.mjs" "$@"
