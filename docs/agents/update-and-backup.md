# Updating from the page, and one floor of a backup

## Updating from the page

Issue #40, 0.10.19. The board checks GitHub for a newer build and says so
in the header; **Update** has the host beside it bring the server, the host
and the plugin to that commit, and the page reloads itself onto it. The
server half is [`src/updates.js`](../../src/updates.js), the host half
[`host/update.js`](../../host/update.js), the page a lifted section of
`src/ui/app.js` ("updates: what the page decides"); the suite is
`test/update.mjs` and the page is **check-update.mjs** in
**verify-ui-change**. Each of these looks simpler than it is:

- **A build knows its commit because the image build reads `.git`.** The
  image has no `.git` and no git, and `.dockerignore` keeps `.git` out of
  the context. `docker-compose.yml` hands the clone's `.git` over as a
  second build context (`additional_contexts: gitmeta`), and the
  Dockerfile's last `RUN` bind-mounts it for one step and writes
  `BUILD_COMMIT` with `src/build-info.js` (plain fs: HEAD, the loose ref,
  packed-refs). Nothing of `.git` reaches a layer. Measured 2026-11-04: the
  image read `0c0a5e3` and `/gitmeta` did not exist in it. A plain
  `docker build .` has no such context and fails at that step; build
  through compose, or pass `--build-context gitmeta=./.git`. A dirty tree's
  build records HEAD and not the edits. `/health` and `/api/state` carry
  `commit`.
- **Commit decides; the version is only shown** (the issue's Decided). A
  check is one API request, the branch's last 100 commits: the newest, and
  this build's place in the list is how far behind it is. A build not in
  the list costs one compare (`diverged`, `ahead`, or `missing`, which reads
  as unknown and offers nothing). The version comes from
  raw.githubusercontent.com, which is not the API and not counted. The list
  is kept, so after an update the board reads "You have the latest" with
  nothing fetched.
- **The whole Update on a real container is walked with
  `verify-ui-change/update-walk/`** (its README): the last release on a
  scratch Docker board, the page's own button, the tables compared before
  and after. A container spends its first check at its start, so Check now
  in the first minute answers from what is in hand.
- **Sixty requests an hour is shared by Check now.** Contacts are at least
  `ORCH_UPDATE_MIN_GAP_MS` (60 s) apart however often it is pressed; a press
  inside the gap answers from what is in hand and says when it may ask
  again, and a 403 with the limit spent stops all contact until the reset,
  said as a time. The automatic check is a 10-minute tick that does
  anything only while checking is on and nothing succeeded on the followed
  branch in 24 h (a failed try waits an hour), and only on a board in a
  container: every suite starts bare servers, and each would otherwise
  spend the operator's sixty an hour from his address and make the suites
  depend on GitHub (`test/update.mjs` holds that). Checking off means the tick
  does nothing and a change of branch asks nothing; only Check now
  contacts GitHub.
- **Which host updates: the one whose clone runs this board's container.**
  Inside Docker the hostname is the container's short id; the host asks
  Docker for the container labelled with its clone's compose working
  directory and service (`docker ps --filter label=…`, not `docker compose
  ps`, which needs `.env`) and reports it on every registration, beside its
  build, its clone (branch, HEAD, every uncommitted path, untracked
  included) and whether launchd supervises it (`XPC_SERVICE_NAME`). No
  other join says "the machine the board is on" without guessing. The
  board computes the refusal from that report (`refusalOf`) so the
  confirmation shows it instead of a button that would only be refused,
  and the host checks again before it touches anything.
- **Refusals are refusals.** A dirty clone, a clone off the followed
  branch, a clone with commits the branch lacks (not fast-forwardable), a
  host not under launchd (nothing would start it again; #26/#28), a board
  run bare (no container to replace). Never a stash, a reset or a checkout
  of another branch: on this machine the clone is a working tree, and
  `issues/40` is refused here by design.
- **The steps, and what a failure leaves.** preflight → fetch (over HTTPS
  from the public repo: a LaunchAgent has no ssh agent, and `origin` here
  is an ssh alias) → `git merge --ff-only` → `docker compose up -d --build`
  then `/health` answering as the commit → `claude plugin update` only when
  `plugin/` differs → exit, and launchd starts the new code. A build that
  fails, or compose saying `Running` (nothing replaced), puts the clone
  back with `git reset --keep`, so the clone and the board stay on the
  build that is running. Past the rebuild nothing is undone.
- **A run that stops past the rebuild stays on the page until it is
  finished** (QA, PR #42 finding 1). By then the board answers as the
  commit, so nothing is newer, the offer is gone, and the page has
  reloaded off the dialog. A failed plugin step or a host that never came
  back from its restart then left one log row and Settings reading "You
  have the latest" with the host on the old build. Now `stoppedOf` (a
  failed run whose commit is the running build and whose `from` is not)
  keeps an **Update stopped** button in the header and replaces "You have
  the latest" in Settings, and the dialog says what is on which build and
  offers **Finish the update**: the same steps for the same commit,
  carrying the stopped run's `from`. The host skips the rebuild when
  `/health` already answers as the commit (a rebuild of an unchanged tree
  only says `Running`) and compares `plugin/` from that `from`, since the
  clone is already at the commit. Finishing is the remedy because the
  alternative was telling the operator to type `claude plugin update`.
  Finish is asked only of a host whose report says `capabilities:
  ["finish"]` (`CAPABILITIES` in `host/update.js`). A host from before it
  (`e578070` and older) ignores `from`, skips the plugin and closes the run
  as done with the plugin old, and after a plugin failure that host was
  never restarted, so it is exactly the one that would be asked (QA, PR #42
  N1). It is refused in words instead. A new thing the board asks of a
  host's update code goes in that list the same way. A
  run that gave up on a silent host is closed as done when that host does
  come back as the commit. Two things that close a run when an event is
  lost at a restart are pinned in `test:update` (QA's Info 3): the board
  marks the server step done itself when it starts as the run's commit,
  and the host retries undelivered events for up to a minute before it
  exits.
- **The host is always restarted**, even when `host/` did not change, so
  every part reports the commit it was asked for. The run closes when the
  host registers again as that commit, not when it says it is going; a
  run with no word for 20 minutes ends as failed, naming its last step.
- **The page reloads only for an update, once.** It reloads when `/health`
  answers as a run's commit and the page was loaded from another build; a
  deploy by hand reloads nobody, and the reloaded page does not reload
  again. While a run is open it reads `/health` every 2 s whatever
  auto-refresh says. A desk's popout (#19) is the same page on the same
  build and does the same: its `tick()` returns early and draws nothing of
  the board, so it calls `renderUpdate` itself. Without that a popout kept
  the old page code after an update (found merging #19 in; red in
  check-update.mjs without the line).
- **Settings are rows, not localStorage** (`settings` table, `updates.*`
  keys), so every browser sees one value and the daily check is once per
  board. Not in `BACKUP_TABLES`: a restore that turned checking back on
  would be a setting changed by a file nobody looked inside.

A real update on the live board was read once, 2026-11-15, when costmo
merged PR #55, put the clone on `main` at the merge by hand and pressed
Update (run `mwi3pd86-ddfc8e0`, `e651798` → `ddfc8e0`). It took 8.6 s from
the run's start to the host back as the commit: preflight, 0.7 s; the
rebuild and `/health` answering as `ddfc8e0`, 6.5 s; the host's exit to
its registration under launchd, 0.8 s. The run closed `done`. The host
logged one failed work poll while the container was replaced, which is
the relay riding out the restart. Read afterwards: `/health` at the
commit, the served `floor.js`, `app.js` and `hub.js` byte for byte the
tree's, and the host's process started after every `host/*.js` on disk.
Two steps did nothing in that run, so they are still measured only on
stand-ins: the fetch and fast-forward (the clone was already at the
commit) and `claude plugin update` (`plugin/` was the same in both
commits). Before that day every step had been run against real git and
real processes with stand-ins for `docker` and `claude`, and the two
Docker halves (the image recording its commit, and the host finding the
live container from launchd's environment) each for real.

## One floor of a backup

costmo, 2026-11-19: after a full import from the Docker instance he kept
working on one floor (`e3-roominator`) there, and wanted that floor in the
app's instance without losing what was said on it since. A whole-board
restore would have dropped everything done on the app since the import, and
the restore route's own comment refuses a merge for a reason that still
holds: ids count per instance. Read off the two real exports that evening:
the floor's 175 new messages carried ids 3526 to 3700, and the app had
given 3526 to 3620 to other floors' rows meanwhile. So **Settings → Recover
from a backup → "Or bring over one floor"** (`POST /api/admin/backup/floors`
lists a file's floors, `POST /api/admin/backup/restore-floor` confirmed by
typing the floor's name), with the rules on `restoreFloor` in `src/db.js`:

- **Nothing here is lost.** Refused, with nothing changed, when the floor
  here holds a message, task or audit row the file does not, a task the file
  has older, or a contract at a later version. Rows are matched by what they
  are (author, time, text), not by number: a number is the instance's, and a
  second import of the same floor would otherwise be refused over the rows
  the first one renumbered. The floor restore's own audit rows are this
  instance's and are kept across the next one.
- **An id never means two things.** A row the floor already has here keeps
  the number it has here. Any other keeps the file's number while that is
  free and later than every number given so far; past the first clash, every
  row is numbered above everything here, in the file's order, so the floor
  still reads in the order it was written. A free number after a clash is
  not kept, because it would sort before the renumbered rows.
- **Read positions follow their messages** (`poll_cursor` to the new number
  of the newest message it had read). An agent that remembers a number from
  the other instance can be handed messages again, never fewer: its `since`
  is from the other sequence and is below the renumbered rows.
- **A remembered task number cannot touch another floor's task**: the task
  tools are `WHERE channel = ? AND id = ?`. Renumbered tasks are said in the
  report and the audit row, and an agent that asks for its old number finds
  nothing and lists.
- **A whole file's routes take a whole file's size.** The board parses 4 MB
  everywhere but the restore paths (`RESTORE_PATHS` in server.js), and a real
  export is 14 MB: the first rehearsal on real data was refused at the door,
  which the suite's small fixture could not see. check-settings pads its
  file past 4 MB for that. The restore paths take 512 MB (128 before
  0.20.3, which a year of the work record alone passes; QA, #108 M1). That
  is about the most possible: a body is parsed as one string, and Node's
  longest is just under it. A guest and another site are refused before the
  file is parsed; a larger limit keeps that order. The owner's own page has
  no key to check, so nothing can be asked of it first.
- **Names here win** (`agent_profile` is per agent): taken only for an agent
  with none here.

Rehearsed on the real exports (app 0.14.0 and Docker 0.12.12, 2026-11-19) on
a scratch board: the floor arrived whole (372 messages, 28 tasks, 9
contracts, 7 agents) in the order written, every other floor's rows were
unchanged by id and text, 175 messages and 6 tasks were renumbered, cursors
followed (3700 to 3875), and the same file restored a second time. Moving
the agents after it is the release (Take a desk on each folder), which
brings their conversations. Tested in `test:auth` ("one floor of a
backup"), `check-settings.mjs` ("one floor of a backup"), with
`mutants-floor-restore.suite.json` and `mutants-floor-restore.page.json`.

## Boards an old release left (`test:old-boards`, OR-144)

`openDb` changes a customer's database at every start, and every other suite
opens a new one. This suite opens three that old releases wrote (0.17.0, 0.19.12
and 0.20.2, as SQL text in `test/fixtures/boards/`) with today's code, twice each.

- **Every row must read as it did**, but for what `CHANGES` in the suite names:
  the release that made the change, the table, and what becomes of a row. A
  statement meant to change rows that are there gets its line; anything else
  red is harm to somebody's board.
- **A new table or column needs nothing** unless it arrives filled. The suite
  compares the columns with a new board's, so a column written in `CREATE TABLE`
  and not in `addColumn` is red.
- **Add a board when a release's database changes shape or meaning:**
  `test/fixtures/boards/make.sh v<version>` (20 s). What that release could leave
  and its practice board does not goes in `left-<version>.sql` first. A kept file
  is never edited or made again, so `make.sh` refuses to.
- The breaks it was proven with are `mutants-old-boards.suite.json`
  (**mutate-in-a-copy**), 13 of 13 red.
