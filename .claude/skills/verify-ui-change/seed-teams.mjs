// check-teams.mjs's fixture (0.18.4): five more teams on a mobile scratch
// board, in its default building beside web-team, each desk a real hosted
// desk with the suites' stand-in Claude Code behind it, and mail for four of
// them, so some are due. About a minute (each take waits to be seated).
//
//   node seed-teams.mjs <scratch>/state.json
import { readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { mail } from '../mobile-scratch-board/mcp.mjs';

const st = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const base = `http://127.0.0.1:${st.port}`;
const H = { 'content-type': 'application/json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = (p, body) => fetch(base + p, { method: 'POST', headers: H, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, ...(await r.json()) }));
const get = (p) => fetch(base + p, { headers: H }).then((r) => r.json());
const teams = { 'qa-team': ['alice', 'bob'], 'api-team': ['carol', 'dan', 'erin', 'finn', 'gus'], ops: ['hank'], 'design-lab': ['ivy', 'jay', 'kim', 'lou'], data: ['max', 'ned', 'oli'] };
for (const [ch, agents] of Object.entries(teams)) for (const a of agents) mkdirSync(join(st.root, `${ch}-${a}`), { recursive: true });
for (const [ch, agents] of Object.entries(teams)) {
  for (const a of agents) {
    const path = join(st.root, `${ch}-${a}`);
    // The host lists a new folder at its next look; a take of a folder it
    // has not named yet is refused, so it is asked again until it is taken.
    const until = Date.now() + 90000;
    for (;;) {
      const r = await post('/api/floor/desk', { host_id: 'scratch-mac', path, channel: ch, agent: a, persona: a[0].toUpperCase() + a.slice(1) });
      if (r.ok) break;
      if (Date.now() > until) throw new Error(`take ${ch}/${a}: ${r.status} ${r.error}`);
      await sleep(1000);
    }
    const seated = Date.now() + 30000;
    while ((await get(`/api/floor/take?host_id=scratch-mac&channel=${ch}&agent=${a}`)).take?.state !== 'seated') {
      if (Date.now() > seated) throw new Error(`${a} was not seated`);
      await sleep(300);
    }
  }
}
for (const [ch, a] of [['api-team', 'dan'], ['api-team', 'erin'], ['design-lab', 'kim'], ['data', 'max']]) await mail(st, ch, a);
console.log('seeded');
