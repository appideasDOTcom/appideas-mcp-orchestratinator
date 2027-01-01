#!/usr/bin/env node
/**
 * A board contract as a file in the repo: save it, and publish it from the
 * file. Run from this folder, as the desk this folder is bound as.
 *
 *   node scripts/contract.mjs save <key> [<key>…]     # board → docs/contracts/<key>.json
 *   node scripts/contract.mjs save --all              # every board.* contract on the channel
 *   node scripts/contract.mjs set <key>               # docs/contracts/<key>.json → board
 *   node scripts/contract.mjs diff <key>              # is the file what the board has?
 *   node scripts/contract.mjs diff --all              # every docs/contracts/board.*.json
 *
 * Why it exists (2026-11-30, the phone's meeting contracts):
 * - A contract revised through the set_contract tool is retyped whole.
 *   board.mobile.meetings is 10 KB and went through six versions in a day,
 *   each a full resend through the model to change a paragraph, and three
 *   of them only corrected a status line. Edit the file, run `set`.
 * - The board is not the repo. The app's board was restored from an older
 *   backup once (CLAUDE.md, "The clear of 2026-11-20") and every contract
 *   on two channels had to be written again from memory. board.relay and
 *   board.files have hand-kept copies in docs/service; nothing the phone
 *   builds to had one. The file is that copy, byte for byte what was set.
 *
 * It speaks to the board as an MCP client, with the binding Claude Code
 * holds for this folder (local scope in ~/.claude.json, else .mcp.json), so
 * a `set` is recorded as this desk's, exactly as the tool's is. The key is
 * read and sent, never printed. No `channel` or `agent` is passed to a
 * tool: the binding's headers name them (CLAUDE.md, Conventions).
 *
 * **This repo is public, and a contract is not always ours to publish.**
 * `--all` saves the board's own (`board.*`) and nothing else: the channel
 * also carries other lanes' contracts (the service's, the phone's plan,
 * membership's), which name where we test and are theirs to keep. A key
 * named outright is saved whatever it is, and `save` says so when a value
 * reads like it names a test location or a credential: look before it is
 * left in the tree (costmo, 2026-11-28: nothing of the service or where we
 * test is published until his go).
 *
 * `diff` on a file that differs also says which commit's copy of the file
 * the board holds, so a board that is only behind is told from one somebody
 * set by hand. At 0.20.9 the board still held 0.19.11's two phone contracts:
 * 0.20.7 had changed a file and nobody ran `set`, and it was found by
 * copying files aside. Run `diff --all` at every release, whatever the
 * round changed.
 *
 * The file holds the value alone, pretty-printed. A string contract is
 * saved as a JSON string. `set` refuses a file that is not JSON.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const DIR = join(process.cwd(), 'docs', 'contracts');
const [cmd, ...keys] = process.argv.slice(2);

function binding() {
  const cwd = resolve(process.cwd());
  let b = null;
  // A second session in this folder (coordinator-2) is bound by a file of its
  // own (host/seats.js), which its Claude Code names here; the folder may
  // have no binding left when the first session's desk has been closed.
  if (process.env.ORCH_DESK_CONFIG) { try { b = JSON.parse(readFileSync(process.env.ORCH_DESK_CONFIG, 'utf8')).mcpServers ?? null; } catch { /* none */ } }
  if (!b || !Object.keys(b).length) try { b = JSON.parse(readFileSync(join(homedir(), '.claude.json'), 'utf8')).projects?.[cwd]?.mcpServers ?? null; } catch { /* none */ }
  if (!b || !Object.keys(b).length) { try { b = JSON.parse(readFileSync(join(cwd, '.mcp.json'), 'utf8')).mcpServers ?? null; } catch { /* none */ } }
  const s = b ? Object.values(b).find((x) => /\/mcp$/.test(x?.url ?? '') && x.headers) : null;
  if (!s) throw new Error(`no board binding for ${cwd} (local scope in ~/.claude.json, or .mcp.json)`);
  const expand = (v) => String(v).replace(/\$\{([A-Z0-9_]+)(?::-([^}]*))?\}/g, (_, n, d) => process.env[n] ?? d ?? '');
  return { url: s.url, headers: Object.fromEntries(Object.entries(s.headers).map(([k, v]) => [k, expand(v)])) };
}

async function client() {
  const { url, headers } = binding();
  const h = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers };
  const init = await fetch(url, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'contract.mjs', version: '1' } } }) });
  await init.text();
  if (!init.ok) throw new Error(`the board at ${url} answered ${init.status} to initialize`);
  const sid = init.headers.get('mcp-session-id');
  const hs = { ...h, 'mcp-session-id': sid };
  await fetch(url, { method: 'POST', headers: hs, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) }).then((x) => x.text());
  let id = 1;
  const call = async (name, args = {}) => {
    const r = await fetch(url, { method: 'POST', headers: hs, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }) });
    const text = await r.text();
    const data = text.includes('data:') ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join('') : text;
    const j = JSON.parse(data);
    if (j.error) throw new Error(`${name}: ${j.error.message ?? JSON.stringify(j.error)}`);
    return JSON.parse(j.result.content[0].text);
  };
  const close = () => fetch(url, { method: 'DELETE', headers: hs }).catch(() => {});
  return { call, close, url, who: `${headers['X-Channel'] ?? headers['x-channel']}/${headers['X-Agent'] ?? headers['x-agent']}` };
}

const fileOf = (key) => join(DIR, `${key}.json`);
const pretty = (v) => `${JSON.stringify(v, null, 2)}\n`;

/** The newest commit whose copy of the key's file is `value`, as {sha, date}, or null. */
function commitOf(key, value) {
  const rel = `docs/contracts/${key}.json`;
  const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  let commits = [];
  try { commits = git('log', '--format=%h %ad', '--date=short', '--', rel).trim().split('\n').filter(Boolean); } catch { return null; }
  for (const line of commits) {
    const [sha, date] = line.split(' ');
    try { if (pretty(JSON.parse(git('show', `${sha}:${rel}`))) === pretty(value)) return { sha, date }; } catch { /* not in that commit, or not JSON there */ }
  }
  return null;
}

async function main() {
  if (!['save', 'set', 'diff'].includes(cmd) || !keys.length) {
    console.error('usage: contract.mjs save <key>… | save --all | set <key> | diff <key>… | diff --all');
    process.exit(2);
  }
  const c = await client();
  try {
    if (cmd === 'save') {
      let list = keys;
      if (keys[0] === '--all') {
        const all = await c.call('get_contract', {});
        list = (all.entries ?? all.contracts ?? []).map((e) => e.key).filter((k) => /^board\./.test(k));
      }
      mkdirSync(DIR, { recursive: true });
      for (const key of list) {
        const got = await c.call('get_contract', { key });
        if (!got.entry) { console.log(`${key}: not on ${c.who}'s channel`); continue; }
        writeFileSync(fileOf(key), pretty(got.entry.value));
        if (/ngrok|https?:\/\/(?!127\.0\.0\.1|localhost|app\.orchestratinator\.com)[a-z0-9.-]+\.[a-z]{2,}|\b[\w.+-]+@[\w-]+\.[a-z]{2,}\b|pk_live|sk_live/i.test(JSON.stringify(got.entry.value))) {
          console.log(`  ! ${key} names an address, an email or a key. This repo is public: read docs/contracts/${key}.json before it is left in the tree.`);
        }
        console.log(`${key}: v${got.entry.version} (${got.entry.updated_by}, ${got.entry.updated_at}) → docs/contracts/${key}.json`);
      }
    } else if (cmd === 'diff') {
      const list = keys[0] === '--all' ? readdirSync(DIR).filter((f) => /^board\..*\.json$/.test(f)).map((f) => f.slice(0, -5)).sort() : keys;
      for (const key of list) {
        const got = await c.call('get_contract', { key });
        const mine = existsSync(fileOf(key)) ? readFileSync(fileOf(key), 'utf8') : null;
        const same = mine != null && got.entry && pretty(got.entry.value) === pretty(JSON.parse(mine));
        // Which file the board holds: behind is safe to set over, and what no
        // commit has is somebody's own words, to be read before it is replaced.
        const at = mine != null && got.entry && !same ? commitOf(key, got.entry.value) : null;
        const whose = at ? `, set ${String(got.entry.updated_at).slice(0, 10)} by ${got.entry.updated_by}: the file as of ${at.sha} (${at.date})` : `, set ${String(got.entry?.updated_at).slice(0, 10)} by ${got.entry?.updated_by}: NO commit's file, read it before a set replaces it`;
        console.log(`${key}: ${mine == null ? 'no file' : !got.entry ? 'not on the board' : same ? `same as the board's v${got.entry.version}` : `DIFFERS from the board's v${got.entry.version}${whose}`}`);
        if (!same) process.exitCode = 1;
      }
    } else {
      for (const key of keys) {
        if (!existsSync(fileOf(key))) throw new Error(`no docs/contracts/${key}.json to publish`);
        const value = JSON.parse(readFileSync(fileOf(key), 'utf8'));
        const before = await c.call('get_contract', { key });
        if (before.entry && pretty(before.entry.value) === pretty(value)) { console.log(`${key}: the board already has this (v${before.entry.version}); nothing set`); continue; }
        const r = await c.call('set_contract', { key, value });
        console.log(`${key}: set as v${r.version} by ${r.updated_by} on ${c.url}`);
      }
    }
  } finally { await c.close(); }
}
main().catch((e) => { console.error(`contract.mjs: ${e.message}`); process.exit(1); });
