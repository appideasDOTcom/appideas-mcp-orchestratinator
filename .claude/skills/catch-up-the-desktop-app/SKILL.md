---
name: catch-up-the-desktop-app
description: Bring the desktop app (orchestratinator-desktop, its own repo and agent) up to this repo's develop and prove it — what the app consumes, how a change reaches it, a scratch Docker board to test its connect against, the plugin commands on today's Claude Code, and the reads that say which commit the running app really has (installed-app-check.sh for the app he runs, after "I updated and reloaded"). Use when costmo asks whether the app has the main app's changes, when the app's agent asks for something from this repo, and before telling anyone "the app is on <commit>".
---

# The app follows its pin, a pushed tag or commit on develop, and nothing else

The desktop app is another repo with another agent
(`orchestratinator-desktop-dev`). It installs this repo from GitHub's
`develop`, at whatever its package.json pins (a release tag, or a commit
during a round: step 5 below), and runs `host/index.js` and `src/server.js`
out of that copy. So
"the app has it" is four separate facts, and each was wrong at least once:

| The claim | What settles it |
|---|---|
| it is in this tree | nothing: costmo commits and pushes, and until then the app cannot have it. Say "in the tree, not pushed" |
| it is on develop | `git fetch && git log -1 origin/develop`; name that commit to the app's agent |
| the app installed it | `app-pin-check.sh` — the lockfile is what npm was asked for; the files are what is there |
| the running app has it | the app was **restarted** after `npm run orchestratinator:update` (its `dist/` and its host start then), and `app-pin-check.sh` shows its board and host |

**The division of work** (2026-11-19, costmo's round: catch the app up, first
use without Docker, connect to local Docker). This repo's agent owns what
crosses the seam and proves it here; the app's agent owns the app. What the
app may rely on is the contract `orchestratinator.consumed` on the
`orchestratinator-desktop` channel; what it runs and places on a machine is
`orchestratinator.app_setup` beside it; what each page window reports for
the app's tab strip, tray bell and Dock (`window.orchAttention`) is
`orchestratinator.attention` (2026-11-19). A new thing the app depends on is
a bump of one of those, or a key of its own for a new topic, not a message.

**A feature that is drawn by the app but known by the page** (the tabs'
pulse, the bell, the Dock badge, a tray list of windows): the page reports
and acts, the app draws. Board pages have no preload, on purpose, so the
page cannot send anything to the app: it exposes a function on `window`
that main calls with `executeJavaScript`, with a `next(version)` that
returns a promise so main can long-poll without a timer. Settled with the
app's agent in the room in two messages (3580–3583) because the split was
posted before anything was built.

**His rule over all of it: nothing that works in the Docker+launchd app may
break.** Every change made for the app is off unless the app turns it on, or
is the same for launchd as it was. Close each with what it changes for the
board, the launchd host and the plugin as they run today, measured. CLAUDE.md,
"The host under the desktop app", has each one and why.

## Where the boards are, which is not what the older notes say

Three instances run on costmo's machine, and since 2026-11-08 **the board
this folder's window is bound to is the app's**:

| | Address | What it is |
|---|---|---|
| the app's own board | `http://127.0.0.1:6724` | where `coordinator` and `orchestratinator-desktop-dev` are bound (local scope in `~/.claude.json`); its host is `<hostname> (app)`. `whoami`, the meeting room and every poll are here |
| the Docker board | `http://localhost:8787` | the live clone's (`orchestratinator-live`, on main; still 0.12.12 at 5caf3b5 on 2026-11-22, though main is v0.14.5 since that day, until it is pulled and deployed). No launchd host since the 2026-11-20 clear. Never built, restarted or tested against from here |
| a scratch board | `127.0.0.1:89xx` | yours, for a test, from `scratch-docker-board.sh` |

Read the binding before believing any of that on another day:

```bash
python3 -c "import json,os;d=json.load(open(os.path.expanduser('~/.claude.json')));[print(p.split('/')[-1],s.get('url')) for p,v in d['projects'].items() for s in (v.get('mcpServers') or {}).values() if 'orchestratinator' in p]"
```

**Restarting the app drops every agent's MCP session on its board**
(`ECONNREFUSED`, the tools vanish, and no call brings them back). costmo
reconnects each window with `/mcp`. Until then read the board with curl and
say so. It is the Docker Desktop restart's rule from CLAUDE.md, for a board
that restarts far more often.

## The tools

All read-only or throwaway. Node 24 first on PATH for anything that loads
better-sqlite3 (`. scripts/node-floor.sh`).

- **`contract-other.mjs get|edit <channel> <key> …`**: the desktop app's
  contracts that coordinator keeps (`orchestratinator.consumed`,
  `.attention`, `.window_moves`, `.app_setup`) live on the
  orchestratinator-desktop channel, where `scripts/contract.mjs` cannot
  reach. `get` prints or writes the value; `edit <channel> <key> <version>
  <edit.mjs>` runs a default-exported `(value) => value` over it and sets
  it, refusing if the version moved since you read it. consumed is ~30 KB:
  never retype it through set_contract. When desktop-dev hands you text for
  it, put that text in an edit.mjs (v18, 0.17.7: `dashboard.floor.keys`,
  `dashboard.list_windows`).

- **`app-pin-check.sh [<commit>] [<app repo>]`** — every file under `host/`,
  `src/`, `plugin/` in the app's installed copy against the commit (default
  `origin/develop`), the commit its lockfile resolves, its board's
  `/health` and its host's row. Exit 1 names each file that differs. Run it
  after the app's agent says it has taken a commit, and again after costmo
  restarts the app. **It reads the desktop repo's `node_modules`, not the
  app he runs**: on 2026-12-02 it said "34 of 47 differ" (that copy was
  58a648f, a month old) while the installed app was exactly v0.17.3. It
  answers "what will the next build pack".
- **`after-update-guest.sh [<version>]`**: the after-update read QA asks of a
  Mac that is a guest on another board (the Mac mini, 0.19.12). It reads what
  `installed-app-check.sh` does not: the app's signature, each guest host
  since its newest start (its build, its desks, the conversation each was
  resumed on, a leftover desk ended, failed requests) and the desk-pids
  files. Needs neither a ref nor the desktop repo. The app's screens are
  desktop-mac-mini's read. The Pi's is in **measure-a-real-window**'s
  `linux-outside.md`, Windows' in **measure-the-desktop**.
- **`installed-app-check.sh [<ref>] [<app>]`** — the question costmo asks
  after "I updated and reloaded the app". It reads the installed
  `/Applications/Orchestratinator.app`:
  - its version;
  - every `host/`, `src/` and `plugin/` file packed in `app.asar` against
    `<ref>` (default the newest `v*` tag), by sha256;
  - the page files the running board on 6724 serves;
  - `/health`;
  - when the app, its board and host and each desk's Claude Code started,
    against when `app.asar` was written. A desk older than the install is
    one the old host left.

  Exit 0 and "OK" only when all of it is the ref and newer than the
  install. Needs the desktop repo's `@electron/asar` to unpack. First run,
  2026-12-02: 46 of 46 the same, 5 page files the same, 6 desks started
  17:44:51–55 under the host started 17:43:58.
- **A scratch board with a host of the tree on it, for the browser and for
  `floor-e2e.mjs`**: the whole recipe (the board, its key from `docker
  inspect`, a dev host with its own `ORCH_HOST_ID`, roots and config) is in
  **measure-a-real-window**, "Since 0.15.0", item 2. The app has its own
  scratch instance for a new build (`npm run scratch` in the app's repo,
  with `--claude-config-dir` so its Claude Code's sign-in is apart from the
  operator's: `orchestratinator.app_setup`, `host.claude_config_dir`).
- **`scratch-docker-board.sh up [<port>] | status | down`** — this tree's
  image under its own tag, container name, loopback port and volume, auth
  enforced with a key made for it. It is the "local Docker" the app's
  connect is tested against. It refuses 8787 and 6724. `up` prints how the
  app reads the key with nothing typed (`docker inspect`). Post the address
  in the room, and take it `down` when the app's agent says it is done.
  Never `docker compose up` in this folder: compose's container name and
  port are the live board's.
- **`plugin-install-probe.sh [<marketplace name>]`** — the commands the app
  installs the plugin with (`claude plugin marketplace add <dir>`, `claude
  plugin install orchestratinator-floor@orchestratinator-app`), run twice in
  a throwaway config dir with stdin closed, then `list --json`. Held on
  2.1.328. Run it when `claude --version` moves, before the contract's
  words are trusted again.
- **`electron-focus-probe.cjs`**: what Electron does with a page's
  `focus()` and `moveTo()` on a window it opened, run with the app's own
  Electron, alone and with the app's handler (`FIX=1`). It is the
  measurement behind contract `orchestratinator.window_moves`: on 45.2.3
  `focus()` does nothing at all, and the move is the only signal main gets.
  Run it when the app's Electron version moves. Its header says what to
  read.
- **`../diagnose-handoff/desk-step.sh <folder>`** — what another agent's
  window is doing and what its step is held on. The app's agent launches
  the app from tests; one that never quits holds the step's pipe open and
  the agent sits there with its output unread.

## What a round looks like

1. **Read what the app is on**: `app-pin-check.sh`, the app repo's
   `docs/plan/README.md`, and `get_contract` for both keys.
2. **Write the delta as work, not as a list**: `git diff --stat <its
   commit> origin/develop -- host src plugin`, then read for what behaves
   differently *under the app*. The two that mattered were not features.
   The host spawned `process.execPath`, which under Electron's utility
   process is the app's helper and cannot run a script; and the plugin's
   hook ran `node`, which a Mac with only Claude Code installed does not
   have. Grep for both shapes first: `spawn(process.execPath`, and any
   command line that names a program the app does not carry.
3. **Post the split in the room and poll before building.** The app's
   agent states what the app gives its host (ids, config path, tmux
   session, environment); do not assume it.
4. **Build the additive change with its row and its mutant**, run the
   suites the diff reaches, and say "in the tree, not pushed".
5. **When costmo has pushed, name the commit, and have the app pinned to
   it before telling him anything is ready to try.** The app's package.json
   names a release tag (`#v<x.y.z>`), and **costmo tags only after he has
   tested in his running app** (`npm start` in the app repo). So between
   his commit and his tag, nothing he runs has the round unless the app is
   pinned to the commit itself (`#<sha>` or `#develop`; the contract's
   `pin.how` allows it). 0.14.4 (2026-11-20) was reported "ready once you
   commit and tag"; he tested on v0.14.3's code, three of six items
   looked untouched, and he read the round as 1 of 6 working ("Are you
   telling me that we have to tag the repo before we're done testing …
   Snake eating its own tail much?"). So: the app's agent pins the sha,
   bumps the app's own version, and reinstalls; `app-pin-check.sh <sha>`
   reads **0 files differing**; only then is he told, with the steps:
   quit, `npm run orchestratinator:update`, `npm start`, and the header
   reads the new version before he tries anything.
6. **Verify the restarted app from outside**: `app-pin-check.sh <sha>`
   (its last lines are the app's board version and host row), and one real
   use of whatever changed (a History search through
   `POST /api/floor/history/search` on the app's board is a read and moves
   nothing).
7. **The tag is his, after his test**, and after `npm run release-gate`
   at that commit when he calls a release (his rule of 2026-11-19; a QA
   session runs it). Then the app's agent moves the pin from the sha to
   `#v<x.y.z>`, reads `app-pin-check.sh` against the tag's commit, and
   packages. Move the contract's `pin.what_is_where` when the build is
   made. **Since 0.14.5 (2026-11-22) the tag is on `main`**: the release
   PR merges develop into main, the tag goes there, and the desktop
   app's own `main` takes the pin move. The whole order, with QA's check
   between each step, is "Since 2026-11-22" in CLAUDE.md. The pin move
   also rewrites the `#v<x.y.z>` that two of the app's kept mutations
   quote (`scripts/mutations.mjs`), so `mutate.mjs --check` and `--quick`
   on those two go with it.

## A feature both sides build (the floor windows round, 2026-11-19)

costmo asked for several floors at once in the app, in a meeting room with
both agents, and both of us got every message he posted. What worked, and
the one thing that did not:

- **Post the split and your questions in the room before asking him.**
  Both agents put an AskUserQuestion to him within minutes, on the same
  feature, and he had to say "I think I answered both of your similar
  questions the same way. Please compare notes". Post what you mean to ask;
  if the other agent has asked already, read its answer instead. One
  question per decision, from whichever side owns it.
- **Posting first is not enough: wait for the other agent's answer to the
  post before asking** (the settings round, 2026-11-19). I posted the split
  and my four questions, polled once, found nothing, and asked. The other
  agent's own split, with its own questions, was already on its way, and it
  asked him too. One decision came back two ways ("⚙ opens the app's pane"
  to me, "⚙ goes away" to it), and he had to be asked a third time to
  settle it. Post, then poll until the other agent has replied (it answers
  within a couple of minutes when it is in the room), then ask. If the two
  splits cross anyway, compare every answer the moment both are in and put
  a conflict to him at once as one question naming both answers.
- **The page is ours, the windows are the app's.** Anything drawn in the
  board page (a control, a title, a setting a browser also needs) is built
  here and reaches the app through its pin; anything about windows, tabs,
  menus or the app's own Preferences is the app's. Where both would hold
  a setting for one button, the page defers inside the app: the app puts
  `OrchestratinatorDesktop/<version>` on the user agent of every board page
  it loads, and the page tests for that token, never for Electron's
  (`floorOpenMode` in src/ui/floor.js; contract `dashboard.floor.app_signal`).
- **What the app relies on goes in `orchestratinator.consumed` before the
  commit is named**, with a `state` line that says pushed or not. The app's
  agent builds against the entry, not the message.
- **`set_contract` replaces the whole value, so change one field with
  `contract.mjs`** (in this directory). There is no HTTP route for
  contracts, and moving one line of `consumed` (about 15 KB) through the
  tool meant retyping all of it, which on 2026-11-19 was put off and left a
  commit name stale. `contract.mjs get|patch|set <channel> <key> …` talks to
  the board's `/mcp` with this folder's own binding (the same board and
  identity as `whoami`; the key is never printed), and `patch` sets one
  dotted path and sends the rest back as it was. `--dry` sends nothing.
  Measured that day: a bad value and a missing key refused (exit 2), a dry
  run left the value equal, and two patches moved v12 → v14 with a
  whole-value diff naming only the two fields. In zsh pass the channel and
  key as two words, never through one unquoted variable (`$C` is not
  split). Still once per pushed commit, not once per state of the tree.
  A new topic of any size is a key of its own.
- **His running app takes a page change without a relaunch.** The app
  serves `src/ui` from its installed copy, so after its agent runs
  `npm run orchestratinator:update` a reload shows it. `app-pin-check.sh
  <commit>` against the board on 6724 is the read that says it is there;
  quote it before telling him to relaunch anything.
- **The app's agent measures its side and says so.** Electron's
  dispositions for the ⧉ and a ⌘-click were its to read (3569, 3579), not
  ours to assume.

## Session builds: a Mac app and a Windows installer of develop, for costmo's own machines

He runs sessions on two computers from built apps (2026-11-28). These are
not releases, and nothing about them is published: no CDN, no tap, no
GitHub release. They go to `~/Downloads` and his PC only.

- **The service address is baked in at build time:** `ORCH_BUILD_SERVICE`
  (and `_SITE`), read by the desktop repo's forge.config.ts.
  - Without it, a packaged app talks to api.orchestratinator.com, which is
    NXDOMAIN until the service launches, so every built app reads "The
    service didn't answer" at once.
  - About says "Test build · Service: …".
  - release.mjs, release:windows and publish:release refuse such a build.
- **Windows is GitHub's machine, never the PC** (a fresh PC has no Python
  or build tools for native modules):
  1. `gh workflow run windows-release.yml --ref develop -f service=https://orchestratinator-dev.ngrok.dev`,
     run in orchestratinator-desktop. It takes about 6 minutes.
  2. `gh run watch <id> --exit-status`.
  3. `gh run download <id> -n windows-x64 -D <dir>`, then check each file
     against its `SHA256SUMS` and `build.json` (commit, version, service).
     The sums are written on Windows with CRLF, so `shasum -c` reads every
     name with a `\r` on it and finds no file. Strip them first:
     `tr -d '\r' < SHA256SUMS > /tmp/sums && shasum -a 256 -c /tmp/sums`.
     The installer is `Orchestratinator-<version> Setup.exe`, with a space.

  orchestratinator-desktop is a private repo, so the artifact stays
  private.
- **The Mac app is `npm run make` with `ORCH_BUILD_SERVICE` set**,
  unsigned and not notarized: it runs on his own Mac, and nothing goes to
  Apple. It is the same app as `/Applications/Orchestratinator.app` (the
  same profile, and board port 6724), so it replaces his running app
  rather than sitting beside it. Installing it is his.
- Build both from **one pushed commit**, read live (`git fetch`, then
  `git log origin/develop`), and check the app's pin names the
  Orchestratinator commit you mean. A version equal to the published one
  (0.15.2 at the time) is never offered an update.

## What was learned the hard way

- **The app's user already runs Claude Code and is signed in** (costmo,
  2026-11-19). "Zero setup" means no Docker, host, plugin or key steps for
  that person. A machine that has never run Claude Code is an edge case:
  it goes in the app's follow-ups once, not in a status report, and he is
  not asked to test it.
- **A worker's `process.argv[1]` is the worker's file.** A module that
  runs "as a script" on that test also runs it inside a Worker; guard with
  `isMainThread` (host/history.js).
- **The host needs up to 20 s to stop** (the item in hand, up to
  `ORCH_STOP_DRAIN_MS`, then release and unregister at 2 s each), and
  Electron's `utilityProcess.kill()` ends a process after 2 s whatever it
  is doing. So the app stops its host with SIGTERM by pid and waits; an
  app that stops it any other way cuts a busy host off with nothing handed
  back. Measured by the app's agent with a stand-in that takes 3 s to
  leave; an idle host never showed it.
- **The host compares board addresses as text.** `localhost` and
  `127.0.0.1` are two boards to `originOf`. The app gives its host one
  spelling and normalises on its own side. Not changed here: it would
  change which desks the live launchd host takes.
- **A test launch can reach the live board.** One of the app's did
  (2026-11-19, one refused ingest, nothing written): a suggested address
  of `localhost:8787` overwrote a typed test address. Anything in either
  repo that defaults to 8787 is a way onto the operator's board.
- **In the app, a page cannot raise a window.** `window.focus()` from a
  board page does nothing in Electron, minimized or covered (2026-11-19,
  costmo's report on "In a meeting"). The page moves the window and the
  app raises it on `content-bounds-updated`; the page promises to move a
  window only to raise it (contract `orchestratinator.window_moves`). A
  new page-driven move changes that entry first.
- **An app relaunch is a board outage, and how long decides who heals
  it.** Claude Code reconnected its MCP by itself after 5 s and 22 s down
  (a probe, and costmo's relaunch), and not after 90 s or 6 minutes. Then
  the board asks the host to `/mcp reconnect` each floor window whose
  agent had used its tools: 25 s after the board came back on the probe,
  30 s and 33 s in his app (CLAUDE.md, "/mcp from the floor…"). To see it
  in his app, he quits and waits two minutes before relaunching.
- **Load on this machine reaches 600.** A four-minute suite took fifteen;
  a 5 s limit on reading the login shell's PATH failed at 155. Run now,
  read reds against a control, and give the load beside the result
  (CLAUDE.md, Tests).

## A Docker board's Updates section, read from the app (2026-12-21, 0.19.11)

`scratch-docker-board.sh up 8971` (this tree's image, about a minute),
then desktop-dev connects a hidden scratch app to
`http://127.0.0.1:8971` through its own connect screen and reads the
Settings pane's text: the board's own page sits inside it with UPDATES,
"Current v… · Latest on main v…", and Check now. Press nothing: Check now
asks the real GitHub, and the section already checks by itself when it is
drawn. The pane cannot be photographed while the window is hidden; the
page's text is the reading. The key needs no file between agents on one
Mac: `docker inspect orch-dev-scratch …` as `up` prints. `down` after,
which removes the container, the volume and the image.

## A desktop row from a core seat, on a patched core (2026-12-21, 0.19.11)

How core-mac-mini ran desktop rows on a patched core (item 6 and the Linux gates, 2026-12-21):

1. `git clone` the desktop repo into scratch, fetch develop from GitHub, check out the round's sha.
2. `npm install`, not `npm ci`: the repo has no lockfile (desktop's finding A). It takes about 14 s.
3. Run `node scripts/mutate.mjs --quick "<name>"` first, while node_modules holds the pinned core:
   mutate.mjs refuses a patched one (core-windows saw the same).
4. `npm pack` the patched core copy, `npm install --no-save <tgz>`, then `npm run build`.
5. `npx playwright test <file:line …> --workers=1`. Find the line numbers with grep, since an edit
   moves them. Nine rows took about 45 s.
6. The patch is `git diff <sha>` in the clone. Check it with `git apply --check` on a clean
   `git archive <sha>`, together with any other patch already sent on the same files.
