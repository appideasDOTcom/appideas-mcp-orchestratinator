# How a desk runs Claude Code: the process, its protocol, messages and commands

## How a desk runs Claude Code

[`host/agent.js`](../../host/agent.js) is the protocol and the process,
[`host/desk.js`](../../host/desk.js) is one desk, and `handle()` in
[`host/index.js`](../../host/index.js) is the floor's side. What each piece rests
on was measured on 2.1.330 before it was built
([`docs/stream-json-spike.md`](../../docs/stream-json-spike.md), both spikes).

- **The command line** is `agentArgs()`: `claude -p --input-format
  stream-json --output-format stream-json --verbose --permission-prompt-tool
  stdio --replay-user-messages`, with `--resume <id>` for a conversation and
  `--mcp-config <file>` for a seat. It is started through the person's
  shell, `<shell> -c 'exec "$0" "$@"' claude …` (`shellFor()` in
  [`host/claude.js`](../../host/claude.js)), because that shell's startup files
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
  "don't ask again" rules as `permission_suggestions`). What its words may
  leave out (`askSummary`) is ruled in `add-ons.md`, "A permission's words
  are never cut in silence". The host says it to
  the board as an `ask` event with the rows of `permissionRows()`: Yes,
  "Yes, and don't ask again for <rule>" (only when Claude Code offered
  one), and No. The answer comes back as data (`permission` work: a row's
  number, or allow, deny, cancel). Allow returns the input unchanged, the
  second row also returns the suggested rules, No is a deny carrying the
  operator's reason, and Cancel is a deny followed by an `interrupt`. An
  AskUserQuestion is the same request: the board builds the form from its
  questions (`formFromInput`) and sends the answers back as `{ question:
  answer }` (`answersForTool` in [`src/floor.js`](../../src/floor.js)), which the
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
  **Since 0.19.7 the next run lets a leftover finish instead** (item 6;
  costmo, "Let it finish"). Ended at once, it was the loss desktop-dev
  measured on 0.19.6: a host killed during a long turn (an update's quit, a
  crash) left the turn's answer never written and a message queued behind
  it "queued" for good, and a later message went in before it. Measured on
  a real 2.1.348 with its parent killed: it finishes the turn and every
  message it had queued (a mid-turn one is absorbed into that turn, as
  ever), writes them, and leaves; a permission it asks for fails at once
  ("stream error") and the turn goes on without the tool, so it never
  waits for ever. So `leftoverDesks` finds it (on Windows by the roster,
  which has the pid in that folder, since there is no `ps`), and
  `Host.adoptLeftover` takes it up as the desk's own: `proc:<pid>`, held by
  the floor, working until it has gone; its work waits aside (`take()`),
  each message said `queued`, and goes in once it has gone; its stop sign
  ends it; one past `ORCH_LEFTOVER_MS` (30 min) is ended; one no desk here
  takes up is ended as before. **And the file keeps how far each
  conversation reached the board** (`read`, `offset`; `noteRead`, written
  once the events read are delivered), and the next run follows from there
  (`follow(id, <offset>)`, not `replay`): until then it joined at the end,
  and a reply written while no host ran (a first message to a stopped desk,
  the host killed as its Claude Code started) never reached the floor, with
  nothing said. Its subagents' files go on from their own places (`subs`,
  by file name, OR-223); one the record does not name is read from its first
  word, and with no `subs` (a record from before) they join at their end. The real
  measurement is `host-kill-probe.sh` (**measure-a-real-window**).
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
  (measured on 2.1.331: settings auto and no flag, init auto). **Several
  hosts on one machine probe one at a time** (`takeProbeLock` in
  `host/canary.js`, 0.19.11): started together, each probe saw the shared
  `~/.claude/settings.json` change under it and read 1 of 32 as different
  (the review mini, 2026-12-21, 2.1.349). The suites set
  `ORCH_CANARY=off` for every host they start, and `ORCH_TMUX` to a tmux
  that does not exist (a mutant of the legacy sweep once ended the
  operator's own agents' windows through the real one).
- **On Windows**, an npm install's `claude.cmd` is run through `cmd.exe /d
  /s /c` with each argument quoted (`spawnPlan`, `winQuote` in
  `host/agent.js`; task 348 F7), and a desk is stopped with `taskkill /T
  /F` so its tool's tree goes with it (`Agent.kill`, F5). One process
  escapes: one Git Bash's `exec` has already detached from Claude Code's
  tree (pc-developer, measured). A Job object per desk was built in 0.19.9
  and ruled back: on real Claude Code no job setting ends it on a Leave or
  a quit alone (the readings are in `host/deskjob.js`'s header).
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

## One desk's read never holds the others (0.20.5)

One loop in the host relays every desk (`watchLoop`, `lookAround`). On
2026-12-28 a read in it never came back on costmo's Mac, on 0.20.3. What it
looks like: **what he types reaches the desks (their transcripts have it), the
receipts stand at "queued", no desk of that computer shows an answer, a desk
on another computer still does, and `host.log` says nothing.** The board's
`turns` table settles it: no row from that host's desks, then all of them at
once after a restart. Three lanes read it that way within minutes.

**What held it is not known**; the process was gone. What fits is Node's four
file workers all held, as on 2026-12-16 on the same Mac (`attachments.md`, "A
file that will not come"): the child programs have a limit (`bounded`), the
posts to the board went on, and what was left in a round was asynchronous
file reads, each of which waits for one of those four. If it is seen again,
take `sample <pid of the host> 3` before anybody quits the app, and look for
"file workers have not answered" in `host.log` for the time it began.

The rules since:
- **What a desk wrote is read without the file workers** (`openFile` in
  `host/claude.js`). No `node:fs/promises` and no stream in a file the round
  uses. Patch 5 of the round only put a limit on the read and began it again,
  and with all four held the floor stayed blank: the second read waits for the
  same workers. Suites and a packaged walk were green on it, because both held
  one worker. **Hold all four when the question is whether a held worker
  matters.**
- A round waits `LOOK_WAIT_MS` for one desk's read and goes on; the read is
  left to finish. Past `LOOK_STUCK_MS` it is dropped and begun again, and the
  log names the desk and what was being read (`Host.lookAt`). With the files
  read at once this is for whatever else a read may come to wait on.
- A dropped read that comes back changes nothing. So `Desk.watch` moves the
  places read to and files the turns in one go, with nothing awaited between,
  and looks at `look.dropped` after each wait. A new `await` there needs both.
- **Node cannot exit while a file worker is held**: `process.exit` and
  `process.reallyExit` both stay for good (measured, 24.22.2), and the app
  gives its host 30 s before it ends it (32.4 s for costmo's quit). A host
  whose workers do not answer at the stop ends itself with SIGKILL, last thing
  (`Host.workersAnswer`, which also asks at each heartbeat and logs it once).
- A roster that cannot be read is said once, and the last one is used.
- **Not cured: a host whose board is given by name** (`http://localhost:…`, a
  Docker install's). Node looks a name up with a file worker for each new
  connection. The app gives its host `127.0.0.1`.

To hold a read for a test: `ORCH_HOST_READ_GAP_MS` with
`ORCH_HOST_READ_GAP_FOR`, a file naming the desk. To hold the workers: four
opens of a named pipe with no writer (`hold-workers.mjs` in `test/host.mjs`,
loaded by `--import`; on Windows four long pbkdf2).
