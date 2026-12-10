import { open, attach } from '../drive.mjs';
const BASE = 'http://localhost:8916', KEY = 'k', TT = 'trailtracker-mobile';
const old = await attach((u) => /[?&]meeting=5\b/.test(u)).catch(() => null); if (old) await old.close();
const floor = await open({ base: BASE, view: 'floor', floor: TT });
await floor.resize(1600, 1000, { dpr: 2 });
const pause = (ms) => floor.evalJs(`new Promise(r => setTimeout(r, ${ms}))`);
await pause(3000);
await floor.click(`svg.room[data-channel="${TT}"] [data-act="select-room"]`);
await floor.waitFor(`!!document.querySelector('svg.room.selecting')`);
for (const a of ['designer', 'marketing-site-dev', 'qa-engineer']) { await floor.click(`svg.room.selecting .desk[data-agent="${a}"] .deskHit`); await pause(250); }
await floor.waitFor(`document.querySelector('svg.room.selecting [data-act="sel-meeting"]')?.getAttribute('aria-disabled') === 'false'`);
await floor.press('svg.room.selecting [data-act="sel-meeting"]');
const b = await attach((u) => /[?&]meeting=\d/.test(u) && !/meeting=[1-5]\b/.test(u), { timeout: 12000 });
await b.resize(660, 900, { dpr: 2 });
await b.waitFor(`document.querySelectorAll('.m-part').length === 3`, { timeout: 30000 }).catch(() => console.log('B parts not 3'));
console.log('B', await b.evalJs(`JSON.stringify([location.search, ...[...document.querySelectorAll('.m-part')].map(n => n.textContent.replace(/\\s+/g,' ').slice(0,40))])`));
await floor.close(); process.exit(0);
