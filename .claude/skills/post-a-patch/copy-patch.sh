#!/bin/bash
# The patch a copy of this folder makes on a commit, for a fix built outside
# the tree (copy-repo.sh, then edits in the copy).
#
#   copy-patch.sh <copy> <base commit> <out file>
#
# Prints the files, the patch's sha256, the sum of the product's part (src,
# host, plugin) and the tree it makes, after applying it to a clean clone of
# the base. This folder and its index are not touched.
#
# Why not `git add -A` over the copy (0.20.3): a copy has everything this
# folder has on disk. The first patch made that way held seven of Claude
# Code's worktrees (.claude/worktrees, kept out here by .git/info/exclude,
# which a clone does not have). READ THE FILE LIST before posting.
set -eu
COPY="$(cd "${1:?usage: copy-patch.sh <copy> <base> <out>}" && pwd)"; BASE="${2:?base commit}"; OUT="${3:?out file}"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
case "$OUT" in /*) ;; *) OUT="$PWD/$OUT" ;; esac
[ "$COPY" != "$REPO" ] || { echo "that is this folder: use walk-tree.sh" >&2; exit 2; }
T="$(mktemp -d "${TMPDIR:-/tmp}/copy-patch.XXXXXX")"; trap 'rm -rf "$T"' EXIT
git clone -q --shared "$REPO" "$T/c"; cd "$T/c"; git checkout -q --detach "$BASE"
cp "$REPO/.git/info/exclude" .git/info/exclude 2>/dev/null || true
rsync -a --delete --exclude .git --exclude node_modules --exclude data --exclude docs/.private \
  --exclude .claude/worktrees --exclude .claude/settings.local.json --exclude .mcp.json --exclude '.env' "$COPY/" ./
git add -A; git diff --cached --binary "$BASE" > "$OUT"
[ -s "$OUT" ] || { echo "no difference from $BASE" >&2; exit 1; }
git reset -q --hard "$BASE"; git apply --check "$OUT"; git apply --index "$OUT"
git diff --cached --stat=120 "$BASE"
echo "patch   $(shasum -a 256 "$OUT")"
echo "product $(git diff --cached "$BASE" -- src host plugin | shasum -a 256 | cut -c1-64)"
echo "tree    $(git write-tree) on $(git rev-parse "$BASE")"
