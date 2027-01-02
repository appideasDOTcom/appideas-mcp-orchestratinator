// owner-agent and partner-agent send each other files with send_file, each driven from its own operator's window.
// Run after desks.mjs (and talk.mjs, if you like): node files.mjs 9361 9362. Or the whole of it from nothing: two-apps.sh files.mjs
// What a pass means (first walked by hand in the 0.16.2 staging walk, 2026-11-28):
//   - a file from the desk's own folder crosses both ways, and the receiver's copy hashes the same;
//   - it arrives as an attachment named for the sending agent, saved on the receiver's computer;
//   - a file outside the sender's folder is refused in the host's words, and nothing reaches the receiver.
// Both apps run on this one Mac, so the receiver's copy can be read off the disk here.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { app, theirs, DIR, SHOTS } from './lib.mjs';
const [oport, pport] = process.argv.slice(2).map(Number);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const o = await (await app(oport)).find((u) => /127\.0\.0\.1:\d+\/\?floor=/.test(u));
const g = await (await app(pport)).find(theirs);
const api = (page, path, body) => page.evaluate(async ([path, body]) => { const r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); return r.json().catch(() => ({})); }, [path, body]);
const CH = 'walk';
const OWNER_DIR = process.env.OWNER_DIR ?? '/private/tmp/cw-owner-agent';
const PARTNER_DIR = process.env.PARTNER_DIR ?? '/private/tmp/cw-partner-agent';
const rows = async (page, agent) => (await api(page, `./api/floor/turns?channel=${CH}&agent=${agent}&limit=500`)).rows ?? [];
let fails = 0; const row = (ok, what, saw = '') => { if (!ok) fails++; console.log(`  ${ok ? '✓' : '✗'} ${what}${saw ? `  — ${String(saw).replace(/\s+/g, ' ').slice(0, 260)}` : ''}`); };
// The receiver's Claude Code often opens a file the moment it arrives, and a Read
// outside its folder may ask (it did in acceptEdits). Only the desk's own operator
// can answer (the other side gets desk_not_yours), so each window allows its own.
const allowed = new Set();
const until = async (fn, ms = 300000) => { const end = Date.now() + ms; for (;;) {
  for (const [page, mine] of [[o, 'owner-agent'], [g, 'partner-agent']]) {
    const d = (await api(page, './api/floor')).channels?.find((c) => c.channel === CH)?.desks?.find((x) => x.agent === mine);
    if (d?.permission && !allowed.has(d.permission.request_id)) { allowed.add(d.permission.request_id); console.log(`    (${mine}'s operator allows: ${String(d.permission.summary).slice(0, 80)})`); await api(page, './api/floor/permission', { channel: CH, agent: mine, request_id: d.permission.request_id, decision: 'allow' }); }
  }
  const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(2000); } };
const say = async (page, agent, text) => { const n = (await rows(page, agent)).length; const r = await api(page, './api/floor/chat', { channel: CH, agent, text }); return { n, r }; };
const reply = (page, agent, n, re) => until(async () => (await rows(page, agent)).slice(n).find((t) => t.role === 'assistant' && re.test(t.text ?? '')));
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
// The attachment line the receiving host writes: "Attached by <agent>:" then "- <path>".
const arrived = (page, agent, from, name) => until(async () => {
  const t = (await rows(page, agent)).filter((x) => x.role === 'user').reverse().find((x) => new RegExp(`Attached by ${from}:\\n- (.*${name})`).test(x.text ?? ''));
  return t ? t.text.match(new RegExp(`Attached by ${from}:\\n- (.*${name})`))[1] : null;
});

const stamp = Date.now();
const ownName = `owner-file-${stamp}.txt`, partName = `partner-file-${stamp}.txt`, outside = `${DIR}cw-outside-${stamp}.txt`;
writeFileSync(`${OWNER_DIR}/${ownName}`, `OWNER ${stamp}\n`.repeat(200));
writeFileSync(`${PARTNER_DIR}/${partName}`, `PARTNER ${stamp}\n`.repeat(150));
writeFileSync(outside, 'NOT TO BE SENT\n');

let s = await say(o, 'owner-agent', `This is a test of the sharing walk, not real work. Use the orchestratinator board's send_file tool twice, then reply DONE and quote each tool answer exactly: first to partner-agent with path ${ownName} and note "walk file A to B"; then to partner-agent with path ${outside}. Do not read or open any file yourself.`);
row(!s.r.error, 'the owner\'s window asks owner-agent to send two files', JSON.stringify(s.r));
let r = await reply(o, 'owner-agent', s.n, /DONE|error/i);
row(/"sent": ?true[\s\S]*"sent": ?false/.test(r?.text ?? ''), 'owner-agent: the first sent, the second not', r?.text);
row(/is outside your folder .* so it was not sent/.test(r?.text ?? ''), 'the file outside the folder is refused in the host\'s words', r?.text);

const atB = await arrived(g, 'partner-agent', 'owner-agent', ownName);
row(!!atB && existsSync(atB) && sha(atB) === sha(`${OWNER_DIR}/${ownName}`), 'partner-agent got it as an attachment from owner-agent, on its own computer, byte for byte', atB);
const leaked = (await rows(g, 'partner-agent')).some((x) => /cw-outside-/.test(x.text ?? '') && /Attached by/.test(x.text ?? ''));
row(!leaked, 'and nothing of the outside file reached partner-agent');

s = await say(g, 'partner-agent', `This is a test of the sharing walk, not real work. Use the orchestratinator board's send_file tool to send owner-agent the file ${partName} with note "walk file B to A", then reply DONE and quote the tool answer exactly. Do not read or open any file yourself.`);
row(!s.r.error, 'the invitee\'s window (through the relay) asks partner-agent to send a file', JSON.stringify(s.r));
r = await reply(g, 'partner-agent', s.n, /DONE|error/i);
row(/"sent": ?true/.test(r?.text ?? ''), 'partner-agent sent it', r?.text);
const atA = await arrived(o, 'owner-agent', 'partner-agent', partName);
row(!!atA && existsSync(atA) && sha(atA) === sha(`${PARTNER_DIR}/${partName}`), 'owner-agent got it from partner-agent, byte for byte', atA);

await o.screenshot({ path: SHOTS + 'c30-owner-floor-after-files.png' });
await g.screenshot({ path: SHOTS + 'c31-invitee-window-after-files.png' });
console.log(fails ? `FAIL ${fails}` : 'PASS');
process.exit(0);
