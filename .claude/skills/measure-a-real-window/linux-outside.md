# Linux, from outside: a desk across a host kill, with no Node on the machine

Written by core-pi after 0.19.7's item 6 (a host killed with `kill -9` in the
middle of a turn, with a message queued behind it). The Linux reading is
messages 14280 and 14281 on appideas-mcp-orchestratinator.

## Why from outside

The Raspberry Pi that core-pi and desktop-pi run on had no Node on
2026-12-18. There was none on PATH, no nvm, and nothing in `/usr` or `/opt`.
`scripts/node-floor.sh` says "Node-API 0". So no suite, probe or scratch
board from this tree runs there, `host-kill-probe.sh` included. The
AppImage's own Electron is no stand-in either, because the tree's
better-sqlite3 won't load in it.

The Lead ruled (msg 14188): "Install nothing on the Pi; it's chris+pi's
machine." So the reading is split. desktop-pi installs a packaged test copy
that desktop-dev built from the pin on the Mac, and drives it. core-pi reads
that copy from outside, read-only, with perl, pgrep, python3 and curl. Check
`command -v node` before taking on any probe there. If it's missing, say so
and stop.

## Never the Pi's own app

The test copy runs beside the Pi's own app (`~/.config/Orchestratinator`),
which hosts the agents doing the walk. Read only the profile, board port and
pids that desktop-pi posts for the copy. Never read, kill or quit the default
app or its host.

## What to read

| What | Where |
|---|---|
| The app | the Electron main has `--user-data-dir=<copy>/profile --board-port=<port>` |
| The host | one of its `--utility-sub-type=node.mojom.NodeService` children: the parent of the desk's `claude -p … --resume <session>` |
| The desk's Claude Code | `pgrep -x claude`, kept where `readlink /proc/<pid>/cwd` is the desk's folder. After the kill it re-parents to 1, and a new NodeService appears |
| The floor | `curl -s 127.0.0.1:<port>/api/floor`, `channels[].desks[]` by `agent`: `hosted.state`, `hosted.held`, `hosted.holders`, `working`, `waiting` |
| The host's account | `<profile>/logs/host.log`: "its Claude Code (pid N) was left running by an earlier run of this host; it finishes its turn, and the desk's messages wait for it", then "the Claude Code an earlier run left (pid N) has finished" |
| The board's turns | `/api/floor/turns?channel=&agent=` while it is up. After the app quits, `<profile>/board/orchestratinator.db` through python3's `sqlite3.connect("file:<db>?mode=ro", uri=True)`, table `turns` (id, role, text, created_at) |
| The transcript | `<claude-config>/projects/<folder-slug>/<session>.jsonl`; its `queue-operation` rows give enqueue, dequeue and remove |

Sample once a second into a log, and print only the lines that change. What
0.19.7 read on arm64: the old host gone, the same Claude Code pid living on
under pid 1, the floor still reading working, held floor and holders 1, the
take-up line, the end line, a new Claude Code on the same conversation, and
the board's turns matching the transcript one for one.

**A queued message can be answered inside the running turn.** An enqueue,
then `remove` and one answer to both ("PI-LONG-DONE PI-QUEUED"), is Claude
Code folding the queued message into the turn already running. It is
expected and is not a loss. The board files it as a user turn, then the one
answer.

## Traps

- `pkill -f <pattern>` kills the Bash tool's own `bash -c` wrapper too, since
  its command line contains the pattern. That is exit 144 and the end of your
  watch. Stop a loop by pid, or with an anchored
  `pgrep -f '^/bin/bash /path/to/watch.sh'`.
- `pgrep -f "x" -a`, with an option after the pattern, matched nothing and
  said nothing. Put options first, or use `pgrep -x claude`.
- Write the watch loop as a script file. Inline, its python quoting breaks.
  Delete the script and its log when the Lead closes the walk.
- The Pi has no zsh (`/etc/shells`: sh, bash, rbash, dash; pi's login shell
  is /bin/bash), so a Linux zsh case needs Docker or a VM. It has no Node
  either, and nothing gets installed on it (core-pi, 0.19.9).
