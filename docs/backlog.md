# Backlog

Things worth doing that nobody is doing yet. One entry per item; say what was
seen, not what was guessed, and note where it came from so the next person can
find the thread.

## An old "may not have been sent" error comes back on an agent after it had gone (2026-12-18)

costmo, on the desktop app, with a screenshot (06:06 PT, a meeting room's
window, under Orchestratinator Desktop Dev): `error — may not have been
sent: the host restarted while this message was in line. If it is not in
the conversation, send it again — "This appeared on my screen"`, aged
`48h`. His words: it "popped up a couple days ago" and "has reappeared a
couple times. As soon as I chat with the agent, it goes away, but it had
already gone away at least once, and it came back after the app update and
restart." The sentence is `src/floor.js`'s, for work a restarted host left
in line. Seen: the same error, about the same two-day-old message, standing
again after it had been cleared, the last time straight after an app update
and restart. Not read: what puts it back.

## A files-only message waiting for its file reads as `<id>/<name>` on another device (2026-12-17)

mobile-dev, 0.19.6 (13496): `desk.delivery.text` for a message of files alone
is the first file's `<id>/<name>`, and a phone that did not send it cannot
tell that from words. A `files: [names]` beside it on `desk.delivery` would
let it draw the names. Added field; not built in 0.19.6.

## The board's page sends no key with a message (2026-12-17)

0.19.6 gave the phone a `key` so a retry of a send whose answer was lost is
not delivered twice (`docs/agents/mobile-board.md`, "A send's key"). The
page sends none. Whether a page's send through the relay (a guest's window)
can lose its answer and be sent twice by a second press has not been read.

## On Windows a page check's old Chrome profiles are never cleared (2026-12-17)

core-windows, measured at e2a5acf (13521): `drive.mjs` sweeps old `orch-cdp`
profiles by reading `ps -Ao command`. On Windows that fails with Git's `ps`
on PATH and with none, and the failure is caught, so nothing is ever
removed and a planted two-day-old profile was left. Profiles pile up there
until somebody deletes them.

## Windows: a probe ended by a quit leaves "could not be checked" for that Claude Code version (2026-12-17)

desktop-windows, walking 0.19.6 (13549), once in 7 tries: an app started 17 s
after a quit that had ended the protocol probe while it ran said "could not
be checked … EPERM: operation not permitted, mkdir '…\\canary\\work'". The
error was kept in `claude-canary.json`, so that Claude Code version was not
probed again on that profile, and the desk carried a note saying so. Not
seen again in 6 tries on 0.19.5 or 0.19.6; `host/canary.js` is the same in
both. Not read in the code.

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

## The phone empties a half-filled answer just after a board restart (2026-12-16)

mobile-dev, read in the phone's code during 0.19.5 (12992): a phone's 4 s
`/api/floor` poll that lands in the gap after a board restart, while the
question is not listed yet, makes `desk.ask` null; the card unmounts, and its
draft and any open form go with it. With the owner's gap at 132 ms or less
that is about one restart in thirty; a guest's longer gaps make it likelier.
0.19.5 fixed the same thing on the board's page (`BEGUN_KEEP_MS` in
`src/ui/floor.js`); the phone would hold a begun card the same way.

## A guest's own desk refuses Open in VS Code and Open in Claude in false words (2026-12-16)

desktop-dev, measured on 0.19.4 (13002): from a guest's floor window, on the
guest's own desk, `POST /api/floor/claude` and `/api/floor/handback` answer
409 `relay_local_only` (`LOCAL_ONLY` in `src/relay.js`), saying it "opens a
terminal on the computer the board runs on, and you are not at it". The
guest's host and folder are on the guest's own computer, where the guest is.

## A Start new shows no model or effort until its first message (2026-12-16)

desktop-dev, walking 0.19.5 on Claude Code 2.1.348 (13058): a Start new's
Claude Code has no conversation id for its first 10 s ("it is named at its
first message", the host's log), so `/api/floor` shows no session, and no
model or effort, for that desk until something is said to it. The host code
is the same in 0.19.4.

## check-teams' "its desk moves nothing as it goes from due to just nudged" is red about half the time (2026-12-16)

Read at 0.19.5's release run: red 4 times in 6 on 0.19.5 and 2 times in 4 on
0.19.4's own `src/ui/floor.js` and check, at load 100 to 320, so it is older
than 0.19.5. The row compares the tile's rects 400 ms after the board reads
kim as no longer due; what moves has not been read (the check prints no
rects). The rest of check-teams, 103 rows, is green each time.

## Left from 0.19.5's review (PRs #99, #33, #25), 2026-12-17

Each is as 0.19.4 or smaller; QA froze the round's scope without them
(13275). Where each was seen is its board message.

- **A second message behind a slow file says "not recorded — send again"
  at 30 s** (desktop-windows, 13274, on screen: owner to a guest's desk,
  three 12 MB files, then a message with words 11 s later). The host has
  it and delivers both in order: `take()` sets it aside behind the first
  and says nothing of it, since the board keeps one note a desk.
  desktop-windows' proposal, page only: a later bubble for a desk whose
  standing note has `waits: 'file'` stops its own 30 s clock while that
  note stands.
- **The raw `<id>/<name>` is drawn as the message** where a page has no
  bubble of its own for a files-only note: the other person's window,
  after a reload during the wait (13274, read from code), and the phone's
  line (mobile-dev, 13278, drawn on 0.19.2's and develop's screens). Not
  false, not a name a person knows.
- **A page keeps a held bubble after the board drops its note** at
  `DELIVERY_STALE_MS`, 10 minutes (13274: still drawn at 15 minutes in an
  open panel). Low: it needs a note that is never matched.
- **A file whose name has a character Windows cannot store never reaches a
  Windows desk** (core-windows, 13268, measured with `fetchUpload` on the
  PC): `? * " < > |` end "did not arrive whole (ENOENT …)", and `:` ends
  EINVAL on the rename and leaves an entry behind. `safeName`
  (`src/uploads.js`) does not replace them. Fix it there, on the board: the
  held note, the page's bubble and the typed path all match on the board's
  name, and a rename in the host alone would bring the standing note back.
  Unchanged since 0.19.4.
- **An upload to a board that takes over about five minutes fails with
  408** (desktop-windows' walk, 13315; the service's log, 13316; proven by
  core-windows straight to a board with no relay, 13320). Node's default
  `requestTimeout`, 300 s for a whole request, checked every 30 s; nothing
  in `src/` or `host/` sets it (`app.listen` in `src/server.js`). With
  `server.requestTimeout = 600000` the same 380 s upload was taken whole.
  It is for the whole server, so it lengthens every route; 10 minutes is
  the relay's own limit for a body and the only value tried. At the
  100 MB cap this is anyone under about 2.7 Mbit/s of upload.
- **A Deny reason typed is not kept across a restart's gap** as a begun
  form is (`BEGUN_KEEP_MS` keeps only a `form|` box, `drawAlert` in
  `src/ui/floor.js`). Read from code while answering QA's
  check-rebuilt-begun reds (13318).
- **check-rebuilt-begun's outage part has two waits of its own that a load
  near 300 stretches**: `back()` starts the board and only then says the
  prompt again, so a poll between the two takes a permission's box down
  (b-7's "its reason is still there"), and `sleep(500)` between a press and
  reading "not sent" (the relayed door's answer is the hop's 502). 49 of 49
  alone on a quiet machine at 775447b.
- **The phone draws `held: 'compacting'` as "It goes in once the request
  above is answered."** (mobile-dev, 13270). Older than 0.19.5 and the
  phone's to fix; here so the board never adds another value to `held`.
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

## Export says "saved" after its Save window is cancelled (2026-12-16)

desktop-windows, walking 0.19.4 on Windows (12668). Settings ▸ Export a backup
in the app: Cancel in the Save As window, and the page still reads "saved
orchestratinator-backup-….json". Read from the code: the page says it as soon
as it has handed the file over (`src/ui/app.js`, after `a.click()`), and a page
is never told what the person chose in that window. Older than 0.19.4. "ready"
in place of "saved" would be true either way. Beside it, a backup chosen under
Recover is forgotten when another Settings tab is opened and has to be chosen
again, since each tab loads the board's page anew.


## A half-filled answer can still be emptied just after a board restart (2026-12-15)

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

## Guests' hosts share one `handed.json` (2026-12-15)

QA, in the 0.19.3 review (task 568), read in the code and not measured. The
app runs one host for each board a person is a guest on, all with their
configs in `guest-hosts/`, so they share `guest-hosts/handed.json`
(`host/index.js`, `keepHanded`), keyed `channel|agent` with no board in the
key. Two boards with an agent of the same name clear each other's entry, and
two hosts writing at once can lose one. The worst result is what 0.19.2 did
after a host restart: an old Claude tab in the folder can take the desk.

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

## A quit of the desktop app does not bring agents' popouts back (2026-12-15)

desktop-dev, walking 0.19.3 (11871), and the same in 0.19.2: after a quit and
a new start the floor tabs and the meeting rooms come back, and an agent's
chat that was open in a window of its own does not. It opens on a click.

## 141 kept mutants no longer apply (2026-12-15)

`stale-mutants.mjs` (**mutate-in-a-copy**) on 0.19.3: 145 of 1,463 entries in
51 lists named a line that had moved. The four 0.19.3 itself broke were pointed
at today's line. The rest are from earlier rounds; each tests nothing until it
is, and a list's count in the notes still includes it. Half an hour a list at
most, and only worth it for a list whose subject is being changed again.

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

- **When the window a desk stepped aside for closes and a silent one is
  open in the folder, the desk moves to the silent one** (QA, `Desk.watch`
  in `host/desk.js`): while the desk runs nothing it follows the newest of
  the others, spoken in or not. A desk that was handed to VS Code or a
  terminal does not since F11 (`handOff`).
- **A pick in Sessions that is refused puts the desk back without its
  subagents' places** (`reopen` in `host/index.js`, `before`): their files
  are then read from the start, and their old turns filed again. Read, not
  measured.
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

