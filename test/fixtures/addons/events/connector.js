// A connector that is told of events and says what it heard, for
// test/addon-host.mjs. Not a model of anything.
//
// It has one tool, `heard`: the event notifications this copy was written
// (how many, the last 120, and the sum of their `dropped`), its pid, and
// when it started. A copy keeps them in memory, so the answer
// is the kept copy's own; any other copy says none.
//
// EVENTS_MODE (the `mode` setting) picks a fault, and EVENTS_AFTER (`after`,
// a time in ms) is when it begins: a copy started before then behaves, so
// the host's own check passes, and one started after does not. A connector
// cannot be told which copy it is, and can read the clock.
//   mute    never answers initialize
//   exit    exits at its start, with a line on stderr
//   leave   answers, and exits when it is written its first event
//   flood   writes short lines without end from its start (and with
//           EVENTS_QUIET=1, which no setting gives, answers nothing)
//   shout   writes to stderr without end from its start, and answers nothing
//   long    writes one line without end from its start, and answers nothing
//   deaf    answers initialize and tools/list, and reads nothing after
//   nap     as deaf for 700 ms, then reads on
//   stay    as good, and does not end when it is asked to (SIGTERM, stdin
//           closed); by itself after 90 s, so none outlives the suite
'use strict';
const MODE = process.env.EVENTS_MODE || '';
const BAD = MODE !== '' && Date.now() >= Number(process.env.EVENTS_AFTER || 0);
const started = Date.now();
const heard = [];
let inits = 0;
let count = 0;
let dropped = 0;
const QUIET = BAD && (MODE === 'long' || MODE === 'shout' || (MODE === 'flood' && process.env.EVENTS_QUIET === '1'));

if (BAD && MODE === 'exit') { process.stderr.write('nothing to do here\n'); process.exit(3); }
if (BAD && MODE === 'stay') { process.on('SIGTERM', () => {}); process.stdin.on('end', () => {}); setInterval(() => {}, 1000); setTimeout(() => process.exit(0), 90000); }
const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
if (BAD && MODE === 'flood') { const line = `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/message', params: { data: 'x'.repeat(200) } })}\n`.repeat(256); const more = () => { while (process.stdout.write(line)); }; process.stdout.on('drain', more); more(); }
if (BAD && MODE === 'shout') { const line = `${'x'.repeat(200)}\n`.repeat(256); const more = () => { while (process.stderr.write(line)); }; process.stderr.on('drain', more); more(); }
if (BAD && MODE === 'long') { const more = () => { while (process.stdout.write('x'.repeat(65536))); }; process.stdout.on('drain', more); more(); }

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
    const line = buffer.slice(0, at).trim();
    buffer = buffer.slice(at + 1);
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (!m || QUIET) continue;
    if (m.id === undefined) {
      if (m.method === 'notifications/orchestratinator/event') { count++; dropped += m.params.dropped || 0; heard.push(m.params); if (heard.length > 120) heard.shift(); if (BAD && MODE === 'leave') process.exit(0); }
      continue;
    }
    if (m.method === 'initialize') { inits++; if (!(BAD && MODE === 'mute')) send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'events', version: '1.0.0' } } }); }
    else if (m.method === 'tools/list') {
      send({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'heard', description: 'What this copy was told.', inputSchema: { type: 'object', properties: {} } }] } });
      // (a timer, or a Node that reads nothing has nothing left to do and ends)
      if (BAD && (MODE === 'deaf' || MODE === 'nap')) { setInterval(() => {}, 1000); process.stdin.pause(); if (MODE === 'nap') setTimeout(() => process.stdin.resume(), 700); }
    } else if (m.method === 'tools/call' && m.params.name === 'heard') send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: `${count} heard` }], structuredContent: { pid: process.pid, started, inits, count, dropped, events: heard } } });
    else send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } });
  }
});
