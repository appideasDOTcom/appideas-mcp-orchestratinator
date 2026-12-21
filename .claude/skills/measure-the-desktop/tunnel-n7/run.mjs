// N7 runner: board, throttle, service stand-in, app tunnel; one reading, then each process ended by its pid.
// node run.mjs <tunnel.ts|tunnel-drain.ts> <rate B/s> <WIN> <CONN> <size MB>
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const HERE = fileURLToPath(new URL('.', import.meta.url));
const [file = 'tunnel.ts', rate = '1048576', win = '65535', conn = '65535', mb = '95', rtt = '0'] = process.argv.slice(2);
const kids = [];
const run = (script, env, out = false) => {
  const k = spawn(process.execPath, [script, ...(env.ARGS ?? [])], { cwd: HERE, env: { ...process.env, ...env }, stdio: ['ignore', out ? 'pipe' : 'ignore', 'pipe'], windowsHide: true });
  kids.push(k);
  k.stderr.on('data', (d) => { if (process.env.VERBOSE) process.stderr.write(`[${script}] ${d}`); });
  return k;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  run('serve.mjs', { PORT: '8979', SIZE: String(Number(mb) * 1048576) });
  const svc = run('svc.mjs', { PORT: '8981', WIN: win, CONN: conn }, true);
  run('throttle.mjs', { PORT: '8982', TO: '8981', RATE: rate, RTT: rtt });
  await wait(800);
  run('app.mjs', { SVC: '8982', BOARD: '8979', ARGS: [file] });
  let out = '';
  svc.stdout.on('data', (d) => { out += d; });
  // S1: done at its JSON line; with a delay the stand-in's own end can lag far behind it.
  await Promise.race([new Promise((r) => svc.on('exit', r)), new Promise((r) => { const t = setInterval(() => { if (out.includes('}\n') || out.trim().endsWith('}')) { clearInterval(t); r(); } }, 200); }), new Promise((r) => setTimeout(r, 600000).unref())]);
  console.log(file, 'rate', rate, 'win', win, 'conn', conn, 'rtt', rtt, out.trim() || 'NO RESULT');
} finally {
  for (const k of kids) if (k.exitCode === null) { try { k.kill(); } catch {} }
}
