#!/usr/bin/env node
/**
 * Make the stand-in list serve.mjs gives out, from the public repository's own
 * template and tools:
 *
 *   node make-list.mjs <the add-ons repository> <new folder> [<submission folder>…]
 *
 *   v1  Walk sample 1.0.0
 *   v2  Walk sample 1.1.0, which names one more site: an update that asks first
 *   v3  Walk sample 1.1.1, the version only: an update that does not
 *
 * A submission given (a folder with an addon.json) is beside it in all
 * three. serve.mjs is copied in; `now` starts at v1.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [repo, kit, ...others] = process.argv.slice(2).map((p) => resolve(p));
if (!kit || !existsSync(join(repo, 'tools/pack.mjs')) || existsSync(kit)) { console.error('usage: make-list.mjs <the add-ons repository> <a folder that is not there yet> [<submission folder>…]'); process.exit(2); }
mkdirSync(kit, { recursive: true });
const FORMS = [['v1', '1.0.0', null], ['v2', '1.1.0', 'example.org'], ['v3', '1.1.1', 'example.org']];
for (const [v, version, site] of FORMS) {
  const root = join(kit, v);
  cpSync(join(repo, 'tools'), join(root, 'tools'), { recursive: true });
  mkdirSync(join(root, 'add-ons'));
  writeFileSync(join(root, 'featured.json'), '{ "featured": [] }\n');
  const src = join(kit, 'src', v, 'walk-sample');
  cpSync(join(repo, 'template'), src, { recursive: true });
  const m = JSON.parse(readFileSync(join(src, 'addon.json'), 'utf8'));
  // Finished as an author would: the list's tools refuse the template's own id, name, description, README and copyright line.
  Object.assign(m, { id: 'walk-sample', name: 'Walk sample', description: 'Adds four tools and a window.', version, author: { name: 'Walk kit' } });
  writeFileSync(join(src, 'README.md'), '# Walk sample\n');
  writeFileSync(join(src, 'LICENSE'), readFileSync(join(src, 'LICENSE'), 'utf8').replace('Your name', 'Walk kit'));
  if (site) m.sites = [...m.sites, site];
  writeFileSync(join(src, 'addon.json'), `${JSON.stringify(m, null, 2)}\n`);
  for (const from of [...others, src]) {
    const r = spawnSync(process.execPath, [join(root, 'tools/pack.mjs'), from], { cwd: root, encoding: 'utf8' });
    if (r.status !== 0) { console.error(`${v}: ${from}\n${r.stdout}${r.stderr}`); process.exit(1); }
  }
  console.log(v, JSON.parse(readFileSync(join(root, 'index.json'), 'utf8')).addons.map(({ manifest: a }) => `${a.id} ${a.version}`).join(', '));
}
cpSync(join(dirname(fileURLToPath(import.meta.url)), 'serve.mjs'), join(kit, 'serve.mjs'));
writeFileSync(join(kit, 'now'), 'v1\n');
