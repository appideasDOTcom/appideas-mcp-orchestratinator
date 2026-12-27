// test/addons.mjs in this PC's zone, Europe/Berlin and UTC, on one or more
// Nodes, all at once: a copy (made beside <copy>, removed after) and a port
// each. TZ is set here: Git Bash drops Europe/Berlin on its way to node.exe.
//   node run-addons.mjs <copy with node_modules> [another node.exe ...]
// core-windows, 0.20.3.
import { spawn } from 'node:child_process';
import { cp, rm, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
const [from, ...more] = process.argv.slice(2);
const copy = resolve(from);
const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE|NODE_OPTIONS$|TZ$)/i.test(k)));
const runs = [process.execPath, ...more].flatMap((node, n) => [null, 'Europe/Berlin', 'UTC'].map((zone, z) => ({ node, zone, dir: `${copy}-tz${n}${z}`, port: 10220 + 100 * (3 * n + z) })));
await Promise.all(runs.map((r) => cp(copy, r.dir, { recursive: true, errorOnExist: true, force: false, filter: (p) => !['.git', 'data'].includes(basename(p)) || p.includes('node_modules') })));
let bad = 0;
await Promise.all(runs.map(async (r) => {
  const t0 = Date.now(); let out = '';
  const p = spawn(r.node, ['test/addons.mjs'], { cwd: r.dir, env: { ...base, ADDONS_TEST_PORT: String(r.port), ...(r.zone ? { TZ: r.zone } : {}) }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', (d) => { out += d; });
  const code = await new Promise((ok) => p.once('close', ok));
  const lines = out.split('\n'); const red = lines.filter((l) => /^\s*✗/.test(l));
  await writeFile(`${r.dir}.log`, out);
  console.log(`${r.node}, ${r.zone ?? 'own zone'}: exit ${code}, ${Math.round((Date.now() - t0) / 1000)} s, ${lines.filter((l) => /^\s*✓/.test(l)).length} green, ${red.length} red`);
  if (code) { bad = 1; console.log([...red, ...lines.slice(-6)].join('\n')); }
  await rm(r.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}));
process.exitCode = bad;
