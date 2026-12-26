#!/bin/bash
# A new version of an add-on already read, as a difference from the last one
# kept: what people get (the packed archive), then the sums. Starts nothing.
#
#   compare-submissions.sh <the last one kept.tgz> <the new one.tgz>
#
# Two packs can carry one version number with different bytes (Sentry 1.3.0 and
# Linear 1.2.0 did, 2026-12-26), so it prints the archives' sums: name those.
# Its own scratch folder is removed at the end.
set -euo pipefail
[ $# = 2 ] || { sed -n 2,10p "$0"; exit 2; }
S="$(mktemp -d "${TMPDIR:-/tmp}/compare-submissions.XXXXXX")"; trap 'rm -rf "$S"' EXIT
for side in old new; do
  if [ $side = old ]; then F="$1"; else F="$2"; fi
  mkdir -p "$S/$side/bundle" "$S/$side/archive"
  if tar -tzf "$F" | grep -E '^/|(^|/)\.\.(/|$)'; then echo "REFUSED: a path that leaves its folder in $F"; exit 1; fi
  tar -xzf "$F" -C "$S/$side/bundle"
  A="$(find "$S/$side/bundle/add-ons" -name '*.tgz')"
  [ "$(printf '%s\n' "$A" | grep -c .)" = 1 ] || { echo "not one archive in $F: $A"; exit 1; }
  if tar -tzf "$A" | grep -E '^/|(^|/)\.\.(/|$)'; then echo "REFUSED: a path that leaves its folder in $A"; exit 1; fi
  tar -xzf "$A" -C "$S/$side/archive"
  # The archive's own folder is the id, which a renamed add-on changes.
  mv "$S/$side/archive"/* "$S/$side/files"
  echo "$side: bundle $(shasum -a 256 "$F" | cut -c1-64)"; echo "     archive $(shasum -a 256 "$A" | cut -c1-64)  $(basename "$A")"
  D="$(dirname "$A")"
  for f in $(cd "$S/$side/files" && find . -type f); do cmp -s "$S/$side/files/$f" "$D/$f" || echo "     THE FOLDER BESIDE THE ARCHIVE SAYS ANOTHER THING: $f"; done
done
echo; cd "$S" && if diff -r old/files new/files; then echo "the same files"; fi
