// The "Your name" rows on the Linux VM (0.19.4 QA round; SKILL.md, "A short repeat"): SHOWN=1 node name-rows.mjs <look|key|browser|out>. The app in the VM, DevTools forwarded to 19333.
import { pane, shot, sharing, about, browserSignIn, check, done, until, log, pause, W } from '/tmp/w194/lib.mjs';
import { execFileSync, spawn } from 'node:child_process';
const VM = '/Users/costmo/Documents/dev/appideas/appideas.com/appideas-site-dev/orchestratinator-desktop/docs/plan/linux-tools/vm-walk.sh';
const vm = (c) => execFileSync('zsh', [VM, 'v', c], { encoding: 'utf8' }).trim();
const ip = execFileSync('tart', ['ip', 'orch-ubuntu'], { encoding: 'utf8' }).trim();
const forward = async (port, to) => { const s = spawn('ssh', ['-i', `${process.env.HOME}/.cache/orch-linux-vms/id_ed25519`, '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', '-o', 'LogLevel=ERROR', '-N', '-L', `127.0.0.1:${port}:127.0.0.1:${to}`, `orch@${ip}`], { stdio: 'ignore' }); await pause(2500); return s; };
const tunnel = await forward(19333, 9333); process.on('exit', () => tunnel.kill());
const p = await pane(19333); const step = process.argv[2]; const B = W.WALK_BUYER_EMAIL;
const opened = () => vm('cat ~/opened-urls.txt 2>/dev/null || true').split('\n').filter(Boolean);
const vis = async (id) => { const l = p.getByTestId(id).first(); return (await l.count()) > 0 && (await l.isVisible()); };
const name = async () => { const s = await sharing(p); return { account: s.account, name: s.name, change: await vis('settings-service-name-change'), form: await vis('settings-service-name-form'), row: await vis('settings-service-name-row'), detail: s.detail, error: s.error }; };
if (step === 'look') { log(await name(), await about(p)); await shot(p, 'linc-look'); }
if (step === 'key') {
  await about(p); await p.getByTestId('settings-license-key').fill(W.WALK_PLAN_KEY); await p.getByTestId('settings-license-assign').click({ noWaitAfter: true });
  const ok = await until('the buyer', async () => (await about(p)).who?.includes(B), 40_000); log('about', await about(p));
  const n = await name(); check('plan key: "Your name" shows the buyer\'s name, with no Change and no form', Boolean(ok) && n.row && Boolean(n.name) && !n.change && !n.form, n); await shot(p, 'linc-key');
}
if (step === 'browser') {
  const n0 = opened().length; await about(p); await p.getByTestId('settings-license-connect').click({ noWaitAfter: true }); await until('an address', () => opened().length > n0, 20_000);
  const address = opened().at(-1); const port = new URL(new URL(address).searchParams.get('redirect_uri')).port; const back = await forward(port, port);
  log('browser ended:', await browserSignIn(address, 'buyer', 'linc-buyer')); back.kill();
  await until('the buyer by browser', async () => (await name()).change, 40_000); let n = await name(); const was = n.name;
  check('browser sign-in: Change is there', n.account === B && n.change, n); await shot(p, 'linc-browser');
  const set = async (to) => { await sharing(p); await p.getByTestId('settings-service-name-change').click(); await p.getByTestId('settings-service-name').fill(to); await p.getByTestId('settings-service-name-save').click(); await until(to, async () => (await name()).name === to, 30_000); return name(); };
  n = await set(`${was} L`); check('a new name saves and shows', n.name === `${was} L` && !n.form, n); await shot(p, 'linc-renamed');
  n = await set(was); check('and the name is put back', n.name === was, n);
}
if (step === 'out') { await sharing(p); await p.getByTestId('settings-service-disconnect').click({ noWaitAfter: true }); await until('out', async () => !(await sharing(p)).account, 30_000); log(await name()); }
done();
