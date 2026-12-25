/**
 * The folder picker: one function, with each operating system's own folder
 * dialog behind it.
 *
 * "Take a desk" asks which folder an agent lives in, and the person answering
 * is sitting at the machine this host runs on — so the question is put to
 * them in the dialog they use for every other folder, not in a list the page
 * draws one level at a time (which is what it was, and what a host with no
 * backend here still gets).
 *
 * macOS is the one backend, and it is the one it is because of what was
 * measured, not what was reasoned (2026-10-01, macOS 26.6.2, a throwaway
 * LaunchAgent with this host's own plist shape, the frontmost app read every
 * 0.6 s). The question was whether a dialog opened from a background service
 * comes to the front at all, and "is drawn" turned out to be a different
 * answer from "is in front of the person":
 *
 *   - AppleScript's `choose folder`: drawn above every ordinary window (the
 *     panel sits at window level 8) and never focused — the browser stayed
 *     frontmost for the whole 12 s watched.
 *   - `activate`, then `choose folder`: the same. frontmost=false.
 *   - `tell application "System Events"` to activate and choose: frontmost in
 *     0.6 s — but the dialog is then System Events' own, so ending osascript
 *     leaves it on screen with nothing listening (still frontmost 4.5 s
 *     later), and it costs an Apple event to another app, which is a
 *     permission a machine can refuse.
 *   - osascript running the open panel itself, as an accessory app: frontmost
 *     within 1.2 s, the chosen path on stdout, focus back to the browser when
 *     it closes, and the dialog goes when the process does. No Apple event,
 *     nothing to install.
 *
 * The last is the JXA below. The two lines that make it work are the
 * activation policy and the activate call: osascript is a faceless process,
 * and one of those is not given the front for asking.
 *
 * A cross-platform dialog library was the other way to do this, and it was
 * tried rather than dismissed (same probe, same day): the one on npm that
 * runs on a Mac executes the plain `choose folder` above and stayed unfocused
 * for 20 s; the rest ship no macOS binary, no folder picker, or do not load.
 * So this is a switch per platform, by ruling, with no dependency.
 *
 * Windows is the second backend (issue #28), measured the same way
 * (pc-developer, 2026-11-20, Windows 11 26200, Windows PowerShell 5.1, the
 * dialog started from a hidden `conhost --headless` scheduled task exactly as
 * the installed host runs, the foreground window read every 0.5 s, costmo
 * watching the screen and clicking into the browser first):
 *
 *   - Windows' own IFileOpenDialog with no owner: drawn, and behind the
 *     window in front ("behind the terminal this chat is in") for 3 minutes.
 *   - Owned by an invisible always-on-top window: drawn above everything,
 *     and the window in front kept the keyboard. Visible, not focused.
 *   - That owner brought to the front first (an ALT tap and the front
 *     window's input queue attached, then SetForegroundWindow): the dialog
 *     was the foreground window 1.5 s after the start, from Chrome, and
 *     Chrome had the focus back when it closed. "In front and active".
 *   - A path with a space and non-ASCII letters came back whole once the
 *     script's output is UTF-8. Killing the PowerShell process took the
 *     dialog off the screen within 0.7 s.
 *   - Not measured: a locked screen (no window in front to take the focus
 *     from), and two monitors (which screen it opens on).
 *
 * The last is host/dialog-win.ps1, run with -File so its arguments arrive
 * whole.
 *
 * Linux is the third (issue #4), for a host run from source: the desktop
 * app's host asks the app (below), and a source host has no installer, so
 * it is started by hand in the person's own session and has its display.
 * Measured the same way before it was written (core-pi, 2026-12-21, a
 * Raspberry Pi on Debian 13, labwc on Wayland with Xwayland beside it; each
 * dialog started detached, stdin /dev/null, from a background shell, with
 * the Teams window in front; focus read from screenshots, since labwc marks
 * the active window on its taskbar and Xwayland reports no active window
 * while a Wayland one has it):
 *
 *   - zenity 4.1 `--file-selection --directory`: drawn in front at 1 s and
 *     3 s and the active window, opened in the start folder with a non-ASCII
 *     folder name in it shown whole, gone within 0.7 s of SIGTERM with the
 *     window that had the focus given it back.
 *   - The same under GDK_BACKEND=x11: zenity 4 still draws on Wayland, so
 *     the X side has nothing to say about it.
 *   - The desktop portal's FileChooser (xdg-desktop-portal-gtk): drawn in
 *     the start folder, but the request belongs to the caller's D-Bus
 *     connection, and when the caller is a one-shot `gdbus call` the
 *     frontend has nothing left to close it with: the dialog stayed up.
 *     Closing it is a client that stays on the bus, which Node is not
 *     without a dependency.
 *
 * Then walked with real presses (coordinator-2's helper, 2026-12-22,
 * Kubuntu 26.04, Plasma 6 on Wayland, this file under Node 24 in the
 * session, keys by ydotool and a click over VNC):
 *
 *   - Stock Kubuntu has no zenity, so the host said it had no dialog and
 *     the page drew its list: the fallback, as meant.
 *   - With zenity 4.2.1 installed, zenity hands the dialog to
 *     xdg-desktop-portal-kde, so the person sees KDE's own, with this
 *     host's title. KWin's active window was the dialog at 1 s and 3 s, at
 *     the top of the stack, the app's window behind it. It opens as a tree
 *     with the start folder selected, not shown inside it as GTK's is.
 *   - A folder chosen with the keys came back as its path, a space and
 *     non-ASCII letters whole. Escape and the Cancel button came back as
 *     closed, and so did PICK_TIMEOUT_MS running out.
 *   - Opened while the screen was locked: there, and in front, once it was
 *     unlocked.
 *
 * And on GNOME (coordinator-2's helper, 2026-12-22, Fedora 45 Workstation,
 * GNOME Shell 51.2 on Wayland, SELinux enforcing, this file under Node 24):
 *
 *   - Stock Fedora has no zenity either: the page's list.
 *   - With zenity 4.2.2 installed, zenity hands the dialog to the portal,
 *     which on GNOME 51 is Nautilus. It came in front, the app's title
 *     greyed, keys landing in it with no click. It took a while: drawn at
 *     3.7 s and not yet at 2.4 s, and the first of a session drew at 3 s
 *     with an empty list that filled some seconds later. It opens inside
 *     the start folder. The title is cut to "Choose the …", and there is no
 *     Cancel button, only OK and the window's ✕.
 *   - A folder clicked and OK came back as its path, non-ASCII letters
 *     whole. Return goes into a folder rather than choosing it, and OK with
 *     nothing selected chooses the folder shown.
 *   - Escape and ✕ came back as closed, as did the host's own close() (the
 *     window went with it) and PICK_TIMEOUT_MS running out. SELinux denied
 *     nothing.
 *   - Not measured: two monitors, a locked screen on GNOME.
 *
 * So the backend is zenity, found on PATH, and only with a display to put
 * it on (WAYLAND_DISPLAY or DISPLAY): a host with no zenity, or started
 * where there is no screen (ssh, a system service), still says it has no
 * dialog (`hasDialog()`), and the page draws its own list for it. kdialog
 * and yad are left out for the same reason Linux was until now: neither was
 * watched taking focus, and a dialog that opens behind the browser reads as
 * a button that does nothing.
 *
 * The one backend that is not a command is the parent process
 * (`ORCH_FOLDER_DIALOG=parent`, task #290 on the desktop channel). The
 * desktop app runs this host as a child it keeps running, and the person is
 * clicking on the floor inside that app, so the app's own dialog is the one
 * that is in front — measured in the app rather than reasoned, which is the
 * rule above: Electron's dialog.showOpenDialog, with the app frontmost, is
 * the front window within 0.5 s with keyboard focus in its file list, comes
 * back to the front with the app, and Escape returns to the app's window
 * (orchestratinator-desktop-dev, 2026-11-07, macOS 26, Electron 45.2.3,
 * frontmost read from System Events every 0.5 s for 10 s; the table is in
 * the app repo's docs/desktop-app.md, "Measured in the app"). So the host
 * asks the app and the app answers, over the port the app started it with:
 *
 *   host → app   { type: 'folder-dialog', id, state: 'open', start, message }
 *   app → host   { type: 'folder-dialog', id, path: '/…' }
 *                { type: 'folder-dialog', id, cancelled: true }
 *                { type: 'folder-dialog', id, error: '…' }
 *   host → app   { type: 'folder-dialog', id, state: 'close' }   — the host
 *                closed it (PICK_TIMEOUT_MS, or the host stopping); the app
 *                takes its dialog down and answers nothing
 *
 * The port is Electron's `process.parentPort` (a utility process) or Node's
 * own IPC channel (`process.send`, a child spawned with stdio 'ipc'), which
 * is how the host suite plays the app. A host told to ask a parent it was
 * not started with has no dialog, and says so at startup.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { accessSync, constants as fsc, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** How long a dialog may sit open before the host closes it. Somebody who
 *  walked away has not chosen anything, and a dialog nobody remembers opening
 *  is the kind of surprise this host is built not to spring. */
export const PICK_TIMEOUT_MS = Number(process.env.ORCH_PICK_TIMEOUT_MS ?? 10 * 60_000);

const MESSAGE = 'Choose the folder your agent lives in';
/* What the dialog is for decides its one sentence (0.20: an add-on's folder
   is picked with the same dialog, and was asked for as an agent's). `what`
   comes off the board's work and is never shown itself: only a name written
   here picks a sentence, and any other is Take a desk's. So a page, or a
   board that is not ours, cannot title a system dialog on this computer. */
const MESSAGES = { addon: "Choose the add-on's folder" };
export const dialogMessage = (what) => (typeof what === 'string' && Object.hasOwn(MESSAGES, what) ? MESSAGES[what] : MESSAGE);

/* The Windows backend: a script beside this file, run by Windows PowerShell
   (always present, unlike pwsh) with -File, so the start folder reaches it as
   an argument and never as source. -STA because the dialog is COM. */
const WIN_SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'dialog-win.ps1');
const winPowerShell = (env) => join(env.SystemRoot || env.SYSTEMROOT || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const winDialog = (env, start, message) => ({
  cmd: winPowerShell(env),
  args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-File', WIN_SCRIPT, start, message],
});

/* The Linux backend. zenity is looked for in PATH's absolute folders (a
   relative one would mean whatever folder the host was started in) and
   handed over as the path found, so what runs is what was found. The
   start folder is given with a slash on the end, which is how it was
   measured above: GTK's and GNOME's dialogs opened inside it, KDE's with
   it selected.
   It answers with the chosen path and a newline, or exit 1 and nothing
   when closed, which readAnswer reads as `line`. */
export function onPath(name, env = process.env) {
  for (const dir of String(env.PATH ?? '').split(':')) {
    if (!dir || !isAbsolute(dir)) continue;
    const p = join(dir, name);
    try { if (statSync(p).isFile()) { accessSync(p, fsc.X_OK); return p; } } catch { /* not here, or not runnable: the next folder */ }
  }
  return null;
}
const linuxDialog = (env, start, which, message) => {
  if (!env.WAYLAND_DISPLAY && !env.DISPLAY) return null;
  const zenity = which('zenity', env);
  if (!zenity) return null;
  return { cmd: zenity, args: ['--file-selection', '--directory', `--title=${message}`, `--filename=${start.endsWith('/') ? start : `${start}/`}`], answer: 'line' };
};

/* argv, not interpolation: the start folder and the message reach the script
   as arguments, so a path with a quote in it is a path and never source.

   Only the chosen path comes back. "Where the panel was standing" would be
   the better thing to remember for next time, and the panel does not say:
   its directoryURL after Choose was measured to be the chosen folder itself
   whenever one was selected in the list, not the folder being shown. So the
   next dialog opens on the chosen folder's parent — see rememberDir in the
   page — which is where its siblings are. */
const JXA = `
ObjC.import('AppKit');
function run(argv) {
  const app = $.NSApplication.sharedApplication;
  app.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
  const panel = $.NSOpenPanel.openPanel;
  panel.canChooseDirectories = true;
  panel.canChooseFiles = false;
  panel.allowsMultipleSelection = false;
  panel.message = $(argv[1]);
  panel.prompt = $('Choose');
  panel.directoryURL = $.NSURL.fileURLWithPath($(argv[0]));
  app.activateIgnoringOtherApps(true);
  if (panel.runModal != $.NSModalResponseOK) return JSON.stringify({ cancelled: true });
  return JSON.stringify({ path: ObjC.unwrap(panel.URL.path) });
}
`;

/**
 * The process that started this one, as something to post to and hear from,
 * or null when nothing did. Electron's utility process gives
 * `process.parentPort` (messages arrive as events with `.data`); a Node
 * child spawned with an 'ipc' entry in stdio gives `process.send` and
 * 'message' events on process itself. One shape for both: `post(msg)` and
 * `on(fn)`, which returns the function that stops listening.
 */
export function parentPort({ parent = process.parentPort, send = typeof process.send === 'function' ? process.send.bind(process) : null, proc = process } = {}) {
  if (parent && typeof parent.postMessage === 'function') {
    return {
      kind: 'electron',
      post: (msg) => { try { parent.postMessage(msg); } catch { /* the app is gone; nothing to tell */ } },
      on: (fn) => {
        const handler = (e) => fn(e && typeof e === 'object' && 'data' in e ? e.data : e);
        parent.on('message', handler);
        if (typeof parent.start === 'function') parent.start();
        return () => parent.off?.('message', handler) ?? parent.removeListener?.('message', handler);
      },
    };
  }
  if (send) {
    return {
      kind: 'ipc',
      post: (msg) => { try { send(msg); } catch { /* the channel is closed */ } },
      on: (fn) => { proc.on('message', fn); return () => proc.off('message', fn); },
    };
  }
  return null;
}

/** Say something to the parent process, if there is one. What the host says
 *  on its own account — a registration refused for its protocol — rather
 *  than in answer to a request; the app shows it. */
export function tellParent(msg, port = parentPort()) {
  port?.post(msg);
}

/** Which kind of backend ORCH_FOLDER_DIALOG and the platform name: `parent`,
 *  a `program`, the platform's own, or null. */
export function dialogBackend({ platform = process.platform, env = process.env, which = onPath } = {}) {
  if (env.ORCH_FOLDER_DIALOG === 'parent') return 'parent';
  if (env.ORCH_FOLDER_DIALOG) return 'program';
  if (platform === 'darwin') return 'darwin';
  if (platform === 'win32') return 'win32';
  if (platform === 'linux' && linuxDialog(env, '/', which)) return 'zenity';
  return null;
}

/**
 * The command that shows a folder dialog on this platform, or null where no
 * backend has been measured. Whatever it is, it is given the start folder and
 * answers on stdout with `{"path": "/…"}` or `{"cancelled": true}`, except
 * zenity, which says the path alone (`answer: 'line'`). The one
 * backend that is no command is the parent process (the header): for it this
 * answers `{ parent: true }`, and null when there is no parent to ask.
 *
 * ORCH_FOLDER_DIALOG names a program to run in its place, with the start
 * folder as its one argument. It is the host suite's stand-in for a person —
 * a dialog cannot be clicked from a test — in the way ORCH_HOST_CLAUDE is its
 * stand-in for Claude Code.
 */
export function dialogCommand(start, { platform = process.platform, env = process.env, port = parentPort(), which = onPath, what = null } = {}) {
  const message = dialogMessage(what);
  if (env.ORCH_FOLDER_DIALOG === 'parent') return port ? { parent: true } : null;
  if (env.ORCH_FOLDER_DIALOG) return { cmd: env.ORCH_FOLDER_DIALOG, args: [start] };
  if (platform === 'darwin') return { cmd: 'osascript', args: ['-l', 'JavaScript', '-e', JXA, start, message] };
  if (platform === 'win32') return winDialog(env, start, message);
  if (platform === 'linux') return linuxDialog(env, start, which, message);
  return null;
}

/** Whether this host can show a folder dialog at all. Said to the board on
 *  every registration, so the page knows which picker to draw before anybody
 *  clicks anything. */
export function hasDialog(opts) {
  return dialogCommand('/', opts) !== null;
}

/** What the parent said back, as one of three things — or what it sent,
 *  quoted, when it is none of them. The twin of readAnswer for a port. */
export function readParentAnswer(m) {
  if (m && typeof m.path === 'string' && isAbsolute(m.path)) return { ok: true, path: m.path };
  if (m && m.cancelled === true) return { ok: true, cancelled: true };
  if (m && typeof m.error === 'string' && m.error) return { ok: false, error: `the app's folder dialog failed: ${m.error}` };
  let said = '';
  try { said = JSON.stringify(m); } catch { said = String(m); }
  return { ok: false, error: `the app answered the folder dialog with something that is not an answer: ${String(said).slice(0, 200)}` };
}

/**
 * Ask the parent process for the folder — the same shape as openFolderDialog
 * returns, for the same caller. The request carries an id and only an answer
 * with that id counts, so a late answer to a dialog this host already closed
 * is not taken for the next one's.
 */
export function askParent(port, start, { timeoutMs = PICK_TIMEOUT_MS, what = null } = {}) {
  const id = randomUUID();
  let settled = false;
  let finish;
  const done = new Promise((resolve) => {
    let off = () => {};
    let timer = null;
    finish = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      off();
      resolve(r);
    };
    off = port.on((m) => {
      if (!m || typeof m !== 'object' || m.type !== 'folder-dialog' || m.id !== id) return;
      finish(readParentAnswer(m));
    });
    timer = setTimeout(() => {
      port.post({ type: 'folder-dialog', id, state: 'close' });
      finish({ ok: true, cancelled: true, why: `left open for ${Math.round(timeoutMs / 1000)}s` });
    }, timeoutMs);
  });
  port.post({ type: 'folder-dialog', id, state: 'open', start, message: dialogMessage(what) });
  return {
    ok: true,
    done,
    close: () => {
      if (settled) return;
      port.post({ type: 'folder-dialog', id, state: 'close' });
      finish({ ok: true, cancelled: true, why: 'closed by the host' });
    },
  };
}

/**
 * Where a dialog asked to start at `path` actually starts: that folder if it
 * is still one, otherwise the nearest folder above it that is, otherwise home.
 *
 * The start is the folder the last choice was made in, remembered by a
 * browser, and a remembered folder can be gone by the time it is used — a
 * repo deleted, a drive unplugged. It must land somewhere that opens. One
 * level up is usually exactly where the person was working anyway.
 */
export function startFor(path, home = homedir()) {
  let p = typeof path === 'string' && isAbsolute(path) ? path : null;
  while (p) {
    try { if (statSync(p).isDirectory()) return p; } catch { /* gone, or not this account's to read: try the folder above */ }
    const up = dirname(p);
    if (up === p) break;
    p = up;
  }
  return home;
}

/**
 * How long a request for the dialog has waited, in ms: on the board, by its
 * own clock (`waited_ms`, stamped on the work item as it is handed over), and
 * then here behind the rest of its batch, by this machine's (`held_since`,
 * Host.run). Each is a length read off one clock, so two machines'
 * clocks are never compared. The second half was missed until 0.19.12: a
 * take or a reopen in front of the request held it past the page's 8 s, and
 * the dialog still opened.
 */
export function pickWaited(item, now = Date.now()) {
  const span = (n) => (n != null && Number.isFinite(Number(n)) ? Math.max(0, Number(n)) : 0);
  return span(item?.waited_ms) + (item?.held_since == null ? 0 : span(now - item.held_since));
}

/**
 * Whether a request for the dialog is too old to act on (pickWaited).
 *
 * The page gives up on a host that has not answered in 8 s. A request that
 * reaches the host later than that — it was reconnecting, the board was
 * restarting — would open a dialog in front of somebody who stopped waiting
 * for one. A request with no stamp is from a board that does not send one,
 * and only the wait here counts: refusing every request from an older board
 * would be a button that never works.
 */
export function pickIsStale(item, ttlMs, now = Date.now()) {
  return (item?.waited_ms != null || item?.held_since != null) && pickWaited(item, now) > ttlMs;
}

/** What the dialog said, as one of three things — or what it printed, quoted,
 *  when it is none of them. Never a guess at why. Windows ends its lines with
 *  \r\n, which the trims take. A `line` answer (zenity) is the path and its
 *  newline, and only the newline comes off: a folder's name may end in a
 *  space. Closed, it exits 1 with no path (NO_DISPLAY has the one exit 1
 *  that is not a close). */
/* zenity exits 1 for a dialog the person closed and for one it could not
   draw, so the exit code does not tell them apart and what it wrote does
   (core-pi, zenity 4.1.90 on GTK4, QA's 0.19.11 round): with no display it
   writes "Gtk-WARNING **: ... Failed to open display" (GTK3: "cannot open
   display"). Read as closed, Take a desk showed no dialog and no list; a
   failed pick gets the page's own list. Not "it wrote something": a real
   Cancel writes too (an a11y warning, "GtkDialog mapped without a transient
   parent"), and so does a chosen folder. */
const NO_DISPLAY = /(?:failed to|cannot) open display/i;
export function readAnswer({ code, signal, stdout, stderr }, answer = 'json') {
  if (answer === 'line') {
    const line = String(stdout ?? '').replace(/\r?\n$/, '');
    if (code === 0 && isAbsolute(line) && !line.includes('\n')) return { ok: true, path: line };
    if (code === 1 && !line && !NO_DISPLAY.test(String(stderr ?? ''))) return { ok: true, cancelled: true };
  }
  const said = String(stdout ?? '').trim();
  let j = null;
  try { j = JSON.parse(said); } catch { /* not JSON: reported below as it came */ }
  if (answer === 'json' && code === 0 && j && typeof j.path === 'string' && isAbsolute(j.path)) return { ok: true, path: j.path };
  if (answer === 'json' && code === 0 && j && j.cancelled === true) return { ok: true, cancelled: true };
  const tail = String(stderr ?? '').trim().split('\n').pop()?.trim() || said.split('\n').pop()?.trim() || '';
  return { ok: false, error: `the folder dialog ended ${signal ? `on ${signal}` : `with exit code ${code}`}${tail ? `: ${tail}` : ' and said nothing'}` };
}

/**
 * Open the dialog and return at once: `done` settles when the person has
 * chosen or closed it, however long that takes. Not awaited by the work loop
 * — a person in a folder dialog takes as long as they take, and messages to
 * desks are delivered by the same loop.
 *
 * Its own process, on every platform, for the same reason and one more: a
 * dialog that lives in a child goes when the child does, so closing one that
 * was left open is ending a process rather than driving a window.
 */
export function openFolderDialog(start, { timeoutMs = PICK_TIMEOUT_MS, platform, env, port = parentPort(), which, what = null } = {}) {
  const c = dialogCommand(start, { platform, env, port, which, what });
  if (!c) return { ok: false, error: dialogBackend({ platform, env }) === 'parent' ? 'this host was told to ask the process that started it for the folder dialog, and nothing started it with a port' : `this host has no folder dialog on ${platform ?? process.platform}` };
  if (c.parent) return askParent(port, start, { timeoutMs, what });
  return runDialog(c, { timeoutMs });
}

/** The dialog as a process of its own: started, read when it closes, and
 *  ended to close it. */
function runDialog(c, { timeoutMs }) {
  const name = 'folder dialog';
  let child;
  try {
    // windowsHide is what the Windows measurement ran with: the PowerShell
    // console is not shown, and the dialog and its owner still are (they are
    // windows of their own, not the console's).
    child = spawn(c.cmd, c.args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  } catch (err) {
    return { ok: false, error: `could not start the ${name} (${c.cmd}): ${err.message}` };
  }
  let stdout = '';
  let stderr = '';
  let leftOpen = false;
  let closedHere = false;
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  const timer = setTimeout(() => { leftOpen = true; child.kill('SIGTERM'); }, timeoutMs);
  const done = new Promise((resolve) => {
    child.on('error', (err) => { clearTimeout(timer); resolve({ ok: false, error: `could not start the ${name} (${c.cmd}): ${err.message}` }); });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      // Ending the process is how the dialog is closed (measured on macOS and
      // on Windows: the window goes with it), so a dialog this host closed is
      // not a failure. That is the timeout's and close()'s alike: close() was
      // read as the process's SIGTERM, "ended on SIGTERM and said nothing",
      // which stop() then warned and said as `failed` (coordinator-2's
      // Kubuntu walk, 2026-12-21). askParent's close says the same words.
      if (leftOpen) return resolve({ ok: true, cancelled: true, why: `left open for ${Math.round(timeoutMs / 1000)}s` });
      if (closedHere) return resolve({ ok: true, cancelled: true, why: 'closed by the host' });
      return resolve(readAnswer({ code, signal, stdout, stderr }, c.answer));
    });
  });
  return { ok: true, done, close: () => { closedHere = true; try { child.kill('SIGTERM'); } catch { /* already gone */ } } };
}
