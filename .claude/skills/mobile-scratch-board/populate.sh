#!/bin/bash
# Every kind of Needs you row and an Earlier meeting, on a scratch board that
# is up (board.sh up): what the list windows (Needs you, Meetings) are shot
# against, and the 0.17.7 round's "Needs you at 1900 with 5+ sections". On
# top of the seed's question, permission and two meetings it adds:
#   - two more teams (mobile-team, data-team) from the seed's spare folders;
#   - Autopilot's states (board.sh autopilot: frontend paused stale, …);
#   - a guest's computer (board.sh guest: Gail's question);
#   - mail for five agents (nudge rows; designer twice);
#   - the second meeting ended (an Earlier row with Resume);
#   - LAST, two errors: an API error on mobile-app (drawn "Paused", the
#     phone's word for api_error) and agent_missing on data-pipeline
#     ("Stopped").
# Errors go last and on desks with no Autopilot: a turn that starts clears
# an error, and Autopilot's nudge starts one (the first try lost its
# Stopped row that way). Types then draws 5 sections, Teams 4 teams.
#   MOBILE_SCRATCH_DIR=<dir> .claude/skills/mobile-scratch-board/populate.sh
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
D="${MOBILE_SCRATCH_DIR:-${TMPDIR:-/tmp}/orch-mobile-scratch}"
S="$D/state.json"; [ -s "$S" ] || { echo "no scratch board at $D (board.sh up first)"; exit 2; }
val() { python3 -c "import json,sys;print(json.load(open(sys.argv[1]))[sys.argv[2]])" "$S" "$1"; }
H="http://127.0.0.1:$(val hop)"; BD="http://127.0.0.1:$(val port)"; KEY="$(val key)"; ROOT="$(val root)"
J() { curl -s -X POST "$1" -H 'content-type: application/json' "${@:3}" -d "$2"; echo; }
B="$HERE/board.sh"
J "$H/api/floor/desk" "{\"host_id\":\"scratch-mac\",\"path\":\"$ROOT/mobile-app\",\"channel\":\"mobile-team\",\"agent\":\"mobile-app\"}" | cut -c1-120
J "$H/api/floor/desk" "{\"host_id\":\"scratch-mac\",\"path\":\"$ROOT/data-pipeline\",\"channel\":\"data-team\",\"agent\":\"data-pipeline\"}" | cut -c1-120
sleep 6
# mobile-app speaks once: a StopFailure needs a session row.
J "$H/api/floor/chat" '{"channel":"mobile-team","agent":"mobile-app","text":"hello"}' | cut -c1-80
sleep 6
sh "$B" autopilot > "$D/populate-autopilot.log" 2>&1
sh "$B" guest > "$D/populate-guest.log" 2>&1
for a in "docs-team ops" "docs-team ops" "web-team frontend" "web-team designer" "web-team designer" "mobile-team mobile-app" "data-team data-pipeline" "data-team data-pipeline"; do
  sh "$B" mail ${a} | cut -c1-90   # two words, unquoted (bash splits; in zsh it would be ${=a})
done
J "$H/api/floor/meeting/end" "{\"id\":$(val meeting2),\"final\":true}"
SID=$(curl -s "$H/api/floor" | python3 -c 'import json,sys; d=json.load(sys.stdin); print([x for c in d["channels"] if c["channel"]=="mobile-team" for x in c["desks"] if x["agent"]=="mobile-app"][0].get("session",{}).get("session_id",""))')
J "$BD/api/ingest" "{\"channel\":\"mobile-team\",\"agent\":\"mobile-app\",\"session_id\":\"$SID\",\"hook_event_name\":\"StopFailure\",\"cwd\":\"$ROOT/mobile-app\",\"error\":\"overloaded_error\",\"last_assistant_message\":\"API Error: 529 Overloaded\"}" -H "x-orchestratinator-key: $KEY" | cut -c1-120
J "$BD/api/host/events" '{"host_id":"scratch-mac","events":[{"type":"error","channel":"data-team","agent":"data-pipeline","code":"agent_missing","message":"the desk'"'"'s Claude Code could not be started on this machine. Claude Code is not installed, or not where the host looks for it."}]}' -H "x-orchestratinator-key: $KEY" | cut -c1-120
curl -s "$H/api/floor" | python3 -c 'import json,sys; d=json.load(sys.stdin); print("needs:", [(n["type"],n["agent"]) for n in d.get("needs",[])])'
