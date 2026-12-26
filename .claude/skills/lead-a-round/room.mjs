#!/usr/bin/env node
/**
 * What a lead reads all night, without retyping it. Reads only, off the
 * desktop app's board (or --board <url>), core's own floor (or --channel
 * <name>); it sends nothing and moves nobody's cursor: a message is still
 * taken with poll_messages. `whoami` says which board and floor are yours. They
 * are not read from this folder's binding: two sessions share the folder, and
 * the binding there is the other one's (tried 2026-12-26: it listed the
 * events floor to the lead of this one).
 *
 *   node room.mjs desks [<agent>…]        who is live, working, or at a permission; all that are live without names
 *   node room.mjs log [--since <id>]      the floor's newest messages, whoever they are to, whole up to the board's cut
 *   node room.mjs wait --since <id> [--from a,b] [--me <agent>]
 *                                         ends at the first message above <id> to <agent> (coordinator-2) or to
 *                                         everybody, and says its id and sender. Run it in the background: one wake
 *   node room.mjs pushed <repo folder>…   each folder's branch and commit, GitHub's for that branch, GitHub's main,
 *                                         and how many files are changed since. For costmo's "pushed": it is what
 *                                         showed the public list's work on main while its folder stood on develop
 *
 * "--since" is an id you have already
 * handled, never the id of your own last post: another one can sit below it.
 * Written 2026-12-26, after the wait had been typed eight times in a night.
 */
import { execFileSync } from 'node:child_process';
import { basename, resolve } from 'node:path';

const args = process.argv.slice(2), what = args.shift();
const opt = (name, other) => { const i = args.indexOf(`--${name}`); return i < 0 ? other : args.splice(i, 2)[1]; };
const board = opt('board', process.env.ORCH_BOARD ?? 'http://127.0.0.1:6724');
const channel = opt('channel', 'appideas-mcp-orchestratinator');
const me = opt('me', 'coordinator-2');
const since = Number(opt('since', 0));
const from = (opt('from', '') || '').split(',').filter(Boolean);
const get = async (path) => { const r = await fetch(board + path); if (!r.ok) throw new Error(`${path} answered ${r.status}`); return r.json(); };
const messages = async (limit) => (await get(`/api/activity?limit=${limit}&channel=${encodeURIComponent(channel)}`)).rows
  .filter((r) => r.kind === 'message' && r.ref_id > since).sort((a, b) => a.ref_id - b.ref_id);

if (what === 'desks') {
  const floor = (await get('/api/floor')).channels.find((c) => c.channel === channel);
  if (!floor) { console.error(`no floor "${channel}" on ${board}`); process.exit(2); }
  for (const d of floor.desks.filter((x) => (args.length ? args.includes(x.agent) : x.hosted?.live))) {
    console.log(d.agent.padEnd(38), d.hosted?.live ? 'live   ' : 'offline', d.permission ? `ASKS: ${String(d.permission.summary ?? d.permission.tool).slice(0, 140)}` : d.working ? 'working' : 'idle');
  }
} else if (what === 'log') {
  for (const m of await messages(60)) console.log(`${m.ref_id} ${m.ts} ${m.actor} -> ${m.target ?? 'everybody'}\n${m.detail}\n`);
} else if (what === 'wait') {
  if (!since) { console.error('wait needs --since <the last id you handled>'); process.exit(2); }
  for (;;) {
    const got = await messages(60).catch(() => []); // the app restarting is not the end of a wait
    const mineNow = got.filter((m) => m.actor !== me && (!m.target || m.target === me) && (!from.length || from.includes(m.actor)));
    if (mineNow.length) { for (const m of mineNow) console.log(m.ref_id, m.actor, '->', m.target ?? 'everybody'); break; }
    await new Promise((ok) => { setTimeout(ok, 15_000); });
  }
} else if (what === 'pushed' && args.length) {
  for (const folder of args.map((a) => resolve(a))) {
    const git = (...a) => { try { return execFileSync('git', ['-C', folder, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
    const branch = git('rev-parse', '--abbrev-ref', 'HEAD'), head = git('rev-parse', 'HEAD');
    const there = (b) => git('ls-remote', 'origin', `refs/heads/${b}`).slice(0, 40);
    const same = there(branch), main = there('main');
    const changed = git('status', '--short').split('\n').filter(Boolean).length;
    console.log(basename(folder).padEnd(34), branch.padEnd(16), head.slice(0, 7), same === head ? 'on GitHub' : `GITHUB HAS ${same.slice(0, 7) || 'NOTHING'}`,
      main && main !== head ? `main ${main.slice(0, 7)}` : '', changed ? `${changed} changed since` : '');
  }
} else { console.error('usage: room.mjs desks|log|wait|pushed … (its first lines say how)'); process.exit(2); }
