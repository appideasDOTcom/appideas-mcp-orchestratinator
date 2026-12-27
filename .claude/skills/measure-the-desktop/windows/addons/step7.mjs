// Step 7 (19693): a host killed outright with a connector running, and a desk
// closed — nothing left. Forks host7-child (a real Desk + real Claude Code +
// an add-on whose connector is a live MCP server). Case A kills that host
// outright (SIGKILL/TerminateProcess) and checks the claude and connector pids
// are gone and the store folder is free. Case B closes the desk (Desk.stop)
// and checks the connector is gone while the host lives. Ends only the pids it
// was told, by pid; removes its own scratch and its own ~/.claude entries.
//   node step7.mjs <copy>
// core-windows, 0.20 add-ons round.
import { fork, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const HERE = dirname(fileURLToPath(import.meta.url));
const tree = resolve(process.argv[2]);
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORCH_|CLAUDE|NODE_OPTIONS$)/i.test(k)));
const alive = (pid) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch { return false; } };
const kids = (pid) => { try { const o = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid}" | % { $_.ProcessId }`], { encoding: 'utf8', windowsHide: true }).trim(); return o ? o.split(/\r?\n/).map(Number) : []; } catch { return []; } };

const dirsBefore = new Set(existsSync(join(homedir(), '.claude', 'projects')) ? readdirSync(join(homedir(), '.claude', 'projects')) : []);

const bring = (root) => new Promise((ok, no) => {
  const child = fork(join(HERE, 'host7-child.mjs'), [tree, root], { cwd: tree, env: clean, stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true });
  const t = setTimeout(() => no(new Error('host7-child did not come up')), 180000);
  child.on('message', (m) => { if (m?.kind === 'up') { clearTimeout(t); ok({ child, up: m }); } });
  child.on('exit', (c) => { clearTimeout(t); no(new Error(`host7-child exited early (${c})`)); });
});

const results = {};
try {
  // ── Case A: the host killed outright ──
  {
    const root = mkdtempSync(join(tmpdir(), 'orch-020-step7a-'));
    const { child, up } = await bring(root);
    const watched = [up.claudePid, ...up.connPids];
    console.log(`A up: host ${up.hostPid}, claude ${up.claudePid}, connector ${JSON.stringify(up.connPids)}`);
    const before = { connector: up.connPids.map(alive), claude: alive(up.claudePid) };
    child.removeAllListeners('exit');
    process.kill(up.hostPid, 'SIGKILL'); // host killed outright
    for (let i = 0; i < 40 && (alive(up.claudePid) || up.connPids.some(alive)); i++) await sleep(500);
    await sleep(1500);
    const after = { host: alive(up.hostPid), claude: alive(up.claudePid), connector: up.connPids.map(alive), claudeKids: up.claudePid ? kids(up.claudePid).filter(alive) : [] };
    let folderFreed = null;
    try { rmSync(root, { recursive: true, force: true }); folderFreed = !existsSync(root); } catch (e) { folderFreed = `held: ${e.code}`; }
    results.A = { connectorRanFirst: before.connector, after, folderFreed };
    for (const p of watched) if (alive(p)) try { execFileSync('taskkill', ['/PID', String(p), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch {}
    rmSync(root, { recursive: true, force: true });
  }
  // ── Case B: a desk closed ──
  {
    const root = mkdtempSync(join(tmpdir(), 'orch-020-step7b-'));
    const { child, up } = await bring(root);
    console.log(`B up: host ${up.hostPid}, claude ${up.claudePid}, connector ${JSON.stringify(up.connPids)}`);
    const closed = new Promise((ok) => child.on('message', (m) => m?.kind === 'closed' && ok(m)));
    child.send({ do: 'close' });
    const cm = await Promise.race([closed, sleep(60000).then(() => ({ kind: 'timeout' }))]);
    await sleep(1500);
    results.B = { afterClose: { host: alive(up.hostPid), claude: alive(up.claudePid), connector: up.connPids.map(alive), connStillSeen: cm.connPids ?? 'timeout' } };
    child.send({ do: 'exit' });
    await sleep(4000);
    for (const p of [up.hostPid, up.claudePid, ...up.connPids]) if (alive(p)) try { execFileSync('taskkill', ['/PID', String(p), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch {}
    rmSync(root, { recursive: true, force: true });
  }
} catch (e) { results.error = e.stack; }

// remove only the desks this rig's claude runs created in ~/.claude/projects
const pj = join(homedir(), '.claude', 'projects');
const mine = existsSync(pj) ? readdirSync(pj).filter((d) => !dirsBefore.has(d) && /step7[ab]-/.test(d)) : [];
for (const d of mine) try { rmSync(join(pj, d), { recursive: true }); } catch {}
results.cleaned = mine.length;
console.log('\n=== STEP 7 ===\n' + JSON.stringify(results, null, 2));
