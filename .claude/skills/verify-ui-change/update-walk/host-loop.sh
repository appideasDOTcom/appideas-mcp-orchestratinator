#!/bin/bash
# The host from the scratch clone, started again whenever it exits (what
# launchd's KeepAlive does for an installed host). Ends when fix/stop exists.
W="${UPDATE_WALK:?set UPDATE_WALK to the scratch folder, see README.md}"; FIX=$W/fix; CLONE=$W/clone
KIT="$(cd "$(dirname "$0")" && pwd)"; . "$KIT/../../../../scripts/node-floor.sh" || exit 2; NODE="$(dirname "$(command -v node)")"
KEY="$(cat $FIX/key)"
echo $$ > $FIX/loop.pid
while [ ! -e $FIX/stop ]; do
  $NODE/node $KIT/fixture.mjs $CLONE $FIX >> $FIX/loop.log 2>&1
  echo "$(date +%T) starting host at $(git -C $CLONE rev-parse --short HEAD)" >> $FIX/loop.log
  ( cd $CLONE && exec env -i PATH="$NODE:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" HOME=$FIX/home TMPDIR="$TMPDIR" \
    DOCKER_CONFIG="${DOCKER_CONFIG:-$HOME/.docker}" DOCKER_HOST="${DOCKER_HOST:-unix://$HOME/.docker/run/docker.sock}" \
    ORCH_URL="http://127.0.0.1:${UPDATE_WALK_PORT:-8787}" ORCH_AUTH_TOKEN="$KEY" ORCH_HOST_SUPERVISED=1 \
    ORCH_HOST_ROOTS=$FIX/repos ORCH_HOST_ID=update-walk ORCH_HOST_NAME="Update walk" \
    ORCH_HOST_CLAUDE=$FIX/claude ORCH_HOST_CONFIG=$FIX/no-host.json \
    ORCH_HOST_UPLOADS=$FIX/uploads ORCH_DESK_PIDS_DIR=$FIX/pids \
    ORCH_FOLDER_DIALOG=parent ORCH_EDITOR_OPEN=$FIX/editor ORCH_TERMINAL=none ORCH_CANARY=off ORCH_ADDONS_LIST="${ORCH_ADDONS_LIST:-off}" \
    node host/index.js >> $FIX/host.log 2>&1 ) &
  echo $! > $FIX/host.pid; wait $!
  echo "$(date +%T) host exited $?" >> $FIX/loop.log
  sleep 1
done
