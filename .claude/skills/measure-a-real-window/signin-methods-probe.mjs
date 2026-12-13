/**
 * Which ways of signing in to Claude Code get past the desktop app's setup,
 * and which one a desk then runs on. SKILL.md, item 18, has the reading and
 * what it does not cover.
 *
 *   ./signin-methods-probe.sh        about 15 seconds, macOS (zsh)
 *
 * Every row has a scratch CLAUDE_CONFIG_DIR and a dummy key, so nothing of the
 * operator's sign-in is read or written, and no row can finish a reply. Three
 * readings a row:
 *   setup  `claude auth status` with no shell and the few variables the app's
 *          setup gives it (claudeEnvironment, the desktop repo's
 *          src/main/claude.ts; a copy here, so read it again if it changed)
 *   host   the same asked through the person's shell (host/auth.js signedIn),
 *          which is what decides Sign in on a desk
 *   desk   the apiKeySource a desk's own command line (host/agent.js
 *          agentArgs, host/claude.js windowEnv) says in its init record
 * Bedrock and Vertex rows have no desk reading: a desk there would call AWS or
 * Google with whatever credentials this machine has.
 */
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = process.env.REPO ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const load = (p) => import(pathToFileURL(join(REPO, p)).href);
const { signedIn } = await load('host/auth.js');
const { agentArgs } = await load('host/agent.js');
const { windowEnv } = await load('host/claude.js');

const SHELL = '/bin/zsh';
const KEY = 'sk-ant-api03-dummy';
const ROOT = mkdtempSync(join(tmpdir(), 'signin-methods-'));
const WORK = join(ROOT, 'work');
const ZD = join(ROOT, 'zdotdir');   // a .zshenv of our own: the person's is never read
mkdirSync(WORK); mkdirSync(ZD);
writeFileSync(join(ZD, '.zshenv'), '');

const settings = (o) => ({ 'settings.json': JSON.stringify(o) });
const ROWS = [
  { name: 'nothing', files: {}, setup: false, host: false, desk: 'none' },
  { name: 'settings.json env key', files: settings({ env: { ANTHROPIC_API_KEY: KEY } }), setup: true, host: true, desk: 'ANTHROPIC_API_KEY' },
  { name: 'settings.json apiKeyHelper', files: settings({ apiKeyHelper: `echo ${KEY}` }), setup: true, host: true, desk: 'apiKeyHelper' },
  { name: 'stored Console key', files: { '.claude.json': JSON.stringify({ primaryApiKey: KEY }) }, setup: true, host: true, desk: '/login managed key' },
  { name: 'settings.json Bedrock', files: settings({ env: { CLAUDE_CODE_USE_BEDROCK: '1' } }), setup: true, host: true },
  { name: 'settings.json Vertex', files: settings({ env: { CLAUDE_CODE_USE_VERTEX: '1' } }), setup: true, host: true },
  { name: 'key only in ~/.zshenv', files: {}, zshenv: `export ANTHROPIC_API_KEY=${KEY}\n`, setup: false, host: true, desk: 'ANTHROPIC_API_KEY' },
];

/** The app's environment for Claude Code on a Mac, and for its host: these and no others. */
const base = (config, zdotdir) => ({
  HOME: process.env.HOME, USER: process.env.USER, LOGNAME: process.env.USER,
  PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, CLAUDE_CONFIG_DIR: config, ZDOTDIR: zdotdir,
});

/** Starts a desk's command, says one thing, and answers with its init's apiKeySource. */
function deskSource(env) {
  return new Promise((resolve) => {
    const child = spawn(SHELL, ['-c', 'exec "$0" "$@"', 'claude', ...agentArgs()], { cwd: WORK, env, stdio: ['pipe', 'pipe', 'ignore'] });
    let buf = ''; let answer = null;
    const timer = setTimeout(() => { answer = 'no init in 45 s'; child.kill('SIGKILL'); }, 45_000);
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let r; try { r = JSON.parse(line); } catch { continue; }
        if (r.type === 'system' && r.subtype === 'init' && answer === null) { answer = r.apiKeySource; child.kill('SIGKILL'); }
      }
    });
    child.on('error', (e) => { answer = `not started: ${e.message}`; });
    child.on('close', () => { clearTimeout(timer); resolve(answer ?? 'ended with no init'); });
    child.stdin.on('error', () => {});
    child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: 'say ok' } })}\n`);
  });
}

let differs = 0;
const say = (ok, what, got, want) => { if (!ok) differs += 1; console.log(`  ${ok ? '✓' : '✗'} ${what}: ${got}${ok ? '' : ` (2.1.346 said ${want})`}`); };
try {
  console.log(`Claude Code ${execFileSync('claude', ['--version'], { encoding: 'utf8' }).trim()}`);
  for (const [n, row] of ROWS.entries()) {
    const config = join(ROOT, `config-${n}`);
    mkdirSync(config);
    for (const [file, text] of Object.entries(row.files)) writeFileSync(join(config, file), text);
    writeFileSync(join(ZD, '.zshenv'), row.zshenv ?? '');
    const env = base(config, ZD);
    console.log(row.name);
    const setup = await signedIn({ claude: 'claude', shell: null, env });
    say(setup === row.setup, 'setup passes', setup, row.setup);
    const host = await signedIn({ claude: 'claude', shell: SHELL, env });
    say(host === row.host, 'host reads signed in', host, row.host);
    if (row.desk) { const got = await deskSource(windowEnv(env)); say(got === row.desk, 'desk runs on', got, row.desk); }
  }
} finally {
  rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(differs ? `DIFFERS: ${differs} reading(s) are not what 2.1.346 gave` : 'SAME as 2.1.346');
process.exit(differs ? 1 : 0);
