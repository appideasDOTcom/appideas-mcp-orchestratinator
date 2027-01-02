#!/bin/bash
# Each mutant of a list, alone, in a copy of the tree outside the repo, with
# the contract check (check.sh) run against the COPY's own scratch board.
# The first line of the answer is the unmutated control.
#
#   .claude/skills/mobile-scratch-board/run-contract-mutants.sh                    # the kept list
#   .claude/skills/mobile-scratch-board/run-contract-mutants.sh <list.json> [port]  # another list
#   .claude/skills/mobile-scratch-board/run-contract-mutants.sh --check [list.json] # does each still apply?
#
# <list.json> is [[name, file, old, new], …], or the kept file's
# {"mutants": [...]}. Default port 8981 (and 8982 for its hop), a board of
# its own (MOBILE_SCRATCH_DIR), so it never touches a scratch board somebody
# is using. About two minutes a mutant: each one resets and seeds a board.
#
# Why this is its own runner: mutate-in-a-copy's run-mutants.mjs runs an
# `npm run test:*` suite, and the contract check is not one. It is the only
# thing that reads the board the way a phone does, through the hop, so a
# field a phone needs is proven here or nowhere. Written 2026-11-30 for the
# phone's meeting routes, when it lived in /tmp and would have gone at a
# reboot.
#
# Reading it: a mutant is caught when a ROW names the promise it broke. One
# line of "0 green" means the board did not come up in the copy (a syntax
# error in the mutation): that is not a catch, and its last lines are
# printed. mutate.py refuses old text that is not in the file exactly once.
#
# --check runs nothing: it says which mutants no longer apply exactly once
# to the tree. A kept list goes stale whenever its lines are edited (two of
# these did within a day), and a mutant that does not apply proves nothing.
# Run it after any change to a file the list names.
set -u
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
if [ "${1:-}" = "--check" ]; then
  python3 - "${2:-$REPO/.claude/skills/mobile-scratch-board/mutants-mobile-meetings.contract.json}" "$REPO" <<'PY'
import json,sys,os
d=json.load(open(sys.argv[1])); ms=d['mutants'] if isinstance(d,dict) else d
count=lambda m: open(os.path.join(sys.argv[2], m[1])).read().count(m[2])
bad=[(m[0], count(m)) for m in ms if count(m)!=1]
for name,n in bad: print(f"  {name}: its old text is in the file {n} times, not once")
print(f"all {len(ms)} apply, each exactly once" if not bad else f"{len(bad)} of {len(ms)} do not apply")
sys.exit(1 if bad else 0)
PY
  exit $?
fi
LIST="${1:-$REPO/.claude/skills/mobile-scratch-board/mutants-mobile-meetings.contract.json}"
PORT="${2:-8981}"
[ -n "${TMPDIR:-}" ] || TMPDIR="$(getconf DARWIN_USER_TEMP_DIR 2>/dev/null || echo /tmp)"; export TMPDIR
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+' | command grep -v -x -E 'ORCH_(ADDONS_LIST|OPEN_URL)'); do unset "$v"; done
. "$REPO/scripts/node-floor.sh" >/dev/null || exit 2
COPY="$("$REPO/.claude/skills/mutate-in-a-copy/copy-repo.sh" "$TMPDIR/orch-contract-mutants")" || exit 2
echo "copy: $COPY · list: $LIST · board :$PORT"
cd "$COPY" || exit 2
export MOBILE_SCRATCH_DIR="$TMPDIR/orch-mobile-mut"
n=$(python3 - "$LIST" <<'PY'
import json,sys
d=json.load(open(sys.argv[1])); print(len(d['mutants'] if isinstance(d,dict) else d))
PY
)
run() {  # name
  OUT="$(sh .claude/skills/mobile-scratch-board/check.sh --port "$PORT" 2>&1)"
  # The line below shows two reds at most; every row of each run is kept here.
  mkdir -p "$TMPDIR/orch-contract-mutants-logs"; echo "$OUT" > "$TMPDIR/orch-contract-mutants-logs/$(echo "$1" | tr -c 'A-Za-z0-9\n' '-' | cut -c1-80).log"
  R="$(echo "$OUT" | grep -c '✗')"; G="$(echo "$OUT" | grep -c '✓')"
  echo "[$1]: $R red, $G green — $(echo "$OUT" | grep '✗' | head -2 | tr '\n' ' ' | cut -c1-260) | load $(uptime | sed 's/.*averages: //')"
  [ "$G" = 0 ] && echo "$OUT" | tail -5
}
run "CONTROL, nothing mutated"
for i in $(seq 0 $((n - 1))); do
  read -r NAME FILE OLD NEW < <(python3 - "$LIST" "$i" <<'PY'
import json,sys,base64
d=json.load(open(sys.argv[1])); m=(d['mutants'] if isinstance(d,dict) else d)[int(sys.argv[2])]
print(*[base64.b64encode(x.encode()).decode() or '=' for x in m])
PY
)
  d() { [ "$1" = "=" ] || echo "$1" | base64 -D; }
  NAME="$(d "$NAME")"; FILE="$(d "$FILE")"
  [ "$NAME" = "control (no mutation)" ] && continue
  cp "$FILE" "$FILE.unmutated"
  if python3 "$REPO/.claude/skills/mutate-in-a-copy/mutate.py" "$FILE" "$(d "$OLD")" "$(d "$NEW")"; then run "MUTANT $NAME"; else echo "[MUTANT $NAME]: DID NOT APPLY"; fi
  mv "$FILE.unmutated" "$FILE"
done
node .claude/skills/mobile-scratch-board/board.mjs down >/dev/null 2>&1
echo DONE
