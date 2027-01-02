# Working in this repo

Orientation for an agent that has not been here before. The README explains what
the orchestratinator is and how to install it; this file is the handful of things
that are easy to get wrong and expensive to re-learn.

## How these notes work

**This file is sent with every request, so it holds only what every session
needs.** The rest is in [`docs/agents/`](docs/agents/), moved there word for
word on 2026-12-14, when this file had reached 518 KB and was about half of
what a session here cost.

- **Before you change a file, read the notes its row names** (next table).
  They hold measured faults and costmo's rulings, and most of them look wrong
  until you read why. A note costs 1,000 to 12,000 tokens, once. Read what is
  named, not the folder.
- **`CLAUDE.md, "<a title>"` anywhere in the code, the skills or the notes**
  is a heading in those files if it is not here. Titles were kept:
  `command grep -rn '^## .*<words>' docs/agents`. A rule with no title is
  found the same way, by its function or route.
- **New records go there, not here.** A round's record is
  `docs/agents/rounds/<version>.md`. A rule that outlives the round goes in
  the subject's note, and its file in the table. Only what every session
  needs, whatever it works on, is added here. `test/smoke.mjs` fails past
  50,000 bytes, or on a note this file does not name. How to keep it this way,
  and how another repo does the same, is `docs/agents/keeping-claude-md-small.md`.

| Before touching | Read in `docs/agents/` |
|---|---|
| `host/agent.js`, `host/desk.js`: messages, receipts, permission modes, `/model`, `/clear`, waking, stopping | `desk-process.md`; what `Desk.watch` and `follow` take up, `rounds/0.18.6.md` |
| `host/index.js`, `dialog.js`, `log.js`, work kinds, the protocol number, running under launchd or the app | `host.md`; a dependency bump, the Linux folder dialog `rounds/0.19.11.md` |
| a program the host runs and waits on (`host/exec.js`, `bounded`) | `rounds/0.19.2.md` |
| no desk of one computer answers on the floor; `lookAround`, `Desk.watch` | `desk-process.md` ("One desk's read never holds the others") |
| a host killed outright, a leftover desk, the desk-pids file, a guest's own computer | `desk-process.md` (the task 340 bullet), `rounds/0.19.7.md` |
| `host/mcp.js`, `identity.js`: bindings, Take a desk (the `bound` event), move, release, Leave | `moving-and-releasing.md`; inside a git repository `rounds/0.18.5.md`, `rounds/0.17.11.md`; a computer on two boards of one operator, a binding put back, `rounds/0.19.12.md` |
| `host/seats.js`, second sessions (`qa-2`), `sweepTwins` | `one-agent-several-sessions.md` |
| `host/auth.js`, sign in, MCP reconnect, what a desk is told about a meeting room | `asks-and-notices.md`; a sign-in ended by its caller `rounds/0.19.5.md` |
| Open in VS Code, Open in Claude | `rounds/0.18.6.md`; Linux `rounds/0.18.2-linux.md`; a settings folder kept elsewhere `rounds/0.20.7.md` |
| `host/canary.js`, `version.js` | `desk-process.md`; its banner `rounds/0.17.3.md`; what a kept result is named by, and the lock, `rounds/0.19.11.md` |
| Windows: any `.ps1`, `supervise.mjs`, any new spawn | `windows.md`, and "On Windows" in `desk-process.md`; a desk's Job object (`host/deskjob.js`), a Claude Code command or npm's `claude.cmd` (`host/plan.js`) `rounds/0.19.9.md` |
| anything tried against the production service, from a board or by hand | `rounds/0.20.12.md` ("What the round taught") |
| a plan key, a seat, an account, an invitation, which phone reaches which computer | `rounds/0.19.4.md` |
| attachments, `uploads.js`, `send_file` | `attachments.md`; `send_file` in `service-and-guests.md`; a message held for its file `rounds/0.19.5.md`; a refused upload's connection `rounds/0.20.8.md` |
| `src/relay.js`, guests, buildings, who may do what | `service-and-guests.md`; `rounds/0.17.5.md` (answering), `rounds/0.17.3.md` (paths), `rounds/0.19.2.md` ("A guest is cut in two ways") |
| a question or a permission on the floor | `asks-and-notices.md`, `desk-process.md`, `rounds/0.17.5.md`; a begun answer across a restart `rounds/0.19.5.md` |
| errors, "needs you", a desk's state, waiting, the freeze, several sessions in one folder | `mobile-board.md` ("not an error"), `rounds/0.17.6.md`, `rounds/0.17.7.md` |
| nudges, the Needs you list | `mobile-board.md`, `rounds/0.17.4.md`, `rounds/0.17.5.md` |
| Autopilot | `autopilot.md`; a usage limit waited out, and what empties its reset, `rounds/0.20.2.md` |
| any route, field or code a phone reads | `mobile-board.md`; a send's `key` and what the gate does under load `rounds/0.19.6.md`; `words` on a turn with files and a room send's sender, by who asks, `rounds/0.19.11.md`; who wrote a line (`by`) `rounds/0.20.9.md` |
| what a page or phone polls, `src/changes.js`, `unread.js`, `feed.js` | `rounds/0.19.2.md` |
| a page reloading itself, `isWorking`, a handoff kept over a restart, reading an old conversation | `rounds/0.19.3.md` |
| push, Walk away, the phones popout | `rounds/0.17.8.md`, `rounds/0.17.12.md` |
| a meeting room, its window, its box on the floor | `meeting-rooms.md`; the Lead `rounds/0.17.14.md` and `rounds/0.18.3.md`; reopening by the board `rounds/0.19.2.md`; closing its window in the app `rounds/0.17.8.md`; Add a desk, the header and the words at the bottom `rounds/0.20.8.md` |
| the Needs you and Meetings windows | `rounds/0.17.7.md` |
| add-ons: `src/addon*.js`, `host/addon*.js`, `src/ui/addon.*`, the Add-ons section of Settings | `add-ons.md`; what was read and what was not, `rounds/0.20.md`; the work record, storage, save and events, `rounds/0.20.3.md`, and what was wrong in them `rounds/0.20.5.md`; whether Remove ends the access, `rounds/0.20.11.md`; a submission, another add-on: the **work-on-add-ons** skill; the public repository is agent orchestratinator-add-ons' |
| archive, hide, empty desks, nameplates, select desks | `floor-and-desks.md`; New session and Model… for several `rounds/0.17.15.md`; Take a desk's proposed agent and NAME `rounds/0.19.9.md` |
| the header and its popouts | `rounds/0.17.4.md`, `rounds/0.17.12.md`; "Update available" `windows-and-settings.md` |
| popouts, `hub.js`, floor tabs, `window.orchAttention`, Settings | `windows-and-settings.md` |
| a dialog, `patchBody`, the chat box | `dialogs-and-chat-box.md` |
| `readTranscript`, a field on a turn, subagents, History | `turns-and-history.md`; a conversation's title, `titles.json`, `rounds/0.20.7.md` |
| the Teams view, `src/rename.js` | `rounds/0.18.4.md`; renames since, and the round's other fixes, `rounds/0.19.8.md`; a rename's line once its old name is taken, a guest's refused seat, `rounds/0.19.10.md` |
| New team, names in other scripts | `rounds/0.17.11.md`, `rounds/0.17.13.md` |
| the page's Update, backups and restore | `update-and-backup.md` |
| the live board or its clone | `live-instance.md`, and "Three boards" below |
| **any code, before running a suite** | `which-suites.md` |
| a red, a flaky row, a killed run, a new test | `testing.md`; a row that can't fail, an absence, a hung page check `rounds/0.20.13.md` |
| README, public docs, plans and seats | `public-docs.md`, `rounds/seat-packs.md` |
| a release | the **lead-a-round** skill, "Conventions" below, `rounds/0.19.2.md` ("Released as") |

**Open work is in Jira, project OR, and nowhere else** (costmo, 2026-12-27).
Read and write it with the **jira-cards** skill. No note, skill, memory or
comment keeps a list of owed work: a leftover becomes a card the day it is
found. Finished and stale text is moved whole into `docs/retired/`, never
struck through, and nothing in there is work. What must not be public goes
in `docs/retired/private/` (gitignored), a closed round's plan included.

## Before starting a round

A round opens from its Jira cards. Its plan is in `docs/.private/` on
costmo's Mac (gitignored, since this repo is public), in a file named for the
version. Read the plan first, its "Risk and reward" and "Not breaking what
works" before the items. No card and no plan is started without costmo's
word.

## The one rule everything else follows from

**A conversation is one `claude` process, so one app holds it at a time.** Not a
document two windows can share. The floor shows who holds a desk, and moving it
is an explicit handoff: "Open in VS Code" ends the desk's Claude Code and opens
the conversation in the editor; "Open in Claude" ends it and opens a terminal of
the operator's own running `claude --resume <session>`; the floor's next message
takes it back once that app has let it go.

**The floor's own Claude Code has no screen** (costmo, 2026-11-22). Each desk's
Claude Code is a process the host runs and speaks to as data, through Claude
Code's programmatic interface: `claude -p --input-format stream-json
--output-format stream-json --verbose --permission-prompt-tool stdio
--replay-user-messages` ([`host/agent.js`](host/agent.js),
[`host/desk.js`](host/desk.js)). It replaced a layer that ran each desk in a
tmux window and read and typed into its screen, which broke every couple of
days as Claude Code updates moved screens (`docs/robustness-review.md`). One
system, no switch, no tmux anywhere: his words were "I don't want 2 systems,
more complications and more user choices." Do not propose bringing tmux back,
for this or for anything else, and do not propose a per-desk choice between
the two. How it was measured before it was built is
[`docs/stream-json-spike.md`](docs/stream-json-spike.md); how it works is
`docs/agents/desk-process.md`.

**So "Open in Claude" is a handoff, and that was ruled with its cost**
(costmo, 2026-11-22, by AskUserQuestion: "Accept it"). With nothing to attach
to, the terminal runs its own Claude Code on the conversation. Closing that
terminal while a turn runs stops the turn; the conversation is on disk, and
the floor resumes it with its next message. The September rule that made this
button an attach to the floor's window ("not a third seat", validated
2026-09-01) is reversed by this, not forgotten: it protected a turn from a
closed terminal, and that is the price accepted for no tmux.

**Nothing enforces this.** It is a rule the UI expresses, not a lock, and it is
worth knowing exactly how it fails before proposing to relax it. Two processes
can both `--resume` one session id and both run — measured 2026-09-01, along with
why it is not survivable: resume *reopens* rather than forks, so both append to
one transcript while neither re-reads it, and their contexts diverge silently.
The board now reports `holders` and says so on the desk rather than picking one
quietly. So: not "impossible", but "diverges without telling you", which is
worse. Do not design against it as a guarantee.

**The board's pin can name a conversation that does not exist, and a process
you cannot see can hold one that does.** Both measured 2026-09-09 on 2.1.258,
on one desk. The roster keeps a process's *first* session id, so a VS Code tab
that runs `/resume` inside writes every word into another file and leaves the
desk pinned to an id with no transcript — and `claude --resume` of that exits
on its first line. `resumable()` in [`host/claude.js`](host/claude.js) checks
the disk before handing an id over (a desk's own resume and every reopen),
falls back to the conversation with the latest spoken turn (as
`readTranscript` files it — a tab holding only `/resume` and its output is not
one) that no seat runs, and says so on the floor as a line labeled `host`. And
Claude Code's daemon keeps a conversation running after its tab has closed:
`kind: bg` in the session file, `claude bg-spare` in `ps`, "running as a
background session (<job>)" when resumed. The watch follows interactive
sessions only, so such a desk reads as empty — and a message or an open from
the floor does the move: the host runs `claude stop <job>` itself, waits for
the roster to drop it, resumes the conversation in the desk's own process and
says so on the desk (`releaseBackground()` in `host/claude.js`, called from
`Desk.ensure`). That is the one thing the host does on the person's behalf,
and the reasoning is beside it: the click is the handoff and there is no tab
of theirs to close, `stop` keeps the conversation in Claude Code's own words,
and the version that told a partner to run `claude stop` themselves stranded
a working channel for an afternoon. The first cut of the process layer
refused such a conversation with "close it there", which was that stranding
again; it was put back the same day. **A remedy is never handed to the
operator as a command.** If the floor can name it, the floor runs it on the
click.

State lives in two places, and they must agree:

| What | Where | Read it with |
|---|---|---|
| Which Claude Code processes are alive, on which conversation | Claude Code's roster | `ls ~/.claude/sessions` (one file a process) or `claude agents --json` (slow) |
| Who the board thinks holds it | the server | `curl -s localhost:8787/api/floor` |

The host knows which roster pids are its own desks' processes
(`Host.ourPids()`), so the join is direct: a conversation's process that is a
desk's own is `held: 'floor'` (its `window` reads `proc:<pid>`), and any other
interactive process on it, an editor tab or a terminal, is `held: 'editor'`
(`outside_pid`). `holders` counts every live process claiming the
conversation; above 1, see above. `window_open` is still in the payload and
means only that the desk's process is running.

## Rules that hold everywhere

Each one has a measured failure or a ruling behind it, in the note named.

**For the operator**
- A remedy is never a command handed to them. If the floor can name it, the
  floor runs it on the click (`desk-process.md`).
- No change adds a sentence, a warning or an explanation to a screen, and
  nobody asks whether to: the answer is no (`rounds/0.19.4.md`, "standing
  rule on words").
- What a normal interaction fixes is not an error, on any interface. A new
  host error code goes in `PASSING_ERRORS` or is left to stand on purpose
  (`mobile-board.md`).
- A desk never runs in Claude Code's `default` mode unless the person chose it
  (`desk-process.md`).
- A control that will be refused is not drawn as though it will work
  (`rounds/0.17.5.md`). Before hiding one from a guest, read `src/relay.js`
  for what a guest may do (`rounds/0.19.2.md`).
- Anything both views show is derived once, on the board
  (`src/agent-state.js`, `src/floor.js`), never again in a page.

**In the code**
- A shipped phone cannot be told to upgrade: what contract `board.mobile`
  lists is never renamed or removed, only added beside, and `/api/floor` with
  no `since` is answered whole for good (`mobile-board.md`,
  `rounds/0.19.2.md`).
- A channel, agent or host id off a request is read through `nameOf`/`str()`,
  and a guest check compares what the route files, never the raw field. What
  a guest is *shown* is `guestFloors`; what lets it in is `guestReach`
  (`service-and-guests.md`, `rounds/0.19.2.md`).
- A SQLite time is read through `iso()`, always; a row about a stored time
  also runs under `TZ=Europe/Berlin` and `TZ=UTC` (`rounds/0.18.5.md`).
- In `host/`, a program that is waited on goes through `bounded`, never
  `execFile` with a timeout; every spawn carries `windowsHide: true` unless it
  opens a window for the person; a `.ps1` goes to powershell as text; work
  that waits on a person or walks the disk is started and not awaited.
- A JSON settings file is written with `writeJson` (mode and symlink kept),
  and only entries this board wrote are ever removed (`rounds/0.18.5.md`).
- A polled address that changes each time sends `no-store` (`rounds/0.19.2.md`).
- A new field on a turn crosses eight places, and missing one fails silently
  (`turns-and-history.md`).
- A control in a panel that is redrawn needs an id (`rounds/0.17.12.md`).
- In a browser `window.open` comes before any `await` (`rounds/0.17.7.md`).
- Words the board sends an agent name the tool in full,
  `mcp__orchestratinator__send_message`: Claude Code has a `SendMessage` of
  its own (`rounds/0.17.6.md`).
- `protocol` in both `package.json` files moves only for a reshaping, never
  for a field added. A host says what it can do at registration, and the
  board refuses in words what it cannot (`host.md`).

**Ruled. Do not propose these again**, and read the note before arguing one:
- tmux, a second way of running a desk, a per-desk choice, or pinning a
  Claude Code version (`desk-process.md`).
- Sending a form with a question unanswered (`asks-and-notices.md`).
- A quick fold beside archive, a browser-only hide, select desks staying open
  after an action (`floor-and-desks.md`).
- Resuming the old conversation after a move that ended its Claude Code; a
  host releasing a folder on its own (`moving-and-releasing.md`).
- A room's To choice resetting after a send, plain-toggle chips, "nudge
  everyone", a stacked building, a confirm on End meeting
  (`meeting-rooms.md`).
- Autopilot hiding an agent from Needs you, waiting for a turn's end, or being
  called a loop. On screen it is "Autopilot" (`autopilot.md`).
- "Seen" in place of clearing an agent's mail (`mobile-board.md`); a Live
  Activity (`rounds/0.17.7.md`); desktop notifications or louder nudges
  (`rounds/0.17.8.md`, `rounds/0.17.9.md`).
- A Lead that starts work before the operator speaks, or moving standing
  questions to a new Lead (`rounds/0.18.3.md`, `rounds/0.17.14.md`).
- Hiding the phone's features, or calling them half-launched
  (`rounds/0.17.1.md`); prices or plan details in the README
  (`public-docs.md`); signing the Windows app (`windows.md`).
- Sending only an agent's changed fields, or one build shared by every window
  (`rounds/0.19.2.md`).
- Changing this machine's default Node (`host.md`).

**On this machine**
- Every suite, check and scratch board needs Node 24 first on PATH; the
  default is 20 and loading SQLite under it exits 139 with no words:
  `. scripts/node-floor.sh && npm test`.
- Run the suites the change reaches (`which-suites.md`). The full chain runs
  once, at the release.
- Never edit the working tree to watch a test fail: **mutate-in-a-copy**.
- A probe, kit or clean-up ends only processes it started, by pid (and
  start time), never by a match on a command line: one ended two of
  costmo's Chrome processes on the PC (`rounds/0.19.8.md`).
- **Whatever you start, you stop, in the same piece of work** (costmo,
  2026-12-31: "I've been catching a lot of scripts that were started, were
  not needed, and kept running until I asked them to be stopped. That can't
  keep happening"). That is every watcher, `tail -f`, `log stream`, server,
  tunnel, simulator, container and LaunchAgent.
  - **The default is not to start one.** His word for the one he had just
    caught was "entirely superfluous to begin with". If one read of a log or
    a status answers the question, do that. "In case something happens" is
    not a reason.
  - One that is needed has its end built in: a `timeout`, a `trap` that kills
    its children, or the harness's `run_in_background`. Never `nohup`,
    `disown` or a bare `&`. A script's clean-up runs when it is stopped
    halfway too, not only on its last line (`verify-ui-change/own-pids.sh`).
  - Nothing that outlives the session (a LaunchAgent, a `--restart`
    container) without costmo's yes to that one thing.
  - Before you report done or go idle, run this and stop what is yours:
    `ps -xo ppid=,pid=,etime=,command= | awk '$1==1 && $4 !~ "^/(System|Applications|Library|usr/libexec|usr/sbin)/"'`,
    then `launchctl list | command grep appideas` and `docker ps`. Another
    agent's is named to that agent at once, not stepped round.
- costmo's other projects load this Mac all day. Run anyway, quote the load
  beside a result, rerun a red alone, and never wait for quiet or widen a
  timeout. Read a red before calling it load (`testing.md`).
- Never wait for a run in the foreground. Start it with `run_in_background`
  and end the turn, or do other work: a desk reads costmo's messages only
  between two tool calls (2026-12-28: nine minutes unread behind a
  `while pgrep` loop).
- Before a suite, `ps` for another run on the same port; give a second run
  its own (`HOST_TEST_PORT` and the like).
- The shell is zsh: `$VAR` does not split, a glob matching nothing is an
  error, `grep` is a function (use `command grep`), `"${r}:path"` needs the
  braces. More in `testing.md`.
- While a helper or another agent works here, change shared files with the
  Edit tool, never a whole-file rewrite (`rounds/0.17.6.md`).
- A UI change is believed after **verify-ui-change**; a claim about Claude
  Code after **measure-a-real-window**; a claim about Windows after an agent
  has measured it there. A green suite has missed all three kinds.

## Three boards, one of them ours

Desks on this machine point at three different servers. **Only
`http://localhost:8787` is in scope.** `http://10.0.42.120:8787` is Chris's own
server and `https://appideas-mcp.ngrok.dev` is a tunnel — do not test against,
register with, or read from either. Most discovered desks point at 10.0.42.120,
so `[host] skipping <desk> — its board is http://10.0.42.120…` is correct
behaviour, not a fault. The host pins its board with `url` in
`~/.orchestratinator/host.json`; when desks disagree and nothing pins it, the
host refuses to start rather than guess.

**That paragraph is the launchd host's, and this folder's own window is no
longer on that board** (read 2026-11-19). Since costmo moved his work into
the desktop app (2026-11-08), this folder's binding in local scope is
`http://127.0.0.1:6724/mcp`, the app's own board, as `coordinator`, and the
app's agent is bound there too. So `whoami`, every poll and a meeting room
are on 6724, and `localhost:8787` is the Docker board the live clone runs,
with the launchd host: still never built, restarted or tested against from
here. A third board in a round is a scratch one of your own. Read the
binding, never assume it; the one-liner and the table are in
**catch-up-the-desktop-app**. And when costmo restarts the app, every
agent's orchestratinator tools go with its board (`ECONNREFUSED`) until he
runs `/mcp` in each window: read the board with curl meanwhile, and say so.

**The live instance runs from its own clone, `../orchestratinator-live`, on
`main`; this folder is for development, on `develop`.** In this folder never
run `docker compose up`, `host/install.sh`, `launchctl kickstart` of the host,
or `claude plugin update`: each one acts on the live instance. Development
uses its own ports and, for a host started by hand, its own `ORCH_HOST_ID`.
How a release reaches the live clone, and why it is two folders, is
`docs/agents/live-instance.md`.

## Conventions

- **Do what you are told. Do not do what you are not told.** costmo's
  standing rule, restated 2026-12-05 after the 0.17.8 round: "I do not
  EVER want you getting ahead of what I tell you to do because you 'think'
  you know better than I do. You don't. If you make a guess at process that
  differs from everything you have ever seen, your guess is wrong." Read his
  brief literally: "cover this topic" means discuss it with him, not
  produce artifacts. Work his words don't ask for doesn't start, and a
  coordinator stops a lane that drifts the moment it is seen. In 0.17.8,
  store listing copy and about 3.5 hours of screenshot reshoots ran on a
  brief that said to cover approval after push, with placeholders in the
  stores until the designer supplies content. It cost him hours, and more to
  undo.
- **Run the suites a change reaches; the full `npm test` runs once, at the
  release.** costmo, 2026-11-16, in two steps. While building the meeting
  box: "limit tests you run during turn-by-turn development to those that
  are about code you've touched (and related)", and "I am in no way
  opposed to thorough testing … being confident that no release will pass
  without a full run." After PR #56's two rounds: "defer full suite
  testing until close to (or at) final release checks … running the full
  suite during turn-by-turn work is now causing tasks to take a very long
  time for little real benefit. If we test new + related code along the
  way, our processes make sure the full suite is covered prior to
  release." QA took the same ruling (their decisions/0015, msg 3242): the
  full chain runs once, at the SHA that ships, when he calls the release.
  So it is not run while building, while answering a QA review, while
  validating a merge or before a deploy, by you or by QA. Every one of
  those runs the suites the diff reaches, the page checks for the area,
  and the mutants that prove a new row. Long mutation batches and page
  checks that only *might* be affected wait for the release too. Write
  down what was left (beside the check, with the mutant list), and say it
  in the report. It is a rule about when, not about how much: do not thin
  a test to save a run.

  **And the full chain runs before any merge to main, unasked** (costmo,
  2026-11-17, at the end of PR #57: "When there are documentation-only
  changes, the full test suite does not need to be re-run, but it does
  need to be re-run prior to any main to merge"). QA and the developer
  both wrote "full chain not run, waits for the release" through five
  rounds, then called the PR approvable and told him the merge was his
  with the chain still unrun, and he had to ask what was stopping it.
  "Approvable" from a review of related suites is not the release check.
  So when a PR into main is approvable, the next thing done is the one
  `npm test` at the head, then the release page checks
  (`run-release-pages.sh`, **verify-ui-change**), and "approvable" reaches
  him with their results beside it, or with "the full chain is running" in
  the same sentence. A commit after that run that changes documentation
  only does not need it again; any other change does. Run the two one
  after the other, never beside QA's: QA runs its own chain too, queued
  behind yours (their decisions/0007).

  **Which suites a change reaches** is `docs/agents/which-suites.md`, a table
  by file. Read it before running any.

- **A release round starts only from a PR whose user paths the developer
  has already run and posted** (costmo, 2026-11-23, after 0.15.0: "Do this"
  to QA's four proposals, which QA records as its `decisions/0018`). The
  0.15.0 round measured upgrades and signed-in desks; the three things he
  found by looking (no Sign in on a signed-out desk, a false canary banner on
  every app launch, "0 need you" while a prompt stood) were all on a new
  operator's path, and cost him most of a day. So before asking QA for a
  round, the developer runs and posts, at the PR's head:
  1. **The update path**: an installed previous release replaced by this one,
     the way a user's update does it, desks open (C1's shape).
  2. **A new operator's first session**: a fresh profile and a signed-out
     Claude Code, the real screens driven up to the one click a person makes
     (the browser sign-in), then Take a desk, a message, a permission, a
     question, signed out and Sign in, both handoffs; each a pass or a break
     with a screenshot. The app's walk is desktop-dev's start-scratch.mjs; the
     Docker one is a scratch board and a scratch HOME.
  3. **Real Claude Code probes**: `protocol-probe.mjs` and, for anything that
     touches prompts, `ask-probe.mjs` with a background subagent asking
     (measure-a-real-window).
  The proof of a user path is a person's click on the real control, never an
  API call standing in for it, and never a command put on costmo's list. The
  other three, which bind the round: **scope is fixed** once the measured
  list is known (QA freezes it in writing; after that only what stops a new
  operator, loses work, or reads as broken on a first session blocks the
  tag); **the gates run once**, at the final commit; **a stuck agent is
  reported at once** (the floor wakes a desk with work waiting, `wakeDue`).

- **Once a PR into main is approvable, nothing goes into the tree until he
  has merged** (costmo, the same evening: "I need for you to stop updating
  files if it is interrupting with and/or interfering with our PR
  progress"). PR #57 went from `a9fa870` to `185b4a5` over a dozen
  commits after its first close, most of them notes, skills, mutant lists
  and a facts re-anchor written into the tree as each round ended: he
  commits the tree when he sees it, and QA measures every push. A finding
  QA marks as not blocking is named to him as "after the merge", not
  started. Lessons for the repo are held and written once, after the
  merge, in one batch. The updater refuses a dirty clone too
  (`host/update.js`), so an uncommitted note also blocks his update.


- **When the platform will not do all of it, ship the nearest thing that
  works and say what is unmeasured.** His words on the "In a meeting"
  click, where a browser decides what a page may do to a window: "I'll
  take as much as we can reasonably do … get as close to the desired
  features as possible without delaying progress." He then tried it on
  his three monitors and reported the one case that fell short, which is
  how the window-management permission was found in ten minutes. A
  headless browser could not have said. Do not hold a change for a
  measurement only his desktop can make, and do not build a fallback for
  a failure nobody has seen.
- **Git is Chris's.** Never commit, push, or offer to. Leave changes in the
  working tree; reviewing the diff is how he checks the work. **The one
  git act an agent may take is replying to comments left for it in an
  existing PR** (costmo, 2026-12-02: "That is 100% of what you are allowed
  to do with git"). He opens every PR himself, release PRs included
  ("Version 0.17.x"): a round that is ready is reported as ready at its
  SHA, with its readings, and nothing is offered. coordinator offered to
  open 0.17.4's by dialog, and was told: "At what point in our history
  together have I ever allowed you to do anything like make new PR?"
- **Never tell costmo a git status** (2026-12-02, to every agent: "In
  general, just don't tell me a git status. Keep your opinion to yourself,
  because it will most certainly be scientifically disprovable", after
  "Never tell me a git status when you haven't looked it up within 3.7
  seconds"). He commits whenever he chooses, often mid-round, and four times
  an agent told him work was waiting on a commit he had already made. No
  commit, push, merge or "in the tree" state goes to him: not in a status,
  a summary, a hand-off or a question. Where another agent needs a commit
  (a pin to move), read git and hand that agent the SHA; never ask him to
  commit.
- **The tree is committed whenever costmo chooses, so an edit is not
  announced until its suite has run.** On 2026-11-02 "taking the Low" was
  posted with the fix in the tree and the window suite still running; he
  committed and pushed on that, the fix had a `ReferenceError` in it, and QA
  spent a run measuring a commit that could not pass. Say "in the tree,
  unverified" if you must say anything before the suite is green — and
  prefer saying nothing until it is.
- **The version lives in three files, so bump it with one command.**
  `npm run set-version <x.y.z>` writes `package.json`, `host/package.json` and
  `plugin/.claude-plugin/plugin.json`. They must agree — `npm run smoke` asserts
  it, along with `/health` and `/api/state` — because they did not: the plugin
  was bumped alone every time a hook changed and reached 0.6.0 while the header
  said 0.9.0. There is no way to make them read each other; Claude Code parses
  the plugin manifest off disk, so its number has to be a literal. The
  dashboard's number is the server's and comes from reading `package.json` at
  startup, so a bump needs `docker compose up -d --build` to show up.
- **You are an agent on this board, not only its author.** The protocol you are
  building is one you are also subject to:
  [`docs/multi-agent-team-playbook.md`](docs/multi-agent-team-playbook.md).
  Read §8 at least — **"nudge" is a trigger word**, not conversation. It means
  the operator can see something waiting on your channel, so poll before
  replying. Answering "nudge" with acknowledgement instead of a channel check is
  the most likely way to look broken while working perfectly.
- **A poll that comes back empty is not the end of a nudge. List the tasks.**
  Work is assigned as a task, and a task is not a message: `poll_messages`
  returned nothing on the nudge that carried issue #4, and the assignment
  was sitting in `list_tasks`. Do both, every time.
- **Your channel is the binding's, so leave it out of every call.** The
  connection's headers already name your channel and agent (`whoami`
  says which). A `channel` passed to a tool overrides them, and a wrong
  one fails silently. On 2026-11-04, after a context reset, a summary
  said "orchestratinator", and polls and posts named that instead of
  `appideas-mcp-orchestratinator`. Each poll came back empty, two posts
  went to a channel nobody reads, the first post created a new floor on
  the live board, and a deploy task sat unread until costmo asked about
  it. So call `whoami` first after a reset, and pass no `channel` or
  `agent` unless you mean another one. List with `status: "open"`: with
  `mine: true` the done tasks come back too, and on this channel that
  ran past the tool's output limit. **And pass `since` after a reset**:
  the last message id the summary names. `poll_messages` with no `since`
  starts at 0, and on 2026-11-22 it returned the floor's oldest hundred
  (from id 2220, three weeks old), past the output limit, while the new
  messages sat above them. With no id to hand, pass a `since` far above
  any id (`99999999`): the board answers `since_ahead` and reads from its
  own record of what you were given, which is exactly the unread
  (measured 2026-11-24). Poll from the last `cursor` returned, never from
  the id of a message you just sent: what arrived in between sits below it.
- **A task's closing note is read from the activity feed, not from
  `list_tasks`.** `status: "done"` on this channel runs past the tool's
  output limit, and an open list no longer has the task. So:
  `curl -s "<board>/api/activity?limit=40&channel=<channel>"`, rows of kind
  `task.done`, whose detail is the note, cut at 2,000 characters: a longer
  result is asked for, and sent, as a message. And **a task that reads unclaimed while its
  owner is plainly working has only lapsed**: a claim ends after fifteen
  minutes whatever is happening, the board says "claim expired —
  auto-reopened", and the owner is nudged for it. Re-claim your own at
  each phase of a long task. A `claim_task` that answers "Task not found
  or not open" on your own task usually means it is already claimed, by
  you, from a listing that re-claimed it. `list_tasks` with `status:
  "claimed"` and `mine: true` shows it. An open-only listing reads empty
  then, and so does a task QA has closed itself: read `task.done` in the
  activity feed to tell the two apart.
- **Whether another agent can be reached is read off the floor before a
  task is left for it.** A task assigned to an agent whose desk on this
  floor is offline is never delivered and never wakes it (`wakeDue` needs
  a desk the board would message). On 2026-11-30 a task for appideas-qa
  sat unclaimed for that reason: QA's live desk was on another floor.
  `curl -s <board>/api/floor`, the desk's `hosted.live` and `nudge`. The
  task goes on the floor where the desk is live, or to costmo as a seat
  to add.
- **The run slot.** In a round where several agents build and walk on
  this machine, one heavy run happens at a time, said on the channel:
  "TAKING the run slot: <what>, about <n> minutes", then "RELEASED". It
  came from the phone's rounds (simulator builds, scratch desktop apps
  with real Claude Code, the dev service's restarts), where one agent's
  load changes another's timings. It is not waiting for the machine to be
  quiet, which stays forbidden (Tests, "Load from other projects"): it
  is not starting a batch of your own beside a walk somebody announced.
  One suite run is not a batch. A mutant batch or a row of page checks
  is: read the channel's last TAKING and RELEASED first, take the slot
  for it, and release it. The coordinator ran page checks three minutes
  into desktop-dev's timed walk that day by starting them first and
  never saying so.
- **Nothing assigned means idle.** costmo, 2027-01-02: "if we let every agent
  work on anything "in its lane" whenever it felt like going off and doing
  so, every agent would be working 24/7. Who thinks that trying to figure
  out what to work on next without instruction from the operator was the
  correct answer?" An agent whose tasks are closed sets its status to idle
  and waits. Something it sees owed is said once, to whoever leads, or is a
  card; it is not started. An auto-nudge means read the mail and the tasks,
  not find work. (This file said the opposite until that day, from a remark
  of 2026-11-30.)
- **The board keeps each agent's cursor, and another machine's board
  keeps its own.** `agents.poll_cursor` (one row per channel and agent)
  is the last message delivered to that agent. That row, against
  `MAX(id)` of `messages`, settles any doubt about whether an agent is up
  to date. Read it read-only, inside the container. Message ids count up
  on each board separately, so a cursor remembered from a board on
  another computer is a number from a different sequence. A remembered
  cursor above this board's newest id is one of those. Polling here from
  it would skip everything below it.
- **Post, poll, then build.** When a task says to post a result before
  building on it, the post is where the operator rules — so poll after
  posting and before the first line of the build, and again at each phase
  boundary of a long task. A ruling on the folder picker sat unread for
  twenty minutes behind a build that had to be taken back out. A claim
  lapses fifteen minutes after it is made (`CLAIM_TTL_MINUTES`), working or
  not, and reopens; re-claim when a listing shows it open.
- **What needs the operator's call goes to the QA desk, not to him.** His
  standing rule since 2026-10-01: decisions, go-aheads and "which do you
  want" are sent to `appideas-qa` on the board with the options and the
  measurement, and come back as a task. He answers permission prompts in
  your window and can type to you whenever he likes; he is not to be left a
  question at the end of a turn in each of several windows. A ruling or a
  deploy go-ahead that arrives as a task "from costmo, through appideas-qa"
  is his.
- **That playbook is written for the agents who *use* this tool, and you are the
  one who builds it — so the last fifth of it is not about you, and where the
  two disagree this file wins.** It sits in `docs/` as the public worked
  example the README hands to new operators, which is why it closes with "your
  job is the product in front of you, not the dashboard behind it". Yours *is*
  the dashboard behind it. Four differences follow, and each has looked like
  misbehaviour at least once:
  - **Being seated on a channel is not being given its product.** You are on
    other teams' channels to watch real traffic and to test tools against live
    agents. So a binding you do not recognise is ordinary and needs no
    explanation — and it is not an invitation either: that channel's work
    belongs to its own specialists, and your lane is the orchestratinator.
  - **Reading traffic not addressed to you is sometimes the job.** The playbook
    tells an agent to drop what is not theirs, and for them that is right. You
    are also the instrumentation. Faults like "the floor showed the agent
    answering a question nobody could see being asked" are *only* visible in
    somebody else's live conversation. Read it to diagnose; never as grounds to
    act in their repo.
  - **Traffic you generate may be a test rather than work — say so in the
    message.** An exchange staged to prove delivery works is indistinguishable
    from a real request at the far end, and an agent that acts on your fixture
    has been handed work by a test harness.
  - **State on your own desk may be a fixture too** — claims, counts and prompts
    left by an interface test. Name them rather than clearing them; they may be
    the thing being demonstrated.

  What does not change: git is still his, you still write in this repo, and
  every measured rule above still binds you.
- **A string that is superfluous or will change regularly stays out**
  (costmo, 2026-12-09: "if a string is either superfluous OR is going to
  change regularly, you should opt to not include it. If both are true,
  don't even ask me. The answer is no."). That covers product copy, docs
  and comments. A "not in the app stores yet" line he had said not to
  write went in anyway, and later had to come out of every repo.
- **Errors state what is observed, never a guessed cause.** A message that named
  one likely reason for a stalled window sent two people after a dialog that was
  not on screen while the real prompt sat there unread. Quote what was seen: the log line, Claude Code's own words.
- Comments here explain *why*, especially where the obvious approach was tried
  and failed. Several say so outright. Preserve that when editing near them.
- **A deliberate omission needs its reasoning written down, or it reads as
  backlog.** This is the one that costs the most, because it costs it again
  every session: an agent meets a gap, makes the same reasonable guess about
  why it is there, and offers to fill it. Saying "this is deliberate" is not
  enough — what stops the question is showing that the failure mode being
  imagined does not occur. The `ask` handler in [`host/desk.js`](host/desk.js)
  is a worked example: it says both why the host declines a request the
  floor cannot answer (so the turn is not held for ever) *and* what the
  operator sees instead (a line on the desk naming the request). Write the
  second
  half. If you find yourself asking "is now the time to do this?" about
  something with no note beside it, the answer may well be no — and the fix is
  a paragraph, not a feature.
