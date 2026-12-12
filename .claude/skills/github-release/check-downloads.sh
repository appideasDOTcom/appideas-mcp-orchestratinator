#!/bin/sh
# Are the public downloads this version? Reads headers and the two update feeds
# only; downloads no app. Usage: check-downloads.sh <x.y.z>
V="${1:?usage: check-downloads.sh <x.y.z>}"
B=https://appideas-mcp-orchestratinator-release.sfo3.cdn.digitaloceanspaces.com/desktop-app
bad=0
for f in darwin/arm64/Orchestratinator-arm64.dmg win32/x64/Orchestratinator-Setup.exe install-linux.sh \
         linux/x64/Orchestratinator-x64.AppImage linux/arm64/Orchestratinator-arm64.AppImage; do
  h=$(curl -sI "$B/$f" | tr -d '\r')
  code=$(printf '%s\n' "$h" | awk 'NR==1{print $2}')
  when=$(printf '%s\n' "$h" | sed -n 's/^[Ll]ast-[Mm]odified: //p')
  [ "$code" = 200 ] && m=ok || { m=BAD; bad=1; }
  echo "$m  $f  $code  $when"
done
mac=$(curl -s "$B/darwin/arm64/RELEASES.json" | sed -n 's/.*"currentRelease": *"\([^"]*\)".*/\1/p')
[ "$mac" = "$V" ] && m=ok || { m=BAD; bad=1; }
echo "$m  macOS update feed names ${mac:-nothing}"
if curl -s "$B/win32/x64/RELEASES" | command grep -qF "Orchestratinator-$V-full.nupkg"; then echo "ok  Windows update feed names $V"
else echo "BAD  Windows update feed does not name $V"; bad=1; fi
echo "The Linux files carry no version here: read their upload time against the others'."
[ $bad = 0 ] && echo PASS || echo FAIL
exit $bad
