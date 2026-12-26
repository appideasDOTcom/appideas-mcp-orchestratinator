#!/usr/bin/env node
/**
 * One sign-in per service for a whole round, so costmo presses once and the
 * lanes can read the real tools and run on real data while costmo is away.
 * It is the host's own sign-in (host/addon-signin.js) and its own file store,
 * so a scratch host given the same file is signed in too.
 *
 *   node round-signins.mjs signin <folder> <id>…       opens each service's page. ASK COSTMO FIRST, by dialog
 *   node round-signins.mjs state  <folder>             who is signed in; asks no service
 *   node round-signins.mjs tools  <folder> <id> <out.json>
 *   node round-signins.mjs call   <folder> <id> <tool> '<json>'    a real call, on real data
 *   node round-signins.mjs forget <folder> <id>…       signed out here and at the service. The round's last step
 *
 * <folder> is outside every repository, mode 0700: it holds sign-ins. Its
 * file is addon-secrets.json, 0600. No token is ever printed.
 *
 * ONE HOLDER AT A TIME. A refresh token changes at each use, and many
 * services end the whole sign-in when an old one comes back. So a lock is
 * held for each run of this, and while a scratch host runs on the file
 * nothing here may (`<folder>/HOST` says so: whoever starts that host makes
 * the file and removes it after).
 *
 * NEVER A FIRST ADD ON THIS FOLDER. A host that has no note of where an
 * add-on came from forgets what it finds kept for it, and that signs costmo
 * out at the service (copyIn in host/addons.js; one revoke call, measured by
 * desktop-dev on the stand-in service, 2026-12-26). So does Remove, a new
 * Sign in, and an Add from another source. The order that takes nothing back:
 * add the add-ons on a host with a data folder of its own and no sign-ins,
 * stop it, start it again with that data folder and this file, and press only
 * calls. No symlink to the file either: the store saves by a rename.
 *
 * AN ADD-ON'S OWN SCOPES. The list below asks for every scope a service has, so
 * a scope its manifest forgot can't show on it. Before a listing, one more
 * sign-in as the manifest asks, in a folder of its own, and each tool once:
 *   ORCH_ROUND_MANIFEST=<addon.json> node round-signins.mjs signin <other folder> <id>
 * with the variable set for every later call on that folder too.
 *
 * ORCH_OPEN_URL=file:<path> writes the addresses there and opens nothing:
 * the rehearsal.
 */
import { existsSync, mkdirSync, rmdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SignIn } from '../../../host/addon-signin.js';
import { fileStore } from '../../../host/addon-secrets.js';
import { talk } from '../../../host/addon-remote.js';
import { openUrl } from '../../../host/open-url.js';

/** Each service as its add-on's manifest names it, with every scope its server listed on 2026-12-26 (service-facts.mjs). */
const SERVICES = {
  sentry: { name: 'Sentry', url: 'https://mcp.sentry.dev/mcp', sites: ['sentry.dev', 'sentry.io'], scopes: 'org:read project:write team:write event:write alerts:write dashboard:read dashboard:write saved_query:read saved_query:write' },
  notion: { name: 'Notion', url: 'https://mcp.notion.com/mcp', sites: ['notion.com'], scopes: 'default' },
  canva: { name: 'Canva', url: 'https://mcp.canva.com/mcp', sites: ['canva.com'], scopes: 'profile:read design:meta:read design:content:write design:content:read folder:read folder:write brandtemplate:content:read brandtemplate:meta:read brandtemplate:content:write comment:write comment:read asset:read asset:write brandkit:read help:answers:read help:answers:write' },
  linear: { name: 'Linear', url: 'https://mcp.linear.app/mcp', sites: ['linear.app'], scopes: 'read write' },
};
const own = process.env.ORCH_ROUND_MANIFEST ? JSON.parse(readFileSync(process.env.ORCH_ROUND_MANIFEST, 'utf8')) : null;
const manifestOf = (id) => {
  if (own?.id === id) return { id, name: own.name, sites: own.sites, server: { type: 'remote', url: own.server.url, scopes: own.server.scopes } };
  const s = SERVICES[id];
  if (!s) { console.error(`no service "${id}": ${Object.keys(SERVICES).join(' ')}`); process.exit(2); }
  return { id, name: s.name, sites: s.sites, server: { type: 'remote', url: s.url, scopes: s.scopes.split(' ') } };
};

const [what, folder, ...rest] = process.argv.slice(2);
if (!['signin', 'state', 'tools', 'call', 'forget'].includes(what) || !folder) { console.error('usage: round-signins.mjs signin|state|tools|call|forget <folder> …'); process.exit(2); }
const dir = resolve(folder), lock = `${dir}/lock`;
mkdirSync(dir, { recursive: true, mode: 0o700 });
if (statSync(dir).mode & 0o077) { console.error(`${dir} can be read by others: chmod 700`); process.exit(2); }
if (existsSync(`${dir}/HOST`)) { console.error(`a scratch host holds these sign-ins (${dir}/HOST)`); process.exit(3); }
for (let i = 0; ; i++) {
  try { mkdirSync(lock); break; } catch (err) { if (err.code !== 'EEXIST' || i >= 600) { console.error(`the lock ${lock} is held (${err.code})`); process.exit(3); } }
  await new Promise((ok) => { setTimeout(ok, 200); });
}
const free = () => { try { rmdirSync(lock); } catch { /* gone already */ } };
process.on('exit', free);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(1));

const signIn = new SignIn({ secrets: fileStore(`${dir}/addon-secrets.json`), openUrl: (u) => openUrl(u), log: console.log, warn: console.log });
const LIMIT = 120_000;
// The access token outlives a run of this, beside the sign-ins it came from
// and as private. Without it every call was a renewal, and Canva answered 429
// after about 20 in six minutes (canva-addon, 2026-12-26). A host keeps its
// own in memory and has no such need.
const liveFile = `${dir}/live.json`;
const live = (() => { try { return JSON.parse(readFileSync(liveFile, 'utf8')); } catch { return {}; } })();
const use = (id) => { if (live[id]?.until > Date.now()) signIn.entry(id).live = live[id]; };
const keep = (id) => { const l = signIn.entry(id).live; if (l) live[id] = l; else delete live[id]; writeFileSync(liveFile, JSON.stringify(live), { mode: 0o600 }); };

if (what === 'state') {
  for (const id of Object.keys(SERVICES)) console.log(id.padEnd(8), await signIn.state(id, manifestOf(id)));
} else if (what === 'signin') {
  // One page after the other: four at once are four tabs with no order.
  for (const id of rest) {
    const r = await signIn.start(id, manifestOf(id));
    if (!r.ok) { console.log(id, 'NOT OPENED', r.error, r.host ?? ''); continue; }
    console.log(id, 'page open');
    const end = await r.done;
    console.log(id, end.ok ? 'SIGNED IN' : `ENDED ${end.error}`);
  }
} else if (what === 'tools') {
  const [id, out] = rest, manifest = manifestOf(id);
  use(id);
  const tools = await talk({ id, manifest, signIn }, LIMIT, async (c) => {
    const all = []; let cursor;
    do { const m = await c.request('tools/list', cursor ? { cursor } : undefined); if (m.error) throw new Error(JSON.stringify(m.error)); all.push(...m.result.tools); cursor = m.result.nextCursor; } while (cursor);
    return all;
  });
  keep(id);
  if (!Array.isArray(tools)) { console.log(tools); process.exitCode = 1; } else {
    writeFileSync(out, `${JSON.stringify(tools, null, 1)}\n`, { mode: 0o600 });
    console.log(`${tools.length} tools in ${out}: ${tools.map((t) => t.name).join(' ')}`);
  }
} else if (what === 'call') {
  const [id, name, args = '{}'] = rest;
  use(id);
  const r = await talk({ id, manifest: manifestOf(id), signIn }, LIMIT, (c) => c.request('tools/call', { name, arguments: JSON.parse(args) }));
  keep(id);
  console.log(JSON.stringify(r, null, 1));
  if (!r.result || r.result.isError) process.exitCode = 1;
} else {
  for (const id of rest) { keep(id); const r = await signIn.forget(id); console.log(id, r.ok ? 'signed out here' : `NOT signed out here: ${r.error}`, (await r.revoked) ? 'and at the service' : 'but the service did not confirm it: costmo ends it in the service\'s own settings'); }
}
// (a sign-in's address answers a late tab for a minute; nobody here needs it)
free();
process.exit(process.exitCode ?? 0);
