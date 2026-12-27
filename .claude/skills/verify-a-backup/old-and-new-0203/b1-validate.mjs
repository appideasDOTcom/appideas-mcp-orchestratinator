// B1: one tree's two validators over the six listed add-ons (their addon.json in add-ons/<id>/, and the manifest on index.json's line). Prints JSON.
//   node b1-validate.mjs <tree folder> <add-ons repository>
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const [tree, repo] = process.argv.slice(2);
const out = {};
const index = JSON.parse(readFileSync(join(repo, 'index.json'), 'utf8'));
for (const half of ['src', 'host']) {
  const v = await import(pathToFileURL(join(tree, half, 'addon-manifest.js')).href);
  for (const line of index.addons) {
    const id = line.manifest.id;
    const dir = join(repo, 'add-ons', id);
    const raw = JSON.parse(readFileSync(join(dir, 'addon.json'), 'utf8'));
    const sizes = { connector: null, view: null, icon: raw.icon ? statSync(join(dir, raw.icon)).size : null };
    const one = (obj, s) => { const r = v.validateManifest(obj, s); return { ok: r.ok, fault: r.fault ?? null, manifest: r.manifest ?? null, says_listed: r.ok ? v.saysOf(r.manifest, { listed: true }) : null, says_file: r.ok ? v.saysOf(r.manifest) : null, everyday_listed: r.ok ? v.everydayOf(r.manifest, { listed: true }) : null, strict: v.strictFaults(obj) }; };
    out[`${half}:${id}`] = { folder: one(raw, sizes), folder_no_sizes: one(raw), index_line: one(line.manifest), folder_is_index_line: JSON.stringify(raw) === JSON.stringify(line.manifest) };
  }
}
console.log(JSON.stringify(out, null, 2));
