import { open } from '../drive.mjs';
const OUT = process.argv[2];
const p = await open({ base: 'http://localhost:8916', view: 'floor', floor: 'trailtracker-mobile' });
const pause = (ms) => p.evalJs(`new Promise(r => setTimeout(r, ${ms}))`);
await p.resize(1100, 1100, { dpr: 2 });
await pause(1500);
await p.evalJs(`(() => { const x = document.querySelector('#floor-panel [data-act="close-panel"], #floor-panel .p-close'); x?.dispatchEvent(new MouseEvent('click', { bubbles: true })); return 1; })()`);
await p.click(`svg.room[data-channel="trailtracker-mobile"] [data-act="select-room"]`);
await p.waitFor(`!!document.querySelector('svg.room.selecting')`);
for (const a of ['app-developer', 'api-developer', 'qa-engineer']) { await p.click(`svg.room.selecting .desk[data-agent="${a}"] .deskHit`); await pause(250); }
await pause(800);
const chain = await p.evalJs(`(() => { let e = document.querySelector('svg.room.selecting'); const out = []; while (e && out.length < 6) { const r = e.getBoundingClientRect(); out.push(e.tagName + (e.id ? '#' + e.id : '') + '.' + [...e.classList].join('.') + ' ' + Math.round(r.x) + ',' + Math.round(r.y) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height)); e = e.parentElement; } return JSON.stringify(out); })()`);
console.log(chain);
await p.shot(`${OUT}/sel-svg.png`, 'svg.room.selecting', { pad: 0, scale: 1 });
await p.close(); process.exit(0);
