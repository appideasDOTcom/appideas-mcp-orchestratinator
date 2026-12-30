#!/bin/bash
# The release's page checks in three lists side by side: about half an hour,
# where run-release-pages.sh alone takes well over an hour.
#
#   run-release-pages-three.sh                       # all of them
#   run-release-pages-three.sh meeting guest addons  # some, each in its own list
#
# Run it after the suites (run-all-suites.sh), not beside them. Each list has
# its own copy, ports and Chromes (run-release-pages.sh --offset). A check in
# run-release-pages.sh and in no list here is refused. A red is run once more
# alone, and read before it is called load: 0.20.5's one red that "went away"
# was a real fault. 2026-12-27: 55 of 55 at load 5 to 27; ten
# named checks in 3.5 minutes.
set -u
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
A="listwin backdrop chat-controls chatbox pop-foot popout popout-session card-move hide update attach attach-meeting floor-windows attention settings signin meeting-held plate-fit ask canary held notice-rides room-asking"
B="buildings relayed guest meeting meeting-box meeting-shared meeting-phone meeting-second pop-scale autopilot take-floor team empty-lists meeting-lead bulk-session board-rename teams open-in changes"
C="addons stuck freeze waiting reading rebuilt rebuilt-windows rebuilt-app rebuilt-begun file-wait sessions from-line send-key send-key-meeting scroll panel-stick refused-send meeting-add"
words() { echo "$*" | tr ' ' '\n' | sort; }
ALL="$(sed -n 's/^ALL="\(.*\)"$/\1/p' "$HERE/run-release-pages.sh")"
[ "$(words "$ALL")" = "$(words "$A $B $C")" ] || { echo "refusing: the checks here are not run-release-pages.sh's (< there, > here):"; diff <(words "$ALL") <(words "$A $B $C"); exit 2; }
for w in "$@"; do case " $ALL " in *" $w "*) ;; *) echo "no check named $w"; exit 2 ;; esac; done
L="$(mktemp -d "${TMPDIR:-/tmp}/release-pages-three.XXXXXX")"
pick() { local w out=""; if [ -z "$ASKED" ]; then echo "$1"; return; fi; for w in $1; do case " $ASKED " in *" $w "*) out="$out $w" ;; esac; done; echo "$out"; }
ASKED="$*"; rc=0; pids=""
for n in 0 1 2; do
  case $n in 0) LIST="$(pick "$A")" ;; 1) LIST="$(pick "$B")" ;; 2) LIST="$(pick "$C")" ;; esac
  [ -n "${LIST// /}" ] || continue
  ORCH_PAGES_COPY="release-pages-$$-$n" "$HERE/run-release-pages.sh" --offset $((n * 100)) $LIST > "$L/$n.log" 2>&1 & pids="$pids $!"
  sleep 3
done
for p in $pids; do wait "$p" || rc=1; done
grep -hE '^check-|✗|^###' "$L"/*.log | cut -c1-220
echo "-- exit $rc · $L"
exit $rc
