#!/usr/bin/env node
/**
 * The restore routes with a large file: who is refused before it is read,
 * and whether a large backup goes back in (QA's M1 on #108, 0.20.3).
 *
 *   . scripts/node-floor.sh && node .claude/skills/verify-a-backup/restore-limits.mjs [<tree>] [--port 9740] [--rows 366000]
 *
 * <tree> is this folder by default, or another version's (a copy, a clone
 * with node_modules), to read old beside new. Every request goes to a board
 * of its own on a scratch database, removed at the end. About a minute.
 *
 * Read it so: the owner's rows are the control (hundreds of ms, and memory
 * grows by several times the file); a refused caller's are a few ms and a
 * few MB. A refusal that took as long as the owner's was made after the
 * file was read.
 *
 * Two things that misled the first try:
 * - fetch keeps connections, and a board started again on the same port
 *   gets the last one's: one restore ended ECONNRESET with no fault in the
 *   board. Hence node:http with `agent: false`.
 * - a file over the limit is answered only once all of it has been sent
 *   (body-parser lets it go by first), so a request that declares a length
 *   and sends one byte waits for good there. For who is refused before the
 *   read that same request is the right one: see `unsent` in test/auth.mjs.
 */
import { spawn, execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
const opt = (name, or) => { const i = args.indexOf(`--${name}`); return i < 0 ? or : Number(args.splice(i, 2)[1]); };
const PORT = opt('port', 9740);
const ROWS = opt('rows', 366_000);
const TREE = resolve(args[0] ?? new URL('../../..', import.meta.url).pathname);
const DIR = mkdtempSync(join(tmpdir(), 'restore-limits-'));
const DB = join(DIR, 'board.db');
const SECRET = 'a'.repeat(64);
const MB = 1048576;
const base = `http://127.0.0.1:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const send = (method, path, headers = {}, body = null) => new Promise((done) => {
  const t = Date.now();
  const rq = request(base + path, { method, agent: false, headers: { ...(body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {}), ...headers } }, (r) => {
    const ms = Date.now() - t;
    const got = []; r.on('data', (c) => got.push(c)).on('end', () => done({ status: r.statusCode, ms, text: Buffer.concat(got).toString('utf8') }));
  });
  rq.on('error', (e) => done({ status: e.code, ms: Date.now() - t, text: '' }));
  rq.end(body);
});
async function board(fn) {
  for (const x of ['', '-wal', '-shm']) rmSync(DB + x, { force: true });
  const p = spawn(process.execPath, [join(TREE, 'src/server.js')], { cwd: DIR, stdio: 'ignore', env: { PATH: process.env.PATH, HOME: DIR, ORCH_ADDONS_LIST: process.env.ORCH_ADDONS_LIST || 'off', PORT: String(PORT), HOST: '127.0.0.1', DB_PATH: DB, ORCH_AUTH_TOKEN: 'k'.repeat(24), ORCH_RELAY_SECRET: SECRET } });
  const gone = new Promise((r) => p.once('exit', r));
  try {
    for (let i = 0; ; i++) { if (p.exitCode !== null) throw new Error(`the board did not start (exit ${p.exitCode})`); if ((await send('GET', '/health')).status === 200) break; if (i > 200) throw new Error('the board did not start'); await wait(50); }
    const rss = () => Number(execFileSync('ps', ['-o', 'rss=', '-p', String(p.pid)])) / 1024;
    const first = rss(); let peak = first;
    const watch = setInterval(() => { try { peak = Math.max(peak, rss()); } catch { /* ended */ } }, 20);
    try { return { ...(await fn()), grew: Math.round(peak - first) }; } finally { clearInterval(watch); }
  } finally { p.kill(); await gone; }
}
const relayed = (role, more = {}) => {
  const raw = Buffer.from(JSON.stringify({ v: 1, op: 'op_x', name: 'X', role, origin: 'http://b7k2.localhost:8780', iat: Date.now(), ...more })).toString('base64url');
  return { 'x-orch-relay': raw, 'x-orch-relay-sig': createHmac('sha256', SECRET).update(raw).digest('hex') };
};

try {
  if ((await send('GET', '/health')).status === 200) throw new Error(`something answers on ${PORT} already: give --port`);
  console.log(`${TREE}\n\nwho is refused before a 200 MB file is read (status, time to the answer, memory)`);
  const file = Buffer.from(`{"backup":{"format":"x","pad":"${'x'.repeat(200 * MB)}"}}`);
  const callers = {
    'the owner (control)': () => ({}),
    'a guest': () => relayed('guest', { buildings: ['b_aaaaaaaaaa'] }),
    'another site': () => ({ origin: 'https://evil.example' }),
    'a bad relay signature': () => ({ ...relayed('owner'), 'x-orch-relay-sig': '0'.repeat(64) }),
  };
  for (const route of ['restore', 'restore-floor', 'floors']) {
    for (const [who, headers] of Object.entries(callers)) {
      const r = await board(async () => { const a = await send('POST', `/api/admin/backup/${route}`, headers(), file); await wait(100); return a; });
      console.log(`  ${route.padEnd(14)}${who.padEnd(24)}${r.status}  ${String(r.ms).padStart(5)} ms  +${r.grew} MB  ${r.text.replace(/\s+/g, ' ').slice(0, 70)}`);
    }
  }
  console.log(`\na backup of ${ROWS} work spans, out and back in`);
  const r = await board(async () => {
    const db = new (createRequire(join(TREE, 'package.json'))('better-sqlite3'))(DB);
    const put = db.prepare(`INSERT INTO work_spans (channel, agent, host_id, session_id, kind, ask, started_at, ended_at, cut, tokens_in, tokens_out, cost_usd, model)
      VALUES ('a-floor-with-an-ordinary-name', 'an-agent-with-a-name', 'a-computer.local (app)', 'e2932383-c767-415d-8db2-293d49093ed5', ?, ?, ?, ?, 0, ?, ?, ?, ?)`);
    db.transaction(() => {
      for (let i = 0; i < ROWS; i++) {
        const at = new Date(1735689600000 + i * 90_000).toISOString().replace('T', ' ').replace('Z', '');
        put.run(...(i % 2 ? ['waiting', 'permission', at, at, null, null, null, null] : ['working', null, at, at, 123456, 2345, 0.12345678, 'claude-opus-5-6']));
      }
    })();
    const out = await send('GET', '/api/admin/backup');
    const back = await send('POST', '/api/admin/backup/restore', {}, `{"confirm":"RESTORE","backup":${out.text}}`);
    const rows = db.prepare('SELECT COUNT(*) AS n FROM work_spans').get().n; db.close();
    return { out, back, rows };
  });
  console.log(`  export ${r.out.status}, ${(Buffer.byteLength(r.out.text) / MB).toFixed(0)} MB, ${r.out.ms} ms; restore ${r.back.status}, ${r.back.ms} ms, ${r.rows} rows, +${r.grew} MB  ${r.back.text.replace(/\s+/g, ' ').slice(0, 90)}`);
} catch (e) { console.error(e.message ?? e); process.exitCode = 1; } finally { rmSync(DIR, { recursive: true, force: true }); }
