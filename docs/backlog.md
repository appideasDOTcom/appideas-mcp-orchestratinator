# Backlog

Things worth doing that nobody is doing yet. One entry per item; say what was
seen, not what was guessed, and note where it came from so the next person can
find the thread.

## First in the next version: the app saves a file for every changes-only answer (2026-12-14)

New in 0.19.2, and core's. costmo, the same day, through QA: "Next version".
Every answer to `?since=<rev>` has an address of its own, core's `/api` answers
carry no cache header, and so a browser keeps each one as a file nobody reads
again: 831 in 18 minutes in costmo's app. The app empties that cache at each
launch, file by file on a Mac, and the start waited 5 s for it (macOS's own
record of the launch, QA 11524). Windows is flat at 20 ms for 10,000.

- **Core's half is one line in `src/server.js`, ahead of everything under
  `/api`**: `app.use('/api', (_req, res, next) => { res.set('Cache-Control',
  'no-store'); next(); });`. Read in a scratch copy: the live stream keeps its
  own `no-cache, no-transform` (writeHead wins), the page's files keep theirs.
  Not the page's fetches: there are about ten, and an older page has none.
- Files one window saved with an agent message every 2 s, at 20, 80 and 140 s:
  0.19.2 32, 116, 203; with the line 12, 12, 12; 0.18.6 15, 15, 15.
- Nothing found that breaks: what is a 304 today is 80 to 200 bytes. Phones
  and guests have had `no-store` from the service since 0.19.2.
- Rows: test:service, each kind of answer, a refusal, the stream and the page's
  files; and **a saved-file count in a page check** (a profile's
  `Default/Cache/Cache_Data` after a minute), since the round measured bytes
  sent and never files saved.
- The app's half is desktop-dev's: the old cache moved aside at launch and
  deleted behind it.

## A page left open on a board that has been updated (2026-12-14)

A page reloads itself only after an update started from the page's own button
(`reloadsFor`, `src/ui/app.js`), which a board the desktop app runs never has.
So a window open on another computer keeps the old page until somebody reloads
it. It works, and a page from before 0.19.2 reads the whole activity log every
2.5 s while it is visible. Wanted (QA, 11536): a page that notices its board's
version has changed and reloads when nobody is typing.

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

## The version check's line on a very busy computer (2026-12-13)

Seen in 0.19.2's round, and older than it: the host's check of a new Claude
Code can read "1 of 32 checks differs" when the computer is very busy,
with nothing in Claude Code changed. The line stands until it is dismissed or the next
version. A check that differed could be run once more before it is said.

## Quitting the app on Windows ends its host at once (2026-12-13)

Measured by desktop-windows on 0.18.6 and 0.19.2. The app stops its host with
SIGTERM (the desktop repo's `src/main/supervisor.ts:127` and `:130`), which on
Windows is a kill. So `stop()` in `host/index.js` never runs there: a command
an agent was running goes on after the app has gone (3 bash, 1 node seen),
work in hand is not handed back, and the last read of the conversations is not
made. The host already takes `{type:'stop'}` on its parent port; the app never
sends it. The app's half, with walks of its own: a quit, a quit for an update,
and a host that does not answer. The command's own processes may need ending
too, since a Claude Code whose input closes leaves by itself.

**One leftover of it on the floor** (desktop-windows on 24fc763, 2 of 2):
after such a quit and a restart, a switch to another conversation before any
message leaves the agent `state` idle and `working` true, and a switch back
is refused, until its next message. The switch starts a Claude Code, so the
cut-off command, still the newest line, counts again (`isWorking` in
`src/floor.js`). The host says each turn's start and end for an agent it
runs, so there the newest line need not count at all; a host from before
0.17.7 resets that word at each registration, which is the case to keep.

## A program started through cmd.exe outlives its limit on Windows (2026-12-13)

core-windows, measured on E3-PC15 with a ping under cmd: at a limit
(`host/exec.js`) only cmd.exe is stopped, and what it started runs on. In
real use that is an npm-installed `claude.cmd` whose `mcp add` hangs past its
60 s, read from the code and not staged. The native claude.exe is not
affected. `host/agent.js` ends a desk with `taskkill /T /F`, which would do.

## A program that ends well while a child of its own holds the pipe (2026-12-13)

QA's review of 0.19.2 (PR #96, info, for the next version), measured: when a
program exits 0 but something it started keeps its output open, `bounded`
(`host/exec.js`) answers at the forced end with a failure and no output, where
`execFile` answered with what was read. A `claude mcp add` like that would
read as timed out although its entry was written. Nothing seen does it. The
fix: at the forced end, if the program's exit code is 0, answer with what was
read.

## Sign-in on a first run (2026-12-12)

Found answering a question for the marketing room. Neither is started, and
both are the desktop app's code.

- **Setup does not see a credential that is only exported in the shell**: an
  API key, or a Bedrock or Vertex configuration. It asks `claude auth
  status` with no shell, so somebody whose only key is in `~/.zshenv` stops
  at "Sign in to Claude", though their agents would have had the key
  (measured with an API key; Bedrock and Vertex are from the code). A key or
  provider in Claude Code's settings.json gets through. The button offers
  the default sign-in only, not `--console` or `--sso`. Readings:
  `signin-methods-probe.sh` (measure-a-real-window, 18). **Backlog only, by
  costmo's ruling the same day**: "The gap doesn't concern me any time
  soon." Why it would matter one day is in marketing's task #530.
- **For costmo to decide: the button says "Sign in to Claude"** where the README and the landing
  page now say "Sign in to Claude Code". If it changes, the FAQ's "asks you
  to sign in to Claude" is looked at with it (marketing's, kept as it is).

## The phone app's store privacy answers (2026-12-12)

Found checking the new privacy page for the marketing room. **Goes with the
next phone app update, and nothing before it** (costmo, the same day: "I do
not want the mobile developer involved right now. We will deal with that
with our next app update"). The brief for it is the closed task #533 on this
floor's board. The consoles are costmo's to change.

- **Google's ML Kit in the Android scanner.** The pairing scanner
  (expo-camera) uses it, and Google documents that it sends device and app
  information, performance metrics and a per-installation identifier, for
  diagnostics and usage analytics
  (developers.google.com/ml-kit/android-data-disclosure). Play's Data safety
  answers, prepared in the phone repo's `docs/store/CONSOLE-ANSWERS.md`, do
  not list it. From Google's pages and the source; no traffic was captured.
- **The live listings and the prepared answers differ** (brand-qa-reviewer's
  reading, board message 11002): Play's Data safety page, and whether the App
  Store's data types are linked to the person.

## Left from 0.18.6's review (PR #94), next round

- **A message sent while a desk's Claude Code is exiting fails** with "not
  delivered" (QA). It could wait for the exit and start it again.
- **When the window a desk stepped aside for closes and a silent one is
  open in the folder, the desk moves to the silent one** (QA, `Desk.watch`
  in `host/desk.js`): while the desk runs nothing it follows the newest of
  the others, spoken in or not. A desk that was handed to VS Code or a
  terminal does not since F11 (`handOff`).
- **A pick in Sessions that is refused puts the desk back without its
  subagents' places** (`reopen` in `host/index.js`, `before`): their files
  are then read from the start, and their old turns filed again. Read, not
  measured.
- **A host restarted after Open in VS Code or Open in Claude forgets the
  handoff** (`Desk.handed` is in memory), so an old tab in the folder can
  take that desk as before F11. QA's call: fine for 0.18.6.
- **While VS Code asks "Trust this folder in Claude Code?", the desk reads
  held by nobody** (QA): no Claude Code runs there yet, so The floor can
  take the conversation back although VS Code shows it.
- **The refusal drawn on "Open in…" is cut before "Open it in Claude
  instead"**, the part that says what to do (QA, `src/ui/floor.js`).
- **Tab leaves the "Open in…" menu open** (QA).
- **Open in VS Code on Linux, folder first, on a real desktop**: held by
  test:claude's rows on stand-ins only. `handoff-walk.sh` (**linux-vms**)
  calls it with no folder, and the VMs have no VS Code.
- **A handoff holds the host's other work while it settles**
  (`openInEditor` in `host/claude.js`, called from the host's one line of
  work). Open in VS Code waits 3 s between the folder and the link on a Mac
  and on Linux, and about as long on Windows for its openers to settle and
  the window to come forward. A message to another desk on that host waits
  behind it; the relay does not. Start it and answer later, as the folder
  dialog does.
- **A conversation's file is no longer mostly its words** (seen 2026-12-12
  on 2.1.346). Claude Code writes each API request into it
  (`api-request-blob`), so a new conversation holds over 200 KB by its first
  reply. The host re-reads the last 64 KB (`TAIL_BYTES`, `follow`'s `tail`)
  when a desk resumes, reopens or moves, which can now be one request and no
  turn. Not measured on the floor: how much of the recent past a Bring back
  shows today.
- **Open in VS Code on an agent nobody has spoken to leaves "Open in…"
  spinning** (desktop-windows' walk, new with F11). There is no conversation
  on disk to open, so VS Code shows a blank chat, and the control spins for
  up to 90 s (`MOVE_MS` in `src/ui/floor.js`) with Sessions hidden. A message
  from the floor, or words typed in that chat, end it at once.
- **No test covers a Claude begun and spoken in before the press** beside a
  desk that was handed to VS Code or a terminal. It must not take the desk.
  The guard is the date check in `Desk.spokenIn` (`Date.parse(t.at) >=
  since`), and removing it left `test:host` green (962 ✓). The row goes beside
  "a conversation handed to VS Code or a terminal stays the desk's", and the
  mutant that must turn red is in `mutants-0-18-6.suite.json`.
- **The known red row in check-relayed** (QA has the reading).
- **test:claude stops partway on Windows** (core-windows), so every row after
  it never runs there, the Open in VS Code ones included. Two rows of "a watch
  tick that lands while the desk is joining a conversation" hold
  `'/one.jsonl'`, and the path there ends `\one.jsonl`, so they wait for ever.
  Compare with the backslashes turned to slashes inside `hold`'s stat. The Mac
  is not affected.

## Left from 0.18.5's review (PR #91), next round

QA's review of core #91 (task 498), each read by QA, not built here:
- **L1: a half-open relayed session is kept too** (`src/server.js` near
  436). `relayKept` exempts every relayed session of a running desk,
  including one that never sent `initialized`. Exempt only `s.ready`, or
  keep one a desk.
- **Gaps**: no test:service row for a refused host (QA's I5), and none for
  a non-relayed idle session (I4).
- **Info: a meeting's Resume "working" sentence** names the persona twice
  and says "resume this conversation" (`src/ui/floor.js` near 6958).
- **Info: `seats/in-repo_*.mcp.json` is removed only on Leave.** A folder
  that stops being inside a repository keeps its file until then.
- **Info (QA's own call, not a fix)**: the in-repo heal runs when a desk's
  Claude Code starts. The app's quit ends every desk, so an upgrade
  relaunch heals them. A repository made above a running desk waits for
  that desk's next start.

## Left from 0.18.4's review (PR #90), next round

QA's review of core #90 (task 496), each read by QA, not built here:
- **F4: a rename onto another agent's old id silently takes that alias**
  (`src/rename.js` near 162 and 190). Renaming cy to bo, where bo is b3's
  old id, makes bo cy's name and leaves nothing saying it was b3's. Refuse
  it, or name whose it was.
- **F5: Take a desk on an old name hands the renamed agent's running
  process to the new agent at its next session.** By design (taking a name
  ends its alias, and a process started under it speaks as it), but the
  renamed desk's Claude Code should be restarted on its new names before
  the take lands.
- **F6: ids that differ only in case are allowed** (cy renamed BO beside
  bo).
- **T2: one failed layout read on opening Teams stops every save for the
  session** (`src/ui/teams.js` near 293 and 300, `tv.readFailed`), with
  nothing said.
- **T3: a rename onto a stale id still listed in a stored layout, or of a
  team named `cols`, `columns` or `folded`, makes the stored layout read as
  null**, and Teams re-deals (`src/rename.js` near 149,
  `src/teams-layout.js` near 104).
- **T4 (Info): "Renaming…" and a host's failure words go from the board
  view after 60 s** (`src/rename.js` near 258), and nothing then says the
  folder still has the old name. Delivery is right either way since F2's
  fix.
- **F2b: the host's `renamed` map is in memory only** (`host/index.js`,
  `Host.renamed`). After a host restart, work queued under a desk's old
  names whose binding rewrite had failed is dropped again (QA 10416).
- **F1b: a take the host refuses after the board's `claimName` ran does not
  restore the alias** (`src/rename.js`): the old name stays taken by the
  refused take and no longer resolves to the renamed agent (QA 10416).
- **The page's `teamRenamed` could keep `followRenames`' rule** (map an old
  id only while it is not a live floor), as a second guard behind the
  board's (QA 10418).

## A re-take on 0.18.4 inside a repository made since can leave an entry at its root

Seen by desktop-dev's 0.18.5 git-root walk (2026-12-11, scratch gr185, real
Claude Code 2.1.341): on 0.18.4, a re-take of a desk whose folder a
repository had appeared above ran `claude mcp add` in the folder, and
Claude Code filed the entry under the repository's root (X-Agent naming
that desk). 0.18.5 no longer writes one, and Leave does not remove one
written before. A Claude Code started at that root, or in an unbound
folder under it, would connect as that desk. costmo's appideas-marketing
root held none (read 2026-12-11). Not built: no machine is known to have one.

## Left from 0.16.3's review (PR #70)

- **A revoked guest's holds are not released.** A meeting a guest's app
  held as it quit (`held_op` = that guest) stays held after the guest's
  access is revoked or the floor unshared (`POST /api/relay/access` drops
  the guest's desks, not its holds). Seen by QA reading the code (PR #70
  comment 7259813448), not on a board. What it leaves: the owner's floor
  reads the meeting as held on the other side (`held_other`), boxed, and a
  click or End meeting clears it, so nothing is stuck. The fix would clear
  `held_op` in the access route. Not built: no report of it.
- **Info 2: no page row for a guest desk out in its own popout when the
  owner opens the meeting's window** (the `others` gate on `/open`).
  check-meeting-shared would carry it.

## Left from 0.16.2's review (PR #67), next round

QA's review of PR #67 (comment 4728731331 and the re-review 4728899120),
each left with its reason on the thread. None widens what a guest reaches.
- **Low 4: a guest refused a name gets only "failed" in Claude Code.** A
  guest whose `.mcp.json` names an agent the board knows (`dev`, `qa`) is
  refused by the un-retired row (`agentOnFloor`). The 503 body says why,
  but Claude Code shows "failed". Wording the agent could act on is the
  ask.
- **send_file, Info 1, 2 and 4 (`host/uploads.js`).** The stat runs before
  the folder check, so a refused path still says whether it exists (to the
  desk's own agent). The second allowed folder is the host-wide uploads
  folder, so any desk can resend any attachment on that host;
  docs/security.md says both "its attachments" and "this host's uploads
  folder". And the check is on the real path while the read opens the
  unresolved one, a window open to the desk's own agent only.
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

## Fixed after 0.16.0: PR #66's L2 and I4, before Sharing is unhidden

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

## A reopen that fails is said for 2.5 s, then nothing

Seen by desktop-dev on 0.15.0 (2026-11-23, task 353's record, screenshots
`walk-p0151/v0150-*.png`): Sessions → Start new spun for 90 s, then
`src/ui/floor.js` flashed "no new conversation after 90s" on the Sessions
link (`flash`, about 2.5 s) and drew nothing more, with the old
conversation still on the panel. costmo read it as a spinner that never
ended. 0.15.1 fixed the cause (a new conversation's id now comes from the
roster at start), but any reopen that fails still says so only in that
flash. The fix is a line that stays until the next action, like a bulk
action's `missedNote`; where it goes on the panel is costmo's call.

## The desk's bubble says "Thinking…" while a prompt waits on the operator

Seen by desktop-dev in the 0.15.1 walk (2026-11-23, `walk-p0151/3-1-after-send.png`):
a desk standing on a permission prompt drew "Thinking…" in its card bubble,
beside the red ! and the prompt in the panel. Nothing is thinking; the desk
waits on the operator. Not reproduced or traced yet.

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

## A window stopped on the folder-trust prompt: self-heal for the missing trust record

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

## Fixed in 0.12.11: an open question drops off the floor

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

## A Linux backend for the folder picker, for a source install's host

`host/dialog.js` has native folder dialogs for macOS and Windows (`host/dialog-win.ps1`, issue #28). The desktop app's host, Linux included since 0.18.2, asks the app for its own dialog (`ORCH_FOLDER_DIALOG=parent`). What is left is a host run from source on Linux with no app around it: it gets the page's in-page list until a backend is built and watched taking focus from the host's own service, or ruled out (issue #4).

