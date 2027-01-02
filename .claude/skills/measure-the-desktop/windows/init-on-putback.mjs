// The desk's Claude Code command (host/agent.js's flags), run straight in the
// folder a failed move put back, on the probe's scratch settings file (signed
// out): does its init line show the orchestratinator server connected, and
// does the board see the session? The probe's own board database. Ends only
// the ChildProcess objects it still holds.
//   node data/01912/init-on-putback.mjs <core dir> [case]
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { readFileSync, writeFileSync } from 'node:fs';

const [CORE, order = 'vscode-first'] = process.argv.slice(2);
const S = join(tmpdir(), 'orch-01912-move'), C = join(S, order);
const PORT = 8971, BOARD = `http://127.0.0.1:${PORT}`, KEY = 'move-probe-key';
const CLAUDE = join(process.env.USERPROFILE, '.local', 'bin', 'claude.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env0 = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE|NODE_OPTIONS$)/i.test(k)));
env0.ORCH_ADDONS_LIST = process.env.ORCH_ADDONS_LIST || 'off'; // never the public list
const held = [];
const end = (c) => { if (c.exitCode === null && c.signalCode === null) try { c.kill(); } catch { /* gone */ } };
async function until(fn, ms) { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn().catch(() => null); if (v) return v; await sleep(250); } return null; }

const board = spawn(process.execPath, ['src/server.js'], { cwd: CORE, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...env0, PORT: String(PORT), DB_PATH: join(S, 'board.db'), ORCH_AUTH_TOKEN: KEY, ORCH_AUTH_MODE: 'enforce', ORCH_UPLOAD_DIR: join(S, 'staged') } });
held.push(board);
let boardLog = ''; board.stdout.on('data', (d) => { boardLog += d; }); board.stderr.on('data', (d) => { boardLog += d; });
const res = { order };
try {
  if (!(await until(async () => (await fetch(`${BOARD}/health`)).ok, 20000))) throw new Error('board never healthy');
  const p = JSON.parse(readFileSync(join(C, 'cfg', '.claude.json'), 'utf8')).projects;
  res.binding = Object.fromEntries(Object.entries(p).map(([k, v]) => [k.slice(0, 2) + '…', v.mcpServers?.orchestratinator?.headers?.['X-Agent'] ?? null]));
  const dir = join(C, 'roots', 'desk'), home = join(C, 'home');
  const c = spawn(CLAUDE, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--permission-prompt-tool', 'stdio', '--replay-user-messages', '--permission-mode', 'acceptEdits'],
    { cwd: dir, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...env0, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: join(C, 'cfg') } });
  held.push(c);
  let out = '', err = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; });
  c.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Reply with the one word pong and nothing else.' }] } }) + '\n');
  const init = await until(async () => { const l = out.split('\n').find((x) => /"subtype":"init"/.test(x)); return l ? JSON.parse(l) : null; }, 60000);
  res.init = init ? { version: init.claude_code_version, cwd: init.cwd, mcp_servers: init.mcp_servers, orchTools: (init.tools ?? []).filter((t) => /^mcp__orchestratinator__/.test(t)) } : null;
  await sleep(6000);
  res.lines = out.split('\n').filter(Boolean).filter((x) => !/"subtype":"init"/.test(x)).map((x) => { try { const j = JSON.parse(x); return `${j.type}/${j.subtype ?? ''} ${String(j.result ?? j.message?.content?.[0]?.text ?? '').slice(0, 160)}`; } catch { return x.slice(0, 160); } }).slice(0, 6);
  res.stderr = err.slice(-400);
  const f = await (await fetch(`${BOARD}/api/floor`, { headers: { 'x-orchestratinator-key': KEY } })).json();
  const d = f.channels?.find((x) => x.channel === 'mv')?.desks.find((x) => x.agent === 'mv-a');
  res.boardDesk = d ? Object.fromEntries(Object.entries(d).filter(([k]) => /seen|connect|mcp|online|presence|last/i.test(k))) : null;
  res.claudePid = c.pid;
  end(c);
  await Promise.race([new Promise((r) => c.once('exit', r)), sleep(5000)]);
} catch (e) { res.error = e.message; }
finally {
  for (const x of held) end(x);
  await sleep(1500);
  res.left = held.filter((x) => x.exitCode === null && x.signalCode === null).map((x) => x.pid);
  writeFileSync(join(C, 'init-result.json'), JSON.stringify(res, null, 1));
  writeFileSync(join(C, 'init-board.log'), boardLog);
  console.log(JSON.stringify(res, null, 1));
}
