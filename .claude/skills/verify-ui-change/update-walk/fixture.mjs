// The fixture: a scratch HOME, folders to take, and the suites' stand-in Claude
// Code read out of <clone>/test/host.mjs (as mobile-scratch-board does), with
// `plugin …` logged and answered so the real plugin install is never touched.
import { mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
const [CLONE, FIX] = process.argv.slice(2);
const home = join(FIX, 'home');
mkdirSync(join(home, '.claude', 'sessions'), { recursive: true });
if (!existsSync(join(home, '.claude.json'))) writeFileSync(join(home, '.claude.json'), '{}\n');
writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'acceptEdits' } }, null, 2));
for (const name of ['web-app', 'api-server', 'design-system', 'docs-site', 'infra']) {
  mkdirSync(join(FIX, 'repos', name, '.git'), { recursive: true });
  writeFileSync(join(FIX, 'repos', name, '.git', 'HEAD'), 'ref: refs/heads/main\n');
}
const src = readFileSync(join(CLONE, 'test', 'host.mjs'), 'utf8');
const a = src.indexOf('const STAND_IN_SRC = String.raw`');
const b = src.indexOf('\n`;\n', a);
if (a < 0 || b < 0) throw new Error('STAND_IN_SRC not found');
const body = src.slice(a + 'const STAND_IN_SRC = String.raw`'.length, b + 1);
writeFileSync(join(FIX, 'claude.cjs'), new Function('FIX', `return String.raw\`${body}\`;`)(FIX));
writeFileSync(join(FIX, 'claude'), `#!/bin/sh\nif [ "$1" = plugin ]; then echo "$(date +%T) $*" >> ${JSON.stringify(join(FIX, 'plugin.log'))}; echo '✔ Plugin "orchestratinator" updated (update-walk stand-in).'; exit 0; fi\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(join(FIX, 'claude.cjs'))} "$@"\n`);
chmodSync(join(FIX, 'claude'), 0o755);
writeFileSync(join(FIX, 'editor'), '#!/bin/sh\nexit 0\n'); chmodSync(join(FIX, 'editor'), 0o755);
console.log('fixture written from', CLONE);
