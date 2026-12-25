/**
 * One web page, opened in the browser of the person at this computer. It is
 * the sign-in of an add-on (host/addon-signin.js) that wants it: the page a
 * service asks its question on comes back to an address of this computer's
 * own, so it can be opened nowhere else.
 *
 *   openUrl(url, { env, port })   { ok: true } | { ok: false, error }
 *
 * Three ways, by `ORCH_OPEN_URL` in the host's own environment:
 *
 *   parent         the process that started this host opens it (the desktop
 *                  app, which has the operating system's own call for it),
 *                  asked over the host's port as a secret is
 *                  (host/addon-secrets.js):
 *                    host → app  { type: 'open-url', id, url }
 *                    app → host  { type: 'open-url', id, ok, error? }
 *   file:<path>    the address is added to that file and nothing is opened:
 *                  for a suite, or a walk with nothing on the screen
 *   not set        this computer's own way, below (openerFor)
 *
 * An address is the state of a sign-in that stands, so none is ever in what
 * this answers or logs: an error names the program and how it ended.
 */
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { appendFileSync, chmodSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { bounded } from './exec.js';

/** How long the parent, or the program that opens it, is given to answer. */
export const OPEN_MS = 10_000;
/** How long a program that may stay up as long as the browser is watched for an error. */
const SETTLE_MS = Number(process.env.ORCH_OPEN_SETTLE_MS ?? 4000);

/**
 * https only: what is opened came from a service's own answer, and
 * `file:`, `javascript:` or a program's own scheme from there would be run
 * by this computer. (http://127.0.0.1 where the add-ons' own stand-ins are
 * let in, host/addon-signin.js.) Also what makes it safe as an argument: it
 * starts with the scheme, never with a hyphen, and `href` has every space
 * and double quote in it written as %20 and %22.
 */
function openable(url, env) {
  let u = null;
  try { u = new URL(String(url)); } catch { return null; }
  if (u.username || u.password) return null;
  if (u.protocol === 'https:') return u.href;
  return env.ORCH_ADDON_REMOTE_LOCAL === '1' && u.protocol === 'http:' && u.hostname === '127.0.0.1' ? u.href : null;
}

/**
 * The command that opens an address: `{ command, args, stays }`.
 *
 * On Windows not `start`, which is cmd.exe's own word: cmd reads `&` and `^`
 * in the address, and every sign-in's has `&`. rundll32 is a program, given
 * the address as it is, and hands it to the browser the person chose.
 *
 * `stays`: xdg-open can stay up as long as the browser it started
 * (host/claude.js, openUrlLinux), so it is not waited on to its end.
 */
export function openerFor(url, { platform = process.platform, env = process.env } = {}) {
  if (platform === 'darwin') return { command: '/usr/bin/open', args: [url], stays: false };
  if (platform === 'win32') return { command: `${env.SystemRoot || 'C:\\Windows'}\\System32\\rundll32.exe`, args: ['url.dll,FileProtocolHandler', url], stays: false };
  return { command: 'xdg-open', args: [url], stays: true };
}

const nameOf = (command) => command.split(/[\\/]/).pop();

/** Start it detached and watch it for a moment: an error inside that is an error, and one still up then did its job. */
function startAndLeave(command, args, settleMs) {
  return new Promise((resolve) => {
    // No windowsHide, here or below: it opens a window for the person, and on
    // Windows the hiding goes on to the first window of the program it starts
    // (measured with VS Code, openUrlWindows in host/claude.js).
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    const timer = setTimeout(() => { child.unref(); resolve({ ok: true }); }, settleMs);
    child.once('error', (err) => { clearTimeout(timer); resolve({ ok: false, error: `${nameOf(command)} could not be started (${err.code ?? 'Error'})` }); });
    child.once('exit', (code, signal) => { clearTimeout(timer); resolve(code === 0 ? { ok: true } : { ok: false, error: `${nameOf(command)} ended with ${signal ?? `code ${code}`}` }); });
  });
}

/** The parent, asked. An answer after the limit is for an id nobody waits on, and is dropped. */
function askParent(port, url, timeoutMs) {
  return new Promise((resolve) => {
    const id = randomUUID();
    let off = () => {};
    const timer = setTimeout(() => { off(); resolve({ ok: false, error: `the app did not answer within ${Math.round(timeoutMs / 1000)}s` }); }, timeoutMs);
    off = port.on((m) => {
      if (!m || typeof m !== 'object' || m.type !== 'open-url' || m.id !== id) return;
      clearTimeout(timer);
      off();
      // Its words may quote what it was asked to open.
      resolve(m.ok === true ? { ok: true } : { ok: false, error: String(m.error ?? 'the app refused it').split(url).join('the address').slice(0, 200) });
    });
    port.post({ type: 'open-url', id, url });
  });
}

/** Open one address. Never throws. `run` and `leave` are a suite's: nothing it runs may open a browser. */
export async function openUrl(url, { env = process.env, port = null, platform = process.platform, timeoutMs = OPEN_MS, settleMs = SETTLE_MS, run = bounded, leave = startAndLeave } = {}) {
  const href = openable(url, env);
  if (!href) return { ok: false, error: 'that is not an https address' };
  const how = env.ORCH_OPEN_URL ?? '';
  if (how === 'parent') return port ? askParent(port, href, timeoutMs) : { ok: false, error: 'ORCH_OPEN_URL=parent, but nothing started this process with a message port' };
  if (how.startsWith('file:')) {
    const file = how.slice(5);
    if (!isAbsolute(file)) return { ok: false, error: 'ORCH_OPEN_URL names a file by a path that is not absolute' };
    try {
      appendFileSync(file, `${href}\n`, { mode: 0o600 });
      // A file that was there keeps its mode through the append; say it again.
      chmodSync(file, 0o600);
      return { ok: true };
    } catch (err) { return { ok: false, error: `the file of ORCH_OPEN_URL could not be written (${err.code ?? 'Error'})` }; }
  }
  // Anything else is a word of a later version, or a mistyped one. Opening a
  // browser all the same is what the person who set it meant to prevent.
  if (how) return { ok: false, error: 'ORCH_OPEN_URL is neither "parent" nor "file:<path>"' };
  const { command, args, stays } = openerFor(href, { platform, env });
  if (stays) return leave(command, args, settleMs);
  try { await run(command, args, { timeout: timeoutMs }); return { ok: true }; } catch (err) {
    // Never err.message: execFile puts the whole command line in it, and the
    // address with it.
    return { ok: false, error: err?.killed ? `${nameOf(command)} did not answer within ${Math.round(timeoutMs / 1000)}s` : typeof err?.code === 'number' ? `${nameOf(command)} ended with code ${err.code}` : `${nameOf(command)} could not be started (${err?.code ?? 'Error'})` };
  }
}
