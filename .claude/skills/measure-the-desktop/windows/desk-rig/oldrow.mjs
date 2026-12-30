// A hand-back filed by an older host and board as the person's words, then the same database served by a newer board.
//   node oldrow.mjs <old core> <new core> <port>
import { spawn } from 'node:child_process'; import { readFileSync, rmSync, writeFileSync } from 'node:fs'; import { fileURLToPath } from 'node:url'; import { setTimeout as sleep } from 'node:timers/promises';
const [oldCore, newCore, port] = process.argv.slice(2);
let s = readFileSync(new URL('rig.mjs', import.meta.url), 'utf8'); const a = s.indexOf("\n  console.log('\\na room notice in front"), b = s.indexOf('\n  const bad = hosts.map');
s = s.slice(0, a) + `
  const sid = (await desk('one')).hosted.session_id; say(file('one', sid), 'SUB', 'q1'); handback(file('one', sid), 'OLD-REPORT', 'q1');
  await until(async () => (await rows('one')).some((r) => /OLD-REPORT/.test(r.text ?? '')), 8000); await sleep(800);
  const show = (l) => l.filter((r) => /OLD-REPORT/.test(r.text ?? '')).map((r) => [r.role, r.tool_name ?? null, r.text.slice(0, 60)]);
  console.log('served by the old board: ' + JSON.stringify(show(await rows('one'))));
  { const g = new Promise((r) => h.once('exit', r)); h.send({ type: 'stop' }); await g; } board.kill('SIGKILL'); await sleep(500);
  const nb = spawn(process.execPath, ['src/server.js'], { cwd: resolve(process.env.NEWCORE), env: { ...clean, PATH, USERPROFILE: HOME, HOME, PORT: port, DB_PATH: join(F, 'board.db'), ORCH_AUTH_TOKEN: KEY, ORCH_AUTH_MODE: 'enforce', ORCH_ADDONS_LIST: 'off' }, windowsHide: true, stdio: 'ignore' });
  try { if (!await until(() => fetch(B + '/health').then((r) => r.ok), 15000)) throw new Error('new board'); const l = await rows('one'); console.log('served by the new board: ' + JSON.stringify(show(l)));
    row(show(l).length > 0 && !l.some((r) => r.role === 'user' && /OLD-REPORT|agent-message/.test(r.text ?? '')), 'the kept row is no longer the person\\'s'); row(l.some((r) => r.role === 'user' && r.text === 'Plan the first thing'), 'and the person\\'s own words still are');
  } finally { nb.kill('SIGKILL'); }` + s.slice(b);
writeFileSync('rig-oldrow.mjs', s); const p = spawn(process.execPath, ['rig-oldrow.mjs', oldCore, port, 'oldrow'], { env: { ...process.env, NEWCORE: newCore, RIG_REC: fileURLToPath(new URL('../open-in-claude/rec.cs', import.meta.url)) }, stdio: 'inherit', windowsHide: true }); p.on('exit', (c) => process.exit(c ?? 1));
