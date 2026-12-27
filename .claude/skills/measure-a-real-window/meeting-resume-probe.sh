#!/bin/bash
# A recent meeting reopened on a real Claude Code (0.19.2; meeting-resume-probe.mjs
# has the steps). About four minutes of haiku on a scratch board, host and
# folders; nothing on screen; ends what it started.  [port], default 8994.
set -u
cd "$(dirname "$0")/../../.." || exit 2
. scripts/node-floor.sh >/dev/null || exit 2
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+' | command grep -v -x -E 'ORCH_(ADDONS_LIST|OPEN_URL)'); do unset "$v"; done
[ -n "${TMPDIR:-}" ] || export TMPDIR="$(getconf DARWIN_USER_TEMP_DIR)"
P="${1:-8994}"; curl -s -m 1 -o /dev/null "localhost:$P/health" && { echo "refusing: $P answers"; exit 2; }
exec node .claude/skills/measure-a-real-window/meeting-resume-probe.mjs "$P"
