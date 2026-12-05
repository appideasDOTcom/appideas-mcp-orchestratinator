#!/usr/bin/env node
/**
 * A stand-in for the desktop app's relay hop (contract board.relay), so the
 * board's page can be seen served from a relayed origin before the real
 * service and app exist. Not the app's code: the app's hop is desktop-dev's.
 * It does what the contract says the hop does, and nothing more:
 * strips every inbound credential and relay header, adds the board key, and
 * signs a payload naming one operator as owner, with the origin the browser
 * is on (http://<anything>.localhost:<port>).
 *
 *   node relay-hop.mjs <listen port> <board url> <board key> <relay secret> [name]
 *
 * Streams both ways (SSE, uploads), as an http.request pipe.
 *
 * `POST /__hop/away {"away": true|false}` makes it answer everything else
 * as the service's relay does while a board's computer is off: 503
 * {"error":"board_offline"} (service.tunnel), with nothing sent on. It
 * also counts what it was asked meanwhile: `GET /__hop/away` answers
 * {away, asked: {path: n}} since the last switch (task 397: how hard a
 * page polls a board that is away).
 *
 * `{"license": {"name": "<computer>", "online": true}}` on the same route
 * makes it answer as the service does for an owner reaching a board that
 * does not hold the license (service.tunnel v31, 0.17.8): 403
 * {"error":"license_elsewhere","licensed_board":{id,name,online}}.
 * `{"license": null}` (or any switch without it) clears it.
 */
import http from 'node:http';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

const [port, board, key, secret, name = 'Remote Owner'] = process.argv.slice(2);
// A guest (board.relay v5): HOP_ROLE=guest HOP_OP=<op> HOP_BUILDINGS=<b_…,b_…>.
const ROLE = process.env.HOP_ROLE === 'guest' ? 'guest' : 'owner';
const OP = process.env.HOP_OP ?? (ROLE === 'guest' ? 'op_guest' : 'op_standin');
const BUILDINGS = (process.env.HOP_BUILDINGS ?? '').split(',').filter(Boolean);
// HOP_BUILDINGS_FILE: the card's buildings read at every request, so a check
// can grow or shrink a guest's card mid-run, as the service does (#69).
const buildingsNow = () => {
  if (!process.env.HOP_BUILDINGS_FILE) return BUILDINGS;
  try { return readFileSync(process.env.HOP_BUILDINGS_FILE, 'utf8').trim().split(',').filter(Boolean); } catch { return BUILDINGS; }
};
const target = new URL(board);
const STRIP = /^(x-orch-|x-orchestratinator-|authorization$|cookie$|forwarded$|x-forwarded-|x-channel$|x-agent$|connection$|keep-alive$|te$|upgrade$|proxy-)/i;
// x-channel / x-agent and their aliases pass on an agent's routes only (v5).
const AGENT_ROUTE = /^\/(mcp|api\/ingest)(\/|\?|$)/;
const PASS = /^(x-channel|x-agent|x-orchestratinator-channel|x-orchestratinator-agent)$/i;

let away = false;
let license = null;
let asked = {};
http.createServer((req, res) => {
  if (req.url === '/__hop/away') {
    if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ away, asked })); }
    let body = '';
    req.on('data', (c) => { body += c; });
    return req.on('end', () => {
      try { const b = JSON.parse(body || '{}'); away = b.away === true; license = b.license && typeof b.license === 'object' ? b.license : null; } catch { away = false; license = null; }
      asked = {};
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ away, license }));
    });
  }
  const path = req.url.split('?')[0];
  asked[path] = (asked[path] ?? 0) + 1;
  if (license) { req.resume(); res.writeHead(403, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'license_elsewhere', licensed_board: { id: 'b_licensed', name: license.name ?? null, online: license.online !== false } })); }
  if (away) { req.resume(); res.writeHead(503, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'board_offline', message: 'This board is offline.' })); }
  const headers = {};
  for (const [k, v] of Object.entries(req.headers)) if ((!STRIP.test(k) || (PASS.test(k) && AGENT_ROUTE.test(req.url))) && k !== 'host') headers[k] = v;
  const origin = `http://${req.headers.host}`;
  const raw = Buffer.from(JSON.stringify({ v: 1, op: OP, name, role: ROLE, origin, iat: Date.now(), ...(ROLE === 'guest' ? { buildings: buildingsNow() } : {}) }), 'utf8').toString('base64url');
  headers['x-orchestratinator-key'] = key;
  headers['x-orch-relay'] = raw;
  headers['x-orch-relay-sig'] = createHmac('sha256', secret).update(raw, 'utf8').digest('hex');
  headers.host = target.host;
  const up = http.request({ host: target.hostname, port: target.port, method: req.method, path: req.url, headers }, (r) => {
    res.writeHead(r.statusCode, r.headers);
    r.pipe(res);
  });
  up.on('error', (e) => { if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: `board_unreachable: ${e.message}` })); });
  req.pipe(up);
  res.on('close', () => up.destroy());
}).listen(Number(port), '127.0.0.1', () => console.log(`relay-hop on ${port} → ${board}`));
