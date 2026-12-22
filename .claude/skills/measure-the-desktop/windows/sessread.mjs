// sessread.mjs <sessions dir> : each <pid>.json with its sessionId and procStart, against the process now on that pid.
import { readdirSync, readFileSync, statSync } from 'node:fs'; import { join } from 'node:path'; import { execFileSync } from 'node:child_process';
const dir = process.argv[2]; let names = []; try { names = readdirSync(dir).filter((n) => /^\d+\.json$/.test(n)); } catch (e) { console.log('no folder: ' + e.code); process.exit(0); }
if (!names.length) console.log(`${new Date().toISOString()} ${dir}: empty`);
for (const n of names) {
  const f = join(dir, n); let d = {}; try { d = JSON.parse(readFileSync(f, 'utf8')); } catch { console.log(n + ': unreadable'); continue; }
  const born = Number(d.procStart); const bornIso = born > 0 ? new Date(born / 1e4 - 11644473600000).toISOString() : '-';
  let now = ''; try { now = execFileSync('powershell.exe', ['-NoProfile', '-Command', `$p=Get-Process -Id ${d.pid} -ErrorAction SilentlyContinue; if ($p) { '{0} {1}' -f $p.ProcessName, $p.StartTime.ToUniversalTime().ToString('o') } else { 'gone' }`], { encoding: 'utf8', windowsHide: true }).trim(); } catch { now = 'gone'; }
  console.log(`${new Date().toISOString()} ${n}: session ${d.sessionId} cwd ${d.cwd} kind ${d.kind ?? '-'} procStart ${bornIso} | pid now: ${now} | file written ${statSync(f).mtime.toISOString()}`);
}
