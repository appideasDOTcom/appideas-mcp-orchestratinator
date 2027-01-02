#!/bin/bash
# The page checks owed at a release, one at a time, in a copy of the tree
# outside the repo, with a verdict line each and one at the end.
#
#   .claude/skills/verify-ui-change/run-release-pages.sh                # all of them
#   .claude/skills/verify-ui-change/run-release-pages.sh card-move hide # some of them
#
# Written after PR #57 (2026-11-17), whose release run did this by hand:
# six checks have a run-check-*.sh, and card-move, hide and update did not,
# so their server, seed and Chrome were composed at the prompt, and the hide
# run died on a shots folder that did not exist. That took three tries in
# front of costmo at the end of a long review. Run this instead.
#
# The copy is taken once from the working tree (copy-repo.sh), so the tree
# is never touched while it runs: a PR being closed must not move. Ports are
# 8941-8958 and CDP 9311-9328, one pair per check (floor-windows, the
# twelfth, from task 315; attention, the thirteenth, from the app's tab
# and tray round, 2026-11-19; settings, the fourteenth, the same evening,
# whose second board, the app's own, is on its PORT+40; signin, the
# fifteenth, from the release-prep round, 2026-11-19; meeting-held, the
# sixteenth, from 0.14.4: a meeting kept across a quit of the app;
# plate-fit and ask, the seventeenth and eighteenth, from 0.14.6:
# a nameplate and a room's Nudge on one line, the floor under 900px, and a
# permission or a question a desk's Claude Code asks); a pair that is taken is
# refused by the runners, so read the channel for QA's ports first. Run it
# after the full `npm test`, never beside it: two tmux-driving suites, or a
# suite and these Chromes, on one machine is what made PR #57's Info 12.
#
# check-hide asserts nothing of its own (its rows are in test:floor); it is
# PASS when it runs to its last step, and its printed steps are the reading.
# check-card-move and check-hide have no run-check-*.sh of their own; their
# fixture (a server, the seed that is also their host) is started here.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
. "$REPO/scripts/node-floor.sh" || exit 2
. "$HERE/own-pids.sh" || exit 2
# canary, the nineteenth, from 0.15.0: the protocol probe's banner (task 351).
# buildings and relayed, the twentieth and twenty-first, from the service
# round (2026-11-24): buildings on the page, and the page through a relay;
# guest, the twenty-second, M2 (2026-11-25): a guest in an owner's building.
# meeting, meeting-box, meeting-shared, meeting-phone and meeting-second,
# the twenty-third to twenty-seventh (2026-11-30; QA's ask on PR #70, and task 377): meeting
# rooms are what the phone cannot launch without, and three of their four
# page checks were run only by hand.
# pop-scale, the twenty-eighth (QA's Low 1 on PR #72): the only check of
# 0.17.0's popout desk-size fix, and it was run by hand at that release.
# empty-lists (0.17.13, item 14): the empty Meetings and Needs you windows,
# which no other check opens with nothing in them.
# meeting-lead (0.17.14): a meeting's lead (the select, the flag on the
# floor and in Meetings, a question passed to the lead) and the sticky head.
# bulk-session (0.17.15): Select desks' New session and Model…, and the
# toolbar's three rows fitting at 600, 1100 and 1900 wide.
# board-rename (0.18.4): the board view's bells and the inline rename of an
# id, with Rule 0 (nothing that comes or goes moves the layout).
# teams (0.18.4): the Teams view (masonry columns, fold, drag, layout kept
# per operator and building, the one-tap controls).
# open-in (0.18.6): the panel's one "Open in… ▾" control in place of the
# separate Open in VS Code / Claude / on the floor links.
# changes (0.19.2): a window reads only what changed, checked poll by poll
# against a whole read; freeze and waiting (0.17.6) were run by hand until then.
# reading, rebuilt, rebuilt-windows, rebuilt-app (0.19.3): an old conversation
# that stops arriving, and a page reloading itself for another build; the last
# is rebuilt-windows with the room's window as the desktop app's. Each starts
# its own server and Chrome, and the last two take about four minutes.
# file-wait (0.19.7, item 4): a message sent behind one whose file is still
# on its way is not called lost while the file comes; about 90 s.
# sessions (0.19.11): one agent, several sessions (the card, a second room,
# Bring back, Resume, New desk here), run by hand until then; about 2 min.
# from-line, send-key, send-key-meeting (0.19.11): the "From <name>:" line on a
# turn, and a send's key from the page (a desk's chat, a room's); each has
# its own run-check-*.sh, so the last arm below runs them.
# scroll (0.20): the floor stays where it was scrolled to while things happen
# on it; about a minute.
# panel-stick (0.20): a desk's chat stays in the window however far the floor is
# scrolled; about a minute.
# addons (0.20): add-ons on the page, the public list from a stand-in; about
# eight minutes. It takes PORT to PORT+4.
# held, notice-rides (0.20.7): every message a desk holds is drawn, and a room's
# notice rides in front of the next message; under two minutes together.
# room-asking (issue #74): a room's message to a desk that is asking, run by
# hand until 0.20.7; about a minute.
# refused-send (0.20.7, OR-240): a room's message no desk got; under a minute.
# meeting-add (0.20.8, OR-231): Add a desk… offers an agent that is in another
# meeting; under a minute. It was not in the gate that round and was run by hand.
# A name added here goes in one list of run-release-pages-three.sh too.
ALL="listwin backdrop chat-controls chatbox pop-foot popout popout-session card-move hide update attach attach-meeting floor-windows attention settings signin meeting-held plate-fit ask canary buildings relayed guest meeting meeting-box meeting-shared meeting-phone meeting-second pop-scale autopilot take-floor team empty-lists meeting-lead bulk-session board-rename teams open-in changes stuck freeze waiting reading rebuilt rebuilt-windows rebuilt-app rebuilt-begun file-wait sessions from-line send-key send-key-meeting scroll panel-stick addons held notice-rides room-asking refused-send meeting-add"
LIST="${*:-$ALL}"
# Three lists side by side (0.20.5): `--offset 0 <some>`, `--offset 100 <others>`
# and `--offset 200 <the rest>`, each on ports and in a copy of its own. More
# than three at once, and checks with a clock in them go red on this Mac.
OFF=0; [ "${1:-}" = --offset ] && { OFF="${2:?--offset <number>}"; shift 2; LIST="${*:-$ALL}"; }
# A copy of its own for every run (0.19.7, T2): with one name for all, a
# red one run again while the gate was still going, or two lanes' runs on
# one Mac, made the copy anew under the other run's checks. ORCH_PAGES_COPY
# still names one. The copy goes when the run ends; the logs are in $OUT.
COPY="$("$REPO/.claude/skills/mutate-in-a-copy/copy-repo.sh" "${TMPDIR:-/tmp}/${ORCH_PAGES_COPY:-orch-release-pages.$$}")" || exit 2
at_end() { rm -rf "${COPY:?}"; }  # own-pids.sh runs it, after ending what this run started
OUT="$(mktemp -d "${TMPDIR:-/tmp}/release-pages-out.XXXXXX")"
HEAD="$(cd "$REPO" && git rev-parse --short HEAD)$(cd "$REPO" && [ -n "$(git status --porcelain)" ] && echo ' + uncommitted')"
echo "### release page checks · $HEAD · copy $COPY · logs $OUT"
cd "$COPY" || exit 2
up() { for _ in $(seq 1 40); do curl -s -m 1 "localhost:$1/health" >/dev/null && return 0; sleep 0.25; done; return 1; }
# A CDP port something else on this machine answers on is stepped over, not
# refused (PR #72's release run: `meeting`, the twenty-third, drew 9333, an
# Electron of another project listened there, and the check printed
# "refusing: CDP 9333 is taken" and no verdict). 100 up, as often as needed.
cdp_taken() { curl -s -m 1 -o /dev/null "localhost:$1/json/version"; [ $? -ne 7 ]; }
# The board's port too, with the ones a check puts beside it (+20 a second
# board, +30 the hop, +40 the app's board): a mobile scratch board left up on
# 8961 and 8962 cost the 0.18.3 and 0.19.2 gates a check each ("refusing:
# PORT 8962 is taken", no verdict). 200 up.
port_taken() { local p; for p in "$1" $(($1 + 20)) $(($1 + 30)) $(($1 + 40)); do curl -s -m 1 -o /dev/null "localhost:$p/health"; [ $? -ne 7 ] && return 0; done; return 1; }
# One check may take ORCH_PAGE_LIMIT seconds (half an hour; the longest,
# addons, takes about eight minutes, more under load). Past it the check is
# ended and reads "exit 124 · stopped at its time limit", and the run goes on
# to the next: before this, one check that hung held the whole release run
# with no verdict (Jira OR-145). The wait is a loop in this shell, not a
# `sleep` left behind, so nothing outlives the check.
LIMIT="${ORCH_PAGE_LIMIT:-1800}"
# A runner is a shell, and a shell told to end waits for the program it is
# running before it listens, so the program under it is ended as well; the
# runner's own clean-up then runs. Ten seconds later what is left is killed.
kids_of() { local k; for k in $(pgrep -P "$1"); do echo "$k"; kids_of "$k"; done; }
limited() {
  "$@" & local p=$! t=0 timed=0 rc own k
  while kill -0 "$p" 2>/dev/null; do
    sleep 1; t=$((t + 1))
    [ "$t" -ge "$LIMIT" ] && { timed=1; break; }
  done
  if [ $timed -eq 1 ]; then
    own="$(kids_of "$p")"
    kill -TERM "$p" $own 2>/dev/null
    for k in 1 2 3 4 5 6 7 8 9 10; do kill -0 "$p" 2>/dev/null || break; sleep 1; done
    for k in $p $own; do kill -KILL "$k" 2>/dev/null; done
  fi
  wait "$p" 2>/dev/null; rc=$?
  [ $timed -eq 1 ] && return 124
  return $rc
}
n=0; red=0
for c in $LIST; do
  n=$((n + 1)); PORT=$((8940 + OFF + n)); CDP=$((9310 + OFF + n)); LOG="$OUT/$c.log"
  # The Chrome a check launches is written here by drive.mjs and ended by
  # its pid (own-pids.sh); a run-check-*.sh names its own file.
  export ORCH_CDP_PIDFILE="$OUT/$c.chrome.pids"
  while cdp_taken "$CDP"; do echo "check-$c: CDP $CDP is taken by something else, using $((CDP + 100))"; CDP=$((CDP + 100)); done
  while port_taken "$PORT"; do echo "check-$c: port $PORT or one beside it is taken by something else, using $((PORT + 200))"; PORT=$((PORT + 200)); done
  case "$c" in
    card-move|hide)
      W="$(mktemp -d "${TMPDIR:-/tmp}/release-$c.XXXXXX")"
      PORT=$PORT DB_PATH="$W/r.db" ORCH_AUTH_TOKEN=k node src/server.js > "$W/server.log" 2>&1 & SRV=$!
      up $PORT || { echo "check-$c: the server did not start"; red=$((red + 1)); continue; }
      if [ "$c" = card-move ]; then
        node .claude/skills/verify-ui-change/seed-move.mjs "http://localhost:$PORT" "$W/r.db" > "$W/work.jsonl" 2> "$W/seed.err" & SEED=$!
        sleep 3
        ORCH_CDP_PORT=$CDP limited node --experimental-websocket .claude/skills/verify-ui-change/check-card-move.mjs "http://localhost:$PORT" "$W/shots" "$W/work.jsonl" > "$LOG" 2>&1; rc=$?
      else
        node .claude/skills/verify-ui-change/seed-hide.mjs "http://localhost:$PORT" "$W/r.db" > "$W/seed.log" 2>&1 & SEED=$!
        sleep 3
        ORCH_CDP_PORT=$CDP limited node --experimental-websocket .claude/skills/verify-ui-change/check-hide.mjs "http://localhost:$PORT" "$W/shots" "$W/r.db" > "$LOG" 2>&1; rc=$?
        grep -q '^shots in ' "$LOG" || rc=3
      fi
      kill $SEED $SRV 2>/dev/null; wait $SEED $SRV 2>/dev/null
      end_chrome "$ORCH_CDP_PIDFILE" ;;
    update)
      limited node --experimental-websocket .claude/skills/verify-ui-change/check-update.mjs "$PWD" $PORT $((PORT + 20)) $CDP "$OUT/shots-update" > "$LOG" 2>&1; rc=$?
      end_chrome "$ORCH_CDP_PIDFILE" ;;
    reading|rebuilt|rebuilt-windows|rebuilt-app|rebuilt-begun)
      APP=0; F="$c"; [ "$c" = rebuilt-app ] && { APP=1; F=rebuilt-windows; }
      ORCH_AS_APP=$APP limited node --experimental-websocket ".claude/skills/verify-ui-change/check-$F.mjs" "$PWD" $PORT $CDP "$OUT/shots-$c" > "$LOG" 2>&1; rc=$?
      end_chrome "$ORCH_CDP_PIDFILE" ;;
    *)
      PORT=$PORT CDP=$CDP limited .claude/skills/verify-ui-change/run-check-$c.sh "$COPY" > "$LOG" 2>&1; rc=$? ;;
  esac
  # Whatever still listens on this check's CDP port was started by it: the
  # port was read free above (cdp_taken), so this ends only its own Chrome,
  # by pid. The 0.19.11 release run left four headless Chromes behind (the
  # arms with no end_chrome), each holding a profile of about 70 MB in
  # $TMPDIR, and one made the next run's check-popout move its port.
  for p in $(lsof -nP -t -iTCP:"$CDP" -sTCP:LISTEN 2>/dev/null); do kill "$p" 2>/dev/null; done
  verdict="$(grep -E '^(PASS|FAIL)|PASS ·|FAIL ·|✗ · FAIL' "$LOG" | tail -1 | cut -c1-80)"
  [ $rc -eq 124 ] && verdict="stopped at its time limit ($LIMIT s)"
  [ "$c" = hide ] && [ $rc -eq 0 ] && verdict="PASS · ran to its last step (it asserts nothing; read its steps in the log)"
  reds="$(grep -c '✗' "$LOG")"
  [ $rc -eq 0 ] && [ "$reds" -eq 0 ] || red=$((red + 1))
  echo "check-$c · exit $rc · ✓ $(grep -c '✓' "$LOG") ✗ $reds · ${verdict:-no verdict line} · load $(/usr/sbin/sysctl -n vm.loadavg)"
  grep '✗' "$LOG" | head -5 | cut -c1-220 | sed 's/^/    /'
  [ $rc -eq 3 ] && { echo "    did not finish:"; tail -4 "$LOG" | sed 's/^/    /'; }
done
echo "### $((n - red)) of $n passed · logs $OUT"
[ $red -eq 0 ]
