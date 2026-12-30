// Takes a probe's own scratch folders out of the operator's ~/.claude.json.
// Claude Code adds one entry a folder it ran in, and "claude mcp remove" takes
// out the server and leaves the entry.
//
//   node unlist-folders.mjs <scratch folder>/
//
// Only entries under that folder, which has to be a scratch one, and written
// with the product's own writeJson: the file's mode and symlink are kept, and
// a file Claude Code changed meanwhile is read again, not overwritten.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { writeJson } from '../../../host/mcp.js';

const under = process.argv[2] ?? '';
if (!/^(\/private)?(\/tmp|\/var\/folders\/[^/]+\/[^/]+\/T)\/[^/]+\/(.*\/)?$/.test(under) || under.includes('..')) {
  console.error('usage: node unlist-folders.mjs <a folder under /tmp or $TMPDIR>/ (whole path, slash at the end)');
  process.exit(2);
}
const file = `${homedir()}/.claude.json`;
for (let i = 0; i < 5; i++) {
  const raw = readFileSync(file, 'utf8');
  const j = JSON.parse(raw);
  const mine = Object.keys(j.projects ?? {}).filter((k) => k.startsWith(under));
  if (!mine.length) { console.log(`nothing of ${under} in ~/.claude.json`); break; }
  for (const k of mine) delete j.projects[k];
  try { writeJson(file, j, raw); } catch (e) { if (e.code === 'ECHANGED' && i < 4) continue; throw e; }
  console.log(`took ${mine.length} scratch folder${mine.length === 1 ? '' : 's'} out of ~/.claude.json`);
  break;
}
