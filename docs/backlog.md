# Backlog

Things worth doing that nobody is doing yet. One entry per item; say what was
seen, not what was guessed, and note where it came from so the next person can
find the thread.

The backlog itself is `docs/.private/BACKLOG.md`: new items go there, not here. This file keeps the detail of core's open entries only; finished ones move to `docs/retired/`.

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

## A folder filed under two spellings on Windows (2026-12-22)

Measured by core-windows on 0.19.11's patch, sized by read, ruled to the
next version by QA. Claude Code's settings file can hold one folder twice,
as `C:/…` and as `c:/…` (VS Code writes the second). The host finds a
folder's entry by `folderKeyIn` (`host/identity.js`): the exact spelling,
else the first key that matches folded. It reads and writes that one key,
so the board's key (`ORCH_TOKEN_WINS`, `host.md`), a rename, a re-take and
Leave each leave the sibling as it was, and a VS Code window on that
folder keeps the old key or the old names. 0.19.10 the same. The cure is
one item for all four: list every key that folds to the folder, apply the
same per-entry test to each (an entry naming another board is left), and
on Windows look at a desk's siblings at every look whatever the desk's own
key says. About 25 lines, 5 rows under `ORCH_HOST_PLATFORM=win32`, 3
mutants, then a real VS Code window on the PC, which is the only reading
that says the window's tools come back.

## The host's writes of Claude Code's settings file (2026-12-22)

From QA's reader and core-windows, two hosts started in one tick, twelve
rounds; all older than 0.19.11, which adds one write per stale desk at a
start. `writeJson` (`host/mcp.js`) reads, writes a `.<pid>` file and
renames it over: another program's write made in between is lost (2 of
245 at 4 writes a second; the same host's next look put the key right
every time). A rename refused (EPERM while another process holds the
file) with the host stopped before a later good write leaves
`.claude.json.<pid>` beside the file. `followBoardKey` says "could not be
rewritten" once per folder and never again while the looks keep failing.

## Two joined boards of one operator end each other's desks (2026-12-22)

Seen on the PC at three starts, on 0.19.10 and 0.19.11 (core-windows'
lines, coordinator-2's read, nothing run). A host keeps its desks' pids in
`desk-pids-<host id>.json` beside its config file (`deskPidsFile`,
`host/claude.js`). The app gives each joined board's host its own config
file (`guest-hosts/<board>.json`) and one id per operator
(`<operator>~<machine>`), so a computer joined to two boards of one
operator has two hosts on one file. The second to start reads the first
one's live desks as an earlier run's (`leftoverDesks`), has no desk for
them, and ends them (`adoptLeftover`): each desk's Claude Code about a
minute after every app start, with any turn it was in. Any platform.

From the code, not seen: each host writes the whole file with its own rows,
so the other's record is lost, and a desk with the same folder or names on
both boards takes the other's running Claude Code up as its own leftover.

The cure, core only: name the file by the config file as well as the id, as
`handedFileFor` and `RENAMED_FILE` already do (`host.json` keeps today's
name). A guest host's first start after the update still finds the shared
file: it takes up only rows of its own desks, ends none, and removes the
file once no pid in it is alive. About 25 lines, 5 rows, 4 mutants, 2
hours; then the PC with both boards joined, two minutes after a start and
after a kill in mid-turn.

The other files in that folder, read for the same fault:
- `seats/`: the list names each row's board, so one host never takes the
  other's seat. A second session's own binding file is named by floor and
  agent only, so the same second session on both boards shares one: each
  host's look rewrites it for its own board, and removing one removes the
  other's. The in-repository file is named by folder and is shared the same
  way. Name both by board in the same change.
- The board-tools record is by folder. Leaving on one board takes the
  allow rule away while the other board's desk in that folder still uses it.
- `uploads/` is safe: a folder per file, by a random id, swept by age.
- `handed` and `renamed` are named by the config file already; the canary's
  result is shared on purpose, under its lock.

## A re-take on 0.18.4 inside a repository made since can leave an entry at its root

Seen by desktop-dev's 0.18.5 git-root walk (2026-12-11, scratch gr185, real
Claude Code 2.1.341): on 0.18.4, a re-take of a desk whose folder a
repository had appeared above ran `claude mcp add` in the folder, and
Claude Code filed the entry under the repository's root (X-Agent naming
that desk). 0.18.5 no longer writes one, and Leave does not remove one
written before. A Claude Code started at that root, or in an unbound
folder under it, would connect as that desk. costmo's appideas-marketing
root held none (read 2026-12-11). Not built: no machine is known to have one.
