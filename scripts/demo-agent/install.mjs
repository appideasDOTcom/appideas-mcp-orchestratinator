#!/usr/bin/env node
/*
 * Put the demo stand-in Claude Code in a folder, ready for an app or a host
 * to run as `claude`: node scripts/demo-agent/install.mjs <dir> [demo.json]
 *
 * Writes <dir>/claude (a shell wrapper), <dir>/claude.cjs and <dir>/demo.json
 * (the one given, else example.json). The wrapper names this Node by its
 * absolute path because the host starts Claude Code through the person's
 * shell (`<shell> -c 'exec "$0" "$@"' claude …`, host/agent.js), where a
 * `node` on PATH may not be the one wanted, and `exec` keeps the pid the host
 * holds as this program's own. Prints the wrapper's path.
 */
import { copyFileSync, chmodSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const [dirArg, scriptArg] = process.argv.slice(2);
if (!dirArg) { process.stderr.write('usage: node scripts/demo-agent/install.mjs <dir> [demo.json]\n'); process.exit(2); }
const dir = resolve(dirArg);
const script = resolve(scriptArg ?? join(HERE, 'example.json'));
const demo = JSON.parse(readFileSync(script, 'utf8')); // a script that is not JSON stops here, not on screen
// "claude_version": "auto" (or none) is the Claude Code on this machine's
// PATH when the stand-in is put in place, so a recording made each release
// shows the version that is current then (brand-qa, board 14220).
if (!demo.claude_version || demo.claude_version === 'auto') {
  try { demo.claude_version = /^(\S+)/.exec(execFileSync('claude', ['--version'], { encoding: 'utf8', timeout: 20_000 }).trim())[1]; } catch { demo.claude_version = '2.1.330'; }
}
mkdirSync(dir, { recursive: true });
copyFileSync(join(HERE, 'claude.cjs'), join(dir, 'claude.cjs'));
writeFileSync(join(dir, 'demo.json'), `${JSON.stringify(demo, null, 2)}\n`);
const wrapper = join(dir, 'claude');
// The two questions the app asks against a clock (its sign-in check gives
// up after 20 s, and reads a desk signed out) are answered by the shell,
// before Node starts: at a load of 390 Node's start alone missed it, and the
// reopen shot showed "Sign in to Claude" (desktop-dev-2, board 14303).
const version = String(demo.claude_version).replace(/[^\w.+-]/g, '');
writeFileSync(wrapper, [
  '#!/bin/sh',
  `if [ "$1" = "--version" ] || [ "$1" = "-v" ]; then echo '${version} (Claude Code)'; exit 0; fi`,
  `if [ "$1" = "auth" ] && [ "$2" = "status" ]; then echo '{"loggedIn":true,"authMethod":"claude.ai"}'; exit 0; fi`,
  `exec ${JSON.stringify(process.execPath)} ${JSON.stringify(join(dir, 'claude.cjs'))} "$@"`,
  '',
].join('\n'));
chmodSync(wrapper, 0o755);
process.stdout.write(`${wrapper}\n`);
