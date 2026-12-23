/**
 * Makes one rare red of test/host.mjs certain (0.19.12, core-mac-mini): "work
 * under the new names after a restart still reaches the desk whose rename
 * failed". The why is docs/agents/testing.md, "A stopped host's poll".
 *
 *   node rename-row-race.mjs <tree>      <tree> is a copy with node_modules, never the repo
 *   cd <tree> && export HOST_TEST_PORT=8931
 *   node test/host-cut.mjs                              green, as it is nearly always
 *   PROBE_GAP=1 node test/host-cut.mjs                  RED on that row until the rig is cured
 *   PROBE_GAP=1 PROBE_CLOSE=1 node test/host-cut.mjs    green: the cure, by switch
 *
 * About 35 s a run. "PROBE outbox" prints the item's `boot`: in the red it is
 * the boot of the item before it, the stopped host's.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const tree = process.argv[2] && resolve(process.argv[2]);
if (!tree || tree === fileURLToPath(new URL('../../..', import.meta.url)).replace(/\/$/, '')) { console.error('give a copy of the repo, not the repo itself'); process.exit(2); }
const cut = spawnSync(process.execPath, [fileURLToPath(new URL('./host-cut.mjs', import.meta.url)), tree, 'pick', 'a desk renamed on the board (0.18.4)'], { stdio: 'inherit' });
if (cut.status !== 0) process.exit(cut.status ?? 1);

const file = `${tree}/test/host-cut.mjs`;
let t = readFileSync(file, 'utf8');
const sub = (was, now) => { if (t.split(was).length !== 2) { console.error(`not there exactly once: ${was.trim().slice(0, 70)}`); process.exit(1); } t = t.replace(was, () => now); };
// The new host's first registration reaches the board 300 ms after the proxy noted it.
sub('        up.end(body);', `        if (process.env.PROBE_CLOSE) res.on('close', () => up.destroy());
        if (process.env.PROBE_GAP && globalThis.GAP && req.url.startsWith('/api/host/register')) { globalThis.GAP = false; setTimeout(() => up.end(body), 300); } else up.end(body);`);
sub("      const rh2 = startHost('rename-host',", "      globalThis.GAP = true;\n      const rh2 = startHost('rename-host',");
sub("        work('rename-host', CH, 'rn-fail-2', 'chat', { text: 'to the new name after a restart' });", "        const rowId = work('rename-host', CH, 'rn-fail-2', 'chat', { text: 'to the new name after a restart' });");
sub("'and is not dropped as a desk this host does not have');", `'and is not dropped as a desk this host does not have');
        { const db = new Database(DB_PATH); console.log('PROBE outbox ' + JSON.stringify(db.prepare("SELECT id, boot, taken_at, done_at FROM host_outbox WHERE id IN (?, ?)").all(rowId - 1, rowId))); db.close(); }`);
writeFileSync(file, t);
console.log(`wrote ${file}`);
