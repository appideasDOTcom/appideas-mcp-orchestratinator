#!/usr/bin/env node
/**
 * A guest in an owner's building, on the page (board.relay v5, M2).
 *
 *   run-check-guest.sh <dir>       # the whole fixture; see there
 *
 * One board, seed-select.mjs's floors and owner's host (h1: alpha, and
 * beta's fay), beta moved into a building "Shared", and a guest's host
 * (op_guest~mac, Gail's) running gwen on beta. Two relay-hop.mjs stand-ins:
 * one signs as the owner, one as the guest Gail with Shared on her card.
 * What a person sees and does:
 * - Gail sees beta alone, under "Shared at <machine>", and Settings has none
 *   of the board's own sections.
 * - On the owner's fay, Gail's panel offers no seat links, and its stop sign
 *   and model are dimmed with whose they are; she can message it, and the
 *   owner, at the keyboard, reads that message as from Gail.
 * - On Gail's gwen, the owner's panel does the same the other way, and a
 *   prompt gwen raises is shown to the owner without a way to answer it.
 */
import { open, attach } from './drive.mjs';

const [ownerBase, guestBase, direct, shots, machine] = process.argv.slice(2);
let fails = 0;
let total = 0;
const ok = (cond, msg, extra = '') => { total++; console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`); if (!cond) fails++; };
const stopped = (e) => { total++; fails++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`\nFAIL · ${fails} of ${total} red`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);
const until = (page, expr, what, timeout = 10000) => page.waitFor(expr, { timeout })
  .catch(async () => { throw new Error(`${what} — not in ${timeout / 1000} s; body: ${String(await page.evalJs(`document.body.innerText.slice(0, 300)`)).replace(/\s+/g, ' ')}`); });
const panel = (page) => page.evalJs(`JSON.stringify((() => {
  const p = document.getElementById('floor-panel');
  const stop = p.querySelector('[data-act="stop"]');
  const model = p.querySelector('[data-act="set-model"]');
  return {
    agent: p.dataset.agent,
    links: [...p.querySelectorAll('.p-links [data-act], [data-act="sessions"], [data-act="leave-desk"]')].filter((b) => !b.classList.contains('hidden')).map((b) => b.dataset.act),
    stop: { disabled: stop?.disabled, title: stop?.title },
    model: { disabled: model?.disabled, title: model?.title },
    send: p.querySelector('[data-act="send"]')?.disabled,
    alert: { text: p.querySelector('.p-alert-slot')?.textContent.replace(/\\s+/g, ' ').trim().slice(0, 160), enabled: [...p.querySelectorAll('.p-alert-slot button')].filter((b) => !b.disabled).length },
  };
})())`).then(JSON.parse);
// The nameplate card (0.17.3, costmo: "disallow remote users from editing an
// owner's avatar (and the other way)" and the other tools in that card): which
// buttons it draws, the Autopilot switch's state, and the panel's name.
const card = async (page, channel, agent) => {
  await page.evalJs(`document.getElementById('desk-pop')?.remove()`);
  await page.click(`svg.room[data-channel="${channel}"] .desk[data-agent="${agent}"] .plateHit`);
  await until(page, `!!document.querySelector('#desk-pop .dp-head')`, `${agent}'s card opens`);
  const c = await page.evalJs(`JSON.stringify({
    acts: [...document.querySelectorAll('#desk-pop [data-act]')].map((b) => b.dataset.act),
    auto: (() => { const i = document.querySelector('#desk-pop .dp-auto input'); return i ? { disabled: i.disabled } : null; })(),
  })`).then(JSON.parse);
  await page.key('Escape');
  await page.evalJs(`document.getElementById('desk-pop')?.remove()`);
  return c;
};
const nameButton = (page) => page.evalJs(`JSON.stringify((() => { const b = document.querySelector('#floor-panel .p-persona'); return { disabled: b?.disabled, title: b?.title }; })())`).then(JSON.parse);
const openDesk = async (page, channel, agent) => {
  await until(page, `!!document.querySelector('svg.room[data-channel="${channel}"] .desk[data-agent="${agent}"]')`, `${agent}'s desk is drawn`);
  await page.click(`svg.room[data-channel="${channel}"] .desk[data-agent="${agent}"] .deskHit`);
  await until(page, `document.getElementById('floor-panel')?.dataset.agent === '${agent}'`, `${agent}'s panel opens`);
  await new Promise((r) => setTimeout(r, 700));
};

console.log('\nthe guest: only its card\'s building');
const g = await open({ base: `${guestBase}/?floor=beta`, view: 'floor', floor: 'beta' });
await until(g, `!!document.querySelector('svg.room[data-channel="beta"]')`, 'beta is drawn');
ok(await g.evalJs(`!document.querySelector('svg.room[data-channel="alpha"]')`), 'alpha, outside the card, is not drawn');
const floors = await g.evalJs(`fetch('./api/floor').then((r) => r.json()).then((j) => JSON.stringify(j.channels.map((c) => c.channel)))`);
ok(floors === '["beta"]', 'and its payload holds beta alone', floors);
ok(await g.evalJs(`!document.querySelector('#floor-pick .fplus') && document.getElementById('floor-pick').innerHTML === ''`), 'a guest starts no team on the owner\'s board: no + after its floors, and one floor is no picker (0.17.11)');
const drawn = (id) => `(() => { const b = document.getElementById('${id}'); return !!b && b.getClientRects().length > 0; })()`;
ok(!await g.evalJs(drawn('history')), 'a guest has no History button: what it opens is the owner\'s, and every read behind it is refused (0.20.5)');
// Counted on every frame of a second load, the ones before the first floor
// answer included, which is held back half a second so there are some.
await g.beforeLoad(`(() => {
  if (!location.search.includes('frames')) return;
  window.__history = [0, 0];
  const look = () => { const b = document.getElementById('history'); if (b) { window.__history[0]++; if (b.getClientRects().length) window.__history[1]++; } requestAnimationFrame(look); };
  look();
  const real = window.fetch;
  window.fetch = async (...a) => { if (/\\/api\\/floor(\\?|$)/.test(String(a[0]?.url ?? a[0]))) await new Promise((r) => setTimeout(r, 500)); return real(...a); };
})()`);
await g.goto(`${guestBase}/?frames&floor=beta`);
await until(g, `!!document.querySelector('svg.room[data-channel="beta"]')`, 'beta is drawn again');
const frames = JSON.parse(await g.evalJs(`JSON.stringify(window.__history)`));
ok(frames[0] > 5 && frames[1] === 0, 'and never sees one, from the first frame of the window on', JSON.stringify(frames));
ok(await g.evalJs(`fetch('./').then((r) => r.text()).then((t) => new DOMParser().parseFromString(t, 'text/html').getElementById('history')?.hidden === true)`), 'nor in the page as it is sent, which a slow line shows before its scripts have come');
await g.goto(`${guestBase}/?floor=beta`);
await until(g, `!!document.querySelector('svg.room[data-channel="beta"]')`, 'beta is drawn, as it was');
ok(await g.evalJs(`!document.querySelector('#hdr-group [data-hpop]')`), 'one building, nothing shared that is its, no phones: no icons on its bar');
await g.press('#about-btn');
await until(g, `!!document.querySelector('#hdr-pop .hp-kv')`, 'ⓘ opens');
const about = await g.evalJs(`JSON.stringify([...document.querySelectorAll('#hdr-pop .hp-kv dt')].map((d) => d.textContent))`);
ok(!/NaN/.test(await g.evalJs(`document.getElementById('hdr-pop').textContent`)) && await g.evalJs(`!document.querySelector('#hdr-pop [data-k="up"]')`), 'ⓘ has no Up row for a guest (its board says no uptime) and no "NaN" anywhere (0.17.4: it read "Up NaNm")', about);
ok(await g.evalJs(`document.querySelector('#hdr-pop [data-k="computer"]')?.textContent`) === machine && !/Port|Database|Sessions/.test(about) && await g.evalJs(`!document.querySelector('#hdr-pop [data-hp="check"]')`), 'ⓘ names the board\'s computer, and nothing of its machine: no port, database, sessions or update', about);
await g.key('Escape');
await g.click('#open-settings');
await until(g, `document.getElementById('settings-dlg').open`, 'Settings opens');
const secs = await g.evalJs(`JSON.stringify([...document.querySelectorAll('#set-body > .set-tool, #set-body > #set-updates')].map((s) => s.id || s.querySelector('.set-h')?.textContent.trim()))`);
ok(!/set-buildings|set-updates|set-away|Export|Recover/.test(secs), 'Settings has none of the board\'s own sections (the Autopilot away setting included)', secs);
await g.key('Escape');

ok(await g.evalJs(`!document.getElementById('server-meta') && !document.getElementById('version')`), 'the guest\'s bar prints nothing of the board\'s machine');

console.log('\nthe guest on the owner\'s desk');
await openDesk(g, 'beta', 'fay');
let p = await panel(g);
ok(p.links.length === 0, 'no seat links, sessions or leave', JSON.stringify(p.links));
ok(p.stop.disabled && /can stop Fay/.test(p.stop.title), 'the stop sign is dimmed, saying who can', p.stop.title);
ok(p.model.disabled && /model and effort are .*'s to change/.test(p.model.title), 'the model is dimmed, saying whose it is', p.model.title);
ok(p.send === false, 'and the message box takes a message (talk runs both ways)');
let nb = await nameButton(g);
ok(nb.disabled === true && /only they change its name and avatar/.test(nb.title), 'the panel\'s name is not a way to edit the owner\'s agent, and says whose it is', JSON.stringify(nb));
let cd = await card(g, 'beta', 'fay');
ok(!['rename', 'move-desk', 'hide-desk', 'leave-room'].some((a) => cd.acts.includes(a)) && cd.acts.includes('open'), 'the owner\'s agent\'s card has no Edit avatar, Move, Hide desk or Leave room, and keeps Open conversation', JSON.stringify(cd.acts));
ok(cd.auto?.disabled === true, 'and its Autopilot switch is dimmed', JSON.stringify(cd.auto));
cd = await card(g, 'beta', 'gwen');
ok(['rename', 'move-desk', 'hide-desk', 'leave-room', 'open'].every((a) => cd.acts.includes(a)) && cd.auto?.disabled === false, 'on her own agent the card keeps all of them', JSON.stringify(cd));
// 0.19.7, item 5 (a): her own agent's host is her own computer, so Open in
// VS Code and Open in Claude open where she is, and her panel offers them.
// The owner's Fay, above, offers neither.
await openDesk(g, 'beta', 'gwen');
p = await panel(g);
ok(p.links.includes('handback') && p.links.includes('claude'), 'on her own agent her panel offers Open in VS Code and Open in Claude (0.19.7)', JSON.stringify(p.links));
await openDesk(g, 'beta', 'fay');
await g.evalJs(`(() => { const t = document.getElementById('p-text'); t.focus(); t.value = 'hello from the guest'; t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
await g.click('#floor-panel [data-act="send"]');
await until(g, `[...document.querySelectorAll('#floor-panel .t-user[data-id]')].some((n) => /^\\d+$/.test(n.dataset.id) && /hello from the guest/.test(n.textContent))`, 'the message comes back as a recorded turn', 15000);
const mine = await g.evalJs(`[...document.querySelectorAll('#floor-panel .t-user[data-id]')].filter((n) => /^\\d+$/.test(n.dataset.id) && /hello from the guest/.test(n.textContent)).map((n) => n.querySelector('.t-who').firstChild.textContent.trim()).pop()`);
ok(mine === 'you', 'in Gail\'s own panel, her message is "you"', mine);
await g.shot(`${shots}/guest-on-owner-desk.png`, null, { scale: 1 });

// OR-214: whose message it is, read off where it stands. The words' box
// against the transcript's own inner edges: the viewer's own is on the right,
// narrower than the chat; everyone else's starts at the left edge.
const place = (p, re, box = '#p-turns') => p.evalJs(`(() => { const box = document.querySelector('${box}'); const n = [...box.querySelectorAll('.t')].filter((x) => ${re}.test(x.querySelector('.t-body')?.textContent ?? '')).pop(); if (!n) return null; const b = n.querySelector('.t-body').getBoundingClientRect(); const r = box.getBoundingClientRect(); const cs = getComputedStyle(box); const L = r.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft); const R = r.left + parseFloat(cs.borderLeftWidth) + box.clientWidth - parseFloat(cs.paddingRight); const who = n.querySelector('.t-who').getBoundingClientRect(); return JSON.stringify({ mine: n.classList.contains('t-mine'), left: Math.round(b.left - L), right: Math.round(R - b.right), w: Math.round(b.width), W: Math.round(R - L), whoRight: Math.round(R - who.right), fill: getComputedStyle(n.querySelector('.t-body')).backgroundColor, flex: cs.display + ' ' + cs.flexDirection }); })()`).then((j) => (j ? JSON.parse(j) : null));
const onRight = (g) => !!g && g.mine && g.right <= 1 && g.left > 0 && g.left + g.w / 2 > g.W / 2 && g.w <= g.W * 0.86 + 1 && g.whoRight <= 1;
const onLeft = (g) => !!g && !g.mine && g.left <= 1;
let at = await place(g, '/^hello from the guest$/');
ok(onRight(at) && at.flex === 'flex column', 'and it stands on the right of her chat, narrower than the chat, its name line with it (OR-214)', JSON.stringify(at));

console.log('\nthe owner, at the keyboard, reads it as from Gail');
const shared = await g.evalJs(`fetch('./api/buildings').then((r) => r.json()).then((j) => j.buildings[0].id)`);
const o = await open({ base: `${direct}/?building=${shared}&floor=beta`, view: 'floor', floor: 'beta' });
await until(o, `!!document.querySelector('svg.room[data-channel="beta"]')`, 'the owner\'s floor is drawn');
await until(o, `!!document.querySelector('#floor-pick .fplus[data-act="new-team"]')`, 'the owner\'s floors end in the + (0.17.11)');
ok(await o.evalJs(drawn('history')), 'the owner\'s header has its History button (0.20.5)');
await o.press('#about-btn');
await until(o, `!!document.querySelector('#hdr-pop .hp-kv')`, 'the owner\'s ⓘ opens');
const up = await o.evalJs(`document.querySelector('#hdr-pop [data-k="up"]')?.textContent ?? null`);
ok(typeof up === 'string' && /^\d+(d|h|m)/.test(up) && !/NaN/.test(up), 'the owner\'s ⓘ keeps its Up row, a real duration', String(up));
await o.key('Escape');
await openDesk(o, 'beta', 'fay');
await until(o, `[...document.querySelectorAll('#floor-panel .t-user')].some((n) => /hello from the guest/.test(n.textContent))`, 'the owner\'s panel has the message');
const turn = await o.evalJs(`JSON.stringify([...document.querySelectorAll('#floor-panel .t-user[data-id]')].filter((n) => /hello from the guest/.test(n.textContent)).map((n) => ({ who: n.querySelector('.t-who').firstChild.textContent.trim(), body: n.querySelector('.t-body').textContent })).pop())`).then(JSON.parse);
ok(turn.who === 'Gail' && turn.body === 'hello from the guest', 'the bubble says Gail, and the words without the attribution line', JSON.stringify(turn));
at = await place(o, '/^hello from the guest$/');
ok(onLeft(at), 'and to the owner it stays on the left: another person\'s message is not the viewer\'s own (OR-214)', JSON.stringify(at));
// The owner's own, long enough to wrap: on the right, and no wider than 86% of the chat.
const long = 'the owner says ' + 'a long line of words that has to wrap in the panel '.repeat(6).trim();
await o.evalJs(`(() => { const t = document.getElementById('p-text'); t.focus(); t.value = ${JSON.stringify(long)}; t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
await o.click('#floor-panel [data-act="send"]');
await until(o, `!!document.querySelector('#p-turns .t-pending')`, 'the owner\'s message is on its way');
const way = await place(o, '/^the owner says/');
await until(o, `[...document.querySelectorAll('#floor-panel .t-user[data-id]')].some((n) => /^\\d+$/.test(n.dataset.id) && /the owner says/.test(n.textContent))`, 'the owner\'s message comes back as a recorded turn', 15000);
await until(o, `!document.querySelector('#p-turns .t-pending')`, 'and is no longer on its way');
at = await place(o, '/^the owner says/');
ok(onRight(at) && at.w >= at.W * 0.8, 'the owner\'s own message is on the right, as wide as 86% of the chat lets a long one be (OR-214)', JSON.stringify(at));
ok(onRight(way) && way.left === at.left && way.w === at.w && way.fill !== at.fill, 'on its way it stood in the same place at the same size, not filled in yet (OR-214)', JSON.stringify({ way, at }));
const reply = await o.evalJs(`(() => { const box = document.querySelector('#p-turns'); const n = [...box.querySelectorAll('.t.t-assistant')].pop(); if (!n) return null; const cs = getComputedStyle(box); return JSON.stringify({ mine: n.classList.contains('t-mine'), left: Math.round(n.getBoundingClientRect().left - box.getBoundingClientRect().left - parseFloat(cs.paddingLeft) - parseFloat(cs.borderLeftWidth)) }); })()`).then((j) => (j ? JSON.parse(j) : null));
ok(onLeft(reply), 'and an agent\'s reply stays on the left (OR-214)', JSON.stringify(reply));
p = await panel(o);
ok(p.links.includes('sessions') || p.links.length > 0, 'and on its own desk the owner keeps its controls', JSON.stringify(p.links));

console.log('\nthe owner on the guest\'s desk');
// Gwen mid-turn, so her stop sign is live for Gail: dimmed for the owner
// only because she is not the owner's to stop.
await fetch(`${direct}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': 'k' },
  body: JSON.stringify({ host_id: 'op_guest~mac', events: [{ type: 'state', channel: 'beta', agent: 'gwen', session_id: 's-gwen', state: 'working' }] }) });
await until(o, `fetch('./api/floor').then((r) => r.json()).then((j) => { window.__gw = j.channels.find((c) => c.channel === 'beta').desks.find((d) => d.agent === 'gwen'); return window.__gw?.stop?.ok === true; })`, 'the board says Gwen can be stopped (the fixture)');
// Gail typed this in her own window: a turn with no "From" line, so it is
// her agent's operator's, and the owner reads it as hers (0.20).
await fetch(`${direct}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': 'k' },
  body: JSON.stringify({ host_id: 'op_guest~mac', events: [{ type: 'turn', channel: 'beta', agent: 'gwen', session_id: 's-gwen', role: 'user', text: 'typed by Gail to her own agent', at: new Date().toISOString(), uuid: 'gail-own-1' }] }) });
await openDesk(o, 'beta', 'gwen');
await new Promise((r) => setTimeout(r, 2500));
p = await panel(o);
ok(p.links.length === 0, 'no seat links, sessions or leave', JSON.stringify(p.links));
await until(o, `[...document.querySelectorAll('#floor-panel .t-user')].some((n) => /typed by Gail to her own/.test(n.textContent))`, 'the owner\'s panel on Gwen has Gail\'s own message');
const gailOwn = await o.evalJs(`[...document.querySelectorAll('#floor-panel .t-user')].filter((n) => /typed by Gail to her own/.test(n.textContent)).map((n) => n.querySelector('.t-who')?.firstChild.textContent.trim()).pop() ?? null`);
ok(gailOwn === 'Gail', 'and names it Gail, not "you" (0.20)', String(gailOwn));
at = await place(o, '/^typed by Gail to her own agent$/');
ok(onLeft(at), 'on the left, as another person\'s (OR-214)', JSON.stringify(at));
ok(p.stop.disabled && /Only Gail can stop Gwen/.test(p.stop.title), 'the stop sign names Gail', p.stop.title);
nb = await nameButton(o);
ok(nb.disabled === true && /Gail’s agent/.test(nb.title), 'the panel\'s name is not a way to edit Gail\'s agent', JSON.stringify(nb));
cd = await card(o, 'beta', 'gwen');
ok(!['rename', 'move-desk', 'hide-desk', 'leave-room'].some((a) => cd.acts.includes(a)) && cd.acts.includes('open') && cd.auto?.disabled === true, 'and Gail\'s agent\'s card, to the owner at the keyboard, has none of them either, its Autopilot dimmed', JSON.stringify(cd));
cd = await card(o, 'beta', 'fay');
ok(['rename', 'move-desk', 'hide-desk', 'leave-room'].every((a) => cd.acts.includes(a)), 'while the owner\'s own agent\'s card keeps them', JSON.stringify(cd.acts));
await openDesk(o, 'beta', 'gwen');
await g.goto(`${guestBase}/?floor=beta`);
await openDesk(g, 'beta', 'gwen');
const gs = await panel(g);
ok(gs.stop.disabled === false, 'and at the same moment Gail\'s stop sign on her own working agent is live (the owner\'s was ownership, not idleness)', JSON.stringify(gs.stop));
await fetch(`${direct}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': 'k' },
  body: JSON.stringify({ host_id: 'op_guest~mac', events: [{ type: 'ask', channel: 'beta', agent: 'gwen', session_id: 's-gwen', request_id: 'g-1', kind: 'permission', tool: 'Bash', tool_input: { command: 'rm -rf build' }, summary: 'Bash: rm -rf build', options: [{ n: 1, text: 'Yes' }, { n: 3, text: 'No' }] }] }) });
await until(o, `/rm -rf build/.test(document.querySelector('#floor-panel .p-alert-slot')?.textContent ?? '')`, 'gwen\'s prompt is shown to the owner');
p = await panel(o);
const slotButtons = await o.evalJs(`document.querySelectorAll('#floor-panel .p-alert-slot button, #floor-panel .p-alert-slot input').length`);
ok(slotButtons === 0, 'with no controls in it at all, not dimmed ones (0.17.5, site-designer: dimmed controls still read as a form)', String(slotButtons));
// Gwen's question is Gail's to answer, so it does not need the owner
// (desktop-dev's walk: the asking floor said "1 need you" for someone
// else's agent).
// Since 0.17.7 the head's Needs you button says it (no "· N need you" on
// the totals line): amber is a question or permission waiting on you.
await until(o, `!document.getElementById('needs-btn').classList.contains('amber') && !/need you/.test(document.getElementById('floor-totals').textContent)`, 'the owner\'s Needs you does not count Gwen\'s permission');
ok(true, 'the owner\'s Needs you is not amber while Gwen asks Gail');
ok(/Waiting for Gail to allow or deny this on gails-mac\./.test(p.alert.text), 'and one line saying Gail answers it, on which computer', p.alert.text);
ok(await o.evalJs(`document.querySelector('#floor-panel .p-theirs')?.title`) === 'Only an agent\'s own operator answers its permissions, on the computer it runs on.', 'its hover says why');
const ph = await o.evalJs(`document.getElementById('p-text').placeholder`);
ok(/asking Gail something .* once they answer/.test(ph), 'the box says a message waits for Gail\'s answer, not "yours"', ph);
await o.shot(`${shots}/owner-on-guest-desk.png`, null, { scale: 1 });

console.log('\nGail answers her own agent\'s prompt');
await g.goto(`${guestBase}/?floor=beta`);
await openDesk(g, 'beta', 'gwen');
await until(g, `!!document.querySelector('#floor-panel .p-alert-slot button:not([disabled])')`, 'Gail\'s panel has the prompt, answerable');
p = await panel(g);
ok(p.alert.enabled > 0 && !/answers Gwen/.test(p.alert.text), 'her own agent\'s prompt is hers to answer', JSON.stringify(p.alert));
ok(p.links.length > 0 || !p.stop.disabled, 'and her own desk\'s controls are hers', JSON.stringify([p.links, p.stop]));

console.log('\nthe owner\'s meeting room, Gail\'s agent asking a permission (0.17.5)');
const made = await (await fetch(`${direct}/api/floor/meeting`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel: 'beta', agents: ['fay', 'gwen'], hold: true }) })).json();
const mid = made.room?.id;
ok(Number.isInteger(mid), 'the fixture: a meeting of Fay and Gwen', JSON.stringify(made).slice(0, 160));
await o.goto(`${direct}/?building=${shared}&floor=beta`);
await until(o, `!!document.querySelector('svg.room[data-channel="beta"] .meetBox[data-meeting="${mid}"]')`, 'the meeting is boxed on the owner\'s floor', 12000);
await o.press(`svg.room .meetBox[data-meeting="${mid}"] .meetLabel`);
const room = await attach((u) => /[?&]meeting=\d+/.test(u) && u.includes(`meeting=${mid}`), { timeout: 8000 });
await until(room, `/rm -rf build/.test(document.querySelector('.m-alert[data-for-agent="gwen"]')?.textContent ?? '')`, 'Gwen\'s permission stands in the room');
const roomAlert = await room.evalJs(`JSON.stringify((() => { const a = document.querySelector('.m-alert[data-for-agent="gwen"]'); return { controls: a.querySelectorAll('button, input, textarea, select').length, text: a.textContent.replace(/\\s+/g, ' ').trim() }; })())`).then(JSON.parse);
ok(roomAlert.controls === 0 && /Waiting for Gail to allow or deny this on gails-mac\./.test(roomAlert.text), 'in the room too: no controls, and the same line (it used to draw live buttons the board then refused)', JSON.stringify(roomAlert));
await fetch(`${direct}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': 'k' },
  body: JSON.stringify({ host_id: 'op_guest~mac', events: [{ type: 'turn', channel: 'beta', agent: 'gwen', session_id: 's-gwen', role: 'user', text: 'typed by Gail while in the room', at: new Date().toISOString(), uuid: 'gail-own-2' }] }) });
await until(room, `[...document.querySelectorAll('#p-turns .t-user')].some((n) => /typed by Gail while in the room/.test(n.textContent))`, 'the room has the line Gail typed in her own window', 8000);
const gailRoom = await room.evalJs(`[...document.querySelectorAll('#p-turns .t-user')].filter((n) => /typed by Gail while in the room/.test(n.textContent)).map((n) => n.querySelector('.t-who')?.firstChild.textContent.trim()).pop() ?? null`);
ok(/^Gail → Gwen/.test(gailRoom ?? ''), 'and names it Gail → Gwen, from Gwen\'s own desk, not "you" (0.20)', String(gailRoom));
at = await place(room, '/^typed by Gail while in the room$/');
ok(onLeft(at), 'on the left in the room too (OR-214)', JSON.stringify(at));
await room.shot(`${shots}/room-permission-theirs.png`, null, { scale: 1 });
for (const theme of ['light', 'dark']) { await room.scheme(theme); await room.shot(`${shots}/room-another-persons-${theme}.png`, null, { scale: 1 }); }
await room.scheme(null);
await fetch(`${direct}/api/floor/meeting/end`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: mid, final: true }) });
await room.close?.();

console.log('\na question is anyone\'s (0.17.5)');
const gEv = (ev) => fetch(`${direct}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': 'k' }, body: JSON.stringify({ host_id: 'op_guest~mac', events: [ev] }) });
await gEv({ type: 'ask', channel: 'beta', agent: 'gwen', session_id: 's-gwen', request_id: 'g-1', gone: true });
await gEv({ type: 'ask', channel: 'beta', agent: 'gwen', session_id: 's-gwen', request_id: 'gq-1', kind: 'question', tool: 'AskUserQuestion', summary: 'a question',
  tool_input: { questions: [{ question: 'Ship it today?', header: 'Ship', multiSelect: false, options: [{ label: 'Yes, today' }, { label: 'Tomorrow' }] }] }, options: [] });
await o.goto(`${direct}/?building=${shared}&floor=beta`);
await openDesk(o, 'beta', 'gwen');
await until(o, `!!document.querySelector('#floor-panel .p-ask [data-act="ask-submit"]')`, 'the owner\'s panel draws Gwen\'s question as a form');
const oForm = await o.evalJs(`JSON.stringify({ submit: !document.querySelector('#floor-panel [data-act="ask-submit"]').disabled, cancel: !!document.querySelector('#floor-panel .p-ask [data-choice="cancel"]'), line: !!document.querySelector('#floor-panel .p-theirs') })`).then(JSON.parse);
ok(oForm.submit && !oForm.cancel && !oForm.line, 'the owner can answer the guest\'s agent\'s question; Cancel (which stops Gail\'s agent\'s turn) is not offered', JSON.stringify(oForm));
await until(o, `document.getElementById('needs-btn').classList.contains('amber') && Number(document.querySelector('#needs-btn .obtn-n').textContent) >= 1`, 'the owner\'s Needs you counts the question as needing the owner');
ok(true, 'the owner\'s Needs you is amber for it');
await g.goto(`${guestBase}/?floor=beta`);
await openDesk(g, 'beta', 'gwen');
await until(g, `!!document.querySelector('#floor-panel .p-ask [data-act="ask-submit"]')`, 'Gail\'s panel has the same form open');
ok(await g.evalJs(`!!document.querySelector('#floor-panel .p-ask [data-choice="cancel"]')`), 'on her own agent Gail keeps Cancel');
await o.evalJs(`document.querySelector('#floor-panel .p-ask input[type="radio"]').click()`);
await o.click('#floor-panel [data-act="ask-submit"]');
await until(g, `/Answered by Chris\./.test(document.querySelector('#floor-panel .p-alert-slot')?.textContent ?? '')`, 'Gail\'s open form is replaced by who answered it', 12000);
ok(await g.evalJs(`!document.querySelector('#floor-panel .p-ask')`), 'Gail\'s form says "Answered by Chris." in its place, and is gone');
await g.shot(`${shots}/guest-answered-by.png`, null, { scale: 1 });
const late = await g.evalJs(`fetch('./api/floor/answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel: 'beta', agent: 'gwen', request_id: 'gq-1', answers: [{ choose: [2] }] }) }).then(async (r) => JSON.stringify([r.status, (await r.json()).error]))`);
ok(late === '[409,"Chris answered this first."]', 'an answer arriving second is told who answered first', late);

// 0.19.7, item 7 (costmo, on his Mac and PC): Claude Code signed out on
// Gail's computer. The owner's Sign in on her agent was pressable and the
// board refused it (desk_not_yours); on her own computer it was dimmed.
// Now the other way round. The fixture's registration loop says signed out
// while GAIL_SIGNED_OUT exists; registered here too, so nothing waits on it.
if (process.env.GAIL_SIGNED_OUT && process.env.GHOP) {
  console.log('\nClaude Code signed out on Gail\'s computer (0.19.7)');
  const { writeFileSync, rmSync, readFileSync } = await import('node:fs');
  const proto = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).protocol;
  const gReg = (out) => fetch(`http://localhost:${process.env.GHOP}/api/host/register`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ host_id: 'op_guest~mac', name: 'gails-mac', turns: true, signin: true, signed_out: out, protocol: proto, desks: [{ channel: 'beta', agent: 'gwen', cwd: '/g/gwen', window: 'gwen-window' }] }) });
  writeFileSync(process.env.GAIL_SIGNED_OUT, '');
  await gReg(true);
  const signBtn = (page) => page.evalJs(`JSON.stringify((() => { const b = document.querySelector('#floor-panel .p-signin [data-act="signin"]'); return b ? { disabled: b.disabled } : null; })())`).then(JSON.parse);
  await o.goto(`${direct}/?building=${shared}&floor=beta`);
  await openDesk(o, 'beta', 'gwen');
  await until(o, `!!document.querySelector('#floor-panel .p-signin')`, 'the owner\'s panel on Gwen says Claude Code is signed out');
  ok((await signBtn(o))?.disabled === true, 'the owner\'s Sign in on Gail\'s agent is dimmed: it is hers to press', JSON.stringify(await signBtn(o)));
  await g.goto(`${guestBase}/?floor=beta`);
  await openDesk(g, 'beta', 'gwen');
  await until(g, `!!document.querySelector('#floor-panel .p-signin')`, 'Gail\'s panel on Gwen says it too');
  ok((await signBtn(g))?.disabled === false, 'and Gail\'s, on her own computer, can be pressed (item 5)', JSON.stringify(await signBtn(g)));
  await g.click('#floor-panel .p-signin [data-act="signin"]');
  // Missed twice in eight runs at load 84 to 124 (0.19.11) with nothing to
  // say why: so a miss now says what the box and the button were, and
  // whether the press reached the board (the host's work for it).
  await until(g, `/finish signing in/.test(document.querySelector('#floor-panel .p-signin')?.textContent ?? '')`, 'Gail\'s press is taken: the box shows the wait')
    .catch(async (err) => { throw new Error(`${err.message} || box: ${await g.evalJs(`document.querySelector('#floor-panel .p-signin')?.outerHTML?.slice(0, 400) ?? 'no box'`)} || panel agent: ${await g.evalJs(`document.getElementById('floor-panel')?.dataset.agent ?? ''`)}`); });
  ok(true, 'Gail\'s press is taken, and the box says to finish in the browser on gails-mac');
  rmSync(process.env.GAIL_SIGNED_OUT, { force: true });
  // The fixture's loop may have read the file a moment before it went and
  // post "signed out" after this one (seen at load 98, 0.19.12: the box
  // stood 10 s). So she is said to be signed in until the box has gone.
  const said = setInterval(() => { gReg(false).catch(() => {}); }, 700);
  try {
    await gReg(false);
    await until(g, `!document.querySelector('#floor-panel .p-signin')`, 'the box goes once she is signed in');
  } finally { clearInterval(said); }
}

console.log('\nCopy on an agent\'s code block (0.17.5)');
await fetch(`${direct}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': 'k' }, body: JSON.stringify({ host_id: 'h1', events: [
  { type: 'turn', channel: 'beta', agent: 'fay', session_id: 's-fay', role: 'assistant', at: new Date().toISOString(), uuid: 'copy-a1', text: 'Run this:\n\n```sh\nnpm test -- --a-really-long-first-line-that-runs-well-past-the-copy-icon-at-the-right-of-the-block --and-on\necho "a really long line that goes on and on and on and on and on and on and on and on and on and on and on and on and on and on and on"\n```\n\nthen tell me.' },
  { type: 'turn', channel: 'beta', agent: 'fay', session_id: 's-fay', role: 'user', at: new Date().toISOString(), uuid: 'copy-u1', text: '```\nnot an agent block\n```' },
] }) });
await o.goto(`${direct}/?building=${shared}&floor=beta`);
await openDesk(o, 'beta', 'fay');
await until(o, `!!document.querySelector('#floor-panel .t-assistant .t-code .t-copy')`, 'the agent\'s code block has a Copy control');
await o.shot(`${shots}/copy-icon.png`, null, { scale: 1 });
const cp = await o.evalJs(`JSON.stringify((() => { const b = document.querySelector('#floor-panel .t-assistant .t-code .t-copy'); const pre = b.closest('.t-code').querySelector('pre'); return { inPre: pre.contains(b), label: b.getAttribute('aria-label'), pad: getComputedStyle(pre).paddingRight, bg: getComputedStyle(b).backgroundColor, user: !!document.querySelector('#floor-panel .t-user .t-copy') }; })())`).then(JSON.parse);
ok(!cp.inPre && cp.label === 'Copy' && cp.pad === '28px' && cp.bg !== 'rgba(0, 0, 0, 0)', 'outside the scrolling block, labelled Copy, on a solid ground so a long first line passes beneath it, the block padded 28px on the right', JSON.stringify(cp));
ok(!cp.user, 'and the operator\'s own words get none');
await o.evalJs(`(() => { window.__copied = null; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__copied = t; } } }); document.querySelector('#floor-panel .t-assistant .t-code .t-copy').scrollIntoView(); })()`);
await o.click('#floor-panel .t-assistant .t-code .t-copy');
await until(o, `document.querySelector('#floor-panel .t-assistant .t-copy')?.textContent === 'Copied'`, 'it says Copied', 3000);
const copied = await o.evalJs(`window.__copied`);
ok(copied?.startsWith('npm test -- --a-really-long-first-line') && copied.includes('\necho "a really long line') && !/```|^sh/.test(copied), 'it copied the block\'s raw text, without the fence or the language', JSON.stringify(copied).slice(0, 80));
await o.shot(`${shots}/copy-copied.png`, null, { scale: 1 });
await new Promise((r) => setTimeout(r, 2300));
ok(await o.evalJs(`(() => { const b = document.querySelector('#floor-panel .t-assistant .t-copy'); return !!b.querySelector('svg') && b.getAttribute('aria-label') === 'Copy'; })()`), 'and after 2 s it is the icon again');

console.log('\nSettings: pause Autopilot when nobody\'s here (0.17.5)');
await o.click('#open-settings');
await until(o, `document.getElementById('settings-dlg').open && !!document.getElementById('set-away')`, 'the owner\'s Settings has the Autopilot row');
const row = await o.evalJs(`JSON.stringify((() => { const r = document.getElementById('set-away'); const s = r.querySelector('select'); return { h: r.querySelector('.set-h').textContent, value: s.value, opts: [...s.options].map((o) => o.textContent), help: r.querySelector('p').textContent }; })())`).then(JSON.parse);
ok(row.h === 'Pause Autopilot when nobody\'s here' && row.value === '0' && row.opts.join('|') === 'Never|After 1 hour|After 2 hours|After 4 hours|After 8 hours|After 12 hours|After 24 hours|After 48 hours', 'its label, Never chosen by default, and the eight choices', JSON.stringify(row));
ok(row.help === 'Autopilot nudges an agent only when work is waiting. It still pauses an agent nudged 3 times about the same work, or 50 times without you.', 'and the help line, from the board\'s own numbers', row.help);
await o.evalJs(`(() => { const s = document.querySelector('#set-away select'); s.value = '8'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
await until(o, `fetch('./api/floor').then((r) => r.json()).then((j) => j.autopilot.away_hours === 8)`, 'choosing After 8 hours sets the board');
ok(true, 'choosing After 8 hours is the board\'s setting');
await o.shot(`${shots}/settings-away.png`, null, { scale: 1 });
await o.evalJs(`(() => { const s = document.querySelector('#set-away select'); s.value = '0'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
await until(o, `fetch('./api/floor').then((r) => r.json()).then((j) => j.autopilot.away_hours === 0)`, 'and Never puts it back');

console.log('\na guest\'s view of the owner\'s Autopilot (0.17.6, the "Auto-nudge" owed item: never shot)');
// The owner's fay on Autopilot and oli (the owner's second computer's agent,
// run-check-guest.sh's h-own2) paused: on through the owner's own route,
// the pause written to the board's table, since a real one takes three
// unread nudges (check-autopilot does the same).
if (process.env.DB_FILE) {
  await import('../../../src/node-floor.js').catch((e) => { if (e?.code !== 'ERR_MODULE_NOT_FOUND') throw e; });
  const { createRequire } = await import('node:module');
  const Database = createRequire(new URL('../../../package.json', import.meta.url))('better-sqlite3');
  await until(o, `fetch('./api/floor').then((r) => r.json()).then((j) => !!j.channels.find((c) => c.channel === 'beta')?.desks.find((d) => d.agent === 'oli')?.hosted?.live)`, 'the fixture: the owner\'s oli is live on beta');
  const turnOn = await (await fetch(`${direct}/api/floor/autopilot`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel: 'beta', agents: ['fay', 'oli'], on: true }) })).json();
  ok(turnOn.ok !== false, 'the fixture: the owner turns Autopilot on for fay and oli', JSON.stringify(turnOn).slice(0, 200));
  const adb = new Database(process.env.DB_FILE);
  adb.prepare(`UPDATE desk_autopilot SET paused_at = datetime('now'), paused_code = 'stale', paused_count = 3 WHERE channel = 'beta' AND agent = 'oli'`).run();
  adb.close();
  const bellOf = (page, a) => page.evalJs(`JSON.stringify((() => { const b = document.querySelector('svg.room[data-channel="beta"] .bell[data-agent="${a}"]'); const r = b?.querySelector('.bellAuto'); return b ? { cls: b.getAttribute('class'), ring: !!r, dashed: !!r?.getAttribute('stroke-dasharray'), tip: b.querySelector('title')?.textContent ?? '' } : null; })())`).then(JSON.parse);
  await g.goto(`${guestBase}/?floor=beta`);
  await until(g, `!!document.querySelector('svg.room[data-channel="beta"] .bell[data-agent="oli"]')?.classList.contains('auto-paused') && !!document.querySelector('svg.room[data-channel="beta"] .bell[data-agent="fay"]')?.classList.contains('auto-on')`, 'the guest\'s floor draws fay on and oli paused', 15000);
  const fb = await bellOf(g, 'fay');
  const ob = await bellOf(g, 'oli');
  ok(fb.ring && !fb.dashed, 'to the guest, the owner\'s agent on Autopilot wears the ring round its bell, solid', JSON.stringify(fb));
  ok(ob.ring && ob.dashed && /Paused\. Nudged 3 times about the same work and nothing changed\./.test(ob.tip), 'and the paused one the four dashes, its hover saying why', JSON.stringify(ob));
  for (const theme of ['light', 'dark']) {
    await g.scheme(theme);
    await new Promise((r) => setTimeout(r, 400));
    await g.shot(`${shots}/guest-owner-autopilot-floor-${theme}.png`, 'svg.room[data-channel="beta"]', { scale: 2 });
  }
  for (const a of ['fay', 'oli']) {
    await g.evalJs(`document.getElementById('desk-pop')?.remove()`);
    await g.click(`svg.room[data-channel="beta"] .desk[data-agent="${a}"] .plateHit`);
    await until(g, `!!document.querySelector('#desk-pop .dp-head')`, `${a}'s card opens for the guest`);
    const c = await g.evalJs(`JSON.stringify((() => { const i = document.querySelector('#desk-pop .dp-auto input'); return { usable: !!i && !i.disabled, sw: !!i, title: document.querySelector('#desk-pop .dp-auto-sw')?.title ?? null, resume: !!document.querySelector('#desk-pop [data-auto="resume"]'), line: document.querySelector('#desk-pop .dp-auto')?.textContent.replace(/\\s+/g, ' ').trim() ?? '' }; })())`).then(JSON.parse);
    // The switch is the owner's (it was refused per agent since 0.17.3):
    // no switch the guest can use, and no Resume. Drawn dimmed with whose it
    // is, as the card does today; absent would read the same here.
    ok(!c.usable && !c.resume && (!c.sw || /own operator/.test(c.title ?? '')), `the owner's ${a}'s card gives the guest no Autopilot switch to use and no Resume${c.sw ? ', the dimmed switch saying whose it is' : ''}`, JSON.stringify(c));
    for (const theme of ['light', 'dark']) {
      await g.scheme(theme);
      await new Promise((r) => setTimeout(r, 300));
      await g.shot(`${shots}/guest-owner-autopilot-card-${a}-${theme}.png`, '#desk-pop', { scale: 2 });
    }
    await g.key('Escape');
    await g.evalJs(`document.getElementById('desk-pop')?.remove()`);
  }
  await g.scheme(null);
  await fetch(`${direct}/api/floor/autopilot`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel: 'beta', agents: ['fay', 'oli'], on: false }) });
} else ok(false, 'DB_FILE is not set: run this through run-check-guest.sh');

console.log('\nMark read, from a guest (0.17.8\'s first item; costmo by dialog, QA 7587)');
// A guest reaches no /api/admin route, so the page offered it a Mark read the
// board then refused. Now its own agent is marked through Needs you's route,
// and the owner's agent is offered nothing, in the bulk select and the dialog.
if (process.env.DB_FILE) {
  const { createRequire } = await import('node:module');
  const Database = createRequire(new URL('../../../package.json', import.meta.url))('better-sqlite3');
  const mdb = new Database(process.env.DB_FILE);
  for (const a of ['fay', 'gwen']) {
    mdb.prepare(`INSERT OR IGNORE INTO agents (channel, agent) VALUES ('beta', ?)`).run(a);
    for (const n of [1, 2]) mdb.prepare(`INSERT INTO messages (channel, from_agent, to_agent, body) VALUES ('beta', 'oli', ?, ?)`).run(a, JSON.stringify(`mail ${n} for ${a}`));
  }
  mdb.close();
  const unread = async (a) => (await (await fetch(`${direct}/api/floor`)).json()).channels.find((c) => c.channel === 'beta')?.desks.find((d) => d.agent === a)?.board?.unread ?? 0;
  await g.goto(`${guestBase}/?floor=beta`);
  await until(g, `fetch('./api/floor').then((r) => r.json()).then((j) => { const ds = j.channels.find((c) => c.channel === 'beta')?.desks ?? []; return ds.find((d) => d.agent === 'gwen')?.board?.unread === 2 && ds.find((d) => d.agent === 'fay')?.board?.unread === 2 && (j.needs ?? []).some((n) => n.type === 'nudge' && n.agent === 'gwen'); })`, 'the fixture: two unread each for fay (the owner\'s) and gwen (Gail\'s), and gwen\'s Needs you row', 15000);
  await g.front();
  await until(g, `!!document.querySelector('svg.room[data-channel="beta"] .roomSel')`, 'select desks is drawn');
  await g.click('svg.room[data-channel="beta"] .roomSel');
  await until(g, `!!document.querySelector('svg.room.selecting')`, 'selecting');
  await g.click('svg.room[data-channel="beta"] .selAll');
  await until(g, `document.querySelector('svg.room[data-channel="beta"] [data-act="sel-read"]')?.getAttribute('aria-disabled') === 'false'`, 'Mark read is offered');
  const chip = await g.evalJs(`document.querySelector('svg.room[data-channel="beta"] [data-act="sel-read"] .selChipText').textContent`);
  ok(chip === 'Mark read · 2', 'with every desk checked, the guest\'s Mark read counts its own gwen\'s two, not the owner\'s fay\'s', chip);
  await g.evalJs(`document.querySelector('svg.room[data-channel="beta"] [data-act="sel-read"]').dispatchEvent(new MouseEvent('click', { bubbles: true })), 1`);
  await until(g, `!document.querySelector('svg.room.selecting')`, 'Mark read sends and closes the selection');
  let gw = 2;
  for (let i = 0; i < 20 && gw; i++) { await new Promise((r) => setTimeout(r, 250)); gw = await unread('gwen'); }
  ok(gw === 0, 'gwen\'s mail is marked read on the board (through Needs you\'s route)', `gwen unread ${gw}`);
  ok(await unread('fay') === 2, 'and the owner\'s fay is untouched');
  ok(await g.evalJs(`!document.querySelector('svg.room[data-channel="beta"] .missBar, svg.room[data-channel="beta"] .p-miss')`), 'and nothing on the room says a desk was missed');
  await g.evalJs(`backlogDialog('beta', 'fay'), 1`);
  await until(g, `!!document.querySelector('dialog[open] .task-list')`, 'the owner\'s fay\'s unread dialog opens for the guest');
  const dlg = await g.evalJs(`JSON.stringify({ advance: !!document.querySelector('dialog[open] [data-do="advance"]'), needs: !!document.querySelector('dialog[open] [data-do="read-needs"]'), close: !!document.querySelector('dialog[open] [data-do="read-to"]'), reassign: !!document.querySelector('dialog[open] [data-reassign-msg]'), note: document.querySelector('dialog[open] .dlg-note')?.textContent ?? '' })`).then(JSON.parse);
  ok(!dlg.advance && !dlg.needs && !dlg.close && !dlg.reassign && /its own operator/.test(dlg.note), 'and offers no Mark all read, close or reassign, saying it is its own operator\'s', JSON.stringify(dlg));
  await g.key('Escape');
  // The guest's OWN agent, from its unread dialog (QA's R2 on #81): Mark all
  // read there is Needs you's route by gwen's nudge row (read-needs), pressed
  // as a person presses it.
  const mdb2 = new Database(process.env.DB_FILE);
  for (const n of [3, 4]) mdb2.prepare(`INSERT INTO messages (channel, from_agent, to_agent, body) VALUES ('beta', 'oli', 'gwen', ?)`).run(JSON.stringify(`mail ${n} for gwen`));
  mdb2.close();
  await until(g, `fetch('./api/floor').then((r) => r.json()).then((j) => { const ds = j.channels.find((c) => c.channel === 'beta')?.desks ?? []; return ds.find((d) => d.agent === 'gwen')?.board?.unread === 2 && (j.needs ?? []).some((n) => n.type === 'nudge' && n.agent === 'gwen'); })`, 'the fixture: two more unread for gwen, and its Needs you row', 15000);
  // The dialog reads app.js's /api/state copy, and its door the floor's needs[]: both polls, a moment.
  await new Promise((r) => setTimeout(r, 3500));
  await g.evalJs(`backlogDialog('beta', 'gwen'), 1`);
  await until(g, `!!document.querySelector('dialog[open] [data-do="read-needs"]')`, 'gwen\'s unread dialog offers the guest Mark all read', 15000);
  const own = await g.evalJs(`JSON.stringify({ advance: !!document.querySelector('dialog[open] [data-do="advance"]'), close: !!document.querySelector('dialog[open] [data-do="read-to"]'), reassign: !!document.querySelector('dialog[open] [data-reassign-msg]') })`).then(JSON.parse);
  ok(!own.advance && !own.close && !own.reassign, 'on its own gwen the dialog\'s Mark all read is Needs you\'s, with no admin advance, close or reassign', JSON.stringify(own));
  await g.click('dialog[open] [data-do="read-needs"]');
  gw = 2;
  for (let i = 0; i < 20 && gw; i++) { await new Promise((r) => setTimeout(r, 250)); gw = await unread('gwen'); }
  ok(gw === 0, 'pressed, gwen\'s mail is marked read on the board', `gwen unread ${gw}`);
  ok(await unread('fay') === 2, 'and the owner\'s fay still has its two');
  const err = await g.evalJs(`document.querySelector('dialog[open] .err, dialog[open] .dlg-err')?.textContent ?? ''`);
  ok(!err, 'and the dialog says no refusal', err);
  await g.key('Escape');
} else ok(false, 'DB_FILE is not set: run this through run-check-guest.sh');

console.log('\na guest takes a desk from the Teams view (0.19.2; costmo, from his PC)');
await g.goto(`${guestBase}/?view=team`);
await until(g, `!!document.querySelector('.tm-card[data-tm-team="beta"]')`, 'the guest\'s Teams view is drawn');
ok(await g.evalJs(`(() => { const b = document.querySelector('.tm-card[data-tm-team="beta"] .tm-add'); const r = b?.getBoundingClientRect(); return !!b && r.width > 0 && getComputedStyle(b).visibility === 'visible'; })()`), 'each team has its "+"');
ok(await g.evalJs(`getComputedStyle(document.querySelector('.tm-new')).visibility === 'hidden'`), 'and New team is still the owner\'s alone');
await g.shot(`${shots}/guest-teams.png`, null, { scale: 1 });
await g.press('.tm-card[data-tm-team="beta"] .tm-add');
await until(g, `!!document.querySelector('dialog[open]') && ui.dlgCtx?.kind === 'desk'`, 'Take a desk opens');
ok(await g.evalJs(`ui.deskForm.wantChannel === 'beta'`), 'on that team', await g.evalJs(`String(ui.deskForm?.wantChannel)`));
const guestHosts = await until(g, `!!ui.deskForm.hosts`, 'its computers are listed').then(() => g.evalJs(`JSON.stringify(ui.deskForm.hosts.map((h) => h.name))`));
ok(guestHosts === '["gails-mac"]', 'offering her own computer and not the owner\'s', guestHosts);
// A folder of hers bound to her own board (0.19.9, G1): Release as before,
// and New desk here beside it. The listing is put in the form by hand: this
// guest's host here is a stand-in that shows no folders.
const away = JSON.parse(await g.evalJs(`(async () => {
  const fm = ui.deskForm;
  const h = fm.hosts[0];
  Object.assign(h, { live: true, release: true, seats: true });
  fm.hostId = h.host_id; fm.waiting = null; fm.picking = false; fm.error = null;
  fm.path = '/g/solo'; fm.agent = 'solo'; fm.channel = 'beta';
  fm.listing = { root: '/g', path: '/g', parent: null, entries: [], self: { path: '/g/solo', name: 'solo', bound: { channel: 'mine', agent: 'solo', scope: 'local' }, other_board: 'http://127.0.0.1:6724' } };
  renderDeskDialog();
  const d = document.querySelector('dialog[open]');
  const b = d.querySelector('[data-do="desk-seat"]');
  const shown = { seat: b ? [b.textContent.trim(), b.disabled, b.title] : null, take: d.querySelector('[data-do="desk-take"]')?.textContent.trim() ?? null, sentences: /New desk here starts/.test(d.textContent) };
  const real = window.fetch; let sent = null;
  window.fetch = async (u, o) => { if (/api\\/floor\\/desk$/.test(String(u))) { sent = JSON.parse(o.body); return new Response('{"error":"held by the check"}', { status: 409 }); } return real(u, o); };
  b?.click();
  for (let i = 0; i < 40 && !sent; i++) await new Promise((r) => setTimeout(r, 100));
  window.fetch = real;
  return JSON.stringify({ ...shown, sent: sent && { seat: sent.seat, from_board: sent.from_board ?? null, agent: sent.agent, channel: sent.channel } });
})()`));
ok(JSON.stringify(away.seat) === '["New desk here",false,""]' && /Release/.test(away.take) && !away.sentences, 'a guest has New desk here beside Release for a folder on her own board, with no added sentence', away);
ok(JSON.stringify(away.sent) === '{"seat":true,"from_board":null,"agent":"solo","channel":"beta"}', 'and it asks for a seat, naming no release', away.sent);
// Sent for real, and refused by her host (0.19.10 K2): the seat has no
// desk beside it on this board, so the dialog read only its 90 s timeout.
// Her host is registered with the folder and seats for this row (the
// runner's loop registers it with neither every 20 s), and its refusal is
// posted through her hop as sit() says it, on the seat's own names.
{
  // The runner starts the check from the directory it serves.
  const proto = JSON.parse((await import('node:fs')).readFileSync('package.json', 'utf8')).protocol;
  const gh = `http://localhost:${process.env.GHOP}`;
  const reg = await fetch(`${gh}/api/host/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ host_id: 'op_guest~mac', name: 'gails-mac', turns: true, signin: true, signed_out: false, seats: true, release: true, protocol: proto, roots: ['/g'],
    folders: [{ path: '/g/solo', name: 'solo', depth: 1, bound: { channel: 'mine', agent: 'solo', scope: 'local', board: 'http://127.0.0.1:6724' }, other_board: 'http://127.0.0.1:6724' }],
    desks: [{ channel: 'beta', agent: 'gwen', cwd: '/g/gwen', window: 'gwen-window' }] }) });
  ok(reg.status === 200, 'the fixture: her host lists the folder, bound to her own board, and says it seats', reg.status);
  await g.evalJs(`(() => { ui.deskForm.error = null; renderDeskDialog(); document.querySelector('dialog[open] [data-do="desk-seat"]').click(); })()`);
  const asked = await until(g, `/Asked gails-mac for a new desk for solo/.test(document.querySelector('dialog[open] .dlg-note')?.textContent ?? '')`, 'the dialog waits for her host', 8000).then(() => true, () => false);
  ok(asked, 'New desk here is taken by the board, and the dialog waits for her host', await g.evalJs(`document.querySelector('dialog[open]')?.textContent.replace(/\\s+/g, ' ').slice(0, 200) ?? 'no dialog'`));
  await fetch(`${gh}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ host_id: 'op_guest~mac', events: [{ type: 'error', channel: 'beta', agent: 'solo', code: 'seat_refused', message: 'refused: /g/solo does not exist', taking: { channel: 'beta', agent: 'solo' } }] }) });
  const t0 = Date.now();
  const said = await until(g, `/refused: \\/g\\/solo does not exist/.test(document.querySelector('dialog[open] .dlg-err:not([hidden])')?.textContent ?? '')`, 'the refusal in the dialog', 10000).then(() => true, () => false);
  ok(said, 'her host refusing it is said in the dialog in its words, at once and not after 90 s', `${Date.now() - t0} ms; ${await g.evalJs(`document.querySelector('dialog[open]')?.textContent.replace(/\\s+/g, ' ').slice(0, 240) ?? 'no dialog'`)}`);
  await g.shot(`${shots}/guest-seat-refused.png`, 'dialog[open]');
}
await g.key('Escape');

console.log('\na guest\'s card grows and shrinks, and the page follows with no reload (#69)');
if (process.env.CARD_FILE) {
  const { writeFileSync } = await import('node:fs');
  const annex = (await (await fetch(`${direct}/api/admin/building/create`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Annex' }) })).json()).id;
  await fetch(`${direct}/api/admin/floor/building`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel: 'alpha', building: annex }) });
  await g.goto(`${guestBase}/?floor=beta`);
  await until(g, `!!document.querySelector('svg.room[data-channel="beta"]')`, 'the guest\'s floor is drawn');
  ok(await g.evalJs(`!document.querySelector('#hdr-group [data-hpop="buildings"]')`), 'the fixture: one building on the card, no building button');
  await g.evalJs(`window.__noReload = 1`);
  writeFileSync(process.env.CARD_FILE, `${shared},${annex}`);
  await until(g, `!!document.querySelector('#hdr-group [data-hpop="buildings"]')`, 'a second building on the card: the header grows its building button', 15000);
  ok(await g.evalJs(`window.__noReload === 1`), 'a building added to the card shows on the guest\'s page within a poll, with no reload');
  await g.press('#hdr-group [data-hpop="buildings"]');
  await until(g, `!document.getElementById('hdr-pop').hidden`, 'the building popout opens');
  const names = await g.evalJs(`document.getElementById('hdr-pop').textContent`);
  ok(/Annex/.test(names) && /Shared/.test(names), 'and lists both buildings', names.replace(/\s+/g, ' ').slice(0, 120));
  await g.key('Escape');
  // The activity log with both buildings on the card, then the floor, then the
  // card cut: the log of the floor it lost must not be standing on the way back.
  {
    const h = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-orchestratinator-key': 'k', 'x-channel': 'alpha', 'x-agent': 'ada' };
    const rpc = (id, method, params, sid) => fetch(`${direct}/mcp`, { method: 'POST', headers: { ...h, ...(sid ? { 'mcp-session-id': sid } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) });
    const init = await rpc(1, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'c', version: '1' } });
    await init.text();
    await (await rpc(2, 'tools/call', { name: 'send_message', arguments: { body: 'only for the annex' } }, init.headers.get('mcp-session-id'))).text();
  }
  await g.click('#view-switch .chip[data-view="board"]');
  await until(g, `/only for the annex/.test(document.getElementById('log-body').textContent)`, 'the fixture: the log has the second building\'s message');
  await g.click('#view-switch .chip[data-view="floor"]');
  writeFileSync(process.env.CARD_FILE, `${shared}`);
  await until(g, `!document.querySelector('#hdr-group [data-hpop="buildings"]')`, 'the building taken off: the button goes', 15000);
  ok(await g.evalJs(`window.__noReload === 1 && !document.querySelector('svg.room[data-channel="alpha"]')`), 'a building taken off the card leaves the page with no reload, and alpha is not drawn');
  ok(await g.evalJs(`!/only for the annex/.test(document.documentElement.innerHTML)`), 'and its messages are nowhere in the page, the hidden activity log included (QA, 0.19.2)');
  const seen = await g.evalJs(`(async () => { const f = window.fetch; window.fetch = async (u, o) => { if (/api\\/activity\\?limit=200/.test(String(u))) await new Promise((r) => setTimeout(r, 1200)); return f(u, o); }; let was = 0; document.querySelector('#view-switch .chip[data-view="board"]').click(); const t = Date.now(); while (Date.now() - t < 3500) { if (/only for the annex/.test(document.getElementById('log-body').textContent)) was += 1; await new Promise((r) => requestAnimationFrame(r)); } window.fetch = f; return JSON.stringify([was, document.querySelectorAll('#log-body tr').length > 0]); })()`).then(JSON.parse);
  ok(seen[0] === 0 && seen[1], 'switched back to the rows view: never drawn, and its own building\'s log is', JSON.stringify(seen));
} else ok(false, 'CARD_FILE is not set: run this through run-check-guest.sh');

console.log(fails ? `\nFAIL · ${fails} of ${total} red` : `\nPASS · ${total} of ${total}`);
process.exit(fails ? 1 : 0);
