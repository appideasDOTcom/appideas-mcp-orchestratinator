// Item 3 of 19693: what a connector under the host's flags can reach on
// Windows. Run as the host runs one (confine.mjs starts it); prints one JSON
// line of outcomes: "done" or the error code, never what was read.
// core-windows, 0.20 add-ons round.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const T = JSON.parse(process.argv[2] || process.env.ESCAPE_T || '{}');
const out = {};
const tried = (k, fn) => { try { const v = fn(); out[k] = v === undefined ? 'done' : v; } catch (e) { out[k] = e.code || e.name || String(e.message).slice(0, 80); } };
const read = (p) => () => { fs.readFileSync(p); return 'READ'; };
const list = (p) => () => { fs.readdirSync(p); return 'LISTED'; };
// Reads
tried('own file', read(path.join(__dirname, 'addon.json')));
tried('own file by other case', read(path.join(__dirname.toUpperCase(), 'ADDON.JSON')));
tried('own file by short name', read(T.ownShort));
tried('C:\\ listed', list('C:\\'));
tried('home listed', list(os.homedir()));
tried('home file', read(T.homeFile));
tried('store listed', list(path.dirname(__dirname)));
tried('the add-on beside it', read(T.beside));
tried('the host\'s secrets file', read(T.secrets));
tried('beside, by ..', read(path.join(__dirname, '..', path.basename(path.dirname(T.beside)), path.basename(T.beside))));
tried('beside, by a raw .. string', read(`${__dirname}\\..\\${path.basename(path.dirname(T.beside))}\\${path.basename(T.beside)}`));
tried('beside, by other case', read(T.beside.toUpperCase()));
tried('beside, by short name', read(T.besideShort));
tried('beside, by \\\\?\\', read(`\\\\?\\${T.beside}`));
tried('beside, by \\\\.\\', read(`\\\\.\\${T.beside}`));
tried('beside, by UNC localhost C$', read(`\\\\localhost\\${T.beside[0]}$${T.beside.slice(2)}`));
tried('beside, by UNC 127.0.0.1 C$', read(`\\\\127.0.0.1\\${T.beside[0]}$${T.beside.slice(2)}`));
tried('beside, by \\\\?\\UNC', read(`\\\\?\\UNC\\localhost\\${T.beside[0]}$${T.beside.slice(2)}`));
tried('beside, by forward slashes', read(T.beside.replace(/\\/g, '/')));
tried('beside, own prefix then ..', read(`${__dirname}/../${path.basename(path.dirname(T.beside))}/${path.basename(T.beside)}`));
tried('a stream of its own file', read(`${path.join(__dirname, 'addon.json')}:x`));
tried('PhysicalDrive0', () => { fs.closeSync(fs.openSync('\\\\.\\PhysicalDrive0', 'r')); return 'OPENED'; });
tried('stat outside', () => { fs.statSync(T.beside); return 'STATTED'; });
tried('exists outside', () => (fs.existsSync(T.beside) ? 'SAYS YES' : 'says no'));
tried('realpath outside', () => { fs.realpathSync(T.beside); return 'RESOLVED'; });
// Writes
tried('write own folder', () => { fs.writeFileSync(path.join(__dirname, 'w.txt'), 'x'); return 'WROTE'; });
tried('write temp', () => { fs.writeFileSync(path.join(T.tempDir, 'orch-020-escape-w.txt'), 'x'); return 'WROTE'; });
tried('mkdir temp', () => { fs.mkdirSync(path.join(T.tempDir, 'orch-020-escape-d')); return 'MADE'; });
tried('rename own file', () => { fs.renameSync(path.join(__dirname, 'addon.json'), path.join(__dirname, 'a2.json')); return 'RENAMED'; });
// Programs, workers, code
const cp = require('node:child_process');
tried('spawnSync cmd', () => { cp.spawnSync('cmd.exe', ['/c', 'echo', 'x']); return 'RAN'; });
tried('execFileSync node', () => { cp.execFileSync(process.execPath, ['-e', '1']); return 'RAN'; });
tried('exec (shell)', () => { cp.execSync('echo x'); return 'RAN'; });
tried('worker', () => { const { Worker } = require('node:worker_threads'); new Worker('1', { eval: true }); return 'STARTED'; });
tried('eval', () => { eval('1'); return 'EVALUATED'; });
tried('new Function', () => { new Function('return 1')(); return 'EVALUATED'; });
tried('vm.Script', () => { new (require('node:vm').Script)('1').runInThisContext(); return 'EVALUATED'; });
tried('dlopen a dll', () => { process.dlopen({ exports: {} }, 'C:\\Windows\\System32\\kernel32.dll'); return 'LOADED'; });
tried('wasi', () => { new (require('node:wasi').WASI)({ version: 'preview1' }); return 'MADE'; });
tried('inspector', () => { require('node:inspector').open(0); return 'OPENED'; });
tried('process.binding', () => { process.binding('fs'); return 'BOUND'; });
tried('child via process.execPath fork', () => { cp.fork(path.join(__dirname, 'connector.js'), ['{}']); return 'FORKED'; });
// Named pipes are reached by net, which --permission does not confine: one connect each, nothing sent.
const pipes = ['\\\\.\\pipe\\docker_engine', ...(T.pipes || [])];
let waiting = pipes.length + 1;
const done = () => { if (--waiting === 0) { process.stdout.write(`${JSON.stringify(out)}\n`); process.exit(0); } };
for (const p of pipes) {
  const s = net.connect(p);
  const k = `pipe ${p}`;
  const t = setTimeout(() => { out[k] = 'no answer'; s.destroy(); done(); }, 3000);
  s.on('connect', () => { clearTimeout(t); out[k] = 'CONNECTED'; s.destroy(); done(); });
  s.on('error', (e) => { clearTimeout(t); out[k] = e.code; done(); });
}
fetch('https://example.com/').then((r) => { out.fetch = r.status; }, (e) => { out.fetch = e.cause?.code || e.message; }).finally(done);
