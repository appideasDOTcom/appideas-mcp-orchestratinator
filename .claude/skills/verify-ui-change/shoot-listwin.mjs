// The Needs you and Meetings windows, shot populated: Needs you at 1900 and
// 1100 wide, light and dark, in each grouping (Teams, Types, None), the
// Meetings window at 440, and the floor's head. Each grouping's sections,
// columns and rows are printed beside its shot. For a board that
// mobile-scratch-board's populate.sh has filled (every row type, 5 Types
// sections, 4 teams, an Earlier meeting).
//   ORCH_CDP_PORT=<free port> node --experimental-websocket shoot-listwin.mjs <hop url> <out dir>
import { open, attach } from './drive.mjs';
const [hop, out] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const f = await (await fetch(`${hop}/api/floor`)).json();
console.log('needs', JSON.stringify((f.needs ?? []).map((n) => [n.type, n.channel, n.agent, n.due ?? null, n.autopilot_paused ?? null])));
console.log('meetings', JSON.stringify((f.meetings ?? []).map((m) => [m.id, m.channel, m.agents?.length])));
const floor = await open({ base: `${hop}/?floor=`, view: 'floor' });
await floor.resize(1400, 900);
await floor.waitFor(`!document.getElementById('needs-btn').classList.contains('grey')`, { timeout: 15000 });
await floor.shot(`${out}/head.png`, '#floor .panel-head', { scale: 2 });
await floor.press('#needs-btn');
const nw = await attach((u) => /[?&]needs=1/.test(u));
for (const [scheme, w, h] of [['light', 1900, 1000], ['dark', 1900, 1000], ['light', 1100, 900]]) {
  await nw.scheme(scheme); await nw.resize(w, h);
  await nw.waitFor(`document.querySelectorAll('#listwin .lw-row').length > 0`, { timeout: 15000 });
  for (const g of ['teams', 'types', 'none']) {
    await nw.press('#listwin [data-lw="groups"]'); await sleep(200);
    await nw.press(`#lw-menu [data-id="${g}"]`); await sleep(500);
    const info = JSON.parse(await nw.evalJs(`JSON.stringify({ cols: document.querySelectorAll('#listwin .lw-col').length, heads: [...document.querySelectorAll('#listwin .lw-head')].map((h) => h.innerText.replace(/\\s+/g, ' ').trim()), rows: document.querySelectorAll('#listwin .lw-row').length })`));
    console.log(scheme, w, g, JSON.stringify(info));
    await nw.shot(`${out}/needs-${w}-${scheme}-${g}.png`, null, { scale: 1, full: true });
  }
}
await nw.scheme('light');
await nw.press('#listwin [data-lw="groups"]'); await sleep(200); await nw.press('#lw-menu [data-id="teams"]');
await floor.press('#meetings');
const mw = await attach((u) => /[?&]meetings=1/.test(u));
for (const scheme of ['light', 'dark']) {
  await mw.scheme(scheme); await mw.resize(440, 900);
  await mw.waitFor(`document.querySelectorAll('#listwin [data-lw="meeting"]').length > 0`, { timeout: 15000 });
  await sleep(500);
  const text = await mw.evalJs(`document.getElementById('listwin').innerText.replace(/\\n+/g, ' | ')`);
  console.log('meetings', scheme, text.slice(0, 600));
  await mw.shot(`${out}/meetings-440-${scheme}.png`, null, { scale: 1, full: true });
}
await mw.close(); await nw.close(); await floor.close();
