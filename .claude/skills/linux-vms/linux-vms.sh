#!/bin/bash
# Linux desktop VMs for testing the Orchestratinator on Linux, made from one command.
#
#   ./linux-vms.sh create <vm>|all [--password-login]
#                                      build (or rebuild) a VM, headless; nothing on screen.
#                                      --password-login: no auto-login, so the desktop stops at the
#                                      login screen and the login keyring is unlocked by the password,
#                                      as on most people's machines (the keyring branch).
#   ./linux-vms.sh run <vm> [--vnc]    open the VM's desktop in a window (--vnc: no window; for agents)
#   ./linux-vms.sh stop <vm>
#   ./linux-vms.sh ssh <vm> [cmd]      a shell (or one command) in a running VM
#   ./linux-vms.sh copy <vm> FILE      copy a file to ~/ in a running VM
#   ./linux-vms.sh delete <vm>|all     remove the VM(s)
#   ./linux-vms.sh purge               remove the VMs and the downloaded images
#   ./linux-vms.sh list
#
# <vm> is ubuntu (26.04, GNOME with Ubuntu's tray extension), kubuntu (26.04, Plasma 6) or
# fedora (Fedora Workstation: plain GNOME with no tray extension, SELinux enforcing; it stands
# in for Red Hat, costmo 2026-12-09).
#
# Why it is built this way (costmo, 2026-12-09):
# - Disk is short on this Mac (mobile builds), so VMs are deleted and remade often. Each one is
#   made from the distribution's own cloud image, so it is a stock install every time.
# - Tart, not UTM: UTM cannot create a VM from the command line. Tart's ready-made Ubuntu images
#   stop at 24.04, so the cloud image (qcow2) is converted to Tart's raw disk with qemu-img.
# - The desktop is installed by cloud-init on the first boot, with the VM headless, and the VM
#   powers itself off when it is done. A test window never takes focus on the operator's screen.
# - Nothing the app should install itself is preinstalled (no node, no libfuse2, no keyring
#   tweaks): the VMs are what a person who just installed Ubuntu or Kubuntu has.
#
# Login: user orch, password orch (auto-login on the desktop, unless --password-login).

set -euo pipefail

UBUNTU=resolute             # Ubuntu 26.04 LTS
FEDORA_RELEASES=https://dl.fedoraproject.org/pub/fedora/linux/releases
CACHE="${ORCH_VM_CACHE:-$HOME/.cache/orch-linux-vms}"
PREFIX=orch-
DISK_GB=30
CPUS=4
MEMORY_MB=8192
BUILD_TIMEOUT_S=5400

KEY="$CACHE/id_ed25519"   # this rig's own key, never one of the operator's
SSH_OPTS=(-i "$KEY" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR)

die() { echo "linux-vms: $*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "$1 is not installed ($2)"; }
need tart "brew install openai/tools/tart"
need qemu-img "brew install qemu"

kinds() {
  case "${1:-}" in
    all) echo ubuntu kubuntu fedora ;;
    ubuntu|kubuntu|fedora) echo "$1" ;;
    *) die "say ubuntu, kubuntu, fedora or all" ;;
  esac
}

# The address a running VM answers ssh on: tart's (by MAC) when it answers, else the newest
# DHCP lease macOS gave under the VM's hostname, which is the kind (a VM built before the
# NetworkManager fix above asks under another ID).
vm_ip() {
  local kind=$1 ip
  ip=$(tart ip "$PREFIX$kind" --wait "${2:-60}" 2>/dev/null) || return 1
  for _ in $(seq 30); do
    nc -z -G 2 "$ip" 22 2>/dev/null && { echo "$ip"; return; }
    local leased
    leased=$(awk -v k="$kind" '/^\{/{ip="";name="";l=""} /ip_address=/{split($0,a,"=");ip=a[2]} /name=/{split($0,a,"=");name=a[2]} /lease=/{split($0,a,"=");l=a[2]} /^\}/{if(name==k) print l, ip}' /var/db/dhcpd_leases 2>/dev/null | sort -r | head -1 | cut -d" " -f2)
    [[ -n $leased ]] && nc -z -G 2 "$leased" 22 2>/dev/null && { echo "$leased"; return; }
    sleep 3
  done
  return 1
}

exists() { tart list --quiet 2>/dev/null | grep -qx "$PREFIX$1"; }

# The newest Fedora release that publishes an aarch64 cloud image, and that image's address.
fedora_url() {
  local v file
  for v in $(curl -fsL "$FEDORA_RELEASES/" | grep -oE 'href="[0-9]+/"' | grep -oE '[0-9]+' | sort -rn | head -3); do
    file=$(curl -fsL "$FEDORA_RELEASES/$v/Cloud/aarch64/images/" | grep -oE 'Fedora-Cloud-Base-Generic-[^"]*aarch64\.qcow2' | head -1) || true
    [[ -n $file ]] && { echo "$FEDORA_RELEASES/$v/Cloud/aarch64/images/$file"; return; }
  done
  die "found no Fedora aarch64 cloud image under $FEDORA_RELEASES"
}

fetch_image() {
  local kind=$1 url img
  mkdir -p "$CACHE"
  if [[ $kind == fedora ]]; then
    url=$(fedora_url); img="$CACHE/fedora-aarch64.qcow2"
  else
    url="https://cloud-images.ubuntu.com/${UBUNTU}/current/${UBUNTU}-server-cloudimg-arm64.img"; img="$CACHE/$UBUNTU-arm64.img"
  fi
  # -z: download again only when a newer image than the one kept is published.
  if [[ -f "$img" ]]; then
    curl -fL --progress-bar -z "$img" -o "$img.new" "$url" >&2
    [[ -s "$img.new" ]] && mv "$img.new" "$img" || rm -f "$img.new"
  else
    curl -fL --progress-bar -o "$img.part" "$url" >&2 && mv "$img.part" "$img"
  fi
  echo "$img"
}

user_data() {
  local kind=$1 login=${2:-auto} install autologin groups=sudo
  case $kind in
    ubuntu)
      # Ubuntu's own GNOME, with the tray extension Ubuntu turns on.
      install="DEBIAN_FRONTEND=noninteractive apt-get install -y ubuntu-desktop-minimal gnome-shell-extension-appindicator"
      autologin="mkdir -p /etc/gdm3 && printf '[daemon]\\nAutomaticLoginEnable=true\\nAutomaticLogin=orch\\n' > /etc/gdm3/custom.conf" ;;
    kubuntu)
      # Kubuntu's Plasma 6 (Wayland session).
      install="DEBIAN_FRONTEND=noninteractive apt-get install -y kubuntu-desktop"
      autologin="mkdir -p /etc/sddm.conf.d && printf '[Autologin]\\nUser=orch\\nSession=plasma\\n' > /etc/sddm.conf.d/autologin.conf" ;;
    fedora)
      # Fedora Workstation as it installs: GNOME with no tray extension, SELinux left enforcing.
      groups=wheel
      install="dnf -y group install workstation-product-environment"
      autologin="mkdir -p /etc/gdm && printf '[daemon]\\nAutomaticLoginEnable=true\\nAutomaticLogin=orch\\n' > /etc/gdm/custom.conf" ;;
  esac
  [[ $login == password ]] && autologin=true
  cat <<EOF
#cloud-config
hostname: $kind
users:
  - name: orch
    gecos: Orch Tester
    groups: [$groups]
    shell: /bin/bash
    sudo: ALL=(ALL) NOPASSWD:ALL
    lock_passwd: false
    plain_text_passwd: orch
    ssh_authorized_keys:
      - $(cat "$KEY.pub")
ssh_pwauth: true
package_update: true
package_upgrade: true
runcmd:
  - - bash
    - -c
    - |
      set -e
      # Each step on a line of its own: set -e ignores a failure on the left of && (Fedora,
      # 2026-12-09: dnf failed on DNS that was not up yet, and the VM was marked ready without
      # GNOME). The install is tried three times for the same reason.
      ok=0
      for try in 1 2 3; do
        if $install; then ok=1; break; fi
        sleep 20
      done
      test \$ok = 1
      $autologin
      systemctl set-default graphical.target
      # A desktop's NetworkManager asks DHCP with an ID of its own, not the MAC, so the VM came
      # back on a new address that tart ip (which looks up by MAC) did not know (Kubuntu, 2026-12-09).
      mkdir -p /etc/NetworkManager/conf.d
      printf '[connection]\\nipv4.dhcp-client-id=mac\\n' > /etc/NetworkManager/conf.d/orch-dhcp-mac.conf
      apt-get clean 2>/dev/null || dnf clean all 2>/dev/null || true
      fstrim -av || true
      touch /var/lib/orch-vm-ready
power_state:
  mode: poweroff
  timeout: 60
  condition: true
EOF
}

create_one() {
  local kind=$1 login=${2:-auto} vm="$PREFIX$1" img seed dir
  exists "$kind" && { echo "== $vm exists: deleting it first"; tart delete "$vm"; }
  img=$(fetch_image "$kind")
  [[ -f "$KEY" ]] || ssh-keygen -q -t ed25519 -N '' -C orch-linux-vms -f "$KEY"

  echo "== $vm: making the disk from $(basename "$img")"
  tart create --linux --disk-size "$DISK_GB" "$vm"
  dir=$(mktemp -d)
  qemu-img convert -O raw "$img" "$dir/disk.raw"
  tart set "$vm" --disk "$dir/disk.raw"
  rm -f "$dir/disk.raw"
  # The cloud image's disk is ~3.5 GB; grow it (sparse, so it costs only what is written).
  tart set "$vm" --disk-size "$DISK_GB" --cpu "$CPUS" --memory "$MEMORY_MB" --display 1920x1080

  seed="$dir/seed.iso"
  mkdir "$dir/cidata"
  user_data "$kind" "$login" > "$dir/cidata/user-data"
  printf 'instance-id: %s-%s\nlocal-hostname: %s\n' "$vm" "$(date +%s)" "$kind" > "$dir/cidata/meta-data"
  hdiutil makehybrid -quiet -iso -joliet -default-volume-name cidata -o "$seed" "$dir/cidata"

  local log="$CACHE/$vm-build.log"
  echo "== $vm: installing the desktop, headless (log: $log; about 10-25 minutes)"
  # Runs until cloud-init powers the VM off.
  if ! timeout "$BUILD_TIMEOUT_S" tart run "$vm" --no-graphics --disk "$seed:ro" > "$log" 2>&1; then
    rm -rf "$dir"
    die "$vm did not finish within $((BUILD_TIMEOUT_S / 60)) min, or tart failed: see $log"
  fi
  rm -rf "$dir"
  verify "$kind"
  echo "$login" > "$CACHE/$vm.login"
  echo "== $vm ready ($login login): ./linux-vms.sh run $kind   (user orch / orch)"
}

# Boot the finished VM headless and read, over ssh, that the desktop install really finished.
# cloud-init powers off whether or not its commands worked, so "it stopped" proves nothing.
verify() {
  local kind=$1 vm="$PREFIX$1" ip pid ok=0
  echo "== $vm: checking the install"
  tart run "$vm" --no-graphics > /dev/null 2>&1 & pid=$!
  if ! ip=$(vm_ip "$kind" 120); then
    tart stop "$vm" > /dev/null 2>&1 || kill "$pid" 2>/dev/null || true
    die "$vm booted but never answered ssh; it is stopped"
  fi
  local s=(ssh "${SSH_OPTS[@]}" -o ConnectTimeout=10 "orch@$ip")
  # Ready means the install finished AND a graphical session came up on the VM's screen (seat0,
  # Wayland or X11) by itself, as it does for a person after boot: the desktop with auto-login,
  # the login screen's greeter with --password-login. The marker alone once said ready on a
  # Fedora with no GNOME.
  if "${s[@]}" 'test -f /var/lib/orch-vm-ready || exit 1
      for i in $(seq 40); do
        for id in $(loginctl list-sessions --no-legend | awk "{print \$1}"); do
          t=$(loginctl show-session "$id" -p Type --value); seat=$(loginctl show-session "$id" -p Seat --value)
          [ "$seat" = seat0 ] && { [ "$t" = wayland ] || [ "$t" = x11 ]; } && exit 0
        done
        sleep 3
      done
      exit 1'; then
    ok=1
  else
    "${s[@]}" 'sudo tail -40 /var/log/cloud-init-output.log' > "$CACHE/$vm-cloud-init.log" 2>&1 || true
  fi
  # Never wait on a VM that did not take the poweroff.
  tart stop "$vm" > /dev/null 2>&1 || true
  wait "$pid" 2>/dev/null || true
  [[ $ok == 1 ]] || die "$vm: the desktop did not install; cloud-init's last lines are in $CACHE/$vm-cloud-init.log"
}

# Everything runs from main, so an edit to this file while it runs cannot change what it does.
main() {
  local cmd=${1:-}; shift || true
case "$cmd" in
  create)
    login=auto
    case ${2:-} in ''|--auto-login) ;; --password-login) login=password ;; *) die "unknown option: $2" ;; esac
    for k in $(kinds "${1:-}"); do create_one "$k" "$login"; done ;;
  run)
    k=$(kinds "${1:-}"); exists "$k" || die "$PREFIX$k does not exist: create it first"
    if [[ ${2:-} == --vnc ]]; then
      # No window on this Mac's screen: the desktop is served over VNC, for an agent to look at.
      tart run "$PREFIX$k" --no-graphics --vnc-experimental > "$CACHE/$PREFIX$k-vnc.log" 2>&1 &
      echo "$PREFIX$k starting headless (pid $!); its VNC address will be in $CACHE/$PREFIX$k-vnc.log"
    else
      tart run "$PREFIX$k" > /dev/null 2>&1 &
      echo "$PREFIX$k starting (pid $!)"
    fi ;;
  stop)
    # tart stop is a hard stop: writes the guest had not flushed are lost
    # (coordinator, 2026-12-09: a clean-up's deletes came back after a stop,
    # twice). So sync over ssh first, when the VM answers.
    k=$(kinds "${1:-}")
    if ip=$(vm_ip "$k" 2>/dev/null); then ssh "${SSH_OPTS[@]}" "orch@$ip" 'sync' 2>/dev/null || true; fi
    tart stop "$PREFIX$k" ;;
  ssh)
    k=$(kinds "${1:-}"); ip=$(vm_ip "$k") || die "$PREFIX$k does not answer ssh: is it running?"
    shift; exec ssh "${SSH_OPTS[@]}" "orch@$ip" "$@" ;;
  copy)
    k=$(kinds "${1:-}"); f=${2:-}; [[ -f "$f" ]] || die "no such file: $f"
    ip=$(vm_ip "$k") || die "$PREFIX$k does not answer ssh: is it running?"
    scp "${SSH_OPTS[@]}" "$f" "orch@$ip:" && echo "copied to orch@$k:~/$(basename "$f")" ;;
  delete) for k in $(kinds "${1:-}"); do exists "$k" && tart delete "$PREFIX$k" && echo "deleted $PREFIX$k"; done; true ;;
  purge) for k in ubuntu kubuntu fedora; do exists "$k" && tart delete "$PREFIX$k"; done; rm -rf "$CACHE"; echo "purged" ;;
  list) tart list | awk -v p=" $PREFIX" 'NR == 1 || index($0, p)' 
    for f in "$CACHE"/"$PREFIX"*.login; do [[ -f $f ]] && echo "$(basename "$f" .login): $(cat "$f") login"; done; du -sh "$HOME/.tart/vms/$PREFIX"* "$CACHE" 2>/dev/null || true ;;
  *) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
}
main "$@"; exit
