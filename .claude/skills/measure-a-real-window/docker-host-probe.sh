#!/bin/bash
# A host against a board in Docker, with real Claude Code desks, and the last
# release's host beside it as the control. Nothing on screen.
#
#   docker-host-probe.sh [<new ref>] [<old ref>|-]     # HEAD, the newest v* tag; "-" runs no control
#
# The board's image is built from <new ref>, a commit: what is not committed is
# not in it. Each host runs against two containers of it, one published on every
# address as compose does ("all"), one on 127.0.0.1 alone ("v4"). The four runs
# go at once, each on a container of its own, on four ports from FROM (9551).
# Rows and what they do not show: SKILL.md, item 22. The new host alone takes
# about 45 s after the image is built, with the control about 2 minutes: 0.20.6's
# reds are waits run to their end. Exit 1 when the new host has a red.
#
# Tears down what it made: containers, image, clones, the desks' transcripts
# and their folders' entries in ~/.claude.json. Logs stay in the folder it names.
set -u
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"; HERE="$REPO/.claude/skills/measure-a-real-window"
cd "$REPO" && . scripts/node-floor.sh >/dev/null || exit 2
NEW=$(git rev-parse --verify "${1:-HEAD}^{commit}") || exit 2
OLD="${2:-$(git tag -l 'v*' --sort=-v:refname | head -1)}"
[ "$OLD" = - ] || OLD=$(git rev-parse --verify "$OLD^{commit}") || exit 2
FROM="${FROM:-9551}"
RUNS="new-all new-v4"; [ "$OLD" = - ] || RUNS="$RUNS old-all old-v4"
port() { case "$1" in new-all) echo "$FROM";; new-v4) echo $((FROM + 1));; old-all) echo $((FROM + 2));; old-v4) echo $((FROM + 3));; esac; }
for r in $RUNS; do
  p=$(port "$r"); case "$p" in 8787|6724) echo "refusing: $p is a live board"; exit 2;; esac
  /usr/sbin/lsof -nP -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1 && { echo "refusing: something listens on $p; give FROM another"; exit 2; }
done
docker info >/dev/null 2>&1 || { echo "Docker is not running"; exit 2; }
docker ps -a --format '{{.Names}}' | command grep -q '^dhp-' && { echo "refusing: a dhp- container is there already"; exit 2; }

S=$(mktemp -d /tmp/docker-host-probe.XXXXXX) || exit 2; S=$(cd "$S" && pwd -P)
TAG="dhp:$(basename "$S" | tr 'A-Z' 'a-z' | tr -cd 'a-z0-9')"
PIDS=()
teardown() {
  [ ${#PIDS[@]} -gt 0 ] && { kill "${PIDS[@]}" 2>/dev/null; wait; }   # stopped midway: each ends its own host
  for r in $RUNS; do docker rm -f -v "dhp-$r" >/dev/null 2>&1; done; docker rmi "$TAG" >/dev/null 2>&1
  node "$HERE/unlist-folders.mjs" "$S/run/"
  rm -rf "$S/new" "$S/old" "$S"/upd-* "$S/key" "$HOME/.claude/projects/$(printf %s "$S" | tr -c 'A-Za-z0-9' -)-run-"*
}
trap teardown EXIT; trap 'exit 130' INT TERM

mkdir "$S/run"
git clone -q --no-hardlinks "$REPO" "$S/new" && git -C "$S/new" checkout -q -B main "$NEW" || exit 2
for r in $RUNS; do git clone -q "$S/new" "$S/upd-$r" || exit 2; done   # what the update row updates: clean, on main, at the board's commit
[ "$OLD" = - ] || { git clone -q "$REPO" "$S/old" && git -C "$S/old" checkout -q "$OLD"; } || exit 2
docker build -q --build-context gitmeta="$S/new/.git" -t "$TAG" "$S/new" >/dev/null || exit 2
( umask 077; openssl rand -hex 24 > "$S/key" )
E=(-e "ORCH_AUTH_TOKEN=$(cat "$S/key")" -e ORCH_AUTH_MODE=enforce -e PORT=8787 -e DB_PATH=/data/orchestratinator.db)
one() { # <new|old>-<all|v4>
  local p at; p=$(port "$1"); at="$p:8787"; [ "${1#*-}" = v4 ] && at="127.0.0.1:$at"
  docker run -d --name "dhp-$1" -p "$at" "${E[@]}" "$TAG" >/dev/null || return 2
  for _ in $(seq 1 60); do curl -s -m 2 "http://127.0.0.1:$p/health" | command grep -q '"ok":true' && break; sleep 0.5; done
  PORT=$p exec node "$HERE/docker-host-probe.mjs" "${1%-*}" "${1#*-}" "$S" > "$S/run/$1.out" 2>&1
}
for r in $RUNS; do one "$r" & PIDS+=($!); done
RC=0; i=0; for r in $RUNS; do wait "${PIDS[$i]}" || { case "$r" in new-*) RC=1;; esac; }; i=$((i + 1)); done; PIDS=()
cat "$S"/run/*.out | cut -c1-300
echo "-- new ${NEW:0:7}, old ${OLD:0:7}; logs in $S/run"
exit $RC
