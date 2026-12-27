// OR-5 M2: raw stream-JSON records of real Claude Code, several turns in one session.
// Scratch only. Sends no /model, no /effort, no control request that sets anything.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { appendFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const OUT = process.argv[2];
const PROMPTS = [
  'Use the Read tool to read the file note.txt in the current folder, then reply with exactly its one word.',
  'Use the Agent (Task) tool once: start a general-purpose subagent whose prompt is "Read note.txt in the current folder and reply with its one word". Then reply with exactly that word.',
  'Reply with exactly: OK',
];
writeFileSync(OUT, '');
const t0 = Date.now();
const child = spawn('claude', ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
  '--permission-prompt-tool', 'stdio', '--replay-user-messages', '--model', 'haiku'], { stdio: ['pipe', 'pipe', 'pipe'] });
console.log('pid', child.pid);
let n = 0;
const send = () => {
  child.stdin.write(JSON.stringify({ type: 'user', uuid: randomUUID(), message: { role: 'user', content: PROMPTS[n] } }) + '\n');
  n++;
};
child.stderr.on('data', (d) => appendFileSync(OUT + '.stderr', d));
createInterface({ input: child.stdout }).on('line', (l) => {
  let r; try { r = JSON.parse(l); } catch { return; }
  appendFileSync(OUT, JSON.stringify({ t: Date.now() - t0, r }) + '\n');
  console.log(Date.now() - t0, r.type, r.subtype ?? r.state ?? '');
  if (r.type === 'control_request' && r.request?.subtype === 'can_use_tool') {
    // allow, as a person pressing Allow would
    child.stdin.write(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: r.request_id, response: { behavior: 'allow', updatedInput: r.request.input } } }) + '\n');
  }
  if (r.type === 'result') {
    if (n < PROMPTS.length) send();
    else setTimeout(() => child.stdin.end(), 3000);
  }
});
child.on('exit', (c) => { console.log('exit', c, Date.now() - t0); });
setTimeout(() => { console.log('timeout, ending pid', child.pid); child.kill('SIGTERM'); }, 240000).unref();
send();
