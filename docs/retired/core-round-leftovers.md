# Core: owed lists and "not shown" lists out of the notes

Moved here on 2026-12-27, word for word, from the file named above each part.
Nothing here is a list of work. What was still open went to Jira, project OR,
the same day; the rest was closed in a later round. A line that reads "owed",
"next round" or "not shown" was true on the day of its round.


## From `docs/agents/rounds/0.17.0.md`

- **Owed from QA's review of #72** (its PR threads have the detail):
  `before=` paging on `/api/floor/turns` walks the index from the newest
  turn (39 ms a read on a 300,000-turn desk, and `/meeting/turns` runs it
  per desk); no test:service row for `meetings[].asking`; the phone-only
  refusals `in_meeting`, `bad_to`, `meeting_empty`, `meeting_ended` are
  asserted only in mobile-scratch-board's check, which `npm test` does not
  run. Done since the merge: pop-scale in the release pages, check-relayed
  in front, the CDP step-over.


## From `docs/agents/rounds/0.17.1.md`

- **Owed from QA's review of #73** (5 threads, each answered "next round"
  with a plan; the threads have the measurements):
  - `oldestUnread` runs for every `GET /api/floor`, phone or not (+14 ms at
    today's sizes, 951 → 1644 ms on a synthetic 300k-message board). Run it
    only when `needs` is read, and fold `MIN(m.id)` into `unreadCounts`.
  - The startup clean-up in `src/db.js` (deleting old SIGTERM/143 error
    turns) has no test: each of its three statements made inert stayed
    green. Seed a 0.17.0-shaped database and assert deleted, rewritten,
    kept, and idempotent.
  - Nothing pins that a starting turn clears only an error, never a
    standing prompt (`clearDeskError`'s guard widened stayed green).
  - A Claude Code that crashes on every start now shows only quiet lines
    saying "the next message starts it again", which is false for a loop.
    Proposed: a second `agent_exited` soon after a start stands as an error
    of its own code, measured first on a real host.
  - Release notes: the wake give-up is said about 5 min after the third
    try, not at once; 24 host codes no longer make a red desk
    (`PASSING_ERRORS`); errors filed under 0.17.0 that now count as passing
    stay red until the desk's next turn.
  - Still owed from earlier: whether a host-run `-p` desk fires StopFailure
    on a real API error, `before=` paging on huge desks, and `npm test` rows
    for `in_meeting`, `bad_to`, `meeting_empty` and `meeting_ended`.


## From `docs/agents/rounds/0.17.2.md`

- **Owed from QA's review of #75** (each thread answered "next round" with
  a plan): the 15 s per-host auto-nudge spacing held by no row; turning off
  on archive held only by the pure test; `unseat` drops an on row with no
  `autopilot.off` audit line; a team-wide on includes the viewer's hidden
  desks (an on/off pair in the feed per press); the away clock is in
  memory and counts too few operator acts; `test:autopilot` dies in a
  fresh clone without `data/` (done since, uncommitted). And the mid-turn
  `working: false` reading above, which `autopilot-probe.sh` shows every
  run.


## From `docs/agents/rounds/0.17.3.md`

- Left for later by his pick: the test-only gaps, a crash loop's error
  state, StopFailure on a real API error, the 8 h away pause on a real
  board, the guest-view shots. 

- Owed from QA's review of #76 (threads answered "next round", each with a
  plan): a held desk's line label uses `host_id`, not the host's name
  (`src/ui/floor.js:3316`, `aheadOf`); `operatorSeen` counts a guest's POST
  as the owner present, and its ≥400 and touch/hold exclusions are unpinned;
  `setProfile` writes by agent name across floors, so a guest can name an
  agent that exists only on the owner's private floor; no page check holds
  #74 (`messagePlan` is held by `test:floor` only); the probe's never-taken
  path is read from code, not seen red; a machine that already kept
  2.1.332's false alarm in `claude-canary.json` shows its line until × or
  the next version, because `canaryCheck` keys a kept result on the
  Claude Code version alone (site-designer's note: key it on the probe's
  own checks too, so a changed probe re-runs). #74 was measured on a real 2.1.332
  (22 of 22: a room message to an asking desk held, delivered once after
  the answer, the bell refused `asking`); a hook-raised prompt's refusal was
  not, and rests on `test:floor`. And a board log line per refused relayed
  request (`refused <role> <METHOD> <path> <code>`): production logged two
  POST relay 403s that night (01:39:16Z on 0.17.2, 01:44:22Z on 0.17.3),
  and the board keeps no record of a 4xx or of who sent it, so which route
  refused them could not be read (QA accepted it for next round).


## From `docs/agents/rounds/0.17.5.md`

- **Owed**: the phone on a device for the lost race, `you`, dark and
  Android (mobile-dev); a fixture for `answer_by.you: true` (a guest named
  as the owner); `mutants-autopilot.suite.json` repaired to apply (24 of
  24: five entries rewritten to the code as it is, three that broke
  0.17.2 rules 0.17.3 reversed removed) and not rerun since.

- **Owed from QA's round:**
  - A guest's chat "nudge" with a file attached goes out as "From
    X:\n\nnudge", which `fromOf` still reads as the old bell form, so the
    page may draw a message with a file as a bell.
  - `answer_by.name` is null on a board the relay never said hello to; the
    page says "its operator". It is only a scratch board's case: a real
    guest arrives through the hop, which says hello.
  - The app's board log (`~/Library/Application Support/Orchestratinator/
    logs/board.log`) carries no time on any line. So a relayed 403 that
    production logged at 21:41:58Z on release day could not be placed. Its
    refused lines that day were all "refused guest POST /mcp 400", in pairs
    and with no code, and no relayed 403 at all. Owed: time on each board
    line, as host/log.js has, and the MCP transport's reason on a 400.


## From `docs/agents/rounds/0.17.6.md`

**Owed, next round** (answered on #79's threads): L1, a background
job masks real work on the desk (site-designer's ruling first); L2, a Bash
call's wait counted while its permission stands; L3, folders grouped by
`.toLowerCase()` on a case-sensitive host (src/floor.js:1763, src/tools.js:58);
L4, a possible session-notice loop with a crash-looping sibling, and a
`/exit` between two crashes counted as two in a row (host/desk.js:337);
`workedAt` only rising, so a future-dated record hides later errors until a
restart; and a slow-clock guest missing from presence until its clock passes
a cut (clamped on the safe side, narrowed by service v28's grant notice).
All of these were closed in 0.17.7 ("The 0.17.7 round", the owed list).


## From `docs/agents/rounds/0.17.7.md`

- **Owed to 0.18.x** (costmo's deferral by dialog, QA 7547):
  - An outside (terminal) desk still gets `turn_state` idle at each
    registration (host/index.js, register()). It should send none for a
    desk whose process isn't the host's.
  - J5: the idle on a mid-turn exit (host/desk.js, the exit handler) has a
    row whose 0.7 s heartbeat also rescues it, so the row reads the pair,
    not the line.
  - J8 and J9 in check-listwin: a held-elsewhere close, and a running
    meeting's Resume with no window here (QA's reader checks in its rig).
  - `hostSkew` is empty after a board restart until each host's next
    registration.
  - Carried from his 0.17.7 ruling: leadOf's transit credit, and L2's
    fallback.


## From `docs/agents/rounds/0.17.9.md`

- **Guest desks lose their tools every ~17 minutes when idle** (found on
  the App Review board, owed to the next release). `sweepIdleSessions`
  (src/server.js) closes an MCP session 15 min after its last request
  (`SESSION_TTL_MINUTES`). It skips only a session with a request in
  flight or an open GET stream, and a local Claude Code holds that stream.
  A guest's desk reaches the board through the hop and the service's
  relay, and no MCP GET stream is held over that path: the service's
  longest relayed request in two hours was 1.85 s. So an idle guest
  desk's session expires, `reconnectDue` asks its host 20 s later, and
  the conversation gets an amber "the desk's tools had lost the board"
  line each time. Fix one side: keep a live guest host's sessions
  warm, or hold the stream end to end. A 22-minute cadence seen overnight
  is not explained. site-designer's ruling for the phone: a reconnect the
  host made by itself is one quiet line, and repeated ones collapse.

- Also owed, from the same board: a guest floor window left open loops on
  401 `session_required` and never signs in again (the desktop app's), and
  the app's tunnel re-dials whenever the account's phones change, so a
  reviewer's own pairing can cause one ~250 ms cut (the desktop app's).


## From `docs/agents/rounds/0.17.11.md`

- **Owed to 0.17.13, as its first items** (QA, 9090; deferred from 0.17.12 by costmo's ruling, QA 9152). **All closed in 0.17.13** ("The 0.17.13 round", above):
  - Take a desk (`POST /api/floor/desk`) still refuses a CJK agent or floor
    name with `bad_name` (`src/floor.js` near 6850, words near 1395). It
    should take the wizard's fallback.
  - A non-Latin title can take another team's number: the first "Команда"
    reads "Команда 3" when `team` and `team-2` exist (`src/team.js`
    `teamPlan`).
  - #82's three Lows: the never-seated query's version cut (`src/db.js`
    near 507); the unmake ahead of the closed-wizard path
    (`src/ui/team.js` near 609); a Windows team folder under a OneDrive
    Documents (`host/index.js` near 1482).
  - Rows for the team route's `old_host` 409 and an agent's -2.
  - `several` in `refusalOf` (`src/ui/app.js`) read as `used >= total`
    (service.tunnel v32.1), the defensive form.
  - check-relayed read "Your license is on" after the page said "seat",
    four rows red and one passing vacuously. It reads "seat" now (45/45
    after the merge).
  - From 0.17.12's QA round (QA 9162): a phone's "last seen" words
    disagree between the header's popout (active for 90 s, then "2 min
    ago") and the desktop app's Settings ("Used 1 minute ago").


## From `docs/agents/rounds/0.17.14.md`

Owed to 0.17.15 (answered on #85's threads and to QA on the board).
**All closed in 0.17.15** ("The 0.17.15 round", above):
- L1: `agent: ''` or whitespace on `/meeting/lead` turns the lead off with
  200. Refuse it; only `null` or a missing key means off.
- L2: a board restart before a reroute's deny is delivered reroutes it
  again (two messages, two lines, two notes). Keep rerouted request ids
  in the database.
- Info: `passLeadMail`'s `unreadFrom` counts unread mail from those
  senders on the whole floor, not this meeting's (after a restart a lead
  was told of 8 messages from earlier meetings).
- Still owed: a real-Claude-Code probe of the reroute in core.
- costmo's item (QA 9415, list only until 0.17.15 opens): the room
  window's lead select takes less space. No lead: the flag alone in a
  square outlined button the height of End meeting. A lead: the flag and
  the agent's name. The grey and blue colouring and the behaviour stay;
  only the footprint shrinks. The spec is site-designer's.


## From `docs/agents/rounds/0.17.15.md`

Owed to the next release, 0.17.16 (costmo, 2026-12-09, first "0.17.16
is likely to be 0.18.2 instead", then the same day "We'll probably do a
0.17.16 release before 0.18.x comes in"; 0.18 bumps with Linux desktop
support; QA's round record holds the same 8; nothing is lost in any):
- After a take onto a new floor the page lands on all floors
  (`floorOpenDesk` without `follow`; since 0.17.14 or before).
- A meeting's Resume on a busy participant says the Sessions dialog's
  words (src/ui/floor.js, the resume step's refusal). site-designer's
  (9639): drop "<persona> was not reopened:" for the busy codes and say
  "Bo has a job running. Press Resume when it's done." / "Bo is waiting
  for you. Answer its question, then press Resume." Other refusals keep
  "<persona> was not reopened: <error>".
- board.mobile's sessions refusals line lacks `waiting`. The phone's own
  `waiting` row (parked by mobile-dev) needs the resume wording, since
  its Sessions switch is a named resume.
- The single `/reopen`'s `working` sentence names the agent id, not the
  persona (pre-existing).
- A lead said "away" under 0.17.15's patch D and removed after the
  upgrade is not said (meetings open across the upgrade only).
- A working desk with a stale background-job report answers `waiting`
  where `working` is meant (only the words differ).


## From `docs/agents/rounds/0.17.16.md`

- **Owed**: QA's I5 row (an expired code, re-invited, still says
  join_expired), and the service accepting a hand-made sign-in to a guest
  board (QA's, 0.17.17 or later).


## From `docs/agents/rounds/0.18.2-linux.md`

- Open for the Linux session: a password-login VM (the keyring branch;
  `create <vm> --password-login`, never run), a desk taken on a VM (Claude
  Code there needs a person's browser sign-in), x64, the AppImage's
  self-update, a Linux build on GitHub's runner, tray icons.

- **Owed to the 0.18.2 release round** (costmo calls it):
  - the full chain and the release pages at the final commit, then
    desktop-dev pins core to that commit's full SHA, rebuilds the arm64
    AppImage at 0.18.2 and reruns the installer walks on Ubuntu and Fedora
    (about 20 min);
  - the desktop's gate and `test:packaged` on macOS (forge.config.ts and
    check-packaged changed), and the Windows build by its workflow;
  - `release:linux` with the CDN base, then publish, on costmo's word;
  - after his push, `linux-x64-check.yml` on ubuntu-latest (blocks
    nothing: x64 was proven under qemu);
  - the landing page's Linux block (site-designer's words, COPY.md §2) is
    theme-developer's, at release, in a later session.

**Owed to 0.18.3, core's part** (closed in 0.18.3):
  `docs/marketing-facts.md` near 172 and `docs/backlog.md` near 174
  described Linux as not supported. The rest of QA's list for 0.18.3 belongs to the desktop
  (release-linux reads the runtime before ensuring it; its `build.json`
  commit is empty) and to the service (a Forget timing row).


## From `docs/agents/rounds/0.18.4.md`

 Owed to 0.18.5, by his ruling
(all closed in 0.18.5, above):
- **A desk bound in local scope that a git repository later appears above
  has no board tools.** Claude Code files local scope under the repository's
  root and finds no entry there. His appideas-marketing team after `git init`
  at the team folder, 2026-12-10: every desk read "Server not found:
  orchestratinator". `bindOwn` runs only at bind time, and a re-take cannot
  heal it (`claude mcp remove` resolves to the root). Moving `.git` away is
  not a remedy (his ruling). The started fix, untested, is saved at
  `~/.orchestratinator/coordinator-owed/0185-inrepo-wip.patch`: at each
  start the host writes such a desk a binding file from its own entry
  (`seatConfig`), and test:host's stand-in reads local scope by repository
  root. Leave and rename for such a desk still go through the CLI. Heal one
  of his desks first and prove it with whoami before the other five.
- check-attention's row "in a browser it polls nothing of the floor" is
  stale: 0.18.4's board-view bells read /api/floor through the attention
  poll, so a browser's board tab does too (inert there). QA accepted the
  test-only patch, `~/.orchestratinator/coordinator-owed/check-attention-0184.patch`.
- docs/backlog.md: F2b, F1b and the teamRenamed second guard; board.mobile's
  "renamed ids" wording, then `scripts/contract.mjs set board.mobile`.


## From `docs/agents/rounds/0.18.5.md`

- The next round's core items are in docs/backlog.md, "Left from 0.18.5's
  review (PR #91)". Mutants:


## From `docs/agents/rounds/0.19.2.md`

Left for the next version, by coordinator's call: **on Windows a quit of the
app ends the host at once** (the app's SIGTERM is a kill there), so the
host's own stop never runs and a command an agent started runs on. The host
already listens for `{type:'stop'}`; the app never sends it. One leftover on
the floor goes with it (docs/backlog.md). 

 Left for the next version: the desktop's own Resume has the two-reopens
slip too (`meetingResumePlan` in `src/ui/floor.js`), and `bounded` answers a
failure when a program ended well while a child held its pipe
(docs/backlog.md).


## From `docs/agents/rounds/0.19.5.md`

 The phone has the same gap and keeps it
  (`docs/backlog.md`).

- check-teams' "moves nothing … due to just nudged" is red about half the
  time on 0.19.4 as well (`docs/backlog.md`).

**Not measured**: C5 in the app (Sign in opens the system browser on
costmo's screen, and the app gives the host no stand-in), and Windows
(waiting on a PC when this was written).

 What is left is in
`docs/backlog.md`, "Left from 0.19.5's review".


## From `docs/agents/rounds/0.19.6.md`

## Not shown

- Any real phone on this build; the cellular line on a real cellular
  connection (costmo's iPhone, by TestFlight: "Send it, I'll look later").
- A page's send through the relay losing its answer (`docs/backlog.md`).
- On Windows: a press on the tray's Quit, a quit with a desk mid-command,
  Squirrel's own install. On Linux: 0.19.5's own desk across the update.
- sessions-probe's 1b saw no command wait in its one run; cause not read.


## From `docs/agents/rounds/0.19.8.md`

## For 0.19.9

`docs/retired/private/0.19.8.md` (private) has the list: F6's Recover half, P1–P3, P5, P6,
P8, P9, P12, P16, P18, F5, R2, G1, G3, D2, D5, D7(c), the updated
install's icon, a paused guest's "The board isn't answering", and a
files-only note behind a leftover desk.

Also owed: 60 scripts in core's skills still stop what they started by
`pkill -f` on a command line (the page check runners' headless Chrome by
`remote-debugging-port=$CDP`, and others). CLAUDE.md's rule says by pid;
each is changed to keep its own pid when it is next used, and run once
after. `command grep -rl 'pkill -f' .claude/skills scripts` lists them.


## From `docs/agents/rounds/0.19.9.md`

## For 0.20 or later

`docs/backlog.md`, the entries dated 2026-12-20.


## From `docs/agents/rounds/0.19.10.md`

- **Owed, for 0.19.11 by QA's list:** K5's expired window
  (`OLD_RENEW_MS`, 30 s) has no row. It needs a 30 s wait or a clock the
  test can set.

 A fix is owed to his word (desk-process.md, the
  canary bullet).

## For 0.20 or later

`docs/backlog.md`. Nothing was added to it in this round. The foreground Git
Bash sleep that outlives a desk's end on Windows went into the existing
Windows background-work entry, by costmo's ruling.


## From `docs/agents/rounds/0.19.11.md`

**Left open, each with its owner** (in `docs/retired/private/BACKLOG.md` (private)): what
only production can show, after QA and his deploy (the service's log
reads, membership's database version, the site re-crawl and PageSpeed);
what needs the signed build, after QA's GO (New Team's Allow prompt, his
window drag, the suite against the notarized app); the installer's
Light and Dark shots and a scratch sign-in on the mini, at his sitting;
Glama's category email; the first live plan upgrade; the GitHub Release.


## From `docs/agents/rounds/0.20.md`

(The files still say 0.19.12: costmo names the number when it goes live.)

 No released app reads the
list, so nobody can install them before 0.20.0.

**Before 0.20.0 is out:** "Left for the 0.20.x release", at the end.

## Not shown

Kubuntu, Fedora and x64 Linux; Safari itself, only its engine; an https
list read from inside a container; a Claude Code other than 2.1.357; the app's own updater
bringing this build (the same version number); a real phone
drawing an add-on's permission (released builds 0.17.9 to 0.19.12 draw and
answer one in Jest's iOS side, mobile-dev, 19829); Jira with more than one site, a service desk, or an organisation
whose administrator must allow the connection.

Since read, 2026-12-25: Jira 1.2.0 from the real address, on the tree's board,
host and page, up to Atlassian's login (`real-list-walk.mjs`). The signed
Mac app added it from there too, hidden (desktop's notes). Nobody has signed in
with 1.2.0: "Left for the 0.20.x release", below.

## Left for the 0.20.x release

- costmo names the number; the files still say 0.19.12.
- `npm test` whole and the release page checks, at the final commit; the
  packaged build; the user paths (CLAUDE.md, "A release round starts only
  from"); the service's deploy; a phone release.
- With costmo's sign-ins, once, in a packaged build, after a hidden rehearsal:
  Jira and Trello signed in; Linear's prompt for an issue from a template; Pages
  and Databases, signed in, on a floor with a guest; Check now.
- The four, and Trello, read from the real list on core's own board, host and
  page (`real-list-walk.mjs <folder> <id>`). QA read the four back with the
  app's reader only.
- Trello's real sign-in on Windows was never shown.
- costmo deletes the test items at the four services
  (`docs/retired/private/0.20-four-addons-for-costmo.md` (private), step 4).


## From `docs/agents/rounds/0.20.2.md`

## Not shown

- A real limit from Claude ending under the rule: the records were staged on
  real transcripts, in the shape read from 137 real ones (2.1.332 to
  2.1.358).
- A desk already on a limit when 0.19.12 is updated is not restarted by
  the rule (measured, `autopilot.md`); left as it is.
- sessions-probe's notice rows read NONE on 0.20.0: the probe read
  `/api/floor/turns`, which hides `other-sessions` lines since 0.19.12. It
  now reads the board's database.
- Whether a `-p` desk is told of a limit by a `rate_limit_event` record
  before the error.

Left for the next version, each in BACKLOG.md: A2 (the larger parser before
the key on /api/host/events), A3 (bidi and zero-width characters in a name),
A4 (Windows device names in an archive, not run on Windows), A5 (a flooding
connector's memory in the host), P1 (`limitDone` is in memory), P2 (a reset
with no zone), P3 (an author's address is not checked in the page).


## From `docs/agents/rounds/0.20.3.md`

## Not shown

- A real agent on Linux, KDE and x64; macOS's own save dialog under a
  person's hand.
- A signed-in listed add-on's tools on 0.20.3.
- The new routes through a real relay.
- A backup file from a released 0.20.2 board (none was kept).
- An API key sign-in's tokens.
- On the PC: one symlink row (it needs elevation), a real agent through
  the upgrade, Restart to Update pressed.

## Left open

- With no plugin hook reaching the board, a desk stays `awaiting` after an
  Allow and Stop is refused 409 until the turn ends. 0.20.2 does the same.
  Seen once, 32 s, on the PC, whose plugin was 0.15.1's.
- One press can still bring about five save dialogs in the app, a second
  apart.
- `verify-backup-file.mjs` reads two reds on every version: its own
  `GET /api/floor` adds rows before the re-export.
- A kept connector can outlive a host that crashed: the `exit` handler does
  not end it (read, not run), and a zone change before the next start hides
  it from the sweep (QA's H2 and H4).
- A work row names a computer the board has no row for by its id, and a cut
  row's end has no milliseconds.
- The H1 row in `test:addon-host` has not run on Windows since it changed.
- Known and left, on no card: a backup past 512 MB needs another file
  format; old spans are pruned only at a start or while a reading add-on is
  added; a `RESTORE_BODY_LIMIT` under 1 MB is refused as "larger than 0 MB".

Cards, project OR: 82 (kept connector), 83 (work rows), 84 (the desk that
stays asking), 85 (`verify-backup-file.mjs`), 87 (the Windows row).


## From `docs/agents/rounds/seat-packs.md`

- **Owed before core 0.17.10 ships; core's half closed in 0.17.13 (the defensive `used >= total`; no sentence of its own for a seat free)** (QA 8829; desktop and phone owe
  the same): service.tunnel **v32.1** (QA's F3 on service #12) withdrew
  "all in use" for `seats.total > 1`. It holds only when `seats.used ==
  seats.total`. With a seat free, `license_elsewhere` means the board is
  another computer's, so use that computer's app. `refusalOf` in
  `src/ui/app.js` still sets `several` from `total > 1` alone. The fix:
  `several` needs used == total, plus a used < total sentence
  (site-designer's words, asked for when that round opens) and
  check-relayed rows. Read the service's own contract file
  (`../orchestratinator-service/docs/contracts/service-tunnel.md`, "v32.1")
  before building. The board's copy may lag.


## From `docs/agents/live-instance.md`

- **Backlog from that day, not built**: a meeting room should survive
  closing the app or the floor it came from (`docs/backlog.md`, with what
  each repo's half is).


## From `docs/agents/desk-process.md`

 **Several
  hosts on one machine trip each other's probe** (2026-12-21, the review
  mini, 2.1.349). Its reviewer and guest hosts started together, each
  probed, and each saw the shared `~/.claude/settings.json` hash change
  under it (198b→3c1e, then back again), so both reported 1 of 32
  differently. The guest's own host passed 32/32. The result is kept per
  version, so it does not come back, but the card stays in every
  conversation already open. Not fixed: owed to costmo's word
  (`rounds/0.19.10.md`, "The phone's store session").


## From `docs/agents/mobile-board.md`

  - **An agent stands as an error only through the StopFailure hook.** The
    transcript's `isApiErrorMessage` record files the error turn and sets
    no state, so on sim1 a record appended by hand made a turn and no row
    (the first recipe given to desktop-dev, and wrong; the hook's body
    posted to `/api/ingest` made the row). **Owed, not measured**: whether a
    host-run `-p` desk with the plugin fires StopFailure on a real API
    error. If it does not, a real usage limit shows in the conversation and
    not on Needs you, and the relayed error turn would have to raise the
    state itself.


## From `docs/agents/windows.md`

 Not measured: a locked screen, two monitors.


## From `docs/agents/add-ons.md`

The card is
`docs/retired/private/OR-5.md` (private), the round's rulings `docs/retired/private/0.20.3.md` (private).


## From `docs/agents/attachments.md`

Left as it was: after 30 s of silence the desk whose file is slow still reads
"not recorded — send again" while its message is only waiting
(`docs/backlog.md`).


## From `docs/agents/autopilot.md`

- **Owed**: a guest's view was never shot. (The page's count of a
  just-nudged agent follows the board's `due` since 0.17.4.)


## From `docs/agents/asks-and-notices.md`

Not measured, and left: whether the restart above is needed at all, and
`claude auth login` started from a launchd host on a real desktop (the
app's own run of it is measured). The first real sign-out on his machine
answers both. 


## From `docs/agents/moving-and-releasing.md`

Not measured: a chat held in an editor across a release (it followed a
rebind on one instance in 2026-09; a change of address is the same
re-read, unwatched), and a host being left that runs an older build.


## From `docs/agents/floor-and-desks.md`

 A parallel or per-desk host queue
  was not built here; it would be a host change.

## From `docs/service/plan.md`

 A second session for a
folder bound to another instance is not built yet.

## Where M3 stood when the round paused (2026-11-26 03:00Z)

- **Proven, live on https://orchestratinator-dev.ngrok.dev:** service.tunnel v16. Real SendGrid email: the key is checked at startup, and every send logs its outcome and message id. Sign-in by email works for any address (decision 31): a link sent to a real inbox (`.claude/skills/measure-a-real-window/real-inbox.mjs`), its page 200, and the redeem made the account (`new_account: true`). The tunnel is part of `make dev`.
- **Built, not yet walked by a person's path:** desktop-dev's rebuilt Settings ▸ Service pane (email + **Email link**, a code box, a name only for an invitation, a name prompt for a new account). costmo stopped at try-m3.md step 7 on the old pane.
- **Next, before costmo sees anything:** walk try-m3.md exactly as written, in the real app, with real-inbox addresses, a screenshot of every screen judged as he would (4718). desktop-dev's session needs costmo to allow real-inbox.mjs. Then a fresh reader, then costmo's Mac Mini walk.
- **Also done tonight:** a guest's desk starts reading at the newest message when its name becomes that guest's (desk_operators.start_cursor; test:service, mutants-guest-cursor.suite.json). "Get the app" on staging's /orchestratinator/.

**The plan from here** (costmo, the same day):
1. **A UI/UX round.**
2. **Hide the paid features for a soft launch.** In the app, that means
   Settings ▸ Orchestratinator service, Share my buildings, the
   invitations, Join, and anything else that names the service or a
   subscription. On appideas.com, it means the plans, store and sign-in
   pages. Hide them in the build, not with a setting an operator can switch
   (costmo's rule: one system, no operator choices).
3. **A full QA round on staging**, then a release without paid features.
4. **Then back to subscription testing** and sharing in our own
   environment, then the service's own launch.

**Carried, so it isn't lost:**
- **At the QA round (step 3):** desktop-dev's unrun mutation proofs.
  - 11 cover the v17.1 account-wide list and the hidden-launch guard
    (`stayBehind`). 9 of 18 were caught before the walk paused them, and
    none survived.
  - The busy treatment's mutations (`busily`, the 30 s
    `SERVICE_TIMEOUT_MS`) haven't run yet.
- **When the dev service is next restarted:** service-dev's Join-retry fix
  (migration 010) goes live.
  - What it does: a redeemed code is kept for 10 minutes with its computer
    name, so a Join retried after a client-side timeout gets 200, not
    join_invalid.
  - It's built and gated, and not yet live. It proves nothing new and needs
    no walk of its own.
- **At subscription testing (step 4):** the walk items not re-walked since
  v17:
  - files between the two computers;
  - a meeting room across them;
  - Replace Key;
  - Town's people limit;
  - cancelling and renewing the plan (lapse, then restore).
  Each was walked before v17, and walk-the-service's scripts are the
  starting point.
- **At the service's launch:**
  - deployment at DigitalOcean (orchestratinator-service/docs/DEPLOY.md,
    applied by costmo, decision 19), with the hostnames of decision 20;
  - a SendGrid production sender;
  - real Stripe prices (decision 22's placeholders go);
  - membership's plugin and theme 2.13.0 on production (the email's
    Get-the-app link needs that theme's section);
  - an app release pointing at api.orchestratinator.com, through the usual
    QA, signing and publishing round.
- **Later:** the designer's round on the store and app pages. The brief's B
  and C come after that: your own board from another device, and from
  app.orchestratinator.com. The relay under both has been built since M1,
  but neither app exists yet.

**Added by service-dev (msg 4832):**
- **At the QA round:** the service's full `make prove`, about 383 mutations
  run headless, against the code as it stands after the UX and clean-up
  round. So far only the changed code's mutations have run, and all of them
  passed.
- **The soft launch's own check (desktop-dev and coordinator):** the build
  with the paid features hidden makes no call to the service. There's no
  sign-in prompt, no tunnel dialled at startup, and nothing that names
  orchestratinator-dev.ngrok.dev.
- **At the service's launch:**
  - DEPLOY.md covers the console secrets, orchestratinator.com's DNS and the
    Cloudflare traps.
  - Measure App Platform's limits on the tunnel, on streams and on request
    length on the first deploy.
- **Known limits, not scheduled:**
  - The service runs as one instance, because tunnels live in one process's
    memory.
  - A board left behind by a reinstall is listed as offline, and nothing
    deletes it yet.
  - The router's 404 and 405 answers are plain text.
- The dev service stays up on costmo's Mac for our own testing.
  service-dev's `make dev-down` stops it.

**appideas.com at the soft launch (theme-developer, msg 4833):**
- The theme ships with the soft launch. Its Get the app section is free
  downloads only, so the email's Get-the-app link isn't held to the
  service's launch.
- The Plans band (`#plans`) leaves the build: theme-dev drops
  `service-plans` from the section order for the release. Production would
  hide it anyway while it has no plan products, but the build doesn't rely
  on that.
- The open-source paragraph (`oss.body`) is the one theme string that names
  the relay. It goes back to the free-app-only wording for the release, or
  to the designer's.
- Recorded in neve-child's CLAUDE.md, "The service store bands".

- **Where the round stood when costmo came back** (2026-11-28 00:40Z).
  Every part of the brief is built and has been walked on the dev service
  and staging in hidden scratch apps:
  - coordinator's end to end (walk-the-service, extended);
  - desktop-dev's License walk.

  The first walk found four faults in the app, and all four were fixed and
  walked again:
  - after a pause and a resume, the guest session took 5 minutes to come
    back (now 31 s);
  - ⚙ in a guest window opened the wrong page;
  - the board button's name didn't say whose board it was;
  - Sharing's spacing.

  It also found two emails that named Settings' old layout. service-dev
  fixed both, and they're live. costmo's steps are in `try-ux.md`. This
  repo's part is in `c0882db`. The app, membership and the service wait
  for his commit.

  - **On the PC, connecting with a key read "The service didn't answer" at
    once.** The same works from the Mac Mini. He chose not to chase it now,
    so it's carried to the QA round, Windows desktop-app role.

## From `docs/agents/service-and-guests.md`

 What
  carries into the next rounds (the soft launch with paid features hidden,
  QA, then subscription testing) is the last section of `docs/service/plan.md`.
