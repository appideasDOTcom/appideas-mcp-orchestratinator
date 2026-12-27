#!/bin/bash
# The tree another repo builds from, as one diff on a commit, before any
# commit of the work exists: tracked changes plus untracked files, under the
# paths the desktop app packs. Reads git only; writes the one file named.
#   bash .claude/skills/post-a-patch/walk-tree.sh <base commit> <out file>
# Proves itself by applying the diff to `git archive <base>` in a scratch
# folder and comparing every file under those paths with the tree's.
set -euo pipefail
base="$1"; out="$2"
paths=(src host plugin scripts package.json package-lock.json)
{
  git diff --binary "$base" -- "${paths[@]}"
  git ls-files -o --exclude-standard -- "${paths[@]}" | while IFS= read -r f; do
    git diff --binary --no-index /dev/null "$f" || true
  done
} > "$out"
scratch="$(mktemp -d "${TMPDIR:-/tmp}/walk-tree.XXXXXX")"
git archive "$base" | tar -x -C "$scratch"
(cd "$scratch" && git apply --whitespace=nowarn "$OLDPWD/$out" 2>/dev/null || git apply --whitespace=nowarn "$out")
bad=0
for p in "${paths[@]}"; do
  if ! diff -rq "$p" "$scratch/$p" >/dev/null 2>&1; then
    diff -rq "$p" "$scratch/$p" | grep -v node_modules | head -5; bad=1
  fi
done
rm -rf "$scratch"
[ "$bad" = 0 ] && echo "applies to $base and gives this tree: $(shasum -a 256 "$out" | cut -c1-64)  $(wc -c < "$out" | tr -d ' ') bytes"
exit "$bad"
