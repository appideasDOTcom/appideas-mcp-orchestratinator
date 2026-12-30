// A folder reached through a drive letter that stands for another path, with REAL Claude Code (haiku, hidden), before and after a core change.
//   node letters.mjs <S|W|C> <core before> <core after> <port>      (two cores with node_modules; about 30 to 60 s)
// S a subst letter, W a mapped network drive of this PC, C the controls. The second core starts on the first one's board, record and bindings: an update.
// Bound by hand, by .mcp.json and by Take a desk; Take a desk's list; C is a junction, c:\ for C:\, a second session, a folder taken after.
// With C, the four linktake rows are red on every version: Take is refused a folder named by its junction's path. On W a folder is not in
// Take a desk's list (0.20.7), so those three rows are red too.
// It runs REAL Claude Code on the signed-in account (haiku, hidden, about ten short turns): a yes first, through the Lead or QA.
// It maps the letter and unmaps it, writes under %TEMP%, and takes its own entries out of ~/.claude.json and ~/.claude/projects at the end;
// "NOT CLEANED" or "NOT UNMAPPED" in its output says it could not. The letter must be free: S: for S, W: for W.
// core-windows, 0.20.7 (OR-236), 2026-12-30.
import { execFileSync, fork, spawn } from 'node:child_process'; import { randomBytes } from 'node:crypto'; import { homedir, tmpdir } from 'node:os';
import { existsSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'; import { dirname, join, resolve } from 'node:path';
const [G, c1, c2, port] = process.argv.slice(2), cores = [resolve(c1), resolve(c2)], B = `http://127.0.0.1:${port}`, H = `letters-${G.toLowerCase()}`, CH = `letters${G.toLowerCase()}`, L = { S: 'S', W: 'W' }[G];
const F0 = join(tmpdir(), `orch-cw-letters-${G}`); rmSync(F0, { recursive: true, force: true }); mkdirSync(F0); const F = realpathSync.native(F0), DISK = join(F, 'disk'); mkdirSync(DISK);
const CLAUDE = join(homedir(), '.local', 'bin', 'claude.exe'), env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE|NODE_OPTIONS$)/i.test(k)));
const KEY = randomBytes(12).toString('hex'), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), until = async (fn, ms) => { const end = Date.now() + ms; for (;;) { const v = await (async () => fn())().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(250); } };
const j = async (p, b) => { const r = await fetch(B + p, { method: b ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: b && JSON.stringify(b) }); return { http: r.status, ...(await r.json().catch(() => ({}))) }; };
let reds = 0; const row = (ok, what, saw) => { if (!ok) reds++; console.log(`  ${ok ? '✓' : '✗'} ${what}${saw === undefined ? '' : `  — ${typeof saw === 'string' ? saw : JSON.stringify(saw)}`}`); return ok; };
if (L && existsSync(`${L}:\\`)) throw new Error(`${L}: is in use`);
const unc = `\\\\localhost\\${DISK[0]}$${DISK.slice(2)}`;
const map = () => { if (G === 'S') execFileSync('subst', ['S:', DISK], { windowsHide: true }); if (G === 'W') execFileSync('net', ['use', 'W:', unc, '/persistent:no'], { windowsHide: true, stdio: 'ignore' }); };
const unmap = () => { try { if (G === 'S') execFileSync('subst', ['S:', '/d'], { windowsHide: true }); if (G === 'W') execFileSync('net', ['use', 'W:', '/delete', '/y'], { windowsHide: true, stdio: 'ignore' }); } catch (e) { console.log(`NOT UNMAPPED: ${e.message}`); } };
const at = (n) => (L ? `${L}:\\${n}` : join(DISK, n)), folder = (n) => { mkdirSync(join(DISK, n, '.claude'), { recursive: true }); writeFileSync(join(DISK, n, '.claude', 'settings.json'), '{"model":"haiku"}\n'); };
const add = (cwd, agent) => execFileSync(CLAUDE, ['mcp', 'add', '-s', 'local', '-t', 'http', 'orchestratinator', `${B}/mcp`, '-H', `X-Channel: ${CH}`, '-H', `X-Agent: ${agent}`, '-H', `X-Orchestratinator-Key: ${KEY}`], { cwd, env, encoding: 'utf8', windowsHide: true }).match(/\[project: (.*)\]/)?.[1];
const desk = async (a) => (await j('/api/floor')).channels?.find((c) => c.channel === CH)?.desks.find((d) => d.agent === a), turns = async (a) => (await j(`/api/floor/turns?channel=${CH}&agent=${a}&limit=200`)).rows ?? [];
const ask = async (a, text, want) => { const top = Math.max(0, ...(await turns(a)).map((t) => t.id)); const r = await j('/api/floor/chat', { channel: CH, agent: a, text }); if (r.http !== 200) return `refused ${r.http} ${r.code ?? r.error ?? ''}`; const t = await until(async () => (await turns(a)).find((x) => x.id > top && (x.role === 'error' || (x.role === 'assistant' && want.test(x.text ?? '')))), 45_000); return t?.role === 'assistant' ? true : `no answer; ${(await turns(a)).filter((x) => x.id > top).map((x) => `${x.role}: ${String(x.text).slice(0, 90)}`).join(' | ')}`; };
const logs = []; const startHost = (core, n) => { const file = join(F, `host-${n}.log`), out = openSync(file, 'a'); logs.push(file); return fork('host/index.js', [], { cwd: core, env: { ...env, ORCH_AUTH_TOKEN: KEY, ORCH_URL: B, ORCH_HOST_ID: H, ORCH_HOST_NAME: H, ORCH_HOST_CONFIG: join(F, 'cfg', 'host.json'), ORCH_HOST_UPLOADS: join(F, 'cfg', 'uploads'), ORCH_HANDED_FILE: join(F, 'cfg', 'handed.json'), ORCH_DESK_PIDS_DIR: join(F, 'cfg'), ORCH_CANARY: 'off', ORCH_ADDONS_LIST: 'off' }, stdio: ['ignore', out, out, 'ipc'], windowsHide: true }); };
const stopHost = async (h) => { const g = new Promise((r) => h.once('exit', () => r(true))); h.send({ type: 'stop' }); if (await Promise.race([g, sleep(20_000)]) !== true) { h.kill('SIGKILL'); console.log('  (the host had to be ended)'); } };
const WORDS = {}, word = (a) => (WORDS[a] ??= `W${randomBytes(3).toString('hex').toUpperCase()}`);
const board = spawn(process.execPath, ['src/server.js'], { cwd: cores[1], env: { ...env, PORT: port, HOST: '127.0.0.1', DB_PATH: join(F, 'board.db'), ORCH_AUTH_TOKEN: KEY, ORCH_ADDONS_LIST: 'off', ORCH_UPLOAD_DIR: join(F, 'staged') }, stdio: 'ignore', windowsHide: true }); let host = null;
const seat = async (a, path) => { await j('/api/floor/browse', { host_id: H, path: dirname(path) }); await sleep(1500); const r = await j('/api/floor/desk', { host_id: H, path, channel: CH, agent: a }); return r.http !== 200 ? `refused ${r.http} ${r.code ?? r.error}` : (await until(async () => (await desk(a))?.hosted?.live || (readFileSync(logs.at(-1), 'utf8').includes(`${CH}/${a}: bound`) && /did not find the desk/.test(readFileSync(logs.at(-1), 'utf8').split(`${CH}/${a}:`).at(-1)) && 'refused'), 30_000)) === true ? true : `not live: ${JSON.stringify((await turns(a)).slice(-1)[0]?.text)}`; };
const listed = async (n) => (await j('/api/floor/folders')).hosts.find((h) => h.host_id === H).folders.filter((f) => f.path.split(/[\\/]/).at(-1).toLowerCase() === n).map((f) => [f.path.replace(F, '…'), f.bound ? f.bound.agent : 'not bound']);
const first = (names) => Promise.all(names.map(async (a) => { const ok = await ask(a, `Remember this word: ${word(a)}. Reply with exactly: NOTED ${word(a)}`, new RegExp(word(a))); return [a, ok, (await desk(a))?.hosted?.session_id ?? null, (await desk(a))?.hosted?.cwd ?? (await desk(a))?.cwd ?? null]; }));
try {
  map(); if (L) console.log(`${L}:\\ resolves to ${realpathSync.native(`${L}:\\`)} (native), ${realpathSync(`${L}:\\`)} (JavaScript)`);
  const N = L ? { hand: 'hand', mcp: 'team', take: 'take', late: 'late' } : { plain: 'plain', case: 'case', behind: 'target', late: 'late' };
  for (const n of new Set(Object.values(N))) folder(n);
  if (!L) { folder('linked'); folder('linktake'); mkdirSync(join(F, 'links')); for (const n of ['linked', 'linktake']) symlinkSync(join(DISK, n), join(F, 'links', n), 'junction'); }
  mkdirSync(join(F, 'cfg')); writeFileSync(join(F, 'cfg', 'host.json'), JSON.stringify({ roots: L ? [`${L}:\\`] : [DISK, join(F, 'links')], url: B, token: KEY }));
  if (!await until(async () => (await fetch(`${B}/health`)).ok, 15_000)) throw new Error('no board');
  const names = [];
  if (L) { console.log(`Claude Code files a binding made in ${at('hand')} under: ${add(at('hand'), 'hand')}`); names.push('hand', 'mcp', 'take');
    writeFileSync(join(DISK, 'team', '.mcp.json'), JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${B}/mcp`, headers: { 'X-Channel': CH, 'X-Agent': 'mcp', 'X-Orchestratinator-Key': KEY } } } })); }
  else { console.log(`Claude Code files a binding made through the junction under: ${add(join(F, 'links', 'linked'), 'linked')}`); names.push('linked', 'plain', 'case', 'linktake'); }
  for (const [i, core] of cores.entries()) {
    console.log(`\n${i ? 'THEN' : 'FIRST'}: host ${execFileSync('git', ['-C', core, 'log', '-1', '--format=%h'], { encoding: 'utf8' }).trim()}${execFileSync('git', ['-C', core, 'status', '--porcelain', 'host'], { encoding: 'utf8' }).trim() ? ' + patch' : ''}`);
    host = startHost(core, i + 1); await until(async () => (await j('/api/floor')).hosts?.some((h) => h.host_id === H && h.live !== false), 20_000);
    const was = {};
    if (!i) {
      if (L) row(await seat('take', at('take')) === true, `taken from the floor at ${at('take')}: live`); else { row(await seat('plain', at('plain')) === true, 'plain: taken, live'); row(await seat('case', at('case').replace(/^C/, 'c')) === true, 'case: taken by c:\\…, live'); row(await seat('linktake', join(F, 'links', 'linktake')) === true, 'linktake: taken through the junction, live'); }
      for (const [a, ok, sid, cwd] of await first(names)) { row(ok === true, `${a}: its first message is answered`, ok === true ? cwd ?? undefined : ok); was[a] = [ok, sid]; }
      const of = L ? 'take' : 'plain', t = await j('/api/floor/desk/twin', { channel: CH, agent: of }); row(t.http === 200 && await until(async () => (await desk(t.agent))?.hosted?.live, 25_000), `a second session of ${of} comes up`, t.agent ?? t); if (t.agent) { names.push(t.agent); const [r] = await first([t.agent]); row(r[1] === true, `${t.agent}: answered`, r[1] === true ? undefined : r[1]); was[t.agent] = [r[1], r[2]]; }
      globalThis.before = was;
    } else {
      const lives = await Promise.all(names.map((a) => until(async () => (await desk(a))?.hosted?.live, 20_000))); names.forEach((a, i) => row(lives[i], `${a}: live after the update`));
      for (const [a, ok] of await Promise.all(names.map(async (a) => [a, before[a][0] === true ? await ask(a, 'Which word did I ask you to remember? Reply with that word only.', new RegExp(word(a))) : (await first([a]))[0][1]]))) { const s = (await desk(a))?.hosted?.session_id ?? null; row(ok === true, before[a][0] === true ? `${a}: answers after the update and still knows its word` : `${a}: not answered before, answered now`, ok === true ? undefined : ok); if (before[a][0] === true) row(s === before[a][1], `${a}: on the conversation it had`, s === before[a][1] ? undefined : [before[a][1], s]); }
      row(await seat('late', at('late')) === true, 'late: a folder taken after the update, live'); { const [r] = await first(['late']); row(r[1] === true, 'late: its first message is answered', r[1] === true ? undefined : r[1]); }
    }
    if (L) for (const n of i ? ['take', 'late', 'hand', 'team'] : ['take']) { const l = await listed(n); (i ? row : (o, w, x) => console.log('    ' + w, JSON.stringify(x)))(l.length === 1 && l[0][1] !== 'not bound', `${n}: in Take a desk's list once, as bound`, l); }
    for (const n of ['take', 'late', 'hand']) { const d = await desk(n); if (d) console.log(`    ${n} runs in ${String(d.hosted?.cwd ?? d.cwd).replace(F, '…')}`); }
    console.log(`  bindings now: ${Object.entries(JSON.parse(readFileSync(join(homedir(), '.claude.json'), 'utf8')).projects).filter(([, v]) => Object.values(v.mcpServers ?? {}).some((s) => s.headers?.['X-Channel'] === CH)).map(([k, v]) => `${Object.values(v.mcpServers)[0].headers['X-Agent']}=${k.replace(F.replaceAll('\\', '/'), '…')}`).join(', ')}`);
    for (const l of readFileSync(logs.at(-1), 'utf8').split(/\r?\n/).filter((x) => /letting|bound to nothing|gone from|error|could not|warn/i.test(x)).slice(0, 8)) console.log(`    ${l.replaceAll(F, '…').slice(0, 230)}`);
    await stopHost(host); host = null;
  }
} catch (e) { reds++; console.log('STOPPED', e); } finally {
  if (host) await stopHost(host); board.kill('SIGKILL'); unmap();
  // Out of Claude Code's own files: only what this run made, and only if nobody wrote the file meanwhile.
  const cfg = join(homedir(), '.claude.json'), mine = (k, v) => k.replaceAll('/', '\\').toLowerCase().includes(`orch-cw-letters-${G}`.toLowerCase()) || (L && new RegExp(`^${L}:/(hand|team|take|late)?$`, 'i').test(k)) || Object.values(v.mcpServers ?? {}).some((s) => s.headers?.['X-Channel'] === CH); let left = 1;
  for (let i = 0; i < 8 && left; i++) { const raw = readFileSync(cfg, 'utf8'), o = JSON.parse(raw), ks = Object.entries(o.projects ?? {}).filter(([k, v]) => mine(k, v)).map(([k]) => k); if (!(left = ks.length)) break; for (const k of ks) delete o.projects[k]; writeFileSync(`${cfg}.letters`, JSON.stringify(o, null, 2)); if (readFileSync(cfg, 'utf8') === raw) { renameSync(`${cfg}.letters`, cfg); left = 0; } else { rmSync(`${cfg}.letters`); await sleep(200); } }
  const P = join(homedir(), '.claude', 'projects'); for (const d of readdirSync(P).filter((d) => d.includes(`orch-cw-letters-${G}`) || (L && new RegExp(`^${L}--(hand|team|take|late)?$`).test(d)))) rmSync(join(P, d), { recursive: true, force: true });
  console.log(`\nletters ${G}: ${reds} red${left ? `; NOT CLEANED: ${left} entries in .claude.json` : ''}`);
}
process.exit(reds ? 1 : 0);
