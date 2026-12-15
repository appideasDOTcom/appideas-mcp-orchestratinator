// What a browser does with an answer the page never reads (0.19.3): whether
// it is listed as finished (performance entries), and whether it holds one of
// the six connections a page has to one server. Its own small server and
// Chrome; about twenty seconds; nothing of the board is started.
//
//   node --experimental-websocket unread-answers.mjs [port=9251] [cdpPort=9651]
//
// Read on 2026-12-15: with no header every answer is finished, large or not.
// With no-store a small one is never listed and holds nothing; six of 3 MB
// hold all six connections, and the next request waits for good.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

const [port = '9251', cdp = '9651'] = process.argv.slice(2);
process.env.ORCH_CDP_PORT = cdp;
const { open } = await import(new URL('./drive.mjs', import.meta.url).href);
let hits = 0;
const server = createServer((q, r) => {
  if (q.url === '/') { r.setHeader('content-type', 'text/html'); return r.end('<title>unread</title>'); }
  hits++;
  if (q.url.includes('nostore')) r.setHeader('cache-control', 'no-store');
  r.setHeader('content-type', 'application/json');
  return r.end(JSON.stringify({ p: 'x'.repeat(q.url.includes('big') ? 3_000_000 : 20) }));
});
await new Promise((ok, no) => { server.once('error', no); server.listen(Number(port), ok); });
const base = `http://localhost:${port}/`;
const page = await open({ base });
// The one that holds every connection is last: nothing loads after it.
for (const [name, path] of [['small', 'small'], ['small, no-store', 'small-nostore'], ['3 MB', 'big'], ['3 MB, no-store', 'big-nostore']]) {
  await page.goto(base); hits = 0;
  await page.evalJs(`(() => { window.__k = 0; for (let i = 0; i < 20; i++) fetch('/${path}?' + i).then(() => window.__k++).catch(() => {}); return 1; })()`);
  await sleep(1500);
  const next = await page.evalJs(`Promise.race([fetch('/last').then((x) => x.text()).then(() => 'answered'), new Promise((r) => setTimeout(() => r('still waiting after 4 s'), 4000))])`);
  const answered = await page.evalJs('window.__k');
  const listed = await page.evalJs(`performance.getEntriesByType('resource').filter((e) => e.name.includes('/${path}?')).length`);
  console.log(`${name}: 20 asked, ${answered} answered, ${listed} listed as finished, the next request: ${next}`);
}
server.closeAllConnections(); server.close();
await new Promise((r) => spawn('pkill', ['-f', `remote-debugging-port=${cdp}( |$)`], { stdio: 'ignore' }).once('exit', r));
process.exit(0);
