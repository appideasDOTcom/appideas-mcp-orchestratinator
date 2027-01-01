# The host: launchd, its log, its loops, and under the desktop app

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
so read them while the burst is happening. (A watcher that saved them,
capture-a-burst, was retired on 2026-12-31: `docs/retired/capture-a-burst/`.) The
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
that failed. An `Out of memory: Killed process` line in Docker Desktop's
`vm/init.log` is that reading.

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

**Under the app the app's key wins over a desk's binding:
`ORCH_TOKEN_WINS=1` beside `ORCH_AUTH_TOKEN`** (0.19.11, costmo through QA,
2026-12-22: "Core cure now"). It reverses, for a host started that way and
no other, the 2026-09-09 rule in `main()` that a desk's own binding wins.
The fault it cures was measured on the Pi and then on a Mac: the app's
board ran on another key than the one its desks were bound with (a Linux
start whose keyring did not answer, a restored or migrated profile), the
host took up its desk's key at every later start, and the board refused
the host with 401 about once a second, "0/1 here" on the floor and nothing
on a screen that put it right. The app knows its board's key, and a desk's
binding there is a copy of it, so the copy follows (`TOKEN_WINS`,
`followBoardKey` in `host/index.js`):
- The host's key is `ORCH_AUTH_TOKEN` and no desk's is taken up. A desk
  whose local-scope entry names THIS board and carries another key is
  rewritten through `editLocalEntry`, at every start before any Claude
  Code is started and at every later look. Keys that agree mean no write
  at all.
- **"This board" is the entry's address as written against the host's
  own, by origin (scheme, host, port), read again just before the write,
  and nothing else.** `main()` hands it every desk found under the roots,
  so that one comparison is all that stands between a folder bound to
  another board and a write. So the variable is never set for a board
  addressed by a path, and a port must never come to mean a second board:
  the app retires a loopback port two joined boards remember (the
  desktop's record, `retired:<port>`). `localhost` against `127.0.0.1` is
  another board: left alone, not cured.
- Left as written on purpose: a repository's own `.mcp.json` (said once
  in the host log; that desk stays refused), a key written as a `${VAR}`
  (the desk is given the variable set to the host's key, above), a seat's
  file (written with the host's key at every look).
- Any other value, or no `ORCH_AUTH_TOKEN`, is a host as it always was.
  The variable is deleted from the host's environment once read, because
  `cliEnv` hands `claude mcp` every `ORCH_` variable the host has.
- It says four things, all in the host log: the start line `shared
  secret: from ORCH_AUTH_TOKEN, this board's own (ORCH_TOKEN_WINS)`, a
  line per desk rewritten, the `.mcp.json` line, and a failed write once
  per folder.
- The app sets it for its own host and for a guest's host on a joined
  board's loopback (QA first ruled the guest's host out on a read; the Pi
  measured the same fault there and the ruling changed).
- Measured: test:host's rows under "where the shared secret comes from"
  and seven mutants ("board key: …" in `mutants-0-19-11-core.suite.json`);
  QA's reader on real hosts, 26 spellings of an address; two hosts started
  in one tick on Windows, where a write lost to the other's
  read-then-rename was put right by the same host's next look; the Pi and
  a Mac with the real app.

Two loops run side by side in [`host/index.js`](../../host/index.js): `watchLoop()`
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
[`host/dialog.js`](../../host/dialog.js), with a backend per platform: macOS,
Windows since issue #28 (`host/dialog-win.ps1`), and zenity on Linux for a
host run from source since issue #4, only where it is on PATH and there is a
display. Its header is the record:
four ways of opening a dialog from a LaunchAgent were watched, three are
*drawn and never focused* (or outlive their process), and a cross-platform
npm library was tried and is one of the three. On Windows, from the hidden
Task Scheduler process, the dialog alone opened behind the window in front,
an always-on-top owner made it drawn but not focused, and that owner brought
to the front first (an ALT tap and AttachThreadInput) made it the foreground
window (pc-developer, 2026-11-20, costmo watching). On Linux zenity was
the active window from a background shell on labwc (a Pi, 2026-12-21) and on
Plasma 6, where it shows KDE's own dialog through the portal, a real press
returning the path and a locked screen leaving it in front once unlocked
(Kubuntu 26.04, 2026-12-22), and on GNOME, where it shows Nautilus through
the portal, in front with the keys in it but drawn only after about 3.7 s
(Fedora 45, 2026-12-22); stock Kubuntu and Fedora have no zenity, and get
the page's list. So: do not swap it for a
library, and do not add a backend from first principles (kdialog, yad and
the desktop portal on Linux included) — a backend
goes in after it has been watched taking focus from the host's own service,
which is what the **measure-the-desktop** skill is for. A host with no backend says so on
registration (`dialog`) and the page draws its own list for it; that list is
the fallback, not leftover code.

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
  stderr; it is guarded with `isMainThread`. Not yet measured (OR-187): a Worker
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
