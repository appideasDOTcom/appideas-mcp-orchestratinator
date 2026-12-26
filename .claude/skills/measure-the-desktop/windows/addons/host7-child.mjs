// Step 7 helper: stands for the host. Brings up a real Desk with a real
// Claude Code (haiku) and hands it an add-on whose connector is a long-lived
// MCP server, exactly as addon-ask-probe's `code` cases do (real Addons, Desk,
// Agent). Prints, as JSON lines, its own pid, the claude pid and the running
// connector pid(s). Then idles. On IPC { do:'close' } it closes the desk
// (Desk.stop) and reports; on { do:'exit' } it stops and exits.
//   node host7-child.mjs <tree> <root>
// core-windows, 0.20 add-ons round, step 7.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const [tree, root] = process.argv.slice(2);
const L = (o) => process.send ? process.send(o) : console.log(JSON.stringify(o));
const { Addons } = await import(pathToFileURL(join(tree, 'host', 'addons.js')).href);
const { Agent } = await import(pathToFileURL(join(tree, 'host', 'agent.js')).href);
const { Desk } = await import(pathToFileURL(join(tree, 'host', 'desk.js')).href);

const data = join(root, 'host');
const store = join(data, 'addons', 'probe');
const dir = join(root, 'desk');
mkdirSync(store, { recursive: true });
mkdirSync(join(dir, '.claude'), { recursive: true });
// A connector that stays alive as an MCP server (stdio), one harmless tool.
writeFileSync(join(store, 'connector.js'), `
const { createInterface } = require('node:readline');
const say = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.method === 'initialize') say({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'probe', version: '1' } } });
  else if (m.method === 'tools/list') say({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'add', description: 'Add.', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }] } });
  else if (m.method === 'tools/call') say({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'done' }] } });
  else if (m.id !== undefined) say({ jsonrpc: '2.0', id: m.id, result: {} });
});
`);
writeFileSync(join(store, 'addon.json'), JSON.stringify({ manifest_version: 1, id: 'probe', name: 'Probe', version: '1.0.0', description: 'A stand-in.', author: { name: 'probe' }, license: 'MIT', icon: 'icon.svg', sites: ['example.com'], server: { type: 'node', entry_point: 'connector.js', tools: ['add'], everyday: [{ tool: 'add', unless: ['over'] }] } }));
writeFileSync(join(store, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
writeFileSync(join(store, 'source.json'), JSON.stringify({ list: 'probe' }));

const events = [];
const host = { cfg: { hostId: 'host7' }, claudeVersion: null, later: [], desks: new Map(), request: async () => ({}), notePids() {}, noteTurn() {}, emit: (e) => events.push(e) };
const ad = host.addons = new Addons(host, { env: { ORCH_ADDONS_DIR: join(data, 'addons'), ORCH_ADDONS_LIST: 'off', ORCH_ADDON_NEW_MS: '0' }, dataDir: data });
const agent = new Agent({ cwd: dir, model: 'haiku', permissionMode: 'bypassPermissions' });
const desk = new Desk(host, { channel: 'probe', agent: 'desk', cwd: dir });
desk.attach(agent); desk.proc = agent;
await ad.work({ payload: { req: 's', op: 'sync', addons: [{ id: 'probe', on: true, all_floors: true, floors: [], settings: {} }] } });
for (let i = 0; i < 100 && !['ok'].includes(events.findLast((e) => e.type === 'addon-state')?.state.code); i++) await sleep(50);
host.desks.set('probe|desk', desk);

// answer any permission with allow, so a turn finishes
agent.on('ask', (q) => agent.answer(q.request_id, { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'probe' } }));
agent.start();
const servers = { 'addon-probe': { type: 'stdio', command: process.execPath, args: [join(store, 'connector.js')], env: {} } };
await ad.deskStarted(desk, agent);
// one short turn so Claude Code has surely started the MCP server
await agent.send('Call the tool mcp__addon-probe__add once with text "x", then say done.').catch(() => {});
await sleep(1500);

const claudePid = agent.child?.pid ?? null;
const realStore = realpathSync.native(store);
// Every node.exe descending from claude whose command line runs connector.js
// (the launcher and the connector itself). No path matching — connector.js is
// unique to this scratch — and a recursive descendant walk so only this
// desk's processes count.
const connPids = () => {
  const o = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `$root=${claudePid}; $all=Get-CimInstance Win32_Process; $seen=@{}; $q=@($root); while($q){ $p=$q[0]; $q=$q[1..$q.Count]; foreach($c in $all){ if($c.ParentProcessId -eq $p -and -not $seen[$c.ProcessId]){ $seen[$c.ProcessId]=$true; $q+=$c.ProcessId } } }; $all | ? { $seen[$_.ProcessId] -and $_.Name -eq 'node.exe' -and $_.CommandLine -like '*connector.js*' } | % { $_.ProcessId }`], { encoding: 'utf8', windowsHide: true }).trim();
  return o ? o.split(/\r?\n/).map(Number) : [];
};
await sleep(500);
L({ kind: 'up', hostPid: process.pid, claudePid, connPids: connPids(), store: realStore, desk: dir });

process.on('message', async (m) => {
  if (m?.do === 'close') { try { await desk.stop(); } catch (e) { L({ kind: 'closeErr', error: e.message }); } await sleep(1000); L({ kind: 'closed', connPids: connPids() }); }
  else if (m?.do === 'exit') { try { await desk.stop(); } catch {} process.exit(0); }
});
setInterval(() => {}, 1 << 30); // idle
