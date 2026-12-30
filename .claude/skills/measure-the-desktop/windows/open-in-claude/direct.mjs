// The host's own openInTerminal, called alone, with claude being a .cmd.  node direct.mjs <core> <CLAUDE_CONFIG_DIR or none>
import { pathToFileURL } from 'node:url'; import { join, resolve } from 'node:path'; import { existsSync, readFileSync, rmSync } from 'node:fs'; import { setTimeout as sleep } from 'node:timers/promises';
const [core, cfg] = process.argv.slice(2); const H = resolve('.'); const rec = join(H, 'cmd', 'record.jsonl'); rmSync(rec, { force: true });
for (const k of Object.keys(process.env)) if (/^(ORCH_|CLAUDE|WT_)/i.test(k)) delete process.env[k];
process.env.ORCH_HOST_CLAUDE = join(H, 'cmd', 'claude.cmd'); process.env.RIG_MARK = 'from-the-host'; if (cfg !== 'none') process.env.CLAUDE_CONFIG_DIR = cfg;
const W = await import(pathToFileURL(join(resolve(core), 'host/claude.js')).href);
console.log(JSON.stringify(await W.openInTerminal({ cwd: join(H, 'run', 'desks', 'cold one'), sessionId: '33333333-3333-4333-8333-333333333333' })));
for (let i = 0; i < 60 && !existsSync(rec); i++) await sleep(200);
console.log(existsSync(rec) ? readFileSync(rec, 'utf8') : 'NOTHING RECORDED'); await sleep(9000); process.exit(0);
