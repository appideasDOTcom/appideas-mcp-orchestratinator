import { open, attach } from '../drive.mjs';
const BASE = process.env.ORCH_SHOT_BASE ?? 'http://localhost:8916';
const KEY = 'k', TT = 'trailtracker-mobile';
const post = async (path, body) => (await fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: JSON.stringify(body) })).status;
for (const n of [2, 3]) { const r = await attach((u) => new RegExp(`[?&]meeting=${n}\\b`).test(u)).catch(() => null); if (r) await r.close().catch(() => {}); }
const floor = await open({ base: BASE, view: 'floor', floor: TT });
await floor.resize(1600, 1000, { dpr: 2 });
const pause = (ms) => floor.evalJs(`new Promise(r => setTimeout(r, ${ms}))`);
await floor.waitFor(`!document.querySelector('svg.room [data-act="meeting-end"], svg.room .meetingBox')`, { timeout: 15000 }).catch(() => {});
await pause(3000);
const meet = async (agents) => {
  await floor.click(`svg.room[data-channel="${TT}"] [data-act="select-room"]`);
  await floor.waitFor(`!!document.querySelector('svg.room.selecting')`);
  for (const a of agents) { await floor.click(`svg.room.selecting .desk[data-agent="${a}"] .deskHit`); await pause(250); }
  await floor.waitFor(`document.querySelector('svg.room.selecting [data-act="sel-meeting"]')?.getAttribute('aria-disabled') === 'false'`);
  const before = new Set();
  await floor.press('svg.room.selecting [data-act="sel-meeting"]');
  await pause(2500);
};
await meet(['project-manager', 'api-developer', 'qa-engineer']);
const a = await attach((u) => /[?&]meeting=\d/.test(u) && !/meeting=[123]\b/.test(u), { timeout: 12000 });
const idA = Number(new URL(await a.evalJs('location.href')).searchParams.get('meeting'));
await a.resize(660, 900, { dpr: 2 });
console.log('A', idA, 'lead', await post('/api/floor/meeting/lead', { id: idA, agent: 'project-manager' }));
await pause(2000);
await meet(['designer', 'marketing-site-dev', 'qa-engineer']);
const b = await attach((u) => /[?&]meeting=\d/.test(u) && !new RegExp(`meeting=(1|2|3|${idA})\\b`).test(u), { timeout: 12000 });
await b.resize(660, 900, { dpr: 2 });
await b.waitFor(`document.querySelectorAll('.m-part').length === 3`, { timeout: 25000 }).catch(() => console.log('B parts not 3'));
console.log('B', await b.evalJs(`JSON.stringify([location.search, ...[...document.querySelectorAll('.m-part')].map(n => n.textContent.replace(/\\s+/g,' ').slice(0,40))])`));
await floor.close();
process.exit(0);
