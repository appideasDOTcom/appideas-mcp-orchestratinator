---
name: linux-vms
description: Make, run and throw away the Linux desktop VMs the Linux desktop app is tested on — Ubuntu 26.04 (GNOME + Ubuntu's tray extension), Kubuntu 26.04 (Plasma 6) and Fedora Workstation (plain GNOME, no tray, SELinux; stands in for Red Hat) — each from one command, headless, from the distribution's own cloud image under Tart on this Mac. Use before any Linux desktop-app reading, when a VM was deleted for disk space, when a VM needs a password login (the keyring branch), and to read a VM's screen without a window on costmo's screen.
---

# Linux desktop VMs

`linux-vms.sh` (beside this file) is the whole rig. Its header lists the
commands and says why it is built this way. In short:

```
./linux-vms.sh create ubuntu|kubuntu|fedora|all [--password-login]   # 10-25 min each, headless
./linux-vms.sh run <vm> --vnc          # headless; VNC URL in ~/.cache/orch-linux-vms/orch-<vm>-vnc.log
./linux-vms.sh ssh <vm> ['cmd']        # user orch / orch, sudo without a password
./linux-vms.sh copy <vm> FILE          # to ~/ in the VM
./linux-vms.sh stop <vm> | delete <vm>|all | purge | list
```

costmo's rulings behind it (2026-12-09, meeting room 76):
- **One CLI command makes each VM, and they are deleted and remade often**
  (disk is short on this Mac from mobile work). So every VM is a stock
  install from the cloud image, never a hand-tuned one.
- **Tart, not UTM** (UTM cannot create a VM from the command line). Tart is
  `brew install openai/tools/tart` after `brew trust openai/tools` (it moved
  from cirruslabs); `qemu` for qemu-img.
- **Fedora proves Red Hat.** Ubuntu and Kubuntu were the first two.
- **Never `run` without `--vnc` from an agent**: without it Tart opens a
  window on costmo's screen, and a test window must never take focus there.
- One VM at a time (16 GB of RAM); take the channel's run slot for it.

What was learned building it, each now in the script:
- cloud-init powers the VM off whether its commands worked or not, so
  "ready" is read over ssh: the marker `/var/lib/orch-vm-ready` AND a
  graphical session on seat0 (`verify`). Fedora once read ready with no GNOME:
  `set -e` ignores a failure left of `&&`, and dnf had met DNS not yet up.
- A desktop's NetworkManager asks DHCP with its own client id, so the VM came
  back on an address `tart ip` (by MAC) did not know. The VMs set
  `ipv4.dhcp-client-id=mac`; `vm_ip` also falls back to macOS's lease file
  by hostname (Ubuntu and Kubuntu built on 12-09 predate the fix).
- Bash reads a script as it runs, so everything is inside `main`.
- **Reading a VM's screen**: desktop-dev-2's `vnc-shot.mjs` (the desktop repo's
  `docs/plan/linux-tools/`, beside its check scripts) with one frame. Tart's VNC answers the
  first full-screen request and not later ones while nothing changes, so a
  multi-frame client hangs; the black frames first seen were that, not the VM.

What the VMs showed on 2026-12-09 (the AppImage, fresh profile, no flags):
Ubuntu and Kubuntu need the Chromium sandbox off (AppArmor's userns
restriction; the app's launcher does it), Fedora keeps it. None has an
unlocked keyring under auto-login, so the app's 0600 file is used; Kubuntu's
closed KWallet hung Chromium's Secret portal until the app switched it off.
Stock Fedora GNOME has no tray (no StatusNotifierWatcher).

Read since, in the 0.18.2 round (2026-12-09; the desktop repo's
`docs/plan/phase-5-windows-linux.md` has the readings):
- **orch-ubuntu is a password-login build now** (the keyring branch).
  Log in over VNC with the desktop repo's `docs/plan/linux-tools/vnc-type.mjs`:
  `click:960,490 sleep:2500 text:orch key:Return`. A first try can land
  before the greeter is ready; read `loginctl list-sessions` for a seat0
  session, and send it again if there is none.
- **A desk taken on a VM, with a real Claude Code**: costmo's token from
  `claude setup-token`, kept on this Mac at
  `~/.orchestratinator/linux-vm-token` (0600). On a VM it goes into
  `~/.claude/.credentials.json`; the app does not pass
  `CLAUDE_CODE_OAUTH_TOKEN` through. Never in a repo or a log.
- **x64 cannot run under Tart.** It was proven in Docker on this Mac:
  `qemu-x86_64-static ./<x64>.AppImage` called explicitly (binfmt's magic
  match fails on the AppImage header) with `APPIMAGE_EXTRACT_AND_RUN=1`,
  under xvfb.
- **A play copy for costmo** (he asked to try the app himself): `tart clone
  orch-ubuntu orch-play && tart set orch-play --random-mac`, then `tart
  run orch-play` *with* its window (his, so it may take focus). Put the
  newest AppImage over `~/Applications/Orchestratinator.AppImage` and start
  it once from the session, so its app-grid entry exists before he looks.
  Hold other VM runs while it runs (16 GB, 8 GB a VM), and `tart delete
  orch-play` when he is done.
- **Core's handoffs on a real desktop**: `handoff-walk.sh` beside this
  file (Open in Claude and Open in VS Code, a stand-in claude, cleaned up
  after).

Two traps from core's handoff walk (coordinator, 2026-12-09, 0.18.2):
- **An ssh shell is not the desktop session.** Start a GUI program from
  ssh with the session's own variables, read from the user manager:
  `export XDG_RUNTIME_DIR=/run/user/1000
  DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus; eval "export
  $(systemctl --user show-environment | grep -E
  '^(DISPLAY|XAUTHORITY|WAYLAND_DISPLAY|XDG_CURRENT_DESKTOP)=' | tr '\n'
  ' ')"`. With WAYLAND_DISPLAY alone, Electron apps (VS Code, the app)
  exit "Missing X server or $DISPLAY", and XWayland's auth file is
  per-session (`/run/user/1000/.mutter-Xwaylandauth.*`).
- **`~/.local/bin/claude` is a link into `~/.local/share/claude/versions/`**
  once the app has installed Claude Code. Writing a stand-in to that path
  replaces the real binary. A stand-in goes in a folder of its own, put
  first on PATH. And a stand-in that sleeps outlives the walk: its
  orphans held the app's DevTools port and mount for the next agent.
  Kill it, and delete what the walk left (`~/core`, Node, scratch
  folders), before RELEASED.
- The VNC reader gave black 1280×720 frames on Kubuntu and Fedora right
  after a boot with auto-login, and a real frame on Ubuntu after a
  password login. Where it reads black, prove a window by its process
  (`pgrep -af`) and what it ran, and say which you used.
- **`tart stop` is a hard stop, and loses what the guest had not
  flushed.** A cleanup's deletes came back after a stop and restart,
  twice, while files written long before a stop had stuck. `stop` now
  runs `sync` over ssh first. Still prove a cleanup by starting the VM
  again and looking.
- **A cleanup over ssh ends what it started by the pid it wrote**
  (handoff-walk.sh's stand-ins write theirs). `pkill -f "<words>"` there
  also killed the ssh shell whose command line held the words, and
  everything after it never ran.

## The app's Settings on Linux, by mouse and by DevTools (2026-12-16, 0.19.4)

`settings-walk.mjs` beside this file; its header has the steps. About 45
minutes with the update in place from the last release, which is the desktop
repo's `vm-walk.sh` (its real-machine-proofs skill). In order: `vm-walk.sh up`,
`signin`, `install <last>`, `feed <this>` **before** the app starts (a feed
that comes up later is read minutes later), `vm.py start`, `seat`, `ask`,
`next`, `act`, `quit`, `start`, then this script, then `signout`, `nofeed`,
`down`.

- **Pictures found what DevTools could not.** The Settings window ran off the
  bottom of the screen on Sharing, and every reading over DevTools was right.
  Wayland ignores a program that moves its own window, and what Electron says
  the frame takes leaves out Ubuntu's title bar. Open Settings by its ⚙ with
  no DevTools attached, press each tab, and look.
- **A DevTools client that sets a viewport resizes the real window.** The
  first walk had that and looked like the fault it then found.
- **A question (Move seat) and a file chooser (Export, Recover) are system
  windows**: not in the page, only in the picture, pressed by `mouse click:`.
- **The move question needs the seat to be somewhere else.** Ask membership
  for a plan of its own with one seat, by `send_file`, and service-dev to give
  that seat to a made-up computer with one invited person. "linux back" put it
  there again for a second try.
- **A first login by a headless browser is stopped by the website's
  reCAPTCHA.** Use a test person whose browser session is already saved.

## A short repeat after a late change (2026-12-16, the 0.19.4 QA round)

`name-rows.mjs` beside this file: plan key, then browser sign-in, reading
"Your name" and its Change. About 6 minutes with the VM stopped at the start.
It imports the desktop repo's walk library, written out by its
`service-walks/accounts-kit.sh` to `/tmp/w194`.

- **Without `vm-walk.sh signin` the app stays on its first-run screen** and no
  board window opens, so nothing can be pressed. Sign in first, `signout` after.
- **Run with `SHOWN=1`**: the library otherwise sets a viewport, which resizes
  the real window (above).
- **With a plan key active, About has no browser link.** A browser sign-in is
  Sign out, then Connect to appideas.com.
- **Everything it leans on is deleted when a round closes**: the VM, the
  library in `/tmp/w194`, the test plan's env file
  (`~/.config/orchestratinator/v34-walk.env`, from membership) and the saved
  browser session (`/tmp/w194/state-buyer.json`; without one the website's
  reCAPTCHA stops the sign-in). Next time: `linux-vms.sh create ubuntu
  --password-login`, run the desktop's `accounts-kit.sh`, and ask membership
  for a plan and desktop-dev for a saved session before taking the slot.
- The desktop's build for a patch not yet committed is not in `out/`:
  copy it in by `scp` and check its sha256 inside the VM.

## A dialog of the host's, walked with real presses (2026-12-21, 0.19.11)

The Linux folder picker (`host/dialog.js`, zenity) was walked on Kubuntu
26.04 and Fedora 45 by a helper, with nothing on the Mac's screen. What
it took:

- **The code under test goes in by copy**: `host/` into the VM, Node 24
  from a nodejs.org linux-arm64 tarball in the user's home (31 MB), and a
  small script that calls `hasDialog()`, `dialogBackend()`,
  `openFolderDialog(start)` and awaits `done`, as `pick()` in
  `host/index.js` does. Compare the copied file's sha256 with the tree's.
- **Start it in the session's environment, detached**: over ssh there is
  no display, and the host then says it has no dialog. Read
  `WAYLAND_DISPLAY`, `DISPLAY`, `XDG_RUNTIME_DIR`,
  `DBUS_SESSION_BUS_ADDRESS` (and `XAUTHORITY`, `XDG_CURRENT_DESKTOP` on
  GNOME) from `systemctl --user show-environment`, then `setsid nohup …
  < /dev/null`.
- **Stock Kubuntu and stock Fedora have no zenity.** `apt-get install
  zenity` or `dnf -y install zenity` (19 s) for the walk, and report the
  stock reading first: it is the designed fallback.
- **Focus.** Plasma: a KWin script over `qdbus6` printing
  `workspace.activeWindow` and the stacking order. GNOME:
  `org.gnome.Shell.Eval` answers `(false, '')` and `Introspect.GetWindows`
  is denied, so read a screenshot (the app's title bar goes grey) and send
  a key with no click first to see where it lands. GNOME draws the dialog
  only after about 3.7 s.
- **Input.** Plasma: `ydotool` with `ydotoold` as root and its socket
  owned by the user, key codes only (arrows and Enter; it cannot type
  "Ü"). `wtype` fails: "Compositor does not support the virtual keyboard
  protocol". Either desktop: the desktop repo's `vnc-type.mjs` over
  Tart's VNC for clicks and keys (it has no Right arrow; a copy in /tmp
  with keysym 0xff53 added).
- **Screenshots.** The VNC reader gives a black frame while the screen is
  locked and real frames after one pointer event; `spectacle -b` over ssh
  gives a white picture. A VM locks itself: switch auto-lock off first,
  or use the lock as the locked-screen reading.
- **`linux-vms.sh delete` refuses a running VM**: `stop`, then `delete`,
  then `tart list` to see it gone. One VM at a time; hand each over on
  the board ("Kubuntu free") and post the delete.
- **A VM's desktop install is a download**: 1,427 packages for Fedora's.
  On a slow day here (40–110 KB/s) that was two hours; say so and release
  the run slot meanwhile.
