# A host on Windows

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
- **An npm-installed `claude.cmd` is spawned through its target** (0.19.9,
  W1). Before it, such a host could not register (auth.js read its timer
  before declaring it) nor run any Claude Code command (a plain spawn of a
  `.cmd` is EINVAL); 0.19.8 had it too. Every Claude Code command goes
  through `claudeCommand` in `host/plan.js` (windowsHide forced), and
  `shimTarget` reads npm's two shim shapes (`"%dp0%\…\claude.exe" %*`, and
  node plus a script) to spawn the `.exe` or script itself, so every pid
  path sees `claude.exe`; cmd.exe only when the target is not on disk.
  Not spawning cmd.exe matters: a detached cmd.exe passes no pipes to its
  child, and a roster pid that is cmd.exe's child is not the desk's. The
  packaged app never meets a shim (it uses its own `claude.exe`). No desk
  is put in a Job object (P18 was ruled back in 0.19.9, `host/deskjob.js`'s header);
  the leftover path still passes the spawned pid as `{ job }`, which names
  none, and taskkill /T follows.
- **A core commit or patch is checked on the PC with one command**:
  `node .claude\skills\measure-the-desktop\windows\check-core.mjs [commit]
  [--patch <file>]`, after a `git fetch` (2 min 25 s; `--all` adds the nine
  other suites that run there, about 10 min, for a release's final commit).
  It never touches the clone and knows the rows that cannot pass on win32.
  `test:host`,
  `test:seats`, `test:update` and `test:agent` are not in it, so its PASS
  says nothing about their rows.
- **Page checks run there too, side by side and unseen** (0.20.8):
  `node .claude\skills\measure-the-desktop\windows\check-pages.mjs <commit>
  <name>[,<name>…] [--patch <file>]`, for every check with a
  `run-check-<name>.sh`; `check-page.mjs` is for the five without one.
- **`test:host` runs there since 0.19.4, through one command only**:
  `node .claude\skills\measure-the-desktop\windows\check-host.mjs [commit]
  [--patch <file>] [--against <commit>]` (core-windows, 2026-12-16). By
  default it runs five sections, attachments and the host's work line, in
  about 40 s; `--sections` names others, `--whole` runs about 450 rows and
  stops in "releasing a folder from another instance", on every version so
  far, so it is read only with `--against`. `--against` runs the same
  rows over another commit's host and prints only what differs: the way to
  show that a new row is red without the change.
  **Never start a host suite there by hand.** Node's home on Windows is
  `USERPROFILE`, not the `HOME` a suite sets, so its hosts would read and
  write the operator's own `~/.claude.json`; and the host does not read
  `ORCH_TERMINAL` there (`openInTerminal`), so "Open in Claude" opened a real
  Windows Terminal on costmo's screen for four minutes. `host-preload.mjs`
  beside it gives a throwaway home and lets only programs with no window
  start. `test:seats` has run there since (0.19.11).
  `test:update` and `test:agent` would need the same (OR-187).
- **Reading `check-host.mjs --against`** (core-windows, 0.19.5). Read the
  `other:` line first: "0 passed, 0 failed … did not reach its end" means the
  older version ran nothing, so "RED here only" says nothing about it. Its
  `host-win.log` has the reason, usually a name the older host doesn't
  export (0.19.5's test file imports `handedFileFor`, which 0.19.4 lacks;
  the checker now reads a missing name as undefined there). A row can also
  be green on both sides by nature, such as "the note goes away" where no
  note was ever sent: name those, don't count them as proof.
- **A test that calls `signIn()` in its own process must not run on a host
  from before 0.19.5 as it stands**: that version ignores the stand-in and
  asks for the real `claude`. The checker's preload refuses it, so nothing
  opened, but the row is then red for the wrong reason. The checker gives
  its scratch copy of the older version the stand-in, and waits for an older
  version's 60 s stand-in sign-in to end before it deletes the folder.
- **Paths in rows on Windows have backslashes.** 0.19.5's handoff-file rows
  expected `/` and were red there for that alone. They build their paths with
  `join` since 2edf8ba and the checker compares them exactly; only an older
  test file is still read with one kind of slash.
- **Evening out slashes in a test can hide a product fault** (core-windows,
  0.19.5's QA round). The board's `squash` kept `\`, so a file sent with no
  words to a Windows desk left its held note up for ten minutes. The page's
  `squash` evens them out, the stand-in's record in the checker does too, and
  neither showed it; a row that read the board's own note did. Where a path
  is matched, a row sends it as Windows types it.
- **One odd red in a whole run there is run again before it is named.** On
  0.19.5 three rows of "a desk nobody has spoken to steps aside for VS Code"
  (a third new session not running in time) were red once and green in the
  runs before and after, on a quiet PC. Cause not found.
- **"NOTHING NEW RED, BUT IT STOPPED PARTWAY"** is not a pass: say how many
  rows ran. The checker printed PASS there until 2026-12-17.
- **A page check runs there too, through one command**:
  `node .claude\skills\measure-the-desktop\windows\check-page.mjs <check>
  [commit] [--against <commit>] [--only <parts>] [--times <n>]`, for the five
  that start their own board (reading, rebuilt, rebuilt-begun,
  rebuilt-windows, update). On v0.19.5 all five were green (of rebuilt-begun, its outage and
  relayed parts), 25 s to 2 min 11 s each. It is
  the control when the Mac is loaded and a page check is red: the PC reads 5
  to 10 percent while the Mac reads a load of 300.
- **The load beside a result**: neither checker prints it. Sample
  `(Get-CimInstance Win32_Processor | Measure-Object LoadPercentage -Average).Average`
  in PowerShell every 10 s during the run and give the average and the
  highest. It is a percentage, not the Mac's load number.
- **Two agents on one PC**: the second asks on the board before it starts,
  and the first says when it is done. It cost a few minutes and kept both
  sets of readings clean (core-windows and desktop-windows, 0.19.5).
- **`check-core.mjs --all` leaves one folder behind**, `%TEMP%\orch-outside-…`,
  made by test:service. Delete it by name.
- **Five things a Windows measurement re-learned** (core-windows' kit, kept
  whole on costmo's Mac in `docs/.private/agent-memory/`):
  - `windowsHide` on a GUI launch hides the GUI window too (Code.exe came up
    invisible). Hide helpers, never the window meant to be seen.
  - A `claude -p` started from an agent's own session is a child session
    (its transcript says `derived-from … via subprocess`), not what a desk
    writes. Unset every `CLAUDE*` variable for a probe's conversation.
  - `reg.exe` writes the OEM code page whatever `chcp` says, so non-ASCII
    names are lost before Node. Read the registry through PowerShell as
    base64 of UTF-8. PowerShell also ends a '…' string at U+2018–U+201B.
  - VS Code's Claude Code extension can be read:
    `~/.vscode/extensions/anthropic.claude-code-*/extension.js` and
    `webview/index.js` (minified: grep the words on screen, then the
    function that sets them).
  - A control missing on the PC's board page is usually the guest view, not
    Windows: that PC is a guest on the Mac's board. Look for
    `role === 'guest'` in `src/ui` first.
- **A suite row that makes a link, names a POSIX path or deletes a file it
  still has open stops the suite on a PC** (0.19.8, O2b: test:service ended
  at its first symlink with EPERM, since a file link needs Developer Mode, and
  then at `/etc/hosts` and a database left open). Such a row skips on EPERM,
  takes its path by platform (`path.join`, `process.platform`), and closes
  before it removes. test:host's G5 rows show the shape: file links only where
  one can be made, a junction on Windows.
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
- **Where things are, and what a walk there runs into** (core-windows, 0.19.3).
  The round's Windows walks (build, upgrade, quit, update, clean-up) are in the
  desktop repo, `.claude/skills/real-machine-proofs/windows-walk-kit-3*.md`;
  the core check is here (`check-core.mjs --all`, **measure-the-desktop**).
  Work in a folder named `orch-build` outside any clone: the kit's clean-up
  script acts only on that name.
  - An update walk needs costmo's yes each time, through the round's lead, even
    on a second copy: it rewrites their Start menu entry for a second or two.
  - A test that builds a path from `import.meta.url` uses `fileURLToPath`.
    `new URL(...).pathname` gives `/C:/…`, which opened `C:\C:\…` in smoke's
    notes check. Names from a folder listing are split with `path.sep` before
    they are compared with a `/` path.
  - Claude Code refuses a bare `sleep N` in the foreground (2.1.346), so a
    probe's long command is `node -e "setTimeout(()=>{},150000)"` or
    `ping -n N 127.0.0.1`.
  - A walk's red is read against what the code promises before it is reported.
    Two in 0.19.3 were the walk's: a room reloaded as a person does (its
    meeting is then standing, by design), and "Thinking…" read for 12 s of 30.
- **How a Windows lane worked in a round** (core-windows, 0.19.4). One agent
  built the app and ran its suites while another walked the same build, on
  one PC at once: the suites have a copy of their own. The build and the
  suites are one command each, in the desktop repo:
  `docs/plan/windows-tools/windows-suites.mjs` (a build took 2 to 5
  minutes, the five suites 22). Every patch gets a new build name, and a
  replaced build is handed to nobody.
  - The agent there is a helper, not the round's voice: it answers what is
    meant for it, asks the Lead on the board, and on a nudge with nothing of
    its own says one short line.
  - When the app restarts for an update, the board's tools go and come back
    not loaded. Load them again with ToolSearch, then poll from the last
    message id. The conversation is the same one.
  - `orch-build` is shared with the other Windows agent: each deletes its own
    folders by name, once the Lead closes the round.
- **Paths are a machine's own.** The board (Linux, in a container) takes
  `/…` or a drive (`C:\` or `C:/`) as absolute and compares a drive path
  with separators and case folded (`isAbsPath`, `underRoots`, `baseName` in
  [`src/floor.js`](../../src/floor.js)); the host uses `node:path`, which is
  native (`isUnder` in [`host/identity.js`](../../host/identity.js)); the page
  has its own copies. `claude mcp add -s local` keys `~/.claude.json` as
  `C:/Users/…` while Node gives `C:\Users\…`: the hook (`localAt`) and the
  host (`atFolder`) fold the two. `ORCH_HOST_ROOTS` splits on
  `path.delimiter`. A test that expects a path spells it with `resolve()`,
  and one that checks a Windows answer uses a path absolute on the machine
  running it (`readAnswer` is native; a drive path is not absolute on a Mac).
- **A drive letter can stand for another path** (subst, a mapped network
  drive; OR-236, 0.20.7). Claude Code files the folder under the letter and
  `realpathSync.native` answers the path behind it, so such a desk read as
  bound to nothing. A desk bound under the letter alone keeps the letter in
  `canonical()` (`keepLetters`, filled by `discover`); one also bound behind
  it, or by `.mcp.json`, keeps the path behind, where its conversations are.
  Take a desk binds behind the letter, so `discover` looks there too for a
  root on such a letter. Where only the path behind matters
  (`insideRoots`), use `resolved()`. The letters are this process's own
  memory: a worker or a process of the host's is handed them
  (`lettersKept`, `useLetters`), as a History search is.
- **The supervisor is Task Scheduler, and it does neither of launchd's two
  jobs.** It does not restart a task that exits, and Stop-ScheduledTask is a
  kill with no signal. So the task runs [`host/supervise.mjs`](../../host/supervise.mjs)
  (restarts after any exit; on a stop file it sends the host `{type:'stop'}`
  over IPC, which index.js treats as SIGTERM), started by
  `conhost.exe --headless node.exe …`, the only way measured to put nothing
  on screen. [`host/install.ps1`](../../host/install.ps1) writes `host.json`,
  stops a running host through the stop file before the task, and registers
  an AtLogOn task (Interactive, Limited, IgnoreNew). `-Uninstall` removes it.
- **A hidden process may not take the front** (the foreground lock): a
  dialog or a Windows Terminal it opens lands behind. The unlock that was
  measured to work is an invisible always-on-top owner (for a dialog), an
  ALT tap, AttachThreadInput to the front window's thread, then
  SetForegroundWindow. It is in [`host/dialog-win.ps1`](../../host/dialog-win.ps1)
  (the folder dialog, #28) and [`host/front-win.ps1`](../../host/front-win.ps1)
  (Open in Claude, which titles its window with
  `--suppressApplicationTitle` so the script can find it). Both were 4 of 4
  in front and focused.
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
  Windows round measured by hand and the suites ran on the Mac (`test:host`
  has `check-host.mjs` since 0.19.4, above).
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
  desk.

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
