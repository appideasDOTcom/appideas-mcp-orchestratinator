#!/usr/bin/env node
// One host-starting suite of a scratch copy, the way check-host.mjs runs
// test:host: no ORCH_/CLAUDE vars, Git's usr/bin on PATH for sleep, a safe
// home, and every spawn through host-preload.mjs (+ addon-preload.mjs).
//   node run-host-suite.mjs <copy> <test/file.mjs> [log]
// Several at once: a copy each, RUN_TAG (its own home) and SUITE_PORT each.
// core-windows, 0.20 add-ons round.
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [copy, file, log] = process.argv.slice(2);
const HERE = dirname(fileURLToPath(import.meta.url));
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE|NODE_OPTIONS$)/i.test(k)));
const PATHKEY = Object.keys(env).find((k) => /^path$/i.test(k)) ?? 'PATH';
env[PATHKEY] = `${env[PATHKEY]};${join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git', 'usr', 'bin')}`;
const tag = process.env.RUN_TAG ? `-${process.env.RUN_TAG}` : '';
const safe = join(tmpdir(), `orch-020-home${tag}`);
rmSync(safe, { recursive: true, force: true }); mkdirSync(safe, { recursive: true });
if (process.env.SUITE_PORT) env[/both/.test(file) ? 'ADDON_BOTH_TEST_PORT' : 'ADDON_HOST_TEST_PORT'] = process.env.SUITE_PORT;
Object.assign(env, {
  WIN_SUITE_HOME: safe,
  WIN_SUITE_REFUSED: join(safe, '..', `orch-020-refused${tag}.txt`),
  WIN_KIT: join(resolve(copy), '.claude', 'skills', 'measure-the-desktop', 'windows'),
  NODE_OPTIONS: `--import=${pathToFileURL(join(HERE, 'addon-preload.mjs')).href}`,
  ORCH_ADDONS_LIST: 'off',
});
const out = log ? createWriteStream(log) : process.stdout;
const p = spawn(process.execPath, [file], { cwd: resolve(copy), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
p.stdout.pipe(out, { end: false }); p.stderr.pipe(out, { end: false });
p.on('exit', (code) => { out.write(`\n[exit ${code}]\n`); if (log) out.end(); process.exitCode = code ?? 1; });
