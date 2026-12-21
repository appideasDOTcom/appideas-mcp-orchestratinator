#!/usr/bin/env bash
# Core's Linux handoffs (Open in Claude, Open in VS Code) on a real desktop,
# from this tree's host/claude.js, on one of the Tart VMs. What it proves is
# core's half: which terminal opens, that it runs `claude --resume <id>` in
# the desk's folder, and what Open in VS Code says. A real Claude Code and the
# real app are the desktop repo's phase-2 walk.
#
#   ./handoff-walk.sh ubuntu|kubuntu|fedora [terminal|editor|both]
#
# Every trap from its first run (coordinator, 2026-12-09) is handled here:
#   - the VM must already be running (`linux-vms.sh run <vm> --vnc`) with a
#     desktop session on seat0 (log in first on a password-login VM);
#   - the program runs with the session's own variables from
#     `systemctl --user show-environment`, since an ssh shell has none, and
#     Electron apps exit "Missing X server" without DISPLAY and XAUTHORITY;
#   - the stand-in claude is in a folder of its own, first on PATH, never at
#     ~/.local/bin/claude, which is a link into Claude Code's own install;
#   - everything it put on the VM goes at the end, and the disk is synced,
#     because `tart stop` is a hard stop;
#   - the stand-ins are ended by the pids they wrote, never by a pattern.
# Take the run slot for it, and read the screen with the desktop repo's
# docs/plan/linux-tools/vnc-shot.mjs (one frame; it can read black after an
# auto-login boot: then the process list below is the proof).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
VM="${1:?say ubuntu, kubuntu or fedora}"; WHAT="${2:-both}"
S="$HERE/linux-vms.sh"
NODE_V=v24.22.2
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT

# Node for linux-arm64, checked against nodejs.org's own sums.
cd "$WORK"
curl -fsSLO "https://nodejs.org/dist/$NODE_V/node-$NODE_V-linux-arm64.tar.xz"
curl -fsSL "https://nodejs.org/dist/$NODE_V/SHASUMS256.txt" | grep "linux-arm64.tar.xz" | shasum -a 256 -c - >/dev/null
tar czf host.tgz -C "$ROOT" host
cat > try.mjs <<'JS'
const W = await import(process.env.HOME + '/hw/core/host/claude.js');
const id = 'aaaaaaaa-1111-2222-3333-444444444444';
const r = process.argv[2] === 'editor' ? await W.openInEditor({ sessionId: id })
  : await W.openInTerminal({ cwd: process.env.HOME + '/hw/my desk', sessionId: id });
console.log(process.argv[2], JSON.stringify(r));
JS
for f in "node-$NODE_V-linux-arm64.tar.xz" host.tgz try.mjs; do "$S" copy "$VM" "$f" >/dev/null; done

"$S" ssh "$VM" "NODE_V=$NODE_V WHAT=$WHAT bash -s" <<'REMOTE'
set -e
H=~/hw; rm -rf "$H"; mkdir -p "$H/core" "$H/bin" "$H/my desk"
tar xf ~/node-$NODE_V-linux-arm64.tar.xz -C "$H"; tar xzf ~/host.tgz -C "$H/core" 2>/dev/null; mv ~/try.mjs "$H/"
rm -f ~/node-$NODE_V-linux-arm64.tar.xz ~/host.tgz
printf '%s\n' '#!/bin/sh' 'printf "cwd=%s args=%s\n" "$(pwd)" "$*" >> "$HOME/hw/claude-ran.txt"' 'echo "stand-in claude (handoff-walk)"; echo $$ >> "$HOME/hw/claude.pids"; exec sleep 600' > "$H/bin/claude"
chmod +x "$H/bin/claude"
export XDG_RUNTIME_DIR=/run/user/1000 DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus
eval "export $(systemctl --user show-environment | grep -E '^(DISPLAY|XAUTHORITY|WAYLAND_DISPLAY|XDG_CURRENT_DESKTOP|XDG_SESSION_TYPE|PATH)=' | tr '\n' ' ')"
# The terminal runs a login shell, which reads ~/.bash_profile when there is
# one (Fedora) and ~/.profile otherwise (Ubuntu, Kubuntu), and may put its own
# folders first. So the stand-in's folder goes at the end of each, for this
# walk only, and each is put back after.
for f in ~/.profile ~/.bash_profile; do
  [ -f "$f" ] || continue
  cp "$f" "$H/$(basename "$f").bak"
  echo "export PATH=\"$H/bin:\$PATH\"  # handoff-walk" >> "$f"
done
export PATH="$H/bin:$PATH" SHELL="$(getent passwd "$USER" | cut -d: -f7)"
echo "desktop=$XDG_CURRENT_DESKTOP display=${DISPLAY:-none}"
N="$H/node-$NODE_V-linux-arm64/bin/node"
case "$WHAT" in terminal|both) "$N" "$H/try.mjs" terminal; sleep 5;; esac
case "$WHAT" in editor|both) "$N" "$H/try.mjs" editor;; esac
echo "--- what the stand-in claude ran:"; cat "$H/claude-ran.txt" 2>/dev/null || echo "(nothing)"
echo "--- terminal processes:"; pgrep -af '[p]tyxis|[k]onsole|[g]nome-terminal|[k]gx|[x]term' | cut -c1-160 || true
# Clean up: the stand-in, the windows it is in, and everything this put here.
# By the pids the stand-ins wrote, each still its own `sleep 600`: never a
# match on a command line (CLAUDE.md, "On this machine").
for p in $(cat "$H/claude.pids" 2>/dev/null); do
  if ps -p "$p" -o args= 2>/dev/null | grep -q '^sleep 600'; then kill "$p" || true; fi
done
for f in ~/.profile ~/.bash_profile; do
  b="$H/$(basename "$f").bak"; [ -f "$b" ] && cp "$b" "$f"
done
rm -rf "$H"; sync; echo "--- cleaned"
REMOTE
