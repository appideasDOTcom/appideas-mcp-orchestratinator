// Loaded into a scratch board or host: every request it makes is written down (origin and path), and one that is not to 127.0.0.1 is refused here, so no service is asked anything.
import { appendFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
const LOG = process.env.OR5_NET_LOG;
const note = (how, u) => { let local = false; let said = String(u); try { const x = new URL(String(u)); local = x.hostname === '127.0.0.1'; said = `${x.origin}${x.pathname}`; } catch { /* as given */ } if (LOG && !(local && process.env.OR5_NET_LOCAL !== '1')) appendFileSync(LOG, `${new Date().toISOString()} ${process.pid} ${how} ${local ? 'local' : 'REFUSED'} ${said}\n`); return local; };
const real = globalThis.fetch;
globalThis.fetch = (input, init) => { const u = typeof input === 'string' || input instanceof URL ? input : input.url; if (!note('fetch', u)) return Promise.reject(new TypeError('fetch failed (or5 proof: not 127.0.0.1)')); return real(input, init); };
for (const [mod, scheme] of [[http, 'http'], [https, 'https']]) for (const fn of ['request', 'get']) {
  const was = mod[fn];
  mod[fn] = function (...a) { const o = a[0]; const u = typeof o === 'string' || o instanceof URL ? String(o) : `${scheme}://${o?.hostname ?? o?.host ?? 'localhost'}${o?.path ?? ''}`; if (!note(`${scheme}.${fn}`, u.replace('://localhost', '://127.0.0.1'))) throw new Error('or5 proof: not 127.0.0.1'); return was.apply(this, a); };
}
syncBuiltinESMExports();
