import { open, attach } from '../drive.mjs';
const OUT = process.argv[2];
const pause = (p, ms) => p.evalJs(`new Promise(r => setTimeout(r, ${ms}))`);

const room = await attach((u) => /[?&]meeting=7\b/.test(u));
await pause(room, 3000);
console.log(await room.evalJs(`JSON.stringify([...document.querySelectorAll('#p-turns > *')].map(n => n.textContent.replace(/\\s+/g,' ').slice(0,60)))`));
const fits = `(() => { const n = document.querySelector('[data-act="m-nudge-all"]'); const head = document.querySelector('.m-head, header'); const one = (el) => !el || el.scrollWidth <= el.clientWidth + 1;
  const words = [...document.querySelectorAll('button, .m-title, h1, h2')].filter(e => /^(End meeting|Meeting room)/.test(e.textContent.trim()));
  return (!n || (n.scrollWidth <= n.clientWidth + 1 && !/…/.test(n.textContent))) && words.every(e => e.getClientRects().length === 1 && e.getBoundingClientRect().height < 40); })()`;
let w = 700;
for (; w <= 900; w += 10) { await room.resize(w, 900, { dpr: 2 }); await pause(room, 250); if (await room.evalJs(fits)) break; }
console.log('room width', w, await room.evalJs(`document.querySelector('[data-act="m-nudge-all"]')?.textContent.trim()`));
await pause(room, 800);
await room.shot(`${OUT}/mr-room.png`, null, { scale: 1 });
const floor = await open({ base: 'http://localhost:8916', view: 'floor', floor: 'trailtracker-mobile' });
await floor.resize(560, 900, { dpr: 2 });
await pause(floor, 3000);
await floor.shot(`${OUT}/mr-floor.png`, null, { full: true });
await floor.close(); process.exit(0);
