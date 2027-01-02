#!/bin/bash
# The whole walk (README.md): walk.sh <ref the board starts at> [port, 7787]
# Everything it makes is its own and goes when it ends, halfway or not: the
# container, network, volume, image, clone, host and browser. The logs, the
# shots and the two snapshots stay, in the folder it names last.
set -u -o pipefail
KIT="$(cd "$(dirname "$0")" && pwd)"; . "$KIT/../../../../scripts/node-floor.sh" || exit 2
FROM="${1:?usage: walk.sh <ref the board starts at, e.g. v0.20.12> [port]}"; export UPDATE_WALK_PORT="${2:-7787}"
REPO=https://github.com/appideasDOTcom/appideas-mcp-orchestratinator.git
P=update-walk; export UPDATE_WALK_CONTAINER=$P-board ORCH_CDP_PORT=9391
die() { echo "✗ $*"; exit 1; }
for p in "$UPDATE_WALK_PORT" 9391; do lsof -nP -iTCP:"$p" -sTCP:LISTEN >/dev/null && die "something listens on $p"; done
taken="$(docker ps -aq --filter "label=com.docker.compose.project=$P"; docker ps -aq --filter "name=^$P-board$"; docker volume ls -q --filter "name=^${P}_"; docker images -q "$P-orchestratinator")" || die "no answer from Docker"
[ -z "$taken" ] || die "a walk's container, volume or image is there already: $taken"
UPDATE_WALK="$(cd "$(mktemp -d "${TMPDIR:-/tmp}/update-walk.XXXXXX")" && pwd -P)"; export UPDATE_WALK; W="$UPDATE_WALK"; C="$W/clone"; F="$W/fix"; mkdir -p "$F"
export ORCH_CDP_PIDFILE="$F/chrome.pids"; : > "$ORCH_CDP_PIDFILE"
# Stop a program only while its command line still names what this walk started.
stop() { [ -n "$1" ] && ps -p "$1" -o command= 2>/dev/null | grep -qF -- "$2" && kill "$1" 2>/dev/null; }
finish() {
  code=$?; trap - EXIT INT TERM; touch "$F/stop"
  stop "$(cat "$F/host.pid" 2>/dev/null)" 'host/index.js'; stop "$(cat "$F/loop.pid" 2>/dev/null)" 'host-loop.sh'
  for _ in 1 2 3 4 5 6 7 8 9 10; do pgrep -f -- "$F/" >/dev/null || break; sleep 1; done
  for pid in $(pgrep -f -- "$F/"); do stop "$pid" "$F/"; done   # the stand-in agents, had the host left any
  while read -r pid port; do stop "$pid" "--remote-debugging-port=$port"; done < "$ORCH_CDP_PIDFILE"
  [ -d "$C" ] && (cd "$C" && docker compose -p $P down -v --rmi local --timeout 5 >> "$F/compose.log" 2>&1)
  rm -rf "${W:?}/clone" "${F:?}/home" "${F:?}/repos" "${F:?}/key"
  left="$(docker ps -a --format '{{.Names}}' | grep "^$P"; docker volume ls -q | grep "^${P}_"; docker images --format '{{.Repository}}' | grep "^$P"; docker network ls --format '{{.Name}}' | grep "^${P}_")"
  [ -z "$left" ] && echo "cleaned up: no container, volume, image or network of the walk is left" || { echo "✗ LEFT BEHIND: $left"; code=1; }
  echo "logs and shots: $F"; exit $code
}
trap finish EXIT; trap 'exit 130' INT TERM
step() { echo; echo "$(date +%T) $*"; }

step "a clone at $FROM"
git clone --quiet "$REPO" "$C" || die "clone"
TO="$(git -C "$C" rev-parse --short=7 origin/develop)"
git -C "$C" checkout --quiet -B develop "$FROM" && git -C "$C" merge-base --is-ancestor HEAD origin/develop || die "$FROM is not behind develop"
echo "  $(git -C "$C" rev-parse --short=7 HEAD) → $TO"
# The project's name goes in .env: the host's own \`docker compose up\` has no -p.
KEY="$(openssl rand -hex 24)"; printf %s "$KEY" > "$F/key"; printf 'ORCH_AUTH_TOKEN=%s\nCOMPOSE_PROJECT_NAME=%s\n' "$KEY" "$P" > "$C/.env"
# A name and port of its own, so it runs beside a person's board; out of git's sight, or Update calls the clone changed.
cat > "$C/docker-compose.override.yml" <<Y
services:
  orchestratinator:
    container_name: $UPDATE_WALK_CONTAINER
    restart: "no"
    ports: !override ["127.0.0.1:$UPDATE_WALK_PORT:8787"]
    environment: ["ORCH_ADDONS_LIST=off"]
Y
echo docker-compose.override.yml >> "$C/.git/info/exclude"
[ -z "$(git -C "$C" status --porcelain)" ] || die "the clone is not clean"

step "its board, built"
(cd "$C" && docker compose up -d --build > "$F/compose.log" 2>&1) || die "compose up: $(tail -3 "$F/compose.log")"
for _ in $(seq 60); do curl -sf -m 2 "http://127.0.0.1:$UPDATE_WALK_PORT/health" > "$F/health-before.json" && break; sleep 1; done
cat "$F/health-before.json"; echo

step "its host, and the seed"
"$KIT/host-loop.sh" &
node "$KIT/seed.mjs" || die "seed"
node "$KIT/mcp.mjs" web-team frontend send_message '{"to":"backend","body":"a message from before"}' &&
node "$KIT/mcp.mjs" web-team frontend open_task '{"title":"a task from before","assignee":"backend"}' &&
node "$KIT/mcp.mjs" web-team frontend set_contract '{"key":"walk.before","value":{"v":1}}' || die "the MCP calls"

step "before"; sleep 5; "$KIT/snap.sh" before && node "$KIT/compare.mjs" save || die "snapshot"
step "the page's Update, to $TO"; node "$KIT/page.mjs" "$TO" || die "the page"
step "after"; "$KIT/snap.sh" after && node "$KIT/compare.mjs" "$TO"
