// Who a message says it is from, by who reads it: `from` and `text` on every
// path a phone reads, for an owner and two guests, on this tree or on any
// released version; and since 0.20.9 `by`, who wrote it, said outright
// (OR-162): the sender's own copy and the send are `you: true` under the
// sender's name, the copy with the typed words in `by.words`. Real servers, signed relay requests, turns filed the way
// a host files them. No Claude Code, no tokens, nothing on a screen.
//
//   . scripts/node-floor.sh
//   node .claude/skills/mobile-scratch-board/senders.mjs                    # this tree
//   node .claude/skills/mobile-scratch-board/senders.mjs v0.19.10 v0.19.12  # released versions
//   … --port 9471 (one port a version, from here up)   --keep (leave the scratch folder)
// Versions run side by side, four at a time; each prints when it is done.
//
// Exit 0: every cell is as RULES says. A version is one `git archive` in a
// scratch folder under the temp dir, run on this repo's node_modules and
// deleted at the end; the server is ended by the handle this script holds.
// Written 2026-12-23 for QA's 18622 and 18669 (the phone's 0.19.12 review).
import { spawn, execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { createHmac } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(fileURLToPath(import.meta.url), '../../../..');
const args = process.argv.slice(2);
const take = (flag) => { const i = args.indexOf(flag); return i < 0 ? null : args.splice(i, 2)[1]; };
const PORT = Number(take('--port') ?? 9471);
const KEEP = args.includes('--keep');
const refs = args.filter((a) => a !== '--keep');
if (!refs.length) refs.push('tree');

const SECRET = 'a'.repeat(32) + 'b'.repeat(32);
const KEY = 'senders-key';
const ORIGIN = 'http://b7k2.localhost:8780';
const CH = 'fl';
const scratch = mkdtempSync(join(tmpdir(), 'orch-senders-'));
let red = 0;

/** At least this version? The tree is newer than any tag. */
const since = (ref, want) => {
  if (ref === 'tree') return true;
  const n = (v) => v.replace(/^v/, '').split('.').map(Number);
  const [a, b] = [n(ref), n(want)];
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
};

function lay(ref) {
  const dir = join(scratch, ref);
  mkdirSync(dir);
  if (ref === 'tree') for (const p of ['src', 'package.json']) cpSync(join(REPO, p), join(dir, p), { recursive: true });
  else {
    const tar = join(scratch, `${ref}.tar`);
    execFileSync('git', ['-C', REPO, 'archive', '-o', tar, ref]);
    execFileSync('tar', ['-xf', tar, '-C', dir]);
    rmSync(tar);
  }
  mkdirSync(join(dir, 'data'), { recursive: true });
  symlinkSync(join(REPO, 'node_modules'), join(dir, 'node_modules'), 'junction');
  return dir;
}

async function measure(ref, port) {
  const root = lay(ref);
  const B = `http://127.0.0.1:${port}`;
  const said = [`\n${ref}`];
  const proc = spawn(process.execPath, ['src/server.js'], {
    cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ORCH_ADDONS_LIST: process.env.ORCH_ADDONS_LIST || 'off', PORT: String(port), HOST: '127.0.0.1', DB_PATH: './data/p.db', ORCH_AUTH_TOKEN: KEY, ORCH_AUTH_MODE: 'enforce', ORCH_RELAY_SECRET: SECRET },
  });
  let log = '';
  proc.stdout.on('data', (d) => { log += d; }); proc.stderr.on('data', (d) => { log += d; });
  const ended = new Promise((r) => proc.once('exit', r));
  const sign = (p) => {
    const raw = Buffer.from(JSON.stringify({ v: 1, origin: ORIGIN, iat: Date.now(), ...p })).toString('base64url');
    return { 'x-orch-relay': raw, 'x-orch-relay-sig': createHmac('sha256', SECRET).update(raw).digest('hex'), origin: ORIGIN };
  };
  const post = async (path, body, headers = {}) => {
    const r = await fetch(B + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const b = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`${path} ${r.status} ${JSON.stringify(b)}`);
    return b;
  };
  const get = async (path, headers = {}) => (await fetch(B + path, { headers })).json();
  try {
    for (let i = 0; ; i++) {
      if (proc.exitCode !== null) throw new Error(`the server ended: ${log.slice(-400)}`);
      try { if ((await fetch(`${B}/health`)).ok) break; } catch { /* not yet */ }
      if (i > 100) throw new Error(`the server did not answer: ${log.slice(-400)}`);
      await sleep(100);
    }
    const building = (await get('/api/buildings')).buildings[0].id;
    const Chris = { op: 'op_chris', name: 'Chris', role: 'owner' };
    const Sam = { op: 'op_s', name: 'Sam', role: 'guest', buildings: [building] };
    const Pat = { op: 'op_p', name: 'Pat', role: 'guest', buildings: [building] };
    const protocol = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).protocol;
    // Four agents each, one per path: a guest's second nudge of one agent is
    // refused for two minutes (nudge_quiet), from the room or the desk alike.
    const hosts = { odev: ['h-own', null], sdev: ['op_s~mac', Sam], pdev: ['op_p~mac', Pat] };
    const asHost = (p) => ({ 'x-orchestratinator-key': KEY, ...(p ? sign(p) : {}) });
    const agents = [];
    for (const [base, [id, p]] of Object.entries(hosts)) {
      const mine = ['m1', 'm2', 'n1', 'n2'].map((x) => base + x);
      agents.push(...mine);
      await post('/api/host/register', { host_id: id, name: id, protocol, desks: mine.map((a) => ({ channel: CH, agent: a, cwd: `/x/${a}`, session_id: `s-${a}` })) }, asHost(p));
    }
    // Before this the board has no owner's name (`owner` null, "the board owner").
    await fetch(`${B}/api/relay/hello`, { headers: sign(Chris) });
    // The host's half: take the work, and file its words as the user's turn.
    const deliver = async () => {
      for (const [id, p] of Object.values(hosts)) {
        const { work = [] } = await get(`/api/host/work?host_id=${encodeURIComponent(id)}&wait=0`, asHost(p));
        for (const w of work) if (w.kind === 'chat') await post('/api/host/events', { host_id: id, events: [{ type: 'turn', channel: CH, agent: w.agent, session_id: `s-${w.agent}`, role: 'user', text: w.payload.text }] }, asHost(p));
      }
    };
    await deliver();
    const room = (await post('/api/floor/meeting', { channel: CH, agents })).room.id;
    await deliver();
    const last = (rows, agent = null) => rows.filter((r) => r.role === 'user' && (!agent || r.agent === agent)).at(-1) ?? {};
    const conv = async (agent, p) => last((await get(`/api/floor/turns?channel=${CH}&agent=${agent}&limit=50`, sign(p))).rows);
    const inRoom = (p) => get(`/api/floor/meeting/turns?id=${room}&limit=200`, sign(p));

    const check = (what, got, want) => {
      const ok = JSON.stringify(got) === JSON.stringify(want);
      if (!ok) red++;
      said.push(`  ${ok ? '✓' : '✗'} ${what}: ${JSON.stringify(got)}${ok ? '' : `  want ${JSON.stringify(want)}`}`);
    };
    // [who sends, signed as (null: the keyboard), whose agent, who reads]
    // The owner's bell sets a guest's quiet time too, so the keyboard is last.
    const cases = [
      ['the owner\'s phone → Sam\'s agent', Chris, 'sdev', Chris, 'Chris'],
      ['Sam → the owner\'s agent', Sam, 'odev', Sam, 'Sam'],
      ['Sam → Pat\'s agent', Sam, 'pdev', Sam, 'Sam'],
      ['the keyboard → Pat\'s agent, read on the owner\'s phone', null, 'pdev', Chris, 'Chris'],
      ['the owner\'s phone → his OWN agent', Chris, 'odev', Chris, null],
    ];
    let n = 0;
    for (const [who, p, base, reader, name] of cases) for (const kind of ['message', 'nudge']) {
      const h = p ? sign(p) : {};
      const [desk, roomed] = [1, 2].map((i) => base + kind[0] + i);
      const words = () => (kind === 'nudge' ? 'nudge' : `hello ${++n}`);
      const typed = words();
      await post('/api/floor/chat', { channel: CH, agent: desk, text: typed }, h); await deliver();
      const c = await conv(desk, reader);
      const row = last((await inRoom(reader)).rows, desk);
      await post('/api/floor/meeting/send', { id: room, text: words(), to: [roomed] }, h); await deliver();
      const send = (await inRoom(reader)).sends.at(-1);
      const line = name && kind === 'message' && since(ref, 'v0.19.11') ? `From ${name}:\n\n` : '';
      check(`${who}, ${kind}: from [conversation, room row, room sends]`, [c.from ?? null, row.from ?? null, send.from ?? null], [name, name, p ? p.name : null]);
      check(`${who}, ${kind}: text [conversation, room row]`, [c.text, row.text], [typed, line + typed]);
      // The sender reads its own: a person, by the name the board knows the
      // sender by (the owner's, from his app's hello, at the keyboard and at
      // his own agent too), and `you`.
      if (since(ref, 'v0.20.9')) { const own = { kind: 'person', name: p ? p.name : 'Chris', you: true }; check(`${who}, ${kind}: by [conversation, room row, room sends]`, [c.by ?? null, row.by ?? null, send.by ?? null], [kind === 'nudge' ? own : { ...own, words: typed }, kind === 'nudge' ? own : { ...own, words: typed }, own]); }
    }
    // Everybody else reads the line in a conversation too (0.19.11).
    await post('/api/floor/chat', { channel: CH, agent: 'odevm1', text: 'for others' }, sign(Sam)); await deliver();
    for (const [nm, p] of [['the owner', Chris], ['Pat', Pat]]) {
      const c = await conv('odevm1', p);
      check(`Sam's message to the owner's agent, read by ${nm}: [from, text]`, [c.from, c.text], ['Sam', `${since(ref, 'v0.19.11') ? 'From Sam:\n\n' : ''}for others`]);
      if (since(ref, 'v0.20.9')) check(`Sam's message to the owner's agent, read by ${nm}: by`, c.by ?? null, { kind: 'person', name: 'Sam', you: false, words: 'for others' });
    }
  } catch (e) {
    red++;
    said.push(`  ✗ ${ref} stopped: ${e.message}`);
  } finally {
    if (proc.exitCode === null) proc.kill();
    await ended;
    console.log(said.join('\n'));
  }
}

try {
  for (let i = 0; i < refs.length; i += 4) await Promise.all(refs.slice(i, i + 4).map((ref, k) => measure(ref, PORT + i + k)));
} finally {
  if (KEEP) console.log(`\nkept: ${scratch}`);
  else rmSync(scratch, { recursive: true, force: true });
}
console.log(red ? `\n${red} cell(s) not as expected` : '\nevery cell as expected');
process.exitCode = red ? 1 : 0;
