import { open, attach } from '../drive.mjs';
const BASE = 'http://localhost:8916', KEY = 'k', TT = 'trailtracker-mobile';
const post = async (path, body) => (await fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: JSON.stringify(body) })).status;
console.log('ap off', await post('/api/floor/autopilot', { channel: TT, agent: 'qa-engineer', on: false }));
console.log('unbound', await post('/api/host/events', { host_id: 'h1', events: [{ type: 'unbound', channel: TT, agent: 'qa-engineer-2' }] }));
for (const n of [4, 6]) { const r = await attach((u) => new RegExp(`[?&]meeting=${n}\\b`).test(u)).catch(() => null); if (r) await r.close(); }
const floor = await open({ base: BASE, view: 'floor', floor: TT });
await floor.resize(1600, 1000, { dpr: 2 });
const pause = (p, ms) => p.evalJs(`new Promise(r => setTimeout(r, ${ms}))`);
await pause(floor, 4000);
await floor.click(`svg.room[data-channel="${TT}"] [data-act="select-room"]`);
await floor.waitFor(`!!document.querySelector('svg.room.selecting')`);
for (const a of ['project-manager', 'api-developer', 'qa-engineer']) { await floor.click(`svg.room.selecting .desk[data-agent="${a}"] .deskHit`); await pause(floor, 250); }
await floor.waitFor(`document.querySelector('svg.room.selecting [data-act="sel-meeting"]')?.getAttribute('aria-disabled') === 'false'`);
await floor.press('svg.room.selecting [data-act="sel-meeting"]');
const room = await attach((u) => /[?&]meeting=\d/.test(u) && !/meeting=[1-6]\b/.test(u), { timeout: 12000 });
await room.resize(780, 900, { dpr: 2 });
await room.waitFor(`document.querySelectorAll('.m-part').length === 3`, { timeout: 15000 });
const id = Number(new URL(await room.evalJs('location.href')).searchParams.get('meeting'));
console.log('meeting', id, 'lead', await post('/api/floor/meeting/lead', { id, agent: 'project-manager' }));
await floor.close();
await pause(room, 1500);
await room.evalJs(`(() => { const t = document.getElementById('p-text'); t.focus(); t.value = 'RC 2.0 goes to App Review on Thursday. Anything blocking on your side?'; t.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
await room.key('Enter');
await room.waitFor(`document.querySelectorAll('#p-turns .t-assistant').length >= 3`, { timeout: 20000 });
console.log('ap on', await post('/api/floor/autopilot', { channel: TT, agent: 'qa-engineer', on: true }));
await room.evalJs('document.activeElement?.blur(), 1');
console.log(await room.evalJs(`JSON.stringify([...document.querySelectorAll('#p-turns > *')].map(n => n.textContent.replace(/\\s+/g,' ').slice(0,60)))`));
process.exit(0);
