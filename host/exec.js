/**
 * One program run to its end, or to its limit and no further.
 *
 * Node's execFile with a `timeout` only asks the program to stop (SIGTERM)
 * and then waits for it to end, however long that takes. Measured on Node
 * 24: a `ps` that ignored the signal held a 5 s limit for 21 s, and a
 * `claude auth status` a 300 ms one for 30 s (QA, 0.14.5; host/auth.js has
 * its own). The host does one piece of work at a time, so a program that
 * will not stop held every message behind it, with nothing in the log. Seen
 * once (2026-12-13, at a load of about 100): a desk being reopened stood for
 * 45 s and more, its Claude Code never started. Which program held it was
 * not read; this is every one the work line waits on.
 *
 * So at the limit the program is asked to stop, GRACE_MS later it is killed,
 * and the caller is answered then whether it has gone or not. The answer is
 * promisify(execFile)'s: `{ stdout, stderr }`, or a rejection with `killed`.
 */
import { execFile } from 'node:child_process';
import { basename } from 'node:path';
import { warn } from './log.js';

const GRACE_MS = 1000;

export function bounded(file, args = [], { timeout = 0, graceMs = GRACE_MS, ...opts } = {}) {
  return new Promise((resolve, reject) => {
    let done = false;
    let asked = null;
    let forced = null;
    const end = (fn, v) => { if (done) return; done = true; clearTimeout(asked); clearTimeout(forced); fn(v); };
    const child = execFile(file, args, opts, (err, stdout, stderr) => {
      if (err) end(reject, Object.assign(err, { stdout, stderr })); else end(resolve, { stdout, stderr });
    });
    if (!timeout) return;
    asked = setTimeout(() => {
      child.kill('SIGTERM');
      forced = setTimeout(() => {
        if (done) return;
        child.kill('SIGKILL');
        child.stdout?.destroy();
        child.stderr?.destroy();
        child.unref();
        warn(`${basename(file)} had not ended ${graceMs} ms after it was stopped at its ${timeout} ms limit; going on without it`);
        end(reject, Object.assign(new Error(`${basename(file)} did not answer within ${timeout} ms`), { killed: true, code: null, signal: 'SIGKILL', stdout: '', stderr: '' }));
      }, graceMs);
    }, timeout);
  });
}
