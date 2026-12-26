#!/usr/bin/env node
/**
 * New team (Team templates, 0.17.11): the wizard a person reads, on a
 * throwaway board with no floors and a stand-in host that says it can make
 * teams (registered by this check every two seconds; it takes no work, so
 * the agents never come up, and what is checked is the page and what the
 * board was asked).
 *
 *   run-check-team.sh <dir>       # the whole fixture; see there
 *
 * First run: a board with no floors opens the wizard by itself, in its
 * first-run words. A template fills Step 2 from the board's list (nothing
 * here names a template: the first one served is used). A role twice stops
 * Start, said on the row. Change shows the folders, Done comes back, Esc
 * goes back a step. Empty team makes a floor with its name alone, and the
 * page lands on it, titled as typed. New team in the head opens it again,
 * and Start sends the team to the host and lands on its floor.
 */
import { open } from './drive.mjs';
import { boardProtocol } from './board-protocol.mjs';

const base = process.argv[2] ?? 'http://localhost:8949';
const shots = process.argv[3] ?? '/tmp';
const KEY = process.env.KEY ?? 'k';
const HOME = '/Users/gail';

let fails = 0;
let total = 0;
const ok = (cond, msg, extra = '') => { total++; console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`); if (!cond) fails++; };
const stopped = (e) => { total++; fails++; console.log(`  ✗ the check stopped on: ${String(e?.message ?? e).split('\n')[0]}`); console.log(`\nFAIL · ${fails} of ${total} red`); process.exit(1); };
process.on('uncaughtException', stopped);
process.on('unhandledRejection', stopped);

const H = { 'content-type': 'application/json', 'x-orchestratinator-key': KEY };
const protocol = await boardProtocol(base);
const register = () => fetch(`${base}/api/host/register`, { method: 'POST', headers: H, body: JSON.stringify({
  host_id: 'h1', name: 'Studio Mac', protocol, desks: [], roots: [HOME], folders: [], dialog: true, teams: true, home: HOME, sep: '/',
}) }).then((r) => r.json()).catch(() => null);
// No computer is registered until the wizard is on Step 2: a first run opens
// the wizard as the board comes up, before the app's own host has connected
// (costmo, 2026-12-07, stuck at Step 2 on a fresh scratch app).
let beat = null;
const templates = (await (await fetch(`${base}/api/floor/team/templates`)).json()).templates;
const t0 = templates[0];
const startRoles = t0.roles.filter((r) => r.start);
const idOf = (s) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').toLowerCase().replace(/[\s_]+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-').replace(/^-+|-+$/g, '');

const read = (page) => page.evalJs(`JSON.stringify({
  open: !!document.querySelector('dialog[open] .tw-steps'),
  head: document.querySelector('#dlg h3')?.textContent ?? null,
  cards: document.querySelectorAll('#dlg .tw-card').length,
  skip: document.querySelector('#dlg [data-tw="cancel"]')?.textContent ?? null,
  title: document.querySelector('#tw-title')?.value ?? null,
  names: [...document.querySelectorAll('#dlg .tw-row .tw-name')].map((i) => i.value),
  roles: [...document.querySelectorAll('#dlg .tw-row .tw-role')].map((i) => i.value),
  autos: document.querySelectorAll('#dlg .tw-autotag').length,
  why: [...document.querySelectorAll('#dlg .tw-why')].map((x) => x.textContent),
  start: document.querySelector('#dlg [data-tw="start"]')?.textContent ?? null,
  startOff: document.querySelector('#dlg [data-tw="start"]')?.disabled ?? null,
  fline: document.querySelector('#dlg .tw-fp')?.textContent ?? null,
  chips: [...document.querySelectorAll('#dlg .tw-chip')].map((c) => c.textContent),
  frows: document.querySelectorAll('#dlg .tw-frow').length,
  base: document.querySelector('#tw-base')?.value ?? null,
  floor: new URLSearchParams(location.search).get('floor'),
  label: [...document.querySelectorAll('svg.room .roomName')].map((t) => t.textContent),
  doc: document.title,
})`).then(JSON.parse);
const typeInto = async (page, sel, text) => {
  await page.evalJs(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); i.focus(); i.select(); return 1; })()`);
  await page.type(text);
};

console.log('\nA board with no floors');
const page = await open({ base, view: 'floor', floor: '', ready: `document.readyState === 'complete'` });
await page.waitFor(`!!document.querySelector('dialog[open] .tw-card')`, { timeout: 15000 })
  .catch(() => { throw new Error('the wizard did not open by itself on a board with no floors'); });
await page.waitFor(`document.querySelectorAll('#dlg .tw-card').length === ${templates.length + 2}`, { timeout: 8000 }).catch(() => {});
let f = await read(page);
ok(f.head === 'Build your team' && f.skip === 'Skip for now', 'it opens by itself, in its first-run words', JSON.stringify([f.head, f.skip]));
ok(f.cards === templates.length + 2, 'a card for each template the board serves, then Build your own and Empty team', `${f.cards} cards for ${templates.length} templates`);
await page.shot(`${shots}/team-start.png`, '#dlg', { scale: 1 });

// Skip for now leaves a new person on an empty board, which offers the two
// ways in (0.17.11 walk, F3: it used to explain hook events). Its Start a
// team is the wizard again, which the rows below go on in.
await page.click('#dlg [data-tw="cancel"]');
await page.waitFor(`!document.querySelector('dialog[open]') && !!document.querySelector('#floor-rooms .q-empty .q-go')`, { timeout: 5000 }).catch(() => {});
const bare = await page.evalJs(`JSON.stringify({ text: document.querySelector('#floor-rooms .q-empty')?.textContent ?? null, acts: [...document.querySelectorAll('#floor-rooms .q-empty .q-go')].map((b) => b.dataset.act) })`).then(JSON.parse);
ok(bare.text === 'No agents yet. Start a team, or take a desk to add one.' && JSON.stringify(bare.acts) === '["new-team","take-desk"]', 'Skip for now leaves an empty board that offers Start a team and Take a desk', JSON.stringify(bare));
await page.shot(`${shots}/team-empty-board.png`, null, { scale: 1 });
await page.click('#floor-rooms .q-empty .q-go[data-act="new-team"]');
await page.waitFor(`document.querySelectorAll('#dlg .tw-card').length === ${templates.length + 2}`, { timeout: 8000 })
  .catch(() => { throw new Error('the empty board\'s Start a team did not open the wizard'); });

console.log('\nA template');
await page.click(`#dlg .tw-card[data-id="${t0.id}"]`);
await page.waitFor(`!!document.querySelector('#tw-title')`);
f = await read(page);
const note0 = await page.evalJs(`document.querySelector('#dlg[open] .tw-note')?.textContent ?? null`);
ok(f.start === 'Getting ready…' && f.startOff === true && note0 === null, 'before this computer has connected: Start reads Getting ready…, and nothing amber', JSON.stringify([f.start, f.startOff, note0]));
await page.shot(`${shots}/team-getting-ready.png`, '#dlg', { scale: 1 });
// Past the 30 s grace: one amber line that says how to install a host, and
// Start waits for a computer. The wizard keeps reading, so a host that
// registers after this still turns Start on (the rows after this one).
await page.waitFor(`(document.querySelector('#dlg [data-tw="start"]')?.textContent ?? '') === 'Waiting for a computer…'`, { timeout: 40000 }).catch(() => {});
f = await read(page);
const late = await page.evalJs(`JSON.stringify({ note: document.querySelector('#dlg[open] .tw-note')?.textContent ?? null, href: document.querySelector('#dlg[open] .tw-note a')?.getAttribute('href') ?? null })`).then(JSON.parse);
ok(f.start === 'Waiting for a computer…' && f.startOff === true && late.note?.startsWith('No computer is running agents for this board yet.') && /run-from-source\.md#install$/.test(late.href ?? ''),
  'after 30 s with no computer: one line, with how to install the host, and Start waiting for a computer', JSON.stringify([f.start, late]));
await page.shot(`${shots}/team-no-computer.png`, '#dlg', { scale: 1 });
await register();
beat = setInterval(register, 2000);
await page.waitFor(`!document.querySelector('#dlg [data-tw="start"]').disabled`, { timeout: 8000 }).catch(() => {});
f = await read(page);
const noteLate = await page.evalJs(`document.querySelector('#dlg[open] .tw-note')?.textContent ?? null`);
ok(f.startOff === false && f.start === `Start ${startRoles.length} agent${startRoles.length === 1 ? '' : 's'}` && noteLate === null, 'a host that registers after that carries on by itself: Start turns on, and the line goes', JSON.stringify([f.start, f.startOff, noteLate]));
ok(f.title === t0.name, 'the team is named for the template', f.title);
ok(JSON.stringify(f.names) === JSON.stringify(startRoles.map((r) => r.name)), 'a row for each of its starting roles, in order', JSON.stringify(f.names));
ok(JSON.stringify(f.roles) === JSON.stringify(startRoles.map((r) => idOf(r.name))) && f.autos === startRoles.length, 'each role follows its name, marked auto', JSON.stringify(f.roles));
ok(f.start === `Start ${startRoles.length} agent${startRoles.length === 1 ? '' : 's'}` && f.startOff === false, 'Start counts the agents', JSON.stringify([f.start, f.startOff]));
ok(f.fline === `~/Documents/orchestratinator/${idOf(t0.name)}/`, 'the folders are one line: the team folder under ~/Documents/orchestratinator', f.fline);
ok(f.chips.length === t0.roles.length - startRoles.length, 'the rest of its roles are suggested', JSON.stringify(f.chips));
await page.shot(`${shots}/team-step2.png`, '#dlg', { scale: 1 });

await typeInto(page, '#dlg .tw-row:nth-of-type(3) .tw-name', startRoles[0].name.toUpperCase());
await page.waitFor(`document.querySelectorAll('#dlg .tw-why').length > 0`, { timeout: 3000 }).catch(() => {});
f = await read(page);
ok(f.why.includes('Already on this team') && f.startOff === true, 'a role on the team twice is said on the row, and Start waits', JSON.stringify([f.why, f.startOff]));
await typeInto(page, '#dlg .tw-row:nth-of-type(3) .tw-name', 'Public Relations');
await page.waitFor(`!document.querySelector('#dlg [data-tw="start"]').disabled`, { timeout: 3000 }).catch(() => {});
f = await read(page);
ok(f.roles[1] === 'public-relations' && f.why.length === 0 && f.startOff === false, 'a name with spaces becomes its id, never refused', JSON.stringify([f.roles[1], f.why]));

await page.click('#dlg [data-tw="folders"]');
await page.waitFor(`!!document.querySelector('#tw-base')`);
f = await read(page);
ok(f.frows === startRoles.length && f.base === `~/Documents/orchestratinator/${idOf(t0.name)}/`, 'Change shows the team folder and a new folder for each agent', JSON.stringify([f.frows, f.base]));
const choose = await page.evalJs(`document.querySelector('#dlg .tw-tfold [data-tw="choose"]')?.textContent ?? null`);
ok(choose === 'Choose…', 'beside the team folder, Choose… (the host\'s own folder dialog, as Take a desk opens it)', String(choose));
await page.shot(`${shots}/team-folders.png`, '#dlg', { scale: 1 });
await page.click('#dlg [data-tw="done"]');
await page.waitFor(`!!document.querySelector('#tw-title')`);
f = await read(page);
ok(f.names[1] === 'Public Relations' && f.title === t0.name, 'Done comes back to the team as it was', JSON.stringify(f.names));

await page.key('Escape');
await page.waitFor(`!!document.querySelector('dialog[open] .tw-card')`, { timeout: 3000 }).catch(() => {});
f = await read(page);
ok(f.open && f.cards > 0, 'Esc goes back a step, and does not close the wizard', JSON.stringify([f.open, f.cards]));

console.log('\nEmpty team');
await page.click('#dlg .tw-card[data-tw="empty"]');
await page.waitFor(`!!document.querySelector('#dlg [data-tw="create"]')`);
await typeInto(page, '#tw-title', 'My New Project');
await page.waitFor(`!document.querySelector('#dlg [data-tw="create"]').disabled`, { timeout: 3000 });
await page.click('#dlg [data-tw="create"]');
await page.waitFor(`!document.querySelector('dialog[open]') && new URLSearchParams(location.search).get('floor') === 'my-new-project'`, { timeout: 10000 })
  .catch(async () => { const x = await read(page); throw new Error(`the page did not land on my-new-project: ${JSON.stringify([x.open, x.floor])}`); });
await page.waitFor(`[...document.querySelectorAll('svg.room .roomName')].some((t) => t.textContent === 'My New Project')`, { timeout: 8000 }).catch(() => {});
f = await read(page);
ok(f.floor === 'my-new-project', 'Create makes the floor, and the page lands on it', f.floor);
ok(f.label.includes('My New Project') && f.doc.startsWith('My New Project · '), 'the floor is drawn by the name as typed, the window title too', JSON.stringify([f.label, f.doc]));
const line = await page.evalJs(`document.querySelector('svg.room .roomEmpty')?.textContent ?? null`);
ok(line === 'No agents yet. Take a desk to add one.', 'an empty floor says so, in one line', String(line));
await page.shot(`${shots}/team-empty-floor.png`, null, { scale: 1 });
await page.click('svg.room .roomEmptyGo');
await page.waitFor(`!!document.querySelector('dialog[open] #desk-channel')`, { timeout: 8000 })
  .catch(() => { throw new Error('the empty floor\'s link did not open Take a desk'); });
const chosen = await page.evalJs(`document.querySelector('#desk-channel')?.value ?? null`);
ok(chosen === 'my-new-project', 'its link opens Take a desk with this floor chosen', String(chosen));
const shownAs = await page.evalJs(`document.querySelector('#desk-channel option[value="my-new-project"]')?.textContent ?? null`);
ok(shownAs === 'My New Project', 'the Floor list names the floor by its title, not its id (walk F2)', String(shownAs));
await page.key('Escape');
await page.waitFor(`!document.querySelector('dialog[open]')`, { timeout: 3000 });

// New team is a circle-plus at the end of the floor list (costmo,
// 2026-12-07; site-designer's spec, 8988), drawn from one floor, because
// that is a new person's board right after the wizard.
console.log('\nNew team, the + at the end of the floors');
const pickOf = (pg) => pg.evalJs(`JSON.stringify({ head: !!document.querySelector('#new-team'), items: [...document.querySelectorAll('#floor-pick > *')].map((e) => e.matches('.fplus') ? '+' : (e.querySelector('a.chip') ?? e).dataset.floor + (e.matches('.on') || e.querySelector('a.chip.on') ? '*' : '')), plus: (() => { const b = document.querySelector('#floor-pick .fplus'); return b && [b.title, b.getAttribute('aria-label'), b.dataset.act]; })() })`).then(JSON.parse);
const pick1 = await pickOf(page);
ok(!pick1.head && JSON.stringify(pick1.items) === '["my-new-project*","+"]' && JSON.stringify(pick1.plus) === '["New team","New team","new-team"]',
  'one floor: its chip, lit, then the +, with no "all floors" and no New team in the head', JSON.stringify(pick1));
await page.hover('#floor-pick .fplus');
await page.shot(`${shots}/plus-1-floor-hover.png`, '#floor-pick', { scale: 2 });
const tint = await page.evalJs(`getComputedStyle(document.querySelector('#floor-pick .fplus circle')).fill`);
ok(tint !== 'rgba(0, 0, 0, 0)' && tint !== 'transparent' && tint !== 'none', 'hover tints the circle', tint);
await page.click('#floor-pick .fplus');
await page.waitFor(`!!document.querySelector('dialog[open] .tw-card')`, { timeout: 5000 });
f = await read(page);
ok(f.head === 'New team' && f.skip === 'Cancel', 'the + opens it, with its everyday words', JSON.stringify([f.head, f.skip]));
// The cards are drawn when the board's list arrives, a moment after the
// dialog opens; a dialog closed just before (Take a desk, above) must not
// stop that draw.
await page.waitFor(`document.querySelectorAll('#dlg .tw-card').length === ${templates.length + 2}`, { timeout: 8000 })
  .catch(async () => { throw new Error(`the templates were never drawn: ${(await page.evalJs(`document.querySelector('#dlg')?.innerText ?? ''`)).replace(/\s+/g, ' ').slice(0, 200)}`); });
await page.click(`#dlg .tw-card[data-id="${t0.id}"]`);
await page.waitFor(`!!document.querySelector('#dlg [data-tw="start"]') && !document.querySelector('#dlg [data-tw="start"]').disabled`, { timeout: 5000 });
await page.click('#dlg [data-tw="start"]');
const slug = idOf(t0.name);
// This check is the host: it reads the team work and answers it. First as a
// Mac whose person pressed Don't Allow for Documents (0.17.11 walk, F4): the
// team folder cannot be made, and every agent is refused in the host's words.
const hostEvents = (events) => fetch(`${base}/api/host/events`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ host_id: 'h1', events }) });
const teamWork = async () => {
  for (let i = 0; i < 40; i++) {
    const w = await (await fetch(`${base}/api/host/work?host_id=h1&wait=0`, { headers: H })).json().catch(() => ({}));
    const t = (w.items ?? w.work ?? []).find((x) => x.kind === 'team');
    if (t) return t;
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
};
let team = await teamWork();
const fl = await (await fetch(`${base}/api/floor`)).json();
const ch = fl.channels.find((c) => c.channel === slug);
ok(ch?.title === t0.name, 'Start makes the team\'s floor, titled', JSON.stringify(ch?.title));
ok(!!team && team.payload?.agents?.length === startRoles.length && !team.payload?.base, 'and asks the host to make the team: an agent a starting role, in the default folder', JSON.stringify(team?.payload ? { agents: team.payload.agents.map((a) => a.agent), base: team.payload.base ?? null } : team).slice(0, 300));
const denied = `/Users/gail/Documents/orchestratinator/${slug}`;
// The host answers once the page has drawn the new floor, as a real one's
// refusal comes after a poll or two: that drawing is what must not outlive it.
await page.waitFor(`[...document.querySelectorAll('.fchip .chip')].some((a) => a.textContent === ${JSON.stringify(t0.name)})`, { timeout: 8000 }).catch(() => {});
await hostEvents((team?.payload?.agents ?? []).map((a) => ({ type: 'error', channel: slug, agent: a.agent, code: 'team_failed', message: `not started: the team folder ${denied} could not be made (EACCES)`, taking: { channel: slug, agent: a.agent } })));
await page.waitFor(`!!document.querySelector('#dlg[open] .tw-note') && !document.querySelector('#dlg [data-tw="start"]').disabled`, { timeout: 8000 }).catch(() => {});
const note = await page.evalJs(`document.querySelector('#dlg[open] .tw-note')?.textContent ?? null`);
ok(note === "Your team couldn't start because Orchestratinator isn't allowed to use your Documents folder. Allow it in System Settings ▸ Privacy & Security ▸ Files and Folders, then press Start again. Or choose another team folder with Change.",
  'a team folder refused: the wizard stays open and says why, and where to allow Documents', String(note));
const chipsThen = await page.evalJs(`JSON.stringify([...document.querySelectorAll('.fchip .chip')].map((a) => a.textContent))`).then(JSON.parse);
ok(!chipsThen.includes(t0.name), 'and the floor is gone from the page by the time the words are (walk: it stood drawn behind them)', JSON.stringify(chipsThen));
await page.shot(`${shots}/team-denied.png`, '#dlg', { scale: 1 });
const gone = !(await (await fetch(`${base}/api/floor`)).json()).channels.some((c) => c.channel === slug);
ok(gone, 'and the floor it made is taken back, so nothing empty is left behind', slug);
// Start again, and this time the host seats every agent: the page lands on
// the floor under the same name.
// Each row's face, as the wizard draws it: read here, held against the desks below.
const wizardFaces = await page.evalJs(`JSON.stringify([...document.querySelectorAll('#dlg .tw-row')].map((r) => {
  const p = [...r.querySelectorAll('.tw-fc path')], body = p.findIndex((x) => x.getAttribute('d').startsWith('M -20 44'));
  const hair = p.filter((_, i) => i !== body);
  return { hair: hair.map((x) => x.getAttribute('d')), color: hair[0]?.getAttribute('fill') ?? null, skin: r.querySelector('.tw-fc circle').getAttribute('fill') };
}))`).then(JSON.parse);
await page.click('#dlg [data-tw="start"]');
team = await teamWork();
ok(team?.channel === slug || team?.payload?.channel === slug, 'Start again makes the team under the same name', JSON.stringify(team?.payload?.channel ?? null));
await hostEvents((team?.payload?.agents ?? []).map((a) => ({ type: 'bound', channel: slug, agent: a.agent, cwd: `/Users/gail/scratch/${slug}/${a.agent}` })));
await page.waitFor(`!document.querySelector('dialog[open]') && new URLSearchParams(location.search).get('floor') === ${JSON.stringify(slug)}`, { timeout: 10000 })
  .catch(async () => { const x = await read(page); throw new Error(`Start did not land on ${slug}: ${JSON.stringify([x.open, x.floor, await page.evalJs(`document.querySelector('#dlg .tw-note')?.textContent ?? ''`)])}`); });
ok(true, 'every agent seated: the wizard closes and the page lands on the team');
// 0.20.0 (costmo, 2026-12-26): the desks wear the faces the wizard drew.
// Every wizard team was drawn with no hair: its m and f were no avatar the
// floor knows. Read inside the wait: a poll redraws the room, and a read
// after the wait can land where no desk stands.
{
  const people = (team?.payload?.agents ?? []).map((a) => `.desk[data-channel="${slug}"][data-agent="${a.agent}"] .person`);
  await page.waitFor(`(() => {
    const got = ${JSON.stringify(people)}.map((q) => document.querySelector(q));
    if (!got.length || got.some((g) => !g)) return false;
    window.__faces = got.map((g) => ({ hair: [...g.querySelectorAll('.hair')].map((x) => x.getAttribute('d')), color: g.style.getPropertyValue('--hair'), skin: g.style.getPropertyValue('--skin') }));
    return true;
  })()`, { timeout: 15000 }).catch(() => {});
  const desks = JSON.parse(await page.evalJs(`JSON.stringify(window.__faces ?? null)`));
  ok(wizardFaces.length === startRoles.length && wizardFaces.every((w) => w.hair.length > 0), 'the fixture: every row of the wizard has a face with hair', JSON.stringify(wizardFaces).slice(0, 200));
  ok(JSON.stringify(desks) === JSON.stringify(wizardFaces), 'and each desk wears the face its row had: the same hair, in the same colour, and the same skin', JSON.stringify([desks, wizardFaces]).slice(0, 600));
  await page.shot(`${shots}/team-faces.png`, null, { scale: 1 }).catch(() => {});
}
// 0.17.13 (QA's #82 Low): the wizard closed while its team is starting, and
// then every agent refused. The floor it made is taken back all the same;
// the closed path used to return before the unmake.
{
  const t1 = templates.find((t) => idOf(t.name) !== slug) ?? templates[1];
  const slug1 = idOf(t1.name);
  await page.evalJs(`window.orchNewTeam()`);
  await page.waitFor(`document.querySelectorAll('#dlg .tw-card').length === ${templates.length + 2}`, { timeout: 8000 });
  await page.click(`#dlg .tw-card[data-id="${t1.id}"]`);
  await page.waitFor(`!!document.querySelector('#dlg [data-tw="start"]') && !document.querySelector('#dlg [data-tw="start"]').disabled`, { timeout: 5000 });
  await page.click('#dlg [data-tw="start"]');
  const team1 = await teamWork();
  const made1 = (await (await fetch(`${base}/api/floor`)).json()).channels.some((c) => c.channel === slug1);
  await page.key('Escape');
  await page.waitFor(`!document.querySelector('dialog[open]')`, { timeout: 3000 }).catch(() => {});
  const closed1 = await page.evalJs(`!document.querySelector('dialog[open]')`);
  await hostEvents((team1?.payload?.agents ?? []).map((a) => ({ type: 'error', channel: slug1, agent: a.agent, code: 'team_failed', message: 'not started: the team folder could not be made (EACCES)', taking: { channel: slug1, agent: a.agent } })));
  let gone1 = false;
  for (let i = 0; i < 40 && !gone1; i++) {
    gone1 = !(await (await fetch(`${base}/api/floor`)).json()).channels.some((c) => c.channel === slug1);
    if (!gone1) await new Promise((r) => setTimeout(r, 250));
  }
  ok(made1 && closed1, 'the fixture: a second team was made and its wizard closed while it started', JSON.stringify([slug1, made1, closed1]));
  ok(gone1, 'closed mid-start and every agent refused: the floor it made is taken back, so nothing empty is left behind', slug1);
}
// 0.17.15 (QA's #84 F6): the Folders line's floor ids were read once, as the
// wizard opened. A floor of the team's id made after that (here an Empty
// team from another client) moved the team to -2 while the line still named
// the plain id. Start reads them again, so the line the wizard stands on
// after a refusal names the folder this team was given.
{
  const t2 = templates.find((t) => idOf(t.name) !== slug) ?? templates[1];
  const slug2 = idOf(t2.name);
  await page.evalJs(`window.orchNewTeam()`);
  await page.waitFor(`document.querySelectorAll('#dlg .tw-card').length === ${templates.length + 2}`, { timeout: 8000 });
  await page.click(`#dlg .tw-card[data-id="${t2.id}"]`);
  await page.waitFor(`!!document.querySelector('#dlg [data-tw="start"]') && !document.querySelector('#dlg [data-tw="start"]').disabled`, { timeout: 5000 });
  const before = (await read(page)).fline;
  const other = await (await fetch(`${base}/api/floor/team`, { method: 'POST', headers: H, body: JSON.stringify({ title: t2.name }) })).json();
  ok(before === `~/Documents/orchestratinator/${slug2}/` && other?.channel === slug2, 'the fixture: the line names the plain id, and then another client makes a floor of that id', JSON.stringify([before, other?.channel]));
  await page.click('#dlg [data-tw="start"]');
  const team2 = await teamWork();
  const got2 = team2?.payload?.channel ?? team2?.channel;
  await hostEvents((team2?.payload?.agents ?? []).map((a) => ({ type: 'error', channel: got2, agent: a.agent, code: 'team_failed', message: 'not started: the team folder could not be made (EACCES)', taking: { channel: got2, agent: a.agent } })));
  await page.waitFor(`!!document.querySelector('#dlg[open] .tw-note') && !document.querySelector('#dlg [data-tw="start"]').disabled`, { timeout: 8000 }).catch(() => {});
  const after = (await read(page)).fline;
  ok(got2 === `${slug2}-2`, 'the fixture: the team was made under -2', String(got2));
  ok(after === `~/Documents/orchestratinator/${slug2}-2/`, 'Start reads the floor ids again: the line the wizard stands on names the -2 folder the team was given', String(after));
  await page.key('Escape');
  await page.key('Escape');
  await page.waitFor(`!document.querySelector('dialog[open]')`, { timeout: 3000 }).catch(() => {});
}
await page.close();

// The same screens in the light theme, for the design owner's review.
console.log('\nLight theme');
const lp = await open({ base, view: 'floor', floor: 'my-new-project' });
await lp.scheme('light');
await lp.shot(`${shots}/light-empty-floor.png`, null, { scale: 1 });
// The floors this check made by now, each with the + after the last.
const pickN = await pickOf(lp);
ok(pickN.items.length >= 4 && pickN.items[0] === '' && pickN.items.includes('my-new-project*') && pickN.items.at(-1) === '+', 'several floors: all floors first, the + last', JSON.stringify(pickN));
await lp.shot(`${shots}/light-plus-floors.png`, '#floor-pick', { scale: 2 });
await lp.hover('#floor-pick .fplus');
await lp.shot(`${shots}/light-plus-floors-hover.png`, '#floor-pick', { scale: 2 });
await lp.click('#floor-pick .fplus');
await lp.waitFor(`document.querySelectorAll('#dlg .tw-card').length === ${templates.length + 2}`, { timeout: 8000 });
await lp.shot(`${shots}/light-team-start.png`, '#dlg', { scale: 1 });
await lp.click(`#dlg .tw-card[data-id="${t0.id}"]`);
await lp.waitFor(`!!document.querySelector('#tw-title')`);
await lp.shot(`${shots}/light-team-step2.png`, '#dlg', { scale: 1 });
// Start off says why, where the fix is (site-designer's audit).
await lp.evalJs(`(() => { const i = document.querySelector('#tw-title'); i.focus(); i.select(); return 1; })()`);
await lp.type('!!!');
await lp.waitFor(`(document.querySelector('[data-why="title"]')?.textContent ?? '') !== ''`, { timeout: 3000 }).catch(() => {});
const tWhy = await lp.evalJs(`document.querySelector('[data-why="title"]')?.textContent ?? null`);
ok(tWhy === 'Use at least one letter or digit.', 'a team name with no letter or digit says so under it', String(tWhy));
// Letters in any script are letters (QA's #82 review, 0.17.11): a CJK team
// and a Greek agent go through, and only a name with none at all is cautioned.
await typeInto(lp, '#tw-title', '日本語チーム');
await lp.waitFor(`(document.querySelector('[data-why="title"]')?.textContent ?? 'x') === ''`, { timeout: 3000 }).catch(() => {});
const cjkWhy = await lp.evalJs(`document.querySelector('[data-why="title"]')?.textContent ?? null`);
ok(cjkWhy === '', 'a team named 日本語チーム has letters: no caution', String(cjkWhy));
// A second team of a title already on the board shows the folder the host
// will make for it, named by its floor id (0.17.13, desktop-dev's first-
// session walk: it read .../garden/ and landed in .../garden-2/).
await typeInto(lp, '#tw-title', 'My New Project');
await lp.waitFor(`/my-new-project-2\\/$/.test(document.querySelector('#dlg .tw-fp')?.textContent ?? '')`, { timeout: 3000 }).catch(() => {});
const again = await lp.evalJs(`document.querySelector('#dlg .tw-fp')?.textContent ?? null`);
ok(again === '~/Documents/orchestratinator/my-new-project-2/', 'a title already on the board: the Folders line names the -2 folder the host will make', String(again));
await typeInto(lp, '#tw-title', '日本語チーム');
const rowWhy = async (name) => {
  await typeInto(lp, '#dlg .tw-name', name);
  await lp.evalJs(`document.querySelector('#dlg .tw-name').blur()`);
  await new Promise((r) => setTimeout(r, 300));
  return lp.evalJs(`document.querySelector('#dlg .tw-row .tw-why')?.textContent ?? ''`);
};
const greek = await rowWhy('Δέλτα');
ok(greek === '', 'an agent named Δέλτα: no caution on its row', JSON.stringify(greek));
const rocket = await rowWhy('🚀🚀');
ok(rocket === 'Needs a letter or a digit', 'an agent named 🚀🚀, with no letter in any script: cautioned', JSON.stringify(rocket));
await typeInto(lp, '#tw-title', '🚀🚀');
await lp.waitFor(`(document.querySelector('[data-why="title"]')?.textContent ?? '') !== ''`, { timeout: 3000 }).catch(() => {});
ok(await lp.evalJs(`document.querySelector('[data-why="title"]')?.textContent ?? null`) === 'Use at least one letter or digit.', 'a team named 🚀🚀: cautioned');
const made = await lp.evalJs(`fetch('./api/floor/team', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Команда' }) }).then((r) => r.json()).then((j) => JSON.stringify([j.channel, j.title]))`).then(JSON.parse);
ok(made[0] && /^team(-\d+)?$/.test(made[0]) && made[1] === 'Команда', 'the board makes a team named Команда, on a floor of its own, titled as typed', JSON.stringify(made));
for (let i = 0; i < 12; i++) {
  if (!(await lp.evalJs(`!!document.querySelector('#dlg [data-tw="remove"]')`))) break;
  await lp.click('#dlg [data-tw="remove"]');
}
const rWhy = await lp.evalJs(`document.querySelector('[data-why="rows"]')?.textContent ?? null`);
ok(rWhy === 'Add at least one agent.', 'every agent removed says to add one, beside + Add an agent', String(rWhy));
await lp.shot(`${shots}/light-team-why.png`, '#dlg', { scale: 1 });
await lp.click('#dlg [data-tw="back"]');
await lp.waitFor(`!!document.querySelector('#dlg .tw-card')`, { timeout: 3000 });
await lp.click(`#dlg .tw-card[data-id="${t0.id}"]`);
await lp.waitFor(`!!document.querySelector('#tw-title')`);
await lp.click('#dlg [data-tw="folders"]');
await lp.waitFor(`!!document.querySelector('#tw-base')`);
await lp.shot(`${shots}/light-team-folders.png`, '#dlg', { scale: 1 });
ok(true, 'light-theme shots taken');
await lp.close();

// Inside the desktop app, the app says what its own host is doing
// (window.orchHost), and the wizard says the true thing for each state,
// with the one action that fixes it (desktop-dev 8981, site-designer 8985).
console.log('\nIn the desktop app, with its host not here');
clearInterval(beat);
// The board refuses h1 (another protocol), so no computer can make a team.
await fetch(`${base}/api/host/register`, { method: 'POST', headers: H, body: JSON.stringify({ host_id: 'h1', name: 'Studio Mac', protocol: 999, desks: [], roots: [HOME], folders: [], dialog: true, teams: true, home: HOME, sep: '/' }) }).catch(() => null);
const ap = await open({ base, view: 'floor', floor: 'my-new-project' });
await ap.beforeLoad(`Object.defineProperty(navigator, 'userAgent', { value: navigator.userAgent + ' Electron/45.2.3 OrchestratinatorDesktop/9.8.7', configurable: true })`);
await ap.goto(`${base}/?floor=my-new-project`);
await ap.waitFor(`!!document.querySelector('#floor-pick .fplus')`, { timeout: 8000 });
await ap.shot(`${shots}/dark-plus-floors.png`, '#floor-pick', { scale: 2 });
await ap.click('#floor-pick .fplus');
await ap.waitFor(`document.querySelectorAll('#dlg .tw-card').length === ${templates.length + 2}`, { timeout: 8000 });
await ap.click(`#dlg .tw-card[data-id="${t0.id}"]`);
await ap.waitFor(`!!document.querySelector('#tw-title')`);
const appRead = () => ap.evalJs(`JSON.stringify({ start: document.querySelector('#dlg [data-tw="start"]')?.textContent ?? null, off: !!document.querySelector('#dlg [data-tw="start"]')?.disabled, note: document.querySelector('#dlg[open] .tw-note > span')?.textContent ?? null, act: document.querySelector('#dlg[open] .tw-note [data-tw="hostact"]')?.textContent ?? null, actOff: !!document.querySelector('#dlg[open] .tw-note [data-tw="hostact"]')?.disabled })`).then(JSON.parse);
let a0 = await appRead();
ok(a0.start === 'Getting ready…' && a0.note === null, 'the app says nothing yet: Getting ready…, nothing amber', JSON.stringify(a0));
const setHost = (st) => ap.evalJs(`window.orchHost.set(${JSON.stringify(st)})`);
await setHost({ kind: 'failed', detail: 'trying again in 5 min' });
a0 = await appRead();
ok(a0.note === "Orchestratinator couldn't start running agents on this computer. It tries again every 5 minutes, or you can try now." && a0.act === 'Try again' && a0.start === 'Waiting for a computer…' && a0.off,
  'the host kept failing: said at once, with Try again', JSON.stringify(a0));
await ap.shot(`${shots}/team-app-failed.png`, '#dlg', { scale: 1 });
await ap.click('#dlg [data-tw="hostact"]');
a0 = await appRead();
ok(a0.act === 'Trying…' && a0.actOff, 'Try again reads Trying… until the app says the host\'s state again', JSON.stringify(a0));
await setHost({ kind: 'needs-key' });
a0 = await appRead();
ok(a0.note === "This app is connected to a board on another computer, and needs that board's key to run agents here." && a0.act === 'Add the key…', 'no key for a board elsewhere: Add the key…', JSON.stringify(a0));
await setHost({ kind: 'refused', older: 'board' });
a0 = await appRead();
ok(a0.note === 'The board this app is connected to runs an older version. Whoever runs that board needs to update it.' && a0.act === null, 'the board is older: said, with nothing here to press', JSON.stringify(a0));
await setHost({ kind: 'refused' });
a0 = await appRead();
ok(a0.note === "This app is an older version than its board, so the board can't run agents through it." && a0.act === 'Check for updates', 'this app is older, or the app cannot tell: Check for updates', JSON.stringify(a0));
// Claude Code here not ready (desktop-dev 9059, QA's #19 review at
// host-page.ts:37): the app said `starting` and Start read "Getting
// ready…" for ever. It says setup with its own setup page's words.
await setHost({ kind: 'setup', detail: 'Sign in to Claude to start working with your agents.', action: 'Sign in to Claude' });
a0 = await appRead();
ok(a0.note === 'Sign in to Claude to start working with your agents.' && a0.act === 'Sign in to Claude' && a0.start === 'Waiting for a computer…' && a0.off,
  'Claude Code signed out here: the app\'s own sign-in line and button, said at once', JSON.stringify(a0));
await ap.shot(`${shots}/team-app-setup.png`, '#dlg', { scale: 1 });
await ap.evalJs(`window.__opened = []; window.__open0 = window.open; window.open = (u) => { window.__opened.push(String(u)); return null; }`);
await ap.click('#dlg [data-tw="hostact"]');
const setupOpened = await ap.evalJs(`JSON.stringify(window.__opened)`).then(JSON.parse);
await ap.evalJs(`window.open = window.__open0`);
ok(setupOpened.length === 1 && setupOpened[0] === '?host_setup=1', 'its button hands back to the app\'s setup step', JSON.stringify(setupOpened));
await setHost({ kind: 'setup', detail: 'Setting up Claude Code on this computer. This takes a few minutes…' });
a0 = await appRead();
ok(a0.note === 'Setting up Claude Code on this computer. This takes a few minutes…' && a0.act === null && a0.off, 'installing: the app\'s line, nothing to press', JSON.stringify(a0));
await setHost({ kind: 'restarting' });
a0 = await appRead();
ok(a0.start === 'Getting ready…' && a0.note === null, 'restarting heals by itself: Getting ready…, the line gone', JSON.stringify(a0));
await register();
await setHost(null);
await ap.waitFor(`!document.querySelector('#dlg [data-tw="start"]').disabled`, { timeout: 8000 }).catch(() => {});
a0 = await appRead();
ok(!a0.off && a0.start === `Start ${startRoles.length} agent${startRoles.length === 1 ? '' : 's'}` && a0.note === null, 'and when the host registers, Start turns on by itself', JSON.stringify(a0));
// A host that goes away after Step 2 had one (desktop-dev's walk of patch
// G, 8996): the board lists a dead host live for 90 s, so the app's word on
// its own host outranks the list, and the page keeps reading the list.
await setHost({ kind: 'failed', host_id: 'h1' });
a0 = await appRead();
ok(a0.off && a0.act === 'Try again', 'Start on, then the app says its own host failed: Start goes off at once, with Try again, though the board still lists it', JSON.stringify(a0));
await setHost({ kind: 'failed', host_id: 'another-computer' });
a0 = await appRead();
ok(!a0.off && a0.note === null, 'a failure of some other host leaves this one ready', JSON.stringify(a0));
await setHost(null);
await fetch(`${base}/api/host/register`, { method: 'POST', headers: H, body: JSON.stringify({ host_id: 'h1', name: 'Studio Mac', protocol: 999, desks: [], roots: [HOME], folders: [], dialog: true, teams: true, home: HOME, sep: '/' }) }).catch(() => null);
await ap.waitFor(`document.querySelector('#dlg [data-tw="start"]').disabled`, { timeout: 8000 }).catch(() => {});
a0 = await appRead();
ok(a0.off && a0.start === 'Getting ready…', 'the board stops listing the host after Step 2 had it: the page notices by itself and waits again', JSON.stringify(a0));
await ap.close();

console.log(fails ? `\nFAIL · ${fails} of ${total} red` : `\nPASS · ${total} of ${total}`);
process.exit(fails ? 1 : 0);
