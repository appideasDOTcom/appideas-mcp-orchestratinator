#!/bin/bash
# two-apps.sh [step.mjs ...]: an owner and a guest from nothing, then the steps named (files.mjs when none is).
# Two people on the LOCAL dev service, each signed in by a Key (no browser, no mail), a hidden scratch app each, the
# owner's building shared, the guest in it, and a real Claude Code desk on each side. 2 minutes, and each step's own.
# Ask the service's owner for http://localhost:8780 first (theirs to start and stop). It uses the desktop repo's kit
# (mac-tools/phone-pass), its build copy, and the scratch app r17a's Claude sign-in. On any exit it quits both apps
# by pid, clears both people and deletes what it made; the logs and shots stay in the folder it names.
set -u -o pipefail
H="$(cd "$(dirname "$0")" && pwd -P)"; N="$(cd "$H/../../../.." && pwd)"; . "$H/../../../scripts/node-floor.sh" || exit 2
for v in $(env | grep -o '^ORCH_[A-Z_]*'); do unset "$v"; done; export ORCH_ADDONS_LIST=off   # the host and desks would read them
export SVC=http://localhost:8780 WALK_SERVICE=http://localhost:8780 REPO="$N/orchestratinator-desktop" TMPDIR="$(getconf DARWIN_USER_TEMP_DIR)"
PEOPLE="$N/orchestratinator-service/.claude/skills/live-dev-service/walk.sh"; KEYS="$HOME/.config/orchestratinator"
[ $# -gt 0 ] || set -- files.mjs; for f in "$@"; do [ -f "$H/$f" ] || { echo "no step $f beside this file"; exit 2; }; done
S="$(cd "${TMPDIR}orch-desktop-scratch" && pwd -P)"; own=twoapps-own gst=twoapps-gst app=twoapps-app mail=twoapps-guest@example.test
L="$(cd "$(mktemp -d "${TMPDIR}two-apps.XXXXXX")" && pwd -P)"; K="$L/k/kit"; export WALK_DIR="$L/" OR5_SAVED="$K/quiet/saved" OWNER_DIR="$L/owner-desk" PARTNER_DIR="$L/partner-desk"
say() { echo "$(date +%T) $*"; }; die() { echo "✗ $*"; exit 1; }
for x in "$S/$own" "$S/$gst" "$S/$app" "$KEYS/$own" "$KEYS/$gst"; do [ -e "$x" ] && die "$x is there already"; done
[ -d "$S/r17a/claude" ] || die "no signed-in scratch app r17a"; [ -d "${TMPDIR}orch-desktop-copy/node_modules" ] || die "no desktop build copy (npm run copy there)"
for p in 9361 9362 6341 6342; do lsof -nP -iTCP:$p -sTCP:LISTEN >/dev/null && die "something listens on $p"; done
curl -sf -m 5 $SVC/v1/health >/dev/null || die "no dev service at $SVC"
finish() {
  code=$?; trap - EXIT INT TERM; say "cleaning up"
  for n in $own $gst; do p="$(cat "$S/$n/app.pid" 2>/dev/null)"; [ -n "$p" ] && ps -p "$p" -o command= | grep -qF "$S/$n/" && kill "$p"; done
  for _ in $(seq 45); do pgrep -f -- "$S/twoapps-" >/dev/null || break; sleep 1; done
  left="$(pgrep -fl -- "$S/twoapps-" | cut -c1-120)"; [ -z "$left" ] || { echo "✗ STILL RUNNING: $left"; code=1; }
  for k in $gst $own; do [ -s "$KEYS/$k" ] && { "$PEOPLE" clear $k > "$L/clear-$k.log" 2>&1; grep -q 'now answers 401' "$L/clear-$k.log" && rm -f "$KEYS/$k" "$KEYS/$k.join" || { echo "✗ $k NOT CLEARED: $L/clear-$k.log"; code=1; }; }; done
  [ -n "$left" ] || rm -rf "${S:?}/$own" "${S:?}/$gst" "${S:?}/$app" "${L:?}/k"
  echo "logs and shots: $L"; exit $code
}
trap finish EXIT; trap 'exit 130' INT TERM
launch() { # <name> <devtools> <board port> <computer's name>
  mkdir -p "$S/$1/profile"; echo "{\"boardMode\":\"built-in\",\"moveDeclined\":true,\"hostName\":\"$4\"}" > "$S/$1/profile/settings.json"; echo "$3" > "$S/$1/port"
  node "$K/putkeys.cjs" "$S/$1/profile/credentials.json" "service-key $SVC=$KEYS/$1" >/dev/null
  SHELL="$K/stub/shell" "$S/$app/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron" -r "$K/quiet.cjs" "$S/$app" --remote-debugging-port="$2" --remote-debugging-address=127.0.0.1 \
    --user-data-dir="$S/$1/profile" --start-hidden --tray=stand-in --board-port="$3" --hand-installed-host="$S/$1/no-hand-installed-host.json" --use-mock-keychain --local-board=http://127.0.0.1:9 \
    --claude-config-dir="$S/r17a/claude" --open-urls-to="$S/$1/opened-urls.txt" --update-feed=http://127.0.0.1:9 --service="$SVC" -ApplePersistenceIgnoreState YES > "$L/$1.log" 2>&1 < /dev/null &
  echo $! > "$S/$1/app.pid"
}
up() { for _ in $(seq 90); do curl -sf -m 2 "127.0.0.1:$1/health" >/dev/null && return; sleep 1; done; die "no board on $1"; }

say "the kit, two people, two apps"; mkdir -p "$OWNER_DIR" "$PARTNER_DIR"
(cd "$REPO" && zsh docs/plan/mac-tools/phone-pass/kit.sh "$L/k") | tail -1 | grep 'bad=0' || die "the kit"
"$PEOPLE" mint $own "Twoapps Owner" && "$PEOPLE" mint $gst "Twoapps Guest" $mail || die "mint"
cp -Rc "${TMPDIR}orch-desktop-copy" "$S/$app" || die "the app's copy"
launch $own 9361 6341 "Owner Mac"; launch $gst 9362 6342 "Guest Mac"; up 6341; up 6342
node "$K/share12.mjs" 9361 > "$L/share.log"; building="$(grep '^{' "$L/share.log" | jq -r '.buildings[0].id')"
for _ in $(seq 60); do board="$(curl -s -H "authorization: Bearer $(cat "$KEYS/$own")" $SVC/v1/boards | jq -r '[.boards[]|select(.online)][0].id // empty')"; [ -n "$board" ] && break; sleep 2; done
say "app $(jq -r .version "$S/$app/package.json"), board ${board:-none}, building $building"; [ -n "$board" ] || die "the owner's board never connected"
"$PEOPLE" join $own "$board" "$building" $mail && "$PEOPLE" accept $own $gst || die "join"
sleep 8; cd "$H"; say "the guest opens the owner's floor"; node invitee-open.mjs 9362 $gst | cut -c1-200
say "a desk on each side"; node desks.mjs 9361 9362 | tail -1
red=0
for f in "$@"; do
  say "$f"; node "$f" 9361 9362 2>&1 | tee "$L/${f%.mjs}.log"; grep -q '^PASS' "$L/${f%.mjs}.log" || { red=1; say "✗ $f did not pass"; }
done
exit $red
