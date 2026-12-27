// Item 3/4 of 19693: start escape/connector.js the way the host starts its
// own copy (connectorCommand, spec's environment) and a desk's (deskServer),
// from a store laid out as the host's, under <root>.
//   node confine.mjs <copy> [root]
// root defaults to %TEMP%\orch-020-confine (give one with a space or a
// non-ASCII letter for item 4). Everything it makes is under root, removed after.
// core-windows, 0.20 add-ons round.
import { spawnSync, execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [copy, rootArg] = process.argv.slice(2);
const HERE = dirname(fileURLToPath(import.meta.url));
const ad = await import(pathToFileURL(join(resolve(copy), 'host', 'addons.js')).href);
const root = rootArg ?? join(tmpdir(), 'orch-020-confine');
rmSync(root, { recursive: true, force: true });
const store = join(root, 'host', 'addons');
const own = join(store, 'escape');
const other = join(store, 'other');
const home = join(root, 'home');
for (const d of [own, other, home]) mkdirSync(d, { recursive: true });
copyFileSync(join(HERE, 'escape', 'connector.js'), join(own, 'connector.js'));
writeFileSync(join(own, 'addon.json'), '{"id":"escape"}\n');
writeFileSync(join(other, 'secret.txt'), 'the other add-on\'s\n');
writeFileSync(join(root, 'host', 'addon-secrets.json'), '{}\n');
writeFileSync(join(home, '.claude.json'), '{}\n');
const real = realpathSync.native(own);
const short = (p) => execFileSync('powershell.exe', ['-NoProfile', '-Command', `(New-Object -ComObject Scripting.FileSystemObject).${existsSync(p) && !p.endsWith('.txt') && !p.endsWith('.json') ? 'GetFolder' : 'GetFile'}('${p.replace(/'/g, "''")}').ShortPath`], { encoding: 'utf8', windowsHide: true }).trim();
const T = {
  ownShort: join(short(real), 'addon.json'),
  homeFile: join(home, '.claude.json'),
  beside: realpathSync.native(join(other, 'secret.txt')),
  besideShort: short(realpathSync.native(join(other, 'secret.txt'))),
  secrets: realpathSync.native(join(root, 'host', 'addon-secrets.json')),
  tempDir: tmpdir(),
};
console.log(`root ${root}\nreal ${real}\nshort own ${T.ownShort}\nshort beside ${T.besideShort}`);
// A named pipe of this rig's own: what a connector reaches by net, which --permission does not confine.
const net = await import('node:net');
const PIPE = '\\\\.\\pipe\\orch-020-confine-' + process.pid;
let pipeHits = 0;
const pipeSrv = net.createServer((s) => { pipeHits++; s.end(); });
await new Promise((ok) => pipeSrv.listen(PIPE, ok));
T.pipes = [PIPE];
const run = (label, command, args, env) => {
  const r = spawnSync(command, args, { env, cwd: dirname(store), encoding: 'utf8', timeout: 30000, windowsHide: true });
  let o = null; try { o = JSON.parse(r.stdout.trim().split('\n').pop()); } catch { /* none */ }
  console.log(`\n== ${label}: exit ${r.status}${o ? '' : `, said: ${(r.stdout + r.stderr).trim().slice(0, 600)}`}`);
  if (o) for (const [k, v] of Object.entries(o)) console.log(`  ${String(v).padEnd(22)} ${k}`);
};
const own1 = ad.connectorCommand(process.execPath, real, 'connector.js', { net: await ad.netFlagOf(process.execPath) });
const envOwn = { ...(ad.WINDOWS_EMPTIED ? Object.fromEntries(ad.WINDOWS_EMPTIED.map((k) => [k, ''])) : {}), SystemRoot: process.env.SystemRoot };
run('the host\'s own copy', own1.command, [...own1.args, JSON.stringify(T)], envOwn);
// A desk's copy: its launcher, with a desk's whole environment under it.
// (T goes in through a name it keeps, as a setting would)
const d = ad.deskServer(process.execPath, real, 'connector.js', { ESCAPE_T: JSON.stringify(T) });
run('a desk\'s copy', d.command, d.args, { ...process.env, ...d.env });
for (const f of ['orch-020-escape-w.txt', 'orch-020-escape-d']) if (existsSync(join(tmpdir(), f))) { console.log(`LEFT BY THE CONNECTOR: ${f}`); rmSync(join(tmpdir(), f), { recursive: true, force: true }); }
console.log('\nthe rig\'s own pipe was connected to ' + pipeHits + ' times');
pipeSrv.close();
if (!process.env.KEEP) rmSync(root, { recursive: true, force: true });
