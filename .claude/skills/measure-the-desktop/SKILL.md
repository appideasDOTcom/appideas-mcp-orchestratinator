---
name: measure-the-desktop
description: Find out what a dialog or window opened by the host actually does on the operator's screen — run it under a throwaway LaunchAgent with the host's own plist shape (macOS) or a hidden scheduled task like the installed host's (Windows), watch who is frontmost, and press it without a person. Also presses Open in VS Code for real on a Mac and reads which window took it (vscode-mac/). And everything a core commit, a host change, a page check or a drive letter is checked with on a Windows PC (windows/). Use before adding or changing anything the host puts on the desktop (the folder dialog, a new platform backend, a terminal it opens), and before believing "it opens a dialog" means "the person can see and use it", and whenever a Windows PC is asked to check a commit or a patch.
---

# Measuring what the host puts on the desktop

The host is a LaunchAgent. Something it opens on screen is opened by a
background service, and **"is drawn" and "is in front of the person" are
different answers** — that is the whole reason this skill exists. The first
three ways tried for the folder dialog all drew a dialog; none of them gave
it the keyboard, and a dialog sitting unfocused over a browser reads to the
person as a button that did nothing.

What was measured, and where it is written down: the header of
[`host/dialog.js`](../../../host/dialog.js) (four ways, macOS 26.6.2,
2026-10-01). Read it before proposing a fifth.

## The loop

```bash
D=.claude/skills/measure-the-desktop
$D/launch-probe.sh $D/dialog-probe.mjs /some/start/dir     # the shipped picker, under launchd
$D/watch-front.sh osascript 10                             # who is frontmost; where its windows sit
$D/press.sh NSOpenPanel 'key code 36'                      # Return — only if the dialog is frontmost
cat "${PROBE_DIR:-$TMPDIR/orch-desktop-probe}/out.jsonl"   # what the dialog answered
$D/launch-probe.sh --stop
```

`launch-probe.sh` runs any node script under a job shaped like the host's
plist — the node binary read out of the installed host's plist, the same
environment keys, the `gui/<uid>` domain. **Run from your own shell instead
and you have measured your shell**: a process started from a terminal is
already in front, and everything takes focus from there. The live host is
never touched; the probe is its own label and `--stop` removes it.

To measure something other than the shipped picker — a candidate backend, a
library — write a five-line `.mjs` that takes the out-file as its first
argument and spawns the thing the way the host would (`execFile`/`spawn`
from node), and hand that to `launch-probe.sh`. Keep it out of the repo
until it has passed.

## What to read off it

| Question | Where the answer is |
|---|---|
| Did it take the front? | `watch-front.sh`: `front=` is the frontmost app, `pid=` its pid — compare with the dialog's own pid |
| Is it merely drawn? | a window at `layer=8` (modal panel level) with somebody else frontmost: on top, without the keyboard |
| Who owns the window? | the owner column. A dialog shown through `tell application "System Events"` is System Events' window, not osascript's |
| Does it return what was chosen? | `out.jsonl`, the `done` line |
| Does it honour its start directory? | press Return on the untouched dialog: it returns the folder it opened in |
| Does it go when its process goes? | end the process, then `watch-front.sh` again — zero windows, or an orphan |
| Does focus go back? | `front=` after it closes |

A pass is all seven. The picker's bar, from issue #4: frontmost, returns a
path, honours the start directory, closes with its process.

## Six things that cost a round each

**`screencapture` puts a permission prompt on the operator's screen.** This
shell's responsible process is the host's node, so the prompt reads "node
would like to record this computer's screen" — and it sits there, on their
desktop, about a thing they never asked for. There is no screenshot in this
skill on purpose. Window owner, layer, bounds and stacking order come from
`CGWindowListCopyWindowInfo` without any permission (`windows.swift`); only
window *titles* need Screen Recording, and nothing here needs titles.

**A keystroke goes to whatever is frontmost.** If the dialog did not take
focus, Return lands in the operator's browser and sends whatever they were
typing. `press.sh` compares the frontmost pid with the dialog's pid and
sends nothing on a mismatch. Never send a bare `key code`.

**The button cannot be clicked by name.** An open panel's buttons live in a
separate view service; `click button "Choose" of window 1` fails with
"Can't get button", and walking `entire contents` finds none. The default
button answers Return, Cancel answers Escape, and typing a name selects a
row. And `tell process "osascript"` resolves to *your own* osascript, the one
running the query — address a process by `unix id`.

**Pressing the panel from inside is not a click.** A probe that calls the
panel's own `ok:` on a timer raises a small alert (260×234, layer 8) instead
of closing it, in any folder. Whatever that alert says, it is not what a
person's Return does — drive it from outside.

**A dialog owned by another app outlives the probe.** Ending osascript left
a System Events-owned dialog on the operator's screen, still frontmost
seconds later; the only way to clear it was to end System Events. Check for
leftovers before you stop (`watch-front.sh <owner> 1`), and never leave a
window of yours on their desktop.

**After Choose, the panel's `directoryURL` is the chosen folder, not the
folder it was showing** — whenever a row was selected. So "where the panel
stood" cannot be read back from it, which is why the page remembers the
chosen folder's parent instead.

Smaller ones: a dialog is ended by its pid, not `pkill -f`, which takes a
regex, so a pattern with parentheses in it matched nothing and left the
dialog up; BSD `sed` has no `\|`; and
`launchctl bootstrap` straight after `bootout` fails, which `launch-probe.sh`
waits out.

## Tell the operator first

A probe opens real dialogs on a real person's screen while they are working
at it. Say so before the first one — "a folder dialog will appear briefly" —
and keep each run to seconds.

## Windows

The Windows host is a hidden process too: Task Scheduler starts
`conhost.exe --headless node supervise.mjs` as the logged-on user
(`host/install.ps1`), and Windows' foreground lock stops a process that is
not in front from taking the front. The same question, the same rule:
**a window drawn is not a window in front**, and only a watch says which.
Measured 2026-11-20 (pc-developer, Windows 11 26200, Windows PowerShell 5.1,
costmo watching the screen). The rig is `windows/`:

```powershell
$D = '.claude\skills\measure-the-desktop\windows'
# 1. the watcher, hidden so it is not itself the window in front
Start-Process -WindowStyle Hidden powershell.exe -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File',"$D\watch-front.ps1",'-Seconds','90'
# 2. the person clicks into the browser (the floor) - the real starting point
# 3. the thing under test, from a hidden scheduled task (no trigger), e.g. the folder dialog.
#    Full paths: the task runs in windows\, not where you are.
powershell -NoProfile -ExecutionPolicy Bypass -File "$D\probe-task.ps1" C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -STA -File "$PWD\host\dialog-win.ps1" C:\Users
# 4. read what came back (printed by probe-task, kept in %TEMP%\orch-desktop-probe\out.jsonl)
#    and the foreground changes (%TEMP%\orch-desktop-probe\watch-front.log)
powershell -NoProfile -ExecutionPolicy Bypass -File "$D\probe-task.ps1" -Remove
```

`probe-task.ps1` registers a task with no trigger (it starts only when the
script starts it, and nothing can start it later), runs `launch.cjs` under
`conhost --headless` with Task Scheduler's environment, waits for its end
line, and prints it. `launch.cjs` starts the program with `execFile`, no
shell, `windowsHide` (or not, with `-Show`), and logs its exit, stdout and
stderr. `watch-front.ps1` writes the foreground window's process, pid, class
and title every time it changes. Every task registered is the person's to
allow (the auto-mode permission check stops one until they say so): ask, say
it has no trigger and will be removed, and remove it.

**Somebody watches the screen and says what they see.** The watcher says
which window has the keyboard; only a person says whether a window they can
see is behind another, or flashed. Ask after each round, in a question that
stands on its own, and tell them before each round to click into the
browser. A round they missed is run again, not guessed.

What to read off it:

| Question | Where the answer is |
|---|---|
| Did it take the front? | `watch-front.log`: the program's own process becomes the foreground (`powershell … class=#32770` for a dialog, `WindowsTerminal … class=CASCADIA_HOSTING_WINDOW_CLASS title='<the title it was given>'` for a terminal), from `chrome` where the person clicked |
| Is it merely drawn? | the person sees it on top while the foreground stays the browser or the terminal |
| Is it there at all? | enumerate top-level windows by the program's pid (`EnumWindows` + `GetWindowThreadProcessId` + `IsWindowVisible`): a visible window that is never the foreground is drawn and behind |
| What did it answer? | `out.jsonl`'s end line: exit code and stdout, as the host would read them |
| Does focus go back? | the next line in `watch-front.log` after it closes |
| Does it go when its process goes? | kill the program's process, enumerate again: no visible window of that title |

What was tried, and where the full account is (do not copy it here; read it
there before proposing another way):

| Window | Tried | Result | Record |
|---|---|---|---|
| Folder dialog | IFileOpenDialog, no owner | drawn behind the window in front | `host/dialog.js` header, `host/dialog-win.ps1` header |
| Folder dialog | owned by an always-on-top window | drawn above everything, not focused | same |
| Folder dialog | that owner brought to the front first (ALT tap + AttachThreadInput + SetForegroundWindow) | in front and focused, 1.5 s | same (the backend) |
| Windows Terminal (Open in tmux / Open in Claude) | `wt.exe -w new new-tab --title <t> --suppressApplicationTitle …`, then `host/front-win.ps1 <t>` | behind before; in front and focused 4 of 4 after, 1.0–1.3 s | `host/front-win.ps1` header, `attachWindowsTerminal` in `host/window.js` |

Traps that cost a round each:

- **`windowsHide` hides a window that is supposed to be seen.** Node passes
  SW_HIDE to the child, and Windows Terminal honours it: `wt.exe` started
  with it made a window that existed (psmux listed its client attached and
  focused) and the person saw nothing. Hide the helpers, never the window
  the person is meant to use (`launch.cjs -Show`).
- **`existsSync` says `wt.exe` is not there, and `execFile` runs it.**
  `%LOCALAPPDATA%\Microsoft\WindowsApps\wt.exe` is an app-execution alias, a
  reparse point that `fs.existsSync` reads as missing. Don't gate on it.
- **A `.cmd` or `.bat` stand-in is refused by `spawn` with EINVAL** (Node's
  fix for CVE-2024-27980: no batch file without a shell). A stand-in for
  `ORCH_FOLDER_DIALOG` on Windows is an `.exe`; `node.exe` with its behaviour
  preloaded through `NODE_OPTIONS=--import=<file:///….mjs>` works.
- **Your own window's environment leaks into whatever you start from it.**
  A psmux server started from a Claude Code window inherits `CLAUDE_*`
  (`CLAUDE_CODE_CHILD_SESSION` among them), and every claude in its panes
  says "Transcript saving is off — inherited CLAUDE_CODE_CHILD_SESSION
  marker" and writes no transcript. Unset `CLAUDE_*` and `ANTHROPIC_*` for
  anything started by hand; a scheduled task has none of them.
- **Started from your window, it measures your window.** Your terminal is
  in front, or was a moment ago, and a process it starts inherits that. The
  first dialog round run from a shell said nothing about the host. Use the
  task.
- **`Select-Object -First N` on a child's output kills the child** when it
  has its N lines, so `install.ps1 … | Select-Object -First 3` read exit -1
  for an install that exited 0. Capture the output, then select.
- **`Stop-ScheduledTask` is a kill**: no signal, not even `process.on('exit')`
  runs. A clean stop is asked for first (the host's stop file, in
  `install.ps1`), and the task stopped after.
- **Task Scheduler does not restart a task whose program exits non-zero**,
  whatever RestartCount says (that is for a task that fails to start). The
  keep-alive is `host/supervise.mjs`.
- **`node -e` with JSON from Windows PowerShell 5.1 loses its quotes**: 5.1
  does not escape `"` inside an argument it passes to a native program. Pass
  values through the environment or a file, as `install.ps1` does.
- **The repo's `package.json` is `"type": "module"`**, so a CommonJS helper
  in the tree is `.cjs` (`launch.cjs`), or `require` is not defined.
- **A PowerShell script's first string parameter takes the first positional
  argument** unless `[CmdletBinding(PositionalBinding = $false)]`:
  `probe-task.ps1 <program>` named the task after the program until it was
  set.
- **A OneDrive-redirected Documents can be staged on a PC without OneDrive**
  (0.17.13, item 5; costmo's pick over finding a OneDrive machine). Set
  `HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders`
  `Personal` to `REG_EXPAND_SZ %USERPROFILE%\OneDrive\Documents`, make the
  folder, read, then put it back to `%USERPROFILE%\Documents` and remove the
  folder. **`[Environment]::GetFolderPath('MyDocuments')` keeps the old
  folder until the person signs out**, so anything that asks the shell API
  reads the wrong one in that session. Core's `documentsDir`
  (`host/claude.js`) reads the registry, and read the new folder at once.
  Calling the tree's own function under Node on the PC was enough proof;
  the wizard's half is the same code on every platform and is held by
  test:floor, test:host and check-team.

- **Synthetic input does not reproduce the foreground lock** (core-windows,
  0.18.6). mouse_event or SendKeys from a script, even from probe-task.ps1's
  hidden task, left the no-unlock control coming to the front 52 of 56
  times.
- **`windows/hold-front-lock.ps1` stages the lock with nobody at the PC**
  (core-windows, 2026-12-12, VS Code 1.150). Its small window takes the
  front and calls `LockSetForegroundWindow`. Run it in the background with
  `-Seconds 14`, wait about 4 s, read `front=True locked=True` (anything
  else is no reading), then open the thing being measured. Under it plain
  `Code.exe <folder>` stayed behind, and the real `openInEditor` with
  front-win.ps1's unlock came to the front 7 of 7. It stages the lock; only
  a person's own input proves the case where their input causes it. Under
  the lock VS Code still lifts the target above its own other windows, and
  a new VS Code window is titled only "Visual Studio Code" for its first
  1.1–1.2 s.
- **Pressing a native dialog with no mouse**: EnumChildWindows on the
  `#32770` window lists its buttons (`&Save`, `Do&n't Save`, …), and
  `BM_CLICK` (0x00F5) sent to a button's handle presses it with no focus
  needed. SendKeys into VS Code's command palette loses text sent at once;
  one character at a time, 40 ms apart, after `{F1}` and a 900 ms wait, it
  arrives whole (`window.ps1 type -Keys '{F1}'`).
- **front-win.ps1 `-Process <image> <folder>`** brings any app's window on a
  folder forward by hand (it matches "<folder> - …" in the title), the
  unlock Open in VS Code uses.

### Several windows with like titles, and VS Code on a Windows PC

From core-windows, the 0.18.6 round (2026-12-12, Windows 11, VS Code 1.150).
Every verb of `window.ps1` was run on small windows of its own.

- **`windows\window.ps1` works one app's windows by handle**: `list -Process
  Code`, then `front`, `shot`, `click`, `type` or `close` with `-Hwnd`. Click
  coordinates are the picture's pixels, with the same `-Scale`. A dialog has a
  handle of its own, so list again when one opens. `click` and `type` refuse
  when that window is not in front.
- **An ALT tap on a window already in front opens its menu**, and the first
  letter typed is lost. `front` skips the tap then.
- **A conversation VS Code will open, for a probe**: run `claude -p --model
  haiku` in a scratch folder with every `CLAUDE*` variable unset, then change
  `"entrypoint":"sdk-cli"` to `"cli"` in that scratch transcript. Copy it
  under a new uuid for each run. Never a transcript somebody uses.
- **What VS Code asks on a first walk, in order**: Restricted Mode (Manage,
  Trust); the extension's own "Trust this folder in Claude Code?"; then
  "Allow … to open this URI?" for each link. Leave "Do not ask me again"
  unticked. Close the conversation tabs before the window, or VS Code puts
  them back in the next walk.
- **What such a walk leaves to clean up**: the extension if you installed it,
  the test folder, its folder under `~/.claude/projects` and its entry in
  `~/.claude.json`, VS Code's `User/workspaceStorage` and `Code/Workspaces`
  entries, files in `data/`, and any scratch registry key.
- **Any core commit or patch a Windows lane is asked to check**:
  `node .claude\skills\measure-the-desktop\windows\check-core.mjs [commit]
  [--all] [--patch <file>] [--no-probe] [--keep]`, after a `git fetch`. It
  unpacks the commit into %TEMP%, runs traffic three times, smoke, rename and test:claude,
  then reopens a meeting on a real Claude Code, reads the host's log for
  stalls and cleans up. Exit 0 a pass, 1 a red beyond the rows that cannot
  pass on win32 (`KNOWN` in it; a new such row is added there), 2 could not
  run. PASS on 24fc763's code in 2 min 25 s; with a fix undone by `--patch`,
  red on exactly its rows (core-windows, 2026-12-13). **`--all` adds the
  nine other suites that run there** (floor, service, autopilot, admin, auth,
  board-log, markdown, plugin, capture): the one for a release's final commit,
  PASS on 0813500 (the 0.19.2 release) in about 10 minutes. Run by hand, two things read as faults and are the PC's:
  `core.autocrlf=true` writes CRLF into a `git archive`, and test:service's
  source patterns then miss; and Git Bash's `tar` takes `C:` for another
  machine (use System32's). **One suite alone** is
  `--only floor` (or `--only service,admin`), and everything in half the time
  is `check-core-lanes.mjs` (0.20.7, below). By hand, what it does for test:claude:
- **A change to how the host takes, holds or finishes work, on the PC**:
  `node .claude\skills\measure-the-desktop\windows\check-host.mjs [commit]
  [--patch <file>] [--against <commit>] [--sections "<title>|…"] [--whole]`
  runs `test:host`'s own rows there. On 8625b4b: 50 passed in 34 s, and
  `--against a2353e7` named the six rows that are red without 0.19.4's
  held-file change. Never run a host suite there without it
  (docs/agents/windows.md, "`test:host` runs there since 0.19.4").
  **A section the change adds is not in the default five**: run it by the
  title test/host.mjs prints, `--sections "<its start>" --against <base>`,
  and read the "red there only" lines. 0.19.7's leftover section read
  25/0 at 9db898f and 16/9 at 0ed2583, all 9 of the new rows on the base
  only; the default run's 58 rows never reached it.
- **A Lead's patch hashes, checked on the PC**: the patch's own sha256 is
  of the diff as posted (on 0.19.7 it matched either as cut out of the
  message or with one newline added: try both). The file hashes beside it
  are of LF files, and an archive on the PC is CRLF whatever
  `-c core.autocrlf=false` says, so compare with CRs stripped:
  `tr -d '\r' < <file> | sha256sum`. All of 0.19.7's matched that way,
  and none matched without it. Hashes posted from the PC are of the CRLF
  form, so say so. A patch in a poll too large for the tool's answer is
  saved to a file: parse its JSON and cut the message body at its first
  `diff --git`.
- **A page check on the PC** (a quiet second machine, and an older version
  beside this one): `node
  .claude\skills\measure-the-desktop\windows\check-page.mjs <check> [commit]
  [--against <commit>] [--only <parts>] [--times <n>]`, for the five checks
  that start their own board. Headless Chrome, nothing on the screen.
- **`test:claude` on the PC**: `NODE_OPTIONS="--import=file:///C:/…/sh-standins.mjs"
  node test/claude.mjs` starts the suite's `#!/bin/sh` stand-ins under Git's
  sh. It is for reading a row early, never in place of the Mac's run. On
  2026-12-12 it read 144 green and 6 red that need a POSIX path, with a fix
  made in a scratch copy, without which the suite stopped partway. On a Mac the
  preload does nothing (test:claude passes with it loaded).
- **Git Bash rewrites `git show origin/develop:.claude/…` into a Windows
  path** and it fails. `export MSYS_NO_PATHCONV=1` fixes it, and then `git
  -C` wants `C:/…`, not `/c/…`.
- **Two agents can share the PC.** Ask the other on the board before opening
  VS Code or touching its folders.

### Driving a dialog the browser opens, without a person's hands

Task 356 (2026-11-24, pc-developer, Windows 11 26300, Chrome with the
Claude in Chrome extension) measured the floor's pickers by real input:
Take a desk's folder dialog, the paperclip's Open dialog, paste, and drag.
What worked, and what did not:

- **Put the browser in front before the extension clicks.** An extension
  click with the terminal in front opened the dialog drawn but not focused,
  which measures your terminal, not the page. `host\front-win.ps1 '<the
  Chrome window's title>'` first, then the extension's click: the folder
  dialog was the foreground 0.5 s after the host logged "opened the folder
  dialog". A click on a Chrome tab through the extension changes the active
  tab and not the foreground window.
- **Keys, not `SendInput` mouse clicks, from this shell** (`mouse_event`
  clicks do work, on VS Code and its dialogs: `window.ps1 click`, 0.18.6).
  `SendInput` mouse clicks
  (cursor moved, `sent=2`, with the 40-byte INPUT struct) did nothing to
  the dialog. `keybd_event` and `SendKeys` work. `windows\press-keys.ps1`
  sends either, and only while the named window is the foreground, as
  `press.sh` does on the Mac: `-Title 'Open' -Keys 'pick.png{ENTER}'`,
  `-Title 'Choose the folder your agent lives in' -Vk 0x1B` (Escape),
  `-Title '<floor tab title>' -Prefix -Vk 0x11,0x56` (Ctrl+V). It is the
  three guarded scratch scripts the task used, folded into one; the
  folded script has been run only on its refusal path.
- **Several files in Open's name box are `"a.png" "b.log"`, quotes
  included**, passed through `$env:PRESS_KEYS`. As an argument, 5.1 dropped
  the quotes and the dialog said "File not found".
- **An image for paste** goes on the clipboard with
  `[System.Windows.Forms.Clipboard]::SetImage([System.Drawing.Image]::FromFile(<png>))`
  in an `-STA` PowerShell. In that round the first Ctrl+V made no chip and
  the second did; nothing was found to say why.
- **Drag-and-drop needs a person's hand.** Ask for it, and read the
  result off host.log ("1 attachment") and the desk's reply.
- **`windows\shot.ps1 [out.png]`** prints the foreground window and every
  visible `#32770` dialog (process, pid, class, title) and saves the whole
  desktop. On Windows, unlike macOS, a screenshot asks nobody anything.
- **The proof of a picker is the agent reading the file**: a canary line
  in a `.log` attached with an image, the desk asked to quote it, and
  host.log's "N attachments" line beside the reply.

### A host killed on Windows, and what its desks do (0.19.7, item 6)

Node on Windows puts every child spawned without `detached: true` in a job
that is ended with its parent, so until 0.19.7 a killed host took its desks'
Claude Code with it, mid-turn, and there was no leftover for the next run to
let finish (the Mac's `host-kill-probe` is POSIX and never saw it). Three
scripts in `windows/`, each hidden, real Claude Code on haiku:

- **`host-kill-probe-win.mjs [tree] [port]`**: the Mac probe's K1, K2 and
  K3 on a scratch board (8987), the tree's host forked as the app starts
  it, the kill by TerminateProcess; then S, the host's own stop. With
  `K0=1`, first a turn that runs a Bash tool and a PowerShell tool.
- **`installed-host-kill.mjs [tree] [port]`**: the installed shape. A
  throwaway hidden task with `install.ps1`'s settings runs `conhost
  --headless node` on a copy of `supervise.mjs`, which starts the host,
  which starts the desk; then End task (`Stop-Process -Force`) on the host,
  supervise's restart, the next message, and supervise's stop file.
- **`watch-windows.ps1 -Out <file> -StopFile <file>`**: every 100 ms, each
  new visible top-level window and each new conhost, cmd, powershell, bash,
  claude or node with its parent and window handle. Start it hidden before
  a probe, and create the stop file after. A flash shorter than 100 ms can
  fall between two looks.

`tree` is this repo by default, or an archive of the commit to measure, with
`node_modules`. Read the lines as with the Mac probe: on 9db898f the desk
outlives the kill, the host log says "was left running by an earlier run of
this host", the queued message is answered, no "queued" note is left, and
no window appeared. A queued message can be taken into the long turn and
answered once, so a missing "long turn" answer is the model's, not a loss.

Two traps:
- **`Stop-ScheduledTask` ends only conhost.** On the installed task,
  supervise, the host and the desks all live on, and the task reads Ready.
  A kill of the host is `Stop-Process -Force` on its pid (supervise's child).
- **The real `supervise.mjs` is the installed host's.** Its folder is
  `~/.orchestratinator` (log and stop file) and its lock is a pipe named for
  the user, so a second one run as it is writes the installed host's log or
  refuses to start. The copy moves `DIR` and `HERE` and sets
  `ORCH_SUPERVISE_LOCK` and `ORCH_SUPERVISE_STOP_FILE`. Each probe leaves
  its folder's entry in `~/.claude.json` and its transcripts in
  `~/.claude/projects` (named on its last line): remove them after.

Not measured on Windows: a locked screen (no window in front to take the
focus from), two monitors, and a Linux host under WSL.

### Windows readings from 0.19.8 (core-windows, 2026-12-19)

The two scripts are in `windows/`. `bash-escape-win.mjs` ends only processes new since its run, of the images it ran, whose command line carries that run's own random sleep lengths (a six-digit base: seven digits overflow setTimeout and Start-Sleep).

- **A link to a file needs Developer Mode or admin on Windows** (EPERM on this PC); a junction (`symlinkSync(dir, path, 'junction')`) needs nothing. A test:host section that makes file links throws on Windows, and check-host printed PASS on it until `check-host-stop.patch` (a run is ended only when the suite's own failed count equals its ✗ rows).
- **Node's JavaScript `realpathSync` keeps an 8.3 name and the case it was given on Windows; `realpathSync.native` gives the long name and the true case.** A path check on the JS one let `DESKS~1.JSO` through as an attachment (G5). `windows/send-file-paths-win.mjs <core> <scratch>` runs sendFile and fetchUpload of a tree against junctions, case, 8.3 names (Scripting.FileSystemObject's ShortPath), `\\?\`, streams and a hard link: 38 cases, a board of a few lines standing in.
- **A folder that is a live process's working directory cannot be removed on Windows** (EPERM, for as long as the process lives; 30 of 30). A watched folder or an open file inside it can.
- **`Get-Process -Id … | % { $_.StartTime.ToFileTimeUtc() }` equals Claude Code's `procStart`** in `sessions/<pid>.json` to the digit; CIM's CreationDate drops the last digit. About 0.9 s a call. A FILETIME is past what a JSON number holds exactly, so compare within a millisecond (10,000 units).
- **Any `&` in a Git Bash call outlives `taskkill /T /F` of its parent** (`sleep &`, `nohup … &`, `(exec …) &`, `… & disown`, `node … &`, `powershell … &`: 6 of 6); every call still in the foreground is ended (3 of 3, `exec sleep` included). The bash exits once it has backgrounded the child, so the child's parent pid is gone before the stop. `windows/bash-escape-win.mjs` is the rig (no Claude Code needed); 0.19.9's P18.
- **A probe ends only processes it started**: pids that did not exist before the run (pid and start time), of the images it ran, never a match on command-line text. A loose number in a pattern matched two of the person's Chrome processes on 2026-12-19 and the clean-up ended them.
- **test:claude by hand on Windows** (check-core runs it with others): a copy, `test/claude-win.mjs` with `hold('/one.jsonl')` → `hold(String.fromCharCode(92) + 'one.jsonl')`, run with `NODE_OPTIONS=--import=<core>/.claude/skills/measure-the-desktop/windows/sh-standins.mjs`. Six win32 path rows are red on any version (Documents under a fake home, the Linux stand-in terminal), eight with 0.19.8's D3 rows.
- `test:floor` leaves `%TEMP%\orch-files-*` and `orch-outside-*` behind on Windows: delete your own by time after a run.

### What 0.19.9 taught (core-windows, measured on e3-pc15, Claude Code 2.1.346, Node 24)

**A small request behind a large answer on the service tunnel** (N7)
is re-measured with `tunnel-n7/` (its README: stand-ins
for the service, the board and a throttled upload, and the desktop's
`tunnel.ts` copied in from the desktop repo). 0.19.9's reading at 5 MB/s
with the shipped windows: p50 639 ms, max 756 ms.

#### A `.cmd`, and what npm installs

- **A detached `cmd.exe` passes no pipes to the programs it starts.** Its
  own `echo` reaches the pipe, but PING and claude.exe write 0 bytes, and
  stream-JSON exits with code 1 in 0.9 s. Not detached, both work.
  claude.exe started detached directly works. This is why a desk (detached
  since 0.19.7) could not run through `cmd.exe`, and why host/plan.js
  `shimTarget` exists.
- **`| more` inside a detached `cmd.exe` hangs**, because there is no
  console. Stop it by its own task or pid.
- **What npm writes** (2.1.353, npm 11.19.1, `npm install -g --prefix
  <scratch>`): `claude`, `claude.cmd` and `claude.ps1`. The last line of
  `claude.cmd` is
  `"%dp0%\node_modules\@anthropic-ai\claude-code\bin\claude.exe"   %*`.
  - npm 11.19 refuses the package's postinstall by default ("npm warn
    install-scripts"). Even so, `bin\claude.exe` was the 326 MB binary and
    answered its version.
  - Give npm a scratch `--cache` as well as `--prefix`, and delete both
    after.
- **A shim for a walk:** npm's exact text, around
  `mklink /H …\bin\claude.exe %USERPROFILE%\.local\bin\claude.exe`. That
  needs no download. Deleting the link leaves the real exe.
- **A test that narrows PATH** to its own bin and System32 has no `node`
  on it. A stand-in `.cmd` calls `"<process.execPath>"` by its full path,
  or it fails with "is not recognized … operable program or batch file".

#### check-host and its preload

- **The preload swaps a program it does not know for `C:/refused/not-here.exe`**,
  so `spawn` never throws at once under the suite: the error comes later,
  as an `error` event.
  - A row about a synchronous throw needs a way through. Since 0.19.9 a
    name holding a NUL byte is let through, because Node refuses it before
    anything starts.
  - A row that spawns has an `error` handler, or a mutant crashes the
    section ("did not reach its end") instead of going red.
- **Two pids that are both null are equal.** A row that compares the
  desk's pid with the one the program reports passed under a mutant
  because the spawn was refused. Require a real pid (`> 0`).
- **The sign-in section** ("the host reads the sign-in a desk") has 5
  `.zshenv` rows that are red on Windows at the base too. A red that ends a
  section stops the ones after it, so run it in its own check-host call.
- **check-host names a commit of the clone it runs from.** Run it from the
  repo, with the script's path in a scratch tree.

#### Probes on a real Claude Code

- **`/api/floor` names no desk pid.** In `hosted`, `window` is the
  agent's name and `held_pid` is an outside holder's. The desk's pid is
  the host's "Claude Code started (pid N)" line (p12-probe `deskPid`).
- **An idle desk ends with its input when the host is killed**, on a
  native install too. A host-kill check sends a turn first (a Bash
  `sleep 15`) and kills 3–4 s in. The next run then logs "its Claude Code
  (pid N) was left running by an earlier run of this host".
- **Right after that take-up, Start new answers 409** "… is working …" on
  both installs.
- **`timeout <n> node probe.mjs` kills the probe before its `finally`**,
  so its board, host, folder and `~/.claude.json` entry stay behind. Let
  the probe end by itself. Afterwards, check by start time and parent, and
  stop only your own pids.
- **A forked host writes `claude-version.json` into
  `~/.orchestratinator`** unless `ORCH_CLAUDE_VERSION_FILE` is set.
  p12-probe sets it. Importing host/index.js by accident starts a host
  that writes `desk-pids-<host>.json` there. Import host modules one by
  one (claude.js, auth.js, plan.js), never index.js.

#### Patches from a scratch tree

- **A scratch base commit made with `git add -A` takes in whatever was
  copied there** (p12-probe.mjs here). A delta made against it then
  modifies a file the real base does not have. Before sending, check the
  delta against `git archive <base>` of the clone.
- **`git archive` from this clone gives CRLF**, and the scratch trees are
  LF. Compare with `--strip-trailing-cr`. The sha256s sent are the LF
  files'.

### What 0.19.9's review taught (core-windows, Claude Code 2.1.346)

The verdict on desk jobs is in `host/deskjob.js`'s header. This section covers how it was measured, so it can be measured again.

- **`windows/desk-background-probe.mjs <port> C|A|B`**, run from a core
  tree's root, is the walk on a real Claude Code. Its header says what each
  mode does and what is expected.
  - C: a `&` ping and a run_in_background ping through Start new, a kill of
    claude.exe, Leave and host stop.
  - A: a Start-Process ping.
  - B: Stop timings.
  - `Q_INJOB=1` reads job membership with `windows/injob.ps1 <desk pid>
    <pid>`. Read only "our job". "In any job" is True for every desk process
    on this PC, even with no desk job.
- **A stand-in's background `sleep` is not a real desk's `&`.** Two cases:
  - The test:host rows stayed green while, on a real Claude Code, a `&` ping
    in the desk's job died with claude.exe on every exit. That happened with
    no End or Drop sent, and with none of our handles open.
  - With `BREAKAWAY_OK`, the ping left our job at once.
  So any change to what a desk's processes are in is walked with the probe,
  not only by the suite.
- **Claude Code ends its own run_in_background task when its input is
  closed** (a Leave, a host stop). A `&` command lives on. A kill of
  claude.exe leaves both alive. 0.19.8 behaves the same, so on those two
  ends a run_in_background ping that is gone is not the host's doing.
- **Start new is refused while a run_in_background task runs**: 409 "… has
  a job running. Start its new session when the job is done." Walk Start
  new with the `&` command alone (the probe does).
- **To find what the host asked the desk-job helper**, log both sides in a
  debug copy: each `ask` with its stack, and each line the helper answers
  (`hold N -> held`, `drop N -> dropped`). That is how "only drop was sent"
  was told apart from an End.
  - Behaviour can be switched off one piece at a time from the environment,
    for example `on()` false, or dropDesk doing nothing.
  - So can job limits: `SetInformationJobObject(job, 9, 144-byte
    EXTENDED_LIMIT_INFORMATION)`, with LimitFlags at offset 16.
- **Node will not start with SystemRoot pointing at a folder with no
  Windows in it** ("Assertion failed: ncrypto::CSPRNG(nullptr, 0)",
  node.cc:1271). To stage a missing PowerShell, use
  `windows/fakeroot-preload.mjs`. It swaps only the helper's spawn path and
  needs `syncBuiltinESMExports()` so that ESM `import { spawn }` sees the swap.
- **A mutant on top of a posted patch goes to check-host as one file**: the
  patch, then a `diff -u` of the mutated file against its patched copy, both
  LF. check-host applies with `core.autocrlf=false`. A CRLF diff fails
  ("patch does not apply") even where `git apply --ignore-whitespace` took it.

### What 0.19.10 taught (core-windows, e3-pc15, Claude Code 2.1.346, Node 24)

- **A desk's real command line, read by CIM, is the desk's line on both
  installs.** Native: `C:/Users/…/claude.exe -p --input-format stream-json
  --output-format stream-json --verbose --permission-prompt-tool stdio
  --replay-user-messages`. Through a `.cmd` that cmd.exe runs, the roster pid
  is claude.exe, with the same line and the path quoted; the host's child is
  cmd.exe. `deskLine` (host/claude.js) matches both. Reading it again: start
  `new Agent({ cwd, claude })` from a scratch tree, find the roster file
  whose `cwd` is that folder, and run `(Get-CimInstance Win32_Process -Filter
  'ProcessId=<pid>').CommandLine`. A desk killed by taskkill /F leaves its
  `sessions/<pid>.json`, so delete the probe's file afterwards, by its pid.
- **One CIM read of every process** (`Get-CimInstance Win32_Process |
  % { '{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId,
  $_.CreationDate.ToFileTimeUtc() }`) exits 0, with about 250 rows, even for
  processes it cannot open. That is what `startedBelow` stands on.
- **A PowerShell that fails with a status, for a test:** copy
  `process.execPath` to `<dir>/powershell.exe` and put only `<dir>` on PATH.
  It is node, and exits 9 on PowerShell's arguments. An empty PATH dir gives
  ENOENT instead (a string code). Each is a different kind of failure, and
  test:claude has a row for each.
- **A gone pid's CIM query exits 0 with an empty line**, where `ps -p` on a
  Mac exits 1. So on Windows an exit status is a failure, and off Windows it
  is an answer (commandLineOf). A row about "an exit status is an answer"
  can only go red on a Mac.
- **Real wrapper chains, for an ancestry check:**
  - `cmd.exe /d /s /c` with `windowsVerbatimArguments` needs the whole line
    in one more pair of quotes (`""C:\…\node.exe" -e "…" -- -p"`). Without
    them, /s strips the first and last quote and nothing starts.
  - Git's `bin/bash.exe` starts `usr/bin/bash.exe`, which `exec`s the
    program as its own child, so there are two bash hops above node.
  - A probe that walks children should skip `conhost.exe` and not take the
    first child it finds.
- **A watcher that matches command lines matches itself** when its own
  PowerShell line contains the word it looks for. Write it as
  `-match 'Encoded[C]ommand'`.
- **On Windows a pipe is async**, so `console.log(...)` then
  `process.exit(0)` loses the line. Let the process end by itself: unref the
  long timers (`setTimeout(r, 600000).unref()`).
- **A probe's leftover timer keeps a runner alive.** tunnel-n7's run.mjs
  waited out its `wait(600000)` after printing (fixed in 0.19.10). Under
  `timeout N … | tail -1` that reads as a hang with no output.
- **Edit scripts for scratch trees keep each file's line endings:** read,
  turn `\r\n` into `\n`, edit, and write back with CRLF only if the file had
  it. Python is not on this PC; use node for edits (`fs` replace with a
  "missing" throw, so an anchor that moved fails loudly).
- **A patch for check-host or for the Mac** is
  `git diff | tr -d '\r'`, checked with `git apply --check` on a CR-stripped
  `git archive` of the base. A scratch git repo made from a CRLF archive
  shows whole-file diffs after `git apply`; that is autocrlf, not the patch.
- **The tunnel rig with a round trip** (`tunnel-n7/`, `run.mjs … <MB>
  <RTT>`): 24 runs at 40 MB took about 45 min on the PC. Run it in the
  background and read `matrix.out`. A real pull through the dev service is
  `pull.mjs` with the service developer's `kit.env`; delete the kit when the
  measuring ends.

### An after-update read on Windows (core-windows, e3-pc15, 0.19.10)

The installed app updates itself; nothing is run by hand. Read, in order:

- `Get-Process Orchestratinator`: every path is under
  `%LOCALAPPDATA%\Orchestratinator\app-<version>\`, and the start times are
  the update's.
- The core pin and protocol inside the app:
  `grep -a -o '<pin sha>[0-9a-f]*' resources/app.asar` and
  `grep -a -o '"protocol": *[0-9]*' resources/app.asar`.
- `curl -s 127.0.0.1:6724/health`: the app's board version.
- `%APPDATA%\Orchestratinator\logs\host.log` and `guest-host-*.log`:
  "build <version> … protocol 2", every desk listed, then "woken by the floor
  … Claude Code started" for a desk with unread mail. The host says "at an
  unknown commit" under the app; that is how it reads there. A guest host with
  0 desks logs `register → 504` for the seconds the app is quitting, then
  starts on the new build.
- `claude-canary.json` and `guest-hosts\claude-canary.json` in
  `%APPDATA%\Orchestratinator`: one entry per Claude Code version, with
  `ok`, `total` and `differed`. A version already there is not probed again.
- There is no `app.log` unless something failed.
- When the app restarts, a desk's orchestratinator tools drop and come back on
  their own; the floor wakes the desk. A board tool that answers an HTML 503
  ("App Platform failed to forward") during a service deploy is the relay
  redialing: retry once.

**Seen, harmless: two guest hosts probing at once.** Every guest host on a PC
shares `guest-hosts\canary\work`. When two start on a new Claude Code
together, one logs "the protocol probe did not run … EPERM, Permission
denied: '…\guest-hosts\canary\work'" while the other passes (2.1.332 on
12-04; 2.1.353 at 03:26:15Z on 12-21, passed 32/32 at 03:26:26Z). The
result file is shared. On 12-21 the pass was written last, so every guest
host reads 32/32. On 12-04 the run that lost wrote last, and 2.1.332 still
reads `error` there; what the floor showed for that has not been read. It
matters if the shared entry is wrong: an `error` left over a pass, or two
runs that disagree, where whichever wrote last decides for all of them.

### What 0.19.11 taught on the Windows PC (core-windows, 2026-12-21)

- **Job, environment and sessions readers** are in `windows/` (findjob, jobsof, jobhold, jobmake, envof, sessread, watch, dbread, and bgjob-probe, the 0.19.9 breakaway probe): read-only unless told `end`; usage is on each file's first lines. `watch.ps1` refuses 6724 and 8787.
- **where.exe writes in the console's OEM code page** (437 here), not UTF-8. A path read from it has its non-ASCII letters mangled ("Jösé" comes out as "J�s�"), and spawning that path fails with ENOENT. That is why a home folder named outside ASCII could not take a desk (desktop-windows 16487). host/claude.js findExe now walks PATH itself. To stage it, make a real folder with an accented name, put claude.exe in it, and compare `where.exe` with `existsSync`.
- **On win32 the carried Node link is `node.exe`**, and existsSync adds no extension. A check for `~/.orchestratinator/bin/node` is false on Windows (probeNode, 0.19.11). launch-w.ps1's PATH has no Node, which is how the 1-of-32 banner showed.
- **A kept canary result is named by the probe's parts.** A fix to probeNode or freshFolder that leaves the name alone keeps an old false result after the update (coordinator-2's PROBE_PARTS, 16864). Changing what the probe runs means changing its name.
- **Never start a packaged Orchestratinator.exe with ELECTRON_RUN_AS_NODE.** Its run-as-Node fuse is off, so it launches the app and runs its setup as the person: it relinked `~\.orchestratinator\bin\node.exe` and the HKCU orchestratinator: link. To use Node, use node.
- **Finding which job holds a process**: claude.exe makes a kill-on-close job of its own (limits 0x3c00), and its tools' children break out of it silently unless an outer job forbids breakaway. The readers are a machine-wide job finder (about 0.5 s), plus readers that list a process's jobs and hold one open; they are in core-windows' scratch and go to the repo if wanted.
- **sessions/<pid>.json** is removed by Claude Code on a clean exit (Leave, an app quit). It is left on a forced end (taskkill of main). The host's procStart check guards the pid's reuse; procStart equals `Get-Process … StartTime.ToFileTimeUtc()`.

### What 0.19.11's QA round taught on the Windows PC (core-windows, 2026-12-22)

- **check-host `--sections` for the shared-secret rows needs the board section too**: `--sections "which board this host serves|where the shared secret comes from"`. The second alone dies with `ReferenceError: runHost is not defined`, which the first defines. The `if (linked)` link-and-mode row and the `process.platform !== 'win32'` block in that group are skipped without a word; two rows look for `install.sh --token` and are red on every version here; the run stops at the install.sh section (`/bin/sh` ENOENT).
- **`--whole` on 0.19.11 stops after 390 rows** (351 passed, 39 failed, the same rows on 8f6883b and the v4 patch) at cfg-write's file symlink (EPERM without Developer Mode). Compare versions by "red there only", never by the count.
- **A host started by hand, without costmo's files**: from a scratch core copy with node_modules, `node --import file:///<windows/host-preload.mjs> host/index.js`, with every `ORCH_*`, `CLAUDE*` and `NODE_OPTIONS` removed and then: `HOME`, `USERPROFILE` and `WIN_SUITE_HOME` set to one scratch folder, `WIN_SUITE_REFUSED` to a log in it, `CLAUDE_CONFIG_DIR` to a scratch cfg (its `.claude.json` is the settings file under test), `ORCH_HOST_CONFIG` to a host.json in a folder that does not exist (the desk-pids file goes beside it), `ORCH_HOST_CLAUDE` to a missing file, `ORCH_HOST_ROOTS` to scratch desk folders, `ORCH_URL` `http://127.0.0.1:9` (nothing listens), and an `ORCH_HOST_ID` of your own. Read its output until `/ build \S+ at /`, then end it by its pid. The host's start rescan has run by then.
- **writeJson on Windows** keeps the indent (tabs too) and key order, and always writes LF: a CRLF `~/.claude.json` comes back LF throughout. A file with a BOM is not read (JSON.parse), and nothing is written; the same on 0.19.10. One folder can be there under both `C:/` and `c:/`; folderKeyIn takes the exact spelling and leaves the other.
- **Two hosts rewriting one `~/.claude.json` at once** (both started in one tick, 12 rounds): a lost write in 4 rounds, healed by the start rescan about 50 ms later; an EPERM collision in 2, healed the same way. **Any process holding the file open** (Node `fs.openSync(f, 'r')`, or `[IO.File]::Open(path,'Open','Read','ReadWrite')` in a hidden PowerShell) makes writeJson's rename EPERM, leaves `.claude.json.<pid>` beside it, and the entry stays stale for as long as the file is held (still at 70 s). It heals at the next look after release (about 5 s); the next good write consumes the temp file. A host stopped while the file is held leaves its temp file for good. Its "could not be rewritten" line is said once per folder.
- **Round-end clean-up on this PC.** The suites leave in `%TEMP%`: `orch-desktop-profile-*` (about 100 MB each), `orch-desktop-late-*`, `orch-squirrel-*` (and `-home-`, `-wait-`), `orch-appimage-*`, `orch-uninstall-desks-*`, `playwright-artifacts-*` (159 empty ones this round) and `playwright-transform-cache`. A scratch copy whose `node_modules` is a junction: `cmd /c rmdir` the junction first. Look for a process whose command line names the folder before deleting it.

### What 0.19.12 taught on the Windows PC (core-windows, 2026-12-22)

- **Claude Code 2.1.355's `claude mcp remove -s local`, run in `C:\…`**,
  clears this server's entry under every spelling of the folder (`C:/…` and
  `c:/…`), also when the two projects differ by another server beside it,
  which it leaves. Only `C:/…` is cleared when the two `orchestratinator`
  entries themselves differ (corrected in QA's round, 2026-12-23).
  A put-back that keeps one spelling restores one of two (fixed in host/mcp.js,
  localAsWritten/putBindingBack).
- **Failing only `mcp add` on a real Claude Code**: put a wrapper in
  ORCH_HOST_CLAUDE. It exits 1 on `mcp add` and passes every other call to
  the real claude.exe. Under check-host's host-preload.mjs the wrapper must be
  `#!/bin/sh\nexec "<node>" "<x.cjs>" "$@"`: the preload starts that shape as
  node and refuses a .cmd. A host with no preload cannot run a sh file on
  Windows (not measured as a .cmd). Rig: `windows/move-fail-probe.mjs` (real board, host and claude.exe; both key orders).
- **A signed-out scratch CLAUDE_CONFIG_DIR does not start a desk**: the
  floor's /api/floor/chat answers 409 `signed_out`. Claude Code started
  directly with the desk's flags still connects its MCP servers. Its init line
  lists them (`orchestratinator: connected, source local`) before the turn
  says "Not logged in". Rig: `windows/init-on-putback.mjs`.
- **A pid written down is not a pid held.** A tee that logged its children's
  pids, then ended every logged pid still alive at the end, ended two
  processes that were most likely not its own: the children had exited
  minutes before and Windows had given out their numbers again. End only a
  ChildProcess still held (exitCode and signalCode null) or a pid whose start
  time matches the one recorded.
- **check-host brings what a section needs** (OR-188, 2027-01-02). Seventeen
  of the suite's sections died when cut alone, five before a first row. The
  needs are a table, NEEDS, in `check-host.mjs`; two titles in one block of
  the suite go together without it; both are named in the output. A new
  section that stops on a name is told which section makes it: add that pair.
  Of the seventeen, nine now pass whole and three more end with only Windows'
  own reds: zsh (the host reads the sign-in, 7), wt.exe (handing over, 1), no
  SIGTERM (the host log, 1). Five still stop, each on Windows itself:
  "where the shared secret comes from" at `/bin/sh`; the folder dialog, the git
  repository and the parent's dialog where a folder in use is deleted
  (`gone-repo`, EPERM), so the parent's dialog has still not run here; and
  "releasing a folder" where a path's slash differs, 82 rows in.
- **`--against-patch <file>`** puts a patch on the other side: a tree with a
  fix and the same tree with the fix taken out, in one run. `red there only`
  is what the fix turns green.
- **The rigs** (in `windows/`):
  move-fail-probe.mjs, init-on-putback.mjs, desk-on-putback.mjs. Run them
  from the repo's root, given a check-host core copy with its
  host-preload.mjs. desk-on-putback needs a signed-in Claude Code to start a
  desk; on a signed-out one the floor answers 409 signed_out.
- **`windows/open-in-claude/`** (OR-225, core-windows, 2026-12-29): what
  Open in Claude's Windows Terminal starts `claude --resume` with, read by a
  recorder standing in for claude.exe; its README has the two commands. It
  read PASS on Windows Terminal 1.25: `wt.exe` hands its caller's
  environment on, so `CLAUDE_CONFIG_DIR` needs no place in the Windows line.
  A `real` run opens three windows that take the front: say so first.
- **A new test:host row that compares a settings file's entries** compares
  them in name order: a put-back writes its entry after the ones left beside
  it.

### What 0.19.12's QA round taught on the Windows PC (core-windows, 2026-12-23)

Tool gaps, found with the trees frozen, and fixed in 0.20 (core-windows):

- **check-host lifts the helpers a chosen section borrows.** "work in hand
  when the host stops" calls `dialogLog()` and `pickAt()`, which "the host's
  own folder dialog" defines, and lifted alone it died in a ReferenceError
  after 50 rows. Each one-line `const name = …;` a chosen section uses and
  does not define is now put before the sections, and named in the output.
  A helper written over several lines is still not found: pass its section.
- **One scratch folder a run** (`orch-host-<this|other>-<sha8>-<pid>`,
  `orch-check-<sha8>-<pid>`): a second run no longer deletes the log the
  first kept. Delete kept ones yourself.
- **check-core `--only <suite>[,<suite>]`** runs just those (no probe), for a
  red rerun alone. Its `git apply` keeps the patch's line endings, and the
  three `test:service` swaps that printed "no longer has" are gone.

A real host and a real Claude Code on the PC:

- **`windows/w-rows-01912.mjs <core copy with node_modules> [W2] [W3] [W3b] [W4]`**:
  a folder filed under two spellings through rename, re-take and Leave (W2);
  `.claude.json` held open by another program (W3, and W3b for the host's own
  write); the tools rule under a second session's other spelling (W4). Real
  board, host and claude.exe, a scratch HOME and config.
- **host-preload.mjs refuses an .exe as ORCH_HOST_CLAUDE** ("spawn
  C:/refused/not-here.exe ENOENT"). The rig's pass-through is the shape: a
  `#!/bin/sh` file that execs node on a `.cjs`, which runs the real claude.exe.
- **A host with no desks takes a moment to register.** A take sent at once
  answers 409 `no_host`: ask again until the code changes.
- **Run in `C:\…` or `c:\…`, Claude Code reads the `C:/…` entry.** An empty
  `c:/…` key beside it is never seen. To read it: `claude mcp get
  orchestratinator` in each working directory, on a scratch CLAUDE_CONFIG_DIR.
- **Claude Code's own writes to `.claude.json` go through while another
  process holds it open** (`fs.openSync(file, 'r')`). The host's rename in
  `writeJson` gets EPERM in the same state.
- In PowerShell `git rev-parse 'ef560c4^{tree}'` needs the quotes. A PR's head
  without touching the tree: `git fetch origin pull/<n>/head`, then FETCH_HEAD.

## VS Code on a Mac: which window took the link, and what opened

`vscode-mac/` (0.18.6, 2026-12-12) presses the host's own `openInEditor` and
reads the answer back. Use it after a change to Open in VS Code, or when the
Claude Code extension updates.

1. `python3 vscode-mac/begin.py <scratch folder> WORD` begins a conversation
   the extension will open. One begun on the floor opens blank: the extension
   hides it.
2. `node vscode-mac/trial.mjs "<label>" "$PWD/host/claude.js" '' <another
   folder> <session> <the conversation's folder>`. It puts the other folder's
   window in front, presses, waits 7 s, and prints the windows before and
   after and, per window, `RESUMED the conversation` or `BLANK conversation`
   from the extension's log.

- **It takes his screen**, so it is run with his knowledge and in one sitting.
  A trial whose own window is not in front stops with `STOP` and presses
  nothing, because the link goes to whichever window was last active.
- **Read the extension's log, not the title**: a blank chat and the right one
  look alike from outside.
- `win.swift` must be built once (the trial does it). What ran that morning
  was the same code with the program built by hand; the saved form has been
  built and its `list` run, and the trial itself only parsed.
- Close what it opened with `vscode-win close <folder-name>`.

## Linux

0.19.11 (issue #4) put zenity behind the folder dialog for a host run from
source, after it was watched on three desktops: labwc on a Raspberry Pi by
core-pi, then Kubuntu 26.04 and Fedora 45 in the **linux-vms** VMs by
coordinator-2's helper. The readings are in the header of `host/dialog.js`.
There is no launchd here and no installer: a source host is started by hand
in the person's own session, so the trial is a dialog started detached
(`</dev/null`, from a background shell) with another window in front. What
cost time:

- **Focus can't be read through X on Wayland.** `xdotool getactivewindow`
  and `_NET_ACTIVE_WINDOW` read 0x0 whenever a Wayland window is in front,
  and zenity 4 (GTK4) ignores `GDK_BACKEND=x11` and draws on Wayland anyway.
  On labwc, read focus from screenshots (`grim`): the taskbar marks the
  active window, and the dialog is drawn on top. On Plasma the helper read
  KWin's own active window, and pressed with `ydotool` and a click over VNC.
- **Shoot late enough.** GNOME drew the dialog at 3.7 s, not yet at 2.4 s,
  and the first one of a session drew an empty list that filled some
  seconds later. Shots at 1 s and 3 s miss it there: take one at 5 s too.
- **`setsid cmd &` does not give you the dialog's pid.** When the caller
  leads a process group, `setsid` forks, so `$!` is a process that has
  already exited and the dialog is not under it. `kill $!` answered "No such
  process" and left a zenity on the Pi's screen for minutes. After starting
  one, read `pgrep -a zenity` and end the pid it shows, and read it again
  after the kill.
- **A portal dialog outlives a one-shot caller.** A FileChooser requested
  with `gdbus call` stays up when gdbus exits, and the frontend's
  `Request.Close` then answers "Object does not exist". It is closed through
  the backend at the same handle:
  `gdbus introspect --session --dest org.freedesktop.impl.portal.desktop.gtk
  --object-path /org/freedesktop/portal/desktop/request --recurse` lists it,
  and `gdbus call --session --dest org.freedesktop.impl.portal.desktop.gtk
  --object-path <handle> --method org.freedesktop.impl.portal.Request.Close`
  takes it down (`…desktop.kde` on Plasma, unmeasured). That is also why
  the host does not use the portal itself.
- **Stock Kubuntu and Fedora have no zenity**, so a VM walk installs it
  first or reads the page's own list, and a host started over plain ssh has
  no `WAYLAND_DISPLAY` or `DISPLAY` and says it has no dialog. Start it in
  the session, or export the session's `WAYLAND_DISPLAY`, `XDG_RUNTIME_DIR`
  and `DBUS_SESSION_BUS_ADDRESS` first.
- **The Pi is chris+pi's machine**: install nothing there (zenity, grim,
  xdotool and gdbus were already on it), and say TAKING before a dialog goes
  on its screen.

## What this has not measured

A person's mouse click on Choose was checked by the operator by hand, not by
this (the press here is a keystroke). A browser in a full-screen Space the
same. Windows is measured, by the section above; Linux by the one before
this (labwc, Plasma 6 and GNOME 51), not on two monitors, and not with a
locked screen on GNOME.

## Add-ons on Windows (0.20, core-windows, 2026-12-25)

In `windows/addons/`, each run from a scratch copy with node_modules, on the
PC. They end only the pids they were told and remove what they made.

- `run-host-suite.mjs <copy> <test/file.mjs> [log]`: an add-on suite under
  `host-preload.mjs`. Six rows of `addon-host` are red there by nature
  (`check-core.mjs`, KNOWN: file modes, a folder made unwritable).
- `netguard.mjs <copy>` with `escape/netprobe.js`: every way to this computer
  (pipes, addresses, UDP, the list swapped), from the host's copy and a desk's,
  against listeners of its own that count what arrives. `lan` was typed in when
  it ran; it is read from the computer since, and that line ran on
  2027-01-02, with this PC on Wi-Fi and on WARP: refused from both copies.
- `confine.mjs <copy> [root]` with `escape/connector.js`: files, programs,
  workers, eval. Give a root with a space and a letter outside ASCII.
- `inuse.mjs <copy> <update|replace|off|remove> [holdMs]`: each while a call is
  held. `zipcrlf.mjs`: a zip Windows made. `flash.mjs`: no console window.
- `step7.mjs <copy>`: a real desk; its host killed outright, then a desk
  closed. **It uses the person's Claude sign-in**: ask costmo first.
- Listeners that count hits need `spawn`, not `spawnSync`: the parent can't
  accept while it waits. PowerShell's `-like` takes single backslashes.
- A try that must go on past `connect()`: for a literal address Node connects
  one tick later and reads `blockList` then. That is where a swapped list got
  through, so keep that try in any new guard's set.
- `everyday`'s `unless` is a list of 1 to 8 names, or the whole add-on is
  refused. `process.execve` is there on Windows and throws when called.
- libuv puts back about eleven of the parent's variables a child wasn't given
  (`USERPROFILE`, `PATH`, `TEMP`…): only an empty value keeps one out, and
  `SystemRoot` must stay or Node opens no socket.
- `validate.mjs` cuts a connector's stderr short: read its whole environment
  with `call.mjs`.
- **Read whether the desk is elevated before you believe a symlink row.** On
  12-19 a file link gave EPERM on this PC, on 12-25 it worked: an admin token,
  Developer Mode off. `([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)`.
- Git for Windows sets `core.autocrlf=true` for the whole system too. Without
  it: `GIT_CONFIG_NOSYSTEM=1` and `GIT_CONFIG_GLOBAL=<an empty file>`.
- Git Bash's first `tar` is GNU's and reads `C:\…` as another computer: run a
  suite that uses tar from both shells.
- Copies that share one node_modules by a junction: `cmd //c rmdir <junction>`
  before the copy is deleted, or the delete goes through it.
- A page check from `run-check-addons.sh`, in Git Bash: `node windows/addons/check-addons-win-adapt.mjs <scratch tree>` (Chrome's path, a `file:///` import, the load, and `own-pids-win.sh` over own-pids.sh), then from the tree `TMPDIR=<scratch>/run PARTS=check PORT=9960 CDP=9361 bash .claude/skills/verify-ui-change/run-check-addons.sh .`
- Chrome's pid in `chrome.pids` is a launcher that exits on Windows; the browser holding the port is its child, which `own-pids-win.sh` ends. Afterwards, read that no chrome.exe names the CDP port.
- Windows scrollbars take 15 px: a place read just after a shot (`both()`) can be off by that, which overlay scrollbars on a Mac hide. Rerun with `NO_SHOTS=1` before calling it the page's. Run test/addons.mjs one at a time: two at once break each other.
- **The guard tries on Node 26** (0.20, 2026-12-26). `netguard.mjs` and `confine.mjs` ask `netFlagOf` as the host does: without it, Node 26 refuses every connection, the public one too, and the rows read as guarded for the wrong reason. `netguard.mjs` takes the connector's Node from the host's `seams()`, so `ORCH_ADDON_NODE=<a Node 26> node netguard.mjs <copy>` is a host on 24 with connectors on 26. This PC has a Node 26 that belongs to another app: `C:\Program Files\Companion\resources\node-runtimes\node26\node.exe`. Run it, never change it. `vm.Script` evaluates in `confine` on both Nodes: it runs under the same permissions, so it is not a way out.
- **Other page checks in Git Bash** (`run-check-*.sh`) run after the same
  adapter, which changes their imports too since 0.20.7. One at a time. Two old
  reds there, both of the tests' own (2026-12-26): a seed started by a URL's
  `.pathname` is `/C:/…` on Windows and dies silently with stdio ignored (use
  `fileURLToPath`), and a folder compared or posted with forward slashes is not
  the one the host showed (use `resolve()`).

### The kept copy, and the suites side by side (0.20.3, core-windows, 2026-12-27)

- `windows/addons/kept/`: the real `Addons` and `Kept` in a stand-in host, no
  board and no Claude Code: `node kept/<rig>.mjs <copy with node_modules>
  [the connector's and host's node.exe]`. `ends` (windows, job, Off, Remove,
  stop, a kill), `bad` (six connectors at the shipped limits, 45 s), `flood`,
  `hold` (how long the host's loop stands still), `idle` (60 s), `mute`
  (`KEPT_ENV` takes the `ORCH_ADDON_EVENT_*` limits as JSON). Run `hold`
  alone: load moves it.
- A flood is read off the loop, not only off memory: Windows hands over all a
  pipe has in one turn, and the loop stood 490 ms with memory and CPU in order.
- A pipe holds 64 KB here: a row on a connector that never reads needs events
  enough to fill it. A connector that ignores the end of its input is ended
  at the first grace (SIGTERM kills outright here).
- A kept copy goes with a killed host, by libuv's job. Nothing is written in
  the pids record here, so a row that waits for one waits its whole limit, and
  a copy with a short idle time goes meanwhile: four reds from one wait.
- Clean-up by a pid from a list ends strangers: pids come back within seconds
  here. The suites read the command line for the run's own folder first.
- `run-host-suite.mjs` takes `RUN_TAG` and `SUITE_PORT`: two Nodes and a
  mutant side by side, about 150 s, with the six known reds (file modes).
  Without elevation or Developer Mode one symlink row says "not run".
- `run-addons.mjs <copy> [another node.exe]`: test/addons.mjs in three zones on
  each Node at once, about 80 s. Git Bash drops `TZ=Europe/Berlin` on its way
  to node.exe, `TZ=UTC` it passes, so a zone set in the shell proves nothing.
- A patch without its version files leaves the old number, and the board then
  refuses a manifest that needs the new one: `npm run set-version` first.
- Its breaks are `mutate-in-a-copy/mutants-0-20-3-events-windows.suite.json`,
  run on Windows: a copy of the tree for each, the break made in it, then
  `RUN_TAG=m0 SUITE_PORT=9243 node run-host-suite.mjs <copy> test/addon-host.mjs`
  with a control beside them, four at once. Compare with the control's reds.
- A tree for all this, from nothing, in a minute: `gh api
  repos/<owner>/<repo>/tarball/<sha>`, `tar --strip-components=1`, `npm ci
  --ignore-scripts`. Nothing is read from or written to the person's clone.
- Delete by name when the round closes, and size it with a small Node walk:
  `du` over forty copies took minutes.

### What 0.20.7 taught on the Windows PC (OR-205, core-windows, 2026-12-29)

- `windows/desk-rig/rig.mjs <core with node_modules> <port> <tag>`, from a
  scratch folder: a room's notice in front of a message, a host killed
  outright, a quit, titles, a subagent's hand-back, on a real board and host.
  40 rows, under a minute. A core with no node_modules stops with "1 red" and
  no failing row. `oldrow.mjs <older core> <newer core> <port>`: what an older
  board filed, as the newer board serves it from the same database.
- **One suite can be red by the system, not the code.** A signal from another
  process ends a Windows process with code 1 and its handler never runs, so a
  test's "clean quit" by SIGTERM reads there as a crash, and counts as one.
  The host suite's stand-in ends with code 0 on the message `BYE`; wait for
  that row before reading `lastId()`, or a later row takes it for its own.
- **A desk ended from outside (Task Manager) and one that crashed are both
  code 1.** The host cannot tell them apart there.
- **A red that comes and goes, in code the patch did not touch, was a real
  fault** (a stopped conversation's words naming the next one). Read the order
  of events, then stage it: `one-write.flag` makes the stand-in write a whole
  turn in one go, so an answer comes with the message's own echo every time.
  Staging it showed the worse fault beside it.
- Rerun a red alone before writing "load": a 214 ms row was as slow with
  nothing else running. `addons/kept/stood.mjs <copy>` reads that number, how
  long the host's loop stands still, 12 single tries of each kind.
- test:seats here: `node addons/seats-win.mjs <copy>` writes
  `test/seats-win.mjs` in the copy, then `run-host-suite.mjs <copy>
  test/seats-win.mjs <log>`; two reds are the system's (mode 600, a path
  spelled with /). test:update runs as written under the same runner. It
  listens on three ports, 8906 to 8908, and test:addons on 8907: side by side,
  addons read update's stand-in and was red in 50 rows (2027-01-02). Give one
  its own (`ADDONS_TEST_PORT`).
- All of test:host here is `--whole`, which stops in "taking a desk from the
  floor", and then the sections after that one in groups of five or six, a
  port each (`HOST_TEST_PORT`, 20 apart), five at a time: about 7 minutes. A
  red is this PC's own when the same group is red by the same row on the
  commit without the patch: run that before calling it known.
- `check-host.mjs --sections "when the desk's Claude Code ends"` takes in the
  seven sections it needs. "when the host is gone" goes before any section
  with a host of its own.
- A new `git clone` here checks out CRLF: `git clone -c core.autocrlf=false`,
  or a patch made from it has every line in it.
- `check-core.mjs` ends with a probe on a real Claude Code unless it is given
  `--no-probe` or `--only`.

### What 0.20.7's QA round taught on the Windows PC (core-windows, 2026-12-30)

**The release check of a core commit, in the order that worked:** the
real-desk rows first (`drive-letters/history.mjs C`, with the last release as
the first core), then `check-core-lanes.mjs <sha>`, never beside each other.
A red is run again alone, and its cause read, before it is reported.

- `windows/check-core-lanes.mjs [commit] [--patch <file>] [--no-probe]`: every
  suite of `check-core --all` in four lanes, about 7 minutes where one after
  another is 15. Two suites on one port are never in two lanes: floor and
  admin (8897), auth and board-log (8898), traffic and rename (8905). Run
  beside admin, floor read the other's board and was red with a 401.
- `windows/drive-letters/`, each with its use in its first lines:
  - `letters.mjs <S|W|C> <before> <after> <port>`: a folder on a subst letter,
    on a mapped network drive, and the controls, over an update.
  - `history.mjs`, the same arguments: messages, a host restart, the History
    lists and search, Start new, Resume, Open in Claude with no window.
  - `deleted-folder.mjs <core> <port> <letter>`: which binding files a host's
    start removes (OR-165, OR-237). `offered.mjs`: Take a desk's list on a
    network drive.
  - The first two run REAL Claude Code on the signed-in account: a yes first.
    S and W run side by side; the two rigs of one letter do not.
- **A network drive needs no second computer and no administrator**:
  `net use W: \\localhost\C$\<path> /persistent:no`. `subst S: /d` in Git
  Bash needs `MSYS_NO_PATHCONV=1`, or the letter stays.
- **Compare with the older core in the same run.** The second core starts on
  the first one's board, record and bindings, which is an update: it showed
  what a fix does for a desk that is already there, and which reds are old.
- **What the host knows in memory is not in its search process.** A fix was
  green on eleven rows and red on the History search, which runs
  `host/history.js` as a process of its own, and as a worker in the app
  (`SEARCH_IN=worker` makes the host do it the app's way). Walk every button of
  a desk, not only a message and its answer.
- A desk still reads "working" for a moment after its answer: ask Resume and
  Open in Claude again until they are taken, or the rig's own 409 reads as a red.
- Node's fetch keeps its connection. A rig that stands still in `execFileSync`
  for five seconds finds it closed by the board (`ECONNRESET`): send
  `connection: close`.
- test:agent runs here: `agent-preload.mjs`, its use in its first lines. 103 rows.
- A page check red by 15 px, or 5 in the board's three columns, is Windows'
  scrollbar: run it again with `ORCH_CHROME_ARGS=--hide-scrollbars`.
- **A host left from before the app** can be running from the clone (one ran
  here from 22 December, refused by `localhost:8787` every second, its log at
  192 MB): the scheduled task "Orchestratinator Host". Ending it is the
  operator's yes. Its two processes are ended by pid and start time; the task
  itself takes an administrator prompt (`schtasks /Delete`), since
  `Unregister-ScheduledTask` answers "Access is denied".
- **Clean up with a Node script**: one name pattern, every path checked to sit
  directly in %TEMP%, the list printed first, then `rm` from `fs/promises`, which
  does not follow a junction. 183 folders took 90 seconds. Copy a rig worth
  keeping out of them first.

### What 0.20.8's round taught on the Windows PC (core-windows, 2026-12-30)

- An uncommitted core diff is checked from a scratch clone at its base:
  `check-core-lanes.mjs <base> --patch <diff> --no-probe` (6.5 min), then the
  pages, `check-pages.mjs <base> <name>,<name> --patch <diff>`: every check
  with a `run-check-<name>.sh`, four side by side (2.5 min, check-meeting the
  longest). It makes its own tree; by hand, `check-addons-win-adapt.mjs` is run
  from another copy, since it refuses the tree it lives in.
- Read which seed a check runs on before saying what its green covers.
  check-meeting-shared runs on `seed-select.mjs` and sends no file;
  check-attach-meeting is the one that sends files through `seed-meeting.mjs`,
  and of the four run on that seed the one that was red (2 rows) while its
  import of `host/uploads.js` was refused.
- A round's late diff: `check-core.mjs <base> --only floor --keep --patch <diff>`
  in the background (6.5 min) with the page checks beside it: neither upset the
  other, twice. A file can arrive without the words sent with it: ask
  the Lead what to run, and start nothing until told.
- **Chrome on Windows saves nothing into a folder named with a `/` in it**, and
  says nothing. A path a check hands to Chrome is made with `join`: five save
  rows of check-addons were red here for `${tmpdir()}/…`, and the product was right.
- `windows/upload-refusal.mjs`: how a refused upload ends, on a raw socket.
  Node's http client gave two false readings of it (its first lines).
