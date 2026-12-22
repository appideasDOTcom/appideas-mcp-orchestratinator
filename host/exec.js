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
 *
 * A program that has exited 0 while something it started still holds its
 * output open is answered with what it printed, at the limit (QA, 0.19.2
 * review, measured). execFile waits for the pipes to close and they never
 * do, and the forced end had answered such a program as failed with no
 * output, where execFile alone answered with what was read: a `claude mcp
 * add` like that would read as timed out with its entry written.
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
    // What the program said and how it ended, for an answer at the limit.
    let exitCode = null;
    const read = { stdout: [], stderr: [] };
    child.once('exit', (code) => { exitCode = code; });
    child.stdout?.on('data', (d) => read.stdout.push(d));
    child.stderr?.on('data', (d) => read.stderr.push(d));
    const text = (parts) => (parts.every((p) => typeof p === 'string') ? parts.join('') : Buffer.concat(parts.map((p) => Buffer.from(p))));
    const answerExited = () => {
      if (done || exitCode !== 0) return false;
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref();
      warn(`${basename(file)} exited 0, but its output was still held open at its ${timeout} ms limit; going on with what it printed`);
      end(resolve, { stdout: text(read.stdout), stderr: text(read.stderr) });
      return true;
    };
    asked = setTimeout(() => {
      if (answerExited()) return;
      child.kill('SIGTERM');
      forced = setTimeout(() => {
        if (done || answerExited()) return;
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
