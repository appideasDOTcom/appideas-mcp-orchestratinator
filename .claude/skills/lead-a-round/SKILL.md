---
name: lead-a-round
description: Lead a development round across the Orchestratinator's agents (core, desktop, service, phone, Windows) from costmo's brief to "ready for QA" — the plan file, the order of work, the run slot, what reaches costmo and how, the final full run, naming the final commit, and what to do when a late walk finds a fault. Use when costmo asks you to coordinate, plan, execute and test a version, when you are appointed Lead of a meeting room for one, and when you take over a round from a session that ended.
---

# Lead a round

How 0.19.2 and 0.19.3 each went from a plan to "ready for QA" in one day
(2026-12-13 and 12-15, five other agents, two computers), and 0.19.4 in an
evening and a morning (12-15 and 12-16, six others, a website too). CLAUDE.md has the rules; this is the order, and
what each step needs so that nobody waits.

## Start

1. `whoami`, then who is in the room: `meetings[].agents` on `/api/floor` of
   the board your binding names. Set your status; it is what costmo reads.
2. The work comes from an epic in Jira (**jira-cards**, "Epics"): its
   description holds the order, and its cards are checked for ones already
   fixed before a lane is given any. The plan is `docs/.private/<version>.md`. Read "Risk and reward" and "Not
   breaking what works" first. An item with no row there gets one before it is
   built, a late one included: reward, risk, the steps and the stop.
   **Before the plan's items go to costmo**, sweep every lane's records for
   items already promised to this version, and put each one in the dialog
   or on a Jira card (**jira-cards**):
   `command grep -rn -i 'for <version>' docs ../orchestratinator-desktop/docs ../orchestratinator-mobile/docs ../orchestratinator-service/docs`.
   Also ask QA for its last record's "for <version>" list, because QA keeps
   it outside these repos. In 0.19.7 two items were missed: desktop's
   `follow-ups.md` and its `rounds/0.19.6.md` both said "for 0.19.7" (the
   AppImage mount left after an update), and QA's 0.19.6 record held both.
   QA raised them during its review (14396), costmo ruled one into the round,
   and that cost a desktop fix, two AppImage builds and a Pi walk after the
   PRs had been reviewed.
3. Post one message: the targets, each lane's items, what is out, and the
   rules below that bind everyone. Bump the version first.
4. Ask each lane for an estimate and for what it needs from another lane. The
   lane others wait on starts first (0.19.2: core's routes, then the phone and
   the desktop).
5. **When `whoami` says `coordinator-2`**, another session of this agent
   works in the same folder (0.19.7: `coordinator` on the marketing floor).
   Tell it each file you change, as `send_message` to `coordinator` with its
   channel and "From coordinator-2 on <channel>:", and ask it to keep to new
   files that no suite runs (it kept to `scripts/demo-agent/`). When costmo
   commits, its files go into the round's commit too, so read every commit's
   diff for `src/ host/ plugin/ test/` before saying readings stand.

## What reaches costmo

- Through you only, and by AskUserQuestion only: a decision, a look, a press,
  a yes. One question holds everything it needs (what, where, what it touches,
  how long). Anything on their own installed app or PC names exactly what it
  touches.
- **Their look at a scratch app, one step at a time** (0.19.3, five minutes).
  Rehearse it hidden first. Ask by dialog whether to show it now. Then the
  agent that owns the app acts on your "step 1", says what happened with
  times, and you give costmo the next clicks by the names on the screen. A
  step that closes the app goes last. End with a dialog for what nobody can
  read from outside.
- Collect their to-dos into one dialog. Between dialogs, two or three plain
  sentences when something ends, in Pacific time.
- A change they can see goes to them in a hidden-until-asked scratch app or on
  their phone before the round ends, never after QA has started.
- Not theirs: git, board numbers, reruns, which lane is waiting.

- **A question is asked only when there is something to choose.** "0.19.4 is
  ready, are you opening QA now?" read as nonsense. "Ready" is said in plain
  words, with where the hand-over is.
- **A time costmo can hold you to**, early, and the work arranged to meet it:
  "5 to 6 hours left" got "Really?", and starting the long runs side by side
  made it under two and a half.

## When costmo hands you an epic, one card at a time

OR-204 (Plans and billing, 2026-12-28) was the first: "work on the Jira epic
OR-204, one item from the "To Do" column at a time". Seven cards, three other
agents, no PR until the end. What it added to the order above:

- **Ask costmo for the version at the start and bump it then**, in every repo
  that carries it. Nobody did, and costmo had to say 0.20.6 after the last
  card. The membership plugin has its own number (0.20.6 is its 3.4.6), and
  the phone's moves only when the phone ships.
- **The Lead moves the cards**: In Progress when the lane starts, Needs QA
  when it is built and tested in the tree. When all are there, costmo opens
  the QA session, and the PRs belong to that.
- **First ask of each card: will a real customer meet this soon?** If not, say
  so in one line and leave it out. costmo on this epic, the day it was
  reviewed: "we're spending A LOT of time, energy, and tokens compensating
  for far edge cases that don't actually happen in real life while we've had
  zero orders." Search the cards and memory for an earlier answer before any
  question goes to costmo, too: the Stripe webhook one had been answered many
  times.
- **Read every card against today's code before a lane gets it.** Of seven,
  OR-12 named the wrong people as affected and OR-173 said no buyer was: it
  held a real fault, refunds and disputes that never found their order. Put
  the correction on the card.
- **Group cards that change the same function** (OR-41, 43 and 47), and look
  at the Backlog column's cards last: each is Done with a reason, or kept
  with one.
- **A lane's report is read, not relayed**: open the diff, run its new tests
  yourself, and ask which rows are red on the released version. That question
  found rows nobody had run there.
- **Ask what happens later in time before you ask costmo.** "A lost dispute
  stops the charges" was ruled, then had to be asked again for a dispute lost
  after the next month was paid. For money, when the card is worth doing at
  all, put these to the lane first: a
  part of it, an earlier month, a later month already paid, the hour before a
  renewal is charged, the same event twice, and Resume afterwards.
- **What costmo does on production is one short command, after the upload.** A
  pasted 3,000-character read-only line was turned down for that: the
  readings went into `wp appideas-membership update` instead. The rule is in
  the plugin's `ship-to-production` skill, section 0 (2026-12-07).
- **A card with a production reading in its "Done when"** goes to Needs QA
  with a comment that says so, and is not Done until the reading is taken.
- **Before the report, ask each lane what is only in its session**, and have
  it written down before the tree goes quiet for QA.

## When the round is about a rule (accounts, seats, money, who may do what)

0.19.4 lost most of a night here. Every lane read the rule back correctly and
then built something else.
1. costmo's words go in the plan unchanged, and to every lane unchanged.
2. Before any code: a table of costmo's own examples, each with what the
   screen must say. It becomes tests in every repo that holds the rule.
3. costmo **sees** the screens before a patch is called finished.
4. Walk the path of the person who reported it. The service's tests had used a
   browser sign-in, and costmo pastes a key.
5. When behaviour under a sentence changes, search every repo for the
   sentence, the website's too.
6. An act that can't be taken back: look, ask, then act, in that order, and
   the act says what was looked at.

## While it is built

- **One heavy run at a time on this Mac**, said on the channel: TAKING the run
  slot (what, how long), RELEASED. Never wait for the machine to go quiet.
- Each lane closes with three things: complete, measured on a user's path,
  still open. "Not measured" is a good answer and goes in the plan.
- **Never tell costmo an agent is still working without reading it.** An agent
  that closes its task with a question raises no notice and no unread message:
  in 0.19.3 one sat fifteen minutes while "still waiting" went to costmo twice.
  Read the desk's `working` on `/api/floor` and the newest `task.done` rows
  (`/api/activity?limit=15&channel=<channel>`), and write in every task that a
  question comes as a message.
- Tick a box in the plan when it is built **and** its check has run, with the
  reading beside it.
- **A run that could put a window on costmo's screen** starts in the background,
  ends at its first failure, and has the app's own error box turned off. One
  that ran 40 launches in the foreground drew a box a minute, and its agent
  could not read the messages asking it to stop (0.19.2, the morning after).
- An unexplained red is read, not rerun until green. `repeat-suite.sh`
  (**mutate-in-a-copy**) found three old host faults in an afternoon.
- **Another floor building apps on this Mac at the same time** (0.19.5, the
  reedminder floor): load is not the issue (costmo: "I am not concerned about
  sparing system resources"); getting in each other's way is. Message their
  app developer on their channel at once: which simulators, emulators and
  ports are ours (by name), to warn our phone lane before erasing or shutting
  down all simulators or updating Xcode, and to stagger anything that needs a
  big block of disk. The two phone lanes then took turns with Maestro by
  themselves.
- **Watch free disk** (`df -h /System/Volumes/Data`) at every phase: it fell
  from 74 to 46 GiB in three hours in 0.19.5 (VMs, simulators, Docker, the
  other floor). Ask every lane to delete its own leftovers as each run ends and
  to post what it freed; the Linux VM goes the moment its row is read. Docker's
  disk image doesn't shrink when things inside it are deleted.
- **When costmo is waiting on an answer, say so in two lines, then work.**
  Status lines every half hour of quiet; never a question when there is no
  choice.
- **Name a walk commit early.** costmo commits when he chooses; when his commit
  holds everything a lane needs to walk, name it at once as "a walk commit, not
  the final one" with what is still owed. desktop-dev pinned eac89e2 at once and
  its walks ran beside core's last suites.

- **A dialog holds you until it is answered** (0.19.6: three hours, with
  seven messages and a finished run behind it). Before opening one whose
  answer is not needed in the next minutes, post what every lane needs and
  start every run that can start.
- **`check.sh` leaves its board up on 8961 and 8962**, which two of the
  gate's page checks need. `board.sh down` after it, and `lsof -iTCP:8961`
  before the gate.
- **A lane's first report says which backlog items are already done.**
  Three of the phone's 0.19.6 lines were fixed in 0.19.2.

## The end, in this order

The order matters: 0.19.2 named a final commit, then a Windows walk found a
fault, and an hour and a half of builds and reruns was done twice.

1. **The quits and upgrades before the full run.** On **every platform whose
   code changed** (`git diff --stat v<last release> -- src/main` in the
   desktop repo says which; in 0.19.3 Linux was noticed only after QA had
   nearly been called, and its walk took 47 minutes), on the current tree: an
   upgrade from the last release with agents signed in; a message to several
   agents at once straight after it; a quit with an agent in the middle of a
   command, a restart, and a switch of conversation before any message. Read
   `state` and `working` on `/api/floor` throughout.
2. `npm run release-gate` once (about 50 min with the 0.19.3 checks). A red
   check is run alone and read before anything is called load; a red suite
   leaves the ones after it unrun (`docs/agents/testing.md`). Then
   `stale-mutants.mjs <base commit>` (**mutate-in-a-copy**).
3. The phone's contract check both ways: `check.sh` and `SINCE=1 check.sh`
   (**mobile-scratch-board**).
4. Real Claude Code, hidden: `protocol-probe.mjs`, `meeting-resume-probe.sh`,
   `step-aside-probe.sh`, `sessions-probe.sh`, `state-probe.sh`
   (**measure-a-real-window**). About 25 minutes, beside other runs. Hash
   `~/.claude/settings.json` before and after.
   **The two version mixes** go here too: `version-mixes.sh`
   (**mutate-in-a-copy**), the last release's test:host, test:seats and
   test:update with this tree's host and then with its board, about 20
   minutes. And `saved-files.sh tree` (**measure-live-data**, 2.5 minutes): a
   window on the board must not keep adding files to the disk. Then one real
   Claude Code probe of whatever this release added to the work a host is asked
   for, run with the old host. CLAUDE.md, "Released as
   v0.19.2", has the traps.
5. Read git live, then name the commit to the room with its readings and what
   changed since the last one named. desktop-dev moves the pin and builds, and
   hands the source to the Windows agent, who builds and walks.
   **The desktop's own last steps, in this order**: the pin and its full test
   run; the packed files compared with the commit; its release rehearsals
   (about 15 to 30 min: upgrades from the last two releases, a new operator's
   first session, quits, first run on an empty Mac, the packaged check); the
   short confirming walks of the final build on Windows and Linux. Ask for all
   of them at once when the commit is named. Every repo in the round goes in
   the list for QA, a website plugin included.
6. Each answer is read against the plan, and what nobody showed is listed.

**At load 600 to 1,000 (0.19.5) a whole suite or a version mix can't be
read**: a server doesn't start within its wait, an early red in a stateful
section ends test:host before later rows run, and the reds move between runs.
Two things still settled every question that night:
- **What changed decides what a mix can show.** `git diff --stat v<last> --
  src host`: 0.19.5's board side differed from 0.19.4 only in `src/ui/`, which
  test:host and test:seats never load, so the "this tree's board" half could
  not be red because of us whatever it read. Rerun only the half that can.
- **A red page check is run on the last release too, three times**, in a copy
  from `git archive v<last>` with node_modules linked (a page check copies the
  tree its script lives in). check-teams' row was red 4 of 6 on 0.19.5 and 2 of
  4 on 0.19.4: older, not ours. check-settings' red was ours (it waited for the
  word C4 changed) and was red every run.
- The gate writes its suite log to `$TMPDIR/release-gate.XXXXXX/npm-test.log`;
  its own log has only the verdict lines until the end.

**A fault found after the commit is named**: ask for its records first (host
log, the board's rows with times, the order of the transcript's records), and
read the code for a cause that fits the times. Then choose. Fix it now when
the change is small, in one place, and somebody would see the fault; leave it
when it changes how something else works, when one ordinary act clears it, and
the last release has it too. Either way it is written down the same hour. A fix
runs the whole suite again, then only the page checks that draw what changed.

**How long each took in 0.19.4**, most of them at once, at load 40 to 70:
`npm run release-gate` 71 min (17 of them the suites); version mixes 21; the
real Claude Code probes 12, and `files-e2e.sh` 1; both phone checks 3; core's
Windows check 10; the app on Windows 22 for its suites and 8 for the short
walk; Linux 45, then 15 again on the last build; the app's suite 29 and its
rehearsals 15; the service's whole break run 79. At that load some reds are
waits that ran out: each is read, and run again alone.

**Scope is closed by name.** Once a final patch exists, say what is in it and
that the rest goes to the next version, unless it stops a person, loses work
or is plainly wrong on a first screen. A later patch with tests and notes only
proves it with a checksum of the product files, equal in both, and the walks
stand.

**What 0.19.7 added to the end** (2026-12-18, one evening, loads 13 to 530):
- **Ask for every lane's final step in the message that names the commit**,
  then do your own runs while they work. All five lanes reported within 70
  minutes, before the gate (75 min) ended.
- **Commits after the named one.** costmo committed twice more that evening
  (retargeted mutant lists, another session's `scripts/`). Diff `src/ host/
  plugin/ test/` against the named commit; if it is empty, say in the room that every
  reading stands, and have desktop-dev re-pin to the merge SHA with
  `pin.sh <sha> --no-build` plus app-pin-check, no rebuild.
- **A stale mutant the round caused is retargeted at once and proven after
  the gate**, never beside it: two test:host copies at once go red at their
  first row. A page mutant's check command needs its tree:
  `'bash .claude/skills/verify-ui-change/run-check-<x>.sh "$PWD"'`.
- **A Windows agent's sha256s are of CRLF files.** Equal content reads
  different here; compare with `sed 's/$/\r/' <file> | shasum -a256`.
- **Another operator's computer** (chris+pi's Pi): a choice touching its
  sign-in goes to costmo by dialog with the lane's options as they were
  sent; a press there goes as one step with where it is and what it signs
  in; credentials files are never copied.
- **A fault a lane finds mid-round can join it** (item 6, a killed host):
  measure the cause on a real Claude Code before naming it (the first two
  guesses from the code were wrong), put the fix to costmo by dialog with
  its risk, and make each platform's part conditional on a reading ("Fix
  Windows too", with "it comes out if a window shows"). A probe written for
  it is kept (`host-kill-probe.sh`) and Windows' rig comes back as a patch.

**Holding one app back** (0.19.5): costmo may release some apps and hold
another (the phone, "I personally know every subscriber"). Its finished work
then rides the next round under that round's version; its TestFlight build
stays; the plan says so in the release order, and the lane is told to change
nothing in its version or tree.

## Spreading a round across every agent and computer (0.19.8, 2026-12-19)

costmo, on a list estimated at 39 hours: "significantly less than 39 hours
if the work is parsed out to all the agents and systems we've got running".
Nine agents on four computers took it from the plan to "ready for QA" in
about five and a half hours (items built by 1 p.m., the gate 1:37 to 2:42,
ready 3:40). How:

- **Who is where is read from the board** (`meetings[].agents`). In 0.19.8:
  this Mac (core, desktop-dev, mobile-dev, service-dev-2), the Mac mini
  (core-mac-mini, desktop-mac-mini: whole test:host runs, mutant batches,
  Electron suites and walks off this Mac; never its App Review board,
  :6725/:6726), the Windows PC (core-windows, desktop-windows), chris+pi's
  Pi (core-pi with no Node, reading only; desktop-pi for AppImage walks).
  Give each machine the work only it can do, then the long runs this Mac
  shouldn't carry.
- **Patches, not commits, all round.** Every lane builds on the base commit
  in a copy and posts a patch with sha256s (**post-a-patch**). The Lead reads
  each, applies it, and compares the files' shas; a patch made before another
  landed goes in with `patch -F3`, and a Windows file is compared after
  `tr -d '\r'`. The whole tree goes back out as one patch:
  `git diff --binary <base>` plus `git diff --no-index /dev/null <new file>`
  for untracked ones, copied into `data/` (gitignored, since `send_file` sends
  only the sender's folder), checked by applying it to `git archive <base>`.
  That "walk tree" is what every final walk is built from, beside the gate,
  before any commit exists. When costmo commits, the desktop re-pins
  `--no-build` if src/host/plugin are those bytes.
- **Helpers** (subagents) take a lane of their own in a `git archive` copy
  (the renames items, the guests items) and hand back a patch. Read it before
  applying it. A helper stopped by a rate limit is resumed with SendMessage
  after the reset, and it picks up where it was.
- **Another repo's agent can build core items** (mobile-dev did the page
  items) as a patch from a copy, and runs the checks named for them. A
  changed sentence still reaches page checks it didn't run
  (**verify-ui-change**, "Running only the checks named").
- **test:host one at a time on a Mac, by the lock** (`testing.md`): every
  runner takes it, helpers, the gate and version-mixes included.
- **A fault a walk finds that the round's own item made reachable** (H1: V1
  cut held streams, and the page never reopened one) was fixed, tested and
  walked again within the hour, then reported. It was small, in one place,
  and people would have seen it.
- **The closing ask, "what is only in your head"**, went to every lane at
  once. The Windows, Pi and mini agents send what is theirs to the Mac agent
  of their kind (core to core, desktop to desktop-dev), because their own
  clones lag and their scratch goes when their machine does.

## What 0.19.9 added (2026-12-20, Stage 1, ten agents, about 8 hours)

- **costmo commits mid-fix.** c4ca9da landed between a src change and its
  test row's correction. Before naming what is left, read `git diff HEAD`,
  and before calling readings final, `git diff --stat <gated> <his newest>`:
  notes only means the gate stands, so a desktop re-pin with `--no-build`.
- **His look at the scratch app is a test.** T1 passed every check; his look
  found NAME reading "none" under a desk named "Membership". A fix from a
  look is shown to him again in the same app (refresh it to the commit,
  keep its profile), then the gate runs again: src changed.
- **A page with someone else's sign-in times out in 30 minutes** (the Pi).
  Open it only when costmo says he is at the screen, and prefer the app's
  own Sign in, which the app notices; one made outside it is not.
- **A shown window may move where a hidden one did not.** macOS fits a shown
  window to the screen's visible frame (D5's 86 px). Read it before calling
  it a fault.
- **A lane's correction of its own reason is checked too.** desktop-dev's
  second reason for the 86 px read the wrong display; its first was right.

## What 0.19.10 added (2026-12-20, Stage 2, ten agents, about 4 hours)

- **costmo's rule for a backlog round:** "I'm not happy to watch the backlog
  grow when the thing we're doing is clearing the backlog." A finding is fixed
  in the round or put to him with a size. It is never added to a list.
- **A walk's "not back" is read again with a wait before it goes to costmo.**
  R1 went to him as a fault, he ruled "Fix it in 0.19.10", and the mini's
  logpoints then showed the room back at +4.4 s. The kit had looked once, at
  4 s. Ask for the records (the page's state, the board's rows, with times)
  first. If the platform's timing is in a note, read it
  (`docs/agents/meeting-rooms.md`).
- **Every lane keeps its scratch copies and logs until the Lead closes the
  round**, and says where they are in its end report. Ask for it in the
  message that starts the round, not at the end: the mini had already
  deleted a rebuilt walk tree before 15493 asked.
- **Keep one scratch folder a lane, and write down each path as it is
  made.** At the close of 0.19.12 Claude Code's safety check refused the
  mini's removal of 40 scattered items twice, a loop over shell variables
  and then a command it could not read. A refusal is an answer, not a prompt
  somebody can press: don't reword the command to get past it. Leave the
  files, and put their paths and sizes in the agent's own memory as safe to
  delete. A plain command naming one folder in full is what a person can
  check at a glance.
- **Apply a lane's patch only between your runs.** One applied mid-run made
  that run mixed, and it was run again.

## What 0.19.11 added (2026-12-21, the whole backlog but the phone, fifteen agents, about 14 hours)

- **Ask every lane for its own open list in the first hour** (one room
  message: "one line per item still open in your notes"). The master
  backlog was short by what sat in lanes' follow-up files, and the count
  rose from 74 to 106 before it fell. Since 2026-12-27 the list is Jira, project OR, and a
  lane's leftover is a card the day it is found, so this message should
  bring nothing new.
- **A finished card is moved with its proof in a comment, the same
  minute**: to Needs QA by its developer when the fix is pushed, to Passed QA
  by QA, to Done when the release holding it is live (costmo, 2026-12-28; it
  was straight to Done before). Notes that described it
  as owed are moved out the same day (`docs/retired/`).
- **A finding is fixed in the round, never filed.** Send it to its owner
  the hour it is seen, with the file and line, and ask for the row that is
  red today. If the owner is busy, give it to whoever is idle: this round
  a core agent wrote desktop rows, and a Windows agent wrote a Mac row's
  mutant.
- **Ask the busiest lane for its list with a taker marked on each line.**
  desktop-dev held 16 of 27 lines; one message ("post your list now, mark
  what another computer could take") put seven agents on it in ten
  minutes.
- **A check "never run" usually has a computer that can run it today.**
  The suite on Linux ran in a container on the mini. Real keys on Linux
  came from a shown X11 copy on the Pi. A Docker board's Updates section
  was one `scratch-docker-board.sh up` and a hidden scratch app. His own
  app can be read read-only (`sqlite3 "file:…?mode=ro"` on the app's
  board database: a room's `live_at` every 2 s for ten minutes).
- **A patch reaches you as a file with a sha256**, never in a message
  body (a 226 KB body ran past the poll's output limit). Check the sum,
  `git apply --check`, read the shipped hunks, apply, run what
  `which-suites.md` names. A text-only delta to a code file is proved
  comment-only by comparing the file with comments stripped, before and
  after.
- **The tree for another repo's build is one diff**: `git diff <base> --
  src host plugin scripts package.json package-lock.json`, saved under
  `docs/.private/patches/` (gitignored, and inside the folder, so
  `send_file` takes it), sent with its sum. After costmo's commit, the
  same diff of `<base> HEAD` must have the same sum: that is "the commit
  is the tested bytes".
- **A commit only he can make is one dialog, when a lane is truly
  waiting**: read `git status --short` and `git ls-remote origin develop`
  first, say in the question what the lane needs it for, and after his
  "Done" read the sha from GitHub and hand it over. The desktop's final
  chain and `test:packaged` need core as a commit, because they check the
  pin.
- **Name the final build after the upgrade walks, not before.** The
  Windows walk from released 0.19.10 found the kept version-check result
  standing after the update; that cost a second commit, pin and three
  rebuilds. Order: core's chain, pages and probes; the commit; the
  builds; an update from the released version on each platform with a
  desk answering after it; only then "final".
- **Release the run slot in the same message as the result.** The lead
  held this Mac's for twenty minutes after its suites ended, and another
  lane waited.
- **A helper gets a brief it could follow cold**: the files to read
  first, the exact items to measure as a numbered list, what PASS means
  for each, the hard rules (no working-tree edits, ports never touched,
  nothing on his screen, kill by pid, disk), and what to delete at the
  end. Four helpers this round (a dependency bump, two VM walks, the
  real-window probes) each came back with a report that needed no second
  pass.
- **Give an agent the content of a board message, not its id.** A message
  addressed to another agent never reaches a third, even when your task
  says "its 16659 lists them". Three times this round that cost a round
  trip, and once it left the mini's slot idle for eight minutes. Paste
  the list into the task, or have its author send it by file
  (core-mac-mini).
- **After a long run of page checks, read `ps` for headless Chromes on
  `orch-cdp-` profiles whose parent is 1.** Four were left by the release
  run (ports 9310 + n), found by another lane. `run-release-pages.sh` now
  ends whatever listens on each check's own CDP port; a run-check-*.sh
  run by hand ends its own. Their profiles in `$TMPDIR` are about 70 MB
  each, and a removal by a variable path is refused by the harness: list
  them and ask him.
- **A dialog question is one he can answer as a user.** Two of four in
  one dialog came back "I have no clue what this means": both were how a
  check is run. Decide those yourself, write the decision in the record,
  and never re-ask an unclear one with more words.
- **Nothing reaches production before QA's round**, website zips
  included. A round's sitting holds presses on his own machines and
  choices; uploads, deploys, a registry publish of the new version and
  every "read it on production" go on an after-QA list in the plan file.
- **Before "ready for QA", one message to every lane**: what is unsaved
  (save it now, say where), two to five lines for the record, and what is
  still running or kept. Then write `docs/agents/rounds/<version>.md`,
  name it in CLAUDE.md's table (smoke fails on a note the file does not
  name only for `docs/agents/*.md`, but a row is how the next agent finds
  it), and say "ready" in two sentences.

## What 0.19.12 added (2026-12-22 and 12-23, the phone and the rest of the backlog, fifteen agents, about 13 hours)

- **His hands come last, all of them in one sitting.** costmo: "Ideally,
  anything that needs me or my phone comes only when everyone thinks they
  are done." A commit a lane waits on, a look, a device step: collect them
  and call one sitting after every lane's closing answer. A lane that
  needs core "as a commit" can work from a diff meanwhile (below).
- **A walk tree as a diff, twice.** `git diff <his last commit> -- src host
  plugin scripts package.json package-lock.json`, saved in
  `docs/.private/patches/` and sent with its sha256, the hour core's suites
  are green. The desktop built and walked on it on three computers, and
  core-windows measured it on the PC, where it found the round's own fix
  restoring one spelling of two. After his commit the same diff of the
  commit has the same sum, and the desktop re-pins `--no-build`.
- **Every step given to him is rehearsed as worded, and says what he is
  talking to.** His look met an echo stand-in nobody had named ("is this
  the way the app works now?"), one step that could not be done (a nudge
  with nothing waiting), and a second scan tried after a Disconnect that
  no step forbade. Have the lane that wrote the steps do them once on a
  simulator exactly as written. A step that pairs by code says which
  scanner (the app's own on its first screen; the iPhone's Camera and the
  link once connected) and "do not disconnect".
- **When his result is wrong, the records come before any word to him.**
  The service's rows (the phone's own DELETE three seconds before each
  redeem) settled "only Workshop" in four minutes. Ask the service for the
  rows and the app's lane for what the code sends, at once, both.
- **An agent saying "I asked costmo in my window" is checked on the board
  before it is passed on.** `desks[].permission` and `state` on
  `/api/floor`. A refusal by Claude Code's safety check raises no prompt,
  and words at a turn's end reach nobody: the lead told him something was
  waiting, and nothing was.
- **A store build never pairs with the dev service.** His look at a phone
  round is the dev build put on his iPhone from this Mac (the phone repo's
  `scripts/install-device.sh`, about 20 minutes to build, a minute to
  install, over the store app). TestFlight shows only what production's
  service already does. A code lives 5 minutes: the picture goes up at his
  "ready", whole, and a fresh one takes ten seconds.
- **The last tester's pass runs on the last tree.** The Android looks had
  stopped at batch 12 of 15; the pass on the final tree found two real
  faults (a question form sideways, a field and Send that could not both
  fit) and cost five more batches. Ask each tester which batch it last saw
  before taking a lane's "done".
- **A lane's "unexplained" or "not reported before" in its close is work.**
  Three were traced the same hour (seven test pairings gone, a stale
  "offline" line, "Nobody needs you" with nothing reachable), and two of
  them became one-condition fixes with no new words.
- **A production upload a lane says "stopped working" is read in its
  session record** (`~/.claude/projects/<repo>/<session>.jsonl`): the
  refusal's own words name the cause. In 0.19.11 it was Claude Code's
  safety check. An allow rule for the exact command was added in each
  repo's `.claude/settings.json`. At 0.19.12's go-live the desktop's
  `publish.sh` ran at once; the service's `deploy.sh go` was refused twice
  more, so **the rule alone is not enough** (the next heading).
- **Messages go to one agent.** His rule for a room: a message for one
  agent is sent with `to`, and nobody answers unless asked. A broadcast is
  for the run slot, a ruling of his, and the closing ask.
- **A question about a device is asked once**, after the computer has said
  all it can. Then carry on without the device and write "not shown".

## What 0.20 added (2026-12-24 and 12-25, add-ons, eight agents, two days)

- **Something new that runs other people's code goes to two agents told to
  break it**, each on another platform, before the commit is named. Their
  finds came in an afternoon after days of green rows (`rounds/0.20.md`).
  Settle the form with "it stays at this unless you show something new", or
  it goes round for ever: past that point only somebody writing code to get
  round it is stopped, and review is for that.
- **Send the changed tree with "what you have read stands, but for X"**, so
  nobody starts again for one file. Four trees cost the walkers one short
  repeat each.
- **The commit is asked for once Windows, macOS and Linux have passed on the
  same diff**, with the release run already started on those bytes: the lanes
  build on the commit while it runs, and it can't change under it.
- **An agent outside the room may be offline**: read `hosted.live` for it on
  `/api/floor` before a lane hands it work (the mini's upgrade request sat
  unread for 25 minutes).
- **A yes covers what its question named.** "Hidden test apps" on the PC was
  not a yes to two real agents on costmo's Claude sign-in; the lane asked, and
  one dialog settled it.

## What the Trello evening added (2026-12-25, an add-on and a page control, ten agents, about 70 minutes)

- **Every lane had read the code and written to the lead before the lead's
  plan was out.** Read the first poll before posting lanes: three agents had
  already found the gap (no fresh read) and one had measured GitHub's five
  minutes. The plan then only assigns.
- **A page control: ask the designer for a rules spec in the first message,
  build a first cut meanwhile, and take the spec whole.** It came in 12
  minutes with a different place and word, and cost one rewrite of 40 lines.
- **A sign-in is the one press that can't wait for the end.** An add-on's
  design hangs on the service's real tool list, and the run on real data on a
  sign-in in the app. Ask for each the minute its lane stands ready, by
  dialog, with what opens and what it touches; everything else waits for the
  one sitting.
- **When a consent page will not let costmo finish, ask what they see before
  changing anything**, have the author read the vendor's troubleshooting page
  meanwhile, and change ONE thing for the next try.
- **A hand step in another service is read back by a tool before any lane
  hears "done".** "Everything seemed to work" reached three windows, two lanes
  called the add-on ready on it, and the card was still archived.
- **The room hears costmo too.** A message they type goes to every agent, so
  an agent may report "costmo said, in my window". Post the dialog's answers
  yourself, whole, so that one version stands.
- **Mutants for a round's new rows are written the same evening**, as a list
  beside the others (`mutants-0-20-check-now*.suite.json`), or "saved" is not
  true of the tests.

## What the four add-ons' night added (2026-12-26, twelve agents, costmo away)

- **No message to the room to say nothing is needed.** costmo: "If you don't
  need anything from anyone, please do not send everyone a message telling them
  that." The commits and sums that end a round go in the plan and the record.
- **`room.mjs` beside this file** reads the room for you: `desks` (who works,
  who stands at a permission), `wait --since <id>` in the background (one wake
  at the next message to you, in place of a loop typed each time), `log`, and
  `pushed <folders>` for costmo's "Done, pushed": branch, commit, GitHub's and
  its main.
- **A repository's folder can stand on another branch than what was pushed.**
  The public list's work was on main while its folder stood on develop, and a
  message to the room named the folder's commit. Read both before naming one.
- **"No window" is checked on the screen, not promised.** The phone's check of
  8:04 a.m. was posted so, and costmo saw a simulator: `expo run:ios` had opened
  DeviceHub at 3:01 a.m., nobody closed it, and it draws whatever simulator
  boots next. After a start that could draw one: the names of the visible
  programs, by System Events.
- **With costmo away, open the dialog only when every run that can start has
  started.** It held the lead two hours; the lanes had already been told what
  to do meanwhile, and nobody lost anything.
- **A yes for a script names that script.** desktop-dev's window took one for
  `live.sh` (its scratch scripts; what is kept of them is the desktop repo's
  add-ons kit); `live2.sh` needed its own. Ask for all the scripts a round will
  run on real accounts at once, or write one script.
- **Drop a hand step whose answer changes nothing anybody reads.** Two of three
  "looks" were on the list only because an author's test plan had them.
- **An item left to a person outside the room is first tried inside it**: the
  phone lane's own hidden Android emulator settled what had been written down
  as costmo's question.
- **Read each repository's folder before the commits are asked for.** The
  desktop's three patches had been walked everywhere and stood in no folder.

## What 0.20.0 added (2026-12-26, six items, five agents, one day)

- **A yes's computer goes into a brief word for word.** costmo's yes to real
  agents on their Claude sign-in was for the Mac; the lead's brief to the
  Windows agent said "approved for this round", and two ran on the PC for two
  minutes. Paste the dialog's question and answer; never restate them.
- **No build beside the release run.** "Go ahead, a VM is not a batch" let
  AppImage builds start in the run's seventh suite: load 90, one old timing
  row red, and the fourteen suites after it unrun. That cost a second whole
  chain (23 minutes alone). During the run a lane may read, write notes and
  run a hidden app; a build waits for RELEASED.
- **Every "not built, on purpose" line in the round's own item is measured
  by an idle lane before the walks**, as two questions on a scratch board.
  One (the wake starting a desk into its usage limit) broke the item's own
  rule and became tree 4 after Windows and Linux had passed tree 3.
- **Read the clock with `date` for every stamp in the plan's log.** Stamps
  written from memory ran eight to ten minutes fast twice.
- **Two lanes re-pointed the same stale mutants** because the lead ran
  `stale-mutants.mjs` while a lane was already proving new lists. Ask the
  lane that writes the round's mutants to run it and own the result.
- **A probe that reads "NONE" where the product worked** is checked against
  the last release's code before anything else (`git show v<last>:<file>`):
  sessions-probe had read a route that hid its lines since 0.19.12.

## What 0.20.3 added (2026-12-26 and 12-27, Jira OR-5, eight agents, one night)

- **A round opened from a Jira card**: copy the card whole into
  `docs/.private/<card>.md` first (**jira-cards** for reading it), and build
  the plan from its measure-first steps and its "Done when" list. Each
  "Done when" gets a reading or a "not shown" at the close.
- **Anything timed ends with a real agent's prompt left open ten seconds.**
  Every suite, 150 mutants and three stand-in walks were green while a 15 s
  wait was recorded as 0.06 s: the stand-in Claude Code has no plugin hook.
  Ask for the real-agent yes early, by computer, so that walk is not last.
- **A cure that touches shared state goes to the lanes that read it before
  it is chosen.** Two cures for that fault were on the table; the phone and
  service agents each showed in twenty minutes that one broke Stop, Leave,
  New session and Autopilot.
- **Clear a sibling repository's red smoke row before the release run.**
  Its agent applies its patch in its own folder's working tree; the run
  then starts on a clean tree.
- **Helpers' scripts are collected before "ready"**, not only the lanes':
  three kits were still only in `/private/tmp` when costmo asked.
- **A helper stopped by a usage limit** keeps its place; resume it with
  SendMessage after the reset, and write the stop in the plan's log.
- **After RELEASED, name the next holder in the same message**, and give the
  order for all of them once. Four lanes took the slot in turn in 35 minutes
  with no word from the lead.

## What 0.20.5 added (2026-12-27, repairs to 0.20.3, four agents then six, one day)

costmo stopped 0.20.4: a feature two suites and 150 mutants were green on
had about 30 faults, and then four more after those were fixed. What got it
right, in the order to do it:

- **Readers who did not write it, before QA.** Three, each a third of the
  feature, told to break it. The hand that wrote the code wrote its rows.
- **Two proofs a fault**: a row red without the fix, and the same act by hand
  in the packaged app, the released version beside the new one. Keep them in
  one table (`docs/.private/<version>-proof.md`), "row only" where that is so,
  from the first day: written at the end it is from memory.
- **Compare with what people have.** Read the public feed first. This round
  measured against 0.20.4 all day, and nobody had it.
- **The person who fixes is not the one who says it is fixed.** Each of my
  fixes to the meeting's boxes was refuted by the desktop agent's walk, twice.
  Send the walk's script with its cases, and expect a "not right yet".
- **A sentence that excuses a case is the case to try next.** "Hidden takes
  its room, that is the person's own press" was in the comment, and it was
  the fault.
- **One cumulative patch on one base, renumbered, with a sha256**, and say
  which files differ from the last one. Each lane then knows which of its
  readings stand. At the end the same `git diff <base> -- <paths> | shasum`
  proves that what was committed is what was tested.
- **No message to an agent outside the room.** costmo deletes them. Put the
  files and the exact words ready in one folder, and ask once for the agent.
- **A yes is quoted whole, question and choice included**, to the agent it is
  for, with how you read it and what it does not say. Two of this round's
  stops were that agent asking, rightly.
- **Say little.** He had said "prove it or do not talk to me". One question at
  the end of all lanes, and a report that names what is not proven.

## What 0.20.6 added (2026-12-28 and 12-29, an epic's release, four PRs, five agents)

costmo at the end: "I feel that the Jira workflow got us through this more
clearly than our previous processes." An epic is now the usual brief. The four
PRs passed with no fix round, and everything was live 13 minutes after the
merges were read back. What did that:

- **The desktop pins core's PR head, not the merge commit it will get.** The
  two have the same tree (`git diff --quiet <head> <merge>`), so the suites,
  the signed Mac build and the rehearsals are all done before the merge, on
  the bytes that ship. If core's head moves, the desktop hears it at once.
- **The yes for production is asked once, early**: "when QA posts PASS and you
  have merged, may the developers run their own steps?" Each lane then waits
  only for "merged and tagged".
- **"Merged and tagged, all four" was three.** The desktop's tag was missing.
  Read every tag back from GitHub before a lane publishes.
- **A repository that carries only the version** is not run twice: QA's full
  chain and release pages stand for the developer's too.
- **Before costmo updates the app, everyone stops and says "idle"**: the
  update restarts the board and every agent on that computer.
- **"A finding is fixed in the round, never filed" is for faults a customer
  would meet.** A rare one is left out in one line (costmo's ruling, under
  "When costmo hands you an epic").

## What 0.20.8 added (2026-12-30, the epic OR-207, eleven cards, five agents, one day)

- **"The end, in this order" is read again at the gate, from this file.**
  After a context reset the Lead worked from its own summary's list, called
  the round ready, and had skipped step 4's version mixes and saved-files and
  the real Claude Code probes. costmo's "is anything not saved?" found it.
  A summary's list is not the checklist.
- **A new page check goes into `run-release-pages.sh` and
  `run-release-pages-three.sh` the day it is written.** `check-meeting-add`
  was not in either, so the gate ran 59 checks without the round's own new
  one. Ask each lane that hands in a check: "is it in the release list?"
- **A reader's kept walk is run under load before the gate, not after
  "ready".** service-developer-2's walk, five side by side, showed a race in
  Add a desk… that no suite and no single walk had (1 run in 4). The fix was
  one condition, but it moved the commit, the pin and four user-path checks.
- **The author answers "why is this condition here"** before anyone changes
  it. mobile-dev knew in one message that `&& !d.hosted` had no reason, and
  sent the patch, the row and the mutant.
- **Two proofs of a race**: the row that is red without the fix, and the
  walk with the stall forced (the reader held room B's floor reads 7 s): 2
  of 2 wrong before, 0 of 3 after.
- **`ps` for `ngrok` at "ready" and at the close.** The dev service's tunnel
  had been up for 29 days and nearly doubled costmo's ngrok bill. It is the
  service lane's, up only for a walk (`walk.sh tunnel on` / `off` in the
  service repo). `appideas.ngrok.dev` is costmo's own: never touched.
- **`send_file`'s words go in `note`.** Passed as `body` they are dropped
  with no error, and the file arrives alone.
- **Jira's tools here cannot attach a file.** A card's "picture for costmo"
  is kept in `docs/.private/<round>-shots/` and its path put in the comment.
- **The results for the PRs are a file**, `docs/.private/<epic>-pr-results.md`:
  costmo opens every PR, so the Lead cannot put them there.
- **Several lanes waiting for the slot get one message with the order.**
- **A card's comment names a commit that may not be the last.** When a fix
  lands after it, add a comment with the new sha and what ran on it; do not
  edit the old one.
- **OR-15's shape, for the next "cure it in the tunnel" card**: measure
  whether the far side loses the answer before building a cure on the near
  side. The desktop measured 45 of 200 lost, tried the tunnel, still lost 28
  to 45, and only then was it core's two routes.

## What 0.20.9 added (2026-12-30 and 12-31, the epic OR-206, fifteen cards, six agents, one night)

- **A card that asks for a field on something a shipped phone reads**: ask
  first what the field's ABSENCE means to the phones in the stores. OR-162
  asked for `from` on every turn; no `from` already meant "the agent's own
  operator typed it". The answer was a new field beside it.
- **A lane's "done" for a shape is tried on a real board by the lane that
  reads it** before the walk tree is called final. The phone's developer
  found one missing piece that way, and it cost a second walk tree.
- **The user-path checks run on the walk tree before costmo's commit**
  (desktop-dev's way): when the commit is on GitHub it is compared with the
  walk tree byte for byte, and if equal the readings stand and only the pin
  moves. So the commit is one of his hands at the sitting, not a wait before
  the checks.
- **The sitting is rehearsed against the same scratch app, as a file.** The
  phone's lane writes costmo's steps, does them once on a simulator exactly as
  worded, and sends the file with a sha256; its foot says what the rehearsal
  could not do (a camera scan, cellular). Two owners on the dev service: one
  for the rehearsal, a fresh one for the sitting, so nothing left over shows
  on his phone. The service wants the word 15 minutes before he sits down.
- **A card whose "Done when" is "one pass, or deleted"** gets its run inside
  a walk that is happening anyway (the rehearsal), not a rig of its own.
- **Ask what a walk script's pass asserted.** `real-forget.yaml` ended "0
  failed" having skipped its one result check on a wrong condition; its
  author said so, and the counted pass was the next run.
- **`test:host` is not started beside a phone build** (`rounds/0.20.9.md`):
  two runs at load 100 to 380 each had two red waits, different rows.
- **Every stamp from `date`, and results never written ahead of the clock.**
  Tool calls are quick: stamps written from a feeling of time passed were 15
  to 25 minutes late, three times in one hour.
- **macOS sweeps `$TMPDIR` at night.** A build copy kept there lost the
  files of 28 packages mid-round (desktop-dev, the 2:35 a.m. sweep). A copy
  that must last a night is checked before it is used.
- **Jira's tables drop a cell's leading "1."**: number looks in the text
  around a table, not in its cells.
- **The Lead's own session can stand still for hours** (10:48 p.m. to 5:23
  a.m.; cause not known). Nothing was lost because every lane had its next
  step and the run slot's order in writing.
- **A small control beside a big one is pressed off its centre before his
  look.** Cancel's centre passed on a simulator; costmo's thumb landed on
  Send, 8 pt under it, and the file went (OR-261). Single presses at the
  edges, read from the accessibility tree, gave the cause in twenty minutes
  where reading the code had given a wrong one. From his "Fix it now" to
  his second look was an hour: the designer's rule, a row and five mutants,
  the gate, both platforms pressed, the build on his iPhone.
- **After a look he calls a pass, the records are still read.** The relay
  showed three uploads where one press was asked for. The requests' sizes
  and addresses (the service) and the code (no timer, no retry by itself)
  settled it as three tries by hand, with no question to him.
- **A card's own Work steps are read against the lane's records before the
  sitting, not at the close.** OR-151 named the standing mutant lists and
  the live tier; neither had run, and a list held two entries the round had
  made stale. Asked at the close, they cost 50 minutes after his last look.
- **Read git before building a commit dialog.** He had already committed
  every lane's notes, and the dialog was not needed. `room.mjs pushed
  <folders>` reads every repo's head, GitHub's and what is uncommitted in one
  call; the Lead typed that loop by hand all morning.
- **The desktop's pin does not follow a notes commit before QA** (costmo,
  2026-12-31: "I think the pin, save skills, re-pin cycle is not necessary
  immediately before QA … we lose a lot of time on a 're-pin' that's going
  to need to be re-done at least once more"). The Lead had it re-pinned for
  two notes files, a commit of his in each repo, and was about to ask again.
  A pin on an earlier commit with the same product code is right until the
  commit that ships: check `git diff <pin> <head> -- src host plugin scripts
  package.json package-lock.json` is empty, say so, and re-pin once, at the
  end of QA's round.
- **A log line's stamp is made by the command that writes it**:
  `echo "- $(date '+%-I:%M %p'): …" >> <plan>`. Reading `date` first and
  typing the time into the next command was still wrong by one to nine
  minutes, again and again in one morning, for the Lead and for a lane.
- **A fix from his look goes back to him the same way, in one dialog.** The
  tunnel, the test desktop on the same owner and the fixed build come back
  on the Lead's word (about two minutes). Then one question holds every
  step and an option for each end he can meet, "I see my own teams" among
  them, since the phone may have been paired back to his computers. On his
  answer the service and the desktop read their records before "end".
- **A lane's standing mutant lists are asked about in the first hour.** The
  phone's 401 had not run for five days; three had gone weak when the line
  they guarded moved, and no check said so (a check that the mutant's text
  is still there does not say its row still goes red). Two idle lanes traced
  the three in twelve minutes, one from a copy by patch.

## What 0.20.10 added (2026-12-31, the epic OR-208, five cards, five agents, one evening)

An epic of test tooling for one repo. All five cards were in Needs QA in five
and a half hours.

- **One repo's cards can still go to every lane.** The service and phone
  agents built three of the desktop's cards as patches from a copy; the
  desktop's agent applied and proved them, and kept the one card only it
  could do.
- **Ask for the hours before asking costmo whether a long run is worth it.**
  The card said "many hours"; a sample of 27 entries said three, nearly all of
  it the machine's. So it was run, with no question. It mended twelve weak
  tests or entries and found no fault in the app.
- **"Nothing is drawn on your screen" is checked against the suite before it
  is promised.** The desktop's own suite has a row that puts a real bell in
  the menu bar (`tray.spec.ts:70`), and it showed twice after costmo had been
  told nothing would. A whole run is a run of that row too: name it in every
  message that grants one.
- **What past releases did with a version is read from git, not remembered.**
  The Lead told the service to stay at its old number "as in 0.20.8"; that
  round had moved it. `git log --oneline <tag>` in that repo is one command.
- **The Mac mini is off limits while a store review is open** (its board is
  the reviewer's), **and the desktop's upgrade rehearsals wait for it.** The
  Lead moved them to this Mac on one lane's answer that nothing stood in the
  way. A second reason was in that lane's own skill: the released app a
  rehearsal starts shares costmo's own app's updater folder. His app was not
  changed, by luck of timing. Before setting a ruling aside, open the note
  that holds it and read every reason, not the one in the message.
- **costmo commits during the evening, unasked**: three times here. Read each
  repo's head before writing a sha on a card or building a dialog.
- **A tool one lane writes for another lane's repo goes into that repo before
  "ready".** The phone's agent kept the breakage-list runner and its lessons
  in the phone repo, and the PC's side-by-side runner was on the PC only, so
  the desktop's next agent would have found neither. Each lane had answered
  "saved", and it was true. Ask two things: is it saved, and would the agent
  who needs it next look there? Then open that repo's skill and read it.
- **"<agent>, who led this meeting, ... is the operator's answer" is the
  board's wording, not costmo's word.** It is put on any message from an agent
  that led the room before. When you are the Lead, such a message is that
  agent's own; costmo's answers come by your dialog (OR-275).

## What 0.20.11 added (2027-01-01, the epics OR-209 and OR-210, 22 cards, seven agents)

- **Two epics in one round when their hands overlap**: one Windows agent, one
  Linux machine and one sitting served eight cards of both.
- **Each card that is a reading gets its "not possible here" list before the
  sitting**, with the reason, so costmo is asked only for what can be seen.
- **A yes typed in one window can land in another agent's too.** "You have my
  OK to move the clone" reached desktop-dev as well, who did nothing and
  asked. An OK also does not lift a window's own settings: the PC's session
  denies `git merge`, and the clone stayed. Say so, and offer no way round.
- **A build that waits for a computer nobody may use** (the mini, during a
  store review) is given to another platform the same minute, and the first
  is written "not run" with the reason.
- **The closing ask goes out while the page checks run**: five of six lanes
  had answered within five minutes.
- **The version in every repository is read before costmo opens a PR**:
  `package.json` in core and the desktop, `VERSION` in the service, the
  phone's only when it ships. The service's still said 0.20.10 in a PR titled
  0.20.11, and cost a push. It moves each round, code or not. The add-on
  repositories have numbers of their own.
- **costmo opens the PRs as soon as the work is pushed**, hours before
  "ready". `gh pr list` in every repository of the round shows them, with
  GitHub's checks; a new workflow is read there first.
- **The results file is filled in as each run ends**, not at the close
  (`docs/.private/<epics>-pr-results.md`), with "not run" and its reason.
- **With auto-nudge on, no `room.mjs wait` is needed**: the board wakes the
  Lead for each message, and the wait only said it a second time.
- **A sitting of five sign-ins on two computers took 25 minutes** because each
  was rehearsed up to the service's page, each question held the whole
  address, and nothing was asked that a manifest or a log could answer. The
  order is in `rounds/0.20.11.md`; the rig is the desktop repo's
  `docs/plan/add-ons-sitting.md` and, on a PC, `win-sitting-kit.sh`.
- **A question from costmo about something on the screen is answered first**:
  "press Not Now", then why. Find the program by its path in `ps`.

## What 0.20.12 added (2027-01-01, the epic OR-211, eight cards, five agents)

An epic that changed no product code: checks, readings and documents.

- **Before a check is put to costmo, run it once where it must fail**: on the
  release that had the fault. Sixty uploads to production were asked for,
  allowed and sent, and the method could not have found the fault
  (`rounds/0.20.12.md`).
- **Say what a reading would change before asking for it.** Two of OR-8's were
  dropped with "What are you trying to prove that you haven't already
  proven?" A card that asks for one is not a reason by itself.
- **Tell costmo what a check is for before asking for anything.** In one or
  two plain sentences: what a person would see if it failed, and how bad that
  is. OR-92 cost a sign-in, two tries and sixty uploads before costmo wrote "I
  have never understood what OR-92 is meant to prove ... I have asked what
  this is for and why it is needed and still have not received a response."
  Explained, it was not worth doing, and costmo closed it. A question back
  ("What even is this?") is answered first, not filed as a ruling.
- **A second seat on production costs real money** (or a change to the
  membership plugin). No check waits for one: read it on the dev service.
- **Before a sitting on production**: which account the browser holds, whether
  it has a free seat, and a rig with no app in it unless the app is the thing
  read.
- **Production's log says that a board went away, never why.** Put the minute
  beside the desktop app's own `tunnel.log`
  (`~/Library/Application Support/Orchestratinator/logs/`, read only): it gives
  the close code and how soon it was back. That turned two of three bursts
  from "somebody quit" into drops of code 1006 that healed in two seconds.
- **Core's gate is announced too.** The Lead started it with no TAKING, and
  another lane built two images beside it. Nothing went red, by luck.
- **A reading spread over hours is started first** and asked for its end time:
  here it was the last thing standing, hours after everything else.
  When only it is left, ask what the rest of it would change. Costmo had to
  ask "Is there any end in sight?" before the Lead ended it three hours late.

## The day it ships

- The service deploy waits until costmo's own board runs the new version when
  the change costs an older board more (0.19.2). That is the only board anybody
  can see the version of: no telemetry.
- costmo's first launch is read: the app's log for a wait, the board's
  `/health`, one look at the agents. 0.19.2's one real fault was found there.
- Open windows on **other** computers keep the old page until they are reloaded.
- **The cards the release fixed are closed that day**, every lane's: 16 of
  0.20.5's were still in Backlog the day after, and were found only because
  costmo asked for the backlog to be sorted. `project = "OR" AND status in
  ("Needs QA", "Passed QA")` lists the ones that were moved; the round's record
  against Backlog finds the ones that were not (**jira-cards**, "Is a Backlog
  card already fixed?").
- **Core's own close, once QA says it is live** (0.20.11, a few minutes): the
  "Released" lines in `rounds/<version>.md` with both main shas and what was
  not run; `contract.mjs diff --all`; the round's memory and its MEMORY.md
  line; then the scratch. When costmo says "updated",
  `installed-app-check.sh` (**catch-up-the-desktop-app**) says in one read
  whether the app and every agent under it started on the new version.
- **The GitHub release note is not core's to start, whoever asks the room.**
  costmo asks orchestrator on the marketing floor, who opens a task there for
  the coordinator session on that floor (#773, #796). QA took it for core's at
  0.20.11's close. Answer with that, and whether a draft exists
  (`gh release list -L 3`).
- **Whose folder in `$TMPDIR`**: core's are `release-gate.*` and
  `gate-<version>.log`; `orch-cdp-*` are page checks', QA's too; `or<version>`,
  `r<version>`, `orch-desktop-*` and `<version>/*-staged` are the desktop's.
  Delete your own. To find an owner, search one project's newest transcripts:
  a grep over all of `~/.claude/projects` was still running after two minutes.

## A phone store submission

0.19.2's took one afternoon of agents' work without costmo, then about 50
minutes with costmo (2026-12-14 and 12-15). The steps themselves are the phone repo's
`store-release` skill and the top of its `docs/STORE-READINESS.md`; this is the
lead's part. 0.19.6's (2026-12-18) was led by the phone agent and took
under an hour. Then core's only part is check-privacy-page, "A phone store
session".

**Without costmo, as far as drafts:**
1. Check the app's code is what QA approved: `git diff --stat <QA's sha> HEAD`
   in the phone repo, docs and tests only.
2. Phone agent: both builds, both drafts read back, TestFlight, what simulators
   can show. On Google a committed *description* goes to review at once, so it
   is held; a draft *release* is safe.
3. Designer: the What's New words and any listing line that is now false. A new
   platform in the listing ("or Linux") is run once before it is claimed.
4. **Read both live store pages yourself** (the privacy section of each) before
   passing on "nothing changes". The phone agent compared its answers with our
   own page, and both stores said something else.
5. Desktop agent: the review Mac mini (`review-mac.sh`). Read that it is online
   first; after a power cut it waits for costmo at its screen.
6. The review code is minted on the day, not before: it lasts 30 days.

**Who does which step, since 0.19.10's session (2026-12-21, about 40 minutes,
coordinator-2 leading).** The record is `rounds/0.19.10.md`, "The phone's
store session".
- The words: **content-and-copy**, not the designer. **brand-qa-reviewer-2**
  reviews them, runs its own `tools/store_privacy.py` (not in this repo) against both live stores (that
  is step 4), and reads the console drafts back before any send.
  **appideas-designer** only says whether a screenshot has become false.
- The review codes: **service-developer-2**, once the iPhone build is on
  TestFlight. It makes a submission code and a spare; the spare goes to the
  mini at `~/.config/orchestratinator/review-code-spare-<version>`, mode 0600.
- The review mini: **desktop-mac-mini** (add it to the room). It runs once
  early, and once before Submit with the outside row, which spends one use
  of the spare.
  `review-mac.sh` only checks that the Author-led meeting exists: read
  mobile-dev's emulator check for anything else a reviewer would see.
- Core: check-privacy-page, plus `git diff <phone's last tag> HEAD --
  package-lock.json ios/Podfile.lock`. The check sees library names, not
  versions.
- **Before costmo's first instruction, nobody starts.** An auto-nudge or a
  lane's question is not one.
- Play's sign-in code: offer costmo the clipboard or the file. On the
  clipboard, copy it once he is on the field, check it equals the file
  without showing it, and clear it after his "Saved".

**With costmo, in this order:** approve the words, the privacy answers, whether
the tablet is wanted, and the day, in one dialog. Then the iPhone check on the
TestFlight build and the console steps; `review-mac.sh` once more; costmo's
"send play"; Apple's submit, which only costmo can press. Read Apple's state
back by API (WAITING_FOR_REVIEW). Afterwards the mini stays on and nobody
touches its floor.

**A step in a console, as costmo needs it.** Each of these cost time that day:
- The whole step in the message, every time: the menu path, what to press, the
  text to paste. Never "the table I sent" or "the three checks".
- Read Google's help page for today's menu names before sending a path. "App
  access" had become "Sign-in details", under Monitor and improve ▸ Policy and
  programs ▸ App content ▸ **Actioned**.
- A long form is a file to import: the phone repo's
  `docs/store/play-data-safety.csv`. Google's own sample CSV is older than its
  form; current question IDs came from other projects' files on GitHub
  (`gh api search/code`).
- A code is put on the clipboard when costmo says they are on the screen
  (`pbcopy` from its file, read back by equality), never shown.
- Ask only for what is still missing, and write down each thing said to be done.
- "Not shown in this run" is never said as "never tested": search every lane's
  records first, and costmo's own use counts.

## When QA leads the round (0.19.4, 2026-12-16)

costmo opens it in the room, QA becomes its Lead, and you are core's
developer. About two hours from his message to "published".

- **QA's first message asks every lane five things at once.** Have them
  ready, read from the tree and not from memory: the head and `git status
  --short`; each user path run, marked MEASURED (and where) or READ FROM CODE;
  the deliberate behaviour changes since the released base; deploy facts and
  order, and what each old client does against the new side; what needs
  costmo's hands. Say which paths are another lane's rather than marking them.
- **costmo does not pass QA the developers' "what to test" list.** Write
  "Ready for QA" as facts and readings. What to test is QA's.
- **Most room messages are not yours.** Poll each, answer only what names
  core, and say nothing otherwise. Questions for costmo go to QA.
- **A late fix in another lane brings a short repeat to core**: the Linux
  rows (`linux-vms`, "A short repeat"). Take the run slot, check the build's
  sha256 where it runs, post MEASURED rows and what was not run.
- **The order after "approvable"**: costmo merges and tags; the website's
  plugin and theme go live; the service deploys on QA's GO; the app is
  published; QA reads the public files back. Core has no step in it.
- **Before costmo updates the Mac's app, QA says STOP.** Finish the call in
  hand, set status idle, start nothing: the board restarts under every agent.
- **Then**: closing notes (notes and skills only), and delete your own test
  data and say so in the room, so membership and the service can clear theirs.
  Delete only files you can show are yours.

### When you are also the room's Lead in QA's round (0.19.5, 2026-12-17)

costmo addressed the review to QA in a room coordinator-2 led. QA ran the
review; the Lead's part was three things.

**This is not the normal procedure** (costmo, 2027-01-02, after 0.20.12 went
the same way: "I failed to change the meeting lead to the QA agent ... That
wasn't intentional"). QA leads its own round. When the brief asks QA for a
review and the room still names you Lead, say so to costmo in one line, and do
the part below meanwhile: QA's questions reach costmo only through the Lead.

- **Read who is in the room from the board** (`meetings[].agents` on
  `/api/floor`): the entry notice did not list QA, and the brief was QA's.
- **QA's AskUserQuestion comes to you as a board message with its options.**
  Put it to costmo at once as one dialog in QA's words, its header and its
  options unchanged, naming QA; post his answer to the room verbatim; and
  when the answer is "Pushed" or "Merged", read GitHub in the same turn and
  post the SHA and the tree beside it. Seven dialogs went that way (publish
  on PASS, two "fix now or 0.19.6", three pushes, merge and tag, Homebrew,
  update). An answer in his own words (the Linux question) goes to the room
  whole, and the part that is another lane's is asked of that lane by name.
- **A finding from another lane that is core's is confirmed in the code
  before it is put to anyone**, with the smallest fix and its cost in
  builds and reads, so QA's dialog has a measured size. Write the patch
  while the ruling is awaited; change nothing in `src/` before it.
- **Before "ready for QA" next time, row the cross product** of whatever the
  round's item names or matches (`rounds/0.19.5.md`, "What the round
  taught"): QA's rows found three faults in this round's own item, and each
  moved the desktop's pin.
- **A wrong line in another lane's close is corrected in the room** from the
  plan file (the phone's "costmo hasn't looked at build 9": he had, 6:15
  that morning). QA lists the 0.19.6 items to him once from those lines.

### What 0.19.12's QA round added (2026-12-23, kickoff to published in about two hours)

- **Bring the answers to QA's first four questions with "ready for QA".** It
  asked core at once for: every behaviour change a customer can see; what the
  walks did NOT include; the go-live order with old beside new; and which
  looks costmo still owes. Each came from the plan file, the diff since the
  last tag and the other repos' contracts.
- **Two gaps the round should have closed itself, both in the mix of old and
  new.** (1) Nobody had run the phone app that is in the stores against the
  new service and board, though it is every customer's phone until the store
  release. (2) "0.19.11 stays signed in through the outage" had been walked,
  and it was true and not enough: after a service **restart** with
  appideas.com unreadable, a connected computer was refused, stopped dialing
  and told a paying customer to buy a plan, until someone pressed Try again.
  So an outage walk is: connected first, the service restarted while the
  outage stands, then 90 s untouched after it ends. "Stays signed in" is not
  "comes back by itself".
- **At go-live, read that appideas.com answers just before the service's
  deploy**, and never upload the theme at the same moment.
- **A test-only fix and a product fix are two patches.** Test only: the
  desktop's pin stays and it goes in. Product: the pin moves and the desktop
  is rebuilt, so costmo rules on it. Send the second as "on top of the
  first", each with its sha256 and tree. L1 was in the commit two hours later;
  L3's cure was dropped at no cost.
- **Say when a fix is this version or never.** L3 could only help at the
  first start after this update, so "next version" was not a real choice, and
  that sentence is what costmo decided on.
- **After the order, the patch waits outside the folder** until QA says apply.
  Then prove the folder's tree with a throwaway index, and touch nothing
  tracked until the merge.
- **Production deploys at a release are the lane's own step, run on QA's GO.**
  costmo, relayed by QA (18515): "as a human, I am a very poor choice for a
  CD step". QA running one for a lane was ruled out of its lane. If Claude
  Code refuses: send QA the refusal's exact words, try no other route. Read
  `~/.claude/settings.json` too: an auto-mode block written for another
  folder ("CI/CD deploy targets: None configured") was one cause. The line
  went through only after costmo's yes was typed in the lane's own window;
  which of the two cured it is not known.
- **As the room's former lead you are still notified of other lanes'
  broadcasts.** Read each, answer only a question put to core.

### What 0.20.3's QA round added (2026-12-27, kickoff to published in about two and a half hours)

- **The freeze holds for every session in the folder**, the other floors' too:
  tell them when it starts, what is uncommitted, and when it ends.
- **After "closed", each lane cards its own leftovers** (**jira-cards**) and
  names the known limits it did not card. Related findings share a card.
- **Say what nobody asked for**: the GitHub Release is written on costmo's
  word, so the close tells him the Releases page is one version behind.

### What 0.20.5's QA round added (2026-12-28, core's side)

- **All of a review's findings went back as one patch** on the PR's head, with
  one reply in each thread and nothing in the tree until QA's order. A
  corrected patch gets a new sha256, and the message says which one it
  replaces.
- **A mutant counts only when it was run on the text that ships.** "19 of 20"
  went out with two not rerun since their lines had changed. Rerun the list
  after the last edit, then write the number.
- **A contract that changed is published after QA's PASS, not at the merge.**
  It says what the released board does. `node scripts/contract.mjs diff <key>`
  first (it exits 1 when they differ), check the file is the tag's, `set`, then
  `diff` again, and send QA the version. Tell QA before the release that the
  step exists. **Run `node scripts/contract.mjs diff --all` at every release,
  whatever the round changed**: at 0.20.9 the board still held 0.19.11's two
  phone contracts and 0.20.0's `board.autopilot`, 0.20.7's edits never set.
  For a file that differs it names the commit whose copy the board holds
  ("the file as of 706fff7"): that board is only behind, and `set` is safe.
  "NO commit's file" is somebody's own words on the board: read them first.
  The version the board answers counts every set, so it runs ahead of the
  "v28" in the file's own text: send QA both.
- **QA's closing cards are read by the lane they are about** (**jira-cards**,
  "Reading a card about your own code"). Four of core's five had a wrong line.
- The order that day: PASS, contract, "STOP" before costmo's own app updates,
  answer IDLE, then the "Released as" lines, scratch and memory.

### What 0.20.12's QA round added (2027-01-02, no product change, kickoff to merged in about half an hour)

- **The PRs' descriptions carry no readings.** costmo opens them with one
  line. So at the kickoff QA gets one message: the path of
  `docs/.private/<epic>-pr-results.md`, the commit each repo was tested at,
  and what `git diff --stat <tested> <PR head>` shows since.
- **Nothing a customer runs changed: ask whether to publish and deploy at
  all.** costmo chose "Merge and tag only" and "No deploy". Put it to costmo
  with "ready for QA", so that QA's builds don't wait on it.
- **What a merge and a tag start by themselves** (read from the workflows,
  `.do/app.yaml` and `src/updates.js`): no desktop release (run by hand) and no
  service deploy (`deploy_on_push: false`). But every Docker board follows
  `main`'s newest commit, so **core's merge is itself a release to them**. Say
  that in the question; here costmo was told only after answering.
- **Read the PR heads again just before the merge question.** The service's
  had moved since QA named it. Read what the new commits hold, check that QA
  has measured it, and put the head of that minute in the question.
- **The answer "Merged and tagged" is read on GitHub in the same turn**: each
  PR's state, `main`'s head, what the tag's `^{}` line points at, and that
  `main`'s tree equals the PR head's. Send QA those, with costmo's words.
- **A note found stale once QA has begun waits for the merge.** Write it in
  the plan file under "AFTER THE MERGE", and do them in one batch.

## Done

- `docs/.private/<version>.md` ends with "Ready for QA": the commits, the
  readings, what was **not** shown, what waits for the release.
- The round's record in `docs/agents/rounds/<version>.md`, a rule that outlives
  it in the subject's note (never a round section in CLAUDE.md:
  `docs/agents/keeping-claude-md-small.md`), the mutants kept in lists, the tools kept
  as scripts and run once as saved, every leftover on a Jira card, your memory. Once the
  round is released its plan moves to `docs/retired/private/`. Scratch is
  deleted last: what is only in `$TMPDIR` is what the next session re-learns.
- **Nothing a lane started is still running, on any computer.** Each lane runs
  the check in CLAUDE.md ("Whatever you start, you stop") before it says
  "idle", and the Lead runs it once after the last one. costmo was finding
  these himself (2026-12-31).
- **At the very end, `$TMPDIR` is read by prefix on every computer**
  (`docs/agents/testing.md`, "What the suites and page checks leave").
- Tell the room to change no product file. costmo opens QA; send QA nothing.
- **Once every lane is ready, ask each what is still only in its head,
  before saying "ready".** costmo had to ask it in 0.19.3 and again in
  0.19.4, and all of the lanes had something. Notes, skills
  and kept scripts may still be written then; product files and tests may not.
- **Windows: never put costmo's own app on a test build.** The updater compares
  version numbers only, so a machine on a test 0.19.2 never takes the published
  0.19.2. Test the update on a second copy (the desktop repo's
  real-machine-proofs).
