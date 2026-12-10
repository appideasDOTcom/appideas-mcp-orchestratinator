import { open, attach } from '../drive.mjs';
import { join } from 'node:path';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
const OUT = process.argv[2];
const TMP = mkdtempSync(join(tmpdir(), 'pop183-'));
const pause = (page, ms) => page.evalJs(`new Promise(r => setTimeout(r, ${ms}))`);
const floor = await open({ base: 'http://localhost:8916', view: 'floor', floor: 'trailtracker-mobile' });
await pause(floor, 1500);
const FLOOR_W = 1320, POP_W = 520, H = 1000;
await floor.resize(FLOOR_W, H, { dpr: 2 });
const popOut = async (agent) => {
  await floor.click(`.desk[data-agent="${agent}"] .deskHit`);
  await floor.waitFor(`document.querySelector('#floor-panel')?.dataset.agent === ${JSON.stringify(agent)}`);
  await floor.waitFor(`!!document.querySelector('#floor-panel [data-act="detach"]')`);
  await floor.press('#floor-panel [data-act="detach"]');
  const p = await attach((u) => u.includes('popout=1') && u.includes(`agent=${agent}`));
  await p.resize(POP_W, H, { dpr: 2 });
  await p.waitFor(`document.querySelectorAll('#p-turns .turn, #p-turns [class*="t-"]').length > 0`, { timeout: 12000 });
  return p;
};
const pops = [await popOut('api-developer'), await popOut('qa-engineer')];
await floor.click(`.desk[data-agent="app-developer"] .deskHit`);
await floor.waitFor(`document.querySelector('#floor-panel')?.dataset.agent === 'app-developer'`);
await floor.waitFor(`!!document.querySelector('#floor-panel [data-act="decide"][data-choice="allow"]')`);
await pause(floor, 1500);
for (const p of pops) await pause(p, 300);

const parts = [
  { file: join(TMP, 'floor.png'), page: floor, w: FLOOR_W },
  ...pops.map((page, i) => ({ file: join(TMP, `pop-${i}.png`), page, w: POP_W })),
];
for (const p of parts) await p.page.shot(p.file, null, { scale: 1 });
await compose(parts, join(OUT, 'popouts.png'));
console.log('popouts');
for (const p of pops) await p.close().catch(() => {});

/** The windows side by side on a plain backdrop, at the captures' own pixels. */
async function compose(list, out) {
  const GAP = 24, EDGE = 24;
  const width = list.reduce((s, p) => s + p.w, 0) + GAP * (list.length - 1) + EDGE * 2;
  const height = H + EDGE * 2;
  const look = 'border-radius:10px;box-shadow:0 4px 18px rgba(0,0,0,.16)';
  const imgs = list.map((p) => `<img src="data:image/png;base64,${readFileSync(p.file).toString('base64')}" style="${look};width:${p.w}px;height:${H}px">`).join('');
  const html = join(TMP, 'compose.html');
  writeFileSync(html, `<!doctype html><html><body style="margin:0;background:#e9ecf1">
    <div style="display:flex;gap:${GAP}px;padding:${EDGE}px">${imgs}</div></body></html>`);
  const c = await open({ base: `file://${html}` });
  await c.resize(width, height, { dpr: 2 });
  await c.waitFor(`[...document.images].every(i => i.complete && i.naturalWidth > 0)`);
  await c.shot(out, null, { scale: 1 });
  await c.close();
}

process.exit(0);
