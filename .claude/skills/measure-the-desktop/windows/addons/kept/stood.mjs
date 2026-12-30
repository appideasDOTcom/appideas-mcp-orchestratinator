// How long this process stands still while a connector writes "{" lines without end: 12 single tries each.
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'; import { join, resolve } from 'node:path'; import { pathToFileURL } from 'node:url';
const { connectorCommand, netFlagOf, converse } = await import(pathToFileURL(resolve(process.argv[2], 'host/addons.js')));
const F = resolve(process.argv[2], 'data', `stood-${process.pid}`); mkdirSync(F, { recursive: true });
for (const [name, line] of [['words', 'x'], ['begun', '{']]) {
  const at = join(realpathSync(F), name); mkdirSync(at); writeFileSync(join(at, 'connector.js'), `const l = ${JSON.stringify(`${line}\n`)}.repeat(32000); const go = () => { while (process.stdout.write(l)); process.stdout.once('drain', go); }; go();`);
  const out = [];
  for (let i = 0; i < 12; i++) { let stood = 0, last = performance.now(); const w = setInterval(() => { const t = performance.now(); stood = Math.max(stood, t - last); last = t; }, 5);
    await converse({ ...connectorCommand(process.execPath, at, 'connector.js', { net: await netFlagOf(process.execPath) }), env: {}, cwd: F }, 2000, async (c) => { await c.request('initialize', {}); return { ok: true }; }); clearInterval(w); out.push(Math.round(stood)); }
  console.log(`${process.argv[2]} ${name}: ${out.join(' ')}`);
}
rmSync(F, { recursive: true, force: true }); process.exit(0);
