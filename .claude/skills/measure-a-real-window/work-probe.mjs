// 0.20.3: what the release added to the work a host does, on a REAL Claude Code.
// A scratch board and this tree's host, the events fixture with a view and
// reads ["work"] added (a copy; the tree's fixture is not changed), one haiku
// desk, two turns: a Bash permission left open ~8 s, an AskUserQuestion left
// open ~8 s. Reads work_spans and what the fixture's connector heard.
//   node work-probe.mjs <repo> <state dir> [port]     (cwd = repo)
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync, openSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';

const REPO = process.argv[2]; const ST0 = process.argv[3]; const PORT = Number(process.argv[4] ?? 8983);
rmSync(ST0, { recursive: true, force: true }); mkdirSync(ST0, { recursive: true }); const ST = realpathSync(ST0);
const B = `http://127.0.0.1:${PORT}`; const H = 'work-probe'; const CH = 'wp'; const AGENT = 'alpha';
const DIR = join(ST, 'folders', 'alpha'); const KEY = randomBytes(16).toString('hex'); const HOLD = 8000;
const t0 = Date.now(); const say = (s) => console.log(`+${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`);
let fails = 0; const row = (ok, what, saw = '') => { if (!ok) fails++; console.log(`  ${ok ? '✓' : '✗'} ${what}${saw === '' ? '' : `  — ${String(saw).slice(0, 600)}`}`); return ok; };
const api = async (p, b) => { const r = await fetch(B + p, b === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); const t = await r.text(); let x = null; try { x = JSON.parse(t); } catch { /* words */ } return { status: r.status, body: x ?? t }; };
const until = async (fn, ms = 90_000, every = 250) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(every); } };
const desk = async () => ((await api('/api/floor')).body.channels?.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === AGENT);
const turns = async () => (await api(`/api/floor/turns?channel=${CH}&agent=${AGENT}&limit=500`)).body.rows ?? [];
const asking = (ms = 120_000) => until(async () => { const d = await desk(); return d?.permission?.request_id ? d.permission : null; }, ms, 100);
const idle = (ms = 120_000) => until(async () => { const d = await desk(); return d && !d.working && !d.permission ? d : null; }, ms);
const load = () => execFileSync('uptime', { encoding: 'utf8' }).replace(/.*averages: /, '').trim();

mkdirSync(join(DIR, '.claude'), { recursive: true });
writeFileSync(join(DIR, '.claude', 'settings.json'), `${JSON.stringify({ model: 'haiku', permissions: { defaultMode: 'default', ask: ['Bash'] } })}\n`);
// The fixture, with a view and reads ["work"] (reads goes only with a view).
const FX = join(ST, 'addon'); cpSync(join(REPO, 'test/fixtures/addons/events'), FX, { recursive: true });
const man = JSON.parse(readFileSync(join(FX, 'addon.json'), 'utf8'));
man.view = { entry_point: 'view.html', scope: 'floor' }; man.reads = ['work'];
writeFileSync(join(FX, 'addon.json'), `${JSON.stringify(man, null, 2)}\n`);
writeFileSync(join(FX, 'view.html'), '<!doctype html><title>events</title><p>work-probe</p>\n');

const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE)/.test(k))), ORCH_ADDONS_LIST: 'off', ORCH_OPEN_URL: `file:${ST}/opened.txt` };
const procs = [];
const start = (args, e, log) => { const o = openSync(join(ST, log), 'a'); const p = spawn(process.execPath, args, { cwd: REPO, env: { ...env, ...e }, stdio: ['ignore', o, o] }); procs.push(p); writeFileSync(join(ST, `${log}.pid`), String(p.pid)); return p; };
const stop = async (p, ms = 10_000) => { if (p.exitCode !== null || p.signalCode !== null) return; const done = new Promise((ok) => p.once('exit', ok)); p.kill('SIGTERM'); await Promise.race([done, sleep(ms)]); if (p.exitCode === null && p.signalCode === null) p.kill('SIGKILL'); };
let seated = false;
const down = async () => {
  if (seated) { const l = await api('/api/floor/desk/leave', { channel: CH, agent: AGENT }).catch((e) => ({ status: String(e) })); say(`leave ${l.status}`); await sleep(3000); }
  for (const p of [...procs].reverse()) await stop(p);
  try { execFileSync('claude', ['mcp', 'remove', '-s', 'local', 'orchestratinator'], { cwd: DIR, env, stdio: 'ignore' }); } catch { /* already gone */ }
};
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, async () => { await down(); process.exit(130); });

try {
  console.log(`work-probe: ${execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim()} · ${execFileSync('claude', ['--version'], { encoding: 'utf8', env }).trim()} · board :${PORT} · ${ST} · load ${load()}`);
  start(['src/server.js'], { PORT: String(PORT), HOST: '127.0.0.1', DB_PATH: join(ST, 'board.db'), ORCH_AUTH_TOKEN: KEY, ORCH_WAKE_SPACING_MS: '0' }, 'board.log');
  if (!row(await until(async () => { try { return (await fetch(`${B}/health`)).ok; } catch { return false; } }, 15_000), 'the board is up')) throw new Error('no board');
  start(['host/index.js'], { ORCH_URL: B, ORCH_AUTH_TOKEN: KEY, ORCH_HOST_ID: H, ORCH_HOST_NAME: H, ORCH_HOST_ROOTS: join(ST, 'folders'), ORCH_HOST_CONFIG: join(ST, 'hostdata', 'host.json'), ORCH_HOST_SEATS: join(ST, 'seats'), ORCH_DESK_PIDS_DIR: join(ST, 'pids'), ORCH_CANARY: 'off', ORCH_TMUX: '/nonexistent/tmux' }, 'host.log');
  row(!!await until(async () => (await api('/api/addons')).body?.can_add?.find((h) => h.host_id === H) ?? null, 30_000), 'the host registered, and can take an add-on');
  await api('/api/floor/browse', { host_id: H, path: join(ST, 'folders') }); await sleep(1500);
  const take = await api('/api/floor/desk', { host_id: H, path: DIR, channel: CH, agent: AGENT }); seated = take.status === 200;
  row(take.status === 200 && !!await until(async () => (await desk())?.hosted?.live, 40_000), 'the desk is taken and live', take.status === 200 ? '' : JSON.stringify(take.body));

  // The add-on, as a page gives a folder.
  const files = Object.fromEntries(['addon.json', 'connector.js', 'view.html'].map((n) => [n, readFileSync(join(FX, n)).toString('base64')]));
  let r = await api('/api/addons/file', { files });
  row(r.status === 200 && r.body.id === 'events', 'the board read the manifest (reads ["work"], four events)', JSON.stringify(r.body.says?.map((s) => s.kind) ?? r.body));
  r = await api('/api/addons/add', { host_id: H, file: r.body.file, floors: [CH], settings: { name: 'n' } });
  const ok = await until(async () => { const a = (await api('/api/addons')).body.addons?.find((x) => x.id === 'events'); return a?.state?.code === 'ok' ? a : null; }, 30_000);
  row(r.status === 200 && !!ok, 'added through the board; the host has it on and answering', ok ? '' : JSON.stringify(r.body));

  console.log('\nturn 1: a Bash permission, left open about 8 s');
  let c = await api('/api/floor/chat', { channel: CH, agent: AGENT, text: 'Use the Bash tool to run exactly: touch probe-made.txt . Then reply with exactly: DONE-ONE' });
  row(c.status === 200, 'the message is taken', JSON.stringify(c.body).slice(0, 200));
  let p = await asking(); const p1 = Date.now();
  row(!!p && !p.questions?.length, 'the desk shows a permission', p ? `${p.tool ?? ''} ${p.summary ?? ''}` : 'none in 120 s');
  await sleep(HOLD);
  r = await api('/api/floor/permission', { channel: CH, agent: AGENT, request_id: p?.request_id, decision: 'allow' }); const held1 = Date.now() - p1;
  row(r.status === 200, `Approve is taken, ${held1} ms after the board first showed it`, r.status === 200 ? '' : JSON.stringify(r.body));
  row(!!await until(async () => (await turns()).find((t) => t.role === 'assistant' && /DONE-ONE/.test(t.text ?? '')), 90_000), 'the turn ends with its words');
  await idle();
  // Any further prompt in this turn would be a second wait: say so if one came.
  console.log('\nturn 2: an AskUserQuestion, left open about 8 s');
  await sleep(1500);
  c = await api('/api/floor/chat', { channel: CH, agent: AGENT, text: 'Use the AskUserQuestion tool to ask me exactly one question: "Pick a colour" with options Red and Blue. Then reply with exactly: PICKED- followed by the answer you received.' });
  row(c.status === 200, 'the message is taken', JSON.stringify(c.body).slice(0, 200));
  p = await asking(); const p2 = Date.now();
  row(p?.questions?.length === 1, 'the desk shows a form of one question', JSON.stringify(p?.questions?.map((q) => q.question) ?? p));
  await sleep(HOLD);
  r = await api('/api/floor/answer', { channel: CH, agent: AGENT, request_id: p?.request_id, answers: [{ choose: [2] }] }); const held2 = Date.now() - p2;
  row(r.status === 200, `the answer is taken, ${held2} ms after the board first showed it`, r.status === 200 ? '' : JSON.stringify(r.body));
  row(!!await until(async () => (await turns()).find((t) => t.role === 'assistant' && /PICKED-/.test(t.text ?? '')), 90_000), 'the turn ends with its words', (await turns()).filter((t) => t.role === 'assistant').map((t) => (t.text ?? '').slice(0, 60)).join(' | '));
  await idle(); await sleep(2500);

  console.log('\nwork_spans (the board\'s database, read-only)');
  const db = new DatabaseSync(join(ST, 'board.db'), { readOnly: true });
  const spans = db.prepare('SELECT id, kind, ask, started_at, ended_at, cut, tokens_in, tokens_out, cost_usd, model, session_id FROM work_spans WHERE channel = ? AND agent = ? ORDER BY id').all(CH, AGENT);
  db.close();
  const ms = (s) => (s.ended_at ? Date.parse(s.ended_at.replace(' ', 'T').replace(/Z?$/, 'Z')) - Date.parse(s.started_at.replace(' ', 'T').replace(/Z?$/, 'Z')) : null);
  for (const s of spans) console.log(`    #${s.id} ${s.kind.padEnd(8)} ask=${String(s.ask).padEnd(10)} ${s.started_at} → ${s.ended_at} (${ms(s)} ms) cut=${s.cut} in=${s.tokens_in} out=${s.tokens_out} cost=${s.cost_usd} model=${s.model}`);
  const waits = spans.filter((s) => s.kind === 'waiting');
  row(spans.every((s) => s.ended_at && s.cut === 0), 'every span is ended, none cut', spans.length);
  row(waits.length === 2 && waits[0].ask === 'permission' && waits[1].ask === 'question', 'two waiting spans: permission, then question', waits.map((s) => s.ask).join(','));
  row(waits.length === 2 && Math.abs(ms(waits[0]) - held1) < 1500, `the permission's wait is one span of about its real length`, `${waits[0] ? ms(waits[0]) : '-'} ms against ${held1} ms held`);
  row(waits.length === 2 && Math.abs(ms(waits[1]) - held2) < 1500, `the question's wait is one span of about its real length`, `${waits[1] ? ms(waits[1]) : '-'} ms against ${held2} ms held`);
  // A turn is the spans up to a working span that no waiting span follows directly.
  const turnsOf = []; let cur = [];
  for (let i = 0; i < spans.length; i++) { cur.push(spans[i]); const next = spans[i + 1]; if (spans[i].kind === 'working' && (!next || next.kind === 'working')) { turnsOf.push(cur); cur = []; } }
  if (cur.length) turnsOf.push(cur);
  const fig = (s) => s.tokens_in !== null || s.tokens_out !== null || s.cost_usd !== null || s.model !== null;
  console.log(`    turns read from the spans: ${turnsOf.map((t) => t.map((s) => `${s.kind[0]}${fig(s) ? '*' : ''}`).join('')).join('  ')}   (w working, a waiting... first letter; * carries figures)`);
  row(turnsOf.length === 2, 'the spans read as two turns', turnsOf.length);
  row(turnsOf.every((t) => fig(t.at(-1)) && t.at(-1).kind === 'working' && t.slice(0, -1).every((s) => !fig(s))), 'each turn\'s figures are on its last working span, and on no other');
  const last = turnsOf.map((t) => t.at(-1));
  row(last.every((s) => Number.isInteger(s.tokens_in) && Number.isInteger(s.tokens_out) && s.tokens_out > 0 && typeof s.cost_usd === 'number' && /haiku/.test(s.model ?? '')), 'with tokens in and out, a cost and the model', JSON.stringify(last.map((s) => [s.tokens_in, s.tokens_out, s.cost_usd, s.model])));

  console.log('\nwhat the fixture\'s connector heard');
  const heard = await until(async () => { const x = await api('/api/addons/call', { id: 'events', tool: 'heard', arguments: {} }); return x.body?.structured?.count >= 8 ? x.body.structured : null; }, 10_000)
    ?? (await api('/api/addons/call', { id: 'events', tool: 'heard', arguments: {} })).body?.structured;
  for (const e of heard?.events ?? []) console.log(`    ${JSON.stringify(e).slice(0, 400)}`);
  const ev = (heard?.events ?? []).map((e) => e.event);
  row(['work.started', 'work.ended', 'ask.opened', 'ask.closed'].every((k) => ev.includes(k)), 'all four events were heard', ev.join(' '));
  row(JSON.stringify(ev) === JSON.stringify(['work.started', 'ask.opened', 'ask.closed', 'work.ended', 'work.started', 'ask.opened', 'ask.closed', 'work.ended']), 'in order: started, opened, closed, ended, twice', ev.join(' '));
  const seqs = (heard?.events ?? []).map((e) => e.seq);
  row(seqs.length > 0 && seqs.every((s, i) => s === seqs[0] + i), 'seq without a gap', seqs.join(','));
  row(heard?.dropped === 0, 'dropped 0', `count ${heard?.count}, dropped ${heard?.dropped}, inits ${heard?.inits}`);
} catch (err) { fails++; console.log(`  ✗ stopped: ${err.stack ?? err}`); } finally {
  await down();
  console.log(`\n${fails ? `FAILS ${fails}` : 'every row green'} · load ${load()} · logs in ${ST}`);
}
process.exit(fails ? 1 : 0);
