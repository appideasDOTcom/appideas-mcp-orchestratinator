/**
 * How a Claude Code command is started, for a desk's process and for every
 * other command the host gives Claude Code (`mcp add`, `auth status`,
 * `--version`, `stop`, `agents`). Moved here from host/agent.js (0.19.9) so
 * the modules that run those commands share one rule without importing the
 * desk's process.
 *
 * On Windows an npm install is `claude.cmd`, which Node will not start
 * without a shell (CVE-2024-27980: spawn throws EINVAL at once), so it runs
 * as what npm's shim runs (shimTarget, below), or through `cmd.exe /d /s /c`
 * with each argument quoted when the shim cannot be read (pc-developer, task
 * 348 F7, for a desk). Until 0.19.9 only a desk's process went that way, and
 * every other command failed with EINVAL: the host could not read whether
 * Claude Code was signed in, and Take a desk ended in "could not bind …:
 * claude mcp add exited ? — spawn EINVAL" (core-windows, measured with only
 * a claude.cmd).
 */

import { existsSync, readFileSync } from 'node:fs';
import { win32 } from 'node:path';

/** One argument quoted for a Windows command line (the MSVCRT rules node and
 *  claude.exe parse by), and left bare when it needs nothing. */
export function winQuote(arg) {
  const a = String(arg);
  if (a && /^[\w.\-/\\:=@+,]+$/.test(a)) return a;
  return `"${a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

/**
 * What an npm shim runs, so it is started itself and not through cmd.exe:
 * [file, leading args], or null when the shim is not one of npm's shapes.
 *
 * Through cmd.exe a desk could not run at all. A desk is started detached on
 * Windows (0.19.7, so a killed host leaves it running), and a detached
 * cmd.exe hands its pipes to nothing it starts: claude.exe wrote 0 bytes,
 * and stream-JSON exited with code 1 in 0.9 s. Started not detached it ran,
 * but the host's child was cmd.exe while the roster named claude.exe, so the
 * floor never read the desk as its own, and a killed host took it along
 * (core-windows, 2.1.346, 2026-12-20). The shim's own target is Claude Code,
 * so every pid the host joins is Claude Code's, as on a native install.
 *
 * npm writes the shim (cmd-shim) and ends it with one command line. On
 * 2.1.353 (npm 11.19.1) it is the package's native exe:
 *   "%dp0%\node_modules\@anthropic-ai\claude-code\bin\claude.exe"   %*
 * and for a package whose bin is a script, node and the script:
 *   … & "%_prog%"  "%dp0%\node_modules\…\cli.js" %*
 * where _prog is node.exe beside the shim if there is one, else `node`.
 * Any other last line, or a target not on disk, is null: cmd.exe then, as
 * before, which still runs every command the host gives Claude Code.
 */
export function shimTarget(shim, { read = (f) => readFileSync(f, 'utf8'), exists = existsSync } = {}) {
  let text;
  try { text = read(shim); } catch { return null; }
  const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const last = lines[lines.length - 1] ?? '';
  const dir = win32.dirname(shim);
  const at = (rel) => win32.join(dir, rel);
  let m = /^"%dp0%\\([^"%]+\.exe)"\s+%\*$/i.exec(last);
  if (m) return exists(at(m[1])) ? [at(m[1]), []] : null;
  m = /&\s*"%_prog%"\s+"%dp0%\\([^"%]+)"\s+%\*$/i.exec(last);
  if (m && exists(at(m[1]))) return [exists(at('node.exe')) ? at('node.exe') : 'node', [at(m[1])]];
  return null;
}

/**
 * How Claude Code is started: [command, argv, options]. Through the person's
 * shell where there is one (POSIX: its startup files are part of what Claude
 * Code has). A `.cmd` or `.bat` on Windows as what it runs (shimTarget), or
 * through cmd.exe when that cannot be read, as above.
 */
export function spawnPlan(claude, args, shell, platform = process.platform, shim = shimTarget) {
  if (shell) return [shell, ['-c', 'exec "$0" "$@"', claude, ...args], {}];
  if (platform === 'win32' && /\.(cmd|bat)$/i.test(claude)) {
    const target = shim(claude);
    if (target) return [target[0], [...target[1], ...args], {}];
    return ['cmd.exe', ['/d', '/s', '/c', `"${[claude, ...args].map(winQuote).join(' ')}"`], { windowsVerbatimArguments: true }];
  }
  return [claude, args, {}];
}

/**
 * One of the host's own Claude Code commands, as spawn, execFile and bounded
 * take it: [file, args, options], with the caller's options and no window
 * (a console program the host starts without windowsHide opens one under
 * the desktop app on Windows).
 */
export function claudeCommand(claude, args, opts = {}, platform = process.platform, shim = shimTarget) {
  const [file, argv, extra] = spawnPlan(claude, args, null, platform, shim);
  return [file, argv, { windowsHide: true, ...opts, ...extra }];
}
