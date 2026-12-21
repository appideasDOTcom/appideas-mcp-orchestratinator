// Low 3 staging (QA 15153): Node will not start with SystemRoot at a folder
// with no Windows in it (CSPRNG assertion), so only the desk-job helper's
// PowerShell is pointed where host/deskjob.js's powershell() would point
// with SystemRoot=Q_FAKEROOT_DIR. Everything else spawns as it does.
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const cp = require('node:child_process');
const real = cp.spawn;
const fake = join(process.env.Q_FAKEROOT_DIR, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
cp.spawn = function (file, args, ...rest) {
  if (/WindowsPowerShell\\v1\.0\\powershell\.exe$/i.test(String(file)) && Array.isArray(args) && args.includes('-EncodedCommand')) {
    console.log(`[preload] desk-job helper spawned as ${fake}`);
    file = fake;
  }
  return real.call(this, file, args, ...rest);
};
syncBuiltinESMExports();
