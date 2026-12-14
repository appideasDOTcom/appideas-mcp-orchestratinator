---
name: lead-a-round
description: Lead a development round across the Orchestratinator's agents (core, desktop, service, phone, Windows) from costmo's brief to "ready for QA" — the plan file, the order of work, the run slot, what reaches costmo and how, the final full run, naming the final commit, and what to do when a late walk finds a fault. Use when costmo asks you to coordinate, plan, execute and test a version, when you are appointed Lead of a meeting room for one, and when you take over a round from a session that ended.
---

# Lead a round

How 0.19.2 went from a plan to "ready for QA" in one day (2026-12-13, five
other agents, two computers). CLAUDE.md has the rules; this is the order, and
what each step needs so that nobody waits.

## Start

1. `whoami`, then who is in the room: `meetings[].agents` on `/api/floor` of
   the board your binding names. Set your status; it is what costmo reads.
2. The plan is `docs/.private/<version>.md`. Read "Risk and reward" and "Not
   breaking what works" first. An item with no row there gets one before it is
   built, a late one included: reward, risk, the steps and the stop.
3. Post one message: the targets, each lane's items, what is out, and the
   rules below that bind everyone. Bump the version first.
4. Ask each lane for an estimate and for what it needs from another lane. The
   lane others wait on starts first (0.19.2: core's routes, then the phone and
   the desktop).

## What reaches costmo

- Through you only, and by AskUserQuestion only: a decision, a look, a press,
  a yes. One question holds everything it needs (what, where, what it touches,
  how long). Anything on their own installed app or PC names exactly what it
  touches.
- Collect their to-dos into one dialog. Between dialogs, two or three plain
  sentences when something ends, in Pacific time.
- A change they can see goes to them in a hidden-until-asked scratch app or on
  their phone before the round ends, never after QA has started.
- Not theirs: git, board numbers, reruns, which lane is waiting.

## While it is built

- **One heavy run at a time on this Mac**, said on the channel: TAKING the run
  slot (what, how long), RELEASED. Never wait for the machine to go quiet.
- Each lane closes with three things: complete, measured on a user's path,
  still open. "Not measured" is a good answer and goes in the plan.
- Tick a box in the plan when it is built **and** its check has run, with the
  reading beside it.
- **A run that could put a window on costmo's screen** starts in the background,
  ends at its first failure, and has the app's own error box turned off. One
  that ran 40 launches in the foreground drew a box a minute, and its agent
  could not read the messages asking it to stop (0.19.2, the morning after).
- An unexplained red is read, not rerun until green. `repeat-suite.sh`
  (**mutate-in-a-copy**) found three old host faults in an afternoon.

## The end, in this order

The order matters: 0.19.2 named a final commit, then a Windows walk found a
fault, and an hour and a half of builds and reruns was done twice.

1. **The quits and upgrades before the full run.** On the Mac and on Windows,
   on the current tree: an upgrade from the last release with agents signed
   in; a message to several agents at once straight after it; a quit with an
   agent in the middle of a command, a restart, and a switch of conversation
   before any message. Read `state` and `working` on `/api/floor` throughout.
2. `npm run release-gate` once (about 40 min). A red check is run alone and
   read before anything is called load.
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
6. Each answer is read against the plan, and what nobody showed is listed.

**A fault found after the commit is named**: ask for its records first (host
log, the board's rows with times, the order of the transcript's records), and
read the code for a cause that fits the times. Then choose. Fix it now when
the change is small, in one place, and somebody would see the fault; leave it
when it changes how something else works, when one ordinary act clears it, and
the last release has it too. Either way it is written down the same hour. A fix
runs the whole suite again, then only the page checks that draw what changed.

## The day it ships

- The service deploy waits until costmo's own board runs the new version when
  the change costs an older board more (0.19.2). That is the only board anybody
  can see the version of: no telemetry.
- costmo's first launch is read: the app's log for a wait, the board's
  `/health`, one look at the agents. 0.19.2's one real fault was found there.
- Open windows on **other** computers keep the old page until they are reloaded.

## Done

- `docs/.private/<version>.md` ends with "Ready for QA": the commits, the
  readings, what was **not** shown, what waits for the release.
- The round's record in `docs/agents/rounds/<version>.md`, a rule that outlives
  it in the subject's note (never a round section in CLAUDE.md:
  `docs/agents/keeping-claude-md-small.md`), the mutants kept in lists, the tools kept
  as scripts and run once as saved, `docs/backlog.md`, your memory. Scratch is
  deleted last: what is only in `$TMPDIR` is what the next session re-learns.
- Tell the room to change no product file. costmo opens QA; send QA nothing.
- **Windows: never put costmo's own app on a test build.** The updater compares
  version numbers only, so a machine on a test 0.19.2 never takes the published
  0.19.2. Test the update on a second copy (the desktop repo's
  real-machine-proofs).
