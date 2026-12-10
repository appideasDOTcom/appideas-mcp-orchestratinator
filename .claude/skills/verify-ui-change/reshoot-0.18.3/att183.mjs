import { open } from '../drive.mjs';
const OUT = process.argv[2], WHICH = process.argv[3] ?? 'attach';
const p = await open({ base: 'http://localhost:8916', view: 'floor', floor: 'trailtracker-mobile' });
const pause = (ms) => p.evalJs(`new Promise(r => setTimeout(r, ${ms}))`);
await p.resize(1348, 1100, { dpr: 2 });
await pause(1500);
await p.evalJs(`document.querySelector('.desk[data-agent="designer"] .deskHit').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })), 1`);
await p.waitFor(`document.querySelector('#floor-panel')?.dataset.agent === 'designer' && !!document.querySelector('#floor-panel textarea')`, { timeout: 15000 });
await pause(1200);
if (WHICH === 'attach') {
  console.log(await p.evalJs(`(async () => {
    const c = document.createElement('canvas'); c.width = 1194; c.height = 834; const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 0, 834); gr.addColorStop(0, '#6cc3f2'); gr.addColorStop(1, '#4a8fe0'); g.fillStyle = gr; g.fillRect(0, 0, 1194, 834);
    g.fillStyle = '#ffffff'; for (let i = 0; i < 4; i++) g.fillRect(60, 120 + i * 170, 1074, 120);
    for (let i = 0; i < 3000; i++) { g.fillStyle = 'rgba(255,255,255,' + (Math.random() * 0.08) + ')'; g.fillRect(Math.random() * 1194, Math.random() * 834, 3, 3); }
    const png = await new Promise(r => c.toBlob(r, 'image/png'));
    const dt = new DataTransfer();
    dt.items.add(new File([png], 'ipad-home-landscape.png', { type: 'image/png' }));
    dt.items.add(new File(['2026-12-09 23:41:07 FATAL SyncWorker: token refresh 401 after Keystore migration\\n'], 'crash-2026-12-09.log', { type: 'text/plain' }));
    const inp = document.querySelector('#floor-panel input.p-file'); inp.files = dt.files; inp.dispatchEvent(new Event('change', { bubbles: true }));
    return png.size;
  })()`));
  await pause(1500);
  await p.evalJs(`(() => { const t = document.querySelector('#floor-panel textarea'); t.focus(); t.value = "Here is the landscape iPad screenshot and last night's crash log. Can the store art match this layout?"; t.dispatchEvent(new Event('input', { bubbles: true })); t.blur(); return 1; })()`);
}
if (WHICH !== 'attach') await p.evalJs(`(() => { const t = document.querySelector('#floor-panel textarea'); t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true })); t.blur(); return 1; })()`);
await pause(1000);
const top = Number(await p.evalJs(`document.querySelector('#floor-panel').getBoundingClientRect().y`));
const sel = WHICH === 'attach' ? '#floor-panel .p-files, #floor-panel [class*="attach"]:not(button), #floor-panel textarea' : '#floor-panel [class*="signin"], #floor-panel .perm, #floor-panel textarea';
const y = Number(await p.evalJs(`Math.min(...[...document.querySelectorAll(${JSON.stringify(sel)})].filter(e => e.getBoundingClientRect().height > 0).map(e => e.getBoundingClientRect().y))`));
await p.shot(`${OUT}/${WHICH}-panel.png`, '#floor-panel', { pad: 0, scale: 1 });
console.log('offset', y - top, 'w', await p.evalJs(`document.querySelector('#floor-panel').getBoundingClientRect().width`));
await p.close(); process.exit(0);
