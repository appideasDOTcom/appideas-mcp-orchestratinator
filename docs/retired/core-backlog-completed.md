# Retired from core's docs/backlog.md

Moved 2026-12-21. Finished entries, with what finished them.

### The phone empties a half-filled answer just after a board restart (2026-12-16)

mobile-dev, read in the phone's code during 0.19.5 (12992): a phone's 4 s
`/api/floor` poll that lands in the gap after a board restart, while the
question is not listed yet, makes `desk.ask` null; the card unmounts, and its
draft and any open form go with it. With the owner's gap at 132 ms or less
that is about one restart in thirty; a guest's longer gaps make it likelier.
0.19.5 fixed the same thing on the board's page (`BEGUN_KEEP_MS` in
`src/ui/floor.js`); the phone would hold a begun card the same way.

**Shipped in phone 0.19.6.**

### A Start new shows no model or effort until its first message (2026-12-16)

desktop-dev, walking 0.19.5 on Claude Code 2.1.348 (13058): a Start new's
Claude Code has no conversation id for its first 10 s ("it is named at its
first message", the host's log), so `/api/floor` shows no session, and no
model or effort, for that desk until something is said to it. The host code
is the same in 0.19.4.

**Closed in 0.19.9 by measurement (P12).**

### Recover forgets the chosen backup when another Settings tab opens (2026-12-16)

desktop-windows, walking 0.19.4 on Windows (12668). A backup chosen under
Recover is forgotten when another Settings tab is opened and has to be chosen
again, since each tab loads the board's page anew. The desktop's to fix (one
webview kept per section, hidden not replaced; desktop-dev 14542, 2.5 h);
planned for 0.19.9. Export's "saved" after a cancelled Save window, beside
it, has read "ready" since 0.19.5.

**Shipped in 0.19.9 (F6).**

### A half-filled answer can still be emptied just after a board restart (2026-12-15)

QA, measuring 0.19.3 (task 568), and the same in 0.19.2. A board that comes
back is read as back at its host's first word, and the question its agent is
asking is listed a moment later. A page that polls in between takes the form
down, and it comes back empty. Measured with the real server and host of
**mobile-scratch-board**, `/api/floor` read about every 20 ms, four restarts
each (QA's `scripts/release-0.19.3/question-gap.mjs`, in appideas-qa-agent):

- The owner's host: 0 to 132 ms, at outages of 0.2, 1.5, 4 and 10 s. A page
  polls every 2 s, so it is rarely met.
- With `starting` switched off (`ORCH_STARTING_MS=1`), the worst case for a
  guest's host, which a board does not wait for: 0.4 to 2.7 s mostly, twice 8
  and 16 s.

Not measured: a real guest's host beside an owner's, or another desk of the
same host streaming a reply. QA's ruling, for the next version: the page keeps
a form somebody has begun for a short time when its question is missing after a
restart, unless the board says it was answered. Ending `starting` at the host's
registration instead would bring back the long freeze 0.17.6 fixed, and does
nothing for guests. `check-rebuilt-begun.mjs` takes `GAP_MS`, how long its
question stays missing; it went red that way with 700.

**Shipped in 0.19.5 (BEGUN_KEEP_MS).**

### Guests' hosts share one `handed.json` (2026-12-15)

QA, in the 0.19.3 review (task 568), read in the code and not measured. The
app runs one host for each board a person is a guest on, all with their
configs in `guest-hosts/`, so they share `guest-hosts/handed.json`
(`host/index.js`, `keepHanded`), keyed `channel|agent` with no board in the
key. Two boards with an agent of the same name clear each other's entry, and
two hosts writing at once can lose one. The worst result is what 0.19.2 did
after a host restart: an old Claude tab in the folder can take the desk.

**Shipped in 0.19.5 (handedFiles).**

### A quit of the desktop app does not bring agents' popouts back (2026-12-15)

desktop-dev, walking 0.19.3 (11871), and the same in 0.19.2: after a quit and
a new start the floor tabs and the meeting rooms come back, and an agent's
chat that was open in a window of its own does not. It opens on a click.

**Shipped in 0.19.9 (D5).**

### A program started through cmd.exe outlives its limit on Windows (2026-12-13)

core-windows, measured on E3-PC15 with a ping under cmd: at a limit
(`host/exec.js`) only cmd.exe is stopped, and what it started runs on. In
real use that is an npm-installed `claude.cmd` whose `mcp add` hangs past its
60 s, read from the code and not staged. The native claude.exe is not
affected. `host/agent.js` ends a desk with `taskkill /T /F`, which would do.

**Closed 2026-12-21: since 0.19.9 (W1) a `claude.cmd` runs the program behind it directly (`shimTarget`, host/plan.js); cmd.exe only when that program is missing.**

### Fixed after 0.16.0: PR #66's L2 and I4, before Sharing is unhidden

- **L2: a guest could take the name of an owner's MCP-only agent.** `scope()`
  in `src/relay.js` now refuses a guest a name with no operator and no host
  when the board has a live agents row for it (`agentOnFloor` in
  `src/db.js`): only the owner's own connection makes such a row. A revoke
  retires the row and clears the operator, so a revoked guest's name is
  free again. test:service M2 "…the owner's MCP-only agent: refused"; M3's
  reuse fixture now has an earlier guest, revoked, as the name's holder.
- **I4: send_file read any file its user could.** `sendFile` in
  `host/uploads.js` now reads only a file whose real path is inside the
  desk's folder or the uploads folder, and refuses anything else in words.
  docs/security.md has the paragraph. test:service rows: an absolute path
  outside, `../` climbing out, a link pointing out, and `/etc/hosts`.

**Fixed (its own heading).**

### A reopen that fails is said for 2.5 s, then nothing

Seen by desktop-dev on 0.15.0 (2026-11-23, task 353's record, screenshots
`walk-p0151/v0150-*.png`): Sessions → Start new spun for 90 s, then
`src/ui/floor.js` flashed "no new conversation after 90s" on the Sessions
link (`flash`, about 2.5 s) and drew nothing more, with the old
conversation still on the panel. costmo read it as a spinner that never
ended. 0.15.1 fixed the cause (a new conversation's id now comes from the
roster at start), but any reopen that fails still says so only in that
flash. The fix is a line that stays until the next action, like a bulk
action's `missedNote`; where it goes on the panel is costmo's call.

**Shipped in 0.19.2.**

### The desk's bubble says "Thinking…" while a prompt waits on the operator

Seen by desktop-dev in the 0.15.1 walk (2026-11-23, `walk-p0151/3-1-after-send.png`):
a desk standing on a permission prompt drew "Thinking…" in its card bubble,
beside the red ! and the prompt in the panel. Nothing is thinking; the desk
waits on the operator. Not reproduced or traced yet.

**Finished (old list).**

### A window stopped on the folder-trust prompt: self-heal for the missing trust record

Seen 2026-09-02, first production round trip. "Open on the floor" opened the
window and it sat on Claude Code's folder-trust dialog ("These will apply
without asking. Only proceed if you trust this configuration … Yes, I trust
this folder"). The floor reported it correctly — "has not finished starting,
something on screen is waiting for an answer", pane quoted — and the operator
had to open a terminal, `tmux attach -t orch`, and answer it by hand.

**Shipped 2026-09-03: surfacing the prompt.** The host now reads a startup
dialog (folder trust or a new MCP server) off the pane and the desk carries
it as a prompt on the floor — "Before it can start, the window asks" — with
the dialog's own rows as buttons; the host presses only the row the operator
picks. `startupQuestionOf` / `answerStartup` in `host/window.js`, the
`startup` host event in `src/floor.js`. The reasoning that used to claim a
desk could never arrive at this prompt cold was wrong on two counts — a
VS Code session defers the MCP approval, and re-pointing `.mcp.json`
invalidates it — and the note beside `ANSWERS` says so now.

**Still open: self-heal where it is safe.** The observation that started this
still stands: this desk had been on the board all morning from VS Code, and
`~/.claude.json` still had `hasTrustDialogAccepted: false` for it in every
backup from the day, so VS Code sessions do not appear to write folder trust.
Detecting at open time that the trust record is missing for a repo that is
already a desk on this board, and saying so before opening — or writing the
record, if it turns out that is all the dialog checks — would close the gap
before the operator ever sees the prompt. Needs measuring
(`measure-a-real-window`), not assuming. Keep the decision the operator's:
this is about not asking a question whose answer is already known, not about
auto-answering one that isn't.

**Finished: the floor's Claude Code no longer asks.**

### Fixed in 0.12.11: an open question drops off the floor

Carried here from QA's review of PR #2 (2026-09-03) as "a startup prompt
drops off the floor while an editor session shares the desk", and narrower
than the defect. The milestone audit (2026-11-17, finding 1, High) measured
the whole of it: **any** open question (a permission prompt, an
AskUserQuestion, a startup question) disappeared from the floor when another
session on the desk made a tool call, and at **every board restart**, and
nothing raised it again, because a window standing on a question sends no
further hook. The heartbeat's `pending`, meant to carry open prompts across
a restart since 2026-08-28, was dead at both ends: the host never sent it
and the board had no case for it.

What ships, in 0.12.11:
- A prompt records the session that raised it, and only that session's own
  work closes it (`ingestHookEvent`'s clear in `src/floor.js`). A startup
  question records the window's, and closes when the host says it is gone.
- Every heartbeat carries `pending`: each floor window whose bottom line
  says it is asking (`askingIn` in `host/window.js`). The board raises
  any it has forgotten and asks the host to read its choices
  (`permission_request` in `applyHostEvent`), ignores one within
  `RESAY_QUIET_MS` of an answer, and closes one it raised when the host
  stops naming it. A host re-registers at once after a failed poll, so a
  restarted board has its questions back within seconds.
- Not covered: a question asked in an editor's chat. The host cannot read
  that window, so after a board restart it is raised again by that
  window's own next hook only.

Rows: `test:floor` "an open question stays on the floor" and the restart
row beside the suite's own board restart; `test:host` restarts the board
while a real pane asks and reads the question back on the floor.

**Fixed (its own heading).**

### From "Left from QA's review of 0.19.8" and "Found during the 0.19.8 round"

All four shipped in 0.19.9: the 30 s log warns once a run (Q1), the rename's refusal (N2, `name_used_before`), the `.zshenv` row (N6, a test fault), the paused guest's words (N1), and `send_file`'s `~` (host/uploads.js).

#### Left from QA's review of 0.19.8 (core #102), 2026-12-20

- **Windows: C1's "start times could not be read" is logged every 30 s for
  the host's life** when the PowerShell lookup fails (PowerShell blocked),
  about 120 lines an hour; sessions are still believed. Warn once a run
  (`host/claude.js:322`). QA Low 3, 4990660611.
- **A rename onto another live id's old name is refused as "X is already in
  use on this board"**, with no agent of that name to be seen and nothing
  saying how to free it (`src/rename.js:232`). QA Info 1, 4990660619;
  optional.
- **On Linux, a desk whose credential is only in `.zshenv` reads signed
  out.** The person's-shell block of test:host (`test/host.mjs:4928`) is
  red 4 rows in node:24-bookworm with zsh, on v0.19.7 too, so older than
  0.19.8 (QA's Linux run, `out/linux-host-base.log`).

#### Found during the 0.19.8 round (2026-12-19)

- **A paused guest's floor says "The board isn't answering. Nothing can be
  sent until it is back."** while the service answers `invitation_paused`.
  Seen in V1's walk; not new with V1.
- **send_file does not expand `~`** (base `host/uploads.js:256`); seen by
  desktop-windows in QA's walk. No ruling.

### More finished entries, moved 2026-12-21

- **The raw `<id>/<name>` is drawn as the message** on the phone's line
  for a files-only note (mobile-dev, 13278, drawn on 0.19.2's and
  develop's screens). Not false, not a name a person knows. A page draws
  the file since 0.19.8 (P14, `noteShown`). **Shipped in phone 0.19.10 (M2).**

- **The phone draws `held: 'compacting'` as "It goes in once the request
  above is answered."** (mobile-dev, 13270). Older than 0.19.5 and the
  phone's to fix; here so the board never adds another value to `held`. **Shipped in phone 0.19.10 (M3).**

- **When the window a desk stepped aside for closes and a silent one is
  open in the folder, the desk moves to the silent one** (QA, `Desk.watch`
  in `host/desk.js`): while the desk runs nothing it follows the newest of
  the others, spoken in or not. A desk that was handed to VS Code or a
  terminal does not since F11 (`handOff`). **Shipped in 0.19.9 (P1).**

- **While VS Code asks "Trust this folder in Claude Code?", the desk reads
  held by nobody** (QA): no Claude Code runs there yet, so The floor can
  take the conversation back although VS Code shows it. **Dropped by costmo, 2026-12-20.**

- **Open in VS Code on Linux, folder first, on a real desktop**: held by
  test:claude's rows on stand-ins only. `handoff-walk.sh` (**linux-vms**)
  calls it with no folder, and the VMs have no VS Code. **Not pursued (costmo, 2026-12-20: VS Code edge cases).**

- **A handoff holds the host's other work while it settles**
  (`openInEditor` in `host/claude.js`, called from the host's one line of
  work). Open in VS Code waits 3 s between the folder and the link on a Mac
  and on Linux, and about as long on Windows for its openers to settle and
  the window to come forward. A message to another desk on that host waits
  behind it; the relay does not. Start it and answer later, as the folder
  dialog does. **Shipped in 0.19.9 (P3).**

- **Open in VS Code on an agent nobody has spoken to leaves "Open in…"
  spinning** (desktop-windows' walk, new with F11). There is no conversation
  on disk to open, so VS Code shows a blank chat, and the control spins for
  up to 90 s (`MOVE_MS` in `src/ui/floor.js`) with Sessions hidden. A message
  from the floor, or words typed in that chat, end it at once. **Shipped in 0.19.9 (F5).**

- **Info (QA's own call, not a fix)**: the in-repo heal runs when a desk's
  Claude Code starts. The app's quit ends every desk, so an upgrade
  relaunch heals them. A repository made above a running desk waits for
  that desk's next start. **Not work (QA's own call).**

#### Left from 0.18.4's review (PR #90), next round

QA's review of core #90 (task 496), read by QA. The rest of this list
shipped in 0.19.8 (R1, R3–R10); this one is planned for 0.19.9 (R2):
- **F5: Take a desk on an old name hands the renamed agent's running
  process to the new agent at its next session.** By design (taking a name
  ends its alias, and a process started under it speaks as it), but the
  renamed desk's Claude Code should be restarted on its new names before
  the take lands. Whether a reconnect re-reads headers is unknown:
  protocol-probe first.

**Shipped in 0.19.9 (R2).**

#### Left from 0.16.2's review (PR #67), next round

QA's review of PR #67 (comment 4728731331 and the re-review 4728899120),
each left with its reason on the thread. None widens what a guest reaches.
- **Names are case-sensitive, and a guest's `x-channel` "Alpha" makes a new
  floor** beside "alpha" (as on 0.16.0). Measured by QA, round 2.
- **A guest's page keeps polling at full rate while the owner's board is
  away.** During the production restart (2026-11-29 00:18:55–00:19:21Z)
  the relay answered 503 ×171, about 6.5 a second. Each floor window polls
  `/api/floor` every 2 s and `/api/state` every 2.5 s, plus activity and
  turns, and nothing slows on a 503. Whether the page backs off while the
  relay says the board is unreachable is the question. It is registered on
  desktop's side too (`docs/follow-ups.md`, "A guest's requests while the
  owner's board is away": the guest loopback carries the host and MCP as
  well), owned with service-dev and coordinator.

**Both shipped: the capitals in 0.19.9 (G3), the guest page's polling before 0.19.8.**

- **For costmo to decide: the button says "Sign in to Claude"** where the README and the landing
  page now say "Sign in to Claude Code". If it changes, the FAQ's "asks you
  to sign in to Claude" is looked at with it (marketing's, kept as it is). **Ruled by costmo, 2026-12-13: the button keeps its words.**

## Done in 0.19.11 (core-windows patch ea206c02, 15817)

## On Windows a page check's old Chrome profiles are never cleared (2026-12-17)

core-windows, measured at e2a5acf (13521): `drive.mjs` sweeps old `orch-cdp`
profiles by reading `ps -Ao command`. On Windows that fails with Git's `ps`
on PATH and with none, and the failure is caught, so nothing is ever
removed and a planted two-day-old profile was left. Profiles pile up there
until somebody deletes them.

## test:service does not pass as committed on Windows (2026-12-14)

core-windows, read on b0169444: four rows' ways of doing things, not the
product. With the four changed in a copy, all 651 passed.

- A checkout or `git archive` with `core.autocrlf=true` gives CRLF files, and
  the row that reads `boardDownWords` out of floor.js goes red. Unpack with
  `git -c core.autocrlf=false archive`.
- The row with a link pointing out of the folder makes a file symlink, which
  Windows refuses without admin (EPERM). A folder junction works.
- It reads `/etc/hosts`; `C:\Windows\System32\drivers\etc\hosts` does the
  same job there.
- It deletes a database that is still open, which Windows refuses.

`check-core.mjs --all` (**measure-the-desktop**, Windows) changes the last three
in its own copy and unpacks with the committed endings. Take its `swaps` out
once the suite is fixed.

- **test:claude stops partway on Windows** (core-windows), so every row after
  it never runs there, the Open in VS Code ones included. Two rows of "a watch
  tick that lands while the desk is joining a conversation" hold
  `'/one.jsonl'`, and the path there ends `\one.jsonl`, so they wait for ever.
  Compare with the backslashes turned to slashes inside `hold`'s stat. The Mac
  is not affected.


- **Each test:service run leaves a pre-restore backup json in `data/`**
  (desktop-windows 14539).

## Done in 0.19.11 (coordinator-2's helper)

- **60 scripts in core's skills stop processes by `pkill -f` on a command
  line**, where CLAUDE.md's rule says by pid. Each is changed to keep its
  own pid when it is next used, and run once after:
  `command grep -rl 'pkill -f' .claude/skills scripts`.

## The board's page sends no key with a message (2026-12-17)

0.19.6 gave the phone a `key` so a retry of a send whose answer was lost is
not delivered twice (`docs/agents/mobile-board.md`, "A send's key"). The
page sends none. Whether a page's send through the relay (a guest's window)
can lose its answer and be sent twice by a second press has not been read.

## Left out of 0.19.4's split of subscription and invitation (2026-12-15)

From the design round (board messages 12216 to 12235); the lead's choice, not
a ruling of costmo's except where it says so.

- **Phone alerts from joined boards.** A phone is paired to the subscription.
  A board joined after 0.19.4 belongs to the invited address, so its alerts
  don't reach that phone. costmo accepted this loss with the design.
- **A plan key can't be replaced if it leaks** (website). The service limits
  what one opens to a single computer, but its holder still sees the buyer's
  name and address and can move the seat.
- **The buyer isn't told** when a new computer uses their plan key.

## check-teams' "its desk moves nothing as it goes from due to just nudged" is red about half the time (2026-12-16)

Read at 0.19.5's release run: red 4 times in 6 on 0.19.5 and 2 times in 4 on
0.19.4's own `src/ui/floor.js` and check, at load 100 to 320, so it is older
than 0.19.5. The row compares the tile's rects 400 ms after the board reads
kim as no longer due. Since 0.19.7 the check prints both readings, and the
0.19.7 release run (load 237) read what moves: only the centred line under
the plate, 39.75 to 66.84 px wide, its x moving left by half the
difference, as its words change. The plate, the avatar and the name stayed
put, scroll [0,0]. So the desk does not move; the row catches the label
mid-change. The rest of check-teams, 103 rows, is green each time, and the
row was green 2 of 2 alone that evening.

## Left from 0.19.5's review (PRs #99, #33, #25), 2026-12-17

Each is as 0.19.4 or smaller; QA froze the round's scope without them
(13275). Where each was seen is its board message.

- **check-rebuilt-begun's outage part has two waits of its own that a load
  near 300 stretches**: `back()` starts the board and only then says the
  prompt again, so a poll between the two takes a permission's box down
  (b-7's "its reason is still there"), and `sleep(500)` between a press and
  reading "not sent" (the relayed door's answer is the hop's 502). 49 of 49
  alone on a quiet machine at 775447b.
- A guest sending files alone to the OWNER's desk was not walked on a
  screen (13315); its naming is rowed (`heldNoteText`, both directions are
  one code path).

## A guest's host can barely reach the board while a large file comes in (2026-12-17)

desktop-windows, e3-pc15 (13158, 13159): while a 95 MB attachment came to a
guest's desk on Windows, about 40 of that guest host's calls to the owner's
board timed out (42 on 0.19.4 and on 0.19.5): "events not delivered … timed
out after 5001ms", failed `register` calls, and the keep-live during the
fetch at 10 s. The file arrived whole and was delivered once. The same send
on the Mac did not show it. Not read: whether the guest read offline on the
owner's floor meanwhile, and whether the fetch and the host's calls share one
connection through the service.

## A quit of the desktop app can leave its process for a while on a busy Mac (2026-12-15)

desktop-dev's, found walking 0.19.3 and the same in 0.19.2 (11878): ten hidden
quits of each at load 240 to 440 took 1 to 16 s on 0.19.2 and 0.4 to 13 s on
0.19.3 until the process was gone; one at load about 520 took seven minutes. The
app's own part was over by then. Chromium waits up to 10 s for its helper
programs, and with no limit for a background task that has started. Switching
off the one feature first blamed did not help. A second copy opened meanwhile,
3 of 3. Not measured: a quit at normal priority, and a click in the Dock while
the old process is still there. The design for a time limit, and what it could
cost saved sign-ins, is in the desktop repo's backlog.

## 148 kept mutants no longer apply (2026-12-15; 148 on 2026-12-21)

`stale-mutants.mjs` (**mutate-in-a-copy**) on 0.19.3: 145 of 1,463 entries in
51 lists named a line that had moved. The four 0.19.3 itself broke were pointed
at today's line. The rest are from earlier rounds; each tests nothing until it
is, and a list's count in the notes still includes it. Half an hour a list at
most, and only worth it for a list whose subject is being changed again.

## Better instructions for switching away from localhost / changing MCP servers

The README's only mention is one sentence in step 5 (install the host): if
desks point at more than one board, pin one with `./host/install.sh --url …`.
The example is localhost and it reads as an install-time tie-breaker.

What is missing:

- That the host serves exactly one board, and the board can be another
  machine on the network. The whole "production board on the LAN, development
  board on localhost" shape is undocumented.
- How to move a host to a different board: edit `url` in
  `~/.orchestratinator/host.json` (or re-run `install.sh --url`), then restart
  the LaunchAgent, then read the host log to see which desks it now serves and
  which it skips.
- What the floor says when the host is pinned elsewhere — "No host on this
  board is running that repo" — with no pointer to the host pin as the first
  thing to check.
- Where the MCP server address lives for each repo (`url` in its `.mcp.json`)
  versus where the host's board lives (`host.json`), and that both must name
  the same server for "Open on the floor" to appear.

Seen 2026-09-02, first live use of the floor against the production server:
this repo's `.mcp.json` pointed at the network board while the host stayed
pinned to localhost, and the floor reported no host.

**Finished in 0.19.11: `docs/run-from-source.md`, "Moving a host to another
board".**


#### Left from 0.16.3's review (PR #70)

- **Info 2: no page row for a guest desk out in its own popout when the
  owner opens the meeting's window** (the `others` gate on `/open`).
  check-meeting-shared would carry it. **Done in 0.19.11:** four rows in check-meeting-shared (31 of 31), two mutants of the gate, each turning the four red.

#### Ending a Windows desk's background work on Leave and quit (2026-12-20)

On Windows, what a desk's tools leave in the background (a `&` in a Bash
call, a run_in_background, a dev server) outlives every end of the desk,
a Leave and the app quitting included, as on a Mac and in 0.19.8: taskkill
/T cannot find it, because its bash has exited (task 348 F5). 0.19.9 built a
Job object per desk (P18) and took it out in the same round (costmo, QA's
review of #103: "Back to 0.19.8 = Mac"). What was measured, all on real
Claude Code 2.1.346 on the PC (core-windows, room 111, messages 15165,
15194, 15205):
- In a job of ours with no limits, a `&` ping died with claude.exe on every
  exit: within 1 s of a Start new (3 of 3) and of a kill. The host had sent
  no end, and it died with our handle let go and with nothing sent at all.
  With no job (0.19.8) it lives through all of them. The suite's node
  stand-in does not reproduce this.
- With BREAKAWAY_OK, alone or with SILENT_BREAKAWAY_OK, the ping left our
  job at once for another job: it lived through a Start new and a kill, and
  an end on Leave could not reach it.
- So no setting keeps it in our job past claude.exe's exit, which an end on
  Leave and quit alone needs. A guess, not measured: Claude Code's runtime
  holds its children in a kill-on-close job of its own, which a job of ours
  that forbids breakaway keeps them in.

A foreground command is the same case (desktop-windows, 0.19.10's Windows
walk, message 15449; released 0.19.9 the same): a desk's Git Bash `sleep`
running in the foreground outlived a quit mid-command and an uninstall,
because MSYS's exec, its parent, is gone before the end, so it is not in
the desk's tree for taskkill /T. It ends when its command does. costmo ruled
it part of this entry, not a new one (2026-12-20).

The helper (`host/deskjob.js`) and its Windows rows are kept as the route,
though nothing in the host calls it since 0.19.10 (Q5).
Another way in would need to reach that inner job (a handle to it, so its
close does not end them) or to find the commands some other way than by
parent links.

**Dropped by costmo, 2026-12-21 ("Drop the line"): Windows stays like the Mac.** core-windows had measured a route in 0.19.11 (room 111, message 16375, real Claude Code 2.1.353): claude.exe makes a kill-on-close job of its own with silent breakaway; in a job of ours with no breakaway its children stay in that job; a copy of claude.exe's job handle held by the host keeps them alive past a kill and ends them with TerminateJobObject. Not measured: a host killed outright (the held copy closes and the work ends), and the race between claude.exe making its job and our assign. Not built.

## The version check's line on a very busy computer (2026-12-13)

Seen in 0.19.2's round, and older than it: the host's check of a new Claude
Code can read "1 of 32 checks differs" when the computer is very busy,
with nothing in Claude Code changed. The line stands until it is dismissed or the next
version. A check that differed could be run once more before it is said.

## A program that ends well while a child of its own holds the pipe (2026-12-13)

QA's review of 0.19.2 (PR #96, info, for the next version), measured: when a
program exits 0 but something it started keeps its output open, `bounded`
(`host/exec.js`) answers at the forced end with a failure and no output, where
`execFile` answered with what was read. A `claude mcp add` like that would
read as timed out although its entry was written. Nothing seen does it. The
fix: at the forced end, if the program's exit code is 0, answer with what was
read.

**Both done in 0.19.11** (core-mac-mini's patch, sha 3bb3ce15…): probeAgain runs a differing check once more before the line is said; `bounded` answers with what was read when the exit code is 0. Each has its row and mutant; test:host and test:claude passed on the mini and the Mac.

## From "Left from 0.18.6's review (PR #94)"

- **A conversation's file is no longer mostly its words** (seen 2026-12-12
  on 2.1.346). Claude Code writes each API request into it
  (`api-request-blob`), so a new conversation holds over 200 KB by its first
  reply. The host re-reads the last 64 KB (`TAIL_BYTES`, `follow`'s `tail`)
  when a desk resumes, reopens or moves, which can now be one request and no
  turn. Not measured on the floor: how much of the recent past a Bring back
  shows today.

**Done in 0.19.11:** `tailFrom` reads back past the request records (core-mac-mini's patch, its row and mutant).

## Left from 0.18.5's review (PR #91), next round

QA's review of core #91 (task 498), each read by QA, not built here
(L1, a half-open relayed session kept, shipped in 0.19.8 as G6):
- **Gaps**: no test:service row for a refused host (QA's I5), and none for
  a non-relayed idle session (I4).
- **Info: `seats/in-repo_*.mcp.json` is removed only on Leave.** A folder
  that stops being inside a repository keeps its file until then.

**Done in 0.19.11:** the I4 and I5 rows are in test/service.mjs, and the host removes the file of a folder whose repository is gone (core-mac-mini's patch).

## From "Left from 0.18.6's review (PR #94)": the known red row in check-relayed

**Closed in 0.19.11:** 44 of 44 five times on 2026-12-21 (four on the mini, one on the Mac); not seen.

## A Linux backend for the folder picker, for a source install's host

`host/dialog.js` has native folder dialogs for macOS and Windows (`host/dialog-win.ps1`, issue #28). The desktop app's host, Linux included since 0.18.2, asks the app for its own dialog (`ORCH_FOLDER_DIALOG=parent`). What is left is a host run from source on Linux with no app around it: it gets the page's in-page list until a backend is built and watched taking focus from the host's own service, or ruled out (issue #4).

**Done in 0.19.11:** the zenity backend (host/dialog.js), measured on a Pi and walked on Kubuntu 26.04; the record is in dialog.js's header and docs/agents/host.md.
