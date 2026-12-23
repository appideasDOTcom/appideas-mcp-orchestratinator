#!/bin/bash
# The after-update read of a Mac whose desks sit on somebody else's board (a
# guest: the Mac mini). Reads only, and prints no key.
#
#   after-update-guest.sh [<version it should be>]
#
# installed-app-check.sh reads the app's own board and files; this reads what
# it does not: the app's signature, each guest host since its newest start,
# and the desk-pids files. A desk's conversation is the same as before when
# its id in the "started" line is the one the older pids file or log names.
set -u
WANT="${1:-}"
APP=/Applications/Orchestratinator.app
D="$HOME/Library/Application Support/Orchestratinator"
bad=0
v="$(plutil -extract CFBundleShortVersionString raw "$APP/Contents/Info.plist")"
echo "app $v, now $(date -u +%H:%M:%SZ)"
[ -z "$WANT" ] || [ "$v" = "$WANT" ] || { echo "  NOT $WANT"; bad=1; }
spctl -a -t exec -vv "$APP" 2>&1 | sed 's/^/  /' | head -2
echo "own board: $(curl -s -m 5 http://127.0.0.1:6724/health | grep -oE '"(version|commit)":"[^"]*"' | tr '\n' ' ')"
tail -1 "$D/logs/setup.log" | cut -c1-160

for log in "$D"/logs/host.log "$D"/logs/guest-host-*.log; do
  [ -f "$log" ] || continue
  # From the newest "build" line on: what this run of the host said.
  from="$(grep -n ' build [0-9]' "$log" | tail -1 | cut -d: -f1)"
  [ -n "$from" ] || continue
  run="$(tail -n "+$from" "$log")"
  echo "== $(basename "$log")"
  echo "$run" | grep -E ' build [0-9]| desks?$|Claude Code started|earlier run|refused' | sed -E 's/ at an unknown commit.*//' | cut -c1-190 | head -30
  # The board or the service away for a moment, as while another computer updates.
  miss="$(echo "$run" | grep -E 'not delivered|retrying| → 50[0-9] |timed out')"
  [ -z "$miss" ] || echo "  $(echo "$miss" | wc -l | tr -d ' ') failed request lines, $(echo "$miss" | head -1 | cut -d' ' -f2) to $(echo "$miss" | tail -1 | cut -d' ' -f2)"
  case "$run" in *'earlier run of this host left'*) echo "  A LEFTOVER DESK WAS ENDED"; bad=1 ;; esac
done

echo "== desk-pids (null: stopped cleanly)"
for f in "$D"/desk-pids-*.json "$D"/guest-hosts/desk-pids-*.json; do
  [ -f "$f" ] || continue
  echo "$(basename "$f")  written $(date -r "$(stat -f %m "$f")" '+%m-%d %H:%M:%S')"
  for p in $(grep -oE '"pid": *[0-9]+' "$f" | grep -oE '[0-9]+'); do
    echo "  $p $(ps -o lstart= -p "$p" || true)"
  done
done
[ "$bad" -eq 0 ] && echo "nothing wrong read; a guest host that has not started since the update shows its old build above" || echo "read the capitals above"
exit "$bad"
