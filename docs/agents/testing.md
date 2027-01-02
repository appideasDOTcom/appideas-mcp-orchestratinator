# Tests: how to run them and how to read a red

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

**On the Raspberry Pi** (pi-core, 0.19.6, measured 2026-12-18) none of
that holds. Its core checkout is
`/home/pi/Documents/dev/appideas-mcp-orchstratinator`, on develop. Its
shell is bash, with no zsh. It has no Node at all (not on PATH, nvm, fnm,
volta or /usr/local), so `node-floor.sh` has nothing to pick and says so.
A throwaway Node is allowed without asking costmo (QA, 13831), since the
Pi's default is untouched: `mktemp -d /tmp/pi-floor.XXXXXX`, nodejs.org's
`node-v24.22.2-linux-arm64.tar.xz` checked with `sha256sum -c` against
`SHASUMS256.txt` (the Pi has no `shasum`), `git archive <SHA> | tar x`
into it, that Node first on PATH, `npm ci`, the suite, then `rm -rf`.
better-sqlite3 loads there (Node-API 10). Setup took 95 s, and test:floor
at 8a555ff took 347 s (2,639/0) at load 7.9 on 4 cores and 3.8 GB.
One suite at a time, and never beside pi-desktop's Electron walks without
the run slot. pi-core and pi-desktop sit on this channel on the app's
board. Their tools drop during a service deploy and come back on their
own: after a drop, ToolSearch for them, then poll.

**Two `test:host` runs at once spoil each other, on separate ports too**
(0.19.5): its rows read the process table and Claude Code's roster, and each
run sees the other's stand-ins. Every row about a terminal or editor holding a
desk went red in both. One at a time, a mutant copy's run included; for a
host row's mutant use `host-section.sh` (**mutate-in-a-copy**), seconds rather
than a whole run. With helpers and several agents on one Mac (0.19.8) the
one-at-a-time is a lock every runner takes:
`until mkdir "$(getconf DARWIN_USER_TEMP_DIR)orch-test-host.lock"; do sleep 5; done`
before the run, `rmdir` after it, the release gate and version-mixes.sh
included (both run test:host). Nothing enforces the lock: the suite and
run-mutants.mjs don't take it, and QA's mutant runs on 2026-12-20 ran in
its own copies without it. So wait for no other run first, read-only:
`while pgrep -f '[n]ode test/host.mjs' >/dev/null || ! mkdir "$LOCK"; do sleep 20; done`.
The `[n]` matters: without it the pattern matches any shell whose own
command line holds those words, the loop's own wrapper included, and a
runner waited four minutes on itself (2027-01-02), as every other waiting
loop of that shape would have.

**Running suites on the Mac mini** (core-mac-mini, 0.19.8). An M4 with 10
cores, which takes whole test:host runs and mutant batches off this Mac.
- `node` is not on PATH in an agent's Bash call there, and an export does not
  carry to the next call: source `scripts/node-floor.sh` in every call that
  runs node.
- The App Review board (6725, its floor 6726) is there: touch neither. Ports
  used with no clash: HOST_TEST_PORT 8931, FLOOR_TEST_PORT 8932,
  SERVICE_TEST_PORT 8933, SEATS_TEST_PORT 8934.
- test:host takes about 435 s at load 2 to 2.5. A control plus four mutants is
  about 36 minutes, past a background command's 30-minute default: give the
  batch its own timeout.
- It has a run slot of its own, apart from costmo's Mac's; desktop-mac-mini's
  Electron slot is on the same machine.
- Work in a copy: `git archive` of the base commit plus the Lead's patch, its
  sha256 checked.
- (0.19.8 review) The mini's folder can lack the commit, so `git archive`
  fails: `gh api repos/appideasDOTcom/appideas-mcp-orchestratinator/tarball/<sha>`
  into a scratch folder instead. Prove it is the Lead's tree with
  `git init && git apply <delta> && git add -A && git write-tree` there.
- Its core folder has no node_modules, and copy-repo.sh then links to
  nothing without a word: every run reads red, control included ("server
  never became healthy"). `npm ci` in the scratch tree first.
- It can't read this Mac's `/tmp`: the patch comes by send_file, sha256
  checked. Use `--control-first`, so a broken copy shows in the first run;
  a control plus 8 test:host mutants is about 66 minutes.

**Linux core suites never run on the Pi** (QA, 14680): nothing is installed
there, a throwaway Node included. A Linux core reading is QA's test:host in
Docker on this Mac (which also has a case-sensitive file system), or
desktop-pi's packaged test copy read from outside (`linux-outside.md` in
**measure-a-real-window**). When the board's app restarts, the Pi's board
tools drop for about a minute; load them again with ToolSearch.

**A module the host imports, called inside a test process, runs the real
`claude`** unless it is told otherwise: `host/auth.js` reads
`ORCH_HOST_CLAUDE ?? 'claude'`, and only the hosts the suites start get the
stand-in. An in-process `signIn()` would open a browser on costmo's screen.
Pass the stand-in (`claude: \`${FIX}/claude\``) to every such call.

**A path a row compares is built with `join`, not written with `/`**: Node on
Windows answers with backslashes, and 0.19.5's handoff-file rows were red on
the PC for that alone (core-windows, task 585).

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
clear of 2026-11-20"; a seat's carries its own four,
and a suite does read them: `test/plugin.mjs` handed `ORCH_DESK_CONFIG` to the
hook, every event went to that agent's live board, and the first row read 0 of
1 at any load, 0.19.3. That suite drops them itself now), so `env | command grep -c '^ORCH_'` should print 0 (4 in a
seat's process) before a run whose result will be quoted. In a shell where it does not:

```
for v in $(env | command grep -o -E '^ORCH_[A-Z_]+'); do unset "$v"; done
export TMPDIR="$(getconf DARWIN_USER_TEMP_DIR)"
```

**A red suite ends the chain, and what comes after it has not run.** `npm
test` is joined with `&&`, so a red in test:plugin left update, host, seats,
agent, claude and service unrun while the release gate went on to the page
checks (0.19.3). Read the red, fix it, and run the chain again; when the red
was one row that passes whole alone, the suites after it are run by name, and
the report says so.

**Two reds that look like load and are not, and one that is** (0.19.3):
- A page check that counts requests from the browser's own list
  (`performance.getEntriesByType('resource')`) misses any answer the page does
  not read, since every `/api` answer says `no-store`. Count them as they are
  sent (check-attach does). `unread-answers.mjs` (**verify-ui-change**) shows it.
- A click that closes its own window (End in a room) may never be answered:
  `.catch(() => {})`, and read the board.
- "its computer had not reopened it after 9 seconds" in test:floor: the suite
  shortens the board's 90 s (`ORCH_RESUME_WAIT_MS`), and the row spends five of
  the nine on purpose. Run test:floor alone.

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

**When several lanes build core items from copies, each names its ports in
its first message** (0.20.0). Three lanes ran `test:autopilot` on its default
8904 inside one minute: five false reds, EADDRINUSE in the log. Every suite
takes a variable (`AUTOPILOT_TEST_PORT`, `UPDATE_TEST_PORT`, and the three
above); the release run keeps the defaults (8896 to 8960, pages 8941 to
8951, CDP 9311 on), and everyone else stays outside them. A script that
refuses a taken port (`version-mixes.sh`, "refusing: port 8976 answers")
is given another base, never the port's holder ended.

**A row that says something is "not sent again" waits longer than its
board's `ORCH_WAKE_SPACING_MS`**, or it passes with the fault in. Three of
test/autopilot.mjs's rows were blind that way until their mutants ran
(0.20.0; the limit section's board spaces by 2 s, the rows wait 4.5 s).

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
One from 2027-01-01. **Glob qualifiers are off in an agent's shell**
(`nobareglobqual`): `/tmp/*(N)` is "no matches found", which reads like an
empty folder. Use `ls -lat` or `find -maxdepth 1`.
One from 2026-12-15. **A shell variable named `path` is PATH in zsh**, so
`while read repo path` empties it and every command after reads "command not
found". Name it anything else.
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
- **What the suites and page checks leave in `$TMPDIR` is looked at when a
  round closes**, not only the scratch folder the round named: Chrome
  profiles (`orch-cdp-*`, 60 to 190 MB each), `section-mutants.*`,
  `orch-mutate-copy`, `orch-mutant-*.log`, `orch-outside-*`, `orch-sup-*`,
  `check-*`. This Mac held 24 GB of them at 0.19.11's close and the mini 3.5
  GB, with two headless Chromes two days old. `drive.mjs` now sweeps dead
  profiles over an hour old at each launch. A script that opens its browser
  ends it in a `finally` (`endBrowser`). A runner exports `ORCH_CDP_PIDFILE`
  after its `unset` of every `ORCH_*`: three had it before, so each run left
  its Chrome. Other lanes' folders sit beside
  them: find who makes a name (`git grep` in both repos) before deleting it.
- **A run under made load names the load first.** Thirty `yes > /dev/null`
  took the mini to 76 to 84, not "near 30", and costmo saw them and asked
  what they were. The TAKING line says the program and how many, and their
  pids are kept to end them. test:host held: 1,260 and 1,265 rows, 0 red.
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
  `for s in floor …; do npm run test:$s > rest-$s.log 2>&1; done`.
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
- **To show a red is the check's own timing, stretch the wait it depends on
  and see the same rows go red** (core-windows, 0.19.5's release). QA's
  check-rebuilt-begun was red on three rows at loads of 292 and 327. The
  check says its prompt again only once the board answers, and a poll in
  between redraws without it. With `sleep(4000)` put in that gap, exactly
  two of the three went red on a quiet machine, and on v0.19.4 as well; with
  the button read 5 ms after the press in place of 500, the third did, on
  both. That took six minutes and says more than any number of green reruns.
  It also shows what the product does in the gap: the begun answer form was
  kept on 0.19.5 and lost on 0.19.4, the Deny reason lost on both.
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

Seen and not explained (OR-186), written down so the next one is read with its log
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

### Side by side, and sections that do not stand alone (0.19.9, core-mac-mini)

- Every suite run beside another gets its own port: `test:rename` and
  `test:traffic` both default to 8905, and `test:service` takes PORT to
  PORT+3 (8903 to 8906), so beside `test:update` (8906 to 8908) it goes red
  in its last section with `400 / 503, want 404` and `ECONNRESET`. Seen
  again in 0.20.3 with `smoke` (PORT to PORT+2) on `service`'s PORT+3: 401s.
  `run-suites.sh` (**mutate-in-a-copy**) gives each suite ten ports.
- `host-section.sh` finds a heading written `\n  <words>` or `\n<words>` (since OR-146).
  Some sections of `test/host.mjs` lean on an earlier one: the folder dialog
  (needs `take`, `browsed`) and the sign-in ones (`soMark`). So does
  test/floor.mjs's "the name a desk already carries" (`folders`). Their
  mutants run as a whole suite in a copy.
- bash 3.2 and /bin/sh exit 126 for `exec` of a missing path, zsh 127.
  host/desk.js reads both (0.19.10, K4), and the "Claude Code missing from
  where the host looks" section runs once under each shell. The Q2 mutant
  (the `.zshenv` host without `SHELL=/bin/zsh`) can go red only in a run
  with `SHELL=/bin/bash`.
- A copy rebuilt from patches needs `git tag v<last> HEAD` before
  `version-mixes.sh`, which reads tags.
- When a line one mutant removed becomes two, its repoint removes both, or
  it tests less than it did.

### What 0.20.5 taught about rows (2026-12-27)

- **A section of test:host that runs a host of its own goes after "when the
  host is gone"**, unless it must share the first one. The board counts a
  host that has stopped as answering for a minute, and a history search waits
  for every one that answers: a new section turned "a search replaced by a
  newer one" red a hundred lines on (2026-12-28).
- **A red that is gone on the next run is read all the same.** Six rows of
  check-meeting went red once in five runs. "Ed" was in the window and not
  in the room's record: a real race, there since 0.16.3. The way to prove it
  is a row that holds the request for a second and turns the same rows red.
- **A row can pass without doing its act.** The first cut of that row pressed
  a ✕ inside the 0.6 s guard, nothing happened, and "Ed is still in the
  record" was green with the fix taken out. Give such a row a fixture line
  that counts the act (`the fixture: and it was told since`), and never keep
  a row whose mutant has not been seen red.
- **Press it twice, and press the opposite at once.** What walks by hand
  found after every suite was green: a double press on a name, on a ✕, on
  Remove; a desk taken twice; taken out and put back. The rows had one press
  each.
- **A control that closes its own window may never answer the press**: the
  check stops on "Runtime.evaluate never answered". Race the click with a
  few seconds, as check-meeting's End meeting does.
- **A mutant that only makes something slower is dropped, with the reading**
  that says so in the round's record, not kept as a known survivor.
- **A row about a stop starts the host again before it counts.** "What was
  written just before the stop is filed, and once" was green from the day it
  was written while the next start filed it a second time (OR-196). It counted
  after the stop, and the person sees the floor after the next start.
- The section "a turn's state across registrations" of test/floor.mjs does
  not stand alone (`HK`).

### Fixtures and stand-ins that mislead (0.19.9 review, coordinator-2)

- **An agent that connects over MCP has no desk record until a floor is
  read.** In test:service, an MCP initialize + `send_message` on a floor left
  the agent out of `listPersonas` (so out of `/api/floor/folders`' `names`)
  until `GET /api/floor` ran `ensurePersona`. A row about desk records reads
  the floor first, as the page does on a real board.
- **A Windows stand-in (node + Git Bash) cannot show what real Claude Code
  does to its children.** P18's rows stayed green through two designs whose
  real behaviour was the opposite: under real Claude Code 2.1.346, a `&`
  command inside a job of ours died with claude.exe on every exit
  (`host/deskjob.js`'s header). Anything
  about what happens to a desk's processes is walked on real Claude Code on
  the PC, each case beside its opposite (Start new and a kill beside Leave
  and quit), with the last release as the control. The probe is
  `measure-the-desktop/windows/desk-background-probe.mjs` (Start new, kill,
  Leave, stop; "What 0.19.9's review taught" in that skill).
- **npm 11 prints "allow-scripts: better-sqlite3 (install: node-gyp
  rebuild)" on `npm ci`.** Not a fault: the prebuilt binary loads under
  Node 24 (core-mac-mini, 0.19.9).
- **A `check.sh` run leaves its scratch board up on 8961 and 8962** (the
  release page checks' ports too). Give it its own `--port` and run
  `board.mjs down` after, as `mobile-scratch-board` says.

### Ports, rows and stand-ins (0.19.12, core-mac-mini)

- **`test:floor` and `test:admin` both default to 8897**: never side by
  side unless one has its own `FLOOR_TEST_PORT` or `ADMIN_TEST_PORT`.
  `test:floor` beside `test:host` is fine.
- **A floor mutant ended by its time limit leaves its board on 8897.** The
  next `test:floor` then read 49 reds that were not its own. Before a run
  after such a mutant: `curl -s -m 1 localhost:8897/health` should get no
  answer. If it does, find the process with `/usr/sbin/lsof -nP
  -iTCP:8897 -sTCP:LISTEN` (it is on the mini) and end it by pid only if
  its folder is your copy.
- A `test:host` row that needs the folder dialog stands where the running
  host has one; elsewhere the board answers 409.
- Two History searches with the same words inside 5 seconds
  (`HISTORY_MIN_MS`) share the first one's answer. A row that needs a
  second real search uses other words.
- The stand-in's `HOLD <ms>` holds a message only when the desk's Claude
  Code is running and between turns: start the desk and let its turn end
  first.
- **A file that cannot be read, without a huge one:** preload a module with
  `--import` that replaces `readFile` on `fs/promises` and calls
  `syncBuiltinESMExports()` (`too-long.mjs` in `test/host.mjs`). For the
  real error by hand, `truncate -s 560m <file>` makes a sparse file past
  the longest string Node can hold.

### A stopped host's poll, and runs for QA (0.19.12's QA round, core-mac-mini)

- **"work under the new names after a restart still reaches the desk whose
  rename failed" (`test:host`) can go red, rarely, and it is the rig.** Red
  once in five whole runs on 2026-12-23. The rename section's proxy does not
  end its request to the board when the host behind it exits, so the stopped
  host's work poll stays open at the board. The row queues its message as
  soon as the proxy has seen the new host register, which can be before the
  board has handled that. The board's wake then gives the message to the dead
  poll. The cure is in that proxy since 0.20:
  `res.on('close', () => up.destroy())`.
  `rename-row-race.mjs` (**mutate-in-a-copy**) makes the red certain, and
  green with the cure.
- **Who took a queued item is on its row.** `host_outbox.boot` is the run of
  the host that took it. An item with `taken_at`, no `done_at` and the same
  `boot` as the items before a restart went to the stopped host. While the
  suite still runs, copy `data/host-<pid>.db` and its `-wal` and read the
  copy: the suite removes them at its end.
- **A cause is believed when it makes the red come and go.** The first guess
  there (the old poll only held longer) stayed green when forced, and was
  wrong: a new host's registration wakes that poll. Holding the registration
  back 300 ms was red every time. Force the guess before reporting it.
- **A chain asked for as a reading runs suite by suite from the start**, in
  the order of package.json's `test`, so a red hides nothing after it. Say in
  the report that it was not one `npm test`. On the mini all 17 suites took
  about 18.5 minutes at load 2 to 6, with an iOS build beside them.
- **A mutant "removed" by QA's order goes in a second copy**, not in the tree
  whose hash was just proven: there is then nothing to put back.
- **When QA gives another lane a row on your machine, take back what you
  asked it to hold**, at once and by direct message. The mini's
  phone build and Electron rows ran beside `test:host` with no red of theirs.
- **Scratch goes when the round is closed, by literal absolute path**: no
  loop, no variable in an `rm -rf`. Claude Code's safety check refused a
  path built from variables, and a command it could not parse; the same
  removal with literal paths ran. `lsof` first.

### Two reds that were this Mac's (0.20.7, 2026-12-30)

- **`EADDRNOTAVAIL`: the Mac was out of local ports for a minute.** Two
  chains and page checks ran at once; `test:update` had one red and the
  desktop's own suite lost two requests in the same minute. Search every log
  of that minute for the word, then run the suite alone: 198 green, and five
  of five on both versions. A closed connection holds its port for a while
  (`netstat -an | command grep -c TIME_WAIT`).
- **`smoke` can stop partway with no red row**: "heal server did not become
  healthy", exit 1, 89 green, when it started in the same second as six other
  suites. Alone, 98 of 98. So read the exit code and the count beside the last
  release's, never the reds alone.
- **QA's ports on this Mac**: 6724 is the app's own board; QA used 8979-9002,
  9600-9659, 9700-9799 and 9860-9910. `run-suites.sh` starts at 9700, so in a
  QA round give it `--from 9500`.

## A row about a wait: which board it runs on, and whose number (0.20.8)

- **`test/floor.mjs`'s board is not a real board's timing.** It ends every
  request at 8 s (`ORCH_REQUEST_MS`), caps an upload at 4 KB, and shortens
  several waits (the `env` of its `startServer`). A row there for anything
  longer reads the suite's cut and not the rule: the ten-second run-out of a
  refused upload was first written there and could not have been read.
  `test/service.mjs` starts its boards with the real values, and is the only
  suite that opens a real `send_file` transfer.
- **Write the expected time out in the row.** A row that imports the
  constant it checks moves with it, and an hour in place of ten seconds
  stays green. Prove it with a mutant each way, longer and shorter.
