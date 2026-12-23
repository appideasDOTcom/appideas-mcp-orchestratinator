/**
 * History and Sessions on a real board and the real host (mobile-scratch-board,
 * the suites' stand-in Claude Code): what the page checks cannot say, since
 * answering-host.mjs answers those itself. A search longer than a snippet is
 * marked whole; a desk's own open conversation reads "open"; a search another
 * window replaced says so; Sessions after Leave and a take in another folder
 * shows nothing of the old one. Run by walk-history.sh (0.19.12).
 *
 * BLOCKS (400) sizes the large conversation that makes a search slow enough to
 * replace; raise it if "still running" is red. The take is a call, not a click.
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync, statSync, createWriteStream } from 'node:fs';
import { join } from 'node:path';
const [fix, shots] = process.argv.slice(2);
const { open, endBrowser } = await import('./drive.mjs');
const st = JSON.parse(readFileSync(join(fix, 'state.json'), 'utf8')); const base = `http://127.0.0.1:${st.hop}`; mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = async (p, b) => { const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
const get = (p) => fetch(base + p).then((r) => r.json());
let bad = 0; const row = (ok, name, got) => { if (!ok) bad++; console.log(`${ok ? '  ok ' : '  RED'} ${name}${ok ? '' : `\n        got ${JSON.stringify(got)}`}`); };
const until = async (f, ms = 20000) => { const t = Date.now(); for (;;) { const v = await f().catch(() => null); if (v) return v; if (Date.now() - t > ms) return null; await sleep(200); } };
try {
  const bl = (await get('/api/floor')).buildings.find((b) => b.default); await post('/api/admin/floor/building', { channel: 'docs-team', building: bl.id });
  const words = Array.from({ length: 29 }, (_, i) => `w${i}lantern`).join(' ').slice(0, 198); // longer than a 160-character snippet
  await post('/api/floor/chat', { channel: 'docs-team', agent: 'ops', text: `Please note: ${words} and that is all.` });
  row(await until(async () => (await get('/api/floor/turns?channel=docs-team&agent=ops')).rows?.some((t) => t.role === 'assistant' && t.text?.includes('w0lantern'))), 'the fixture: the words are said to a desk and answered');
  const A = await open({ base, view: 'floor', floor: '' }); const B = await open({ base, view: 'floor', floor: '' });
  const history = async (p) => { await p.click('#history'); await p.waitFor(`document.querySelector('#dlg #hist-query')`); };
  const search = (p, q) => p.evalJs(`(() => { const i = document.querySelector('#dlg #hist-query'); i.focus(); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return 1; })()`);
  const read = (p) => p.evalJs(`({ cover: document.querySelector('#dlg .hist-cover')?.textContent ?? null, rows: document.querySelectorAll('#dlg .hist-row').length, marks: [...document.querySelectorAll('#dlg .hist-row mark')].map((m) => m.textContent), text: document.querySelector('#dlg .hist-rows')?.textContent.slice(0, 200) })`);
  await A.front(); await history(A); await search(A, words);
  const first = await until(async () => { const r = await read(A); return / read \d+ conversation/.test(r.cover ?? '') ? r : null; }); await A.shot(`${shots}/snippet.png`, '#dlg');
  row(first?.rows === 1 && first.marks.length > 0 && first.marks.every((m) => m === words), `a search longer than a snippet (${words.length} characters) is found, and its row marks the whole of it`, first ?? await read(A));
  const metas = (p) => p.evalJs(`[...document.querySelectorAll('#dlg .hist-row')].map((r) => r.querySelector('.sess-meta').textContent)`);
  const inSearch = await metas(A); await A.click('#dlg [data-do="history-clear"]'); await A.click('#dlg [data-do="history-look"]').catch(() => {}); await until(async () => (await metas(A)).length > 1);
  const inRecent = await metas(A); await A.shot(`${shots}/recent.png`, '#dlg'); await A.evalJs(`document.querySelector('#dlg').close(), 1`); await history(A);
  row(inSearch.length === 1 && / · open$/.test(inSearch[0]), 'a search says of a desk\'s own open conversation that it is open, not in an editor', inSearch);
  row(inRecent.some((m) => / · open$/.test(m)) && !inRecent.some((m) => /in your editor/.test(m)), 'and so does the recent list', inRecent);
  // One conversation large enough that a search takes seconds.
  const proj = join(st.home, '.claude', 'projects'); const dir = readdirSync(proj).map((d) => join(proj, d)).find((d) => d.endsWith('api-server'));
  const one = readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => readFileSync(join(dir, f), 'utf8').split('\n').find((l) => l.includes('"type":"user"'))).find(Boolean);
  const id = '99999999-1111-4222-8333-444444444444'; const line = JSON.parse(one); line.sessionId = id; line.message = { role: 'user', content: 'filler '.repeat(60) };
  const w = createWriteStream(join(dir, `${id}.jsonl`)); const block = Array.from({ length: 2000 }, (_, i) => JSON.stringify({ ...line, uuid: `f-${i}` })).join('\n') + '\n';
  for (let i = 0; i < Number(process.env.BLOCKS ?? 400); i++) if (!w.write(block)) await new Promise((r) => w.once('drain', r)); await new Promise((r) => w.end(r));
  console.log(`  (a conversation of ${Math.round(statSync(join(dir, `${id}.jsonl`)).size / 1e6)} MB added)`);
  await history(B);
  const t0 = Date.now(); await search(A, 'lantern one'); await sleep(250); const during = await read(A); await search(B, 'lantern two');
  const replaced = await until(async () => { const r = await read(A); return /a newer search replaced this one/.test(r.cover ?? '') ? { ...r, ms: Date.now() - t0 } : null; }, 15000); await A.shot(`${shots}/replaced.png`, '#dlg');
  row(/waiting for/.test(during.cover ?? ''), 'the fixture: the first window\'s search is still running when the second window searches', during);
  row(!!replaced, 'the first window\'s search, replaced by another window\'s, says so', await read(A)); if (replaced) console.log(`        after ${replaced.ms} ms: "${replaced.cover}" · list: "${replaced.text}"`);
  const other = await until(async () => { const r = await read(B); return / read \d+ conversation/.test(r.cover ?? '') ? r : null; }, 90000);
  row(!!other && !/replaced/.test(other.cover), 'and the second window\'s is answered as itself', other ?? await read(B)); if (other) console.log(`        "${other.cover}"`);
  // Sessions, Leave, the same agent taken in another folder, Sessions again.
  await B.close(); const P = await open({ base, view: 'floor', floor: 'docs-team' }); await P.front();
  const opener = '#floor-rooms .desk[data-agent="ops"] .deskHit';
  await P.click(opener); await P.waitFor(`document.querySelector('#floor-panel [data-act="sessions"]')`); await P.click('#floor-panel [data-act="sessions"]');
  const rowsOf = () => P.evalJs(`({ rows: [...document.querySelectorAll('#dlg .sess-row .sess-title')].map((x) => x.textContent), empty: document.querySelector('#dlg .sess-empty')?.textContent ?? null })`);
  const before = await until(async () => { const r = await rowsOf(); return r.rows.length ? r : null; }); row(!!before, 'the fixture: Sessions lists the desk\'s conversation', await rowsOf());
  await P.evalJs(`document.querySelector('#dlg')?.close?.(), 1`); await sleep(300);
  await P.click('#floor-panel [data-act="leave-desk"]'); await P.waitFor(`document.querySelector('#dlg [data-do="desk-leave"]')`); await P.shot(`${shots}/leave.png`, '#dlg'); await P.click('#dlg [data-do="desk-leave"]');
  row(await until(async () => !(await get('/api/floor')).channels.flatMap((c) => c.desks.map((d) => ({ ...d, ch: c.channel }))).some((d) => d.ch === 'docs-team' && d.agent === 'ops' && d.hosted?.live)), 'Leave desk takes the desk off the host');
  const now = await get('/api/floor/sessions?channel=docs-team&agent=ops'); row((now.rows ?? []).length === 0 && now.at === null, 'after Leave the board holds no list of the old folder\'s conversations', { at: now.at, rows: now.rows?.length });
  const f = await get('/api/floor'); const host = f.hosts.find((h) => h.live) ?? f.hosts[0];
  const took = await post('/api/floor/desk', { host_id: host.host_id, path: join(st.root, 'mobile-app'), channel: 'docs-team', agent: 'ops' }); console.log(`        (taken in mobile-app: ${took.status} ${took.error ?? took.action ?? ''})`);
  row(await until(async () => (await get('/api/floor')).channels.find((c) => c.channel === 'docs-team')?.desks.some((d) => d.agent === 'ops' && d.hosted)), 'the fixture: the same agent is taken in another folder');
  await P.goto(base); await P.waitFor(`document.querySelector(${JSON.stringify(opener)})`, { timeout: 15000 }); await P.click(opener); await P.waitFor(`document.querySelector('#floor-panel [data-act="sessions"]')`); await P.click('#floor-panel [data-act="sessions"]');
  const seen = []; const t1 = Date.now(); while (Date.now() - t1 < 6000) { seen.push(...(await rowsOf()).rows); await sleep(60); } await P.shot(`${shots}/sessions-after.png`, '#dlg');
  row(!seen.some((t) => before?.rows.includes(t)), 'Sessions on the new folder never shows a conversation of the old one', [...new Set(seen)]); const last = await rowsOf(); console.log(`        ends as: ${JSON.stringify(last)}`);
  console.log(`  page errors: ${JSON.stringify([...(A.console?.() ?? []), ...(P.console?.() ?? [])])}`);
} catch (e) { bad++; console.log(`  RED stopped: ${e.message}`); }
await endBrowser(); console.log(bad ? `FAIL · ${bad} red` : 'PASS'); process.exit(bad ? 1 : 0);
