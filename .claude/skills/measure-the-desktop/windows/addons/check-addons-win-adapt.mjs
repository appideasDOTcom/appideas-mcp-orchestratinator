#!/usr/bin/env node
// Make verify-ui-change's run-check-addons.sh, and the other run-check-*.sh,
// work on Windows in Git Bash. It changes the skill's files in a SCRATCH copy of the
// tree (a `git archive`), never src/ and never the clone.
//
//   node .claude/skills/measure-the-desktop/windows/addons/check-addons-win-adapt.mjs <scratch tree>
//   cd <scratch tree> && TMPDIR=<scratch>/run PARTS=check PORT=9960 CDP=9361 \
//     bash .claude/skills/verify-ui-change/run-check-addons.sh .
//
// What is the Mac's and is changed, each named if its place is gone:
// - drive.mjs: Chrome's path.
// - check-addons.mjs: `import(`${REPO}/…`)` of a C:\ path; ESM wants file:///.
// - run-check-addons.sh: `uptime` (none here); the load is read by CIM instead.
// - own-pids.sh: replaced whole by own-pids-win.sh beside this file. Git Bash's
//   `ps` knows no Windows pid, and the pid drive.mjs writes down is Chrome's
//   launcher, which exits; the browser is its child on the same port.
// core-windows, 2026-12-26, from the add-ons "Check now" round (check-now-2 on 1f419ba).
import { copyFileSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') { console.error('This is for Windows; on a Mac run run-check-addons.sh as it is.'); process.exit(2); }
if (!process.argv[2]) { console.error('usage: check-addons-win-adapt.mjs <scratch tree>'); process.exit(2); }
const tree = resolve(process.argv[2]), dir = join(tree, '.claude', 'skills', 'verify-ui-change');
if (resolve(tree) === resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..')) { console.error('refusing: that is the clone itself; give a scratch copy'); process.exit(2); }
const CHROME = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean)
  .map((d) => join(d, 'Google', 'Chrome', 'Application', 'chrome.exe')).find(existsSync);
if (!CHROME) { console.error('Chrome is not installed where Windows puts it'); process.exit(2); }
const change = (f, a, b) => {
  const p = join(dir, f), s = readFileSync(p, 'utf8');
  if (!s.includes(a)) { console.error(`${f} no longer has: ${a}\nchange check-addons-win-adapt.mjs to match`); process.exit(2); }
  writeFileSync(p, s.replaceAll(a, () => b));
  console.log(`${f}: ${a.slice(0, 50)}`);
};
change('drive.mjs', "'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'", JSON.stringify(CHROME.replaceAll('\\', '/')));
change('check-addons.mjs', 'await import(`${REPO}/', "await import(`file:///${REPO.replaceAll('\\\\', '/')}/");
// The other page checks import the same way, by one of three names (0.20.7).
for (const f of readdirSync(dir).filter((f) => /^check-.*\.mjs$/.test(f) && f !== 'check-addons.mjs')) {
  const p = join(dir, f), s = readFileSync(p, 'utf8'), n = s.replace(/import\(`\$\{(REPO|DIR|ROOT)\}\//g, (_, v) => `import(\`file:///\${${v}.replaceAll('\\\\', '/')}/`);
  if (n !== s) { writeFileSync(p, n); console.log(`${f}: its imports`); }
}
change('run-check-addons.sh', '$(uptime | sed \'s/.*load averages*: //\')', '$(powershell -NoProfile -Command "(Get-CimInstance Win32_Processor | Measure-Object LoadPercentage -Average).Average")% CPU');
copyFileSync(join(dirname(fileURLToPath(import.meta.url)), 'own-pids-win.sh'), join(dir, 'own-pids.sh'));
console.log('own-pids.sh: own-pids-win.sh');
