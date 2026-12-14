# Working in this repo

Orientation for an agent that has not been here before. The README explains what
the orchestratinator is and how to install it; this file is the handful of things
that are easy to get wrong and expensive to re-learn.

## Before starting a round

The plan for a round not yet started, and everything put off, are in
`docs/.private/` on costmo's Mac (gitignored, since this repo is public): a
file named for the version, and `BACKLOG.md`. Read the plan first, its "Risk
and reward" and "Not breaking what works" before the items. Nothing in either
file is started without costmo's word.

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
"How a desk runs Claude Code", below.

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

## How a desk runs Claude Code

[`host/agent.js`](host/agent.js) is the protocol and the process,
[`host/desk.js`](host/desk.js) is one desk, and `handle()` in
[`host/index.js`](host/index.js) is the floor's side. What each piece rests
on was measured on 2.1.330 before it was built
([`docs/stream-json-spike.md`](docs/stream-json-spike.md), both spikes).

- **The command line** is `agentArgs()`: `claude -p --input-format
  stream-json --output-format stream-json --verbose --permission-prompt-tool
  stdio --replay-user-messages`, with `--resume <id>` for a conversation and
  `--mcp-config <file>` for a seat. It is started through the person's
  shell, `<shell> -c 'exec "$0" "$@"' claude …` (`shellFor()` in
  [`host/claude.js`](host/claude.js)), because that shell's startup files
  are part of what Claude Code has: a credential exported in `~/.zshenv`
  was otherwise missing (F1 of the 0.14.5 review). `exec`, so the pid is
  Claude Code's own. On Windows there is no shell around it. Its
  environment is `agentEnv()`: a person's own and nothing of the host's
  settings (`windowEnv()`, "The clear of 2026-11-20"), plus the board's key
  where the binding names a variable for it, and a seat's four variables.
- **A desk never runs in Claude Code's `default` mode unless the person
  chose it** (costmo, 2026-11-23, the day 0.15.0 ran his `auto` desks in
  `default` and they asked about every tool: "'Default' from our
  perspective is, and ALWAYS will be, 'DON'T ANNOY THE SHIT OUT OF THE
  OPERATOR OR MAKE THE TOOL UNUSEABLE'"). `Desk.modeFor`, in order: the
  mode the conversation was left in, when an interactive session chose one
  (its last `permission-mode` record, `conversationMode` in
  `host/claude.js`, other than `default`, which an interactive session
  writes whether anybody chose it or not; a `-p` process writes no such
  record); else the person's `permissions.defaultMode` (folder
  `settings.local.json`, folder `settings.json`, user `settings.json`:
  `settingsMode`), passed as no flag so Claude Code applies it itself;
  else `--permission-mode auto`, for a new conversation, a resumed one, an
  unreadable transcript and a brand-new user alike. When `auto` is not
  available, Claude Code falls back to `default` and says so only in a
  `status` record at startup (2.1.331, auto disabled); the host then
  switches it to `acceptEdits` (`set_permission_mode`) and says so on the
  desk (`noteMode`). Measured on 2.1.331: each mode as a `-p` flag,
  `bypassPermissions` included; init `default` without a flag.
- **A new conversation is named when its process starts, not at its first
  message** (same day: New session spun for ever). `init` comes only with
  the first message, so the host reads the id from the process's own roster
  file (`sessionOfPid`, `Desk.learnNewId`), there within milliseconds of the
  start (measured on 2.1.331, nothing sent), and reports it, which is what
  the floor's New session waits on.
- **A desk's model and effort are said before its first message**
  (costmo, 2026-11-24: on a new session the floor's model and effort
  selects read "model…" and "effort…" while chat ran on his defaults).
  `init` waits for the first message and carries no effort, so as soon as
  a desk's conversation is named the host asks Claude Code's `get_settings`
  control, which answers with nothing sent: `applied.model`
  ("claude-opus-5-5") and `applied.effort` ("high"), measured on 2.1.331
  in 0.9 s. The host reports them as a `model` event carrying `effort`
  (`Desk.noteSettings`), and asks again after a /clear names the next
  conversation and after a /model, since effort is kept per model. An
  answer that names neither (an older Claude Code) says nothing, and the
  selects fill from the first reply as before. On a real 2.1.331 desk, a New
  session's selects read Opus and high 0.9 s after the click.
- **Nothing runs until something asks for it**: a message, Open on the floor
  (`open` work), a take or a move (unless it says `open: false`), a pick in
  Sessions (`reopen`), a new seat. One process a desk (`ensure`). A host
  that restarts starts none; each desk's conversation is resumed at its
  next message.
- **A message is delivered when Claude Code takes it.** The host writes a
  `user` record with a uuid, and Claude Code answers `command_lifecycle`
  with that uuid as `command_uuid`, `queued` then `started` and
  `completed`, the moment it has the message (2 ms in the probe, idle or
  mid-turn). That is the receipt; none within 30 s (`TAKEN_TIMEOUT_MS`) is
  "not delivered". The `isReplay` echo of the record is kept as a second
  receipt, and is not enough alone: it comes when the message is written
  into the conversation, which for a reply that uses no tool is the turn's
  end, so a long reply read as "not delivered" (found by the floor e2e,
  2026-11-22). A message sent while a turn runs is folded into that turn,
  and the host emits `delivery: queued` for it. **A message sent while a
  permission or question stands is held, not refused** (F17, costmo
  2026-11-23: with prompts several a second, a refused message never
  reached the desk). The host writes it at once and says `delivery: queued,
  held: 'asking'` ("held — it reaches the desk once you answer…"); its
  receipt clock starts only when nothing is asked (`armHeld` in
  `host/agent.js`). Measured on 2.1.331: written while a Write permission
  stood, it was `queued` in 1 ms, `started` 32 ms after the answer, and the
  reply answered both messages.
- **The host says when a turn starts and ends** (`state` events: `working`
  at `init`, `idle` at `result`). The board takes them for the desk's
  state, never over a standing host ask, and idle ends a compaction. Event
  batches go to the board one at a time (`flush()` is chained), so a
  turn's events arrive in order.
- **`/clear` names the next conversation by its `init`, not its reset.**
  `conversation_reset`'s `new_conversation_id` is not the session id; the
  following `init` is, and only that one has a transcript. A `/clear` sent
  mid-turn is applied after the turn.
- **What Claude Code asks arrives as data.** A permission is a
  `control_request` `can_use_tool` (tool, input, description, and the
  "don't ask again" rules as `permission_suggestions`). The host says it to
  the board as an `ask` event with the rows of `permissionRows()`: Yes,
  "Yes, and don't ask again for <rule>" (only when Claude Code offered
  one), and No. The answer comes back as data (`permission` work: a row's
  number, or allow, deny, cancel). Allow returns the input unchanged, the
  second row also returns the suggested rules, No is a deny carrying the
  operator's reason, and Cancel is a deny followed by an `interrupt`. An
  AskUserQuestion is the same request: the board builds the form from its
  questions (`formFromInput`) and sends the answers back as `{ question:
  answer }` (`answersForTool` in [`src/floor.js`](src/floor.js)), which the
  host returns as the tool's input with `answers` added. Typed words are an
  answer of their own; nothing is withdrawn. The plugin's permission hook
  does not raise the same request a second time. Every standing ask is said
  again at each heartbeat (`standingAsks`), so a board that restarted
  raises it again, and said `gone` when the process that asked has ended.
- **A desk can have several prompts open, and the floor shows them one at
  a time** (task 352 A, costmo 2026-11-23, from his first session on the
  PC: "it just looked a little broken"). Claude Code asks for parallel tool
  calls and for a subagent's tools beside its parent's, and the board held
  one prompt a desk: each new one took the last one's place, and answering
  the one shown left the composer free for a message the host then
  refused. `live.pending` is an `AskMap` in `src/floor.js`: `get` is the
  oldest prompt still open, with `more` counting the rest; a host's ask is
  `add`ed behind it; an answer `shift`s the next forward (said at once,
  `showNextAsk`), a withdrawal or `gone` `remove`s that one wherever it
  stands, and `delete` still drops all of a desk's (it left, its host went
  offline). A message while any stands is taken and held by the host (F17,
  above); the bell, Nudge and a room's notices still wait, naming how many
  (`askingWhy`). A subagent's `can_use_tool` carries `agent_id` and the
  conversation's own does not (measured on 2.1.330); the host reads the
  subagent's description from its meta file (`subagentLabel` in
  `host/claude.js`) and the box says "asked by the subagent …". On that
  run, three parallel Bash calls asked one at a time, each after the last
  was answered; his session saw four within 1.7 s, which is what the queue
  is for either way. Two faults QA found on a real 2.1.330 at patch E, a
  parent and a background subagent each asking, are rules now. **On a
  desk whose own Claude Code the host runs, a hook never raises a
  prompt** (`hostAsks` in `ingestHookEvent`): a subagent's
  PermissionRequest fires there, and its prompt stood in front of the
  host's ask for the same tool, answered into nothing. And **a turn's end
  clears only the conversation's own leftover asks** (`result` in
  `host/agent.js`): a background subagent asks after its parent's turn
  has ended, and clearing it left the subagent waiting for ever on a
  prompt nobody could see. A host ask is never dropped by a prompt set in
  front of it either (`AskMap.set` puts it behind).
- **The board's own tools ask nothing in a folder the floor took** (task
  352 B, costmo 2026-11-23). Every bind (take, import, move, release)
  writes one rule, `mcp__orchestratinator`, into the folder's
  `.claude/settings.local.json` (`allowBoardTools` in `host/mcp.js`), and
  Leave removes it. Measured on 2.1.330, a -p desk on a scratch board:
  with no rule, whoami and list_tasks each raised `can_use_tool`; with
  `mcp__orchestratinator` or `mcp__orchestratinator__*`, neither did. What
  the host added is kept in `board-tools-allowed.json` beside the desk-pid
  record, so Leave takes away only that: a rule the person wrote is never
  removed, and a file the host made for it alone goes with it. A settings
  file that is not JSON is left as it is, and the desk's board tools ask.
- **Four first-session faults found only by walking the real app**
  (costmo and desktop-dev on a fresh `newop` scratch app, 2026-11-23, every
  suite green before each). Each is a rule now:
  - **A host ask keeps the needs-you mark.** The host Claude Code's own
    PreToolUse fires for the very tool it asks about, and its hook cleared
    the mark on every ask: the desk read idle, "0 need you", with Approve
    only inside its panel. A hook in CLEARS_AWAITING leaves the mark while
    the shown prompt is a host ask, and a heartbeat's re-said ask puts a
    cleared mark back (R10).
  - **A host ask has a box signature of its own** (`drawAlert` in
    `src/ui/floor.js`). Keyed on the mark alone, a box drawn with no mark
    had signature '', so it was never redrawn: an answered ask stood on the
    panel until a reload, and a new one was not drawn at all (F14). An empty
    bold kind before the dash ("— WebSearch…") on a screenshot is this.
  - **Sign in stands over an error.** The turn that finds a desk signed out
    stands as awaiting 'error' (`authentication_failed`), and any awaiting
    kind hid the box. A prompt outranks Sign in; an error does not. The
    turn and the box say `SIGNED_OUT_WORDS` (host/claude.js and src/floor.js,
    one string), never Claude Code's "Please run /login": a remedy is never
    a command, and /login cannot run on a desk the host runs.
  - **The canary's own MCP server runs on a real Node** (`probeNode` in
    `host/canary.js`). Under the desktop app `process.execPath` is
    Electron's helper with RunAsNode off, so the probe's reconnect read
    "Connection closed" and every app launch showed a 31-of-32 banner. It
    runs on `~/.orchestratinator/bin/node`, else `node` on PATH.
- **Anything else Claude Code asks is declined and said on the desk** (the
  `ask` handler in `desk.js`). A dialog it would have drawn arrives, by the
  binary, as `request_user_dialog`; that has not been measured. Declined so
  the turn is not held for ever, and said with the request so it is not
  silent.
- **Commands** (`commandPlan` in `desk.js`): `/model <name>` is the
  `set_model` control request and `/effort <level>` is
  `apply_flag_settings`, each also saved as the default for new sessions
  (below); a bare `/model` or `/effort` is refused in words. `/btw` is
  `side_question`, its answer posted as a turn `via: '/btw'`. A bare `/mcp`
  or `/mcp reconnect` is `mcp_reconnect` for the desk's own server name, and
  `/mcp reconnect <name>` for that one. Everything else, `/compact`,
  `/clear` and `/cost` included, goes as a message: a compaction comes back
  as `status: compacting` and its result, and `/clear` as
  `conversation_reset`, after which the desk follows the conversation the
  next `init` names, from its first word. A command's receipt is one line labeled `host`: what
  was typed, then what happened.
- **A model or effort change from the floor is also saved as the default
  for new sessions** (costmo, 2026-11-22, by AskUserQuestion: "Also save as
  default", keeping his 2026-11-14 ruling that the floor does what the
  terminal does). On this path Claude Code makes the change for the one
  conversation ("for this session only", settings untouched, measured on
  2.1.330), so the host writes `~/.claude/settings.json` itself
  (`saveDefaults` in `claude.js`): `model`, and
  `modelSettings.<model id>.effortLevel`, nothing else, written to a file
  beside it and renamed over it. When it cannot, the line says "for this
  conversation; not saved as your default" and why.
- **The stop sign is the `interrupt` control request, and the board's
  `reconnect` work is `mcp_reconnect`** (`Desk.reconnect`), said on the desk.
- **Who holds the desk** (`Desk.report`): `floor` while the desk's process
  runs, with `window: proc:<pid>`, the mark the board has always read as the
  floor holding it; `editor` when another process in Claude Code's roster
  is on the desk's conversation, a terminal's or an editor's; `holders`
  counts them. A conversation another process holds is never resumed beside
  it: `ensure` refuses (`held_elsewhere`, with the pid). While the desk runs
  nothing, a conversation taken up in its folder by a terminal or an editor
  is followed, so what is said there reaches the floor. "Open in Claude"
  (and an older page's `attach`) ends the desk's process and opens the
  person's terminal on `claude --resume <id>`; "Open in VS Code" ends it and
  opens the editor.
- **A process that exits on its own is said on the desk** (`agent_exited`,
  with Claude Code's last stderr lines), and the next message starts it
  again. Stopping the host ends every desk's process: its input is closed,
  then SIGTERM after 5 s (`STOP_GRACE_MS`) and SIGKILL after 10 s if it has
  not left. The conversation is on disk.
- **An upgrade from 0.14.x leaves each desk's tmux window running, and the
  new host ends it** (task 341 C1, measured 2026-11-22 on a real 0.14.5
  board and host replaced by 0.15.0, on a private tmux socket). The old
  host's windows outlive it, their `claude` holds each desk's conversation,
  and the 0.15 host read every desk as held by an editor: Open on the floor
  said "Quit it there first" about a window in a detached session nobody
  could see. So at its start, and on each watch tick while any is waiting,
  the host ends every interactive Claude Code in one of its desks' folders
  whose roster entry names a pane of the legacy session (`tmux: "orch:@N.%N"`,
  as 2.1.330 writes it; `ORCH_TMUX_SESSION` if set), or that `tmux
  list-panes` shows in that session, and says it on the desk
  (`endLegacyWindows` in `host/claude.js`, `Host.sweepLegacy`). **One
  mid-turn (`status: "busy"`) is left to finish**: on this machine the
  desktop app runs its agents in exactly such windows, so the app's update
  is started while agents work, and cutting a turn off was not acceptable.
  Until its turn ends the desk reads as the floor's (`window:
  legacy:<pid>`), not an editor's, and a message is refused
  `legacy_busy` in words. A window in any other folder, any other session,
  and a machine with no tmux are left alone. On Windows (psmux) the roster's
  `tmux` field has not been measured; the `list-panes` path is the fallback.
- **A host that dies without its stop does not leave a desk running**
  (task 340, desktop-dev's measurement on 2.1.330). A Claude Code whose
  input closes finishes the turn it is in first: 38 s more on a 41 s tool
  call, with nobody listening, and the next run then met its conversation
  held by a process it did not know (`held_elsewhere`, "close it there":
  a remedy handed to the operator for the host's own leftover). So the host
  keeps its desks' pids in `desk-pids-<host id>.json` beside its
  `host.json` (`~/.orchestratinator` for a launchd host, the app's profile
  for the app's, as the seats and uploads are) at each start and exit (one
  file per host id, so two hosts never touch each other's), and its next run ends any
  that `ps` still shows as a Claude Code on the stream-JSON path before it
  does anything else (`endLeftoverDesks` in `host/claude.js`); a pid since
  reused is left alone. A host exiting on an uncaught error ends its desks
  in `process.on('exit')`. Not on Windows, which has no `ps` to tell a
  reused pid apart: there a leftover still finishes its turn and leaves.
  The measurement of the three ways a host goes (SIGTERM, input closed,
  parent killed) is the app repo's `scripts/probe-desk-stop.mjs`
  (`term | eof | parentkill`, its real-machine-proofs skill). The sweep
  itself is held by `test:host` on a stand-in; it has not been run against
  that probe on a real Claude Code.
- **The floor wakes a desk that has work waiting and no Claude Code
  running** (task 350, costmo 2026-11-23: the coordinator was down five
  and a half hours with five tasks waiting, and nothing started it).
  `wakeDue` in `src/floor.js`, run on the board's five-second timer beside
  `reconnectDue`: a desk with unread board messages or an open or claimed
  task, no process (`window_id`) and nobody else holding it
  (`outside_pid`), that the board would message (`deliverable`), not hidden,
  archived or asking, gone for `WAKE_AFTER_MS` (60 s), is sent the bell's
  word with its work named (`wakeText`: "nudge — the floor woke you: 1
  unread message waiting for you on the board…", QA L4: the word alone left
  an agent whose brief does not define it with its mail unread) and `woken`
  counts, and the host says "woken by the
  floor: 1 unread message" on the desk. Once per piece of work (the newest
  unread id and the task ids): a desk that came up is not woken again for
  the same backlog, only for something new. A start that never came up is
  tried again after 5 min, three tries, then said once as an error turn.
  One wake a host every 15 s, so a restart does not start every desk at
  once. Measured on a real 2.1.330: a message to a desk with no process,
  woken 13 s later on a 10 s grace, on its own conversation. On the app's
  board the morning it was built, 4 hosted desks and none would wake (all
  running); after the 0.15 upgrade ends their tmux windows, any with unread
  work would.
  **Only a wake that is sent is a try** (2026-12-01, found on sim1:
  docs-site/tutorials stood in an error state reading "the floor tried 3
  times to start this desk's Claude Code … and it did not come up", with
  not one line for it in its host's log). `wakeDue` charged a try to every
  desk that was due while `askWakes` sent one a look, so after any restart
  with several desks waiting, each one behind the first lost its three
  tries unasked and was said to have given up ten minutes later.
  `askWakes` passes `max: 1`, a desk left for the next look is charged
  nothing, and it is woken 15 s on. And giving up waits `WAKE_RETRY_MS`
  after the last try, where it was said at the next look, five seconds
  on. For the next reader of an error state: **an error on a desk with no
  line in its host's log was never asked of the host.**
- **The host checks each new Claude Code version with the protocol probe**
  (task 351, costmo 2026-11-23: "Orchestratinator breaks every time
  anything comes in even with the slightest difference from before"). The
  checks are `host/canary.js` (`protocol-probe.mjs` in
  **measure-a-real-window** is a wrapper that prints them). `canaryCheck` in
  `host/index.js` runs them once per version it has not checked, in the
  background, in a kept folder beside `host.json` (so Claude Code's project
  list gains one entry, not one a run), and keeps the result in
  `claude-canary.json` there. It is said on every desk, sent as a `canary`
  event, and said again at each registration; the board puts a host whose
  probe differed, or could not run, in a banner at the top of the floor
  (`drawCanary`, **check-canary.mjs**). Desks are never held by it. A
  machine signed out is not probed; a probe whose first message does not
  come back is "could not be checked", kept, and not run again for that
  version. Measured on a real 2.1.330 host: 54 s, 32 of 32, a line on each
  desk; and by pc-developer on Windows, 56 s, 32 of 32. **The probe runs in
  `default` mode whatever the person's settings say** (`permissionMode:
  'default'` on its Agent, 0.15.1): its rows measure a permission being
  asked, and with `defaultMode: auto` in the settings nothing asks, so
  every new version would have read as Claude Code having changed
  (measured on 2.1.331: settings auto and no flag, init auto). The suites set
  `ORCH_CANARY=off` for every host they start, and `ORCH_TMUX` to a tmux
  that does not exist (a mutant of the legacy sweep once ended the
  operator's own agents' windows through the real one).
- **On Windows**, an npm install's `claude.cmd` is run through `cmd.exe /d
  /s /c` with each argument quoted (`spawnPlan`, `winQuote` in
  `host/agent.js`; task 348 F7), and a desk is stopped with `taskkill /T
  /F` so its tool's tree goes with it (`Agent.kill`, F5). One process
  escapes: one Git Bash's `exec` has already detached from Claude Code's
  tree (pc-developer, measured; a Job object would reach it, not built).
  The supervisor (`host/supervise.mjs`) holds a one-per-user lock (a named
  pipe) and stops the host when the process that started it is gone, which
  is what Task Scheduler's End does to it (F3). **Every console program
  the host starts carries `windowsHide: true`** (0.15.2): under the
  desktop app the host is a utility process with no console, so a child
  without it opens a console window of its own, and `claude auth status`
  runs at every heartbeat. The Docker install's host runs under
  `conhost --headless` and never showed it. The exceptions are `wt.exe`
  (Open in Claude) and Code.exe (Open in VS Code, 0.18.6), which are meant
  to be seen: on a GUI program the flag is SW_HIDE, and Code.exe's window
  came up invisible with nothing on the taskbar. A new spawn in `host/`
  takes the flag unless it opens a window for the person; it does nothing
  off Windows, so only the PC can prove it.
- **Any `.ps1` the host runs goes to powershell as text, never as a
  path** (0.18.6, patch C): in the packaged app it is inside app.asar,
  which powershell.exe cannot open. `-EncodedCommand` with
  `$ProgressPreference='SilentlyContinue'` (`frontArgv`). dialog-win.ps1 is
  still run by path because under the app the folder dialog's backend is
  `parent`, and install.ps1 is the Docker install's. Quick proof that a
  packaged host reads inside app.asar: its startup line `build <v> … ·
  protocol <n>` (update.js reads host/package.json there).
- **Claude Code's own records are never somebody's words**: a `<synthetic>`
  assistant record is a `context` line labeled `synthetic` ("No response
  requested."), "[Request interrupted by user…]" is a `context` line
  labeled `interrupted`, and a command output that is only the plugin's
  hook command echoed back is not shown (`readTranscript`). A turn the
  host's stop cut off is said on the desk, and the stop reads every
  transcript once more before its last flush, so a reply written just
  before it still reaches the floor.
- **The relay still tails the transcript** (`Desk.watch`, `readTranscript`,
  each subagent's file), on its own loop, so the floor shows what was said
  whoever said it. The desk's own process is in the roster while it runs
  (`kind: interactive`, `entrypoint: sdk-cli`).
- **No trust question and no MCP approval are asked on this path**, in a
  folder never trusted or with a project `.mcp.json`. Choosing the folder
  on the floor (Take a desk) is the consent. The first interactive Claude
  Code a person opens in such a folder asks the trust question once.
- **The protocol is 2** (`"protocol"` in both `package.json` files): the
  `ask` event is new, and answers reach the host as data, which a
  protocol-1 host would read wrongly (`protocolRefusal`).

**Two scripts prove it on a real Claude Code**, in
**measure-a-real-window**: `protocol-probe.mjs` (does Claude Code still
speak what `host/agent.js` reads; scratch folder, haiku, the operator's
settings.json hashed before and after) and `floor-e2e.mjs` (the floor's
routes end to end on a scratch board and a dev host). Run both after a
Claude Code update that changes anything on this path.

The skills written for the window layer open with what changed:
**measure-a-real-window** starts with the process layer's tools (the two
scripts above, a one-liner for a record order, signed out without signing
anyone out), **diagnose-handoff** with reading a desk's process, and
**watch-the-window** says what it no longer covers. Below those openings
they still describe tmux, which holds for an interactive Claude Code only.
Other skills mention tmux in passing (verify-ui-change, capture-a-burst,
measure-the-desktop, recover-a-lost-record).

## The service round: buildings, a relayed request, guests (M1 2026-11-24, M2 2026-11-25)

costmo's brief that day: a paid service, for the **desktop app only** (the
Docker app never connects to it), for agents on several computers in one
building, and for operating your own board from a phone or
app.orchestratinator.com. The plan, his eight decisions, the lanes and the
milestones are the board contract `service.plan` (copy:
[`docs/service/plan.md`](docs/service/plan.md)). The service is its own
repo (`../orchestratinator-service`, Go, orchestratinator-service-developer),
and the app's tunnel and hop are desktop-dev's. **coordinator is the one
voice to costmo for the round**, and his decisions go to him by
AskUserQuestion. Each milestone ends in a demo and a break for him, and
nothing from the next one starts before his go.

This repo's half of M1:
- **Buildings** (`src/db.js`, `buildings`, `channel_flags.building_id`).
  A bucket of floors and no more: a floor keeps its one name per board,
  and nothing an agent does reads its building. Every board has one
  default ("Main"), and a floor with no building of its own, or one
  naming a building that isn't here, is in it. So every board from before
  is unchanged. The page shows one building at a time: the header's
  building button once there are two (a chip each until 2026-12-02, "The
  header round"), `?building=` in the address, and Settings ▸ Buildings.
  The scope is in `onBoard`/`putAway`, so every list on both views follows
  it.
- **A relayed request** (`src/relay.js`, contract `board.relay`, copy
  [`docs/service/board-relay.md`](docs/service/board-relay.md)).
  - The app's hop signs who a request is from (HMAC over a base64url
    payload, keyed by `ORCH_RELAY_SECRET` as a string), and the board checks
    it ahead of every route.
  - A board with no secret refuses any relay header. It is never served as
    local, which is why a forged header is refused rather than ignored.
  - The CSRF lock compares the signed `origin`, since `Host` is the hop's.
  - Audit rows name `<name> (remote)`.
  - Five routes that open something on the board machine's own screen are
    `409 relay_local_only`. The page leaves them out for a remote viewer
    (`viewer` on both payloads).
- **M2, a guest in an owner's building** (board.relay v4 to v6,
  2026-11-25; costmo's decisions 12 to 15 in `service.plan`).
  - **The guest role.** A relayed request may be role `guest`, carrying the
    building ids its Key Card opens. It reaches those buildings' floors only
    (`relay_guest_scope`), none of the board's administration, and no server
    details.
  - **Hosts and desks have operators.** A host registered through the relay
    as a guest is that guest's (`hosts.operator`, its id `<op>~…`), and so
    are its desks; the board remembers a guest's desk beyond its host row
    (`desk_operators`).
  - **Only a desk's own operator acts on it.** Answering its prompts,
    stopping it, its model, opening, moving or reading its conversation, and
    any slash command, are `desk_not_yours` to anyone else. "Reading" here
    is `/api/floor/read`, a whole earlier conversation off its host's disk.
    The live tail the floor shows (`/api/floor/turns`, the stream) is **not**
    refused: each side sees the other's agents at work and their replies, by
    design (test:service, "its own building's floor: read"). In public words:
    guests see the conversations on shared floors, and nobody drives
    another person's agents. Saying "guests can't read conversations" was
    a misreading that reached the landing page's draft once (2026-11-28). Work for a host
    is `host_not_yours` to anyone else, the owner included, so nobody starts
    or drives another computer's Claude Code.
    **All communication works both ways** (costmo, 2026-12-02: "All
    communication should work both ways", and his confirmed list). What
    only an agent's own person does: answer its prompts and questions;
    start its Claude Code (open, resume, a second session); stop it, and
    slash commands; its Autopilot, name, avatar, hide and move; read its
    earlier conversations whole. A message or a nudge from anyone on the
    floor may still wake a stopped agent (costmo, 2026-12-03, by dialog:
    "Guest's message wakes it (as today)"; measured on a real Claude Code,
    the nudge's `started: true`). Everything else is anyone's on the floor:
    messages, room messages, files, and the nudge with Needs you and Nudge
    all (0.17.4, "The header round"; the nudge was refused before).
    Marking another operator's agent's mail read is the owner's, as on the
    desktop, never a guest's.
  - **A guest speaks only as its own connection, and a name is read once,
    as the route files it** (0.16.2, PR #67, findings 1–3 and N1–N3, four
    patches). Every way a guest names a desk is held to the desk its
    connection names, and the connection's names were checked by scope():
    a tool's `channel`/`agent` arguments (`resolve()` in `src/tools.js`,
    `context.guest` from `server.js`), a hook's body on `/api/ingest`, and
    a guest host's register and events (`hostMayHold`: a name no host runs
    is still another operator's when `desk_operators` or `agentOnFloor`
    says so). Each check compares the value the route will file:
    `nameOf` in `src/relay.js` is floor.js's `str()` exactly (trimmed,
    empty is absent; a row pins the two), and `server.js` binds the MCP
    context with it, because Node strips only ASCII space and tab from a
    header and leaves an NBSP. Four of the six faults were the same shape,
    a check reading a raw name while the route trimmed it: `" odev"`
    passed as nobody's and landed on odev. **So a new route or check that
    takes a channel, agent or host id reads it through `nameOf`/`str()`,
    and a guest check compares what the route files, never the raw
    field.** The rows are test:service's "A guest speaks only as its own
    connection, by every route"; the mutants
    `mutants-0-16-2.suite.json`.
  - **Talk runs both ways and names its sender.** The agent reads
    `From <name>:`, and the page draws the name (`from` on a turn).
  - **A revoke or an unshare drops the guest's desks at once.**
    `POST /api/relay/access`, owner-signed, sent by the app's hop when the
    service says so.
  - **A room's note names both operators** when both are in it.
  - **Bringing an existing agent in is the release path** (Take a desk on a
    folder bound to the guest's own board). A second session for such a
    folder is not built: the board refuses a seat for an `other_board`
    folder.
- **M3, an agent sends another a file** (contract board.files; costmo's
  decision 21; [`docs/service/board-files.md`](docs/service/board-files.md)).
  - The `send_file` board tool takes no channel or agent: the sender is
    always the connection's own desk.
  - The sender's own host reads the file (`host/uploads.js` sendFile) and
    streams it to `POST /api/host/file`, which takes bytes only from the
    host the board asked, for the transfer it made. It reads only a file
    whose real path is inside the desk's folder or the uploads folder (PR
    #66 I4, after 0.16.0): the desk's board tools run unasked, so this is
    the host's own check, not Claude Code's Read permission.
  - The board then sends it to the receiver as an attachment, "From
    <sender>:", listed as "Attached by <sender>:".
  - A host says it can do this with `files: true` at registration.
- **M3's finish** (2026-11-27, decisions 32–34): sharing is one toggle plus
  Invite user for the owner, and one pasted code plus Join for the invitee,
  over the service's relay alone. costmo walked it on two computers.
  **walk-the-service** is the walk, hidden and with real email. What
  carries into the next rounds (the soft launch with paid features hidden,
  QA, then subscription testing) is the last section of `docs/service/plan.md`.
- Tested by `npm run test:service` (both halves), the page checks
  **check-buildings.mjs**, **check-relayed.mjs** (the page served through
  `relay-hop.mjs`, a stand-in for the app's hop, from
  `http://<b>.localhost`) and **check-guest.mjs** (two such hops, an owner
  and a guest), and the mutant lists `mutants-service-m1.*` and
  `mutants-service-m2.*`. The second guards that survive by design say so
  in their comments.

## The UI/UX round (costmo, 2026-11-27 and 28)

Settings became three tabs in the desktop app, and this repo drew its
half. What each piece is, and why it is that way, is on the code; the
decisions are in `docs/service/plan.md` ("The UI/UX round", decisions 35
and 36).
- **`?settings=1&section=general|buildings`** (contract
  `dashboard.settings`). The app's General tab shows every section but
  Buildings, and its Sharing tab shows Buildings alone (nothing for a
  guest). With no section, it is the whole page, as before.
- **Buildings** are a row each:
  - a checkmark for the default, which moves it (`POST
    /api/admin/building/default`). Floors in the old default are written
    into it first, so only floors made later land in the new one;
  - the name is text until ✎, saved on Return and put back on Escape
    (which is kept from the dialog);
  - a trash can for an empty building that isn't the default;
  - ⊕ opens a row being named;
  - the section folds (`orch.buildingsFolded`, kept in this browser).
- **The boards this operator was invited into** were a row of pills under
  the header until 2026-12-02 and are the header's boards icon and its
  popout since ("The header round"; contract
  `orchestratinator.guest_boards` v3 on the orchestratinator-desktop
  channel). What follows holds for the popout's rows; renaming moved to
  the app's Sharing rows.
  - The app knows the cards and calls `window.orchBoards.set(list)`. The
    page hands every act back by `window.open` of its own address
    (`?guest_board=<id>[&label=]`), because board pages have no preload.
  - A state is an outline and a glyph (✓ ! –), never a colour alone.
  - In a guest board's own window, its pill is `here`: a label, with
    nothing to open or rename. The window's title becomes "<floor> ·
    <label>" (`windowTitle`'s `board`). The page owns the title, and the
    app only copies it.
  - A browser never sees the row.
- Tested by test:service ("the boards this operator was invited into",
  the set-default rows), test:floor (`windowTitle`), and
  **check-buildings.mjs**, which drives Buildings, the section views and
  the row. On the real apps: **walk-the-service** (`guest-row.mjs`,
  `buildings.mjs`, `tabs-about.mjs`).
- **A built app (Mac or Windows) defaults to api.orchestratinator.com,
  which does not resolve until the service launches**, so it reads "The
  service didn't answer" at once. A session build has the dev service
  baked in (`ORCH_BUILD_SERVICE`, the desktop repo's). How to make one is
  in **catch-up-the-desktop-app**, "Session builds". Nothing of the
  service, its builds, or where we test is published until costmo gives
  the go (2026-11-28).

## The mobile app (0.17.0, costmo 2026-11-29)

A phone and tablet app (its own repo, orchestratinator-mobile-dev's) that
remote-controls an operator's own boards through the service. The board
stays on the computer; the phone carries no agents and no MCP. The plan
is contract `mobile.plan`; this repo's half is contract **`board.mobile`**,
the routes, fields and codes a phone relies on.
- **A shipped phone cannot be told to upgrade, so `board.mobile` only
  grows.** A field, route or code it lists is never renamed or removed in
  place; new ones go beside. `MOBILE_API` in `src/floor.js` (served on
  `/health` and `/api/floor` as `mobile_api`) moves only when a promise in
  that contract changes meaning or goes, and a phone that reads a higher
  number says "update the app". A board without it (0.16.3 and older) reads
  as too old. So before changing anything in `/api/floor`'s desk shape,
  `/api/floor/turns`, the stream's events, chat, permission, answer,
  interrupt, open, folders, browse, desk, take or leave, read `board.mobile`.
- **A phone is the board's own page opened remotely**: the service turns
  its device Key into a relayed request signed as role owner (`via=page`),
  so nothing on the board tells a phone from a page, and nothing needs to.
- Built for it: `/api/floor/turns?before=` (paging back), `mobile_api`,
  and the re-take fix (a desk taken, left before anyone spoke in it and
  taken again resumed a conversation never written; `bind()` now goes
  through `resumeId()`). The scratch board a phone is developed against is
  **mobile-scratch-board** (real server and host, the suites' stand-in
  Claude Code, a hop signing as the relayed owner), and its `check.sh`
  drives every route the contract lists and fails on a promise broken.
- **Meeting rooms for a phone** (task 376, costmo 2026-11-30: the phone
  cannot launch without them, "the best place to get work done in the
  system"). Contract **`board.mobile.meetings`**; the model in words is
  board.mobile's "meetings". What a phone has that a room window does not
  need, each additive:
  - **`capabilities: ['meetings']`** on `/health` and `/api/floor`
    (`MOBILE_CAPABILITIES`). `mobile_api` stays 1: a number moved would lock
    every shipped phone out of every updated board.
  - **`/api/floor` says who is in which meeting**: `meeting` on each desk
    and each `queue[]` entry, and `members`, `asking`, `working`, `since`
    and `preview` on each `meetings[]` entry (`meetingSummary`). The page
    reads none of them: its room windows say it.
  - **`POST /api/floor/meeting/send`** is one chat to each chosen desk
    through `chatTo`, the chat route's own body, so a room message is
    refused desk by desk for exactly a desk message's reasons. Recipients
    are the `to` field; the board parses no `@name`. Who each message went
    to is kept (`meeting_sends`), where before only the sending window knew.
  - **`GET /api/floor/meeting/turns`** merges the present desks' turns at
    read time, each after the turn its desk joined after, and marks a room
    message's copies with `send` (`meetingFold`). Nothing is stored twice,
    so a desk taken out of a meeting takes its turns out of that list.
  - **A phone's meeting stands** (`hold: true` on create sets `standing`,
    `src/db.js`). A phone has no window to touch every 30 s, and his ruling
    is that a meeting stays until it is ended. **A phone never calls
    `/meeting/touch`, `/meeting/open` or `/meeting/hold`**: they are a room
    window's.
  - **A meeting made on a phone never opens a room window on the computer
    by itself** (task 377; costmo, 2026-11-30, by dialog, "(b)", over
    leaving it to the 2026-11-20 rule that the app's floor reopens a held
    meeting's room). The two things he was shown about the other choice:
    windows appearing on a computer he has walked away from, and closing
    one ending a meeting he is still driving from the phone. So:
    - A standing meeting is never `held` and never in `meetings_held`,
      which are what the app's floor opens unasked (`heldPlan`). With no
      window on it, it reads `held: false, held_other: true` to every side,
      the page's existing word for "boxed, no window, opens on a click"
      (0.16.3's other side of a shared floor). No page code was needed for
      that half.
    - **A window opened on it by a click is the desktop looking in.** Its
      close does not end the meeting (`/meeting/end` without `final`
      holds it again), and neither does a window that crashed (`standing`
      is live in every read of "live"). That is the 0.16.3 rule, "closing
      one side's window is that side leaving", with the phone as the side
      that never has a window to count. End meeting, on the phone, in the
      room or on the box, ends it. The developer's reading of his second
      point, open to his reversal.
    - `takeGone` does not hold such a desk out for `LEFT_HERE_MS` when its
      window closes: that wait is for an End an older poll missed, and
      there is no End. Without it the box left the floor for about two
      seconds and came back (seen in check-meeting-phone's samples).
    - `standing` and `shown` (a room window is open on it somewhere) are on
      each `meetings[]` entry for the phone, so it reads neither `held`
      flag.
    - **check-meeting-phone.mjs** in **verify-ui-change** is the page, on
      the app's user agent with popups allowed, with
      `mutants-meeting-phone.page.json`; the board's rows are in
      `test:floor` ("a meeting made with hold: true stands").
  - **A phone puts an agent in a second meeting by asking for a second
    session** (task 385; costmo, 2026-11-30, by dialog: "Build it this
    round"). `second: true` on a create or an add: a desk named that is
    already in another open meeting gets a second session made for this
    one (`withSeconds`, through `makeSecond`, the twin route's own body),
    and the session joins in its place; the answer's `second` says which
    and whose. Without it a phone still gets `in_meeting`, and a local
    caller is as it was. Three things behind it:
    - **The board settles what a room window would have watched**
      (`settleSeconds`, run ahead of `sweepTwins`). A window that asks for
      a session watches it arrive and takes one that never starts out of
      its room in its own words; a phone watches nothing. So a session the
      board made (`desk_twins.by_board`) that its host refuses, or has not
      seated in `TWIN_UNSEATED_S`, is taken out of its meeting with a note
      (`meeting_notes`, `notes` on `/meeting/turns`,
      `second_not_started`). One a window asked for is left to the window:
      settled by both, the window's own words and the record's would say
      it twice.
    - **The host's refusal names no session.** It is an error turn on the
      desk the session was made beside, beginning "no new desk on" (`sit()`:
      the new desk has no row to say it on). It is read as the unseated
      session's made before it, and each refusal once (`refusalsRead`):
      the first cut read one refusal as the next session's too (red in
      `test:floor`'s rows when written).
    - **Only an agent's own operator asks for one** (`desk_not_yours`): it
      starts a Claude Code on that operator's computer.
    - **A room message to a session that is still starting is held, not
      refused** (task 387, the same day). The copy would have been
      `not_hosted` and lost while the phone drew "on its way". The send
      answers `ok: true, held: 'starting'` for that desk, the copy waits in
      `meeting_held` with who sent it, and `deliverHeld` hands it to
      `chatTo` once the session is seated, after the room's notice, so it
      is told where it is first. Its send's result then carries `sent_at`,
      which `meetingFold` counts the copy's window from. One that never
      starts turns its held results into `second_not_started`.
      `/meeting/turns` runs the sweep, because a phone looking at a room
      polls little else.
    - **`meeting_seconds` in `capabilities`** says a board takes
      `second: true`, so a phone knows before it offers the tick box.
    - **A desktop room window open on the meeting follows all of it**
      (**check-meeting-second.mjs**, on seed-sessions' host, with
      `mutants-meeting-second.page.json`). The window takes a second
      session a phone added in as a participant and does not write it out
      of the record while it starts; one that never starts leaves the
      window when the board takes it out. Two things its first run showed,
      both fixed in `meetingFollowOut`: the window said a phone's change
      was made "in another meeting-room window" (it says "from another
      window or a phone" now, for an add and a remove alike), and a second
      session that never started was "ops-2 was taken out", by an id
      nobody had seen and with no reason. It reads the board's note and
      says "A second session of Ops did not start, so it is not in this
      room: …".
    Each member of `meetings[]` carries `of`, `n` and `starting`.
    **Measured on a real Claude Code** by mobile-dev: three unbroken walks
    from an iPhone simulator on a real scratch desktop app (core 219c268,
    2026-11-30 and 12-01), a second meeting taking an agent already in
    one. It matched the contract. **Not measured on a real app**: a
    message sent while the session is still starting and its held copy
    arriving, and a session that never starts. On the real app the session
    had started before the phone's room was open (20 s or more after the
    create), so the phone never saw `starting: true`. Both are held on the
    scratch board and in `test:floor`, with a stand-in for Claude Code.
  - `check.sh` holds all of it (95 rows then; 160 since the Needs you round), with the mutants in
    `mutants-mobile-meetings.contract.json` beside it.
- **A code is the promise; the sentence is the board's own page's words**
  (task 381, contract `board.mobile.errors`). The phone's design took
  board, floor and desk off its screens (computers, teams, agents), and
  the board's sentences still say "A meeting room is one floor's desks".
  The board does not word them for a phone: nothing tells it a phone from
  its own page opened remotely, and the page does draw floors and desks.
  So a phone words each code it knows in its own nouns and shows the
  board's sentence only for a code it has never heard of. What the board
  owes for that: **a code whose sentence names something carries it as a
  field** (`agents` on `in_meeting`, `not_in_meeting` and `not_on_floor`;
  `path` and `host` on `desk_taken`; `question` on `unanswered`). A new
  code a phone can meet goes into that contract with its fields.
- **What a phone draws after an app restart, and what an errored desk
  carries** (costmo's walk, 2026-12-01; read off the scratch app's board).
  - Every desk is `stopped` after its app restarts: `hosted.live` true and
    `hosted.window_open` false, because a host starts none of its desks.
    That is the normal state, not a fault, and the rule stays. The phone
    drew it as a grey figure with no hair, the same as `offline`, and he
    read it as avatars lost. His ruling: an end user does not know what a
    "stopped agent" is, and the agent stays recognizable (dimmed, not
    greyed). The drawing and the word are the phone's; the board already
    tells the two apart and owes nothing.
  - **What is fixed by a normal interaction is not an error, on any
    interface** (costmo, 2026-12-01, in the room: "for all interfaces, the
    errors that have a 'the next message starts it again' solution, we
    shouldn't be displaying persistent error states. Anything that is
    'fixed' by a normal user interaction isn't actually an error from the
    operator's perspective"; and of the lines on his board, "a bunch of
    'the desk's Claude Code ended (code 143)…' which is totally irrelevant
    and nothing is broken"). The board applies it, so no app keeps a table
    (`applyHostEvent`'s `error` case; contract `board.mobile.errors` v4):
    - **A Claude Code that ended by itself** (`agent_exited`) raises no
      state: no `awaiting_kind`, no queue entry, no needs-you mark. The desk
      reads as not running, and its conversation gets one quiet `host`
      context line with the code. **One ended on purpose says nothing**
      (`ENDED_ON_PURPOSE`: SIGTERM, or 143; the host does not send it, and
      the board drops it from a host that still does). At startup the
      board clears what was filed before (`src/db.js`, beside the
      `awaiting_code` column). Not held by a suite: the host's own SIGTERM
      branch, because the stand-in exits 0 on SIGTERM; a real `claude -p`
      exits 143 (desktop-dev's three desks on sim1).
    - **An error about one request leaves no state** (`PASSING_ERRORS`:
      a message not delivered, a refused take, a busy `/model`, …). It is
      an error turn, marked `passing: true`, which is still what hands a
      lost message back to the box.
    - **What stands**: `agent_missing`, `held_elsewhere`, an answer that
      failed twice, Claude Code's own errors (`api_error`; his ruling for
      the phone by dialog: shown as Needs you, never "Error"),
      `signed_out`, and any code nobody has heard of. A new host error
      code is put in `PASSING_ERRORS` or left to stand on purpose.
  - **An errored desk carries a code beside its sentence** (task 414,
    2026-12-01; contract `board.mobile.errors`, "an errored agent"). His
    walk showed the phone's error card quoting "the desk's Claude Code
    ended (code 143)…", the board's nouns, because the host's code was
    dropped in `applyHostEvent`. Now `session.awaiting_code` (read only
    while `awaiting_kind` is `error`), `code` on the queue entry, and
    `code` on an `error` turn (`turns.code`) carry it: the host's own
    (`agent_exited`, `agent_missing`, `not_delivered`, `held_elsewhere`,
    …), or the board's for an error Claude Code wrote, `api_error` or
    `signed_out` (`errorCodeOf`). Claude Code's own short code is not
    promised: a usage limit's has not been measured on a real one, so
    every such error is `api_error` with Claude Code's words. `stop.code:
    no_window` is the stop button's refusal, not a reason.
  - **A turn that starts ends the error before it** (`clearDeskError`, on
    the host's `state: working`). Only the plugin's UserPromptSubmit did
    that, so a desk whose hook did not run read "error" for ever after its
    next reply (the scratch board's stand-in has no plugin, which is how
    it was seen). Not on a relayed turn: the message that ended a process
    was filed after the error that said so. Rows in `test:floor` ("task
    414"), `mutants-error-code.suite.json`, and check.sh's "an errored
    agent", which ends the stand-in with `DIE`.
- **Nudges for a phone** (task 416, costmo 2026-12-01: "There is no place
  on either tablet or phone that I can A) see that an agent needs a nudge,
  B) nudge an agent, or C) nudge all agents that need a nudge (on a floor
  or in a room)"). Contract `board.mobile`, "nudges"; capability `nudges`.
  - **Who needs one is said by the board, once** (`markNudges` in
    `src/floor.js`, run in `floorFor`, which is `/api/floor`'s body).
    `desk.nudge.waiting` (unread plus unclaimed tasks), `due`, `nudged_at`;
    `channel.nudges`; `meetings[].nudges`. The page still derives its own
    three ways (`nudgeWaiting`, `deskNudgeable`, the room's Nudge); a phone
    cannot be told to upgrade, so it reads these and derives nothing.
  - **One route, `POST /api/floor/nudge`**: `{channel, agent}` is the
    bell, due or not; `{channel}` and `{id}` nudge the due agents of a
    floor or a meeting, resolved against the payload the viewer reads, so
    the icon's count and the tap agree. Each is `chatTo` with the bell's
    word; a meeting's is recorded as a room message. `started` on a result
    is an agent that had no process and is being started.
  - **A just-nudged agent is not due for `NUDGE_QUIET_MS` (2 min)**, or
    until it reads its mail (`live.nudged`, set in `chatTo` for the word
    from any door). The developer's number, at site-designer's ask (the
    phone was going to hold the mark for 30 s itself); in the board's
    memory, so a restart forgets it and the agent is due again.
  - **A floor's count leaves out agents in a meeting**, and nudge all on
    the floor leaves them to the meeting: the phone's design (a meeting is
    where its agents are). The desktop's floor tab counts them too, his
    ruling for a tab; these are different surfaces, on purpose.
  - **(Until 2026-12-02; nudges run both ways since, "The header round".) Another operator's agent is never due, and its bell is
    `desk_not_yours`**: a nudge sends an agent to its own mail.
  - **A nudge's turn is marked** (`fromOf`: `nudge: 'operator'` for the
    bell's word, `'floor'` for the board's own wake, `WAKE_PREFIX`).
    site-designer, on the phone's first shots: the wake sentence stood
    under "You → Ingest" in the desktop's nouns. The phone draws one quiet
    line from the mark and never the text.
  - **A due mark that comes back seconds after a nudge-all is new mail**
    (mobile-dev's reading on sim1, read off the board: the agent polled,
    replied, and its roommates answered it). Real agents in a meeting
    answer each other. Not held quiet through that: his call if it reads
    as noisy.
  - Rows: `test:floor` ("Nudges for a phone"), `test:service`,
    check.sh's "nudges" (it gives agents mail over MCP, `mcp.mjs`), and
    `mutants-nudges.suite.json`. **A row in check.sh's later sections
    reads who is where from the board, not from the seed**: by then
    earlier rows have answered the prompts and moved the meeting's
    members (three reds on the first run, all the fixture's).
- **Needs you for a phone** (task 426, costmo 2026-12-01, the round after
  Teams: "Nudges are 'needs you' items. Pending nudges need to be included
  on the Needs you list"). Contract `board.mobile` v10, "needs you";
  capabilities `needs` and `needs_read`.
  - **One list, made by the board** (`markNeeds` in `src/floor.js`, run
    after `markNudges` in `floorFor`): `needs[]` on `/api/floor`, typed
    `nudge | permission | question | error`, oldest first, each with the
    row's words (`text`, one line, 300 characters). The phone had `queue[]`
    and `desk.nudge` and would have joined and typed them itself. `queue[]`
    is unchanged, and the page reads none of this.
  - **A nudge row speaks for the oldest thing waiting**, a message or an
    unclaimed task (`oldestWaiting`, `store.oldestUnread` /
    `oldestAssigned`: one row an agent, since `/api/floor` is every
    window's poll). A just-nudged agent keeps its row, `due: false`, so the
    bell's tap is seen. An agent the board would not nudge has none.
  - **A key names the thing, not the row**: a nudge's carries the newest
    unread id and the newest task id, so new mail is a new key. Both
    routes resolve keys against the viewer's own `needs[]` (`needsNamed`),
    which is what keeps another operator's rows and a guest's other
    buildings out with no check of their own.
  - **Mark as read changes the board, not a view** (his two answers by
    dialog: "Clear the agent's mail", the desktop's Mark read, over a
    "seen" mark; and for an error row "Yes, dismiss it"). `POST
    /api/floor/needs/read` with `{keys}`, `{channel}` (a floor's nudge rows
    outside a meeting) or `{id}` (a meeting's). A nudge row's mail is
    marked read up to the row's own `up_to`, so mail that arrived after the
    draw answers `gone` and stays unread; an open task still waits. An
    error row is `clearDeskError`. A prompt is `not_readable`: it waits on
    an answer. An audit row an agent. Do not re-propose "seen".
  - **`{keys}` on `/api/floor/nudge`** nudges the nudge rows named, for a
    group that is neither a floor nor a meeting (the phone's Types view).
  - **An error row's words are Claude Code's own, without its short code**
    (`errorWords`; site-designer on sim1: "overloaded_error: " stood in
    front of them). The desk's own line keeps "<code>: <words>" (issue #15).
  - **An agent stands as an error only through the StopFailure hook.** The
    transcript's `isApiErrorMessage` record files the error turn and sets
    no state, so on sim1 a record appended by hand made a turn and no row
    (the first recipe given to desktop-dev, and wrong; the hook's body
    posted to `/api/ingest` made the row). **Owed, not measured**: whether a
    host-run `-p` desk with the plugin fires StopFailure on a real API
    error. If it does not, a real usage limit shows in the conversation and
    not on Needs you, and the relayed error turn would have to raise the
    state itself.
  - How each row type is put on a scratch or real board is in
    **mobile-scratch-board**, "Needs you: one of every row type".
  - Rows: `test:floor` ("Needs you for a phone", and the error row beside
    task 414's), `test:service` (a guest naming the owner's row), check.sh's
    "needs you" (160 rows in all), `mutants-needs.suite.json` (12 of 12
    caught beside a green control; the two about a prompt survived until
    the suite had a prompt row of its own, since the phone check's rows are
    not in `npm test`). Grouping,
    hues and the grouping preference are the phone's alone.
- **The composer's tools for a phone** (costmo's second list on the Teams
  walk, 2026-12-01: attach files, model and effort, Sessions, stop, saved
  prompts; contract `board.mobile` v9). Almost all of it was already the
  page's routes, and worked through the relay unchanged; it was unwritten,
  not unbuilt. What was added, each behind a capability:
  - **`attachments`**: a message's files are marked on its turn (`fromOf`
    through `attachedOf`: `words` and `attached: [{name, path}]`), so a
    phone parses no path; and `/meeting/send` takes `files`, since a room
    window sends its files one desk at a time through the chat route and a
    phone has the one route. A copy with files is folded by its `words`
    (`meetingFold`). A second session still starting is refused its copy
    (`second_starting`): a held copy keeps words alone.
  - **`models`**: `/api/floor` carries `models` and `efforts`
    (`MODEL_CHOICES`, `EFFORT_LEVELS`). The page keeps its own
    `MODEL_CHOICES`; `test:floor` holds the two to one list, so a model
    added to one and not the other is red.
  - **Saved prompts were always the board's** (`saved_prompts`,
    `/api/prompts`), never a browser's, so "share them with the system"
    needed nothing built: the phone reads the desktop's library.
  - The service's relay cuts an upload at 128 MiB and at 10 minutes a
    request (service-dev, msg 5841): a slow uplink fails on time, not size.
  - Rows: `test:floor`, and check.sh's "attachments, model and effort,
    sessions, saved prompts" (144 rows in all).
- **Before a field is called missing, the payload is read** (2026-12-02,
  the question-form restyle). The phone's agent asked for a description
  under each choice, reading the contract as having none. The board had
  sent `options[].detail` since issue #7 (`formFromInput`; `test:floor`,
  "each choice keeps its description"); it was unwritten, as the composer's
  tools were. It is in `board.mobile` now ("question form: a choice's
  description"). So "can the board add X for the phone" starts with the
  builder in `src/floor.js` and a `curl` of `/api/floor`, then the contract
  file. The scratch board's stand-in form carries no descriptions; a real
  Claude Code gives one on nearly every choice.
- **The board's contracts are files, published from the file**
  ([`scripts/contract.mjs`](scripts/contract.mjs),
  [`docs/contracts/`](docs/contracts/); 2026-11-30). `save <key>` writes a
  contract's value to `docs/contracts/<key>.json`, `set <key>` publishes
  the file, `diff <key>` says whether they agree. It speaks to the board
  as this folder's own desk, with the folder's binding. Two reasons, both
  from one day: `board.mobile.meetings` is 10 KB and went through six
  versions, each retyped whole through the set_contract tool to change a
  paragraph; and the board is not the repo (it was restored from an older
  backup once, and every contract was written again from memory). So a
  revision is an edit to the file and one command, and `save` after it.
  **This repo is public**: `--all` saves `board.*` only, because the
  channel also carries the service's, the phone's and membership's
  contracts, which name where we test and are theirs. The hand-kept
  copies in `docs/service/` (board-relay.md, board-files.md) are older
  prose; the JSON is what was set. The board counts a contract's versions
  itself, so its number can run ahead of a "contract vN" written in the
  file's own `changes` (board.mobile was board v13 for the file's "contract
  v12" in 0.17.3): name the board's number to another agent, and say both
  when they differ.
- **0.17.0 was to be a number, not a release, and then shipped** ("The
  0.17.0 release", below, with phones hidden; shown since 0.17.1, by his
  ruling that the apps behave as though the mobile app is live). His words at the time: the public release is
  likely 0.18.x, after semi-live 0.17.x rounds in which desktop and Docker
  releases may carry mobile features hidden or inert). This repo's half is
  additive and needs no switch; the desktop's Phones and tablets pane has
  its own. Real devices are tested against development code through the
  ngrok dev service, never held for production.

## Auto-nudge: the board keeps agents working (issue #71, 2026-12-02)

costmo's brief: "keep your agents working … reduce the number of times the
operator needs to nudge or get involved", on Docker, desktop and mobile,
switched for one agent, a team (whole or select) or a meeting (all or
select). **It is not an agent loop and is never called one in anything an
operator reads**: the control is "Autopilot" everywhere it is named
(costmo, 2026-12-02, by dialog, over the brief's first word "Auto-nudge",
which stays only in a conversation's "Auto-nudged <name>" line and the
words agents receive), its description his own: "Keeps your work moving
forward by nudging agents when something is waiting for them." The public
line is "Keep your agents working". `autopilot` is the code name. Contract **`board.autopilot`**
(`docs/contracts/board.autopilot.json`).

- **The board sends the nudge, not Claude Code's `/loop`** (his ruling of
  2026-11-30, measured in the issue: an agent-run tick is a whole turn that
  re-reads the desk's context with nothing waiting, dies with the process,
  and stops only if the agent obeys). `autopilotDue` in `src/floor.js` is
  the rule, pure; `askAutopilot` runs it on the five-second timer beside
  `askWakes`, over `buildFloor`'s own desks, so "idle", "asking" and
  "nudgeable" are derived once. Nothing is built while no agent's is on.
- **State is a row an agent** (`desk_autopilot` in `src/db.js`), with its
  counters, because the app restarts its board at every launch. Not in
  backups. A seat that ends takes it (`unseat`); a desk hidden or a floor
  archived turns it off at the next look, audited.
- **The interval is a per-agent menu** (his pick by dialog, over one fixed
  number: 1, 5, 15, 30 min, 1 hour, 5 by default), and it is a floor
  between two nudges to one agent, a bell rung by hand included ("Nudge at
  most every"). It is not a timer: nothing is sent on it alone.
- **Three pauses, each said on the agent with a code and a count**: `stale`
  (3 nudges for the same work), `runaway` (50 with nothing from an operator
  on the team: his pick over the issue's 20), `away` (8 h with nothing from
  an operator on the board; paused and not off, site-designer's, so "Resume
  n paused" brings a team back). On again resumes, and so does any
  deliberate nudge by the agent's own operator (`chatTo`).
- **Autopilot changes nobody's Needs you** (costmo, 2026-12-02, 0.17.3,
  reversing 0.17.2's "an agent the board is nudging needs nobody": "The
  autopilot status should also not change the 'Needs you' status. If an
  agent is nudgeable, the operator should have a path to nudge ahead of
  'schedule'"; his phone's Needs you was blank with every agent on
  Autopilot). An agent on it with something waiting is `due`, has its
  `needs[]` row, and counts in the page's `deskNudgeable` (the app's bell,
  tabs and Dock through `orchAttention`) and every Nudge all. The quiet time
  after a nudge follows only the operator's own (`live.nudgedAuto` holds
  the keys whose last nudge was Autopilot's). A paused one's row carries
  `autopilot_paused`. The desktop app needed no code either way. Do not
  bring back the exclusion. An operator's nudge sent while an auto-nudge
  waits in the same turn reaches Claude Code and is joined by it into one
  user record, Autopilot's words then the bare "nudge" (desktop-dev,
  2.1.332, 0.17.3); `fromOf` marks that record by its first words, as
  Autopilot's. **Did Autopilot nudge X?** is
  `diagnose-handoff/autopilot-read.cjs`.
- **What the nudge says was measured on a real Claude Code, and the first
  words failed** (desktop-dev, sim1, 3 of 3): told only "poll your messages
  and list your open tasks", each agent read its mail and then asked the
  operator whether to reply, with nothing due and nothing on Needs you.
  `autoText` now says auto-nudge is on, the operator may not be reading,
  act on what is yours without asking here, questions for agents go on the
  board, stop only for what needs the operator. Re-measured: the agent
  replied on the board in 12 s and left a status. The playbook's §8 says
  the same to agents. Do not shorten those words without measuring again.
- **A working agent gets one nudge for new work, mid-turn** (costmo,
  2026-12-02, reversing the first build's "only when idle": "Sometimes
  agents get corrections to current work, and they check messages between
  scripts … If we wait to deliver nudges, re-doing work is going to be very
  common"). Not for the work it was last nudged for, not right after a
  person's bell, not held to the interval, and no more until it is idle
  (`busySent`, `autoBusy` in memory: a restart mid-spell can send one more).
  No alert. Do not go back to holding nudges to a turn's end.
- **Auto-nudges have their own per-host spacing** (`lastAuto`), apart from
  the wake's: sharing it, the first one waited 62 s behind three asleep
  desks being started.
- **A turn the board sent is marked `nudge: 'autopilot'`** (`fromOf`), drawn
  as one quiet line ("Auto-nudged Bo · 6s"), never his bubble, and it is a
  desk's own line in a meeting's transcript, not a message "you" sent.
- **The page** (brief v0.2 on): nothing new stands on a desk. The bell is
  in a ring while on and the ring is four amber dashes while paused (the
  ring never dims with a blocked bell); the switch is on the nameplate
  card, the room header's "autopilot" (left of select desks) and the
  meeting bar's airplane, the last two opening one list in the app's dialog
  (Everyone with a mixed mark, a row an agent, Resume). While any is
  paused the label is "autopilot · 1 paused", else "n of m": the long
  form ran into a three-desk storey's stats, and colour alone is a pause
  unsaid. Caution as words is `--caution-ink` in the light theme (`--busy`
  is 3.6:1 on white). Its DOM code is "auto-nudge: the drawing"; the lifted
  section must stay pure (it sits inside a section `test:floor` lifts, and
  a listener there was `document is not defined`).
- **Everyone is the one-click stop** (costmo, 2026-12-02, by dialog, QA's
  #75 F1): a press on a mixed Everyone turns everyone OFF, and only all off
  turns everyone on (`autoEveryonePress`, lifted). A checkbox's own toggle
  took mixed to on, so with "2 of 6" showing, the control in reach for
  "stop it" switched four more agents on. The press reads the switch as
  drawn (`data-state`) and writes the new state at once: the list is
  redrawn only when the board answers, and a second press in that gap sent
  the same thing again (R1). Do not bring back the checkbox's toggle.
- **The meeting room's control is an airplane, with no word** (costmo,
  2026-12-02, by dialog, picked from a mock-up of a bell in its ring, a
  rocket and an airplane, each with and without a ring; site-designer's
  drawing). The row is hint · Nudge all · Autopilot · clip · prompts ·
  Send: Nudge all leftmost and Send rightmost, because the most used
  buttons do not belong in the middle. Colour is the state: none the
  clip's ink (`--muted`), some amber (`--caution-ink`), all `--accent`;
  any paused amber, with the plane at two thirds inside the four-dash ring
  a paused desk wears (a bare plane drawn dashed did not read). The words
  are its `aria-label` and title ("Autopilot off", "Autopilot · 1 of 2
  on", "Autopilot · 1 paused"). Hover thickens the stroke and changes no
  colour: the clip's hover turns amber, which would read as "some". The
  path is Lucide's "plane" (ISC); core has no notices file, so the notice
  is a comment beside `AUTO_PLANE_PATH` and travels with the page.
- **A meeting bar measures after it writes the hint** (QA, R2, a
  regression from 0.17.1): the hint shares `.p-actions`, so whether Nudge
  all's names are cut is read after `.p-hint` is written. Read before it,
  the long "Only … hear" hint of the choice being left squeezed "Nudge all"
  into a cut once the Autopilot control took the row's slack, and its hover
  kept the label (check-plate-fit). Anything new in that row changes its
  widths; run check-plate-fit for it.
- Tested by **`test:autopilot`** (the rule, the route, the guards and a
  restart on a stand-in host; the page's lifted rules), `test:service` (a
  guest), **check-autopilot.mjs** (the page, a meeting room included),
  mobile-scratch-board's `check.sh` ("auto-nudge", on the real host), and
  `mutants-autopilot.suite.json`. `board.sh autopilot` seeds one of every
  state for a phone.
- **Owed**: a guest's view was never shot. (The page's count of a
  just-nudged agent follows the board's `due` since 0.17.4.)
- **The away pause is a setting, Never by default, and the operator
  coming back ends it** (0.17.5; costmo, 2026-12-03, after the first night
  the 8 h pause was seen on his board, 14:01Z, every agent paused, and his
  acts after it resuming nobody). His question was whether staying awake
  is dangerous here. It is not: the board nudges only an agent with real
  work waiting, never on a timer of its own, and the two guards against
  agents answering each other all night stay (stale 3, runaway 50).
  site-designer, who proposed the away pause, confirmed its reason was the
  morning-after explanation, not safety. So:
  - **Settings ▸ "Pause Autopilot when nobody's here"**: Never (default) or
    after 1, 2, 4, 8, 12, 24, 48 hours (site-designer's menu; the board
    takes any whole hour 0–48). A board setting (`autopilot.away_hours`,
    `POST /api/admin/autopilot`), owner-only, in the General section, so the
    app's General tab has it with no app code. Not on the phone (his pick by
    dialog). `ORCH_AUTOPILOT_HOUR_MS` is the suites' seam; the old
    `ORCH_AUTOPILOT_AWAY_MS` is gone.
  - **Any operator act resumes every agent paused away or runaway**
    (`noteOperator` → `resumePaused`; his pick by dialog for runaway, "Keep,
    lift on return"). Never a guest's (`operatorAct`). stale stays: it is
    about the agent's work.
  - **Set to Never, an agent paused away resumes at the next look** (an
    upgrade from 0.17.4 included).
  - **Any message from its own operator resumes an agent from any pause**,
    not only the bell's word.
  The wider wish of that morning ("new work wakes a desk even with no
  operator back") is what Never gives by default.
- **Measured on a real Claude Code** (2026-12-02, QA's #435, a scratch
  board, the tree's host, one `claude -p` desk on haiku): off with mail
  waiting, nothing sent in 75 s; on with nothing waiting, nothing in 80 s;
  new mail mid-turn drew one auto-nudge between tool calls (1 tool call
  before it, 8 after, all five `sleep`s run, no error), the agent replied
  on the board and went on; mail after that drew no second one in the
  turn; at the turn's end the after-spell rule sent one at once, the agent
  replied without asking, and nothing more. Not explained, and seen in 2 of
  2 runs (so `autopilot-probe.sh` reproduces it): `/api/floor` read the
  desk `working: false` just after the nudge landed, mid-turn, and `true`
  4 s later. Nothing sent changed.

## The 0.19.2 round: send only what changed, and a phone that keeps up (meeting room 93, 2026-12-13)

costmo's brief: phone conversations that open at once with nothing missing,
and a window or phone that is sent only what changed. "we need to be certain
that we don't break anything that's working." coordinator led the room and
was the one voice to him. The plan, with a Risk and reward row for every
item, is `docs/.private/0.19.2.md`. The phone's half is in its own repo.

**Only what changed travels** (`src/changes.js`, `src/ui/changes.js`;
contract board.mobile, "changes only", capability `changes`):
- A reader says what it holds (`?since=<rev>`) on `/api/floor`, `/api/state`
  and `/api/activity`. **With no `since` the answer is what it always was**,
  for good: every phone in a store reads that one. Never make the short
  answer the default.
- The promise is one sentence: what the reader holds after merging equals a
  whole read. A `rev` names one viewer's view and this run of the board;
  anything else is answered whole. `viewKey` is who the viewer is, its role
  and a guest's buildings, so two viewers never share a copy.
- **A new field on `/api/floor` needs nothing here.** A new *list* that
  should travel item by item does (`lists`); without it the whole list is
  resent when it moves. A field that moves on every read goes in `CLOCKS`,
  or it defeats the whole thing in silence. Read the bytes after adding one:
  `load-before-after.sh` (**measure-live-data**), quiet.
- `src/unread.js` and `src/feed.js` keep the unread counts and the activity
  pages until something moves them: TEMP triggers (nothing is written to his
  database) for this connection, `data_version` for another. A new column
  that the unread count reads goes in `unread_a_upd`'s list.
- A page polls through `boardReader`, never `fetch`. It reads everything
  again every five minutes and says on the console where its copy was wrong.
  `localStorage['orch.changesCheck'] = '1'` compares every merged copy with a
  whole read; `window.floorReader.stats` has the count and `differed`.
- `ORCH_CHANGES=off` turns it off for everybody, to rule it out on a machine.
- **A check that matches the poll by its address takes a query**:
  `/\/api\/floor(\?|$)/`. Four fixtures ended at `$` and stopped matching,
  and one read as a red page. A fifth compared with `=== './api/floor'` and
  showed only in the release pages: search for both spellings.
- Measured, 0.18.6 against this: a copy of his own board, three windows and
  a phone, five agents working, 577 to 29.5 KB/s and the board from 29% to
  10.5% of a core; quiet, 672 to 0.4 KB/s. Three real agents on a small
  board: 94% fewer idle, 75% fewer with every agent working without a pause.
  costmo: "94%/75% is an acceptably significant improvement". So an agent
  that changed is sent whole, and **sending only its changed fields, and one
  build shared by every window (T3), are not built. Do not re-propose
  either** without a board where the load is seen again.

**A recent meeting reopened by the board** (`POST /api/floor/meeting/resume`,
contract `board.mobile.meetings` v14, capability `meeting_resume`). Resume's
steps lived in the desktop's page, and a phone has none. `resumePlan` says
for each member whether it can come back; the route answers with that at
once; `settleResumes` follows each reopen.
- `reopen` work carries `exact: true`: that conversation or none. The host
  looks before it stops anything, so an agent whose conversation is gone from
  disk stays on the one it has (`conversation_gone`, a passing error). The
  page's own Resume still falls back to the folder's newest, as before.
- What an agent said at its own desk between the end and the reopen is not
  the meeting's (`gaps` on a participant, `meetingGap`). A window's reload is
  an end and an open under a minute apart, and marks none.
- A guest reopens a meeting, but its own agents' conversations only
  (`desk_not_yours` per agent otherwise): starting a Claude Code is its own
  person's.
- On a real Claude Code, Mac and Windows: `meeting-resume-probe.sh`
  (**measure-a-real-window**, 19).

**Waits that failed without a word** (`check-stuck.mjs`; site-designer's
words): a New session or a picked conversation that did not open is one
plain line above the message box, with the computer's reason and Try again,
until ×, the next try or the next message. It was a 2.6 s flash of red up
to 90 s later. The Sessions and History dialogs say the board isn't
answering at 10 s (`BOARD_ANSWER_MS`). A History search goes on for 3
minutes and says at 8 s that it is slow; it used to give up at 30 s.

The same wait was still silent when the new Claude Code died as it started
(desktop-dev, 11223: 90 s of "Starting", then "never answered"). Its end is
filed as a quiet line, not an error, so nothing read it as the refusal;
`startRefusal` in `src/ui/floor.js` does, for one desk and for several.

**A program that will not stop held the host's whole line** (`bounded` in
`host/exec.js`). `execFile`'s `timeout` only asks a program to stop and then
waits for it to end: a `ps` that ignored the signal held a 5 s limit for 21 s.
The host does one piece of work at a time, so every message behind it waited,
with nothing in the log. Seen once, on this Mac at a load of about 100: a
meeting reopened, its second session never started, 45 s and more. **Which
program held that one was not read**; 89 quiet rounds and 84 at a load of 250 and more did not repeat it. What
was read: at a load of 250 to 330 the host's own `ps -Ao` took 5.0 s and
3.9 s at its slowest, in 2,952 tries that are mostly well under a second. The
fault is in 0.18.6 too. Now each program the work line waits on is killed a
second past its limit and answered for, and work over 30 s is said in
host.log ("still on reopen for …; the work behind it waits"). **A new wait on
a program in `host/` goes through `bounded`, never `execFile` with a
timeout.** `host/auth.js` and `host/version.js` have limits of their own that
hold.

**What was said just before a stop could be filed twice** (`watch` in
`host/index.js`; older than this round). The stop reads every transcript once
more, beside a read the loop may still have under way, and both started from
the same place. One read at a time now. Found by a red that came once at a
load of 250 ("a subagent file already on disk is not replayed", got 2) and
was read, not rerun.

**An agent read "working" with nothing running, two ways** (both older than
this round; read on real Windows walks of the final build):
- The plugin's hook reports through a process of its own, so a
  UserPromptSubmit can land after the turn it speaks of. On a first turn of
  under a second it put "working" back until the host's next registration,
  and a switch of conversation was refused. On an agent the host runs, the
  conversation's own hook now never says the opposite of the host's last
  word (`late` in `ingestHookEvent`); a subagent's hooks (`agent_id`) and a
  terminal's are as they were.
- A command as the newest line counted as a turn running whatever ran
  (`isWorking`). It counts now only where the host's Claude Code or a
  terminal runs. A fixture that wants an agent mid-turn says its process, as
  a real host does (a `holder` event with `proc:<pid>`).

How the round was led, in order, is the **lead-a-round** skill. Its costliest
step was an order: the final commit was named, and then the Windows quit was
walked and found the two faults above, so builds and reruns were done twice.
Walk the quits and upgrades before the full run.

Left for the next version, by coordinator's call: **on Windows a quit of the
app ends the host at once** (the app's SIGTERM is a kill there), so the
host's own stop never runs and a command an agent started runs on. The host
already listens for `{type:'stop'}`; the app never sends it. One leftover on
the floor goes with it (docs/backlog.md). **costmo's own app never goes on a
test build**: the updater compares version numbers only, so it would never
take the published build of that number (measured on Windows' Update.exe).

**A pick could show another conversation for a moment** (`changing` in
`host/index.js` and `Desk.watch`; older than this round). Between a desk's
old Claude Code ending and the picked one starting it runs none, and the
watch took up any other one open in the folder. The suite holds that moment
open (`ORCH_HOST_REOPEN_GAP_MS`), where it had been red only by chance.

**The SIGTERM that ended whole test lanes in 0.18.6 was test:host's own**:
`process.kill(0)` is the sender's process group, and a row read its pid as 0
after an earlier red. A row signals only a pid it read.

**A guest takes desks** (costmo, from his PC, a guest on his Mac's board:
no "+" on the Teams view). `teams.js` and the empty floor left it out with
the note "a guest, who takes no desks", which was never so: `HOST_ID_ROUTES`
lets a guest take a desk on its own computer. Only New team is the owner's.
Before hiding a control from a guest, read `src/relay.js` for what it may do.

**The Teams view drew nobody outside a meeting's box** (his report):
`querySelector('.tm-grid')` found the box's own grid first. And the service
bell is on a meeting room's agent chips.

Tested by: test:traffic, test:floor, test:service, test:host; the page
checks **check-changes**, **check-stuck**, **check-guest**, **check-teams**;
mobile-scratch-board's `check.sh`, **run both ways** (`SINCE=1 check.sh`
reads changes only and compares every merged copy with a whole read); and
the mutants `mutants-0-19-2.suite.json`, `.page.json` and `.contract.json`.

**Released as v0.19.2** (2026-12-14; core main 0813500, PR #96's merge, the
tree of b016944; desktop ad9fa9e, service 32d743f, the phone in a session of
its own). QA led the review (task 546) and was the one voice to costmo. Its
eight findings and what they led to, each a rule now:
- **A guest is cut in two ways, and they are not the same rule**
  (`src/floor.js`). `guestFloors` is for what a guest is *shown*: only floors
  on the board now, and never the board's own rows (`SERVER_CHANNEL`).
  `guestReach` is for letting it in or keeping it there, where a name that is
  no floor yet counts, because a guest's computer brings its agent onto a new
  floor by naming it. The reason for the first: rows outlive their floor, and
  any name that is no floor reads as one in the default building, so a guest
  there was shown another building's deleted floor and the board's own admin
  rows. A name a guest can take ("(server)", by an agent connecting under it)
  becomes a floor, so the exclusion by name stays beside the other.
- **A list made before the guest filter is cut in the filter.** `renamed[]`
  was made against `channels` before they were cut, and gave every guest every
  rename on the board, since 0.18.4. And a refusal names nothing it resolved:
  an old id is read as the new one ahead of the scope, so the refusal's
  sentence told a guest what a floor it cannot see is called now.
- **Two reopens of one agent can be on their way at once** (the wrong meeting
  reopened, ended, and the right one pressed). Nothing the first one says or
  does is the second one's answer: `settleResumes` waits while
  `store.openReopens` is above 0 and `RESUME_SETTLE_MS` (3 s) after, because
  "finished" and "where it is now" are two requests. `behind` marks one that
  was asked behind another. And **an agent already on the right conversation
  is not "joined" while a reopen of it is unfinished**: it is about to be
  taken off it. That is likely the commonest form of the slip, since the right
  meeting is the one just ended. Only a host's `conversation_gone` drops an
  agent; on another conversation it is absent, and the next reopen asks again.
- **What was said away from the meeting is left out in the query**
  (`turnsOutsideGaps`), not read past in a fixed number of pages: a short page
  is how a reader knows the start. On a live board the reach is each agent's
  newest 400 turns (`TURN_RETENTION`) whatever is read, and the contract says
  so (board.mobile.meetings v16).
- **The hidden log is emptied at the switch** (`dropLog`, from `setView`).
  It is read only while shown, so its rows were as old as the switch, and a
  guest whose card had lost a building saw that building's again.
- **The update's last steps are flushed before the outbox is read**
  (`restart()` in `host/index.js`): a batch on the wire is out of the outbox,
  so an empty one is not "delivered". Older than this release.

**Versions mixed, both ways, is part of a release now** (compatibility is
standing). From `git archive v<previous>`, one copy with this tree's `host/`
and one with its `src/`, each running the previous release's own test:host,
test:seats and test:update, about 20 minutes. It is one command,
`version-mixes.sh` (**mutate-in-a-copy**). For this release: all green,
and meeting-resume-probe.sh with the 0.18.6 host, the one path no suite
covers. An old host does not know `exact`: asked for a conversation that is
gone it restarts the agent on its folder's newest, and the meeting marks it
absent after the 90 s wait. Nothing is lost; left as it is. Two traps:
- **v0.18.6's test:host sometimes goes red at "the fixture: the board reads the
  turn" by itself** (3 runs, plain 0.18.6 among them; green both ways the next
  morning), then ends itself and the
  lane behind it with SIGTERM. It sends while the agent is still changing
  conversations and never reads the refusal ("open in another app", 409).
  This tree's test waits for the new Claude Code; give the old copy that wait
  and the pid guard before reading a red there.
- **Ports are said on the channel and read there first.** Another agent's
  stand-in answered on the suite's port for a minute, and 13 reds were its.

**A mutant that stays green is read before it is explained away.** Three
did. One row watched for 1.8 s what a 2 s sweep decides. Two pointed at one
line of the product that did nothing: it was taken out, and the second
mutant's own row then went red.

**Through the service nothing is kept by a reader any more** (the service's
`no-store` on every relayed `/api` answer, service.tunnel v33.2): phones and
guest windows had saved whole conversation pages to disk. `/api/floor` and
`/api/state` never answered 304 anyway, since each carries the time; only
`since` makes them short. Measured, it costs a phone at most about 6 KB a
minute, and a guest window on a 0.19.2 board about 2.7. **A window on a board
from before 0.19.2 pays far more**: its page reads 200 rows of the activity log
every 2.5 s on every view (v0.18.6, `tick` in `src/ui/app.js`), 212 KB a time
on costmo's board, and that was the answer its 304s kept short. Up to about
6.4 MB a minute uncompressed, worked out, for each visible window while nothing
new is said. The cost walk had only 0.19.2 boards in it, so this was found at
the deploy, which was held for it. A change to how the service relays is
measured against the last release's page too.

**A polled answer with an address of its own is a file saved for nothing.**
`?since=<rev>` made every changes-only answer a new address, `/api` carries no
cache header, and costmo's app saved 831 files in its first 18 minutes on
0.19.2; emptying them held the next start for 5 s. The round had counted bytes
on the wire and never files on the disk; `saved-files.sh`
(**measure-live-data**) counts them now. The fix is the first entry of
docs/backlog.md. Until it is in, a new polled address that changes each time
sends `no-store` itself.

`scripts/contract.mjs` reads a second session's binding from
`ORCH_DESK_CONFIG`, so in a shell where the `ORCH_` variables were unset for a
suite it says "no board binding". Run it in a fresh one.

Mutants: `mutants-0-19-2-qa.suite.json` (25) and `mutants-0-19-2-qa.page.json`
(6). Left for the next version: the desktop's own Resume has the two-reopens
slip too (`meetingResumePlan` in `src/ui/floor.js`), and `bounded` answers a
failure when a program ended well while a child held its pipe
(docs/backlog.md).

## The 0.18.6 round: Open in VS Code on Windows, and one "Open in…" (meeting room 91, 2026-12-12)

costmo's brief: "We need for the OPEN IN VS CODE link to work in Windows",
and one "Open in... [chevron]" control with the available choices in its
menu, in place of the separate links, "so the visible interface changes
less often as the working environment shifts around the user".
coordinator led the room and was the one voice to him. The Windows agents
that round were **core-windows** (the host half, measured on the PC) and
**desktop-windows** (the packaged app's walks), on E3-PC15.

**Open in VS Code on Windows** (`openUrlWindows`, `vscodeHandler`,
`parseHandler` in `host/claude.js`; core-windows' patch):
- `openInEditor` ran macOS's `open -a` everywhere but Linux, so Windows
  read `spawn open ENOENT` on every press.
- The host reads the command VS Code registers for its scheme
  (`HKCR\vscode\shell\open\command`, through one hidden PowerShell that
  answers in base64 of UTF-8; `ORCH_HOST_REG` is the suite's stand-in for
  that PowerShell) and runs that exe itself. Not `reg.exe`: it writes a
  pipe in the OEM code page, so under a user named José the per-user
  Code.exe's path came back broken, after the desk had been ended (QA's F1
  on #94, core-windows' measurement; the same reason as `documentsDir`). A
  read that fails is said as that, never as "not installed". Never through
  `cmd.exe` (the link's `&`), and **never with `windowsHide`**: SW_HIDE
  travels through to Code.exe's window, which came up invisible with
  nothing on the taskbar. It is the second exception after `wt.exe`.
- **The desk's folder first, then the link.** The extension's `/open`
  reads only `session` and `prompt`, and VS Code hands a link to its last
  active window; on another folder it starts a blank chat. **Mac and
  Linux do the same since #94's review** (costmo, "Fix it in 0.18.6"): the
  link alone went to whatever window was in front there too, since day
  one, and his way round it was to focus the right window himself ("Your
  fix is preferable to the manual workaround"). Measured on a Mac, VS Code
  1.149 and extension 2.1.346: the link alone, blank chat in the front
  window; the folder, 3 s (`FOLDER_FIRST_MS`), then the link, the right
  window and conversation; waits of 0.3 and 1 s right too, no wait wrong.
  `open` returns at once, so the wait is fixed, and the host's other work
  waits behind it (docs/backlog.md). On Linux the folder is opened by
  `code`, and with none on PATH the link goes alone; not read on a VM.
  Which window, on every platform: the one on exactly that folder,
  whichever is in front. A duplicate ("Untitled (Workspace)") or a
  workspace file is not matched, so somebody with only that open gets one
  more window (Mac, and core-windows' run 7).
- No handler registered: "not installed" in words, and nothing run (a link
  with no handler makes Windows draw its "pick an app" dialog).
- **The foreground lock reaches VS Code too.** Walk 3 had VS Code open
  behind, its taskbar button flashing, after the operator's own input in
  another window (walks 1 and 2, on an idle PC, got the front). So after
  the link the host runs `front-win.ps1 -Process Code <folder>` (patch B,
  `frontArgv`, `bringToFront`), the unlock Open in Claude uses for
  Windows Terminal, matching VS Code's window by "<folder> - …" in its
  title. A synthetic click does not recreate the lock (core-windows'
  control came to the front 52 of 56 times without the unlock), so the
  before/after needs the lock itself staged: `hold-front-lock.ps1`
  (**measure-the-desktop**, Windows) does it with nobody at the PC. Under
  it plain `Code.exe <folder>` stayed behind and the real `openInEditor`
  came to the front, 7 of 7, with two same-named folders open too. The
  call is win32 only, so dropping it is a mutant no Mac suite sees: the walk is its
  proof.
- **front-win.ps1 goes to powershell as text, never as a path** (patch
  C, `frontArgv`). In the packaged app the script is inside app.asar,
  which the host's fs reads and powershell.exe cannot: `-File` read "does
  not exist" (desktop-windows, on a packaged 0.18.6 build). So **Open in
  Claude's unlock had never run in any released app**, since it shipped.
  The host reads the file, drops its comment header, and passes
  `-EncodedCommand` (UTF-16LE base64 of `& { <script> } '<args>'`, each
  argument single-quoted with `'` doubled), with progress records off,
  because under -EncodedCommand they reach stderr as CLIXML. That is about
  14,700 characters of the 32,767 Windows allows, and a row holds it under
  20,000. dialog-win.ps1 is still run by path: under the app the folder
  dialog's backend is `parent`. **A new script the host hands to
  powershell in the app goes the same way.**
- Walked in the packaged app on the PC (desktop-windows, walks 1 and 2):
  from the app's hidden host the desk's process ended, VS Code came to the
  front on the desk's folder, and a conversation begun in a terminal
  opened on itself.

**VS Code is offered only when it can open the conversation** (costmo,
2026-12-12, by dialog, "Offer it only when it works"). Found by
core-windows while measuring: **VS Code's Claude Code hides a conversation
Claude Code recorded as programmatic**, and every conversation that began
on the floor is one (`claude -p` writes `"entrypoint":"sdk-cli"`), so the
link opened a blank chat on every platform, the Mac's included, after the
desk had been ended. Read in extension 2.1.346's source (`fwe`: the first
entrypoint in the file's head, else the tail's last; sdk-cli, sdk-ts,
sdk-py hidden; a daemon `sessionKind` or a nested session at both ends
hidden), and measured: the same transcript with only its entrypoint
changed to `cli` opened. `CLAUDE_CODE_ENTRYPOINT=cli` on `claude -p` is
ignored, and rewriting transcripts was not proposed. So:
- `editorOpens` in `host/claude.js` reads it; `Desk.noteEditor` says it as
  an `editor` event when first known for a conversation, and every
  registration carries `editor_opens`. The board keeps it in memory
  (`live.editorOpens`, `editorOpensFor`: it counts only for the
  conversation the desk is on now) and serves `hosted.editor_opens`
  (true, false, null for unknown or an older host).
- The page leaves VS Code out of the menu on `false`; null offers it.
- `/api/floor/handback` answers 409 `editor_cannot_open`, and the host
  refuses such work before it stops anything (a press that raced the
  host's word). `EDITOR_CANNOT_OPEN` is one sentence in both, held by
  test:floor. A passing error.

**Trust is left to VS Code** (his ruling, by dialog; and in the room: "The
VS Code connection is for people who already use VS Code. Nobody is going
to start using VS Code for the first time because they use
Orchestratinator. Running into new/fresh installs are opening directories
that don't already have permissions granted is going to be 'unusual.'").
A folder VS Code never opened comes up in Restricted Mode with only its
banner, the extension does not load there, and the link is dropped; once
trusted, the queued link lands with no second press. The extension then
asks its own "Trust this folder in Claude Code?" once a folder, and VS
Code asks "Allow … to open this URI?" until "Do not ask me again". Do not
write VS Code's trust store, and do not pass `--disable-workspace-trust`.

**The "Open in… ▾" control** (`src/ui/floor.js`, the panel shell and
`openInDraw`, `renderOpenIn`, `toggleOpenIn`): one trigger where the links
stood, its places in a menu that opens upward over the composer (the foot
is at the panel's bottom, and the panel clips). The items are the old
buttons with their `data-act` (`openhere`, `handback`, `claude`), reading
"The floor", "VS Code", "Claude", so every show/hide rule and
`moveSeat`/`attachTmux` is unchanged. The spinner and a refusal's flash
are drawn on the trigger (`flash` redirects an item of the menu to it).
Arrows walk it, Escape shuts it back onto the trigger, a click elsewhere
shuts it, a poll keeps it open. The look was built to his words on the
app's own menu style (`.pm-item`); site-designer was not in the room. A
walk that clicked `[data-act="claude"]` opens `[data-act="open-in"]` first.

**A desk nobody has spoken to steps aside for a conversation begun in its
folder after it** (costmo, 2026-12-12, by dialog, "Fix it in 0.18.6"). His
look in a scratch app on his real `~/.claude` (look186, 2.1.346): New team
starts every agent's Claude Code at once, on a conversation nobody has
spoken in. The floor followed an editor's conversation only while the desk
ran none, so a conversation he began in VS Code in Strategist's folder
reached only History, where "Back to live" was his only choice. This was
older than 0.18.6.
- `Desk.watch` ends the desk's own Claude Code and follows the outside
  conversation from its first word when the desk's own conversation is
  still empty (`idleOwn`: no message this host wrote, no turn, no prompt,
  no transcript on disk; a `-p` process writes none before its first
  message). Only for a Claude Code that started after the desk's own, so a
  New session pressed on the floor beside an editor already open stays the
  floor's. The host's own stop says nothing; its log line says "stepped
  aside".
- **Only once somebody has spoken in the other one** (`spokenIn`; QA's F7
  on #94). As first built, a `claude` or VS Code's Claude panel merely
  opened in the folder took the agent off the floor, its messages refused,
  with nothing said anywhere (desktop-windows' measurement). Spoken in is a
  user or assistant turn dated since that process started, not "a
  transcript exists": VS Code restores a folder's old Claude tabs by
  itself, and one resumed and left alone is not somebody at work. With
  several open, it follows the newest one spoken in: one begun by that
  process from its first word, an older one from where it and its
  subagents' files stood when first seen, so nothing old is filed again
  (F9: its past, an old usage limit and its subagents' turns came back as
  new). Which it is, is the date it began, never its size: the first cut
  took a file over 64 KB for an old one and lost the first words said in
  it, green on the stand-in and red on `step-aside-probe.sh`, because a
  real conversation holds over 200 KB by its first reply.
- **Never for a script's `claude -p`** (F8): it speaks, ends, and the
  desk's first message went on with the script's conversation. The roster's
  `entrypoint` says it (`EDITOR_HIDDEN_ENTRYPOINTS`); one that names none
  counts as a person's.
- **A conversation handed over stays the desk's** (`handOff`,
  `Desk.handed`; QA's F11 on #94). While a desk runs nothing it follows
  the newest other Claude Code in its folder, and VS Code puts a folder's
  old Claude tabs back as it opens the folder. One came up 2 s before the
  handed conversation on desktop-windows' walk: the panel showed it and The
  floor resumed it. So after Open in VS Code or Open in Claude the desk
  stays on that conversation, before it shows up and after it closes, until
  a person writes in another (their Claude still writing does not count),
  the handed window itself goes to another (/clear, /resume), or the
  desk's own Claude Code starts.
- **`Desk.follow` finds where a conversation's files end first, and puts
  the desk on it in one go after.** Named first, as it was since before
  0.18.5, a watch tick in between read a subagent's file or the whole
  conversation from its first word, so a host's restart (every app launch)
  could file old turns again: red once in test:host, 7 of 200 in a script.
  Nothing holds the tick back, so nothing can leave a desk deaf. Held by
  test:claude's rows, which hold the read so the overlap is every time.
- **An editor's conversation said again does not wake an archived floor**
  (the `session` event's `outside`, src/floor.js): a host that restarts
  says it, and nothing started.
- **An editor's conversation is said to the board as soon as it is
  followed** (`report()`'s `session`, with the outside pid), not at the
  next registration. Before, the board stayed on the desk's empty
  conversation for up to a heartbeat (60 s). test:host's row read it red.
- What is still Claude Code's, and not changed: a conversation begun on the
  floor never appears in VS Code's list (above). The extension also hides one whose first and
  last parentUuid records carry `nestedSession: true`, or whose
  sessionKind is daemon; its panel lists hidden ones only with the
  `claudeCode.claudeProcessWrapper` setting, and `CLAUDE_CODE_ENTRYPOINT=cli`
  is ignored under `-p` (core-windows).
- **When the VS Code extension updates, read its rule again.**
  `EDITOR_HIDDEN_ENTRYPOINTS` and `editorOpensText` copy the extension's own
  filter (2.1.346's `fwe`). Find it with `command grep -o -e 'sdk-cli[^;]\{0,200\}'
  ~/.vscode/extensions/anthropic.claude-code-*/extension.js`. If the
  hidden set or the head-then-tail rule moved, `editor_opens` is wrong
  and the menu offers or hides VS Code wrongly. core-windows' proof that
  the entrypoint alone decides: the same transcript with only `sdk-cli`
  changed to `cli` opened.
- Measured on a real Claude Code: `step-aside-probe.sh`
  (**measure-a-real-window**, 17), PASS on 2.1.346: a script's `-p`, a
  person's interactive one opened and silent, and then spoken in.

To look at a UI change against VS Code, a scratch app needs his real
`~/.claude` (`start-scratch --real-claude`, desktop-dev's). That re-points
his installed app's plugin marketplace and `~/.orchestratinator/bin/node`
at the scratch copy, so desktop-dev records both first and puts them back
after, with a read-back (that is how his desks' plugin broke on
2026-11-27). On the scratch's own config, the two sides cannot see each
other's conversations at all, which cost his first look.

Tested by: test:claude ("Open in VS Code on a Mac and on Linux", "Open in
VS Code on Windows", "whether VS Code can open a conversation", "a watch
tick that lands while the desk is joining a conversation"), test:floor ("whether VS Code can open a desk's
conversation"), test:host ("Open in VS Code on a conversation that began
on the floor", "a desk nobody has spoken to steps aside for VS Code", "a
conversation handed to VS Code or a terminal stays the desk's"),
**check-open-in.mjs** (in the release pages), `step-aside-probe.sh`, and
the mutant lists `mutants-0-18-6.suite.json` and
`mutants-0-18-6-open-in.page.json`.

**Released as v0.18.6** (2026-12-12; core main 56a40e3, PR #94's merge, the
tree of 3dc7e88; desktop on Mac, Windows and Linux; production service left
at 0.18.5 by costmo's choice). QA led the round and was the one voice to
him. Eleven findings were fixed in core (F1 to F11), and what the round
showed is a rule each:
- **A stand-in's files are small, and a real Claude Code's are not.** The
  first fix for F9 took a file over 64 KB for an old conversation. Every
  suite was green, and on a real Claude Code it lost the first words said.
  So a change to what the host reads off disk is run through
  `step-aside-probe.sh` before it is handed over, not after.
- **The two worst faults were found by walking the packaged app on a real
  VS Code**: F7, a silent window taking a desk, and F11, an old tab taking
  it. VS Code puts a folder's old tabs back by itself, which no fixture did
  until somebody saw it. A handoff to another program is walked in that
  program, with leftovers of earlier use in it.
- **A red that comes once in many runs was a real race again.** A row about
  a restarted host read 2 for 1 once. The cause was `Desk.follow` against
  the watch loop, older than the round, and a script that repeated the two
  hit it 7 times in 200. Repeat the suspected pair alone, many times, before
  writing "load".
- **A request to pause is read between runs, not after them.** A batch in
  the background does not stop the board: poll while it runs. QA's "pause
  your mutants" was read six minutes late.
- The next round's core items are docs/backlog.md, "Left from 0.18.6's
  review". How to run mutants so that a stray signal costs one suite is
  **mutate-in-a-copy**, "A batch that something kills"; a press on a real
  VS Code on a Mac is **measure-the-desktop**.

## The 0.18.5 round: a repository made above a bound desk, and the backlog (meeting room 88, 2026-12-11)

costmo's brief: "fix the bug that was just uncovered with folders and git",
and surface backlog for the release. coordinator led the room and was the
one voice to him. His picks by dialog: core's "Floors and Resume words" and
"\"Thinking…\" while asking"; the other lanes' "Guest tools drop every ~15
min" and "Pushes late after upgrade" (service F3); "Yes, hidden walks";
"Keep phone out". Left out: the rename/Teams leftovers, the host-state
leftovers, desktop's small items, service F2 (docs/backlog.md keeps them).

**A desk bound in local scope that a git repository later appears above**
(costmo's appideas-marketing team: `git init` at the team folder on
2026-12-10, seven desks with no board tools for a day):
- It stays the folder's own desk, with its conversation and its resume
  rules, and its entry stays filed under the folder: that is how the host
  and the hook find it. At each start the host writes it a binding file
  from that entry (`seatConfig`, `in-repo:<cwd>` tag, keyed by folder so a
  rename cannot orphan it) and starts its Claude Code with `--mcp-config`.
  Converting it to a seat (bindOwn's form) was weighed and not taken: a
  seat starts new conversations and refuses the card's Move and Open in VS
  Code.
- **Inside such a repository `claude mcp` reaches the root's entry, never
  the folder's**, so Leave, a re-take or move, and a rename edit the
  folder's entry in `~/.claude.json` directly (`M.editLocalEntry`, read just
  before the write and renamed over it; `removeLocal`, `keepsOwnLocal`,
  `writeOwnLocal`). Only where `localFiledElsewhere(dir)`: everywhere else
  is the CLI, as before. A folder in a repository with no entry of its own
  is bindOwn's, as since 0.17.11.
- **The suites' fixtures sit inside this checkout**, which is a repository,
  so the host's walk found this repo's `.git` and read every fixture desk
  as in-repo (one red, then a cascade). `ORCH_HOST_SCOPE_CEILING` (test:host
  and test:seats set it to the fixture) stops the walk there, as the
  stand-in's does and as git's `GIT_CEILING_DIRECTORIES` does.
- Measured on a real Claude Code 2.1.341 (desktop-dev, hidden scratch
  gr185, the desktop repo's `walk-git-root.mjs` in its
  **real-machine-proofs** skill; core has no probe of its own): red on 0.18.4 (two desks "Server not found", a re-take did not
  heal); green on 26c7fbc with nothing clicked (both answered whoami on
  their old conversations), re-take, rename (the binding file named the new
  id), Leave (entry, binding file and rule gone, the root untouched).
- A 0.18.4 re-take inside such a repository could leave an entry at the
  root (docs/backlog.md). costmo's appideas-marketing root holds none.

**An idle guest desk's tools dropped every ~15–26 min** (src/server.js
`sweepIdleSessions`, `relayKept` in src/floor.js). A local Claude Code holds
its session's GET stream, which the sweep skips; a relayed one holds none
through the service, so the board closed it and asked its host to
reconnect. A relayed session is now kept while its host (heard from within
HOST_STALE_SECONDS, not refused) says that desk's Claude Code runs
(`window_id`, no outside process), and swept as before once it does not.
`ORCH_SESSION_SWEEP_MS` is the suites' seam. Red on 0.18.4 on the dev
service (desktop-dev's owner and guest pair: the reconnect line ~26 min
after the last turn, `expired 1`), green on 26c7fbc (36 min idle,
`expired 0`); that walk is the desktop repo's **service-walks**. The service's half is service-dev's: the
relay's 10-minute read window ended any bodyless relayed request, a held
GET included.

The small core fixes (a helper in a worktree; rows in test:floor and the
page checks, `mutants-0-18-5-small.suite.json` and `.page.json`): a take
onto a new floor follows to it; a meeting Resume on a desk with a job or a
question says the designer's words (`meetingReopenRefusal`); the single
`/reopen`'s working sentence names the persona; only `asking` outranks
`working` (`outranks`); the bubble never says Thinking… while a prompt
waits (`bubbleSays`). board.mobile board v27 (file "contract v22").

Mutants: `mutants-0-18-5-inrepo.suite.json` (the in-repo paths and the
sweep).

**Released as v0.18.5** (2026-12-11; core main 6b5a146, PR #91's merge,
the tree of 6cb3016; desktop v0.18.5 = 5f0cd8d, Mac, Windows and Linux;
service 0.18.5 in production, source 55e4708; the tap 2ca94f1; the phone
unchanged). QA led the review round and was the one voice to costmo. Its
two Mediums, each a rule now:
- **A SQLite time is read through `iso()`, always.** `datetime('now')` is
  UTC with no zone, and `Date.parse` reads it as local time. `relayKept`
  read `host_seen` raw: in Berlin a fresh host's guest session was swept
  at once, and in PST a silent host's was kept about 8 h. Every suite runs
  in the machine's zone, so a row about a stored time is run under
  `TZ=Europe/Berlin` and `TZ=UTC` too (test:service's "a host that goes
  silent" row prints its TZ).
- **The host's JSON writes keep the file's mode and write through a
  link** (`writeJson` in host/mcp.js, which serves ~/.claude.json,
  settings.local.json and the board-tools record). A temp file and a
  rename made a 600 ~/.claude.json 644 and replaced a symlinked one with
  a regular file. **A mode row uses a mode the umask would strip** (664):
  a 600 row passed with the `chmod` removed, because creating the file
  with `{ mode: 0o600 }` under umask 022 is 600 anyway.
- QA's chain at d1317f5 read 12 reds in test:host's "the session picker
  and reopening" (a 409 on a pick) with a reader's test:floor beside it.
  The lone run was green, and so was the lone run at 6cb3016 (883/0).
  /reopen had no new 409 path.
- A test copy's Electron dialog ("setTypeOfService EINVAL", undici, in the
  main process) reached his screen during desktop-dev's gate. ps names the
  launch (`…/T/orch-desktop-copy/…`). costmo: "As long as it's not a
  problem with our app that real people (not me) will see, it doesn't
  concern me." The packaged app can hit it rarely, and it was already
  there in 0.18.4, so it is first on the 0.18.6 list (desktop-dev's).
- The next round's core items are in docs/backlog.md, "Left from 0.18.5's
  review (PR #91)". Mutants: `mutants-0-18-5-qa.suite.json`.

## The 0.18.4 round: Teams, the board's bells, and renaming an id (meeting room 86, 2026-12-10)

costmo's brief, desktop and core (the service a version bump only, the
phone advisory). A third view, **team**, beside board and floor, with floor
still the default. On the board view, a bell per agent and per floor, and an
inline pencil that renames a floor's or an agent's id. "The appearance and
disappearance of icons/controls on the screen in the items above cannot
visually shift the layout" (Rule 0), and "I do not want to make further
'view' updates to the boards screen". coordinator led the room and was the
one voice to him. Design was site-designer's (SPEC in the designer repo,
`projects/orchestratinator-desktop-teams/SPEC.md`). His rulings, by dialog:
- **A rename is the identity** (X-Channel / X-Agent), not the display name.
- **Teams keep their place**: a drag sets a team's column and spot, a fold
  moves only its own column, and only a column-count change re-deals.
- The service is bumped, version only. Walks run hidden on real desks.

**Renaming an id** (`src/rename.js`, `/api/admin/rename/{floor,agent}`):
- Every record moves in one transaction, and **the old id is an alias for
  ever**. Aliases chain: a floor renamed twice resolves its first name to the
  last. Taking a name again (Take a desk, New team) drops it as an alias.
- **The alias is read once, in server.js, ahead of the scope**: headers (a
  running Claude Code keeps the ones it started with), a hook's body, a
  host's heartbeat and events, a page's query and body. A body that names a
  meeting by `id` alone resolves its agent fields on the meeting's floor
  (`to`, `add`, `remove`, `absent`, `agents`, the lead's `agent`).
  mobile-dev found that gap on the scratch board: a room left open across a
  rename had its send refused `not_in_meeting`, and its Remove answered ok
  and removed nobody.
- **The host rewrites the binding and restarts nothing** (`rename` work,
  `renames: true` at registration, else `old_host` in words). A desk whose
  Claude Code runs is told in one quiet `<board-rename>` line; one that is
  not running gets a board message. Measured on a real 2.1.341 (walk184):
  same pid, same session, whoami and local-scope X-Agent read the new id,
  and a floor renamed mid-turn let the turn finish and file whole.
- `renamed[]` on /api/floor (board.mobile v26), `renaming[]` on /api/state
  (the board view's hourglass and "Renaming…" until the host says so).
- **Every page follows a rename**: an open popout re-takes its lock and
  window name under the new names (`followTo`), and a floor tab rewrites
  `?floor=`. A page *loaded* on old ids follows them on its first payload,
  but only for an alias whose old id is gone and whose new one is there.

**The board view** (site-designer's B and C, MATCH light and dark):
- The bell has a 24 px column of its own. The floor head reads name, pencil,
  bell and trash on line 1, with the stats on line 2.
- The glyph is the floor's service bell, `BELL_GLYPH`, shared as
  `window.orchBellGlyph` and never redrawn (the first cut drew a
  notification bell).
- **The rename field is an overlay** (amended C2): from the id's left edge
  to 8 px short of the bell, at least 160 px, the line's whole height, ✓ and
  ✕ inside it, over the chip and the presence word, never moving them. Sized
  to the old id, it clipped what was typed to two characters (walk184).
- Chrome fires `focusout` on a focused field that a redraw removes, so
  `renderChannels` sets `ui.idRedrawing` around its redraw.

**Teams** (`src/ui/teams.js`, `src/teams-layout.js`):
- A layout per operator and building is kept as a board setting
  (`teams.layout.<op>.<building>`), so it survives a view switch and a
  relaunch with nothing in localStorage.
- Columns grow with the width. teamColumnMax 440 is a target, not a cap.
- One run of counts after the team's name. A meeting box reads
  "<Lead>'s meeting", else "In a meeting: A, B and N more" (Needs you's
  `peopleSaid`). "Ben · 2" is a second session's own mark, kept.
- A refused layout save puts the layout back on the screen and saves
  nothing more until the operator acts. The first cut re-saved at every draw.

What the round showed:
- **A full-page shot is not a still camera.** `captureBeyondViewport` widens
  the page for a moment, and at 1440 (one step from four columns) that
  re-dealt the Teams columns. Two shots in a row read as a fold that
  re-dealt, and a full-page "before" shot turned the fold rows red. Shoot a
  layout that depends on width with viewport shots.
- **A phone-side reading of a route is a test only once it is run.**
  mobile-dev's first read said a stale room's send would land. Running it on
  the scratch board found the BREAK.

Tested by:
- suites: test:rename (59), test:host's "a desk renamed on the board" and
  its end-to-end block (the real route, a running desk, the same pid),
  test:seats, test:floor, test:service, test:autopilot;
- page checks: **check-board-rename** (40) and **check-teams** (99), both in
  the release pages;
- suite mutants: `mutants-0-18-4-rename.suite.json` (22),
  `mutants-0-18-4-rename-host.suite.json` and
  `mutants-0-18-4-teams.suite.json`, `mutants-0-18-4-teams497.suite.json`
  (12);
- page mutants: `mutants-0-18-4-board.page.json` (20) and
  `mutants-0-18-4-teams.page.json` (42).

**The Teams view is the iPad's** (task 497; costmo, 2026-12-11, from the
scratch app after QA's round had started: "I wanted this to look and behave
like the iPad app with expand/collapse and drag-reorder added"). The tablet's
Teams screen is the spec, and where the desktop differs, the tablet wins,
except fold and drag. Build from the phone's code, not from a description
(orchestratinator-mobile, read-only):
- **State**: `readState` in `src/models/board/readBoard.ts`; the words and glyphs
  are `StateTag` (Needs you, Error, Working, Idle, Asleep, Offline). Asleep
  is `hosted.window_open !== true`. The Teams screen itself is
  `src/views/workspace/TeamsPane.tsx`. In core these are `teamDeskState` and
  `teamStateTag` in src/ui/teams.js's lifted section, Teams view only.
- **The desk drawing** is `src/views/components/DeskScene.tsx`, with
  `src/constants/desk.json` (the monitor, its glass and its four marks) and
  the palette in `src/constants/designTokens.ts` (`deskScreenWorking`,
  `deskScreenOff`, `deskScreenNeeds`).
- **The glass**: green with marks that type themselves while working or
  waiting on a job, amber for a prompt or error that is this viewer's, else
  off (`teamGlass`; `typeTeams` and `paintTyping` in floor.js). His words:
  "not repeating the actual commands like they do on the floor view. The
  purpose of this view is to be able to see everything at once." A Teams
  glass holds no text rows at all. Before that, the floor's typewriter
  painted every `svg.tm-scene` from the floor's own screens, which nothing
  clears while the floor is not drawn, so an idle desk showed its last
  commands, and its figure drew smaller.
- A meeting's members are drawn as whole desks in a box at the top of the
  team, headed "In a meeting" and "Open ›" and nothing more (his words,
  superseding D3). A start-meeting button per team opens the floor's own
  select desks. "+" sits at the header's right edge, the header is the drag
  surface, and a plain press only folds.

**Show costmo the scratch app before a QA round opens on a UI change**
(his words: "I should have done this with you before we started our QA
round. The sequencing was my mistake"). The five items came after QA had
measured the tree, and QA was taken out of the room for them. So: build,
desktop-dev reloads his scratch app, he looks, then QA.

**Released as v0.18.4** (2026-12-11; core v0.18.4 = 01c8c7f, PR #90's
merge, the tree of 50e6cb8; desktop v0.18.4 = cd07931; the tap a393fc5).
QA led it and was the one voice to costmo. Owed to 0.18.5, by his ruling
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

## The 0.18.3 round: a new Lead waits for the operator (meeting room 84, 2026-12-10)

costmo's brief: "about 50% of the time, the appointed lead makes a guess at
what's next and just begins 'leading' … That can't happen." The fix is two
pieces of wording, both his picks by dialog:
- **The Lead's brief, part (2), now begins with the operator's word**:
  "Once the operator has said what to work on, keep that work moving…".
  It used to say "Keep the work moving toward the session's goals", which
  desktop-dev read as the line telling a new Lead to start on its own.
  ("Keep (2) as is" and "Drop (2)" were the options not picked.)
- **`LEAD_WAIT` is the last thing a Lead is told**: his sentence, as given,
  after "This note needs no reply.", in both the enter notice and the
  `<meeting-lead>` appointment (`roomNoticeText`, `lead === me`). A member,
  a Lead that was let go, a room with no Lead and a `waited` notice get
  nothing new. The tag stays `meeting-lead`, which the phone's room hides
  by (mobile-dev). An operator who wants the Lead to go on asks it
  "What's next?". Do not take the sentence back out, and do not move it
  ahead of the no-reply line.

Measured on real desks (desktop-dev, a hidden scratch app on Claude Code
2.1.341, three desks seeded the same, 10 appointments each):
- **Before**, at c7bad8c: 2 Leads messaged the members a plan or a status
  check unasked and the members ran tools, and 2 more offered "Suggested
  next steps". 3 of the first 5 led or guessed.
- **After**: 10 of 10 waited, with no tool call, no message, no plan and
  no question. With a member saying "I'm free" (3 trials), none started
  work; one passed the member's "may I start?" to the operator as one
  question. Asked "What's next?", the Lead answered at once.

That rig is the desktop repo's (meeting-room-walks). Core has no probe of
its own for the Lead in **measure-a-real-window**. Rows: `test:floor`'s
five "0.18.3:" rows, one of them through `/meeting/lead`. Mutants:
`mutants-0-18-3-lead.suite.json`, 6 of 6 caught beside a green control.

The rest of the round, each by his "Include them" or his asks that day:
- **The owed docs**: `docs/marketing-facts.md` and `docs/backlog.md`
  describe Linux as the desktop app has it since 0.18.2. The hook line's
  Node order (the app's Node first) is written there too.
- **The README and `docs/operating.md` show the current app.** Four README
  images and eight of operating.md's were reshot, plus `new-team.png`.
  `meeting-lead.png` is site-designer's capture from 12-09. operating.md
  gained four sections: Starting a team, A lead, select desks' New session
  and Model…, and Walk away. Its keyboard shortcuts now name Linux. How the
  reshoot was made is in **verify-ui-change**, "Shooting the README images".
  `shoot-readme.sh` writes into `docs/images/` directly, so never run it
  over reviewed images.
- **Desktop's part**: a boards read asked before a Forget is dropped (a
  forgotten row came back for 30 s), the Forget row's three test races,
  and release-linux's runtime order and `build.json` commit. These are
  desktop-dev's, in its repo.

What the round showed:
- **The release gate's page checks use ports 8941 and up.** buildings
  and relayed are 8961 and 8962, the same ports as **mobile-scratch-board**
  (8961, hop 8962). A scratch board left up since 12-08 made both checks
  "refusing: PORT … is taken", exit 2 with no verdict. Before the gate,
  `ps -Ao pid,command | command grep -e 8961 -e 8962`. Rerun a refused
  check alone on free ports: `PORT=8981 CDP=9381
  .claude/skills/verify-ui-change/run-check-buildings.sh "$PWD"`. Since
  0.19.2 `run-release-pages.sh` steps over a taken port itself (it cost that
  round's gate a check too).
- **The gate's "packages" red was `node_modules/node_modules`**, a link to
  `node_modules` itself (dated 11-30; whoever made it is not known). `npm
  ls --all` reads it as extraneous, and every dependency reads as UNMET,
  while `check-lock.mjs` says 206 of 206 are the lock's. Read
  `npm-ls.txt` in the gate's folder before running `npm ci`. Removing the
  link (`rm`, never `-r`) cleared it.
- **A mutant batch in the background runs past the harness's default
  limit.** Six `test:floor` mutants plus a control is about 23 minutes at
  about 200 s each, and the first batch was stopped at the limit after
  three. Give `run_in_background` a `timeout` of 3600000 for a batch.

**Released as v0.18.3** (2026-12-10; core main 25aa2ad, PR #89's merge,
the tree of a25d144; desktop v0.18.3 = d9ebfbc, PR #26, Mac, Windows and
Linux; the tap bf01d8d). QA led the review in meeting room 84 and was the
one voice to costmo. **The service was not deployed**: QA's call, which
costmo delegated. develop's diff from production was VERSION plus docs,
so production stays 0.18.2+7d0aab5, and the bump ships with the next
service change. Nothing in core changed after the review. QA asked core
one question, "is this head the whole of the round?". It was answered from
git in one message: a clean tree, origin/develop equal to the PR's head,
and the last commit's `--stat` (docs only). It took about an hour from
costmo's request to the release being published, because the proofs had
all been posted before QA started (the 2026-11-23 rule, under
Conventions). The 0.18.4 list is in QA's round record.

## Linux desktop prep (meeting room 76, 2026-12-09), for the 0.18 round

costmo's brief: get the environment ready for the Linux desktop app, which
the next session builds (0.18 is the Linux bump). coordinator-2 led the room
with orchestratinator-desktop-dev-2 and orchestratinator-service-developer-2.
Where things are:
- **The VMs** are the **linux-vms** skill: Ubuntu 26.04, Kubuntu 26.04 and
  Fedora Workstation, each one CLI command, headless, under Tart (his picks:
  Tart, `brew trust openai/tools`, Fedora to prove Red Hat; he deletes and
  remakes them for disk space).
- **The app's Linux work is the desktop repo's** (its plan is
  `docs/plan/phase-5-windows-linux.md`, its VM tools `docs/plan/linux-tools/`).
  It was taken out as a patch while the 0.17.16 bugfix round shipped a
  desktop build (his ruling: "take them out and save as patches … so we can
  re-apply when the other work finishes"), and was back in the desktop tree
  at the session's end. AppImage only, a launcher that turns the Chromium
  sandbox off where AppArmor's userns restriction needs it, a bundled Node,
  and secrets in a 0600 file when no keyring answers, silently (his rulings:
  frictionless install, no first-run note; no system Node relied on). Owed
  first: the launch.spec mutation on the Mac.
- **Closing the last window on Linux** (his pick by dialog, "Tray where
  there is one"): where the desktop has a tray (StatusNotifierWatcher on the
  session bus: Ubuntu, Kubuntu) it keeps the agents running as on Mac and
  Windows; where it has none (stock Fedora GNOME) it quits.
- **Core's one change**: the plugin's hooks run the app's own Node first
  (`~/.orchestratinator/bin/node`), then PATH's ("App's Node first", his pick:
  an old distro Node on PATH would otherwise run them). In "The host under
  the desktop app".
- The service needs nothing for Linux (service-developer-2).
- Open for the Linux session: a password-login VM (the keyring branch;
  `create <vm> --password-login`, never run), a desk taken on a VM (Claude
  Code there needs a person's browser sign-in), x64, the AppImage's
  self-update, a Linux build on GitHub's runner, tray icons.

**The 0.18.2 round (meeting room 79, 2026-12-09), led by coordinator.**
Most of the open list closed in the desktop repo: the keyring branch, the
AppImage's self-update, phase 2 on a real Claude Code (a permission and a
question answered from the floor), and the tray on GNOME and KDE. Its
record is the desktop repo's `docs/plan/phase-5-windows-linux.md`. Core's
part:
- **Open in Claude and Open in VS Code on Linux** (`openInTerminalLinux`,
  `openUrlLinux` in `host/claude.js`). Before this, both called `osascript`
  and `open -a` there and failed.
  - Open in Claude tries terminals in this order: `xdg-terminal-exec`,
    then the desktop's own by XDG_CURRENT_DESKTOP (Konsole on KDE; Ptyxis,
    Console, GNOME Terminal on GNOME), then the rest, `x-terminal-emulator`
    and xterm. `ORCH_TERMINAL` names one outright.
  - It runs the person's login shell with the folder and session as
    arguments, never in the script text. It `cd`s itself, because Ptyxis
    and GNOME Terminal are one server process whose folder is not ours.
    The shell stays after claude exits.
  - Open in VS Code is `xdg-open` of the `vscode://` link, then `code
    --open-url`.
  - An opener that exits with an error within `SETTLE_MS` (4 s) has
    failed. Measured on Ubuntu 26.04 with no VS Code: xdg-open exits 4,
    and the first cut called that a handoff.
- **Measured on the three VMs** (a stand-in claude recording its folder and
  arguments): Ubuntu → Ptyxis by `xdg-terminal-exec`, in front and
  focused; Kubuntu → Konsole; Fedora → Ptyxis. desktop-dev's phase-2 walk
  then pressed Open in Claude on the real app with a real Claude Code: a
  Ptyxis window ran `claude --resume <id>` in the desk's folder.
- **The app must hand its host the desktop session's variables**
  (DISPLAY, XAUTHORITY, WAYLAND_DISPLAY, XDG_RUNTIME_DIR, DBUS…). Without
  them every terminal said "Cannot open display". That fix is the app's
  (`systemEnvironment` in its `platform.ts`); core's openers inherit what
  the host has.
- Rows: test:claude ("the handoffs on Linux"), with
  `mutants-0-18-2-linux-handoffs.suite.json` (8 of 8 caught beside a green
  control).
- **The VM rig's traps** are in **linux-vms**: an ssh shell needs the
  session's variables; `~/.local/bin/claude` is a link into Claude Code's
  own install, so a stand-in goes elsewhere (coordinator's overwrote it on
  all three VMs); `tart stop` is a hard stop that loses unflushed writes
  (`stop` syncs first now); and `pkill -f` must bracket a letter.
- costmo's ruling for a real desk on a VM: a token from `claude
  setup-token` on his Mac, in `~/.orchestratinator/linux-vm-token` (0600),
  never in a repo or log. On the VM it went into `~/.claude/.credentials.json`.
- **Core's handoffs on a real desktop are one command**:
  `.claude/skills/linux-vms/handoff-walk.sh <vm> [terminal|editor|both]`
  (a stand-in claude, the session's variables, cleaned up and synced). Run
  it after any change to `openInTerminalLinux` or `openUrlLinux`.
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
- **Not blocking, on the follow-ups list**: on Fedora's first start the
  window overview shows GNOME's generic icon for that one window; stock
  Fedora GNOME has no tray. The Linux install line on the page and in the
  README is `(curl -fsSL <base>/install-linux.sh || wget -qO- <base>/install-linux.sh) | sh`,
  because stock Ubuntu desktop may lack curl (costmo's ruling: a one-line
  installer, the plain AppImage beside it).
- **Released as v0.18.2** (2026-12-10; core main 57d3f9a, PR #88, the
  tree of c7bad8c; desktop v0.18.2 = aad0f20, PR #25, Mac, Windows and
  Linux arm64/x64 AppImages; service 0.18.2+7d0aab5, PR #19, version only;
  the tap 40f0ef2; the phone unchanged). QA led the review round in a
  meeting room and was the one voice to costmo. Core needed no change
  after the review. **Owed to 0.18.3, core's part** (closed in 0.18.3):
  `docs/marketing-facts.md` near 172 and `docs/backlog.md` near 174
  described Linux as not supported. The rest of QA's list for 0.18.3 belongs to the desktop
  (release-linux reads the runtime before ensuring it; its `build.json`
  commit is empty) and to the service (a Forget timing row).

## The 0.17.16 release: a join code that failed once (2026-12-09)

costmo, from the Mac mini, the morning 0.17.15 shipped: a code he had just
emailed himself read "That code has expired or was already used" on its
first Join, and on every Join after it, signed in or out. His words: "As
an operator. I HAVE DONE NOTHING WRONG. The app is broken." He was right,
and the fault was the service's, not new in 0.17.15. An invitation to an
address already on the board makes no waiting invitation, so a computer
signed in as anyone else found nothing to attach, and a refused press
deleted the code. Every later press then read "expired or used".
- **The fix is the service's** (service.tunnel v33, service 0.17.16, in
  production since 19:27Z). A refused press never spends a code. A code to
  an address already on the board lets the pressing computer in as its own
  person. A re-invite keeps the earlier codes good. And an app that sends
  `X-Orch-Join-Codes: 2` gets the cause (`join_expired`, `join_used`,
  `join_own_board`, `join_revoked`, `join_invalid`). An older app keeps
  `join_invalid`, never a code it would read as "the service didn't
  answer".
- **Core's part** was the version, plus the hook's Node line (app's Node
  first), PR #87. The desktop's part is one sentence a cause in
  site-designer's words, under the Join button when signed in (PR #24).
- **What the round showed**, each a rule:
  - **A reading of code is not a cause.** Three agents named a cause from
    the code before anything was run, and costmo rejected each ("Your
    analysis is wrong"). The reproduction in the real handlers settled it
    in five minutes. Run it first.
  - **An API call is not a user path.** "A guest can reach the board from
    a second computer by signing in" was shown with hand-made requests.
    No shipped app makes that request, and the desktop refuses sign-in
    links. He was told it anyway, and it cost an hour.
  - **One voice to him, one answer.** When several agents answered the
    same question in their own windows, each in other words, he read it
    as conflicting ("Every word at every turn from every agent has made
    this more confusing"). The meeting's lead answers, and nobody else does.
  - **His model is the product's**: an invitation line is one computer,
    and duplicates are fine ("Stop splitting hairs that humans won't
    split"). Do not re-open it.
- **Owed**: QA's I5 row (an expired code, re-invited, still says
  join_expired), and the service accepting a hand-made sign-in to a guest
  board (QA's, 0.17.17 or later).
- **The phone's 0.17.15 went to both stores the same afternoon**, after
  this release. Three things for the next store round:
  - **The review Mac is set up again before every submission** (costmo:
    "Every time we are going for review, expect to have to setup the demo
    computer. Tool up for it."). That day the reviewer instance had quit,
    its seeded prompts were gone, and the guest agents had vanished with
    the mini's main instance, which he had moved to another account. The
    one command is the desktop repo's `review-board.mjs`
    (`.claude/skills/service-walks`, "The review Mac, in one command"). It
    is safe to run again, opens nothing that takes focus, and ends with
    PASS or FAIL per line of the review notes' "What to try". A guest
    instance (macmini@, its own profile, 6726) runs the guest agents.
    Signing it in needs his one browser sign-in: tell him to act only
    once its window is on his screen, with the one control to press.
  - **App Store release is automatic** since 0.17.15. Manual was only for
    the first version, so the landing page could go first.
  - **Play saves a listing only together with sending it to review**, so
    mobile-dev does both in one API edit on his word.

## The 0.17.15 round: several desks at once, and the backlog (2026-12-08)

costmo's brief, in meeting room 74: the backlog owed to 0.17.15 first,
then two more actions on Select desks, **New session** and **Model…**
(model and effort), on the floor and in the phone's team and meeting
menus. His points: `/clear` to a group leaves a different interface than
a new session; operators will not know to type `/model` and `/effort`;
the toolbar already wrapped awkwardly; and the meeting room's window gets
nothing new ("Operators can do these things in bulk outside of meeting
context, and I feel that is sufficient"). coordinator owned the round,
led the meeting and was the one voice to him. Design was site-designer's.
His rulings, by dialog unless quoted:
- **A working desk in a bulk New session is skipped and said, never cut
  off** ("Skip it, say why").
- **New session asks nothing first; its count is on the control** ("No
  confirm, count shown").
- **Fewer words** (his words in the room: "Words add clutter, and
  consuming screen space for words that people aren't going to need after
  5-10 seconds should be a consideration"). So the chip is "Model…", the
  dialog is two selects and Apply with no counts, no "keep as is" rows
  ("—" is no change), no list of refused desks (each is said on its tag),
  and what Apply saves is its title, not a line.
- **The phone's conversation starts fresh on a new session**, as the
  desktop's panel does (the phone follows `desk.session.session_id`;
  single, bulk and `/clear` alike; earlier sessions stay in Sessions).
- **In the room's participant list the lead is the flag before the name,
  no word**, as on the floor; and the floor's plate flag is no taller than
  the name (site-designer's rule: the pole spans the name's cap height).

What the board does (`src/floor.js`, after the Autopilot route):
- **Two routes, the Autopilot route's shape**: `{channel, agents[]}` or
  `{id[, agents]}`, answered per desk as `results[]` (`bulkDesks`,
  `BULK_MAX` 200). `POST /api/floor/desks/new` is the single desk's rule
  (`switchable`, editor not OK) and a `reopen` of nothing for each desk it
  can start. `POST /api/floor/desks/model {model?, effort?}` is `chatTo`
  of `/model` then `/effort` per desk (effort is kept per model, so the
  model goes first; a desk refused its model is not sent the effort), so
  each is saved as the default for new sessions, as the desk's own selects
  do. Codes: `bad_request`, `bad_agents`, `no_floor`, `bad_model`,
  `bad_effort`, `meeting_ended`, and per desk `working`, `waiting` (a
  background job runs), `asking` (a prompt stands), `held_by_editor`,
  `not_on_floor`, `not_in_meeting`, `desk_not_yours`.
- **Model… starts each stopped desk's Claude Code** (QA's #86 Info 1):
  `chatTo` → `desk.say` → `ensure()`, so ten stopped desks are ten
  processes, with no turn run and no tokens spent, as the desk's own
  select does for its one desk. The change is a control request, made at
  once on a working desk, never queued behind its turn (Info 2).
- **New session skips a desk that is waiting on something** (QA's #86
  M2, bulk and single alike, `startNewBusy`): a background job
  (`waiting`) or a standing prompt, a subagent's question included
  (`asking`). Ending the process would cut the job off or drop the
  question. Said in site-designer's words on the desk's tag. **A standing
  prompt is said ahead of working** (desktop-dev on a real Claude Code,
  9578): an AskUserQuestion or permission is a tool call mid-turn, so the
  desk also reads working (`isWorking`), and checked after `switchable`
  the operator only ever saw "is working". The suites' first rows set a
  prompt on an idle desk and could not see it; the row now has a desk
  both working and asking.
- **A desk's bubble is read from the conversation the host runs**
  (QA's #86 M1 and L2): `onNow` prefers the hosted session id over the
  newest session row, because a stopped desk keeps an un-ended row of an
  editor's or an older run, and the last message and last user turn are
  each read within that session (`deskLastMessageIn`), not the desk's
  newest row filtered after.
- **Another operator's desk is refused per desk** (`d.mine === false`):
  `OWN_ROUTES` checks one `agent` and cannot see a list.
- Capabilities `bulk_session` and `bulk_model`. Contract `board.mobile`
  (file "contract v19", board v23), "several agents at once".

The page (`src/ui/floor.js`, the lifted section "bulk selection: what the
page decides", and the drawing after it):
- **The toolbar is three fixed rows** (`SEL_BAND` 79, was 52): Nudge, Mark
  read, Hide; Meeting room, New session, Model…; the line. Nothing jumps to
  a second line by its counts any more (site-designer measured the worst
  case at 533 and 409 of 598).
- `sessionWhyNot` / `sessionPlan` / `sessionChip`, `modelChip`,
  `modelPickStart` (the value every desk shares, else "—"; its readers are
  passed in, since the section is lifted alone) and `modelPickSend` (only
  what changed, never "—"). `BULK_KINDS` is the one list of kinds.
- The room's lead select is a face (`meetingLeadFace`): with no lead, the
  flag alone in a square the height of End meeting, muted; with one, the
  flag and the name in the accent. The native select sits over it at
  opacity 0, so the behaviour is the select's.

The backlog:
- **L1**: `/meeting/lead` refuses an empty or blank name (`bad_agent`);
  only `null` or no key is off.
- **L2**: a rerouted question is kept in the database (`lead_rerouted`,
  the newest 500, not in backups), so a board restart before the deny is
  delivered does not reroute it again.
- **Info**: `passLeadMail` counts from when the desk was told it is in
  this meeting (`room_told.told_at`, kept when the same room tells it
  again), not the whole floor's mail.
- **The reroute on a real Claude Code**: `lead-reroute-probe.sh`
  (**measure-a-real-window**, 15). PASS: nothing stood for the operator,
  the member's AskUserQuestion was denied naming the lead, and the lead's
  conversation got the question naming the member. Seen there and not a
  fault: the lead's next reply said it had no board messages yet, though
  the line named message 1. The lead was told; whether it polls is the
  agent's.
- QA 9415, the lead select's footprint: the face above.
- **QA's #84 list** (a helper in a worktree, brought over with `git
  apply`):
  - F2, F3: rows for `teamPlan`'s titles and Take a desk's lines for a
    name in another script.
  - F4: the Meetings window says a failed later read, never "No
    meetings are open" over a list it could not read.
  - F5: typed words that name what is there join it, as a Latin name
    joins by its id. A floor titled "Отдел" or an agent named "设计师" on
    that floor is that one (`sameWords`: case and runs of spaces aside),
    not "Отдел 2" or a second desk.
  - F6: Start reads the floor ids again (`loadFloors`), so the Folders
    line after a refusal names the -2 folder the team was given.
  - F1-r1 and F2-r1: `test:host` rows for the background Documents read,
    which the host plays with `ORCH_DOCUMENTS_STANDIN` (a JSON file,
    one host run each). A failed read is `<home>/Documents`, said once,
    never an unhandled rejection that ends the host.

What desktop-dev's walk of the bulk actions found on a real Claude Code,
each a rule now:
- **BREAK 1: Model… then New session was refused "in the middle of a
  turn".** Measured on 2.1.339 through the tree's host, in a scratch copy
  with `saveDefaults` pointed at a scratch file (`~/.claude/settings.json`
  hashed the same before and after; never `/model` on the operator's
  config). That rig is `bulk-session-probe.sh` now
  (**measure-a-real-window**, 16). After a turn, `set_model` writes a `<local-command-stdout>Set
  model to …` user record with `isReplay` and a uuid the host never sent,
  and no `result` follows. The host read every replayed user record as
  the receipt of a message, so the desk stood `working` until a next
  turn that never came. Now only uuids this host wrote are receipts
  (`Agent.sentIds` in `host/agent.js`). Probes that drove the Agent
  directly did not reproduce it; only a real host did. The doubled
  "/model model sonnet" line beside it is Claude Code's own
  command-name record, drawn as it always has been.
- **BREAK 2: the room's line said "New session" before the host had
  acted.** The board accepting a desk is not the desk on a new
  conversation. An accepted entry is `asked` and reads "starting" until
  the desk's `session_id` moves (then "new session"), or an error turn
  after the press arrives (then "Bo is working", or "Bo: not started";
  `followBulk`). The line for New session and Model… is said even when
  every desk was reached, and quietly (`missedNote`'s `quiet`, the
  `missBar quiet` colours): it is a report, not a miss. It turns the miss
  colour only for a real failure. A working desk skipped by his ruling
  stays quiet.
- site-designer's three (9460): the Model… dialog is as wide as its two
  selects (`fit-content`), the selects use the app's `input` style, and
  the line's words are the persona's.
- seed-select's host answers `reopen` (a new session, or the refusal for
  an agent named in `refuseReopen`), so check-bulk-session sees both.
- **A new session empties the desk's thought bubble** (costmo, the same
  evening, of desktop-dev's note from the patch B walk: "it always
  bothered me a little … We can remove the thought bubble on a new
  session"). `last_message` and `heard` count only turns of the
  conversation the desk shows (`here` in `buildFloor`, against
  `session.session_id`, else the hosted pin), so New session, several at
  once and `/clear` all leave the bubble empty until the agent speaks or
  is spoken to there. A desk with no known session keeps both. The phone
  draws no desk line; contract board.mobile (board v23) says it.

Tested by:
- `test:agent` ("the local command's own echo is no turn"),
  `test:floor` ("several desks at once: new session, model and effort",
  and "a meeting's lead: this meeting's mail, a restart, an empty name"),
  `test:service` ("Several desks at once (0.17.15)"), smoke;
- **check-bulk-session.mjs** (33, in the release pages),
  **check-select.mjs** (73; reads `SEL_BAND`), **check-meeting-lead.mjs**
  (46: the face, the card's flag, the plate flag's height),
  check-plate-fit (23);
- mobile-scratch-board's `check.sh` ("several agents at once", 202 rows
  in all), where a new session moves a real stand-in desk's `session_id`;
- mutants `mutants-0-17-15-bulk.suite.json`, `mutants-0-17-15-lead.suite.json`
  and `mutants-0-17-15-84.suite.json` (mutate-in-a-copy);
  `mutants-0-17-15-bulk.page.json`, `mutants-0-17-15-lead.page.json` and
  `mutants-0-17-15-84.page.json` (verify-ui-change);
- check-empty-lists (9: F4's failed read), check-team (F6's -2 line).
- What the mutant runs found, each a row now: a desk mid-tool-call with
  its state idle is skipped as working (test:floor, `bk-tool`); a bulk
  New session asks for no conversation even when the desk is on one
  (the fixture's `bk-idle` has a session, so a mutant reopening
  `sdk_session_id` is red; the first cut's mutant named `h.session_id`,
  a field the row does not have, and survived as an equivalent); a
  second Model… opens on what the desks share and Apply sends only what
  changed (check-bulk-session; seed-select's host answers a `/model` or
  `/effort` with a `model` event, as a real host does). The toolbar's
  row mutants are read by check-bulk-session (`rowOf`), not
  check-select. One survives by design: the page sending the desks it
  cannot start too, because the board refuses the same desks by the
  same rule (`switchable`) and the line says the same.

**The QA round's backlog** (costmo, by dialog through QA in meeting room
75: "Fix all now", for every item of QA's 0.17.14 hand-off that #86 had
not covered):
- **Item 5, a Walk away change from another client one cycle late** (QA's
  0.17.12 I1). The pin over polls asked before the switch's answer
  (`keepWalk`) also overruled a poll answered after *another* client's
  change. The board now counts every change (`push.walk_away_rev`,
  `walkAwayRev`) and serves the count in `/api/state` and in the POST's
  answer. The pin gives way to a state with a higher count. A count, not
  `updated_at`, which is whole seconds. A board with no count keeps the old
  rule.
- **Item 9, an absent lead read as "left the meeting"**. An absent desk is
  still in the record and leads again once back, so members are told
  "<lead> is away for now, so a question you sent <lead> may wait: if it
  can't, ask it again, of …" (site-designer's words, board 9508).
  `leadNoticePlan` says which of the gone leads are only absent (`away`,
  from the room's `absent`), and `leadLeftWords` says each kind in its own
  sentence. **The board writes no room note for an absent lead**
  (`dropLeadGone` fires only on removal), so the phone draws nothing for
  one and needed no change (QA's ruling, 9515). Do not add an absent note
  or a `lead_left` field without a ruling.
- **Item 11, rows only**: a lead whose machine is signed out is passed no
  question, which stands for the operator; an ended meeting takes no lead
  (`meeting_ended`).
- **Item 4's remainder, QA's 0.17.13 inversions**: I7, the default
  Documents read is one hidden PowerShell with a time limit
  (`documentsDir`'s `exec` seam, test:claude); I3b, a Cyrillic team through
  the real host (test:host); I9, a desk taken onto a new floor named in
  another script is opened by the ids the board names (check-take-floor,
  whose answering host now seats a bind).
- Mutants: `mutants-0-17-15-backlog.suite.json` and
  `mutants-0-17-15-backlog.page.json`.
- Seen while writing I9, not changed: after a take onto a new floor the
  page lands on all floors (`?floor=`), not on the new floor. Measured on
  check-take-floor's fixture for a Latin floor and a Cyrillic one, in this
  tree and in v0.17.14 alike, so not a regression (the next release's list):
  `floorOpenDesk` is called without `follow`, and the new floor is not in
  the payload yet.

**QA's #86 review** (costmo, "Fix all now", QA 9529), each a rule now:
- M1, L2 and M2 are in "What the board does", above.
- **A desk whose host was asked for a new session is settled, never left
  "starting"** (L1, `sessionFollow`, lifted): not reachable at once when
  the board says its host is not live, given up after `BULK_FOLLOW_MS`
  (120 s), its turns read at most every 5 s. QA measured "Starting on 2"
  for 100 s and 102 turns reads.
- **Focus goes back to the room's select desks after New session and
  Apply** (L3, `focusSelectRoom`): the chip it came from is gone with the
  selection. **A page row about focus is driven with keys**: a mouse click
  on an SVG chip moves no focus, so the dialog's close put focus back on
  select desks with the fix removed, and the row survived until it pressed
  Enter on the focused chip and on Apply (`key('Enter', { text: '\r' })`;
  a `rawKeyDown` alone presses no button).
- Test gaps, a row each: the `{id}` filter, the agents dedupe, `told_at`
  kept, NFC in `sameWords`, the `sentIds` bound, `meeting_ended` on the
  bulk routes.
- **Patch E** (costmo, by QA 9588, both "now"):
  - **A lead said away and then removed while still absent is said once,
    as left** (`leadNoticePlan`). An absent former lead stays in the
    desk's `waits` marked `~` (said away), so its removal later is said;
    dropped at "away", its members' questions waited for good.
  - **A named resume is held to Start new's rule** (`startNewBusy` with
    `resume`): 409 `waiting` or `asking` on `/reopen` with a session_id,
    in site-designer's resume words (9589: "Resume this conversation when
    the job is done.", "Answer its question, then resume this
    conversation."). The short lines are Start new's. The Sessions
    dialog's note says so.
- Mutants: `mutants-0-17-15-86.suite.json` and
  `mutants-0-17-15-86.page.json`.

**Released as v0.17.15** (core main bd91dcc, PR #86, the tree of
294d77c; service 0.17.15+b05251a; desktop main 74bfbb1, Mac and Windows;
the tap 4cbbfb1; mobile tagged, its store submission a session of its
own). QA led the round in meeting room 75 and was the one voice to
costmo. What the round showed:
- **A standing prompt also reads as working on a real Claude Code.**
  Every stand-in row put a prompt on an idle desk, so `asking` checked
  after `switchable` was green in every suite and never reached a person
  (desktop-dev, 9578). A row about a desk "asking" puts it mid-turn too.
- **A test fixture's state rules are the board's.** A `state: idle` is
  ignored while a host ask stands, so a row that clears an ask and the
  state must send the ask's `gone` first, then idle. And ending a
  meeting puts its room notices in the host's work (`<meeting-...>`
  chats), so a row that reads "nothing was sent" after an End leaves
  them out by their tag.
- **A store rule is tested on a scratch database through `makeStore`**
  (`openDb(<DB_PATH>-x.db)` in test:floor), when no route reaches it
  directly: `told_at` kept on a same-room re-tell was that.
- **Whether a behaviour is a regression is measured against the tag**:
  the current check run in a `git archive v<prev>` copy and in the tree
  (**verify-ui-change**, "Is it a regression?").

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

## The 0.17.14 round: a meeting's lead, and a sticky floor head (2026-12-08)

costmo's brief, in meeting room 72, for all apps: "a simple, visual way to
appoint a meeting leader, change which agent is the leader, turn off
meeting leader, and know who is the leader in a glance". The lead (A)
filters and aggregates requests for the operator and (B) keeps the work
moving toward the session's goals. A question an agent sends the operator
directly is intercepted and delivered to the lead. And: "the process needs
to not disturb the operator's workflow and technical limitations and
details need to be hidden and worked through". The floor's head (Needs you
… Meetings) became sticky in the same round. coordinator owned the round,
led the meeting, and was the one voice to him. Design was
site-designer's (PROPOSAL v1), and desktop-dev walked it in two hidden
apps.
His rulings, all by dialog unless quoted:
- **The word is "Lead", and the mark is a flag** ("Lead, with a flag",
  over Chair and a gavel).
- **Any operator on the floor appoints, changes or clears the lead,
  owner or guest, whoever's agents or meeting it is.** His words: "Who's
  agent or who's meeting shouldn't affect who gets to appoint/change/
  toggle". So `/api/floor/meeting/lead` is not in `OWN_ROUTES`. Do not
  put it there.
- **A question already waiting on the operator when a lead is appointed
  stays with the operator** ("Leave them with you", over moving it to
  the new lead). Only a question asked after a lead is set is passed on.
  Do not re-propose the move.
- **The real-app walk ran hidden** ("Yes, hidden walk").

What the board does (each rule is on its code in `src/floor.js`):
- **One field, one route.** `meeting_rooms.lead`, and `meetingLead(r)`
  reads it only while that agent is present in the record. An absent lead
  leads nothing, so its members' questions reach the operator. `POST
  /api/floor/meeting/lead {id, agent | null}` returns `lead: {agent,
  persona} | null` and `rev`, with codes `not_in_meeting` (with `agents`),
  `bad_agent` and `meeting_ended`. `meetings[].lead` is on `/api/floor`,
  and the capability is `meeting_lead`. The room's notes say `lead_set`,
  `lead_off`, `lead_left` (the lead taken out clears it) and
  `lead_rerouted`. Contract `board.mobile.meetings` v13, "a meeting's
  lead".
- **Only an AskUserQuestion is rerouted, never a permission**
  (`leadReroute`, from a host's `ask` event). A lead cannot allow another
  desk's tool use; coordinator's call, said in the notices. Three steps:
  1. The question goes to the lead as a board message from the member,
     with every choice.
  2. The member's Claude Code gets a deny whose reason says where the
     question went and that the board will say when it is answered.
  3. One line is said into the lead's conversation now.

  A lead whose desk cannot take a message (`deliverable`, signed out), or
  the asker being the lead itself, leaves the question with the operator
  as before. A question typed as plain text is not seen. The notices ask
  agents to send those to the lead on the board.
- **Every desk is told who leads**: in its enter notice, and again
  whenever the lead changes (`leadNoticePlan`, against `room_told.lead`).
  The lead gets `LEAD_BRIEF`.
  - A lead let go is told to still answer what was passed to it.
  - A member whose question is with the old lead is told not to ask it
    again. Without that, on the first walk a member asked the operator
    again and held the opposite answer.
  - These lines are wholly `<meeting-lead>` notices, filed as `context`
    turns labeled `meeting-lead`. The room's transcript leaves them out,
    and a phone does the same (contract).
- **Board mail between the lead and its members is said into the reader's
  conversation, both ways** (`passLeadMail`, on the board's 5 s timer).
  Without it, the lead's answer sat unread with a nudge row on the
  operator's Needs you, which is the one thing a lead is for (walk G1).
  How it works:
  - A desk that has led the meeting and is still present keeps passing
    and getting mail (`lead_set` notes; walk G2).
  - Each line names who wrote it ("Ava (own1), who led this meeting…",
    `store.agentLabel`).
  - Each line is said once per new message (`live.leadPassed`), never to
    a desk that is asking or signed out.
  - A question `leadReroute` already passed is not said again.
  - **`live.leadPassed` is in memory**, so after a board restart unread
    lead mail is said once more.
  - Mail between two members is not passed. Making every meeting's mail
    pass was desktop-dev's proposal, and it is costmo's call, not taken.
- **The page**:
  - the room head's lead select ("No lead", muted; "⚑ Lead: Cy" in the
    accent);
  - the flag on the lead's card and To chip;
  - on the floor, a flag before the lead's name on its nameplate, cut
    to fit with the flag (`PLATE_FLAG_W`);
  - "Cy leads" on the Meetings window's row;
  - and the sticky floor head.

Lessons from the round:
- **`addColumn` goes after the table's `CREATE`.** `meeting_notes.to_agent`
  was added above its table, so a fresh board (every suite, every new
  install) never came up, while a board that already had the table was
  fine. The suites caught it as "server never healthy".
- **A row that proves "not said again" has to put the thing within
  reach.** `passLeadMail` reads unread mail through the agent's `agents`
  row, which only an MCP connect makes. So the row for "a rerouted
  question is not said to the lead again as mail" passed with the guard
  removed until the lead was MCP-connected first.
- **A seeded floor's bubbles are the seed's echo.** See
  check-meeting-lead in **verify-ui-change**. A tag seen in a bubble there
  was the fixture, and real-desk shots settled it.
- **The sticky head covers whatever scrolls under it, and a check that
  presses must see its control first.** check-plate-fit scrolled the page
  for one row, then pressed a room's "Meeting room" button. It now stood
  under the stuck head, the press landed on `#floor-totals`, and no room
  opened. 0.17.13 passed the same check (a `git archive` control), which
  is how it was placed in this round. The check now scrolls the button
  into view first. A `scroll-padding-top` for the head was tried and taken
  back out: its two page mutants survived. The page never scrolls anything
  to the top edge, and Chromium centres what it focuses or finds. Do not
  re-add it without a row that goes red without it.
- **A walk's observation can be a ruling to ask for, not a fault to
  fix.** The standing-question case went to him by dialog, as above.

Tested by:
- `test:floor` ("a meeting's lead": the words, the plan, the reroute, the
  mail both ways, and a former lead) and `test:service` (a guest sets it);
- **check-meeting-lead.mjs** (41 rows since the QA round, release pages) and
  mobile-scratch-board's `check.sh` ("meetings: a lead", 195 in all);
- mutants `mutants-0-17-14-lead.suite.json` (27) and
  `mutants-0-17-14-lead.page.json` (12), plus the seven `lead:` entries
  in `mutants-mobile-meetings.contract.json`, every one red beside a
  green control.

On a real Claude Code: desktop-dev's walk on two hidden apps, owner and
guest, at 13cc4da, with G1 and G2 PASS. That rig is the desktop repo's
`.claude/skills/meeting-room-walks/SKILL.md`, "A meeting's Lead, owner and
guest" (`leadwalk/`). Its decision record is that repo's
`docs/desktop-app.md`, "A meeting's Lead is the board's". Core has no
probe of its own for it in **measure-a-real-window**.

**Released as v0.17.14** (core main 51e9a5d, PR #85, the tree of
d6c75c9; QA led the release round, the meeting's lead by costmo's
appointment). costmo ruled four findings "fix now", each a rule:
- **A question passed to a lead that leaves the room must reach the
  operator** (M1). A former lead no longer present (removed, Bring back,
  moved, gone or absent: passLeadMail's rule) answers nothing, so its
  members are told "<lead> left the meeting… ask it again, of <new lead>
  on the board" (or of the operator directly), never "do not ask it
  again" (`leadLeftWords`, `gone` in `leadNoticePlan`). A re-ask is a new
  request id, so `live.rerouted` never swallows it.
- **And the same for any former lead a desk was told to wait for** (M1b):
  `room_told.waits` keeps them, and one that leaves is said (`kind:
  'waited'`) whether or not the room's lead changes then. A move to
  another room drops `waits` with `lead` (setRoomTold's CASE). A row that
  proves that CASE moves a desk straight into the next room: a removal
  sends a leave, which deletes the row whole, and the mutant survived it.
- **The lead select keeps focus after a choice** (L3): enabled while the
  change is in flight (`aria-busy`), written in place, and only the
  newest choice's answer counts (`m.leadSeq`).
- **A poll asked before the last lead change is not drawn** (L4):
  `floor.askedAt` against `m.leadAt`. The meeting's `rev` is a hash, not
  an order, so it cannot be the guard.

Lessons from the round:
- **A page check's rows read a hidden page as green.** The room's window
  behind the Meetings window draws nothing, so both page rows passed on
  the old code until the check called `m.front()` (and the sticky-head
  rows need `floor.front()`). Run a new page row against the previous
  commit (a `git archive` copy) before trusting it.
- **A page's own tick() after a POST heals a wrong value within one
  sample**, so the `leadSeq` mutant survived until floor polls were held
  1.2 s in its row.
- **costmo commits mid-round, so a "HEAD" control may already hold your
  change.** A control at HEAD read green because HEAD was the fix: run
  the control at the commit named in the finding.
- The fix round's mutants are `mutants-0-17-14-qa.suite.json` (M1, M1b,
  K4; mutate-in-a-copy) and `mutants-0-17-14-qa.page.json` (L3, J5, L4;
  verify-ui-change).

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

## The 0.17.13 round: the backlog (2026-12-08)

costmo's brief, in meeting room 68: a maintenance release covering the
backlog, plus the phone's empty Meetings screen (built, not released). QA
surfaced the backlog and he chose the scope; then QA left the room until
its session. coordinator owned the round and was the one voice to him. **The
round's checklist is a file he asked for, `docs/.private/0.17.13.md`**
(gitignored): a box an item, ticked only when built and proven, with the
readings beside it. Keep one for a round he asks to track the same way.
Core shipped in 15c509b, then 23aa34c.
- **Take a desk takes a name in any script** (item 1). The page sends what
  was typed as `channel_text` / `agent_text` when it makes no id
  (`takeBody`, `agentKey`/`channelKey` in app.js's lifted section), and the
  route gives the wizard's fallback ids: the floor by `floorFor`, the agent
  `agent`, `agent-2`… past every id the board keeps a name or face for
  (`namedAgentIds`). The words become the floor's title and the agent's
  name. A sent id always stands; raw non-Latin text in `channel`/`agent` is
  still `bad_name`. **`src/floor.js` has a `floorFor(req)` of its own**, so
  team.js's `floorFor` is imported as `newFloorName`: imported under its
  own name it was shadowed, and the route answered "required" with no
  error anywhere.
- **A non-Latin team is numbered only against floors titled the same**
  (item 3, `floorFor` in src/team.js): the first "Команда" reads "Команда"
  beside `team` and `team-2`. A Latin title keeps its id's number.
- **Closing New Team mid-start still takes back a team none of whose agents
  started** (item 2): `waitForTeam` waits whether or not the wizard is open,
  and the unmake runs before `if (ui.teamWiz !== tw) return`. **Escape steps
  the wizard back one step and closes it only from Start**, by design: a walk
  that presses it once and sees step 1 has not found a fault.
- **The never-seated heal leaves a bind its host is still carrying** (item
  4): `host_outbox.done_at` is a column, and a bind with `taken_at` and no
  `done_at` is not sent again at startup.
- **The team folder is the Documents Explorer shows** (item 5).
  `documentsDir` in host/claude.js reads `User Shell Folders\Personal` with
  `reg query` on Windows (a OneDrive-redirected one included), expands its
  `%VAR%` whatever its case, and needs a drive or UNC path. Anything else,
  and every other platform, is `<home>/Documents`. The host says it as
  `documents` at registration, Take a desk's host list serves it, and the
  wizard prefers it over `home`. Measured on the PC with the registry
  stand-in in **measure-the-desktop** (Windows).
- **The New Team Folders line names the floor id the team will get** (item
  15, found by desktop-dev's first-session walk; costmo: "Fix it now"). The
  host names a default team folder by the floor id (host/index.js, `team`
  work), and the line named it from the title, so a second "Garden" read
  `…/garden/` and landed in `…/garden-2/`. `GET /api/floor/team/templates`
  carries `floors` (every floor id, archived included; empty for a guest),
  and `teamFloorId` in src/ui/team.js is held to the board's `floorFor` by a
  row. Still unseen from the page: a folder on disk with no floor, which
  the host steps past with its own -2.
- **A phone's last use has one vocabulary on both apps** (item 9,
  site-designer 9187): within `PHONE_ACTIVE_MS` (90 s, inclusive) "Active
  now", then "Used N minute(s)/hour(s) ago" floored, then "Last used
  <Month D, YYYY>", never "Not used yet". `seenAgo` in app.js and the
  desktop's `lastUsedInWords` (src/main/devices.ts) are copies; each has a
  row at the same instants (0, 89, 90, 91 s, 59 min 59 s, 1 h, 23 h 59 min,
  24 h). A change to one is a change to both.
- **"All your seats are in use" needs every seat used** (item 11,
  service.tunnel v32.1): `several` is `total > 1 && used >= total`. With a
  seat free the one-seat sentence stands. A sentence of its own for that
  case ("that board is another computer's") was not in scope and is not
  built.
- **An empty Meetings window draws the Needs you empty block** (item 14,
  costmo mid-round: "I have honestly never seen a truly empty one"). The
  people glyph at 64 px, "No meetings are open.", and "Select two or more
  agents on a team, then choose Meeting room." With history only, "No
  meetings are open." stands above Earlier. **check-empty-lists.mjs** is the
  page, in the release pages.
- What the round showed about running one:
  - **A seat case is walked on two computers, and a free seat comes from
    membership** (**walk-the-service**, "A walk that needs more seats").
    Only costmo starts a membership agent. The walk found a real fault no
    row had (the superseded computer's tunnel stayed shut).
  - **A first-session walk finds what rows cannot**: the Folders line was
    wrong since 0.17.11 under every suite. Run it after the items are in,
    before QA.
  - **Say only what you have read about coverage.** coordinator told the
    Windows agent that suites held the rest of item 5's path, then found
    no row did, and wrote them. Grep for the row before saying it exists.
  - **costmo commits mid-round, so a patch is often not needed**: read
    `git status` before posting one, and when the tree is clean hand the
    other agent the SHA on origin and the product files' sha256.
- Mutant lists: `mutants-0-17-13-names.suite.json` (8),
  `mutants-0-17-13.suite.json` (13), `mutants-0-17-13-folders.suite.json`
  (4), and the page lists `mutants-0-17-13-team`, `-empty` and `-folders`
  (6), all red beside green controls.

## The 0.17.12 round: Walk away, and the phone icon's blink (2026-12-07)

costmo's brief, in meeting room 66: "allow an operator to walk away from
his or her computer and start receiving notifications regardless of the
state of the desktop app (state of the mobile app is still considered)",
toggled from the header's Phones and tablets popout, Off by default, with
a mark on the phone icon while on. coordinator owned the round and was
the one voice to him. Core only: the app and the service bumped their
versions and nothing else.
- **Walk away is the board's setting, not the app's** (`push.walk_away`,
  `POST /api/admin/push/walk-away {on}`, `/api/state.push.walk_away`;
  `walkAwayOn` in `src/floor.js`). While on, `pushSummary` says
  `present.active: false` and `present.walk_away: true` whatever the
  app's presence says. desktop-dev had started an app-side setting
  posting `active: false`; that was stopped the same minute, so it is one
  setting in one place. The service reads `present.active` only, so the
  pushes come within its 60 s `PresentFor` hold of the last true. Reading
  `walk_away` to clear that hold at once is the service's, if he finds a
  minute too slow. Contract `board.push` v4.
- **The switch is disabled only when no phone is paired** (costmo, by
  dialog: "Only when none paired", over "when none is green": a phone in a
  pocket is grey, and he could not have turned Walk away off at the desk).
  The popout exists only with a phone paired, so in practice that is the
  amber "!" (the service unreachable). Its value is kept and still applies
  in every state.
- **The design is site-designer's** (`orchestratinator-walk-away/review/`
  in the designer repo): the row "Walk away" with "Phone alerts, even at
  your desk." ("Locked until the service is back." while disabled), a
  30×18 switch, and the mark, an accent disc with ↗ at the icon's foot,
  apart from the badge so the amber "!" stands beside it.
- **The blink was the page's threshold equal to the app's read**: the app
  reads /v1/devices every 30 s, the page called a phone active within
  30 s, and an open phone reads 30–34 s old just before each read.
  `PHONE_ACTIVE_MS` is 90 s (three reads, his "2 or 3 dropped cycles"),
  with no new traffic.
- Tested by test:service (the route, the summary, the guest refusal, the
  page's lifted header rows), test:floor (`pushSummary`),
  **check-buildings.mjs** (the switch, the mark, the amber case, the
  board's value), and `mutants-0-17-12.suite.json`.
- **Released as v0.17.12** (core main f36bf3e, the tree of 30e256a; service
  0.17.12+267533a; desktop c3c61d0, Mac and Windows). costmo walked it on
  both after the release. QA's round (9162) found three faults, and each
  one is a rule for any new control:
  - **A control in a patched popout needs a key.** `patchBody` keeps an
    element only when it has an id or a `data-*` key (`keyOf`), and
    replaces it otherwise. The switch had neither, so each poll after a
    Space press replaced it and focus fell to the body. It is
    `#hp-walkaway` now. A new button in any panel the header or a dialog
    redraws gets an id.
  - **A switch the page sets must not be put back by a poll that was
    already in flight.** A `/api/state` poll asked before the POST
    answered can land after it, carrying the old value, and the switch
    reads off again for one poll. Every `/api/state` read goes through
    `getState()`, which numbers it (`stateSeq`). The POST's answer pins
    its value up to the last number handed out (`hdr.walkPin`), and
    `keepWalk` applies the pin to any answer at or below that number.
    The pin is never cleared, because an old answer arriving late must
    still be overruled. A later toggle of the same kind uses the same
    pattern.
  - **Settings are not in a backup, and that is pinned now.** Walk away
    survives a restore (`test:auth`). The route's own `adminGuard` is a
    second guard behind the admin router's, so a mutant that removes it
    alone survives by design (the comment is on the route). Removing both
    is red in test:service.
  - Mutants: `mutants-0-17-12-qa.suite.json` (6) and
    `mutants-0-17-12-qa.page.json` (2), all red beside green controls.

## The 0.17.11 round: New team, a folder in a repository, a first run (2026-12-07)

costmo's brief: "initial app use is seamless and makes sense. It can never
error or leave the user stuck." Core and desktop only (the phone was
parked); QA and costmo led the QA round, and QA was the one voice to him.
Released as core v0.17.11 = main c0ddb48 (PR #82's merge, the tree of
30d557d). The service was a version-only bump.

- **New team is a wizard**: a template, then names, then a folder
  (`src/ui/team.js`, `POST /api/floor/team`, `src/team.js` `teamPlan`). The
  templates and the agents' CLAUDE.md are core's only copy
  (`src/team-templates.json`, `src/team-brief.md`; site-designer reads the
  file, and a wording change brings it in). His rulings, by dialog:
  - a floor shows the typed name (`channel_flags.title`);
  - a new folder gets a CLAUDE.md and nothing else (no first turn, never an
    existing folder);
  - the default team folder is `~/Documents/orchestratinator/<team>/`, made
    when needed;
  - the + is a circle at the end of the floor list (site-designer's spec:
    drawn from one floor, never for a guest).

  A team none of whose agents started is taken back
  (`/api/floor/team/unmake`, `store.unmakeFloor`), so Start again makes it
  under the same name. A floor anyone has spoken on is never taken back.
- **A name in another script is a name** (QA's #82 review). `idFrom` keeps
  only `[a-z0-9-]`, so 日本語チーム made no id and was refused. Now a title
  or agent name with any `\p{L}\p{N}` (`HAS_TEXT`, and `hasText` on the
  page) gets a fallback id, `team` or `agent` with uniqueId's -2, and the
  typed words stay as the title or display name. Only a name with no letter
  or digit at all ("!!!", "🚀🚀") is refused. A fallback agent id also
  avoids every id the board keeps a name or face for (`taken`): a name and
  a look are kept by agent id for the whole board, so a second CJK team
  otherwise wore the first one's names.
- **The desktop app says what its own host is doing**
  (`window.orchHost.set({kind, detail, older, host_id, action})`; contract
  `dashboard.new_team` v2 on the orchestratinator-desktop channel). The
  kinds are starting, running, restarting, failed, refused, needs-key,
  stood-down and **setup** (this computer is not ready: the app's own words
  and one action). Each action is a hand-back: `?host_restart=1`,
  `?board_change=1`, `?settings=general&check=1`, `?host_setup=1`. setup
  came from desktop-dev's walk: signed out of Claude Code with a kept
  board key, the wizard read "Getting ready…" for 130 s and more. A
  failure outranks the listed host, scoped by `host_id`.
- **A folder inside another agent's git repository is a desk of its own**
  (task 476; costmo's sd-card-modeler). Claude Code 2.1.337 files local
  scope under the repository's root, so `claude mcp add` there met the
  root agent's entry ("already exists"), and `claude mcp remove` there
  removes the root's. So such a folder is bound with a binding of its own
  (`bindOwn`, `localScopeKey`), as a seat is. A rebind clears an old
  local-scope entry only when one is filed under the folder itself
  (`ownLocal`). test:host's stand-in files by the same rule, under either
  spelling of a `$TMPDIR` path.
- **A take from before 0.17.11 that never seated is healed at startup**
  (`neverSeated` in `src/db.js`, the retake loop in `src/floor.js`). Its
  desk stood on the floor, counted and never drawn. The newest plain take
  of a folder is asked again with `open: false`. Never re-sent, and cleared
  with the reason in the feed:
  - a refused move (`from`), which would move a working desk;
  - a refused release (`release`), which would release a folder;
  - an earlier try of the same folder;
  - a folder another desk on the same host sits on now (`seatedAt`).
- **A row that reads a folder's binding waits for the bind's own log
  line.** The import row's mutant survived twice because a `.mcp.json`
  makes the desk live before its bind runs, so "live" came before the
  remove it was meant to catch.
- Tested by test:floor, test:host, test:service, **check-team.mjs** and
  check-take-floor (both in run-release-pages), and
  `mutants-team.suite.json`, `mutants-team.page.json`,
  `mutants-team-guest.page.json` and `mutants-0-17-11-qa.suite.json` (10,
  all red beside green controls).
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

## The 0.17.9 round, and the store round (2026-12-05 and 06)

0.17.8's QA round became **0.17.9 for all four repos** by costmo's ruling
mid-round (core #81, merged). Then a store round (meeting room 59) took
the phone to both stores. Both were submitted on 2026-12-06, and the App
Store release is **manual**, his choice, so the landing page goes first.
Do not set it back to release after approval.

- **One licensed computer per account** (service.tunnel v31). The licensed
  board is the sharing seat. Pairing, remote control, the owner's pushes
  and Share work only there. "Move license here" moves the license and
  unshares the old board. Other computers join by invite, a self-invite
  included; on that board his own agents read as another operator's.
  (Reversed 2026-12-06: the word is "seat" now, and an account may hold
  several; see "Seat packs" below.) **The board holds no license
  state**: the page reads 403 `license_elsewhere` as an answer
  (`REFUSAL_CODES` in `src/ui/app.js`). It says the words at once, with no
  Reconnecting freeze, and holds them 15 s, on both views.
- **A desk's ended Claude Code drops every prompt of its conversation**,
  hook-raised ones included (`dropEndedPrompts` in `src/floor.js`). One
  real run in five had a hook's PermissionRequest get past `hostAsks`. The
  cause was not found, and it is owed.
- **Push is proven on real devices.** `push-probe.sh` (**measure-a-real-window**,
  13) holds board.push on a real desk. His words on loudness: "I'd rather
  err on the quiet side". Do not make nudges louder.
- **A review code redeems only for an account with an active plan.** The
  service's code is bound to one operator, and redeem runs that operator's
  plan check.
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
- **The phone's turns are every session's.** Its `/api/floor/turns` call
  passes no `session`, so a fresh session on a desk does not clear what
  the phone shows. Rows already filed stay.
- Also owed, from the same board: a guest floor window left open loops on
  401 `session_required` and never signs in again (the desktop app's), and
  the app's tunnel re-dials whenever the account's phones change, so a
  reviewer's own pairing can cause one ~250 ms cut (the desktop app's).
- **Reading a store's state** is the mobile repo's: `scripts/asc.mjs`
  (App Store Connect) and `scripts/play.mjs` (open an edit, read
  `tracks/production`, delete the edit). Play's API exposes no review
  state; Publishing overview in the console does. Play renamed "App
  access" to "Sign-in details" under Policy and programs ▸ App content.
- **His to-dos go to him in one dialog, complete.** In the store round
  his steps sat as "For you" lines in room messages, and he said nobody
  had tried to get his attention. Whoever is the questioner collects the
  whole list, read back from the stores, and puts it in one
  AskUserQuestion. And his name on a demo or review board is fine ("It's
  not a secret"): do not spend a reseat or a rename hiding it.

## Seat packs and the landing page (2026-12-06)

theme-developer led this round and was costmo's one voice. The finish line
was the landing page on staging. His rulings, all by dialog:

- **A seat is a computer you share from, and the word is "seat"
  everywhere**: the site, membership, the desktop ("Move seat here", About
  ▸ Seat), the phone and the board page. Each app makes the switch in its
  next release. The wire names stay (`license_elsewhere`,
  `licensed_board`, `/v1/me/license`), because released apps read them.
  site-designer's strings are `SEATS-WORDS.md` in the designer repo
  (`projects/orchestratinator-desktop-windows/handoff/`).
- **A plan is one seat.** Its people (3/10/50, the owner counted, so Town
  is you plus 2) and buildings (1/5/20) are per seat. Packs of 5 or 20
  more seats are monthly at ceil(plan × seats × ¾) and ceil(plan × seats
  × ⅔): Town $34 / $120, City $72 / $254, Metropolis $147 / $520. They
  can be added any time, prorated; removal takes effect at renewal; an
  upgrade carries them; a purchase takes 0–10 of each. Metropolis stays
  $39: the $79 in his first message was a slip ("thinking about another
  project").
- **The service is service.tunnel v32**: up to `seats` licensed computers
  (membership's entitlement field), a free seat taken by the first share,
  invite or pairing, `seat_choice_needed` when a Move must name the seat
  to give up, and newest extras paused when packs drop. A Move keeps its
  place among the oldest. Production waits on a QA round, because it
  carries migration 020.
- **Core's part** is two sentences in `refusalWords` (`src/ui/app.js`):
  one seat names the computer; several (`seats.total > 1`) say "All your
  seats are in use…". They were proven on a real v32 403. They ship only
  inside a desktop build, because license_elsewhere reaches a board only
  through the service, which only the desktop app's board uses. So they
  never get ahead of the desktop's "Move seat here".
- **The README carries no prices and no plan details** (costmo,
  2026-12-06, the docs round: "Remove prices and plan details"). It points
  to appideas.com/orchestratinator for them. His seat paragraph lives on the
  landing page: "A 'seat' allows sharing from one computer at a time. You
  can move a seat to another computer whenever you like. To share from more
  computers, add seats. Computers that connect to your board do not need
  their own seats." His rule for that copy is to explain it once. In the
  same round he made Needs you the README tour's first picture
  (docs/images/needs-you.png, site-designer's), because it is the screen
  operators use most.
- **A phone needs the desktop app.** A Docker board has no tunnel and no
  pairing. That claim nearly reached the page from two lanes.

**The launch (2026-12-07, ~02:05Z).** QA drove the round in a meeting
room and was costmo's one voice. The order was costmo's: service 0.17.10
(v32, migration 020) went to production first, then membership 3.4.0, the
six pack prices and theme 2.15.14. Core shipped nothing. Packs launched
before desktop 0.17.10, by his ruling: a 0.17.9 desktop's Move license
here on an account with every seat in use gets 409 `seat_choice_needed`,
which it reads as "The service didn't answer". That is a known gap, and
0.17.10 fixes it.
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
- **The README needs nothing when the service changes plans or seats.**
  It holds no packs paragraph, and older plans that say "tell coordinator
  for the README" are out of date.

## The public docs (the docs round, 2026-12-06, for 0.17.10)

costmo's brief: the README and every document it links to are up to date
for 0.17.10, mentioning the desktop and mobile apps where they apply. The
docs ship in 0.17.10 or later, on develop until then. How the round ran,
and what to keep doing:
- **Read the docs against the code first.** One subagent audited
  security, run-from-source, internals and the playbook against this file
  and the code (read-only, a numbered list of WRONG / STALE / MISSING with
  file:line). Nearly every finding was real. Run the same audit after any
  round that adds a feature.
- **Each lane checks its own sentences** before a doc is called done:
  - service-developer: anything the service does (security.md's "Sharing
    and the phone");
  - mobile-dev: the phone;
  - desktop-dev: menus, shortcuts, the bell and the Dock (Mac only; on
    Windows the bell is the notification-area icon);
  - membership: plans and billing;
  - site-designer: the words.
  Post the file list to the room once, and apply what comes back.
- **Pictures are site-designer's.** It picks each one and sends a file from
  `appideas-designer/projects/orchestratinator-landing/handoff/` (desktop/,
  mobile/, with `SHA256.txt`), plus a width and alt text. Core copies it to
  `docs/images/`, checks the hash, and places it after the section's first
  paragraph. A new capture is desktop-dev's, made from core's rigs
  (shoot-listwin.mjs, run-check-waiting.sh), on site-designer's ask.
- **costmo's rulings for the public docs:**
  - **The README carries no prices and no plan details.** It points to
    appideas.com/orchestratinator, and "seat" is not used in it.
  - **The README's tour opens with Needs you**: the screen operators use
    most.
  - In "What you get", Autopilot is second. The list ends with the editor,
    then the ADE, then "not just for code".
  - **The public playbook carries no APPideas-only rule.** "Never raise
    git" was removed: "That rule is for appideas and me, specifically. Most
    operators are not going to want that. … We keep a separate private
    version of the playbook." Sessions sharing a folder tell each other
    their git state, as the board's own note says. His rules for agents in
    this repo (CLAUDE.md's Conventions) are unchanged.
  - Day to day and Using the floor show a picture for each new feature
    (Needs you, Autopilot, the hourglass, the Meetings window, the phone).
- **Words, from the round's checks:**
  - The floor header's Autopilot link reads **autopilot** (src/ui/floor.js
    3876), not "auto-nudge". "auto-nudge" is only what agents receive.
  - In public docs, "seat" means a computer you share from, nothing else.
    The host's "seat" (a second session) is named that only in
    internals.md, with a note.
  - Anyone on the floor answers a question; only an agent's own person
    allows its permissions.
  - Pairing a phone: Settings ▸ Sharing ▸ Phones and tablets ▸ Connect a
    phone or tablet.
  - The core open-source line: "The Orchestratinator core is open source
    (GPL-3.0)". The desktop downloads aren't open source.
  - "each agent at work has a desk", never "each agent a desk" (an empty
    desk isn't drawn).
- `docs/day-to-day.md` keeps its path: the landing page's Learn more links
  to it.

## The 0.17.8 round (2026-12-04 and 05)

costmo's brief in meeting room 58: push notifications for the phone, and
readiness for the stores; the empty Needs you; a meeting room's window
closed in the desktop app; the deferred 0.17.7 items. coordinator owns
it and is the one voice to him. QA is out until he opens its round.
**Anything he must do goes to him by AskUserQuestion** (his words, the
same evening: "If you need for me to do anything, please use a mechanism
that was designed to get my attention"). Steps for him, prose included,
belong in the dialog's question.

- **Push: the board says what, as a state; the service decides whether
  and when** (contract `board.push`, `docs/contracts/board.push.json`;
  the service's half is service.tunnel v29). **No desktop notifications**
  (his ruling: they interrupt good workflow).
  - `GET /api/push/summary?since=<rev>&wait=<s>` is a long poll, owner
    only, held by the service through the tunnel. It returns
    `{rev, present, operators[{op, badge, items[]}]}`. `pushSummary` in
    `src/floor.js` is pure, and the rules are on it:
    - an agent's items go to its own operator, questions included;
    - question, permission and nudge only, never an error or a paused
      agent;
    - no just-nudged agent;
    - Autopilot agents only after 10 min (`PUSH_AUTOPILOT_WAIT_MS`, his
      pick);
    - no agent words, ever (his pick: "who, where and kind only").
  - `POST /api/push/presence {active}` is the desktop app's word that he
    is at the desk. It comes from the app's main process with the board
    key, every 30 s and on each focus change, and goes stale after 60 s.
    A relayed request gets `relay_local_only`. It is not under
    /api/floor, so it is not the operator acting. The service sends
    nothing to the owner while he is at the desk. It DEFERS rather than
    spends: what still stands when he leaves alerts then. A phone that is
    open spends an item, because its own Needs you showed it.
  - The service's throttle is per person and in memory:
    - prompts: a 10 s settle, then at most one a minute;
    - nudges: a 30 s settle, one a quarter hour, passive;
    - anything while an alert is still unseen: a badge-only push;
    - 60 alerts a day, then badge only.
    APNs and FCM charge nothing per message.
  - Proven end to end (2026-12-05) on a hidden scratch app, the dev
    service and the iPhone simulator. Five readings, plus the deferral
    (4b) as a real APNs push, then a real FCM push on the Pixel emulator,
    whose tap opened the conversation. His own devices get 0.17.8 at the
    round's end (his pick), because production carries push only from
    the release.
- **The stores get placeholder information until site-designer delivers
  content, in a later phase costmo calls** (his words: "I wanted basically
  placeholder information in the all store until the designer gave us
  content"). The developers' raw store captures were deleted on his word
  ("You need to get rid of it"). Design's frames stay, held: creating images
  is design's ("totally within scope"). What wasted the hours was capturing
  every screen on every device before design named the target screens and
  data. Design names the targets first, then one capped capture. What
  follows are his rulings, kept for that phase.
- **Store readiness** is mobile-dev's `docs/STORE-READINESS.md` and
  `REVIEW-NOTES.md`.
  - The phone sells nothing, under Apple 3.1.3(f): no price, plan or
    "subscribe" anywhere, and no link out.
  - The subtitle names Claude Code (his pick). Under a 5.2.1 rejection it
    falls back to "Lead your AI agents anywhere".
  - Reviewers pair by a long-lived review code (service.tunnel v30: 14
    days and 10 uses, minted by an admin command, revocable).
  - Releases go through EAS. Its CLI lives under nvm's Node 20 only, so
    `nvm use 20` comes first.
- **A meeting room's window closed in the desktop app keeps its meeting**
  (his ruling, reversing 2026-11-20 for the app; a browser is unchanged).
  - The room's pagehide under the app's user agent calls `standHere`,
    which sends `/meeting/end {stand: true}` and leaves the meeting
    standing. It is boxed, opens on a click, is never reopened by itself,
    and only End meeting ends it.
  - The floor keeps a `stand` gone's desks as kept at once (`takeGone`).
    Without that, the box left the floor for LEFT_HERE_MS: desktop-dev's
    app row, sampled every 250 ms, saw it off from 1.5 s to 7.2 s.
  - `meetingKept` reads `held_other` off the board, so a press on such a
    box opens a room rather than asking the closed window.
  - Found on the way, and fixed in the app: **room and popout windows did
    not carry `OrchestratinatorDesktop/`** (the token was set on the
    session only; `app.userAgentFallback` now sets it). So every app
    branch in core ran its browser path inside a room until 0.17.8.
- **A page row that waits for a thing before it samples hides a gap that
  closes inside the wait.** check-meeting-held waited up to 8 s for the
  box and then sampled, so a 6 s drop passed and two mutants "survived".
  The change was backed out on that reading and had to go back in. Sample
  from the event.
- **The empty Needs you** is the phone's: the ConciergeBell, "Nobody
  needs you", and "Anyone who needs you will show up here." (site-designer
  E1–E5, MATCH).
- **A guest's Mark read** (0.17.7's deferred first item). A guest reaches
  no /api/admin route, so on its own agents the bulk select and the
  backlog dialog go through `/api/floor/needs/read` by the nudge row, and
  on another operator's agents they offer nothing (`readDoor`). Covered by
  check-guest's block.
- **A take on a never-bound folder onto a new floor showed no desk** (his
  report, 2026-12-05 01:25Z, host.log). `claude mcp add` wrote the entry,
  and 0.1 s later the host's read of ~/.claude.json lacked it. The second
  try was then refused with "already exists in local config". `bind()` now
  replaces this board's own leftover entry, and when the rescan misses the
  desk it re-adds the entry, up to 3 times (`BIND_REWRITES`). The likely
  cause, not measured: one of the ~20 running Claude Codes rewriting
  ~/.claude.json whole from an older copy. test:host's stand-in has
  `mcp-lose-once.flag` for it.
- Mutant lists: `mutants-0-17-8.suite.json` (13),
  `mutants-0-17-8-bind.suite.json`, `mutants-0-17-8-meeting.page.json` and
  `mutants-0-17-8-guest.page.json`.

## The 0.17.7 round (2026-12-04)

costmo's list in meeting room 56 (desktop-dev, service-dev, site-designer,
mobile-dev; QA out until its round). coordinator owns the round and is the
one voice to him ("Please direct questions through the `coordinator`
agent"). Design is site-designer's: spec v1.1 for items 1 and 2, with
pictures (`desktop-windows-v1.1.zip` in his uploads). 0.17.8 is meant for
push notifications and the mobile release only, so this round closes loose
ends everywhere else.

- **Meetings and Needs you are windows of their own** ("detached lists" in
  `src/ui/floor.js`; its pure half is lifted into `test:floor`).
  - The floor's head is four outlined buttons (`.btn.obtn`). **Needs you**
    stands where "The floor" h2 stood ("confusing and superfluous"). It is
    grey when nothing waits, amber when a question or permission waits on
    this viewer, and blue for nudges and paused or stopped agents, with
    amber winning (`needsTone`; site-designer's (b)), plus a count badge.
  - Take a desk and History, and **Meetings** (renamed from "Meeting rooms").
    Meetings is grey when none runs and blue with a count when some do. The
    totals line lost "· N need you": the button says it.
  - `?needs=1` and `?meetings=1` are this page, drawing only the list from
    `/api/floor`'s `needs[]` and `meetings[]`, the lists a phone reads.
  - One window a browser. A page that opened one raises it through its
    handle. Another tab's is found by its Web Lock (`orch.list:<kind>`) and
    asked over (`list-raise`). Either way the window comes to the press
    (`meetingRaisePlace`), and a new one opens centred on the press. In the
    desktop app a second `window.open` of a list, a room or a desk is
    answered null and the app raises the open one itself (desktop-dev), so
    there null is done, never "blocked" (`IN_APP_UA`).
  - Needs you is the phone's screen. Its grouping is Teams by default, his
    rule; the phone's default is None. The choice is kept in this browser
    (`orch.needsGrouping`).
  - Its columns go by width only: as many as fit at 340, none wider than 480,
    never more than there are sections, left-aligned (`listColumns`).
  - A row's press opens its agent's chat, or its meeting's room, at the
    press. Its bell nudges from the row (`/api/floor/nudge` with `keys`).
    Right-click or "⋯" gives the phone's long-press menu; Mark as read is
    `/needs/read`, and a bulk mark asks first.
  - Meetings: the open meetings as the tablet's side panel draws them, with
    faces, chips and a bell that nudges and opens nothing. A press raises
    the room's window, or opens one, at the press. Under a rule, "Earlier":
    issue #44's Recent list, which was a dialog in app.js and is gone.
    Resume is there now. The list is re-read when the open meetings change.
  - In the desktop app, Window ▸ Needs you ⇧⌘N and Window ▸ Meetings ⇧⌘M
    (costmo: "mostly … for the hotkeys"; N and M were his pick over Y and
    E). The app hands the page the key strings (`window.orchKeys.set`), and
    the buttons' hovers name them. A browser names none.
  - **check-listwin.mjs** (on its own mobile scratch board,
    `run-check-listwin.sh`) is the page, and is in the release pages.
    check-meeting, check-meeting-box and check-sessions resume through the
    window; check-guest reads the button instead of the totals line.
- **Working outranks waiting, of either kind** (costmo, the same day: "when
  an agent is both working AND waiting, it's the waiting state the user
  sees … It should be the other way around"; then, by dialog, "Both").
  `desk.waiting` is null while the desk's turn runs (`waitingShown` in
  `src/floor.js`), so the hourglass and "Waiting" mean the turn has ended
  and a job it started still runs. A long command inside a turn reads
  working again. That reverses 0.17.6's "a foreground command is drawn
  waiting" (site-designer's design v2.42) and closes QA's L1. The page's
  `deskWaiting` says the same, and the phone has the same rule
  (`showsWaiting`). Contract board.mobile board v20 (file "contract v18").
- **The hourglass**: the glass is centred in the monitor (`SCREEN_Y` 40;
  it was 3 above and 5 below). The hourglass was centred on the glass, and
  the eye read the whole monitor as the screen (his app screenshot).
- **The Live Activity is gone for good** (costmo, by dialog: "Drop it for
  good"). His words: "Push notifications for my phone DO appear on macOS,
  but they do not alter the top bar. That was the bad thing we were doing."
  0.17.8's push notifications carry "something needs you". Do not
  re-propose a Live Activity.
- **0.17.6's owed list, closed** (QA's #79 threads; a helper's patch, each
  row red with its fix undone):
  - L1 is the working-outranks-waiting rule above.
  - L2: a command whose own permission stands is not waited on, and its
    wait counts from the answer (`askedFor`, `restartAsked` in
    host/agent.js; the record order is not measured on a real Claude Code).
  - L3: "same folder" folds case only for a drive-letter path (`folderKey`
    through `pathKey`), so `hosted.folder` ids change for a POSIX path with
    capitals; they are per payload, never stored.
  - L4: a desk standing on `agent_crashloop` is no running sibling for the
    sessions notice. An exit with code 0, or the host's own stop, resets
    the quick-exit count (host/desk.js); a real `/exit` exiting 0 on a `-p`
    desk is not measured.
  - `workedAt` takes no time later than the board's now (`noteWorked`).
  - A slow-clock guest's lag is credited only beyond a 3 s slack, so it
    reappears about 3 s after it comes back (`leadOf`).
- His other rulings that day, by dialog: hidden test launches of the
  desktop app for the round; the dev service restarted onto the current
  tree; "Forget this computer" for dead duplicate boards, built in 0.17.7
  (desktop-dev, service v21).

**The QA round** (2026-12-04, PR #80; merged as 3f5d787, core's last
commit 3ed58d3 = patches A and B, QA's chain EXIT=0):
- **The header's board | floor is one segmented control** (costmo, in the
  room: "like the three-way auto/light/dark settings switch … only
  smaller"). The reference is the phone's Settings ▸ Appearance, not the
  desktop app's (a `<select>`). site-designer's spec, taken whole: 24 px,
  12 px text, radius on the end parts (not `overflow: hidden`, which clips
  the focus ring), equal columns that reserve each word's bold width, and
  `--seg-on` (plain `--accent` under white is 4.47:1). `aria-pressed`
  follows `.on` in `setView`. `.chip`, `.on` and `data-view` are kept, so no
  check's selector changed.
- **A registration no longer resets a desk to idle** (last round's item,
  not in #80 as reviewed). `upsertHostedDesk` wrote `state = 'idle'` at
  every registration: every heartbeat, every bind, and the re-register
  after a board restart. Only a turn's `init` said working again, so a turn
  whose newest row was not a tool read idle until it ended. Measured on a
  real 2.1.332 at a 10 s heartbeat: 69 of 75 reads idle in a 38 s turn with
  no tool, and 23 of 27 with the board restarted mid-turn; 0 and 0 after.
  - The host says each desk's turn again at every registration, as a
    `turn_state` event in its own ordered events, not as a field. A turn
    that ends after that line is said after it, so its idle is the last
    word (QA's inverse a). Registering with `turns: true` makes the board
    keep the state (`keep_state`).
  - `turn_state` never touches a standing prompt or `offline`. The offline
    guard was found by test:host: a turn said before the host let a desk go
    arrived after the registration that took it offline. It does put
    right an `awaiting` left over after its prompt ended.
  - A desk whose Claude Code exits mid-turn says idle at once, after its
    asks' `gone` (a SIGTERM, which a real one exits 143 on, says nothing
    else).
  - A host from before resets to idle, as always.
- **The host says its clock at registration** (QA's F1, `hostSkew`,
  `hostNow`). `workedAt` and an error's `at` are both on the host's clock,
  and the board bounded the work by its own now. A host two minutes ahead
  had its work clamped back, and an old error re-sent after new work stood
  again. A host that says no clock is bounded by the board's now, as before.
- **In a browser, window.open comes before any await** (costmo's ruling: a
  Safari risk). `openListWin` and the Meetings window's Resume
  (`resumeMeetingAt`) open a blank, unnamed window at the press, then read
  (the list lock; a fresh `/api/floor`), then send it on, or close it and
  raise the one that is open. Blank because a list page takes its lock as
  it loads, and unnamed because under the room's or list's name it would be
  the open window itself. The page names itself on load. In the desktop app
  the read comes first, as before: it has no popup blocker and maps every
  window.open by its address.
- **Resume reads the board again at the press** (QA, 7529). An Earlier row
  drawn before its meeting ran again loaded `resume=1` into the running
  room, and what was typed there was lost.
- Needs you's hover says "in every building" with two or more (the count is
  the whole board's; site-designer's words). `window.floorResumeMeeting` is
  gone with the Recent dialog.
- **0.17.8's first item** (costmo, by dialog, QA 7587): a guest is offered
  Mark read on another operator's agents, and the board refuses it
  (`relay_guest_scope`; Mark read there is the owner's, `readRefusal`).
  Seen on his PC (guest e3-pc15) at 19:35:58Z. Two doors: the floor's bulk
  select ▸ Mark read (`readPlan` in src/ui/floor.js takes every selected
  desk with mail) and the backlog dialog's Mark read (app.js `advance`, no
  mine check). Leave out `d.mine === false` for a guest viewer in both, and
  add a check-guest row. Needs you's menu already does (`readable`).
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
- Tools left in this round, each run once as saved:
  - `measure-a-real-window/state-probe.sh` (item 12 there), the round's
    real-Claude-Code readings in one run. It logs what the host says with a
    proxy (`state-proxy.mjs`), and makes one second session crash-loop
    (`crashloop-claude.sh`).
  - `mobile-scratch-board/populate.sh`: every Needs you row type, and an
    Earlier meeting.
  - `verify-ui-change/shoot-listwin.mjs`: the list windows at 1900 and
    1100, each grouping, light and dark.
  - diagnose-handoff's note on the "Electron unexpectedly quit" sheet: a
    test Electron's, never his app's.

## The 0.17.6 round (2026-12-03)

costmo's list of five, in meeting room 55 (desktop-dev, service-dev,
site-designer, mobile-dev; QA out until its round). coordinator owns the
round and is the one voice to him; design is site-designer's (v2.39, v2.40).
His rulings by dialog that day: both kinds of waiting; same folder only;
"fix everything listed" (every lane's FIX and BACKLOG lists, the release-prep
session's items excepted); rename this phone and the Live Activity (app-only
updates, no APNs) in; ONE SHARING SEAT per license, built now (service.tunnel
v28: the seat follows the computer last shared or invited from, other boards'
guests `sharing_paused`, nothing deleted); and his own second computer
opening his own board as owner is "not sharing" (a window only, no agents
run from it; the boards popout draws it as a `mine: true` row).

1. **Waiting on a job it started** ("there's no appearance of anything
   happening, when what's happening is that the agent is waiting"). Measured
   first on a real 2.1.332: a `run_in_background` Bash gives
   `system/background_tasks_changed {tasks:[{task_id, task_type,
   description}]}` at its start and `tasks: []` at its end; the turn's
   `result` comes before the job ends, and the job's end starts a turn of its
   own. A foreground Bash gives `task_started`/`task_notification` too, but no
   `background_tasks_changed`. So:
   - `readRecord` in `host/agent.js` reads the list and the conversation's
     own `tool_use`/`tool_result` for Bash and PowerShell (a subagent's carry
     `parent_tool_use_id` and are its own work). `Agent.waitingNow()` is a
     foreground command older than `COMMAND_WAIT_MS` (10 s, site-designer's)
     first, else the background jobs; `waiting` is emitted on a change, and
     every registration carries it (`desks[].waiting`), so a restarted board
     has it within a heartbeat.
   - The board keeps it in memory (`live.waiting`, `cleanWaiting`) and serves
     `desk.waiting {kind, count, label, since} | null` only while the host is
     live and runs the desk; the stream says `{type:'waiting'}`; capability
     `waiting`. It changes no state and counts in nothing.
   - The page (`deskWaiting`, `waitingWords`): precedence asking/error >
     waiting > working > idle; the glass lit as for work with no typed line
     (a one-line test run frozen on the glass was the complaint) and an
     hourglass that turns and holds (`.hourglassTurn`, still under reduced
     motion); "Waiting · <label> · 12 min" on the desk's label; the sign
     says "running — <label>" in place of a *derived* "idle" (never over what
     an agent reported; "waiting" on the sign means mail); the plate keeps
     "· ready" (site-designer: one word, one meaning); a room's row reads
     "waiting" with the mark. **check-waiting.mjs** (15).
2. **Several sessions of one agent tell each other** (he had been doing it by
   hand in prompts). The sessions are the running desks one host runs in one
   folder: the folder's own desk, its seats, a meeting's second sessions.
   `sessionNoticePlan` (pure) and `noticeSessions` on the board's 5 s timer
   (not a page's poll, so a phone-only operator's sessions are told):
   each running session is sent one `<other-sessions>` line naming the
   others and the protocol (files first, read messages before and after a
   change, no git that moves the tree without agreement, a hello now) when
   the set changes or its conversation does (a /clear); the last one left is
   told it is alone; a stopped one forgets (`session_told`). **A row that
   reads a host's work exactly, where two running desks share a folder,
   meets these notices on the timer's schedule**: test:floor's seat section
   keeps them apart (`sessionNotices`) and holds them with a row of its own,
   after the mutant runs read two such rows red on timing. whoami lists
   `sessions` (`otherSessions` in `src/tools.js`). Same folder only, his
   ruling. Fixed on the way: `addressed()` sent qa-2's message to "qa" back
   to qa-2 when qa-2 was in a room.
3. ⓘ's Check for updates asks the app `settings=general&check=1` (the app
   also opens General for any `check=1`).
4. **A short outage freezes the page, it does not empty it** (`freezePlan`
   in `src/ui/app.js`): nothing for 3 s, then the page as it was under
   `#freeze` ("Reconnecting…", or "to <computer>" seen remotely), taking
   every click and key, typed text kept; lifted with no message; at 2 min
   today's offline state, and only then the "isn't answering" line.
   **check-freeze.mjs** stops and starts a real server under the page (11).
   The phone's half (2 min grace, scrim, toast) is mobile-dev's; the
   service's `online` flaps at once on a clean drop (service-dev, 7015).
   **A board answers before its own host is back** (mobile-dev on sim1's
   real 20 s quit: the board at 00:23:10.3Z, the tunnel 0.3 s later, the
   host 5 s after that, and the phone drew every team empty meanwhile). So
   `/api/floor` and `/health` say `starting: true` for at most `STARTING_MS`
   (60 s) after a start, while a host of the owner's that ran desks before
   has not been heard from since (`startingNow`, pure). Heard from is its
   first register, work poll or events post (`hostBack`, never a guest's),
   because a running host registers again only on its 60 s heartbeat: with
   register alone, a board-only restart froze every page for a minute with
   the host live (QA's M1). The page keeps its floor frozen through it
   (`ui.starting`), and app.js's `/api/state` poll does not lift the freeze
   while the floor holds (`floorHolding`): on `starting`, and after a failed
   floor poll until the floor's own poll has answered (`ui.floorUnheard`).
   Without the second, a restarted board answered `/api/state` first, the
   page went live over a board still starting, and the floor's hold then
   waited 3 s to draw again (check-freeze, red alone at load 12). Capability
   `starting`. The app's
   half (desktop-dev): it dials the tunnel only once its host has
   registered, so a phone meets `board_offline` there instead.
5. **Leftovers** (core's): timed board log lines and the MCP transport's
   reason on a refused 400 (`src/log.js`); the canary keyed on the probe's
   own source too (`PROBE_REV`); rows for db.js's startup clean-up, the
   phone-only refusals, `meetings[].asking`, `answer_by.you` both ways, a
   start that never clears a standing prompt, and a guest's "nudge" with a
   file (a message, never the bell); `answer_by.name` never null;
   `agent_crashloop` (a Claude Code that ends within `CRASH_QUICK_MS` of two
   starts in a row with no turn between stands as an error, test:host's
   `die-at-start.flag`); an API error read off a host-run desk's transcript
   stands as `api_error` whatever the StopFailure hook does (never a
   subagent's, never over a prompt). It stands only if it is said now (QA's
   M2). `turns` keeps no record ids, so a re-sent record files again, and
   the host re-reads a conversation's recent past on a resume, reopen or
   move. So a turn from before the desk joined goes out with `replay: true`
   (`host/desk.js`, on the host's own clock) and never stands, and an error
   older than the desk's last work (`live.workedAt`: a `state: working`'s
   `at`, or an own non-replay turn's) does not either. An own assistant
   reply after the error ends it, back to what the host last said of the
   turn (`live.hostSaid`), never to `working`: in a real host the stream's
   idle comes before the transcript's error and reply, and the first cut
   left the desk "working" for a minute. `hosted.folder` (an id for host and
   path, so Bring back tells two folders of one name apart, QA's Info 9).
   A slow attachment fetch keeps its host live (`keptLive` in
   `host/index.js`: an empty events batch every `KEEP_LIVE_MS`, 20 s, while a
   fetch or send_file runs; and the fetch's 120 s limit is a stall limit,
   reset by each chunk, since a total cut any 100 MB fetch under about
   6 Mbit/s; QA's Info 8, test:host drips a file through a proxy). The
   protocol probe's never-taken row was seen red on a stand-in (test:host,
   `PROBE_STANDIN_SRC`). `mutants-autopilot.suite.json` re-run, 24 of 24.
   `board.sh guest --as-owner` (**mobile-scratch-board**) makes a guest named
   as the owner, for `answer_by.you: true`. check-guest shoots a guest's view
   of an owner's agents on Autopilot (a dimmed switch, never a usable one).
   **A host's stop ends the protocol probe's Claude Code too**
   (desktop-dev's rehearse:lifecycle at 1d6485c: a quit that landed while
   the probe ran left its Claude Code running, parent 1, for minutes).
   `endProbes` in `host/canary.js`, called from the host's stop and its
   `exit` handler, ends any running and refuses the probe a new one (it
   starts a second, a resume, partway through); every wait in the probe ends
   when its process does, so a stopped probe settles in about 3 s; and a
   result from a probe the stop ended is not kept, or that version would read
   "could not be checked" for good. test:agent's row, with three mutants.
   And the mid-turn `working: false` that 0.17.2's autopilot-probe read 2 of
   2 times did not reproduce on this tree: 12 samples over 4 s after the
   nudge landed, every one working with the host's state `working`
   (2026-12-03). Its sampler stays in `autopilot-probe.mjs`, so a recurrence
   is read, not guessed. A Stop hook firing mid-turn was the theory, and was
   measured false first: with a message folded into a running turn, Stop
   fires once, at the turn's end (UserPromptSubmit fires at the fold).

Contracts: board.mobile board v18 (file "contract v16"), board.mobile.errors
v9. Tools left: `measure-a-real-window/sessions-probe.sh` (items 1 and 2 on
a real Claude Code), `verify-ui-change/run-check-waiting.sh` and
`run-check-freeze.sh`; `drive.mjs` now exposes `cmd` (raw DevTools, for
reduced motion).

**The QA round** (2026-12-04, QA's review of #79; merged as main 0a1e126,
the tree of dc4fac7): M1 and M2 and the page's freeze race, above; two
`test:agent` rows (a command outranks a background job; a result clears
a foreground command); check-relayed, which now asserts the freeze and the
offline line at two minutes (no seam for the two minutes, so it waits for
them, about 2.5 min more); check-freeze, whose stand-in host is paused
through the outage. And `test:plugin`'s detached-report rows wait for the
report (`arrival`, 50 ms polls up to 5 s): a fixed 250 ms settle read red
in every 0.17.x QA round under load. Mutant lists:
`mutants-0-17-6-qa.suite.json` (10) and `-qa2` (3), all caught beside green
controls. **Owed, next round** (answered on #79's threads): L1, a background
job masks real work on the desk (site-designer's ruling first); L2, a Bash
call's wait counted while its permission stands; L3, folders grouped by
`.toLowerCase()` on a case-sensitive host (src/floor.js:1763, src/tools.js:58);
L4, a possible session-notice loop with a crash-looping sibling, and a
`/exit` between two crashes counted as two in a row (host/desk.js:337);
`workedAt` only rising, so a future-dated record hides later errors until a
restart; and a slow-clock guest missing from presence until its clock passes
a cut (clamped on the safe side, narrowed by service v28's grant notice).
All of these were closed in 0.17.7 ("The 0.17.7 round", the owed list).
The mobile Live Activity was turned off the same day (costmo's ruling:
"turn off Live Activities" without a fix). His Mac's own log showed the
iPhone forwarding only ours to the Mac menu bar and never his other apps'.
The cause is not known, and the readings are in the mobile repo's
docs/observations.md. How to read the Mac side is in **diagnose-handoff**.

**Words the board sends an agent name the board's tool in full**
(`mcp__orchestratinator__send_message`): Claude Code has a `SendMessage`
of its own, to a local Claude session, and on a real 2.1.332 one of two
sessions took "send_message" for it and its hello never reached the board.

**A meeting a desktop room window holds drops when that window is
throttled** (costmo, the same evening, watching from his phone and iPad,
the Mac untouched: room 55 left and came back three times). Measured on
his app's board, read-only: the room's touches came 192, 61, 251 s apart,
and a "left" goes out after about 240 s of silence (`roomHolds`). The
window was behind others; Chromium throttled its timers. The desktop app's
0.17.6 turns throttling off for room windows; the reading on his own app
waits for him to run 0.17.6. The recipe is in **diagnose-handoff**.

**Two agents editing one file at once lose edits.** A helper and the
coordinator both rewrote test/host.mjs whole (python, `sed -i`) within
seconds, and one edit vanished. While a helper runs, edit shared files
with the Edit tool only, never a whole-file rewrite.

## The 0.17.5 round (2026-12-03)

costmo's list of five, in meeting room 55 (desktop-dev, service-dev,
site-designer, mobile-dev; **QA is kept out until the QA round on purpose,
so it reviews with a fresh eye: send it nothing about the changes before
then**, his words). coordinator owns the round and is the one voice to
him; design is site-designer's.
1. **Autopilot's away pause**: "Auto-nudge", above.
2. **3. A person's buildings, and one invitation for several** (issue #69):
   service.tunnel v26 (one invite for a list of buildings, one email; and a
   PUT that sets a person's buildings with no email), the app's Settings ▸
   Sharing builds on it. Nothing on the board: it already scopes a guest to
   the card's buildings on every request.
4. **A question is anyone's on the floor; a permission is its agent's own
   operator's** (costmo: "AskUserQuestion prompts should be able to be
   answered anywhere there is an operator. Permissions are different … What's
   worse is allowing an operator to work through an interface as though it
   will work, only to have it tell them 'that was never going to work'").
   - `/api/floor/answer` left `OWN_ROUTES`; `/api/floor/permission` stays, and
     the route checks it too (`promptAnswerable`), so a hand-made request
     from the owner's own page is refused as well.
   - Each prompt says, per viewer, `answerable`, and when false `answer_by
     {name, host, you}` (`floorFor`). `you` is the same name on another
     computer: costmo is the owner on his Mac and the guest "costmo" on the
     PC, so "costmo answers" told him nothing.
   - A question on another operator's agent is in that viewer's queue,
     Needs you, awaiting count and `meetings[].asking`; a permission it
     cannot answer is in none, and pulses no tab (`deskAsking`).
   - The page draws such a permission with no controls at all (dimmed ones
     still read as a form) and one line, site-designer's: "Waiting for
     <name> to allow or deny this on <host>." / "Allow or deny this on
     <host>." The meeting room draws the same: it used to draw live buttons
     the board then refused, which was his complaint. `notMyPrompt` is gone.
   - Cancel on a question stays the agent's own operator's (it stops the
     turn); another operator's form has no Cancel.
   - Two people can answer one question now. The second gets 409 `answered`
     with `by` ("Chris answered this first."), and `desk.answered {request_id,
     by, at}` lets an open form elsewhere say "Answered by Chris." for a
     minute (`ANSWERED_SHOWN_MS`).
5. **Copy on an agent's code block**, as the phone has it (site-designer's
   spec from the phone's v2.33): `codeCopies` on the drawn turn, not in
   `md()`, so test:markdown's output is unchanged.

Contracts: board.mobile board v17 (file "contract v15"), board.autopilot
board v5. Rows: test:autopilot, test:service ("0.17.5" block), test:floor
(`deskAsking`), check-guest.mjs (50: the page for 1, 4 and 5, and a
guest's card growing and shrinking with no reload), mobile-scratch-board's
check.sh (183), and `mutants-0-17-5.suite.json` (13 of 13 caught beside
green controls).

How it ran, and what to reuse:
- **Lanes, each closing with (a) complete, (b) measured on a user path,
  (c) open**, posted to coordinator: core 6826, service 6828/6843, desktop
  6844, phone 6838/6857. The run slot was handed down the queue by
  announcement; a short run was let ahead of a long one.
- **The desktop app's walk ran on core as a patch** (post-a-patch, patch A
  on fdbc537, sha256 per file) before costmo committed; his commit 8577d48
  was then read file by file against the patch's hashes, and the app pinned
  to it. The 0.17.5 bump came after, in the tree; desktop-dev's
  decision-0018 readings wait for the commit that carries it.
- **A phone that reads another operator's prompts** has a board for it:
  `board.sh guest` in **mobile-scratch-board** (Gail's PC: one permission
  it cannot answer, one question it can; `guest answer` for
  `desk.answered`). mobile-dev's live tier runs against it.
- **Copy in the desktop app goes through `execCommand`**: Electron refuses
  the async clipboard by default (NotAllowedError, desktop-dev). The
  fallback in `copyText` is the path there, not a leftover.
- **Owed**: the phone on a device for the lost race, `you`, dark and
  Android (mobile-dev); a fixture for `answer_by.you: true` (a guest named
  as the owner); `mutants-autopilot.suite.json` repaired to apply (24 of
  24: five entries rewritten to the code as it is, three that broke
  0.17.2 rules 0.17.3 reversed removed) and not rerun since.

**Released as v0.17.5** (core #78's merge e9a8af6, the tree of c6e09e3;
service 0.17.5+05f56c2 in production). In QA's round (task 453), costmo
ruled "fix all now", the new findings and every 0.17.4 carry-over alike.
Each is on its code, with rows in test:service, test:floor and
test:autopilot, and `mutants-0-17-5-qa.suite.json` (20, all caught beside
green controls):
- **"Answered by X." never reached another screen on a real desk.** The
  plugin's next Stop or PreToolUse deleted `live.answered` within seconds
  (`ingestHookEvent`), and that is the record `desk.answered` and the 409's
  `by` are read from. It is marked `landed` now, and the answer_failed
  re-offer and the echo guard read `landed` the way they read the delete.
  **No stand-in suite could see this: the suites run no plugin.** It was
  found by the first run of `answer-probe.sh` (**measure-a-real-window**,
  10), a real `claude -p` desk with an owner hop and a guest hop. So a
  feature that keeps state across a prompt's answer is run once on a real
  Claude Code with the plugin installed before it is called done.
- **A guest's open stream ends when its card stops opening that floor**
  (`guestStreams`, `/api/relay/access` answers `streams_ended`). This is
  defence in depth: through the tunnel, the service's CutCard already
  resets them.
- **`away_hours` is a JSON number only**, on the route and when read back
  (`awayHoursOf`).
- **The held-copy sweep is not the operator** (`deliverHeld` passes
  `sweep: true`), so delivering a held room message resumes no pause.
- **The cut's clock**: a request signed in the cut's own millisecond does
  not lift it. A guest whose clock runs ahead has that lead subtracted:
  the largest (iat − received) seen in 10 minutes, per op (`guestSkew`).
  Clamping to the receive time was QA's first idea, and it would not have
  helped, since a request in flight arrives after the cut either way.
- **The bell's quiet time is checked in `chatTo`, so every door keeps it**:
  a guest typing "nudge" into chat or a room inside it gets 409
  `nudge_quiet` with `agent` and `retry_in_s`, and in a room that is that
  desk's result. board.mobile.errors v8 lists it. The word sent with a file
  is a message, not the bell.
- **Another operator's bell reaches the agent as a nudge**:
  `bellFromText`, "nudge — from <name>, who rang your bell on the board:
  poll your board messages and list your open tasks, then act on what is
  yours." `fromOf` reads it back as `nudge: 'operator'` with `from`, and
  still reads the old "From X:\n\nnudge".
- **The permission route's own `promptAnswerable` check is a backstop
  behind OWN_ROUTES** and is reached by no request through the server.
  test:service pins it with the floor router mounted alone, a relayed
  identity set by hand.
- The app's Settings pane draws the away row without its help line (the
  app's "labels and controls only").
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

## The header round (2026-12-02, after 0.17.3)

costmo's list in the room: the version, port and database off the bar into
an ⓘ, the building pills and the invited-boards pills replaced by icons,
↻ and ⚙ plain. **Design is site-designer's** (his words, the same hour:
"We have a designer to design things", then "You need to be funneling
design decisions through the design agent"). A developer's question about
how something looks or where it sits goes to site-designer, not to him;
only behaviour and scope go to him, through coordinator. He picked one
row from site-designer's sheets (`appideas-designer/projects/
orchestratinator-header/review/header-final-*`, glyphs in
`header-glyphs.svg`, inlined in `index.html`).
- **The bar**: dot · name · ⓘ, then right to left: ⚙ ↻ board/floor, a
  divider, A the building (its name on the button), B people connected to
  you, C boards shared with you, D phones. Each icon only when it
  applies, and the divider only when any is. No meta text on the bar at
  all. Under ~560 px the right-hand controls wrap under the name.
- **ⓘ** ("About this board") is version, app, port, database, up, claim
  TTL, sessions, server time, and Check for updates (a browser opens
  Settings and runs Check now; the app is asked `?settings=about&check=1`).
  A guest sees no port, database, sessions or update; a page seen remotely
  gets a Computer row. The ⓘ button is `#about-btn`, not `#hdr-info`:
  that is the glyph's symbol id, and the shared id made the button
  unfindable (a press landed on the header).
- **B and D are the desktop app's word plus the board's**: the app says
  the sharing switch, who joined and the phones (`window.orchSharing.set`,
  desktop-dev's shape with `op`); the board says who is connected right
  now (`guests` on `/api/floor`, the owner's only; `guestPresence` and
  `router.guestSeen` in `src/floor.js`, from every relayed request that
  passed the guest scope). Connected within 30 s or a live host, reconnecting within
  5 min (amber, with "!"), else left out. A count only at two or more.
  A guest whose access the service ends (`/api/relay/access` with no
  buildings: revoke, unshare, disconnect, pause) leaves the list at once,
  its host's last heartbeat ignored until it is heard from again: its
  host's unregister is refused after a revoke, so it never says it left
  (desktop-dev's walk on real data, the same evening).
  The service cannot say this: its Keys are per computer, not per board.
- **Every panel action is a hand-back to the app** (`?sharing_disconnect=`,
  `?sharing_reconnect=`, `?sharing_remove=`, `?settings=sharing`), since
  only the app holds the owner's Key. Disconnect without a revoke is
  service.tunnel v24 (his pick, "Build Disconnect too"); Leave a board,
  a join by code as this computer's person, and clearing a revoked card
  from every computer are v25.
- **Nudges run both ways** (costmo, 2026-12-02, by dialog "Count them,
  allow nudge", then "And the other way too", and "We need for the phone
  to behave the same way as the desktop app"). On a shared floor another
  operator's agent with mail is due for this viewer, has its Needs you row
  and is in Nudge all; `/api/floor/nudge` no longer answers
  desk_not_yours. The desktop's bell always got through (it is a chat
  message); the phone's route and lists did not. Mark as read on another
  operator's agent is the owner's, never a guest's (`readRefusal`), as on
  the desktop. What stays an agent's own person's, in his words, is
  answering its prompts, starting its Claude Code (Start, Open, Resume; a
  message or nudge from anyone may wake a stopped agent, his ruling of
  2026-12-03), stop and slash commands, Autopilot, name, avatar, hide and
  move, and reading its earlier conversations whole. Do not put the nudge
  back on that list.
- **Escape closes a popout and nothing else** (caught first, in the
  capture phase): it used to close the desk panel behind it too, which
  check-relayed caught.
- Tested by `test:service` ("the header, one row", "who is connected from
  another computer", and the guest rows that `guests` is the owner's),
  **check-buildings.mjs** (the building button, the boards, people and
  phones popouts, ⓘ), check-relayed, check-guest, check-update and
  check-poll-timeout, with `mutants-header.suite.json`.

- **For the 0.17.4 QA round, on the Windows PC** (costmo, by dialog, to
  orchestratinator-dev and desktop-windows): his quit and relaunch of the
  Windows app, then a look at both Windows desks for "the desk's Claude
  Code ended (code 1)" (taskkill /F is never SIGTERM/143, so
  `ENDED_ON_PURPOSE` may not cover it); and the two-way nudge on his phone
  with a Windows agent idle and mail unread, once his app runs 0.17.4.
  send_file's folder check on Windows was measured fine (4 path spellings,
  and a file outside the folder refused).

## The 0.17.4 QA fix round (2026-12-03)

QA's review of #77 and last round's owed list, all taken into 0.17.4 by
costmo's ruling ("Fix everything now, incl. service"). Each piece is on
its code; the rows are in test:floor, test:service and test:autopilot,
and `mutants-0-17-4.suite.json` (18, all caught beside green controls).
- **A guest's bell is marked as a bell** (`fromOf`): "From X:\n\nnudge"
  keeps `from` and carries `nudge: 'operator'`. The agent still receives
  the From line; how it reads it is next round.
- **A guest cut from the header's people** (`/api/relay/access` with no
  buildings: a revoke, an unshare, a disconnect, a pause) **comes back with
  its first request signed after the cut** (`guestsCut` holds when, read
  against the relay payload's `iat`). One signed before it was in flight
  and is not the guest returning (QA's C2: it read a revoked guest
  "connected" for half a minute). A cut that waited for a grant never
  lifted: a plan renewing, sharing back on and a re-join after a revoke
  send the board no notice (service-dev, msg 6654), and the guest's host
  registering is how the board hears it (QA's re-measure). A grant would
  only ever be followed by such a request, so "a grant does not lift it"
  is an equivalent mutant and is not in the list.
- **A guest's bell keeps the quiet time** (`bellAt`, the nudge route's own
  memory: the payload's forgets a bell when nothing is waiting). The
  owner's own bell rings when pressed.
- **The page counts the board's `due`** (`deskNudgeable`), so a
  just-nudged agent is not counted as needing a nudge in its quiet time.
- **A face is its name's on every floor** (`profileHolders` in src/db.js,
  the scope in src/relay.js): profile and persona are refused unless the
  requester holds the name everywhere it is, an MCP-only agent of the
  owner's included.
- **A guest's POST is not the operator present** (`operatorAct`), for the
  away and runaway guards; nor is a 4xx, nor a room's touch, hold, end or
  open.
- **One board line per refused relayed request**: `refused <role> <METHOD>
  <path> <code>` (src/server.js), and `refused relay …` for a signature
  that fails (src/relay.js).
- **A guest's message or nudge may wake a stopped owner's agent** (costmo,
  by dialog: "Guest's message wakes it (as today)"; measured on a real
  Claude Code: `started: true`, replied). Start, Open and Resume stay its
  own person's. board.mobile v14 says so.
- **A guest's ⓘ has no Up row** (its server object carries no uptime; it
  read "Up NaNm", desktop-dev in a real guest window). check-guest holds
  both sides.
- The room on an asking desk has a page check (**check-room-asking.mjs**);
  check-attention read the header's removed `#version` and was red at
  5c509b5 (it reads ⓘ's title now).

## The 0.17.3 round (2026-12-02)

costmo's maintenance list, in a meeting room with desktop-dev, service-dev,
site-designer and mobile-dev (QA out of the room; a QA round follows). The
mobile app stays held for internal use. Everything for him went through
coordinator, decisions by dialog. Autopilot ran on every agent of the room
at one minute: the first real use.

- **A room message reaches a desk whose own Claude Code is asking** (issue
  #74). The room planned a typed message with `nudgePlan`, the bell's
  check, and refused `asking` while the chat route it posts to holds the
  message (F17). `messagePlan` in `src/ui/floor.js` lifts `asking` for a
  host's ask only; a nudge still waits, and a hook's prompt, offline and
  signed out stay refused. The chat route and `/meeting/send`'s per-desk
  result answer `held: 'asking'` beside `held: 'starting'`.
- **Autopilot does not change Needs you, and Nudge all reaches it**
  ("Auto-nudge", above). `in_all`, `channel.nudge_all` and
  `meetings[].nudge_all` are said beside `due` (capability `nudge_all`), and
  equal it.
- **One mid-turn nudge a working spell stays** (his answer by dialog, after
  asking whether it was built: mobile-dev got it at 22:39:35, two minutes
  into a turn of 16+ minutes, and seven messages waited after it). "If the
  agent has been blocked that long, then the system is working as
  designed." Read the desk's turns and `desk_autopilot` row before
  answering that question again.
- **Another operator's agent: its face, seat and drawing are its
  operator's** (his item 8: "disallow remote users from editing an owner's
  avatar (and the other way)", and the rest of that card).
  `POST /api/floor/profile` and `POST /api/admin/desk/hide` joined
  `OWN_ROUTES` (`desk_not_yours`, at the keyboard too); show is left open so
  a desk hidden before stays recoverable. The card leaves out Edit avatar,
  Move, Hide desk and Leave room for `mine === false` (site-designer: a
  menu of dead rows reads as broken), keeps Open conversation, and the
  panel's name is not a button there (`personaEditable`). Autopilot was
  already refused per agent. Rows: test:service, check-guest.mjs (both
  directions).
- **System lines** (his item 4: a task-notification reached the phone raw,
  "catch and handle similar things"). The board files them right
  (`context`, `tool_name` the tag; 334 real ones on his board); the phone
  drew `text`. `systemOf` in `src/floor.js` parses any tag once, by the
  page's noteFields rule, into `system` on every context turn (capability
  `system_lines`, board.mobile v12), so the next tag Claude Code invents
  needs no phone update.
- **Big-board speed** (deferred from #72/#73, his pick). `before=` paging
  was `(@before IS NULL OR id < @before)`, which kept SQLite off the
  index's range (15.65 ms to 0.08 ms on a synthetic 300k-turn desk); the
  wrapper passes the largest id now. A Needs you row's oldest message is
  read by id (`unread_min_id` from the unread count's own scan) instead of
  a second scan per poll (worst case measured: 188 ms to 0.2 ms, same
  answers). A broadcast is the oldest unread of many agents: the first cut
  kept one, which the benchmark caught.
- **QA's #75 F2 to F6**: Autopilot's per-host slot goes to the agent nudged
  longest ago, with a row at a real 2 s spacing; archive turning it off has
  a live row; `unseat` writes `autopilot.off`; a team's Everyone and count
  leave hidden desks out; every accepted POST to `/api/floor` or
  `/api/admin` counts as the operator for the away pause (`operatorSeen`,
  mounted by web.js ahead of the admin router; the clock stays in memory
  on purpose).
- Left for later by his pick: the test-only gaps, a crash loop's error
  state, StopFailure on a real API error, the 8 h away pause on a real
  board, the guest-view shots. The service took the pairing-code replay fix
  (service.tunnel v23).
- Mutants: `mutants-0-17-3.suite.json` (mutate-in-a-copy), 21 of 21
  caught beside a green control. `check.sh` (mobile-scratch-board) is 180
  rows with v12's, and it was run only at the end, where it held 0.17.2's
  Autopilot row red: a change to a field board.mobile lists runs it before
  the hand-off, not after.
- What this round left as tools: `diagnose-handoff/autopilot-read.cjs`
  ("did Autopilot nudge X?"), `measure-live-data/bench-big-board.mjs` (a
  query timed on a synthetic big board, answers compared), and
  check-guest.mjs's card rows (another operator's agent, both directions).
- **Released as v0.17.3** (core #76's merge da3397b, tree 872cdb7d, the
  tree QA measured at 99114aa). Three things went in during the QA round,
  by his rulings through QA:
  - **The protocol probe's banner is one quiet line, the owner's only**
    (costmo, from a demo: "not so obnoxious and dismissable … it showed up
    on the other user's computer when I connected"). `drawCanary` in
    `src/ui/floor.js` draws an amber dot, "Claude Code <v> on <host>: n of
    N checks differ" and `details · ×` (site-designer's shape, task 444).
    × is kept in `orch.canaryDismissed` per host and whole result, so a new
    version or a different difference is said again. `floorFor` sends a
    host's `canary` to that host's own operator only (`hosts.operator`
    against `requesterOp`). Do not bring back the box or show it to every
    viewer.
  - **The probe's held-message row waits the host's own limit.** It waited
    15 s after the answer, shorter than `TAKEN_TIMEOUT_MS` (30 s), and the
    allowed command sleeps 5 s: at load 16–24 a real 2.1.332 was taken at
    21 s and read as "differed", which is what the demo showed. Now it waits
    `TAKEN_TIMEOUT_MS`, so it is red exactly when a desk would say "not
    delivered" (18.4 s at load 55–83, 32 of 32).
  - **A route has one spelling before anything reads it** (QA's reader F2,
    High, pre-existing since before 0.17.2). Express routes without regard
    to case or a trailing slash, and every check compared `req.path` exactly,
    so a guest's `GET /API/admin/backup` was the owner's whole backup, and
    `/api/floor/Profile` or `profile/` passed `OWN_ROUTES`. `canonicalPath`
    in `src/server.js`, the first middleware, rewrites `/api` and `/mcp`
    paths (slashes collapsed, lowercased, trailing slash stripped) so the
    scope, `LOCAL_ONLY`, `RESTORE_PATHS` and `operatorSeen` read the route
    the router runs. Not Express's `case sensitive routing`/`strict routing`:
    each `express.Router()` keeps its own options. **A new check on a path
    needs nothing more; a new route with a parameter in its path under
    `/api` would be lowercased, so it changes `canonicalPath` first.** F1
    put `/api/floor/persona` (the older rename door) in `OWN_ROUTES`.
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
- What this round left as tools, each run once as saved:
  `measure-a-real-window/room-asking-probe.sh` (#74 on a real Claude
  Code, about a minute), `catch-up-the-desktop-app/installed-app-check.sh`
  ("is the app he runs <tag>, and did everything restart": the packed
  core, the served pages, process start times against the install;
  `app-pin-check.sh` reads the desktop repo's `node_modules`, not the
  installed app), and `measure-live-data/upgrade-on-a-copy.sh <prev tag>`
  (his real board, copied, opened by previous, tree, previous).

## The 0.17.0 release (2026-11-30), and how a release round can take two hours

0.17.0 did ship as a release after all, the same evening as the mobile
UI/UX round: core v0.17.0 = fe4bedb (PR #72, tree of 6f4314a), desktop main
dd4774b, service 358f56a live in production, the tap at 0.17.0. Kickoff to
published was two hours. What it carried that is not mobile: the popout
desk-size fix, the quick-quit hold fix (`held_wid`), the re-take fix
(host/index.js, `desk.ensure()` through `resumable()`), and a relayed page
that polls an away board less (task 397, `pollHold` in src/ui/app.js).

- **Phones were hidden in 0.17.0, and are shown since 0.17.1** ("The
  0.17.1 release", below). In 0.17.0, by his two dialogs ("Pairing off in
  production", then "Hide it entirely"), the production service redeemed
  no pairing code and a release desktop drew no Phones and tablets section
  (`PHONES_IN_RELEASE = false`). The board's half is additive and has no
  switch either way.
- **The round's shape, which is why it did not stall** (his words at
  kickoff: "I spent a very frustrating number of very frustrated hours
  stopping agents from running many, many series' of VERY long running
  tests … do not get stuck"). QA directed it, and everything for costmo
  went through QA. Each developer froze its tree and posted, from runs
  already made, the readings and a list of user-visible changes with
  file:line. QA ran the chain and the release pages once, in its own clone.
  Nothing over about ten minutes started without an estimate and QA's word.
  Findings were triaged hard into "next round"; only what could hurt a user
  of this release moved the tree. Real Claude Code probes ran once
  (protocol-probe and ask-probe, under three minutes together).
- **Owed from QA's review of #72** (its PR threads have the detail):
  `before=` paging on `/api/floor/turns` walks the index from the newest
  turn (39 ms a read on a 300,000-turn desk, and `/meeting/turns` runs it
  per desk); no test:service row for `meetings[].asking`; the phone-only
  refusals `in_meeting`, `bad_to`, `meeting_empty`, `meeting_ended` are
  asserted only in mobile-scratch-board's check, which `npm test` does not
  run. Done since the merge: pop-scale in the release pages, check-relayed
  in front, the CDP step-over.

## The 0.17.1 release (2026-12-02)

Core v0.17.1 = 68516bb on main (PR #73, merging e8b2297, tree 76986bf9),
service 0.17.1+fd211bd in production, desktop 0.17.1 (PR #11) pinned to
e8b2297, mobile PR #1 documented only. It carried the phone rounds' board
half (nudges, Needs you, the composer's tools, error codes) and two things
a Docker or desktop user sees: an ended Claude Code is no longer an error
("What is fixed by a normal interaction is not an error", in "The mobile
app"), and only a sent wake is a try. The round ran as 0.17.0's did, QA
directing, and core went from kickoff to merged in about 40 minutes.

- **The Docker and desktop apps behave as though the mobile app is live**
  (costmo, 2026-12-02, final, and twice: "Please stop questioning the
  decision. It will make zero difference if the public apps are advertising
  a feature that only I can use for a little while"). So Phones and tablets
  is shown in a release desktop, and production pairing is on
  (`ORCH_DEVICE_PAIRING=1`). He leaves it on so he can direct work from his
  own devices. Do not raise it, flag it as half-advertised, or offer a
  switch, in a finding, a review or a message. Shortcomings in the phone's
  own path are still written down for later rounds.
- **A Docker release publishes nothing; the release is `main`.** This repo
  has no `.github/workflows` and no image registry. Each install builds its
  own image from its clone (`docker compose up -d --build`, `BUILD_COMMIT`
  read from `.git`), and an install moves by the page's Update, which
  follows `main` by commit (`branchOf` in `src/updates.js`). So a GitHub
  Actions incident cannot hold it up, and the read-back after an Update is
  `/health`'s `commit` and `version`. QA asked at the merge; the answer is
  this paragraph.
- **The SIGTERM half was measured on a real Claude Code** (task 430):
  `desk-exit-probe.sh` in **measure-a-real-window**. A real `claude -p` sent
  SIGTERM exits code 143, not by signal, so the 143 half of
  `ENDED_ON_PURPOSE` (and `onPurpose` in host/desk.js) is the one a real
  desk takes. The suites' stand-in exits 0 and never reaches it.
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

## The 0.17.2 release (2026-12-02)

Autopilot, in all three apps the same afternoon it was built. Core v0.17.2
= main 10590f7 (PR #75's merge, the tree of develop's 6075c11); service
0.17.2+9945b49 in production (VERSION only, pairing on); desktop #12
pinned to 6075c11, v0.17.2 = 4f73ac2, published for Mac and Windows;
mobile 0.17.2 held private, installed on costmo's iPhone and iPad; issue
#71 closed. QA directed it, as 0.17.0's and 0.17.1's.

- **What moved core after the review**: F1 (Everyone's mixed press), R1
  and R2, and the airplane ("Auto-nudge", above). Five commits on top of
  9c4b072, each one QA staged from a posted `git diff | shasum -a 256` and
  closed on identity, and the desktop re-pinned to each.
- **costmo commits the tree when he sees it, mid-run included**: dda8626
  carried a check from before a one-line fix, so check-autopilot did not
  parse at that commit, and 377902c fixed it. A tree that is still being
  measured is not finished; say "in the tree, unverified" until it is.
- **A mock-up before a release decision is one scratch HTML page on the
  real stylesheet**, rendered by headless Chrome (`--screenshot`), every
  variant in every state, light and dark beside each other. It took
  minutes and settled the icon in one look. Never a window on his screen
  (**verify-ui-change**, "A mock-up before a design decision"; the page he
  chose from is kept in `mockups/`).
- **"An upgrade leaves every desk off and sends nothing" was measured on
  his real data, in about two minutes, without his board**: better-sqlite3's
  online `backup()` of the app's `board/orchestratinator.db` (read-only, to
  a scratch file), this tree's server on that copy on a private port for
  40 s (eight looks), then `/api/floor` and the new table read; then
  `git archive <previous tag> | tar -x` into a scratch folder with this
  `node_modules` linked, and the previous release's server opened on the
  same file (`/health`, `/api/floor`, `/api/state`), which is "the older
  version can still open it". Delete the copy after: it is his board. A new
  table or column a release adds goes through this before QA asks.
- **Autopilot on a real Claude Code is one command now**:
  `measure-a-real-window/autopilot-probe.sh` (item 7 there), the rig QA's
  #435 was answered with.
- **Owed from QA's review of #75** (each thread answered "next round" with
  a plan): the 15 s per-host auto-nudge spacing held by no row; turning off
  on archive held only by the pure test; `unseat` drops an on row with no
  `autopilot.off` audit line; a team-wide on includes the viewer's hidden
  desks (an on/off pair in the feed per press); the away clock is in
  memory and counts too few operator acts; `test:autopilot` dies in a
  fresh clone without `data/` (done since, uncommitted). And the mid-turn
  `working: false` reading above, which `autopilot-probe.sh` shows every
  run.

## Meeting rooms on a shared floor, /clear, and the visibility boxes (0.16.3)

costmo, 2026-11-29, three shortcomings and three rulings by AskUserQuestion.
What each piece is, and why, is on the code.
- **A meeting is the board's record, seen from both sides.** The floor
  used to box a meeting from this browser's own room windows (`ui.outs`)
  alone, so on a shared floor the other side saw everyone at their desks.
  `/api/floor` now carries `meetings`: every open meeting, with its
  agents by the record and a `rev`. Each floor boxes any whose desks no
  window in this browser has, through the held-meeting path (`heldPlan`).
  His rulings:
  - **The other side opens a room window by clicking the box**, never
    unasked. Only a *held* meeting reopens by itself, and only on the
    side whose app held it: the board keeps whose it was (`held_op`), and
    `/api/floor` says `held` to that side alone and `held_other` to the
    other (QA, PR #70 Low 1: the owner's held room opened on the guest's
    screen, and that open cleared the owner's hold).
  - **Closing one side's window is that side leaving.** The board counts
    room windows (`meeting_windows`, a page's `POP_ID`), and a close ends
    the meeting only when no other window has touched it within
    `MEETING_LIVE_SECONDS`. A hold drops the holding window, and a save
    that lands on an ended room registers none (PR #70 Low 2: it left the
    next Resume's close "leaving" a meeting with no other window).
  - **End meeting ends it for both** (`ended_final`). The other window's
    touch reads `final` and says "This meeting has ended", where a
    non-final end (a reload's) is opened again as before.
- **Either side adds and removes.** A window saves its own changes
  (`add`/`remove`) against the record, never its whole list, which would
  undo the other window's change. Each window follows the record
  (`meetingFollowRecord`): a desk added or removed there is joined or
  taken out here, with a note. A desk this browser cannot take (out in a
  popout of its own) is said once and not marked absent while another
  window is open on the room (`others` on `/open`). A delta's `absent`
  takes the desk out of the present list, which Resume relies on.
- **A desk a room window here has just let go of is not kept for its
  meeting for 6 s** (`LEFT_HERE_MS`, `ui.leftHere`), unless the meeting is
  held. A poll answered just before the board heard an End still lists
  the meeting. Kept from it, the ended meeting was boxed again, and Recent
  meeting rooms took it for one open in a window and left it out (red in
  check-meeting's Resume rows, and in a HEAD-versus-tree A/B). Kept
  entries for a meeting the board no longer lists go at once. The cost:
  after a side closes its own window, its floor takes up to 6 s to box the
  meeting again from the other side.
- **A guest reaches a room only on its own buildings' floors.** A room is
  named by its number alone, so the relay's scope never saw its floor:
  `roomOr404` checks it (this was a gap before 0.16.3).
- **/clear from a room settles on Claude Code's own record of it.** It
  writes no user turn, only a `command-name` context turn on the new
  conversation (desktop-dev's walk of 0.16.2 on 2.1.331). That record is
  the message's receipt (`meetingEntry`), folded under it, and reads
  "cleared — a new conversation". The room used to draw the raw line,
  then say "not recorded — send again" on one desk and "in line" for ever
  on the next.
- **A desk cleared in a room is told again that it is in the room.**
  `room_told.session_id` is the conversation the note went to. The note
  is sent again when the desk is on another one *and the room's own
  record has it there* (the room's window saves that on a /clear). A desk
  moved while its room stood ended, which Resume is about to reopen on
  the room's own conversation, is not told on the way out: without that
  rule, check-meeting's busy-Resume rows went red.
- **The participant boxes take the To chips' rule** (`meetingShowClick`).
  With everyone shown, a click shows only that desk; a click on the only
  one shown shows everyone. A click on another adds it, and otherwise a
  click toggles. The solo desk leaving shows everyone (`meetingShowLeft`).
- Tested by test:floor and test:service (the rows say 0.16.3), and on the
  page by check-meeting (the boxes, /clear) and **check-meeting-shared.mjs**
  (two relay hops, an owner and a guest, both directions). The mutant lists
  are `mutants-0-16-3.suite.json`, `mutants-meeting-shared.page.json` and
  `mutants-meeting-0-16-3.page.json`. check-meeting-box's "typed into
  nobody's window" row was red at 0.16.2 (it counted the room notices) and
  now leaves them out.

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

## The live instance runs from its own clone, and this one is for development

costmo's ruling, 2026-11-18, by AskUserQuestion through appideas-qa, when
the desktop app's work went back to `develop`: **the operator's live
instance (the board on `localhost:8787`, its host, and the plugin's
marketplace) runs from a second clone pinned to `main`,**
`…/appideas-site-dev/orchestratinator-live`. **This folder,
`…/appideas-site-dev/appideas-mcp-orchestratinator`, is the development
tree**, on `develop`, the 0.14.x line. His addition the same hour: "We'll be
doing desktop development with another agent in another session, so that
decision needs to survive." So it is written here, in the deploy skill, and
in the desktop channel's contract (`orchestratinator.consumed`).

Before it, one folder was both. The board's container was built from it,
the host's LaunchAgent ran its `host/run.sh`, and the plugin's marketplace
was a directory source pointing at it. With the folder on `develop`, the
next host restart (a crash under `KeepAlive`, a reboot, an Update) would
have started develop's host against main's board. Any `docker compose up`
here would have replaced the live board with develop's, which refuses
main's host for its protocol number.

So, in this folder:
- **Never `docker compose up`, `host/install.sh`, `launchctl kickstart` of
  the host, or `claude plugin update`.** Each one acts on the live
  instance. `container_name: appideas-orchestratinator` and port 8787 are
  in `docker-compose.yml`, so a compose run here collides with the live
  container rather than starting a second board beside it. That is a
  refusal by accident; do not "fix" it.
- **Development runs on its own ports**: the suites' defaults, a scratch
  board (`PORT=89xx DB_PATH=<scratch> node src/server.js`), page checks on
  private ports, and probes in scratch folders. A dev host started
  by hand or by the app must not register with `localhost:8787` under the
  live host's id: `ORCH_HOST_ID` defaults to the hostname, which is the
  live host's row and work queue. Give a dev host its own board, or at
  least its own `ORCH_HOST_ID`.
- **A release reaches the live clone through `main`**: a PR, QA's release
  check, costmo's merge, then in the live clone `git pull`, and the deploy
  from there (**deploy-both-halves**), or the page's Update, which
  fast-forwards the clone the host runs from. That is the live clone now.
- **A maintenance fix to the live service is a branch off `main`** (0.12.x,
  as 0.12.12 was), merged forward into `develop` after it ships. Both
  times so far, the forward merge conflicted on the version line, and
  taking main's side dropped develop's `"protocol": 1` beside it (bf8079d,
  e54004b). The field now sits after `"type"`, away from `"version"`, so a
  bump merges cleanly (measured with `git merge-file`). After any forward
  merge, read `"protocol"` in both `package.json` files. And keep
  develop's version: develop is 0.14.0 from the same evening (costmo's
  pick), so a 0.12.x bump merged forward conflicts on that line, and
  main's number is the wrong side to take.

**Two things since, both 2026-11-20.** The desktop app's releases do not
go through `main` at all: they are tags on `develop` ("A new machine's
first windows"). And the live instance has had no host on this machine
since that afternoon's clear, which removed the launchd job, its plist and
`host.json` ("The clear of 2026-11-20"). The container still runs. Until
costmo has `host/install.sh` run from the live clone, a board on 8787 with
no live host is that, not a fault to diagnose.

**Since 2026-11-22, `main` is the 0.14 line, and both releases meet
there.** For 0.14.5, costmo merged PR #61 (develop into main, 82a2dad,
whose tree is the candidate 154e5cc's exactly) and tagged `v0.14.5` on
main. The desktop app pins that tag, and its own `main` took the pin move
(ae2ef9e). So "`main` stays on 0.12.x" in "A new machine's first windows"
and the 0.12.x maintenance branch above are history. A maintenance fix now
branches off main at 0.14.x. The forward-merge rule about `"protocol"`
still holds. The order the round used, each step checked by QA before the
next:
1. Both release chains EXIT=0 at the candidate.
2. The PR merged, and the tag on main.
3. QA's identity check: the tag's tree object equals the candidate's.
4. The desktop pin moves to the tag, and the app's `check` passes at its
   own pin.
5. costmo commits and merges the desktop app.
6. The signed and notarized build, and QA's read of the artefact.
7. `publish:release` on costmo's word, and QA's read-back of the public
   bytes against the artefact's hashes.

There was no desktop tag. **The live clone has not moved**: read the same
day, it is on main at 5caf3b5, so the board on 8787 is still 0.12.12. Its
next `git pull` and deploy (**deploy-both-halves**) moves it to 0.14.5,
which refuses any host that does not send protocol 1. So a live host put
back afterwards has to be installed from the same pulled clone. The page's
Update cannot make this move: it needs a launchd host, and there has been
none since the 11-20 clear.

The database moved with the board: it is the named volume of the live
clone's compose project (`orchestratinator-live_orchestratinator-data`),
copied from the old one (`appideas-mcp-orchestratinator_orchestratinator-data`)
while both boards were stopped. The old volume is left as it was, as the
backup from that moment.

## The host

A launchd job (`com.appideas.orchestratinator-host`), not part of the Docker
stack. It reaches out only — the server never connects to a workstation.

```
launchctl kickstart -k gui/$(id -u)/com.appideas.orchestratinator-host   # restart
tail -f ~/.orchestratinator/log/host.log                                 # watch
```

It logs almost nothing after startup, so absence of log is not absence of
activity. **After editing `host/*.js` you must restart it** — nothing reloads,
and a running process older than the file is the most common reason a fix
"didn't work". Compare `ps -o lstart=` against the file's mtime rather than
assuming.

**Every line it writes carries a UTC time, and a failed request names
itself** (issue #5, steps 1–2; `host/log.js`). Before that, the file
held 7,379 failure lines in 11,745 and not one time, and each failure read
`fetch failed` or "The operation was aborted due to timeout" for the
register, the work poll and the events alike. So a burst could be counted
but never lined up with `docker logs -t` or put against a route. The time
goes *after* the tag (`[host] 2026-11-03T19:54:18.123Z …`), because the file
is append-only and still holds every untimed line. Anything anchored on
`^\[host\]` reads both shapes; status.sh's desk-line pattern was widened for
the indent that now follows the time. A failure reads `<METHOD> <board><path>
<refused|timed out|failed (code)|→ status> after Nms`, with the limit beside
a timeout. Read the wait against the limit: the timer runs on the host's own
event loop, so a wait well past it is the host, not only the board.
**diagnose-handoff** has the greps. Nothing else changed with it: the
backoff, the re-register after a failure and the events requeue are as
they were, and the suite says so beside the new assertions.

**The board says when it could not answer** (issue #5 step 3, costmo's
"Hold + slow request"; `src/server.js`, `test/board-log.mjs`). Staged with
six 12 s holds of the board's event loop, the host logged six timeouts and
the board wrote nothing. It now writes `event loop held <N>ms`, a 250 ms tick
more than a second late, and `slow <METHOD> <path> <N>ms <status>` for a
request over 2 s. Method and path only. The two event streams are left out,
and so is the work poll up to its own wait. Read them together: the work
poll is nearly always mid-wait, so it reads slow on *any* hold, and only
another route reading slow names a culprit. Requests that arrive during a
hold read fast. Those lines and Docker Desktop's logs are gone within hours
(a deploy recreates the container; `monitor.log` keeps about 25 minutes),
so **capture-a-burst** saves them while a burst is still happening. The
two lines are the server half and reach the live board only with a rebuild.
What issue #5 turned out to be, once caught: the board shares Docker
Desktop's VM with everything else in Docker, and at 4 GiB a site e2e matrix
ran it out of memory. The board's loop was held 59.5 s until the VM's kernel
killed a MySQL, and Docker Desktop at 8 GiB fixed it (2026-11-03). The board
itself is small, measured 2026-11-17 with `docker stats`: 130 MiB, of about
420 MiB for everything in the VM that day. So the 8 GiB is the site e2e
matrices' (Syncinator Pro calls it the floor for its own), not the board's.
With only the board and light services in Docker, 4 GB is about ten times
what is used; with a matrix running in the same VM, 4 GB is the setting
that failed. A capture
summary's `OOM kills in the VM` line is that reading.

**The server is the other half, and it goes stale independently.** The
**deploy-both-halves** skill is the procedure — its `status.sh` reads both
halves against the tree, with symbol counts in what is served — and a deploy
task is closed with those readings, not with "rebuilt". `src/` is
baked into the image (`build.context: .`; only `/data` is a volume), so a change there
needs `docker compose up -d --build` — and that printing `Container … Running`
instead of `Recreated` means it did *not* take your change. Restart each in its
own command and then check both against the file mtimes. Chaining them behind
`npm test` once exceeded a seven-minute timeout and left a stale container **and**
a stale host while the suite reported green.

Two more facts about that rebuild, both measured 2026-09-01. It blanks
presence for every desk — presence is an MCP session in the server's memory —
while the relay rides out the restart on its own retries, so the board shows a
conversation flowing between desks that look absent. Nothing is broken; one
MCP tool call per desk brings each back. A **Docker Desktop restart** is
different for the session you are in (2026-11-03, the 8 GiB change). Its
orchestratinator tools disappear outright, with ECONNREFUSED at the moment
Docker went down, and no call brings them back; costmo reconnects them with
`/mcp`. Until then, read the board with curl or board-query.sh and say so.
And the `/data` volume is *named*:
the repo's own `data/` directory is test leftovers, not the live database, so
a row repair goes through `docker compose exec -T orchestratinator node` with
better-sqlite3 at `$DB_PATH`, never through a file in the working tree.

**A key written `${ORCH_AUTH_TOKEN}` is read in three environments, and
only one of them is the operator's shell** (PR #52, 0.12.4, 2026-11-06).
Claude Code expands `${VAR}` in a binding's headers from its own
environment, and the host and the hook expand it the same way
(`expandEnv`, two copies; `:-` is for *unset* only, as 2.1.300 sends ""
for a set-but-empty variable). But the host runs under the LaunchAgent with
`PATH` + `HOME` and nothing else, so a Claude Code it starts would send the
literal placeholder (QA measured it on the window layer). costmo's ruling:
install.sh takes an exported `ORCH_AUTH_TOKEN` into host.json when
`--token` is not given, and the host gives a desk's Claude Code that one
variable, set to its key, in the process's environment (`agentEnv`, from
`paneEnv` and `keyVar`), for any binding whose key names a variable.
Nothing is written to disk. When the host has no key at all, its startup
line names the desk and the variable.

Two loops run side by side in [`host/index.js`](host/index.js): `watchLoop()`
relays the conversation, `run()` handles work. Keep them apart. When they shared
one loop, delivering a message blocked the relay for up to a minute — the floor
went silent mid-conversation and then dumped the backlog in one batch.

**Work that waits on a person, or walks the disk, is started and not
awaited.** The same reasoning one level down: `run()` handles work items in
order, so anything slow inside one holds every message behind it. The folder
dialog (`pick`), a conversation read whole (`read`), the recent list and a
search all return at once and answer later as events; the search goes further
and runs as a process of its own, because one 70 MB transcript is a third of a
second of `JSON.parse` on the event loop the relay shares.

**Gone with the window layer: moving every window to a fresh tmux server
when the server lost the right to read `~/Documents`** (costmo, 2026-11-10:
"I will not accept a user ever seeing this error, even once"; seen live
once, 2026-11-14). The refusal measured then belonged to one long-running
tmux server. Whether a desk's Claude Code, now the host's own child, can
meet such a refusal has not been measured. The same refusal once landed on
the operator's own terminal (every process under iTerm2, 2026-11-14), so an
agent whose own commands get EPERM checks its own shell first
(**diagnose-handoff**, first step).

**The host puts one thing on the operator's screen itself, and how was
measured, not chosen.** The folder dialog is one function,
[`host/dialog.js`](host/dialog.js), with a backend per platform: macOS, and
Windows since issue #28 (`host/dialog-win.ps1`). Its header is the record:
four ways of opening a dialog from a LaunchAgent were watched, three are
*drawn and never focused* (or outlive their process), and a cross-platform
npm library was tried and is one of the three. On Windows, from the hidden
Task Scheduler process, the dialog alone opened behind the window in front,
an always-on-top owner made it drawn but not focused, and that owner brought
to the front first (an ALT tap and AttachThreadInput) made it the foreground
window (pc-developer, 2026-11-20, costmo watching). So: do not swap it for a
library, and do not write a Linux backend from first principles — a backend
goes in after it has been watched taking focus from the host's own service,
which is what the **measure-the-desktop** skill is for. A host with no backend says so on
registration (`dialog`) and the page draws its own list for it; that list is
the fallback, not leftover code.

## A question on the floor

From issue #7 (2026-10-01) and 2026-11-22. Each had a reasonable argument
behind the old way, which is why they are here.

- **A form with a question unanswered is never sent.** costmo's ruling. The
  window's own review screen warned "You have not answered all questions"
  and took Enter anyway, and the floor used to match it on the argument that
  a second door should not be stricter than the first. Measured, that
  half-sent: the form submitted one answer short. Now Submit shows the first
  unanswered question and sends nothing, and the route refuses the same form
  (`unansweredOf` in [`src/floor.js`](src/floor.js)). A free-text choice
  with nothing typed is not an answer. The page has its own copy of the rule
  (`askUnanswered`) so Submit can show the tab without a round trip;
  `test/floor.mjs` runs both over the same cases. Do not re-propose matching
  the window's leniency.
- **A question is never a menu, and its form is built from its questions.**
  The words have always been in the call (`tool_input.questions`), and the
  board builds the form from them (`formFromInput`): from the host's `ask`
  event for a desk the host runs, from the hook for any other.
- **A typed answer is an answer**, on a desk the host runs. On the window
  layer the free-text row of a single-select withdrew the whole form
  (Claude Code's clarify hatch, measured 2026-11-02 on 2.1.300), so the
  board sent every answer after it as one message in words
  (`clarifyMessage`, costmo's ruling that nothing chosen is dropped).
  Answers as data have no hatch: the typed words go back as that question's
  answer (`host_ask` in `/api/floor/answer`). The withdraw path is left
  only for a prompt that is not a host's ask.
- **A subagent's hooks do not close a question** (costmo's report,
  2026-11-22: a question vanished from the floor while two background
  agents ran, and every message to the desk was then refused with nothing
  on the floor to answer). The plugin forwards `agent_id`, which Claude
  Code sets only inside a subagent, and `CLEARS_AWAITING` in
  `src/floor.js` ignores an event that carries it. Also shipped on its own
  as 0.14.7, a patch on v0.14.6.
- **The floor does not draw a question's previews.** That was not asked for
  and is not backlog by default: a preview is a mock-up of any size, and
  where it would go on the panel is costmo's call.

## A screen the floor does not know (0.14.6), superseded

0.14.6 (costmo, 2026-11-22, after pc-developer's
`docs/robustness-review.md`: three desks on the PC stood dead behind "Teach
auto mode about your environment?", read as idle) taught the window layer
to read any screen it did not know as "needs you" instead of idle. The
process layer replaced it the same day, and the class it addressed is gone:
a desk's Claude Code has no screen, and what it asks arrives as data or is
declined and said ("How a desk runs Claude Code"). Two rulings from that
round still hold. Claude Code stays on Anthropic's stable channel, with
nobody held to a version the floor was checked against: do not re-propose
a pin. And a new Claude Code is said on every desk its host runs
(`host/version.js`: `claude --version` at each heartbeat, the last reading
kept in `~/.orchestratinator/claude-version.json`; report only, never a
gate).

## A message to a desk that is working

**It is taken into the turn.** A message sent while a turn runs is folded
into that turn (measured on the process path: one result answered both),
and the host emits `delivery: queued` the moment Claude Code takes it
(its lifecycle receipt). The
composer shows "queued — the desk is working" instead of counting to thirty
and saying "not recorded" about a message that arrived. The note is retired
by the message becoming a turn, in either order, because the host's two
loops do not wait for each other and the relay sometimes publishes the turn
first. Holding a message until the turn ended was the whole of what once
made the floor feel broken.

`readTranscript` files a message injected mid-turn from its
`queued_command` attachment record, because Claude Code writes no `user`
record for one (measured on 2.1.220). Without it the floor showed the agent
answering a question nobody could see being asked.

**A desk whose own Claude Code is asking something takes a message and
holds it until the answer; the board's own words wait** (F17, costmo
2026-11-23, replacing the #44 follow-up's refusal of 2026-11-05, which was
the window layer's: typed into a window, a message went into its prompt).
On `/api/floor/chat` a host's ask (`host_ask`) no longer refuses; a prompt
a hook raised still does (`askingWhy`), since nothing holds the message
there, and the panel dims Send only then. The desk's `nudge` verdict still
says `asking`, so the bell, Nudge and a room's notices send nothing. A stale `live.pending` would refuse messages
wrongly. It is cleared by an answer from the floor, by the host saying the
ask is `gone`, by the conversation's next hook, and at session end, and the
panel shows the prompt with Cancel.

## A slash command, the model, and a compaction

How a desk's Claude Code takes each command is in "How a desk runs Claude
Code". What still holds from issues #9, #10 and #15 (0.10.9) and the
2026-11-14 rulings, on the board and the page:

- **A command's receipt leaves one line, not a bubble.** costmo read the
  receipt drawn as the pending bubble as "an artifact outlined in white
  saying /model opus … a message that has not yet sent". So a done command
  draws no bubble, and the line labeled `host` carries what was typed and
  what happened: "/model opus — Set model to … and saved as your default
  for new sessions".
- **A change that was not made stops being asked for** (costmo, 2026-11-14;
  `unask` in `applyHostEvent`): a host error that names the command it was
  carrying out (`command` on the event), or a receipt that confirms
  nothing. Before it, the select stayed on the model picked, with "x asked"
  beside it, and nothing on that conversation corrected it. **And a refused
  pick is not handed back to the message box** (`handedBack` in
  `src/ui/floor.js`): a select's choice is not something the operator
  typed. The page's selects are written only where they changed
  (`fillSelect`), because rewriting them on every poll lost picks made in a
  panel's first seconds. The chat route refuses a bare `/model` and an
  effort level that is not one of Claude Code's.
- **Only `startup` and `resume` are a session starting** (costmo, #15
  Decided 2; `isSessionStart`). SessionStart also fires with `source:
  compact` at every compaction and `clear` on `/clear`, and every
  SessionStart used to wake an archived floor and ask a rescan.
- **A live session outranks an ended one.** A `/clear` ends one session and
  starts the next in the same second, and on `updated_at` alone the two
  tied: the floor showed the ended row's state or the new row's empty
  model, by chance (his "works sometimes, not others"). Every "the desk's
  newest session" read orders `(ended_at IS NULL) DESC, updated_at DESC`,
  and the host names its session on every receipt.
- **A compaction's state is the hooks' and the transcript's**: PreCompact /
  PostCompact (and the SessionStart a compaction fires just before
  PostCompact), the summary as a `context` turn labeled `compact-summary`
  (`isCompactSummary`), the boundary from `compact_boundary`. Any prompt,
  turn or tool ends a compaction the hooks never finished: a `/compact`
  with nothing to compact writes nothing, and once left a desk "compacting"
  for six minutes.
- **A StopFailure fires when auto-compact thrashes, not when it works**
  (2.1.300). Its twin in the transcript is an `assistant` record flagged
  `isApiErrorMessage` with `model: "<synthetic>"`, which the relay files as
  an `error` turn rather than the agent's words.
- **A paste wrapper is unwrapped on the way to the floor** (`unwrapPaste`):
  a long paste into a terminal is recorded inside `<pasted_content id=…>`,
  and the floor draws the words, not the tags.

## /mcp from the floor, a reconnect the board asks for, and a room's notices

costmo, 2026-11-19, three rulings by AskUserQuestion, measured then on
2.1.328 on the window layer, with a scratch board that was stopped and
started again.

- **A bare `/mcp` from a desk's box or a room reconnects the desk's own
  server** (`mcp_reconnect`, with the binding's server name: `server` from
  `deskIn` in `host/identity.js`, since a hand-written `.mcp.json` need not
  call it `orchestratinator`). In a terminal `/mcp` alone opens the "MCP
  servers" panel and reconnects nothing, which is what the floor used to
  meet. `/mcp reconnect <name>` names another server; `/mcp` with any other
  arguments goes as a message.
- **The board asks a host to reconnect a floor desk whose tools dropped**
  (`reconnectDue` in `src/floor.js`, work kind `reconnect`, `reconnect:
  true` at registration, kept on `hosts.reconnects`). The desktop app runs
  its board as a child process, so every launch is a fresh board, MCP
  sessions live in the board's memory, and Claude Code does not connect
  again by itself. He used to `/mcp` each desk by hand. "Dropped" is three
  facts together: a desk the floor holds, no MCP session, and an `agents`
  row. Only an MCP connect or a tool call makes that row, so a desk that
  never connected (every stand-in in the suites) is never asked. An idle
  connected desk never reads as dropped, because Claude Code holds its GET
  stream open and `sweepIdleSessions` skips a streaming session. A desk is
  asked after `RECONNECT_AFTER_MS` (20 s), once more two minutes later, then
  left alone until a session comes back. It is checked at the host's work
  poll and on a 5 s board timer that wakes the poll, because a poll can sit
  25 s in its wait. The host sends `mcp_reconnect` (on the process path the
  tools came back at once, measured) and says it on the desk. A lost
  `reconnect` item is said nowhere (`lostWorkWords`): the board asks again.
- **A desk is sent a message as it enters a meeting room, and another as
  it is back on the floor** (`roomNoticeText`, `roomNoticePlan`,
  `noticeRooms` in `src/floor.js`). He used to type the first one himself
  at the start of every room. His pick was a message at each change. The
  other offers were the note riding on the next message, and hidden
  context from the plugin's UserPromptSubmit hook. Do not re-propose
  either. Each notice is one line, wholly one `<meeting-room>…</meeting-room>`
  block, so the relay files it as a `context` turn labeled `meeting-room`
  (`contextTagOf`) and the floor draws it as a quiet line, never as his
  bubble. On a real window, each got one short line back ("Okay, I'm in
  the room."), which is the cost of that pick. What each desk was last told
  is the `room_told` table, not memory: the app restarts its board on
  every launch, and a desk told it is in a room is still owed the way
  back. Leaving uses the twin sweep's rule for whether a room still holds
  a desk (`roomHolds`), so a reload of the room's window (End, then Open
  within a second) sends neither notice, End meeting sends the way back at
  once, and a window that crashed sends it after `MEETING_LIVE_SECONDS`
  plus `TWIN_UNHEARD_MS`. A desk moved straight into another room is told
  of the new room only, and told nothing when the new room has the same
  others (`quiet`; his pick the same evening, after a stale room the app
  reopened and the room he opened beside it, the same two desks in each,
  sent the note twice). **A notice is never a queued note**: one that meets
  a working window comes back from the host as `delivery: queued`, and the
  page drew that as his bubble, "queued — the desk is working", which
  nothing retired, because a notice becomes a `context` turn and never a
  user one (desktop-dev, from his screenshot). The board drops a delivery
  for wholly-tagged text (`WHOLE_TAG`), and a context turn carrying the
  queued words retires a note as a user turn does. A second session made for a room is told nothing
  on the way out, because it is being closed. A desk whose window is
  asking, held by an editor, or on an offline host is not marked told,
  and is tried again at the next look. Run from the sweep: every route a
  page polls and every meeting route, a touch included, so a room's own
  window keeps it going with no floor tab open.

How it is tested: the decisions and both board halves in `test:floor`
("what a desk is told…", "reconnecting a floor window…"), the host's
`mcp_reconnect` in `test:host`, the slash menu and a notice's line in
`check-chat-controls.mjs`. The board's half was seen end to end on
2026-11-19, on the window layer: in costmo's app a 22 s relaunch healed by
itself, and a 6-minute one was reconnected by the host about 30 s after, on
both desks. A room opened and ended put both notices in the conversation,
filed as `meeting-room` lines.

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
  file past 4 MB for that.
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

## Claude Code signed out on a desk's machine

costmo, 2026-11-19, in the release-prep round (meeting room 22 with
orchestratinator-desktop-dev): "Host signs in". Measured first on 2.1.329, a
window with no credentials and onboarding done, on a tmux socket of its own.
Idle, it is an ordinary composer with "Not logged in · run /login" at the
right of the status row under it, and nothing in the transcript. Sent a
message, it writes one assistant record, `isApiErrorMessage: true`, with the
text "Not logged in · Please run /login", and the composer reads "Once fixed,
resend your message". So the floor drew the desk as idle, then showed the
operator a command as its answer. Both are faults by this file's own rules.

- **The host reads the machine, not each desk** (host/auth.js).
  `claude auth status --json` (`loggedIn`, about 0.25 s at load 67) at every
  heartbeat, and at once when the relay sees that error record (`noteTurn`).
  It says the result at registration (`signed_out`, kept on the host's row).
  The transcript's record counts on its own (`auth.said`), because a
  credential that is there and no longer accepted can still read as signed
  in to `auth status`. A reply from any desk ends that.
- **USER and LOGNAME are filled in when missing** (`claudeEnv`). With HOME
  and PATH alone Claude Code says a signed-in Mac is signed out (the app's
  agent, measured 2026-11-09). launchd gives a LaunchAgent both (read off the
  running host); a host started by another parent may not have them, and
  every desk on it would then read as signed out. `test:host` starts its host
  with both empty for that row.
- **The board refuses what would fail, in words** (`signedOutWhy`, beside
  `askingWhy`): a message, the bell, a room's notice. The desk carries
  `signin` (`signinWhyNot`), and the panel draws a box with **Sign in** in
  the prompt box's place. A prompt the window shows outranks it. The tab
  pulses for it as for a question (`deskAsking`), because nothing the desk is
  asked can be answered until he presses it.
- **Sign in is the host running Claude Code's own sign-in** (`signin` work,
  `POST /api/floor/signin`, an audit row `claude.signin`). `claude auth login`
  with no terminal opens the browser on that machine and waits on a local
  port until the person finishes (the desktop app runs it the same way). It
  waits on a person, so it is started and not awaited, one at a time: a
  second press says the first is still open. A failure is an error turn in
  Claude Code's own last words. The app's own `?signin=1` seam was offered
  by desktop-dev and not used: the host's way is the same on the Docker
  board and in the app.
- **After a sign-in, each running desk's Claude Code is started again on
  its conversation** (`reopenSignedOut`). Whether a running process takes a
  sign-in made by another is not measured: it needs a real account, and an
  agent cannot sign in. A new process reads the credentials as it starts.
  Never mid-turn: a signed-out process cannot be working. It runs on the
  host's line (`later`, drained before each work poll), and the board hears
  "signed in" only after it, so nothing is sent to a desk while it is being
  started again.
- **A host says it can** (`signin: true` at registration, `hosts.signins`).
  A host from before it would drop the work, so the box dims Sign in with
  why. It is a field added, so the protocol number did not move.

**The desktop app's setup reads the sign-in its own way, with no shell**, so
a key only in `~/.zshenv` passes the host's check and not setup's
(`signin-methods-probe.sh`, **measure-a-real-window**, 18, has every method).

Not measured, and left: whether the restart above is needed at all, and
`claude auth login` started from a launchd host on a real desktop (the
app's own run of it is measured). The first real sign-out on his machine
answers both. How it is tested: `test:host` ("Claude Code signed out on this
machine", the stand-in answers `auth status` and `auth login` from files),
`test:floor` ("Claude Code signed out on a host"), and **check-signin.mjs**
in **verify-ui-change**, with `mutants-signin.page.json` beside it.

## A new machine's first windows (0.14.0 to 0.14.3)

2026-11-20, the day the desktop app went out as a signed build and costmo
installed it on a second Mac. It showed three things, each fixed the same
day; two were in the window layer and went with it. **This section was written afterwards from the code's own
comments, the commits and the scratch logs of the session that did the
work**: that session's history was lost the same afternoon (the next
section), so nothing here is from memory, and where the record did not say,
this says "not known".

**A desktop release is a tag on `develop`** (costmo, 2026-11-19; recorded
in the app repo's `docs/follow-ups.md`, "Pin a release tag"). The desktop
and Docker releases are separate lines. A desktop release is not a merge to
`main`: he tags `develop` after `npm run release-gate` passes at that
commit, the app names the tag (`#v0.14.3`), and `main` stays on 0.12.x for
the Docker instance. So "a release reaches the live clone through `main`"
above is the Docker line's rule, and "the full chain runs before any merge
to main" reads, for the desktop line, as the gate before the tag. **The
app's version and this repo's are kept the same** (costmo, 2026-11-20). The
app took 0.14.1 alone, which is why there is no `v0.14.1` here: v0.14.0 is
b3127e4, v0.14.2 is d1fe63a, v0.14.3 is 5fcb0b8, v0.14.4 is 58a648f.
**From v0.14.5 (82a2dad) the tag is on `main`**, so the rest of this
paragraph describes 0.14.0 to 0.14.4 ("Since 2026-11-22", near the top).

- **The 0.14.0 gate's reds** (EXIT=1 at 6826bab, EXIT=0 at b3127e4). The
  one that still teaches: `drive.mjs`'s drag sent `mouseMoved` with
  `button: 'none'` while the button was held, and Chrome does not take that
  as a drag, so a textarea's resize handle stayed where it was
  (check-chatbox, check-pop-foot). A move with the button held names the
  button. The other two were in window-layer code, since replaced.
- **Inside the app the header shows the app's version** (0.14.2,
  `headerVersion` in `src/ui/app.js`, lifted into `test:floor`). The app
  was 0.14.1 on an Orchestratinator 0.14.0, the header said one and the
  app's Settings the other, and to a person that is one screen
  contradicting another. The number comes from the user-agent token the
  app already sends (`OrchestratinatorDesktop/<version>`); this instance's
  own number stays on the tooltip. In a browser nothing changed.
- **Backlog from that day, not built**: a meeting room should survive
  closing the app or the floor it came from (`docs/backlog.md`, with what
  each repo's half is).

The header is tested in `test:floor` and check-attention.

## The clear of 2026-11-20, and what the record is since

About 12:30 PST that day costmo ran the app's "A fresh install from
nothing" on this machine, meaning it for the test Mac. Read afterwards.
What it took, because each one explains something that will look wrong
later:

- **The launchd host of the live instance.** The job was booted out and
  its plist and `~/.orchestratinator/host.json` deleted. The Docker board
  on 8787 still runs (0.12.12, main) and has no host on this machine.
  Putting it back is `host/install.sh` run from the live clone, with the
  board's key, and it is costmo's to run or to ask for.
- **`~/.claude` and `~/.claude.json`**: every session's transcript, every
  folder's local-scope binding (so every desk that was not bound by a
  `.mcp.json` is unbound until it is taken again), the settings, the
  installed plugin, and each agent's memory directory.
- **The app's profile, so the app's board.** It was restored at 20:46Z
  from the newest whole backup in Downloads, which is the *Docker* board's
  export of 2026-11-20 03:00Z. On it this floor and the
  orchestratinator-desktop channel stop at 2026-11-19 05:11Z, the hour the
  work moved to the app's board. So the board lost two days of these two
  channels, not seventeen hours: every message and task written on them
  after that hour, and the desktop channel's contracts. A message number
  above 3525 cited in this file or the app's documents names a message
  that no longer exists, or another floor's: the restored board's newest id
  was 3700, and new messages count on from there.
- **The contracts were written again that afternoon**, from this file, the
  code and the app repo's documents, each with a `restated` line:
  `orchestratinator.attention`, `orchestratinator.window_moves`,
  `orchestratinator.app_setup`, and `orchestratinator.consumed` (v9 kept,
  its later sections added, v10). The board counts versions from 1 again,
  so "attention v3" in an older note is the content of today's v1.
- **What survived**: both repos, the Docker board and its volume, and the
  lost sessions' scratch directories under `/private/tmp/claude-501/`,
  which is where the gate results above were read from. `/tmp` goes at a
  reboot. No Time Machine backup exists (off since 2021), and no local
  snapshot.

How all of that was read, as three commands and the order they pay off
in, is the **recover-a-lost-record** skill.

**A desk's Claude Code gets a person's environment and nothing of the
host's** (found by the app's agent that afternoon; decided and built in
0.14.4, costmo having handed the call over: "make the open decision based
on what is going to be smoothest to the operator and end user
experience"). After that day's clear every window the app's host opened
carried the host's settings (`ORCH_URL`, `ORCH_AUTH_TOKEN`, `ORCH_HOST_ID`,
`ORCH_HOST_SUPERVISOR=app`, …) and no `TMPDIR`, so a host, board or suite
started by hand in one silently became the app's (measured: a host suite
run there read one red, the host meant to have no key having the app's).
So `windowEnv()` in `host/claude.js`, which is what a desk's process is
started with (`agentEnv`), gives:
1. **No `ORCH_` variable.** An agent's shell is somebody's terminal, and a
   board, host or suite started in it should behave as it would in any
   other. The suites reach their stand-ins by flag files for the same
   reason.
2. **The key only where the binding names a variable** (`keyVar` in
   `host/identity.js`), and a seat's four variables. A desk with a literal
   key, which is every desk the app binds, gets nothing: its key is in its
   binding.
3. **`TMPDIR` filled when missing** on macOS (`getconf
   DARWIN_USER_TEMP_DIR`), and **`USER` and `LOGNAME`**, because with HOME
   and PATH alone Claude Code says a signed-in Mac is signed out.
4. **None of the markers a Claude Code session sets for its children**
   (`PARENT_SESSION`): a Claude Code that inherits them writes no
   transcript ("A host on Windows").

Leaving the key in, and fixing it in the suites alone, were weighed and not
picked. It is written in `orchestratinator.consumed`,
`host.windows_inherit`.

## A file attached to a message

Issue #31 (2026-11-17, costmo's rulings by AskUserQuestion that day). A file
dropped, pasted or picked in a desk's box, or a meeting room's, stands above
the box as a chip (a thumbnail for an image, larger on hover; its extension
for anything else) with its own ✕, and goes with the next Send. It is three
hops, because a window reads its own machine's disk and the board may be a
container on another one: the page uploads each file **on attach**
(`POST /api/floor/upload`, so the chip can say "ready" before Send), the
message names the staged ids, and the desk's host fetches each one, writes
it under `~/.orchestratinator/uploads/<id>/<name>` and types the path under
the words (`withAttachments` in [`host/uploads.js`](host/uploads.js)). Six
things behind it, each of which looks simpler than it is:

- **Outside every repo, and Claude Code may read it there.** Inside the
  desk's folder an attachment is a change in somebody's working tree
  (costmo: not git-visible). Outside it, measured on 2.1.326 with a probe in
  **manual** mode: a Read of a text file and a PNG under
  `~/.orchestratinator` raised no permission prompt, and a message with two
  paths (one with a space) was recorded exactly and both were read. On a
  machine whose settings do ask, it is an ordinary prompt on the floor.
- **The path is text in the message, not an image.** The agent reads a file
  when it wants it, which is also what lets a 100 MB log go without filling
  the context.
- **Lifetime is Claude Code's own** (costmo: "the operator should not have
  to think about it"). The host keeps a file for `cleanupPeriodDays` from
  Claude Code's `settings.json`, 30 when unset, read at every heartbeat's
  sweep, never under a day (Claude Code reads 0 as "keep nothing"). That is
  how long the transcript naming the file lives. A file sent again is kept
  from that send. The board keeps its staged copy an hour from attach or
  last send, and does **not** delete it when a host fetches it: a meeting
  room sends one file to desks on several hosts, and an error turn hands
  the files back to the box to be sent again.
- **100 MB a file, twenty a message** (costmo). Refused on the page before a
  byte is sent, on the declared length before the board reads one, and cut
  off at the cap while streaming. The body is never parsed (server.js skips
  the path, so a `.json` file is not read as a request) and never held
  whole in memory: the board shares Docker's VM (issue #5).
- **A host says it takes files, as it says it takes seats.** `uploads: true`
  at registration, kept on `hosts.uploads`. A host from before ignores
  `files` and would type the words alone, so the board refuses files to it
  in words (`host_no_uploads`) and the paperclip is dimmed with the same
  sentence. The desk's `hosted.host_id` in `/api/floor` is how the page
  finds that row; it was not in the projection, and the page check's first
  row is there because the paperclip read live by fallback without it.
- **The board never serves an upload to a page.** Thumbnails are drawn from
  the File the page holds, so nothing from the operator's clipboard becomes
  a document on this origin. The route's reasoning is beside adminGuard's
  in [`src/web.js`](src/web.js) ("A route that takes bytes"), as the issue
  asked, not a widening of that comment.

What the page does with the result: the host writes the list as `Attached
by the operator:` (`Attached from the floor:` until costmo renamed it the
same day, still read) and one `- <path>` a line, after a blank line, and
`splitAttached` draws a user turn ending in exactly that as its words plus
file chips, the path on hover. Anything else that only looks like a list is
the operator's words, left as typed. The page and the host spell the header
once each and `test:floor` holds them to one. A pending message of files
alone is matched to its turn by the first file's id and name, which only
its own path holds (`attachMatch`): an empty match took the next user turn
of any kind, and the name alone took an earlier message carrying a file of
the same name (the room check sends one screenshot twice for that). The chips are one row,
scrolled sideways: two rows pushed the panel's foot off a 640px window.

Left out, with why: **thumbnails in the history** (the board keeps no bytes
after its hour, and a recorded turn is drawn from the transcript, which
holds a path); **a progress bar** (a local board takes 100 MB in about a
second; the chip's spinner is the receipt); **a slash command with files**
(the window reads the line as a command, so there is nowhere to put them;
refused on the page and the route). `check-attach.mjs` in
**verify-ui-change** is the page; the host's half is "a message with files
attached" in `test:host`.

What PR #58's review added (QA, 2026-11-17, 1 Low + 8 Info), each a rule
now:

- **A command is the board's `commandOf`, on the page too** (`commandLike`
  in the attachments section, a copy, and `test:floor` runs the two over
  the same messages). The page's first rule, "starts with / and a letter",
  refused files on "/Users/me/build.log keeps failing", which the board
  takes, and called it a command.
- **The host's error is the why, then "; nothing was typed"**, never "not
  sent — …": a meeting room puts "not delivered — " before a desk's error,
  and the two read as a stutter. A folder the host cannot write names its
  file ("x.png could not be written on this machine (EEXIST)").
- **Nothing in the box is cut.** Files a failed send hands back go back
  every one, and Send says when the box holds more than twenty and how
  many to take out. A `slice` there dropped them without a word.
- **A body shorter than its content-length never reaches the agent, and
  Node's fetch is what stops it**, measured on Node 24: it throws
  "terminated" before `fetchUpload`'s own size check runs, whether the
  board closes or drops the socket. That check is a second guard, so QA's
  mutant removing it survives by design; the row asserts the outcome.

One item was left for a later branch, and the reason is what stops it
being re-proposed as a gap:

- **A fetch may outlast the board's 90 s host-live window** (Info 8). It
  takes a board on another machine at about 9 Mbit/s or less to fetch
  100 MB that slowly; locally it is a second. The two fixes behave
  differently (the host touches the board while a fetch runs, or the fetch
  times out under 90 s and refuses large files on slow links), so it is a
  choice to make with a slow link measured, not a guess. Meanwhile the
  floor draws that host's desks unreachable until the fetch ends, then
  live again, and the message is sent then.

## The milestone audit's foundation (0.12.11)

QA's coverage and testing audit (2026-11-17, at 0771ea8) was the gate to a
milestone, and costmo's word for the round was "solidify our product and
provide the foundational proof before we pivot into some new features".
It ruled in findings 1–5 and two foundation items. The report is in the QA
repo (`projects/appideas-mcp-orchestratinator/audit-2026-11-17.md`).

- **An open question never leaves the floor while Claude Code asks it**
  (finding 1, High). docs/backlog.md has the whole account. A prompt is
  closed only by the work of the session that raised it, and every
  heartbeat says again what each desk's Claude Code is asking (`ask`
  events, `standingAsks`), which is how a board restart, every deploy, no
  longer forgets them.
- **Work a host takes is done once, handed out again, or said lost**
  (finding 4; the guarantee is written above `takeHostWork` in
  `src/db.js`). It used to be marked taken as it was handed out, and a
  host stopped mid-line lost the rest of its batch without a word. A host
  says each item finished as soon as it is (on the next poll, or at once
  while more of its batch is still to go: `sayDone`, after QA's L1 in the
  re-measure), a host stopping finishes the
  item in hand (`ORCH_STOP_DRAIN_MS`, 15 s) and hands back what it never
  started, and each run of a host has a `boot`, so the next run's
  registration sorts what an earlier one left: reads are handed out again
  (`REHANDED_WORK`), and anything that acts on a window is closed and
  said on its desk in an error turn (`lostWorkWords`). A chat's turn
  quotes the words, says it "may not have been sent" (the board cannot
  know), and an error turn is what hands them back to the box.
  At most once for window work, on purpose: a host can die after typing
  and before saying so, and a message typed twice is the worse failure.
- **The stop sign is tested at the process** (findings 2 and 3): it
  reaches Claude Code as its `interrupt` request and the turn ends. Press
  yes / no, a blind key for a prompt nobody could read, is refused by the
  host in words now that every prompt arrives as data. Rows in `test:host`.
- **One stack** (finding 5): Tests, above.
- **The release gate is one command: `npm run release-gate`** (item A).
  Every suite and the release page checks (thirty-four since 0.17.14; `ALL` in run-release-pages.sh is the list), on the Node and the
  packages that ship, with one log whose first line names the head, the
  tree and `node -v`, and whose last is `EXIT=`. Both halves run even
  when the first is red. Measured with a red seeded in a copy, one in
  smoke and one in check-attach: `EXIT=1`, both named. It replaces
  running `npm test` and `run-release-pages.sh` by hand at a release.
- **The project owns a coverage reading: `npm run coverage`** (item B).
  The instrument is QA's from the audit, kept as measured
  (`scripts/coverage/`: the preload, `report.mjs`, `run.sh`; and
  drive.mjs records page coverage when `PAGECOV` is set). Over the
  audit's own snapshots, `report.mjs` gives QA's per-file table exactly:
  88.4 % code lines, 94.1 % functions, 77.8 % branches at 0771ea8, the
  baseline. Three things it needs, each found the hard way: a process ended
  by a signal writes no coverage, so the preload snapshots before every
  SIGKILL and on SIGTERM; each snapshot resets V8's counters, so every file
  is kept and summed; and page logic is tested from lifted copies in
  `data/`, which the preload keeps and the report credits back to
  `src/ui`. Not seen by it: the hub SharedWorker and windows a page opens
  itself.

## Moving a desk to another floor

Issues #24 and #18, 0.10.10 (2026-11-03, task 253; measured on 2.1.300).
A move is a seat change two doors lead to — Take a desk naming a folder
bound elsewhere, and **Move to another floor** on the desk's nameplate card
— and both end in one function, `seatDesk` in [`src/floor.js`](src/floor.js),
so they refuse the same things in the same words. Four rules, each the
opposite of what ran before.

- **A move that ends the floor's Claude Code starts a new conversation**
  (costmo, #24 Decided 2). It used to reopen on the one the window had been
  on, and that was refused every time on the live board, 10 of 10
  (2026-10-19 → 11-02): the window just closed was still in Claude Code's
  roster, and the check that refuses a conversation another process holds
  took it for an editor. Telling the floor's own closing process from a
  real second holder by timing is the brittle part, and it was ruled;
  resuming without asking is two copies of one conversation. The old
  conversation stays in its folder; the picker and History reach it.
- **A move whose desk runs no Claude Code opens on the last conversation**
  (costmo, #24 Decided 3: "Last conversation"), the open path in `bind`.
  There is no closing process for it to meet, and a real second holder (an
  editor) is still refused there, naming its pid.
- **A move un-retires the agent's row on the floor it lands on** (#24
  Decided 1, ruled by QA). Every move retires the row it leaves, a retired
  agent has no desk, and only that agent's next MCP connect un-retired it —
  so a move *back* was in no floor's payload until its window connected,
  and for good when the window never came: 5 of the 10 refused live moves,
  the reported one among them. The `bound` handler un-retires beside the
  retire.
- **The card's route takes no path** (`POST /api/floor/desk/move`
  `{channel, agent, to}`). The folder and host are the board's own record of
  the desk (`hosted_desks`), so Take a desk's check — "never a path the board
  has not seen the host name" — is not widened for anything: this route never
  reaches it, and every request that carries a path still goes through it.
  The `bind` work no longer carries `resume`: it said `true` on every move
  and nothing read it.
- **A move the host refuses is said where the agent still is, and the page
  waits to find out** (QA, PR #33 finding 1). The board accepting a move is
  not the move: the host can still refuse it — a window the board took for
  idle is working, an `mcp add` fails. `bind()` used to say that for the
  *target* desk, which has no hosted row until `bound`, so the board dropped
  it (`applyHostEvent`'s ownership check) and no floor said anything — while
  the card's move had already taken the operator to the target. Now a
  refusal before anything is rebound is said on the desk it was moving
  *from* ("not moved to <floor> — …"), and both doors onto a move keep their
  dialog open until `moveOutcome` in `src/ui/app.js` reads the desk seated on
  the target (then the page follows) or that refusal (then the dialog shows
  it, and the page stays). The target's seat, made when the board took the
  move, stays behind undrawn (#20) — a new floor named in a refused move is
  an empty storey until removed, as with any take the host refuses.

- **Take a desk opened from a floor keeps that floor when a folder is
  chosen** (costmo, 2026-11-16, 0.12.8; `takeListing` in `src/ui/app.js`).
  A bound folder used to put its own floor in the form, so an operator
  standing on a floor who chose a folder to bring over got "bring it onto
  the floor it is already on". Now the floor is the operator's: the one
  the dialog opened on, or whatever they have picked in it since, and a
  folder bound elsewhere is a move to it, said by the title, the note and
  the button ("Move to lab") before anything is pressed. Opened from all
  floors, where no floor is being looked at, a bound folder still proposes
  its own. The reading taken of "should not change": a floor the operator
  picked by hand in the dialog also survives the next folder, where an
  unbound folder used to put it back to the floor the dialog opened on.
  Read on a page with a folder bound on another floor: from `lab` the
  form held `lab` and "Move to lab"; from all floors it held the folder's
  floor and "Bring onto the floor". The folder was chosen through
  `browseTo()`, which is what a row's click calls, not through a click.

Two page facts behind the card. **"All floors" with two or more floors is
the building, and a storey there is navigation** — a click on a desk rides
to its floor, so no card is ever open in it; a card opens on one floor, or
on a board with a single floor, where nothing is collapsed and no floor is
chosen. `floorOpenDesk(…, { follow: true })` goes to the target from both,
fetching `/api/floor` first, because a floor named a moment ago is not in
the payload yet and `render()` drops a filter naming a floor it does not
have. And **a desk with a hosted row is exactly as live as its host**
(`live_` in `buildFloor`), so the card's disabled Move — Take a desk's
`no_host` words under it — is only ever seen on a desk no host runs; a desk
whose host is gone is not drawn at all (#20).

`seed-move.mjs` + `check-card-move.mjs` in **verify-ui-change** drive the
card on both views.

## Releasing a folder from another instance

Task #292, 0.12.7 (2026-11-08; measured on 2.1.300 with two real hosts and
a real window, in both directions). Take a desk on a folder bound to
another instance used to say "is bound to <address>, not this board. Change
it there." It now releases the folder from that instance and seats it here.
The need was the desktop app: it runs an instance of its own, so every repo
of an operator who already uses the Docker one was bound elsewhere and
refused, and the instance being left may not be running to change anything
on.

**"Instance" is costmo's word, and the page's, for one running
orchestratinator.** This file says "board" for that all over, and also for
the rows-per-agent view. He asked what "board" meant (2026-11-08). New
words an operator reads say instance, release, and the address. The older
text is not renamed.

- **The reversal is costmo's, and it is narrow on purpose** ("We need to be
  able to 'release' an agent so that it can be opened by another
  instance"). `host/mcp.js` said an entry pointing at another instance is
  never touched, and that went in with Take a desk itself. No failure is
  recorded behind it; it is the one-instance rule applied to the config
  file. What it protected is kept by the shape. Only the folder the
  operator named is touched, on their click, on the floor taking it. The
  request names the instance being left (`from_board`). The board checks
  that against the host's last reading and the host against the disk at the
  bind, so a binding that changed since the click is refused, not followed.
  The host still only writes entries for its own instance, and a third
  instance's entry in the same file stays. Do not widen it to a host
  releasing on its own judgment.
- **A release is never a move.** `from` on a bind names a desk on *this*
  instance for the `bound` handler to unseat and retire. The names a
  folder carries elsewhere are nobody here, or, after a restore, a real row
  that is going nowhere. So `seatDesk` has a fourth mode, `release`, that
  sends `release: { board }` and no `from`, whatever floor it lands on.
- **Both scopes are cleared.** Local scope by the name each entry was
  written under (`localEntries`; a hand-added one need not be called
  `orchestratinator`), and the folder's `.mcp.json` for the named
  instance. Leaving the file's entry was not an option: beside a local one
  it raises the approval question on every fresh window, and under another
  server name the window connects to both instances. That file may be
  tracked, so a release can dirty a repo's tree, as an import already does.
  The dialog says so before the click.
- **The conversation goes by a move's two rules.** A Claude Code running in
  the folder is ended and a new conversation opens (#24's race is the same
  race): this host stops its own, and the instance being left lets its own
  go when it reads the folder's new binding (`letGoIfReleased`). With none
  running, the desk arrives on the conversation somebody last spoke in
  (`lastSpokenIn`, the session picker's bounded reads), because this host
  never watched the folder and has no pin. Measured on the window layer:
  the resumed conversation answered `whoami` as the new instance. With
  `open: false` nothing is opened, which is what a caller working through
  a list wants.
- **What became of a take is read from `GET /api/floor/take`**
  (`live.takes`: asked, then seated or refused in the host's words). The
  desk being released has no row on this instance, and the board drops a
  host's error for a desk it has no row for. That was the gap PR #33 closed
  for a move only, and a plain take's refusal was lost the same way; both
  are on record now. The host's refusals carry `taking` so the board knows
  which take. The dialog waits on it (`waitForTake`).
- **A host says it can (`release: true` at registration), and the protocol
  number did not move.** A host from before this reads the work as a plain
  take and leaves the old binding beside the new one, so the board refuses
  to ask one (`old_host`) and the dialog disables its button with the
  reason. A field was added and nothing was reshaped, which is the
  protocol's own rule.
- **The host being left looks before it acts** (`boundAt`,
  `letGoIfReleased` in `host/index.js`). It learns a binding has gone at
  its next rescan, up to a heartbeat later. Measured before the fix: the
  instance that was left received every turn of the new conversation for
  40 s, because its host found the other host's Claude Code by its folder
  and followed it. It now reads the binding when work arrives for a desk
  and when a Claude Code comes up in its folder (`Desk.watch`), and lets
  the desk go: 0.9 s on the same rig. A local-scope file that cannot be
  read concludes nothing. A host on an older build still takes its
  heartbeat.
- **A poll says when its cursor is another instance's** (`since_ahead`).
  Ids count per instance, so an agent arriving with a remembered `since`
  above this one's newest id polled empty for ever, and the empty poll
  wrote that number down as what the agent had read. The poll now reads
  from this instance's own record of the agent and says so. "Newest" is
  SQLite's counter for the column (`sqlite_sequence`), not `MAX(id)`:
  deleting a floor takes its messages, and `MAX(id)` would then fall below
  cursors this instance handed out itself.

Two calls on the dialog were costmo's, asked both ways (2026-11-08). A
folder bound elsewhere stays out of **Recently opened**, so five places do
not fill with another instance's desks on a machine that runs two; it is
reached with the folder dialog. And the dialog starts on **the floor it was
opened from**, not the floor the folder had on the other instance, which is
not offered at all unless this instance has a floor of that name. The agent
keeps the name the folder gives it. The first cut proposed the floor it
had; do not put that back.

What a release does not bring: messages, tasks, contracts and the agent's
floor on the other instance. Those come by backup and restore, and the
app's "bring everything over" is built on this route in its own repo. The
conversations are the folder's and come with it.

Not measured: a chat held in an editor across a release (it followed a
rebind on one instance in 2026-09; a change of address is the same
re-read, unwatched), and a host being left that runs an older build.

`two-instances.sh` in **measure-a-real-window** is the rig it was measured
with (two throwaway instances and a host each, on the window layer), and
`check-release.mjs` in **verify-ui-change** is the page.

## One agent, several sessions

0.12.9 (costmo, 2026-11-16). One agent can be in several places at once, each
a session of its own: on several floors, and in several meeting rooms on one
floor. His case is the QA agent reviewing three projects' PRs at once, and
auditing with one agent while reviewing with another. It is built on one
measurement and four of his rulings, and each part of it replaced a sentence
that used to be true here.

**"One agent per checkout" was Claude Code's limit, and it is not one.**
[`docs/desk-from-the-floor.md`](docs/desk-from-the-floor.md) said so: local
scope holds one `orchestratinator` entry a directory, so every window in a
folder is that folder's desk. Measured 2026-11-16 on 2.1.325, on a throwaway
board and a tmux socket of its own: a folder bound as `ms-a/qa`, one window
started plain and one with `claude --mcp-config <file>` naming `ms-b/qa`
**under the same server name**. The board counted one MCP session on each
floor and two in all, so the file's entry takes the folder's place in that
window; no approval dialog was drawn. Then, through the tree's host: both
answered `I AM ms-a/qa` and `I AM ms-b/qa` to the same question, a third
answered `I AM ms-a/qa-2`, and one closed and reopened with `--resume <id>
--mcp-config <file>` answered with the word it had been told to remember
before it closed. [`host/seats.js`](host/seats.js) is the record.

The host calls such a desk a **seat**. Three things about it, each of which
looks like it could be simpler:

- **A seat is a Claude Code of its own, told apart by the host's record,
  never by directory.** It is started with `--mcp-config <its binding
  file>` (`seatConfig`) and four variables (`agentEnv`), and the host knows
  it from its own seat record (`host/seats.js`). A seat's roster sessions
  are its own process's only; the folder's own desk has the rest, a
  terminal's or an editor's included (`watch` in `host/index.js`).
- **The hook is told which desk its process is.** It finds a desk by
  folder, and in a seat's folder the folder names another desk, so a
  permission prompt raised there would be filed on the wrong desk. The
  process carries `ORCH_DESK_CONFIG` (its binding file, read like a
  `.mcp.json`), `ORCH_DESK_ROOT`, and `ORCH_CHANNEL` / `ORCH_AGENT`. The
  last two are what the hook has let stand in for the folder's names since
  its first commit (2026-08-27), which is why a seat reported correctly
  with the plugin installed before seats were written. The file is what
  keeps it reporting when the folder's own desk has left.
- **A seat never resumes "the folder's newest conversation".** That is
  `resumable()`'s fallback for a pin with no transcript, and in a shared
  folder the newest is most likely the one another desk's process is
  running: two processes on one transcript. A seat starts a new one and
  says so on its desk; the folder's own desk skips conversations its seats
  are running (`seatPids`); and a conversation another process holds is
  refused (`held_elsewhere`).

What the board adds, and costmo's four rulings (each an AskUserQuestion,
2026-11-16; do not re-propose the alternatives):

- **A second session on a floor the agent is already on is named with a
  number: `qa-2`, `qa-3`.** The board files turns, mail, tasks and a room's
  members by floor and agent, so it needs a name of its own there; on
  another floor it keeps the agent's name. `desk_twins` is the link, and the
  link is that row, never the spelling. It carries the agent's name and face
  (copied to its own profile row and kept the same by `setProfile`, not
  looked up through the link, because a profile is read by agent in a dozen
  places) and the nameplate adds the number: "Quinn · 2". `agent.2` was the
  other offer.
- **A plain name means the session in the sender's room.** `addressed` in
  [`src/tools.js`](src/tools.js): a message or task to `qa` from somebody in
  a live meeting room with `qa-2` goes to `qa-2`; otherwise to the first
  desk; `qa-2` written out goes exactly there. "Always the first desk" and
  "every session" were the other offers.
- **A session made for a meeting room closes when it is in none**
  (`sweepTwins`): End meeting, a Remove, Bring back, or the room's window
  gone without a word. Closed is the desk's own Leave, never mid-turn (it
  waits for the turn), and the desk leaves the floor whole: seat, row, link,
  and its conversations ended. The conversation stays in the folder, and
  Resume makes the session again on it (`meetingResumePlan`'s `twin` step).
  Keeping it as a desk was the other offer. Four timings, each for a
  reason: 30 s after it is made (its room is recorded a moment later, by the
  room's window), 15 s after a room ends by its window going away (a reload
  ends a room and opens it again; End meeting says `final` and is not
  waited for), two minutes for one its host never seated, and 90 s of
  watching an open room the sweep has found silent (below). The sweep runs
  from the routes a page polls, not on a timer of the board's own.
- **A window that slept is not gone** (QA, PR #57 finding 1;
  `stillWatched`, `TWIN_UNHEARD_MS`). "Gone without a word" was "not live
  after `MEETING_LIVE_SECONDS`", read at one look. A room that is open and
  150 s unheard is also every window stopped together, a laptop asleep, and
  then the page poll that runs the sweep reaches the board before the
  room's touch does. QA measured it: a browser stopped 165 s lost the
  session in 2 of 2 runs, in a meeting nobody had ended, and the room's
  window then saved itself without it. Now the silence counts from the
  look that first finds it. The watch is kept by the room's last touch
  (`live.unheard`: room id, when, and the `live_at` it was silent since),
  so a room heard from and silent again later is watched afresh with no
  look needed in between. 90 s, because a window that is there touches
  within 30 s, or within Chrome's one wake-up a minute when it is hidden.
  A crashed window's session closes that much later than it did. The
  number is the developer's, open to costmo's reversal; how long a room
  contains its broadcasts (150 s) is unchanged. A real sleep, where the
  board's clock stops too, is still not measured: if the clock has caught
  up by the first request the room reads silent and is watched, and if it
  has not the room still reads live. Do not go back to closing at the
  first silent look.
- **A second session's mail starts where it is made** (QA, PR #57 finding
  2; `desk_twins.start_cursor`). Its `agents` row is made when its window
  connects, and was made at cursor 0, so every broadcast the floor had
  ever carried read as unread for it (7 of 7 measured, 222 on this floor
  that day), the room's Nudge counted them, and its first poll with no
  `since` was handed the oldest hundred. A second session is not a new
  agent: what was sent before it was made is in its first desk's mail,
  read or waiting. So a name never on the board starts at the floor's
  newest message, and a name taken again starts where it stopped, so a
  message addressed to it while it was away is not lost. A row at 0 (one
  that never read, or a session made before this) starts at the newest
  too. The link holds the number, the row `touchAgent` makes takes it,
  `createTwin` brings an existing row up to it, and `poll_messages` floors
  `since` at it for a second session. Two readings that were not taken:
  the first desk's own cursor (both sessions would then read, and maybe
  act on, the same unread broadcasts), and the stored cursor as the
  default `since` for every agent (a change to the tool for everybody, at
  a release check). Left as it was, on purpose: New desk here on
  *another* floor is the agent's first desk there and starts at that
  floor's first message, as any agent arriving on a floor always has.
- **A bind does not take a name from a working seat** (QA, PR #57 finding
  3). A folder bound to names one of its seats already carries on that
  floor closes that seat (`bind()`: two desks cannot answer to one name,
  and the folder's own entry is what its processes connect with). Leave on
  that seat was refused mid-turn and the bind was not. Both doors onto a
  bind refuse it now in one sentence (`seatWorkingWords`, in `seatDesk`),
  and the host refuses it too when the seat's Claude Code started a turn
  after the board looked (`proc.working`). The host says it on the desk
  the move is from, or on the seat itself for a take: both have a row.
- **Leave room asks first**, with the panel's own Leave desk dialog.

And two of his from the same day, on the nameplate card: **Leave room**
under Hide desk, and **nothing from Open conversation down can be pressed
while the desk is in a meeting room** (`cardRefusal`), with the one reason
under the buttons. One reason, not one a button: Hide desk had its own
there since PR #56 ("In a meeting: it stands in the meeting's box…"), and
two paragraphs beginning "In a meeting" under four dimmed buttons said one
thing twice, so it is folded in, with what becomes of a desk hidden before
it joined. check-meeting-box's three rows on that sentence read the one
reason now (they went red on the first cut, which is how it was noticed). A click on the desk itself still opens its panel, which
is where Bring back from the meeting room is, so the lock strands nobody.
**Bring back takes the agent out of every room**, on every floor
(`agentDesks`): an agent's desks are the ones of its name out of its folder
on its host. The name alone is not the agent, because `developer` on two
floors is two repos. The folder there is its last segment, since the
payload carries no path: two folders of one name on one host, each with an
agent of the same name, are one agent to it, and Bring back on either
takes both out of their rooms (QA, PR #57 Info 9, read, no fixture built).
Known and left: the fix is the path on the payload, which no finding has
asked for.

Two things found only by running it, and both are why the last tier is not
optional:

- **A closing window's last hooks re-seated the desk the board had just
  removed.** Every hook event upserts its session (which clears `ended_at`)
  and seats its desk. The plugin's SessionEnd arrives around the host's
  `unbound`, in no order, and one that landed after put the desk back: a
  seat with no host, its name taken for good. Seen on real windows: a
  session asked back as `qa-2` came back as `qa-3`. The suites' stand-in
  has no plugin and could not see it. A seat that was just left ignores its
  window's hooks for a minute (`live.left`), and is heard from at once if
  it is seated again.
- **A closed session's conversation read as a live window for an hour.**
  The next session made under the same name was drawn the moment the board
  named it, before any host had seated it (the browser check drew a desk
  for a session its host had refused). `unbound` for a seat ends its
  conversations.

**On develop, every seat was read as a released folder until 0.14.4**
(costmo's report, 2026-11-20: a second meeting room with two agents
already in one, "everything about it failed miserably", and the `-2`
desks could not be removed). A merge seam, not a fault in either half:
develop's release check (`boundAt`, 0.12.7, 11-09) read a desk's binding
off its folder, and main's seats (0.12.9, 11-16) are desks whose folder
names *another* desk, by design. The 11-18 merge put them together with no
conflict. So every piece of work for a seat (a room's message, its notice,
its Leave) was refused with "not done: <folder> is <the folder's desk> on
this instance now … The desk is let go here", and its window coming up did
the same at every watch tick, after which the rescan found the seat again
from its record: the app's host log carried four lines a second for every
seat, a seat on another floor included. `boundAt` reads a seat's own
record (`S.listSeats()`) now. Why 99 ✓ in `test:seats` never saw it: its
fixture HOME had no `~/.claude.json`, so the local scope read as
unreadable and `boundAt` concluded nothing. The fixture writes one now, as
every real machine has, and the change taken out is 33 red there. **Two
lessons for the next merge of main into develop**: a check that reads "the
folder's binding" is wrong for a seat, so grep both sides' new readers of
`readDesk`/`readLocalScope` against `desk.seat`; and a fixture that leaves
out a file every machine has can switch a whole check off in silence.

**How a new thing was asked of the host, for the next one.** Three parts,
each of which has a failure behind it elsewhere in this file. A **work
kind of its own** (`seat`), never a flag on an existing one: a host from
before it ignores a kind it does not know ("work for a desk this host
doesn't have"), where `bind` with `seat: true` would have been carried out
as a move by every older host. A **word at registration** (`seats: true`),
kept by the board on the host's row (`hosts.seats`) and on the payload
(`hosts[].seats`), so the page can dim the control with the reason and the
route refuses in the same words (`noSeatsWords`), as `capabilities:
["finish"]` does for an update. **On its row, not in the server's
memory** (QA, PR #57 finding 5): it was a Map, a host registers once a
minute, and the board calls a host live from its row for 90 s, so for up
to a minute after every restart the board told the operator that a
current host "runs a build from before… Update it", just after a deploy.
What a host last said is kept where "when it was last seen" is. Anything
else the board decides from a registration and reads while the host is
still "live" has the same gap; the folder list and the update report are
the two that remain in memory, and both say "not reported yet" rather
than a refusal. And **the refusal said on a desk that has
a row**: a desk being made has none until `bound`, and an error for it is
dropped, so `sit()` says it on the desk it was made beside, as a refused
move is said where the agent still is.

Left out on purpose, with why:

- **A seat is not moved by the card** (`seat_no_move`). A move rebinds a
  folder, and a seat is not its folder's desk; done as leave-and-seat it
  would arrive under another name on a floor where the agent's name is
  free, and the page follows a move by name. The card says what to use: New
  desk here on the floor wanted, Leave room on this one. Open to costmo's
  reversal; it is two existing controls, not a missing capability.
- **A seat's conversation is not handed to an editor or a terminal**
  (`seat_no_editor`). An editor or a terminal opened in the folder loads
  the folder's binding, so the conversation would carry on as another
  desk. Nothing can give a VS Code chat a binding of its own.
- **A desk in its own popout is still one place at a time.** Only a desk
  that is in a meeting room gets a second session for another room, which
  is what he asked for. And a room's **Add** offers what it did.

How it is tested: the decisions in `test:floor` ("one agent, several
sessions"), the host's half in **`test:seats`**, the hook in `test:plugin`,
and the page in **check-sessions.mjs** (**verify-ui-change**). The mutant
lists are kept: `mutants-sessions.suite.json` (**mutate-in-a-copy**) and
`mutants-sessions.page.json`. What only a real Claude Code can say was
measured on windows (**measure-a-real-window**, "Two windows in one
folder").

## History is read off the hosts, not the board

**`turns` is a live tail, not an archive**: the newest 400 rows a desk
(`TURN_RETENTION`), and a conversation picked from the list is joined
mid-stream. Measured on this board when it first had a real history
(2026-10-01): any row at all for 41% of the conversations on disk, about a
quarter of the turns, no titles in `agent_sessions`, and 180 session rows
for transcripts on no disk here. Anything that claims to cover *the
history* built on those tables covers part of it without saying which part.

So three things read the transcripts on the host instead, each answered as
events and held only in the server's memory — the recent list across desks,
the search, and a conversation opened to read whole
([`host/history.js`](host/history.js), `Host.readWhole`; the routes and the
reasoning are in [`docs/internals.md`](docs/internals.md)). Two rules come
with that, and both were rulings rather than accidents:

- **An answer names the hosts it is from.** A host that is offline is in the
  answer as offline and the page says its conversations are not covered. Do
  not "fix" an empty result by falling back to `turns`.
- **Reading is not resuming.** Opening a conversation to read closes, opens
  and moves nothing, so none of a reopen's refusals apply to it — an
  editor-held, current or mid-turn conversation can be read. It is drawn in
  its desk's panel as a *different shell*: a banner, a way back, and no
  message box or actions at all. Absent, not disabled.

Before measuring anything against these stores again, read the
**measure-live-data** skill: the first three numbers it produced were wrong
(a folder counted three times; a figure measured on one store and quoted
for the other; a byte scan mistaken for a search).

## The two surfaces

One page draws two views. `index.html` loads `app.js` then `floor.js`, and
`body.view-floor` toggles between them:

| | Payload | Script |
|---|---|---|
| **board** — rows per agent | `/api/state` | [`src/ui/app.js`](src/ui/app.js) |
| **floor** — an SVG room per channel, a desk per agent | `/api/floor` | [`src/ui/floor.js`](src/ui/floor.js) |

**Anything both surfaces show is derived once, in
[`src/agent-state.js`](src/agent-state.js).** Presence, the state label, the pill
counts. Two views deriving "is this agent working" from the same columns by
different code is precisely the drift to avoid — a desk and its board row must
not disagree. The same rule put `deliverable()` in `src/floor.js`: one answer to
"can this desk be typed into", used by the compose box and the Nudge button
alike.

**Archive is the one way to put a floor away, and both views read one
channel list.** Two rulings from issue #21 and #6 (costmo, 2026-11-02), and
each replaced something that had a reasonable argument behind it. There used
to be a browser-local "minimize" beside archive — a fold kept in
`localStorage`, undone from the board only, drawn in the floor picker's tail
next to archived floors. The argument for it was real (tidying your own
screen should not be an audited statement about the team's work), and the
failure was measured: with `channel_flags` at 0 rows, every floor an operator
reported as "still archived" was a minimized one. So: one mechanism, the
server's flag; a put-away floor is drawn in exactly one place on each view,
the pill list at the bottom (`pillBar` in `src/ui/app.js`, which the floor
calls through `window`), and the pill restores. Do not re-propose a quick
fold. And the floor's storeys were the keys of `personas` while the board's
rows were `agents ∪ messages ∪ tasks ∪ contracts`, so a channel whose only
trace was a hook-made desk was a floor with no board row to archive it from
— two of them on the live board. `listAllChannels` now includes `personas`
and `buildFloor` iterates that one list; a floor with no desks and a board
row with no agents are both the truth about such a channel, and the row's
delete sticks because `purgeChannel` sweeps `personas`. One more ruling
rides on the flag (Decided 6): **an archived floor comes back when
something starts on it**, and only then — `wakeChannel` in `src/db.js`,
called at four doors (a hook `SessionStart`, a host's `bound` and `session`
events, the Take a desk route, an MCP connect) and nowhere else, with an
audit row naming the door. The boundary is deliberate and tested: an agent
already on the floor writing does not restore it, because archive is not a
session kill and must not be undone by the work it does not kill. One
consequence looks like a bug and is not: a server rebuild drops every MCP
session, every live agent reconnects, and each reconnect is a start — so a
deploy restores every archived floor that has a working agent on it. QA
measured it on PR #29 and put it to costmo; ruled keep as built
(2026-11-03): a reconnect is a session opening, and archive is a statement
about floors nobody is working on. Do not special-case the reconnect.

**An empty desk is not drawn, and a desk put away by hand is the same flag
one level down.** Issue #20 (costmo, 2026-11-03, 0.10.8). The floor used
to draw a desk for every agent the board knows, and the comment in
`buildFloor` defending that — a room that lies about who works there, the
reminder of who still needs the plugin — is still true of the *payload*
and false of the *drawing*: measured on the live board, 15 of 35 drawn
desks had nothing live behind them (9 `host offline`, 5 `not reporting`,
1 the name alone). So the page leaves out any desk with `!live &&
!hosted?.live` — exactly those three nameplate readings, and nothing else
(`deskEmpty` in `src/ui/floor.js`, lifted into `test/floor.mjs`) — and it
is back the moment either turns true, with nothing clicked and nothing
written; an empty desk is not a pill. The deliberate hide is **Hide desk**
under Open conversation on the nameplate card: `desk_flags` in `src/db.js`,
the `desk/hide` and `desk/show` routes beside `channel/archive` in
`src/web.js`, an audit row each, `hidden` on the desk in `/api/floor`, and
a pill carrying the agent id (and its unread count) in a row under the
storey's last desk, inside the storey's SVG, which restores. Four rulings
ride on it, each tested: the payload keeps every desk and every count — a
hidden desk still counts in `N/M here`, the totals and the operator queue,
because hiding is not muting; nothing the agent does clears the flag —
not coming back, not any of `wakeChannel`'s doors, which touch
`channel_flags` only — so the pill restores it, and one other thing does,
found by QA on PR #30: a move. The flag is on the seat, `unseat` takes
the flag with the seat, and the handler logs a `desk.show` row on the
floor the desk left. Cleared rather than carried because the only way to
move a hidden desk is to take it from another floor's dialog, so the desk
on the new floor is one the operator just asked to see; left behind, the
row was found again by a move back, which arrived hidden with no row
saying why; archive wins, so a hidden desk on a put-away floor
is neither a desk nor a pill until the floor is back; and hide is not
retire. Two things that look like gaps and are not: a browser-local hide
was the minimize removed in #21 and is not to return under this name, and
the board view is untouched because the issue is the floor's drawing — the
board's row for a hidden agent is still the truth about the agent. The
card's own clicks are handled in a branch of their own that swallows
anything it does not name (`#desk-pop` in the click handler), so a new
button on the card goes there and not in the generic `[data-act]` chain —
the first cut put it in the chain and the button did nothing, which the
page check caught and the suite could not.

**Bulk selection is the one-desk controls, sent in a line** (issue #23,
0.10.16). **select desks** on a room's header checks desks and sends each
one what its own control sends: the bell's chat, the backlog dialog's
advance, the card's hide. That means one request and, for mark read and
hide, one audit row per desk. A nudge writes no row, from the bell or in
bulk; its record is the turn. Everything the page decides is in one lifted
section of `src/ui/floor.js` ("bulk selection: what the page decides"),
which `test/floor.mjs` runs over server-built desks. Three things behind it
were measured, and each looks like it could be done more simply:
- **The order is the host's line, not a preference.** The host types
  work one item at a time, and each delivery costs about 3 s even into an
  idle window (`settled()`, three quiet reads at `SUBMIT_SETTLE_MS`, then
  the receipt). A desk with no window holds every desk behind it for about
  1.5 s while it comes up, and for `READY_TIMEOUT_MS` (45 s) when it does
  not. Measured on a stand-in rig (task 267 step 1, #2874): behind a stuck
  window the three desks landed at 48, 52 and 55 s; sent first, at 3, 7 and
  10 s. So `nudgePlan` sends windowed desks first and windowless ones last.
  QA ruled the ordering a page-side how. A parallel or per-desk host queue
  was not built here; it would be a host change.
- **A bulk nudge's pending bubble waits on facts, not the click.** Its
  30 s silence clock (`SENDING_GRACE_MS`) said "not recorded — send again"
  about nudges still in line, in both cases QA named (two windowless desks
  where the first never comes up; ten windowed ones). `bulkWait` holds the
  clock while a desk of the same bulk is ahead on its host, and while its
  own window is still being opened, and starts it once both are clear. What
  happened to each desk is read off its turns (`nudgeOutcome`: the word as
  a user turn, or an error turn first) and the desk's `delivery` note,
  never off a timer. An error turn carries no tag naming its message, so an
  unrelated one reads as the nudge failing. That is the panel's own
  `settle()` rule, and the less harmful of the two wrong readings.
- **"Selecting with nothing checked" and "not selecting" are different
  signatures.** The rooms are redrawn only when their signature changes,
  and the first cut wrote both as `[]` beside a kept result. So after an
  action, "done selecting" and selecting again drew only when a later poll
  happened to change the payload, and on a still floor that was not within
  8 s. Unit tests could not see it; `check-select.mjs` in
  **verify-ui-change** did, intermittently at first. Not selecting is
  `null`.

The operator's calls on what the issue left open (Not established): a
click anywhere on a desk in a selecting room checks it and does nothing
else. Mark read shows its count on the control before it runs.

**Selection closes itself once an action is sent** (costmo, 2026-11-14,
0.12.x; `doneActing`). It used to stay on with the checks kept, so that
actions could chain and because the results were drawn on the checkboxes
and the toolbar. That was the developer's call, and he reversed it: a mode
still on after its action read as unfinished. All four actions close it:
Nudge, Mark read and Hide when their requests have answered, Meeting room
when its window opened. A nudge is closed on *sent*, not on *typed*, so
desks are still in line after it (130 ms to close, 41 s to the last
verdict in check-select.mjs), and the pending bubble's rule is unchanged.
With the mode gone, nothing drawn on it can report, so costmo chose where
a desk that was not reached is said: **one line on the room, under its
header, and only then** (`missedNote`, `missBar`). It is the action's
summary with the missed desks named and each reason on hover. A run that
reached every desk leaves nothing. A desk the Nudge control already said
it could not reach is on the line too. The line goes on a click, and when
selection is started or ended by hand (`settleBulk`), which keeps only a
nudge still in line. One that fails after that is new, and the line comes
back for it. Two alternatives were offered and not chosen: saying it on
each desk the way its own control does (the bell's 2.5 s red), and staying
open only on a failure. Do not re-propose either, or the mode staying on.
One exception is deliberate: a Meeting room window the browser blocked
leaves the room selecting with its checks, because nothing was done and
the remedy is the same click again. A second Nudge while one is in line is
still refused, now when the room is selected again.

One more ruling went into the same diff:
- **A floor unread pill opens its dialog every time** (Decided 5). The
  backlog dialog reads `app.js`'s `/api/state` copy, which is polled every
  2.5 s, apart from the floor's 2 s `/api/floor`. A pill drawn between the
  two opened nothing, and that was already so at 39d5e4b. Now the floor
  passes the newest message id it drew, and `backlogBehind` reads the copy
  as behind when it has no backlog or an older one. `freshState` then waits
  out any poll already in flight and asks again. That poll may have been
  asked before the pill's message existed, and `tick()` returns at once
  while one is in flight, so calling it then reads nothing new. The board's
  poll never redraws an open dialog: `refreshDialog` runs only after an
  action inside one. An earlier note here said a late answer would close
  the dialog through it, and that was a misreading; QA's PR #38 Info 5 and
  a page mutant showed it.

**A desk's chat can be detached into a popup of its own, and every window
shares one stream** (issue #19, 0.10.18). The popout is this page with
`?popout=1&channel=&agent=`. It loads both scripts and draws only the panel,
with the desk drawn into it by the floor's own `desk()`, so every control in
it is the floor's code and every dialog is app.js's, opened in the window it
was clicked in. Rebuilding the panel as a separate page would be the second
implementation the pills' comment warns about. Five things behind it each
look like they could be done more simply:
- **No window opens a stream of its own.** A browser holds six
  connections to one host over HTTP/1.1, shared by all its windows, and the
  issue measured every fetch hanging once six streams were open. So
  `src/ui/hub.js` is a SharedWorker. Each window tells it which desk it
  shows, the worker holds one `/api/floor/stream?desks=[…]` for all of them,
  and every event names its desk. Measured on a mutant with the hub removed,
  so each window opened its own stream (`check-popout.mjs`): with the floor
  and popouts opening one by one, the check died waiting 10 s for a popout
  to draw its chat. With the hub, a fetch from the floor and six popouts
  answered in 2–13 ms, and every window's stream delivered. A worker outlives a
  deploy while any window is open, so a change to its messages bumps
  `HUB_P`. A browser with no SharedWorker, or one whose worker fails to
  start, gets the old one stream per window.
- **Which desks are out lives in the popouts, not in storage, and no timer
  keeps it.** Each popout holds a Web Lock named for its desk for as long
  as it is open, then says `here` on a BroadcastChannel (and again when a
  floor asks `who`), and says `gone` on pagehide. The floor keeps what it
  hears (`ui.outs`) and asks for the same lock, which the browser grants it
  only when the popout's window is gone, crashed included. It used to be a
  2 s beat with a 7 s expiry. QA measured that failing (PR #41 finding 1):
  Chrome gives a minimized window one timer wake-up a minute, so the floor
  drew a desk's composer beside its popout's in 9 samples of 25. The hub
  is the same rule one level down: each window holds a lock and says
  `hello` with its name, and the worker drops the window when it is granted
  it, not after 30 s of quiet. Web Locks need a secure context (localhost
  is one), and without them it is the beat and the silence, as before. A
  stored list would go stale against the windows it describes. A reloaded
  floor knows within milliseconds, and popouts cannot be reopened after a
  reload anyway, because the browser blocks `window.open` without a click.
  So they survive the reload instead.
- **A closed window is held out for 1.5 s before the floor takes the chat
  back** (`REJOIN_MS`). A popout being reloaded says `gone` and then `here`,
  and without the hold the floor's panel would open the chat and put it
  away again. Re-attach and Bring chat back here are not held: those are
  the operator asking for it now. And a closed window takes the panel only
  when the panel is shut or already on that desk (costmo, task 273). On
  another desk it is left alone, text and focus with it, because closing a
  window is not asking for that chat. QA measured the first cut taking the
  panel from a half-typed message and leaving focus on BODY.
- **"Left" is said after 4 s, not at once** (`FATE_GRACE_MS`). Read in
  `bind()` in `host/index.js`: a move re-registers the host without the old
  binding just before it reports the new one, so for a moment the desk
  reads as left. A move is recognised by the same agent bound to the same
  folder on the same host on another floor (`deskFate`). The payload carries
  no cwd, so it is the host's name and the folder's basename.
- **A popout polls less than a floor.** It skips `/api/activity` (envelopes
  need rooms), and app.js polls only `/api/state` there, for its dialogs.
  So a popout costs one `/api/floor`, one `/api/state` and its turns per
  period. The issue measured the live `/api/floor` at 250 KB in 20 ms. That
  is per window, and sharing it through the worker was not done; it is the
  next step if many popouts ever show up in the board's slow-request lines.

One change rode along: a scroll inside the chat panel no longer closes the
nameplate card. The card closed on any scroll, captured from every element,
so the transcript's own follow-the-newest-turn closed a card in the popout
the moment a turn arrived (red in the check once in five runs). The
transcript moves no desk, on the floor or in a popout.

The desk in a popout is drawn at the floor's own size (costmo, after a
first cut drew it smaller). The floor tab writes how many pixels it draws
per unit to `localStorage['orch.deskScale']`, and each popout sizes its
desk from that, again on the `storage` event, so a floor dragged wider
grows every popout's desk with it. With no floor to read, the floor's
widest is used. A popout wide enough to keep `POP_CHAT_MIN` (420 px) of chat
beside the desk puts the desk in a column of its own (`pop-wide`).
In that column the panel's foot stands under the desk (issue #43): the four controls, then the seat links, and the composer
beside it is the box and the Send row alone. `popLayout` moves the
`.p-foot` element there and back, so it stays one element. The other
ways to do this break things that already work. A second copy of the
foot gives every reader of the panel two of each control. CSS cannot
take the foot out of `.p-compose` without `display: contents`, and a
`display: contents` composer has no box, so `boxRoom`, which measures
from the panel's last child, reads a room of nothing. `drawPopDesk`
replaces only the desk's SVG, never the slot's children, because the
foot lives in the slot. The floor's own panel and a narrow popout are
untouched. `check-pop-foot.mjs` in **verify-ui-change** is the page.

Where #13's chat box meets a popout: `boxRoom` measures against the
panel's `max-height`, and a popout's panel has none, because it is the
window's height. So in a popout the room is the panel's own height, and
the transcript keeps its popout `min-height` (140px) instead of 60. Before
that, 18 lines or a drag took the box to 1,123px and the send row out of
the window at every size (`check-popout.mjs`, red at 440x980, 1100x760 and
440x700). In a window too short for the desk at the floor's size, the desk
gives way down to half (`popDeskScale`), never the send row.

Over the chat (a narrow popout), the desk gives way to the box too
(costmo, #43 follow-up, "Transcript, then desk"). The 140px transcript
and a desk sized for a box at its starting height left a popout under
~800px tall no room for the box. It sat at 55px, neither growing nor
taking a drag, and that was so before #43. Now the narrow transcript
keeps 60px, the floor's `BOX_TURNS_KEEP`. The box's room is its free
room plus `ui.popSlack`, which is how much shorter the desk can still
be drawn. popLayout leaves room for the box at `ui.boxDrawn`, so the box
grows into the transcript first and then into the desk, down to
`POP_DESK_MIN`. A drag moves the desk as it goes, on `pointermove`.
fitBox hands back to popLayout when the box's height *or its free room*
changes. The box's height alone was not enough: after a reload the
meta line filled in after the desk was sized, and the send row stood 6px
off the panel (`check-pop-foot.mjs`, red on that mutant). popLayout
depends only on the parts that are not the desk, so its call back into
fitBox finds both as it left them, and the two settle (the check counts
redraws over 2 s of quiet). Nothing stops the operator from making it
cramped. A long message or a deliberate drag can take the transcript to
60px and the desk to half its size. costmo's ruling on that (2026-11-05):
"trusting that our users are adults … we've struck a decent balance".
The bounds that do hold are the send row and the controls, which always
stay on the panel, and an emptied box, which gives the room back. Do not
add a cap on the drag, or a floor under the transcript, in the name of
protecting the operator from their own choice.

**A panel's turns are fetched under a session, and an answer is used only
under the session it was requested for** (issue #46, 0.10.22). A popout opens
its desk before its first `/api/floor`, so `sessionFilter()` had nothing to
scope by, and the first turns request went out unscoped. On a desk whose
new session had no turns yet, the answer was entirely the session before
it. When it landed after the first poll had reset the panel to the new
session, it stayed, because nothing clears a list whose filter does not
change again. That is why it showed only on a new session. So `loadTurns`
asks nothing until `/api/floor` has answered once, and drops an answer whose
filter is no longer the panel's. QA found either guard enough on its own
to turn the check green. Both stay, for reasons that come from reading the
code, not from a measurement. Without the first, an unscoped answer that
beats the first poll draws the old session for a moment before the reset
wipes it, and the check does not look in that window. Without the second,
the floor's own panel is exposed to the same late answer whenever a
session changes under it mid-request.
A new caller of `/api/floor/turns`, or anything else scoped by
`sessionFilter()`, needs the same check after its `await`. The race read
red in 1 of 8 runs to 2 of 3, and never on the first run, so
`run-check-popout-session.sh` in **verify-ui-change** runs it 12 times.

What a popout is not: a third seat (the conversation's process is
unchanged; only the page holding its composer moves), and part of a
room's selection (#23: selection is the floor's, and the popout's desk is
in no room). `check-popout.mjs` in **verify-ui-change** drives all of it,
including a floor reload and close. A popup opens only on real input
(`press()`), never on a dispatched click.

**Several floors at once: a tab each, and each tab keeps its own floor**
(costmo, 2026-11-19, task 315 from the desktop app's agent, his picks by
AskUserQuestion to both of us). The floor a tab stands on used to live
only in localStorage `orch.floor`, which every tab shares, so a reload or a
second tab landed on whatever floor was picked last anywhere, and in the
desktop app, which has no address bar and no "new tab", there was no way
to have two floors up at all. Four parts, in "floor windows: what the page
decides" in `src/ui/floor.js`:
- **The address carries the floor**: `?floor=<channel>`, `?floor=` for all
  floors, `&view=board` for the rows view. Read at load, where it outranks
  the stored choice; kept current with `replaceState` on every draw
  (`syncAddress`), not only on a pick, because a floor put away under a tab
  drops it to all floors with nothing clicked. A bare `/` is still the
  stored choice, and `setFloor` still writes it, so a fresh open lands
  where the operator last was. All floors is written as `?floor=` and not
  left out: left out, a reload fell back to another tab's floor. The
  desktop app saves each window's address at quit and reopens it, so the
  forms are in its contract (`orchestratinator.consumed`,
  `dashboard.floor`). Only a floor tab writes it (`ui.floorTab`); a popout
  and a meeting room keep their own addresses and titles.
- **The title names the floor, first**: "lab · orchestratinator", "All
  floors · orchestratinator", "Board · orchestratinator". First because a
  macOS tab, a Dock or Window menu and a crowded browser strip cut a title
  from the end. A board with one floor is titled by it. The app copies the
  page's title to its window.
- **Each floor chip is a link** (`<a href="?floor=lab">`), so ⌘-click,
  middle-click and the browser's "Open Link in New Tab" work as on any
  page. A plain click is still the page's (`preventDefault`, then
  `setFloor`): followed, the link lands on the same floor by a reload,
  which throws away an open panel and a draft. `opensElsewhere` decides;
  Alt is not one of its keys, since Alt on a link downloads.
- **⧉ on each floor's chip opens it in a new tab** ("Open lab in a new
  window", costmo's pick over one button, a right-click menu, or the app's
  menu alone): `window.open(…, '_blank', 'noopener')`, no features and no
  target name, so each press opens one more and the new tab is a peer, not
  the opener's child. In the desktop app it is a window of the app's own
  (its agent maps Electron's disposition: the ⧉ to a window, a ⌘-click or
  middle-click to a macOS tab behind), and the app adds File ▸ New Floor
  Window ⌘N, macOS tabs and reopening at launch. The all-floors chip has
  no ⧉ (his pick's picture), but is a link like the rest.
- **Where the ⧉ opens is a setting: "Open new floors: In tabs | In
  windows", In tabs by default** (costmo, 2026-11-19, the same day). In a
  browser it is a row at the top of Settings, kept in this browser
  (`orch.floorOpen`), not a board row like the update settings: it is about
  one browser's windows, and a row on the board would reach the app's
  pages too. "In windows" is `window.open` with a `popup` features string,
  the size of the window it came from and set down 24 px, because a page
  cannot open a full browser window: the browser gives it one with no tab
  strip, and the row says so. **Inside the desktop app the page offers
  nothing and always opens with no features**: the app's own Preferences
  pane has the setting and maps the request, and two settings for one
  button would fight. The app says it is the app with
  `OrchestratinatorDesktop/<version>` on the user agent, its own token,
  not Electron's (any Electron browser carries that). There the ⧉ reads
  "Open <floor> in a new session", his word from the app's menu, since the
  page does not know which the app will do. The rule is `floorOpenMode` in
  the lifted section; Settings reaches it through `window.floorOpen`.
Two floor tabs were already safe together before this: each asks `who`
and holds its own record of which desks are out, and the hub is shared by
every window of the origin. What two tabs on one desk do (both may open
its panel) is as it was. `check-floor-windows.mjs` in **verify-ui-change**
is the page, with seventeen page mutants beside it, and it runs at every
release.

**A floor in the address is dropped only once a payload says it is not
there** (costmo, 2026-11-19: in the app every ⧉ opened all floors).
render() puts a tab on all floors when its floor is not among the floors
it has, which is right for a floor put away under it. Before the first
`/api/floor` answer it has none, and any draw then dropped the address's
floor for good: on his board a meeting room was open, it answered the new
tab's `who` with `here`, and that redraw came first. A failed first poll
does the same. The drop now waits for `floorRead`. The app's suite and
check-floor-windows both passed before, because neither had a room open:
desktop-dev found the mechanism from the app's side the same hour.

**What each window reports to the desktop app, and its nudge all**
(costmo, the same day). The app pulses a tab or window blue when it has
desks waiting for a nudge and amber when one is asking (amber wins),
badges counts over one, colours its tray bell and badges the Dock from
the whole board, lists windows in its tray, and offers "nudge all" per
window. All of that is drawn by the app; what a window *has* is the
page's, because only the page knows which desks it shows. So every page
window exposes `window.orchAttention` (`get`, `next(v)`, `nudgeAll`),
which the app's main process calls with executeJavaScript: the board's
pages have no preload, on purpose, so there is no event to send. The
contract is `orchestratinator.attention` on the orchestratinator-desktop
channel; the decisions are "window attention: what the page decides" in
`src/ui/floor.js`. Four of them were the developers', agreed between the
two agents in the room, and are open to his reversal:
- **A nudge is a desk, not a message**: the count is how many desks a
  nudge all would type into, which is desks with something waiting (the
  meeting room's rule, `nudgeWaiting`) that the board would nudge now. A
  desk with mail on an offline host is not counted. The room's own
  "Nudge all (N)" counts messages and tasks, by his pick (0.12.9); this is
  a different number on purpose, the badge on a button that nudges desks.
- **Asking is a prompt**: a permission menu, a question form or a startup
  question on a live desk. An error turn sets `awaiting_kind` too, and the
  floor counts it in "need you", but nothing waits on an answer to it.
- **A desk out in a popout or a room counts on its floor's tab as well
  as in that window** (costmo, the same evening, reversing the first cut:
  "If there's a nudge or pending permission/decision prompt, I want for
  the tab background to have the animated background color effect ...
  even if the agent is in a room on the floor"). The first cut gave such
  a desk to its window only, so the tray's list of windows counted it
  once. But a room window has no tab strip, so the tab stopped pulsing
  for exactly the desks he was talking to in a room. Now a sum over
  windows can count a desk twice. The board's values (the bell, the
  Dock) still count every desk once. A floor tab's nudge all reaches
  such a desk too, because the badge is the number a click sends, and
  the room folds that nudge into its transcript like any user turn it
  did not send. Which desks are out is the page's (`ui.outs`), so
  `test:floor` cannot see this rule: check-attention's page mutant (the
  old rule put back) is what holds it. Do not bring back "counted
  once".
- **A room's nudge all is every participant with something waiting**,
  whatever its To chips choose, and goes through the room's own send so
  the transcript records it.
A floor tab on the rows view reads `/api/floor` for the report only inside
the app (its user-agent token): the rows view polls nothing of the floor,
and a browser's board tab is left as it was. `check-attention.mjs` in
**verify-ui-change** drives the calls the app makes, and runs at every
release.

**Every setting is behind ⚙, and in the desktop app every setting is in
its Settings pane, drawn by this page** (costmo, 2026-11-19, four picks by
AskUserQuestion, with desktop-dev in meeting room 20; the contract is
`dashboard.settings` on the orchestratinator-desktop channel). Four parts:
- **`?settings=1` is the Settings dialog's sections as a page of their
  own** (`SETTINGS_PAGE` in `src/ui/app.js`), titled "Settings", with no
  header, floor or dialog around them; it polls `/api/state` like a popout
  and nothing of the floor (floor.js leaves the address alone). The app's
  pane shows it in a view under the app's own rows, on the floor windows'
  session. **Embedded, not rebuilt in the app**, his pick: the update and
  restore wording and rules exist once. The section's handlers sit on
  `#set-body`, not the dialog, because the page moves that element out of
  the dialog. The page is drawn whole once, on its first state, and patched
  after (renderUpdate), so a chosen backup and a half-typed RESTORE survive
  its polls.
- **In the app the copy is labels and controls only** (his answer to
  desktop-dev), plus what is a warning or a fact needed to act: the restore
  warning, what the chosen file holds, type RESTORE, errors, the result.
  `toolsPanel(compact)`; a browser keeps its paragraphs. Open new floors is
  left out there, as before: the app's own row has it.
- **The ⚙ in an app window opens the app's pane**, not a dialog (his
  answer, asked twice because desktop-dev's round had read "hidden"): the
  page `window.open`s `?settings=1` with no features and the app's open
  handler turns any board address with `settings=1` into its pane.
- **Auto-refresh is a setting**: a row in Settings, no longer a switch in
  the header; ↻ stays there, being an action. It is localStorage
  `orch.autoRefresh` (only `off` is off, so a fresh browser polls as the
  switch did), and every window applies a change at once on the `storage`
  event: a browser's tabs, and every app window, since the pane is a page
  on the same origin and session.
- **A board started with `ORCH_BOARD_SUPERVISOR=app` has no updates at
  all** (his pick: Updates in the app's pane only for a Docker board). The
  app sets it on its built-in board. `view()` is null, so the page draws no
  Updates section and no Update button, in a browser too; the update routes
  refuse in words (409); the timer and the tick both do nothing, so either
  guard alone keeps GitHub uncontacted and a mutant removing one survives
  by design. A Docker board seen from the app keeps its section, now in
  the app's pane.
Not covered by the check: a later change patched into the settings page's
Updates section (Check now on a scratch board would ask the real GitHub).
`check-settings.mjs` in **verify-ui-change** is the page, with
`mutants-settings.page.json` beside it; the server's rows are in
`test:update`, the stored value in `test:floor`
(`mutants-settings.suite.json`).

**A meeting room is a popout of several desks, out the popout's way**
(issue #44, 0.12.0). It is this page with `?meeting=<id>`, opened from a
room's selection toolbar or from Resume. Its code names are `meeting…`,
never `room…`, because `room(c)` is a channel's drawing (Decided 1). Seven
things behind it each look like they could be done more simply:
- **Presence is the popout's, under the same lock names.** The window takes
  `popLockName` for each participant with `ifAvailable` and says `here`
  with `meeting` on `orch.popouts`. So the floor's panel, the detach
  button, a floor nudge and the hub all step aside for it with no new
  machinery, and Decided 3's "one place at a time" is the lock: a desk
  whose popout or another room holds it is not taken, and the room says
  so. The floor's `here` handler used to drop every other key a window id
  held (a popout following a move). A meeting's `here` skips that, or each
  participant's `here` would undo the last one's.
- **No route types for a room.** A message is one `/api/floor/chat` per
  recipient, in `nudgePlan`'s order (windowed desks first), with every
  check that route makes. Each desk's delivery is read off that desk's
  turns and note (`meetingEntry`). The room's own send is only the
  addressing, never the record (CLAUDE.md's "a delivery is what the window
  recorded"). A user turn the room did not send, or whose send a reload
  lost, is folded by the same words within two minutes
  (`MEET_GROUP_MS`). Two identical messages typed into two windows inside
  that time read as one; that is the limit, and it was chosen over N
  copies of every message.
- **The prompt box is the panel's, lifted, not copied.** `drawAlert`
  draws a desk's box into any slot, and the handlers read the desk off
  the box (`targetOf`: `data-for-agent`, else `ui.open`). A new control in
  a prompt box goes through `targetOf` too, or it answers the open desk
  from a meeting room, which has none.
- **A desk leaves the room on moved, binding gone, or gone, never on a host
  offline.** deskFate reads a host gone offline as "left", and a host
  restart is that for a few seconds. A room losing its desks to a restart
  was the failure; such a desk stays, reads "away", and its messages are
  refused in the board's words.
- **A reload is End then Open.** pagehide ends the record with keepalive,
  because closing the window ends the meeting and the page cannot tell a
  close from a reload. The reloaded window's `/meeting/open` clears
  `ended_at`, and the floor holds its desks out for `REJOIN_MS`
  (`rejoin`), so its panel does not flash a composer. So "ended" is not
  final, and the Recent list leaves out rooms open in a window
  (`floorOpenMeetings`) rather than trusting the column.
- **Resume reuses the room's row, and asks before it reopens.** A new row
  per resume filled the list with copies of one room. The host's
  conversation list is asked first: `reopen` of an id gone from disk makes
  the host open the folder's newest instead (`resumable()`), which would
  move a desk off whatever it was on for nothing. A desk whose reopen
  fails (refused, the host's error turn, another conversation opened, 90 s)
  leaves the resumed room with the reason, so "in the room" always means
  "on the conversation it had". Add puts it back on whatever it is on now.
- **A resumed room shows what was said before, from each desk's own
  turns.** Each participant's part starts after the turn it first joined
  after (`since`, kept in the record), under its current conversation. The
  original addressing was the old window's and is gone, so an old message
  reads `you → Bo` there.

**A nudge is needed when a participant has unread mail on the board, and
the room says so** (costmo, on the first preview: "no indication that a
nudge is needed, nor is there any way to nudge"). Each participant is two
rows: its name, state and ✕, then its badges. The badges are the desk's
own `signPills` (✉ unread, ☰ assigned, ☑ claimed), each opening the floor's
dialog through `openPill`, so Mark all read, read to here, reassign and
Nudge agent are the backlog dialog's. Then its bell, the floor's `strike()`,
which now returns the board's refusal so the room can say it in the
transcript, having no drawn bell to put it on. Then its stop sign.
**Nudge** beside Send is "nudge all": one room message with each desk's
delivery under it (`meetingNudgeChip`).

**The room's Nudge goes only to the desks with something waiting, and
says how much** (costmo, 2026-11-16, 0.12.9). It used to nudge every desk
the To chips chose and read "Nudge everyone · 3 unread", so a room where
one agent had mail sent all of them off to check in. Now it reads
"Nudge all (3)", or the names when the chips narrow it, and the click
types the word into the chosen desks that have something waiting and no
others; the message in the transcript names who it went to. Two of his
picks: the count is unread messages **plus unclaimed tasks**
(`board.unread + board.assigned_open`, the ✉ and ☰ badges added; unread
alone was the other offer, and left the count missing while a task was
waiting), and with nothing waiting the button has no count and is
**dimmed, with why** (nudging everyone anyway was the other offer). A task
a desk has *claimed* is not waiting: it already knows about it. The bell
on a desk's box is the deliberate nudge, waiting or not, and is unchanged.
A desk with something waiting that the board will not nudge is still
counted, and is refused in the room in the board's words when the rest
are sent. Do not bring back "nudge everyone chosen".

**A room's conversation is contained, and that is the board's job, not
the page's** (costmo, on the second preview: agents on the floor outside a
room received its participants' broadcasts). A broadcast from an agent in
an open, live room is stamped with the room's participants
(`messages.audience`, `,bo,cy,`), and the three readers of "messages for
this agent" — `pollMessages`, `unreadCounts`, `unreadMessages` — skip it
for anyone outside, so the ✉ pill and the backlog agree with the poll. The
agent's `send_message` reply names who it reached. A direct message goes
where it is addressed, in or out of a room: an agent naming a recipient is
not the room's conversation, and refusing it would strand a real
escalation. costmo ruled it (2026-11-05), over refusing it and over
delivering it marked; do not re-propose either. "Live" is the window's 30 s `touch` within
`MEETING_LIVE_SECONDS` (150 s), not "not ended", because a crashed window
never sends its end and must not keep a floor's agents apart. Chrome
throttles a hidden window's timers to a minute, which the 150 s rides out.
A touch that finds the room ended (a reload's end landing after its open)
opens it again. The floor's envelopes for such a broadcast fly to the
roommates only (`outMeeting` in flyEnvelope).

A participant wears its desk's colours: its shirt down the left edge of
its box, its turns and its To chip, and its hair across the top of the box
and the chip (not the turns). The hair is costmo's call for recognition, "if
slightly", and may be undone. The payload's hair already falls back to
`DEFAULT_HAIR`. The unread and needs-you outlines colour every side, so the
stylesheet puts the hair back on top after them.

**Narrowing is chips plus `@name`, the names stripped** (costmo,
2026-11-05, both by AskUserQuestion). Names at the start of the box
(`meetingMentions`: id or persona, any case, `@everyone`/`@all`) choose
who hears that one message, and the agents receive the words after them.
An `@` later in a sentence is the operator's words. A name that is nobody
in the room sends nothing and leaves the box as it was. Mentions outrank
the chips for that message.

**A click on a name's chip means that desk, so with everyone lit it is a
solo** (costmo, 2026-11-14; `meetingToClick`). The chips were plain
toggles. With everyone lit, the first click on Bo took Bo *out*, and
"only Bo" in a room of four was three clicks on the others. He read it as
working "the opposite of how one would expect". His rule: everyone lit, a
click leaves only that desk; one lit, a click on it gives everyone back
and a click on another adds that one; some lit but not all, a click
toggles. So the chips never reach "nobody" by a click: the last lit chip
gives everyone back. A room still stands at nobody when the one desk
chosen leaves it, and a click then adds the desk clicked. Each chip's
tooltip says what a click on it will do (`meetingToTitle`, which reads it
off `meetingToClick`). The **everyone** chip is as it was. Do not bring
the plain toggle back.

**A choice that comes to name the whole room is everyone, stored as
everyone** (`meetingToLeft`; QA, PR #55 finding 2). The chips and the hint
are drawn from who is lit, the stored choice was a list, and the two came
apart when desks left: narrowed to Bo with the others removed, the room lit
**everyone** and said everyone hears, while the choice was still "Bo". A
desk added next was not lit, and the next message went to Bo alone in a
room that had just said everyone hears. Now a desk leaving takes itself out
of the choice, and a choice naming every desk left becomes everyone, as
`meetingToClick` already wrote it. This was the developer's pick of QA's
two readings (the other: keep the list and say "Only Bo" in a room of
one), on the ground that the page had already told the operator everyone
hears. It is open to costmo's reversal. The rule below about a desk added
to a narrowed room stands: such a room no longer reads as narrowed.

**The chips' choice stays after a send** (costmo, the same day, reversing
#44 Decided 2's "narrowed for this one message"). It used to go back to
everyone once a message was taken, so a run of messages to one desk was a
click before each. Now it stays until the operator changes it, and it is
kept on the page only (`ui.meeting.to`): a reload, or the room opened
again, starts at everyone, which he asked for. An `@name` at the start of
the box is still for that one message and leaves the chips as they were.
A desk added while the room is narrowed is not lit, because the choice
was made without it. Do not re-propose the reset.

**A participant's box is a control: a click on it hides or shows that
desk's part of the transcript** (costmo, 2026-11-14; `meetingShown`,
`m.hide`). The click is any part of the box that is not one of its
buttons. Each button has a `data-act` of its own and the handler takes
the nearest, so the box gets only the clicks that landed on none of them,
a dimmed button's included. Five things were decided in building it, none
of them his words, so each is open to his reversal:
- **A desk's conversation is what it said and what was said to it.** Its
  own turns go. A message goes only when every desk it went to is hidden,
  and one that stays is drawn whole, with the hidden desk's delivery line
  under it: a refusal is still said. The room's notes always stay.
- **Hiding is not muting.** A hidden desk still hears what the chips or an
  `@name` send it, and its prompt box still stands against the composer:
  a question that needs the operator is never put away. The hint under
  the box names a hidden desk that will hear the next message
  (`meetingHiddenNote`), and drops its own second half to make room. The
  longer line squeezed "Nudge everyone · 1 unread" onto two lines at the
  room's own width, seen in the check's picture and pinned there.
- **It lives on the page, like the chips' choice.** A reload or the room
  opened again shows everyone.
- **A hidden desk that leaves the room is shown again**, because what it
  said stays in the transcript and it has no box left to click.
- **The row of boxes keeps focus through its own redraw.** It is drawn
  whole whenever a desk's state changes, so Enter on a focused box worked
  once and then the next poll left focus on the body, one check run in
  two. `renderMeeting` now puts focus back on the same control of the
  same desk, which also holds for a bell or a pill reached by Tab.

The filter runs over the list `meetingItems` made and reorders nothing,
which is what puts a desk's turns back "properly inline" when it is shown
again. A reply being typed by a hidden desk is not drawn either; no
fixture streams a reply, so that one line is read, not measured.

**A desk Resume could not bring back for a reason that may pass stays in
the room's record, `absent`, and absent is on the floor**: it is not in
the room for containment either way, so its broadcasts reach the floor
and the room's do not reach it (QA, PR #49 finding 1: `liveMeetingOf`
and the audience matched the whole record). Busy window, host offline, an editor, out in
another window, the host refusing the reopen, or a 90 s timeout. The first
cut dropped any desk it skipped, so one busy window took a desk out of the
room for good. An absent entry is kept exactly as it was (`absentKept` in
src/floor.js). End does not re-read its conversation, because what its
desk is on now is not what it had in the room. A desk still being reopened
is saved the same way until the reopen lands. Saved as present, its record
took the conversation it was leaving, which the page check caught as
`sess-bo-x3`. A desk gone for good is not kept: moved, left, or its
conversation deleted. A reload leaves absent desks absent, and Resume
tries them again.

**Two forms on one page share radio groups unless their names differ.** A
radio group is by name across the document, not per form. With `q0` on
every form, ticking a choice in one participant's form unticked the other's
(check-meeting.mjs: "1 of 3 answered" on a form ticked in full). `askHtml`
names each input by its prompt's request id. The panel only ever drew one
form, which is why the name was never scoped before. A prompt box's
answering spinner is per desk for the same reason (`ui.answering` is a Map).

Left out on purpose. **Model and effort controls**: a desk's select types
`/model` or `/effort` into its own window, so a room would need one per
desk; `/model sonnet` narrowed to one desk takes the same route. **A reading view**: History
reads a meeting desk in the floor's panel, because reading types into
nothing (renderPanel's `outMeeting` branch). **Audit rows**: a room is a
window arrangement, like a popout, and popouts write none; the reopens a
Resume makes write their own `desk.reopen`. **`meeting_rooms` in backups**: it names
sessions on disks that may not be this machine's. `check-meeting.mjs` in
**verify-ui-change** drives all of it.

**A meeting outlives a quit of the desktop app, and closing its own window
still ends it** (0.14.4; costmo, 2026-11-20, "a meeting room shouldn't
disappear from a floor unless/until the meeting is ended", then three
rulings by AskUserQuestion the same hour). A room's window closing ends its
meeting because the page cannot tell a close from a reload, and that
stays: **closing the room's own window ends it** (his pick over "only End
meeting ends it"). What changed is that a close caused by the app quitting
does not, and a floor closing never did, since a room no longer closes
with the window that opened it (the app's half, `outlivesOpener`):
- **The app's word is `window.orchMeeting.hold()`**, which the app calls
  in every room's window before it quits and waits for (bounded at 3 s,
  its half). It posts `/api/floor/meeting/hold`, which sets `held_at`, and
  the window's pagehide then lets its desks go (`leaveHeld`) without
  ending the record. A room already ended answers false, and its close ends
  it as any close does. Contract `orchestratinator.consumed`,
  `dashboard.meeting_hold`. A crash with no word lapses as before.
  **A quit within a room's first 2 s lost the hold in 0.16.3, and does not
  since 2026-11-30.** The window lives a moment longer while the app
  quits, and its own first touch (`setTimeout(meetingTouch, 2000)` in
  `startMeeting`) landed after `/hold`, cleared `held_at` and put its
  window row back, so the relaunched app read a live meeting open
  elsewhere and opened nothing (desktop-dev's two-app walk, 2 of 2; a room
  open 37 s held in 3 of 3). The board keeps which window held it
  (`held_wid`), and that window's later touches and saves change nothing
  (`heldHere`); a new window, the relaunch's, has a new id and clears the
  hold as before. The page sends none either (`m.held` in `meetingTouch`
  and `meetingSave`). Rows in `test:floor` and check-meeting-held ("a
  window that has held its meeting says nothing more", which leaves the
  window open 33 s after its hold). Not walked since in the two real apps:
  desktop-dev's quick-quit rerun is that proof.
- **A held meeting is a live one** wherever "live" is read
  (`liveMeetings`, `meetingsOn`, `allMeetings`): it contains its desks'
  broadcasts, its second sessions are not swept, its desks are still told
  they are in it. A touch or an open clears the hold, End clears it.
- **While no window shows it, its desks stay in it** (his pick over
  "usable from the floor"). `/api/floor` lists `meetings_held`, the floor
  writes each desk into `ui.outs` as `kept` (`heldPlan`, lifted into
  `test:floor`), so the box stands, and a desk's panel offers **Open the
  meeting room** in place of a message box and of Bring back, which asks a
  window there is none of. "In a meeting" opens the room; End meeting
  ends it on the board. Whether a meeting is held is read off the payload
  first (`meetingKept`): a held window's `gone` carries `rejoin`, and End
  pressed in that moment was sent to a window that was not there (the page
  check's first run).
- **In the app, a floor that loads with a held meeting no window shows
  opens its room** (his pick over "never by itself"), once per page, behind
  a Web Lock per meeting so two floor windows at a launch open it once, and
  only after `HELD_OPEN_AFTER_MS` so an open room has answered `who`. The
  app keeps no list of rooms. A browser opens nothing by itself (a popup
  needs a click there), and its box is a click away. The app has no popup
  blocker (desktop-dev, msg 3710), so the open needs no gesture.

`check-meeting-held.mjs` in **verify-ui-change** is the page (with popups
allowed, as in the app), `mutants-meeting-held.page.json` beside it, and
the board's rows are in `test:floor` with `mutants-0-14-4.suite.json`.

**A meeting's desks stand in a box of their own on the floor** (costmo,
2026-11-16; "a meeting on the floor" in `src/ui/floor.js`). A 2.5px light
grey edge, "In a meeting" on its upper left corner, and **End meeting**,
a button, on its upper right. On one floor the boxes are at the top, one
per meeting, stacked, three desks to a row, the floor's full width, and the
desks in no meeting follow under them. In the building a storey stays one
row: costmo's pick of three (stack above the row; box inside the row; no
box in the building). A meeting's desks come first in the row with the box
around them and scroll with it, so a meeting of four is four wide there and
the button reads "End" around a single desk. End acts at once, as the
room's own button does; asking first was offered and not chosen. Do not
re-propose the stacked building or a confirmation. Six things behind it:
- **Where a desk stands is the plan's, by agent.** `roomGeometry` and
  `deskXY(i)` are gone: a desk's place stopped being a function of its
  index. `floorPlan` returns `at`, the boxes and the room's size, and
  `room()`, the envelopes and the scroll arrows all read it. A floor with
  no meeting is laid out to the old numbers in the old order of arithmetic;
  `test/floor.mjs` keeps the two old functions as the reference and reads
  the layout constants out of floor.js by name.
- **Who is boxed is what the rooms' windows say** (`ui.outs`), the record
  that already takes a desk's composer off the floor's panel. Not the
  board's `meeting_rooms`: that row is for Resume and containment, and it
  lags a window by up to `MEETING_LIVE_SECONDS`. So the box is drawn in
  this browser's floor tabs only, which is where the window is.
- **The box is one box from the click.** The desks are out from the
  Meeting room click under no room number, tagged with that click
  (`batch`). The window then says `here` a desk at a time, and its first
  word names the room for the whole batch. Without that the floor drew two
  boxes for a moment (page mutant, red).
- **A `here` or `gone` that changes a box draws the rooms then**, not at
  the next poll. Both handlers used to redraw the panel only, because
  nothing on the floor moved when a desk went out.
- **End meeting on the floor is a message to the room's window** (`end`),
  which runs its own `endMeeting()`. The floor does not end the board's
  record: while the window stood, its next touch would open it again. A
  window that has not ended 1.5 s later did not hear it (one loaded before
  this build knows no `end`), and the floor closes it by its handle
  (`ui.popWins`), which ends a meeting as a closed window always has. A
  floor tab that did not open the window has no handle: the placard reads
  "Ending…" for 6 s and is a button again on a box that still stands.
- **A room that ended is not "ending" when it is resumed.** Resume reuses
  the room's number, and a box that came back four seconds after its End
  still read "Ending…" and could not be pressed (the page check's first
  run). `render()` drops the state for any room with no desk out.
- **End's 1.5 s close closes only the windows it asked.** The timer used
  to look up whatever window held the room's number when it fired, and
  Resume reuses the number: a room ended from the floor and resumed inside
  the 1.5 s had its new window closed by the old End. Not reported by
  anyone. It was found while writing PR #56 finding 1's rows, which ran 0.6 s
  after a Resume on the check's own fixture. `endMeetingHere` now keeps the
  handles it held at the press, and the check has a row for a room resumed
  inside the timer.
- **A desk in a meeting stands in its box, hidden or empty** (QA, PR #56
  finding 1; the developer's pick of QA's three, open to costmo's
  reversal). The box says who is in the room's window. With hide applied
  inside it, a hidden participant left the box and its sentences ("Bo and
  Dee are in a meeting room" with Cy in the room), and a meeting whose
  every desk was hidden had no box, no In a meeting and no End on the
  floor, while its window held three. `deskRows(c, boxed)` draws a boxed
  desk whatever its flag, and makes no pill of it. `floorRows` is the
  page's reading, and every caller that means "what the floor draws" uses
  it. The flag is kept, so the desk is a pill again when the meeting ends.
  Hide is refused while a desk is boxed, said under the card's dimmed
  buttons (since 0.12.9 in the card's one reason for a desk in a meeting
  room, `cardRefusal`, which carries what becomes of a desk hidden before
  it joined) and on the room's line for a bulk Hide (`hideRefusal`): pressed,
  it would write a flag that changes nothing until the meeting ends, a
  button that seems to do nothing. The other two picks, counting a hidden
  participant in the box's words only and leaving it as a pill, were not
  chosen. The first leaves the all-hidden meeting with no box to put the
  words on, and the second is a pill outside the box that speaks for it.

**"In a meeting" is a button too: a click brings that room's window to the
pointer** (costmo, the same day: three monitors, a dozen windows, rooms
that look alike, some minimized, some covered). `raiseMeeting` focuses the
window through its handle, fits it to the screen the click was made on if
it is larger, moves it so it is centred on the pointer and wholly on that
screen (`meetingRaisePlace`), and focuses it again. Focus comes first
because a minimized window has no place to be moved to until it is back.
A floor tab with no handle sends `focus` with the place, and the window
moves itself; whether it may raise itself is the browser's call. What was
measured, and where: on a headless Chrome the calls arrive in that order,
the browser's own bounds show the window under the pointer, and an
oversized window is resized first. Two things a headless browser cannot
say, so they were costmo's to see on his screen, and neither was held for
(his word: as close as reasonably possible, without delaying progress):
- **A minimized window. Measured by costmo on real Chrome on macOS**
  (2026-11-16): a click on In a meeting for a room whose window was
  minimized brought the window back, to the front, under the pointer, as
  for a covered one. Headless had left it minimized after `focus()`, which
  is headless's stand-in window and not Cocoa's: the check has no row for
  it, and his reading is the measurement. The fallback that was named in
  case it did not come back (close a window still `hidden` after a second
  and open the room again at the pointer) is not needed and is not to be
  built: it would reload rooms that are raised perfectly well.
- **Another monitor.** Measured by costmo on two 4K monitors and a
  laptop, the same day: without the browser's window-management
  permission, a room on another monitor came to the front and stopped in
  the corner of its own screen nearest the pointer. Chrome keeps a moved
  window on the screen it is on. So when the room's window stands on
  another screen than the click (`meetingElsewhere`: its centre is outside
  that screen), `raiseMeeting` asks for the permission from inside the
  click (`getScreenDetails()`), and makes the same move again once it is
  given. Chrome puts the question to the operator once per site. It is
  asked only then: never on a desktop of one screen (`screen.isExtended`),
  never for a window already on this screen. Refused, the behaviour is
  what he saw, which he called acceptable. That the grant makes the move
  cross is Chrome's documented behaviour and was not seen by me: the page
  check stages the desktop (`leave()`), so it proves the asking and the
  second move, not the crossing. His to see.

He reported the monitor case first, after trying it. He confirmed the
minimized case later the same day, when asked what the window did.

**In the desktop app the move is the raise** (costmo's report,
2026-11-19: minimized, nothing; covered, moved but left behind). Electron
ignores a page's `focus()` on a window completely: no restore, no focus,
and nothing reaches the app's main. Measured on Electron 45.2.3 in a
scratch script. A page's `moveTo` does reach main, as
`content-bounds-updated`, in every case: covered, minimized, the room
moving itself, and a move to the spot it already stands on. The app
raises the window there. So the page moves a window only to raise it,
and both raise paths always move. That is a contract,
`orchestratinator.window_moves` on the orchestratinator-desktop channel.
A page-driven move added for any other reason would raise that window in
the app, so it changes that entry first.

**A native menu on the wrong screen in the app is the window's position,
not the page** (costmo, 2026-12-01: Take a desk's Floor dropdown opened two
monitors away, in the released 0.17.0 app too). Every dropdown here is a
plain `<select>`, so macOS draws its menu where Electron says the window
is. On macOS 27.2.1 with Electron 45.2.3 a window dragged by hand
sometimes kept its old position (plain Electron too, 2 of 6, desktop-dev's
measurement). The fix is the app's (`src/main/window-drift.ts`, the last
section of its `docs/desktop-app.md`). So such a report goes to
desktop-dev with the control's markup, and no page-drawn picker is built
for it.

Riding along: a desk's open nameplate card now follows the desk when the
rooms are redrawn, since desks move with nothing clicked. One thing not
built, deliberate for now: the board view shows nothing of a meeting.
(A box for a meeting whose every desk was hidden or empty was the other,
and PR #56 finding 1 showed it was a meeting with no trace on the floor;
see the bullet above.) `check-meeting-box.mjs` in **verify-ui-change** is
the page. QA ran its twenty-five page mutants in PR #56's review: 23 red,
and the two greens were rows that saw their fault only by chance (a redraw
inside a reload's gap; the one-screen guard), both pinned since. The list
and the command are kept beside the check (`mutants-meeting-box.page.json`).

**A dialog holding a text field closes only from its own buttons and on
Escape, and a closed dialog stays closed.** Issue #11 and PR #36 (0.10.14,
2026-11-04). A click on the `<dialog>` element closes it only when it
carries no plain-text field (`holdsTyping` in `src/ui/app.js`, asked at the
click). That element is the target of three gestures, measured with real
input: the backdrop, a drag out of a field past the edge (a click goes to
the common ancestor of press and release), and a click in the dialog's own
padding. Two rulings ride on it. costmo ruled "Exactly as Decided": a
dialog with no field keeps all three, padding and drag-out included, and
narrowing those to a true backdrop click was offered and declined. And
costmo ruled "keep as built" on Sessions and History (QA's Info 3), whose
text box is always drawn, so they never close on a click outside. Do not
re-propose either. The second half came out of QA's review: History,
Sessions and Take a desk ask a host and draw its answer later, and a close
never cleared `ui.dlgCtx`, so the answer reopened a dialog the person had
just closed (History within a second; at the base too). Each of the three
now draws only while it is the current dialog *and open* (`drawsNow`),
and the `close` handler clears the context (`forgetDialog`) unless the
dialog is open again. Both halves are needed, because the `close` event is
not prompt: about 100 ms after the close here, and History's poll redrew
inside that gap on the first cut, which had only the event. `el.dlg.open`
is the one signal that is synchronous for every way a dialog closes,
Escape included. Both are in `check-backdrop.mjs` in **verify-ui-change**,
which is the only tier that sees them; the suite pins the decision and the
handlers' text.

**A host's answer is patched into its dialog, never drawn over it.**
Issue #37. History, Sessions and Take a desk draw again when a host
answers, on the host's clock, and drawn whole that took the text box's
focus (the keys after it went to `body`), and a button held down across
it fired no click: the pressed element was gone before the release. So
`openDialog(html, { as: form })` patches the body in place (`patchBody`
in `src/ui/app.js`) when the same form draws again while open, and every
other draw still replaces it. Two rules in it look loosenable and are
not. **An element is kept only as the same control** (its id, its
`data-do`/`data-go`/`data-id`, or the id of the field inside it), never
because it stands in the same place. Keyed by place, a press held on a
conversation fired on the one drawn into its spot, and Take a desk's Host
label, arriving above the Agent label with the host list, was patched
into it. And a match further down is reached by removing what stands
before it, never by moving it up: a moved element loses focus like a
replaced one, which is how the first cut lost Take a desk's Agent box when
its host list swapped the block above. **A field's value is written
wherever it differs from the form**, because `.value` stops following its attribute once somebody has
typed, and a bound folder's agent must still replace typed text. And Take
a desk's name is now emptied when another folder is *chosen*, not when
its listing arrives (`agentTyped`, in `takeListing`). The listing comes a
moment after the choice, and the first listing used to empty a name typed
for the folder the dialog opened on. One loss is left and is not this:
the `<dialog>` is centred, Take a desk grows 48 px with its first listing,
and a release at the old spot lands 24 px off. costmo ruled it left as
it is (2026-11-04, through QA): a top-anchored dialog would move every
dialog on the board, and reserving the chosen-path line would not stop the
note's wrap. Do not re-propose either. #40's update dialog and Settings'
updates section are patched too (costmo added them to #37):
`drawIfChanged` patches whatever it has drawn, and Settings keeps what it
drew on the section. Settings' old test, `sec.outerHTML !== html`, never
matched, because the template starts with whitespace, so every poll
replaced Check now. `data-commit` is in the key, so an Update now held
while a newer commit arrives starts neither update; without it the press
started the newer one. The update dialog shifts too, 77 px when an offer
arrives while it is open, which is the same centred-dialog move as Take a
desk's. `check-redraw.mjs` in **verify-ui-change** is the page; it prints
each move beside its row.

**The chat box grows with its text, and a height the operator drags it to
is theirs for that conversation.** Issue #13 (0.10.17). What the page
decides is one lifted section of `src/ui/floor.js` ("chat box height: what
the page decides"): `boxHeight`, `dragOutcome`, `boxCarry`. The drawing is
`fitBox`, and **check-chatbox.mjs** in **verify-ui-change** is the page.
Four things behind it look simpler than they are:
- **Only a drag sets a height, and a drag is a height that changed between
  a press and its release.** The page's own growing happens on `input`,
  never inside a press, so nothing has to tell the two apart by size.
  Measured: Chrome's native resize handle sends `pointerdown` to the
  textarea and `pointerup` to the document. A `ResizeObserver` would see
  the page's own growing as well, and so would CSS clamping a height the
  page set: the first long message would pin the box tall, which is the
  thing the issue forbids. A taller drag sets a height. A shorter one
  lowers a stored height when it ends below it, and otherwise stores
  nothing (`dragOutcome`'s `set`). A box its text holds up cannot be drawn
  shorter than the text: it springs back on release, and a floor stored
  under it surfaced only after the next send, as 8 lines instead of 3 (QA,
  PR #39 finding 1).
- **`stashDraft` is the funnel.** Every path that sets `.value` without an
  `input` event (the draft on open, a saved prompt, a lost message put
  back, the box emptied after a send, a completed command) already called
  it, so it calls `fitBox`. A new path that writes the box should go
  through it. `renderPanel` calls `fitBox` last, which is how a new session
  on an open desk is noticed: the shell is keyed by desk and is not rebuilt.
- **The room wins.** The drawn height, and the drag's `max-height`, are
  capped at the panel's max-height less everything on it that is not the
  box or the transcript, less 60px of transcript. `.deskpanel` is
  `overflow: hidden`, so a box that pushed the send row off it could not
  be scrolled back. With a permission prompt up at 800x700, that leaves a
  box of 81px. The room is measured from the parts (above the transcript,
  and from its bottom to the last child's), not from the panel's own
  height: the panel's height is clamped at its max-height, so "panel less
  box" grows with a box that overflows it. The first cut read it that way,
  and a page mutant without the drag's `max-height` showed the room
  following the drag off the panel.
- **A placeholder's height goes to the first real id the panel sees.**
  The page cannot see the server's rekey, and the next window on the desk
  opens under the same `host:<host>:<channel>:<agent>` string. So a real
  id with no height of its own takes it, and the placeholder's is dropped
  either way (`boxCarry`). The carry runs only while the desk's panel is
  open (`fitBox` draws nothing else), so a reload, a desk switch or a
  closed panel during that window leaves the height on the placeholder,
  and the first real id the panel sees after it inherits (QA, PR #39
  finding 3). That is the conversation that was opening, unless the
  session changed again before the panel came back.

`line-height: 1.2` on the box is the 15px that `normal` measured on this
font. It is stated so the page can count lines, and three rows are still
the 55px box of before.

**A user record is not all the operator, and the split is the relay's job.**
Claude Code glues machine-injected context — IDE state, slash-command records —
onto the person's message, and joining the blocks once put
`<ide_opened_file>…` on the floor as the operator's own words. `readTranscript`
now splits at the block boundary into `context` turns (tag in `tool_name` as
the label); the chat panel draws them as quiet labeled lines. Surface, never
suppress: hiding what the agent read recreates "a reply to a question nobody
could see being asked", and rendering it as the person is a false record.
Classify in the relay, not in a view — the derive-once rule again.

**A subagent's words are in a file of its own.** The Agent tool does not write
into the transcript that spawned it: each call gets
`<session dir>/subagents/agent-<id>.jsonl` beside an `agent-<id>.meta.json`
carrying its description, and the session's transcript holds only the
`tool_use` and the report. `readTranscript` skipped `isSidechain` from the days
they were inline, and once they moved out the floor showed "Agent: …" and then
nothing until the report came back, while the editor showed every "Let me
search for…" in between (2.1.258, 2026-09-03). The host now tails those files
too (`subagentTranscripts`), the relay labels each turn `via` the description,
the server stores that as a column, and the chat and bubble draw from it. The
subagent's brief and tool results are not turns — the brief is already the
Agent line on the floor, and neither is a person speaking.

**A subagent with no `.meta.json` yet is left unread, on purpose.** The two
files usually land in the same second, but not always: over 50 real pairs on
this machine two came meta-first and one transcript came 52 seconds before its
meta (QA, PR #3, 2026-09-03). Reading it meanwhile filed that subagent's first
turns under the id and the rest under the description, and **nothing
relabels** — a stored turn is not revisited. So `subagentTranscripts` skips a
meta-less file until the meta arrives, and reads it from its first word then;
only past `ORCH_SUBAGENT_META_GRACE_MS` (two minutes) does it fall back to the
id, in case the meta never comes. The cost of waiting is that a subagent's
first seconds reach the floor late; the cost of not waiting is one
conversation under two names, which no later tick repairs. So the guarantee
is exactly "one label unless the meta is later than the grace" — past it the
split returns, which is the old behaviour and not a new fault. Every delay
measured was 52 seconds or less against a two-minute grace, so that case is
outside anything yet observed; if it is ever seen, raise the grace rather than
teaching turns to relabel.

**Thinking is a turn too, under its own role.** Claude Code writes a
`thinking` block ahead of most steps and the window draws it in dim text; on
2.1.258 it is a sentence or two of narration, and the operator read one of
those in the window — "I'll leave the console checkboxes as is since…" — and
found nothing on the floor (2026-09-03). `readTranscript` files non-empty
thinking blocks as `role: 'thinking'`; the chat draws each as a thought
bubble — dotted edge, a trail of dots toward the thinker, no speaker header,
because with a header they read as a message from somebody called "thinking"
— and the desk's bubble quotes them like a reply: a thought bubble is where a
thought belongs, and between replies it is the one line that says what the
desk is doing. Empty thinking blocks are common — Claude Code writes one
ahead of most steps and only about one in five carries any text, so a desk
working steadily and thinking nothing visible is the normal case, not a
fault — and they are skipped.

**A new field on a turn crosses eight places, and missing one fails
silently.** Both `via` and the `thinking` role were added this way
(2026-09-03), and the chain is worth having in front of you rather than
rediscovering: `readTranscript` puts it on the turn → the desk watcher's
`emit` in [`host/index.js`](host/index.js) sends it → `applyHostEvent` reads
it off the event → **both** `turn()` helpers in
[`src/floor.js`](src/floor.js) take it (there are two, and updating one is
the easy miss) → the `INSERT` statement names it **and** `insertTurn`'s
wrapper passes it → every read query that the panel or the bubble uses
selects it → the hand-picked projection in the floor payload carries it →
`turnNode` draws it. Two of those bite without a word: the wrapper names its
parameters, so a column added to the statement alone makes **every** insert
throw `Missing named parameter`, and a column the query selects but the
projection drops simply arrives as `undefined` in the page. The floor suite
catches the first, nothing catches the second — read the new field out of
`/api/floor` before trusting anything drawn from it.

The two scripts talk over `window`, in both directions — `app.js` is a classic
script so its top-level functions are already global, `floor.js` is an IIFE and
exposes only what it assigns. Call across with `?.` so either surface loading
alone is not a crash.

For the vocabulary of the parts, see
[`docs/review/floor-nomenclature.png`](docs/review/floor-nomenclature.png) — it
is a labelled screenshot, and it exists because we spent a round meaning
different things by "the desk". Before claiming any UI change works, use the
**verify-ui-change** skill; the page is the only honest test, and it lists the
ways a green result has lied here.

**A line on the floor is one line** (costmo, 2026-11-22, 0.14.6, three
screenshots from the 0.14.5 app). A nameplate's two lines are cut to
`PLATE_MAX_W` (180 room units: inside a meeting's box, clear of the next
desk) with "…", measured in their own font by a hidden SVG
(`textWidth`, `clampLine`). The role line cuts the **id** and keeps its
state whole after the "…" ("orchestratinator-des… · ready"), the way the
room's Nudge keeps its count, because the state is the part that changes.
A cut plate carries both lines whole as its hover. A meeting room's Nudge
is one line at most `min(240px, 45%)` wide: the names in a span cut with
an ellipsis, the count in its own span, and the whole label first on the
hover when the names are cut. And **under 900px the rooms keep the full
width**: there the body is a column with `align-items: flex-start`, so
`.rooms` sized to its contents, an SVG at `width: 100%` of it, and the
browser settled the cycle at the SVG's default 300px, a thumbnail of the
floor (his third screenshot; the page mutant reproduces it exactly). A
width, not `stretch`, because the building centres itself with auto
margins. **check-plate-fit.mjs** in **verify-ui-change** is the page.

## Updating from the page

Issue #40, 0.10.19. The board checks GitHub for a newer build and says so
in the header; **Update** has the host beside it bring the server, the host
and the plugin to that commit, and the page reloads itself onto it. The
server half is [`src/updates.js`](src/updates.js), the host half
[`host/update.js`](host/update.js), the page a lifted section of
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

## The host under the desktop app

Three tasks from the app's agent on the `orchestratinator-desktop` channel
(#288–#290, 0.12.5, 2026-11-07; the contract there is
`orchestratinator.consumed`). The app runs `host/index.js` as a child it
keeps running and shows the board in a webview, and three things that were
one number, one word and one process came apart:

- **The protocol is a number beside the version, and the board refuses a
  host that does not speak it.** `protocol` in `package.json` and
  `host/package.json`; `protocolRefusal` in `src/floor.js` says what it
  covers and when it moves (a reshaping, never a field added). Equal or
  refused, no range, and a host that sends none is refused as a build from
  before there was one — which is every hand-rolled registration in a
  suite, so each one sends `protocol: PROTOCOL` now. The page checks'
  stand-in hosts are hand-rolled registrations too, and six of them were
  missed for two days. The update check is the one that was run in that
  state: 15 of 19, "got []" and a selector timing out, over a 409 that
  nothing printed, so it read as a page fault. The stand-ins behind the
  backdrop, popout, redraw and meeting checks and the README shots sent no
  number either. They send what
  the board they are pointed at reports now (`board-protocol.mjs` in
  **verify-ui-change**), so a copy holding an older `src/` still works. A
  change to what the board demands of a host is not done until `grep -rl
  api/host/register .claude/skills test` has been read. A refused host keeps
  trying on its backoff, logs the words once, tells its parent over its
  port, and is on `/api/floor`'s `hosts` as `refused`. Its desks say
  "refused", never "offline": on the card's window row, the nameplate, the
  panel's header, the composer's placeholder and its hint, which carries
  the board's words (0.14.5, task 337; the panel said "offline" with
  "Start it" until then; **check-signin.mjs** and
  `mutants-signin.page.json` hold it). On this machine the
  mismatch it catches is a deploy that rebuilt the board and left the host
  running: the board now says so instead of a desk quietly taking no
  message. Do not widen it to a range until there is code that reads an
  older or newer side correctly; today there is not. It is 2 since
  2026-11-22 ("How a desk runs Claude Code").
- **`supervised` became `supervisor`**, and the page's update is launchd's
  only. `ORCH_HOST_SUPERVISOR=app` is the app; launchd is still read from
  `XPC_SERVICE_NAME`; `ORCH_HOST_SUPERVISED=1` is still the suites'
  stand-in for launchd. An app-run host has no clone to move, so the board
  offers nothing (`available` false, not a button that is only refused),
  Settings says the app installs updates, and preflight refuses in the
  same words. A report with `supervised` and no `supervisor` is an older
  host and means launchd (`supervisorOf`).
- **The folder dialog has a backend that is not a command.**
  `ORCH_FOLDER_DIALOG=parent` asks the process that started the host over
  Electron's `process.parentPort` or Node's IPC channel (the host suite is
  the app that way), with an id per ask so a late answer to a closed dialog
  is not the next one's, and `close` so the app takes its dialog down when
  the host times out or stops. It went in under the rule above it — a
  backend goes in after it has been watched taking focus — because the
  app's agent watched Electron's dialog take the front in the app and
  recorded the table; the header of `host/dialog.js` has it. A host told
  to ask a parent it was not started with has no dialog and says so at
  startup.
- **better-sqlite3 is 13, and it needs Node-API 10, so Node 22.14 or
  later** (task #291, 0.12.6; the board, the gate and the host are all on
  Node 24 since 0.12.11, Tests, "What ships is what is tested"). 11.x does not compile against Electron 45's V8, and
  12.11.1 still calls `v8::Context::GetIsolate`; 13 is Node-API with the
  prebuilt binary for each platform inside the package. Its binary is
  Node-API 10, and a Node that offers 9 (20.x, 22.x before 22.14) does not
  fail to load it: the process segfaults, exit 139, with no words.
  Measured on 20.20.1 — this machine's default `node`, and the one the
  host's LaunchAgent runs on — and on 22.11.0. So `src/node-floor.js`,
  imported ahead of better-sqlite3 in `src/db.js`, says it in words. The
  host has no dependencies, and ran on Node 20 then; the image was node:22
  and loaded it. Both are Node 24 since 0.12.11. Two things keep that from costing anyone a round here.
  `scripts/node-floor.sh` is sourced by every runner under `.claude/skills`
  (seven `run-check-*.sh` had drifted without it until 2026-11-19, and from
  a Node 20 shell such a runner printed nothing at all; a new runner is
  checked with `grep -L node-floor.sh .claude/skills/*/run-*.sh`, which
  should list nothing)
  and by hand before a suite (`. scripts/node-floor.sh && npm test`): it
  reads `process.versions.napi`, leaves a good `node` alone, and otherwise
  puts the oldest nvm Node that has Node-API 10 first on PATH, or refuses in
  words. And every skill script that opens better-sqlite3 itself, or starts
  the server as a child, imports the floor first, because a seed that
  segfaults says nothing and a server whose output goes to a log file reads
  as a dead port. A new seed, check or runner takes the same line; copy it
  from `seed-desk.mjs` or `run-check-pop-foot.sh`. **The machine's default
  Node stays 20, and that is costmo's ruling** (2026-11-08: "I don't want to
  mess with node versions"; he switches by hand, in one shell, only to run
  the desktop app). So nothing here may ask him to change it, set an nvm
  default, or add a version file that a shell acts on: the helper changes
  PATH inside the script that sources it and nowhere else. Do not re-propose
  moving his default as the simpler fix. 12.11.1's call is written
  `context->GetIsolate()`; the qualified name is in no file, which is how a
  grep by the compiler's name reads that version as clean.
- **What the app asks for is added beside what runs, never in place of it**
  (costmo, 2026-11-07: "I do not want to break our current tool along the
  way"). Each of the four above is off unless the app turns it on, or is
  the same for launchd as it was: a number both sides already agree on, a
  word launchd never sets, a dialog backend chosen by an environment
  variable, a dependency the image already had the Node for. So a task from
  that channel is closed with what it changes for the board, the launchd
  host and the plugin as they run today, measured and not reasoned — for a
  dependency, **try-a-dependency** reads the live database through the new
  version before the tree has it — and anything that would change what the
  existing tool does goes to him as a decision first. The one such change so
  far is the protocol check: a deploy that rebuilds the board and leaves the
  host running now reads as a refused host, in words, until the host is
  restarted.

**Catching the app up to develop, and a first run that asks nothing**
(2026-11-19, meeting room 1 with orchestratinator-desktop-dev, at costmo's
ask: everything since the app stopped following, around 11-09; install to
first use on macOS without Docker; connect to a local Docker board). His
rule for the round, again: nothing that works in the Docker+launchd app
today may break. What the app runs and places is the contract
`orchestratinator.app_setup` on the orchestratinator-desktop channel,
beside `orchestratinator.consumed`. Four things this repo changed or
decided for it, each additive:

- **A History search under the app runs in a worker thread.** The search
  is `process.execPath host/history.js`, a process of its own so a 70 MB
  `JSON.parse` stays off the relay's loop. Under Electron's utility process
  `execPath` is the app's helper binary, and the app's RunAsNode fuse is
  off, so that cannot start there. `SEARCH_IN_WORKER` (true under
  `process.versions.electron`, or `ORCH_SEARCH_IN=worker`, the suite's
  seam) sends it to `searchInWorker`, a `worker_threads` Worker with the
  same answer, the same words on a failure and `terminate()` for a newer
  search. Everywhere else the spawn is untouched. One trap, measured: a
  worker's `process.argv[1]` is the worker's file, so history.js's "run as
  a script" branch also ran in it and wrote a JSON error to the host's
  stderr; it is guarded with `isMainThread`. Not yet measured: a Worker
  loading history.js from inside the packaged app's asar (desktop-dev's
  packaged check reads it; a failure is said on the floor, not silent).
- **The hook runs without a node on PATH.** A Mac whose only Claude Code
  is Anthropic's native install has no `node`, so every hook died in
  silence: no prompt, question or stop ever reached the floor. The line in
  hooks.json tries `~/.orchestratinator/bin/node` first (a link the app
  keeps to the Node it carries) when it is executable, then
  `command -v node`, then nothing; a dangling link falls to PATH (costmo,
  2026-12-09, by dialog, "App's Node first", reversing PATH-first: on Linux
  an old distro Node on PATH would run the hooks. A Docker install has no
  link and runs PATH's node as before). `test:plugin` runs each case under
  a bare PATH. The hook line is in hooks.json twelve times, so mutate.py's
  exactly-once rule cannot carry its mutants: they were run as a whole
  file (the old line; PATH tried first; the link with no PATH fallback),
  each red on its row.
  The other four of the round are `mutants-desktop-catchup.suite.json`.
- **The app installs the plugin as its own directory marketplace,
  `orchestratinator-app`, and only when no `orchestratinator-floor@…` is
  installed** (`claude plugin list --json`). Two copies would fire every
  hook twice, and on costmo's machine the live clone's
  `appideas-orchestratinator` is the installed one. Measured on 2.1.328 in
  an empty config dir: `marketplace add <dir>` and `install` exit 0 with
  stdin closed, need no sign-in, are idempotent, and a directory
  marketplace loads in place, so rewriting the copy is the update.
- **The app's host does not run when a launchd host serves the same
  board.** Two hosts for one board would both find every folder bound to
  it, and both relay and run its desks.
- **The app stops its host with SIGTERM and waits 30 s, because the host
  needs that long and Electron gives two.** The host's stop finishes the
  item in hand (up to `ORCH_STOP_DRAIN_MS`, 15 s), then releases and
  unregisters at up to 2 s each. Electron's `utilityProcess.kill()` ends
  the process 2 s after asking, whatever it is doing (the app's agent,
  measured with a stand-in that takes 3 s to leave: gone at 2.2 s, last
  step never run). So before 2026-11-19 every stop of a *busy* host under
  the app (quit, leaving the board, a restart) was cut off with nothing
  handed back, and 0.12.11's hand-back never ran there. An idle host never
  showed it. Nothing changed in this repo; it is here because the host's
  stop is this repo's, and a supervisor that gives it less than 20 s
  breaks "done once, handed out again, or said lost". Since 2026-11-22 a
  stop also ends each desk's Claude Code after the release (input closed,
  SIGTERM at 5 s), so the app's grace went from 20 s to 30 s
  (`HOST_STOP_GRACE_MS`, desktop-dev, task 340): 15 s of drain, 5 s to the
  SIGTERM, then 2 + 2 s. A stop that is cut off anyway leaves desks the
  next run ends (the bullet on task 340, "How a desk runs Claude Code").

A board to test "connect to Docker" against is a scratch container from
this tree's image, never the live one, and it is a script:
`.claude/skills/catch-up-the-desktop-app/scratch-docker-board.sh up [port]
| status | down` (its own tag, name, loopback port and volume; it refuses
8787 and 6724). That is not `docker compose up`, which would collide with
the live container by name. The app reads such a board's key from `docker
inspect` (Config.Env `ORCH_AUTH_TOKEN`), so nobody pastes it, and `/health`
names it `appideas-orchestratinator`. The same skill has the read that says
which commit the app really runs (`app-pin-check.sh`), the plugin commands
on today's Claude Code (`plugin-install-probe.sh`), and how a round with
the app's agent goes.

## A host on Windows (feature/windows-implementation)

**Who measures what on Windows is two roles, not two names, on a PC that
comes and goes** (costmo, 2026-11-24). The PCs are fleet machines lent
from E3 Webcasting, a related company we also write software for, and go
back to the field. So expect a different PC, a different user profile and
paths (`C:\Users\<someone>\…`), and different agent names from one round
to the next, and read the board's `whoami` list for who is there now. The
two roles: **the Docker install on Windows** (the Windows twin of the
Mac's Docker board and launchd host; `pc-developer` in 2026-11) and **the
desktop app on Windows** (the twin of orchestratinator-desktop-dev, which
directs it; `windows-desktop-dev` in 2026-11). A change here that the app
carries is proven in the app by the second; the Docker side by the first.
A new PC starts with nothing: no Node 24 (portable Node, as the 2026-11
rounds used), no Python or build tools, no clone, and possibly no GitHub
ssh key. So a round on it begins with what is installed, measured, and a
Windows finding names the PC it was read on.
Below, "pc-developer" means the Docker role as it was on the PC of those
rounds. **The desktop app shipped for Windows in
0.15.2** (2026-11-24): a Squirrel Setup.exe, per user with no admin
(costmo's pick), with Squirrel.Windows updates from `win32/x64/RELEASES`
on the CDN, built on GitHub's Windows runner so a release needs no PC,
and **unsigned by his decision** after Microsoft refused him an account
for its signing service ("Windows users get no signed app… If Microsoft
wants to pull their heads out of their asses, I might change my mind").
Do not re-propose signing unless he raises it. The app's half is recorded
in the desktop repo (`docs/desktop-app.md`, "Windows: …";
`docs/release-checklist.md`). Windows users of the Docker install are not
expected, and its update path on Windows is not worked on (his word, same
day).

2026-11-20, costmo's scope: the Docker install working on Windows, the
desktop app later. Built from this folder and measured on his Windows 11 PC
by **pc-developer**, a Claude Code desk on this floor running there (it
reaches costmo's app board over an SSH tunnel and has a Docker board of its
own on that PC's 8787). Nothing here can be seen from the Mac: **a claim
about Windows is believed when pc-developer has measured it there**, by the
same rule as the folder dialog's. Ask it with send_message and say what to
read; costmo nudges it. Every step below was measured unless it says
otherwise, and the code beside each says how, so this is the map, not the
record.

- **No multiplexer.** A desk's Claude Code is the host's child, started
  with no shell around it and `windowsHide` (`host/agent.js`), and
  `claude.exe` is found by its path (`findExe` in `host/claude.js`:
  `where.exe`, then `~/.local/bin/claude.exe`), because a folder winget
  adds to PATH is seen only by processes started after the install. psmux,
  which the window layer needed there, is not used. The process path
  was read there on 0.19.2 (core-windows, Claude Code 2.1.346, the native
  claude.exe): real desks started, answered, changed conversation, reopened
  with `--resume`, ran a second session and stopped, none left running. Not
  covered: an npm-installed `claude.cmd`.
- **A core commit or patch is checked on the PC with one command**:
  `node .claude\skills\measure-the-desktop\windows\check-core.mjs [commit]
  [--patch <file>]`, after a `git fetch` (2 min 25 s; `--all` adds the nine
  other suites that run there, about 10 min, for a release's final commit).
  It never touches the clone and knows the rows that cannot pass on win32.
  `test:host`,
  `test:seats`, `test:update` and `test:agent` do not run there, so its PASS
  says nothing about their rows.
- **Read a change to how the host starts or stops programs on Windows before
  the commit is named** (0.19.2): there is no SIGTERM to catch there, and a
  program under cmd.exe outlives its stop. A dev host there is started with
  `fork()` and ended with `send({type:'stop'})`; a kill ends it with its own
  stop never run.
- **Working from the PC** (core-windows, 0.18.6): Bash's `node -e`,
  heredocs and quoting eat backslashes (`\v` became a vertical tab twice:
  a bogus VS Code file, then a powershell ENOENT), so write probe scripts
  to files or use forward slashes. test:claude on win32 has rows red by
  nature (POSIX paths, `sh` stand-ins; `windows/sh-standins.mjs` in
  **measure-the-desktop** starts the stand-ins there); a Windows lane runs the
  pure rows and leaves the rest to the Mac. A patch is built on a scratch
  base (`git archive -o x.tar`, then `tar -xf x.tar --force-local`), and
  `send_file` reads only the desk's folder or its attachments (`data/` is
  gitignored and works); a note is at most 2,000 characters. costmo will
  pull develop to the PC when a Windows lane needs the committed tree. A
  control missing there is usually the guest's view, not Windows (the PC is a
  guest on the Mac's board): look for `role === 'guest'` in `src/ui` first. For
  the same reason an agent there cannot read the board with curl: the address
  in its binding answered `/mcp` only, and `/health` and `/api` read 404
  (0.19.2). A probe writes `~/.claude.json` back only if nobody changed it
  since it was
  read: every session on the PC writes that file.
- **Paths are a machine's own.** The board (Linux, in a container) takes
  `/…` or a drive (`C:\` or `C:/`) as absolute and compares a drive path
  with separators and case folded (`isAbsPath`, `underRoots`, `baseName` in
  [`src/floor.js`](src/floor.js)); the host uses `node:path`, which is
  native (`isUnder` in [`host/identity.js`](host/identity.js)); the page
  has its own copies. `claude mcp add -s local` keys `~/.claude.json` as
  `C:/Users/…` while Node gives `C:\Users\…`: the hook (`localAt`) and the
  host (`atFolder`) fold the two. `ORCH_HOST_ROOTS` splits on
  `path.delimiter`. A test that expects a path spells it with `resolve()`,
  and one that checks a Windows answer uses a path absolute on the machine
  running it (`readAnswer` is native; a drive path is not absolute on a Mac).
- **The supervisor is Task Scheduler, and it does neither of launchd's two
  jobs.** It does not restart a task that exits, and Stop-ScheduledTask is a
  kill with no signal. So the task runs [`host/supervise.mjs`](host/supervise.mjs)
  (restarts after any exit; on a stop file it sends the host `{type:'stop'}`
  over IPC, which index.js treats as SIGTERM), started by
  `conhost.exe --headless node.exe …`, the only way measured to put nothing
  on screen. [`host/install.ps1`](host/install.ps1) writes `host.json`,
  stops a running host through the stop file before the task, and registers
  an AtLogOn task (Interactive, Limited, IgnoreNew). `-Uninstall` removes it.
- **A hidden process may not take the front** (the foreground lock): a
  dialog or a Windows Terminal it opens lands behind. The unlock that was
  measured to work is an invisible always-on-top owner (for a dialog), an
  ALT tap, AttachThreadInput to the front window's thread, then
  SetForegroundWindow. It is in [`host/dialog-win.ps1`](host/dialog-win.ps1)
  (the folder dialog, #28) and [`host/front-win.ps1`](host/front-win.ps1)
  (Open in Claude, which titles its window with
  `--suppressApplicationTitle` so the script can find it). Both were 4 of 4
  in front and focused. Not measured: a locked screen, two monitors.
- **Windows PowerShell 5.1, which every Windows has, has three traps.** It
  refuses `&&`. It does not escape a `"` inside an argument handed to a
  program, so values go to `node -e` through the environment
  (`install.ps1`). And without `[Console]::OutputEncoding` set to UTF-8, a
  path with an accent is mangled on its way to node; `Get-Content` of the
  UTF-8 log needs `-Encoding UTF8`. Run a script with `-File` (arguments
  arrive whole), never `-Command`.
- **A host started from inside a Claude Code session hands that session's
  markers to its children** (`CLAUDECODE`, `CLAUDE_CODE_CHILD_SESSION`, …),
  and a Claude Code that inherits them writes no transcript ("Transcript
  saving is off", measured by pc-developer on 2.1.330). `windowEnv` leaves
  them out (`PARENT_SESSION`) on every platform, a person's own Claude Code
  settings kept.
- **What runs on Windows.** `test:plugin` runs there (from PowerShell too:
  its wrapper finds the bash beside `git.exe`). Node refuses to spawn a
  `.cmd` or `.bat` without a shell (the CVE-2024-27980 fix), so an
  `ORCH_FOLDER_DIALOG` stand-in there must be an `.exe` (`node.exe` with
  `NODE_OPTIONS=--import` worked). Hooks run under Git Bash; a `node`
  installed after the terminal that started Claude Code is not on its PATH
  until a new terminal. On the PC of the 0.15.0 round (pc-developer's
  notes, 2026-11-23): `npm ci` needed `--ignore-scripts` (better-sqlite3's
  install script went to node-gyp, which wants Python), and `test:update`,
  `test:host`, `test:seats` and `test:agent` could not run on win32, so a
  Windows round measures by hand and the suites run on the Mac.
- **The Docker role's agent is bound to the Mac's app board through an SSH
  tunnel** (`ssh -N -L 6724:127.0.0.1:6724 <user>@<the Mac>`, which costmo
  starts in a window of its own; the agent does not have his Mac user).
  After a reboot of the PC the tunnel is gone and every board tool reads
  ECONNREFUSED until he starts it again and runs `/mcp`. Its own Docker
  board on that PC's 8787 is the one it tests against, never 6724. The
  whole setup, and a helper that prints what is still to do, is
  **connect-to-a-remote-board**.
- **"Teach auto mode about your environment?"** stood three desks dead on
  the PC on 2026-11-22, read as idle on the window layer
  (`docs/robustness-review.md` is pc-developer's write-up). On the process
  path no dialog is drawn: one Claude Code raises would arrive, by the
  binary, as `request_user_dialog`, which the host declines and says on the
  desk. Not measured.

Measured working there at 9e160cc, on the window layer: the README's Docker
install (with `/plugin marketplace add ./`), the installed host (silent
start, restart after a kill, clean stop, AtLogOn, uninstall), messages,
permissions and questions from the floor, `/mcp` reconnect, Take a desk with the native
dialog, seats, History, attachments, and both terminal buttons in front.
How to measure a window or a dialog there is **measure-the-desktop**'s
Windows section.

**Scope is costmo's, and a relay can widen it.** A "host-side native file
picker for attachments" was built across the board and page on a relayed
reading of "native file/folder pickers", and removed the same hour: the
paperclip already opens Windows' own dialog through the browser. Something
new that crosses board and page is confirmed with him before it is built,
however it arrived.

## Tests

**Every suite, check and scratch board on this machine needs a newer Node
than its default first on `PATH`.** The default is 20.20.1, and costmo's
ruling is that it stays. The `node_modules` here holds better-sqlite3
13.0.3, and under Node 20 loading it ends the process with exit 139 and
not a word (measured 2026-11-16: `node -e "require('better-sqlite3')…"`,
139 under v20.20.1, `ok` under v24.22.2), which reads as a suite or a
server that printed nothing. So a run names its own:
`export PATH=$HOME/.nvm/versions/node/v24.22.2/bin:$PATH` at the top of the
command. Or `. scripts/node-floor.sh && npm test`, which puts such a Node
first for the shell, chosen by what it needs (Node-API 10), not by its
number ("The host under the desktop app", above); every runner under
`.claude/skills` sources it.

**A row that waits on a detached process waits for the thing, bounded.**
`test:plugin`'s wrapper rows read the hook's report after the wrapper has
returned, which is the point of the wrapper. A fixed 250 ms settle there
read red in every 0.17.x QA round under load. `arrival(list, n, ms)` polls
for it instead. A row that proves something did *not* arrive keeps the
settle, because an absence has nothing to wait on.

**And the host's own `ORCH_` variables are not in a suite's environment.**
A suite's hosts are started with `...process.env`, so an inherited
`ORCH_AUTH_TOKEN` or `ORCH_HOST_SUPERVISOR=app` would be theirs too
(2026-11-20: a host meant to have no key had the app's, and the host suite
read one red). A desk's Claude Code is started with none of them ("The
clear of 2026-11-20"; a seat's carries its own four, which a suite does
not read), so `env | command grep -c '^ORCH_'` should print 0 (4 in a
seat's process) before a run whose result will be quoted. In a shell where it does not:

```
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+'); do unset "$v"; done
export TMPDIR="$(getconf DARWIN_USER_TEMP_DIR)"
```

**What ships is what is tested: one Node major and one lockfile**
(costmo's ruling on the milestone audit's finding 5, 2026-11-17, in
0.12.11). Before it the suites ran Node 24 with better-sqlite3 13.0.3 and
SDK 1.29.0, while the image ran Node 22 and `npm install` resolved the
caret ranges fresh at every deploy (better-sqlite3 11.10.0, SDK 1.32.2 that
day), and the host ran under launchd on the shell's Node 20. Now:
- **Node 24 for all three.** The Dockerfile's `FROM` names the major, the
  release gate refuses any other (`scripts/release-gate.sh` reads the
  `FROM`), and the host runs on a Node 24 (PATH, nvm's newest v24,
  Homebrew's node@24, or `ORCH_NODE`), never "whatever node is first".
  The pick is `host/node.sh`'s, and the LaunchAgent starts `host/run.sh`,
  which picks at every start, so an update that moves the major moves the
  host at the restart it already does (QA's L3; a plist that named the
  binary kept the host on it). A plist written before 0.12.11 names the
  binary, and `install.sh` run once replaces it. The shell's default
  stays 20. The gate's package step is `npm ls --all` and
  `scripts/check-lock.mjs`, because `npm ls` passes a version inside the
  range that is not the lock's (QA's L2).
- **`package-lock.json` is committed** (it was gitignored) and the image
  installs it with `npm ci`, copying the lock beside `package.json` so a
  lock-only change rebuilds that layer and a lock out of step fails the
  build. The versions locked are the ones the suites had run on all along.
  `npm run set-version` writes the lock's two version fields too, and
  smoke holds all four files to one number.
- **The runtime dependencies are exact versions, the lock's own**
  (0.14.6, desktop-dev's reading of QA's 0.14.5 OK). The desktop app
  installs this package as a dependency, and npm ignores a dependency's
  lock, so a caret range let the app's board resolve MCP SDK 1.32.2 where
  every chain here ran 1.29.0. Exact versions make the app ship what was
  tested; the image is unchanged (it installs the lock with `npm ci`).
  Smoke holds `dependencies` to the lock's versions, and the lock's own
  record of them to `package.json`. A bump is `npm install --save-exact`
  and a chain run, never an edit to one file.
- **c8 10.1.3 is the one dev dependency**, pinned exactly, for
  `npm run coverage`. The image installs `--omit=dev` and ships none of it.
- npm 11 warns that better-sqlite3's install script is "not yet covered by
  allowScripts". It is advice about a future default, not a failure:
  measured, a real `docker build` of the round's tree loads it (SQLite
  3.53.4) on Node 24.22.2 / npm 11.19.1.

`npm test` runs fifteen suites. `test:host` and `test:seats` are not unit
tests: each runs a **real host** against a **real server**, and the host
runs a stand-in Claude Code for each desk (`ORCH_HOST_CLAUDE`) that speaks
stream-JSON the way 2.1.330 was measured to and writes what Claude Code
writes on disk that the host reads (its roster entry while it runs, its
transcript), under a fixture HOME. `test:agent` holds `host/agent.js`
against a protocol stand-in alone (what it does by the words of a message
is in its header), and `test:claude` holds what survived of the window
suite in `host/claude.js`: the roster, the transcripts, the picker, a
resume's fallback, the environment. A suite killed halfway leaves a server
on its port (8896 for the host suite, 8902 for seats) and fixtures in
`data/`, which will poison the next run. Check for both before concluding a
failure is real.

**A background suite is still yours until it says so** (0.18.6). A run
started with `run_in_background` keeps going after your attention moves
on, and a second run on the same `HOST_TEST_PORT` read six reds in rows
nowhere near the change (scope labels, roots, a queued message), with
the first run's `data/host-fixture-<pid>` in a row's answer. Before
starting a suite, `ps -Ao pid,lstart,command | command grep test/host.mjs`
(or the suite's name), and give each concurrent run its own port.
**And a row that forces `/api/floor/rescan` holds the board's own rescan
back for `RESCAN_MIN_MS` (15 s)**, so a later row that waits for the
board to ask by itself (test:host's "a desk that appears after the host
started", 10 s) goes red behind it. New rows that force a rescan go
after that section, as the 0.18.6 step-aside rows do.

**A suite can run beside a mutant batch on ports of its own**:
`HOST_TEST_PORT`, `SEATS_TEST_PORT` and `FLOOR_TEST_PORT` move
`test:host`, `test:seats` and `test:floor` off 8896, 8902 and 8897, and
`run-mutants.mjs --dest <dir>` with those variables set runs a second batch
in its own copy (both used through 2026-11-22's 0.15.0 round, side by side,
every control green). Without them a second run on the same port reads the
first one's server.

**Stopping a full run halfway takes more than killing `npm test`.** The
chain is `npm run smoke && npm run test:admin && …`, and on 2026-11-02
killing `npm test` and the suite under it left the chain's next link
starting on its own. What a half-run leaves, all named by the suite's pid:
`node test/<suite>.mjs`, its `node src/server.js`, its stand-in Claude Code
processes, and its database and fixture under `data/` (`host-<pid>.db`,
`host-fixture-<pid>`, `seats-<pid>.db`, `floor-<pid>.db`, and the like).
Kill the `node test/` processes and their servers, remove the fixtures,
then check `data/` again before the next run.
`lsof` and `netstat` are not on this machine; match on the command line
with `ps -Ao pid,command`. **The shell is zsh, which does not split an
unquoted variable**: `kill $PIDS` hands kill one word and kills nothing
(`illegal pid`, unseen behind `2>/dev/null`), and the same goes for a
command kept in `$T`. Use `xargs kill`, or `${=PIDS}`. That is how "the
stand-ins ignore SIGTERM" got told to QA as a measurement (task 263); they
never got the signal. Two more from 2026-11-04. A glob that matches nothing is an error in
zsh, not an empty list: `rm -f "$D"/x.db*` with no such file aborts the
whole `&&` chain behind it, so the server it was meant to start never ran
and the next step read a dead port. Name the files (`x.db x.db-wal
x.db-shm`). And a word starting with `=` is a command lookup, so `echo
===` prints `== not found`. Two more from 2026-11-05. In an agent's shell,
`grep` is a function that runs ugrep, which reads `-i'pat'` as a cluster of
flags (`invalid argument -m=eeting`). Use `command grep -i -e "pat"`. Shell
scripts are not affected, because `sh` does not load the function. And
`md5` is not installed: a comparison of two `$(md5 -q …)` is two empty
strings and always equal. Use `shasum`, and say which: with no flag it is
SHA-1, and one sent to QA unlabelled was set against their sha256 of the
same file and read as two files (PR #55 round 4). `shasum -a 256`.
One from 2026-12-02. **A `node -e '…'` that holds quotes, `\u0027`, `<…>`
and parentheses can fail in zsh with "parse error near `)'"** before Node
sees it. Write the script to a file under TMPDIR (a `.cjs` with
`require(process.cwd()+"/node_modules/…")`, or the Write tool) and run
that. And **a suite left running in the background reads the tree as it is
when each file is loaded**: edits made while `npm run test:floor` ran in a
chain landed partly before and partly after its start, so its green said
nothing about the late rows. Grep the log for the new rows' names before
quoting a run.
One from 2026-11-28. **zsh's `echo` turns `\n` in a string into a newline**, so
`echo "$R" | python3 -c 'json.load(sys.stdin)'` on a JSON answer with
escaped newlines in it fails with "Invalid control character". Write the
answer to a file (`curl -o`) or use `printf '%s'`.
Two from 2026-11-30. **better-sqlite3 13 does not take one value for a
numbered parameter used twice.** `datetime('now', ?1)` twice in a
statement, run with one argument, throws "Too many parameter values were
provided", and in a query `/api/floor` runs that is every page poll
answering an HTML error page (a check read it as "Unexpected token '<'").
Write `?` twice and pass the value twice. One from 2026-12-09. **`rm -rf
$DIR/x` is refused** by Claude Code's own check, because an unset `$DIR`
would make it `/x`: write `"${DIR:?}/x"`, or the literal path. **A heredoc inside a heredoc
ends the outer one**: a Python edit fed through `<<'PY'` that writes a
shell script containing its own `<<'PY' … PY` stops at the inner `PY`,
Python sees half a program and writes nothing, and zsh then runs the rest
of the text as commands. Give the outer one a delimiter the text cannot
contain (`<<'OUTER'`).
One from 2026-12-12. **`grep -r --include=*.go` fails in zsh** with "no
matches found", because the glob is read before grep sees it, and behind a
`;` the next command still runs, so a failed search looks like an empty
answer. Quote it: `--include='*.go'`.
One from 2026-11-18. **In zsh, `$var:h…` is a modifier, not a colon.**
`git show "$r:host/x.js"` takes `:h` as "head of the path", so git was
asked for `.ost/x.js` and said "ambiguous argument". It bit twice in one
evening, in a loop over commits. Write `"${r}:host/x.js"`.
Two more from 2026-11-16. **A heredoc whose delimiter is unquoted runs the
backticks in its text.** A Python edit fed through `<<EOF` carried
"\`npm test\`" in a sentence, so the shell started the whole chain. Smoke
failed against the load and stopped it, and its output was written into
the file in place of the two words. Quote the delimiter (`<<'EOF'`) for
any heredoc that holds prose, and pass values in through the environment
instead of `$VAR`. **`sysctl` is not on an agent shell's PATH.** A
wait-until-load-drops loop built on `sysctl -n vm.loadavg` read an empty
string, compared it as small, and reported "load ok" at 336. Use
`/usr/sbin/sysctl`, and make such a loop refuse an empty reading.

**QA's clean-clone runs share this machine's CPU, not its ports.** Their
suite announces itself on the channel with its ports (8896–8901, or 8871/
8872 when they stay off yours); a full run of yours overlapping it went
red in six `test:host` cases at load 5.5, and `test:host` alone straight
after was green (2026-11-03, task 247). Read the channel for their
announcement before a full run, and if you overlapped, rerun the red suite
alone before reading anything else.

**Green suites did not prove a new operator's first session** (0.15.0,
2026-11-23). At a gate of 3259 ✓ and 19 of 19 pages, costmo's first session
in a fresh scratch app found four faults in an hour (above, "Four
first-session faults"). So before a build reaches him, a new operator's
first session is walked in the real app on a real Claude Code: launch, Take
a desk, first message, a permission, a question, signed out and Sign in, both
handoffs, each a pass or a break with a screenshot (desktop-dev's
start-scratch.mjs). The one step only a person takes is the browser sign-in;
nothing else is put on his list as a proof. Reading the gate (0.15.0's
round, and 0.16.0's from its fourth bullet):
- **A page opened first in a check is a hidden tab once a second one
  opens, and Chrome throttles its timers** (0.17.0: check-relayed's
  task-397 rows red 3 in the gate and in 2 of 6 alone runs, "0 polls in
  10 s"; with the page brought to the front, 5 of 5). Print
  `document.visibilityState` at the failing step before reading product
  code. `p.front()` in drive.mjs; the section is in **verify-ui-change**.
  And run-release-pages steps over a CDP port something else holds (an
  Electron of another project sat on 9333, the `meeting` check's).
- **A page check can find its port taken by another session's rig**
  (run-release-pages numbers ports 8941 up; QA's rig held 8952, so
  check-floor-windows printed "refusing: PORT … is taken" and no verdict).
  Rerun that check alone on a free port.
- **`exit 3 · no verdict line` with "Chrome never answered on :<port>" in
  the check's log is a browser that did not start, not a red** (0.16.0, at
  load 18: drive.mjs waits 60 × 150 ms). No row ran. Rerun the check alone
  and quote both readings (check-backdrop: no verdict in the gate, 71/71
  alone).
- **The gate's `npm test` is one `&&` chain, so its first red skips every
  suite after it** (0.16.0, 7194e2f: a boardlog timing row at load 61 left
  ten suites unrun). A red that passes alone is not a full run yet. After
  the pages, run the skipped suites in the chain's order, each to its own
  log with load beside it, and report the gate's counts plus theirs:
  `for s in capture floor …; do npm run test:$s > rest-$s.log 2>&1; done`.
- **A release-page red in the round's own area is read before it is rerun**
  (0.16.0: check-buildings "the field stays, holding what was typed", red
  once and green 3 of 3 alone). Reading `renderBuildingsSection` found a
  real race: a poll from before the last change, landing while focus is on
  ✓, emptied the field. A row that drew the older state on purpose was red
  every time. "Passes alone" says only that the timing was rare.
- **A page check that stops at the same step twice is read against HEAD,
  side by side, before anything is called load** (0.16.3: two CDP stalls
  at End meeting, one of them a batch's control; HEAD served from a
  `git archive` copy passed beside the tree, and the tree had a real
  race). The recipe is in **verify-ui-change**, "A control at HEAD".
- **A red that reproduces alone under extreme load needs a control at the
  parent commit**, not a verdict: test:floor's silent-room row was red twice
  at load 545 on a tree that did not touch it, the parent was green at 285,
  and the tree was green alone at 49. **It was a leftover in the
  fixture, found 2026-11-30 by reading what the row got** (`["quinn-3",
  "quinn-7"]`, three times that day at loads of 60 to 140): `quinn-7`, a
  session made for a meeting, seated and in no room, which the sweep asks
  its host to close every 30 s for as long as the fixture's host never
  says it closed. The ask landed in whichever row's `closes()` the clock
  put it in. The fixture lets it go now. So a row that reads a list
  exactly, in a suite that leaves things on the floor, is read for what
  else could be in the list before it is called load.
- **A rig in Claude Code's defaults hides a fault that only an operator's
  own settings show** (0.15.1, 2026-11-23). 0.15.0 passed 3259 ✓, 19 of 19
  pages and a first-session walk, then flooded costmo's desks with
  prompts within the hour: every rig ran in `default` mode, where asking is
  normal, and his desks had run in `auto`. Two things made it invisible.
  The suites' stand-in Claude Code reported `permissionMode: 'default'`
  whatever it was started with (it now reports the flag's mode), and a
  scratch config has no `defaultMode`. So an upgrade walk starts from an
  operator's real shape: conversations left in auto, a settings file with
  and without `defaultMode` (desktop-dev's `rehearse-upgrade.mjs` fails if
  a desk is in `default` after an update). And "it did not ask" in a probe
  proves nothing on this machine, whose settings allow most tools: force
  a prompt with `--settings` (**measure-a-real-window**, 5).
- **A mutant can survive because a test env names the thing twice**: the
  seat hook rows passed with the binding-file read removed, because the seat
  env also carries ORCH_CHANNEL / ORCH_AGENT. A row with the file alone
  catches it.

**Load from other projects is expected, and nothing waits for it to
pass** (costmo, 2026-11-16: "work around high system load as needed … work
needs to continue on both fronts"). This machine also builds and tests a
mobile app, and PR #56's round ran at load averages of 100 to 350 from its
Xcode and Go builds. A wait-until-quiet loop was stopped by his word. Run
anyway, and make the run readable instead: mutants always beside an
unmutated control, a red rerun alone before it is called real, and fixture
rows kept apart from behaviour rows, so a slow machine reads as one. An
example is "the fixture held: Resume landed N ms after the End" in
check-meeting-box. Give the load beside the result. Do not widen a timeout
to make a load red go away: that is how a row stops seeing its fault, as
Info 5's 8 s wait did.

**He ruled it again on 2026-11-22, three times in one morning**, during
the 0.14.5 round's whole mutation runs at loads of 250 to 580. The last
one was after QA had set "GO when the load is under 30 for two minutes"
and the coordinator had passed that on without objecting: "this system
does more than just your work. You need to work around system resource
issues caused by other development projects that run at the same time."
So a proposal from any agent to wait for the load, ask for the machine,
or bring another project's load to him is refused on the spot, citing
this paragraph (QA's decisions/0016 is the same rule). Under that load,
whole suites went red once each on rows that were green alone. Read them
the rules' way:
- Rerun the row alone, with `uptime` beside it.
- A runner that cannot get past a red baseline restarts unchanged.
- After three red baselines, change the instrument (a mutant's own row
  as its control, `--quick`), never the timing.
- A mutant "caught" only by a timeout is listed apart from one caught by
  an assertion.
- Four such rows in the app's suite were each a test reading something
  before it was there or mid-write, and each fix waited on the thing
  itself, never on a longer timeout.

**Reading a red in `test:host`.** The window layer's host suite had a long
run of intermittent reds, each first written down as load. What still
holds from them:
- **A red that goes green on a rerun is not thereby load.** Four sightings
  of one were written down as load, each with a load average beside it,
  and it was a race (QA, PR #57 Info 10). **The host's log beside the reds
  is what names it**: the suite prints the host's log at its end, every
  line timed, and a gap in it is work held on the host's line; the line
  before the gap is where to look.
- **A move's session row on the new floor** ("the new floor holds no
  session row for the conversation it left") was a race between `bind()`
  and the watch loop, seven sightings, all under load, read on the seventh
  (2026-11-16). `test:host` sets `ORCH_HOST_BIND_GAP_MS=700`, a seam that
  holds the moment after `bind()`'s rescan open longer than a watch tick,
  so a race there is seen on every run, not only under load. Unset, the
  seam is no pause. When that assertion fails the suite prints the session
  row, the turns filed under the old id with their floor, and the host's
  log from the move on.
- **A row that restarts the host and then writes to the transcript waits
  for a turn to arrive first** (the primer turn): the desk joins the
  transcript where it stands at its first watch tick, and a marker written
  before that tick is behind the offset for good.
- **When a row proves something did not happen, read the whole log after
  later work has been observed, not after a sleep**: an absence has
  nothing to wait on (QA, PR #55 Info 11).
- **When a mutant survives once in several runs, the row is being answered
  by another path some of the time**: find the second path before adding a
  wait (QA, PR #57 Info 11). And count reds by what the suite printed:
  `run-mutants.mjs` once read `FAIL ❌ — 2 failure(s)`, the closing line of
  most suites, as a third red. `--logs` keeps each run's output, so a count
  can be checked against it, and `--control` runs an unmutated control
  beside the mutants (**mutate-in-a-copy**).
- **An A/B of a flaky row alternates which side goes first, and runs with
  nothing else of yours beside it** (2026-11-20: a reading of "0 of 4
  before, 3 of 4 after" was the second run of each pair starting under the
  first's load).
- **The heartbeat**: `last_seen` does not mark one (the host registers after
  every bind and rescan too), and it is checked when the work poll returns,
  up to 25 s late, not every 60 s on the dot.

Seen and not explained, written down so the next one is read with its log
kept rather than rerun: `test:host`'s issue #5 rows ("a failed poll still
re-registers before the next" and its neighbours, which share `runHost`,
ending the host after 8000 ms and wanting four requests in that time), red
in 5 of QA's runs across two commits (2026-11-16/17) and green in the next
six; and two `test:update` rows in the Finish the update flow, once at load
84–98 (2026-11-19), with 0 red alone straight after. `test:host`'s
"the fixture: the board reads the turn" was the third, and is explained
(2026-12-13, 0.19.2): the row before it sent its message while the desk was
changing over, the board refused it in words, and the row never read the
answer. A row that sends something a later row depends on asserts the answer.

**The activity feed is newest-first, and a kind prefix is wider than it
looks.** `/api/activity` returns rows newest first, so `.slice(before)`
on it hands you the *oldest* rows; and `admin.desk.*` matches
`desk.moved` and `desk.bound` as well as `desk.hide` / `desk.show`. A
first cut of the move test asserted both ways, costmo pushed the tree
while its suite ran, and QA measured a red at that SHA (0d18a9f). Name the
kinds you mean, and find the new rows by diffing a set of the rows that
were there before — by identity, not by position or count.

**The suites have a stand-in for the person, too.** `ORCH_FOLDER_DIALOG`
names a program the host runs in place of the operating system's folder
dialog — the host suite points it at a script whose answer is a file, so a
case says what "the person" does next (choose, cancel, take three seconds,
have the dialog die). It is to the dialog what `ORCH_HOST_CLAUDE` is to
Claude Code. That the *real* dialog takes the front cannot be seen by any
suite; it is measured on a desktop.

**Page logic is tested by lifting it out of the page.** `src/ui/app.js` is a
classic browser script with no exports, so `test/floor.mjs` slices a section
out between two section comments (`/* ---------- take a desk: what the
dialog reads ---------- */` and its closing twin) and imports it, the way
`test/markdown.mjs` lifts the renderer from `floor.js`. To make a page
decision testable, write it as a small pure function inside such a section
and leave the DOM code as its caller. If a slice fails, the section moved:
fix the markers, do not route around the test. What only a real page shows
— what is drawn, focused, in view — is `verify-ui-change`'s, and is reported
as measured there. There is still no browser tier in `npm test`.

**A helper in a git worktree is how an owed list runs beside a round**
(0.17.7: L2–L4 and two clock fixes, about an hour, beside the page work).
Brief it with the items, their file:line, the suites each reaches and the
rule that every row is proven red by a mutant, and give it ports of its own
(`FLOOR_TEST_PORT` and the like). Three things went wrong once each:
- **`cd` into its worktree moves your own session's directory.** Every
  later command then ran in the helper's tree. Read it with `git -C <wt>`
  or absolute paths, never `cd`.
- **Bring its work over with plain `git apply`** of `git -C <wt> diff`. Its
  base can be an older commit than yours. `git apply -3` wants the index
  and refused with "does not match index", where a plain apply was clean.
  Then run every suite the diff reaches on the merged tree: the helper's
  greens were on its own tree.
- **A worktree has no `node_modules`.** It resolves the parent's, so smoke's
  "this tree's node_modules is its lock's" row is red there and means
  nothing.

**Never break the working tree to watch a test fail.** Mutation checks run
in a copy outside the repo — the **mutate-in-a-copy** skill, whose tool
refuses to edit a git checkout. The working tree is the commit surface at
every moment: on 2026-10-01 a mutation run edited `host/index.js` in place
with a restore step, the commit landed mid-run, and `8788a6d` reached
`origin/develop` with a line deliberately removed.

**The host suite's stand-in starts a new conversation under an id the test
names** (`fresh-id.flag`, used once), so "a new conversation" is an id the
desk can be seen to follow. And **`argv.log` is one line per process
started**: count launches with `.split('\n').slice(0, -1)`, never
`.trim().split('\n')`, which reads "none at all" as one launch and passes a
case that should be red.

**A chain put in the background with `( … ) &` reports done at once.** The
agent's shell says "completed" for the command it ran, which was only the
launch, so the notification arrives with nothing to read and the suites
are still running (2026-11-16, three suites launched that way). Give the
harness the chain itself as the background command, or wait on the
process: `while kill -0 <pid> 2>/dev/null; do sleep 3; done`. And a suite
run beside your own floor suite or mutant lanes is run under load of your
making: the host suite read seven reds that way and 327 ✓ alone.

**`test:seats` is the host suite for several desks in one folder** (0.12.9;
rewritten for the process layer 2026-11-22). Its stand-in is what Claude
Code is when several run in a folder: each process writes its own session
file and transcript, connects as the desk its `--mcp-config` file names (or
else the folder's), and answers every message "I AM <channel>/<agent> on
<conversation>", which is what lets a row say *which desk* a process is.
`--resume` of a conversation with nothing in it ends the process on its
first line, as Claude Code does. Port 8902. It has no plugin, so what a
real Claude Code's hooks do at a close is not in it (see "One agent,
several sessions": the fault it missed). And **a row that says something
"stays" proves nothing while the thing is too young to be looked at**: the
sweep leaves any session alone for its first 30 s, so such a row ages it
first.

Three more from PR #57's round (2026-11-16), each a way a row read
something other than what it named:
- **A name the fixture uses twice carries the first use's holds.** The
  floor suite makes `quinn-3` for one room, ends the room, and makes
  `quinn-3` again. A room that ended inside 15 s still holds every session
  it lists, so the silent-room rows read "not closed" for the wrong reason
  and then "not closed" where they wanted a close. The rows age the ended
  rooms first, and say so. Before trusting a "stays" on a reused name,
  check what else on the floor still lists it.
- **A broadcast from a desk in a live room is contained, in a test too.**
  The mail rows first sent their "before" and "after" broadcasts from
  `rae`, which an earlier row had left in a live room, so nobody outside
  it heard them. They are sent by a desk in no room.
- **The floor suite restarts its board once**, on the same database, for
  the one thing only a restart shows (what a host said about seats). It
  is in the last section that talks to the server, because everything the
  board keeps in memory is gone after it. `startServer()` is the function;
  a new row that needs a restart goes beside that one, not earlier.

The seats stand-in can be mid-turn on purpose: a message containing `look
busy` is taken and left without a `result`, and `look idle` ends that turn.
The floor suite runs its board with `ORCH_TWIN_UNHEARD_MS=3000`, so the
silent-room rows wait seconds and not a minute and a half.

`test:plugin` covers the floor hook, which is the one part built to fail in
silence — `hooks.json` runs it detached with every stream sent to `/dev/null`, so
a fault there shows up as prompts quietly never reaching the floor while the
conversation keeps relaying. Most of its assertions are about what is *not* sent.
It drives `hooks.json`'s own shell line under real `sh` too, and asserts all
twelve events carry the identical command — editing one and not the rest is the
drift it guards against.
Its fixture lives in `tmpdir()`, not `data/`: the hook walks six levels up
looking for `.mcp.json`, and a fixture inside the repo reaches this repo's own —
so the "outside a repo" cases resolve against the real board and post to the
operator's live floor.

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

  Which suites a change reaches, read from the paths each `test/*.mjs`
  names (QA's map, with two additions from that reading):

  | Changed | Run |
  |---|---|
  | `src/ui/*` | `test:floor`, and the page checks for the area (**verify-ui-change**); `test:markdown` also reads `floor.js` (the renderer), `test:update` reads `app.js`; a desk's glass or sign **check-waiting**, a failed poll **check-freeze**, the head's buttons or the Needs you and Meetings windows **check-listwin**, and those windows empty **check-empty-lists** |
  | waiting (`readRecord`'s background/tool records, `waitingNow`, `cleanWaiting`, `desk.waiting`) or the sessions notice (`sessionNoticePlan`, `noticeSessions`, `otherSessions`) | `test:agent`, `test:floor`, `test:host`, `test:seats`; on a real Claude Code `sessions-probe.sh` (**measure-a-real-window**) |
  | a desk's turn state (`state` / `turn_state` events, `keep_state` in `upsertHostedDesk`, `hostSkew`, the crash loop, `isWorking`, a hook's `late`) | `test:floor`, `test:host`, `test:service`; on a real Claude Code `state-probe.sh` (**measure-a-real-window**) |
  | server `src/*.js` | `smoke`, `test:admin`, `test:auth`, `test:boardlog`, `test:floor` |
  | `host/index.js`, `dialog.js`, `history.js`, `log.js` | `test:host`, and `test:seats` for `index.js`; `test:floor` and `test:update` also read `index.js` |
  | `host/dialog-win.ps1` | `test:host` (the command rows); what it does on a screen only by hand on Windows, from a hidden scheduled task, with somebody watching (the header of `host/dialog.js`) |
  | `host/front-win.ps1`, `host/install.ps1` | no suite: by hand on Windows through pc-developer (**measure-the-desktop**, Windows) |
  | `host/supervise.mjs` | `test:host` ("the supervisor Windows runs the host under") |
  | `host/agent.js` | `test:agent`, and `test:host` and `test:seats`, whose host runs it; a change to how a `user` record or `command_lifecycle` is read, `bulk-session-probe.sh` (**measure-a-real-window**) |
  | `host/desk.js` | `test:host`, `test:seats`, and `test:floor` (`commandPlan`); a change to `watch`'s follow, `idleOwn` or `report`, `step-aside-probe.sh` (**measure-a-real-window**) |
  | `host/claude.js` | `test:claude`, `test:host`, `test:seats`; its Linux handoffs on a real desktop, `handoff-walk.sh` (**linux-vms**) |
  | `host/seats.js`, `host/identity.js` | `test:seats`, `test:host` |
  | `host/mcp.js` (binding entries, `allowBoardTools`, `writeJson`) | `test:host`, `test:seats`; a change to a JSON write keeps the mode rows (664, not 600: the umask hides a dropped chmod at 600) and the symlink row green, `mutants-0-18-5-qa.suite.json` |
  | a desk inside a repository made above it (`localFiledElsewhere`, `localScopeKey`'s ceiling, `M.editLocalEntry`, `keepsOwnLocal`, the `in-repo:` binding file in `seatConfig`) | `test:host` (its later-repository rows), `test:seats`, `mutants-0-18-5-inrepo.suite.json`; on a real Claude Code the desktop repo's `walk-git-root.mjs`; a phone's view `board.sh reset --in-repo` (**mobile-scratch-board**) |
  | the MCP session sweep (`sweepIdleSessions`, `relayKept`) | `test:service` ("an idle relayed session is kept while its Claude Code runs"), run three times: local, `TZ=Europe/Berlin` and `TZ=UTC` (a stored SQLite time read without `iso()` is green in PST); a guest desk idle past 15 min, the desktop repo's **service-walks** |
  | `host/auth.js` | `test:host` |
  | `host/exec.js` | `test:claude`, `test:host`, `test:update`, `test:seats` |
  | `host/version.js` | `test:host` (its unit rows and the version line on a desk) |
  | `host/canary.js` | `test:host` (`probeNode` only); the checks themselves only on a real Claude Code, `protocol-probe.mjs` (**measure-a-real-window**) |
  | `src/updates.js`, `host/update.js` | `test:update` |
  | a meeting's lead (`meetingLead`, `leadReroute`, `leadNoticePlan`, `passLeadMail`, `/api/floor/meeting/lead`, the page's lead select, flag and Meetings row) | `test:floor`, `test:service`, **check-meeting-lead**, and mobile-scratch-board's `check.sh`; the plate flag also **check-plate-fit**; the Lead's words (`LEAD_BRIEF`, `LEAD_WAIT`) also desktop-dev's Lead walk on real desks, before and after ("The 0.18.3 round") |
  | several desks at once (`bulkDesks`, `/api/floor/desks/new`, `/api/floor/desks/model`, the page's `sessionPlan`, `modelPick*`, the selection toolbar's rows), or a desk's thought bubble (`last_message`, `heard`) | `test:floor`, `test:service`, **check-bulk-session**, **check-select**, and mobile-scratch-board's `check.sh`; on a real Claude Code `bulk-session-probe.sh` (**measure-a-real-window**) |
  | auto-nudge (`autopilot*`, `desk_autopilot`, `/api/floor/autopilot`, the page's auto-nudge sections) | `test:autopilot`, `test:floor`, `test:service`, **check-autopilot.mjs**, and mobile-scratch-board's `check.sh`; the meeting bar's row also **check-plate-fit** and **check-meeting**; the rule on a real Claude Code, `autopilot-probe.sh` (**measure-a-real-window**) |
| `src/uploads.js` | `test:floor`, and `test:host`, whose board runs it |
  | `host/uploads.js` | `test:host`, and `test:floor`, which reads its header |
  | what changed (`src/changes.js`, `src/ui/changes.js`, `src/unread.js`, `src/feed.js`, `viewKey`), or a field added to `/api/floor` or `/api/state` | `test:traffic`, `test:service`, **check-changes**, `SINCE=1` on mobile-scratch-board's `check.sh`; the bytes, `load-before-after.sh`, and the files a window saves, `saved-files.sh` (**measure-live-data**) |
  | a meeting reopened by the board (`resumePlan`, `settleResumes`, `meetingGap`, the host's `exact` reopen) | `test:floor`, `test:service`, `test:host`, mobile-scratch-board's `check.sh`; on a real Claude Code `meeting-resume-probe.sh` (**measure-a-real-window**) |
  | `host/install.sh`, `host/node.sh`, `host/run.sh` | `test:host` (its install rows, on stand-ins) |
  | what a guest is shown or let into (`guestFloors`, `guestReach`, a list added to `/api/floor`, `/api/state` or `/api/activity`) | `test:service`, `test:floor`, **check-guest**, **check-changes**; mutants `mutants-0-19-2-qa.suite.json` |
  | `src/relay.js`, `src/files.js`, buildings in `src/db.js` / `src/web.js` | `test:service`, and **check-relayed.mjs** / **check-buildings.mjs** / **check-guest.mjs** for the page; what a guest does to an owner's real desk (nudge, refusals, presence, revoke, waking a stopped one), `guest-probe.sh` and `guest-wake-probe.sh` (**measure-a-real-window**) |
  | push (`pushSummary`, `/api/push/*`, Walk away's `push.walk_away`) or the header's phones popout (`headerPhones`, `PHONE_ACTIVE_MS`) | `test:floor`, `test:service`, **check-buildings.mjs**; the summary on a real desk `push-probe.sh`, and a real push to a device item 14 of **measure-a-real-window** |
  | a route, field or code contract `board.mobile` or `board.mobile.meetings` lists (`/api/floor`'s desk and meeting shapes, turns, stream, chat, permission, answer, interrupt, open, folders, browse, desk, take, leave, and the meeting routes; in `src/floor.js`, `src/web.js`, `src/relay.js` or `host/`) | the suites above for the file, and **mobile-scratch-board**'s `check.sh` (a shipped phone cannot be told to upgrade) |
  | `registerTools`, `makeStore`, `openDb` or `createFiles` (name or arguments), a tool added or removed, the MCP SDK's `server/mcp.js` or `server/stdio.js` | the suites for the file, and `check-glama.sh tree` (**glama-listing**): Glama's listing runs these by name over stdio, and a broken build drops it from Glama's search with every suite green |
  | what the service stores or a notification says, a phone library, or who handles people's data (in any of the repos) | `check.py` (**check-privacy-page**): appideas.com/privacy-policy/ promises it in public, and no suite sees that |
  | `scripts/set-version.mjs`, `scripts/check-lock.mjs` | `smoke` |
  | `Dockerfile`, `package.json`'s dependencies, `package-lock.json` | no suite: a real `docker build` in a scratch tag, `npm ls` inside it against the lock, and `node -v` against the gate's |
  | `scripts/release-gate.sh`, `scripts/coverage/` | themselves: a seeded red in a copy for the gate; for coverage, `report.mjs` over a known set of snapshots |
  | `plugin/` | `test:plugin`, and `test:seats`, which runs the hook |
  | a version bump | `smoke` |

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
  (measured 2026-11-24).
- **A task's closing note is read from the activity feed, not from
  `list_tasks`.** `status: "done"` on this channel runs past the tool's
  output limit, and an open list no longer has the task. So:
  `curl -s "<board>/api/activity?limit=40&channel=<channel>"`, rows of kind
  `task.done`, whose detail is the note (how desktop-dev's walk results
  were read on 2026-11-30). And **a task that reads unclaimed while its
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
- **Between tasks, the owed list is the work.** costmo, 2026-11-30:
  "Everyone keeping as busy and as far forward as you can be?" An agent
  that has closed its tasks and only answers nudges is idle. What is owed
  in its own lane is written down (a "not measured" in a contract, a
  review's leftovers, an unexplained red), and it is picked up unasked,
  said in one line, and taken to the same proof as asked-for work. That
  hour produced the cause of a red that had been "unexplained" three
  times, the 0.16.3 hold fix, and two wording faults a new page check
  found.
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
