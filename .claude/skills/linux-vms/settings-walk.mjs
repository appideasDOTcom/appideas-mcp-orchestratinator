#!/usr/bin/env node
/**
 * The desktop app's Settings on the Linux VM, driven from this Mac (0.19.4).
 * Two ways at once: DevTools over ssh for pressing and reading, and the VM's
 * own screen over VNC for what DevTools can't see (a question is a system
 * window, so is a file chooser, and so is a window that hangs off the screen).
 * Nothing opens on this Mac.
 *
 *   . scripts/node-floor.sh && node .claude/skills/linux-vms/settings-walk.mjs <step>
 *
 *   look                 what About and Sharing say now
 *   tab <general|sharing|about>   bring a tab to the front, its heights, a picture
 *   activate             paste LIN_PLAN_KEY and press Activate, then a picture: is a question up?
 *   on                   tick Share my buildings, unless it is on (an account that shared before comes back on)
 *   out                  Sign out
 *   screen <name>        a picture of the VM's screen
 *   mouse <step>...      vnc-type.mjs's steps: click:993,600 wheel:993,600,30 key:Down sleep:1500
 *
 * First: the desktop repo's docs/plan/linux-tools/vm-walk.sh (up, install) and
 * vm.py start with --service=https://orchestratinator-dev.ngrok.dev, which
 * opens DevTools on 9333 in the VM. The plan key is read from LIN_ENV
 * (default ~/.config/orchestratinator/linux-1-seat.env, 0600, made by the
 * membership agent) and never printed. Pictures go to LIN_OUT (/tmp/lin-walk).
 *
 * Read off the picture, not guessed: positions are for a 1920x1080 screen, and
 * the screen sleeps. `mouse key:Down` wakes it, and Escape would answer a question.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const DESKTOP = process.env.DESKTOP_REPO ?? resolve(REPO, '../orchestratinator-desktop');
const TOOLS = join(DESKTOP, 'docs/plan/linux-tools');
const RIG = join(homedir(), '.cache/orch-linux-vms');
const OUT = process.env.LIN_OUT ?? '/tmp/lin-walk'; mkdirSync(OUT, { recursive: true });
const [step, ...args] = process.argv.slice(2);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (...a) => console.log(new Date().toLocaleTimeString('en-US', { timeZone: 'America/Los_Angeles' }), ...a);

const vncUrl = () => readFileSync(join(RIG, 'orch-ubuntu-vnc.log'), 'utf8').match(/vnc:\/\/\S+/g).at(-1).replace(/\.+$/, '');
const vnc = (tool, ...a) => execFileSync(process.execPath, ['--openssl-legacy-provider', join(TOOLS, tool), vncUrl(), ...a], { stdio: 'pipe', timeout: 60_000 });
const screen = (name) => { const f = join(OUT, `${name}.png`); vnc('vnc-shot.mjs', f); say('picture', f); };

if (step === 'screen') { screen(args[0] ?? 'screen'); process.exit(0); }
if (step === 'mouse') { vnc('vnc-type.mjs', ...args); process.exit(0); }
if (!['look', 'tab', 'activate', 'on', 'out'].includes(step)) { console.error('a step: look, tab, activate, on, out, screen, mouse (the header says what each does)'); process.exit(2); }

const ip = execFileSync('tart', ['ip', 'orch-ubuntu'], { encoding: 'utf8' }).trim();
const tunnel = spawn('ssh', ['-i', join(RIG, 'id_ed25519'), '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', '-o', 'LogLevel=ERROR', '-N', '-L', '127.0.0.1:19333:127.0.0.1:9333', `orch@${ip}`], { stdio: 'ignore' });
process.on('exit', () => tunnel.kill());
await pause(2500);
const { chromium } = await import(pathToFileURL(join(DESKTOP, 'node_modules/playwright-core/index.mjs')).href);
// noDefaults, and no setViewportSize: either one resizes the real window, and
// the first walk took its own resizing for the app's fault.
const browser = await chromium.connectOverCDP('http://127.0.0.1:19333', { noDefaults: true });
const pages = () => browser.contexts().flatMap((c) => c.pages());
const find = async (test) => { for (let i = 0; i < 100; i++) { const p = pages().find((x) => test(x.url())); if (p) return p; await pause(300); } throw new Error(`no such page among ${pages().map((x) => x.url()).join(' ')}`); };
let p = pages().find((x) => x.url().endsWith('/settings.html'));
if (!p) { const floor = await find((u) => u.includes('floor=')); await floor.evaluate(() => window.open(`${location.pathname}?settings=1`, '_blank')); p = await find((u) => u.endsWith('/settings.html')); }
await pause(1200);

const tab = async (name) => { await p.getByTestId(`settings-tab-${name}`).click(); await pause(800); };
const seen = async (id) => { const l = p.getByTestId(id).first(); return (await l.count()) && (await l.isVisible()) ? (await l.innerText()).replace(/\s+/g, ' ').trim() : undefined; };
const look = async () => {
  await tab('about');
  say('about', { title: await seen('settings-license-title'), who: await seen('settings-license-account'), seats: await seen('settings-license-seats'), limits: await seen('settings-license-limits'), here: await seen('settings-license-here'), error: await seen('settings-license-error') });
  await tab('sharing');
  say('sharing', { detail: await seen('settings-service-detail'), account: await seen('settings-service-account'), seat: await seen('settings-sharing-seat'), on: await p.getByTestId('settings-sharing-on').isChecked(), error: await seen('settings-sharing-error') });
};
if (step === 'look') await look();
if (step === 'tab') {
  await tab(args[0] ?? 'sharing'); await pause(2000);
  say(await p.evaluate(() => ({ screen: screen.availHeight, window: outerHeight, page: innerHeight, scrollers: [...document.querySelectorAll('*')].filter((e) => e.clientHeight > 0 && e.scrollHeight > e.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(e).overflowY)).map((e) => `${e.id || e.tagName} ${e.clientHeight} of ${e.scrollHeight}`) })));
  screen(`tab-${args[0] ?? 'sharing'}`);
}
if (step === 'activate') {
  const f = process.env.LIN_ENV ?? join(homedir(), '.config/orchestratinator/linux-1-seat.env');
  const key = existsSync(f) ? readFileSync(f, 'utf8').match(/^LIN_PLAN_KEY=['"]?([^'"\n]+)/m)?.[1] : null;
  if (!key) { console.error(`no LIN_PLAN_KEY in ${f}`); process.exit(2); }
  await tab('about'); await p.getByTestId('settings-license-key').fill(key); await p.getByTestId('settings-license-assign').click({ noWaitAfter: true });
  await pause(6000); screen('activate');
}
if (step === 'on') { await tab('sharing'); if (!(await p.getByTestId('settings-sharing-on').isChecked())) await p.getByTestId('settings-sharing-on').click({ noWaitAfter: true }); await pause(6000); screen('on'); }
if (step === 'out') { await tab('sharing'); await p.getByTestId('settings-service-disconnect').click({ noWaitAfter: true }); await pause(5000); screen('out'); }
process.exit(0);
