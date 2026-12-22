#!/bin/sh
# snap.sh <name>: every table's row count and a hash of its rows, read-only,
# inside the walk's own container ($UPDATE_WALK_CONTAINER: name it, never guess).
W="${UPDATE_WALK:?set UPDATE_WALK to the scratch folder, see README.md}"; C="${UPDATE_WALK_CONTAINER:?set UPDATE_WALK_CONTAINER to the scratch container}"
docker exec -i -w /app "$C" node - < "$(dirname "$0")/snap-inner.cjs" > "$W/fix/snap-$1.json" && echo "snap $1 written"
