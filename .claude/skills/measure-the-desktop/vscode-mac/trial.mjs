// Press Open in VS Code for real on a Mac, and read which window took it and
// whether the conversation opened or a blank one did.
//
//   node trial.mjs <label> <abs path to host/claude.js> <wait ms | ''> <front folder | -> <session> <desk folder> [read ms]
//
// It OPENS WINDOWS ON THE OPERATOR'S SCREEN and takes the front: tell him
// first (SKILL.md, "Tell the operator first"). <front folder> is put in front
// before the press ('-' leaves the screen as it is); <wait ms> replaces
// FOLDER_FIRST_MS. <session> must have begun in a terminal or VS Code
// (begin.py makes one): the extension hides one begun on the floor.
// The verdict is the extension's own log, "launch_claude" with or without
// "resume", never the window's title.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
const [label, mod, settle, front, sid, desk, read = '7000'] = process.argv.slice(2);
if (settle) process.env.ORCH_OPEN_SETTLE_MS = settle; else delete process.env.ORCH_OPEN_SETTLE_MS;
delete process.env.ORCH_EDITOR_OPEN;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = new URL('.', import.meta.url).pathname;
const WIN = `${tmpdir()}/vscode-win`;
if (!existsSync(WIN)) execFileSync('swiftc', ['-O', `${T}win.swift`, '-o', WIN]);
const win = () => execFileSync(WIN, ['list'], { encoding: 'utf8' }).trim();
const L = `${process.env.HOME}/Library/Application Support/Code/logs`;
const run = `${L}/${readdirSync(L).sort().at(-1)}`;
const logs = () => readdirSync(run).filter((d) => /^window/.test(d)).flatMap((d) => { const f = `${run}/${d}/exthost/Anthropic.claude-code/Claude VSCode.log`; return existsSync(f) ? [[d, f]] : []; });
const at = Object.fromEntries(logs().map(([d, f]) => [d, statSync(f).size]));
console.log(`\n=== ${label}`);
if (front !== '-') { execFileSync('open', ['-a', 'Visual Studio Code', front]); await sleep(1500); }
const before = win(); console.log(`before:\n${before}`);
if (front !== '-' && !before.split('\n').some((l) => l.startsWith(' * ') && (l.slice(3) === front.split('/').at(-1) || l.endsWith('— ' + front.split('/').at(-1))))) { console.log('STOP: my window is not in front, so the link would land in another'); process.exit(2); }
const W = await import(mod);
const t0 = Date.now();
const r = await W.openInEditor({ sessionId: sid, cwd: desk });
console.log('openInEditor', JSON.stringify(r.ok), r.error ?? '', `${Date.now() - t0} ms`);
await sleep(Number(read));
console.log(`after:\n${win()}`);
for (const [d, f] of logs()) {
  const t = readFileSync(f).subarray(at[d] ?? 0).toString('utf8');
  for (const l of t.split('\n')) if (/"type":"launch_claude"/.test(l)) console.log(`${d}: ${/"resume":/.test(l) ? 'RESUMED the conversation' : 'BLANK conversation'} (launch_claude at ${l.slice(11, 23)})`); else if (/no trust record for/.test(l) && !globalThis['t' + d]) { globalThis['t' + d] = 1; console.log(`${d}: ${l.slice(24, 160)}`); }
}
