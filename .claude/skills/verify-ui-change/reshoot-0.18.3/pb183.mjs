import { open } from '../drive.mjs';
const OUT = process.argv[2];
const BASE = 'http://localhost:8916', TT = 'trailtracker-mobile';
const ev = (events) => fetch(`${BASE}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': 'k' }, body: JSON.stringify({ host_id: 'h1', events }) }).then((r) => r.status);
const ask = (rid, cmd, via) => ({ type: 'ask', channel: TT, agent: 'api-developer', session_id: 'sess-tt-api', request_id: rid, kind: 'permission', tool: 'Bash', summary: `Bash: ${cmd}`,
  options: [{ n: 1, text: 'Yes' }, { n: 2, text: "Yes, and don't ask again for Bash(./gradlew :sync:*)" }, { n: 3, text: 'No' }], via });
console.log('asks', await ev([ask('rq-pb-1', './gradlew :sync:testDebugUnitTest --tests *TokenStore*', 'Verify Android Keystore path'), ask('rq-pb-2', './gradlew :sync:lintDebug', 'Verify Android Keystore path')]));
const p = await open({ base: BASE, view: 'floor', floor: TT });
const pause = (ms) => p.evalJs(`new Promise(r => setTimeout(r, ${ms}))`);
await p.resize(1300, 1100, { dpr: 2 });
await pause(1500);
await p.evalJs(`document.querySelector('.desk[data-agent="api-developer"] .deskHit').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })), 1`);
await p.waitFor(`document.querySelector('#floor-panel')?.dataset.agent === 'api-developer' && /more waiting/.test(document.querySelector('#floor-panel').textContent)`, { timeout: 15000 });
for (let w = 1450; w >= 1000; w -= 2) { await p.resize(w, 1100, { dpr: 2 }); await pause(120); const pw = Number(await p.evalJs(`document.querySelector('#floor-panel').getBoundingClientRect().width`)); if (pw <= 458.5) { console.log('w', w, 'pw', pw); break; } }
await pause(8000);
const clip = JSON.parse(await p.evalJs(`(() => { const panel = document.querySelector('#floor-panel').getBoundingClientRect(); const box = [...document.querySelectorAll('#floor-panel *')].find(e => /^permission request/.test(e.textContent.trim()) && e.getBoundingClientRect().width > panel.width * 0.8); const b = (box.closest('.perm, .ask, .prompt, [class*="perm"]') ?? box).getBoundingClientRect(); return JSON.stringify({ x: panel.x, y: b.y - 18, width: panel.width, height: panel.bottom - (b.y - 18) }); })()`));
console.log(clip);
const top = Number(await p.evalJs(`document.querySelector('#floor-panel').getBoundingClientRect().y`));
await p.shot(`${OUT}/pb-panel.png`, '#floor-panel', { pad: 0, scale: 1 });
console.log('offset', clip.y - top, 'height', clip.height);
await p.close(); process.exit(0);
