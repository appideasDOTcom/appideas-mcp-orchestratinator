// core-windows, 2026-12-29 (OR-205): node seats-win.mjs <copy> writes test/seats-win.mjs, the seats suite as Windows can run it.
import { readFileSync, writeFileSync } from 'node:fs';
const dir = process.argv[2]; let s = readFileSync(`${dir}/test/seats.mjs`, 'utf8');
const sub = (a, b) => { if (!s.includes(a)) throw new Error('no longer has: ' + a); s = s.replace(a, () => b); };
sub('const FIX = resolve(`./data/seats-fixture-${process.pid}`);', "const FIX = resolve(`./data/seats-fixture-${process.pid}`).replaceAll('\\\\', '/');");
sub("try { out = execFileSync('ps', ['-Ao', 'pid=,command='], { encoding: 'utf8' }); } catch { return []; }",
  "try { out = execFileSync('powershell', ['-NoProfile', '-Command', \"ConvertTo-Json -Compress @(Get-CimInstance Win32_Process -Filter \\\"Name='node.exe'\\\" | Select-Object @{n='pid';e={$_.ProcessId}},@{n='cmd';e={[string]$_.CommandLine}})\"], { encoding: 'utf8', windowsHide: true }); } catch { return []; }\n  out = JSON.parse(out).map((p) => `${p.pid} ${p.cmd.replaceAll('\\\\', '/').replaceAll('\"', '')}`).join('\\n');");
// a host is stopped by message there, as the app stops it
const at = s.indexOf("const h = spawn('node', ['host/index.js'], {"), st = s.indexOf("stdio: ['ignore', 'pipe', 'pipe']", at);
if (at < 0 || st < 0 || st - at > 3000) throw new Error('host spawn');
s = s.slice(0, st) + "stdio: ['ignore', 'pipe', 'pipe', 'ipc']" + s.slice(st + "stdio: ['ignore', 'pipe', 'pipe']".length);
const end = s.indexOf('});\n', st) + 4;
s = s.slice(0, end) + "  const kill0 = h.kill.bind(h);\n  h.kill = (sig) => { if (sig === 'SIGTERM' && h.connected) { try { h.send({ type: 'stop' }); return true; } catch { /* gone */ } } return kill0(sig); };\n" + s.slice(end);
writeFileSync(`${dir}/test/seats-win.mjs`, s);
// the folders by their own Windows names, as the host lists them and a page sends them
s = readFileSync(`${dir}/test/seats-win.mjs`, 'utf8');
s = s.replace(/^( *const (?:REPO|OTHER|TAKER|SWEPT|AWAY) = )(`\$\{(?:FIX|SWEPT)\}[^`]*`);/gm, '$1resolve($2);');
s = s.replace(/\bpath: (`\$\{[^`]*`)/g, 'path: resolve($1)');
writeFileSync(`${dir}/test/seats-win.mjs`, s);
