---
name: verify-ui-change
description: See a board or floor change actually work in a browser before reporting it — seed a throwaway server, drive the real page headlessly, and read the result. Use for any change to src/ui/*, and before claiming any UI behaviour is fixed.
---

# Seeing a UI change actually work

Both surfaces are drawn from live server state, so source that reads correctly
can still be wrong on the page. The only honest test is the real page against a
real server. This is how to get one in about a minute, and — more importantly —
the specific ways this has produced a **false pass**.

## Ten ways a green result has lied here

**Probing the panel before it has caught up.** Clicking a desk renders its
panel *asynchronously* — `openDesk()` fetches turns first, then renders — and
"the panel is visible" was already true from the previous desk. A probe waited
on visibility, read desk A's buttons against desk B's name, and reported two
gating states swapped; the assertions were right and the fixture was right,
and the read was still of the wrong desk. The panel now says whose it is:
**wait on `#floor-panel` having `dataset.agent === '<agent>'`**, which is set
in the same synchronous pass that gates the links, so once it matches, the
strip is that desk's.

**Testing one of two entry points.** The same dialog opens from the board and
from the floor, and they do not share a path: floor pills call
`window.taskDialog(...)` directly, board pills go through a `[data-do]` click
handler. A change was verified through the floor and reported working while the
board path threw `TypeError` on every click — for two rounds. **List the entry
points before testing, and drive each one.**

**Running only the checks named for the area after changing a sentence.**
0.19.8's P11 changed the room's "working" refusal. Its patch ran the three
checks named for its items, all green, and the release gate found
check-meeting red on the old words. **Before posting a changed sentence,
`command grep -rln '<old words>' .claude/skills/verify-ui-change/check-*.mjs`
and run every check it names.**

**Testing the twin.** A scratch server was left running from an earlier attempt;
the new one died on `EADDRINUSE` and the results being read came from the old
process against a different DB. Everything looked plausible and none of it was
the code under test. Confirm the thing answering is the thing you just started.

**Asserting the fixture instead of the feature.** A probe that sets up the wrong
state passes or fails for reasons that have nothing to do with the change. Two
real cases, one after the other: a check for "the desk is still awaiting" failed
because `/api/floor/answer` clears awaiting the instant it queues work — the
assertion was backwards, not the code. And a fallback was probed with an
`idle_prompt`, which correctly raises nothing, so the feature looked broken when
the fixture was simply inert. **Before believing a FAIL, print the state you
built and confirm it is the state you meant.** Read `/api/floor` directly; the
payload shape is not what you assume either — an alert hangs off
`channels[].desks[].permission`, and a `permission_prompt` notification creates
one of those with every choice `null`.

**A fallback that happens to match the fixture.** A new payload field was read
in the page as `` `tmux attach -t ${h?.tmux ?? 'orch'}` ``. The probe showed
`tmux attach -t orch`, which was the right answer — arriving entirely from the
`?? 'orch'` default, because the field was `null` the whole time. The query
selected the column; the hand-picked projection that builds `hosted` in
`src/floor.js` silently dropped it, and **a column the query selects is not a
column the page gets.** Two lessons: read a new field's value out of
`/api/floor` before trusting anything drawn from it, and **seed a fixture whose
value cannot equal the fallback** — the second run used a host whose tmux session
was named `deskside`, which failed instantly and correctly.

**A page that says "nothing here" while the API says otherwise.** The chat
panel does not fetch a desk's turns flatly — `sessionFilter()` scopes them to
`hosted.session_id`, so a fixture whose `turns.session_id` is anything else is
fetched by nobody. The symptom points away from the cause: `/api/floor/turns`
with no `session` parameter returns every row, so the API looks perfect while
the panel draws *"No conversation captured yet."* Seed `hosted_desks.
sdk_session_id` and the events' `session_id` as the same string, which
`seed-desk.mjs` below does. The same shape bites anything else scoped by a key
the fixture does not carry: check what the *page* asks for, not what you can
get the API to answer.

**Reading the served file from the wrong path.** The UI is served from the
root — `/floor.js`, `/app.js`, `/styles.css` — because `express.static(UI_DIR)`
mounts it there, not under `/ui/`. `curl …/ui/floor.js` returns Express's
404 page, and grepping *that* for your change reports the change missing, which
reads exactly like a stale container. Fetch `/floor.js`.

**Measuring the container instead of the contents.** `getBoundingClientRect()`
includes padding, so "is there padding?" answered itself wrongly. Read computed
styles, or measure the child. On an **SVG shape it is the fill box and excludes
the stroke** — a 16px-tall octagon in a 16px box measures 14.78, and its visible
edge is another half a stroke beyond that. To check what a mark looks aligned
*to*, add `stroke-width / 2` at each edge; comparing raw rects will say a glyph
overflows its button when it sits exactly on the line. Related: `color-mix()` computes to
`color(srgb 0..1)` floats while a hex literal computes to `rgb(0..255)` — compare
those directly and a darker colour reports as lighter. Convert before comparing.

**Reading the text when the fault is in the drawing.** A probe returned
`/repo/deep/nest/zeta-newest` for a row's path and the row was wrong: on
screen it read `repo/deep/nest/zeta-newest/`, the leading slash drawn at the
far end, because `direction: rtl` (used to cut a long path at the left)
reorders a neutral character. `textContent` is the logical string and will
never show that. **Anything about how text is laid out — truncation, bidi,
wrapping, which end is cut — is only in a screenshot.** Take one with
`page.shot()` and look at it; the fix there was a `<bdi>` around the path.

**Shooting an element below the fold.** `page.shot(path, selector)` clips
the viewport at the element's rect, and an element that sits under the
window's bottom edge comes out as a band of whatever is painted there — the
floor's pill list at y=1077 in a 913px window was captured as a strip of
building wall, which read as "the pills are not drawn" while a rect probe
put them exactly where they belonged (2026-11-02). For anything that may be
below the fold, probe `getBoundingClientRect()` first, and shoot with
`shot(path, null, { full: true })`.

**Clicking a button a person could not.** `page.click()` dispatches a
`MouseEvent`, and a delegated `[data-do]` handler runs for it whether or not
the button is `disabled`. A check clicked "Choose folder…" while it was
disabled and saying "looking…" — left that way by a flag nothing cleared
after a change of host — and the flow carried on, green, through a control no
person could have pressed. **Read `disabled` off the button before clicking
it**, as part of the probe, and treat a disabled button you expected to
press as the finding.

**Removing a control from the page breaks the checks that drive it, and
none of them runs until the release.** The settings round (2026-11-19)
took the header's auto-refresh switch out; `check-select.mjs` switched the
board's poll off with `#autorefresh` and would have thrown at the release
run. Before removing or renaming an id, class or global the page has:
`command grep -rn -e '<id>' .claude/skills test`. Fix every hit in the
same change.

**A new check's ports: read the ones in use first.** The defaults collide
silently with another check's only when both run, and the runners refuse a
taken port, so the clash shows up as a refusal at a bad time.
`command grep -rhoe 'PORT:-89[0-9]*' -e 'CDP:-9[0-9]*' .claude/skills/*/*.sh | sort | uniq -c`
lists them; the release runner hands out 8941+ and 9311+ in its own order
(run-release-pages.sh). A check that needs a second board takes it at
PORT+40 (run-check-settings.sh). **During a QA round, give every check
its ports by hand**: QA's release pages hold 8941–8958 and CDP 9311–9328
while they run, and most runners' defaults sit in that range
(run-check-canary.sh's 8953, for one), so a default run is refused or,
worse, reads QA's board. QA's round message names its ranges. 0.17.3
used `PORT=9960 CDP=9361` and `PORT=9930 HOP=9933 CDP=9365`.

## A throwaway server

Never seed `:8787`. Its pill counts are a deliberate demo fixture the operator
is looking at, and reseeding silently destroys the thing being demonstrated.

**Order matters — the server creates the schema, so start it before seeding.**

```bash
PORT=8905 DB_PATH=./data/scratch.db ORCH_AUTH_TOKEN=k node src/server.js &
for i in $(seq 1 40); do curl -sf localhost:8905/health >/dev/null && break; sleep 0.25; done
node <your-seed>.mjs        # only now
```

Seed scripts live in the scratchpad, which is **outside the repo**, so
`import Database from 'better-sqlite3'` will not resolve. Point the resolver at
the repo instead of moving the file into it.

**Every script here that opens better-sqlite3, and every runner that starts
the server, takes the Node floor first.** better-sqlite3 13 is a Node-API 10
binary, and this machine's default `node` (20.20.1) segfaults loading it:
exit 139, no words, so a seed says nothing and a server whose output goes
to `server.log` reads as a dead port. The `run-check-*.sh` runners and
`shoot-readme.sh` source `scripts/node-floor.sh`, which finds a suitable
Node; the seeds and checks import `src/node-floor.js`, which says the floor
in words. A new one needs the same line. For a runner, after `set -u`:

```bash
. "$(cd "$(dirname "$0")/../../.." && pwd)/scripts/node-floor.sh" || exit 2
```

and for a script, after its imports and before the `require`:

```js
await import('../../../src/node-floor.js').catch((e) => { if (e?.code !== 'ERR_MODULE_NOT_FOUND') throw e; });
```

**A script that plays a host by hand sends the board's protocol number.**
Since 0.12.5 the board refuses a registration without it, and a refused
stand-in looks exactly like a page fault: the desk never comes live, the
check waits out a selector, and the 409 is in nobody's output.
`board-protocol.mjs` reads the number off the board the script is pointed
at; its header has the line to copy. `answering-host.mjs`,
`seed-folders.mjs`, `seed-form.mjs`, `landing-seed.mjs`,
`nomenclature-seed.mjs` and `check-update.mjs` all register, and all six
went two days without it. `seed-desk.mjs` writes its host row in SQL and
was never refused, which is why the checks built on it alone stayed green.

The `catch` is for a copy holding an older commit's `src/`, which has no
such file. A seed kept in the scratchpad has no relative path to it: run it
after `. scripts/node-floor.sh`, or it is the silent 139 again.
`run-check-pop-foot.sh` from a Node 20 shell is the proof (PASS, 2026-11-08).

```js
import { createRequire } from 'node:module';
const require = createRequire('<repo>/package.json');
const Database = require('better-sqlite3');
```

Seed `agents` and `personas` for board rows, `messages`/`tasks` for pill counts.
Check the result through `/api/state` and `/api/floor` before opening a browser —
if the payload is wrong the page cannot be right, and the API says so faster.

**Read the schema rather than this file.** `personas` is
`(channel, agent, seat, assigned_at)` — there is no `persona` column, because the
name is derived from the agent id rather than stored. Any column list written
down here is one migration from being a lie that costs a round:

```bash
node -e 'const r=require("module").createRequire(process.cwd()+"/package.json");
  const db=new (r("better-sqlite3"))("./data/scratch.db",{readonly:true});
  for (const t of ["personas","hosts","hosted_desks"])
    console.log(t, db.prepare(`PRAGMA table_info(${t})`).all().map(c=>c.name).join(", "));'
```

**Some state has no table at all.** Anything on `live` in `src/floor.js` — the
streaming reply, a held permission prompt, the "queued" delivery note — is in
memory and cannot be seeded with SQL. Put it there the way a host would, through
`/api/host/events` with the shared key, which also exercises the path under test:

```bash
curl -s -X POST localhost:8905/api/host/events -H 'content-type: application/json' \
  -H 'x-orchestratinator-key: k' \
  -d '{"host_id":"h1","events":[{"type":"delivery","channel":"…","agent":"…","state":"queued","text":"…"}]}'
```

## Making a desk chattable or nudgeable

The Nudge button and the compose box are gated by `deliverable()` in
`src/floor.js`, which wants a `hosts` row, a `hosted_desks` row, and
`outside_pid` NULL (non-null means an editor holds it):

```js
db.prepare(`INSERT OR REPLACE INTO hosts (host_id,name,last_seen) VALUES (?,?,datetime('now'))`).run('h1','testbox');
db.prepare(`INSERT OR REPLACE INTO hosted_desks (channel,agent,host_id,cwd,window_id,outside_pid,state,updated_at)
            VALUES (?,?,?,?,?,NULL,'idle',datetime('now'))`).run(CH,'bo','h1','/repo/bo','bo-window');
```

**A seeded host goes stale in 90 seconds** (`HOST_STALE_SECONDS`), which is less
than a browser run takes. Without a heartbeat the button silently becomes
"host is offline" mid-test and the failure looks like the feature. Run a beat
alongside:

```js
setInterval(() => db.prepare(`UPDATE hosts SET last_seen=datetime('now') WHERE host_id='h1'`).run(), 2000);
```

That staleness is also the cheapest way to test a *refused* action: let it age,
or age it deliberately between rendering a dialog and clicking its button.

### seed-desk.mjs — the whole fixture, in one command

Most checks of the chat panel or a desk's bubble need the same thing: a live
host, a desk it runs, and turns of every kind on it. [`seed-desk.mjs`](seed-desk.mjs)
builds that, keeps the host's heartbeat going for as long as it runs, and
prints what the server made of it — so the API has answered before a browser is
opened.

```bash
node .claude/skills/verify-ui-change/seed-desk.mjs http://localhost:8905 &
# → events: 200 {"ok":true,"applied":8}
#   turns the panel will fetch (session-scoped): 8
#   … one row per kind: user, assistant, tool, subagent turns carrying `via`,
#     a thought from the subagent, a thought from the main thread
#   bubble  : "I'll leave the console checkboxes as is since…"
```

Turns go in through `/api/host/events`, never SQL: `applyHostEvent` refuses an
event whose desk it does not own, so posting them exercises the path a real
host uses and rows no host could have produced cannot be seeded by accident.
**`{"ok":true,"applied":0}` is the failure to watch for** — a 200 with every
event refused, usually a `hosted_desks` row that did not land or names another
host. It is not an error in any log.

### seed-form.mjs — a desk holding a question form

A check of the question panel needs a desk with an AskUserQuestion on it,
and a `PermissionRequest` through `/api/ingest` is not enough on its own:
the panel draws `permission.questions`, which the board fills only when a
host's `prompt` event settles the form. [`seed-form.mjs`](seed-form.mjs)
posts the call with three questions (two single-choice, one multi), takes
the host's work and answers it as a host that read no form off the pane, so
the form is drawn from the call — and keeps the host fresh while it runs.

```bash
node .claude/skills/verify-ui-change/seed-form.mjs http://localhost:8905 &
# form     Colour[single,3] Fruit[single,3] Days[multi,3] | hosted true | from call
```

Then in the page: click `.desk[data-agent="typist"] .deskHit`, wait on
`#floor-panel .p-ask`, tick inputs with a bubbling `change` event (the page
redraws the lines under the form on `change` and `input`), and read
`.p-ask-warn` and `.p-ask-note`. The free-text radio is
`.p-q[data-q="1"] input[data-other="1"]`; its field `.p-other` is enabled
once it is ticked. Measured 2026-11-02 for the withdraw note (issue #7,
round 2): hidden at start, shown with `display: block` the instant the row
is ticked, hidden again when a pick replaces it, never shown for the multi.

### seed-archive.mjs and check-archive.mjs — archive on both views

`PORT=8950 CDP=9290 run-check-archive.sh <dir>` is the whole fixture in one
command (2026-11-19). The check prints its steps and asserts little, so the
runner calls it PASS when it reaches its last line ("shots in …"); a probe
made to throw reads FAIL, exit 3.

Issues #21 and #6 (2026-11-02): archive is the one way to put a floor away,
the pill lists at the bottom of both views are the only place a put-away
floor is drawn, and the board and the floor list the same channels.
[`seed-archive.mjs`](seed-archive.mjs) builds the fixture — two ordinary
channels, one with unread mail and an open task so a pill has counts to
carry, and `solo-only`, a desk made by a hook event alone with no agents
row (the #6 shape) — and keeps a host heartbeat so Take a desk draws its
dropdown. [`check-archive.mjs`](check-archive.mjs) then drives both views
through the round trip with [`probe-archive.js`](probe-archive.js) and
prints what each page drew at every step:

```bash
PORT=8905 DB_PATH=./data/scratch.db ORCH_AUTH_TOKEN=k node src/server.js &
node .claude/skills/verify-ui-change/seed-archive.mjs http://localhost:8905 ./data/scratch.db &
node --experimental-websocket .claude/skills/verify-ui-change/check-archive.mjs http://localhost:8905 /tmp/shots
```

Read the output for: no `–` buttons and no archived toggle on the board; a
put-away floor in neither view's cards, rooms, chips, filter or Floor
dropdown and in both pill lists with its unread count; "put away" on a
storey opening the channel dialog; the hook-only floor archived from the
floor turning up as a pill on the board; a floor archived under you landing
you on all floors. The assertions themselves are in `test/floor.mjs`
("archive is the one way to put a floor away, on both views"); this shows
the page.

### seed-move.mjs and check-card-move.mjs — the card's move, on both views

Issue #18 (2026-11-03): **Move to another floor** on a desk's nameplate
card. [`seed-move.mjs`](seed-move.mjs) is the fixture *and* the host: one
floor (`alpha`) with a desk the host runs (`ann`), one live by its hooks
with no host (`ed`, the disabled button) and one whose host is two days
gone (`cy`, not drawn at all — a hosted desk is as live as its host); it
long-polls the host's work and answers a move's `bind` as `host/index.js`
does (`bound` with `from`, then a new session), printing every work item as
a JSON line. [`check-card-move.mjs`](check-card-move.mjs) drives the card
from all floors and from one floor, the refusal in the dialog, and where
the page lands, and reads the binds back out of that log:

```bash
PORT=8906 DB_PATH=/tmp/move.db ORCH_AUTH_TOKEN=k node src/server.js &
node .claude/skills/verify-ui-change/seed-move.mjs http://localhost:8906 /tmp/move.db > /tmp/work.jsonl &
node --experimental-websocket .claude/skills/verify-ui-change/check-card-move.mjs http://localhost:8906 /tmp/shots /tmp/work.jsonl
# … 23 ✓ · PASS
```

Two things it taught, both about reading the page rather than the feature:

- **"All floors" is two views.** With two or more floors it is the
  building, where a click on a desk rides to its floor and no card opens;
  with one floor nothing is collapsed and no floor is chosen. The seed
  starts with one floor so the all-floors move is a thing a person can do.
- **Where the page stands is `localStorage['orch.floor']`, not the lit
  chip.** The picker draws no chips with one floor on the board, and a move
  that empties the floor it left can leave exactly one — the first cut
  waited for a chip that would never be drawn, and timed out on a move
  that had landed.

### seed-hide.mjs and check-hide.mjs — empty desks and Hide desk

Issue #20 (2026-11-03): a desk with nothing live behind it is not drawn, a
desk the operator hides is a pill under its storey, and the pill restores.
[`seed-hide.mjs`](seed-hide.mjs) builds one floor with a desk per nameplate
reading — hosted and ready, live by hooks with unread mail, an agents row
alone, hosted on a host two days dead, a session that ended — plus a floor
with one live desk and one whose only desk is empty, and keeps the live
host's heartbeat. [`check-hide.mjs`](check-hide.mjs) drives the floor with
[`probe-hide.js`](probe-hide.js):

```bash
PORT=8905 DB_PATH=./data/scratch.db ORCH_AUTH_TOKEN=k node src/server.js &
node .claude/skills/verify-ui-change/seed-hide.mjs http://localhost:8905 ./data/scratch.db &
node --experimental-websocket .claude/skills/verify-ui-change/check-hide.mjs http://localhost:8905 /tmp/shots ./data/scratch.db
```

Read the output for: two desks drawn of five with `2/5 here` on the header
and the all-empty storey ending at its header band (`h=88`); Hide desk on
the card and the card gone on the click; the pill with its count under the
last desk, `N/M here` unchanged; an empty desk hidden by API as a pill and
restored to *nothing* (it is empty); the host coming back drawing a desk
with nothing clicked; archive leaving neither desk nor pill, and the pill
back on restore, under the collapsed storey too; Enter on a focused pill.
The check tells the two "the click did nothing" causes apart — the card's
own click branch swallows a button it does not name, which is how the
first cut of Hide desk failed here and not in the suite.

### seed-meeting.mjs and check-meeting.mjs — a meeting room (#44)

Issue #44 (0.12.0): several desks of one floor in one window.
[`seed-meeting.mjs`](seed-meeting.mjs) is the floor *and* its host: `lab`
has bo, cy, dee (live), ed (held by an editor) and `lab2` has zed, with
two unread board messages for bo and one for cy. As host
it records each chat as the desk's user turn and answers it, cy saying
`queued` first. It answers a `/command` with a `receipt`, `sessions` with
the desk's conversations, and `reopen` by moving the desk's session. It
prints every work item as a JSON line, which is how the check reads who
was sent what. A `--ctl` file moves a desk's session between steps.
[`check-meeting.mjs`](check-meeting.mjs) drives create, the floor while
desks are out, send to everyone, a nudge (the unread badges, one desk's
bell, the backlog dialog's Mark all read, Nudge everyone), a click on each To chip (solo with
everyone lit, everyone back from the last lit one, a toggle between, and each chip's hover words;
`chipClick('bo')` is how a later step narrows to one desk; the choice stays after a send, so a
step that needs everyone again clicks `[data-act="m-to-all"]`), narrowing, a refusal, a permission
prompt, Stop, a command receipt, a question form, Remove, Bring back, a
reload, End, the Recent list, Resume and close, about a minute and a half:

```bash
PORT=8941 CDP=9281 .claude/skills/verify-ui-change/run-check-meeting.sh "$PWD"
# … PASS
```

Since 2026-11-16 (0.12.9) its nudge step reads the button as "Nudge all
(3)" and then "Nudge all (1)", presses it with one desk's mail waiting and
reads the host's work: one chat, to that desk, with the transcript's line
naming it alone. Then, with nothing waiting for anybody, the button with no
count, dimmed, a click sent to it nudging nobody, and a desk's own bell
still nudging that desk. 143 rows. Its mutants are kept:
[`mutants-room-nudge.page.json`](mutants-room-nudge.page.json) (the click
typing into every desk chosen: two red) and, for the label and the choice
of desks, `../mutate-in-a-copy/mutants-room-nudge.suite.json` (four, all
red in `test:floor`). **The README's and the operating guide's meeting-room
pictures still show the old label** ("Nudge everyone · 1 unread"); they are
retaken with `readme-shot.mjs` at the next docs round, whose width note is
about that label and wants re-measuring for the shorter one.

Since 2026-11-14 it also drives a participant's box as a control: every
box clicked off and on again, a real click on a name and on a state word,
a dimmed button in the box (which must not toggle it), Enter on the
focused box, a turn arriving while its desk is hidden, a hidden desk
removed, and a reload. `rows()` reads the transcript as `{ key, by, to,
body }`, with `by` from `data-said-by` on a desk's turn and `to` from a
message's delivery lines; `boxOf(a)` reads a box. Two things from building
it. **Count the fixture before writing the expectation.** The first cut
expected one message to Cy alone to go with Cy, and the room held two: the
one sent by name, and the nudge Cy's bell had rung eighty lines earlier.
The page was right and the check was red. The step now finds them by
their delivery lines and says how many it found. And **a step that reads
focus needs a redraw forced under it**: focus survived on one run in two
only because no poll had redrawn the row yet, so the step makes Bo start
working first. A third came from its mutants: **a wrapped label inside a
fixed-height button does not change the button's height.** The Nudge
button is 28px whatever its label does, so a check on its rect passed
with "unread" spilled under it and the mutant survived. `scrollHeight`
reads it (26px on one line, 40px wrapped).

Two things it cost a round to learn. A label drawn with `text-transform:
uppercase` reads `CY` through `innerText`; read `textContent` for what the
page wrote. And this check's own server is found by its PID: `node
src/server.js` carries its port and DB in the environment, so a `ps | grep
8951` kill matches nothing. On 2026-11-05 that left a server from the run
before answering on the port, and check-select read a desk the last run
had hidden as missing ("testing the twin" above). Kill what you started,
by the PID you got when you started it. To tell which throwaway server is
which once they are running, read each one's environment:
`ps eww -p <pid> | tr ' ' '\n' | grep -E '^(PORT|DB_PATH)='`. A QA page
run or a `run-check-*.sh` may own one, so kill only yours.

### check-meeting-box.mjs — a meeting's box on the floor (2026-11-16)

The desks in a meeting room stand in a box of their own on the floor, with
"In a meeting" and an End meeting button on its corners.
[`run-check-meeting-box.sh`](run-check-meeting-box.sh) serves any directory
with `seed-meeting.mjs --more` (five more live desks on `lab`, nine in all,
so one floor holds two meetings and desks besides; without the flag the
seed is as check-meeting.mjs expects), its own Chrome, and
[`check-meeting-box.mjs`](check-meeting-box.mjs), reading the page through
[`probe-meeting-box.js`](probe-meeting-box.js):

```bash
PORT=8945 CDP=9285 .claude/skills/verify-ui-change/run-check-meeting-box.sh "$PWD"
# … PASS · 105 of 105      (about a minute and a half)
```

It opens real meeting windows from the selection toolbar and reads: the box
from the click and one box throughout; three to a row, the box's edge and
both placards with their words measured on their plates; that no envelope
is drawn for a message (0.20.0); a second meeting stacked
under the first; a desk brought back; End pressed in a selecting room; the
building (boxes side by side in the one row, "End" around one desk, a real
press that does not ride to the floor, a press on the box's carpet that
does); End by keyboard with every desk back where it stood and an open
card following its desk; Resume; a window that never hears `end`, closed
by the floor; a second floor tab with no window to close; a reload of the
room's window; and both themes. Pictures land in the run's `shots/`. What
it taught:

- **A state drawn for a moment is read from a MutationObserver's log**
  (`watchBoxes`). Two boxes for one meeting half-way through its desks, a
  placard reading "Ending…", a box emptying a desk at a time: each is gone
  before a poll reads it. The log keeps each box's room, button text,
  whether it can be pressed, and who its label names.
- **A second press can be swallowed by the first one's state.** The first
  run read two reds that were one bug: a room resumed four seconds after
  its End came back still "Ending…", and the next step's press on it did
  nothing. That step asserts the fixture too (`dropped === 1`), which is
  what showed the press had not been taken.
- **"The window did not hear it" is staged on the sender.** The floor's
  `BroadcastChannel.prototype.postMessage` is wrapped to drop `end`
  (`deaf()`), which is what a window loaded before the build is. The
  receiver's handler is inside the page's closure and cannot be reached.
- **A page that moves another window is read in two places.** A click on
  "In a meeting" brings the room's window to the pointer. `watchCalls`
  wraps the room window's own `moveTo`, `resizeTo` and `focus` (the floor
  calls them through its handle, which finds the wrapped ones), so the
  order and the arguments are read. `page.windowBounds()` in `drive.mjs`
  is the browser's own word for where the window then is, and
  `windowBounds({ left, top, width, height })` places it first: a headless
  screen is 800x600 and a window that fills it cannot be told from one
  that never moved.
- **A desktop the browser does not have is told to the page, and the row
  says so.** Moving a window to another screen needs Chrome's
  window-management permission, asked with `getScreenDetails()`. A headless
  Chrome has one screen and puts no question, so `leave(page, 'granted' |
  'denied' | null)` sets `screen.isExtended` and the answer, and the
  window is put past the screen's edge with `windowBounds`. The rows prove
  that the page asks once, only for a window on another screen, and moves
  again when the answer is yes. They do not prove the window crosses: that
  is Chrome's, seen on costmo's three screens or not at all. The first
  row of the step is the fixture's own (`far.left >= scr.width`).
- **Headless is not the desktop for a raise.** Headless left a minimized
  window minimized after `focus()` (measured 2026-11-16 with
  `windowState('minimized')`, then `windowBounds()` reading `minimized`
  after the click). That says nothing about Chrome on macOS, so the check
  has no row for it. On real Chrome on macOS costmo measured it the same
  day: the window came back, to the front, under the pointer. A desktop
  behaviour he has watched is measured. Record what he saw and where;
  do not leave it written up as unmeasured.
- **A control never seen to fail may never have run.** The suite's rows
  for the new placement reused a name already declared in their block,
  and `test:floor` died on a SyntaxError before its first row. A grep for
  `✗|PASS|FAIL` printed nothing for it and the next command's PASS stood
  alone on the screen. `run-mutants.mjs --control` said `0 ✓` and the
  error. Read the suite's verdict line itself, not the absence of a ✗.
- **Count the fixture before writing the expectation**, again: a row
  expected Ed to move up 100px when a one-row box left; it moves 44.
- **`page.scheme('light' | 'dark' | null)`** in `drive.mjs` sets the
  colour scheme the page is told. A headless Chrome takes the machine's,
  so a colour that only works in one theme is otherwise never looked at.
- **What is clipped is asked with `elementFromPoint`.** A rect is the same
  whether or not a clip path cuts it. The storey's clip is widened for a
  box, and the row for it asks what is under a point on the box's edge.

Mutants, as QA ran them in PR #56's review at `b8c0d73` (2026-11-16; the
review is the record): the suite list, 17 of 17 red (fifteen of ours and
two of QA's). The page list, 23 of 25 red. The two greens were rows that
saw their fault only by chance, and each has a row of its own now: the
reload row read a redraw only if a poll landed in the gap, and is now
given one in the gap (Info 2); and no row reached the one-screen guard on
the window-management question, which the tab with no handle now does
(Info 3). QA's own page mutants QP3 (the storey lit under the label) and
QP4 (the box leaving after its window closes only at the next poll) were
green too. Both have rows now: the label is hovered, not pressed (`hover()`
in drive.mjs), and the box must leave with the floor's poll held
(`holdPolls`), inside five seconds of the press. A row that waited eight
let the mutant through even with the poll held: End's own "Ending…" timer
redraws the rooms at six seconds. And the reload's gap is drawn after
*each* desk's going, not the first. With one desk still in, the box
stood around it and the mutant's log read one box throughout. The fixes for the review, and one bug the new rows found
(End's close timer closed a room resumed inside it), added eight page
mutants and two suite mutants to the lists, marked `PR #56`.

Both lists are kept beside the check, because a list in a scratchpad is
gone with the session: [`mutants-meeting-box.page.json`](mutants-meeting-box.page.json)
(thirty-three; the last eight are PR #56's) and
[`mutants-meeting-box.suite.json`](mutants-meeting-box.suite.json):

```bash
node .claude/skills/mutate-in-a-copy/run-page-mutants.mjs .claude/skills/verify-ui-change/mutants-meeting-box.page.json \
  'PORT=8946 CDP=9286 .claude/skills/verify-ui-change/run-check-meeting-box.sh "$PWD"' --dest "$TMPDIR/orch-page-copy-box"
node .claude/skills/mutate-in-a-copy/run-mutants.mjs .claude/skills/verify-ui-change/mutants-meeting-box.suite.json \
  --dest "$TMPDIR/orch-suite-copy-box" --control
```

A kept list goes stale as the code moves. That fails safe: `mutate.py`
wants each old text exactly once and says DID NOT APPLY otherwise, so a
stale entry is re-pointed at the line's new wording, never counted as a
survivor. Each entry's first field says what is wrong with the mutant,
which is what to predict the red from.

**The 0.12.8 round's owed page checks were run at the hand-off** (QA,
PR #56): check-popout PASS, check-backdrop 71 of 71, check-redraw 19 of 19
and check-card-move PASS at the head. check-hide and check-archive drew the
same at the head as at the base.

**A desk in a meeting stands in its box, hidden or not** (PR #56 finding
1). The step "a desk in a meeting stays in its box" covers it. A bulk Hide
of a boxed desk is refused on the room's line, and the board is asked
nothing. Cy, hidden on the board, keeps an open card with Hide dimmed and
the reason under it, and stays in the box and its sentences. With all
three hidden the box stands with In a meeting and End, and there are no
pills. Shown again, Hide is still refused while the meeting lasts. The flag is read
off the card's words, because a hidden desk in a box draws nothing else
that a poll changes.

**A timer in an unfocused tab can fire hundreds of milliseconds late.** In
this check a 30 ms `setTimeout` in the floor tab, set from a BroadcastChannel
handler, fired after 400 ms, after the room's window was back. A row that
has to act inside a gap acts in the handler itself, not on a timer.

### check-guest.mjs — an owner and a guest on one floor (M2; 0.17.5)

The fixture for everything that differs by whose agent it is:
[`run-check-guest.sh`](run-check-guest.sh) starts a board with a relay
secret, seed-select's floors with `beta` in a building "Shared", Gail's host
(`op_guest~mac`, "gails-mac") running `gwen`, and two `relay-hop.mjs`
stand-ins: the owner "Chris" on HOP, Gail on HOP+1.

```bash
PORT=8966 CDP=9306 bash .claude/skills/verify-ui-change/run-check-guest.sh .
# … PASS · 50 of 50      (about a minute and a half; shots in the folder it prints)
```

What it holds since 0.17.5, beside M2's ownership rows:
- **A permission another operator answers** has no controls at all, in the
  panel and in a meeting room, and one line, "Waiting for Gail to allow or
  deny this on gails-mac." The room drew live buttons before.
- **A question is anyone's**: the owner answers Gwen's form (no Cancel on
  it), Gail's open form turns into "Answered by Chris.", and her late
  answer is told "Chris answered this first."
- **Copy** on an agent's code block: outside the scrolling `pre`, on a solid
  ground, the raw text without fence or language, "Copied" for 2 s. The
  check stubs `navigator.clipboard` to read what was copied: a headless
  page's real clipboard needs a permission it does not have, and the
  desktop app refuses the async clipboard too (desktop-dev, 0.17.5), so the
  page's `execCommand` fallback is what runs there.
- **Settings ▸ Pause Autopilot when nobody's here**: the owner's row, its
  eight choices, the help line from the board's numbers, a change reaching
  `/api/floor`; a guest's Settings has no such row.
- **A guest's card growing and shrinking with no reload** (#69): the guest's
  hop reads its buildings from a file at every request
  (`HOP_BUILDINGS_FILE`, which `relay-hop.mjs` honours for any check), and
  the check (`CARD_FILE`) adds a building, sees the header's building
  button appear, then takes it off and sees it go, with a flag set before
  that a reload would clear.

The owner's name is the relay hello's ("Chris"), so `answer_by.name` and
"Answered by" read a name, not "the board owner". A board that never heard
a hello words it as "the board owner".

### check-meeting-shared.mjs — a meeting on a shared floor (0.16.3)

An owner and a guest each in **a browser of their own**: two
`relay-hop.mjs` stand-ins on two origins (`b7k2.localhost:<HOP>` signed as
the owner, `g9q4.localhost:<HOP+1>` as the guest Gail), so the two sides
share no Web Locks, BroadcastChannel or SharedWorker, as two apps on two
computers do not. One Chrome is enough: the browser keys all three by
origin. [`run-check-meeting-shared.sh`](run-check-meeting-shared.sh) is
check-guest's fixture (seed-select's `beta` moved into a building
"Shared", Gail's host running `gwen`, the owner's `fay`) with this check:

```bash
PORT=8971 CDP=9311 .claude/skills/verify-ui-change/run-check-meeting-shared.sh "$PWD"
# … PASS · 31 of 31      (about two minutes: one row waits for a 30 s touch)
```

It reads costmo's three rulings both ways (owner starts and guest ends,
guest starts and owner ends): the other floor boxes the meeting with no
window of its own, a click on "In a meeting" opens a room window there on
the same meeting, a Remove in one window and an Add in the other reach both
windows and both floors, one side closing leaves the meeting going, and
End meeting from either floor ends it for both. Last (0.16.3's QA Info 2),
Gwen is out in a popout on the owner's side while the guest's window is
open on a meeting the guest started: the owner's window, opened from the
box, takes Fay alone and does not mark Gwen absent (`others` on `/open`),
so the record, the guest's window and the guest's floor keep her. Four
things it needed:

- **The owner's page shows one building at a time.** `beta` is in Shared,
  so the owner opens `?building=<Shared's id>&floor=beta` (the id read from
  `/api/buildings` on the board directly). Opened on `?floor=beta` alone
  it drew Headquarters, and the first row timed out on a floor not drawn.
- **A race too narrow to stage is read off the request instead.** Whether a
  window saves its own change or its whole list only matters when the
  other window changed the record in between, which no fixture times
  reliably; the page mutant that sent the whole list survived. A `fetch`
  spy installed in the room window (`window.fetch` wrapped, the bodies
  kept on `window.__saves`) reads what the window sent, and the row
  asserts `add`/`remove`/`window` and no `agents`. The same for every
  touch naming its window (the mutant survived because the open had
  counted the window for 150 s, longer than the check). Install the spy
  right after `attach()`: the room's first touch is 2 s after it opens.
- **A side that closes its own window boxes the meeting again only after
  `LEFT_HERE_MS` (6 s) and a poll**, so that row waits up to 12 s.
- **What the stand-in host types is not what a real one files.** The
  meeting-room note shows as a user bubble in the room here (seed-select
  echoes chat as a user turn); a real host files it as a `context` line.
  Read the screenshots with that in mind.

**The same flows on the real apps** (two hidden scratch desktop apps on
the dev service, real hosts and Claude Code, plus /clear in a room and a
room held through the app's quit) are desktop-dev's, in the desktop repo:
`orchestratinator-desktop/.claude/skills/meeting-room-walks/SKILL.md`. Its
scripts are written out in that file, not kept as `.mjs` files, because
that repo lints every `.mjs`. 0.16.3 passed them at 899c23f: 25 of 25 for
the two-app walk.

Mutants: `mutants-meeting-shared.page.json` (9 of 10 caught; the tenth
says in its name why it survives). The room's own rows for 0.16.3 (the
boxes' solo rule, /clear from a room) are in check-meeting.mjs, with
`mutants-meeting-0-16-3.page.json`; seed-meeting.mjs answers `/clear`
the way Claude Code 2.1.331 does (no user turn, a new conversation, a
`command-name` context turn on it).

### check-meeting-held, -phone and -second: a meeting with no window, and the phone's (0.14.4, 2026-11-30)

Three checks on what a floor and a room window do when the meeting was not
made, or is not shown, by a window in this browser. Each has a runner that
starts its own server, seed and Chrome and kills them, and a mutant list
beside it (`mutants-meeting-held.page.json`, `-phone`, `-second`).

```bash
PORT=8947 CDP=9287 .claude/skills/verify-ui-change/run-check-meeting-held.sh "$PWD"     # 41 rows, ~2 min
PORT=8967 CDP=9307 .claude/skills/verify-ui-change/run-check-meeting-phone.sh "$PWD"    # 21 rows
PORT=8968 CDP=9308 .claude/skills/verify-ui-change/run-check-meeting-second.sh "$PWD"   # 24 rows, ~2 min
```

- **check-meeting-held**: the desktop app quits with a room open
  (`window.orchMeeting.hold()`), the box stands, the panel offers the room,
  an app-agent floor opens it once. Its row "a window that has held its
  meeting says nothing more" leaves the window open 33 s after its hold,
  because a room touches every 30 s: that is the only way to see the page
  send no touch.
- **check-meeting-phone**: a meeting made as a phone makes it (`hold:
  true`, a plain POST) on a floor carrying the app's user agent, with
  popups allowed. Nothing opens by itself, a click opens the room, closing
  that window leaves the meeting on. It samples the box every 200 ms for
  9 s after the close, which is how a two-second flicker was seen at all.
- **check-meeting-second**: a room window open on a meeting while a phone
  adds a second session to it, on seed-sessions' host (which seats a
  second desk, or refuses the ones `seatFail` in its control file names).

Three things these taught, each of which will come up again:

- **After a room's window closes, its box may leave the floor for a moment
  and come back.** The closed window's desks are held out for `REJOIN_MS`
  (1.5 s), then stand at their desks until the next poll boxes them again
  from the board's record. A row that presses something on the box right
  after a close waits past that (`sleep(4500)`, then wait for the box, then
  press), or it stops on "no element for … .meetEnd". Whether that gap is a
  fault depends on who sees it: nobody does when the app is quitting; for a
  phone's meeting somebody does, and it was fixed (`takeGone`, `stands`).
- **To see that a page does NOT send something, wrap `fetch` in the page
  and count**, then wait longer than the page's own period for it
  (`window.__said` in check-meeting-held). The board ignoring the request
  too is a second guard, so a board-side read would pass with the page's
  guard removed.
- **A seed's host decides what a check can see.** seed-meeting.mjs's host
  answers chats and reopens; only seed-sessions.mjs's registers, seats and
  refuses a second desk. Pick the seed by the work kinds the feature asks
  of a host, before writing a row.

### A control at HEAD, beside the tree, when a check goes red

Two runs of check-meeting stalled at the same step (End meeting, then
closing a room window: CDP never answered for 30 s), one of them the
batch's unmutated control. That looked like load until a control was run
side by side: **HEAD served from a scratch copy, the tree from the repo, the
same check, at the same time, on different ports.** HEAD passed and the
tree read a real fault (a poll from before the End kept the ended
meeting's desks, and Recent meeting rooms hid it). The copy:

```bash
C=$(mktemp -d "$(getconf DARWIN_USER_TEMP_DIR)ctl-head.XXXX")
git archive HEAD | tar -x -C "$C" && ln -s "$PWD/node_modules" "$C/node_modules"
PORT=8984 CDP=9324 .claude/skills/verify-ui-change/run-check-meeting.sh "$C" &   # HEAD
PORT=8961 CDP=9301 .claude/skills/verify-ui-change/run-check-meeting.sh "$PWD"   # the tree
```

The runner serves whichever directory it is given, so the copy runs HEAD's
own check too. Read which rows the tree has that HEAD has not before
comparing counts. Same step twice is a reason to run the control, never to
call it load.

### Is it a regression? The current check against the last release

QA asked it of a page landing on all floors after a take (0.17.15, 9552).
The question is what the *previous release* does, so the previous
release's code is served with **today's check**, which has the row that
measures it, beside the tree. The runner serves whichever directory it is
given and runs that directory's own skill folder, so copy the current one
into the old tree:

```bash
L=/tmp/land; rm -rf /tmp/land; mkdir -p "$L/tree" "$L/prev"
git archive v0.17.14 | tar -x -C "$L/prev"
git archive HEAD | tar -x -C "$L/tree"; cp -R src host "$L/tree/"   # the tree, edits included
for d in tree prev; do
  rm -rf "${L:?}/${d:?}/.claude/skills/verify-ui-change"
  cp -R .claude/skills/verify-ui-change "$L/$d/.claude/skills/"
  ln -s "$PWD/node_modules" "$L/$d/node_modules"
done
# edit the copies' check to print what is measured (a MEASURE line), then:
for d in tree prev; do PORT=8984 CDP=8985 bash "$L/$d/.claude/skills/verify-ui-change/run-check-take-floor.sh" "$L/$d" | grep MEASURE; done
```

The same reading in both is "not a regression, the next round's list";
different readings are the regression, and go into the round. Sample what
is measured over a few seconds (0, 1, 3, 6 s), since a page that settles
late reads differently at one instant. Delete `/tmp/land` after.

### A focus row is driven with keys

A mouse click on an SVG chip moves no focus, so a row that clicks the
control and then reads `document.activeElement` after a dialog closes
reads wherever focus was before the click: the 0.17.15 "focus after
Apply" row passed with the fix removed. Focus the control, then
`page.key('Enter', { text: '\r' })` (a `rawKeyDown` alone presses no
button). check-bulk-session's second Model… run is the example.

### check-meeting-add.mjs — Add offers agents in another meeting (OR-231)

"Add a desk…" in a room's window: an agent in another meeting, with a window
or with none, as `· new session`; listed with why when its computer cannot
make one; chosen twice in one breath, one session; each room typing to its
own; the board's record; and End closing only the new sessions. On
seed-sessions.mjs, whose control file takes `seats: false` for it. Whose
agent it is, on a shared floor, is check-meeting-shared's last section.

```bash
PORT=8953 CDP=9293 .claude/skills/verify-ui-change/run-check-meeting-add.sh "$PWD"   # 23 rows, under a minute
```

### check-sessions.mjs — one agent, several sessions (0.12.9)

The nameplate card's **Leave room** and its controls going dim in a meeting
room; a desk that is already in a room checked for a second one and joining
it as a second session; each room typing to its own session; **Bring back**
taking the agent out of every room; a room of second sessions ended from
the floor and resumed; a second session its host refuses; and Take a desk's
**New desk here** (refused, slow, made, then left from its card).

```bash
PORT=8949 CDP=9289 .claude/skills/verify-ui-change/run-check-sessions.sh "$PWD"
# … PASS · 81 of 81          (about two minutes; Node 22.14+ first on PATH)
```

[`run-check-sessions.sh`](run-check-sessions.sh) serves any directory with
[`seed-sessions.mjs`](seed-sessions.mjs), which is a host and not a seed: it
registers through `/api/host/register` every two seconds with `seats:
true`, names every desk it runs, and answers `seat`, `unbind`, `browse`,
`chat`, `sessions` and `reopen` as events. Nothing is written into the
database behind the board, because the board asks only a host that *says*
it can seat a second desk, and reads which desks a host runs off its
registration. Its control file takes `seatFail: ["qa-2"]` (the host's
refusal, said on the desk the session was made beside, in `sit()`'s words)
and `seatSlow: 3000`. Its mutants are kept:
[`mutants-sessions.page.json`](mutants-sessions.page.json), eleven, all red,
with the control green:

```bash
node .claude/skills/mutate-in-a-copy/run-page-mutants.mjs .claude/skills/verify-ui-change/mutants-sessions.page.json \
  'PORT=8951 CDP=9291 .claude/skills/verify-ui-change/run-check-sessions.sh "$PWD"' --dest "$TMPDIR/orch-page-sessions"
```

What writing it found, each a fault no suite had seen:

- **A desk for a session nobody had seated.** A second session that closed
  left its conversation row open, and the next one made under the same name
  was drawn live the moment the board named it. The row that caught it was
  about a session the fixture's host *refuses*: "nor is there a desk for it
  on the floor". A refusal path is worth a row of its own for what it
  leaves behind, not only for what it says.
- **A retry under another name.** A New desk here the host refused left its
  undrawn seat, and the second press took `qa-2` on a floor where nobody
  used `qa`. Found by putting the refused case *before* the working one in
  the same dialog, which is the order a person meets them in.
- **A row that could not see a wait.** "The dialog closes when the desk is
  there" is true whether or not the page waited for the host. The mutant
  that took the wait out survived, so the fixture's host got `seatSlow` and
  the row reads the dialog while the host is still working.

One step is the fixture's and is said in its own row: a second session made
for a meeting room is left alone for 30 s after it is made, so the check
ages it in the database (`desk_twins.created_at`) before taking it out of
its room, instead of sleeping half a minute three times.

**What the 0.12.9 round ran, and what it left for the release** (costmo's
rule: the suites and page checks a change reaches, the full chain once at
the SHA that ships). Run, each alone, on the tree as it stood at the end:
all thirteen suites (`smoke`, `admin`, `auth`, `boardlog`, `capture`,
`floor`, `markdown`, `plugin`, `update`, `host`, `window`, `renew`,
`seats`); the kept lists' suite and page mutants, every one red, controls
green (the lists hold 54 + 4 suite mutants and 11 + 1 page mutants,
sessions and the room's Nudge; this line said "twelve suites" and "55 and
11" until QA counted them, PR #57 Info 6 and 8); check-sessions, and the page checks whose code it touched:
check-take-floor, check-meeting-box, check-meeting, check-select and
check-redraw (their results are in the round's report). **Not run, and
owed at the release**: `npm test` as one chain; check-popout, check-chatbox,
check-pop-foot, check-popout-session, check-card-move, check-hide,
check-backdrop, check-chat-controls and check-update, none of whose code
paths were changed except through `deskFate`/`boundTo` (a popout following
a move), which `test:floor` pins. That last was wrong for check-card-move:
0.12.9 added Leave room to the nameplate card, and the check's row on the
card's buttons went red at the release run (PR #57, 2026-11-17), on a page
that was right. The row is brought along. Before writing "none of whose
code paths changed", run the check.

**Before the release page checks, look for a board on 8941–8975.** Each
check takes `8940 + n`, so buildings and relayed are 8961 and 8962,
mobile-scratch-board's ports. A scratch board left up (one from 12-08 in
the 0.18.3 gate) makes those two refuse ("PORT … is taken", exit 2, no
verdict). `ps -Ao pid,command | command grep -e 8961 -e 8962` first; ask its
owner to take it down, or rerun the two alone on free ports
(`PORT=8981 CDP=9381 .claude/skills/verify-ui-change/run-check-buildings.sh
"$PWD"`, the same for relayed).

**A page-mutant batch you stopped leaves its board running.** Stopping
the harness's background task ends the runner, not the scratch board or
hop it had started, so the next check on that port reads "PORT … is
taken" with no verdict (task 497, twice). Find what is on a port by its
environment, since the command line does not name it:
`ps -Aeww -o pid,command | command grep -e 'PORT=8996'`. End only what is yours
(its `DB_PATH` is under your `check-*.XXXXXX` folder). A server whose
DB_PATH is `./data/floor-<pid>.db` from days before is another session's
suite; leave it and pick other ports.

**A new check is added to `ALL` in `run-release-pages.sh` and to one list of
`run-release-pages-three.sh` the day it is written** (0.20.8: `check-meeting-add`
was in neither, and the gate ran without it).

**The release's page checks are one command**: `run-release-pages.sh`
(all nine, or the ones named), in a copy outside the repo, one at a time,
a verdict line each. At PR #57's release run, 185b4a5: eight PASS (backdrop
71 of 71, chatbox 69 of 69, popout-session 12 of 12, update 42 of 42, and
chat-controls, pop-foot, popout, hide), card-move 27 ✓ 1 ✗ on the stale
row above. check-hide asserts nothing of its own and is PASS when it runs
to its last step. Since 0.20.5 `run-release-pages-three.sh [names…]` runs them in
three lists side by side, 55 checks in about half an hour (`--offset` is what
gives each list its ports). A check still going after `ORCH_PAGE_LIMIT`
seconds (1800) is ended and reads `exit 124`, and the run goes on (OR-145).
In check-meeting, two presses on a ✕ stand 0.7 s
apart: the product takes none for 0.6 s after a box has left.
**Measured once on real windows, from a real browser, in one run**: one
agent in two meeting rooms (`two-rooms.mjs` in **measure-a-real-window**,
13 of 13, twice). **Not measured at all**: a move to a fresh tmux server
with a real seat in it (`test:renew` has it on stand-ins); New desk here
onto another floor from the real page (the browser check has it against
seed-sessions' host, and real windows have it through the floor's route,
`I AM ms-b/qa`); and Resume of a room with a real second session in it
(the browser check has it; a real window has the `--resume` half, asked
back through the route). **The marketing facts' re-anchor was owed too, and was done at
`9a344f5`** (2026-11-16, after PR #57's round was pushed; the file's
header has the count). Two things this note had wrong: the file states no
suite count, so there was no "eleven" to correct, and the 0.12.9 feature
needed a row of its own, which the note did not list. No network call was
added: a seat's binding file is written by the host on its own disk.

**What the round that answered QA's review of PR #57 ran, and left**
(2026-11-16, the release check; nine findings, in `src/floor.js`,
`src/db.js`, `src/tools.js` and `host/index.js`, none in `src/ui/`). Run,
each alone: `floor`, `seats`, `host`, `smoke`, `admin`, `auth`, `boardlog`
and `update`; the 16 mutants of `mutants-pr57.suite.json` in four copies,
each lane beside a control, every one red; and one page mutant, the
meeting-box row that had not applied since 0.12.9, written again and run
with its control. **Not run, and still owed at the release**: everything
in the paragraph above, and `window`, `renew`, `markdown`, `plugin` and
`capture`, which the round's files do not reach. No page file changed,
so the only page check run was check-meeting-box, as that one mutant's
control (119 of 119). **Not measured**: a real sleep (finding 1
was found with a stopped browser and fixed against an aged row; whether
Docker's clock has caught up by the first request after a wake is still
unknown), and a real host refusing a bind onto a working seat (the seats
stand-in draws the pane's last line).

### check-take-floor.mjs — Take a desk keeps the floor it was opened from (0.12.8)

Opened while standing on a floor, Take a desk leaves the floor field alone
when a folder is chosen, so a folder bound elsewhere is a move to this
floor; from all floors a bound folder still proposes its own.

```bash
PORT=8947 CDP=9287 .claude/skills/verify-ui-change/run-check-take-floor.sh "$PWD"
# … PASS · 8 of 8          (about fifteen seconds)
```

[`run-check-take-floor.sh`](run-check-take-floor.sh) serves any directory
with `seed-desk.mjs`'s desk on `lab` and `answering-host.mjs`, whose
answers file binds `/repo/deep/nest/bound-here` as `cy` on `elsewhere`.
Its red was run on a copy holding the app.js from before the change
(`copy-repo.sh`, then `git show 0f1ecb3:src/ui/app.js` into it): four of
eight red, and the all-floors row green, since that behaviour did not
change. Three things it taught in an afternoon:

- **A fixture value equal to the old code's answer passes on the old
  code.** "A floor picked by hand is kept" first picked the first floor
  that was not `lab`, which was `elsewhere`, the bound folder's own floor
  and exactly what the old rule wrote. The row was green on the old code.
  It picks a floor that is neither now ("a fallback that happens to match
  the fixture", above, from the other side).
- **Choosing a folder before the dialog knows its host asks nobody.**
  `browseTo()` returns at once while the form has no host, and the form
  has none until `/api/floor/folders` answers. The first cut chose at
  once. Its first section passed because two rows of reading came first,
  and its second died on a ten-second wait with nothing sent. Wait for
  the Choose folder button to be enabled, which is what a person waits
  for.
- **A wait that times out should say what the page held.** `choose()`
  throws with the dialog's agent, floor and text. "waitFor timed out"
  said nothing; the dialog's text showed a form still on `lab` with no
  folder, and the host's work log showed no browse had been sent.
- A folder is chosen with `browseTo()`, the function a row's click calls,
  because this host has a folder dialog and the page draws no rows. Say
  so when reporting from it.

### seed-select.mjs and check-select.mjs — bulk selection on a room (#23)

Issue #23 (2026-11-04, 0.10.16): **select desks** on a room, check desks,
and Nudge / Mark read / Hide them. [`seed-select.mjs`](seed-select.mjs) is
the fixture *and* the host. `alpha` has a desk per nudge verdict: two with
windows, two without (they open), one held by an editor, one live by hooks
with no host. It also has two backlogs. `beta` has one desk, so the
building has two storeys. As host it answers each chat **one at a time, in
queue order**, as `run()` does: windowed desks after `delayMs`, windowless
after their window comes up, and a desk named in `never` with waitReady's
error after `neverMs`. The answers file is re-read per item.
[`check-select.mjs`](check-select.mjs) drives both views with
[`probe-select.js`](probe-select.js), about 2 minutes. Since 2026-11-14
the selection closes itself once an action is sent, so after each action
the check waits for `svg.room.selecting` to be gone and reads the room's
own line (`miss` and `missTitle` in the probe), not tags on checkboxes:

```bash
PORT=8943 CDP=9283 .claude/skills/verify-ui-change/run-check-select.sh "$PWD"     # the repo, or a copy holding a mutant
# … PASS · 73 of 73
```

[`run-check-select.sh`](run-check-select.sh) starts the server, the seed
and a Chrome of its own and kills all three (it had no runner until PR
#55, and QA wrote their own to review it). By hand it is the three lines
in `seed-select.mjs`'s header. Two things about its rows, both from QA's
review of PR #55 (Info 4):

- **A wait for the behaviour under test is a row** (`waited()` in the
  check): "the room stopped selecting by itself" used to be a bare
  `await page.waitFor(…)`, so a page that never stopped selecting ended
  the check on the wait's exception with no ✗ and no verdict, and
  `run-page-mutants.mjs` reported the mutant as "THE CHECK DID NOT
  FINISH", which reads as the machine. A wait that only sets up the next
  step may stay bare; one that *is* the claim goes through `ok()`.
  `check-chat-controls.mjs` had the same at the selects being dimmed.
  **And the verdict line is `PASS · N of N`, never a bare `PASS`**
  (0.18.6, check-open-in): `run-page-mutants.mjs` reads the count, and a
  bare `PASS` made a green control read "THE CHECK DID NOT FINISH".
  Rows alone were not enough: with the Nudge's `doneActing` out, the
  check printed twelve ✗ and then died on a `press` of a line that was not
  drawn, still with no verdict (QA, at d5c391b). So the three checks that
  go through the mutant runner (select, chat-controls, meeting) also end
  on any thrown step with a ✗ row naming it and the FAIL verdict
  (`stopped`, on `uncaughtException` and `unhandledRejection`; a
  top-level `await` that rejects reaches both).
- **The verdict line is `PASS · N of N` or `FAIL · M of N red`.** It was
  `N ✗ · FAIL` and a bare `PASS`: the first holds a ✗, which
  `run-page-mutant.sh` counts as a red row, and neither starts with the
  `PASS · ` / `FAIL · ` the runners look for. `check-popout.mjs` and
  `check-pop-foot.mjs` still print the old form, and their runners match
  it; change both together if either is put through the mutant runner.
- **Something on the page for a second is caught by an observer, not a
  poll.** (The envelope this was learned on was removed in 0.20.0; the
  method stands.) An envelope lived 1.4 s at most and went with any redraw of its
  room. The step that reads where one leaves from (Info 6: under the
  room's line, not a band above the desk) first polled for
  `.envelope animateMotion` every 50 ms, and on an unmutated page read
  nothing in 8 s, then on a mutant found the envelope with its path
  already gone. It now installs a `MutationObserver` before the message
  is written and records the path, the sender's place and the line in
  the task that adds the node. Anything drawn and removed inside a poll
  interval wants the same.

What it proves beyond the suite: a click on a selecting storey in the
building checks a desk instead of riding to it. The selection survives a
rebuild and a change of view, and Space keeps focus on the checkbox. The
room stops selecting by itself after each of Nudge, Mark read and Hide
(130 ms after the Nudge click, with four desks still in line). The room's
line names the desks not reached and follows the line as it resolves; a
real click on it in the building dismisses it without riding to the
floor, and the room's height comes back; mark read and hide, which reach
every desk, leave no line. A line left by a desk the board refused goes
when selection is started by hand, and ending it by hand does not bring
it back (the last step; without `settleBulk` in `toggleSelecting` the
missed desk keeps its tag in the new selection and the line returns when
it ends, two rows red). With
the panel open on the desk last in line behind a window that never comes
up, its bubble still reads `in line — 1 desk ahead on testbox` **past the
30 s grace**. The host's work log reads windowed first, then windowless,
and nothing for the two it can't reach. A message landing after the page
drew stays unread. Outside selection, the bell, the card, its Hide desk and
the backlog dialog still work. The dialog is opened from a pill **newer than
the board half's /api/state copy** (Decided 5). The board half's poll is
switched off first (`setAutoRefresh(false)`, the Settings row's setter since the header switch went, 2026-11-19), so the pill is newer for
certain and not by luck: once with nothing in the copy, once with an older
backlog of one against a pill reading two. Two red-then-green lessons came
out of it:

- **`textContent` includes an SVG `<title>`.** Every tag and label on the
  room carries its tooltip as a `<title>` child, and the first probe read
  `not nudgedNo host on this board…`. A wait on `<in line>` then never
  matched, so the nudge loop ended after a second and reported a dozen
  false reds. `own()` in the probe reads the element's own text nodes.
- **A toggle that changes nothing in the signature draws nothing.** The
  rooms are rebuilt only when their signature changes. The first cut wrote
  "selecting, nothing checked" and "not selecting" alike once a result was
  kept, so "done selecting" and selecting again both did nothing. The last
  step of the check exists for that: select again and leave by hand while
  a nudge is still in line, then wait for the room's line when it fails.

Three other checks pressed "done selecting" after an action and had to
stop: check-meeting.mjs, check-popout.mjs and readme-shot.mjs. A click on
`[data-act="select-room"]` after an action now *starts* a selection. Wait
for `!document.querySelector('svg.room.selecting')` instead.

### check-chatbox.mjs — the chat box's height (issue #13, 0.10.17)

The box grows with its text and keeps a height the operator drags it to,
per channel + agent + session. [`run-check-chatbox.sh`](run-check-chatbox.sh)
serves any directory (the repo, or a copy holding a mutant or an old SHA) on
a scratch DB with two `seed-desk.mjs` desks, `bo` and `cy`, runs the check
and kills all of it. It has the same port refusals as `run-check-backdrop.sh`:

```bash
PORT=8915 CDP=9265 .claude/skills/verify-ui-change/run-check-chatbox.sh "$PWD"
# … PASS · 69 of 69        (about a minute)
```

What it drives, with real input: typing a line at a time with Shift+Enter
(55px, then 15px a line from the fourth to the fourteenth, flat at 220px,
scrolling inside past it), and shrinking as text goes. Every way text gets
into the box without an `input` event: Enter's send, a lost message put
back by an error turn, a saved prompt, a Tab-completed command, a draft
loaded on open. Then the box's own resize handle, dragged through
`press()`: a floor the text grows past, kept across a desk switch, a closed
panel, a reload and a second tab, and cleared by a drag to the start. A
real click in the text, which must not read as a drag. A shorter drag of a
box its text grew, which stores nothing, and a shorter drag of a box at its
stored height, which lowers it (QA, PR #39 findings 1 and 2). A
session change on the open desk (host `session` events), a height set on
the placeholder session carried to the real id, and the alert slot, send
row and links still on the panel at three viewports with a permission
prompt up and the handle dragged as far as it goes.

Three things it taught:

- **The native resize handle is visible to the page.** Measured on Chrome
  through `press()` (2026-11-04): `pointerdown` and `mousedown` on the
  textarea, `pointerup` and `mouseup` on the document (target `DIV`).
  So the page tells a drag from its own growing by the height changing
  between a press and its release (`dragOutcome`).
- **A Chrome left with a crashed check's tabs stopped answering.** After a
  few runs that threw mid-way, `Page.navigate` went 30 s without an answer,
  and the saved-prompt menu was closed by two `scroll` events on `#p-turns`
  that a fresh Chrome never fired. End the CDP Chrome by its pid (drive.mjs
  writes it to `ORCH_CDP_PIDFILE`; own-pids.sh's `end_chrome` ends it)
  before believing either. The runner ends its own at the end.
- **The panel's turns reload races turns landing in the same moment as a
  session change.** Measured on HEAD's page as well as this one: a host
  `session` event and 30 turns posted together drew 30 of 38 turns on the
  base and 38 on the tree, and on one run of the check none at all. Not
  issue #13's. The check lets the old session's turns in before posting
  more. Probably the mechanism found in #46 (0.10.22), though not
  re-measured: a turns answer that lands after a session change has
  reset the panel. Since #46, `loadTurns` drops an answer requested under
  another session filter. If this race is ever seen again on 0.10.22 or
  later, the cause is something else.

- **Some readings must be taken at once, and some mid-gesture.** The
  panel renders every 2 s and refits the box, so a step that waited for a
  height passed with `stashDraft`'s fit removed. The text-setting steps
  read with no wait (`NOW`). And the page refits the box on release, so
  the drag's own limit (its `max-height`) is visible only while the handle
  is held. The panel step reads it through `press(…, { held })`.

`drive.mjs` gained three things for it:
- `type(text)`, one `Input.insertText`: an `input` event, like a keystroke
  or a paste.
- `key(name, { shift, text })`. A `rawKeyDown` types nothing, so Shift+Enter
  adds its newline only as `key('Enter', { shift: true, text: '\r' })`.
- `press(from, to, { held })`. `held` runs with the button still down,
  and its result comes back as `during`.

Page mutants (2026-11-04, `run-page-mutant.sh` with `CHECK='PORT=8916
CDP=9266 .claude/skills/verify-ui-change/run-check-chatbox.sh "$PWD"'`) went
red on the assertion each was aimed at. Among them: no floor under the
dragged height, the box's own growing recorded, `stashDraft` without its
fit, `renderPanel` without its fit, the carry, the drag listener, the
clear, the drag's `max-height`, and the room as a whole. Two survive, and
each is held by the other half. The drawn height ignoring the room is held
by the box's `max-height`, and the room read off the panel's clamped
height is never wrong while that `max-height` keeps the box on the panel.
`test/floor.mjs` holds `boxHeight`'s room rule on its own.

### check-update.mjs — Update available, Settings, and the reload (issue #40)

Self-contained: a stand-in GitHub, the server from `<dir>` (started twice —
the second time as the new commit on the same database, which is what a
rebuild is), and the host played through `/api/host/register`, `/work` and
`/events`. Refuses a port anything answers on.

```bash
ORCH_CDP_PIDFILE=/tmp/shots/chrome.pids node --experimental-websocket .claude/skills/verify-ui-change/check-update.mjs "$PWD" 8925 8926 9275 /tmp/shots
# … PASS · 42 of 42        (about forty seconds)
. .claude/skills/verify-ui-change/own-pids.sh && end_chrome /tmp/shots/chrome.pids
```

It drives: the header button with checking on by default; Settings' facts;
unticking Check for updates taking the button away and staying unticked
across polls; Check now with checking off; develop and back; the
confirmation naming what is interrupted; a clone turning dirty replacing
Update now with the refusal; a failed run (the banner names the step, the
steps as far as they got, the update still offered); a good run with the
board killed mid-update ("the board is away"), the page — and a desk's
popout open beside it — reloading itself once when it answers as the new
commit, a plugin step failing after that (the header keeping an
**Update stopped** button, Settings not saying "You have the latest", the
dialog saying what is on which build, and **Finish the update** queueing a
finish from where the update started), and the run closing when the host
registers as the commit. Shots of each dialog land in the shots directory.

### check-attach.mjs — files attached to a message (issue #31, 2026-11-17)

```bash
PORT=8924 CDP=9264 .claude/skills/verify-ui-change/run-check-attach.sh "$PWD"
```

Against `seed-desk.mjs`'s desk, whose host the seed now marks as fetching
attachments (`hosts.uploads = 1`; a check that wants an older host sets it
back). Every row carries a verdict. The three ways in go through the page's
own handlers with files made in the page (a real PNG from a canvas): a
`ClipboardEvent('paste')` into the box, a `DragEvent('drop')` on the
transcript, and the picker's hidden input given `DataTransfer.files` and a
`change`. The native file dialog is the browser's and is not driven. Then
the preview on a real hover (`page.hover`, so `mouseover` is what a person
sends), the ✕ by a real press, Send with the ids read off the host's own
work queue (`/api/host/work` as the seed host), the recorded turn posted
as the host would write it, an error turn handing the files back, eight
chips at 900x640, and the paperclip dimmed once the DB says the host
cannot take files.

Two things it found that the suites could not. The desk's `hosted` in
`/api/floor` carried no `host_id`, so the box could not find its host's
row and the paperclip read "no reason to dim" by fallback: the first row
reads the fixture before anything is believed. And two rows of chips
pushed the panel's foot off a 640px window: the strip is one row, scrolled
sideways, and the last two rows hold the panel's bottom to where it was
with no chips (it overruns 640px by 29px with none, before this change
too).

The meeting room's half is `check-attach-meeting.mjs`
(`PORT=8925 CDP=9265 run-check-attach-meeting.sh "$PWD"`), on
`seed-meeting.mjs`, whose host now types a message's files under its
words with the host's own `withAttachments`: a pasted screenshot sent to
Bo and Cy, both handed the same file id, the room's message drawn with the
file and read as recorded on each desk off its own turn, then files alone,
matched by the file's id and name. Its row for a line typed into Bo's own
window while the room's files wait (the seed's `slow`) found that a
match by name alone took the earlier message carrying the same screenshot.

**An escape inside a check's `evalJs` template is read twice.** A regex
written `/^Bo\b/` in a check's backtick string reached the page as
`/^Bo<backspace>/`: `\b` in a template literal is a backspace before
the page sees it. The row read null, which looked like the feature
failing. Write `\\b`, or a pattern with no escape (`/^Bo /`), and print
what a row matched before believing a null.

### check-chat-controls.mjs and probe-chat-panel.js — the chat panel's controls (0.10.9)

```bash
node --experimental-websocket .claude/skills/verify-ui-change/check-chat-controls.mjs http://localhost:8905 /tmp/out lab bo k h1
```

Against `seed-desk.mjs`'s desk: the slash menu and Tab, a /btw from the box
with the host's receipt and `host` line posted as the seed host (`h1`),
the model select showing the ask and the hooks confirming it, a same-second
/clear carrying model and effort, the foot as two rows of two. Two doors it
uses that other checks do not: hook state goes in through `/api/ingest`
with the seed's key (`PreModelSwitch`, `PreCompact`, `SessionEnd` +
`SessionStart {source: 'clear'}`), host events through `/api/host/events`
as the seed host — the same doors a plugin and a host use, so nothing here
is a state no host could have produced. `probe-chat-panel.js` reads the
meta line, both selects, the asked-for note, the slash rows and the last
rows (with the compaction summary's open/closed) in one call.

Since 2026-11-14 it also carries a verdict for the two selects (✓ / ✗ lines,
then `PASS · the selects`), and a runner with the whole fixture, so a page
mutant can be read off it:

```bash
PORT=8922 CDP=9262 .claude/skills/verify-ui-change/run-check-chat-controls.sh "$PWD"
#   ✓ neither select is rewritten while nothing about it changes — an open menu is left standing
#   ✓ while the window asks, both are dimmed and say why — a pick then would be dropped
#   ✓ over the whole run each is rewritten once — its placeholder row leaving …
#   ✓ a model change the host refused is no longer shown as asked for
#   ✓ and the select is back on the model the window is on, not the one that was picked
#   ✓ and the message box holds the draft it held, with no command put into it
```

The last two are a refused change: a pick of `opus`, then the host's
`error` posted as the seed host with `command: 'model'`, which is how the
board knows what was refused. A host event is a full step here because the
seed host is registered; no real host is needed to show a refusal. The
step also puts a draft in the box first and reads it back after. That
line exists because the step, when it only printed the box, showed
`/model sonnet\n\n/model opus` in it: `settle()` hands pending messages
back to the box on an error turn, and a select's pick is pending in the
same list. No suite and no earlier check had looked at the box after a
refusal. costmo ruled it out of the box the same day (`handedBack`). When
a step drives a control, print what is around it as well as the control;
this one was found by a `box:` field added in passing.

Three things from building that part:

- **"Is this element being redrawn?" is a MutationObserver's count, not a
  look.** The panel is drawn on every poll and stream event, and a control
  rebuilt with identical contents looks the same in every probe and every
  screenshot. Observe `childList` on the element, let polls go by, and read
  the count. Wait on the polls themselves, not on a sleep:
  `performance.getEntriesByType('resource').filter((e) => e.name.endsWith('/api/floor')).length`
  rising by three. Before the fix it read one rewrite of each select per
  poll and two in the first two seconds of a panel; after, 0.
- **A headless browser draws no `<select>` menu, so no check can click
  one.** What the operator reported (a pick not taking, the drop-down left
  open) happens in the menu, which Chrome on macOS takes down and puts up
  again when the select's rows change. The check proves the rows are left
  alone; that this cures the report was costmo's to see on his screen. Say
  which of the two a result is.
- **A regex in a template string loses its backslashes.** `` `/\/api\/floor$/` ``
  inside backticks is `//api/floor$/`, a comment, and the page threw
  "Unexpected token 'for'" on the next line. Use `endsWith`, or put the
  browser code in a probe file, which is what `probe()` is for.

### check-backdrop.mjs — a click outside a dialog's contents (issue #11)

Every dialog on the board, four gestures each, through `press()` and
`key()` in `drive.mjs` — real input, because a dispatched click names its
own target and the target is the whole question here. A click goes to the
nearest common ancestor of where the button went down and where it came
up, so a drag out of a field onto the backdrop is a click on the `<dialog>`;
so is a click in the dialog's own padding, inside its visible box.

```bash
PORT=8912 CDP=9254 .claude/skills/verify-ui-change/run-check-backdrop.sh "$PWD" after
# rename  backdrop  open  kept   0 close  ✓ … close, then wait … PASS · 71 of 71
```

[`run-check-backdrop.sh`](run-check-backdrop.sh) starts the server from the
directory it is given, seeds `seed-desk.mjs` (with `--unread 2`, so the
backlog dialog has mail to open on) and `answering-host.mjs` on the same
scratch DB (with `--db`: seed-desk's default is `./data/scratch.db`, so a
server on any other DB serves a board with no desk), runs the check, and
kills all of it. Because it serves whatever directory it is given, the same
command reads the old page at a base SHA or a page mutant in a copy; the
header has the recipe. It reports a check that died before its verdict
line as not finished. A crash exits 1, like a FAIL.

**It refuses a `PORT` or a `CDP` that anything answers on** (QA, PR #38
finding 1). `browser()` in `drive.mjs` reuses whatever Chrome is already on
its port and never closes one, so the runner's closing `pkill` is the only
cleanup. Given another session's CDP port, the check ran inside that
session's Chrome and then killed it, and the pattern also matched a longer
port with the same prefix (`=9254` in `=92540`). Now a taken port is refused
before anything starts, the `pkill` matches the port exactly, and the
runner waits for its Chrome to let go of the port: Chrome takes a moment
to exit on SIGTERM, and a run straight after (`run-page-mutant.sh` runs it
back to back) would otherwise be refused as taken. Any new runner around
`drive.mjs` needs the same three things.

`--expect after` is #11's ruling: a dialog carrying a text field stays
open with its text on backdrop, drag-out and padding and closes on Escape;
one without closes on all four. `--expect before` is what the issue
reported, and it read every dialog closing on every gesture (2026-11-03,
0.10.12). Each row counts the `close` events its gesture fired, and `open`
passes only with none: a dialog waiting on its host used to be drawn back
open by the host's answer inside the row's 120 ms, so "closed and drawn
back" read as "never closed" (PR #36, QA finding 2, mutant P4).

Then **close, then wait** (PR #36, QA finding 1): History, Sessions and
Take a desk (opened on a folder, so its host is asked a `browse`), each
closed 150 ms after opening with Escape and with its own Close button,
watched for ten seconds, against the task list as a control. Before the
fix all three came back; History within a second. A close-then-wait row
only catches a redraw that happens to land between `close()` and the late
`close` event about one run in three, so three more rows put it there
every time: each dialog closed and redrawn in the same task. One closes
Sessions and opens Retire while Sessions' loop is still running, which must
not draw over it. Last, one row closes History and opens it again in the
same task, which the late `close` must leave drawn. Under a red row the
check prints the page's own log of every `showModal`, `close()` and
`close` event with its time, which is how the gap was found.

**The backlog dialog is in both tables** (QA, PR #38 Info 5: where #23
meets #11). It is what a floor unread pill opens (Decided 5), so it has four
gesture rows (no text field: it closes on all four) and a close-then-wait
row. Its gesture rows bite: a page mutant giving it a text field turned
exactly its backdrop, drag and padding rows red. The close-then-wait row is
a control, like the task list. A mutant removing both `refreshDialog`'s
open guard and `forgetDialog` left it green, and that taught the thing worth
knowing: **the board's poll never redraws an open dialog.** `tick()` draws
the board, and `refreshDialog` runs only after an action inside a dialog
(reassign, advance). A note in `app.js` and in CLAUDE.md had said a late
poll would close the backlog dialog through it. That was reasoned rather
than read, and it was wrong.

Six things it taught, each a red that was the check:

- **A `close` event is a queued task**, and the page's handler for it
  empties `#dlg-body`. Closing one dialog and opening the next in the same
  breath drew the second and then wiped it: an open dialog with nothing in
  it, on some runs and not others. Let the event loop turn between them.
  The handler now leaves a dialog that is open again alone, and the
  same-breath row holds it to that; the check still turns the loop, so a
  row measures its gesture and not the one before.
- **A gesture is not done when `press()` returns, and its `close` event
  is later still.** A drag is ten input events. Its `close()` landed
  about 320 ms after the gesture started, and the event came about
  100 ms after that. A fixed 120 ms read saw the dialog shut with no close
  counted, and failed a working dialog, 1–2 rows in 2 control runs. A row
  now waits for the close to be counted, and gives a row that should stay
  open 600 ms. And Take a desk redraws taller when its host list arrives,
  so its Cancel is pressed only once the button has held still.
- **Sessions redrew whole when its host answered**, and the redraw took
  focus out of the filter; the value survived in the form's state. So the
  marker was typed and focused until the same field element had held it
  across two polls. Since issue #37 the answer is patched in, so the
  marker is typed once and must hold across two polls with nothing typed
  back; a field that does not is the finding, said as one.
- **A non-empty `type="search"` field spends the first Escape clearing
  itself.** That is the browser's (History's query has no handler for it),
  so the row says `escape×2` rather than calling Escape broken.
- **A click held across a redraw is no click** (QA, PR #36 N1). `press()`
  used to send a click's six moves too, which made press to release take
  300–600 ms under load. Take a desk, opened on a folder, redraws
  `#dlg-body` when its listing arrives, 525–590 ms after opening. When
  that fell inside the press, the button went down on one Cancel and up on
  another element, so no click fired and the Close-button row read "the
  close never landed" on a correct build, in 3 of QA's 11 runs. A press
  at one point is now a plain click with no moves, 1–2 ms from press to
  release. A drag keeps its moves. Measured with the dialog's own render
  pinned 50 ms after the press: no moves lost 0 of 10, the six moves lost
  10 of 10.
- **A row that stops watching early hands the next row a throttle** (QA,
  PR #36 N2). History and Sessions ask their host at most once per 5 s.
  When a row stopped at the comeback, History's Close-button row opened
  inside its Escape row's window at the base, asked nobody, and could not
  come back. Every close-then-wait row now watches the full ten seconds.

### check-redraw.mjs — a host's answer under the operator's hands (issue #37)

History, Sessions and Take a desk draw again when their host answers.
Drawn whole, that took the focus out of the box being typed in (the keys
after it went to `body`), Take a desk's name with it, and a button held
down across it fired no click. [`check-redraw.mjs`](check-redraw.mjs)
lands each dialog's answer while real keys are going in or a real press is
held, and reads what survived:

```bash
PORT=8913 CDP=9255 .claude/skills/verify-ui-change/run-check-redraw.sh "$PWD" after    # PASS · 19 of 19
PORT=8913 CDP=9255 .claude/skills/verify-ui-change/run-check-redraw.sh "$CP" before    # HEAD's app.js in a copy
```

[`run-check-redraw.sh`](run-check-redraw.sh) is `run-check-backdrop.sh`'s
shape with two differences: the server runs with
`ORCH_SESSIONS_MIN_MS=0 ORCH_HISTORY_MIN_MS=0`, so every open asks its host
and no row waits out the one before it, and `answering-host.mjs` reads an
answers file the check rewrites before each row to time the answer
(`browse.delay`, `recent.delay`, `sessions.answer` + `delay`, and
`browse.bound` for a folder bound on this board). About a minute.

Every row proves its own fixture: the three render functions are wrapped
(they are the global's properties, so the page's own calls go through the
wrappers), the time the answer drew is recorded, and a row whose answer
did not land inside the typing or the press is red as *the fixture*. At
e88a951 (`--expect before`) it read the issue's numbers again: Take a desk
took 12 of 36 keys and held 0 letters, Sessions 16 of 36, focus on `BODY`
for both; every held row lost; Sessions' and Take a desk's Cancel 0 of 5
under their own redraw, History's 5 of 5 (its rows were already redrawn
apart from its box and buttons). Two mutants of the patch in a copy: rows
keyed by place without `data-id` turned "moved on" red (the held press
fired on the conversation drawn into its spot, `session-resume
bo-other`), leaving a field's value alone turned the three name rows
red, and moving a keyed match up past what stood above it (the first cut)
turned "its host list arriving above the box" red with focus on `BODY`.

**#40's two surfaces, five rows more** (task 274; costmo added them to #37).
The update dialog's ✕ and Settings' Check now are held while `renderUpdate`
draws a real change 50 ms in: a newer commit on the branch for the dialog,
Check now's own note for Settings. A redraw of the same HTML is not a
test, because `drawIfChanged` rightly draws nothing. Then Update now is
held while another commit takes its place, and both buttons are watched
through 6 s of a still board. At bf49ba1 (its `before`, since the three
dialogs are fixed there) both read 0 of 5, and Settings' Check now was a
new element on every poll: `sec.outerHTML !== html` never matched,
because the template starts with whitespace. That is QA's unexplained
"4 of 5 with no redraw". Five mutants: replacing the dialog sends ✕ to 0
of 5; replacing the section sends Check now to 0 of 5 and makes the
quiet poll read `replaced 3×`. Dropping `data-commit` from the key makes
the held Update now **start the update to the newer build** (`upd start
2345678`). Two mutants survive, both equivalent: patching Settings on
every poll writes nothing when nothing changed, and `data-upd` in the key
is not pinned, because no update control ever stands where another one
stood.

**Known flake in the update dialog's row, not fixed** (QA's Low in msg
2942 at 2ba600a, waiting on costmo's call). The row writes a fake newer
commit into `ui.state.update`, and the page's own 2.5 s poll (`timer`
in app.js) can land mid-press. The poll redraws from the real state,
which wipes the fake commit, and the ✕ jumps 77 px after `follow` has
measured it. Two of QA's equivalent mutants read 4 of 5 by chance (3 of 4
runs and 1 of 4). QA's measured fix is `clearInterval(timer)` around the
#40 rows, after which the head and both mutants passed 3 of 3. So a 4 of 5
on that row whose per-press list shows a ✗ after the first press is this
race, not the patch; rerun it before reading it as red. The rule
generalizes: **a row that writes state into the page races the page's
own poll**, so stop the poll for the row or redraw from state the poll
also brings.

Four things it taught:

- **A move is a removal, for focus.** The first cut moved a keyed element
  up past siblings that had gone, and a moved element loses focus like a
  replaced one. Take a desk opened on no folder lost its Agent box's focus
  that way when the host list swapped the folder block above it, value and
  element intact. This check passed; check-backdrop's simplified `fresh()`
  went red on it (`same: true`, `active: BODY`). The patch now removes what
  it passes, and the row replays that arrival, because the board answers
  the host list faster than a person reaches the box.

- **A click needs the same element, and it needs it to stay put.** Take a
  desk's `<dialog>` is centred, and its first listing makes it 48 px
  taller, so everything in it moves 24 px up. A release at the old spot is
  on the next row, and no click fires whether or not the row survived.
  `press()` has `follow` for this: it measures a selector `to` again after
  `held`, so the row asks whether the element survived, and prints how far
  it moved. That move is a loss the patch cannot prevent, and costmo
  ruled it left as it is (2026-11-04); the printed move is a record, not
  a red. The update dialog does the same, at 77 px: an offer of Update now
  arriving while it is open grows the centred dialog, and without `follow`
  the row read 4 of 5, the miss being the first press every time. Its rows
  follow and print the move per press (`✓-77 ✓0 …`).
- **Swallow clicks only in the rows that press to observe.** The first cut
  swallowed every click in the dialog in the capture phase, so the rows
  that press a folder to move to it moved nowhere and went red for the
  fixture.
- **A form value set from code must still be drawn into a typed box.**
  `.value` stops following the `value` attribute once a person has typed,
  so the patch writes the property wherever it differs from the form. A
  bound folder's agent arriving under typed text is the case.

### check-release.mjs — Take a desk on a folder bound to another instance (task 292)

```bash
PORT=8961 CDP=9291 .claude/skills/verify-ui-change/run-check-release.sh "$PWD"
# … PASS · 21 of 21        (about twenty seconds)
```

[`run-check-release.sh`](run-check-release.sh) serves any directory with
`answering-host.mjs` twice: `testbox`, which can release and has a folder
dialog, and `oldbox` (`--no-release --no-dialog`), a host from before
releases. The folder is the fixture's `mars-elsewhere`, bound to another
address. It drives the host's own dialog choosing that folder, what the
form says and fills, a floor typed by name reaching the note, a release
the host refuses (the wait said in the dialog, then the host's words, the
dialog still open), one it makes (the dialog gone, the desk hosted, the
page on the desk), what the host was sent, and the old host's disabled
button. `answering-host.mjs` answers a `bind` only when the answers file
has a `bind` key (`mode: "bound" | "refused"`, `delay`, `error`), so
every older check sees the host it always saw.

Its red was run in a copy holding 67aaac2's `app.js` over the tree's server
(`copy-repo.sh`, then `git show 67aaac2:src/ui/app.js` into it): the check
stops at its first wait, because that page says "not this board. Change it
there." and never the release line.

Two things it cost a run each to learn. **Take a desk is the floor's
button**: its click is handled in `floor.js`, and on the board view
`#take-desk` does nothing, so the check opens the floor. And **with two
hosts the dialog opens on whichever is first**: the check picks the host in
`#desk-host` the way a person would before it reads anything.

### check-poll-timeout.mjs and hold-proxy.mjs — a hung poll must not freeze the page

Task 264 (2026-11-03). [`hold-proxy.mjs`](hold-proxy.mjs) stands in for a
forwarder that keeps the browser's connection open when the board behind it
dies. [`check-poll-timeout.mjs`](check-poll-timeout.mjs) serves any copy of
the repo on 8951 behind it on 8953, kills the board with the page's requests
held, starts a fresh one, and samples both views once a second:

```bash
node --experimental-websocket .claude/skills/verify-ui-change/check-poll-timeout.mjs "$PWD" /tmp/out   # the tree
# red at a commit: a copy holding that commit's src/ui (copy-repo.sh, then git show <sha>:src/ui/… into it)
```

Measured before the fix, and kept here because it looked like nothing was
wrong: **the dot stayed green and "connected" with no poll at all** for as
long as the page stayed open. `inFlight` was set by a fetch nothing would
ever end, though a fresh board had been answering for the last 30 s. The
floor's own poll, with no guard, sent its next `/api/floor` 22 s after one
was held. After the fix the dot reads `cannot reach the server: no answer
in 8 s`, the header's server time moves again once the board is back, and
the floor's worst gap is the 8 s limit.

### answering-host.mjs — a host that answers the page's questions

`seed-desk.mjs` and `seed-folders.mjs` put state on the board; neither takes
work. Anything on the page that *asks a host and waits* — the folder dialog
and the in-page list in Take a desk, the History dialog's recent list and
search, a conversation opened to read — sits for eight seconds against them
and says the host did not answer. [`answering-host.mjs`](answering-host.mjs)
long-polls the work queue for its host and answers each item the way
`host/index.js` does, as events:

```bash
node .claude/skills/verify-ui-change/seed-desk.mjs http://localhost:8905 &
node .claude/skills/verify-ui-change/answering-host.mjs http://localhost:8905 --answers /tmp/answers.json > /tmp/work.jsonl &
# a second host with no folder dialog, to see the page's own list:
node .claude/skills/verify-ui-change/answering-host.mjs http://localhost:8905 --host h2 --no-dialog &
```

- **Its stdout is what the page sent**: one JSON line per work item, payload
  included. That is how to check the remembered start directory reached the
  host (`"kind":"pick","payload":{"start":"/repo/deep/nest"}`) or that the
  switch did (`"deep":true`) — the effect, not the appearance.
- **`--answers` is re-read on every item**, so a check changes what "the
  person" does between steps by rewriting one file: `{"pick":{"mode":"chosen",
  "path":"…","delay":1500}}`, then `cancelled` (with `why`), `failed` (with
  `error`), `silent` (says nothing — the page's 8-second path).
  `browse`, `recent` and `search` take a `delay`; `browse.bound` maps a path
  to a binding on this board. **Sessions is not answered** unless
  `sessions.answer` is true: check-backdrop's rows need a Sessions that
  waits out its 8 s.
- A conversation whose id ends `-old` reads as thirty turns in two pages,
  with a tool call, a thought, a subagent label, and one turn containing
  `<b>all</b>` — which must arrive on the page as those characters.
- An offline host for the "not covered" line is a row, not a process:
  `INSERT OR REPLACE INTO hosts (host_id, name, last_seen) VALUES ('h2',
  'oldbox', datetime('now', '-2 days'))`.

Three things about waiting on a page that waits on a host, each a red that
was the check and not the page:

- **Do not wait on a state shorter than the page's poll.** The page reads the
  host's answer every 500 ms; with a 300 ms delay between `open` and
  `cancelled` it never draws "the dialog is open" at all, and a `waitFor` on
  that text times out against a page that is right. Wait on the outcome, or
  make the delay longer than the poll.
- **`waitFor` gives up at 8 s by default, and so does the page.** Checking
  the page's own "did not answer in 8 s" path needs `waitFor(expr, { timeout:
  14000 })` — an options object; a bare number is ignored.
- **A redraw must not take what was typed.** Answers arrive on the host's
  clock, and a dialog that rebuilds itself on each one empties the box under
  the person's fingers. After the answer lands, read the field's value and
  `document.activeElement` — the History dialog redraws only its list for
  this reason, and the check for it is one line.

### check-popout.mjs — a desk's chat in a window of its own (issue #19)

One command, with its whole fixture. [`run-check-popout.sh`](run-check-popout.sh)
serves any directory (the repo, or a copy holding a mutant), seeds seven
desks and the form desk on a scratch DB, launches its own Chrome with the
throttling flag, runs the check and kills all of it:

```bash
PORT=8931 CDP=9271 .claude/skills/verify-ui-change/run-check-popout.sh "$PWD"
# … PASS, 60 ✓, about five minutes
```

It refuses a PORT or CDP that anything answers on. For a page mutant,
hand it to `run-page-mutant.sh` as the check, from the copy (the header
has the line). By hand, the fixture is:

```bash
PORT=8931 DB_PATH=/tmp/pop.db ORCH_AUTH_TOKEN=k node src/server.js &
for a in bo cy d1 d2 d3 d4 d5; do
  node .claude/skills/verify-ui-change/seed-desk.mjs http://localhost:8931 --db /tmp/pop.db --agent $a > /dev/null &
done
node .claude/skills/verify-ui-change/seed-form.mjs http://localhost:8931 --host h-form > /dev/null &
# The flags below reach only a Chrome the check launches: 9271 must be free.
ORCH_CDP_PIDFILE=/tmp/shots/chrome.pids ORCH_CDP_PORT=9271 ORCH_CHROME_ARGS=--enable-features=IntensiveWakeUpThrottling:grace_period_seconds/10 \
  node --experimental-websocket .claude/skills/verify-ui-change/check-popout.mjs http://localhost:8931 /tmp/shots
```

It covers detach with the floor's draft, the floor's panel while a desk is
out, the stream reaching the popout, the bell, card, dialogs and Send in the
popout, a floor nudge's bubble and a History row landing in the popout,
every way back (each with its draft), a floor reload and then a closed
floor, hide, move (followed, draft and address with it) and leave, and the
floor plus six popouts all live at once. Four things it taught:

- **A popup is a target of its own, and only real input opens one.**
  `attach(match)` in `drive.mjs` finds a window the page opened, by URL,
  and `targets()` lists the pages open now, which is how "closed" and "no
  second window" are read. `window.open` from a dispatched click returns
  null, because the browser wants a user gesture, so detach is pressed with
  `press()`.
- **One window per desk is two facts.** The window's name makes a second
  `window.open` reuse the first window, so a count of windows cannot fail.
  Without the "already out" guard the second detach reloads the popout
  instead of bringing it forward, and a mutant doing exactly that survived
  the count. The check now puts a mark on the popout's page and reads it
  back.
- **The seven-window step is the issue's own measurement.** With the
  hub mutated out, each window opening its own stream, the step dies
  waiting for a popout's composer. That is the six-connection cap holding
  the page itself. A green run there means one connection for all seven.
- **A step that depends on the page's payload waits for the page.** The
  bulk-nudge step makes bo windowless so it queues last. The first cut
  waited on its own fetch of `/api/floor`, pressed Nudge, and the plan,
  made from the page's copy a poll behind, put bo first. It now waits for
  the room to draw "no window" on bo.
- **A hidden window's timers are the browser's.** QA's PR #41 finding:
  presence on a 2 s beat failed once a minimized popout was throttled to a
  wake-up a minute. The step minimizes the popout with `windowState()`
  (CDP `Browser.setWindowBounds`) under `ORCH_CHROME_ARGS`' 10 s grace and
  samples the floor for 150 s. It also measures the popout's own timer gaps
  and fails if none reached 20 s, because a first cut sampling 100 s saw 14 s
  at most and proved nothing. Throttling began about 65 s in.
- **The console is read, not assumed.** `page.console()` in `drive.mjs`
  returns every console warning and error and every uncaught exception
  since the page connected. The check's last step asserts there were none
  in the floor or the popouts.
- **Headless ignores a popup's size.** The window comes up at 800×533
  whatever the features asked, so the check sets 440×980 with `resize()`
  before it takes a picture.

### check-popout-session.mjs — a new session, then detach (issue #46)

```bash
PORT=8935 CDP=9275 .claude/skills/verify-ui-change/run-check-popout-session.sh "$PWD"
# … PASS · 12 of 12        (about two minutes; RUNS=<n> to change the count)
```

[`run-check-popout-session.sh`](run-check-popout-session.sh) serves any
directory, the repo or a copy, with its own scratch DB, desk and Chrome. It
refuses taken ports like the other runners and kills everything after.
The red is proved on the copy: `copy-repo.sh` from **mutate-in-a-copy**,
then `git show c20a893:src/ui/floor.js` into the copy's `src/ui/`
(2026-11-05: `FAIL · 1 of 8`, on run 7).

**Loading the popout's URL directly is not the bug's path.** The first
repro used `goto(base + '?popout=1&…')` on a desk already on its new
session, and it passed 4 of 4 on the broken page. The check now does what
the operator does: the floor's panel is open on the old session, the
session changes under it, and detach is pressed with `press()`. That
version read red on the same page. A repro that passes before the fix has
not reproduced anything yet.

The floor's panel is open on bo, a host `session` event moves the desk
onto a new id with no turns, and detach is pressed. Each run reads the
popout as it first draws and again 5 s later. Before the fix, 2 of 3 runs
showed the old session's eight turns, and they were still there 5 s later.
After it, 8 of 8 runs drew none. A popout opens its desk before its first
`/api/floor`, so its first turns fetch had no session to scope to. When
that fetch answered after the first poll had reset the panel, its rows
stayed, because the filter did not change again. The red is a race, so
**run several times**. One clean run proves nothing, and the first run
was clean on the base too.

### check-pop-foot.mjs — a wide popout's foot under the desk (issue #43)

```bash
PORT=8933 CDP=9273 .claude/skills/verify-ui-change/run-check-pop-foot.sh "$PWD"
# … PASS, 39 ✓, about half a minute
```

Two seeded desks: bo is popped out, and cy is the floor's own panel. The
check covers narrow (the foot is the composer's last part), wide (the foot
in the desk's column, controls under the desk and links under them, every
control inside the column, two rows of two, the desk still the floor's
size, nothing under the Send row but padding), a desk redraw (one desk and
one foot, still in the column), Sessions and Leave desk opening their
dialogs from the column, wide and short at 1100×640 and 1100×520 (the desk
gives way and the foot still fits), narrow again, and the floor's panel.
Pictures: `pop-foot-wide.png`, `pop-foot-short.png`, `pop-foot-narrow.png`.
Its reds were run, one per behavior. HEAD before #43 fails "the foot is in
the desk's column". A mutant with `drawPopDesk` back on
`slot.replaceChildren(svg)` fails "one desk, one foot", because the first
redraw deletes the foot. When the foot is missing, the check stops at that
assertion and does not crash on it.

Its last section is the narrow, short popout's box (the #43 follow-up),
at 500×760 and 440×640:
- six lines grow it;
- 26 lines take the transcript to 60px and then the desk, no further than
  half, with the send row on the panel;
- emptied, the box and the desk go back to where they were;
- a drag takes the box to its room;
- the dragged height survives a reload;
- nothing redraws over 2 s of quiet.

Its reds: HEAD before the follow-up fails six (55 → 55px everywhere, as
reported). A mutant whose fitBox re-lays the desk on the box's height
alone fails only the reload, desk 158px against 151, send row 6px off.
Moving the probes from scratch into the check is what found that one.

QA's M8 (#43 review) survived at first: the wide desk sized without the
foot's height. At 1100×900 there is room either way, so nothing shows.
At 1100×520 flex shrinks the drawing's height but not its width, and the
column stands 45px wider. Two pins were added for it. At 1100×900 the
column must be the desk's width plus the slot's padding. In the short
loop the desk must keep its viewBox's proportions, with the column
within 4px of desk plus padding; at 520 tall the foot is 3px wider than
the desk. M8 now fails the short loop, with the desk drawn 230×230.

check-popout's "send row in the window" step now measures `.p-compose`,
not `.p-foot`. When wide, the foot is in the left column and no longer
stands for the send row.

### check-floor-windows.mjs — a tab per floor (task 315, 2026-11-19)

```bash
PORT=8948 CDP=9288 .claude/skills/verify-ui-change/run-check-floor-windows.sh "$PWD"   # about twenty seconds
```

On `seed-archive.mjs`'s three floors: the title and the address on the
building, after a plain click, after another tab's stored pick and a
reload, on the board view and after a reload of it, and after the floor is
archived under the tab; the ⧉, ⌘-click and middle-click each opening a new
tab on the right floor while the tab pressed in stays put; a bare address
still meaning the stored choice. Every press is real input: `press()`
takes `{ modifiers }` (CDP's mask: Alt 1, Ctrl 2, ⌘ 4, Shift 8) and
`{ button: 'middle' }` for this check, because a browser follows a link
elsewhere and opens a window only on real input. New tabs are found with
`targets()` before and after, not by a window name, since the ⧉ uses
none. Whether a new page is a tab or a window of its own is read with
`page.windowId()` (CDP's `Browser.getWindowForTarget`): a tab shares the
opener's id, a popup has its own. The app's case stands up its user-agent
token with `Object.defineProperty(navigator, 'userAgent', …)`, which works
because the page reads the agent at each use.
`mutants-floor-windows.page.json` is the list: sixteen since the Open new
floors setting (the first ten all red with the control at 23 of 23, load
91, 2026-11-19). One red on the first run was the
check's own: the all-floors chip's parent is the picker, which holds every
⧉, so "has a ⧉ beside it" reads `.closest('.fchip')`.

A plain click riding to a floor and a plain click *following the link* to
it end on the same floor; only `window.__orchMark` surviving tells them
apart. A check of anything that is now a link needs that row.

**A tab drawn before its first `/api/floor`** (costmo, 2026-11-19: in the
app the ⧉ opened all floors). The check's suite never had a meeting room
open, and his board did: the room answered the new tab's `who` with
`here`, that redraw ran on an empty payload, and render() dropped the
floor it could not find. The row fails the tab's first poll instead,
which draws on an empty payload the same way, and the mutant (the
`floorRead` guard taken out) is the list's seventeenth, red with the
control at 34 of 34. `page.beforeLoad(js)` in drive.mjs
(`Page.addScriptToEvaluateOnNewDocument`) is how a row gets code in ahead
of the page's own: here a `fetch` that fails once.

### check-autopilot.mjs — auto-nudge on the page (2026-12-02)

```
PORT=8957 CDP=9297 .claude/skills/verify-ui-change/run-check-autopilot.sh "$PWD"   # about a minute
```

Issue #71, contract board.autopilot, on seed-select.mjs's floor: the room
header's control and the list, one agent on (its bell in a ring, the board
sending the nudge, the window no longer reporting it), the interval's menu,
Everyone, a pause (forced in the database: a real one takes three unread
nudges) with its dashes, sentence and Resume, the nameplate card's switch,
the quiet line in a conversation, and a meeting room opened by its address
(`?meeting=<id>`, no popup needed) for the bar's airplane and the same list.
Since the 0.17.2 round it also holds: Everyone's mixed press turns all off
with no nudge sent, then all off turns all on (the floor and the meeting);
the meeting bar's order (Nudge all · Autopilot · clip · prompts · Send), no
visible word, its name and hover, and each state's colour read as computed
against the tokens (none = the clip's stroke, some and paused
`--caution-ink`, all `--accent`, paused's ring dashed). With SHOTS it leaves
`an-8-room-<state>-<theme>.png`, the row at 2× in every state and both
themes, which is what site-designer reviews. Its meeting rows wait on the
board, never on the box a press sets itself (R1). A change to that row also
runs **check-plate-fit** (the row's widths decide Nudge all's cut).
The runner starts the board with its look every 400 ms and an interval's
second at 20 ms. It leaves the shots the designer reviewed (dark and light)
in the fixture folder. Three things it showed that no suite could: the
header's long label over a three-desk storey's stats, a participant's bell
not taking its ring until its state changed, and the fixture's turns filed
under a session the panel was not on (the check sets the desk's session to
`s-bo` before it opens the panel).

### check-attention.mjs — what each window reports to the desktop app (2026-11-19)

```bash
PORT=8949 CDP=9289 .claude/skills/verify-ui-change/run-check-attention.sh "$PWD"   # about forty seconds
```

The app's tab pulse and badge, tray bell, Dock badge and per-window nudge
all come from `window.orchAttention` (contract `orchestratinator.attention`
on orchestratinator-desktop), which the app's main process calls with
executeJavaScript. On `seed-select.mjs`'s floor and host, it drives the
same calls: `get()` in two floor tabs, `next(v)` staying quiet with
nothing changed and answering when mail lands on another floor, a
permission prompt read as asking on its own floor and in the board's
values only elsewhere, `nudgeAll()` from a floor tab (the host's work log
says who was typed into, and the floor's bell rang) and from a meeting
room whose To chips are narrowed (all participants with mail, not the
chips'), a popout and a room taking their desks out of the floor tab's
count, and a board-view tab that reports in the app and polls nothing in
a browser. Seeded rows go into the scratch database directly (the
check takes its path), which the board reads on its next poll.
`mutants-attention.page.json` is the list (ten, all red with the control at
27 of 27, load 8-20, 2026-11-19); the decisions' own rows are in
`test:floor` ("window attention") with `mutants-attention.suite.json` in
**mutate-in-a-copy** (six, all red, control 1,529 ✓). A count that grows as rows are added (the board's
nudges) is read from another window's report, never written as a number:
the first cut hard-coded 2 and went red when the room row added gil's mail.

### check-settings.mjs — every setting behind ⚙, and the app's pane (2026-11-19)

```bash
PORT=8955 CDP=9295 .claude/skills/verify-ui-change/run-check-settings.sh "$PWD"   # about forty seconds
```

Two scratch boards, no seed: one as Docker runs it, and one on PORT+40
started with `ORCH_BOARD_SUPERVISOR=app`, as the app runs its own. It
reads the header (no auto-refresh switch, ↻ and ⚙ kept), the ⚙ dialog's
sections and paragraphs, auto-refresh turned off and on in one tab
stopping and starting the poll of another (counted by a `fetch` wrapper
put in with `beforeLoad`), `?settings=1` as a page (title, nothing of the
floor polled, its own address, Export and Restore through its own
handlers, a chosen file surviving its polls), and under the app's
user-agent token: ⚙ opening a `?settings=1` window and no dialog, the
labels-only copy with the restore warning kept, the pane's change
stopping an app window's poll, and the app's own board with no Updates
anywhere. Two lessons from writing it: an earlier tab at the same address
hides a new one from a filter of "addresses not there before", so it
counts them; and `textContent` across a `<div>` break holds a newline,
which `.` in a regex does not cross. `mutants-settings.page.json` is the
list (thirteen); the server's rows are `test:update`'s and the stored
value `test:floor`'s, with `mutants-settings.suite.json` in
**mutate-in-a-copy**.

### check-addons.mjs — add-ons on the page (0.20)

```bash
TEMPLATE_DIR=<the add-ons repo>/template PORT=9980 CDP=9381 .claude/skills/verify-ui-change/run-check-addons.sh "$PWD"   # about eight minutes, PORT to PORT+4
```

The Settings section, the public list that + opens, adding from it and from
a folder, an update, the header's icon, a view's window and its message API,
and an add-on's tool on a permission. The owner's computers are stand-in
hosts inside the check, and the list is a stand-in on PORT+2.

- **A board that might open the list gets `ORCH_ADDONS_LIST`** (a stand-in on
  127.0.0.1, or `off`). Without it the board asks the real GitHub address.
  The desktop app builds its board's and its host's environment itself, so a
  variable set on the app reaches neither unless the app passes it on.
- `BASE_TREE=<a tree from before add-ons>` also compares the header and
  Settings with that tree. A base that already has the page compares it with
  itself and proves nothing.
- **A calm window reads its row every 30 s**, a covered one every 5 s. After a
  step that leaves a view's window calm, wait 40 s for the next state, not 15.
- A view is shown at its `ready`, and its own fields are off until the `init`
  that answers it. Typing the moment the frame shows went nowhere, once in
  five runs.
- Deleting a floor whose host still has desks on it is undone by that host's
  next register. The stand-in's desks go first, as a person's would.
- `mutants-0-20-addons-page.suite.json` is the page's list, and
  `mutants-0-20-addons.suite.json` the board's and the host's, both in
  **mutate-in-a-copy**. Each page mutant runs the whole check, so use three
  lanes, 20 ports apart.
- "Check now" has lists of its own: `mutants-0-20-check-now.suite.json`
  (test:addons, by `run-mutants.mjs`) and `mutants-0-20-check-now-page.suite.json`
  (`[name, file, old, new]`; each one needs only `PARTS=check NO_SHOTS=1`,
  half a minute, in a copy). All eight were red and the control clean on
  2026-12-25.

### An add-on's view in Firefox and Safari's engine

**check-addons-shared.mjs**: an add-on whose manifest says `shared_floors: false`
while guests come and go, in the setup and on its card: 28 rows, half a minute, a
board of its own with a relay secret and a guest's signed requests.
`PORT=9960 CDP=9371 .claude/skills/verify-ui-change/run-check-addons-shared.sh "$PWD"`.
Its lists: `mutants-0-20-shared-floors*.suite.json`, and
`mutants-0-20-ask-whole*.suite.json` for a permission's words (the page one needs
`PARTS=board`, where an add-on's permission is drawn, five to nine minutes).

**"CDP … never answered after 30000ms" at load over 80** (four times on
2026-12-26) is the browser starved, not a red: the check stops there and what
follows has not run. Run that part again by itself at once, with no wait for a
quiet machine: `PARTS=<one>` of check-addons. Quote both. Stopped twice at the
same step, run HEAD beside the tree before calling it load.

check-addons drives Chrome only. `check-addon-browsers.mjs` puts one hostile
view on this tree's real `/addon` page in Chromium, WebKit and Firefox at once
(15 s, headless, nothing asked of the internet): it tries every way out, asks
for a link without a press and with a real one, then sets its own address to an
outside. Proven by taking out the page's header, the file's policy or the
sandbox: red in all three each time.

It also reads the file a view saves (`save`), off the disk, in all three:
`ONLY=saves` runs that alone, and check-addons has it as `PARTS=save` (with
the cover's row). Playwright's `page.evaluate` counts as a press in Chromium,
so a row that says "no press" is told and read through the console.
`mutants-0-20-3-save.page.json` is the list for both; "a covered view may save"
is red in check-addons only. `mutants-0-20-5-press.page.json` is one press, one
file and one link (`ONLY=saves`; `chromium` alone for all but "a link is not spent", which only
`webkit` shows: Chromium's own `window.open` uses up the press). A row of two quick
presses runs by itself: beside the others its clicks came a second apart. In
WebKit a click gives a button no focus, so a row that types focuses it first.
`read`, `store` and `can` are check-addons' `PARTS=reads` (40 s, 30 of them one
wait): a stand-in in the page for a board that is slow, away or silent, then the
board's own two routes:
`mutants-0-20-3-reads.page.json`.

Both checks at once, check-addons in two halves: `PORT=9980 CDP=9381
.claude/skills/verify-ui-change/run-check-addons-whole.sh "$PWD"`, 8 minutes at
load 7 to 35, where one piece took 13 (0.20.3). It is the whole check, and refuses to run when a part is
in neither half. No more lanes than that beside it: at load 67, with eleven,
rows of the unbroken tree went red.

What the Add box says of an add-on, and what an update to it marks "New", as
words and pictures: `add-box-shots.sh <dir> <index.json> <folder> <id>…`. For a
new line of "What it does" (`aoDoes` and `aoDoesHtml` in `src/ui/app.js` each
have it), or to look at a submission before it is listed.

A browser that is not here reads NOT RUN and exit 3, never a pass. Firefox is
fetched into a scratch folder with the command in the script's head. **Firefox
started by an agent on a Mac dies or hangs with "Could not find profile
folder"** whatever `--profile` says: it looks in
`~/Library/Application Support/Firefox`, and macOS keeps other programs out.
`CFFIXED_USER_HOME` (HOME alone is not enough) gives it a home of its own.
macOS then forbids deleting that home's `Downloads`; `chmod -N` first.

### check-buildings.mjs — buildings, and the header's icons and popouts (2026-12-02)

`run-check-buildings.sh .` (its own server, three floors, its own Chrome).
Since the header round it drives the whole right-hand side of the bar: the
building button (its name, its popout's rows, a pick), the boards icon (C)
from `window.orchBoards.set`, people (B) and phones (D) from
`window.orchSharing.set` plus `guests` (the fixture wraps
`window.orchHeader.floor` so each poll hands the header its guests), every
hand-back as a `window.open` it stubs, and ⓘ. Since 0.17.12 it also
drives Walk away in the phones popout: the switch, the mark on the icon,
the amber case (disabled, still on, the "!" and the mark apart), and the
board's value read off `/api/state`. Its shots
`walkaway-pop.png` and `walkaway-icon-amber.png` are the ones to show.
Four things it taught:
- **An id the page's SVG `<symbol>` uses is taken.** The ⓘ button was
  `#hdr-info`, the glyph's own id: `getElementById` found the symbol, the
  button measured 0×0, and a press landed on the header. A new control
  never takes a glyph's id.
- **Escape on a popout must not reach the floor.** It closed the desk
  panel behind ⓘ too; check-relayed's "Send goes dim" caught it. The
  header's handler runs in the capture phase and stops the key.
- **In a browser, "Manage in Settings" opens Settings; in the app it asks
  `?settings=sharing`.** A row waiting on `window.open` in a browser waits
  for ever: read which one the page is (`IN_APP`).
- **A narrow window**: `p.resize(520, 220)` then `p.shot(…, 'header.topbar')`
  shows whether ↻ ⚙ stay on the bar (they wrapped off it before
  `flex-wrap`). Cheap; do it for anything added to the bar.
The board's half (`guests`, two-way nudges, `readRefusal`) is in
test:service and test:floor, with `mutants-header.suite.json`.

### check-waiting.mjs — a desk waiting on a job it started (0.17.6)

`PORT=8964 CDP=9298 run-check-waiting.sh <dir>`, seed-meeting's floor, the
check posting `waiting` events as its host (h1, key k). 15 rows: the
hourglass drawn and turning, no typed line, the glass lit as a working
desk's, the plate still "· ready", the label's words, asking outranking it,
a foreground command, the sign's "running — <label>" over a derived "idle",
reduced motion still; shots light and dark. Two traps it hit:
- **`.screen`'s fill has a 0.3 s transition**: read a colour 500 ms after
  the class changes, or the reading is half way.
- **A sign that turned keeps its old card on the strip** until the next
  redraw: read the last `.sign .card`, never every `.signText`.

### check-changes.mjs and check-stuck.mjs (0.19.2)

`PORT=9211 CDP=9511 run-check-changes.sh <dir>`: the page asks for changes
only, merges them right, and reads everything again when the board restarts.
`run-check-stuck.sh <dir>`: a New session or picked conversation that did not
open leaves its line above the message box, and the Sessions and History
dialogs say when the board isn't answering. Mutants for both, and for the
guest's "+" and the Teams view: `mutants-0-19-2.page.json`.

A check that catches the page's poll by its address must take a query
(`/\/api\/floor(\?|$)/`): since 0.19.2 the page sends `?since=`.
Search for both spellings before a change to the address: a regex ended at
`$`, and `=== './api/floor'` (check-meeting-lead, red only in the release run).

**The long run, for a change to what travels**: `BUSY_S=3000 FREEZE_AT=1500
PORT=9161 CDP=9507 run-check-changes.sh <dir>` works the board for fifty
minutes, stops its Chrome for two of them as a sleep does, and compares the
page's copy with a whole read throughout (0.19.2: 2,408 times, 0 differed).
Start it before an edit to `src/ui`, which is served from disk.

### check-listwin.mjs — Needs you and Meetings, windows of their own (0.17.7)

`PORT=8991 CDP=9341 run-check-listwin.sh <dir>` starts a **mobile scratch
board of its own** (`MOBILE_SCRATCH_DIR` under the run's temp folder,
`board.sh up --port $PORT`, the hop on PORT+1), seeds mail for three agents,
and drives the page through the hop as the relayed owner. It does not touch
mobile-dev's board on 8961. 36 rows: the head's four outlined buttons and
their tones and counts, the tooltips with and without `orchKeys`, one window
a kind (a second press opens none), Teams/Types/None and the grouping kept,
columns by width, a row's bell, the right-click menu's Mark as read, a row
opening a desk's popout, the Meetings rows (faces, chips, bell), the bell
nudging without opening anything, and a meeting opened then raised, not
opened twice. In the release pages (`ALL` starts with it).

- **A real press opens a list window** (`press`, never `click`), and the
  window is a target of its own: `attach((u) => /[?&]needs=1/.test(u))`.
  `isMeeting`'s `u.includes('meeting=')` does not match `?meetings=1`.
- **A check that resumes a meeting goes through the Meetings window**
  since 0.17.7 (the Recent dialog is gone): check-meeting, check-meeting-box
  and check-sessions carry an `openMeetingsWin` helper and read a past
  row's per-person lines off its `title`.
- **A room opened from a list window is handed to its floor**
  (`floorAdopt` passed up). Without it check-meeting-box's "a window that
  never hears the floor" rows went red: End's fallback closes a room by the
  floor's handle.

**Shots for a design review**: `shot-listwin.mjs <hop> <out>` writes both
windows and the head at 420, 800, 1100 and 1900, light and dark, from
whatever the board holds. Seed it first (mobile-scratch-board's SKILL.md,
"one of every row type": a stopped agent, an ended meeting, a waiting job).

### check-reading, check-rebuilt, check-rebuilt-begun, check-rebuilt-windows (0.19.3)

Each starts its own server and Chrome: `node --experimental-websocket
check-<name>.mjs <dir> <port> <cdp port>`. In `run-release-pages.sh` as
`reading`, `rebuilt`, `rebuilt-windows`, `rebuilt-app` and `rebuilt-begun`.
- **check-reading** (1.5 min): a conversation opened to read whose computer
  goes quiet. The host is the script itself, over the host's own routes.
- **check-rebuilt** (1.5 min): the board comes back as another build, which is
  the same database with another `ORCH_BUILD_COMMIT`. When a page reloads
  itself, and what holds it.
- **check-rebuilt-begun** (6 min, `ONLY=` for a part): an answer, a refusal's
  reason or a rename begun and not sent holds the reload with the cursor
  anywhere; and a poll that fails leaves the form as it was, on the board's
  own page and through the hop. The hop's rows are the ones that go red on the
  old line.
- **check-rebuilt-windows** (3.5 min, most of it the two minutes a cursor in a
  chat box holds a window): a meeting room and a detached chat. Run it again
  with `ORCH_AS_APP=1`, the room's window as the desktop app's. The fault that
  mattered was seen only there: a browser and the app say different things as
  a window goes (`pagehide` in floor.js), so **a change to how a room's window
  closes or reloads is checked both ways**.

Mutants: `mutants-0-19-3.page.json`, `-reading`, `-begun`, `-windows` (the last with
`ORCH_AS_APP=1` in the check command).

`unread-answers.mjs` (20 s, no board): what Chrome does with answers a page
never reads, for a check that counts requests or a change to a fetch.

### check-freeze.mjs — a short outage freezes the page (0.17.6)

`PORT=8965 CDP=9299 run-check-freeze.sh <dir>` stops and starts a real
server under the page (the check writes `stop`/`start` to a control file;
the runner acts). 14 rows: nothing for 3 s, then `#freeze` over the floor
with every desk kept, clicks and keys taken, the "isn't answering" line
held back; the board back but `starting` (its host not registered), still
frozen; the host registers (the check does it, with seed-meeting's desks),
the layer lifts. **app.js's own `/api/state` poll answers while the floor's
says `starting`**: noteReach consults `floorHolding()`, or the board view's
poll lifted the freeze the floor was holding. And `floorHolding` holds after
a failed floor poll until the floor's own poll answers. Without that, the
restarted board answered `/api/state` first and the page went live over it
(0.17.6 QA round, red alone at load 12).

The fixture's stand-in host (seed-meeting.mjs) polls the board's work every
2 s, and since QA's M1 a work poll counts a host as back. So the runner
pauses the stand-in (`kill -STOP`) on `stop` and lets it go on (`kill -CONT`)
when the check writes `host`. The check then proves M1 on the page: the
host's first work poll, with no register, ends `starting` and lifts the
freeze. A new outage check whose host must stay away pauses its stand-in
the same way.

check-relayed asserts the same freeze for a relayed page (0.17.6): the page
freezes "Reconnecting to <computer>…" and shows the offline line only at
two minutes, for both the 503 `board_offline` and a board killed under the
page. There is no seam for the two minutes, so the check waits them out
(about 2.5 min more than before).

### check-empty-lists.mjs — the empty Meetings and Needs you windows (0.17.13)

`PORT=8953 CDP=9293 run-check-empty-lists.sh <dir>` (about 20 s, 9 rows, in
the release pages). A board with no meeting, no earlier meeting and nothing
waiting: each window draws the phone's empty block (`.lw-empty`: a 64 px
glyph of at least two shapes, site-designer's title and detail) and nothing
else, no section heading and no bare line. Shots in light and dark. The
history-only case ("No meetings are open." above Earlier) has no row here:
desktop-dev's in-app shots were its proof. Mutants:
`mutants-0-17-13-empty.page.json`.

**A page mutant that "hides" an inline SVG with the `hidden` attribute is
not a mutant.** `[hidden]` is an HTML rule, and an `<svg>` in the page kept
its 64 px box, so the row passed and the mutant read as a survivor
(0.17.13). Use `style="display:none"`, or remove the element.

### check-board-rename.mjs — the board view's bells and inline rename (0.18.4)

`PORT=8958 CDP=9298 run-check-board-rename.sh <dir>` (33 rows, in the
release pages), on seed-select.mjs's floor and host. It drives the board
view (not the floor), with site-designer's SPEC B and C
(`appideas-designer/projects/orchestratinator-desktop-teams/SPEC.md`):
- a bell per agent and per floor, shown only while the board's `needs[]`
  has a nudge row;
- a press nudges through `/api/floor/nudge`, and a quiet bell sends nothing;
- the pencil on hover;
- an old host's refusal (`old_host`) and a `taken` refusal said in the
  sub-line, with the field kept;
- Esc, ✓ and ✕;
- "Renaming…" until the host's `renamed` event, which the check posts itself
  (seed-select's host prints the `rename` work item and answers nothing);
- the persona as the name-and-look button.

Rule 0 (nothing that comes or goes moves the layout) is read as every box
in the card, before and after, to the pixel. Two things a row must allow
for, both found by the first runs:
- **A state chip changes its words with the same mail that moves a bell**
  ("waiting — 4 unread messages" to "idle"). So a chip is compared by where
  it starts, and a box after it on its line by its distance from the chip's
  end.
- **The rows' words come from `/api/state` and the bell from `/api/floor`,
  two polls.** So a reading waits until both have drawn the change. Read too
  early, the control went red once in four.

A save shows the old id until the board answers, so the ✕ row asks the
board two seconds later: the "✕ saves" mutant survived without that.
**The field is an overlay** (site-designer's amended C2, after
desktop-dev's walk184 found a field the old id's width, 13 px for "cy",
clipping what was typed): from the id's left edge to 8 px short of the
row's bell, at least 160 px, the line's whole height, ✓ and ✕ inside it.
`overOf` reads it: its width against `max(160, bell − 8 − id)`, a long id
not clipped, and every word under it covered at its top, middle and
bottom (the first cut was the id's height, and a taller chip showed above
and below it in the shot). Rule 0 now holds the id and its slots too.
**A page loaded on old ids follows them** (walk184's LOW): a second page
opened on `?popout=1&channel=alpha&agent=ann` and `?floor=beta` after
their renames must read anna and lab. Shots `br-4-field*.png` are the
field open, dark and light.

Mutants: `mutants-0-18-4-board.page.json` (20). The first run of this
check found a real fault: Chrome fires `focusout` on a focused field that
a redraw removes, so typing after a refusal lost the field's focus
(`ui.idRedrawing` in `renderChannels`).

### check-bulk-session.mjs — Select desks' New session and Model… (0.17.15)

`PORT=9141 CDP=9481 run-check-bulk-session.sh <dir>` (30 rows, in the
release pages). seed-select.mjs's floor and host, `alpha`: ann and bo with
windows, cy and gil without, di held by an editor, ed with no host.
- the toolbar is three fixed rows (Nudge, Mark read, Hide; Meeting room,
  New session, Model…; the line), every chip inside the band and none
  overlapping, at 600, 1100 and 1900 wide with every desk checked;
- New session's count before the press (no confirmation, his ruling); the
  press closes the selection, the host is handed a reopen of nothing
  (`session_id: null`) for each desk it can start, nothing for di and ed,
  and the room's line names them;
- Model… opens on "—" where the desks differ, Apply disabled until a
  select changes; Apply sends `/model` then `/effort` to each checked desk
  and closes the dialog and the selection.
- after New session, the desks on a new conversation draw no thought
  bubble and the skipped one keeps its line;
- a second Model… on the same desks opens on what they share now (the
  seed's host answers `/model` and `/effort` with a `model` event), and
  Apply sends only what changed;
- mutants: `mutants-0-17-15-bulk.page.json` against this check, all but
  "the band is one row high again", which is check-select's (SEL_BAND);
  "New session sends the desks it cannot start too" survives by design
  (the board refuses the same desks).

**check-select.mjs reads the band's height** (`SEL_BAND`, 79 since this
round's three rows; it was 52). A change to the toolbar's rows changes that
constant in both files.

### check-refused-send.mjs — a room message no desk got (0.20.7, OR-240)

`PORT=8967 CDP=9347 run-check-refused-send.sh <dir>` (about 25 s, 6 rows;
`SHOT=<file.png>` keeps a picture, `ORCH_COLOR_SCHEME=light` for the light
theme). A room on `seed-desk.mjs`'s desk with a delivered message and three
answers, then the host taken offline (the runner hands the check the seed's
pid and the database: the heartbeat is ended and `hosts.last_seen` set
old), so the next send is refused before it goes. It was drawn at the top
of the room (item 0 of 5, in 0.20.6 too): a blocked entry has no place of
its own in `meetingItems`. Now it is the last item, and a turn that arrives
later is under it. The placing itself, with a desk it reached, is rows in
`test:floor` (`pg.meetingItems`). It also reads the contrast of a room's
"delivered" and "waiting" words and of a dialog's refusal, in both themes
(OR-243). Mutants: `mutants-or-205-refused-send.page.json`.

### check-notice-rides.mjs — a room's notice in front of a message (0.20.7, OR-222)

`PORT=8937 CDP=9287 run-check-notice-rides.sh <dir>` (about 20 s, 16
rows). seed-desk.mjs's desk, its host marked as saying `before`. The check
is the host: it takes the chat work and files each block as a real host's
reader does (a block that is wholly one tag is a context line, the rest the
person's turn), so a board that joined the notice to the words is seen as a
real host would show it. In the room's window the first message carries
"You are now in a meeting room …"; in the desk's own panel, after End
meeting, the next carries the way back. Each time: the pending row finds
its turn, the message is drawn once as the words typed, the notice is
nowhere on the page, and no row a phone is served holds it
(site-designer's rule, board message 21996). Mutants:
`mutants-or-222-notice-rides.page.json`.

### check-meeting-lead.mjs — a meeting's lead, and the sticky floor head (0.17.14)

`PORT=9061 CDP=9401 run-check-meeting-lead.sh <dir>` (about a minute, 41
rows, in the release pages). seed-meeting.mjs's floor and host, a room of
Bo, Cy and Dee, with popups allowed:
- the room head's lead select ("No lead", then "⚑ Lead: Cy"), Cy's card,
  its To chip, and the board saying Cy leads;
- Bo's question (a host's AskUserQuestion) never stands in the room. The
  room says it went to Cy, Bo's host was handed the deny, and Cy's host
  the question (read off `work.jsonl`);
- the lead changed from elsewhere (as a phone does), and the window
  follows;
- No lead;
- the floor's nameplate flag (before the name, inside the meeting's box,
  moving with the lead, gone with none), and the Meetings window's "Cy
  leads" (`?meetings=1`);
- the board's lead notices filed as `meeting-lead` context turns and drawn
  nowhere in the room's transcript;
- the floor head (Needs you … Meetings) sticking under the top bar while
  the floor chips scroll away.

Two fixture facts it needed, both in seed-meeting.mjs now:
- **The seed's host echoes every chat it is handed as the desk's reply**
  (`ECHO:` and the text). So on a seeded floor a board notice to an agent
  shows up in the desk's bubble with its tags. site-designer read that as
  the product leaking `<meeting-lead>` into bubbles. It was the seed: on a
  real desk the notice is a user record, filed as a context line, and
  bubbles carry assistant turns only (desktop-dev's real-desk shots). The
  seed now files any wholly tagged one-line text as a `context` turn
  labeled by its tag, as `readTranscript` does. **Before reporting a page
  fault seen only on a seeded floor, read what the seed files for it.**
- **`silent: ["meeting-lead"]`** in the control file files nothing for
  that tag. The page mutant "the floor's rooms are not redrawn on a change
  of lead" survived while every notice changed a desk's last turn, which
  redrew the rooms anyway. The check sets it around the change it is
  measuring.

**Since the floor's head sticks, a press after a scroll can land on the
head.** `press()` reads the control's box and presses there, without
scrolling. A control the page has scrolled up past the head is covered,
and the press goes to the head. check-plate-fit went red on this at the
round's end ("no window matching meeting="). It now calls
`scrollIntoView({ block: 'center' })` on the button first. A new check
that presses a control on the floor after scrolling does the same, and
reads `document.elementFromPoint` at the control's centre when a press
"does nothing".

**The QA round's rows (L3, L4, J5; 41 rows in all since).** Three
lessons, each of which once let a row pass on the old code:
- **A room window behind the Meetings window draws nothing.** The check
  opens `?meetings=1` after the room, so the room is a hidden page and
  its rows read whatever was last drawn. Call `m.front()` before the
  lead rows and `floor.front()` before the sticky-head rows, with a
  `document.visibilityState` fixture row each.
- **The page's own tick() after the POST heals a wrong value within one
  sample.** The "two quick choices" row (only the newest choice's answer
  counts, `m.leadSeq`) replays Bo's answer 1.5 s late, holds `/api/floor`
  1.2 s so no poll rescues it, and samples until 600 ms after the late
  answer lands (`window.__boAt`). Shorter, the mutant survived.
- **Run a new row against the commit named in the finding**, from a
  `git archive` copy. costmo commits mid-round, so "HEAD" was already
  the fix and read green.

Mutants: `mutants-0-17-14-qa.page.json` (3: L3, J5, L4) beside the
first list; the board's half is `mutants-0-17-14-qa.suite.json` in
mutate-in-a-copy (M1, M1b, K4).

Mutants: `mutants-0-17-14-lead.page.json` (12, all red). One was taken out
as equivalent: dropping the sticky head's `z-index` changes nothing,
because nothing positioned scrolls under it. The reason is beside the rule
in styles.css.

### check-team.mjs — New team, the wizard (0.17.11)

`PORT=8949 CDP=9289 run-check-team.sh <dir>` (about 90 s: it waits out
the 30 s browser grace once). 48 rows at patch H. A server on a database
with no floors, so the wizard opens by itself in its first-run words, and a
stand-in host **the check registers only after Step 2 is open**. That order
is the whole point of the first rows. On a fresh desktop install the board
answers about 5 s before its host registers. The first cut registered the
host before opening the page and passed while costmo's first walk sat on
"No computer is connected" for good. Rows, in order:
- Skip for now: the empty board offers Start a team and take a desk.
- Step 2 with no host: "Getting ready…", nothing amber.
- After the grace: "Waiting for a computer…", the install line and link.
- The host registers: Start turns on by itself.
- The + at the end of #floor-pick: one floor shows its chip lit then the +,
  hover tints the circle, and the + opens the wizard as New team.
- A host that refuses every agent: the wizard stays with site-designer's
  by-cause words, and the floor it made is taken back. The check waits for
  the floor's chip before refusing, or the row cannot see the chip go.
- Start again, the agents bound: the page lands on the team's floor.
- Light theme: the title and rows why-lines.
- 0.17.13: **closed mid-start** (Start, then Escape until the wizard is
  gone, while a host refuses every agent): the floor is still taken back
  (`mutants-0-17-13-team.page.json`). And a title already on the board: the
  Folders line names the `-2` folder the host will make
  (`mutants-0-17-13-folders.page.json`). **Escape steps the wizard back one
  step and closes it only from Start** (team.js, the `cancel` handler), so a
  walk that presses it once and sees step 1 is the design, not a fault.
- **The desktop app**, run as the app: `page.beforeLoad(Object.defineProperty(
  navigator, 'userAgent', … + ' Electron/45.2.3 OrchestratinatorDesktop/9.8.7'))`,
  then `page.goto`. Each `window.orchHost.set({kind, host_id, older})` state
  is said with its one action. A host the app says failed outranks the
  board still listing it, and another computer's does not. A host that goes
  away after Step 2 had one is noticed with no app state at all.

**To make a listed host not live, register it with a wrong protocol**
(`protocol: 999`): that sets `live.refused`, and a good registration
clears it. `/api/host/unregister` does not do it: `live` is "not refused,
and seen within HOST_STALE_SECONDS", so an unregistered host reads live
for 90 s. That is also the real fault desktop-dev's walk of patch G found:
a killed host stays listed, so the app's word has to outrank the list.

A first-run screen is checked in first-run order, by pressing the page's
own controls. The other half of "never stuck" is a state that comes back
after success: give such a screen a row where what it found goes away.

Since 0.20.0 it also holds each desk's drawn face against the one its wizard row
had (`mutants-0-20-0-face.page.json`).
Mutants: `mutants-team.page.json` (15, run against this check) and
`mutants-team-guest.page.json` (the guest's +, run against
`run-check-guest.sh`). Two page batches at once each need their own
`--dest`. Without one they share `orch-page-copy`, and the second fails on
`ln: node_modules: File exists`.

### check-teams.mjs — the Teams view (0.18.4)

`PORT=8984 CDP=9384 run-check-teams.sh <dir> [shots-dir]` (about a minute
and a half). A mobile scratch board (its own web-team and docs-team, a
standing meeting, backend asking) plus `seed-teams.mjs`, which **takes real
folders** onto five more floors: a desk that only connected over MCP is not
live, so the page does not draw it (#20), and a Teams card of MCP-only
desks is empty. carol is made to ask a permission, and five agents get mail
so the bells and the three Nudge alls have something due. Every page POST
is recorded through a `fetch` wrapper (`window.__posts`), so a row reads the
body the page sent, not only the board's answer. Rows: the switch and the
address; the column count and every card's height against the layout's own
estimate at 800, 1440 and 2560, light and dark; a fold moves no other card
(rects); Enter/Space; a drag (the lift, the dashed gap of the card's height,
the origin closing at once, the landing, the save), Escape and a drop
outside; Alt+arrows with the focus kept; a reload and a trip through the
floor keep places and folds; a desk's bell `{channel, agent}`, a blocked
bell sends nothing and says why, the "!" on the asking desk alone; the
team's `{channel}`, the meeting's `{id}` and the page's `{keys}` Nudge all,
each with Rule 0 rects before and after; the grip; the two +s; a meeting
box opens `?meeting=1`; a desk opens the floor with its panel; a resize
from three columns to two re-deals row-wise and keeps the folds.

Two things the first runs taught. **A folded card draws no desks**: a press
on a desk inside one landed on the header bar (its rect was 0×0), and two
rows read red as product faults until the press's target was printed. The
desk rows open every card first and fold them back before the resize.
**Chrome draws a 1.5 px border as 1 px at a device pixel ratio of 1**, and
the computed style says 1px; the row takes either.

Two mutants were taken out of the page list as equivalent, by reading the
code: a fold drawn with no save of its own (`draw()` saves any layout that
differs from the stored one, so the save happens anyway), and Alt+arrow
without its explicit focus call (`drawColumns` puts focus back on the
element that had it). Both survived the first batch; the three that
replaced them are red.

What site-designer's review and desktop-dev's walk added (72 rows):
- **A team's counts are one run after its name** ("1 need you · 2 due",
  D2), held by where the run starts; the header's other boxes keep their
  rects exactly as the Nudge all goes.
- **A meeting box is named**: "<Lead>'s meeting" with a lead, else "In a
  meeting: A, B and N more", Needs you's own words (`peopleSaid`, shared
  through the floorTeams bridge). The row sets and clears a lead through the
  hop's `/meeting/lead`.
- **A refused layout save is put back and not sent again**: the refusal is
  played at the page's own fetch (a page sends nothing the board refuses).
  The first cut put back only what was stored, so every draw saved the
  refused layout again.
- **A desk opened from Teams leaves no other desk with the floor's focus
  ring** (walk184 t5). The row focuses a floor desk and calls
  `floorTeams.openDesk` itself: through a press on a Teams tile it passed
  with the fix taken out, because the press takes focus on its own. How the
  walk's focus stayed on the floor is not known.
- **The fold pair is two viewport shots** (`teams-1440-before-fold.png`,
  `teams-1440-folded.png`). A full-page capture widens the page for a
  moment, and 1440 is one step from four columns (1460 is four), so a full
  shot there re-deals by his rule. That once read as the fold re-dealing,
  and the fold rows went red until the shot was a viewport one.

Mutants: `mutants-0-18-4-teams.page.json` (run against this check) and
`../mutate-in-a-copy/mutants-0-18-4-teams.suite.json` (the pure section and
the route, in test:floor, test:service and test:autopilot).

### Raw DevTools from a check

`drive.mjs` exposes `cmd(method, params)` on a page (0.17.6), for what has
no helper: `p.cmd('Emulation.setEmulatedMedia', { features: [{ name:
'prefers-reduced-motion', value: 'reduce' }] })`.

## Ask the page's own function first: page-fn.mjs (0.20.7)

What would the room draw for these rows? A second, no browser, and the page's
own code: `page-fn.mjs` cuts every "what the page decides" section out of
`src/ui/floor.js` and runs an expression against it.

```bash
. scripts/node-floor.sh
P=.claude/skills/verify-ui-change/page-fn.mjs
node $P --list                                         # the sections and their functions
node $P 'meetSquash("a\n\n  b")'
node $P --with /tmp/ask.mjs                            # export default (page) => page.meetingItems(…)
git show v0.20.6:src/ui/floor.js > /tmp/old.js; node $P '<the same>' /tmp/old.js
```

It settles a "read, not run" finding on a card, and the shape of a fix. It says
nothing of the screen: that is still a page check.

## Driving the page

**Use `drive.mjs`, in this directory.** Headless Chrome over CDP, no
dependencies — it launches the browser if one is not already up, and a whole
check is about ten lines:

```js
// check.mjs — run with: node --experimental-websocket check.mjs
import { open } from '<repo>/.claude/skills/verify-ui-change/drive.mjs';

const page = await open({ base: 'http://localhost:8905', view: 'floor', floor: '' });
console.log(await page.probe('probe.js'));            // a file of browser code
await page.click('#floor-away .min-pill[data-channel="beta"]');   // a put-away floor's pill restores it
await page.waitFor(`document.querySelectorAll('#floor-rooms .room').length === 2`);
console.log(await page.probe('probe.js'));
await page.shot('out.png', '#floor-pick');            // a PNG of one element
await page.close();
```

`page.beforeLoad(js)` runs `js` in every document the page loads after it,
ahead of the page's own scripts (`Page.addScriptToEvaluateOnNewDocument`).
It is how a row fails the first poll (check-floor-windows), or stands up
the desktop app's user-agent token before load (check-attention); call it,
then `page.goto()`.

It exists because the same thirty lines were written from scratch six times in
one session. Four things are built into it, and they are the four that have
cost rounds here — worth knowing even if you hand-roll something else:

- **`exceptionDetails` is surfaced, as a throw.** A handler that threw otherwise
  reads exactly like a handler that ran and did nothing, and "the click did
  nothing" is a much more interesting-looking bug than the real one.
- **The localStorage dance.** Which view loads is `localStorage` — but it cannot
  be set from `about:blank`, which has no origin and answers `SecurityError:
  Access is denied for this document`. `open()` navigates to get an origin,
  writes, and navigates again. The inverse — a first visit, where a key must be
  *absent* — is not a parameter: `open({ view: null })`, then
  `evalJs("localStorage.clear()")` and `goto(base)` again. The headless Chrome
  is reused across checks, so without the clear a "fresh" run inherits whatever
  the last check stored.
- **`waitFor(expr)` rather than sleeps.** A fixed sleep is either slower than it
  needs to be or shorter — and the short one is indistinguishable from a broken
  feature. Wait on the thing you expect to become true.
- **`click()` dispatches a bubbling `MouseEvent`.** Floor pills are delegated and
  read the event target; a bare `.click()` on some of them does nothing.

Beyond those four, a check has these (issues #13 and #19, and the 0.12.8
round for the last two):

- **`page.windowBounds()`** is the page's window as the browser has it
  (`left`, `top`, `width`, `height`, `windowState`), and
  `windowBounds({ … })` places it first. Use it when a page moves or
  raises another window: what the page's own `screenX` says is the page's
  word.
- **`page.scheme('light' | 'dark' | null)`** sets the colour scheme the
  page is told. A headless Chrome takes the machine's, so one of the two
  palettes is otherwise never looked at.
- **`page.hover(to, { held })`** moves the pointer onto a selector or a
  point with no button down: real input, so `:hover` is a person's. Use it
  for a control whose press does something else to read. "In a meeting"
  raises a window, so PR #56 Info 4's row hovers it to read the storey's
  carpet. `press()` is for a click.

Three patterns from PR #56, each in check-meeting-box.mjs, for a row that
has to see something happen at a particular moment:

- **Hold the floor's poll to prove what redrew** (`holdPolls`). Wrap
  `window.fetch` so `/api/floor` waits until let go, then is made for
  real: a pass-through, not a stub, so nothing this check awaits deadlocks
  (see "A driver that produces nothing at all" below). Let a poll already on its way land
  first. Then whatever changed on the page was drawn by something else.
  Bound the wait below the next timer that redraws on its own. End's
  "Ending…" timer at 6 s took the box away in an 8 s wait and let a
  mutant through.
- **Act inside a gap from the message that opens it**, not on a timer. A
  check's own `BroadcastChannel('orch.popouts')` in the floor tab hears
  what the floor hears, after the floor's handler, because the floor's
  channel was made first. A `setTimeout(…, 30)` there fired 400 ms late,
  after the gap had closed. Act on *every* message of the gap, not the
  first: one desk still out kept the box standing.
- **Find what closed a window by tracing into localStorage.** A floor tab
  and its popups share an origin, so a popup can log into `localStorage`
  (its `window.close` wrapped with a stack, its `pagehide`, the messages
  it hears) and the floor reads the log after the popup is gone. In the
  floor, wrap `BroadcastChannel.prototype.postMessage` and `setTimeout`
  with the time each was armed. That is how a 1.5 s close timer armed by
  one room's End was found closing the next room. **`evalJs` on a closed
  popup does not fail, it waits 30 s.** Read anything you need from a
  window (its `location.href`) before the step that may close it, and
  never loop `evalJs` over a window that may be gone: sixteen such calls
  held a run for eight minutes.

- **`attach(match)` and `targets()`**, exported beside `open()`. A popup a
  page opens is a CDP target of its own: `attach` waits for one whose URL
  matches and drives it like any page, and `targets()` lists the pages open
  now, which is how "it closed" and "no second window" are read. Only real
  input opens a popup (`press()`); `window.open` from a dispatched click is
  blocked and returns null.
- **`page.console()`** returns every console warning and error and every
  uncaught exception since the page connected (`{ clear: true }` empties
  it). A requirement like "no console warnings or errors" can only be
  answered from here, not from the DOM.
- **`page.windowState('minimized' | 'normal')`** minimizes the page's own
  window, which makes it `hidden`, and its timers subject to throttling.
- **`ORCH_CHROME_ARGS`** adds flags to a Chrome that `browser()` launches.
  A Chrome already on the port keeps the flags it was started with, so kill
  it first.
- **`press(from, to, { held })`, `key(name, { shift, text })` and
  `type(text)`** are real input: a drag with a reading taken mid-gesture,
  Shift+Enter that really types its newline, and text that arrives with
  one `input` event (see check-chatbox below).

Put injected browser code in its own file and pass its path to `probe()`. Nested
backticks inside a heredoc inside a shell command will break it in ways that look
like a page bug. Return state as a `JSON.stringify` blob so one call answers the
whole question.

### Where to click

| Target | Selector |
|---|---|
| board unread pill | `[data-act="unread"][data-agent="…"]` |
| board task pills | `[data-act="tasks"][data-kind="assigned"\|"claimed"]` |
| floor pills | `.desk[data-agent="…"] .pill[data-act="unread"]`, `.pill[data-act="tasks"][data-kind="assigned"\|"claimed"]` — the unread pill has no `data-kind` (a wait on one timed out, #23) |
| floor — open the chat panel | `.desk[data-agent="…"] .deskHit` |
| floor — whose panel is open | `#floor-panel` `dataset.channel`/`dataset.agent` — wait on this, not on visibility |
| floor — the panel's link strip | `#floor-panel [data-act="openhere"\|"handback"\|"attach"\|"claude"]` |
| floor — details popover | `.faceHit` (the sign), `.plateHit` (the nameplate) |
| in-dialog actions | `#dlg [data-do="…"]`, Nudge is `#dlg .nudge` |
| dialog error | `#dlg .dlg-err:not([hidden])` |
| a message on its way | `#p-turns .t-pending` (`.t-body`, `.t-when`) |
| Take a desk | `#take-desk`; then `#dlg .desk-pick [data-do="desk-pick"]` (host has a dialog) or `#dlg .dir-row[data-go]` / `.crumb[data-go]` (the page's list); recent rows `#dlg .dlg-recent .recent-row[data-go="…"]`; the name `#dlg #desk-name`; `#dlg [data-do="desk-take"]` |
| History | `#history`; `#dlg #hist-query` (type, then dispatch a `keydown` with `key: 'Enter'`), `#dlg #hist-deep`, rows `#dlg .hist-row`, the coverage line `#dlg .hist-cover` |
| a conversation open to read | `#floor-panel` `dataset.reading` (the session id — wait on this), `.p-reading-state`, `[data-act="read-back"]`; `#p-text` must be absent |
| a desk's Sessions rows | `#floor-panel [data-act="sessions"]`, then `#dlg .sess-row` (`.sess-title`, `.sess-meta`, `.sess-detail`) |
| a meeting's box on the floor | `svg.room .meetBox[data-meeting="<room id>"]`: `.meetFrame` (the edge), `.meetLabel` ("In a meeting", `data-act="meet-raise"`), `.meetEnd` (`data-act="meet-end"`, `aria-disabled`). Read a placard's words from `.meetTabText`'s own text nodes: its `<title>` is a sibling in the same group |
| Take a desk's floor and button | `#dlg #desk-channel` (its `value`), `#dlg [data-do="desk-take"]` (its words: Take desk / Move to <floor> / Bring onto the floor); wait for `#dlg [data-do="desk-pick"]` enabled before choosing a folder |

Floor pills need `dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}))` — the
handler is delegated and reads the event target. **Say `cancelable: true`.**
A MouseEvent is not cancelable unless it is told so, a person's click
always is, and on an event that is not, `preventDefault()` does nothing.
Since the floor chips became links (task 315) that is the difference
between riding to a floor and following the link: check-select's dispatched
click on a chip reloaded the page and lost the room's selection, while the
page was right and a real press was green. `page.click()` says it now.

`app.js` is a classic script, so its top-level functions are already on `window`;
`floor.js` is an IIFE and exposes only what it explicitly assigns. That is the
whole cross-script contract, and it runs in both directions —
`floor.js` calls `window.taskDialog` / `window.backlogDialog`, `app.js` calls
`window.floorNudged`. Adding a new crossing means assigning it in the IIFE and
calling it with `?.` so the other surface loading alone is not a crash.

## Prove the effect, not just the appearance

A dialog closing is not evidence a message was sent. For anything that queues
work, read `host_outbox` afterwards and confirm the row — kind, payload, and
that a *refused* attempt left nothing behind.

## When it hangs instead of failing

**A driver that produces nothing at all is almost always your own injected
code, not the browser.** `evalJs` sends `awaitPromise: true`, so
`Runtime.evaluate` does not answer until the expression's promise settles —
injected code whose promise never settles hangs the run for ever, with no
error, no output and no `exceptionDetails`.

The measured case (2026-09-04): a shot script stubbed `window.fetch` to freeze
the page's polling while it measured element rects, and the overlay injected
straight afterwards opened with `await fetch('./styles.css')`. Self-inflicted
deadlock. **If you stub `fetch` or XHR to freeze a page, nothing injected after
it may use them** — read the CSSOM instead, or capture the real `fetch` first.

`cmd()` now carries a 30s deadline (`ORCH_CDP_TIMEOUT_MS`) and throws saying so,
so this costs seconds rather than the hour it cost once. Worth knowing anyway,
because the shape invites expensive theories: that hour went on stale Chrome
processes, a CDP origin flag, and Node's WebSocket — all wrong, all disproved
afterwards by testing the socket on its own. **Suspect the page-side promise
first.**

## A tab behind another is hidden, and its timers are not the page's

Found on PR #72's release run (2026-11-30). A check that opens a second
page (`open()` twice in one Chrome) leaves the first one `hidden`:
`document.visibilityState` reads `hidden` and `document.hidden` is true for
the page opened first, for the rest of the check. Three things follow, and
all read as product faults:

- **app.js polls nothing in a hidden tab** (`tick()` returns on
  `document.hidden`), so `/api/state` is never asked there. Only the floor's
  own poll runs (`/api/floor`; until 0.20.0 also `/api/activity`).
- **Chrome throttles a hidden tab's timers**, and under load it can hold them
  for tens of seconds. check-relayed's task-397 rows counted polls on such a
  tab: 4 of 6 alone runs passed, with reds like "0 polls in 10 s" and a page
  that did not see its board come back. With the page in front, 5 of 5.

- **A real mouse press on it is never answered** since Chrome 159.0.8154.107
  (2026-12-15): `press` stops on "Input.dispatchMouseEvent never answered
  after 30000ms". The build before answered. check-meeting-shared was red on
  it twice at the 0.19.4 gate, and 27 of 27 with the page in front.

So a row that counts polls, or waits on something only a timer brings, puts
its page in front first: `await p.front()` (drive.mjs, CDP
`Page.bringToFront`), then asserts `document.visibilityState === 'visible'`
as a fixture row, as check-relayed.mjs does before its 397 section. To find
out whether a red is this, print `document.visibilityState` for each page
at the failing step before reading any product code.

## Two fixture traps specific to this board

Both cost a re-seed before they were understood, and both look like the feature
is broken rather than the fixture:

- **Deleting a `personas` row does not remove a desk.** `buildFloor` calls
  `ensurePersona()` for every `agents` row it reads, so the seat is recreated on
  the very next poll. To take a desk off the floor set `agents.retired_at` —
  that is the product's own mechanism and the only one that holds.
- **`working` is the host's state, not a reading of the turns.** `isWorking()`
  is `hosted_desks.state === 'working' || lastTurn.role === 'tool'`, and a
  `UserPromptSubmit` ingest sets that state — so a desk stays `working` until a
  `Stop` arrives, whatever its turns say. Seed the `Stop` when you want a desk
  merely `here`, or every hosted desk in your fixture animates its thought trail.

## The list windows, populated (0.17.7)

`shoot-listwin.mjs` shoots the Needs you window at 1900 and 1100 wide,
light and dark, in each grouping, the Meetings window at 440, and the
floor's head, printing each grouping's sections, columns and rows beside
its shot. It reads a board that **mobile-scratch-board**'s `populate.sh`
has filled. That pair is what site-designer's "Needs you at 1900 with 5+
sections" was answered with.

**A row that proves an order of calls stubs both ends and records them.**
check-listwin's "a press opens the window before anything is awaited"
replaces `window.open` and `navigator.locks.query` for one dispatched
press, records the order, and puts both back in `finally`. Mind what the
stub leaves: the page keeps the fake window as the list's handle, so mark
it `closed` after. A stubbed Resume of a running meeting marked its room
open in that browser, and the next real press only raised. Those rows run
last for that reason.

## A mock-up before a design decision

When costmo wants to see options before deciding (the 0.17.2 room icon: a
bell, a rocket, an airplane, with and without a ring), one HTML page on the
real stylesheet beats building each variant in the page. Every variant in
every state, light and dark side by side, in the real controls' markup, so
the sheet shows exactly what each would look like:

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu \
  --hide-scrollbars --force-device-scale-factor=2 --window-size=1180,700 \
  --user-data-dir="$TMPDIR/mock-chrome" --screenshot="$TMPDIR/mock.png" file://$PWD/<page>.html
```

`mockups/autopilot-room-icons.html` is the one he chose from: link
`src/ui/styles.css`, put the dark theme's tokens on a `.dark` section by
hand (copy them from the stylesheet's `prefers-color-scheme: dark` block),
and reuse the page's own classes (`btn`, `attachbtn`, `p-actions`). It took
minutes, nothing touched the tree, and he picked in one look. It is never a
window on his screen: post the PNG's path (and read it yourself first).

**Who makes it: site-designer, not the developer** (costmo, 2026-12-02,
the header round, on a sheet coordinator rendered: "We have a designer to
design things. Is this from the designer?", then "You need to be funneling
design decisions through the design agent"). A developer lists what each
piece must show and its states; site-designer draws the sheet (hers live in
`appideas-designer/projects/<name>/review/`) and puts the pick to him.
`mockups/header-row2.*` here is that superseded first sheet, kept only as
the list of what the header had to show; the header was built from her
`orchestratinator-header/review/header-final-*`.

## A row red once in twenty: read it before rerunning it (0.20.2)

QA's release pages turned check-meeting-box red once; six alternating runs
on two versions were then all green and settled nothing. What settled it,
in this order:

1. **The picture and the database the stopped run left**, before its words.
   Every `run-check-*.sh` prints its fixture folder: `shots/STOPPED.png`,
   `r.db` (copy it with its `-wal` and read the copy), `server.log`.
   check-addons' `until` says "page threw: …" for an expression that threw
   and "not in N s" for one whose time ran out. The other checks with
   this helper say "not in N s" for both. An expression that reads
   a node the page makes a moment later needs `?.`, and ends in `=== false`:
   `!document.querySelector(…)?.classList.contains(…)` is true with no node.
2. **The mechanism from the code**, then a row that forces the timing. The
   fault was a read of the floor landing in the moment after a press. The
   row wraps `window.fetch` in the page and presses from inside it as the
   read is sent, and slows the other window's save (`fetch` wrapped there,
   0.7 s) so that read is surely the older one. Red on every sample without
   the fix; see "Bring back, pressed as a poll of the floor is on its way"
   in check-meeting-box.mjs.
3. **Sample from the check, never from a timer in the page**: a tab behind
   another runs its timers once a second, and a 50 ms sampler there gave
   three readings in 3.5 s.
4. Beside the forced row, the rows that must not change (the same press
   with no read on its way, the act undone at once, the other path to the
   same state), so the fix is shown to move one thing.
5. **A wait after `location.reload()` can be answered by the page being
   left** (check-ask, OR-35): its desks are still there, the wait passes, and
   the press lands on the new page before any desk is drawn, "no element
   for …". Mark the old page and wait for one without the mark:
   `window.__left = true; location.reload()`, then `!window.__left && …`.

A row's check may be in a long part (S1's row is in check-addons' `board`,
four minutes in): `STOP_AT_RED=1 PARTS=board NO_SHOTS=1` ends at it. And in
a QA round a page check is the page slot's: ask before the first run.

## After editing a check, `node --check` it

A check is JavaScript building JavaScript: a template literal nested inside
the expression handed to `p.evalJs` is a SyntaxError that ends the check
before its first row ("THE CHECK DID NOT FINISH", exit 3). In the 0.17.2
round one landed in a commit that way, because costmo committed while the
run that would have shown it was going. `node --check <file>` takes a
second; build inner strings with `+` inside an evalJs template.

## Shooting a documentation image

The labelled floor picture in [`docs/floor-nomenclature.png`](../../../docs/floor-nomenclature.png)
— the one the team playbook uses — is regenerated by three files here, not by
hand:

```bash
export ORCH_SHOT_DB=./data/nomen-$$.db   # a new file each time: the seed counts on an empty board
PORT=8907 DB_PATH=$ORCH_SHOT_DB ORCH_AUTH_TOKEN=k node src/server.js &
for i in $(seq 1 40); do curl -sf localhost:8907/health >/dev/null && break; sleep 0.25; done
node .claude/skills/verify-ui-change/nomenclature-seed.mjs &   # keeps a heartbeat; leave it up
node --experimental-websocket .claude/skills/verify-ui-change/nomenclature-shot.mjs
```

`nomenclature-seed.mjs` builds a four-desk room showing all four desk states at
once; `nomenclature-overlay.js` measures every labelled part off its own real
element and draws the numbers and legend; `nomenclature-shot.mjs` sets the
viewport, injects the overlay and captures at 2×.

Three things in there are deliberate and worth keeping if you edit it. The
overlay **throws on a part it cannot find**, because a label silently missing
from a reference image teaches a reader a name for nothing. The shot **refuses
to write a cropped image** if the legend does not fit the viewport — the failure
it guards against is real, and it is silent otherwise. And it **states its own
viewport** with `page.resize()` rather than inheriting whatever the browser was
launched with, because `browser()` reuses any Chrome already on the port and a
picture composed against someone else's window size is wrong in a way nothing
reports.

**These live here rather than in a scratchpad on purpose.** The previous version
of this pipeline lived in a session scratchpad, was lost, and had to be rebuilt
from nothing when the image next needed regenerating.

## Shooting the landing-page captures

The five captures the appideas.com page uses (`docs/review/landing/`) come
from two files here, the same shape as the nomenclature shot:

```bash
PORT=8906 DB_PATH=./data/landing.db ORCH_AUTH_TOKEN=k node src/server.js &
for i in $(seq 1 40); do curl -sf localhost:8906/health >/dev/null && break; sleep 0.25; done
node .claude/skills/verify-ui-change/landing-seed.mjs &      # the README fixture; keeps a heartbeat
node --experimental-websocket .claude/skills/verify-ui-change/landing-shot.mjs
```

`landing-seed.mjs` is the README's fictional company rebuilt through the
real doors — the original seed lived in a scratchpad and was lost, which is
why this one is here. Three things in `landing-shot.mjs` are worth keeping:

- **The moment is frozen by replaying polls, not by stubbing them dead.**
  `fetch` is wrapped so the first answer to `/api/state`, `/api/floor` and
  `/api/activity` is cached and every later poll gets the cache. Auto-refresh
  stays on and the clock stops, and — unlike `fetch = () => new Promise(...)`
  — clicking another desk, switching to the building and striking a bell all
  still work, because POSTs and `/api/floor/turns` pass through.
- **`resize(w, h, { dpr })` and `shot(path, null, { full: true })`** exist for
  this: a capture asked for at device pixel ratio 2, and a view taller than
  the window (the building, the board) captured whole rather than cut.
- **An open task backdated by `created_at` alone reads as "task reopened"**
  in the activity log — the query treats `updated_at > created_at` on an
  open task as a stale claim reopening. Move both.

## Shooting the README images

**The 0.18.3 reshoot (2026-12-10) is the newest set, and was not shot by
`shoot-readme.sh` alone.** desktop-dev shot all 19 of the README's and
`docs/operating.md`'s 0.15-era images, plus `new-team.png`, on the
current app against this fixture (`landing-seed.mjs`, `landing-host.mjs` on
:8916). The fixes it needed are in the tree: `landing-host.mjs` answers what
the panels ask for (seat, pick, browse, history, read) and keeps a
`<meeting-room>` notice out of the YOU lines; `readme-shot.mjs` draws the
room at 700 CSS; `drive.mjs` takes `ORCH_COLOR_SCHEME=light|dark`, which
`shoot-readme.sh` sets to light, because headless Chrome follows the Mac and
the first shots came out dark. Two steps were done by hand and are not in
any script yet: every `agent_sessions` row seeded with effort `high` (the
panel otherwise reads "effort…"), and host h1 registered again with seats,
dialog, folders and signin (`reshoot-0.18.3/rereg.mjs`). desktop-dev's one-off
drivers for the shots are in `reshoot-0.18.3/`, as it left them (their
imports now point at `../drive.mjs`). Read one before reusing it: they
were written against that fixture on :8916 and are not a suite. Every image is site-designer's to pick and
review (RESHOOT-0.18.md and HERO-0.18.md in the designer repo,
`orchestratinator-readme-app/`). Its reviewed files come through
`handoff/desktop/docs-0.18/` with a SHA256.txt. Check them against that file
before copying them in. Never run `shoot-readme.sh` over reviewed images: it
writes into `docs/images/` directly.

Every image in `docs/images/` (2026-11-05 at 0.12.3) comes from one fresh
seed. The README's five are the landing captures plus two of their own, and
`docs/operating.md`'s five are element crops at DPR 2 (`operating-shot.mjs`:
two board cards, the activity log, a desk, a panel). One command does all of
it and tears down after itself (about 55 s):

```bash
.claude/skills/verify-ui-change/shoot-readme.sh "$PWD"             # docs/images
.claude/skills/verify-ui-change/shoot-readme.sh "$PWD" --landing   # and docs/review/landing
```

`--landing` writes six: the five above and `06-meeting-room.png`, the README's
meeting room in a narrow window for the page's 514 px slot. Its width is the
narrowest from 560 at which the room's "Nudge everyone · 1 unread" stays on
one line (700 at 0.12.3: below that it wraps and spills under the room's
edge, a page fault). Its height is the shortest with no transcript scrolling.
The script prints both. The same capture is also copied to
`docs/images/meeting-room-700.png` on every run, because `docs/operating.md`
draws the meeting room at width 700, 1:1. The README's `meeting-room.png` is
2200 px and would put text near 6 px at that width (appideas-designer, msg
3032). Two files, two widths, on purpose.

Re-run it after any version bump: the header's version is in every image.
Then **read the five images**. Its red case was run: without
`landing-host.mjs` it fails on the meeting room's replies and leaves
`docs/images` untouched. By hand, the steps are:

```bash
PORT=8906 DB_PATH=./data/landing.db ORCH_AUTH_TOKEN=k node src/server.js &
for i in $(seq 1 40); do curl -sf localhost:8906/health >/dev/null && break; sleep 0.25; done
node .claude/skills/verify-ui-change/landing-seed.mjs &
node .claude/skills/verify-ui-change/landing-host.mjs &      # the desks answer what they are sent
ORCH_CDP_PORT=9273 node --experimental-websocket .claude/skills/verify-ui-change/landing-shot.mjs <dir>
ORCH_CDP_PORT=9273 node --experimental-websocket .claude/skills/verify-ui-change/readme-shot.mjs <dir>
```

**Set `ORCH_CDP_PORT` for any run of your own.** drive.mjs defaults to 9222,
which is where QA keeps a Chrome. `browser()` reuses whatever is on its port,
so a run on the default shoots through QA's browser, and a teardown by port
then kills it. The 2026-11-05 shoot ran on the default and once tore down
with `pkill -f orch-cdp`, the broad match the teardown section warns
against (a teardown ends its own Chrome by its pid now). No QA check was running at the time, so that was luck, not care.

`building.png`, `room.png` and `board.png` are landing-shot's 02, 01 and 05
under the README's names; `meeting-room.png` and `popouts.png` are
readme-shot's. Four things worth knowing first:

- **`DB_PATH` is printed in the page's header.** A scratchpad path puts the
  operator's home directory in a published image. Keep it `./data/landing.db`
  (`data/` is ignored).
- **The seed's database is `ORCH_SHOT_DB`, not `DB_PATH`.** Given neither,
  it opens `data/landing.db` itself, so a server started on another path
  leaves the seed writing a file nobody reads: `no such table: agent_profile`.
- **A meeting room needs a host that takes work.** landing-seed registers the
  host and never polls `/api/host/work`, so every room message sits at
  "sending". `landing-host.mjs` answers each chat with the desk's user turn
  and a scripted reply in the fixture's story. The App Developer is left out
  of the room because it is asking a permission question, and a desk that is
  asking takes no message (`askingWhy`).
- **An element crop paints only inside the window.** drive.mjs's `shot()`
  with a selector takes the element's window rect, and the capture paints
  nothing past the window: the activity log, which starts near the bottom
  of a 1000-px board, came out as four rows of twelve over dark ground.
  Pass `{ beyond: true }` for an element that may run past the window. Three
  wrong fixes were tried first: lifting the scroll box's cap, resizing the
  window, and scrolling the element into view. The last moves the window
  rect but not the page coordinates the clip is read in. Count the rows in
  the DOM before guessing.
- **`popouts.png` is a composite.** A popout is its own window, so each
  window is captured alone and the three are laid side by side on a backdrop
  drawn in the same headless browser. Nothing inside a window is retouched.
  Seed fresh for every run: a second run finds the first room's messages in
  the desks' turns.

## Teardown, because leftovers poison the next run

Neither `lsof` nor `netstat` is installed on this machine. Env vars are not
in `ps -A`'s command column, but `ps eww -o command= -p <pid>` shows them for
your own processes, so a scratch server is found by its `PORT=` without
touching anyone else's. This was used throughout issue #19:

```bash
for pid in $(pgrep -f "node src/server.js"); do ps eww -o command= -p $pid | grep -q "PORT=8931" && kill $pid; done
```

Or match on the script:

**And watch what your own command line says while you do it.** `ps | grep
"[s]rc/server.js"` matches the shell running it if that same command *also*
mentions `src/server.js` further along — the bracket trick hides the pattern
from itself, not from the rest of your line. Killing your own shell mid-teardown
looks like an unexplained exit code 144 and has happened three times here,
the third in issue #19 from an agent that had not read this section first:
`ps | grep -E "localhost:8933|…"` in a command that itself named
localhost:8933. Write the
PID to a file when you start the server, or keep the kill in a command that
mentions nothing else.

```bash
# started with: node src/server.js & echo $! > "$S/server.pid"
#          and: ORCH_CDP_PIDFILE="$S/chrome.pids" node … your-check.mjs
kill "$(cat "$S/server.pid")"
rm -f ./data/scratch.db ./data/scratch.db-wal ./data/scratch.db-shm
. .claude/skills/verify-ui-change/own-pids.sh && end_chrome "$S/chrome.pids"   # YOUR drive.mjs Chrome, by its pid
```

Not `pkill -f orch-cdp`, which used to stand here, and not `pkill -f` on a
port either (CLAUDE.md, "On this machine": end only what you started, by
pid). Every Chrome `drive.mjs` launches has `orch-cdp` in its profile path,
QA's included (they keep one on 9222 and others on announced ports), so a
match kills their runs as well as yours.

Deleting the DB while the server holds it frees nothing — kill first, then
delete, then confirm the port is actually dead. A test suite killed halfway
leaves a server on **8896** and fixtures in `data/`; check for both before
believing a later failure is real.

Finish by rebuilding the live stack, since `:8787` serves from the image and not
from `src/`. Do not chain a single curl onto it — `Started` prints before the
server binds, and the immediate probe answers `000` about a container that is
fine (measured 2026-09-01; it answers about two seconds later). Poll, then read
one fact out of the new image to prove it is the one serving:

```bash
docker compose up -d --build          # must print Recreated, not Running
for i in $(seq 1 40); do curl -sf localhost:8787/health >/dev/null && break; sleep 0.5; done
curl -s localhost:8787/health
```

### walk-history.sh: History and Sessions with the real host (0.19.12)

About a minute, 12 rows, on mobile-scratch-board's board and host. The page
checks answer History and Sessions themselves (answering-host.mjs), so they
stayed green while every desk's own open conversation read "in your editor".
Run it when `host/history.js`, `Host.search` or what Leave clears changes, and
once in a copy without the change. If "still running when the second window
searches" is red, the search was too quick: raise `BLOCKS`.

A `.page.json` mutant list doesn't say which check it is for.
`mutants-0-19-11-notices.page.json` is `run-check-chat-controls.sh`'s.

### check-open-in.mjs: the panel's "Open in… ▾" (0.18.6)

`PORT=8935 CDP=9275 run-check-open-in.sh <dir>` (about 40 s). One
`seed-desk.mjs` desk, and the check edits its `hosted_desks` row through
the scratch DB (the runner passes the path as the third argument) to move
the desk between states. Rows: the strip holds one control and none of the
old links; the trigger's words, chevron and `aria-haspopup`; the menu shut,
then open above the trigger and wholly inside the panel, focus on its first
place; open and focused across a poll; the arrows, Escape (focus back on the
trigger, the panel still open), the toggle, a click elsewhere; with no
Claude Code running the floor joins the menu and the trigger does not move
(rects); a Claude pick's answer flashed on the trigger and the trigger
itself again after; no host, no trigger and no strip, then back; a VS Code
pick queues the `handback` work (`host_outbox`), shuts the menu, and spins
the trigger with "Open in VS Code — waiting" as its name.

**A move in flight keeps its item shown** (`if (move)` in renderPanel puts
the moving link back), so a row about "nothing offered" placed after the VS
Code pick read red for 90 s (`MOVE_MS`): the trigger stayed, correctly, as
the spinner. That row runs before the pick.

The items keep their old `data-act` (`openhere`, `handback`, `claude`), so
`check-relayed`, `check-guest` and `check-sessions` read their hidden class
as before; their "links" lists now hold `open-in` too. A walk outside this
tree that clicked `[data-act="claude"]` (desktop-dev's Linux `p2-walk.mjs`)
opens `[data-act="open-in"]` first. Mutants:
[`mutants-0-18-6-open-in.page.json`](mutants-0-18-6-open-in.page.json).
