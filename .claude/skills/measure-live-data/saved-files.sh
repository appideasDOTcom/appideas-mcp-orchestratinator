#!/bin/bash
# How many files a browser saves to disk while a window is open on a board
# (0.19.2 saved one for nearly every answer, and the round had counted only
# bytes sent). A scratch board, one agent message every 2 s, a hidden Chrome
# with a profile of its own; about 2.5 minutes.
#
#   saved-files.sh [<tag or commit>|tree] [port]      # tree: what is on disk now
#
# A window should settle and stay: 0.18.6 read 15, 15, 15 at 20, 80 and 140 s,
# 0.19.2 32, 116, 203, and 0.19.2 with no-store on /api 12, 12, 12.
# Exit 1 when the count still grows by more than 5 between the last two looks.
set -u
cd "$(dirname "$0")/../../.." || exit 2; R="$PWD"
. scripts/node-floor.sh || exit 2
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+' | command grep -v -x -E 'ORCH_(ADDONS_LIST|OPEN_URL)'); do unset "$v"; done
[ "$(uname)" = Darwin ] && export TMPDIR="$(getconf DARWIN_USER_TEMP_DIR)"
WHAT="${1:-tree}"; P="${2:-9611}"; W="$(mktemp -d "${TMPDIR:-/tmp}/saved-files.XXXXXX")"; mkdir -p "$W/c/data"
curl -s -m 1 -o /dev/null "localhost:$P/health"; [ $? -ne 7 ] && { echo "refusing: port $P answers"; exit 2; }
if [ "$WHAT" = tree ]; then cp -R src package.json "$W/c/"; else git archive "$WHAT" src package.json | tar -x -C "$W/c" || exit 2; fi
ln -s "$R/node_modules" "$W/c/node_modules"
cat > "$W/talk.mjs" <<'JS'
const B = process.argv[2]; const h = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-orchestratinator-key': 'k', 'x-channel': 'lab', 'x-agent': 'ada' };
const r = await fetch(`${B}/mcp`, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) });
h['mcp-session-id'] = r.headers.get('mcp-session-id'); await r.text();
const call = async (m, p, id) => (await fetch(`${B}/mcp`, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', ...(id ? { id } : {}), method: m, ...(p ? { params: p } : {}) }) })).text();
await call('notifications/initialized');
for (let n = 2; ; n++) { const t = await call('tools/call', { name: 'send_message', arguments: { body: `line ${n}` } }, n); if (n === 2) console.log(/\\"sent\\": true/.test(t) ? 'talking' : t); await new Promise((o) => setTimeout(o, 2000)); }
JS
trap 'kill $(jobs -p) 2>/dev/null' EXIT; trap 'exit 130' INT TERM HUP  # also when it is stopped halfway
(cd "$W/c" && PORT=$P DB_PATH="$W/c/data/x.db" ORCH_AUTH_TOKEN=k exec node src/server.js > "$W/server.log" 2>&1) & S=$!
for _ in $(seq 1 40); do curl -s -m 1 -o /dev/null "localhost:$P/health" && break; sleep 0.25; done
node "$W/talk.mjs" "http://localhost:$P" > "$W/talk.log" 2>&1 & T=$!; sleep 1
"${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}" --headless=new --no-first-run --disable-gpu --remote-debugging-port=$((P+100)) --user-data-dir="$W/prof" "http://localhost:$P/" > "$W/chrome.log" 2>&1 & C=$!
echo "### $WHAT"; last=0; grew=0; D="$W/prof/Default/Cache/Cache_Data"
for at in 20 80 140; do [ $at = 20 ] && sleep 20 || sleep 60; n=$(ls "$D" 2>/dev/null | wc -l | xargs); grew=$((n-last)); last=$n; echo "$at s: $n files, $(du -sk "$D" 2>/dev/null | cut -f1) KB"; done
echo "agent: $(head -c 80 "$W/talk.log")"
kill $C $T $S 2>/dev/null; wait 2>/dev/null; rm -rf "${W:?}"
[ "$last" -gt 0 ] || { echo "no cache folder: the browser did not start"; exit 3; }
[ "$grew" -le 5 ] && { echo "PASS · settled"; exit 0; }; echo "FAIL · still growing, $grew in the last minute"; exit 1
