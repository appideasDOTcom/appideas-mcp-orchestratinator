---
name: diagnose-handoff
description: Find out why a desk on the orchestratinator floor is not behaving — a message that will not send, a reply that never arrives, a desk that reads working or asking when it is not, or a conversation that seems to be in the wrong place. Starts with the process layer (a desk's Claude Code is the host's stream-JSON child since 0.15.0). Use before forming any theory about the host, the server, or Claude Code. Also: a meeting room that drops (room-watch.sh), an unknown bell in his Mac menu bar (whose process owns it; the phone's Live Activity is gone since 0.17.7), and an "Electron unexpectedly quit… Reopen?" sheet on his screen (a test Electron, never his app), or a "JavaScript error occurred in the main process" dialog (read whose process first).
---

# Diagnosing a desk

Every failure this system has produced looked like something it was not. The
rule that broke them all open: **read the actual state before theorising, and
when a window misbehaves, look at its screen.** Work down this list. Stop at the
first step that disagrees with what you expected — that is the bug.

## A desk in a scratch desktop app (desktop-dev's start-scratch)

Read three things before naming a cause (0.18.6, costmo's look at the
VS Code handoff in look186):
- **Which Claude Code config the scratch runs on.** `ps -E -p <host pid>
  -o command= | tr ' ' '\n' | command grep -E '^(CLAUDE_CONFIG_DIR|ORCH_CLAUDE_HOME|ORCH_URL)='`.
  A scratch normally runs on a scratch config
  (`…/orch-desktop-scratch/<name>/claude`), so his VS Code (`~/.claude`)
  and its desks can never see each other's conversations. That is the
  rig, not a fault. `--real-claude` runs on his `~/.claude`, and then
  desktop-dev records and puts back his plugin marketplace and
  `~/.orchestratinator/bin/node` (CLAUDE.md, the 0.18.6 round).
- **Its logs**: `$TMPDIR/orch-desktop-scratch/<name>/profile/logs/host.log`
  and `board.log`. Its board's port is the app's `--board-port=` in `ps`,
  and its key is `ORCH_AUTH_TOKEN` in the host's environment.
- **The folder's transcripts and roster**:
  `ls ~/.claude/projects/<folder slug>/`, with each file's first
  `"entrypoint"` (sdk-cli is the floor's, claude-vscode or cli a person's),
  and `command grep -l <folder> ~/.claude/sessions/*.json` for who holds
  what now.

## 0. Since 0.15.0: a desk is a process, so read the process

A desk's Claude Code is the host's child, spoken to as stream-JSON
(CLAUDE.md, "How a desk runs Claude Code"). There is no pane to look at,
and no `TMUX_PANE` anywhere. The tmux steps further down are the window
layer's and describe only an interactive Claude Code (a terminal or editor
tab on the same conversation). Read these first:

```bash
# Every desk process on this machine, with its parent (the host's pid) and start time
ps -Ao pid,ppid,lstart,command | command grep -e '--permission-prompt-tool stdio' | command grep -v grep   # VS Code's Claude Code writes =stdio, and has no -p
# Its roster entry: kind interactive, entrypoint sdk-cli, and the conversation it is on
cat ~/.claude/sessions/<pid>.json
# What the host recorded as its desks' processes (task 340), one file per host id
cat <the folder of host.json>/desk-pids-<host id>.json      # ~/.orchestratinator, or the app's profile
# What the board thinks: held floor/editor, window proc:<pid>, holders, state, session
curl -s <board>/api/floor | python3 -c "
import json,sys
for c in json.load(sys.stdin).get('channels',[]):
    for k in c.get('desks',[]):
        h=k.get('hosted') or {}
        if h: print(c['channel'], k['agent'], h.get('held'), h.get('window'), h.get('holders'), h.get('state'), h.get('session_id'), (k.get('permission') or {}).get('request_id'))"
```

The board is 6724 for the desktop app (its host log is
`~/Library/Application Support/Orchestratinator/logs/host.log`), a scratch
port for a test, and 8787 only for the live Docker board, which is not ours
to test against. The host's lines for a desk, in order of a normal turn:
`<desk>: Claude Code started (pid N) on <id>`, then `Claude Code asks
(permission|question): …` if it asks. A process that ended on its own is an
`agent_exited` error turn on the desk with Claude Code's last stderr lines.

What each refusal means (the code is on the error turn or the route's 409):

| code | where | what it is |
|---|---|---|
| `asking` | board or host | a permission or question stands; Claude Code takes nothing until it is answered or cancelled |
| `held_elsewhere` | host | another Claude Code in the roster is on that conversation (a terminal, an editor tab); its pid is in the words |
| `not_taken` | host | no lifecycle receipt (`command_lifecycle` with our uuid) within 30 s |
| `stale_request` | host or board | the question being answered is no longer the open one |
| `agent_exited` / `no_process` | host | the desk's process ended; the next message starts it again |

Three symptoms and where they have come from:
- **A desk reads "working" with nothing running.** The host's `working`
  comes from the lifecycle receipt; `completed` and `cancelled` arrive after
  the result and must not count (fixed 2026-11-22). The board's state comes
  from the host's `state` events (working at init, idle at result).
- **A question vanished and every message is refused `asking`.** A
  subagent's hook closing it was the 0.14.6 cause (fixed: `agent_id`). Read
  `permission` on the desk in `/api/floor` against the host's `Claude Code
  asks` line.
- **"Held elsewhere" after a host restart.** A leftover desk process of the
  previous run; since task 340 the next run ends it at start and logs
  `ended a desk's Claude Code an earlier run of this host left running`.
  A pid in the roster that is not in the desk-pids file is somebody else's
  Claude Code, and is never ended for them.

To see what Claude Code itself sends, ask it directly rather than reading
code: **measure-a-real-window**, section "Since 0.15.0".

## 1. Where am I actually running? (window layer: an interactive Claude Code)

```bash
echo "TMUX_PANE=${TMUX_PANE:-<none>}"
ps -o pid,lstart,command -p $PPID | tail -1
```

`TMUX_PANE` set and a parent of `claude --resume <id>` means the floor holds this
conversation. Unset, with a VS Code extension parent, means the editor does.
Never infer this from the conversation; ask the process.

## 2. Who does everything else think holds it?

```bash
tmux ls; tmux list-panes -a -F '#{session_name}:#{window_id}.#{pane_id} dead=#{pane_dead} pid=#{pane_pid}'
claude agents --json | python3 -c "import json,sys;[print(s['pid'], s.get('kind'), s.get('id'), s['sessionId'], s['cwd']) for s in json.load(sys.stdin)]"
curl -s localhost:8787/api/floor | python3 -c "
import json,sys
for c in json.load(sys.stdin).get('channels',[]):
    for k in c.get('desks',[]):
        h=k.get('hosted')
        if h: print(c['channel'], k['agent'], h.get('held'), h.get('window_open'), h.get('holders'), h.get('clients'), h.get('session_id'))"
```

**A folder can hold several desks since 0.12.9**, each with a window of its
own (one agent with several sessions: `host/seats.js`), so "the pane in
that folder" is no longer one pane. Read the tag and the folder beside the
ids, and the host's own record of its seats:

```bash
tmux list-panes -a -F '#{window_name} seat=#{@orch_seat} pid=#{pane_pid} #{pane_current_path}'
cat ~/.orchestratinator/seats/seats.json            # each extra desk: channel, agent, folder, board
```

**Which host, and so which files.** The launchd host keeps its log in
`~/.orchestratinator/log/host.log` and its seats in
`~/.orchestratinator/seats/`. The desktop app's host keeps both in the
app's profile: `~/Library/Application Support/Orchestratinator/logs/host.log`
(the board's beside it, `board.log`) and `…/Orchestratinator/seats/`. Every
grep in this skill that names `~/.orchestratinator/log/host.log` means the
app's file when the desk is on the app's board (6724). And before reading
behaviour off either, read which code the app runs:
`../catch-up-the-desktop-app/app-pin-check.sh <commit>` (0.14.4's whole
report from costmo was the app still on v0.14.3).

**What a window was given** (its environment, 0.14.4): `ps eww -o command=
-p <pane_pid> | tr ' ' '\n' | grep -E '^(ORCH_|TMPDIR)'`. A window a 0.14.4+
host opened carries no `ORCH_` setting of the host's, only a seat's four
(`ORCH_DESK_CONFIG`, `ORCH_DESK_ROOT`, `ORCH_CHANNEL`, `ORCH_AGENT`) and
the key variable its binding names; one opened before keeps the host's
until reopened.

The folder's own desk is the window with **no** tag; a seat is the window
tagged `<channel>/<agent>` (percent-encoded), started with `--mcp-config
~/.orchestratinator/seats/<name>.mcp.json`. Three readings that look like
faults and are not: a seat's panel has no **Open in VS Code** (an editor in
the folder is the folder's own desk); its card's **Move to another floor**
is greyed with the reason; and a desk named `<agent>-2` that vanishes when
a meeting room ends was made for that room, and the board closed it (an
`admin.desk.leave` row with actor `board`). One that is a fault: a desk
answering as another desk. Ask it `whoami` and read its window's start
command (`#{pane_start_command}`) for the `--mcp-config` it was given.

What a second session (a seat) says when it does not behave, and where:

| what is seen | what it is | read |
|---|---|---|
| "no new desk on <floor>: …" as an error on the agent's **own** desk | the host refused to make the seat; said beside it because the new desk has no row yet | the words; `host.log` has the same line |
| the new desk drawn, never live, gone after two minutes | its host never seated it (offline, or a build from before seats: `hosts[].seats` false in `/api/floor`) | `curl -s localhost:8787/api/floor`, `hosts` |
| `<agent>-2` still on the floor after its meeting ended | made for a room and not yet closed: it is mid-turn (closed when the turn ends), under 30 s old, or its room ended by its window going away (15 s for a reload) | `desk_twins.for_meeting`, `created_at`; the room's `ended_at` |
| `<agent>-2` still there and never closing | it was made by **New desk here**, which no room closes (`for_meeting` 0): Leave room on its card | `desk_twins` |
| a second session came back under the next number (`-3` for `-2`) | the old name was not free: a desk, a working agent or an open conversation still answers to it. Before 0.12.9's fix it was the closed window's SessionEnd re-seating it | `personas`, `agents.retired_at`, `agent_sessions.ended_at` for that name |
| "open in the window of another desk in this folder" | the conversation asked for is running in a sibling desk's window; one window holds a conversation | `tmux list-panes` with the tag, the roster |
| every message, notice and Leave to a seat ends "not done: <folder> is <the folder's desk> on this instance now, not <the seat> on this instance. The desk is let go here", and the seat cannot be left | a host before 0.14.4 on develop: its release check read the seat against its folder's binding (the 11-18 merge seam, CLAUDE.md "One agent, several sessions"). The host log says "letting the desk go" for each seat at every watch tick | `grep -c 'letting the desk go' <host.log>`, then `app-pin-check.sh`; a 0.14.4 host, and Leave works |
| "this desk's binding file is missing" | `~/.orchestratinator/seats/<name>.mcp.json` is gone; the host writes it at every heartbeat, so it is back within a minute, or the seat's record is gone too | `ls ~/.orchestratinator/seats/` |

`two-rooms-fixture.sh rows` in **measure-a-real-window** prints most of
these columns for a probe board; on the live one the tables are read
inside the container (`docker compose exec -T orchestratinator node`).

A session in the roster with **no matching pane** is read as an editor holding
it, and the floor will refuse to send. That is correct when an editor really has
it — and a trap in tests, where a killed stand-in leaves its roster entry behind.

**Read `kind` too.** `interactive` is a tab or a terminal with a person at it.
`background` (the session file says `bg`, `ps` says `claude bg-spare`) is
Claude Code's daemon keeping the conversation running after its tab closed —
nobody is at it, and it is what `--resume` of that id means by "running as a
background session (<id>)". The desk reads as *empty*, not held, because the
watch follows interactive sessions only. Opening the desk from the floor does
the move on its own since 2026-09-09: the host presses `claude stop <id>`,
waits for the roster to drop it, and resumes the conversation in the window
(`releaseBackground()` in [`host/window.js`](../../../host/window.js)). So a
desk that *stays* empty after an open, with a `background` entry still in the
roster, is that release failing — the desk's error quotes what `claude stop`
said. Do not run `stop` by hand on a desk that is not yours; it is somebody's
conversation, and the floor is the door onto it.

Read `held` together with the three fields beside it, because `held` alone is
ambiguous and each pairing means something different:

| `held` | `window_open` | what it is |
|---|---|---|
| `null` | `false` | nothing running — the floor correctly offers to open one. **Or a background session**: check the roster's `kind` before believing "nothing" |
| `null` | `true` | **a window that has not registered** — almost always stopped on a startup question. Go straight to step 4 |
| `'floor'` / `'editor'` | — | a registered session; `holders` says how many processes claim it |

`holders > 1` is two live copies of one conversation. Nothing prevents it, they
share a transcript and not their context, and `holderOf` reports the first one it
finds — so a desk that flips between `'floor'` and `'editor'` between polls is
not a glitch, it is two processes. `clients` is terminals attached to the host's
tmux session, and is what the attach spinner settles against.

## 3. Is the relay actually live, or batching?

Compare how far apart turns were *recorded*. Real-time relay puts seconds
between them; a blocked relay records a whole stretch at one timestamp.

```bash
curl -s "http://localhost:8787/api/floor/turns?channel=<ch>&agent=<agent>" | python3 -c "
import json,sys
for t in (json.load(sys.stdin).get('rows') or [])[-12:]:
    print(t.get('created_at'), t['role'], (t.get('text') or '').replace(chr(10),' ')[:60])"
```

Several turns sharing one `created_at` to the second means something blocked
`watchLoop()`. A message that reached the desk but showed red **send again** on
the floor is the same fault seen from the other end: the floor's pending grace is
30s, so anything that stalls the echo longer than that looks like a failed send.

**A desk that is working is not a reason for a message to be late.** The floor
types into a running turn on purpose — the window queues it and reads it at its
next step, in about a second — so "it was busy" no longer explains anything.
Check what the desk says it did with the message:

```bash
curl -s localhost:8787/api/floor | python3 -c "
import json,sys
for c in json.load(sys.stdin).get('channels',[]):
    for k in c.get('desks',[]):
        if k.get('delivery'): print(c['channel'], k['agent'], k['delivery'])"
grep 'queued a message' ~/.orchestratinator/log/host.log | tail
```

A `delivery` note standing for more than a few seconds means the message is in
the window's queue and the turn it is behind has not reached a step boundary —
which for one long uninterrupted reply is genuinely possible. A note standing for
*minutes*, with the desk idle, is a bug: what retires one is the message becoming
a turn, and `readTranscript` has to see it to do that. Compare against the
transcript directly, and remember a mid-turn message is written down **only** as
`attachment.queued_command` — never as a `user` record.

## 4. What is on the window's screen?

The single highest-value step, and the one that is skipped. A window that is up
but never registers is *waiting for an answer* — and which answer matters.

```bash
tmux capture-pane -p -t <session>:<window> -S -50 | grep -v '^$' | tail -30
```

This is not hypothetical and the cost of skipping it is measured: on 2026-09-01 a
desk sat at `held: null` with a live pane for over a minute while the floor
offered to open a window that was already on screen. The pane said
`New MCP server found in this project` the entire time. Reasoning from the code
produced two wrong theories first; one `capture-pane` ended it.

Seen in practice: `New MCP server found in this project` (after a server is
enabled or first added — approving it once writes `enabledMcpjsonServers` into
`.claude/settings.local.json`, which is **not committed**, so every machine hits
it), and the folder-trust dialog. Do not guess between them. Look.

**Since 2026-09-03 the floor shows these.** The host reads a startup dialog
off the pane and the desk carries it as a prompt — "Before it can start, the
window asks" — with the dialog's own rows as buttons, and the host presses
only the row the operator picks (`startupQuestionOf` / `answerStartup` in
[`host/window.js`](../../../host/window.js)). A desk that says "starting" with
no such prompt is therefore a desk whose host is not running the new code, or
a dialog the reader does not know; capture the pane and add it there.

**The host still answers only the resume-mode question, on purpose.** A
VS Code session defers the MCP approval and a re-pointed `.mcp.json`
invalidates it, so these dialogs are ordinary now — but the answer stays a
person's. If one stands on a desk that has been talking to the board for
days, it is still worth checking why the approval went missing:

```bash
cat <desk repo>/.claude/settings.local.json     # expect enabledMcpjsonServers
```

Missing, on a desk that has been talking to the board, means the file was
removed after the fact — it is gitignored, so a fresh clone or `git clean -x`
takes it. Answer the dialog once by hand and the desk is well again. The
reasoning for keeping `ANSWERS` one question long is written where the change
would be made, beside `ANSWERS` in [`host/window.js`](../../../host/window.js).

## 5. Is the running host even the code you edited?

```bash
ps -o lstart= -p $(pgrep -f "host/index.js" | head -1)
ls -lT host/index.js
```

Nothing hot-reloads. A process older than the file is running the old code:

```bash
launchctl kickstart -k gui/$(id -u)/com.appideas.orchestratinator-host
```

Also confirm the host picked the right board — `grep '→ http' ~/.orchestratinator/log/host.log`
should say `http://localhost:8787`. The log goes quiet after startup, so silence
proves nothing.

**And check the desks, not just the code — but a stale list is not a `kickstart`
matter any more.** `discoverDesks()` used to run once, in `main()`, so a repo
bound to the board after the host started stayed invisible until a restart.
Since 2026-09-03 the host rescans its roots before every heartbeat, and the
server asks every live host to look immediately when a session starts on a
desk none of them runs (`host/index.js`'s `rescan()`, `askRescan()` in
`src/floor.js`) — see [[host-desk-rescan-blocks-handoff]]. A binding that has
genuinely changed therefore self-heals within the heartbeat interval (a
minute) on its own, and the floor's "No host on this board is running that
repo" hint carries a **Look now** button (`/api/floor/rescan`) that forces the
same look immediately, for anyone who would rather not wait. Compare the
host's start time against the *repo's* `.mcp.json` only to confirm the host
is actually running the rescanning code, not as the fix itself:

```bash
ps -o lstart= -p $(pgrep -f "host/index.js" | head -1)
ls -lT host/index.js host/window.js   # a process older than these predates the rescan
ls -lT .mcp.json                      # X-Channel / X-Agent live in here
grep -A3 '→ http' ~/.orchestratinator/log/host.log | tail -4   # what it actually serves
grep -E 'found desk|dropped desk' ~/.orchestratinator/log/host.log | tail -8   # what changed, and when
```

A `not_hosted` message that outlives one heartbeat with a current host running
is the real anomaly — reach for `Look now` before a restart, and restart only
if the host log shows it predates the rescan code.

## 6. Is the server the code you edited?

The stack runs from a Docker image. Compare its build time against `src/`:

```bash
docker image inspect appideas-mcp-orchestratinator-orchestratinator --format '{{.Created}}'
docker compose up -d --build   # if src/ is newer
```

## "Did Autopilot nudge it?" (0.17.2 on)

`node .claude/skills/diagnose-handoff/autopilot-read.cjs <agent> [since]`
reads the app board's database read-only: the agent's `desk_autopilot` row
(`sent`, `last_ms`, `paused_*`), every user turn (an auto-nudge begins
"nudge — auto-nudge:"), and its working turns' span. Then
`curl -s <board>/api/floor` for the live `working`, `nudge` and `autopilot`.
Read it against the rule before answering: one auto-nudge per working spell,
at most once per interval when idle, the next one when the turn ends
(`autopilotDue` in src/floor.js). On 2026-12-02 costmo asked whether
"nudge once, even if working" had been built: mobile-dev had had one at
22:39:35, two minutes into a turn that ran 16 more, which is the rule ("If
the agent has been blocked that long, then the system is working as
designed"). An operator's nudge sent while an auto-nudge waits in the same
turn is joined with it by Claude Code into one user record (Autopilot's
words, then the bare "nudge"), measured by desktop-dev on 2.1.332.

## "The meeting dropped and came back" (0.17.6)

The agents' conversations say it first: a `context` turn labelled
`meeting-room` for each "left" and "now in a meeting room". Their times:

```bash
curl -s "<board>/api/floor/turns?channel=<ch>&agent=<agent>&limit=400" \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{for(const r of JSON.parse(s).rows.filter(r=>r.tool_name==="meeting-room"))console.log(r.created_at,r.text.slice(13,60))})'
```

A "left" goes out only when the room is neither live (a window's touch
within `MEETING_LIVE_SECONDS`, 150 s) nor still watched (`TWIN_UNHEARD_MS`,
90 s more), and not ended a moment ago by a reloading window
(`roomHolds`). So a drop with nobody acting is the room's window not
touching for about 240 s. Read the touches themselves, read-only, without a
request to his app: `meeting_rooms.live_at` for the room every 2 s for 10
minutes (`sqlite3 -readonly` on the app's `board/orchestratinator.db`).
Measured 2026-12-03 on costmo's 0.17.5 app, the room's window behind other
windows while he watched from his phone: touches 192, 61, 251, 49, 46 and
18 s apart, the drop at 251 s. Chromium's background and occlusion
throttling (App Nap on top). The desktop app's 0.17.6 makes room windows
`setBackgroundThrottling(false)`; Electron 45.2.3 ignores both
`backgroundThrottling` and `paintWhenInitiallyHidden` given through a
page's `window.open` (desktop-dev), and a never-shown window reads
"visible", so a hidden scratch app cannot show the fault: only a window
really covered on a screen does. Before blaming the window: `ps` for a
renderer started at the drop (a recreated window), and `/api/state`'s
`started_at` (a board restart).

The watch is a script: `room-watch.sh <room id> <out>` (beside this file),
run detached. The gaps are the differences between successive `live_at`
values. Room 55 on his 0.17.6 app, 2026-12-04 16:05–16:15Z: 21 touches,
every gap 30 s, no end (0.17.5's had been up to 251 s). Whether the window
was covered the whole time was not known.

### A bell in his Mac's menu bar he doesn't recognise

Read what it *says* before naming a cause. On 2026-12-04 a grey bell beside
his app's blue one was blamed on a test app whose Electron had started 40 s
earlier, and that was wrong. Its box read "1 needs you · … · updated 16 min
ago", the mobile app's Live Activity (orchestratinator-mobile
`src/models/device/needsActivity.tsx`), which macOS mirrors from the iPhone.
Three read-only reads:

```sh
# Who owns each menu-bar item (a mirrored Live Activity is not listed here):
osascript -e 'tell application "System Events"
set out to ""
repeat with p in every process
try
if (count of menu bars of p) > 1 then
repeat with mi in (menu bar items of menu bar 2 of p)
set out to out & (name of p) & " | " & (description of mi as text) & linefeed
end repeat
end if
end try
end repeat
return out
end tell'
# Which iPhone Live Activities the Mac received, from which app (/usr/bin/log:
# zsh's own `log` builtin swallows the command and prints nothing):
/usr/bin/log show --style compact --last 30d \
  --predicate 'process == "liveactivitiesd" AND eventMessage CONTAINS "Starting activity"' \
  | grep -o 'contentSources: \[[^]]*\]' | sort | uniq -c
# When one ended on the Mac:
/usr/bin/log show --style compact --last 1h \
  --predicate 'process == "liveactivitiesd" AND eventMessage CONTAINS "Stopping activity"'
```

What those showed that day: in 30 days the Mac had received only ours (5,
over the ordinary iPhone→Mac replicator, `ownership: remote(…)`), never his
Clock timer or any other app's. The Mac subscribes to all ("subscription
… of type: full"), so the iPhone chooses, and nobody knows yet why it chose
ours. The Mac keeps a per-app exception list (`remoteActivityExceptions`),
which was empty. The Live Activity was turned off that day.

**Since 0.17.7 the phone has no Live Activity at all** (costmo, 2026-12-04,
"Drop it for good": the activity, the widget extension and their modules
are gone). So a second bell now is a desktop app instance: the osascript
read above names its process. A test app launched without the stand-in
tray is the likely one. The liveactivitiesd reads stay as the way to prove
a phone app is NOT the cause.

### "Electron unexpectedly quit while reopening windows" on his screen

A macOS sheet over his work, again and again: "The last time you opened
Electron, it unexpectedly quit while reopening windows. Do you want to try
to reopen its windows again?" (2026-12-04, during desktop-dev's held
chain). The app it names is **Electron**, the plain binary, so it is never
his Orchestratinator.app: it is a test copy a chain starts and kills, and
each kill leaves window-restore state that the next launch asks about. Read
who, in one line:

```bash
ps -Ao pid,etime,command | command grep -i electron | command grep -v -e grep -e Orchestratinator.app -e Helper
```

That day it was `…/T/orch-desktop-copy/node_modules/electron/…`,
desktop-dev's. The remedy is the launcher's, so it goes to that agent with
the line read: `-ApplePersistenceIgnoreState YES` on every launch, and no
`~/Library/Saved Application State/com.github.Electron.savedState` left
before one (desktop-dev's D4). His answer meanwhile is Don't Reopen: it is
the test copy's state, nothing of his.

### "A JavaScript error occurred in the main process" on his screen

An Electron error dialog with a stack (2026-12-11: "setTypeOfService
EINVAL", undici, during desktop-dev's 0.18.5 gate). Same first read, with
start times, before saying anything about his app:

```bash
ps -Ao pid,lstart,command | command grep -e 'Electron.app/Contents/MacOS/Electron' -e 'Orchestratinator.app/Contents/MacOS' | command grep -v grep
```

The path in the box itself names the copy (2026-12-14: `…/T/clr/inst`, a test
loop of 40 launches, one box a minute). `ps -o ppid` up to the `claude` pid, and
`~/.claude/sessions/<pid>.json`'s `cwd`, names the agent. **An agent whose own
command is running the loop in the foreground cannot read the board until it
returns** (up to 10 minutes): tell costmo that, and what OK does, while the
message waits. macOS empties old folders under `$TMPDIR` overnight, so a copy
made from yesterday's may have empty packages:
`find <copy>/node_modules -maxdepth 1 -type d -empty | wc -l` must read 0.

A path under `…/T/orch-desktop-copy/` is desktop-dev's build copy: tell
that agent the pid and let it stop its own process. His Orchestratinator.app
pid unchanged means his app was not touched. Whether the packaged app can
hit the same throw is desktop-dev's question to answer, not a cause to
guess (0.18.5's was already in 0.18.4, and is on desktop's 0.18.6 list).
costmo's standing reading: "As long as it's not a problem with our app that
real people (not me) will see, it doesn't concern me."

## Two symptoms with known signatures

Both measured on the live board 2026-09-01. Check these before inventing a
theory that fits either shape.

**The conversation flows but desks look absent — "thought bubbles and not much
else".** Presence is an MCP session in the server's memory, so a rebuild or
restart of the container blanks it for every desk at once, while the relay —
plain HTTP from the host, with its own retries — carries on. The board looked
"disconnected" for 40 minutes while relaying perfectly.

```bash
curl -s localhost:8787/health     # sessions near 0, opened/superseded counters young
docker ps --format '{{.Names}}\t{{.Status}}' | grep orchestratinator   # "Up N minutes" ≈ when presence died
```

If the container's age matches when the desks went blank, nothing is broken and
nothing needs restarting: one MCP tool call per desk brings each back. Do not
chase the connection.

**A turn's text is mangled — `[object Object]`, or injected context glued to a
person's words.** That is a transcript record whose shape drifted under its
reader: Claude Code changes record shapes between releases (2.1.220 wrote
`queued_command.prompt` as a string; 2.1.251 writes a content-block list, and a
`String()` in `readTranscript` showed every mid-turn message as
`[object Object]`). Read the actual record from the session's `.jsonl` and
compare it with the reader in `host/window.js` before any other theory — the
fix belongs in the reader (`textOf` handles both shapes; `contextTagOf` splits
injected context).

Two follow-ons that cost real time: already-relayed rows never self-correct,
because the relay's offset never re-reads old bytes — and the live database is
**not** `data/` in the repo (that is test leftovers; the volume is named).
Repair rows through the container, and expect turn retention to have already
pruned old ones:

```bash
docker compose exec -T orchestratinator node < fix.js   # better-sqlite3 at $DB_PATH
```

**Every open on the board fails with `create window failed: index N in
use`.** tmux, not the host: `new-window` takes a window *index*, and a bare
`-t orch` is resolved against window names first, by prefix — so one window
whose name starts with the session's name (a desk in a folder called
`orch-slice1-demo`) makes `-t orch` mean that window's index, and every desk
on the machine stops opening at once (3.7c, 2026-09-09). The target carries a
trailing colon now (`orch:`); a return of this error means something else is
passing the bare name. Reproduce it in a throwaway session before touching
anything: `tmux new-session -d -s zz -n zz-demo sleep 60; tmux new-window -d
-t zz -n x sleep 60` fails, `-t zz:` works.

**The window opens and dies on its first line, and the desk's error quotes
`No conversation found with session ID: <id>`.** The board's pin names a
session that never became a transcript. The roster keeps a process's *first*
id, so a VS Code tab that ran `/resume` inside registered as one session and
wrote every word under another; when it closed, the desk was left pinned to
the first. Since 2026-09-09 `resumable()` checks the disk and falls back to
the folder's conversation with the latest spoken turn, saying so on the desk
as a line labeled `host` — so seeing this error means that fallback found
nothing to open, or the host predates it. What the board knows and what the
disk has are two different lists; read both:

```bash
docker compose exec -T orchestratinator node <<'EOF'      # what the board has for the desk
const db = new (require('better-sqlite3'))(process.env.DB_PATH, { readonly: true });
for (const r of db.prepare(`SELECT session_id, started_at, ended_at, pid, awaiting_kind FROM agent_sessions
  WHERE channel = ? AND agent = ? ORDER BY started_at DESC LIMIT 8`).all('<channel>', '<agent>')) console.log(JSON.stringify(r));
EOF
ls -lt ~/.claude/projects/$(python3 -c "import re;print(re.sub(r'[^A-Za-z0-9]','-','<desk cwd>'))")/*.jsonl | head   # what exists
```

A row with no file is a tab opened and closed without a word, or a process
that resumed something else. A file whose mtime is today and whose last
`"type":"user"` record is older was *reopened* without a turn — a
`bridge-session` record moves the mtime — which is why the fallback goes by
the last turn, not the file. The table is `agent_sessions`; there is no
`sessions` table, and guessing that cost a round.

**The window opens and dies on its first line, and the error says `running
as a background session (<id>)`.** See `kind` in step 2: the daemon holds
it, and the host now stops it before opening. Reaching this message means the
release did not happen — a host older than `releaseBackground()`, or a
`claude stop` that failed, which the desk's error will quote.

## A form the floor says it answered, still standing in the window

The report arrives as "it appeared to submit, and when I opened the window
later the form was still waiting". Before any theory, match the answer to
its receipt with [`match-answer.mjs`](match-answer.mjs):

```bash
node .claude/skills/diagnose-handoff/match-answer.mjs qa-probe issue7-probe-c --since '2026-11-02 18:00'
# admin_events #1662 2026-11-02 20:06:22Z permission.clarified: │ Of the three colours…
#   ee8f0ab2 asked 2026-11-02T20:05:47.759Z → tool_result 2026-11-02T20:06:22.866Z — SUBMITTED
```

The server's `admin_events` row is the desk, the second and what was pressed;
the desk's transcript is the proof — a `tool_result` for the call means it
submitted, none means it is standing. The host log line ("answered with N of
N step(s)") carries its time only from a host running the issue #5 code, and
the board's `turns` never holds the result, so neither settles it alone. On the deployed code since 2026-11-02 a
form still there after 8 s is logged "the form was not submitted"
(`still_asking`) rather than "answered"; a report against an older host is
read against that host's own log.

## A desk that took nothing for minutes — read the host's line

The report: red error turns on a desk, every message failing, an answer that
"didn't take", until the operator opened the window and did it by hand.
Before reading the pane or forming a theory, read the host's line. The host
takes its work **one item at a time** (`run()`), so one slow item holds
everything behind it, and `host_outbox` records when each item was queued and
when it was taken:

```bash
docker compose exec -T orchestratinator node - <<'EOF'
const db = new (require('better-sqlite3'))(process.env.DB_PATH, { readonly: true });
for (const r of db.prepare(`SELECT id, kind, substr(payload,1,80) AS payload, created_at, taken_at FROM host_outbox
    WHERE channel = ? AND agent = ? AND created_at > ? ORDER BY id`).all('<channel>', '<agent>', '2026-11-05 16:05')) console.log(JSON.stringify(r));
EOF
```

A gap between `created_at` and `taken_at` is time the item sat behind the
one before it, and the item before it is the culprit. Measured on
2026-11-05 (#44 follow-up): three `chat` items, each taken at once and each
held for 60 s. They were pasting into a window showing an AskUserQuestion,
which takes no composer input ("pasted in 14 times over 60s"). The `answer`
to that very form was queued 4 s after the first chat and taken 60 s later.
At that age the host dropped it as "long gone", so the form never closed.
Two cheap readings first ruled out the expensive theory, the board's and
the host's clocks disagreeing: `date -u` beside `docker compose exec -T
orchestratinator node -e 'console.log(new Date().toISOString())'` agreed to
the second. Since then the board refuses a message to an asking desk
(`askingWhy`), `send()` refuses in a second (`asking`), and an old answer
is pressed while its question is still on screen (`askedStill`). A gap
like this is now a new fault, not that one.

## Who held a conversation that is gone — after the fact

The question in issue #24 (task 253): a reopen was refused "outside tmux
(pid N)" days ago; was pid N the window the host had just closed, or a real
second holder? The pid is gone and the session file with it. Three things
still answer it, all read-only:

- **When it happened.** A `host.log` line written by a host running the
  issue #5 code carries its UTC time after the tag (`[host]
  2026-11-03T19:54:18.123Z …`); every line before that host's first start
  has none, and the file holds both. For an untimed stretch, `/api/activity`
  has times to the second, newest first, a thousand rows a page: page it with
  `?limit=1000&offset=N` and keep the `admin.desk.*` rows (`desk.take` with
  its mode, `desk.moved`, `desk.bound`, `desk.new`), then line them up
  against the log's order. The log's refusal comes straight after its
  "closed its window to reopen on <id>".
- **When the conversation's process ended.** Claude Code writes
  `last-prompt` and a `cost-state` record into the transcript as it exits,
  and on a window that was not resumed `cost-state.startTime +
  totalDuration` is the moment its exit handler ran, to the millisecond
  (measured: a probe killed at .311 wrote .328). For the coordinator move on
  2026-11-02 that put the process's end at 19:23:24.922, in the same second
  as `desk.moved`: the window the host closed. On a resumed window
  `startTime` is the conversation's first start and the sum is not a clock —
  check the `cost-state` count against the kills you expect instead.
- **Who else wrote.** Every record carries `entrypoint` (`cli`,
  `claude-vscode`, …) and `version`. One `cli` writer and nothing else rules
  out an editor tab.

`ps -o pid= -p N` only tells you N is gone, which it always is by then.

## The host could not reach the board — which request, and when

Issue #5 (steps 1–2). Every line the host writes carries its UTC time after
the tag, and a failed host→board request is one sentence naming its method,
the whole URL (board and path in one token), what failed and how long it
waited (`request()` in `host/index.js`, the words in `host/log.js`):

```
[host] 2026-11-03T19:54:18.123Z POST http://localhost:8787/api/host/register refused (ECONNREFUSED) after 2ms; retrying in 1s
[host] 2026-11-03T19:55:02.410Z GET http://localhost:8787/api/host/work?host_id=…&wait=1 timed out after 10703ms (limit 10700ms); retrying in 1s
[host] 2026-11-03T19:55:09.002Z events not delivered (POST http://localhost:8787/api/host/events → 503 after 4ms); will retry with the next batch
```

`refused` is said only for ECONNREFUSED. Any other socket fault is named by
its own code (`failed (UND_ERR_SOCKET: other side closed)`), and a 200 whose
body never parsed reads `→ 200, body failed (…)` or `→ 200, body timed out`.
The `retrying in Ns` after a run-loop failure is still the backoff step. It
is back at 1 s only after a work poll got through and every item in it was
handled, or in a fresh process. What the counts are by:

```bash
L=~/.orchestratinator/log/host.log
grep -oE '(GET|POST) [^ ]+/api/host/[a-z]+' $L | sort | uniq -c                    # by route and board
grep -oE '/api/host/[a-z]+[^ ]* (refused|timed out|failed|→ [0-9]+)' $L | sed -E 's/\?[^ ]*//' | sort | uniq -c   # by route and outcome
grep -E 'timed out after' $L | awk '{print $2}' | cut -c1-16 | uniq -c                   # timeouts per minute, to line up with docker logs -t
```

**What a run of failures usually is**, from dating all 7,066 lines issue #5
had (task 262 and its reproduction, 2026-11-03). Read the shape before
theorising; the cause of each was measured:

| the run looks like | it was | check |
|---|---|---|
| one line, `UND_ERR_SOCKET` or `refused`, then nothing | a deploy's container swap | an image build or `Recreated` in the same minute (`docker images -a`) |
| work-poll timeouts at the `1s` step, no `events not delivered`, nothing else logged, overnight or idle | **the Mac asleep**: a poll in flight when it sleeps fails on a DarkWake, and the next one gets through | `pmset -g log` Sleep / DarkWake in the minute; with times since 0.10.11, the wait reads far past its limit |
| awake; event POSTs failing too; board `event loop held` lines | the board's loop starved, in issue #5's case **Docker's VM out of memory** under an e2e matrix | the capture's `OOM kills in the VM`; Docker Desktop's memory (8 GiB since 2026-11-03) |
| `refused` at the `30s` cap for hours | the board not running at all | `docker ps`; Docker Desktop itself |

The sleep row is the commonest by far: 2,506 lines, and none in the three
days the Mac stayed awake. It is harmless, since nobody is at a floor when
it happens, and the capture does not open on it: about one a DarkWake is
below its 5-in-10-minutes threshold.

**A timeout that waited well past its limit is not only the board.** The
timer that ends the wait runs on the host's own event loop, so `timed out
after 14210ms (limit 5000ms)` is a host that could not get to its own
timer for nine seconds. The board being slow cannot make the wait longer
than the limit. Read the wait against the limit before going to the board's
log.

**The board's side, and the minutes around it.** A board with issue #5's
step 3 writes `event loop held <N>ms` and `slow <METHOD> <path> <N>ms
<status>` (`docker logs -t appideas-orchestratinator | grep -E 'event loop
held|slow '`). Those lines, and Docker Desktop's logs for the same minutes,
are gone within hours, so do not go looking for them after the fact. The
**capture-a-burst** skill saves them while the burst is under way into
`~/.orchestratinator/captures/<first failure>/`, along with probes that tell
the board, the forwarder, the VM and the host apart. Its SKILL.md has the
table for reading one.

## A window that cannot read its own folder (EPERM)

"Can't read the current directory (EPERM)" on a window's first line, or an
agent's tools getting `Operation not permitted` on its own repo (2026-11-10).
POSIX modes are not the cause here; the cause is which process is asking.
The host now moves every window to a fresh server when this happens (CLAUDE.md, "A tmux
server can lose the right to read a desk's folder"), so seeing it on a floor
window means that move did not run or did not work. It did work the one time
it was seen live: 2026-11-14 20:19:14Z, four windows moved, a `host` line on
each desk, and no desk saw the error.

**First, check that your own shell is not the one refused.** On 2026-11-14 the
refusal landed on the operator's terminal app instead: from 12:13 local, every
process under iTerm2 was refused `~/Documents` (Claude Code, git, zsh, node,
java, ruby). That included a coordinator conversation running there, whose
every command in the repo gave EPERM, and whose plugin hook could not read
`report.mjs`. A `-L` server started *from that shell* was refused too. It is
responsible to the terminal, not to itself the way the host's servers are. So
probe 2 below, run from a refused shell, reads 1 and sends you to "macOS's
grant to the host" when the host is fine. The kernel log names the
process; grouping it shows whose tree is refused:

```sh
cd /tmp; /bin/ls ~/Documents >/dev/null 2>&1; echo "my shell: $?"   # 1 = you are the refused one
/usr/bin/log show --last 1h --style compact \
  --predicate 'eventMessage CONTAINS "System Policy" AND eventMessage CONTAINS "Documents"' |
  sed -nE 's/.*System Policy: ([^(]+)\(([0-9]+)\).*/\1(\2)/p' | sort | uniq -c | sort -rn | head
# then walk a named pid's parents: ps -o pid=,ppid=,command= -p <pid>, repeated
```

(`GamePolicyAgent` reads `~/Documents` a few times an hour and is refused
every day. It is noise.) The remedy for a refused terminal is the operator's,
outside anything the floor runs. They set the terminal under Privacy & Security
→ Files & Folders, and a process that was already running stayed refused after
it was set. The conversation came back once it was moved onto the floor (a
fresh `claude --resume` in the host's server). Whether a terminal relaunch
alone clears it was not measured. Until then, and only with the operator's
go-ahead (it is their floor's server), commands can run through the host's
server, which reads: `tmux run-shell "cd '<repo>' && <command>"`, with no `-t`
(below), and the output comes back to your shell. A whole deploy was run
that way that day (docker compose, the plugin update, every reading).
`launchctl kickstart` needs no read and runs from anywhere.

```sh
D=/path/to/the/desk
# 1. Does the floor's server read it? (exit 0 = yes). Its forks are its windows.
#    No -t: given a target, a refused read leaves that pane (orch: is a
#    desk's window) in view-mode, and the desk's next message goes to the
#    mode, not to Claude Code (QA, PR #54 finding 1). If one is parked, `q`.
tmux run-shell "cd -- '$D' && /bin/ls -a >/dev/null 2>&1"; echo $?
# 2. Does a fresh server? (the host's freshReads, by hand). Only meaningful
#    from a shell that reads ~/Documents itself (above); from a refused one
#    this server is refused for the shell's sake, not the host's.
tmux -L chk -f /dev/null new-session -d -s c 'sleep 30'
tmux -L chk run-shell "cd -- '$D' && /bin/ls -a >/dev/null 2>&1"; echo $?
tmux -L chk kill-server
# 3. The kernel's word. Use /usr/bin/log: zsh has a `log` builtin that eats
#    the arguments ("too many arguments").
/usr/bin/log show --last 5m --style compact \
  --predicate 'eventMessage CONTAINS "System Policy" AND eventMessage CONTAINS "'"$D"'"'
# 4. Which folders that server can read: those carrying a macl grant.
xattr -px com.apple.macl "$D" 2>/dev/null | tr -d ' \n'; echo
```

1 refused and 2 reads is the stale server, and the host's heartbeat check
(`checkServer`, every `ORCH_HOST_HEARTBEAT_MS`) should already have moved
it. Read `host.log` for "the tmux server cannot read". If both refuse, the
problem is macOS's grant to the host's process tree, not the server, and
`open()` says `unreadable`. The agent's own diagnosis will be wrong: on the
day, it blamed its own `cd` and saved that as a memory. Its process cannot
lose a grant by changing directory.

## Another agent's step has run past its own estimate

A desk that says "about two minutes" and has run seven is either slow or
held, and the pane alone does not say which. One read does:

```bash
.claude/skills/diagnose-handoff/desk-step.sh orchestratinator-desktop   # any part of the desk's folder
```

It prints the bottom of the pane (the turn's elapsed time, the step's own
label and time) and every process under the pane with how long each has
run. Reads only. What it showed the day it was written (2026-11-19):

- **Held.** The step was `node rehearse.mjs | tail -110`. The script had
  finished, but the packaged app it launched never quit, so node could not
  exit and `tail` never saw the end of its input: seven minutes on a
  two-minute step, with the output unread. The sign is a leaf process as
  old as the step whose work is plainly over (its scratch folder was
  already deleted, its ports closed). It was a real fault in the app's
  quit, found because the hang was read and not just waited out.
- **Slow.** A full suite at a load average of 600: twelve minutes on a
  four-minute step, and the leaves were two seconds old. Leave it alone.

Then: **message the agent with what you read, and kill nothing.** Its
processes are its evidence and its lane, and the permission check refuses
the kill anyway. If the operator wants the step freed now, hand him the one
line (`! kill -9 <pid>`). A step also frees itself at the Bash tool's
limit, ten minutes at most, with its output lost.

For a wait he is watching, a loop does this every five minutes
(`CronCreate */5`): poll and list tasks, `desk-step.sh`, two to four lines
to him with times in Pacific, deleted at the final report. The loop fires
only while your own session is idle.

## "Take a desk" said nothing and no desk came (0.17.8)

His report, 2026-12-05: a never-bound folder taken onto a new floor showed
no desk. The board's activity feed had `admin.desk.take` with no
`admin.desk.bound` after it. Read the host's log next
(`~/Library/Application Support/Orchestratinator/logs/host.log` for the app):
- `bound <dir>, but the rescan did not find the desk`: the local-scope entry
  `claude mcp add` wrote was gone from ~/.claude.json a moment later. Since
  0.17.8, `bind()` looks again and writes it again
  (`… wrote it again` in the log). A host before that just failed.
- `claude mcp add exited 1 — MCP server orchestratinator already exists in
  local config`: a leftover entry from a take that did not land. Since
  0.17.8 it is replaced.
- No host line at all for the take: the work never reached the host. Read
  the host's work poll and the board's log for that time.
The feed's rows are newest first: `curl -s "<board>/api/activity?limit=300"`
with the board key, filtered on the folder's path.

## The same API error on every message (2026-12-11)

costmo's scratch app, an Outreach writer desk: every message answered with
the same API error, and he asked whether the product was broken. It was not.
Read the desk's transcript (`<CLAUDE_CONFIG_DIR>/projects/<folder key>/<session>.jsonl`)
from the first error back:
- One model response ran 44 minutes of empty thinking to the output token
  limit.
- Claude Code then injected "Output token limit hit. Resume directly …
  Pick up mid-thought".
- The safety classifier refused that reminder (`reasoning_extraction`,
  `model_refusal_no_fallback`).

The reminder rides on every later request, so every message is refused. The
remedy is a New session on the desk. Before naming a product fault, grep the
transcript for `model_refusal` and the reminder's words. Autopilot keeps
nudging such a conversation; that one is on the owed list.

## A desk with no board tools, inside a repository (2026-12-11)

`reconnecting its tools: Server not found: orchestratinator` for a desk in
the host log, and no new `mcp-logs-orchestratinator` file under
`~/Library/Caches/claude-cli-nodejs/<folder key>/`. Check
`localScopeKey(cwd)` against the folder. If a `.git` was made above a desk
bound in local scope, Claude Code looks for the binding under the
repository's root and finds none. costmo's appideas-marketing team, after
`git init` at the team folder. Read the bindings read-only:
`node -e 'const p=require(process.env.HOME+"/.claude.json").projects; …'`.
Each folder's entry is still there under its own key; the root has none.
The fix is owed to 0.18.5 (CLAUDE.md, "Released as v0.18.4"). Moving the
`.git` away is not a remedy (costmo's ruling).

## What not to do

- Do not theorise about environment drift, versions, or infrastructure until
  steps 1–6 are exhausted. Every real cause so far was visible in one of them.
- Do not trust an error message's stated cause over the pane's contents.
- Do not touch `10.0.42.120` or the ngrok tunnel. Only `localhost:8787` is ours.
