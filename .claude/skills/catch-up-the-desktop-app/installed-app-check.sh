#!/bin/bash
# Is the INSTALLED desktop app, as it runs now, the Orchestratinator of <ref>?
#
#   .claude/skills/catch-up-the-desktop-app/installed-app-check.sh [<ref>] [<app>]
#     <ref>  a tag or commit in this repo (default: the newest v* tag)
#     <app>  default /Applications/Orchestratinator.app
#
# Reads only. What it reads, in order:
#  1. the app's own version (Info.plist);
#  2. every file under host/, src/ and plugin/ at <ref> against the copy
#     packed in the app's app.asar (or app.asar.unpacked), by sha256;
#  3. the page files the running board on 6724 serves against <ref>;
#  4. /health's version;
#  5. when the app, the board/host utility processes and each desk's
#     Claude Code (a `--input-format stream-json` child of the app's host)
#     started, against when app.asar was written. A desk older than the
#     install is a process the old host left; a board or host older than it
#     is the old code still running.
#
# Why not app-pin-check.sh: that one reads the desktop REPO's node_modules,
# which is whatever its last `npm install` left (on 2026-12-02 it read
# 58a648f, a month old, as "34 of 47 files differ" while the installed app
# was exactly v0.17.3). That answers "what will the next build pack", not
# "what is costmo running". This answers the second, which is what he asks
# after "I updated and reloaded the app".
set -u
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
. "$REPO/scripts/node-floor.sh" >/dev/null || exit 2
cd "$REPO" || exit 2
REF="${1:-$(git tag --list 'v*' --sort=-v:refname | head -1)}"
APP="${2:-/Applications/Orchestratinator.app}"
ASAR_TOOL="$REPO/../orchestratinator-desktop/node_modules/@electron/asar/bin/asar.mjs"
BOARD="http://127.0.0.1:6724"
RES="$APP/Contents/Resources"
fail=0
echo "### installed app $APP against $REF ($(git rev-parse --short "$REF^{commit}"), tree $(git rev-parse --short "$REF^{tree}"))"
echo "app version: $(defaults read "$APP/Contents/Info.plist" CFBundleShortVersionString 2>/dev/null || echo '?')"

[ -f "$ASAR_TOOL" ] || { echo "no asar tool at $ASAR_TOOL (the desktop repo's node_modules)"; exit 2; }
X="$(mktemp -d "${TMPDIR:-/tmp}/installed-app.XXXXXX")"; trap 'rm -rf "$X"' EXIT
node "$ASAR_TOOL" extract "$RES/app.asar" "$X/out" >/dev/null 2>&1
CORE="$(find "$X/out" -type d -path '*node_modules/appideas-mcp-orchestratinator' | head -1)"
[ -n "$CORE" ] || { echo "no appideas-mcp-orchestratinator inside app.asar"; exit 2; }
REL="${CORE#$X/out/}"
n=0; d=0
for f in $(git ls-tree -r --name-only "$REF" -- host src plugin); do
  n=$((n+1)); want="$(git show "${REF}:$f" | shasum -a 256)"
  if [ -f "$CORE/$f" ]; then got="$(shasum -a 256 < "$CORE/$f")"
  elif [ -f "$RES/app.asar.unpacked/$REL/$f" ]; then got="$(shasum -a 256 < "$RES/app.asar.unpacked/$REL/$f")"
  else echo "  MISSING in the app: $f"; d=$((d+1)); continue; fi
  [ "$got" = "$want" ] || { echo "  DIFFERS: $f"; d=$((d+1)); }
done
echo "packed core: $n files at $REF, $d not the same"; [ "$d" -eq 0 ] || fail=1

if curl -s -m 3 -o /dev/null "$BOARD/health"; then
  echo "board /health: $(curl -s -m 3 "$BOARD/health" | python3 -c 'import json,sys; h=json.load(sys.stdin); print(h.get("version"), "protocol", h.get("protocol"))')"
  for f in floor.js app.js styles.css index.html hub.js; do
    a="$(curl -s -m 5 "$BOARD/$f" | shasum -a 256)"; b="$(git show "${REF}:src/ui/$f" | shasum -a 256)"
    [ "$a" = "$b" ] && echo "  served $f: same" || { echo "  served $f: DIFFERS"; fail=1; }
  done
else
  echo "board on 6724 does not answer (the app is not running, or restarting)"; fail=1
fi

INST="$(stat -f %m "$RES/app.asar")"
echo "app.asar written $(date -r "$INST" '+%Y-%m-%d %H:%M:%S')"
# ps lstart -> epoch, one line a process: pid ppid epoch command
ps -Ao pid=,ppid=,lstart=,command= | python3 -c '
import sys, time, re
inst = int(sys.argv[1]); app = sys.argv[2]
rows = []
for line in sys.stdin:
    p = line.split(None, 7)
    if len(p) < 8: continue
    pid, ppid = p[0], p[1]
    t = int(time.mktime(time.strptime(" ".join(p[2:7]), "%a %b %d %H:%M:%S %Y")))
    rows.append((pid, ppid, t, p[7].rstrip()))
mine = {pid for pid, _, _, c in rows if c.startswith(app)}
bad = 0
def say(what, pid, t):
    global bad
    old = t < inst
    bad += old
    at = time.strftime("%H:%M:%S", time.localtime(t))
    note = "  OLDER THAN THE INSTALL" if old else ""
    print("  " + what + " pid " + pid + " started " + at + note)
for pid, ppid, t, c in rows:
    if c == app + "/Contents/MacOS/Orchestratinator": say("app", pid, t)
    elif pid in mine and "node.mojom.NodeService" in c: say("board/host utility", pid, t)
hosts = {pid for pid, _, _, c in rows if pid in mine and "node.mojom.NodeService" in c}
desks = [(pid, t, c) for pid, ppid, t, c in rows if ppid in hosts and "stream-json" in c]
for pid, t, c in desks:
    m = re.search(r"--resume (\S+)", c)
    say("desk " + (m.group(1)[:8] if m else "(new)"), pid, t)
print(f"  {len(desks)} desk process(es) under the app host")
sys.exit(1 if bad else 0)
' "$INST" "$APP" || fail=1

[ "$fail" -eq 0 ] && echo "OK: the installed app is $REF and everything running started after it" || echo "NOT OK: read the lines above"
exit "$fail"
