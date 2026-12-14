#!/usr/bin/env node
// A load of this run's own, with an end: N lanes, each starting one short node
// process after another (processor, fork and disk), for S seconds. 80 lanes
// read 250 to 330 on this Mac. SIGTERM ends it and everything it started.
//   node load.mjs <lanes> <seconds>
import { spawn } from 'node:child_process';
const [n, s] = process.argv.slice(2).map(Number);
if (!(n > 0 && s > 0)) { console.error('usage: load.mjs <lanes> <seconds>'); process.exit(2); }
const end = Date.now() + s * 1000; const kids = new Set(); let over = false;
const work = "const fs=require('fs');const t=Date.now();let x=0;while(Date.now()-t<3000){for(let i=0;i<2e6;i++)x+=Math.sqrt(i);fs.readdirSync('/usr/bin')}";
const lane = () => { if (over || Date.now() > end) return; const k = spawn(process.execPath, ['-e', work], { stdio: 'ignore' }); kids.add(k); k.on('exit', () => { kids.delete(k); lane(); }); };
for (let i = 0; i < n; i++) lane();
const stop = () => { over = true; for (const k of kids) k.kill('SIGKILL'); process.exit(0); };
process.on('SIGTERM', stop); process.on('SIGINT', stop); setTimeout(stop, s * 1000 + 5000);
