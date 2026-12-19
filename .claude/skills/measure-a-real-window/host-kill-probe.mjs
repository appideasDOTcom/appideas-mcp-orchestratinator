// K1: a long turn, a message queued behind it, the host SIGKILLed, started again.
// K2: a first message to a stopped desk, the host SIGKILLed as its Claude Code starts.
// K3: a message after K2's restart. Each prints what the board, the transcript and ps say.
import { readFileSync, existsSync, appendFileSync, writeFileSync } from 'node:fs';
import { execSync, spawn } from 'node:child_process';
import { dirname } from 'node:path';
const [BOARD, HOST, FOLDER, ST] = process.argv.slice(2);
const CH = 'hk'; const AGENT = 'alpha';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now(); const ts = () => `+${((Date.now() - t0) / 1000).toFixed(1)}s`;
const log = (...a) => console.log(ts(), ...a);
const json = (path, body) => fetch(`${BOARD}${path}`, body === undefined ? { signal: AbortSignal.timeout(5000) } : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
const until = async (fn, ms = 60_000, every = 300) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(every); } };
const deskOf = async () => ((await (await json('/api/floor')).json()).channels.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === AGENT) ?? null;
const rows = async () => ((await (await json(`/api/floor/turns?channel=${CH}&agent=${AGENT}&limit=500`)).json()).rows ?? []).sort((a, b) => a.id - b.id);
const chat = async (text) => { const r = await json('/api/floor/chat', { channel: CH, agent: AGENT, text }); return `${r.status} ${JSON.stringify(await r.json().catch(() => ({}))).slice(0, 120)}`; };
const hostPid = () => Number(readFileSync(`${ST}/host.pid`, 'utf8'));
const nodePid = () => { try { return Number(execSync(`pgrep -P ${hostPid()} node`).toString().trim().split('\n')[0]) || hostPid(); } catch { return hostPid(); } };
const ccKids = (pid) => { try { return execSync(`pgrep -P ${pid}`).toString().trim().split('\n').filter(Boolean).map(Number); } catch { return []; } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const startHost = () => { const c = spawn('bash', [`${ST}/host.sh`], { detached: true, stdio: 'ignore' }); c.unref(); writeFileSync(`${ST}/host.pid`, String(c.pid)); };
const killHost = () => { const n = nodePid(); const kids = ccKids(n); appendFileSync(`${ST}/cc.pids`, kids.join('\n') + '\n'); process.kill(n, 'SIGKILL'); try { process.kill(hostPid(), 'SIGKILL'); } catch {} return { node: n, kids }; };
const transcript = () => { const proj = `${process.env.HOME}/.claude/projects/${FOLDER.replace(/[^A-Za-z0-9]/g, '-')}`; try { return execSync(`cat ${proj}/*.jsonl`).toString(); } catch { return ''; } };
const words = (list) => { const t = transcript(); return list.map((w) => `${w}:${t.split(w).length - 1}`).join(' '); };
const said = async (re) => (await rows()).filter((r) => re.test(r.text ?? '')).map((r) => `${r.id}/${r.role}`).join(',') || 'none';
const view = async (list) => { const d = await deskOf(); return `working=${!!d?.working} delivery=${JSON.stringify(d?.delivery ?? null)} err=${d?.session?.awaiting_kind === 'error' ? `${d.session.awaiting_code}:${(d.session.awaiting_message ?? '').slice(0, 60)}` : '-'} hosted=${d?.hosted?.state}/${d?.hosted?.live} | board ${(await Promise.all(list.map(async (w) => `${w}=${await said(new RegExp(w))}`))).join(' ')} | transcript ${words(list)}`; };
let allowing = true;
(async () => { while (allowing) { try { const d = await deskOf(); if (d?.permission?.request_id) { await json('/api/floor/permission', { channel: CH, agent: AGENT, request_id: d.permission.request_id, decision: 'allow' }); log('allowed', d.permission.summary ?? d.permission.tool); } } catch {} await sleep(700); } })();

await json('/api/floor/browse', { host_id: HOST, path: dirname(FOLDER) }); await sleep(2000);
log('take', (await json('/api/floor/desk', { host_id: HOST, path: FOLDER, channel: CH, agent: AGENT })).status);
log('live', !!(await until(async () => (await deskOf())?.hosted?.live)));
log('chat', await chat('Reply with exactly: READY'));
log('READY', !!(await until(async () => (await rows()).some((r) => r.role === 'assistant' && /READY/.test(r.text ?? '')) && !(await deskOf()).working, 180_000)));

console.log('\n== K1: a long turn, a message queued behind it, the host killed');
log('chat', await chat("Use the Bash tool (not in the background) to run exactly: perl -e 'sleep 60; print qq(PERL-OK\\n)' . Then reply with exactly: K1-LONG-DONE"));
log('command running', !!(await until(async () => { const r = await rows(); const i = r.findIndex((x) => x.role === 'tool' && /sleep 60/.test(x.text ?? '')); return i >= 0 && !r.slice(i + 1).some((x) => x.role === 'assistant'); }, 90_000)));
await sleep(2000);
log('chat queued', await chat('Reply with exactly: K1-QUEUED'));
await sleep(2500);
log('before kill', await view(['K1-LONG-DONE', 'K1-QUEUED']));
let k = killHost(); log('KILLED host', JSON.stringify(k));
await sleep(3000);
log('cc alive after kill', k.kids.map((p) => `${p}:${alive(p)}`).join(' '));
startHost(); log('host started again');
for (const s of [5, 15, 30, 45, 60, 90]) { await until(async () => Date.now() - t0 > 0 && false, 0); const at = Date.now(); await sleep(s === 5 ? 5000 : (s === 15 ? 10000 : 15000 * (s >= 60 ? 2 : 1))); log(`K1 t~${s}s`, await view(['K1-LONG-DONE', 'K1-QUEUED']), 'cc', k.kids.map((p) => alive(p)).join(',')); }

console.log('\n== K2: a stopped desk, a first message, the host killed as its Claude Code starts');
// Stop the host cleanly so the desk has no Claude Code, then start it again.
process.kill(nodePid(), 'SIGTERM'); await sleep(8000); startHost(); await until(async () => (await deskOf())?.hosted?.live, 30_000); await sleep(3000);
log('desk running before K2', ccKids(nodePid()).length);
const n2 = nodePid();
log('chat', await chat('Reply with exactly: K2-FIRST'));
const kid = await until(async () => ccKids(n2)[0] ?? null, 20_000, 50);
log('cc child appeared', kid); await sleep(500);
k = killHost(); log('KILLED host', JSON.stringify(k));
await sleep(3000); log('cc alive after kill', k.kids.map((p) => `${p}:${alive(p)}`).join(' '));
startHost(); log('host started again');
for (const s of [10, 30, 60]) { await sleep(s === 10 ? 10000 : (s === 30 ? 20000 : 30000)); log(`K2 t~${s}s`, await view(['K2-FIRST'])); }

console.log('\n== K3: the next message');
log('chat', await chat('Reply with exactly: K3-AFTER'));
await sleep(40000);
log('K3', await view(['K1-QUEUED', 'K2-FIRST', 'K3-AFTER']));
log('board order', (await rows()).filter((r) => /K[123]-/.test(r.text ?? '')).map((r) => `${r.id}:${r.role}:${(r.text ?? '').slice(0, 30).replace(/\s+/g, ' ')}`).join(' | '));
allowing = false;
process.exit(0);
