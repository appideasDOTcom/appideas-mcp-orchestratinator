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
Stock Fedora GNOME has no tray (no StatusNotifierWatcher). Not read yet: a
password-login VM (`--password-login`, built but never run), a desk taken
(Claude Code on a VM needs a person's browser sign-in), x64.
