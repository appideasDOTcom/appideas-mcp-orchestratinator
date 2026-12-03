// guest-wake-probe.mjs (0.17.4 C6): does a guest's nudge or plain chat to the owner's agent with NO running Claude Code start it?
const [REPO, BOARD, OWNER, GUEST, HOST, FOLDER, STATE, HOSTCMD] = process.argv.slice(2);
const { mail } = await import(`${REPO}/.claude/skills/mobile-scratch-board/mcp.mjs`);
const { readFileSync } = await import('node:fs'); const { dirname } = await import('node:path'); const { execSync } = await import('node:child_process');
const st = JSON.parse(readFileSync(STATE, 'utf8'));
const CH = 'ap', AGENT = FOLDER.split('/').filter(Boolean).at(-1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now(); const log = (...a) => console.log(`+${((Date.now() - t0) / 1000).toFixed(1)}s`, ...a);
const req = (base, path, body) => fetch(`${base}${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const J = async (r) => ({ s: r.status, b: await r.json().catch(() => null) });
const until = async (fn, ms = 60_000, every = 500) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(every); } };
const desk = async (base = BOARD) => (((await J(await req(base, '/api/floor'))).b?.channels?.find((c) => c.channel === CH)?.desks ?? []).find((d) => d.agent === AGENT) ?? null);
const rows = async () => ((await (await req(BOARD, `/api/floor/turns?channel=${CH}&agent=${AGENT}&limit=500`)).json()).rows ?? []).sort((a, b) => a.id - b.id);
const lastId = async () => Math.max(0, ...(await rows()).map((r) => r.id));
const procs = () => { try { return execSync(`ps -Ao pid,command | grep -e 'stream-json' | grep -v grep | grep -c '${FOLDER.split('/').at(-2)}' || true`).toString().trim(); } catch { return '?'; } };
const restartHost = async () => {
  const { readdirSync } = await import('node:fs'); const dir = `${process.env.HOME}/.claude/sessions`;
  const pids = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => { try { return JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')); } catch { return null; } }).filter((r) => r && r.cwd === FOLDER).map((r) => Number(r.pid)).filter(Boolean);
  log('ending the desk\'s own Claude Code (roster, cwd = the scratch folder):', pids.join(','));
  if (!pids.length) throw new Error('no roster entry for the scratch folder');
  for (const p of pids) try { process.kill(p, 'SIGTERM'); } catch {}
  log('stopped:', !!(await until(async () => (await desk())?.hosted?.window_open === false, 30_000)));
};
log('browse', (await req(BOARD, '/api/floor/browse', { host_id: HOST, path: dirname(FOLDER) })).status); await sleep(2000);
log('take', (await req(BOARD, '/api/floor/desk', { host_id: HOST, path: FOLDER, channel: CH, agent: AGENT })).status);
await until(async () => (await desk())?.hosted?.live, 60_000);
let mark = await lastId();
await J(await req(BOARD, '/api/floor/chat', { channel: CH, agent: AGENT, text: 'Call the orchestratinator whoami tool once, then reply with exactly: READY' }));
log('READY', !!(await until(async () => (await rows()).find((r) => r.id > mark && r.role === 'assistant' && /READY/.test(r.text ?? '')), 180_000)));
await until(async () => !(await desk())?.working, 120_000);
for (const [label, body] of [['nudge (bell)', null], ['plain chat', 'Reply with exactly: HELLO-GUEST']]) {
  console.log(`\n== C6 ${label}: owner's agent with no Claude Code running`);
  await restartHost();
  await mail(st, CH, AGENT, 'postie', `C6 ${label}: mail waiting`); await sleep(2000);
  let d = await desk(GUEST);
  log('guest sees: mine', d?.mine, 'window_open', d?.hosted?.window_open, 'nudge', JSON.stringify(d?.nudge));
  mark = await lastId();
  const r = body ? await J(await req(GUEST, '/api/floor/chat', { channel: CH, agent: AGENT, text: body })) : await J(await req(GUEST, '/api/floor/nudge', { channel: CH, agent: AGENT }));
  log('guest request', JSON.stringify(r));
  const opened = await until(async () => (await desk())?.hosted?.window_open, 60_000);
  log(`RESULT C6 ${label}: Claude Code started: ${!!opened}; window ${(await desk())?.hosted?.window ?? ''}`);
  const replied = await until(async () => (await rows()).find((x) => x.id > mark && x.role === 'assistant'), 120_000);
  log('first reply', replied ? String(replied.text).replace(/\s+/g, ' ').slice(0, 120) : null);
  await until(async () => !(await desk())?.working, 120_000);
}
