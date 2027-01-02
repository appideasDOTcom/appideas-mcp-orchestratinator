// The page's own Update on the scratch Docker board, pressed with real input.
import { setTimeout as sleep } from 'node:timers/promises';
import { appendFileSync, mkdirSync } from 'node:fs';
const CDP = 9391; process.env.ORCH_CDP_PORT = String(CDP);
const { open, endBrowser } = await import('../drive.mjs');
const W = process.env.UPDATE_WALK; if (!W) { console.error('set UPDATE_WALK to the walk\'s scratch folder (README.md)'); process.exit(2); }
const BOARD = `http://localhost:${process.env.UPDATE_WALK_PORT || 8787}`; const S = `${W}/fix/shots`; const LOG = `${W}/fix/page.log`; mkdirSync(S, { recursive: true });
const TARGET = process.argv[2]; // the short sha expected
if (!TARGET) { console.error('usage: page.mjs <short sha the board should end on>'); process.exit(2); }
const say = (m) => { const l = `${new Date().toTimeString().slice(0, 8)} ${m}`; console.log(l); appendFileSync(LOG, l + '\n'); };
const health = async () => { try { return await (await fetch(`${BOARD}/health`)).json(); } catch { return null; } };
// Never press Update on a board that is not the walk's: a wrong port is a person's own board on some computers.
const hosts = await fetch(`${BOARD}/api/floor/folders`).then((r) => r.json()).then((j) => j.hosts ?? [], () => []);
if (!hosts.some((h) => h.host_id === 'update-walk')) { say(`refusing: the board on ${BOARD} has no host "update-walk"`); process.exit(2); }
const page = await open({ base: BOARD, view: 'floor', port: CDP });
const ev = (js) => page.evalJs(js);
await page.resize(1500, 1000);
await sleep(2500);
say(`before: health ${JSON.stringify(await health())}`);
await page.shot(`${S}/1-floor-before.png`);
await page.press('#open-settings');
await page.waitFor(`!!document.querySelector('#set-updates')`);
if (!(await ev(`document.querySelector('[data-upd="dev"]').checked`))) await page.press('[data-upd="dev"]');
await sleep(800);
say(`dev ticked: ${await ev(`document.querySelector('[data-upd="dev"]').checked`)}`);
// The GitHub check has a 60 s minimum gap: on a fresh container Check now answers from what is in hand until it is over.
for (let i = 0; i < 8; i++) {
  await page.press('[data-upd="checknow"]');
  if (await page.waitFor(`new RegExp(${JSON.stringify(TARGET)}).test(document.querySelector('#set-updates').textContent)`, { timeout: 12000 }).then(() => true, () => false)) break;
}
say(`settings: ${await ev(`[...document.querySelectorAll('#set-updates dt, #set-updates dd')].map((d) => d.textContent.trim().replace(/\\s+/g, ' ')).join(' | ')`)}`);
await page.shot(`${S}/2-settings-before.png`, '#settings-dlg');
await page.press('[data-set="close"]');
await page.waitFor(`!document.getElementById('update-btn').hidden`, { timeout: 10000 });
say(`header button: ${await ev(`document.getElementById('update-btn').textContent`)}`);
await page.press('#update-btn');
await page.waitFor(`document.getElementById('update-dlg').open`);
await sleep(1500);
say(`confirm: ${await ev(`document.querySelector('#upd-body').innerText.replace(/\\n+/g, ' / ')`)}`);
await page.shot(`${S}/3-confirm.png`, '#update-dlg');
if (!(await ev(`!!document.querySelector('#upd-body [data-upd="start"]:not([disabled])')`))) { say('NO START BUTTON: refused'); await page.close(); await endBrowser(CDP); process.exit(1); }
await ev(`window.__beforeReload = 1`);
const t0 = Date.now();
await page.press('#upd-body [data-upd="start"]');
say('pressed Update');
let last = ''; let reloadedAt = null; let n = 0;
for (;;) {
  await sleep(2000);
  let st;
  try { st = JSON.parse(await ev(`JSON.stringify({ r: window.__beforeReload === undefined, btn: document.getElementById('update-btn')?.hidden ? '(hidden)' : document.getElementById('update-btn')?.textContent, dlg: document.getElementById('update-dlg')?.open ? document.querySelector('#upd-body').innerText.replace(/\\n+/g, ' / ') : '(closed)' })`)); } catch (e) { st = { err: String(e.message).slice(0, 80) }; }
  const h = await health();
  const line = JSON.stringify({ ...st, health: h ? `${h.version} ${String(h.commit).slice(0, 7)}` : 'no answer' });
  if (line !== last) { say(`+${Math.round((Date.now() - t0) / 1000)}s ${line}`); last = line; if (n < 12) await page.shot(`${S}/4-run-${String(++n).padStart(2, '0')}.png`).catch(() => {}); }
  if (st.r && !reloadedAt) { reloadedAt = Date.now(); say(`the page reloaded itself at +${Math.round((reloadedAt - t0) / 1000)}s`); }
  if (st.r && st.btn === '(hidden)' && h && String(h.commit).startsWith(TARGET)) break;
  if (/stopped/i.test(st.dlg ?? '') || /stopped/i.test(st.btn ?? '')) { say('THE UPDATE STOPPED'); break; }
  if (Date.now() - t0 > 20 * 60_000) { say('gave up at 20 minutes'); break; }
}
await sleep(3000);
say(`console after: ${JSON.stringify(page.console().slice(-15))}`);
await page.shot(`${S}/5-floor-after.png`);
say(`floor after: desks ${await ev(`document.querySelectorAll('.desk').length`)} title ${JSON.stringify(await ev(`document.title`))}`);
await page.press('#open-settings');
await page.waitFor(`!!document.querySelector('#set-updates')`);
await sleep(1000);
say(`settings after: ${await ev(`[...document.querySelectorAll('#set-updates dt, #set-updates dd')].map((d) => d.textContent.trim().replace(/\\s+/g, ' ')).join(' | ')`)}`);
await page.shot(`${S}/6-settings-after.png`, '#settings-dlg');
await page.close(); await endBrowser(CDP);
