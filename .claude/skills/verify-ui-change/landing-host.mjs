#!/usr/bin/env node
/*
 * The README fixture's host taking work: what landing-seed.mjs's host does
 * not do. Run beside it for the captures that need a desk to answer — the
 * meeting room (README meeting-room.png), where every message the room sends
 * is one chat per desk and each desk's delivery is read off its own turns.
 *
 *   node .claude/skills/verify-ui-change/landing-host.mjs &
 *
 * A chat comes back the way host/index.js reports one: the words as the
 * desk's user turn, then the desk's reply. The replies are scripted per
 * agent and per message (REPLIES below), in the fixture's own story — the
 * TrailTracker 2.0 launch — so a capture reads as a team at work and says
 * nothing about any real product. A message the script does not know gets a
 * plain acknowledgement, so a stray send still settles rather than spinning.
 *
 * Without this, a meeting room's message sits at "sending" on every desk:
 * the board queues the chat and nothing takes it.
 */
const BASE = process.env.ORCH_SHOT_BASE ?? 'http://localhost:8906';
const KEY = process.env.ORCH_AUTH_TOKEN ?? 'k';
const HOST = 'h1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The windows landing-seed.mjs registers, by channel/agent: the session id is
// `sess-<window>` there, and a turn must name it to land in the desk's panel.
const WINDOW = {
  'trailtracker-mobile/project-manager': 'tt-pm',
  'trailtracker-mobile/designer': 'tt-design',
  'trailtracker-mobile/app-developer': 'tt-app',
  'trailtracker-mobile/api-developer': 'tt-api',
  'trailtracker-mobile/marketing-site-dev': 'tt-site',
  'trailtracker-mobile/qa-engineer': 'tt-qa',
  'bookinator-wp/wp-developer': 'bk-plugin',
  'bookinator-wp/qa-engineer': 'bk-qa',
  'bookinator-wp/project-manager': 'bk-pm',
};

/* Keyed by a word in the message, then by agent. */
const REPLIES = [
  {
    when: /App Review/i,
    'project-manager': 'Checklist is down to three: the screenshot set (App Developer, capturing now), the security sentence for the launch page (API Developer), and the RC regression (QA). Nothing else blocks Thursday.',
    'api-developer': 'One open item on my side: confirming the Android Keystore path. iOS is confirmed — keychain, AES-256 at rest. The sentence for the launch page is within the hour.',
    'qa-engineer': 'Ready to start the regression the moment the RC is tagged. The full run is about forty minutes; results go to the channel.',
    // reshoot183: the busy meeting's other two.
    'designer': 'Store artwork is exported for all four locales. The iPad landscape frames are the last piece, after App Developer\'s capture.',
    'marketing-site-dev': 'Launch page is drafted and staged. It needs API Developer\'s security sentence, then it is ready to publish Thursday.',
  },
  {
    // reshoot183: meeting B of two-places.
    when: /launch page/i,
    'marketing-site-dev': 'The page is built and waiting on one sentence: the security line from API Developer. Then it ships.',
    'qa-engineer-2': 'I will run the page on the three phone sizes and both themes, and post what I find here.',
  },
  {
    when: /regression/i,
    'qa-engineer': 'On it — watching for the 2.0 RC tag, and I will post the run to the channel as soon as it finishes.',
  },
];
// reshoot183: what a desk says when nudged with nothing new to it (Autopilot), in the fixture's story.
const IDLE = { 'qa-engineer': 'Standing by for the release candidate — the regression run starts on the RC tag.' };
const replyTo = (agent, text) => REPLIES.find((r) => r.when.test(text) && r[agent])?.[agent] ?? IDLE[agent] ?? 'Got it.';

const events = (evs) => fetch(`${BASE}/api/host/events`, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-orchestratinator-key': KEY },
  body: JSON.stringify({ host_id: HOST, events: evs }),
}).then((r) => r.json()).catch((e) => ({ error: String(e) }));
let uuid = 0;
const turn = (channel, agent, role, text) => ({
  type: 'turn', channel, agent, session_id: `sess-${WINDOW[`${channel}/${agent}`]}`,
  role, text, at: new Date().toISOString(), uuid: `lh${process.pid}-${++uuid}`,
});

// reshoot183: the take-a-desk folders, and History's conversations, in the fixture's story.
const H = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const FOLDERS = [
  { path: '/Users/sam/dev/bookinator/bookinator-plugin', name: 'bookinator-plugin', git: true, last_active: H(31), bound: { channel: 'bookinator-wp', agent: 'wp-developer', scope: 'project' } },
  { path: '/Users/sam/dev/bookinator/bookinator-pm', name: 'bookinator-pm', git: true, last_active: H(31.1), bound: { channel: 'bookinator-wp', agent: 'project-manager', scope: 'project' } },
  { path: '/Users/sam/dev/bookinator/bookinator-qa', name: 'bookinator-qa', git: true, last_active: H(31.2), bound: { channel: 'bookinator-wp', agent: 'qa-engineer', scope: 'project' } },
  { path: '/Users/sam/dev/fieldnotes', name: 'fieldnotes', git: true, last_active: H(31.3) },
  { path: '/Users/sam/dev/ledgerino/ledgerino-app', name: 'ledgerino-app', git: true, last_active: H(31.4), bound: { channel: 'ledgerino-desktop', agent: 'desktop-dev', scope: 'project' } },
  { path: '/Users/sam/dev/trailtracker/trailtracker-watch', name: 'trailtracker-watch', git: true, last_active: H(60) },
];
const HISTORY = [
  { channel: 'trailtracker-mobile', agent: 'api-developer', id: 'sess-tt-api', title: 'Security claims for the launch page', title_source: 'ai', started_at: H(3), last_at: H(1.5), branch: 'main', model: 'claude-opus-5-5', live: true, hits: 2,
    snippets: [{ role: 'assistant', at: H(1.6), text: 'iOS is confirmed — keychain, AES-256 at rest. Confirming the Android Keystore path next.' }] },
  { channel: 'trailtracker-mobile', agent: 'api-developer', id: 'sess-keystore', title: 'Move Android sync tokens to the Keystore', title_source: 'ai', started_at: H(177), last_at: H(174.3), branch: 'feature/keystore', model: 'claude-opus-5-5', hits: 6,
    snippets: [{ role: 'assistant', at: H(176), text: 'Tokens are encrypted at rest with a Keystore-wrapped AES-256 key on Android, matching iOS.' }] },
  { channel: 'trailtracker-mobile', agent: 'app-developer', id: 'sess-tt-app', title: 'App Store screenshot set for 2.0', title_source: 'ai', started_at: H(0.5), last_at: H(0.2), branch: 'release/2.0', model: 'claude-opus-5-5', live: true, snippets: [] },
  { channel: 'trailtracker-mobile', agent: 'project-manager', id: 'sess-tt-pm', title: 'Launch checklist for Thursday', title_source: 'ai', started_at: H(5), last_at: H(0.3), branch: 'main', model: 'claude-opus-5-5', live: true, snippets: [] },
  { channel: 'bookinator-wp', agent: 'wp-developer', id: 'sess-bk-plugin', title: 'Port the booking widget to the block editor', title_source: 'ai', started_at: H(26), last_at: H(2), branch: 'main', model: 'claude-opus-5-5', live: true, snippets: [] },
];
const READS = {
  'sess-keystore': [
    { role: 'user', at: H(177), text: 'Sync tokens on Android are still in SharedPreferences. Move them to the Keystore, keep the iOS side as it is.' },
    { role: 'assistant', at: H(177), text: 'Reading the current token store first, on both platforms.' },
    { role: 'tool', at: H(177), tool_name: 'Read', tool_input: { file_path: 'android/app/src/main/java/com/trailtracker/sync/TokenStore.kt' } },
    { role: 'thinking', at: H(177), text: 'The iOS side already wraps the token with the keychain, so only Android needs the change.' },
    { role: 'assistant', at: H(177), text: 'Plan: a KeystoreStore that wraps an AES-256 key in the Android Keystore, a one-time migration from SharedPreferences, and the tests for both.' },
    { role: 'user', at: H(176), text: 'Go ahead. Keep the migration silent for users.' },
    { role: 'tool', at: H(176), tool_name: 'Write', tool_input: { file_path: 'android/app/src/main/java/com/trailtracker/sync/KeystoreStore.kt' } },
    { role: 'tool', at: H(176), tool_name: 'Bash', tool_input: { command: './gradlew :sync:testDebugUnitTest --tests *TokenStore*' } },
    { role: 'assistant', at: H(176), text: 'Done. Tokens are encrypted at rest with a Keystore-wrapped AES-256 key on Android, matching iOS. The migration runs once on first launch and removes the old value. 14 tests pass.' },
  ],
};

async function handle({ channel, agent, kind, payload }) {
  // reshoot183: a second session for a meeting (the board's 'seat' work), seated beside the folder's own desk.
  if (kind === 'seat') {
    const base = payload?.beside?.agent;
    WINDOW[`${channel}/${agent}`] = `${WINDOW[`${channel}/${base}`]}-2`;
    const session_id = `sess-${WINDOW[`${channel}/${agent}`]}`;
    await events([{ type: 'bound', channel, agent, cwd: payload?.path, scope: 'seat' }, { type: 'session', channel, agent, session_id, cwd: payload?.path }]);
    return;
  }
  // reshoot183: the folder dialog, a listing, and History (recent, search, read), from the fixture's story.
  if (kind === 'pick') {
    const path = '/Users/sam/dev/trailtracker/trailtracker-watch';
    await events([{ type: 'pick', state: 'open', start: payload?.start ?? null }]);
    await sleep(400);
    await events([{ type: 'browse', path, requested: path, root: '/Users/sam/dev', parent: '/Users/sam/dev/trailtracker', self: { path, name: 'trailtracker-watch', git: true, trusted: true }, entries: [] },
      { type: 'pick', state: 'chosen', path, parent: '/Users/sam/dev/trailtracker' }]);
    return;
  }
  if (kind === 'browse') {
    const path = payload?.path ?? '/Users/sam/dev';
    await events([{ type: 'browse', path, requested: path, root: '/Users/sam/dev', parent: null, self: { path, name: path.split('/').pop() }, entries: FOLDERS.filter((f) => f.path.startsWith(path + '/')) }]);
    return;
  }
  if (kind === 'recent' || kind === 'search') {
    const q = String(payload?.query ?? '').toLowerCase();
    const rows = kind === 'recent' ? HISTORY : HISTORY.filter((r) => r.snippets?.some((sn) => sn.text.toLowerCase().includes(q)) || r.title.toLowerCase().includes(q));
    await sleep(500);
    await events([{ type: 'history', kind, request_id: payload?.request_id, files: 38, ms: 600, rows: rows.map((r) => ({ ...r, snippets: kind === 'search' ? r.snippets.filter((sn) => sn.text.toLowerCase().includes(q)) : [] })) }]);
    return;
  }
  if (kind === 'read') {
    const turns = READS[payload?.session_id] ?? [];
    await events([{ type: 'transcript', channel, agent, session_id: payload?.session_id, request_id: payload?.request_id, turns, done: true }]);
    return;
  }
  if (kind !== 'chat' || !WINDOW[`${channel}/${agent}`]) return;
  const text = payload?.text ?? '';
  // reshoot183: a room's notice is the board's note to the desk, not the operator's line, and wants no reply.
  if (payload?.notice === true) return;
  await sleep(300);
  await events([turn(channel, agent, 'user', text)]);
  await sleep(900 + Math.floor(Math.random() * 900));
  await events([turn(channel, agent, 'assistant', replyTo(agent, text))]);
}

console.error(`landing host ${HOST} taking work on ${BASE}`);
for (;;) {
  try {
    const r = await fetch(`${BASE}/api/host/work?host_id=${HOST}&wait=2`, { headers: { 'x-orchestratinator-key': KEY } });
    const got = await r.json();
    for (const item of got.work ?? []) {
      console.log(JSON.stringify({ at: Date.now(), kind: item.kind, channel: item.channel, agent: item.agent }));
      handle(item).catch((e) => console.error(`handling ${item.kind}: ${e}`));
    }
  } catch (e) {
    console.error(`work poll: ${e}`);
    await sleep(500);
  }
}
