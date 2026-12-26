// The board in a container, the real host outside it, and a stand-in list each can reach (make-list.mjs):
// read the list, add Walk sample 1.0.0 from it, then update it to 1.1.0.
//   node docker-join.mjs <tree> <kit> <scratch dir> <board port> <board key> <container>
import { execFileSync, spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
const [TREE, KIT, FIX, PORT, KEY, BOX] = process.argv.slice(2);
const B = `http://127.0.0.1:${PORT}`; const LP = 9873;
rmSync(FIX, { recursive: true, force: true });
const HOME = `${FIX}/home`; const CH = `${HOME}/.claude`; const DESK = `${FIX}/desks/alpha`; const DATA = `${FIX}/hostdata`;
for (const d of [DESK, `${CH}/sessions`, DATA]) mkdirSync(d, { recursive: true });
writeFileSync(`${HOME}/.claude.json`, '{"projects":{}}\n');
writeFileSync(`${DESK}/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${B}/mcp`, headers: { 'X-Channel': 'alpha', 'X-Agent': 'dev', 'X-Orchestratinator-Key': KEY } } } }));
writeFileSync(`${FIX}/claude`, "#!/bin/sh\nif [ \"$1\" = agents ]; then printf '[]'; exit 0; fi\nif [ \"$1\" = --version ]; then echo '2.1.357 (Claude Code)'; exit 0; fi\nsleep 600\n"); chmodSync(`${FIX}/claude`, 0o755);
let bad = 0;
const ok = (c, m, got) => { console.log(`  ${c ? '✓' : '✗'} ${m}${c ? '' : `  (got ${JSON.stringify(got)?.slice(0, 700)})`}`); if (!c) bad++; };
const until = async (fn, ms = 25000) => { const stop = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > stop) return null; await sleep(200); } };
const api = async (method, path, body) => { const r = await fetch(`${B}${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };
const env0 = { ...process.env }; for (const k of Object.keys(env0)) if (/^(ORCH_|CLAUDE)/.test(k)) delete env0[k];
const now = (v) => { writeFileSync(`${KIT}/now`, `${v}\n`); execFileSync('docker', ['exec', BOX, 'sh', '-c', `echo ${v} > /tmp/kit/now`]); };
execFileSync('docker', ['cp', KIT, `${BOX}:/tmp/kit`]); now('v1');
execFileSync('docker', ['exec', '-d', BOX, 'sh', '-c', 'node /tmp/kit/serve.mjs 8931 > /tmp/kit.log 2>&1']);
const asked = () => execFileSync('docker', ['exec', BOX, 'cat', '/tmp/kit.log'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
const list = spawn(process.execPath, [`${KIT}/serve.mjs`, String(LP)], { stdio: ['ignore', 'pipe', 'inherit'] }); let out = ''; list.stdout.on('data', (d) => { out += d; });
const host = spawn(process.execPath, ['host/index.js'], { cwd: TREE, env: { ...env0, HOME, ORCH_TMUX: '/nonexistent/none', ORCH_CANARY: 'off', ORCH_HOST_SCOPE_CEILING: FIX, ORCH_CLAUDE_HOME: CH, ORCH_URL: B, ORCH_AUTH_TOKEN: KEY, ORCH_HOST_ROOTS: `${FIX}/desks`, ORCH_HOST_ID: 'join-mac', ORCH_HOST_NAME: 'Join Mac', ORCH_HOST_CLAUDE: `${FIX}/claude`, ORCH_HOST_WATCH_MS: '300', ORCH_HOST_CONFIG: `${DATA}/host.json`, ORCH_HOST_SEATS: `${FIX}/seats.json`, ORCH_ADDONS_DIR: `${DATA}/addons`, ORCH_ADDON_SECRETS: `${DATA}/addon-secrets.json`, ORCH_ADDONS_LIST: `http://127.0.0.1:${LP}` }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; host.stdout.on('data', (d) => { log += d; }); host.stderr.on('data', (d) => { log += d; });
const row = async () => (await api('GET', '/api/addons')).body.addons?.find((x) => x.id === 'walk-sample');
try {
  const can = await until(async () => (await api('GET', '/api/addons')).body?.can_add?.find((h) => h.host_id === 'join-mac') ?? null);
  ok(can?.list === true, 'the host outside registers with the board in the container, and can add from the list', [can, log.slice(-500)]);
  ok(asked().length === 0, 'nothing asked of the list before it is opened', asked());
  let r = await api('GET', '/api/addons/list');
  ok(r.status === 200 && r.body.list?.some((e) => e.id === 'walk-sample' && e.version === '1.0.0') && r.body.list.every((e) => e.needs === null), 'the board in the container reads the list', r);
  r = await api('POST', '/api/addons/read', { host_id: 'join-mac', list: 'walk-sample' });
  ok(r.status === 200 && r.body.version === '1.0.0' && r.body.computer === 'Join Mac', 'the computer outside downloads it and the board reads it', r);
  r = await api('POST', '/api/addons/add', { host_id: 'join-mac', list: 'walk-sample', floors: ['alpha'] });
  ok(r.status === 200 && r.body.listed === true && r.body.floors.join() === 'alpha', 'added to a floor, as one from the list', r);
  ok(asked().length === 1 && out.trim().split('\n').length === 1 && /sample-1\.0\.0\.tgz 200/.test(out), 'the board asked for the index once, and the computer for the archive once', [asked(), out]);
  r = await api('POST', '/api/addons/set', { id: 'walk-sample', settings: { greeting: 'Hi', key: 'k-docker-1' } });
  const fine = await until(async () => { const x = await row(); return x?.state.code === 'ok' ? x : null; });
  ok(!!fine, 'its key saved on the computer, its connector starts there and answers its check', [r.status, r.body?.code, await row()]);
  r = await api('POST', '/api/addons/call', { id: 'walk-sample', tool: 'echo', arguments: { text: 'through the container' } });
  ok(r.status === 200 && /through the container/.test(JSON.stringify(r.body)), 'a tool call goes from the board in the container to the connector outside and back', r);
  ok(!/k-docker-1/.test(execFileSync('docker', ['exec', BOX, 'sh', '-c', 'cat /data/orchestratinator.db* | tr -d "\\000"'], { encoding: 'latin1', maxBuffer: 1 << 28 })), 'the key is not in the container\'s database', null);
  // The list moves on; the board is restarted, as an update of it would, and forgets its copy.
  now('v2'); execFileSync('docker', ['restart', '-t', '5', BOX]);
  await until(async () => { try { return (await fetch(`${B}/health`)).ok; } catch { return false; } }, 40000);
  execFileSync('docker', ['exec', '-d', BOX, 'sh', '-c', 'node /tmp/kit/serve.mjs 8931 >> /tmp/kit.log 2>&1']); await sleep(800);
  ok(await until(async () => (await row())?.state.code === 'ok'), 'after the container restarts the add-on is there and working, by itself', await row());
  ok((await row()).update === undefined, 'with no update named before the list is opened', await row());
  await api('GET', '/api/addons/list');
  ok((await row()).update === '1.1.0', 'the list opened: the row has the update', await row());
  r = await api('POST', '/api/addons/read', { host_id: 'join-mac', list: 'walk-sample', id: 'walk-sample' });
  ok(r.status === 200 && r.body.version === '1.1.0' && r.body.replaces?.version === '1.0.0', 'read for the update', r);
  r = await api('POST', '/api/addons/add', { host_id: 'join-mac', list: 'walk-sample', id: 'walk-sample' });
  const after = await until(async () => { const x = await row(); return x?.version === '1.1.0' && x.state.code === 'ok' ? x : null; });
  ok(!!after && after.floors.join() === 'alpha' && after.settings.find((s) => s.key === 'greeting').value === 'Hi' && after.settings.find((s) => s.key === 'key').set, 'updated, working, with its floor, its setting and its saved key', [r.status, after ?? await row()]);
  await api('POST', '/api/addons/remove', { id: 'walk-sample' });
  ok(await until(() => !existsSync(`${DATA}/addons/walk-sample`)) && !/k-docker-1/.test(existsSync(`${DATA}/addon-secrets.json`) ? readFileSync(`${DATA}/addon-secrets.json`, 'utf8') : ''), 'removed: its folder and its key are gone from the computer', readdirSync(DATA));
} finally {
  host.kill('SIGTERM'); list.kill('SIGTERM'); await sleep(1500); host.kill('SIGKILL'); writeFileSync(`${KIT}/now`, 'v1\n');
}
console.log(bad ? `\n${bad} FAILED` : '\nall passing'); if (bad) console.log(log.slice(-1500));
process.exit(bad ? 1 : 0);
