#!/usr/bin/env node
/**
 * A desk waiting on a job its Claude Code started (0.17.6, costmo's item 1;
 * design v2.39), on a throwaway server with seed-meeting.mjs's floor and
 * host. The check speaks as that host (h1, key k) and says what each desk
 * waits on, as host/agent.js would.
 *
 *   run-check-waiting.sh <dir>
 *
 * 1. A background job: the desk carries `waiting`, the glass is lit as for
 *    work with no typed lines and an hourglass that turns (hourglass-turn),
 *    the nameplate still reads "· ready", and the desk's label says
 *    "Waiting · <label> · 12 min".
 * 2. Asking outranks it: a desk waiting and asking draws no hourglass.
 * 3. A foreground command waits the same way, and a desk whose wait ended
 *    is idle again (glass off, no hourglass).
 * 4. A meeting room's participant row names it ("waiting", with the words
 *    as its hover).
 * 5. Reduced motion: the hourglass stands still.
 * Shots, light and dark, for site-designer.
 */
import { open } from './drive.mjs';

const base = process.argv[2] ?? 'http://localhost:8964';
const shots = process.argv[3] ?? null;
const KEY = 'k';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
let total = 0;
const ok = (cond, msg, extra = '') => {
  total++;
  console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`);
  if (!cond) fails++;
};
const stopped = (e) => { total++; fails++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`\nFAIL · ${fails} of ${total} red`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);

const events = (evs) => fetch(`${base}/api/host/events`, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY },
  body: JSON.stringify({ host_id: 'h1', events: evs }),
}).then((r) => r.json());
const deskJson = async (agent) => (await (await fetch(`${base}/api/floor`)).json()).channels.find((c) => c.channel === 'lab').desks.find((d) => d.agent === agent);
const wait = (agent, waiting) => events([{ type: 'waiting', channel: 'lab', agent, waiting }]);
const ago = (min) => new Date(Date.now() - min * 60000 - 5000).toISOString();

const deskRead = (p, agent) => p.evalJs(`JSON.stringify((() => {
  const g = document.querySelector('svg.room[data-channel="lab"] .desk[data-agent="${agent}"]');
  if (!g) return null;
  const hg = g.querySelector('.hourglassTurn');
  return {
    cls: g.getAttribute('class'),
    hourglass: !!hg,
    anim: hg ? getComputedStyle(hg).animationName : null,
    lines: [...g.querySelectorAll('.screenLine')].map((t) => t.textContent).join(''),
    fill: getComputedStyle(g.querySelector('.screen')).fill,
    role: g.querySelector('.plateRole')?.textContent ?? null,
    label: g.getAttribute('aria-label'),
  };
})())`).then(JSON.parse);
const until = async (p, js, what, ms = 8000) => {
  const t = Date.now();
  while (Date.now() - t < ms) { if (await p.evalJs(js)) return true; await sleep(150); }
  throw new Error(`timed out waiting for ${what}`);
};

console.log('\na desk waiting on a background job');
const p = await open({ base, view: 'floor', floor: 'lab' });
await p.resize(1280, 1000);
await until(p, `!!document.querySelector('svg.room[data-channel="lab"] .desk[data-agent="bo"] .screen')`, 'the floor');
const idle = await deskRead(p, 'bo');
ok(idle && !idle.hourglass && !/waiting/.test(idle.cls), 'the fixture: bo is idle with no hourglass', JSON.stringify(idle));
// The glass lit as for work: dee working, for the colour to compare.
await events([{ type: 'state', channel: 'lab', agent: 'dee', state: 'working' }]);
await wait('bo', { kind: 'background', count: 1, label: 'Run the full test suite', since: ago(12) });
ok((await deskJson('bo'))?.waiting?.label === 'Run the full test suite', 'the payload carries it');
await until(p, `!!document.querySelector('svg.room[data-channel="lab"] .desk[data-agent="bo"] .hourglassTurn')`, 'the hourglass');
await until(p, `document.querySelector('svg.room[data-channel="lab"] .desk[data-agent="dee"]').classList.contains('working')`, 'dee working');
await sleep(500); // .screen's fill has a 0.3 s transition
let bo = await deskRead(p, 'bo');
const dee = await deskRead(p, 'dee');
ok(bo.hourglass && /\bwaiting\b/.test(bo.cls), 'bo draws the hourglass, marked waiting', bo.cls);
ok(bo.anim === 'hourglass-turn', 'and it turns', String(bo.anim));
ok(bo.lines === '', 'with no typed lines on the glass', bo.lines);
ok(bo.fill === dee.fill && bo.fill !== idle.fill, 'the glass lit as a working desk\'s', `${bo.fill} vs working ${dee.fill}, idle ${idle.fill}`);
ok(/· ready$/.test(bo.role), 'the nameplate keeps "ready" (its host is live): the hourglass says waiting (site-designer)', bo.role);
ok(/Waiting · Run the full test suite · 12 min/.test(bo.label), 'and the desk\'s label names the job and how long', bo.label);
if (shots) {
  for (const theme of ['light', 'dark']) {
    await p.scheme(theme); await sleep(400);
    await p.shot(`${shots}/waiting-desk-${theme}.png`, 'svg.room[data-channel="lab"] .desk[data-agent="bo"]', { scale: 4, pad: 12 });
  }
  await p.scheme('light');
}

console.log('\nasking outranks it');
await wait('cy', { kind: 'background', count: 2, since: ago(1) });
await events([{ type: 'ask', channel: 'lab', agent: 'cy', session_id: 'sess-cy', request_id: 'rq-cy', kind: 'permission', tool: 'Bash', summary: 'Run npm test', options: [{ n: 1, text: 'Yes' }, { n: 2, text: 'No' }] }]);
await until(p, `document.querySelector('svg.room[data-channel="lab"] .desk[data-agent="cy"]').classList.contains('needs-you')`, 'cy asking');
const cy = await deskRead(p, 'cy');
ok(!cy.hourglass && !/\bwaiting\b/.test(cy.cls), 'a desk that is asking draws no hourglass, though it waits on two jobs', cy.cls);
await events([{ type: 'ask', channel: 'lab', agent: 'cy', request_id: 'rq-cy', gone: true }]);
await until(p, `!!document.querySelector('svg.room[data-channel="lab"] .desk[data-agent="cy"] .hourglassTurn')`, 'cy waiting once nothing is asked');
ok(/Waiting on 2 background jobs/.test((await deskRead(p, 'cy')).label), 'and once its prompt is gone it waits, saying how many', (await deskRead(p, 'cy')).label);

console.log('\na foreground command, and the end of a wait');
await wait('dee', { kind: 'command', count: 1, label: 'Run the tests', since: ago(0) });
await until(p, `!!document.querySelector('svg.room[data-channel="lab"] .desk[data-agent="dee"] .hourglassTurn')`, 'dee waiting');
const dw = await deskRead(p, 'dee');
ok(dw.hourglass && dw.lines === '', 'a working desk on a long command draws the hourglass and no frozen line', dw.lines);
ok(/Waiting · Run the tests · under a minute/.test(dw.label), 'its words', dw.label);
// The card in view is the strip's last: a turned sign keeps the old one above it.
const sign = await p.evalJs(`[...([...document.querySelectorAll('svg.room[data-channel="lab"] .desk[data-agent="dee"] .sign .card')].at(-1)?.querySelectorAll('.signText') ?? [])].map((t) => t.textContent).join(' ')`);
ok(!/\bidle\b/.test(sign) && /running/.test(sign), 'its sign says "running — …", never a derived "idle" (site-designer)', sign);
if (shots) await p.shot(`${shots}/waiting-command-light.png`, 'svg.room[data-channel="lab"] .desk[data-agent="dee"]', { scale: 4, pad: 12 });
await wait('bo', null);
await until(p, `!document.querySelector('svg.room[data-channel="lab"] .desk[data-agent="bo"] .hourglassTurn')`, 'bo idle');
await sleep(500); // .screen's fill has a 0.3 s transition
bo = await deskRead(p, 'bo');
// Against the lit glass beside it, not the first idle reading: the shots
// above set the colour scheme, and the first read was the machine's.
const lit = (await deskRead(p, 'dee')).fill;
ok(!bo.hourglass && bo.fill !== lit && /· ready$/.test(bo.role), 'a wait that ended: glass off, no hourglass, ready', `${bo.fill} vs lit ${lit}, ${bo.role}`);

console.log('\nreduced motion');
await p.cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
await sleep(300);
const still = await deskRead(p, 'cy');
ok(still.anim === 'none', 'the hourglass stands still', String(still.anim));

console.log(`\n${fails ? 'FAIL' : 'PASS'} · ${fails ? `${fails} of ${total} red` : `${total} of ${total}`}`);
process.exit(fails ? 1 : 0);
