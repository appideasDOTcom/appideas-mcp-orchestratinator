// One add-on from the REAL public list, on this tree's real board, host and page, by real presses, up to the service's
// own sign-in page. Nothing on the screen (ORCH_OPEN_URL is a file, the browser is headless) and nobody is signed in.
//   node real-list-walk.mjs <new folder> [<add-on id>, jira]     from the repository's root, Node 24, about 40 seconds
// It is the one kit here that asks GitHub (so it sets no ORCH_ADDONS_LIST), and the service a first sign-in step: run it for a reason, not in a loop.
// The board is up before the host starts, or the host's first try fails and it waits longer than this does.
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
const TREE = process.cwd(); const FIX = process.argv[2]; const ID = process.argv[3] ?? 'jira';
if (!FIX || existsSync(FIX)) { console.error('Usage: node real-list-walk.mjs <new folder> [<add-on id>]'); process.exit(2); }
 const PORT = 8973; const CDP = 9473; const KEY = 'k-jira-real'; const B = `http://127.0.0.1:${PORT}`;
process.env.ORCH_CDP_PORT = String(CDP);
const { open, browser, endBrowser } = await import(`${TREE}/.claude/skills/verify-ui-change/drive.mjs`);
const HOME = `${FIX}/home`; const CH = `${HOME}/.claude`; const DESK = `${FIX}/desks/alpha`; const DATA = `${FIX}/hostdata`; const URLS = `${FIX}/opened.txt`;
for (const d of [DESK, `${CH}/sessions`, DATA]) mkdirSync(d, { recursive: true });
writeFileSync(`${HOME}/.claude.json`, '{"projects":{}}\n');
writeFileSync(`${DESK}/.mcp.json`, JSON.stringify({ mcpServers: { orchestratinator: { type: 'http', url: `${B}/mcp`, headers: { 'X-Channel': 'alpha', 'X-Agent': 'dev', 'X-Orchestratinator-Key': KEY } } } }));
writeFileSync(`${FIX}/claude`, "#!/bin/sh\nif [ \"$1\" = agents ]; then printf '[]'; exit 0; fi\nif [ \"$1\" = --version ]; then echo '2.1.357 (Claude Code)'; exit 0; fi\nsleep 600\n"); chmodSync(`${FIX}/claude`, 0o755);
const env0 = { ...process.env }; for (const k of Object.keys(env0)) if (/^(ORCH_|CLAUDE)/.test(k)) delete env0[k];
const start = (args, env) => { const p = spawn(process.execPath, args, { cwd: TREE, env: { ...env0, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); p.log = ''; for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { p.log += d; }); return p; };
const api = async (path) => (await fetch(`${B}${path}`)).json();
const until = async (what, fn, ms = 25000) => { const t = Date.now(); for (;;) { let v = null; try { v = await fn(); } catch { /* not yet */ } if (v) { console.log(`ok   ${what} (${((Date.now() - t) / 1000).toFixed(1)} s)`); return v; } if (Date.now() - t > ms) throw new Error(`NOT SEEN: ${what}`); await sleep(150); } };
let page = null; let mine = false;
const server = start(['src/server.js'], { PORT: String(PORT), HOST: '127.0.0.1', DB_PATH: `${FIX}/board.db`, ORCH_AUTH_TOKEN: KEY });
await until('the board is up', async () => (await fetch(`${B}/health`)).ok);
const host = start(['host/index.js'], { HOME, ORCH_TMUX: '/nonexistent/none', ORCH_CANARY: 'off', ORCH_HOST_SCOPE_CEILING: FIX, ORCH_CLAUDE_HOME: CH, ORCH_URL: B, ORCH_AUTH_TOKEN: KEY, ORCH_HOST_ROOTS: `${FIX}/desks`, ORCH_HOST_ID: 'walk-mac', ORCH_HOST_NAME: 'Walk Mac', ORCH_HOST_CLAUDE: `${FIX}/claude`, ORCH_HOST_WATCH_MS: '300', ORCH_HOST_CONFIG: `${DATA}/host.json`, ORCH_HOST_SEATS: `${FIX}/seats.json`, ORCH_DESK_PIDS_DIR: `${FIX}/pids`, ORCH_ADDONS_DIR: `${DATA}/addons`, ORCH_ADDON_SECRETS: `${DATA}/addon-secrets.json`, ORCH_OPEN_URL: `file:${URLS}` });
const said = (sel) => page.evalJs(`(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '(not there)').replace(/\\n+/g, ' | ')`);
const press = async (sel) => { await until(`there is ${sel}`, () => page.evalJs(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return !!e && !e.disabled && e.getBoundingClientRect().height > 0; })()`)); await page.click(sel); console.log(`press ${sel}`); };
try {
  await until('the host can add from the list', async () => (await api('/api/addons')).can_add?.find((h) => h.host_id === 'walk-mac'));
  mine = (await browser({ port: CDP })).launched;
  page = await open({ base: B, view: 'floor' });
  await page.goto(`${B}/?settings=addons`);
  await until('the Add-ons section, with the list read', () => page.evalJs(`!!document.querySelector('[data-ao="al-get"]')`));
  console.log('SECTION', await said('#set-addons')); await page.shot(`${FIX}/1-list.png`, '#set-addons');
  await press(`#al-get-${ID}`);
  await until('what it says before adding', () => page.evalJs(`!!document.querySelector('[data-ao="su-add"]')`), 40000);
  console.log('BEFORE ADDING', await said('#set-addons')); await page.shot(`${FIX}/2-before.png`, '#set-addons');
  console.log('BUTTON', await said('[data-ao="su-add"]'));
  if (await page.evalJs(`document.querySelector('[data-ao="su-add"]').disabled`)) console.log('Add is held:', await said('#set-addons'));
  await press('[data-ao="su-add"]');
  await until('added', async () => (await api('/api/addons')).addons?.some((a) => a.id === ID), 40000);
  await until('its card', () => page.evalJs(`!!document.querySelector('#ao-${ID}')`)); await sleep(1500);
  console.log('CARD', await said(`#ao-${ID}`)); await page.shot(`${FIX}/3-card.png`, '#set-addons');
  const row = (await api('/api/addons')).addons.find((a) => a.id === ID); console.log('ROW', JSON.stringify({ version: row.version, listed: row.listed, floors: row.floors, state: row.state }));
  console.log('ON DISK', readdirSync(`${DATA}/addons/${ID}`).join(), readFileSync(`${DATA}/addons/${ID}/source.json`, 'utf8').replace(/\s+/g, ' '));
  if (!existsSync(URLS)) await press(`#ao-signin-${ID}`);
  const url = await until('an address for the browser', () => existsSync(URLS) && readFileSync(URLS, 'utf8').trim().split('\n').pop(), 60000);
  const u = new URL(url); console.log('WOULD OPEN', u.origin + u.pathname, [...u.searchParams.keys()].join(), 'scope:', u.searchParams.get('scope'), 'resource:', u.searchParams.get('resource'));
  await sleep(1000); console.log('CARD', await said(`#ao-${ID}`)); await page.shot(`${FIX}/4-signing-in.png`, '#set-addons');
  await page.goto(url); await sleep(7000);
  console.log('PAGE THERE', await page.evalJs(`location.origin + location.pathname + ' | ' + document.title + ' | ' + document.body.innerText.slice(0, 500).replace(/\\n+/g, ' | ')`)); await page.shot(`${FIX}/5-service.png`);
} catch (e) { process.exitCode = 1; console.log('STOPPED', e.message); console.log(host.log.slice(-1500)); console.log(server.log.slice(-800)); if (page) await page.shot(`${FIX}/stopped.png`).catch(() => {}); }
finally { await page?.close().catch(() => {}); if (mine) await endBrowser(CDP).catch((e) => console.log(e.message)); host.kill('SIGTERM'); server.kill('SIGTERM'); await sleep(1500); host.kill('SIGKILL'); server.kill('SIGKILL'); }
