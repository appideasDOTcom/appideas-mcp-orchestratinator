# Backlog

Things worth doing that nobody is doing yet. One entry per item; say what was
seen, not what was guessed, and note where it came from so the next person can
find the thread.

The backlog itself is `docs/.private/BACKLOG.md`: new items go there, not here. This file keeps the detail of core's open entries only; finished ones move to `docs/retired/`.

## Ending a Windows desk's background work on Leave and quit (2026-12-20)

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

## Sign-in on a first run (2026-12-12)

Found answering a question for the marketing room. The desktop app's code.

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
## Left from 0.18.6's review (PR #94), next round

- **A conversation's file is no longer mostly its words** (seen 2026-12-12
  on 2.1.346). Claude Code writes each API request into it
  (`api-request-blob`), so a new conversation holds over 200 KB by its first
  reply. The host re-reads the last 64 KB (`TAIL_BYTES`, `follow`'s `tail`)
  when a desk resumes, reopens or moves, which can now be one request and no
  turn. Not measured on the floor: how much of the recent past a Bring back
  shows today.
- **The known red row in check-relayed** (QA has the reading).
## Left from 0.18.5's review (PR #91), next round

QA's review of core #91 (task 498), each read by QA, not built here
(L1, a half-open relayed session kept, shipped in 0.19.8 as G6):
- **Gaps**: no test:service row for a refused host (QA's I5), and none for
  a non-relayed idle session (I4).
- **Info: `seats/in-repo_*.mcp.json` is removed only on Leave.** A folder
  that stops being inside a repository keeps its file until then.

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

- **Info 2: no page row for a guest desk out in its own popout when the
  owner opens the meeting's window** (the `others` gate on `/open`).
  check-meeting-shared would carry it.

## A Linux backend for the folder picker, for a source install's host

`host/dialog.js` has native folder dialogs for macOS and Windows (`host/dialog-win.ps1`, issue #28). The desktop app's host, Linux included since 0.18.2, asks the app for its own dialog (`ORCH_FOLDER_DIALOG=parent`). What is left is a host run from source on Linux with no app around it: it gets the page's in-page list until a backend is built and watched taking focus from the host's own service, or ruled out (issue #4).

