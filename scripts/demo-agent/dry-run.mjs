#!/usr/bin/env node
/*
 * Play a whole demo.json against a scratch board, with nothing on screen:
 *   node scripts/demo-agent/dry-run.mjs <demo.json>     (Node 24: . scripts/node-floor.sh)
 *
 * For whoever writes a script: it catches what a format check cannot (a
 * board call the board refuses, a task closed before anyone opened it, a
 * turn that never ends) before a recording finds it. Under a scratch HOME,
 * on a scratch board of this tree on its own port (DEMO_AGENT_CHECK_PORT,
 * 8965 by default). Each desk is bound as an agent named for its folder, on a
 * floor named for the folder's first word (larchway-ios is on "larchway"),
 * which is how the board steps' `to` and `assignee` should name desks.
 *
 * Turns are played in rounds: every desk's first turn, then every desk's
 * second, and so on, with the desks that open tasks first in each round.
 * Each message carries the turn's `when` words. Permissions are allowed and
 * each question gets its first option. A recording plays them in its own
 * order, so this proves the file plays, not the shot list's order.
 * send_file needs the app's host to read the file, so on this board it is
 * reported, not counted as a fault. Exits 1 on any fault.
 */
import { mkdtempSync, mkdirSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');

if (!process.env.DEMO_AGENT_DRY_CHILD) {
  const file = process.argv[2];
  if (!file) { process.stderr.write('usage: node scripts/demo-agent/dry-run.mjs <demo.json>\n'); process.exit(2); }
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'demo-agent-dry-')));
  const c = spawn(process.execPath, [fileURLToPath(import.meta.url), resolve(file)], { stdio: 'inherit', env: { ...process.env, HOME: home, DEMO_AGENT_DRY_CHILD: '1' } });
  c.on('exit', (code) => { rmSync(home, { recursive: true, force: true }); process.exit(code ?? 1); });
} else {
  const HOME = process.env.HOME;
  const FILE = process.argv[2];
  const { Agent } = await import(join(ROOT, 'host', 'agent.js'));
  const { transcriptPath } = await import(join(ROOT, 'host', 'claude.js'));
  const demo = JSON.parse(readFileSync(FILE, 'utf8'));
  const wrapper = execFileSync(process.execPath, [join(HERE, 'install.mjs'), join(HOME, 'bin'), FILE], { encoding: 'utf8' }).trim();
  const PORT = Number(process.env.DEMO_AGENT_CHECK_PORT) || 8965;
  const BOARD = `http://127.0.0.1:${PORT}`;
  const KEY = 'demo-agent-dry-key';
  const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ORCH_')));
  const server = spawn(process.execPath, ['src/server.js'], { cwd: ROOT, env: { ...own, ORCH_AUTH_TOKEN: KEY, PORT: String(PORT), DB_PATH: join(HOME, 'board.db'), ORCH_UPLOAD_DIR: join(HOME, 'staged') }, stdio: ['ignore', 'ignore', 'pipe'] });
  let faults = 0;
  const fault = (s) => { faults++; process.stdout.write(`  ✗ ${s}\n`); };
  try {
    let up = false;
    for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(`${BOARD}/health`)).ok; } catch { await new Promise((r) => setTimeout(r, 200)); } }
    if (!up) throw new Error(`the scratch board did not come up on ${PORT}`);
    const desks = Object.entries(demo.desks || {});
    const dirs = new Map();
    for (const [name] of desks) {
      const floor = name.split('-')[0];
      const dir = join(HOME, 'Studio', floor, name);
      mkdirSync(dir, { recursive: true });
      execFileSync(wrapper, ['mcp', 'add', '-s', 'local', '--transport', 'http', 'orchestratinator', `${BOARD}/mcp`, '-H', `X-Channel: ${floor}`, '-H', `X-Agent: ${name}`, '-H', `x-orchestratinator-key: ${KEY}`], { cwd: dir });
      dirs.set(name, { dir, session: null });
    }
    const rounds = Math.max(0, ...desks.map(([, d]) => (d.turns || []).length));
    for (let i = 0; i < rounds; i++) {
      process.stdout.write(`\nround ${i + 1}\n`);
      const opens = (d) => (d.turns?.[i]?.steps || []).some((s) => s.board === 'open_task');
      const order = desks.filter(([, d]) => d.turns?.[i]).sort((a, b) => Number(opens(b[1])) - Number(opens(a[1])));
      for (const [name, d] of order) {
        const turn = d.turns[i];
        const desk = dirs.get(name);
        const a = new Agent({ cwd: desk.dir, env: process.env, claude: wrapper, resume: desk.session, permissionMode: 'default', shell: '/bin/sh' });
        a.on('permission', (p) => a.allow(p.request_id, p.input));
        a.on('question', (q) => a.allow(q.request_id, { ...(q.input ?? {}), answers: Object.fromEntries((q.questions ?? []).map((x) => [x.question, x.options?.[0]?.label ?? ''])) }));
        a.start();
        const t0 = Date.now();
        const ended = new Promise((res) => { const t = setTimeout(() => res(null), 120_000); a.once('result', (m) => { clearTimeout(t); res(m); }); });
        const sent = await a.send(turn.when ? `(dry run) ${turn.when}` : '(dry run) go');
        const res = await ended;
        desk.session = a.sessionId ?? desk.session;
        await a.stop();
        const secs = ((Date.now() - t0) / 1000).toFixed(1);
        if (!sent.ok) { fault(`${name} turn ${i + 1}: not taken (${sent.error})`); continue; }
        if (!res) { fault(`${name} turn ${i + 1}: no end within 120 s`); continue; }
        // The turn this message played, by its reply: a `when` that another
        // unused turn also matches plays that one instead.
        // Compared up to its first {placeholder}, which the answer fills.
        const want = String(turn.reply ?? '').split('{')[0].slice(0, 30);
        const played = !turn.reply || res.text.startsWith(want);
        process.stdout.write(`  ${name} turn ${i + 1}: ${secs} s, "${res.text.replace(/\s+/g, ' ').slice(0, 70)}"\n`);
        if (!played) fault(`${name} turn ${i + 1}: played another turn (its reply was not this turn's)`);
        if (/ECHO/.test(res.text)) fault(`${name} turn ${i + 1}: ECHO`);
        // Board calls the board refused, read from the transcript's results.
        const raw = readFileSync(transcriptPath(desk.dir, desk.session), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
        const uses = new Map();
        for (const r of raw) for (const c of r.message?.content ?? []) if (c?.type === 'tool_use' && /^mcp__orchestratinator__/.test(c.name)) uses.set(c.id, c);
        for (const r of raw.slice(-200)) for (const c of r.message?.content ?? []) {
          if (c?.type !== 'tool_result' || !uses.has(c.tool_use_id)) continue;
          const use = uses.get(c.tool_use_id);
          uses.delete(c.tool_use_id);
          const text = String(c.content ?? '');
          const tool = use.name.replace('mcp__orchestratinator__', '');
          const bad = c.is_error || /"(completed|claimed|sent)":\s*false|not found|Error/i.test(text);
          if (tool === 'send_file' && bad) { process.stdout.write(`    (send_file to ${use.input?.to}: ${text.slice(0, 120)}; needs the app's host)\n`); continue; }
          if (bad) fault(`${name} turn ${i + 1}: ${tool} ${JSON.stringify(use.input).slice(0, 80)} → ${text.slice(0, 160)}`);
        }
      }
    }
    // A task left open and unclaimed is a Needs you item with a bell, and
    // its desk reads "waiting — 1 task assigned" (0.19.6; desktop-dev-2,
    // board 14282), so a run that should end on "Nobody needs you" cannot.
    process.stdout.write('\ntasks at the end\n');
    const state = await (await fetch(`${BOARD}/api/state`, { headers: { 'x-orchestratinator-key': KEY } })).json();
    const tasks = [];
    const walk = (o) => { if (Array.isArray(o)) o.forEach(walk); else if (o && typeof o === 'object') { if (typeof o.title === 'string' && typeof o.status === 'string' && 'assignee' in o) tasks.push(o); else Object.values(o).forEach(walk); } };
    walk(state);
    for (const t of tasks) {
      process.stdout.write(`  ${t.status.padEnd(8)} ${t.title}${t.assignee ? ` (${t.assignee})` : ''}\n`);
      if (t.status === 'open' && t.assignee) fault(`"${t.title}" is left open for ${t.assignee}: a Needs you item, and the desk reads waiting`);
    }
  } finally {
    server.kill('SIGTERM');
  }
  process.stdout.write(`\n${faults ? `${faults} fault(s)` : 'plays clean'}\n`);
  process.exit(faults ? 1 : 0);
}
