---
name: mobile-scratch-board
description: Check contract board.mobile and board.mobile.meetings (check.sh, every route a phone relies on, 267 rows) and stand up a scratch board for the mobile app to be built against — this tree's real server and host on private ports (8961, hop 8962), the suites' stand-in Claude Code behind every desk, seeded with two buildings, two floors, a working desk, a permission and a question standing, a standing meeting room of three desks (one working, one asking), a second meeting holding a second session of one of them, and folders to add. Requests through the hop arrive as the relayed owner, exactly as a phone's do through the service. Use after any change to a route, field or code board.mobile lists, when orchestratinator-mobile-dev needs a board to drive, and before claiming a board.mobile shape from reading code.
---

# A scratch board for the phone

`board.sh up` starts it and prints the key, the relay secret, and a signed
curl. `board.sh reset` returns it to the seed. The commands and what is
seeded are in the header of `board.mjs`.

- **Nothing costs a token or reaches a screen.** The desks' Claude Code is
  `test/host.mjs`'s stand-in, read out of that file at every `up`, so it is
  the one the suites measure. The host has no folder dialog, no editor, no
  terminal, no canary probe and no tmux. That matches the remote case: a
  phone browses the host's folder list.
- **Two doors, both the relayed owner.** The hop (`:8962`) signs every
  request (`verify-ui-change/relay-hop.mjs`). The board (`:8961`) takes a
  request you sign yourself; the recipe is printed by `up`. The service's
  real path (service.tunnel: device Key → the app's hop) lands on the board
  exactly as the hop's requests do.
- **The stand-in answers by words:** `PERMIT <tool>`, `ASK`, `SLOW <ms>`;
  anything else is echoed. `board.sh asks` raises the permission and the
  question again after they are answered.
- **The fixture is under `$TMPDIR/orch-mobile-scratch`** (its real path,
  `/private/var/…` on a Mac, because the host names folders by it and a
  take must name the folder as listed). Set `TMPDIR` to
  `getconf DARWIN_USER_TEMP_DIR` in an agent shell first.
- Ports in use say so and stop; pass `--port`.
- **The phone's live tier runs against it.** At a release core brings the
  board up fresh (`board.sh up`, about 10 s), gives the phone's developer the
  hop's address and the key, and the phone repo's `npm run test:live` runs
  through the hop (0.20.9: 16 of 16 in under two minutes). `board.sh down`
  when it says it is done: the gate's page checks need both ports.

The contract it serves is `board.mobile` on the appideas-mcp-orchestratinator
channel. A route or field the contract lists is checked on this board before
it is written there.

## Checking the contract: `check.sh`

`check.sh` resets the board to its seed and drives every route board.mobile
lists through the hop: the fields a phone reads on `/api/floor`, prompts
(choices, a form refused short and taken whole, a stale answer, a deny's
reason reaching the agent), turns paged back and tailed, the stream, chat
queued behind a working turn, stop, open, a screen-only route refused, and
add/browse/take/leave including the 0.17.0 re-take fix. Exit 0 means every
row is green. **Run it after any change to src/floor.js, src/web.js,
src/relay.js or host/ that touches one of those routes**: a shipped phone
cannot be told to upgrade, and the suites test the board's own page, which
moves with the board. A field removed or renamed reads red here.

**A promise the phone's developer reasons out is a row here before it is
believed.** In 0.18.4 mobile-dev read the code and said a room left open
across an id rename would still send. Running the calls on this board
showed the board refused them `not_in_meeting`, and its Remove answered ok
and removed nobody. The section "renamed ids" (267 rows in all) now holds
`renamed[]`'s shape and every old id a phone may hold: a query, a chat, and
a meeting named by its id alone (`to`, the lead, Remove). Renaming here is
the board view's own route through the hop
(`/api/admin/rename/{agent,floor}`); the scratch host takes renames.

**The contract mutants go stale when the code they name moves**: run
`run-contract-mutants.sh --check` after any change to a file they name. Three
had stopped applying once the capability list grew. Anchor a mutant on the
stable part of a line (the list's start, a neighbour that will stay), never
on a whole list that grows.

**`check.sh` resets the board it runs on, so it never runs on a board
somebody else may be driving.** Check `ps` first: in a round, a board
already up on 8961 is most likely mobile-dev's or a walk's, with a phone
or simulator pointed at it. Take your own down when the walk ends: 8961 and 8962 are
also two of the release page checks' ports, and a board left up for two
days made both refuse in the 0.18.3 gate. Give the check a board of its own (about 50 s,
160 rows; task 430, 0.17.1 round), then stop that board:

```bash
export TMPDIR="$(getconf DARWIN_USER_TEMP_DIR)" MOBILE_SCRATCH_DIR="$TMPDIR/orch-mine"
sh .claude/skills/mobile-scratch-board/check.sh --port 8981
sh -c '. scripts/node-floor.sh; node .claude/skills/mobile-scratch-board/board.mjs down --port 8981'
```

Proven: with the re-take fix taken out of a copy, exactly its row is red
(after the row was made to wait for a real conversation id: the first cut
compared against the host's `host:…` placeholder and passed with the fix
removed). Read any new row the same way, with a mutant in a copy
(**mutate-in-a-copy**).

**A row that moves an agent to a conversation asks until it is there**
(`moveTo` in check-contract.mjs, 0.19.2). The board answers a pick at once
and the host does it after, and refuses one for an agent in the middle of a
turn. A room's end sends every member a note, so each is briefly answering
it: on a quiet Mac the first pick was refused and the next rows read the
wrong conversation, twice, where a busy Mac had passed.

**Both ways** (0.19.2): `SINCE=1 check.sh` runs the same rows with every
read of `/api/floor` taken as changes only and merged, and a whole read
compared beside each. Run both after a change to `/api/floor`.

**Meeting rooms** (task 376, contract `board.mobile.meetings`): the seed
holds one, made as a phone makes it (`hold: true`, no room window), with a
room message to all three desks and one narrowed to `backend`, whose
permission then stands inside the meeting. `state.json` names it
(`meeting`). The rows read the capability, the meeting's fields, `meeting`
on desks and queue entries, the merged turns with `send` on a message's
copies, a narrowed send, paging, and make / remove / end with every code.
Their mutants are `mutants-mobile-meetings.contract.json` here, with the
loop that ran them in its first line: each is applied in a copy
(**mutate-in-a-copy**) and `check.sh --port <free>` run in the copy with
`MOBILE_SCRATCH_DIR` set, so it never touches a board somebody is using.

**A meeting's lead** (0.17.14, `board.mobile.meetings` v13, capability
`meeting_lead`): the section "meetings: a lead" (12 rows, 195 in all).
On the seeded room, after designer is taken out, it covers:
- `meetings[].lead` null, then `{agent, persona}` from `POST
  /api/floor/meeting/lead`;
- the `lead_set` and `lead_off` notes;
- the member told by a `context` turn with `tool_name: 'meeting-lead'`
  and `system.label: 'meeting lead'`, which a phone leaves out of a room's
  transcript;
- changing the lead, and clearing it with `agent: null`;
- `not_in_meeting` with `agents`, `bad_agent`, and `meeting_ended`.

The seven `lead:` mutants in `mutants-mobile-meetings.contract.json` were
each red on their own row beside a green control (2026-12-08). Not here:
a question rerouted to the lead, and the lead's mail said both ways.
Those need a host's AskUserQuestion and MCP-connected agents, and are held
by test:floor ("a meeting's lead") and desktop-dev's real-app walk.

**One agent in two meetings** (task 385): the seed's second meeting holds
`backend-2`, a second session of `backend` made with `second: true` and
seated by the scratch host (`state.json`: `meeting2`, `second`). The check
makes another from the hop, sends to it, ends its meeting and waits for
the session to leave the team, which takes up to a minute: the board
leaves any new session alone for its first 30 s.

## Push: what the board says to the service (board.push, 0.17.8)

Read through the hop, as the service reads it (the owner relayed):
`curl -s localhost:8962/api/push/summary`, then hold
`?since=<rev>&wait=20` and answer the seeded permission
(`/api/floor/permission` with `request_id` and `decision`). The long poll
answers within about 1.5 s with the item gone. A guest gets
`relay_guest_scope`. Presence goes straight to the board with the key
(`POST :8961/api/push/presence {"active":true}`). Through the hop it is
`relay_local_only`, as it is for any phone. The push itself (throttle,
APNs/FCM) is the service's: the end-to-end walk of 2026-12-05 used a hidden
scratch desktop app (desktop-dev), the dev service with `DEV_PUSH=dir`, then
real keys (service-dev), and a paired simulator (mobile-dev). Five readings:
a prompt with the phone closed alerts once after ~10 s; one answered at the
desk sends nothing; mail to two agents is one passive nudge after ~30 s;
nothing at the desk; nothing while the phone polls. Plus 4b: raised while at
the desk, then left standing, alerts once he leaves.

## Adding something a phone will rely on

The order the meeting routes were built in (tasks 376 to 387), which is
the order that caught things:

1. **Say it in the contract first, in words**, before a route exists: the
   designer draws from the model, and the phone's developer fakes the
   shapes meanwhile. The contracts are files: `docs/contracts/<key>.json`,
   published with `node scripts/contract.mjs set <key>` and read back with
   `save` (the file is what was set, byte for byte). Never retype one
   through the set_contract tool, and never write commit state into one
   without `git status --short` and `git log -1` in the same turn: the
   tree is committed whenever costmo chooses, and a status line was wrong
   three times in one day.
2. **Only add.** A new field, route, code or capability name goes beside
   what is there (`MOBILE_CAPABILITIES`; `mobile_api` moves only when a
   promise changes meaning). Before a phone is built to a version, a
   promise may still be changed, and the contract's `changes` says so.
3. **Seed it** in `board.mjs`, so the first look a developer takes already
   has the thing standing, and write its id into `state.json`.
4. **A row per promise in `check-contract.mjs`**, read through the hop. A
   refusal's row reads its `code` and the fields its sentence names
   (contract board.mobile.errors: a phone words a code itself, so what the
   sentence names must also be data).
5. **A mutant per row**, in the kept list, run with
   `run-contract-mutants.sh` (the control first; `--check` says which no
   longer apply). A row whose mutant survives is reading something else.
6. **The board's own suites for the file** (the table in
   `docs/agents/which-suites.md`), and a page check when the desktop sees the same thing
   from the other side: the phone made three things a desktop window had
   never met (a meeting with no window, a meeting that outlives a window's
   close, a participant it did not add), and each needed a page change.
7. **Say what was not measured**, in the contract and the task note. The
   stand-in is not Claude Code; the real walk is the phone developer's, on
   a scratch desktop app the desktop developer stands up.

`MOBILE_SCRATCH_DIR=<dir>` and `--port` give a second board beside the
first (board.mjs and check-contract.mjs read the same variable), which is
how a check runs while mobile-dev's board stays up.

Two limits, both deliberate:
- **The stand-in resumes any id, even one never written.** A real Claude
  Code exits ("No conversation found"). So a resume of a missing
  conversation shows here as the same session id, not as an Error desk;
  test:host holds the argv side.
- **It checks the board's half only.** The service's codes (device Key,
  `board_offline`, `subscription_required`) are service.tunnel's and are
  proven on the dev service.

## What a phone needs, measured in the round that built it

- **Send no `Origin` header**, or exactly the board's origin: a different one
  is `relay_cross_origin`.
- **Prompts are keyed by board, channel, agent and request_id.** `cu-1` on
  two desks at once is normal.
- **A desk removed with leave stays in the payload.** Don't draw
  `!live && !hosted?.live`.
- **A typed answer on a form** chooses the `other: true` row's n *and* sends
  `text`.
- **Browse with no path lists the host's home folder**, not a root: start
  from `roots[0]`.
- **After a desktop app restart, a folder found by browsing must be browsed
  again** before a take (`unknown_folder`). By design: the board binds only
  paths its host has shown since the board started.

## An errored agent, to read a real payload from

The seed has none (the check counts its two prompts). Make one on a board
that is up:

```
./board.sh say docs-team ops DIE        # the stand-in ends with code 3
curl -s localhost:8961/api/floor        # ops: session.awaiting_kind "error", awaiting_code "agent_exited"
./board.sh say docs-team ops hello      # the next turn starts; the error and its code go
```

The error turn keeps its `code` in `/api/floor/turns`. check.sh's last
section ("an errored agent") does exactly this, so after a check the desk
is back to idle with the error turn in its conversation (contract
board.mobile.errors, task 414).

## An agent that needs a nudge

```
./board.sh mail docs-team ops     # one unread board message for ops: desk.nudge.due is true
curl -s -X POST localhost:8962/api/floor/nudge -H 'content-type: application/json' -d '{"channel":"docs-team"}'
./board.sh read docs-team ops     # ops reads its mail: nothing waiting
```

`mcp.mjs` is the helper (a board tool call as an agent; the stand-in behind
a desk connects to nothing). After a nudge the agent is not due again for
two minutes (`NUDGE_QUIET_MS`; start the board with `ORCH_NUDGE_QUIET_MS`
to shorten it). check.sh's "nudges" section walks the fields and the three
bodies of the route (contract board.mobile, "nudges", task 416).

**Nudges run both ways since 0.17.4** (costmo, 2026-12-02; contract
board.mobile v13, board v14): another operator's agent on a shared floor
is due, has its Needs you row (with `mine: false`) and is in Nudge all,
and Mark as read on it is the owner's, never a guest's. This scratch board
has no guest, so check.sh never sees `mine: false`: test:service ("a nudge
from the guest to the owner's agent", the guest's floor's `due`) and
test:floor (`readRefusal`, the markNudges/markNeeds rows) hold it. To see
it on a real board, a guest's agent idle with mail (the Windows PC's, in a
release walk), read on the owner's phone.

## Auto-nudge: one of every state (contract board.autopilot)

```
./board.sh autopilot        # designer on, never sent; ops on at 15 min, sent twice;
                            # frontend paused stale 3, backend paused runaway 50, writer paused away 8
./board.sh autopilot off
```

On and off go through the route as a phone's do; the pauses and "sent
twice" are written to `desk_autopilot`, since a real pause takes three
unread nudges or fifty. check.sh's "auto-nudge" section turns one on with
mail waiting and reads the board's own nudge back as a turn marked
`nudge: 'autopilot'`, on the real host. The board's look is every five
seconds here, as on a real board. Another operator's agent is not on this
board: read `desk.mine === false` beside `desk.autopilot`.

## Another operator's prompts (0.17.5, board.mobile v15)

```bash
sh .claude/skills/mobile-scratch-board/board.sh guest           # Gail's PC: gail-api asks a permission, gail-docs a question
sh .claude/skills/mobile-scratch-board/board.sh guest asks      # raise both again
sh .claude/skills/mobile-scratch-board/board.sh guest answer    # Gail answers her question: desk.answered {by: "Gail"} for 60 s
sh .claude/skills/mobile-scratch-board/board.sh guest --as-owner  # the guest carries the owner's own name: answer_by.you: true
```

`--as-owner` (0.17.6) signs the guest as "Scratch Owner", the name the hop
signs the owner with: the same person on another computer, as costmo is
the owner on his Mac and the guest "costmo" on the PC. Through the hop,
gail-api's permission then reads `answer_by {name: "Scratch Owner", host:
"Scratch Owner's PC", you: true}`, still unanswerable and in no count. The
name is kept for `guest asks` and `guest answer` until `guest` is run
without it. `you` is read against the viewer's relayed name, so it is only
true through the hop; `guest` prints what the hop reads.

`guest-host.mjs` signs every request as Gail (role guest, every building on
her card) and keeps her host `op_gail~pc` registered every 20 s; `down`
stops it. To the phone (the relayed owner through the hop), gail-api's
permission is `answerable: false, answer_by {name: "Gail", host: "Gail's
PC", you: false}` and in no count or Needs you row; gail-docs' question is
answerable and on Needs you. Her host never polls work, so an answer the
phone gives is filed and queued and nothing runs it, which is all a phone
reads. Not in `up`'s seed, so check.sh's board is unchanged. `board.sh
autopilot` now sets the away setting to 8 h first (0.17.5: Never by
default, and a board on Never resumes an away pause within 5 s), and
`autopilot off` puts it back to Never.

## Needs you: one of every row type (contract board.mobile, "needs you")

**All of them at once: `populate.sh`** (0.17.7's QA round), on a board
`board.sh up` has made (same `MOBILE_SCRATCH_DIR`). It adds two teams, Autopilot's
states, a guest's question, mail for five agents, an ended meeting
(Earlier, with Resume), and last an API error ("Paused") and an
agent_missing ("Stopped"). Types then draws 5 sections and Teams 4 teams:
what the Needs you and Meetings windows are shot against
(`shoot-listwin.mjs` in **verify-ui-change**). Measured: 10 rows, 5 Types
sections in 5 columns at 1900. Two things it learned the hard way:
- **An error on an agent with Autopilot on does not last**: the auto-nudge
  starts a turn, and a turn that starts clears the error
  (`clearDeskError`). So the errors go on desks with no Autopilot, after
  everything else.
- **`board.sh up` reseeds the board from nothing**, so after a `down` the
  populate runs again.

By hand, one type at a time:

`needs[]` on `/api/floor` is the phone's Needs you list (CLAUDE.md, "Needs
you for a phone"). check.sh's section "needs you" holds it. To put each
type on a board by hand, here or on a real one (desktop-dev's sim1 was
seeded this way, 2026-12-01):

- **question, permission**: the seed has one of each; `board.sh asks` raises
  them again. On a real Claude Code: ask an agent something that makes it
  use AskUserQuestion; for a permission, an `ask` rule for a tool in the
  desk folder's `.claude/settings.json`, then ask the agent to run it.
- **nudge (a message)**: `board.sh mail <team> <agent>`, more than once for
  a count. **nudge (a task only)**: open a task assigned to the agent over
  MCP (`mcp.mjs`'s `mcpCall(st, team, 'postie', 'open_task', {title,
  assignee})`).
- **error**: an agent stands as an error only through what Claude Code's
  StopFailure hook posts. Appending an `isApiErrorMessage` record to its
  transcript files the error TURN and no state (given to desktop-dev as
  the recipe first, and wrong). Post the hook's body, with the board's key
  (`state.json`):

  ```
  curl -s -X POST http://127.0.0.1:8961/api/ingest -H 'content-type: application/json' \
    -H "x-orchestratinator-key: $KEY" -d '{"channel":"docs-team","agent":"ops",
    "session_id":"<desk.session.session_id from /api/floor>","hook_event_name":"StopFailure",
    "cwd":"<the desk folder>","error":"overloaded_error","last_assistant_message":"API Error: 529 Overloaded"}'
  ```

  The desk needs a session row (it has spoken once). The row's `text` is
  the words without the short code; `code` is `api_error`.
- **A stopped agent** (an error that stands, not Claude Code's own): a
  host `error` event with a code that is not passing, posted with the
  board's key as the host (`scratch-mac`): `{"host_id":"scratch-mac",
  "events":[{"type":"error","channel":"web-team","agent":"frontend",
  "code":"agent_missing","message":"…"}]}` to `/api/host/events`. **A
  turn that starts clears an error** (`clearDeskError`): a meeting made
  with that desk afterwards sends it a notice, which starts a turn, and
  the row is gone. Seed errors last.
- **An ended meeting, for Earlier and Resume**: `POST /api/floor/meeting`
  `{channel, agents, hold: true}` through the hop, then
  `/api/floor/meeting/end` `{id, final: true}`.
- **A desk waiting on a job** (the hourglass): a host `waiting` event,
  `{"type":"waiting","channel":…,"agent":…,"waiting":{"kind":"background",
  "count":1,"label":"Start the dev server","since":<ISO>}}`, on an idle desk
  whose process runs. The real host says its own state again at its
  heartbeat and clears it within a minute; for a lasting picture use
  check-waiting's shots.
- **`board.sh mail <team> <agent>` takes two words.** In zsh a list held in
  a variable is not split: `for a in "docs-team ops"; do sh board.sh mail $a`
  sent mail to a floor called "docs-team ops" and made junk floors. Write
  `${=a}` in zsh, or `${a}` unquoted in a bash script. `board.sh reset`
  cleans a board it has dirtied.
- **Read the list**: `curl -s http://127.0.0.1:8962/api/floor | python3 -c
  "import json,sys;[print(n['type'],n['channel'],n['agent'],n['key'],n['text'][:60]) for n in json.load(sys.stdin)['needs']]"`.
- **Mark as read / nudge by rows**: `POST /api/floor/needs/read` and
  `/api/floor/nudge` with `{"keys":[…]}` through the hop. A key changes
  when its agent gets new mail, so fetch the list again before reusing one.

## Who a message says it is from: `senders.mjs`

`from` and `text` for a message and a nudge, typed at an agent's desk and
sent in a room, by an owner and two guests, as each sender's own phone reads
them, and since 0.20.9 `by` (who wrote it, OR-162: the sender's own copy is
`you: true` under the sender's name); on this tree or on released versions. Real servers, no Claude Code, a
few seconds for four versions side by side:

```bash
. scripts/node-floor.sh
node .claude/skills/mobile-scratch-board/senders.mjs tree v0.19.10 v0.19.12
```

Run it after a change to `attributedText`, `fromOf`, `withFromLine` or the
two turns routes, and before answering what a phone is told about a sender:
the rule read from code was right and the phone still drew it wrong
(2026-12-23), because it reads `text` and not `from`. The rules are in
`docs/agents/service-and-guests.md`, "Whose name a turn carries". Proven red
in a copy both ways: the sender's own copy keeping its line, and a nudge
losing its `from`. A guest's second nudge of one agent inside two minutes is
refused (`nudge_quiet`), so a script gives each path its own agent.

**`by` on every route a phone reads** (OR-162, contract v28) is held by
`check.sh`: a desk's last turn, a meeting's turns and its preview, a
conversation, the stream, the bell's turn, Autopilot's, the host's line for
an ended Claude Code, and every turn the board holds by the "system lines"
section, each of the kind its role and marks say (`byFits`, which also
holds a person's message to `by.words` with no "From" line and no files'
list in it, a bell, the row's own agent's line and the board's to none, and the
row's own agent to `{kind: 'agent'}` with no id and no floor: its ids on
every row made a page of turns 23% larger, and the mutant that puts them
back is in the list). And a room's `sends[]`, the `send` in a send's own
answer, a second session's rows, and turns asked for by old ids after a
rename. Its mutants are
`mutants-or-162-by.contract.json`, each red on a row that names it beside
a green control. This board has no floor wake, no error turn, no guest and
no send_file, so those mutants are in `test:floor`'s and `test:service`'s
list instead (`mutate-in-a-copy/mutants-or-162-by.suite.json`):

```bash
export TMPDIR=<a scratch folder of your own>
.claude/skills/mobile-scratch-board/run-contract-mutants.sh \
  .claude/skills/mobile-scratch-board/mutants-or-162-by.contract.json <a free port>
```

A row in a suite that polls an agent's mail to prove "it was never handed
that" passes `since: 99999999` (the board then reads from its own record of
the agent); with no `since` the poll starts at 0 and returns the floor's
whole history.
