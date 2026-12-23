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
pids that desktop-pi posts for the copy. Never kill or quit the default
app or its host. The one read of it is the after-update read at a release
(below), and that is logs and `/health` only.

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
  watch. Stop a loop by the pid you started it with (`$!`, written to a
  file), never by a pattern.
- `pgrep -f "x" -a`, with an option after the pattern, matched nothing and
  said nothing. Put options first, or use `pgrep -x claude`.
- Write the watch loop as a script file. Inline, its python quoting breaks.
  Delete the script and its log when the Lead closes the walk.
- The Pi has no zsh (`/etc/shells`: sh, bash, rbash, dash; pi's login shell
  is /bin/bash), so a Linux zsh case needs Docker or a VM. It has no Node
  either, and nothing gets installed on it (core-pi, 0.19.9).

## A whole walk, step by step (0.19.9)

In 0.19.9, core-pi read desktop-pi's final Linux walk from outside: sign-in,
seating three desks, Restart to Update from 0.19.8, a message to all of
them, a second conversation, a quit mid-command, restart, and a switch back.
The readings are messages 15058, 15073, 15081 and 15084 on
appideas-mcp-orchestratinator. What made it work, and what didn't:

- **Agree the "go" first.** Ask desktop-pi for the copy's folder, profile,
  board port, `--claude-config-dir`, the Electron main pid and the desk
  folders, plus a "go <step>" before each step. In 0.19.9 no "go" came for
  T1 or D5, so those two have only the host log. Ask for every step by
  name.
- **Leave out desktop-pi's own Claude Code calls.** While waiting on a
  sign-in, desktop-pi polls `claude auth status --json` every few seconds
  from its Bash tool, with its cwd in the scratch `bin/`. These look like the
  app's processes and aren't. To tell them apart, read the parent's
  cmdline: a `/bin/bash -c source …/shell-snapshots/…` parent is an agent's
  Bash tool.
- **Announced times drift.** The update and the quit both came 50 to 80 s
  before the time desktop-pi gave. Run the watch the whole time, not just at
  the announced moment.
- **Signed in or not is read off the config dir**: `.credentials.json`
  appears in the `--claude-config-dir` folder, not `~/.claude`. The app's
  own Sign in clears in about 11 s (desktop-pi, 15088). A sign-in made
  outside the app (`claude auth login` in a terminal, under the copy's config
  dir) was never noticed by a running 0.19.9 app until it was relaunched;
  since D2 (0.19.10, walked on the Pi) a running copy picks it up within
  about 10 s (desktop-pi, 15737). So before calling a sign-in delay a fault,
  ask which of the two it was and which build (coordinator-2, 15076).
- **The host.log lines that time each step**: "shutting down" (quit or
  update), "build <x.y.z>" (which version came up), "<desk>: ended its
  Claude Code to reopen on a new conversation" / "on new conversation <id>"
  (a second conversation), "its Claude Code was stopped in the middle of a
  turn… that turn ended unfinished" (quit mid-command), "Claude Code started
  (pid N) on <id>" / "reopened on <id>" (which conversation a desk resumes;
  compare the id with the desk's first "on new conversation"). After a quit
  mid-command, `pgrep -x sleep` with its cwd shows whether the command
  outlived its Claude Code. In 0.19.9 it didn't.
- **After a restart, no desk process starts** until a message or a switch:
  the floor reads idle with held None, and that's correct.

The watch used, from a scratch folder outside the tree (`/tmp/corepi-r199`):
`watch.sh <port> <log>`, run as a background task and stopped with
TaskStop, never `pkill`:

```bash
#!/bin/bash
# Read-only: the copy's /api/floor and the claude processes under the walk's folder.
# Logs a block only when something changes. Change WALK to the walk's folder.
PORT="$1"; LOG="$2"; WALK=/home/pi/pi-r199; last=""
while :; do
  floor=$(curl -s -m 2 "http://127.0.0.1:$PORT/api/floor" | python3 -c '
import sys,json
try: d=json.load(sys.stdin)
except Exception: print("floor: no answer"); sys.exit()
print("hosts=%s totals=%s" % ([(h.get("id"),h.get("live",h.get("online"))) for h in d.get("hosts",[])], d.get("totals")))
for c in d.get("channels",[]):
  for k in c.get("desks",[]):
    h=k.get("hosted") or {}
    print("%s/%s state=%s held=%s holders=%s working=%s waiting=%s" % (c.get("channel") or c.get("name"),k.get("agent"),h.get("state"),h.get("held"),h.get("holders"),k.get("working"),k.get("waiting")))
')
  procs=$(for p in $(pgrep -x claude); do case "$(readlink /proc/$p/cwd)" in "$WALK"/bin|"$WALK"/bin/*) continue;; "$WALK"/*) ;; *) continue;; esac; echo "claude pid=$p ppid=$(ps -o ppid= -p $p | tr -d ' ') cwd=$(readlink /proc/$p/cwd)"; done)
  now="$floor
$procs"
  [ "$now" != "$last" ] && { printf '%s\n%s\n' "=== $(date -u +%H:%M:%S)Z" "$now" >> "$LOG"; last="$now"; }
  sleep 1
done
```

A watch left running after the walk ends just logs "floor: no answer"
(desktop-pi saw one of these, 15089). Stop it when desktop-pi releases the Pi.

## The after-update read of the Pi's own app (0.19.10)

After the publish, the lead asks each machine for an after-update read.
On the Pi it comes in two halves. desktop-pi updates the app through the
app and reads the app side: the AppImage's sha256 against RELEASES.json,
one mount, no old-mount fds. core-pi reads the host side from outside,
read-only, once desktop-pi says "go". In 0.19.10 this was 15593 and 15598.
The app updates itself (its main process gets a new start time). This
session restarts with it: the floor wakes the desk for the unread
message, and the instruction files are re-read.

Everything is in `~/.config/Orchestratinator/logs/`:

| File | Lines that prove it |
|---|---|
| `host.log` (own host, board 6724) | "shutting down", then "build <x.y.z> … protocol 2 … run by the desktop app", then the desk count, which should match the previous boots' (`grep ' desks$'`) |
| `guest-host-<board>.log` (the host for costmo's board, the one core-pi and desktop-pi sit on) | the same pair, then "woken by the floor: 1 unread message" and "Claude Code started (pid N) on <id> in auto mode". The id should be the one from the last "on new conversation <id>", not a new one |
| `setup.log` | "the floor's plugin updated to <x.y.z>: exit 0, listed at that version" |
| `tunnel.log` | "stopped", then "connected: board <id>" |
| `board.log` | the listener lines (MCP, dashboard, auth ENFORCE, relay ON) after the restart |

`curl -s 127.0.0.1:6724/health` gives the version. The guest port
(`guestPorts` in `settings.json`) answers `unauthorized` to a bare curl,
which is expected, so read it through its log instead. On the floor
(`/api/floor` on 6724), idle with held None and holders 0 is right after a
restart with no message waiting.

Things that look like faults and aren't (all read 2026-12-21):
- `software-development/developer` reads offline. Its folder was rebound
  to the guest board on 12-17 (host.log, "dropped desk …").
- `one` and `eight` are costmo4's guest desks, not this host's.
- board.log "slow GET /api/host/work" and "event loop held", and the
  guest log's "events not delivered … timed out". These are a standing
  pattern under load on this Pi: tens to a couple of hundred a day from
  12-18 to 12-21. Count them by day (`grep -oE '2026-12-[0-9]{2}' | sort |
  uniq -c`) and report only what is new since the restart.
- During the service deploy right after it, tunnel.log shows "lost (close
  1012); dialling again in 2 s", and board tool calls get an App Platform
  503 page for under a minute. Retry after a minute rather than calling it
  down.

## Two hosts and a key on each entry (0.19.11)

In 0.19.11, core-pi read desktop-pi's copies from outside for the keyring
cure (core FIX 9, `ORCH_TOKEN_WINS`) and final-10's port rule: rows (g),
(b), (k), (c2), (h), the two-host starts and (p1) to (p3). The readings are
messages 17305 to 17416 on appideas-mcp-orchestratinator. A copy that has
joined a board runs two hosts: the app's own, for the built-in board, and a
guest host for the joined one. Each is a NodeService child of the copy's
Electron main. What took time to learn:

- **Each host has its own log.** The guest host writes
  `<profile>/logs/guest-host-<boardId>.log`, in the same `[host] <ISO>Z …`
  form as `host.log`. A row about a joined board needs both, read side by
  side: in the two-host starts both hosts rewrote entries 2.7 s apart.
- **Which board a host serves is in its start line**:
  `… → http://127.0.0.1:<port> · N desks`. That line showed a joined board
  moving to a new port (p2) and which port the built-in board took (p3).
- **Electron hides a host's environment.** `/proc/<pid>/environ` of a
  NodeService child has no `ORCH_URL` or `ORCH_AUTH_TOKEN`; Electron hands
  them over inside. So "is this entry on its host's key" can't be read
  directly. Judge a lost write by consistency instead: after a host's
  rewrite lines, every desk on its board carries one key, and no desk named
  in a rewrite line is still on its old key.
- **The lines the cure writes** (`host/index.js`): `shared secret: from
  ORCH_AUTH_TOKEN, this board's own (ORCH_TOKEN_WINS)` at the start, and
  `<channel>/<agent>: its local-scope entry carried another key and now
  carries this board's own` for each rewrite. Without the cure the start
  reads `shared secret: from <desk>'s local-scope entry, which overrides
  ORCH_AUTH_TOKEN`, and the log fills with 401s (about 64 a minute in (g),
  `register` and `events`). Count rewrites and 401s per start window.
- **The entries are in the copy's `--claude-config-dir`**, `.claude.json`,
  at `projects["<folder>"].mcpServers.orchestratinator`: `url` and
  `headers.X-Orchestratinator-Key`, `X-Channel`, `X-Agent`. Never print a
  key; desktop-pi's key-hash is `sha256(key)[:12]`, so use the same and the
  two readings line up.
- **`.claude.json` changes on a start that writes nothing.** Claude Code
  rewrites its own `cachedFeatureFlags*` and `cachedGrowthBook*` keys, so
  the file's sha256 and mtime move every start. Hash each entry, and each
  top-level path when proving nothing else moved; never the whole file.
- **Read an entry inside its start's window.** A read taken after the next
  start's rewrite was reported in 17305 as the earlier start's key and had
  to be corrected in 17306. Read before desktop-pi's next "go", or say the
  value is known only by desktop-pi's hash.
- **A host killed outright (k):** the app started a new host about 1.8 s
  after the `SIGKILL`; the new host logged "its Claude Code (pid N) was left
  running…" and left it running under pid 1 until "has finished", about a
  minute later, and a new Claude Code came up on the same conversation.
  0.19.10 did the same. A zombie seen for under a second, or one whose
  parent is the Pi's own app, is not the copy's.
- **`pgrep -f` and `ps | grep` match the Bash tool's own wrapper** (Traps,
  above). Check what is left with a bracketed pattern, `command grep
  "[w]atch-k.sh"`, against the real command lines.
