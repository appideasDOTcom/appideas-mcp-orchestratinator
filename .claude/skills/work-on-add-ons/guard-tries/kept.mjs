// The same tries as run.mjs, run as the KEPT copy (0.20.3, events): started by Addons.event -> Kept.run in host/addons.js,
// so with the command, the environment and the cwd the host gives the copy it keeps for an add-on's events.
//   node srv.mjs &                       (the thing to reach, on 18999; end it by its pid after)
//   node kept.mjs <node for the connector> <core> [index.js|swap.js]
// What it prints is the GUARDED column of run.mjs for the same Node and file, line for line (read 2026-12-26 on 24.22.2 and 26.13.0).
// It makes a host folder of its own under the system's temp folder and removes it; nothing of a real host's is read.
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
const [node, core, f = 'index.js'] = process.argv.slice(2);
// The tries answer no initialize and take a minute: neither limit is to end them.
Object.assign(process.env, { ORCH_ADDON_EVENT_INIT_MS: '90000', ORCH_ADDON_EVENT_IDLE_MS: '90000' });
const { Addons } = await import(pathToFileURL(join(core, 'host/addons.js')));
const data = mkdtempSync(join(realpathSync(tmpdir()), 'guard-kept-'));
const ad = new Addons({ cfg: { hostId: 'guard' }, desks: new Map(), emit: () => {}, later: [] }, { env: { ORCH_ADDON_NODE: node }, dataDir: data });
const dir = join(ad.storeDir({ make: true }), 'tries');
mkdirSync(dir);
writeFileSync(join(dir, 'addon.json'), JSON.stringify({ manifest_version: 1, id: 'tries', name: 'Tries', version: '1.0.0', description: 'The guard tries, as a kept copy.', author: { name: 'x' }, compatibility: { orchestratinator: '>=0.20.3' }, server: { type: 'node', entry_point: f, tools: ['x'] }, events: ['work.started'] }));
copyFileSync(join(dirname(fileURLToPath(import.meta.url)), 'c', f), join(dir, f));
// As a sync and a check that passed would leave it: the tries speak no MCP, so no check of theirs can.
ad.rows.set('tries', { id: 'tries', on: true, all_floors: true, floors: new Set(), settings: {} });
ad.checked.set('tries', { code: 'ok' });
await ad.noteEars('tries');
let out = ''; let err = ''; let child = null;
const add = ad.children.add.bind(ad.children);
ad.children.add = (c) => { child = c; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; }); return add(c); };
ad.event('work.started', { channel: 'fl', agent: 'a', sessionId: 's' });
for (let i = 0; i < 700 && (!child || (child.exitCode === null && child.signalCode === null)); i++) await sleep(100);
console.log(`KEPT COPY of ${f} on ${node}: told ${ad.hears}; started as ${JSON.stringify(child?.spawnargs.slice(1, 5))}…; ended ${child?.exitCode ?? child?.signalCode}`);
console.log(out.trim());
if (err.trim()) console.log('STDERR', err.slice(0, 400));
ad.stop(); await ad.ended();
rmSync(data, { recursive: true, force: true });
process.exit(0);
