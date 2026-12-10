// busy183.mjs: the busy seed on the README fixture (site-designer's RESHOOT-0.18): a second red badge (the
// Designer's permission), a meeting of Project Manager, Designer and Marketing Site Dev led by the Project
// Manager, held by its room tab, and Autopilot on the QA Engineer. Run after landing-seed, with ORCH_CDP_PORT set.
import { open, attach } from '../drive.mjs';
const BASE = process.env.ORCH_SHOT_BASE ?? 'http://localhost:8916';
const KEY = process.env.ORCH_AUTH_TOKEN ?? 'k';
const TT = 'trailtracker-mobile';
const post = async (path, body) => { const r = await fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY }, body: JSON.stringify(body) }); const t = await r.text(); console.log('POST', path, r.status, t.slice(0, 160)); return JSON.parse(t || '{}'); };
await post('/api/ingest', { channel: TT, agent: 'designer', session_id: 'sess-tt-design', cwd: '/Users/sam/dev/trailtracker/design-system', git_branch: 'main', model: 'claude-opus-5-5', permission_mode: 'default', hook_event_name: 'PermissionRequest', tool_name: 'Write', tool_input: { file_path: 'store/listing/6.7-inch/01-onboarding.png' } });
await post('/api/floor/autopilot', { channel: TT, agent: 'qa-engineer', on: true });
const floor = await open({ base: BASE, view: 'floor', floor: TT });
await floor.resize(1600, 1000, { dpr: 2 });
await floor.waitFor(`document.querySelectorAll('#floor-rooms .desk').length === 6`);
const pause = (ms) => floor.evalJs(`new Promise(r => setTimeout(r, ${ms}))`);
const ROOM = ['project-manager', 'designer', 'marketing-site-dev'];
await floor.click(`svg.room[data-channel="${TT}"] [data-act="select-room"]`);
await floor.waitFor(`!!document.querySelector('svg.room.selecting')`);
for (const a of ROOM) { await floor.click(`svg.room.selecting .desk[data-agent="${a}"] .deskHit`); await pause(200); }
await floor.waitFor(`document.querySelector('svg.room.selecting [data-act="sel-meeting"]')?.getAttribute('aria-disabled') === 'false'`);
await floor.press('svg.room.selecting [data-act="sel-meeting"]');
const room = await attach((u) => /[?&]meeting=/.test(u));
await room.resize(660, 900, { dpr: 2 });
await room.waitFor(`document.querySelectorAll('.m-part').length === 3`, { timeout: 12000 });
const id = Number(new URL(await room.evalJs('location.href')).searchParams.get('meeting'));
await post('/api/floor/meeting/lead', { id, agent: 'project-manager' });
console.log('meeting', id, 'held by its room tab');
const f = await (await fetch(`${BASE}/api/floor`, { headers: { 'x-orchestratinator-key': KEY } })).json();
console.log('needs', (f.needs ?? []).map((n) => `${n.type}:${n.agent}`).join(' '));
process.exit(0);
