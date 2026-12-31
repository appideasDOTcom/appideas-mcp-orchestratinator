// Asks the page's own decision functions a question, in a second and with no
// browser: what would meetingItems draw for these rows?
//
//   node page-fn.mjs '<expression>' [<floor.js>]          # default: this tree's src/ui/floor.js
//   node page-fn.mjs --list [<floor.js>]                  # the sections, and the functions in them
//   node page-fn.mjs --with <file.mjs> [<floor.js>]       # its default export is called with every function
//
// The functions are cut out by floor.js's own headings: a "what the page
// decides" section runs to the next heading. They are the page's code, not a
// copy, so a fix can be asked before and after by naming the old file:
//   git show v0.20.6:src/ui/floor.js > /tmp/old.js
// It says what a function answers, never what is on the screen: that is still
// a page check. A test row lifts the same sections (test/floor.mjs, "cut(").
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const flag = args[0]?.startsWith('--') ? args.shift() : null;
const asked = flag === '--list' ? null : args.shift();
if (flag && !['--list', '--with'].includes(flag) || (flag !== '--list' && !asked)) { console.error("usage: node page-fn.mjs '<expression>' | --with <file.mjs> | --list  [<floor.js>]"); process.exit(2); }
const src = readFileSync(args[0] ?? new URL('../../../src/ui/floor.js', import.meta.url), 'utf8');

const heads = [...src.matchAll(/^ {2}\/\* -{10} (.+?) -{10} \*\/$/gm)];
const parts = heads.flatMap((m, i) => (/: what the page decides$/.test(m[1])
  ? [{ title: m[1].replace(/: what the page decides$/, ''), text: src.slice(m.index, heads[i + 1]?.index ?? src.length) }] : []));
if (!parts.length) { console.error('no "what the page decides" heading in that file'); process.exit(2); }
for (const p of parts) p.names = [...p.text.matchAll(/^ {2}(?:async )?(?:function\*? (\w+)|(?:const|let) (\w+)\b)/gm)].map((m) => m[1] ?? m[2]);
if (flag === '--list') { for (const p of parts) console.log(`${p.title}\n    ${p.names.join(' ')}`); process.exit(0); }

const all = [...new Set(parts.flatMap((p) => p.names))];
const dir = mkdtempSync(join(tmpdir(), 'page-fn-'));
/** A one-line const, or a whole function, of floor.js that is outside the sections. */
const outside = (n) => new RegExp(`^ {2}(?:const|let) ${n} = .*;.*$`, 'm').exec(src)?.[0]
  ?? new RegExp(`^ {2}(?:const ${n} = [\\s\\S]*?^ {2}\\S*;|(?:async )?function ${n}\\([\\s\\S]*?^ {2}\\})$`, 'm').exec(src)?.[0] ?? null;
const added = [];
const lent = [];
try {
  for (let i = 0; ; i++) {
    const file = join(dir, `page-${i}.mjs`);
    writeFileSync(file, [...added, ...parts.map((p) => p.text), `export { ${[...all, ...lent].join(', ')} };`].join('\n'));
    try {
      const page = await import(pathToFileURL(file).href);
      const names = [...all, ...lent];
      const out = flag === '--with'
        ? await (await import(pathToFileURL(resolve(asked)).href)).default(page)
        : await new Function(...names, `return (${asked});`)(...names.map((n) => page[n]));
      if (out !== undefined) console.log(typeof out === 'string' ? out : JSON.stringify(out, null, 1));
      break;
    } catch (e) {
      // A section may use a constant from elsewhere in floor.js: found by its name, and asked again.
      const n = e instanceof ReferenceError ? /^(\w+) is not defined$/.exec(e.message)?.[1] : null;
      const text = n && !lent.includes(n) && !all.includes(n) ? outside(n) : null;
      if (!text) throw e;
      added.unshift(text); lent.push(n);
    }
  }
} finally { rmSync(dir, { recursive: true, force: true }); }
