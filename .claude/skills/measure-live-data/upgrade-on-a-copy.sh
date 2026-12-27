#!/bin/bash
# Does this tree open the operator's REAL board, and does the previous
# release still open it afterwards? Measured on a copy, never his board.
#
#   .claude/skills/measure-live-data/upgrade-on-a-copy.sh <previous tag> [<db>] [<port>]
#     <db>    default: the desktop app's board/orchestratinator.db
#     <port>  default 9970 (and <port>+1); refuses 8787 and 6724
#
# CLAUDE.md, "The 0.17.2 release": a release that touches src/db.js goes
# through this before QA asks. Steps:
#  1. better-sqlite3's online backup() of <db>, read-only, to a scratch file;
#  2. the schema (a hash of sqlite_master) and every table's row count;
#  3. <previous tag>'s server on the copy (git archive, this node_modules
#     linked), then this tree's, then the previous tag's again: each read
#     twice, 10 s apart (/health, /api/floor, /api/state, Needs you by type,
#     desks with Autopilot on), schema and rows read after each;
#  4. the copy deleted. It is his board.
# Needs-you rows differing between versions is expected when a release
# changes what needs[] carries (0.17.3: Autopilot no longer hides an agent);
# the keys are printed so the difference can be named. A server run on a copy
# with no host can queue host work (host_outbox +1 a run, both versions
# alike); nothing is delivered.
set -u
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
. "$REPO/scripts/node-floor.sh" >/dev/null || exit 2
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+' | command grep -v -x -E 'ORCH_(ADDONS_LIST|OPEN_URL)'); do unset "$v"; done
PREV="${1:?previous release tag, e.g. v0.17.2}"
DB="${2:-$HOME/Library/Application Support/Orchestratinator/board/orchestratinator.db}"
PORT="${3:-9970}"; P2=$((PORT + 1))
case "$PORT$P2" in *8787*|*6724*) echo "refusing: a live board's port"; exit 2;; esac
for p in $PORT $P2; do curl -s -m 1 -o /dev/null "localhost:$p/health" && { echo "refusing: $p answers"; exit 2; }; done
W="$(mktemp -d "${TMPDIR:-/tmp}/upgrade-copy.XXXXXX")"; trap 'rm -rf "$W"' EXIT
cd "$REPO" || exit 2
mkdir -p "$W/prev"; git archive "$PREV" | tar -x -C "$W/prev"; ln -s "$REPO/node_modules" "$W/prev/node_modules"

cat > "$W/backup.cjs" <<'JS'
const D = require(process.argv[2] + '/node_modules/better-sqlite3');
const src = new D(process.argv[3], { readonly: true, fileMustExist: true });
src.backup(process.argv[4]).then(() => src.close());
JS
cat > "$W/schema.cjs" <<'JS'
const D = require(process.argv[2] + '/node_modules/better-sqlite3');
const db = new D(process.argv[3], { readonly: true });
const s = db.prepare('SELECT type, name, sql FROM sqlite_master ORDER BY type, name').all();
const counts = {};
for (const t of s.filter((r) => r.type === 'table' && !r.name.startsWith('sqlite_'))) counts[t.name] = db.prepare(`SELECT COUNT(*) n FROM "${t.name}"`).get().n;
console.log(JSON.stringify({ schema: require('crypto').createHash('sha256').update(JSON.stringify(s)).digest('hex').slice(0, 16), counts }));
JS
cat > "$W/read.cjs" <<'JS'
const [, , port, tag] = process.argv;
const get = (p) => fetch(`http://127.0.0.1:${port}${p}`).then(async (r) => ({ s: r.status, j: await r.json().catch(() => null) }));
(async () => {
  const h = await get('/health'), f = await get('/api/floor'), st = await get('/api/state');
  const fl = f.j ?? {}, desks = (fl.channels ?? []).flatMap((c) => c.desks ?? []), needs = fl.needs ?? [];
  const byType = {}; for (const n of needs) byType[n.type] = (byType[n.type] ?? 0) + 1;
  console.log(JSON.stringify({ tag, health: h.s, version: h.j?.version, floor: f.s, state: st.s, channels: (fl.channels ?? []).length, desks: desks.length,
    meetings: (fl.meetings ?? []).length, needs: needs.length, byType, autopilot_on: desks.filter((d) => d.autopilot?.on).length, keys: needs.map((n) => n.key).sort() }));
})().catch((e) => console.log(JSON.stringify({ tag, error: String(e) })));
JS

node "$W/backup.cjs" "$REPO" "$DB" "$W/board.db" || { echo "backup failed"; exit 1; }
BASE="$(node "$W/schema.cjs" "$REPO" "$W/board.db")"
echo "copy of $DB"; echo "  before: $BASE"
run() { # dir port tag
  ( cd "$1" && PORT=$2 DB_PATH="$W/board.db" ORCH_BOARD_SUPERVISOR=app exec node src/server.js > "$W/$3.log" 2>&1 ) & local pid=$!
  for _ in $(seq 1 60); do curl -s -m 1 -o /dev/null "localhost:$2/health" && break; sleep 0.5; done
  node "$W/read.cjs" "$2" "$3-a"; sleep 10; node "$W/read.cjs" "$2" "$3-b"
  kill "$pid"; wait "$pid" 2>/dev/null
  echo "  after $3: $(node "$W/schema.cjs" "$REPO" "$W/board.db")"
  command grep -i -E 'error|throw' "$W/$3.log" | head -3
}
run "$W/prev" "$PORT" "$PREV"
run "$REPO" "$P2" "tree"
run "$W/prev" "$PORT" "$PREV-again"
echo "-- the copy is deleted on exit; read schema equal and counts per table above"
