#!/usr/bin/env node
/**
 * Another operator's computer on the scratch board (0.17.5, board.mobile
 * v15: a question is anyone's on the floor, a permission its agent's own
 * operator's). Started by `board.sh guest`; nothing in `up`'s seed, so
 * check.sh reads the board it always has.
 *
 *   node guest-host.mjs <port> <key> <secret> run       keep Gail's host registered, raise both asks
 *   node guest-host.mjs <port> <key> <secret> asks      raise both asks again
 *   node guest-host.mjs <port> <key> <secret> answer    Gail answers her own question (desk.answered by Gail)
 *
 * A fifth argument names the guest (default "Gail"). `board.sh guest
 * --as-owner` passes the owner's own name, "Scratch Owner": the same person
 * as a guest on another computer (costmo is the owner on his Mac and the
 * guest "costmo" on the PC), so to the relayed owner gail-api's permission
 * reads `answer_by.you: true` (0.17.5's `you`, which had no fixture).
 *
 * Gail is a guest of the board ("op_gail", role guest, every building on her
 * card), and her host `op_gail~pc` ("Gail's PC") runs two agents on
 * web-team: gail-api asking a Bash permission (the phone, as the relayed
 * owner, cannot answer it: answerable false, answer_by {name: "Gail", host:
 * "Gail's PC"}) and gail-docs asking a one-question form (anyone answers
 * it). Every request is signed as Gail, the way her app's hop would. The
 * host never polls for work: an answer is filed and queued, and nothing
 * runs it, which is all a phone reads.
 */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [port, key, secret, mode = 'run', NAME = 'Gail'] = process.argv.slice(2);
const B = `http://127.0.0.1:${port}`;
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const PROTOCOL = JSON.parse(readFileSync(`${REPO}/package.json`, 'utf8')).protocol;
const HOST_ID = 'op_gail~pc';
const CH = 'web-team';

let buildings = [];
const sign = () => {
  const raw = Buffer.from(JSON.stringify({ v: 1, op: 'op_gail', name: NAME, role: 'guest', origin: 'https://app.orchestratinator.com', iat: Date.now(), buildings }), 'utf8').toString('base64url');
  return { 'x-orchestratinator-key': key, 'x-orch-relay': raw, 'x-orch-relay-sig': createHmac('sha256', secret).update(raw, 'utf8').digest('hex') };
};
const post = (path, body) => fetch(B + path, { method: 'POST', headers: { 'content-type': 'application/json', ...sign() }, body: JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

async function card() {
  // Every building on the board, read as the board's own key holder.
  const r = await fetch(`${B}/api/buildings`, { headers: { 'x-orchestratinator-key': key } }).then((x) => x.json());
  buildings = (r.buildings ?? []).map((b) => b.id);
}
const register = () => post('/api/host/register', { host_id: HOST_ID, name: `${NAME}’s PC`, protocol: PROTOCOL, desks: [
  { channel: CH, agent: 'gail-api', cwd: '/gail/api', window: 'proc:9001', window_open: '1', session_id: 's-gail-api' },
  { channel: CH, agent: 'gail-docs', cwd: '/gail/docs', window: 'proc:9002', window_open: '1', session_id: 's-gail-docs' },
] });
const events = (evs) => post('/api/host/events', { host_id: HOST_ID, events: evs });
const stamp = () => Date.now().toString(36);
async function asks() {
  await events([
    { type: 'session', channel: CH, agent: 'gail-api', session_id: 's-gail-api', cwd: '/gail/api' },
    { type: 'session', channel: CH, agent: 'gail-docs', session_id: 's-gail-docs', cwd: '/gail/docs' },
    { type: 'ask', channel: CH, agent: 'gail-api', session_id: 's-gail-api', request_id: `gp-${stamp()}`, kind: 'permission', tool: 'Bash',
      tool_input: { command: 'npm run deploy' }, summary: 'Bash: npm run deploy', options: [{ n: 1, text: 'Yes' }, { n: 2, text: 'No' }] },
    { type: 'ask', channel: CH, agent: 'gail-docs', session_id: 's-gail-docs', request_id: `gq-${stamp()}`, kind: 'question', tool: 'AskUserQuestion', summary: 'a question', options: [],
      tool_input: { questions: [{ question: 'Which docs site should I update first?', header: 'Docs', multiSelect: false, options: [{ label: 'Public site', description: 'What customers read' }, { label: 'Internal wiki', description: 'What the team reads' }] }] } },
  ]);
}

await card();
if (mode === 'asks') { await register(); await asks(); console.log(`${NAME}’s two asks raised`); process.exit(0); }
if (mode === 'answer') {
  const f = await fetch(`${B}/api/floor`, { headers: sign() }).then((r) => r.json());
  const d = f.channels.find((c) => c.channel === CH)?.desks.find((x) => x.agent === 'gail-docs');
  const rid = d?.permission?.request_id;
  if (!rid) { console.log('gail-docs is asking nothing (guest asks raises it)'); process.exit(1); }
  const r = await post('/api/floor/answer', { channel: CH, agent: 'gail-docs', request_id: rid, answers: [{ choose: [1] }] });
  console.log(JSON.stringify(r));
  process.exit(r.status === 200 ? 0 : 1);
}
// run: registered every 20 s (the board calls a host live for 90 s), and
// the asks raised once it is.
const r = await register();
if (r.status !== 200) { console.error(`${NAME}'s host was refused: ${r.status} ${JSON.stringify(r.body)}`); process.exit(1); }
await asks();
console.log(`${NAME}’s PC up: gail-api asks a permission, gail-docs a question`);
setInterval(async () => { try { await card(); await register(); } catch { /* the next beat tries again */ } }, 20_000);
process.on('SIGTERM', () => process.exit(0));
