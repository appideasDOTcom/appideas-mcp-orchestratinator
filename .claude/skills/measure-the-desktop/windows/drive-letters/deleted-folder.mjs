// OR-165 on Windows: which binding files a host's start removes. Real board, real host, scratch profile, the suite's stand-in.
//   node deleted-folder.mjs <core with node_modules> <port> <free drive letter>      (about 35 s, no real Claude Code)
// (a) a folder deleted, (b) its disk, junction or share away, (c) renamed and put back, (d) another disk on the letter, (e) one that has the
// folder above. It writes or165-run-<port> in the folder it is started from: a scratch one. core-windows, 0.20.7 (OR-165, OR-237), 2026-12-30.
import { execFileSync, spawn } from 'node:child_process'; import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path'; import { setTimeout as sleep } from 'node:timers/promises'; import { pathToFileURL } from 'node:url';
const [coreIn, port, L] = process.argv.slice(2), core = resolve(coreIn), B = `http://localhost:${port}`, KEY = 'or165-key', CH = 'or165';
if (existsSync(`${L}:\\`)) throw new Error(`${L}: is in use`);
const F0 = resolve(`or165-run-${port}`); rmSync(F0, { recursive: true, force: true }); mkdirSync(F0); const F = realpathSync.native(F0);
const HOME = join(F, 'home'), CL = join(HOME, '.claude'), BIN = join(F, 'bin'), PIDS = join(F, 'pids'), CFG = join(HOME, '.orchestratinator'), ROOT = join(F, 'desks'), DISK = join(F, 'disk'), OTHER = join(F, 'otherdisk'), OTHER2 = join(F, 'otherdisk2'), VOL = join(F, 'vol');
for (const d of [join(CL, 'sessions'), BIN, PIDS, CFG, ROOT, DISK, OTHER, VOL]) mkdirSync(d, { recursive: true });
writeFileSync(join(OTHER, 'something.txt'), 'another disk'); mkdirSync(join(OTHER2, 'repo'), { recursive: true }); writeFileSync(join(OTHER2, 'repo', 'something.txt'), 'another disk');
execFileSync(join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['-nologo', `-out:${join(BIN, 'claude.exe')}`, join(core, '.claude/skills/measure-the-desktop/windows/open-in-claude/rec.cs').replaceAll('/', '\\')], { stdio: 'inherit', windowsHide: true });
const src = readFileSync(join(core, 'test', 'host.mjs'), 'utf8'), from = src.indexOf('const STAND_IN_SRC = String.raw`') + 'const STAND_IN_SRC = String.raw`'.length;
writeFileSync(join(F, 'claude.cjs'), new Function('FIX', 'return String.raw`' + src.slice(from, src.indexOf('\n`;', from)) + '\n`;')(F).replaceAll('process.pid', 'process.ppid').replace("kind: 'interactive', startedAt", "kind: 'interactive', entrypoint: 'sdk-cli', startedAt"));
const subst = (to) => execFileSync('subst', to ? [`${L}:`, to] : [`${L}:`, '/d'], { windowsHide: true }); let mapped = false;
const map = (to) => { if (mapped) subst(null); mapped = !!to; if (to) subst(to); };
// Folders inside a repository, bound in the folder's own local scope: the host writes each a binding file of its own.
for (const d of [ROOT, DISK, VOL]) mkdirSync(join(d, 'repo', '.git'), { recursive: true });
map(DISK); symlinkSync(join(VOL), join(ROOT, 'mounted'), 'junction');
const DESKS = { here: join(ROOT, 'repo', 'here'), deleted: join(ROOT, 'repo', 'deleted'), renamed: join(ROOT, 'repo', 'renamed'), drive: `${L}:\\repo\\drive`, top: `${L}:\\top`, junction: join(ROOT, 'mounted', 'repo', 'junction') };
for (const d of Object.values(DESKS)) mkdirSync(d);
const entry = (a) => ({ type: 'http', url: `${B}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': a, 'X-Orchestratinator-Key': KEY } });
const UNC = '\\\\127.0.0.1\\orch-no-such-share\\repo\\unc';
const projects = {}; for (const [a, d] of Object.entries({ ...DESKS, unc: UNC })) projects[d.replaceAll('\\', '/')] = { hasTrustDialogAccepted: true, mcpServers: { orchestratinator: entry(a) } };
writeFileSync(join(HOME, '.claude.json'), JSON.stringify({ numStartups: 3, projects }, null, 2)); writeFileSync(join(CL, 'settings.json'), '{"model":"sonnet"}\n');
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE|WT_|NODE_OPTIONS$|PATH$|HOME$|USERPROFILE$|SHELL$|MSYS|MINGW)/i.test(k)));
const PATH = `${BIN};${(process.env.PATH ?? process.env.Path).split(';').filter((d) => d && !['claude.exe', 'claude.cmd', 'claude.ps1', 'claude'].some((f) => existsSync(join(d, f)))).join(';')}`;
let reds = 0; const row = (ok, what, more) => { if (!ok) reds++; console.log(`  ${ok ? '✓' : '✗'} ${what}${ok || more === undefined ? '' : `  (${typeof more === 'string' ? more : JSON.stringify(more)})`}`); };
const until = async (fn, ms) => { const stop = Date.now() + ms; for (;;) { const v = await (async () => fn())().catch(() => null); if (v) return v; if (Date.now() > stop) return null; await sleep(100); } };
const start = (args, env) => { const p = spawn(process.execPath, args, { cwd: core, env: { ...clean, PATH, USERPROFILE: HOME, HOME, ...env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] }); p.log = ''; for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { p.log += d; }); return p; };
const json = async (path, body) => (await fetch(`${B}${path}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: body && JSON.stringify(body) })).json();
const desk = async (a) => (await json('/api/floor')).channels.find((c) => c.channel === CH)?.desks.find((d) => d.agent === a);
const rows = async (a) => (await json(`/api/floor/turns?channel=${CH}&agent=${a}`)).rows ?? [];
const said = async (a, text) => { await json('/api/floor/chat', { channel: CH, agent: a, text }); return until(async () => (await rows(a)).find((r) => r.role === 'assistant' && r.text === `ECHO:${text}`), 20000); };
const live = (a, ms = 25000) => until(async () => (await desk(a))?.hosted?.live, ms);
const board = start(['src/server.js'], { PORT: port, DB_PATH: join(F, 'board.db'), ORCH_AUTH_TOKEN: KEY, ORCH_AUTH_MODE: 'enforce', ORCH_UPLOAD_DIR: join(F, 'staged'), ORCH_ADDONS_LIST: 'off' });
const hosts = []; const startHost = () => { const h = start(['host/index.js'], { ORCH_URL: B, ORCH_AUTH_TOKEN: KEY, ORCH_HOST_ROOTS: [ROOT, `${L}:\\`, VOL, join(ROOT, "mounted")].join(";"), ORCH_HOST_ID: 'or165-pc', ORCH_HOST_NAME: 'OR-165 PC', ORCH_CLAUDE_HOME: CL, ORCH_HOST_CONFIG: join(CFG, 'host.json'),
  ORCH_HANDED_FILE: join(CFG, 'handed.json'), ORCH_HOST_UPLOADS: join(CFG, 'uploads'), ORCH_DESK_PIDS_DIR: PIDS, ORCH_CANARY: 'off', ORCH_ADDONS_LIST: 'off', ORCH_HOST_WATCH_MS: '300', RIG_NODE: process.execPath, RIG_CJS: join(F, 'claude.cjs') }); hosts.push(h); return h; };
const stopHost = async (h) => { const g = new Promise((r) => h.once('exit', () => r(true))); h.send({ type: 'stop' }); if (await Promise.race([g, sleep(15000)]) !== true) throw new Error('the host did not stop'); };
// Every file of the scratch profile and of the folders themselves, by hash.
const snap = () => { const m = new Map(); const walk = (d, top) => { let es; try { es = readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of es) { const p = join(d, e.name); if (e.isSymbolicLink()) m.set(relative(F, p), 'link'); else if (e.isDirectory()) { m.set(relative(F, p) + '\\', 'dir'); walk(p); } else { let h = 'unreadable'; try { h = createHash('sha1').update(readFileSync(p)).digest('hex'); } catch { /* said */ } m.set(relative(F, p), h); } } }; for (const d of [HOME, ROOT, DISK, OTHER, VOL, PIDS]) { m.set(relative(F, d) + '\\', 'dir'); walk(d); } return m; };
const diff = (a, b) => ({ removed: [...a.keys()].filter((k) => !b.has(k)), added: [...b.keys()].filter((k) => !a.has(k)), changed: [...a].filter(([k, v]) => b.has(k) && b.get(k) !== v).map(([k]) => k) });
const { configPath, addSeat, writeConfig, listSeats } = await (async () => { process.env.ORCH_HOST_CONFIG = join(CFG, 'host.json'); return import(pathToFileURL(join(core, 'host', 'seats.js')).href); })();
const PLANTED = ["drive", "top", "junction"]; const names = new Map(); // binding file -> whose
const own = () => { for (const f of readdirSync(join(CFG, 'seats')).filter((f) => f.endsWith('.mcp.json'))) if (!names.has(f)) names.set(f, JSON.parse(readFileSync(join(CFG, 'seats', f), 'utf8')).mcpServers.orchestratinator.headers['X-Agent']); return [...names].filter(([f]) => existsSync(join(CFG, 'seats', f))).map(([, a]) => a).sort(); };
const logOf = (h) => h.log.split(/\r?\n/).filter((l) => /deleted|binding file|could not|error|warn/i.test(l)).map((l) => '    ' + l.replaceAll(F, '…').slice(0, 260)).join('\n');
const again = async (what, wait) => { const a = snap(), h = startHost(); for (const w of wait) if (!await live(w)) row(false, `${w} is live`, h.log.slice(-900)); await sleep(3000); const files = own(), d = diff(a, snap()); console.log(`${what}\n    binding files there: ${files.join(', ')}`); for (const k of ['removed', 'added', 'changed']) console.log(`    ${k}: ${d[k].join(' | ') || 'nothing'}`); console.log(logOf(h)); return { h, files, d }; };
try {
  if (!await until(() => fetch(`${B}/health`).then((r) => r.ok), 15000)) throw new Error(board.log);
  console.log(`first start, every folder there (${L}: is a scratch folder given that letter by subst)`);
  let h = startHost(); for (const a of Object.keys(DESKS)) row(await live(a) && (PLANTED.includes(a) || await said(a, `hello ${a}`)), PLANTED.includes(a) ? `${a}: live (no message: its file is planted, as test:seats does)` : `${a}: live, and answers`, h.log.slice(-900));
  if (reds) throw new Error("the fixture");
  // A second session of each, on record as the host records one, and one on a share that is not there.
  await stopHost(h);
  for (const [a, cwd] of Object.entries({ ...DESKS, unc: UNC })) writeConfig(addSeat({ channel: CH, agent: `${a}-2`, cwd, board: B }), { url: `${B}/mcp`, key: KEY });
  for (const a of PLANTED) writeConfig({ seat: `in-repo:${DESKS[a]}`, channel: CH, agent: a }, { url: `${B}/mcp`, key: KEY });
  writeConfig({ seat: `in-repo:${UNC}`, channel: CH, agent: 'unc' }, { url: `${B}/mcp`, key: KEY });
  const all = own(); console.log(`    binding files there: ${all.join(', ')}`); row(all.length === 14, 'the fixture: fourteen binding files, two a folder', all);
  const cj = readFileSync(join(HOME, '.claude.json'), 'utf8'), reg = JSON.stringify(listSeats());
  const kept = (what) => { row(readFileSync(join(HOME, '.claude.json'), 'utf8') === cj, `${what}: Claude Code's .claude.json is the same, byte for byte`); row(JSON.stringify(listSeats()) === reg, `${what}: the record of second sessions is the same`); };
  const lost = (r) => all.filter((a) => !r.files.includes(a)).join();

  console.log(''); rmSync(DESKS.deleted, { recursive: true }); let r = await again('(a) one folder deleted', ['here', 'drive', 'renamed']); await stopHost(r.h);
  row(lost(r) === 'deleted,deleted-2', '(a) only the deleted folder\'s two files are removed', lost(r)); kept('(a)');
  console.log(''); map(null); rmSync(join(ROOT, 'mounted')); symlinkSync(join(F, 'vol-away'), join(ROOT, 'mounted'), 'junction');
  r = await again(`(b) ${L}: is not there; a folder reached by a junction whose end is not there; a share that is not there`, ['here', 'renamed']); await stopHost(r.h);
  row(lost(r) === 'deleted,deleted-2', '(b) nothing is removed', lost(r)); kept('(b)');
  console.log(''); map(DISK); rmSync(join(ROOT, 'mounted')); symlinkSync(VOL, join(ROOT, 'mounted'), 'junction'); r = await again(`(b, after) ${L}: and the junction are back`, ['here', 'drive', 'junction']);
  row(await live('drive'), '(b) the desk on the drive is live again', r.h.log.slice(-900)); await stopHost(r.h);
  console.log(''); renameSync(DESKS.renamed, DESKS.renamed + '-away'); r = await again('(c) the folder renamed', ['here', 'drive']); await stopHost(r.h);
  row(lost(r) === 'deleted,deleted-2,renamed,renamed-2', '(c) the renamed folder\'s two files are removed, as for a deleted one', lost(r)); kept('(c)');
  console.log(''); renameSync(DESKS.renamed + '-away', DESKS.renamed); r = await again('(c, after) the folder put back', ['here', 'renamed']);
  row(await said('renamed', 'put back'), '(c) the desk answers again', r.h.log.slice(-900)); row(own().includes('renamed'), '(c) and its file is written again', own()); row(await live('renamed-2') && await said('renamed-2', 'second one back'), '(c) and so does its second session', r.h.log.slice(-900)); row(own().includes('renamed-2'), '(c) whose file is written again too', own()); await stopHost(r.h);
  const before = all.filter((a) => !own().includes(a)).join(); console.log(''); map(OTHER); r = await again(`(d, not asked) another disk has the letter ${L}:`, ['here']); await stopHost(r.h);
  row(lost(r) === before, '(d) nothing is removed: a disk without the folder above, and a folder at the top of the drive', lost(r)); kept('(d)');
  console.log(''); map(OTHER2); r = await again('(e) a disk that has the folder above, with something in it', ['here']); await stopHost(r.h);
  row(!lost(r).includes('top'), '(e) at the top of the drive: nothing is removed', lost(r)); console.log(`    READ (e): beside something, removed: ${['drive', 'drive-2'].filter((a) => !r.files.includes(a)).join(', ') || 'nothing'}`);
  console.log(''); map(DISK); r = await again('(d, after) the first disk is back', ['here', 'drive']);
} catch (e) { reds++; console.log('STOPPED', e); } finally {
  const h = hosts.at(-1); if (h?.exitCode === null && h.connected) await stopHost(h).catch(() => {});
  for (const x of hosts) if (x.exitCode === null && x.signalCode === null) x.kill('SIGKILL'); board.kill('SIGKILL'); if (mapped) map(null);
  writeFileSync(join(F, 'hosts.log'), hosts.map((x, i) => `=== host ${i + 1}\n${x.log}`).join('\n')); console.log(`\nor165: ${reds} red`);
}
process.exit(reds ? 1 : 0);
