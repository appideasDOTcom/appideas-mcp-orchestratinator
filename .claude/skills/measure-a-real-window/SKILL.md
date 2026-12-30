---
name: measure-a-real-window
description: Find out what Claude Code actually does — run a real Claude Code the way a desk runs it (stream-JSON, through host/agent.js) with protocol-probe.mjs, drive the whole floor end to end on a scratch board with floor-e2e.mjs, see what one prompt makes Claude Code ask and do next with ask-probe.mjs (subagent asks, allow rules, signed out), see what the floor files when a desk's Claude Code ends (SIGTERM, SIGKILL, an app quit) with desk-exit-probe.sh, see which sign-in methods (API key, Console, Bedrock, Vertex) get past the app's setup and what a desk runs on with signin-methods-probe.sh, see what Autopilot's auto-nudge does to a real desk (mid-turn, idle, off) with autopilot-probe.sh, see a meeting-room message reach a desk that is asking (issue #74) with room-asking-probe.sh, see a guest's nudge, refusals, presence and wake on an owner's real desk with guest-probe.sh and guest-wake-probe.sh, see a desk's turn state against what its host said (a permission's wait, a long turn across registrations and a board restart, working over waiting, a crash-looping second session) with state-probe.sh, see a meeting lead take a member's AskUserQuestion (deny to the member, the question in the lead's conversation, nothing on Needs you) with lead-reroute-probe.sh, see Select desks' Model… then New session on real desks without touching the operator's settings (bulk-session-probe.sh, runs from a copy with saveDefaults redirected), see a host against a board in Docker with the last release beside it (docker-host-probe.sh), or measure one record order with a one-liner. Use before believing any claim about how Claude Code behaves, after every Claude Code update that touches the desk path, and before a release round.
---

# Asking Claude Code instead of reasoning about it

## Since 0.15.0: desks are stream-JSON processes, and these tools ask them

**A desk's Claude Code has no screen** (CLAUDE.md, "How a desk runs Claude
Code"). Everything below the next heading was written for the window layer
(tmux panes, typed keys, screens read back), which is gone. It still holds
for an *interactive* Claude Code (a terminal of the operator's own, an editor
tab, the trust question asked once there), and its transcript and roster
reads hold everywhere; its pane reads and its `probe.mjs` do not describe a
desk any more. For a desk, use these:

1. **`protocol-probe.mjs`: does Claude Code still speak what the host
   reads?** A real Claude Code started through `host/agent.js` exactly as a
   desk is (the person's shell, the window environment), in a scratch
   folder, on haiku, with a scratch MCP server, in `default` mode whatever
   the person's settings say (`host/canary.js` passes it; under a
   `defaultMode` of auto nothing asks and every row about a prompt read as
   Claude Code having changed). 32 rows on 2.1.330, 2.1.331 and 2.1.332 (SAME, 2026-11-30, about a
   minute; with ask-probe's background-subagent run the pair is under three
   minutes, so it fits inside a release round): init,
   the lifecycle receipt, permission rows and "don't ask again", a message
   written while a permission stands taken only after the answer (what the
   host's hold rests on), questions with typed answers, `/btw`, `/mcp` reconnect,
   `/compact`, `/clear` and the init after it, interrupt, a long reply
   receipted at once. `~/.claude/settings.json` is hashed before and after.

   ```bash
   . scripts/node-floor.sh && node .claude/skills/measure-a-real-window/protocol-probe.mjs            # stable claude
   node .claude/skills/measure-a-real-window/protocol-probe.mjs --claude <dir>/node_modules/.bin/claude  # a `latest` build
   ```
   A red row prints what it saw; read it as Claude Code having changed until
   shown otherwise, and re-measure that one thing by hand (3, below).

2. **`floor-e2e.mjs`: does the floor still work on it?** The board's own
   routes (what the page's buttons send) against a scratch board, the tree's
   host started by hand, and a desk on a scratch folder. 32 rows on
   2.1.331: take, the model and effort named before any message (and again
   after `/clear`), message, idle, permission allow and deny, a message sent
   while asking held and answered after Approve, a two-question form with typed words, `/btw`, `/mcp`,
   `/compact` then idle, `/clear` onto a new conversation, a message to a
   working desk queued and answered, and the stop sign. Leaves out `/model`
   and `/effort` (they save the machine's default) and the two handoffs
   (they open VS Code or a terminal on the operator's screen). The script
   writes `defaultMode: default` into the scratch folder's
   `.claude/settings.json` first: since 0.15.1 a desk with nothing chosen
   runs in auto, and its permission rows would wait on prompts that never
   come.

   ```bash
   SP=<scratchpad>; B=$SP/browser-test; mkdir -p $B/folders/alpha
   .claude/skills/catch-up-the-desktop-app/scratch-docker-board.sh up 8981
   docker inspect orch-dev-scratch --format '{{range .Config.Env}}{{println .}}{{end}}' | sed -n 's/^ORCH_AUTH_TOKEN=//p' > $B/key
   # the dev host: its own id, its own roots, its own config (never the live host's id)
   ( . scripts/node-floor.sh; export TMPDIR="$(getconf DARWIN_USER_TEMP_DIR)"
     ORCH_URL=http://127.0.0.1:8981 ORCH_AUTH_TOKEN="$(cat $B/key)" ORCH_HOST_ID=dev-browser-test \
     ORCH_HOST_NAME=dev-browser-test ORCH_HOST_ROOTS=$B/folders ORCH_HOST_CONFIG=$B/host.json \
     exec node host/index.js >> $B/host.log 2>&1 )      # in the background; restart it after editing host/*.js
   node .claude/skills/measure-a-real-window/floor-e2e.mjs http://127.0.0.1:8981 dev-browser-test $B/folders/alpha
   ```
   A bare scratch board (`PORT=89xx DB_PATH=<scratch> ORCH_AUTH_TOKEN=<k>
   node src/server.js`) does as well as the Docker one, with two things the
   script does not do: the host must list the folder's parent once
   (`POST /api/floor/browse {host_id, path}`) or Take a desk is refused
   `unknown_folder`, and the path must be the real one (`/private/tmp/…`,
   not `/tmp/…`, which is a link on macOS).
   The browser needs no key on loopback: `http://127.0.0.1:8981` is the same
   floor the script drove, for a person to look at. **Stay off the desk
   while it runs**: an answer or a click from the page races the script (a
   prompt "flashing and disappearing" in a first run was the script
   answering it). Tear down with `scratch-docker-board.sh down`, stop the
   dev host, and Leave the scratch desk (its local-scope binding).

3. **One record order, by hand.** When a probe row or a mutant raises "what
   does Claude Code send, and when", ask it directly; a turn on haiku costs
   seconds. The order of the lifecycle receipt against the result was
   settled this way (completed and cancelled come *after* the result):

   ```bash
   mkdir -p $SP/one && cd $SP/one
   ( printf '%s\n' '{"type":"user","uuid":"11111111-1111-4111-8111-111111111111","message":{"role":"user","content":"Reply with exactly: OK"}}'; sleep 25 ) \
     | claude -p --input-format stream-json --output-format stream-json --verbose --replay-user-messages --model haiku \
     | node -e 'const t0=Date.now();require("readline").createInterface({input:process.stdin}).on("line",l=>{const r=JSON.parse(l);console.log(Date.now()-t0,r.type,r.subtype??r.state??"")})'
   ```
   **A control request, with no turn at all** (free; no model call): the
   host's controls are `control_request` lines on stdin, and Claude Code
   answers each with a `control_response` of the same `request_id`. This is
   how `get_settings` was found to answer the model and effort before any
   message (0.15.2, `Desk.noteSettings`): `response.applied.model` and
   `.applied.effort`, 0.9 s from start on 2.1.331. The subtypes the binary
   knows: `strings "$(readlink -f "$(command -v claude)")" | command grep -o
   -E 'subtype:"[a-z_]+"' | sort -u` (2.1.331 has `get_settings`,
   `get_status`, `get_context_usage`, `get_session_cost`, `mcp_status`,
   among others; `initialize` is not needed first).

   ```bash
   mkdir -p $SP/ctl && cd $SP/ctl
   ( printf '%s
' '{"type":"control_request","request_id":"a","request":{"subtype":"get_settings"}}'; sleep 5 ) \
     | claude -p --input-format stream-json --output-format stream-json --verbose --permission-prompt-tool stdio \
     | command grep control_response
   ```
   Never `set_model` or `apply_flag_settings` here on the operator's config:
   Claude Code applies them to its process and a probe has no host to
   decide what is saved, so keep probes to the `get_` kind and
   `mcp_status`; a change of model or effort is measured on a scratch
   `CLAUDE_CONFIG_DIR`. So is a probe that sends `mcp_toggle`, which writes
   the operator's `~/.claude.json`, and one whose MCP server answers 401 with
   `WWW-Authenticate` (0.20, Stage 0: each left something in the operator's
   own configuration).

   **Signed out, without signing anyone out**: the same with
   `CLAUDE_CONFIG_DIR=<an empty scratch dir>` (and `ANTHROPIC_API_KEY`
   unset). Claude Code keys its Keychain item by that directory, so the
   operator's sign-in is untouched; the turn answers "Not logged in · Please
   run /login" with `isApiErrorMessage`, writes it to the scratch dir's
   transcript, and ends with lifecycle `cancelled`.

4. **`ask-probe.mjs`: what Claude Code asks, and what it does next.** One
   prompt on the desk's path, every record timed, each `control_request`
   printed with its own fields, and each permission answered after a delay
   you set (or never, or denied). It took the four measurements behind
   0.15.0's last fixes (2026-11-23), each a fact the host now relies on:
   - a subagent's `can_use_tool` carries `agent_id`, and the parent's does not;
   - `mcp__orchestratinator` in the folder's `.claude/settings.local.json`
     lets the board's tools run unasked (`--mcp-config` with a scratch board);
   - a WebSearch ask carries `tool_use_id`, and Claude Code waits for its
     answer; it never runs the tool on its own (on Opus it went through
     ToolSearch first, which haiku does not; `--model opus` when that matters);
   - signed out (`--config-dir <empty>`): `isApiErrorMessage` with
     `error: "authentication_failed"`.

   ```bash
   . scripts/node-floor.sh
   node .claude/skills/measure-a-real-window/ask-probe.mjs --dir $SP/probe \
     --prompt "Use the Bash tool to run exactly: touch x.txt . Then reply DONE." [--answer-after 20000 | --no-answer | --deny]
   ```
   **"probe-subagent" in a QA task is this script with a background
   subagent asking** (no file of that name exists; 0.16.0, task 359). The
   prompt that measured it on 2.1.331, in a scratch folder whose
   `.claude/settings.json` says `{"permissions":{"defaultMode":"default"}}`:
   `--prompt "Launch one subagent with the Agent tool, with run_in_background
   set to true, whose only job is to use the Bash tool to run: touch
   sub-made.txt . Also, yourself, use the Bash tool to run: touch
   parent-made.txt . Then wait for the subagent and reply DONE."
   --answer-after 1500`. Pass rows: two `can_use_tool` for Bash, only the
   subagent's with `agent_id`, both files made, a final `result` of DONE.

   Measure the record before a theory about it. In the 0.15.0 round three
   explanations of one stuck prompt were written before this probe showed
   Claude Code waiting, and the screenshot's empty label showed where the
   fault really was (the page). Read a screenshot's details as evidence too.

   **`command-wait-probe.mjs`** is the same kind of run through the host's
   own `Agent` (host/agent.js), so it prints what the host reads, not only
   the records: a command whose own permission stands, answered late
   (0.17.7's L2, `askedFor` and `restartAsked`). On 2.1.349 (0.19.11, twice):
   tool_use about 20 ms before its `can_use_tool`, with the same
   `tool_use_id`. No `waiting` while the permission stood, and
   `waiting: command` came `commandWaitMs` after the answer, counted from
   the answer. It needs a command that asks: `sleep … && echo` runs unasked,
   even in `default` mode, so it uses `sleep 20 && touch …`.

   **`addon-ask-probe.mjs`: which of an add-on's tools a real Claude Code
   asks about** (0.20). A stand-in add-on with one everyday tool and one that
   isn't, in every permission mode, from a subagent and through the host's
   own code (`via code`). Run it at a release that touches add-ons, and when
   Claude Code changes how it asks: no suite sees Claude Code's half, and a
   Claude Code that no longer confirms the callback means no listed add-on's
   tools on any desk.

   **`work-probe.mjs`: what an add-on's work record holds for a real desk**
   (0.20.3). A scratch board and this tree's host, the events fixture with a
   view, one haiku desk, a permission and a question each left open 8 s:
   `node .claude/skills/measure-a-real-window/work-probe.mjs "$PWD" <state dir> [port]`.
   It reads `work_spans` and what the connector heard. Run it for any change
   to `noteWork` or to what sets a desk's state: the stand-in Claude Code has
   no plugin hook, and the hook's `working` 55 ms after an ask is what made
   a 15 s wait read 0.06 s while every suite was green.

   **With the last release's host** (the release step "the new host work
   with the old host"): `git archive HEAD` into a copy, replace its `host/`
   with `git archive v<last> host`, link `node_modules`, `git init` and one
   commit there (the probe prints the copy's commit), and give the copy as
   `<repo>`. 0.20.2's host refused the add-on in words and ran its desks as
   ever, so every span and event row is red: that is the reading.

   **`turn-usage-raw-probe.mjs <out.jsonl>`** writes every stream-JSON
   record of a few real turns, for reading a field before the host relies on
   it. It showed per-turn tokens, cost and model in
   `result.model_usage_since_last_result` (2.1.358, a subscription sign-in;
   an API key was not measured).

   The `.sh` runners clear every `ORCH_*` from the caller but
   `ORCH_ADDONS_LIST` and `ORCH_OPEN_URL`, so set those two (`off`, and
   `file:<path>`) before any of them.

5. **Permission modes, and a prompt on demand** (0.15.1, 2026-11-23; each
   fact below is one the host relies on, measured on 2.1.331 with
   `/tmp`-style scratch folders and `--settings`, so no settings file was
   touched):
   - **Your own settings allow most things, so "it did not ask" proves
     nothing.** On this machine `touch`, a Write outside the folder and a
     web fetch all ran unasked in `default` mode. Force a prompt with a
     rule passed as a flag: `--settings '{"permissions":{"ask":["Write"]}}'`
     and a prompt that writes a file.
   - **Auto not available, on demand**: `--permission-mode auto --settings
     '{"disableAutoMode":"disable"}'`. Claude Code then runs `default` and
     says so only in a `system` `status` record with `permissionMode`, at
     startup, before any message (and in `init` at the first one).
   - **`set_permission_mode`** (`control_request`, `{mode}`) switches a
     running process, answered `{"mode": …}` and followed by a `status`
     record. `bypassPermissions` and `default` are both accepted as `-p`
     flags (`default` is not in `--help`'s list, which says `manual`).
   - **A flag outranks `permissions.defaultMode`**; with no flag the setting
     applies (`init` says which). A `-p` process writes **no**
     `permission-mode` records, even started with a mode; only an
     interactive session does (Shift+Tab's choice, and `default` whether
     chosen or not). Its user records carry `permissionMode`, which is
     what the host started it in, not a choice.
   - **A fresh `-p` process says nothing until its first message**: in 12 s
     idle only SessionStart's `hook_started`/`hook_response` lines (with
     `session_id`, when a hook is installed). `~/.claude/sessions/<pid>.json`
     has the id within milliseconds.
   - **A message written while a permission stands** is `queued` at once
     (1 ms), `started` after the answer (32 ms), and the one reply answers
     both.

   The probe for all of these is ~40 lines of Node: spawn the desk's
   command line with `--model haiku` and the flags above, print `init`,
   `status`, `control_response`, `command_lifecycle` and `result`, write a
   `control_request` or a second user line where the question needs it.
   Read the mode a live desk is really in from its transcript: the first
   user record after its start carries `permissionMode`.

6. **`desk-exit-probe.sh`: what the floor files when a desk's Claude Code
   ends.** One command, about 45 s, a handful of haiku turns, nothing on
   screen; it stands up its own board (8991, with a key) and dev host,
   takes a scratch desk, and tears all of it down, the folder's binding
   included. Rows: a raw `claude -p` sent SIGTERM exits **code 143, no
   signal** (2.1.332); then on the floor, SIGTERM files nothing, SIGKILL
   files exactly one quiet `host` context line (`agent_exited`), the host's
   own stop (an app quit) files nothing, none of them raises a state, a
   queue entry or a `needs[]` row, and each time the next message starts it
   again. It holds costmo's 12-01 rule (CLAUDE.md, "What is fixed by a
   normal interaction is not an error") on a real Claude Code, which the
   suites cannot: their stand-in exits 0 on SIGTERM and never reaches the
   143 branch. First run: task 430 of the 0.17.1 round, all green. Run it
   after a Claude Code update, and after any change to `Desk`'s exit
   handler or the board's `error` case.

   ```bash
   .claude/skills/measure-a-real-window/desk-exit-probe.sh [port]
   ```
   Two facts it rests on, both found building it. **The desk's pid is not
   on `/api/floor`**: `hosted.window` there is the desk's name, and
   `proc:<pid>` (`Desk.windowMark`) is kept on the board's row only, so a
   probe reads the pid from the host's log line "Claude Code started (pid
   N)". **A scratch board with `ORCH_AUTH_MODE=off` seats nothing**: the
   host refuses to bind ("no shared secret to bind with"), so the board
   and host share an `ORCH_AUTH_TOKEN`.

7. **`autopilot-probe.sh`: what the board's auto-nudge does to a real
   Claude Code** (0.17.2, QA's #435). One command, about six minutes, a
   handful of haiku turns, nothing on screen; its own board (8989, with a
   key), dev host and scratch desk, all torn down after (the desk's Leave
   removes its binding). Three phases, each printing a `RESULT` line, and
   the working spell's turns in order (`autopilot-probe.mjs`'s header says
   what each should read):
   - off, one unread message: nothing sent in 75 s;
   - on (every 1 min), nothing waiting: nothing sent in 80 s;
   - a five-`sleep` turn with mail posted after its first tool call: ONE
     auto-nudge between tool calls and the turn intact; mail posted after
     that nudge draws no second one in the turn; at the turn's end the
     after-spell rule sends one at once; then quiet.

   The 2026-12-02 reading, on 2.1.332: 0, 0, then the nudge after 1 tool
   call and before 8, all five sleeps, no error row, the agent replied on
   the board both times without asking, and nothing after. Run it after any
   change to `autopilotDue`, `askAutopilot` or `autoText` (whose words were
   measured on a real Claude Code and are not to be shortened unmeasured),
   and after a Claude Code update that changes how a message written
   mid-turn is taken. Mail is posted as a colleague over MCP
   (`mobile-scratch-board/mcp.mjs`), the way an agent's own would be.
   On 2026-12-02 `/api/floor` read the desk `working: false` just after the
   nudge landed, mid-turn, in 2 runs of 2. It did not come back on
   2026-12-03 (12 samples of 12 working), and `isWorking` was rewritten in
   0.19.3. The probe still samples it. If it is seen again, start from the
   host's `state` events and `isWorking` (`src/floor.js`).

   ```bash
   .claude/skills/measure-a-real-window/autopilot-probe.sh [port]
   ```

   `limit-restart-probe.sh [port]` (OR-6, 2026-12-29) is its sibling for a
   usage limit: the reset is written into the scratch database, the board is
   killed the moment the restart message is seen and started again. It read
   one message before and one in all, with the fix AND on a copy without
   it (a real agent's turn empties the reset first), so it shows what a real
   desk does, not that the fix is there. The red row is test:autopilot's.

   Two more of the same shape (2026-12-29, their headers hold the readings):
   `slash-path-probe.sh [port]` (OR-227) sends a real desk messages that
   begin with "/" and are not commands, and prints the rows the floor files;
   `room-notice-probe.sh [port]` (OR-222) puts three real desks through a
   meeting's enter, lead and leave notices and counts the desks that answer
   with words (`PROBE_MODEL=sonnet`, `PROBE_ROUNDS`). To try other closing
   words, run it from a copy of the tree with `src/floor.js` changed there.
   Since 0.20.7 the notice rides the desk's next message, so its steps read
   0 filed and 0 answered, the lead's own notice counted apart, and it asks
   each desk where it is after `enter` and `leave`.
   `notice-rides-probe.sh [port]` (8994) is what a real Claude Code files
   for a note in front of a message: one taken mid-turn (the
   `queued_command` record still holds two blocks), one with a file, the
   lead's mail to a member not yet told, and the way back. Read the RESULT
   lines; "holding a tag" must be 0 on every user row.


8. **`room-asking-probe.sh`: a meeting-room message to a desk that is
   asking** (issue #74, 0.17.3). One command, about a minute of haiku
   turns, its own board (8988, with a key) and dev host, two scratch
   desks in a standing meeting, all torn down after. Each folder's
   `.claude/settings.json` puts Bash on `ask` in `default` mode, which is
   what makes the permission real on this machine (its own settings allow
   `touch`). 22 rows: the room send answers `held: 'asking'` for the
   asking desk and plain for the other; the bell on the asking desk is
   `409 asking`; nothing reaches it before Approve; after it the command
   runs and the reply carries the room's word; each desk has the room
   message exactly once; `/meeting/turns` folds both copies under one send.
   PASS twice on 2.1.332 (2026-12-02, at 87304f3 and again as saved). Its
   room Nudge all line reads `{none: true}`: nothing was waiting, so it
   proves nothing about the asking desk, and a hook-raised prompt's
   refusal is `test:floor`'s, not this. Run it after any change to
   `messagePlan`, `chatTo`'s asking path, `/meeting/send`, or how the host
   holds a message (`armHeld`).

   ```bash
   .claude/skills/measure-a-real-window/room-asking-probe.sh [port]
   ```

9. **`guest-probe.sh` and `guest-wake-probe.sh`: a guest acting on the
   owner's real desk** (0.17.4, task 446). The relay without the service:
   a scratch board with `ORCH_RELAY_SECRET`, this tree's host, one
   `claude -p` desk on haiku, and `verify-ui-change/relay-hop.mjs` twice,
   once as the owner and once as a guest (`HOP_ROLE=guest`, the default
   building's id from `/api/floor`). Each takes its port and the next two
   (the hops), refuses one that answers, and tears down after.
   - `guest-probe.sh [port]` (about 2 min): the guest's `/api/floor` under
     six spellings of its path (no `guests` key in any); the owner's people
     list; the guest's bell on the owner's idle desk with mail (delivered
     once, and a nudge-all straight after sends nothing); every
     own-operator route refused to the guest (`desk_not_yours`, the case
     and slash spellings included); then a revoke and a disconnect
     (`paused`) taking the guest off the owner's list at once.
   - `guest-wake-probe.sh [port]` (about 1 min): ends the desk's own
     Claude Code, then a guest's bell, and then a guest's plain message.
     Each starts it (`started: true`; costmo's ruling: a guest's message
     wakes a stopped agent, as today).

   A signed guest request is one the hop makes. A test that needs a
   request signed *before* something (a late, in-flight one) signs its own
   payload with an older `iat` (test:service's `guest({ iat })`).

   **Find a scratch desk's process by Claude Code's roster, never by
   `ps`.** Its command line carries no folder (the folder is the cwd), so
   grepping `stream-json` lists every desk on the machine, the operator's
   own app desks included: this probe's first cut nearly ended his. Read
   `~/.claude/sessions/*.json` for the entry whose `cwd` is the scratch
   folder. A scratch host's `hosted.window` is the folder's name, not
   `proc:<pid>`, so the board cannot tell you either.

   ```bash
   .claude/skills/measure-a-real-window/guest-probe.sh [port]
   .claude/skills/measure-a-real-window/guest-wake-probe.sh [port]
   ```

10. **`answer-probe.sh`: who may answer a prompt, on a real desk** (0.17.5,
   QA task 453; about 2 minutes). The same rig as guest-probe (a scratch
   board with a relay secret, this tree's host, one `claude -p` desk on
   haiku whose folder makes Bash ask, an owner hop and a guest hop). It
   reads: (a) a guest answers the owner's agent's AskUserQuestion, the
   agent replies with the guest's choice, and the owner's payload says
   `desk.answered` by the guest; (b) a guest's `/answer` and `/permission`
   (allow, a number, deny, cancel, a case spelling) on a Bash permission are
   refused, the prompt stands, nothing runs until the owner allows; (c) the
   owner and the guest answer one question in the same instant: one 200,
   the other 409 `answered` with `by`, one reply, and the loser's payload
   says who won. ✓/✗ rows and `FAILS n`. Its first run found that the
   plugin's hooks deleted the record `desk.answered` reads within seconds,
   which no stand-in suite could see: a probe with the plugin installed is
   the only place a hook's timing shows.

   ```bash
   .claude/skills/measure-a-real-window/answer-probe.sh [port]   # default 8993
   ```

11. **`sessions-probe.sh`: waiting, and several sessions of one agent, on a
   real desk** (0.17.6; about 2 minutes of haiku turns, a scratch board on
   8987, this tree's host, torn down after). Phases, each a `RESULT` line:
   1a a `run_in_background` Bash: `desk.waiting {kind: background, label}`
   on `/api/floor` after the turn ended, null once the job ends; 1b a
   foreground command: `working` throughout and `desk.waiting` null, since
   working outranks waiting (`waitingShown`, costmo 2026-12-04); 2 a second session in the same folder (`/api/floor/desk/twin`):
   each gets the `<other-sessions>` notice, each says hello on the board
   (the activity feed's `actor` per message, and which messaging tool each
   used); 2b one leaves and the other is told it is alone. The 2026-12-03
   reading on 2.1.332: all green on the second run, the day before that
   ruling. 1b's old "command seen false" (0.19.6, 0.19.7) was the ruling, not
   a fault: read 2026-12-19 on 2.1.348 with the host's records traced, the host
   said `{kind: command}` 10 s in and cleared it at the result, and the desk
   read working throughout. The old watch printed `working` only beside a
   change of `waiting`, so "working false throughout" was its first sample.
   2.1.348 also says `system/task_started` about 6 s into a foreground Bash
   and `task_notification` at its end; the host reads neither and needs
   neither.
   The notice rows (2, 2b) are read in the scratch board's own database
   since 0.20.0: `/api/floor/turns` hides `other-sessions` lines from a
   page (in v0.19.12 already), so through the route they read NONE twice
   with all three notices filed. PASS on 2.1.358 (2026-12-26): notices
   true/true, the alone notice read.

   ```bash
   .claude/skills/measure-a-real-window/sessions-probe.sh [port]   # default 8987
   ```

   Four things learned building it, each a trap for the next probe:
   - **Claude Code has a `SendMessage` tool of its own** (a message to a
     local Claude session, off the board). Told only "send_message", one of
     two sessions used it and its hello never reached the board. Any words
     the board sends an agent name the board's tool in full:
     `mcp__orchestratinator__send_message`.
   - **What a background job writes** (one record-order run, item 3's
     one-liner with a `run_in_background` prompt and
     `--permission-mode bypassPermissions` in a scratch folder):
     `system/background_tasks_changed {tasks:[{task_id, task_type:
     "local_bash", description}]}` at its start and `tasks: []` at its end;
     `task_started`/`task_notification` bracket it; the turn's `result` comes
     before the job ends, and the end starts a turn of its own. A foreground
     Bash gives `task_started`/`task_notification` too, never
     `background_tasks_changed`.
   - **A Stop hook does not fire mid-turn** when a message is folded into a
     running turn: UserPromptSubmit fires at the fold, Stop once at the
     turn's end (measured with `--settings` hooks writing to a file).
   - **2.1.332 refuses a bare foreground `sleep`** in some prompts
     (desktop-dev on sim1): seed a long foreground command with a real one
     (a benchmark, a test run), and read `waiting.label` for what ran.

12. **`state-probe.sh`: a desk's turn state, and what its host said about
   it** (0.17.7's QA round, 2026-12-04; about 8 minutes of haiku turns).
   Scratch board on 8985, `state-proxy.mjs` on 8986 between the host and
   the board, this tree's host at a 10 s heartbeat (`HB=` to change it),
   and `crashloop-claude.sh` as the host's Claude Code: the real one for
   the main desk, exit 1 for a second session while `crash.flag` stands.
   Each phase prints a RESULT line:
   - A, L2: a Bash permission stood 15 s with 0 `waiting:command` from the
     host, and the first came 10.2 s after the allow, `since` = the allow.
   - D1 and D2: a 38 s turn with no tool, with the board restarted mid-turn
     in D2. Before the registration fix, 69 of 75 and 23 of 27 reads were
     idle; 0 and 0 after.
   - B1: the host said `command`, and desk.waiting was set in 0 reads while
     the turn ran.
   - B2: waiting:background after the turn and not working, none during.
   - C, L4: the second session started 3 times (made, then one per
     message), stood `agent_crashloop` from the second, was not started
     again in 75 s, and its sibling got 0 `<other-sessions>` lines.

   ```bash
   .claude/skills/measure-a-real-window/state-probe.sh [port]   # default 8985
   ```

   Why a proxy: `/api/floor` cannot say what the host said. Working
   outranks waiting there, so a host's `command` wait is hidden while the
   turn runs, and the probe needs the host's own words with times
   (`events.jsonl`). Three traps it met:
   - **Claude Code asked a permission for `node -e …` with `Bash(node:*)`
     allowed** (2.1.332), and refused a bare `sleep 25`. A phase that is
     not about prompts allows them itself (the probe's allower from phase
     D on); one that is about a prompt holds it (A).
   - **A board the probe restarts is started detached**, so it outlives
     the probe if the run is cut. Its pid goes into `board.pid`, which the
     runner's teardown kills. The first cut left one up for two hours.
   - **The wrapper is copied into the scratch folder and given the real
     `claude` path there**: a host passes a desk's Claude Code none of
     its own variables (`windowEnv`), so a flag or log path in the
     environment would not reach it.

13. **`push-probe.sh`: the push summary on a real desk** (0.17.8/0.17.9,
   QA task 466; about 4 minutes). A scratch board on 8996, this tree's
   host, and one `claude -p` desk on haiku whose folder makes Bash always
   ask. What `GET /api/push/summary` says for a permission, a question,
   mail on an idle desk, each one answered, a permission answered before
   the service's next look, and a desk that ends while asking. It also
   checks that no body carries an agent's or a person's words. There is no
   relay hop: a local request reads the summary as the owner, as the
   service does. `PUSH_PROBE_END_AFTER_S` puts the desk's end past a
   heartbeat. Prints ✓/✗ rows and a FAILS count, and leaves its logs in
   `$TMPDIR/push-probe`.

   ```bash
   .claude/skills/measure-a-real-window/push-probe.sh [port]   # default 8996
   ```

14. **A real push to a phone, end to end** (0.17.12 Walk away, 2026-12-07;
   no script, because it is three lanes). push-probe stops at the board's
   summary. Whether the service then pushes and a device shows it takes a
   real app, the dev service and a simulator, about 25 minutes with the
   simulator build. Run it in a room, with the coordinator naming the
   rows:
   - **costmo's yes to hidden scratch-app launches**, once per round, by
     dialog. Nothing goes on his screen.
   - **desktop-dev**: a hidden scratch app with core's tree packed in (a
     patch with sha256s, **post-a-patch**), Share on, a desk that asks
     (a permission standing). A hidden app has no focused window, so "at
     the desk" is `POST /api/push/presence {active:true}` sent by hand
     every 5 s: the body the app sends when a window has focus. It takes
     the run slot.
   - **service-dev**: mints a dev operator Key (a file, 0600; never the
     code in a message), reads its log for `pushes sent` and failures by
     each row's time window, and revokes the Key and forgets the board
     after.
   - **mobile-dev**: a Release build on the iPhone simulator (about 10
     minutes; may run beside a walk that times nothing), paired to the
     scratch app's board. Mint the pairing code (`POST /v1/devices/pair`
     with the same Key) **after** the app has connected its board, and
     open the `orchestratinator://pair?...` form of the link: the https
     form opens Safari on a simulator. Proof is the simulator's
     SpringBoard/apsd log ("Received remote notification request") plus
     the home screen's badge and Notification Centre.
   - **Two traps that make a row pass for the wrong reason.** The service
     holds every push while the phone made a request in the last 15 s
     (`Looking`), so the phone app is **backgrounded before each row**.
     And it holds an owner's push for up to 60 s after the last
     `present.active: true` (`PresentFor`), then 10 s of prompt settle, so
     a row expecting a push waits about 1½ minutes. Measured: 64–66 s.
   - The rows run: a negative (a prompt standing, nothing expected) before
     the positive, each for a fixed window, with all three lanes posting
     pass or break. Teardown: answer the prompt, unpair, Share off, quit
     the app, then service-dev revokes and reads back zero Keys, devices
     and boards.

15. **`lead-reroute-probe.sh`: a meeting's lead takes a member's question**
   (0.17.14's reroute, owed to 0.17.15 by QA's review of #85; about two
   minutes). Its own board (8994, with a key) and dev host, two scratch
   desks, `lead` and `member`, each folder's `.claude/settings.json`
   saying `model: haiku` and `defaultMode: default` (so the model is set
   with nothing written to `~/.claude/settings.json`, which the script
   hashes before and after and says "unchanged" or "CHANGED"). A standing
   meeting of the two with `lead` appointed; the member is told to ask the
   operator one question with AskUserQuestion. It reads:
   - nothing stood for the operator: the member's desk had no prompt and
     Needs you no question or permission row, sampled every 500 ms from the
     send until the member's turn ended, and again at the end;
   - the room has a `lead_rerouted` note, the member's, `to` the lead;
   - the member's own Claude Code got a deny naming the lead: the
     AskUserQuestion's `tool_result` in the member's transcript on disk
     (`~/.claude/projects/<the folder's slug>/`), `is_error`, its words
     "Not asked of the operator: lead leads this meeting…";
   - the lead's conversation got the passed question, a `context` turn
     labeled `meeting-lead` naming the member, the question and the board
     message number.

   PASS on 2.1.339 (2026-12-09, 14 rows, the 0.17.15 tree; settings.json's
   sha256 unchanged). The run's output is kept beside it,
   `lead-reroute-probe.out`. Two things it showed that no row asserts:
   haiku, denied, told the operator it had no answer to quote and would
   wait for the lead (it did not ask again), and the lead's next reply read
   as an answer to its brief ("nothing to route right now"), not to the
   passed question, so whether a lead acts on what it is passed is a walk's
   to read, not this probe's. Not covered: a permission (never passed on;
   `test:floor`), a restart between the reroute and the deny (`test:floor`,
   0.17.15), and the lead's answer reaching the member (passLeadMail;
   `test:floor`, and desktop-dev's Lead walk). Run it after any change to
   `leadReroute`, `leadRerouteWords`, or how the host answers a
   `permission` work item with a deny.

   ```bash
   .claude/skills/measure-a-real-window/lead-reroute-probe.sh [port]   # default 8994
   ```

16. **`bulk-session-probe.sh`: Select desks' Model… then New session**
   (0.17.15, about two minutes). Two `claude -p` desks on haiku, each
   with one turn, then `POST /api/floor/desks/model` (sonnet, high), then
   `/desks/new`. It reads that no desk is left `working` after Model…,
   that both desks are taken and land on a new conversation, and that
   each one's thought bubble (`last_message`) is empty there.
   **It runs the board and host from a copy of the tree** (`$TMPDIR/
   bulk-session-probe/repo`), with `saveDefaults` in `host/claude.js`
   pointed at a scratch `defaults.json`. Model… sends `/model` and
   `/effort`, and the host saves those as the machine's default, so run
   from the tree it would rewrite `~/.claude/settings.json`. The script
   refuses if that line has moved, hashes the real file before and after,
   and prints what the host saved instead.
   - **It is how BREAK 1 was found** (desktop-dev's walk; costmo's
     ruling was to fix it at once). After a turn, `set_model` writes a
     `<local-command-stdout>Set model to …` user record with `isReplay`
     and a uuid the host never sent, and no `result` follows. The host
     read it as a message taken, and the desk stood "working" until a
     turn that never came, so New session was refused "in the middle
     of a turn".
   - **The Agent driven alone did not show it**, with or without
     `--model`, fresh, after a turn or resumed. Only a real host's
     order did (a turn, its result, then the control). So reproduce a
     host-path fault through a real host first, and a bare Agent only
     after that.
   - The fix is `Agent.sentIds` (`test:agent` holds it).

   PASS on 2.1.339 (2026-12-09, 8 rows, settings.json unchanged). Run it
   after any change to how `host/agent.js` reads a `user` record or
   `command_lifecycle`, or to how the bulk routes or `last_message` work.

   ```bash
   .claude/skills/measure-a-real-window/bulk-session-probe.sh [port]   # default 8996
   ```

17. **`step-aside-probe.sh`: a desk nobody has spoken to steps aside for a
   conversation begun in its folder** (0.18.6, costmo's "Fix it in 0.18.6",
   2026-12-12). A scratch board and a dev host take a desk, which starts
   its Claude Code as New team does. Then, in the folder, a script's
   `claude -p` speaks, which must take nothing, and a person's interactive
   Claude Code opens on a pty (python3's, nothing on screen), must take
   nothing while silent, and is then typed into. The probe answers the
   folder's trust question itself: on 2.1.346 its first row is "No, exit".
   VS Code is never driven (its window would be on his screen). The rows: the host's "stepped aside" line, the
   desk held by the outside process on its conversation, that
   conversation's words on the floor, and a desk that has been spoken to
   staying the floor's. PASS on 2.1.346, about two minutes. Run it after
   any change to `Desk.watch`'s follow, `idleOwn` or `report`'s session.

   ```bash
   .claude/skills/measure-a-real-window/step-aside-probe.sh [port]   # default 8993
   ```

18. **`signin-methods-probe.sh`: which ways of signing in get past the
   desktop app's setup, and which one a desk runs on** (2026-12-12, asked
   for an Anthropic terms summary in the marketing room). Dummy keys in
   scratch `CLAUDE_CONFIG_DIR`s, about 15 seconds, macOS (zsh); the
   operator's sign-in is neither read nor written. On 2.1.346:

   | Where the credential is | Setup passes | Host reads signed in | Desk runs on |
   |---|---|---|---|
   | settings.json: `env` key, `apiKeyHelper` | yes | yes | that key |
   | a stored Console key | yes | yes | that key |
   | settings.json: Bedrock, Vertex | yes | yes | not read |
   | a key only in `~/.zshenv` | **no** | yes | that key |

   The last row is the gap: setup asks `claude auth status` with no shell
   and a handful of variables, so it stops at "Sign in to Claude", whose
   button is `claude auth login` with no options, though a desk, started
   through the shell, would have had the key. costmo dropped it
   (2026-12-12 and 12-21): do not offer it. **Not covered**: a real key, Console or cloud
   account finishing a reply, the app itself, Windows (no shell there, so
   settings.json is the only route, from the code), and whether the
   browser page `auth login` opens lets a person switch to Console. Run it
   when Claude Code updates and somebody asks about sign-in, and after a
   change to `host/auth.js` or the app's `claudeEnvironment` (the probe
   holds a copy of that list).

   ```bash
   .claude/skills/measure-a-real-window/signin-methods-probe.sh
   ```

`autopilot-probe.mjs` now samples `working`, the host's state and the last
turn for 4 s after the first auto-nudge lands: the 0.17.2 mid-turn
`working: false` did not reproduce on 2026-12-03 (12 of 12 working).

Rules that carry over unchanged: never the operator's board or config
(no `/model` or `/effort` typed anywhere a probe runs: they save the
machine's default), a scratch folder and a scratch board of your own, and
"measured" in a comment is a claim about a version that has since moved.

19. **`meeting-resume-probe.sh`: a recent meeting reopened** (0.19.2, P13;
   core-windows wrote it on Windows, the busy and second-session parts were
   added here). Two haiku desks, about 4 minutes, nothing on screen. 37 rows:
   the conversation the meeting had comes back (it still knows a word it was
   told) in about 2 s, the other member's process is not touched, a working
   agent finishes its turn and is kept absent, a second session starts again
   on its own conversation, and a conversation moved off the disk is
   `conversation_gone` with the agent left on what it had. Run it after a
   change to `reopen` in host/index.js or to `resumePlan`/`settleResumes`.
   Its transcripts stay under `~/.claude/projects/*meeting-resume-probe*`:
   delete those two folders after.
20. **`quit-probe.mjs`: a quit in the middle of a command, then a restart**
   (0.19.3, core-windows). `node quit-probe.mjs <core tree> [kill|stop]
   [port 8995]`, one haiku desk, about 2 minutes, nothing on screen. `kill`
   ends the host at once, as the Windows app did to 0.19.2; `stop` is
   `{type:'stop'}`, what the app sends since. After the restart the desk is
   moved to another conversation before anybody speaks: it must read idle and
   not working, and the move back must be taken. On 0.19.2 a hard quit read
   both at once and the move back was refused, 2 of 2. The command a hard
   quit cuts off outlives it on Windows (the probe counts it); after `stop`
   none is left, and that stop took 5.1 s. On a Mac both endings are a stop (6 s with a command running). Run it after a change to
   `isWorking`, to the host's stop, or to the app's quit.
   Each run uses a new folder; keep that. On Windows the command a hard quit
   cuts off holds its folder open, and a second run there fails with EPERM.

21. **`host-kill-probe.sh`: what a host killed outright does to a desk's
   messages** (0.19.7, item 6). About 4 minutes of haiku turns on its own
   board (8987) and dev host, nothing on screen. K1: a long turn, a message
   queued behind it, `kill -9` of the host, the host started again; K2: a
   first message to a stopped desk, the host killed 0.5 s after its Claude
   Code appears; K3: the next message. Each phase prints the desk's
   `working`, `delivery` and error, which words are on the board and which
   in the transcript, and whether the old Claude Code still runs. Read it,
   there is no verdict. On 0.19.6's host: K1's answer and queued message
   never reach the floor and the note stands "queued"; K2 is in the
   transcript and not on the floor; K3 goes in beside the standing note.
   On 0.19.7's: all of it on the floor, in order. The killed host's Claude
   Code lives on and finishes on its own (`desk-process.md`, the task 340
   bullet). Run it after any change to `leftoverDesks`, `adoptLeftover`,
   `noteRead` or `follow`, and after a Claude Code update.

   ```bash
   .claude/skills/measure-a-real-window/host-kill-probe.sh [port]
   ```

   **On a Linux machine with no Node** (the Raspberry Pi), the probe can't
   run. The same reading is taken from outside a packaged test copy, with
   perl, pgrep, python3 and curl: [`linux-outside.md`](linux-outside.md)
   (core-pi, 0.19.7).

22. **`docker-host-probe.sh`: a host against a board in Docker**, the last
   release's host beside it (0.20.7, OR-197 and OR-229). It builds the image
   from a commit and runs each host against two containers of it, one published
   on every address as compose does and one on 127.0.0.1 alone, where `::1` is
   refused. Two real desks a run, all runs at once, nothing on screen: about 2
   minutes after the build, 45 s with `-` (no control).

   ```bash
   .claude/skills/measure-a-real-window/docker-host-probe.sh [<new ref>] [<old ref>|-]
   ```

   Rows: the host registers; a message is answered; a file each way, its bytes
   compared; the container restarted under the host; an update that reads
   `/health` and ends in the host's own exit; and the fault OR-197 is about,
   Node's four file workers held while the connections are cut. 0.20.6 is red
   on that row and on the stop after it, in both pairings; 0.20.7 on none.
   A run where the control is not red there has not shown the fix.
   It does not show: the page's Update with a real rebuild, a host under
   launchd, Windows, Linux, or an engine other than Docker Desktop.

   **`unlist-folders.mjs <scratch folder>/`**, which it ends with, is for any
   probe here: Claude Code keeps an entry in the operator's `~/.claude.json`
   for each folder it ran in, and `claude mcp remove` leaves the entry. It
   takes out only entries under a folder of /tmp or $TMPDIR.

## Before 0.15.0: the window layer (an interactive Claude Code)

This repo drives a program it does not own. Every rule in `host/window.js` is a
claim about how Claude Code behaves, and **the only thing that can settle such a
claim is a real Claude Code**. Neither of the other two options can:

- **`npm run test:window` uses a stand-in.** A `cat` that appends stdin accepts
  the Enter a TUI drops, never queues, never redraws, and has no transcript of
  its own. It proves the *delivery path*, which is why it exists — it cannot
  prove anything about the program at the other end.
- **The live board is the operator's.** Experimenting there puts test traffic in
  real conversations and permission prompts on the floor he is watching.

So: a third window, that belongs to you. It costs a few minutes and about a
minute of tokens, and it is the difference between knowing and guessing.

**This is not a last resort.** On 2026-09-01 the whole design of `send()` rested
on a comment saying a paste into a running turn "is not queued, it is dropped —
it was losing two messages in three". It had `measured` next to it. It was
false, and one probe disproved it in under five minutes:

| the claim | what a real window did |
|---|---|
| pastes into a running turn are dropped | five for five arrived, queued, and were recorded **in order** |
| a queued message waits for the turn to end | read after **0.8s**, answered after **2.3s**, mid-task |

**A comment saying "measured" is a claim about a version that has since moved.**
Re-measure before building on one.

## The script

[`probe.mjs`](probe.mjs) does the fiddly parts. Everything below is also written
out by hand, because when it misbehaves you need to know what it was doing.

```bash
SP=<your scratchpad>
node .claude/skills/measure-a-real-window/probe.mjs up   "$SP/probe" auto
node .claude/skills/measure-a-real-window/probe.mjs say  "$SP/probe" 'a long task…'
node .claude/skills/measure-a-real-window/probe.mjs watch "$SP/probe"      # busy? footer?
node .claude/skills/measure-a-real-window/probe.mjs say  "$SP/probe" 'PING: answer PING-OK'
node .claude/skills/measure-a-real-window/probe.mjs timeline "$SP/probe"  # every record, in order
node .claude/skills/measure-a-real-window/probe.mjs down
```

## Never the operator's session

Use a **separate tmux socket**, not just a separate window. `-L probe` is a
different server entirely, so nothing you do can reach `orch`, and
`tmux -L probe kill-server` cannot take his desks with it.

```bash
tmux -L probe new-session -d -s p -n probe -c "$SP/probe" -x 200 -y 50 'exec claude'
```

`-x 200 -y 50` matters. A detached session defaults to 80 columns, and **pane
width changes what parses** — a footer that fits at 160 wraps at 80 and the
capture no longer contains the string you are looking for.

**Say which window you are working in.** The operator can attach to any socket,
and on 2026-09-01 he did — typing into the probe pane while it was being
measured, which read as a phantom keystroke source and cost a round to chase
down. He is not doing anything wrong; he cannot see a window he was not told
about. Name it, and give him one you are not using if he wants to play.

**The same goes for background sessions.** `claude agents --json` lists every
one on the machine, and `claude stop <id>` on one that is not yours ends
somebody's conversation holder with nobody watching. Make your own to
measure against — see "A background session" below — and stop only that.

## The probe inherits your environment

**Since 0.15.0 the same holds for a `claude -p` probe** (core-windows,
0.18.6): one started from inside an agent's own Claude Code inherits its
`CLAUDE*` markers and is written as a child session (`derived-from … via
subprocess`), which is not what a desk writes, and cost one false reading.
Unset every `CLAUDE*` variable first, as `windowEnv()` does for a desk
(`PARENT_SESSION` in `host/claude.js`).

A fresh `tmux -L probe` server takes its environment from whoever starts it,
and when that is a Bash tool inside a Claude Code session the pane gets
`CLAUDECODE=1`, `CLAUDE_CODE_ENTRYPOINT=claude-vscode`, `CLAUDE_CODE_SESSION_ID`
and a dozen more — a window that is, as far as Claude Code can tell, nested
inside an IDE session. Read what the pane actually got, not what you exported:

```bash
ps eww -o command= -p "$(tmux -L probe list-panes -t p:probe -F '#{pane_pid}')" | tr ' ' '\n' | grep '^CLAUDE'
```

Strip them with a loop under `bash -c`, not with an `env -u` list held in a
variable: zsh does not word-split `$UNSET`, so `env $UNSET …` hands `env` one
argument, unsets nothing, and prints no error (measured 2026-09-03).

```bash
bash -c 'for v in $(env | grep -oE "^CLAUDE[^=]*"); do unset "$v"; done
         node .claude/skills/measure-a-real-window/probe.mjs up "$1" auto' _ "$SP/probe"
```

One thing this did not unlock: `CLAUDE_FORCE_DISPLAY_SURVEY=1` never drew the
"How is Claude doing this session?" survey in a probe on 2.1.258 — three runs,
stripped or not, watched for over a minute after the turn. Whatever gates it is
not the environment alone, so the survey is not something a probe can currently
be made to show; `open()` in `host/window.js` says what was done about it
instead.

## A probe can update the machine's Claude Code

A window started on a profile of its own (`CLAUDE_CONFIG_DIR` pointing at an
empty directory, as for a first-start measurement) updates the one global
install of Claude Code that every desk runs. The footer reads
"Auto-updating…" while it does. **Do not kill the probe until that footer is
gone.** On 2026-11-09 a probe was torn down about a minute into an npm update
from 2.1.300 to 2.1.321. That left the old package moved aside as
`node_modules/@anthropic-ai/.claude-code-<random>`, a 500-byte placeholder
`claude.exe` in the new one, and no `bin/claude`. Windows already running
were fine, because each had its binary loaded. Everything that starts
`claude` fresh failed: the live host's `claude mcp add` logged
`spawn claude ENOENT`, so a Take a desk on the floor failed, and so would
every window the floor opened. It went unnoticed for eight hours. It was put
back by moving the old directory back and relinking `bin/claude`.

`DISABLE_AUTOUPDATER=1` in the pane's environment did not stop it. Measured
on 2.1.300 with the same profile shape the next day, the window updated the
install to 2.1.322 and finished. Updating is not the fault, and the
operator wants Claude Code to update. The fault was interrupting the update.
So after any probe:

```bash
claude --version                       # answers, and names the version that is now installed
ls -la "$(dirname "$(command -v node)")/claude"   # the link exists
ls -a "$(npm root -g)/@anthropic-ai/"  # no .claude-code-<random> left beside claude-code
```

A version newer than the one the probe started on is the update having
finished. Say so in the round's report, since every rule in this skill was
measured on a version.

## Getting a window up

Two dialogs stand between `exec claude` and a usable window, and **neither is
auto-answered** — `ANSWERS` in `host/window.js` is deliberately one question
long. Answer them yourself:

```bash
# trust dialog: an arrow list with the cursor on "No, exit" — move down, then confirm
tmux -L probe send-keys -t p:probe Down; sleep 0.5; tmux -L probe send-keys -t p:probe Enter
# MCP dialog: an arrow list too, cursor starts on "Continue without using this MCP
# server" — Enter there *disables* the server. Up twice lands on "Use this MCP
# server"; a digit moves nothing (measured 2026-09-03, see host/window.js's
# startupQuestionOf).
tmux -L probe send-keys -t p:probe Up; sleep 0.4; tmux -L probe send-keys -t p:probe Up
sleep 0.4; tmux -L probe send-keys -t p:probe Enter
```

- `Quick safety check: Is this a project you created or one you trust?` — the
  folder-trust dialog, on any directory Claude Code has not seen. On 2.1.258
  it is `❯ No, exit / Yes, I trust this folder` with the cursor on **exit**:
  a digit does nothing and Enter alone quits (measured 2026-09-03 — "1 then
  Enter" exited rc=1 three runs in a row, and every capture afterwards said
  "no server running", because the pane's exit took the server with it).
  Run the pane as `claude; echo "[exited $?]"; sleep 900` while measuring, so
  an exit is something you can read rather than a server that is gone.
- `New MCP server found in this project` — if the scratch dir is under a repo
  with an `.mcp.json`. Keep the probe dir somewhere with none.

Permission mode is cycled with `BTab` (**not** `S-Tab`), in the order
auto → manual → accept edits → plan → auto. Loop until the footer reads what you
want rather than counting presses:

```bash
for i in 1 2 3 4 5; do
  case "$(tmux -L probe capture-pane -p -t p:probe -S -2 | tail -1)" in *"auto mode on"*) break;; esac
  tmux -L probe send-keys -t p:probe BTab; sleep 1
done
```

Use **auto** when you want tool calls to run, **manual** when you are trying to
raise a permission prompt on purpose.

## Making it busy — and the shape of the task decides the answer

This is the part that produced the one wrong number in that session, and it is
worth more than the mechanics.

| task | what it measures |
|---|---|
| `write out the numbers from 1 to 3000, one per line` | one uninterrupted assistant message. **No step boundary until it ends.** |
| `do this as six SEPARATE Bash calls, one at a time: echo A … echo F` | ordinary agent work: a boundary every few seconds |

A queued message injected into the first shape waited **41 seconds** — and that
number is an artefact of the task, not a fact about Claude Code. The same
measurement against the second shape was **0.8 seconds**. Quoting the first would
have described a working feature as impossible.

**Match the task shape to the behaviour you are claiming.** If the answer turns
on a boundary — a step, a tool return, a poll — the task must actually have them.
The single-message form is still worth running, as the *worst* case; just never
report it as the case.

Whether it is working is the status line, positionally:

```bash
tmux -L probe capture-pane -p -t p:probe | tail -1   # "· esc to interrupt ·" → busy
```

Not a grep of the capture. `capture-pane -S -N` is N lines of scrollback **plus
the whole visible pane**, so a grep matches the conversation too — including a
window discussing this very string.

## The transcript is the instrument

The pane tells you what a person would see; the transcript tells you what
happened, with timestamps to the millisecond.

```
~/.claude/projects/<cwd with / and . replaced by ->/<session-id>.jsonl
```

**Parse every record type.** This is the mistake that cost the most time in that
session: a probe that only looked at `type: 'user'` and `type: 'assistant'`
concluded a queued message was never recorded, when three other records had
written it down immediately. `readTranscript()` in `host/window.js` had the same
blind spot, and it was a real bug, not just a measurement error.

Types seen so far — dump them all before filtering:

| type | what it is |
|---|---|
| `user` / `assistant` | the conversation |
| `queue-operation` | `enqueue` when a message is queued, `remove` when read. `content` holds the text |
| `attachment` | `attachment.type === 'queued_command'` is a message injected mid-turn — **the only record of one** |
| `system`, `summary` | noise for most purposes |

```bash
node -e 'const fs=require("fs");
for (const l of fs.readFileSync(process.argv[1],"utf8").split("\n")) { if(!l.trim())continue;
  const j=JSON.parse(l);
  console.log(String(j.type).padEnd(16), String(j.operation||j.attachment?.type||"").padEnd(15), j.timestamp); }' <transcript>
```

## A line in the composer that nobody typed

Since 2.1.300 Claude Code draws a **prompt suggestion** a few seconds after
a turn ends: a plausible next message, as ghost text after the cursor. On a
plain capture it is indistinguishable from a typed draft, and on
2026-11-02 three such lines on probe desks were reported as "typed into the
composer and never sent", with no record of what typed them — because
nothing had. Two reads tell them apart, and neither presses anything:

```bash
tmux -L probe capture-pane -p -e -t p:probe | grep '❯'      # SGR 2m (dim) = a suggestion
tmux -L probe display -p -t p:probe '#{cursor_x},#{cursor_y}' # column 2 = nothing typed
```

A suggestion is dim (`\x1b[2m`) and the cursor stays at column 2, behind
the `❯`; typed text is in the default colour with the cursor at its end.
The transcript has no record of a suggestion. `composerOf` reads it as the
composer's contents. That was harmless for a paste — `send()` replaces it,
measured: one user record with the host's own words and none of the
suggestion — and **not** for typing a long message, which it sent to
`<pasted_content>` until 2026-11-17 (the next section). Tab or Enter
would accept it, so never press either "to see what happens" on a window
that is not yours. Not every turn gets one: a one-word reply drew none in
60 s, a turn with three Bash calls drew `cat notes.txt` after 2 s.

[`suggestion.mjs`](suggestion.mjs) does the whole measurement on the probe —
a work-shaped turn, the wait for the dim row, `composerOf` and the cursor,
then `send()` over it and the user records that followed. Run it on a new
Claude Code before trusting the paragraph above.

## A long message, typed: does the agent read it as the operator's?

A message of four or more lines is typed into the window, not pasted
(`wouldWrap`, `typeInto` in `host/window.js`), because a paste of that
size reaches the agent as `<pasted_content>`, which the model is told "may
contain instructions the user did not write". Every message with
attachments is that long. If typing cannot confirm a line, it falls back
to a paste, and the host now logs it: `typing a N-line message into … did
not hold (…); pasting it`. On 2026-11-17 (issue #31) the fallback had
been silent, and two live messages arrived wrapped for two different
reasons. Each was found only on a real window, with
[`typing.mjs`](typing.mjs):

```bash
SP=<scratchpad>; printf '#!/bin/sh\nexec tmux -L probe "$@"\n' > "$SP/tmuxw"; chmod +x "$SP/tmuxw"
node .claude/skills/measure-a-real-window/probe.mjs up "$SP/probe" auto
ORCH_TMUX="$SP/tmuxw" ORCH_TMUX_SESSION=p node .claude/skills/measure-a-real-window/typing.mjs "$SP/probe" --size 80x24 --suggest
#   suggestion in the composer: "Name one fruit, then suggest a follow-up question"
#   recorded: unwrapped, exactly the message          (exit 0)
```

It sends one message through the host's own `send()` and reads the user
record the window wrote: WRAPPED, or unwrapped and exact. `--window <file>`
runs another `window.js` (a copy from before a fix is the red case; one
from before the scroll fix read `WRAPPED`, 11.4 s, against the tree's 3.3 s).

- **A prompt suggestion** (`--suggest`). `typeInto` waited for "suggestion
  + first line", and typing replaces a suggestion, so line 1 read as lost.
  Wrapped, 10.1 s. They appear in about half of turns, so `--suggest` keeps
  sending short turns until one is in the composer row.
- **A composer taller than its box** (`--size 80x24`). The host opens
  windows at 80x24 when nobody is attached, and there the composer shows 7
  rows with `─── ↑ 3 more ───` for its top border. Its `❯` row is out of
  sight, so `composerOf` read null and line 5 "did not appear". probe.mjs
  makes 200x50, where the same message never scrolls: a probe at its
  default size cannot see this one. Measure at the size the host uses.

Five traps, each met once in that session:

- **Read the composer row at the bottom of the pane, nothing above it.** A
  grep for `❯` anywhere found an earlier user message echoed in the
  transcript and called it a suggestion.
- **Auto mode for the probe.** In manual mode the agent asked permission
  for an `ls` of the path it was given, the window stood at the question,
  and `send()` answered `asking` correctly. It read as a failure of the fix.
- **`send-keys -l --` for text that starts with `-`.** An attachment line
  is `- /path`, and without `--` tmux takes it as a flag ("invalid flag").
- **zsh does not split `$size`**: `set -- $size` gave one word and
  `resize-window` an empty `-y`, so two runs meant to be at 80 columns
  were both at 200. Read the pane's size back (`typing.mjs` prints it).
- **An agent's account of a file is not the file.** The probe told the
  operator an uploaded PDF was "only pages 1–8 of the 54". The upload was
  byte-identical to the original (`shasum -a 256`, and the page tree's
  `/Count 54`); the agent had read part of it. Check the bytes before
  calling an upload broken.

To see why typing did not hold, not only that it did not, copy `host/`
into the scratchpad, add a `console.error` of `composerOf`'s reading and
the `want` at the miss in `typeInto`, and pass that copy as `--window`.
That is how both causes were named, in one run each.

## Recording the pane over time

For anything about *timing* on screen, a single capture is not enough — see
[`watch-the-window`](../watch-the-window/SKILL.md), which is the sibling of this
skill: it records panes and the board's awaiting state for a window that already
exists. Use that one for a desk that is misbehaving, this one for a question
about Claude Code itself.

## A question form

[`form.mjs`](form.mjs) raises a real AskUserQuestion on the probe, reads it
every way the floor does, and — given answers — plays them through the host's
own `answerSteps` and `answerQuestion` and reads the tool result back out of
the transcript.

```bash
PROBE_SOCKET=probe node .claude/skills/measure-a-real-window/form.mjs "$SP/probe" \
  'two single-select questions: header "One", question "Which one?", options Alpha, Bravo; header "Two", question "And which?", options Red, Green' \
  '[{"choose":[1]},{"choose":[2]}]'
# pane 200x50 alternate_on=1; top line …
# readQuestions  → One[single,3] Two[single,3]
# formFromInput  → One[single,3] Two[single,3]
#   rows, numbers, free-text rows, kinds and strip: IDENTICAL
# settleForm     → from=pane: a form of 2 question(s) read off the pane
# answerSteps    → Left Left Left 1 2
# answerQuestion → ok=true code=- done=[Left Left Left 1 2 Enter(confirm)] in 4612 ms
# tool result    → "Your questions have been answered: …"
```

Leave the answers off and it cancels with Escape.

A typed answer on a single-choice question is a different path: the keys end
at `N Enter`, the tool result is the decline, and the floor then sends one
message carrying every answer. `form.mjs` plays the first half;
[`clarify.mjs`](clarify.mjs) plays the second from the same answers and
reads the receipt — the user record and the agent's reply — which is the
only proof the ruling on issue #7 (2026-11-02) is what runs:

```bash
PROBE_SOCKET=probe node .claude/skills/measure-a-real-window/form.mjs "$SP/probe" \
  'three single-select questions: header "Colour" …; header "Fruit" …; header "Weekday" …' \
  '[{"choose":[3]},{"choose":[4],"text":"I like Dragon Fruit"},{"choose":[3]}]'
# answerSteps    → Left Left Left Left 3 4 Enter
# tool result    → "The user doesn't want to proceed with this tool use…"
PROBE_SOCKET=probe node .claude/skills/measure-a-real-window/clarify.mjs "$SP/probe" \
  '[{"choose":[3]},{"choose":[4],"text":"I like Dragon Fruit"},{"choose":[3]}]'
# clarifyMessage → "Colour: Orange. Fruit: I like Dragon Fruit. Weekday: Friday."
# user record    → 2026-11-02T20:24:29.867Z "Colour: Orange. Fruit: I like Dragon Fruit. Weekday: Friday."
```

What `form.mjs` was built to measure, and what it found on 2.1.284
(2026-10-01, issue #7):

- **`#{alternate_on}` is 1.** The window draws on the alternate screen, so
  `capture-pane -S -N` above the visible pane is *startup output*, not the
  conversation, and nothing a redraw removes is anywhere.
- **A form taller than the pane loses its top rows.** Resize before raising
  (`tmux -L probe resize-window -t p:probe -x 80 -y 24` — what a window is
  until somebody attaches) and a 26-row form has no header row: `readQuestions`
  says `not_a_form`. Make only the second tab tall and it says `form_cut`.
  The form built from the call's input is unaffected, and the cut form still
  takes its keys.
- **A bare paste is declined.** Given only a pasted block, the window answers
  "Your message contained only pasted text, with nothing from you saying what
  to do with it" and waits. Type the instruction (`send-keys -l`), which is
  what `form.mjs` does; `probe.mjs say` pastes, and is right for everything
  that is not an instruction to follow.
- **The open call is the last one without a result.** Two questions with the
  same text fail validation at once, the model retries, and the form on
  screen belongs to the retry.
- **A late key.** Point `ORCH_TMUX` at a wrapper that holds one `send-keys`
  back a few seconds and the host sees what a stalled window looks like;
  `form.mjs` reads the pane on the socket directly, so only the host's keys
  are delayed.

**A question with previews** (2.1.325, 2026-11-14). Ask for options that
"each carry the optional preview field" and the window draws the question
side by side. What was measured, each on a real form:

| form | keys | what the window did |
|---|---|---|
| one question, previews | `2` | cursor to row 2, preview swapped, form standing |
| | then `Enter` | "→ Bravo", form gone, no review screen |
| preview question, then a plain one | `Left Left Left 2 Enter` | first tab ☒, second tab showing |
| | then `3` | review screen with Bravo and Blue |
| plain, preview, plain | `Tab`, `Left`, `Right`, `BTab` on the preview tab | each walked the strip as on a plain tab |
| one option of three with a preview | (drawn) | the whole question side by side; "No preview available" on the other rows |
| multi-select given previews | (drawn) | an ordinary multi-select, with "Type something" |
| one question, previews, three rows | `4` | nothing: no such row, cursor still on row 1 |

The layout has no "Type something." row, its status line is "Enter to select
· ↑/↓ to navigate · n to add notes · Esc to cancel" (with "Tab to switch
questions" before the last part in a form of several, wrapping at 80
columns), and a preview taller than the pane's room is clipped by the
window ("✂ 5 lines hidden"), so the form itself was not cut at 80x24.
`form.mjs` answers these through the host as any other form; the rows it
prints for `formFromInput` match the pane's now that the call-built form
leaves the free-text row out.

[`raise.sh`](raise.sh) is how the table was made: it raises a form and
leaves it standing, where `form.mjs` answers or cancels the one it raises.

```bash
.claude/skills/measure-a-real-window/raise.sh 'one single-select question: header "Where", …' 14
tmux -L probe send-keys -t p:probe 2; tmux -L probe capture-pane -p -t p:probe | grep -v '^\s*$' | tail -12
tmux -L probe send-keys -t p:probe Escape     # when done
```

Timing on a probe is the floor of it, not the case: last digit to "Ready to
submit your answers?" was 28–57 ms on a window with a short conversation. A
desk with a long one was not measured — forms are not raised on his desks.

## A probe desk on a throwaway board — the whole path, without deploying

The probe above answers "what does Claude Code do". When the question is
"what does *our* code do with it" — a receipt in `send()`, a hook the plugin
forwards, a state the page draws — the throwaway window is not enough: the
host's `send()`, the server's `ingestHookEvent` and the page all have to be
in the loop, and the live board is the operator's. This is how the 0.10.9
round (issues #9/#10/#15, 2026-11-03) was built and driven end to end with
the live board untouched; the tools are in [`probe-desk/`](probe-desk/).

```bash
D=.claude/skills/measure-a-real-window/probe-desk
P=/Users/costmo/Documents/dev/appideas/coord-probe-NNN        # under the host's roots, a name of your own
$D/make-probe.sh "$P"                                         # hooks → $P/hooks.log, a CLAUDE.md, filler.txt

# the throwaway server, from the tree, on a private port, with its own key
PORT=8905 DB_PATH=./data/scratch-NNN.db ORCH_AUTH_TOKEN=probe-NNN ORCH_AUTH_MODE=enforce node src/server.js &
# bind the probe to it (Claude Code's own CLI; the live host then skips the folder as "another board")
( cd "$P" && claude mcp add -s local --transport http orchestratinator http://localhost:8905/mcp \
    -H "X-Channel: coord-probe" -H "X-Agent: probe" -H "X-Orchestratinator-Key: probe-NNN" )
# a second host, from the tree, pointed at it — it discovers only the probe (every other desk is another board's)
ORCH_URL=http://localhost:8905 ORCH_AUTH_TOKEN=probe-NNN ORCH_HOST_ROOTS=/Users/costmo/Documents/dev/appideas \
  ORCH_HOST_ID=probe-host ORCH_HOST_NAME='probe host' ORCH_TMUX_SESSION=orch ORCH_HOST_CONFIG=/nonexistent/host.json \
  node host/index.js 2>&1 | while IFS= read -r l; do printf '%s %s\n' "$(date -u +%H:%M:%S)" "$l"; done > rec/host.log &
# open the window from the floor: POST /api/floor/open {channel, agent}; the pane is orch:<folder name>
# the tree's hook, beside the installed plugin's, so the new events reach the throwaway board
#   (the installed plugin fires only the events its cached hooks.json names; the probe's own
#    settings.json can run plugin/hooks/report.mjs from the tree for all twelve — see make-probe.sh's output)

mkdir -p rec
$D/pane-recorder.sh rec/pane.log orch:coord-probe-NNN &                     # every change, 150 ms
$D/floor-recorder.sh rec/floor.log http://localhost:8905 coord-probe probe & # the desk, on change
PROBE_DIR="$P" REC="$PWD/rec" BOARD=8905 CHANNEL=coord-probe AGENT=probe \
  node $D/probe-send.mjs send '/btw what is 2+2?' 25     # → host log, floor changes, hooks, every record, pane frames
node $D/size-matrix.mjs 3 240                             # a 3-line 240-char message for the wrapper matrix
```

What to know before trusting a reading from it:

- **Which plugin a window runs is decided at its start.** The installed
  plugin fires only the events its cached `hooks.json` names; the window has
  to be reopened to take a new one (`claude plugin update` says "Restart to
  apply"). Register the tree's `report.mjs` in the probe's *own*
  `.claude/settings.json` for the events under test, and `/exit` + reopen
  from the floor when the settings change.
- **`/model <name>` and `/effort <level>` as commands write the operator's
  machine-wide default** (`~/.claude/settings.json` `model`,
  `modelSettings.<model>.effortLevel`), and so does Enter in the picker.
  The probe changed his, twice, and they were put back by hand — copy that
  file before any measurement that touches a model and put it back after
  ("A model or effort change", below). Only the picker's `s` does not
  write it.
- **A compaction needs a context behind it.** Read `filler.txt` once (~85k
  tokens) for a 10–15 s manual one; `/autocompact 100k` and two reads
  provoked an auto one that thrashed three times and ended in a StopFailure
  — which is the measurement you want for that error, and costs about a
  dollar on Sonnet.
- **The pane's width is whoever is attached.** The `orch` session had a
  client, so the probe pane was 180 columns, not 80 — read footers rejoined.
- **Tear down everything, by name.** Leave the desk through the floor
  (`POST /api/floor/desk/leave`: the host closes the window and removes the
  binding), kill the second host and the server, the recorders and the
  headless Chrome, each by the pid it was started with (drive.mjs writes
  its Chrome's to `ORCH_CDP_PIDFILE`; `end_chrome` in
  verify-ui-change/own-pids.sh), delete the scratch DB and the probe
  folder, and `POST /api/admin/channel/delete {channel, confirm: channel}`
  on the *live* board if the probe was ever taken there — the persona rows
  stay otherwise.

### Tighter isolation, and a move measured end to end (task 253)

The recipe above shares two things with the operator: the probe pane lands
in his `orch` tmux session, and the probe folder sits under the live host's
roots, kept off his board only by the "another board" skip. For issue #24
both were taken away, and nothing of the probe was ever visible to the live
host:

```bash
E=$SP/e2e; mkdir -p $E/root $E/rec
$D/make-probe.sh $E/root/probe-desk                        # the scratchpad: no host's roots reach it
printf '#!/bin/sh\nexec tmux -L probe253e "$@"\n' > $E/tmuxw; chmod +x $E/tmuxw   # a tmux server of its own
# the second host: ORCH_TMUX names the wrapper, ORCH_HOST_ROOTS only the probe's parent,
# and every line stamped to the millisecond, because a race is read off this log
ORCH_TMUX=$E/tmuxw ORCH_TMUX_SESSION=orch ORCH_HOST_ROOTS=$E/root ORCH_URL=http://localhost:8905 … node host/index.js 2>&1 \
  | perl -MTime::HiRes=time -ne 'BEGIN{$|=1} my $t=time; my @g=gmtime($t); printf "%02d:%02d:%02d.%03d %s",$g[2],$g[1],$g[0],($t-int($t))*1000,$_' > $E/rec/host.log &
# take the desk through the floor's own routes — POST /api/floor/browse {host_id, path: $E/root}, then
# POST /api/floor/desk {host_id, path, channel, agent} — which runs the real `claude mcp add`;
# answer the trust question on the wrapper's socket (Down, Enter), since nobody else can see it
```

Strip the `CLAUDE*` environment from the host's shell as for any probe —
the host passes it on to every window it opens. Its tmux pane is then
`$E/tmuxw list-panes -a`, its sessions `rec-roster.mjs`, its desk on every
floor `rec-floor.mjs`, and a move with the window held is
[`held-move.mjs`](probe-desk/held-move.mjs):

```bash
node $D/rec-floor.mjs  $E/rec/floor.log  http://localhost:8905 probe 600 &      # the desk on every floor, 100 ms
node $D/rec-roster.mjs $E/rec/roster.log <session-prefix> probe-desk 600 &     # the roster, 5 ms
ORCH_CDP_PORT=9253 node --experimental-websocket $D/held-move.mjs http://localhost:8905 probe-host \
  $E/root/probe-desk $E/tmuxw probe coord-probe-a coord-probe-b 6000 $E/shots card
```

What reading those four side by side showed, at 9d0e652 and then on the
fix: the closing window out of the roster 4–14 ms after the host's "closed
its window" line, the reopen 78–85 ms after it, and — the thing nobody had
predicted — a desk moved back to a floor it had left by a move missing from
*every* floor's payload, because the move had retired its row there. Give
the recorders a deadline (`seconds`) longer than the session you plan: they
stopped at ten minutes here, one move before the last reading was taken.

### Two instances on one machine (task 292)

Anything that happens *between* instances needs two of them, a host each,
and windows both hosts can see. [`two-instances.sh`](probe-desk/two-instances.sh)
is that rig, with the isolation above: both hosts' roots are one directory
of yours, and their windows are on a tmux socket named for the rig, in one
session called `orch`, because two hosts in one session is the real case.

```bash
T=$D/two-instances.sh; E=$SP/rel
$T up "$E" "$PWD"                         # servers on 8962 (a) and 8963 (b), from the tree; keys probe-a, probe-b
$D/make-probe.sh "$E/root/rel-desk"
$T api "$E" a POST /api/floor/browse "{\"host_id\":\"rel-host-a\",\"path\":\"$E/root/rel-desk\"}"
$T api "$E" a POST /api/floor/desk   "{\"host_id\":\"rel-host-a\",\"path\":\"$E/root/rel-desk\",\"channel\":\"rel-old\",\"agent\":\"probe\"}"
$T tmux "$E" send-keys -t orch: Down; sleep 0.6; $T tmux "$E" send-keys -t orch: Enter     # the trust question
# … then the same two calls on b, with "from_board":"http://localhost:8962": the release
$T api "$E" b GET "/api/floor/take?host_id=rel-host-b&channel=rel-new&agent=probe"
$T hosts "$E" "$PWD"                      # after editing host/*.js: the hosts only, the servers stay
$T api "$E" a POST /api/floor/desk/leave '{"channel":"rel-old","agent":"probe"}'            # removes the binding
$T down "$E"
```

To ask a window which instance it is on, send it a message through that
instance's floor (`/api/floor/chat`) asking it to call `whoami` and repeat
the channel. That costs a few tokens and is the only proof the window's
connection moved. What it measured on 2026-11-08: a release with the other
host's window open seated in 1.2 s and opened a new conversation; one with
no window resumed the conversation last spoken in (`claude --resume <id>`
in `ps`), and that window answered as the new instance. Before the host
looked at bindings, the instance that was left got every turn of the new
conversation for 40 s; after, its host let go in 0.9 s.

Three things about running it. **A host started from a script keeps the
script's stdout**, so `up … | tail` never returned until every stream of
the pair went to the log. **Stop by the pid files, never by a pattern**: a
`ps | grep "host/index.js"` in a command that itself names that file
killed the shell running it (exit 144), and the live host matches the same
pattern. And **a command the harness moved to the background is still
running**: one that hung on `up` carried on into its `hosts` and `down`
when its pipe closed, on the same directory as the rerun, and the two
scripts overwrote each other's pid files.

## A board that goes away: the reconnect and a room's notices

The rig that showed both features of 2026-11-19 working on a real window
(CLAUDE.md, "/mcp from the floor, a reconnect the board asks for, and a
room's notices"): a scratch board, the probe folder bound to it in local
scope, a dev host on the probe's socket, and the probe window. All of it
is in [`probe-host.sh`](probe-host.sh).

```bash
export PROBE_HOST_STATE=$SP/ph                           # its pids, logs and database
H=.claude/skills/measure-a-real-window/probe-host.sh
$H up "$SP/rig"                                          # board :8931, binding, host probe-rig-host
$H window          # the window, its trust question answered, its MCP session waited for
$H outage 5        # 2.1.328: sessions=1 within seconds, no host line (it healed by itself)
$H outage 90       # 2.1.328: the host's line "the desk's tools had lost the board, so the
                   # host ran /mcp — Reconnected to orchestratinator", 25 s after the board
$H room            # the window's two notes, filed as context/meeting-room
$H down
```

Bind before the window starts: a window reads its MCP servers at start.
And an outage only means something to a window that holds a session.
The first cut of this script let `probe.mjs up` start the window in a
new folder, where it sat on the trust question with nothing connected,
and both outages then read "no reconnect" as if that were a result.
`outage` refuses now unless the board has the session. And the window is
`exec claude`, never `claude; sleep 30` (the reader sweep's form): with a
shell in between, the pane's pid is not the session's, and the host reads
the window as an editor's (`window_id` null, `outside_pid` set). Neither
a reconnect nor a notice goes to an editor's desk, so the second run read
"no reconnect" for that reason. `window` waits for `held: floor` as well.
`up` refuses 8787, 6724 and any port that answers, and the host's id is
its own, never the hostname (the live host's row). Read without a
script, `/mcp` itself on 2.1.328: bare, it opens the "MCP servers" panel
(an arrow list, `✘ orchestratinator` when dropped). `/mcp reconnect
<name>` writes "Reconnected to <name>", "Couldn't reconnect to <name>"
with the board down, or `MCP server "x" not found`, each as
local-command-stdout. `reconnect all` adds "1 still not connected" for
the disabled computer-use. Typed into a running turn, it vanished: no
record, no queue entry.

## When `claude --version` moves: the reader sweep

Claude Code 2.1.326 moved two screens the host reads by position, and the
floor failed on every desk without a word that blamed the update: a model
change ended "no sign of running it within 20s", and a multi-question form
was called answered while it stood unsubmitted (CLAUDE.md, "A Claude Code
update can move a line the host reads by position"; 0.12.12). The sweep
that found both, and `/cost`, took about forty minutes on 2.1.327
(2026-11-18). Run it when the version moves, before believing a report
that the floor "stopped working". Every step goes through the tree's own
host code against a probe on `-L probe`, at **80x24**, the size the host
opens windows at.

```bash
SP=<scratchpad>; export PATH=$HOME/.nvm/versions/node/v24.22.2/bin:$PATH
printf '#!/bin/sh\nexec tmux -L probe "$@"\n' > "$SP/tmuxw"; chmod +x "$SP/tmuxw"
export ORCH_TMUX="$SP/tmuxw" ORCH_TMUX_SESSION=p
cp -p ~/.claude/settings.json "$SP/settings.json.before"     # /model writes it
mkdir -p "$SP/p" "$SP/panes"   # a NEW folder each time, so the trust question is asked
# `claude; sleep 30`, not `exec claude`: an exit stays on screen to read.
tmux -L probe new-session -d -s p -n probe -c "$SP/p" -x 80 -y 24 'claude; sleep 30'
```

1. **Trust question**: capture the pane, read it with `startupQuestionOf`,
   then `answerStartup(dir, 2)` (the host's presser). 2.1.327: read, and
   "Yes, I trust this folder" chosen.
2. **Permission menu**: restart with `claude --permission-mode default`,
   ask for a `touch`, then `readPrompt`, `promptChoices`, and
   `answerPrompt(dir, String(deny))`. 2.1.327 has four rows ("Yes, and
   switch to auto mode" is new) and Deny is row 4; the floor finds Approve
   and Deny by their words, so it held.
3. **Forms**: `form.mjs` with two single-selects, then a preview question
   plus a multi-select (the Usage at the top of `form.mjs`). The receipt is
   the tool result in the transcript. "readQuestions → … Submit[single,2]"
   or "tool result NONE" is the review screen not being read.
4. **Commands**: `send.mjs` with `/model <other>` on a conversation that
   has a reply cached (the "Switch model?" path), then `/btw …`, then
   `/cost` and a plain message after it (the message must reach the
   composer). Then `send.mjs '/mcp reconnect orchestratinator'` on a
   window started with an MCP server (`probe-host.sh up` first, or
   `claude --mcp-config`): the receipt is "Reconnected to …" as the
   window's stdout, and a bare `/mcp` from the floor depends on it
   (`typedCommand`). The automatic reconnect depends on it as well:
   `probe-host.sh outage 90`.
5. Put the settings back: `restore-settings.py "$SP/settings.json.before"`,
   then `tmux -L probe kill-server`.

Save every pane you read (`capture-pane -p > "$SP/panes/<name>.txt"`):
the fixes' rows in `test/window.mjs` are built from those captures, and QA
asks for them. A reader that fails gets its fix, a row from the real
capture beside the old shape's, and a mutant
(that day's list is no longer kept; `git show 1e452f1 --stat` finds it).

**2.1.328, the same sweep (2026-11-19, a subagent, about five minutes).**
Every reader held. One fault, in a presser and not a reader: under a load
average near 100 `answerStartup` read the cursor 80 ms after its key,
before the redraw, and refused the trust question with the cursor already
on "Yes, I trust this folder". It reads until the cursor lands now
(CLAUDE.md, "The host under the desktop app"). Three things that moved and
broke nothing: the permission menu has a line under "Bash command", "Tip:
auto mode handles these prompts for you…", which lands in the question's
text; `/cost` is listed as "/usage (cost)" and still opens the settings
screen on its Usage tab; and `/model sonnet` on a conversation whose
replies were Fable's raised no "Switch model?" (0 of 34 frames), while
`/model haiku` after one more reply did, which is not what "whenever the
conversation has a reply cached" says below. Not chased. The sweep is a
good thing to hand a subagent whole: give it this section, the scratchpad,
and "never the default socket, never 8787 or 6724, restore settings.json".

Unexplained, seen once on 2.1.327: `probe.mjs up` printed "up" with an
empty footer, and the probe's tmux server was gone (its pane runs `exec
claude`, so an exit leaves nothing to read). Started by hand as above, the
same folder worked. If `up` does that again, start it by hand and read
what Claude Code says before it exits.

## A model or effort change

Since 2026-11-14 the floor changes a model or an effort level by typing the
window's own command, which saves the choice as the default for new
sessions (costmo's ruling; before it the host drove the picker and pressed
`s`). Everything below was read off a probe on 2.1.325 that day. The probe
runs on the operator's own profile, so every one of these writes his
`~/.claude/settings.json`:

```bash
cp -p ~/.claude/settings.json "$SP/settings.json.before"; shasum -a 256 ~/.claude/settings.json
# … measure …
python3 .claude/skills/measure-a-real-window/restore-settings.py "$SP/settings.json.before"
# differs before restore: {"model": ["claude-fable-5-2", "haiku"]}
# restored byte for byte — sha256 d4fc2d75…        ← the hash from before
```

Copying the whole file back also undoes anything else that changed in it
meanwhile, and the operator changes his own effort level from his windows
(he had, minutes before the 2026-11-15 measurement). So
[`restore-settings.py`](restore-settings.py) puts back `model`,
`modelSettings` and `effortLevel` alone. When nothing else differs it
writes the saved bytes and the hash is the one from before. When another
key differs it keeps that key, names it, and the hash is a new one. Run on
two throwaway files (a second argument names the file to restore): keys of
a probe's only, byte for byte; `theme` changed meanwhile, kept and named; a
file that is not JSON, exit 2 and nothing written.

A window started while the file is changed starts on the probe's model, so
keep the stretch short and put the file back before reading results.

| keys | the window's line | what settings.json gained |
|---|---|---|
| `/model`, ↓ to Haiku, Enter | Set model to Haiku 5.5 and saved as your default for new sessions | `model: haiku` |
| `/model`, ↑ to Sonnet, → on the effort row, Enter | …Sonnet 5.5 and saved as your default for new sessions with high effort | `model: sonnet`, `modelSettings.claude-sonnet-5-5.effortLevel: high` |
| `/model`, ← on the effort row only, Enter | …Sonnet 5.5 and saved as your default for new sessions with medium effort | the model again, and the effort |
| `/model opus` | Set model to Opus 5.5 and saved as your default for new sessions | `model: opus` |
| `/model fable` | Set model to Fable 5.2 and saved… | `model: fable` |
| `/model nonsense-9` | Model 'nonsense-9' not found | nothing |
| `/effort low` | Set effort level to low (saved as your default for new sessions): Quick, straightforward… | `modelSettings.<current model>.effortLevel: low`, `model` untouched |

The third row is why the host types the commands and does not press Enter
in the picker: an effort change there saves the model too. Three more
things, each seen once on purpose:

- **"Switch model?"** stands between a `/model` and its line whenever the
  conversation has a reply cached for the current model, behind the command
  and behind the picker alike. It replaces the composer, its last two lines
  are `❯ 1. Yes, switch to X` and `2. No, go back`, and `1` answers it.
  With no reply since the last switch it does not appear.
- **Into a running turn**, `/model haiku` is taken at once and the warning
  is drawn over the work. Answered `1`, the line appears as a notice above
  the composer and the turn carries on. The host refuses instead.
- **A refusal is recorded differently.** A command that ran writes its
  `<command-name>` and `<local-command-stdout>` as user records; "Model
  'x' not found" writes both as `system` records with subtype
  `local_command` and the text in `content`.

- **"Change effort level?" is the same dialog under another title, and
  no probe has raised it** (QA, PR #55 finding 1; 2026-11-15, 2.1.325).
  The binary's strings hold both titles over the same lines and the same
  two choices, and its condition for the effort one is a change that would
  rewrite the cached prefix: a model that does not take effort per turn.
  Each of the four families the floor offers was given a reply and then
  `/effort <another level>` through `send.mjs`, with the pane recorded:

  | model | change | the window's line | frames with the dialog |
  |---|---|---|---|
  | Fable 5.2 | high → medium | Set effort level to medium (saved as your default…) | 0 |
  | Opus 5.5 | high → low | Set effort level to low (saved…) | 0 |
  | Sonnet 5.5 | (default) → low | Set effort level to low (saved…) | 0 |
  | Haiku 5.5 | (default) → low, a reply, → high | Set effort level to high (saved…) | 0 |

  "Switch model?" stood in the same recordings on each `/model` between
  them (1–3 frames) and was answered. So the host's read of the effort
  title is the model's measured shape with the binary's words, and
  `test/window.mjs`'s stand-in raises it under `effort-ask.flag`. To read
  the strings again on a new version (the binary is the platform package,
  not `bin/claude.exe`'s wrapper):

  ```bash
  B="$(npm root -g)/@anthropic-ai/claude-code/node_modules/@anthropic-ai/claude-code-darwin-arm64/claude"
  python3 -I -c "import sys,re;d=open(sys.argv[1],'rb').read();m=re.search(rb'Change effort level\?',d);print(d[m.start()-80:m.end()+420].decode('utf8','replace') if m else 'gone')" "$B"
  ```

  If a probe ever does show it, record its last lines and what `1` and
  `2` write, and put the real "Kept effort level as …" record's type
  (user or `system`) beside `stdoutOf`.

[`send.mjs`](send.mjs) plays any of these through the host's own `send()`
from the tree, against the probe, with no board or host in the loop. To see
the host meet the warning, give the conversation a turn first, record the
pane while it sends, and look for the choice in the recording:

```bash
.claude/skills/measure-a-real-window/record-pane.sh "$SP/rec-model.log" -- \
  env ORCH_TMUX="$SP/tmuxw" ORCH_TMUX_SESSION=p \
  node .claude/skills/measure-a-real-window/send.mjs "$SP/probe" '/model sonnet'
# frames: <how many were taken>
# frames with 'Switch model?': <1 to 3 on 2026-11-15>   ← above 0: the warning stood, and the send still ended ok
# frames with 'Change effort level?': 0
```

[`record-pane.sh`](record-pane.sh) records the pane about seven times a
second while any command runs, and counts the frames holding each `-p
<words>` (the two titles when none is given). The frames stay in the log.
**A count of 0 is a reading only beside a count above 0 from the same
recorder**: the four 0s in the effort table above stand because "Switch
model?" was counted in the same recordings. It can be run with no Claude
Code at all, on a tmux socket of its own (`PROBE_SOCKET`): a pane that
drew "Change effort level?" for a second read 8 frames of it and 0 of the
other title, and with no pane on the socket it exits 2 and says so.

## Two windows in one folder, each a different desk

One agent with several sessions (0.12.9, `host/seats.js`) rests on what
Claude Code does with `--mcp-config` beside a folder's own binding. It was
measured on 2.1.325 (2026-11-16) and costs no tokens for the first half:
an MCP server connects when a window starts, and the board counts sessions.

```bash
SP=<your scratchpad>/ms; mkdir -p $SP/root/qa-desk $SP/rec
PORT=8931 DB_PATH=$SP/probe.db ORCH_AUTH_TOKEN=probe-ms ORCH_AUTH_MODE=enforce node src/server.js &   # Node 22.14+
( cd $SP/root/qa-desk && claude mcp add -s local --transport http orchestratinator http://localhost:8931/mcp \
    -H "X-Channel: ms-a" -H "X-Agent: qa" -H "X-Orchestratinator-Key: probe-ms" )
echo '{"mcpServers":{"orchestratinator":{"type":"http","url":"http://localhost:8931/mcp","headers":{"X-Channel":"ms-b","X-Agent":"qa","X-Orchestratinator-Key":"probe-ms"}}}}' > $SP/seat-b.json
tmux -L probems new-session -d -s p -n a -c $SP/root/qa-desk -x 200 -y 50 'claude; echo "[exited $?]"; sleep 900'
# trust dialog: Down, Enter. Then the second window, with a binding of its own:
tmux -L probems new-window -d -t p: -n b -c $SP/root/qa-desk "claude --mcp-config '$SP/seat-b.json'; echo \"[exited \$?]\"; sleep 900"
curl -s localhost:8931/health          # "sessions": 2
curl -s -H 'x-orchestratinator-key: probe-ms' localhost:8931/api/state   # ms-a/qa and ms-b/qa, one session each
```

| what | read |
|---|---|
| a window started plain in the bound folder | one MCP session, `ms-a/qa` |
| a second started with `--mcp-config` naming `ms-b/qa` under the **same server name** | one session on `ms-b`, still one on `ms-a`, two in all: the file's entry replaces the folder's in that window, it is not added beside it |
| an approval dialog for the file's server | none |
| `-e ORCH_DESK_CHANNEL=…` on the window, read by a `SessionStart` hook | the hook's environment has it: a hook sees what its window was given |
| `~/.claude/sessions/` | one file a window, the same `cwd` in each: nothing on disk says which desk a window is |

The second half is the tree's own host on the same board, on its tmux
socket (the "Tighter isolation" recipe above, with `ORCH_HOST_SEATS` naming
a scratch directory), and the floor's routes:

```bash
post /api/floor/open  '{"channel":"ms-a","agent":"qa"}'
post /api/floor/desk  '{"host_id":"probe-host","path":"<the folder>","channel":"ms-b","agent":"qa","seat":true}'
post /api/floor/chat  '{"channel":"ms-b","agent":"qa","text":"… call whoami once and reply with exactly: I AM <channel>/<agent>"}'
post /api/floor/desk/twin '{"channel":"ms-a","agent":"qa"}'        # → qa-2, a third window in the folder
```

Read that day: `I AM ms-a/qa`, `I AM ms-b/qa` and `I AM ms-a/qa-2` from
three windows in one folder; each desk's hook sessions filed under itself
by the plugin that was already installed (it honours `ORCH_CHANNEL` and
`ORCH_AGENT`); a session told to remember a word, left, and asked back
with `session_id` answered with the word under its own name (`--resume
<id> --mcp-config <file>` together). And the fault only a real window
shows: **the plugin's SessionEnd, fired as a closing window dies, re-seated
the desk the board had just removed**. Read the `personas` row's
`assigned_at` against the `desk.left` row's time in `admin_events`: the
same second. A stand-in has no plugin, so after any change to how a desk
is closed, close a real one and read those two rows.

**The whole of it in one run, from a browser:**
[`two-rooms-fixture.sh`](two-rooms-fixture.sh) and [`two-rooms.mjs`](two-rooms.mjs).
The fixture is everything above done for you: a board from the tree, three
folders bound as `ms-a/qa`, `ms-a/dev` and `ms-a/ops`, the tree's host on a
tmux socket of its own, each desk's window opened from the floor and its
trust question answered. Then a headless Chrome on the floor does what the
operator does: QA and the developer into one meeting room, QA and the
service agent into a second, a question asked in each room, Bring back on
QA's desk.

```bash
F=.claude/skills/measure-a-real-window/two-rooms-fixture.sh; S="$SP/two-rooms"      # S outside the repo
$F up "$S"                    # 10 s: three desks reading held=floor; no tokens
ORCH_CDP_PORT=9293 node --experimental-websocket .claude/skills/measure-a-real-window/two-rooms.mjs http://localhost:8931 "$S/shots"
# … PASS · 13 of 13        (about a minute; four short replies of tokens; Node 22.14+ first on PATH)
$F rows "$S"                  # the desks, the windows and their tags, the seats, the board's desk.* rows in order
$F down "$S"                  # leaves every desk, stops it all, says what is still bound (none) and claude's version
```

`rows` is the reading to take after anything that makes or closes a second
session: it prints, side by side, what the floor says of each desk, each
window's tag on the socket, the host's own record of its seats, and the
board's `personas`, `desk_twins`, conversations and `desk.*` audit rows
with their times. The SessionEnd fault below is one line of it: a
`personas` row for `qa-2` stamped the second its `desk.left` row was
written. The fixture refuses a port that answers, a socket already up, a
scratch directory inside the repo, and a Node older than the board needs
(it finds the newest under `~/.nvm` itself; `NODE=` names another). All
four refusals and the whole loop were run on 2026-11-16.

Run twice on 2026-11-16, 13 of 13 both times: the second room held `ops`
and `qa-2`, whose host started a real fourth window in QA's folder; asked
in the second room it answered `I AM ms-a/qa-2` and `ops` answered `I AM
ms-a/ops`; asked in the first, `I AM ms-a/qa` and `I AM ms-a/dev`; neither
room held a word of the other's; the floor's panel read "Bring back from
all 2 meeting rooms", and pressed, the board closed the second session
(`desk.leave`, actor `board`) and its window went, with QA back on the
conversation it had. The second run made `qa-2` again: the name was free,
which is the closing window's hooks not re-seating it, on real windows.
It leaves both rooms ended; the three desks are left for you to leave.

Teardown is the windows, the host, the server, **and the binding**, which
is what `two-rooms-fixture.sh down` does: `POST /api/floor/desk/leave` for
each desk (its host closes the window and removes the binding; seats
first, since leaving a folder's own desk does not take its seats), then
the host and the board by their environment (`ps eww`, matched on the
probe's port and host id, so the live host is never a candidate), the
socket, the Chrome on the CDP port, and a read of `~/.claude.json` for any
probe folder still bound. By hand, a folder left bound stays a desk of a
board that is gone.

## How long a closed window stays in the roster

Issue #24 (task 253, 2026-11-03, 2.1.300): a move closed a desk's window
and reopened the same conversation, and the reopen found the window it had
just killed still holding it. [`roster-linger.mjs`](roster-linger.mjs)
times that gap on a throwaway window — every change to the session file and
the pid after `kill-window`, 5 ms apart, and any other session file naming
the conversation or the folder:

```bash
bash -c 'for v in $(env | grep -oE "^CLAUDE[^=]*"); do unset "$v"; done
  node .claude/skills/measure-a-real-window/roster-linger.mjs "$1" 3' _ "$SP/linger"
# {"run":1,"shape":"fresh","pid":74106,"killReturnedMs":27,"changes":"27:FP 33:-P 577:--"}
```

On 2.1.300 the file went 4–14 ms after `kill-window` returned and the pid
0.5–0.8 s after, on fresh, resumed (a 4.5 MB transcript too) and busy
windows alike; nothing else claimed the conversation. Against that, the
live board lost the race 10 times in 10 — so the gap on a long-lived desk
is longer than any probe showed, and why was not found.

**Holding a window with `kill -STOP` reproduces it, but not every time.**
Stopped across a move, a real window was refused with its own pid, word for
word the live line — and on the next try the move went through, because
something other than the stopped process removed its session file 6–14 ms
after the kill (no child process, no daemon found). For a red you can rely
on, the host suite's stand-in has `linger.flag`. `kill -CONT` it afterwards,
or the window's pid sits stopped with its pane gone.

## A background session

Claude Code's daemon can hold a conversation with no terminal at all, and
on 2.1.258 that is what a VS Code tab can leave behind when it closes. The
host releases one on a floor open (`releaseBackground()` in
[`host/window.js`](../../../host/window.js)); this is how that was measured,
and how to measure it again when a release changes it. It costs one short
prompt of tokens.

```bash
cd "$SP/bg" && mkdir -p . && claude --bg "This is a measurement fixture for the orchestratinator host. Reply with the single word pong and nothing else."
# prints:  backgrounded · <job>   — the job id is what attach/logs/stop take
sleep 8; ls -t ~/.claude/sessions/*.json | head -1 | xargs cat      # kind "bg", jobId, sessionId, cwd
claude agents --json | python3 -c "import json,sys;[print(s['pid'], s['kind'], s['id'], s['sessionId']) for s in json.load(sys.stdin) if s.get('id')=='<job>']"
claude logs <job> | tail -3                                           # the raw pane, ANSI and all
claude stop <job>                                                     # "stopped <job>", at once
claude agents --json | grep -c '<job>'                                # 0 — the roster entry and the pid are gone
tmux -L probe new-session -d -s p -n bg -c "$SP/bg" -x 200 -y 50 "exec claude --resume <sessionId>"
```

What it showed, 2026-09-09: the session file says `kind: "bg"` and carries
`jobId`; `claude agents --json` says `kind: "background"` and puts the job in
`id`; `name` is a label made from the prompt and may be several words, so
never hand `name` to `stop`. `stop` returned in under a second, the roster
file and the process were gone at once, and `--resume <sessionId>` in the
probe pane came up on the conversation — the trust question first, the
folder being new — with the pane's own roster entry `interactive` under the
same session id, which is what lets `holderOf` join it to the pane. A
`--resume` *before* the stop is refused on the first line with "running as a
background session (<job>). Run claude attach <job> to open it, or claude
stop <job> first to resume it here", and `remain-on-exit` is what keeps that
line readable. `claude attach` was not measured: a pane running the attach
client would not carry the session's pid, so it is not a window the host can
join, and there was no reason to find out more.

## Teardown

```bash
tmux -L probe kill-server
```

The scratch dir goes with the scratchpad. Its entry under `~/.claude/projects/`
does not — small, and harmless to leave, but it is there if a later probe of the
same path picks up an old conversation with `--continue`.

## Two scripts here for the service (M3)

- **`real-inbox.mjs`**: a real email address on the internet, read over
  mail.tm's API (`new [label]`, `wait <address>`, `list`). The service's
  emails are tested by sending them for real and reading this inbox, never
  a file the service wrote instead. How it's used is in
  **walk-the-service**.
- **`files-e2e.sh`** (0.19.4; it starts and ends its own board and host, about
  a minute) runs **`files-e2e.mjs`**: `send_file` between two real Claude Code desks (10 of
  10, 2026-11-25). The `CLAUDE_CONFIG_DIR` it runs with needs the floor
  plugin installed (desktop-mac-mini, 0.19.8 review): without it the board
  gets no chat rows and "the receiver is up" fails, while the truth is in
  `<config>/projects/*-b-<agent>/*.jsonl`. A reader for those is in the
  desktop repo's meeting-room-walks, "Walks a QA round asked of the mini".
