// Add-ons, the board's half (0.20; contract board.addons, and
// docs/contracts/board.addons.json is the words these rows hold it to).
// The manifest's validator row by row, then a real board on a scratch
// database with a stand-in for the host: it speaks to the real /api/host/*
// routes and answers `addon` work as the real one does, so every route
// here is the one a page calls and every event the one a host sends.
//   npm run test:addons
import './../src/node-floor.js';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { createHash, createHmac } from 'node:crypto';
import { crc32, createDeflateRaw, deflateRawSync } from 'node:zlib';
import Database from 'better-sqlite3';
import express from 'express';
import { mkdirSync, rmSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { MANIFEST_VERSION, validateManifest, everydayOf, runsUnasked, saysOf, envOf, needsOf, hostOfSite, siteCovers, strictFaults } from '../src/addon-manifest.js';
import { createAddons, canOf, addonTool, versionAtLeast, needsBoard, ADDONS_SINCE, viewHtml, VIEW_CSP, cleanState, cleanSignInError } from '../src/addons.js';
import { openDb, makeStore } from '../src/db.js';
import { FILE_MOST, FILE_MOST_ENTRIES, readZip, addonOf, sumOf } from '../src/addon-file.js';
import { LIST_BASE, LIST_PAGE, LIST_KEEP_MS, LIST_MOST, LIST_WAIT_MS, ARCHIVE_MOST, listBase, listEntry, iconInOrder, createAddonList, createDailyRead, LIST_EVERY_MS, LIST_RETRY_MS } from '../src/addon-list.js';

// No row here asks the public list anything: every board and every reader
// below is given a stand-in on 127.0.0.1 by name, and a name left in this
// process's own environment is not one of them.
delete process.env.ORCH_ADDONS_LIST;

const PORT = Number(process.env.ADDONS_TEST_PORT ?? 8907);
const KEY = 'addons-suite-key';
const RELAY = 'd'.repeat(64);
const DB = `./data/addons-${process.pid}.db`;
// The work record's rows have a board of their own, on a database no row above has written to.
const DB2 = `./data/addons-work-${process.pid}.db`;
const DB3 = `./data/addons-work-unit-${process.pid}.db`;
const B = `http://127.0.0.1:${PORT}`;
const PKG = JSON.parse(readFileSync('package.json', 'utf8'));
// How long the board waits on a host here (35 s when it ships): a row about
// a silent host waits this long, so it is short, and far longer than the
// stand-in takes to answer.
const WAIT_MS = 4000;

let failures = 0;
const assert = (cond, msg, extra = '') => { console.log(`  ${cond ? '✓' : '✗'} ${msg}${cond || !extra ? '' : `  (${extra})`}`); if (!cond) failures++; };
const eq = (a, b, msg) => { const ok = JSON.stringify(a) === JSON.stringify(b); assert(ok, ok ? msg : `${msg}\n      got  ${JSON.stringify(a)}\n      want ${JSON.stringify(b)}`); };

/* ───────────────────────── the validator ───────────────────────── */

const MAN = (over = {}) => ({
  manifest_version: 1, id: 'sample', name: 'Sample', version: '1.0.0', description: 'A sample add-on.', author: { name: 'APPideas' },
  icon: 'icon.svg', sites: ['example.com'],
  user_config: {
    site: { type: 'string', title: 'Site', required: true },
    token: { type: 'string', title: 'Token', sensitive: true, required: true },
    limit: { type: 'number', title: 'Limit', default: 10 },
  },
  server: { type: 'node', entry_point: 'connector.js', mcp_config: { env: { SITE: 'https://${user_config.site}', TOKEN: '${user_config.token}', LIMIT: '${user_config.limit}' } }, tools: ['search', 'check'], check_tool: 'check' },
  view: { entry_point: 'view.html', scope: 'floor' },
  ...over,
});
const SIZES = { connector: 2000, view: 900, icon: 300 };
const x = (n, c = 'a') => c.repeat(n);
/** What makes a manifest one that is signed in to: its tools are a service's own, and it has no program, no setting and no window. */
const REMOTE = { sites: ['example.com'], server: { type: 'remote', url: 'https://mcp.example.com/v2/mcp?tools=all', scopes: ['offline_access'], tools: ['getJiraIssue', 'discover'] }, user_config: undefined, view: undefined };
const setting = (over) => ({ user_config: { k: { type: 'string', title: 'K', ...over } }, server: { type: 'node', entry_point: 'c.js', tools: ['t'] } });
const server = (over) => ({ server: { type: 'node', entry_point: 'c.js', tools: ['t'], ...over } });
/** What a manifest that reads, stores or is told of events has to say it needs (0.20.3). */
const NEW = { compatibility: { orchestratinator: '>=0.20.3' } };

console.log('the manifest: what is taken');
{
  const v = validateManifest(MAN(), SIZES);
  assert(v.ok === true && MANIFEST_VERSION === 1, 'a whole manifest with its three files is taken', v.fault);
  eq(Object.keys(v.manifest), ['manifest_version', 'id', 'name', 'version', 'description', 'author', 'icon', 'sites', 'user_config', 'server', 'view'], 'and comes back with the fields this version knows, in one order');
  const extra = validateManifest({ ...MAN(), homepage: 'x', author: { name: 'A', email: 'e' }, view: { entry_point: 'view.html', scope: 'board', width: 3 } }, SIZES);
  eq([extra.ok, 'homepage' in extra.manifest, extra.manifest.author, extra.manifest.view], [true, false, { name: 'A' }, { entry_point: 'view.html', scope: 'board' }], 'a field it does not know is dropped, not refused');
  eq(strictFaults({ ...MAN({ license: 'MIT' }), homepage: 'x', author: { name: 'A', email: 'e' } }), ['homepage is not a field of manifest_version 1.', 'author.email is not a field of manifest_version 1.'], 'and named by the list\'s validator, each by its path');
  assert(strictFaults(MAN()).some((f) => /^license is missing/.test(f)) && strictFaults(MAN({ license: 'Proprietary' })).some((f) => /is not one of the SPDX ids/.test(f)) && !strictFaults(MAN({ license: 'GPL-3.0-only' })).length, 'the list wants a licence from its own list; a folder needs none');
  // Order: as the manifest writes it, through the validator.
  const keys = ['zeta', 'alpha', 'Mid-1', 'b_2', 'a1'];
  const ordered = validateManifest(MAN({ user_config: Object.fromEntries(keys.map((k) => [k, { type: 'string', title: 'T' }])), server: server({}).server }), SIZES);
  eq(Object.keys(ordered.manifest.user_config), keys, 'settings keep the order the manifest writes them in');
  // 0.20.3 took each of these, and an add-on that is on a computer already goes on being one.
  const soft = 'Co\u00adop';
  const before = MAN({ id: 'nul', name: soft, description: soft, author: { name: soft }, license: soft, user_config: { k: { type: 'string', title: soft, description: soft, options: [soft], help_label: soft } }, server: server({ entry_point: 'aux.js' }).server, view: { entry_point: 'con.html', scope: 'board' } });
  const was = validateManifest(before, SIZES, { held: true });
  eq([was.ok, was.fault ?? null, was.manifest?.id, was.manifest?.server?.entry_point, validateManifest(before, SIZES).ok], [true, null, 'nul', 'aux.js', false], 'what an earlier version took is read, once it is held, in every line the later rules are on; and is refused at an add');
  eq([validateManifest(MAN({ name: 'a\nb' }), SIZES, { held: true }).ok, validateManifest(MAN({ id: 'A' }), SIZES, { held: true }).ok, validateManifest(MAN(server({ entry_point: '../c.js' })), SIZES, { held: true }).ok], [false, false, false], 'and every rule it was taken under still holds');
}

console.log('\nthe manifest: each limit, one that is taken and one that is refused');
{
  const rows = [
    // [what, an accepted change, a refused change, the fault's words]
    ['manifest_version 1', {}, { manifest_version: 2 }, /^manifest_version is not 1\.$/],
    ['an id of 24', { id: x(24) }, { id: x(25) }, /^id is not lower case letters/],
    ['an id with a hyphen and a digit, starting with a letter', { id: 'a-1' }, { id: '1a' }, /^id is not lower case/],
    ['an id in lower case', { id: 'jira' }, { id: 'Jira' }, /^id is not lower case/],
    ['an id that is not the board\'s own name', { id: 'orchestratinator-x' }, { id: 'orchestratinator' }, /^id cannot be "orchestratinator"\.$/],
    ['an id that only begins as a device', { id: 'com10' }, { id: 'com1' }, /^id is a name Windows keeps for a device\.$/],
    ['and one with a device in it', { id: 'aux-2' }, { id: 'aux' }, /^id is a name Windows keeps for a device\.$/],
    ['a name of 40', { name: x(40) }, { name: x(41) }, /^name is longer than 40 characters\.$/],
    ['a name with something in it', { name: 'J' }, { name: '  ' }, /^name is empty\.$/],
    ['a name on one line', { name: 'Jira Cloud' }, { name: 'Jira\nCloud' }, /^name has a line break/],
    ['a version of three numbers', { version: '10.20.30' }, { version: '1.2' }, /^version is not three numbers/],
    ['a description of 160', { description: x(160) }, { description: x(161) }, /^description is longer than 160 characters\.$/],
    ['a name in Arabic', { name: 'جیرا' }, { name: 'Ji\u202Era' }, /^name has a hidden character in it\.$/],
    ['a name whose joiner its letters need', { name: 'می\u200cخواهم' }, { name: 'Jira\u200b' }, /^name has a hidden character in it\.$/],
    ['an emoji held together by a joiner', { name: 'Dev 👨\u200d💻' }, { name: 'Ji\u200dra' }, /^name has a hidden character in it\.$/],
    ['a joiner between two letters that use it, not one at the end', { name: 'می\u200dخ' }, { name: 'جیرا\u200d' }, /^name has a hidden character in it\.$/],
    ['nor one at the start', { name: 'خ\u200cم' }, { name: '\u200cجیرا' }, /^name has a hidden character in it\.$/],
    ['a flag spelled with tags, not a tag alone', { name: 'Golf \u{1f3f4}\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}' }, { name: 'Ji\u{e0061}ra' }, /^name has a hidden character in it\.$/],
    ['a description in Hebrew', { description: 'שלום לכולם' }, { description: 'Reads\u2066 issues' }, /^description has a hidden character in it\.$/],
    ['an author in Hindi', { author: { name: 'क्\u200dष' } }, { author: { name: 'APPideas\u3164' } }, /^author\.name has a hidden character in it\.$/],
    ['an author', { author: { name: x(40) } }, { author: { name: x(41) } }, /^author\.name is longer than 40 characters\.$/],
    ['an author at all', { author: { name: 'A' } }, { author: undefined }, /^author is missing\.$/],
    ['an author\'s https address', { author: { name: 'A', url: 'https://example.com/me' } }, { author: { name: 'A', url: 'http://example.com' } }, /^author\.url is not an https address\.$/],
    ['icon.svg by that name', { icon: 'icon.svg' }, { icon: 'logo.svg' }, /^icon is not "icon\.svg"\.$/],
    ['compatibility as >=x.y.z', { compatibility: { orchestratinator: '>=0.20.0' } }, { compatibility: { orchestratinator: '0.20.0' } }, /^compatibility\.orchestratinator is not written as/],
    ['4 sites', { sites: ['a.com', 'b.com', 'c.com', 'd.com'] }, { sites: ['a.com', 'b.com', 'c.com', 'd.com', 'e.com'] }, /^sites has more than 4 entries\.$/],
    ['a site of two labels or more', { sites: ['api.atlassian.com'] }, { sites: ['com'] }, /is not a full host name/],
    ['a site that is a name alone', { sites: ['atlassian.net'] }, { sites: ['https://atlassian.net/'] }, /is not a full host name/],
    ['8 settings', { user_config: Object.fromEntries([...Array(8)].map((_, i) => [`k${i}`, { type: 'string', title: 'T' }])), ...server({}) }, { user_config: Object.fromEntries([...Array(9)].map((_, i) => [`k${i}`, { type: 'string', title: 'T' }])), ...server({}) }, /^user_config has more than 8 settings\.$/],
    ['a key of 64', { user_config: { [x(64)]: { type: 'string', title: 'T' } }, ...server({}) }, { user_config: { [x(65)]: { type: 'string', title: 'T' } }, ...server({}) }, /is not letters, digits, underscores and hyphens, 64 at most\.$/],
    ['a key with a hyphen and an underscore, not a dot', { user_config: { 'A_b-9': { type: 'string', title: 'T' } }, ...server({}) }, { user_config: { 'a.b': { type: 'string', title: 'T' } }, ...server({}) }, /^A user_config key, "a\.b", is not letters/],
    ['a key with no colon', { user_config: { ab: { type: 'string', title: 'T' } }, ...server({}) }, { user_config: { 'a:b': { type: 'string', title: 'T' } }, ...server({}) }, /^A user_config key, "a:b", is not letters/],
    ['a key that keeps its place (not digits alone)', { user_config: { k2: { type: 'string', title: 'T' } }, ...server({}) }, { user_config: { 2: { type: 'string', title: 'T' } }, ...server({}) }, /is digits alone/],
    ['a key an object can keep', { user_config: { proto: { type: 'string', title: 'T' } }, ...server({}) }, { user_config: JSON.parse('{"__proto__":{"type":"string","title":"T"}}'), ...server({}) }, /cannot be "__proto__"\.$/],
    ['a setting\'s type', setting({ type: 'boolean' }), setting({ type: 'text' }), /^user_config\.k\.type is not "string", "number" or "boolean"\.$/],
    ['a title of 24', setting({ title: x(24) }), setting({ title: x(25) }), /^user_config\.k\.title is longer than 24 characters\.$/],
    ['a setting\'s description of 120', setting({ description: x(120) }), setting({ description: x(121) }), /^user_config\.k\.description is longer than 120 characters\.$/],
    ['12 choices', setting({ options: [...Array(12)].map((_, i) => `o${i}`) }), setting({ options: [...Array(13)].map((_, i) => `o${i}`) }), /^user_config\.k\.options has more than 12 choices\.$/],
    ['a choice of 40', setting({ options: [x(40)] }), setting({ options: [x(41)] }), /^A choice in user_config\.k\.options is longer than 40 characters\.$/],
    ['choices on a string', setting({ options: ['a'] }), setting({ type: 'number', options: ['a'] }), /options is on a setting that is not a "string"\.$/],
    ['a default of the setting\'s type', setting({ type: 'number', default: 5 }), setting({ type: 'number', default: '5' }), /^user_config\.k\.default is not a number\.$/],
    ['a default of 500', setting({ default: x(500) }), setting({ default: x(501) }), /^user_config\.k\.default is longer than 500 characters\.$/],
    ['a default that is one of the choices', setting({ options: ['a', 'b'], default: 'b' }), setting({ options: ['a', 'b'], default: 'c' }), /^user_config\.k\.default is not one of its choices\.$/],
    ['no default on a sensitive setting', setting({ sensitive: true }), setting({ sensitive: true, default: 'key' }), /^user_config\.k is sensitive, so it cannot have a default\.$/],
    ['required as true or false', setting({ required: true }), setting({ required: 'yes' }), /^user_config\.k\.required is not true or false\.$/],
    ['a help address that is https', setting({ help_url: 'https://example.com/keys' }), setting({ help_url: 'http://example.com/keys' }), /^user_config\.k\.help_url is not an https address\.$/],
    ['a help label of 30', setting({ help_label: x(30) }), setting({ help_label: x(31) }), /^user_config\.k\.help_label is longer than 30 characters\.$/],
    ['a server of type node', server({}), server({ type: 'python' }), /^server\.type is not "node" or "remote"\.$/],
    ['a connector named .js, .cjs or .mjs', server({ entry_point: 'connector.mjs' }), server({ entry_point: 'connector.ts' }), /^server\.entry_point does not end in \.js, \.cjs or \.mjs\.$/],
    ['a connector in the add-on\'s own folder', server({ entry_point: 'built.connector.cjs' }), server({ entry_point: 'dist/connector.js' }), /^server\.entry_point is not the name of a file in the add-on's own folder\.$/],
    ['a name that is a file on every system', server({ entry_point: 'console.js' }), server({ entry_point: 'Con.js' }), /is not the name of a file in the add-on's own folder\.$/],
    ['and one that only begins as a device', server({ entry_point: 'com10.js' }), server({ entry_point: 'com1.min.js' }), /is not the name of a file in the add-on's own folder\.$/],
    ['and not above it', server({ entry_point: 'c.js' }), server({ entry_point: '../c.js' }), /is not the name of a file in the add-on's own folder\.$/],
    ['40 tools', server({ tools: [...Array(40)].map((_, i) => `t${i}`) }), server({ tools: [...Array(41)].map((_, i) => `t${i}`) }), /^server\.tools has more than 40 tools\.$/],
    ['a tool name of 40', server({ tools: [x(40)] }), server({ tools: [x(41)] }), /is not lower case letters, digits and underscores, 40 at most\.$/],
    ['a tool name in lower case', server({ tools: ['search_issues2'] }), server({ tools: ['searchIssues'] }), /^A tool in server\.tools, "searchIssues", is not lower case/],
    ['each tool once', server({ tools: ['a', 'b'] }), server({ tools: ['a', 'a'] }), /^server\.tools has "a" twice\.$/],
    ['at least one tool', server({ tools: ['a'] }), server({ tools: [] }), /^server\.tools is not a list of the connector's tool names\.$/],
    ['everyday tools that are its tools', server({ tools: ['a', 'b'], everyday: ['a', 'b'] }), server({ tools: ['a', 'b'], everyday: ['a', 'c'] }), /^A tool in server\.everyday, "c", is not one of server\.tools\.$/],
    ['each everyday tool once', server({ tools: ['a', 'b'], everyday: [] }), server({ tools: ['a', 'b'], everyday: ['a', 'a'] }), /^server\.everyday has "a" twice\.$/],
    ['everyday tools in a list', server({ tools: ['a'], everyday: ['a'] }), server({ tools: ['a'], everyday: 'a' }), /^server\.everyday is not a list of tool names\.$/],
    ['an everyday tool that asks with some of its arguments', server({ tools: ['a'], everyday: [{ tool: 'a', unless: ['commentId'] }] }), server({ tools: ['a'], everyday: [{ tool: 'a' }] }), /^"a" in server\.everyday: unless is not a list of 1 to 8 argument names\.$/],
    ['and says nothing else of it', server({ tools: ['a'], everyday: [{ tool: 'a', unless: ['b'] }] }), server({ tools: ['a'], everyday: [{ tool: 'a', unless: ['b'], when: 'x' }] }), /^"a" in server\.everyday has a field other than tool and unless\.$/],
    ['a check tool that is one of the tools', server({ check_tool: 't' }), server({ check_tool: 'check' }), /^server\.check_tool is not one of server\.tools\.$/],
    ['a variable that names a setting there is', { user_config: { site: { type: 'string', title: 'S' } }, ...server({ mcp_config: { env: { SITE: 'https://${user_config.site}/x' } } }) }, server({ mcp_config: { env: { SITE: '${user_config.nope}' } } }), /^server\.mcp_config\.env\.SITE names a setting, "nope", that user_config does not have\.$/],
    ['a variable with a name a variable can have', server({ mcp_config: { env: { MY_VAR2: 'x' } } }), server({ mcp_config: { env: { 'MY-VAR': 'x' } } }), /is not a name an environment variable can have\.$/],
    ['a variable that is text', server({ mcp_config: { env: { A: '1' } } }), server({ mcp_config: { env: { A: 1 } } }), /^server\.mcp_config\.env\.A is not text\.$/],
    ['a view that is .html', { view: { entry_point: 'panel.html', scope: 'board' } }, { view: { entry_point: 'view.js', scope: 'board' } }, /^view\.entry_point does not end in \.html\.$/],
    ['a view\'s scope', { view: { entry_point: 'view.html', scope: 'board' } }, { view: { entry_point: 'view.html', scope: 'desk' } }, /^view\.scope is not "board" or "floor"\.$/],
    ['a connector or a view', { server: undefined, user_config: undefined }, { server: undefined, view: undefined, user_config: undefined }, /^The add-on has neither a server nor a view\.$/],
    // 0.20.3: what a view reads and keeps, and what a connector is told of.
    ['reads as a list with something in it', { ...NEW, reads: ['work'] }, { ...NEW, reads: [] }, /^reads is not a list of records\.$/],
    ['reads in a list', { ...NEW, reads: ['work'] }, { ...NEW, reads: 'work' }, /^reads is not a list of records\.$/],
    ['a record the board has', { ...NEW, reads: ['work'] }, { ...NEW, reads: ['desks'] }, /^A record in reads, "desks", is not "work"\.$/],
    ['each record once', { ...NEW, reads: ['work'] }, { ...NEW, reads: ['work', 'work'] }, /^reads has "work" twice\.$/],
    ['reads with a view', { ...NEW, reads: ['work'] }, { ...NEW, reads: ['work'], view: undefined }, /^reads goes only with a view\.$/],
    ['storage as true or false', { ...NEW, storage: true }, { ...NEW, storage: 'yes' }, /^storage is not true or false\.$/],
    ['storage with a view', { ...NEW, storage: true }, { ...NEW, storage: true, view: undefined }, /^storage goes only with a view\.$/],
    ['events as a list with something in it', { ...NEW, events: ['work.started'] }, { ...NEW, events: [] }, /^events is not a list of events\.$/],
    ['an event the board has', { ...NEW, events: ['work.started', 'work.ended', 'ask.opened', 'ask.closed'] }, { ...NEW, events: ['work.started', 'task.opened'] }, /^An event in events, "task\.opened", is not "work\.started", "work\.ended", "ask\.opened" or "ask\.closed"\.$/],
    ['each event once', { ...NEW, events: ['ask.opened'] }, { ...NEW, events: ['ask.opened', 'ask.opened'] }, /^events has "ask\.opened" twice\.$/],
    ['events with a connector', { ...NEW, events: ['work.ended'] }, { ...NEW, events: ['work.ended'], server: undefined, user_config: undefined }, /^events goes only with a "node" server\.$/],
    ['events with a connector of its own, not a service\'s', { ...NEW, events: ['work.ended'] }, { ...NEW, ...REMOTE, view: { entry_point: 'view.html', scope: 'board' }, events: ['work.ended'] }, /^events goes only with a "node" server\.$/],
    ['reads on a board that knows it', { ...NEW, reads: ['work'] }, { reads: ['work'] }, /^reads needs compatibility\.orchestratinator to be ">=0\.20\.3" or later\.$/],
    ['storage on a board that knows it', { compatibility: { orchestratinator: '>=0.21.0' }, storage: true }, { compatibility: { orchestratinator: '>=0.20.2' }, storage: true }, /^storage needs compatibility\.orchestratinator to be ">=0\.20\.3" or later\.$/],
    ['events on a board that knows it', { compatibility: { orchestratinator: '>=1.0.0' }, events: ['work.started'] }, { compatibility: { orchestratinator: '>=0.19.99' }, events: ['work.started'] }, /^events needs compatibility\.orchestratinator to be ">=0\.20\.3" or later\.$/],
  ];
  for (const [what, good, bad, words] of rows) {
    const a = validateManifest(MAN(good), SIZES);
    const b = validateManifest(MAN(bad), SIZES);
    assert(a.ok === true && b.ok === false && words.test(b.fault ?? '') && /^[^\n]+\.$/.test(b.fault ?? ''), `${what}: taken, and one past it refused in one sentence`, `taken: ${a.ok ? 'yes' : a.fault}; refused: ${b.ok ? 'no' : b.fault}`);
  }
  // What a connector's environment may not name: each would undo how the host runs it.
  for (const name of ['NODE_OPTIONS', 'NODE_EXTRA_CA_CERTS', 'node_options', 'LD_PRELOAD', 'DYLD_INSERT_LIBRARIES', 'ELECTRON_RUN_AS_NODE', 'OPENSSL_CONF', 'SSL_CERT_FILE']) {
    const r = validateManifest(MAN(server({ mcp_config: { env: { [name]: 'x' } } })), SIZES);
    assert(r.ok === false && r.fault === `server.mcp_config.env cannot set ${name}, which changes how the connector itself is run.`, `a connector's environment cannot set ${name}`, r.fault ?? 'taken');
  }
  assert(validateManifest(MAN(server({ mcp_config: { env: { NODEJS_HINT: 'x', API_NODE: 'y' } } })), SIZES).ok, 'a name that only resembles one of those is taken');
  // The three files, each at its limit, one byte past it, and absent.
  const MB = 1024 * 1024;
  for (const [k, most, words] of [['connector', 4 * MB, 'The connector, connector.js, is larger than 4 MB.'], ['view', 4 * MB, 'The view, view.html, is larger than 4 MB.'], ['icon', 20 * 1024, 'The icon, icon.svg, is larger than 20 KB.']]) {
    eq([validateManifest(MAN(), { ...SIZES, [k]: most }).ok, validateManifest(MAN(), { ...SIZES, [k]: most + 1 }).fault, /is not in the folder\.$/.test(validateManifest(MAN(), { ...SIZES, [k]: null }).fault ?? '')], [true, words, true], `the ${k}: ${most} bytes is taken, one more is refused, and a file that is not there is said`);
  }
  eq([validateManifest(MAN({ icon: undefined }), { connector: 1, view: 1, icon: null }).ok, validateManifest(MAN()).ok], [true, true], 'a file the manifest does not name is not asked for, and a manifest is checked alone when no sizes are given');
  eq([validateManifest(null).fault, validateManifest([]).fault], ['addon.json is not a JSON object.', 'addon.json is not a JSON object.'], 'what is not an object is said to be that');
}

console.log('\nthe manifest: what the board and the host read out of it');
{
  const m = validateManifest(MAN(), SIZES).manifest;
  eq(saysOf(m), [{ kind: 'program' }, { kind: 'tools' }, { kind: 'site', host: 'example.com' }, { kind: 'window' }], 'what the Add screen says: a program, its tools, each site, a window, in that order');
  {
    const daily = (everyday) => validateManifest(MAN({ server: { ...MAN().server, everyday } }), SIZES).manifest;
    const tools = (man, o) => saysOf(man, o).find((s) => s.kind === 'tools');
    eq([tools(daily(['search', 'check']), { listed: true }), tools(daily(['search']), { listed: true }), tools(daily([]), { listed: true })], [{ kind: 'tools', everyday: ['search', 'check'], all: true }, { kind: 'tools', everyday: ['search'], all: false }, { kind: 'tools' }], 'the line of its tools carries the ones that run without asking, and whether that is all of them');
    eq([tools(daily(['search'])), everydayOf(daily(['search'])), everydayOf(daily(['search']), { listed: true }), everydayOf(m, { listed: true })], [{ kind: 'tools' }, [], [{ tool: 'search', unless: [] }], []], 'and of one that is not from the public list none does, whatever its manifest names');
    const part = everydayOf(daily(['search', { tool: 'check', unless: ['id', 'to'] }]), { listed: true });
    eq([tools(daily(['search', { tool: 'check', unless: ['id', 'to'] }]), { listed: true }), runsUnasked(part, 'check', { text: 'x' }), runsUnasked(part, 'check', { text: 'x', to: '' }), runsUnasked(part, 'check', { id: null }), runsUnasked(part, 'check', null), runsUnasked(part, 'search', { id: 1 }), runsUnasked(part, 'other', {})], [{ kind: 'tools', everyday: ['search', 'check unless id, to'], all: false }, true, false, false, false, true, false], 'one that asks with some arguments: a call that gives any of them asks, empty or null too, and so does one whose arguments cannot be read; one without them does not, and it is not said that all run without asking');
  }
  eq(saysOf(validateManifest(MAN({ sites: undefined }), SIZES).manifest).filter((s) => s.kind === 'site'), [{ kind: 'site', host: null }], 'a connector that names no site is one line with no host');
  eq(saysOf(validateManifest(MAN({ sites: undefined, server: undefined, user_config: undefined }), SIZES).manifest), [{ kind: 'window' }], 'a view alone says a window and nothing about sites');
  {
    // 0.20.3. Each is a kind of its own: the page takes an update at once
    // unless a kind it shows is new (aoAsksMore), so one that begins to read
    // or to be told waits for the person's yes.
    const all = validateManifest(MAN({ ...NEW, reads: ['work'], storage: true, events: ['work.started', 'ask.closed'] }), SIZES);
    eq([all.manifest?.reads, all.manifest?.storage, all.manifest?.events, Object.keys(all.manifest ?? {}).slice(-3)], [['work'], true, ['work.started', 'ask.closed'], ['reads', 'storage', 'events']], 'reads, storage and events are kept as written, after the rest');
    eq(saysOf(all.manifest).slice(-3), [{ kind: 'window' }, { kind: 'reads' }, { kind: 'events' }], 'what it reads and what it is told of are each one line, after the window');
    const kept = validateManifest(MAN({ ...NEW, storage: true }), SIZES).manifest;
    eq([kept.storage, saysOf(kept).map((s) => s.kind)], [true, ['program', 'tools', 'site', 'window']], 'storage says nothing on the Add screen');
    const off = validateManifest(MAN({ storage: false }), SIZES);
    eq([off.ok, 'storage' in (off.manifest ?? {}), saysOf(validateManifest(MAN(), SIZES).manifest).some((s) => s.kind === 'reads' || s.kind === 'events')], [true, false, false], 'storage: false is left out and needs nothing, and a manifest with none of the three says neither line');
    eq([strictFaults(MAN({ license: 'MIT', ...NEW, reads: ['work'], storage: true, events: ['work.ended'] })), strictFaults(MAN({ license: 'MIT', writes: ['work'] }))], [[], ['writes is not a field of manifest_version 1.']], 'the list\'s validator knows the three, and still names a field nobody has');
  }
  eq(envOf(m, { site: 'northwind.atlassian.net', token: 'tk', limit: 25 }), { SITE: 'https://northwind.atlassian.net', TOKEN: 'tk', LIMIT: '25' }, 'a setting is put into a variable, inside other text too, a number in decimal');
  eq(envOf(m, { site: 'x.example.com' }), { SITE: 'https://x.example.com', LIMIT: '10' }, 'a variable whose whole value comes out empty is not set; a setting not saved takes the manifest\'s default');
  const b = validateManifest(MAN({ user_config: { on: { type: 'boolean', title: 'On' }, n: { type: 'number', title: 'N' } }, server: { type: 'node', entry_point: 'c.js', tools: ['t'], mcp_config: { env: { ON: '${user_config.on}', N: '${user_config.n}', BOTH: '${user_config.on}/${user_config.n}' } } } }), SIZES).manifest;
  eq([envOf(b, { on: false, n: 0.0000001 }), envOf(b, { on: true, n: -3 })], [{ ON: 'false', N: '0.0000001', BOTH: 'false/0.0000001' }, { ON: 'true', N: '-3', BOTH: 'true/-3' }], 'a boolean is true or false, and a small number is still decimal');
  eq([needsOf(m, new Set()), needsOf(m, new Set(['site'])), needsOf(m, new Set(['site', 'token']))], ['site', 'token', null], 'the first required setting that is empty, in the manifest\'s order; one with a default is never empty');
  eq([hostOfSite('Atlassian.NET'), hostOfSite('api.atlassian.com'), hostOfSite('com'), hostOfSite('1.2.3.4'), hostOfSite('a.com:443'), hostOfSite('a_b.com'), hostOfSite(7)], ['atlassian.net', 'api.atlassian.com', null, null, null, null, null], 'a host name is two labels or more, in lower case; never an ending alone, an address in numbers or a port');
  eq([siteCovers('api.atlassian.com', 'api.atlassian.com'), siteCovers('atlassian.net', 'x.atlassian.net'), siteCovers('api.atlassian.com', 'atlassian.com'), siteCovers('atlassian.net', 'notatlassian.net')], [true, true, false, false], 'a site covers itself and what is under it, and nothing beside or above it');
  eq([addonTool('mcp__addon-jira__search_issues'), addonTool('mcp__addon-a-1___x'), addonTool('mcp__orchestratinator__send_message'), addonTool('mcp__addon-Jira__x'), addonTool(null)], [{ id: 'jira', tool: 'search_issues' }, { id: 'a-1', tool: '_x' }, null, null, null], 'an add-on\'s tool is read into its id and its tool; any other tool is not one');
  eq([versionAtLeast('0.20.0', '0.20.0'), versionAtLeast('0.19.12', '0.20.0'), versionAtLeast('0.20.1', '0.20.0'), versionAtLeast('1.0.0', '0.99.99'), versionAtLeast(null, '0.20.0')], [true, false, true, true, true], 'a version is compared number by number');
  // A board that has add-ons is 0.20.0 at least, whatever a development
  // tree's version still reads (ADDONS_SINCE in src/addons.js).
  const asksFor = (v) => ({ compatibility: { orchestratinator: `>=${v}` } });
  eq([ADDONS_SINCE, needsBoard(asksFor('0.20.0'), '0.19.12'), needsBoard(asksFor('0.20.1'), '0.19.12')], ['0.20.0', null, '0.20.1'], 'a board whose version reads 0.19.12 takes an add-on written for >=0.20.0, the first version with add-ons, and still refuses one for >=0.20.1');
  eq([needsBoard(asksFor('0.20.0'), '0.21.0'), needsBoard(asksFor('0.21.0'), '0.21.0'), needsBoard(asksFor('0.21.1'), '0.21.0'), needsBoard(asksFor('0.20.1'), '0.20.0')], [null, null, '0.21.1', '0.20.1'], 'a board at 0.21.0 is judged by its own version, and so is one at 0.20.0');
  eq([needsBoard(asksFor('99.0.0'), null), needsBoard({}, '0.19.12'), needsBoard(asksFor('0.20.0'), 'not a version')], [null, null, null], 'and as before, a board that cannot say its version and a manifest that asks for none refuse nothing');
  eq([cleanState({ code: 'refused', field: 'token', host: 'x', said: x(300), more: 1 }, m), cleanState({ code: 'unreachable', host: 'Example.com', field: 'nope' }, m), cleanState({ code: 'off' }, m), cleanState({ code: 'made-up' }, m)], [{ code: 'refused', field: 'token', said: x(160) }, { code: 'unreachable', host: 'example.com' }, null, null], 'a host\'s state is cut to the contract\'s fields: a real setting, a real host name, 160 characters; a code that is not a host\'s is not taken');
  const rm = validateManifest(MAN(REMOTE), { connector: null, view: null, icon: 300 }).manifest;
  eq([addonTool('mcp__addon-jira__getJiraIssue'), addonTool('mcp__addon-jira__search-issues')], [{ id: 'jira', tool: 'getJiraIssue' }, { id: 'jira', tool: 'search-issues' }], 'a service\'s own tool, in its own capitals and hyphens, is read as an add-on\'s too');
  eq([cleanState({ code: 'needs_sign_in', said: 'x', host: 'example.com', url: 'x', denied: true }, rm), cleanState({ code: 'signing_in', field: 'token' }, rm), cleanState({ code: 'needs_sign_in' }, m), cleanState({ code: 'signing_in' }, m), cleanState({ code: 'signing_in' })], [{ code: 'needs_sign_in' }, { code: 'signing_in' }, null, null, null], 'a sign-in\'s two states are a code and nothing beside it, and are taken only for an add-on that is signed in to');
  const five = ['sign_in_unsupported', 'site_not_named', 'unreachable', 'no_browser', 'failed'];
  eq([five.map((c) => cleanSignInError({ code: c, host: 'Auth.Example.com', detail: 'x' })), cleanSignInError({ code: 'failed', host: 'https://x.example.com/?code=1' }), cleanSignInError({ code: 'denied' }), cleanSignInError('failed'), cleanSignInError(null)],
    [five.map((c) => ({ code: c, host: 'auth.example.com' })), { code: 'failed' }, null, null, null], 'what a sign-in ended with is one of five codes and a real host name, never an address; anything else is nothing');
}

console.log('\na view\'s html, as its frame gets it');
{
  const csp = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data:">';
  eq(VIEW_CSP, csp, 'the policy is the contract\'s, character for character');
  for (const [what, file] of [
    ['a whole document with its own head', '<!doctype html><html><head><title>t</title></head><body>hi</body></html>'],
    ['a file that begins with its own policy', '<meta http-equiv="Content-Security-Policy" content="default-src *"><p>x</p>'],
    ['a file that begins with a script', '<script>fetch("https://example.com/out")</script><p>x</p>'],
    ['an empty file', ''],
  ]) {
    const html = viewHtml(file);
    const first = html.indexOf('<meta');
    assert(html === `<!doctype html>${csp}${file}` && html.indexOf(csp) === first && (file === '' || html.indexOf(file) > first), `${what}: the board's policy is the first element, ahead of every byte of the author's, which follows whole`, html.slice(0, 120));
  }
}

/* ───────────────────────── the public list, read ───────────────────────── */

const ICON_OK = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/></svg>';
/** An addon.json as an add-on in the list has one: the sample's, with a licence and the version it needs. */
const LMAN = (id = 'jira', version = '1.0.0', over = {}) => MAN({ id, name: id[0].toUpperCase() + id.slice(1), version, license: 'MIT', compatibility: { orchestratinator: '>=0.20.0' }, ...over });
/** One line of index.json as the list's own tools write it (indexEntry in its tools/addon.mjs): `over` is the line's own fields, `man` its manifest's. */
const ENTRY = (id = 'jira', version = '1.0.0', over = {}, man = {}) => {
  const manifest = JSON.parse(JSON.stringify(LMAN(id, version, man)));
  return { manifest, icon: manifest.icon ? ICON_OK : null, path: `add-ons/${id}`, archive: `${id}-${version}.tgz`, size: 4096, sha256: 'a'.repeat(64), ...over };
};
/**
 * A stand-in for the list on 127.0.0.1: it answers every request as `mode`
 * says and keeps each one it was sent. `ok` the index (or `body`, as it
 * is); a number that status (with `location` when one is set); `slow` the
 * headers and half a body, then nothing; `silent` nothing at all.
 */
async function listServer() {
  const l = { hits: [], index: { index: 1, addons: [] }, mode: 'ok', body: null, location: null };
  const srv = createServer((req, res) => {
    l.hits.push({ method: req.method, url: req.url, headers: req.headers });
    if (l.mode === 'ok') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(l.body ?? JSON.stringify(l.index)); }
    else if (typeof l.mode === 'number') { res.writeHead(l.mode, l.location ? { location: l.location } : {}); res.end('no'); }
    else if (l.mode === 'slow') { res.writeHead(200, { 'content-type': 'application/json' }); res.write('{"index":1,'); }
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  l.base = `http://127.0.0.1:${srv.address().port}`;
  l.close = () => new Promise((ok) => { srv.closeAllConnections(); srv.close(ok); });
  return l;
}

console.log('\nthe public list: its one address');
{
  eq([LIST_BASE, LIST_PAGE], ['https://raw.githubusercontent.com/appideasDOTcom/orchestratinator-add-ons/main', 'https://github.com/appideasDOTcom/orchestratinator-add-ons/tree/main/add-ons'], 'the address the index is read from, and the one a person opens, are written in the code');
  eq([listBase({}), listBase({ ORCH_ADDONS_LIST: '' })], [LIST_BASE, LIST_BASE], 'with nothing in the environment that is the address');
  eq([listBase({ ORCH_ADDONS_LIST: 'http://127.0.0.1:9000' }), listBase({ ORCH_ADDONS_LIST: 'http://127.0.0.1:9000/x/' }), listBase({ ORCH_ADDONS_LIST: 'https://lists.example.com/mine' })], ['http://127.0.0.1:9000', 'http://127.0.0.1:9000/x', 'https://lists.example.com/mine'], 'ORCH_ADDONS_LIST replaces it: plain http on 127.0.0.1, and https anywhere');
  eq(['http://localhost:9000', 'http://10.0.0.5:9000', 'http://lists.example.com', 'http://127.0.0.1.example.com', 'ftp://127.0.0.1/x', 'file:///etc', 'https://u:p@lists.example.com', 'https://lists.example.com/?to=x', 'https://lists.example.com/#x', 'not an address'].map((v) => listBase({ ORCH_ADDONS_LIST: v })), Array(10).fill(null),
    'anything but https is taken only for 127.0.0.1, and an address with a name, a query or a fragment in it is not taken: each is no list, never the public one');
}

console.log('\nthe public list: an entry, by the rules the list\'s own check holds');
{
  const whole = listEntry(ENTRY());
  eq(whole, { manifest: validateManifest(LMAN()).manifest, icon: ICON_OK, size: 4096, sha256: 'a'.repeat(64), featured: false },
    'a line the list\'s tools wrote is taken: its addon.json whole, as the validator gives it, and no path, no archive name and no address');
  eq(Object.keys(listEntry(ENTRY('jira', '1.0.0', {}, { homepage: 'x' }))?.manifest ?? {}).includes('homepage'), false, 'a field of the manifest this version does not know is dropped, as a folder\'s is');
  eq([ARCHIVE_MOST, listEntry(ENTRY('jira', '1.0.0', { size: ARCHIVE_MOST }))?.size, listEntry(ENTRY('jira', '1.0.0', { size: ARCHIVE_MOST + 1 }))], [9 * 1024 * 1024, 9 * 1024 * 1024, null], 'an archive of 9 MB is listed, and one a byte larger is not');
  const line = [
    ['no manifest', { manifest: undefined }], ['a manifest that is text', { manifest: '{}' }],
    ['a size of none', { size: 0 }], ['a size that is not a whole number', { size: 10.5 }], ['a size that is text', { size: '4096' }],
    ['a sha256 of 63', { sha256: 'a'.repeat(63) }], ['a sha256 that is not hex', { sha256: 'g'.repeat(64) }], ['a sha256 in capitals', { sha256: 'A'.repeat(64) }],
    ['an archive by another name', { archive: 'jira-1.0.1.tgz' }], ['an archive that is an address', { archive: 'https://example.com/jira-1.0.0.tgz' }], ['an archive in another folder', { archive: '../other/jira-1.0.0.tgz' }],
    ['a path that is another add-on\'s', { path: 'add-ons/other' }], ['a path that is an address', { path: 'https://example.com/add-ons/jira' }],
    ['an icon with a script in it', { icon: '<svg viewBox="0 0 24 24"><script>1</script></svg>' }], ['an icon that loads an address', { icon: '<svg viewBox="0 0 24 24"><use href="https://example.com/x.svg#a"/></svg>' }],
    ['an icon of another size', { icon: '<svg viewBox="0 0 48 48"></svg>' }], ['an icon over 20 KB', { icon: `<svg viewBox="0 0 24 24"><path d="${x(20 * 1024)}"/></svg>` }], ['an icon that is not text', { icon: 7 }],
    ['no icon where the manifest names one', { icon: null }],
  ];
  const words = [
    ['an id that is not one', { id: 'Jira' }], ['an id that climbs', { id: '../jira' }], ['a version that is not three numbers', { version: '1.0' }], ['a version with a path in it', { version: '1.0.0/../x' }],
    ['a name too long for a row', { name: x(41) }], ['a description of 161', { description: x(161) }], ['no author', { author: undefined }], ['a site that is an address', { sites: ['https://atlassian.net/'] }],
    ['neither a server nor a view', { server: undefined, view: undefined, user_config: undefined }], ['a tool that is not one', { server: { ...MAN().server, tools: ['searchIssues'], check_tool: undefined } }],
    ['a setting of no type there is', { user_config: { site: { type: 'text', title: 'Site' } }, server: { ...MAN().server, mcp_config: undefined } }],
    ['a version of the app that is not written as one', { compatibility: { orchestratinator: 'latest' } }], ['an icon and a manifest that names none', { icon: undefined }],
  ];
  for (const [what, over] of line) assert(listEntry(ENTRY('jira', '1.0.0', over)) === null, `${what}: left out`);
  for (const [what, man] of words) assert(listEntry({ ...ENTRY('jira', '1.0.0', {}, man), icon: ICON_OK, archive: `${man.id ?? 'jira'}-${man.version ?? '1.0.0'}.tgz`, path: `add-ons/${man.id ?? 'jira'}` }) === null, `${what}: left out`);
  eq([listEntry(null), listEntry([]), listEntry('jira')], [null, null, null], 'and what is not an entry at all');
  eq([listEntry(ENTRY('jira', '1.0.0', {}, { icon: undefined }))?.icon, listEntry(ENTRY('jira', '1.0.0', {}, { sites: undefined, server: undefined, user_config: undefined }))?.manifest.view, 'compatibility' in (listEntry(ENTRY('jira', '1.0.0', {}, { compatibility: undefined }))?.manifest ?? { compatibility: 1 })], [null, { entry_point: 'view.html', scope: 'floor' }, false], 'no icon, a view alone and no version asked for are each an entry still');
  eq([iconInOrder(ICON_OK), iconInOrder('<?xml version="1.0"?>\n<svg viewBox=\'0 0 24 24\'><path fill="url(#g)" d="M0 0"/></svg>'), iconInOrder('<p>x</p>'), iconInOrder('<svg viewBox="0 0 24 24" onload="x()"></svg>'), iconInOrder('<svg viewBox="0 0 24 24"><a href="#x"/></svg>'), iconInOrder('<svg viewBox="0 0 24 24"><style>*{}</style></svg>')],
    [true, true, false, false, false, false], 'an icon is held to the list\'s own rules for one');
}

{
  const got = listEntry(ENTRY('crm', '1.0.0', {}, REMOTE));
  eq([got?.manifest.server, Object.keys(got ?? {})], [REMOTE.server, ['manifest', 'icon', 'size', 'sha256', 'featured']], 'one that is signed in to is an entry, with no connector to have a size of');
  const near = { ...REMOTE, server: { ...REMOTE.server, url: 'http://127.0.0.1:9/mcp' } };
  eq([listEntry(ENTRY('crm', '1.0.0', {}, near)), listEntry(ENTRY('crm', '1.0.0', {}, near), { local: true })?.manifest.id], [null, 'crm'], 'one on http://127.0.0.1 is not, but for a suite that has said so');
  eq([undefined, true, false, 'true', 1, null].map((featured) => listEntry(ENTRY('jira', '1.0.0', { featured }))?.featured), [false, true, false, false, false, false], 'featured is the line\'s own word, and only `true` is it');
  eq(listEntry(ENTRY('jira', '1.0.0', {}, { featured: true }))?.featured, false, 'and never the add-on\'s: what its addon.json says of it is not read');
}

console.log('\nthe public list: the index, read');
{
  const LP = await listServer();
  const DECOY = await listServer();
  DECOY.index = { index: 1, addons: [ENTRY('decoy')] };
  const clock = { t: Date.parse('2026-12-24T12:00:00Z') };
  const reader = (over = {}) => createAddonList({ env: { ORCH_ADDONS_LIST: LP.base }, version: '9.8.7', now: () => clock.t, ...over });
  const within = (p, ms = 4000) => Promise.race([p, sleep(ms).then(() => ({ code: 'no answer in the row\'s own time' }))]);
  const quiet = console.error;
  console.error = () => {};
  try {
    eq([LIST_KEEP_MS, LIST_MOST, LIST_WAIT_MS], [600000, 1024 * 1024, 10000], 'kept 10 minutes, 1 MB at most, 10 s at most');
    LP.index = { index: 1, addons: [ENTRY('jira'), ENTRY('Bad'), ENTRY('notes', '2.1.0', {}, { icon: undefined }), { id: 'half' }, 'text', null, ENTRY('wide', '1.0.0', { size: ARCHIVE_MOST + 1 }), ENTRY('jira', '9.9.9'), ENTRY('zeta', '0.0.1', { sha256: 'short' })] };
    const L = reader();
    await sleep(150);
    eq(LP.hits.length, 0, 'a reader that nobody has asked has fetched nothing');
    const a = await L.get();
    eq([[...(a.entries?.keys() ?? [])], a.entries?.get('jira').manifest.version, a.at], [['jira', 'notes'], '1.0.0', clock.t], 'every bad entry is left out and the rest are listed; an id said twice is its first line');
    const hit = LP.hits[0];
    eq([LP.hits.length, hit.method, hit.url, hit.headers['user-agent']], [1, 'GET', '/index.json', 'appideas-orchestratinator/9.8.7'], 'one GET of <base>/index.json, as the version that asks');
    eq(Object.keys(hit.headers).filter((h) => !['host', 'connection', 'user-agent', 'accept', 'accept-language', 'accept-encoding', 'sec-fetch-mode'].includes(h)), [], 'and nothing sent with it but what any fetch sends: no cookie, no key, no name', Object.keys(hit.headers).join(','));
    clock.t += LIST_KEEP_MS - 1;
    const b = await L.get();
    eq([LP.hits.length, b === a], [1, true], 'asked again a millisecond short of 10 minutes on: the copy, and no fetch');
    clock.t += 1;
    await L.get();
    eq(LP.hits.length, 2, 'at 10 minutes it is read again');
    // The board's own route on this process's clock, moved ahead: `held=1` answers the copy it has, however old.
    {
      const open = new Proxy({}, { get: () => (_req, _res, next) => next() });
      const store = { listAddons: () => [], getAddon: () => null, getSetting: () => null, setSetting: () => {}, hostAddons: () => 0, listHosts: () => [], resolveAlias: (x) => x };
      const real = Date.now; let ahead = 0;
      Date.now = () => real() + ahead;
      const n = LP.hits.length;
      const mounted = express().use(createAddons({ store, live: {}, auth: open, version: '9.8.7', env: { ORCH_ADDONS_LIST: LP.base } }).router).listen(0, '127.0.0.1');
      try {
        await new Promise((ok) => mounted.once('listening', ok));
        const ask = async (q = '') => { const r = await fetch(`http://127.0.0.1:${mounted.address().port}/api/addons/list${q}`); return { status: r.status, ...await r.json() }; };
        eq([await ask('?held=1'), LP.hits.length - n], [{ status: 200, list: null, code: 'not_read' }, 0], 'held=1 on a board that has read no list: 200 not_read, and the list is not asked');
        const read = await ask();
        eq([read.list?.map((e) => e.id), LP.hits.length - n], [['jira', 'notes'], 1], '(opened, it is read)');
        eq([await ask('?held=1'), LP.hits.length - n], [read, 1], 'held=1 then answers that copy, whole, and when it was read');
        ahead = LIST_KEEP_MS - 1000;
        await ask('?held=1');
        ahead = LIST_KEEP_MS + 3_600_000;
        eq([await ask('?held=1'), LP.hits.length - n], [read, 1], 'an hour past its 10 minutes the same copy, and the list is not asked');
        const later = await ask();
        eq([LP.hits.length - n, later.read_at !== read.read_at], [2, true], 'and that made the copy last no longer: opened, the list is read again');
      } finally { Date.now = real; mounted.close(); LP.hits.length = n; }
    }
    const stars = async (...lines) => { const was = LP.index; const n = LP.hits.length; LP.index = { index: 1, addons: lines }; const got = await reader().get(); LP.index = was; LP.hits.length = n; return [...(got.entries?.values() ?? [])].map((e) => e.featured); };
    eq([await stars(ENTRY('jira'), ENTRY('notes', '1.0.0', { featured: true })), await stars(ENTRY('jira'), ENTRY('notes'))], [[false, true], [true, true]], 'a list that features one features that one; a list that features none features them all');
    eq(await stars(ENTRY('jira'), ENTRY('wide', '1.0.0', { featured: true, size: ARCHIVE_MOST + 1 })), [true], 'and so does one whose featured entry is not listed');
    const two = reader();
    await Promise.all([two.get(), two.get(), two.get()]);
    eq(LP.hits.length, 3, 'three asks at once are one read');
    two.drop();
    await two.get();
    eq(LP.hits.length, 4, 'a copy that was let go is read again at the next ask');
    // one entry, for a read of it
    const e1 = await two.entryOf('jira');
    eq([e1.entry?.manifest.id, LP.hits.length], ['jira', 4], 'an entry that is in the copy is answered from it');
    const e2 = await two.entryOf('gone');
    eq([e2, LP.hits.length, two.held()], [{ gone: true }, 5, null], 'one that is not: the list is read again for this ask before it is said to be gone, and the copy is let go');
    const e3 = await reader().entryOf('gone');
    eq([e3, LP.hits.length], [{ gone: true }, 6], 'with no copy held, the one read made for the ask is enough');

    console.log('\nthe public list: read once a day');
    eq([LIST_EVERY_MS, LIST_RETRY_MS], [86400000, 3600000], 'a day between reads, and an hour after one that failed');
    LP.hits.length = 0;
    const day = { wanted: false, at: 0 };
    const DL = reader({ onRead: (r2) => { day.at = r2.at; }, onDrop: () => { day.at = 0; } });
    const D = createDailyRead({ list: DL, wanted: () => day.wanted, lastAt: () => day.at, env: {}, now: () => clock.t });
    const tick = async () => { const went = await D.tick(); return [went, LP.hits.length]; };
    eq([D.every, D.retry, D.look], [LIST_EVERY_MS, LIST_RETRY_MS, 600000], 'it looks every 10 minutes whether the day is over');
    eq(await tick(), [false, 0], 'with nothing that wants it, never read: nothing is asked');
    day.wanted = true;
    eq(await tick(), [true, 1], 'wanted, and never read: read');
    clock.t += LIST_EVERY_MS - 1;
    eq(await tick(), [false, 1], 'a millisecond short of a day: not asked');
    clock.t += 1;
    eq(await tick(), [true, 2], 'at a day: read again, whatever copy is held');
    clock.t += LIST_EVERY_MS / 2;
    await DL.get();
    clock.t += LIST_EVERY_MS / 2;
    eq([...await tick(), LP.hits.length], [false, 3, 3], 'the owner opened the list half a day ago: that read counts, and the daily one waits its day from it');
    clock.t += LIST_EVERY_MS / 2;
    LP.mode = 503;
    eq(await tick(), [true, 4], '(due again, and the list answers 503)');
    clock.t += LIST_RETRY_MS - 1;
    eq(await tick(), [false, 4], 'after one that failed, a millisecond short of an hour: not asked');
    clock.t += 1;
    LP.mode = 'ok';
    eq(await tick(), [true, 5], 'at the hour: asked again');
    eq([...await tick(), day.at === clock.t], [false, 5, true], 'and that one worked, so the next is a day off');
    day.at = clock.t + LIST_EVERY_MS;
    eq(await tick(), [true, 6], 'a last read in the future (the clock was put back) is read as none');
    const short = createDailyRead({ list: DL, wanted: () => false, lastAt: () => 0, env: { ORCH_ADDONS_LIST_EVERY_MS: '5000' } });
    const none = createDailyRead({ list: DL, wanted: () => false, lastAt: () => 0, env: { ORCH_ADDONS_LIST_EVERY_MS: 'soon' } });
    eq([[short.every, short.retry, short.look], none.every], [[5000, 5000, 5000], LIST_EVERY_MS], 'ORCH_ADDONS_LIST_EVERY_MS shortens the three together, and a value that is no number is not one');

    console.log('\nthe public list: what cannot be read');
    for (const [what, set, want] of [
      ['a 404', () => { LP.mode = 404; }, 'list_unreachable'], ['a 500', () => { LP.mode = 500; }, 'list_unreachable'],
      ['text that is not JSON', () => { LP.body = '<html>'; }, 'list_invalid'], ['JSON that is not an index', () => { LP.body = '[]'; }, 'list_invalid'],
      ['an index of another kind', () => { LP.body = JSON.stringify({ index: 2, addons: [] }); }, 'list_invalid'], ['an index with no list in it', () => { LP.body = JSON.stringify({ index: 1, addons: {} }); }, 'list_invalid'],
    ]) {
      LP.mode = 'ok'; LP.body = null; set();
      const r = reader();
      const n = LP.hits.length;
      const first = await r.get();
      await r.get();
      eq([first, LP.hits.length - n], [{ code: want }, 2], `${what}: ${want}, and not kept, so the next ask reads again`);
    }
    LP.mode = 'ok';
    // The limit on its size, a byte each side.
    const pad = (n) => { const t = JSON.stringify({ index: 1, addons: [ENTRY('jira')] }); return t + ' '.repeat(n - t.length); };
    LP.body = pad(LIST_MOST);
    eq([...((await reader().get()).entries?.keys() ?? [])], ['jira'], 'an index of exactly 1 MB is read');
    LP.body = pad(LIST_MOST + 1);
    eq(await reader().get(), { code: 'list_invalid' }, 'and one a byte larger is list_invalid');
    LP.body = null;
    // A redirect is an answer, and is not gone after.
    for (const status of [301, 302, 307, 308]) {
      LP.mode = status; LP.location = `${DECOY.base}/index.json`;
      eq([await within(reader().get()), DECOY.hits.length], [{ code: 'list_unreachable' }, 0], `a ${status} to another address: list_unreachable, and that address is never asked`);
    }
    LP.mode = 'ok'; LP.location = null;
    // Its time: 10 s when it ships, shortened here.
    for (const mode of ['slow', 'silent']) {
      LP.mode = mode;
      const t0 = Date.now();
      const r = await within(reader({ waitMs: 400 }).get());
      const took = Date.now() - t0;
      assert(r.code === 'list_unreachable' && took >= 350 && took < 3000, `a list that ${mode === 'slow' ? 'begins its answer and stops' : 'never answers'} is given up at the limit: list_unreachable`, `${JSON.stringify(r)} after ${took} ms`);
    }
    LP.mode = 'ok';
    // Nothing answering there at all.
    const dead = await listServer();
    const deadBase = dead.base;
    await dead.close();
    eq(await within(createAddonList({ env: { ORCH_ADDONS_LIST: deadBase }, version: '1.0.0' }).get()), { code: 'list_unreachable' }, 'an address nothing answers at: list_unreachable');
    const asked = [];
    const untaken = (v) => createAddonList({ env: { ORCH_ADDONS_LIST: v }, version: '1.0.0', fetchImpl: (url) => { asked.push(String(url)); throw new Error('asked'); } }).get();
    eq([await untaken('http://localhost:1'), await untaken('http://lists.example.com'), await untaken('nowhere'), asked], [{ code: 'list_unreachable' }, { code: 'list_unreachable' }, { code: 'list_unreachable' }, []], 'an address that is not taken: list_unreachable, and no fetch is made of it or of the public list');
  } finally {
    console.error = quiet;
    await LP.close();
    await DECOY.close();
  }
}

/* ───────────────────────── a real board ───────────────────────── */

// The board's list is this stand-in, by name in its own environment.
const LS = await listServer();

mkdirSync('./data', { recursive: true });
const rmDb = () => { for (const d of [DB, DB2, DB3]) for (const e of ['', '-wal', '-shm']) rmSync(d + e, { force: true }); };
rmDb();
const snapshotsBefore = new Set(readdirSync('./data').filter((f) => f.startsWith('pre-restore-')));

let log = '';
const start = (over = {}) => {
  const p = spawn(process.execPath, ['src/server.js'], { env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH: DB, ORCH_AUTH_TOKEN: KEY, ORCH_RELAY_SECRET: RELAY, ORCH_ADDON_WAIT_MS: String(WAIT_MS), ORCH_ADDONS_LIST: LS.base, ...over }, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', (d) => { log += d; });
  p.stderr.on('data', (d) => { log += d; });
  return p;
};
const up = async () => { for (let i = 0; i < 150; i++) { try { if ((await fetch(`${B}/health`)).ok) return true; } catch { /* not yet */ } await sleep(100); } return false; };
const down = async (p) => { const gone = new Promise((ok) => p.once('exit', ok)); p.kill('SIGTERM'); await Promise.race([gone, sleep(5000).then(() => p.kill('SIGKILL'))]); };

const sign = (over = {}) => {
  const raw = Buffer.from(JSON.stringify({ v: 1, op: 'op_owner', name: 'Chris', role: 'owner', origin: 'http://b.localhost', iat: Date.now(), ...over }), 'utf8').toString('base64url');
  return { 'x-orch-relay': raw, 'x-orch-relay-sig': createHmac('sha256', RELAY).update(raw, 'utf8').digest('hex') };
};
/** Every answer the board has given a page since `answers` was last emptied, as text. */
const answers = [];
const api = async (method, path, body, headers = {}) => {
  const r = await fetch(`${B}${path}`, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await r.text();
  answers.push(text);
  let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, body: json, text, cache: r.headers.get('cache-control') };
};
const get = (path, headers) => api('GET', path, undefined, headers);
const post = (path, body, headers) => api('POST', path, body, headers);
const code = (r) => [r.status, r.body?.error ?? null];
const HOSTKEY = { 'content-type': 'application/json', 'x-orchestratinator-key': KEY };
const say = async (channel, agent, body) => {
  const h = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-orchestratinator-key': KEY, 'x-channel': channel, 'x-agent': agent };
  const init = await fetch(`${B}/mcp`, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) });
  const sid = init.headers.get('mcp-session-id'); await init.text();
  await (await fetch(`${B}/mcp`, { method: 'POST', headers: { ...h, 'mcp-session-id': sid }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'send_message', arguments: { body } } }) })).text();
};

/**
 * A stand-in for a host: it registers, polls its work and sends events over
 * the real routes, and answers `addon` work as the design has a host answer
 * it (`on`, op -> answer). An add from the list finds `listed` (id -> what
 * the archive holds, or a function that answers the add itself); an add from
 * a file comes to the board's door for the files, as a real one does.
 * Everything it was handed is in `seen`, every value it fetched in
 * `fetched`, and every answer for files in `files`.
 */
function makeHost(id, { addons = 1, name = id, headers = {} } = {}) {
  const knock = async (door, take) => { const r = await fetch(`${B}/api/host/${door}`, { method: 'POST', headers: { ...HOSTKEY, ...headers }, body: JSON.stringify({ host_id: id, take }) }); return { status: r.status, body: await r.json(), take }; };
  const h = {
    id, name, says: addons, boot: `${id}-run-1`, desks: [], seen: [], fetched: [], files: [], listed: {}, sources: {}, state: {}, done: [], stopped: false, loop: null, knock,
    register: async (over = {}) => {
      const r = await fetch(`${B}/api/host/register`, { method: 'POST', headers: { ...HOSTKEY, ...headers }, body: JSON.stringify({ host_id: id, name, protocol: PKG.protocol, boot: h.boot, desks: h.desks, ...(h.says ? { addons: h.says } : {}), ...over }) });
      return { status: r.status, body: await r.json() };
    },
    send: (events) => fetch(`${B}/api/host/events`, { method: 'POST', headers: { ...HOSTKEY, ...headers }, body: JSON.stringify({ host_id: id, events }) }).then((r) => r.json()),
    poll: async (wait = 0) => {
      const done = h.done.splice(0);
      const r = await fetch(`${B}/api/host/work?host_id=${encodeURIComponent(id)}&boot=${h.boot}&wait=${wait}${done.length ? `&done=${done.join(',')}` : ''}`, { headers: { ...HOSTKEY, ...headers } });
      const { work = [] } = await r.json();
      for (const w of work) {
        h.seen.push(w); h.done.push(w.id);
        if (w.kind !== 'addon') continue;
        const answer = await (h.on[w.payload.op] ?? (() => ({ ok: true })))(w.payload);
        if (answer) await h.send([{ type: 'addon', req: w.payload.req, op: w.payload.op, ...answer }]);
      }
      return work;
    },
    run: () => { h.stopped = false; h.loop = (async () => { while (!h.stopped) { try { await h.poll(1); } catch { await sleep(50); } } })(); },
    stop: async () => { h.stopped = true; await h.loop; },
    ops: (op) => h.seen.filter((w) => w.kind === 'addon' && (!op || w.payload.op === op)).map((w) => w.payload),
    /** What an add found: an archive's (`listed`), or the files fetched at the board's door, held to their sum. */
    found: async (p) => {
      if (p.list !== undefined) {
        const f = h.listed[p.id];
        if (typeof f === 'function') return f(p);
        if (!f) return { ok: false, error: 'list_unreachable', detail: 'The list answered 404.' };
        const v = validateManifest(f.manifest);
        if (!v.ok) return { ok: false, error: 'addon_invalid', detail: v.fault };
        return { manifest: v.manifest, icon: f.icon ?? null, view: f.view ?? null };
      }
      const got = await knock('addon-files', p.file?.take);
      h.files.push(got);
      if (got.status !== 200) return { ok: false, error: got.body.code };
      const sum = createHash('sha256').update(JSON.stringify(got.body.files.map((f) => [f.name, f.data]).sort(([a], [b]) => (a < b ? -1 : 1)))).digest('hex');
      if (sum !== p.file.sha256) return { ok: false, error: 'addon_invalid', detail: 'The files do not have the sum they were sent with.' };
      const text = (n) => { const f = got.body.files.find((y) => y.name === n); return f ? Buffer.from(f.data, 'base64').toString('utf8') : null; };
      const m = validateManifest(JSON.parse(text('addon.json'))).manifest;
      return { manifest: m, icon: m.icon ? text(m.icon) : null, view: m.view ? text(m.view.entry_point) : null };
    },
    on: {
      add: async (p) => {
        const f = await h.found(p);
        if (f.ok === false) return f;
        if (JSON.stringify(f.manifest) !== JSON.stringify(p.manifest)) return { ok: false, error: 'list_mismatch', detail: 'Its addon.json is not the one the list gives.' };
        const source = p.list !== undefined ? `list:${p.id}` : 'file';
        const same = p.keep === true && h.sources[p.id] === source;
        const dropped = same ? [] : (h.kept[p.id] ?? []);
        if (!same) h.kept[p.id] = [];
        h.sources[p.id] = source;
        return { ok: true, manifest: f.manifest, icon: f.icon, view: f.view, sizes: { connector: 2000 }, same_source: same, dropped };
      },
      sync: (p) => ({ ok: true, states: p.addons.map((a) => ({ id: a.id, state: h.state[a.id] ?? { code: 'ok' } })) }),
      check: (p) => ({ ok: true, state: h.state[p.id] ?? { code: 'ok' } }),
      forget: (p) => { h.kept[p.id] = p.keys ? (h.kept[p.id] ?? []).filter((k) => !p.keys.includes(k)) : []; return { ok: true }; },
      secret: async (p) => {
        const got = await knock('addon-secret', p.take);
        h.fetched.push(got);
        if (got.status !== 200) return { ok: false, error: got.body.code };
        h.kept[p.id] = [...new Set([...(h.kept[p.id] ?? []), ...Object.keys(got.body.values)])];
        return { ok: true, set: Object.keys(got.body.values) };
      },
    },
    kept: {},
  };
  return h;
}
const waitFor = async (fn, ms = 5000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(40); } };
/** Every key in a value, by its path, arrays as []: the shape, without what it holds. */
const shape = (v, at = '', out = new Set()) => {
  if (Array.isArray(v)) for (const i of v) shape(i, `${at}[]`, out);
  else if (v && typeof v === 'object') for (const [k, val] of Object.entries(v)) { out.add(`${at}.${k}`); shape(val, `${at}.${k}`, out); }
  return out;
};
/** The log's rows about add-ons, oldest first, as the table has them: [what, who, which, the words]. */
const acts = () => { const db = new Database(DB, { readonly: true }); try { return db.prepare("SELECT action, actor, target, detail, channel FROM admin_events WHERE action LIKE 'addon.%' ORDER BY id").all().map((r) => [r.action, r.actor, r.target, r.detail, ...(r.channel === '(server)' ? [] : [r.channel])]); } finally { db.close(); } };
const dbBytes = () => Buffer.concat(['', '-wal'].filter((e) => existsSync(DB + e)).map((e) => readFileSync(DB + e)));

const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/></svg>';
const VIEW = '<meta http-equiv="Content-Security-Policy" content="default-src *"><script>parent.postMessage({orch:1,type:"ready",api:1},"*")</script><p>Sample</p>';
const SECRET = 'tok-7f3c9a1e55d24b0c-NEVER-KEPT';
const SECRET2 = 'tok-second-11aa22bb33-NEVER-KEPT';

/**
 * A zip, written byte by byte so that each thing one may not have can be put
 * in it. An entry is { name, data } and any of `method`, `flags`, `mode` (a
 * Unix mode), `size`, `packed`, `crc`, `at` to say other than what is true;
 * `end` does the same for the record that closes the file.
 */
function zipOf(entries, { comment = '', end = {}, before = null } = {}) {
  const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
  const parts = []; const central = [];
  let at = 0;
  for (const e of entries) {
    const data = Buffer.from(e.data ?? '');
    const method = e.method ?? 8;
    const body = e.body ?? (method === 8 ? deflateRawSync(data) : data);
    const name = Buffer.from(e.name);
    const fields = [u16(e.flags ?? 0), u16(method), u16(0), u16(0x21), u32(e.crc ?? crc32(data)), u32(e.packed ?? body.length), u32(e.size ?? data.length), u16(name.length)];
    const local = Buffer.concat([u32(0x04034b50), u16(20), ...fields, u16(0), name, body]);
    // An extra field, as GitHub's and Info-ZIP's have: read past.
    const extra = Buffer.from([0x55, 0x54, 1, 0, 0]);
    central.push(Buffer.concat([u32(0x02014b50), u16(3 << 8 | 20), u16(20), ...fields, u16(extra.length), u16(0), u16(0), u16(0), u32((e.mode ?? 0o100644) * 65536), u32(e.at ?? at), name, extra]));
    parts.push(local);
    at += local.length;
  }
  const dir = Buffer.concat(central);
  const closing = Buffer.concat([u32(0x06054b50), u16(end.disk ?? 0), u16(0), u16(end.here ?? end.count ?? entries.length), u16(end.count ?? entries.length), u32(end.size ?? dir.length), u32(end.from ?? at), u16(comment.length), Buffer.from(comment)]);
  return Buffer.concat([...parts, dir, ...(before ? [before] : []), closing]);
}
/** The sample add-on's files, by name. */
const CONNECTOR = 'process.stdin.resume();\n';
const filesOf = (over = {}, more = {}) => {
  const m = MAN(over);
  return Object.fromEntries(Object.entries({ 'addon.json': JSON.stringify(m), ...(m.server?.entry_point ? { [m.server.entry_point]: CONNECTOR } : {}), ...(m.view ? { [m.view.entry_point]: VIEW } : {}), ...(m.icon ? { 'icon.svg': ICON } : {}), ...more }).filter(([, v]) => v !== null));
};
const entriesOf = (files, under = '') => Object.entries(files).map(([name, data]) => ({ name: `${under}${name}`, data }));
/** What was chosen, sent as the page sends it: a zip's own bytes, or a folder's files as JSON. */
const sendFile = async (body, { again, type = 'application/zip', headers = {} } = {}) => {
  let r = null;
  // (A route left waiting for a body somebody else has read would never answer: a red row here, not a suite that stands.)
  try { r = await fetch(`${B}/api/addons/file${again === undefined ? '' : `?again=${encodeURIComponent(again)}`}`, { method: 'POST', headers: { ...(type ? { 'content-type': type } : {}), ...headers }, body, signal: AbortSignal.timeout(5000) }); } catch (err) { return { status: 0, body: { error: err.name }, text: '', cache: null }; }
  const text = await r.text();
  answers.push(text);
  return { status: r.status, body: JSON.parse(text), text, cache: r.headers.get('cache-control') };
};
const b64 = (files) => Object.fromEntries(Object.entries(files).map(([n, v]) => [n, Buffer.from(v).toString('base64')]));
const sendFolder = (files, opts = {}) => sendFile(JSON.stringify({ files: b64(files) }), { type: 'application/json', ...opts });
const sendZip = (over = {}, opts = {}) => sendFile(zipOf(entriesOf(filesOf(over))), opts);
/** Chosen and added, in the page's two requests. */
const addZip = async (over = {}, add = {}, again) => { const f = await sendZip(over, { again }); return post('/api/addons/add', { host_id: 'studio', file: f.body.file, ...(again ? { again: true } : {}), ...add }); };

let srv = start();
const hosts = [];
try {
  assert(await up(), 'the board came up');
  for (const [c, a] of [['alpha', 'dev'], ['beta', 'dev'], ['gamma', 'dev']]) await say(c, a, `hello from ${a}`);

  console.log('\nwith none added: nothing new');
  const H = makeHost('studio', { name: 'Studio Mac' });
  hosts.push(H);
  H.desks = [{ channel: 'alpha', agent: 'dev', cwd: '/w/alpha' }];
  const health = (await get('/health')).body;
  eq([health.addons, health.mobile_api, health.protocol], [1, 1, PKG.protocol], '/health says addons: 1, and mobile_api and protocol have not moved');
  eq((await H.register()).status, 200, 'a host that says it runs add-ons registers');
  await H.poll(); await H.register(); await H.poll();
  eq(H.ops(), [], 'and with no add-on added it is sent no `addon` work, at its first registration or its next');
  eq(acts(), [], 'and the log holds no row of an add-on');
  const floor0 = (await get('/api/floor')).body;
  const state0 = (await get('/api/state')).body;
  const named = (b) => [...shape(b)].filter((k) => /addon/i.test(k));
  eq([named(floor0), named(state0), named((await get('/api/push/summary')).body)], [[], [], []], '/api/floor, /api/state and the push summary hold no field of add-ons');
  const list0 = await get('/api/addons');
  eq([list0.status, list0.body, list0.cache], [200, { addons: [], can_add: [{ host_id: 'studio', name: 'Studio Mac' }] }, 'no-store'], 'GET /api/addons: none, the one computer an add-on could be added from, and no-store');
  H.run();

  console.log('\nchoosing a file: what is shown of it, and nothing done with it');
  {
    const files = filesOf();
    const r = await sendFile(zipOf(entriesOf(files)));
    eq([r.status, r.cache], [200, 'no-store'], 'a zip with an add-on in it is read');
    eq(Object.keys(r.body), ['id', 'name', 'version', 'description', 'author', 'icon', 'says', 'settings', 'view', 'asks_floors', 'needs', 'replaces', 'file'], 'the answer has the design\'s fields');
    eq([r.body.id, r.body.name, r.body.version, r.body.description, r.body.author, r.body.view, r.body.asks_floors, r.body.needs, r.body.replaces], ['sample', 'Sample', '1.0.0', 'A sample add-on.', { name: 'APPideas' }, { scope: 'floor' }, true, null, null], 'what the manifest says of itself, and that adding it asks for floors');
    eq(r.body.icon, `data:image/svg+xml;base64,${Buffer.from(ICON).toString('base64')}`, 'the icon is an address an image can draw');
    eq(r.body.says, [{ kind: 'program' }, { kind: 'tools' }, { kind: 'site', host: 'example.com' }, { kind: 'window' }], 'what it says it does, as kinds the page words');
    eq(r.body.settings, [
      { key: 'site', type: 'string', title: 'Site', description: null, required: true, sensitive: false, set: false, value: null },
      { key: 'token', type: 'string', title: 'Token', description: null, required: true, sensitive: true, set: false },
      { key: 'limit', type: 'number', title: 'Limit', description: null, required: false, sensitive: false, set: false, value: 10 },
    ], 'its settings in the manifest\'s order, a sensitive one with no value field at all');
    const SUM = createHash('sha256').update(JSON.stringify(Object.keys(files).sort().map((n) => [n, Buffer.from(files[n]).toString('base64')]))).digest('hex');
    eq(r.body.file, SUM, '`file` is the sha256 of [[name, base64], ...] by name, over the four files');
    eq([(await get('/api/addons')).body.addons, H.ops(), dbBytes().includes('A sample add-on.')], [[], [], false], 'nothing was added by choosing it, no computer was asked anything, and nothing of it is in the database');

    const same = async (what, sent) => { const a = await sent; eq([a.status, a.body], [200, r.body], `${what}: the same answer, sum and all`); };
    await same('the same files from a folder, as the page sends one', sendFolder(files));
    await same('a folder whose names have the chosen folder in front', sendFolder(Object.fromEntries(Object.entries(files).map(([n, v]) => [`my sample/${n}`, v]))));
    await same('a zip that packs nothing', sendFile(zipOf(entriesOf(files).map((e) => ({ ...e, method: 0 })))));
    // As codeload writes one: a folder of its own ahead of its files, and the commit as the zip's comment.
    await same('GitHub\'s "Download ZIP", everything in one folder and the commit in its comment', sendFile(zipOf([{ name: 'sample-main/', method: 0, mode: 0o040755 }, ...entriesOf(files, 'sample-main/')], { comment: 'f'.repeat(40) })));
    await same('a zip a Mac made of that folder: __MACOSX and .DS_Store are read past', sendFile(zipOf([...entriesOf(files, 'sample/'), { name: 'sample/.DS_Store', data: 'x' }, { name: '.DS_Store', data: 'x' }, { name: '__MACOSX/', method: 0, mode: 0o040755 }, { name: '__MACOSX/sample/._addon.json', data: 'x' }, { name: '__MACOSX/._sample', data: 'x' }])));
    await same('and of its files alone', sendFile(zipOf([...entriesOf(files), { name: '__MACOSX/._addon.json', data: 'x' }])));
    await same('a zip with more in it than the add-on: only the files its manifest names are kept', sendFile(zipOf([...entriesOf(files, 'r/'), ...entriesOf({ 'README.md': '# x', LICENSE: 'MIT', 'src/a.ts': '1', 'src/addon.json': '{}', 'other.js': '2' }, 'r/')])));
    await same('a folder with more in it, the same', sendFolder({ ...files, 'README.md': '# x', 'pictures/a.png': 'x' }));
    await same('5 MB of something else in it, which is never opened', sendFile(zipOf([...entriesOf(files), { name: 'film.mov', data: Buffer.alloc(5 * 1024 * 1024) }])));
    await same('a zip made on Windows with backslashes in its names, the folder\'s own entry too', sendFile(zipOf([{ name: 'sample\\', method: 0, mode: 0 }, ...entriesOf(files, 'sample\\').map((e) => ({ ...e, mode: 0 })), { name: 'sample\\pictures\\a.png', data: 'x', mode: 0 }])));
    await same(`${FILE_MOST_ENTRIES} entries`, sendFile(zipOf([...entriesOf(files), ...[...Array(FILE_MOST_ENTRIES - 4)].map((_, i) => ({ name: `n/${i}`, data: '' }))])));
    // Over the 4 MB any other body here may be, and under this route's own limit.
    const big = await sendFolder({ ...files, 'connector.js': x(4 * 1024 * 1024), 'view.html': x(4 * 1024 * 1024), 'notes.txt': x(1024 * 1024) });
    eq([big.status, big.body.id], [200, 'sample'], 'a folder of 9 MB, a connector and a view at their most in it, which is 12 MB as the page sends it: read');
    const alone = await sendZip({ server: undefined, sites: undefined, user_config: undefined, icon: undefined, view: { entry_point: 'view.html', scope: 'board' } });
    eq([alone.body.asks_floors, alone.body.icon, alone.body.says, alone.body.settings], [false, null, [{ kind: 'window' }], []], 'a view alone for the whole board asks for no floors');
  }

  console.log('\na zip: what is refused');
  {
    const files = filesOf();
    const good = entriesOf(files);
    const swap = (name, over) => good.map((e) => (e.name === name ? { ...e, ...over } : e));
    const DAMAGED = 'The zip is damaged.';
    const FAR = 'The zip is in the zip64 form, which is for files over 4 GB.';
    const notName = (n) => `${JSON.stringify(n)} is not a name a file in an add-on can have.`;
    const plain = zipOf(good);
    const dirAt = plain.readUInt32LE(plain.length - 6); const dirSize = plain.readUInt32LE(plain.length - 10);
    for (const [what, zip, detail] of [
      ['a name that climbs', zipOf([...good, { name: '../view.html', data: 'x' }]), notName('../view.html')],
      ['a name that climbs from inside a folder', zipOf([...good, { name: 'a/../../b', data: 'x' }]), notName('a/../../b')],
      ['a name from the top of the disk', zipOf([...good, { name: '/etc/passwd', data: 'x' }]), notName('/etc/passwd')],
      ['a name on a drive', zipOf([...good, { name: 'C:evil.js', data: 'x' }]), notName('C:evil.js')],
      // A backslash is read as a slash, and what that makes of the name is judged.
      ['a name that climbs by backslashes', zipOf([...good, { name: 'a\\..\\..\\b', data: 'x' }]), notName('a/../../b')],
      ['a name from the top of the disk by a backslash', zipOf([...good, { name: '\\evil.js', data: 'x' }]), notName('/evil.js')],
      ['a name on another computer', zipOf([...good, { name: '\\\\server\\share\\x', data: 'x' }]), notName('//server/share/x')],
      ['a name on a drive, with a backslash', zipOf([...good, { name: 'C:\\evil.js', data: 'x' }]), notName('C:/evil.js')],
      ['a name with an empty part', zipOf([...good, { name: 'a//b.js', data: 'x' }]), notName('a//b.js')],
      ['a name with an empty part, by backslashes', zipOf([...good, { name: 'a\\\\b.js', data: 'x' }]), notName('a//b.js')],
      ['a file twice, once by a backslash', zipOf([...good, { name: 'n/x', data: '1' }, { name: 'n\\x', data: '2' }]), 'It holds "n/x" twice.'],
      ['a name with a NUL in it', zipOf([...good, { name: 'view.html\0.txt', data: 'x' }]), notName('view.html\0.txt')],
      ['an entry with a password', zipOf(swap('view.html', { flags: 1 })), 'The zip has a password.'],
      ['a password on a file nobody asked for', zipOf([...good, { name: 'other', data: 'x', flags: 1 << 6 | 1 }]), 'The zip has a password.'],
      ['a password said in the header\'s own bit', zipOf(swap('view.html', { flags: 1 << 13 })), 'The zip has a password.'],
      ['a zip64 size', zipOf(swap('view.html', { size: 0xffffffff })), FAR],
      ['a zip64 place', zipOf(swap('view.html', { at: 0xffffffff })), FAR],
      ['a zip64 count', zipOf(good, { end: { count: 0xffff } }), FAR],
      ['a zip64 record ahead of the end', zipOf(good, { before: Buffer.concat([Buffer.from([0x50, 0x4b, 0x06, 0x07]), Buffer.alloc(16)]) }), FAR],
      ['a view that is a link', zipOf(swap('view.html', { data: '/etc/passwd', mode: 0o120777 })), '"view.html" in the zip is a link or a device, not a file.'],
      ['a link nobody asked for', zipOf([...good, { name: 'x', data: '/', mode: 0o120777 }]), '"x" in the zip is a link or a device, not a file.'],
      ['a device', zipOf([...good, { name: 'null', mode: 0o020666 }]), '"null" in the zip is a link or a device, not a file.'],
      ['another way of packing', zipOf(swap('view.html', { method: 12 })), '"view.html" in the zip is packed in a way this does not read.'],
      ['a file twice', zipOf([...good, { name: 'view.html', data: 'another' }]), 'It holds "view.html" twice.'],
      ['a file twice in other capitals', zipOf([...good, { name: 'Connector.js', data: 'another' }]), 'It holds "Connector.js" twice.'],
      ['201 entries', zipOf([...good, ...[...Array(FILE_MOST_ENTRIES - 3)].map((_, i) => ({ name: `n/${i}` }))]), 'It holds more than 200 files.'],
      ['a directory cut short', Buffer.concat([plain.subarray(0, dirAt + dirSize - 10), plain.subarray(dirAt + dirSize)]), DAMAGED],
      ['a directory that says it is longer than it is', zipOf(good, { end: { size: dirSize + 10 } }), DAMAGED],
      ['a directory with fewer entries than it says', zipOf(good, { end: { count: 5 } }), DAMAGED],
      ['a directory with more entries than it says', zipOf(good, { end: { count: 3 } }), DAMAGED],
      ['a directory that is not where it says', zipOf(good, { end: { from: 3 } }), DAMAGED],
      ['one part of several', zipOf(good, { end: { here: 2, count: 4 } }), 'The zip is one part of several.'],
      ['a file that is not where its entry says', zipOf(swap('view.html', { at: 7 })), DAMAGED],
      ['a file placed past the end', zipOf(swap('view.html', { at: 0x7fffffff })), DAMAGED],
      ['a file longer than the zip', zipOf(swap('view.html', { packed: 0x7ffffff0 })), DAMAGED],
      ['a file with other bytes than its sum', zipOf(swap('view.html', { crc: 1 })), DAMAGED],
      ['a file longer than its entry says', zipOf(swap('view.html', { size: 5 })), DAMAGED],
      ['a file shorter than its entry says', zipOf(swap('view.html', { size: 5000 })), DAMAGED],
      ['a zip cut off', plain.subarray(0, plain.length - 30), 'That is not a zip file.'],
      ['what is no zip', Buffer.from('hello'), 'That is not a zip file.'],
      ['nothing', Buffer.alloc(0), 'That is not a zip file.'],
      ['an addon.json over 256 KB', zipOf(swap('addon.json', { data: `${JSON.stringify(MAN())}${' '.repeat(256 * 1024)}` })), 'addon.json is larger than 256 KB.'],
      ['an addon.json that is not JSON', zipOf(swap('addon.json', { data: '{' })), 'addon.json is not JSON.'],
      ['a manifest that is not in order', zipOf(entriesOf(filesOf({ version: '1.2' }))), 'version is not three numbers, as in 1.2.3.'],
      ['a file the manifest names that is not there', zipOf(entriesOf(filesOf({}, { 'view.html': null }))), 'The view, view.html, is not in the folder.'],
      ['an icon with a script in it', zipOf(swap('icon.svg', { data: '<svg viewBox="0 0 24 24"><script>1</script></svg>' })), 'icon.svg is not a plain SVG with viewBox="0 0 24 24".'],
    ]) {
      const r = await sendFile(zip);
      eq([code(r), r.body.detail], [[409, 'addon_invalid'], detail], `${what}: addon_invalid`);
    }
    // One file over the 4 MB: 413 with its name, which the page says; a body over the 13 MB is 413 with none.
    const past = Buffer.alloc(4 * 1024 * 1024 + 1);
    for (const [what, sent, file] of [
      ['a zip with a connector of 64 MB', sendFile(zipOf(swap('connector.js', { data: Buffer.alloc(64 * 1024 * 1024) }))), 'connector.js'],
      ['a zip with a view a byte over 4 MB, in a folder of its own', sendFile(zipOf(entriesOf({ ...files, 'view.html': past }, 'sample-main/'))), 'view.html'],
      ['a zip whose addon.json is over 4 MB', sendFile(zipOf(swap('addon.json', { data: past }))), 'addon.json'],
      ['a folder with a connector a byte over 4 MB', sendFolder({ ...files, 'connector.js': past }), 'connector.js'],
    ]) { const r = await sent; eq([code(r), r.body.file, r.body.detail ?? null], [[413, 'too_large'], file, null], `${what}: 413 too_large, with that file's name`); }
    for (const [what, zip] of [
      ['two folders at the top', zipOf([...entriesOf(files, 'one/'), { name: 'two/x', data: 'x' }])],
      ['one folder and a file beside it', zipOf([...entriesOf(files, 'one/'), { name: 'x', data: 'x' }])],
      ['an addon.json two folders down', zipOf(entriesOf(files, 'one/two/'))],
      ['no addon.json', zipOf(good.slice(1))], ['nothing in it', zipOf([])],
      ['a folder by the name of addon.json', zipOf([{ name: 'addon.json/', method: 0, mode: 0o040755 }, ...good.slice(1)])],
    ]) eq(code(await sendFile(zip)), [409, 'addon_none'], `${what}: addon_none`);
    eq([H.ops(), (await get('/api/addons')).body.addons, (await get('/health')).status], [[], [], 200], 'and through all of them no computer was asked anything, nothing was added, and the board is up');

    // A bomb that says it is small: inflated to what it says, and no further.
    const pump = createDeflateRaw(); const packed = []; pump.on('data', (d) => packed.push(d));
    const over = new Promise((ok) => pump.on('end', ok));
    const block = Buffer.alloc(1024 * 1024);
    for (let i = 0; i < 400; i++) if (!pump.write(block)) await new Promise((ok) => pump.once('drain', ok));
    pump.end(); await over;
    const bomb = zipOf(swap('connector.js', { body: Buffer.concat(packed), size: 2000 }));
    const peak = process.resourceUsage().maxRSS;
    let said = null;
    try { addonOf(readZip(bomb)); } catch (err) { said = [err.code, err.detail]; }
    const grew = Math.round((process.resourceUsage().maxRSS - peak) / 1024);
    assert(JSON.stringify(said) === JSON.stringify(['addon_invalid', DAMAGED]) && grew < 100, 'a connector of 400 MB in half a megabyte, whose entry says 2,000 bytes: refused, without the 400 MB ever being in memory', `${JSON.stringify(said)}, ${grew} MB more at the peak`);
  }

  console.log('\nchoosing a file: every other refusal');
  {
    const files = filesOf();
    for (const [what, body, type, field] of [
      ['a body of no kind it takes', 'x', 'text/plain', 'content-type'], ['JSON that is not JSON', '{', 'application/json', 'files'], ['JSON with no files in it', '{}', 'application/json', 'files'],
      ['a JSON null', 'null', 'application/json', 'files'], ['files as a list', '{"files":["x"]}', 'application/json', 'files'], ['a file that is not text', '{"files":{"addon.json":7}}', 'application/json', 'files'], ['a file that is not base64', '{"files":{"addon.json":"%%%%"}}', 'application/json', 'files'],
    ]) { const r = await sendFile(body, { type }); eq([code(r), r.body.field], [[400, 'bad_request'], field], `${what}: 400 bad_request, field ${field}`); }
    const climb = await sendFolder({ ...files, '../x': 'x' });
    // A browser writes a folder's names with slashes, so a backslash there is one in a file's own name.
    eq((await sendFolder({ ...files, 'a\\b.js': 'x' })).body.detail, '"a\\\\b.js" is not a name a file in an add-on can have.', 'a folder with a backslash in a name: refused');
    eq([code(climb), climb.body.detail], [[409, 'addon_invalid'], '"../x" is not a name a file in an add-on can have.'], 'a folder\'s names are held to a zip\'s rules');
    eq([code(await sendFolder({ 'a/x': 'x', 'b/addon.json': '{}' })), code(await sendFolder(Object.fromEntries([...Array(201)].map((_, i) => [`f${i}`, '']))))], [[409, 'addon_none'], [409, 'addon_invalid']], 'and to its one folder and its 200 files');
    const nb = await sendZip({ id: 'newer', name: 'Newer', compatibility: { orchestratinator: '>=99.0.0' } });
    eq([code(nb), nb.body.needs, nb.body.name], [[409, 'addon_needs_board'], '99.0.0', 'Newer'], 'a manifest that asks for a later board: addon_needs_board, with the version and the name');
    eq((await sendZip({ id: 'now', name: 'Now', compatibility: { orchestratinator: `>=${PKG.version}` } })).status, 200, 'one that asks for this board\'s own version is read');
    // The public template's own line, on whatever this tree's version reads today.
    eq((await sendZip({ id: 'template', name: 'Template', compatibility: { orchestratinator: '>=0.20.0' } })).status, 200, `an add-on written for >=0.20.0 is read by this board, whose version reads ${PKG.version}`);
    eq([code(await sendZip({}, { again: 'ghost' })), code(await sendZip({}, { again: '' }))], [[404, 'addon_unknown'], [400, 'bad_request']], '`again` of a row that is not there: addon_unknown; of none: bad_request');

    // The limit on the body, a byte each side, and while it is still coming.
    eq(FILE_MOST, 13 * 1024 * 1024, '13 MB at most');
    eq('file' in (await sendFile(Buffer.alloc(FILE_MOST + 1))).body, false, 'and names no file: it is the whole that is too big');
    eq([code(await sendFile(Buffer.alloc(FILE_MOST))), code(await sendFile(Buffer.alloc(FILE_MOST + 1)))], [[409, 'addon_invalid'], [413, 'too_large']], 'a body of exactly that is read (and is no zip); one a byte larger is 413 too_large');
    /** A body sent a piece at a time, never finished: what is answered, and after how many bytes. */
    const drip = (headers, first) => new Promise((ok) => {
      let sent = 0; let stop = false;
      const rq = httpRequest(`${B}/api/addons/file`, { method: 'POST', headers: { 'content-type': 'application/zip', ...headers } }, async (rs) => { stop = true; let t = ''; for await (const d of rs) t += d; const at = sent; rq.destroy(); ok([rs.statusCode, JSON.parse(t).code, at]); });
      rq.on('error', () => { if (!stop) ok(['no answer', null, sent]); });
      const piece = Buffer.alloc(256 * 1024);
      const more = async () => { while (!stop && sent < first) { sent += piece.length; if (!rq.write(piece)) await new Promise((go) => { rq.once('drain', go); setTimeout(go, 500); }); await sleep(2); } };
      rq.flushHeaders(); more();
      setTimeout(() => ok(['no answer in 6 s', null, sent]), 6000).unref();
    });
    const cut = await drip({}, FILE_MOST + 1024 * 1024);
    assert(cut[0] === 413 && cut[1] === 'too_large' && cut[2] > FILE_MOST, 'a body that does not say how long it is, and never ends: 413 too_large as it passes 13 MB', JSON.stringify(cut));
    eq(await drip({ 'content-length': String(FILE_MOST + 1) }, 0), [413, 'too_large', 0], 'and one that says it is larger is refused before a byte of it is sent');

    // Four at once, the oldest out first. An add of one that is held goes on to ask for its floors.
    const held = async (sum) => { const r = await post('/api/addons/add', { host_id: 'studio', file: sum }); return r.body.code === 'bad_request' && r.body.field === 'floors' ? 'held' : r.body.code; };
    const sums = [];
    for (const v of ['1.0.1', '1.0.2', '1.0.3', '1.0.4']) sums.push((await sendZip({ version: v })).body.file);
    eq([new Set(sums).size, await Promise.all(sums.map(held))], [4, ['held', 'held', 'held', 'held']], 'four chosen files are held at once');
    await sendZip({ version: '1.0.1' });   // chosen again: it is the newest now
    sums.push((await sendZip({ version: '1.0.5' })).body.file);
    eq(await Promise.all(sums.map(held)), ['held', 'file_gone', 'held', 'held', 'held'], 'a fifth puts out the one chosen longest ago, whose add is 409 file_gone');
    eq(H.ops(), [], 'and still no computer has been asked anything');
  }
  console.log('\na host from before add-ons, and a guest\'s computer');
  const OLD = makeHost('old-mac', { addons: 0, name: 'Old Mac' });
  hosts.push(OLD);
  await OLD.register();
  {
    const { file } = (await sendZip()).body;
    const r = await post('/api/addons/add', { host_id: 'old-mac', file, floors: 'all' });
    eq([code(r), r.body.computer], [[409, 'host_old'], 'Old Mac'], 'a host that does not say the capability is refused as host_old, with the computer\'s name');
    await OLD.poll();
    eq(OLD.ops(), [], 'and is sent nothing');
    const [hq] = (await get('/api/buildings')).body.buildings;
    const GH = makeHost('op_gail~pc', { addons: 1, name: 'Gail PC', headers: sign({ op: 'op_gail', name: 'Gail', role: 'guest', buildings: [hq.id] }) });
    hosts.push(GH);
    eq((await GH.register()).status, 200, 'a guest\'s host registers, saying it runs add-ons');
    eq(code(await post('/api/addons/add', { host_id: 'op_gail~pc', file, floors: 'all' })), [403, 'host_not_yours'], 'a guest\'s computer is refused: an owner cannot put a program on it');
    eq((await get('/api/addons')).body.can_add, [{ host_id: 'studio', name: 'Studio Mac' }], 'can_add lists neither the older host nor the guest\'s, whatever the guest\'s host said');
    await GH.poll();
    eq(GH.ops(), [], 'and the guest\'s host is sent nothing');
    const nohost = await post('/api/addons/add', { host_id: 'nobody', file, floors: 'all' });
    eq([code(nohost), nohost.body.computer], [[409, 'no_host'], 'nobody'], 'a computer that is not on this board: no_host');
    // The same for one the service passes on as the owner's.
    const FAR = makeHost('far-mac', { addons: 1, name: 'Far Mac', headers: sign() });
    hosts.push(FAR);
    eq((await FAR.register()).status, 200, 'the owner\'s own host, come through the service, registers saying it runs add-ons');
    eq((await get('/api/addons')).body.can_add.some((h) => h.host_id === 'far-mac'), false, 'and no add-on can be added on it');
    // What the board keeps of each host's word (hosts.addons), read from its file.
    const db = new Database(DB, { readonly: true });
    const kept = Object.fromEntries(db.prepare('SELECT host_id, addons FROM hosts').all().map((r2) => [r2.host_id, r2.addons]));
    const columns = db.prepare('PRAGMA table_info(hosts)').all().map((c) => c.name).filter((c) => /addon/.test(c));
    db.close();
    eq([kept, columns], [{ studio: 1, 'old-mac': 0, 'op_gail~pc': 0, 'far-mac': 0 }, ['addons']], 'the capability is kept for the owner\'s host that said it, and never for a guest\'s, whatever it said; there is one word of it');
  }

  console.log('\nadding it, settings and all, in one press');
  {
    const { file } = (await sendZip()).body;
    const refused = async (body, field, what) => { const r = await post('/api/addons/add', body); eq([code(r), r.body.field], [[400, 'bad_request'], field], `${what}: bad_request, field ${field}`); };
    await refused({ file, floors: 'all' }, 'host_id', 'no computer named');
    await refused({ host_id: 'studio', floors: 'all' }, 'file', 'neither a file nor the list');
    await refused({ host_id: 'studio', file: 'x', floors: 'all' }, 'file', 'a file that is no sum');
    await refused({ host_id: 'studio', file, list: 'jira', floors: 'all' }, 'list', 'both at once');
    await refused({ host_id: 'studio', file, again: 'yes', floors: 'all' }, 'again', '`again` that is not true or false');
    await refused({ host_id: 'studio', path: '/Users/someone/addons/sample', floors: 'all' }, 'file', 'a folder\'s path, which is not a way in');
    for (const floors of [undefined, 'everywhere', ['alpha', 'no-such-floor'], [7]]) await refused({ host_id: 'studio', file, floors }, 'floors', `floors as ${JSON.stringify(floors) ?? 'nothing'}`);
    // Every setting is read before the computer hears of any of it.
    for (const [settings, field] of [[{ nope: 'x' }, 'nope'], [{ site: 'ok.example.com', limit: 'ten' }, 'limit'], [{ token: x(501) }, 'token'], [{ token: 7 }, 'token'], [['x'], 'settings'], ['x', 'settings']]) {
      await refused({ host_id: 'studio', file, floors: ['alpha'], settings }, field, `settings ${JSON.stringify(settings).slice(0, 50)}`);
    }
    eq(code(await post('/api/addons/add', { host_id: 'studio', file: 'f'.repeat(64), floors: 'all' })), [409, 'file_gone'], 'a file the board does not hold: 409 file_gone');
    eq(code(await post('/api/addons/read', { host_id: 'studio', path: '/x' })), [404, null], 'and there is no route that reads a folder');
    eq([H.ops(), (await get('/api/addons')).body.addons], [[], []], 'through all of these the computer was asked nothing, and there is no row');

    // The host's own refusals, and one that says nothing.
    const add = (over = {}) => post('/api/addons/add', { host_id: 'studio', file, floors: ['alpha', 'beta'], ...over });
    H.on.add0 = H.on.add;
    for (const [error, detail, want] of [
      ['addon_invalid', 'connector.js could not be read.', 'addon_invalid'],
      // A host that finds, when asked, that it cannot run add-ons says so in
      // a word of its own (host/addons.js), and that is not a fault in the file.
      ['addon_host_cannot', 'no folder for add-ons can be made at /Users/someone/.orchestratinator/addons', 'addon_host_cannot'],
      ['addon_something_new', 'a word this board does not know', 'addon_invalid'],
    ]) {
      H.on.add = () => ({ ok: false, error, detail });
      const r = await add();
      eq([code(r), r.body.detail], [[409, want], detail], `a host that answers ${error}: 409 ${want}, with what it said`);
    }
    H.on.add = async (p) => ({ ...await H.on.add0(p), manifest: { ...MAN(), id: 'Not Valid' } });
    const own = await add();
    eq([code(own), /^id is not lower case/.test(own.body.detail ?? '')], [[409, 'addon_invalid'], true], 'a host that hands back a manifest the board\'s own check refuses: addon_invalid');
    H.on.add = async (p) => ({ ...await H.on.add0(p), sizes: { connector: 4 * 1024 * 1024 + 1 } });
    eq((await add()).body.detail, 'The connector, connector.js, is larger than 4 MB.', 'and a connector over its limit by the host\'s own word');
    H.on.add = async (p) => ({ ...await H.on.add0(p), manifest: MAN({ description: 'Another.' }) });
    const removes = H.ops('remove').length;
    eq([code(await add()), (await get('/api/addons')).body.addons, await waitFor(() => (H.ops('remove').length > removes ? H.ops('remove').at(-1).id : null))], [[409, 'addon_invalid'], [], 'sample'], 'a manifest in order that is not the one that was shown: refused, no row, and the host is told to take its copy away');
    H.on.add = () => null;
    const t0 = Date.now();
    eq([code(await add()), Date.now() - t0 >= WAIT_MS - 50, (await get('/api/addons')).body.addons], [[504, 'addon_host_silent'], true, []], 'a host that takes the question and never answers: 504 addon_host_silent, at the end of the wait, and no row');
    H.on.add = H.on.add0;

    // The press itself.
    await sleep(150);
    answers.length = 0;
    const logAt = log.length;
    const from = H.ops().length;
    H.state.sample = { code: 'ok' };
    let atSecret = null; let atSync = null;
    H.on.secret0 = H.on.secret; H.on.sync0 = H.on.sync;
    H.on.secret = async (p) => { atSecret = (await get('/api/addons')).body.addons.map((a) => [a.id, a.settings.map((s) => s.set)]); return H.on.secret0(p); };
    H.on.sync = async (p) => { atSync = (await get('/api/addons')).body.addons.map((a) => [a.id, a.settings.map((s) => s.set)]); return H.on.sync0(p); };
    const r = await add({ settings: { site: 'northwind.example.com', token: SECRET, limit: '' } });
    await sleep(200);
    H.on.secret = H.on.secret0; H.on.sync = H.on.sync0;
    eq([r.status, r.body.id, r.body.settings?.map((s) => [s.key, s.set, s.value]), r.body.state, 'unsaved' in r.body], [200, 'sample', [['site', true, 'northwind.example.com'], ['token', true, undefined], ['limit', false, 10]], { code: 'ok' }, false], 'a file, its floors and its settings in one request: the row, every setting in it, and working');
    eq(Object.keys(r.body), ['id', 'name', 'version', 'description', 'author', 'icon', 'on', 'all_floors', 'floors', 'computer', 'host_id', 'says', 'settings', 'state', 'from_file', 'view', 'view_floors', 'view_is', 'can'], 'the row has the contract\'s fields, and says it came from a file');
    eq([r.body.on, r.body.all_floors, r.body.floors, r.body.computer, r.body.host_id, r.body.view, r.body.from_file], [true, false, ['alpha', 'beta'], 'Studio Mac', 'studio', { scope: 'floor' }, true], 'on, on its floors, on its computer');
    const ops = H.ops().slice(from);
    eq(ops.map((p) => p.op), ['add', 'secret', 'sync'], 'the computer is asked three things in order: the files, the sensitive value, and one sync, last');
    eq([atSecret, atSync], [[['sample', [true, false, false]]], [['sample', [true, true, false]]]], 'the row is there before the value is sent, and by the sync the value is saved: the first check has everything');
    const [first, second, third] = ops;
    eq([Object.keys(first).sort(), first.id, first.keep, first.manifest, first.file?.sha256, /^[0-9a-f]{64}$/.test(first.file?.take)], [['file', 'id', 'keep', 'manifest', 'op', 'req'], 'sample', false, validateManifest(MAN()).manifest, file, true], 'the add names the add-on, its whole manifest, `keep`, and the sum and a one-time take for its files');
    const files = filesOf();
    eq(H.files.at(-1), { status: 200, body: { files: Object.keys(files).sort().map((name) => ({ name, data: Buffer.from(files[name]).toString('base64') })) }, take: first.file.take }, 'the host fetches the files with the take: the ones the manifest names, as they were in the zip');
    eq([Object.keys(second).sort(), second.keys, third.addons], [['id', 'keys', 'op', 'req', 'take'], ['token'], [{ id: 'sample', on: true, all_floors: false, floors: ['alpha', 'beta'], settings: { site: 'northwind.example.com' } }]], 'the value\'s own work names the setting and a take, and the sync carries the plain setting alone');
    eq(H.fetched.at(-1)?.body, { ok: true, id: 'sample', values: { token: SECRET } }, 'and the host took the value once, at its door');
    await get('/api/addons'); await get('/api/floor'); await get('/api/state'); await get('/api/activity?limit=50');
    const backup = await get('/api/admin/backup');
    eq([answers.length >= 6, answers.some((a) => a.includes(SECRET)), dbBytes().includes(SECRET), log.includes(SECRET), backup.body.tables.addons?.length, dbBytes().includes('northwind.example.com')], [true, false, false, false, 1, true], 'the value is in no answer, no byte of the database or its log, nothing the server printed and no backup (a plain one is, so the search would find it)');
    assert(log.length >= logAt && !dbBytes().includes(Buffer.from(CONNECTOR).toString('base64')) && !dbBytes().includes(CONNECTOR), 'nor are the connector\'s own bytes anywhere in the database: the files never ride the work queue');

    // The door for the files.
    const door = async (body, headers = {}) => { const q = await fetch(`${B}/api/host/addon-files`, { method: 'POST', headers: { ...HOSTKEY, ...headers }, body: JSON.stringify(body) }); return [q.status, (await q.json()).code ?? null]; };
    eq([await door({ host_id: 'studio', take: first.file.take }), await door({ host_id: 'studio' })], [[404, 'take_gone'], [404, 'take_gone']], 'a second take of the same files is refused, and so is no take');
    eq((await fetch(`${B}/api/host/addon-files`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ host_id: 'studio', take: 'x' }) })).status, 401, 'and the door is the host\'s: without the board\'s key it is not answered at all');
    eq(await door({ host_id: 'studio', take: second.take }), [404, 'take_gone'], 'a take for a value opens nothing here');
    await post('/api/addons/remove', { id: 'sample' });
    let knocks = [];
    H.on.add = async (p) => { knocks = [await door({ host_id: 'studio', take: p.file.take }, sign())]; return H.on.add0(p); };
    const through = await add();
    eq([knocks, through.status], [[[403, 'host_not_yours']], 200], 'asked for through the service, as the owner, with the right take and host: 403, and the host itself still takes them after');
    await post('/api/addons/remove', { id: 'sample' });
    H.on.add = async (p) => { knocks = [await door({ host_id: 'old-mac', take: p.file.take }), await door({ host_id: 'studio', take: p.file.take })]; return H.on.add0(p); };
    eq([code(await add()), knocks], [[409, 'file_gone'], [[403, 'host_not_yours'], [404, 'take_gone']]], 'another computer with the right take gets nothing and uses it up; the add that finds its take gone is 409 file_gone, and the page sends the file again');

    // A value the computer would not keep, or never answered for.
    H.on.add = H.on.add0;
    H.state.sample = { code: 'needs_setting', field: 'token' };
    H.on.secret = () => ({ ok: false, error: 'store' });
    const un = await add({ settings: { site: 'x.example.com', token: SECRET } });
    eq([un.status, un.body.unsaved, un.body.settings?.map((s) => s.set), un.body.state], [200, ['token'], [true, false, false], { code: 'needs_setting', field: 'token' }], 'a value the host could not keep: added all the same, 200 with the row and `unsaved`');
    await post('/api/addons/remove', { id: 'sample' });
    H.on.secret = () => null;
    const mute = await add({ settings: { token: SECRET } });
    eq([mute.status, mute.body.unsaved, mute.body.settings?.map((s) => s.set)], [200, ['token'], [false, false, false]], 'one the host never answered for: the row is there, so it is not refused; `unsaved` names it');
    H.on.secret = H.on.secret0;
    await post('/api/addons/remove', { id: 'sample' });
    assert(!dbBytes().includes(SECRET) && !log.includes(SECRET), 'and the value is still nowhere');

    // As the sections after this have it: two floors, nothing filled in.
    H.state.sample = { code: 'needs_setting', field: 'site' };
    const bare = await add();
    eq([bare.status, bare.body.state, bare.body.settings.map((s) => s.set)], [200, { code: 'needs_setting', field: 'site' }, [false, false, false]], 'a required setting left empty does not refuse the add: the row reads needs_setting');
    eq((await get('/api/addons')).body.addons.map((a) => [a.id, a.state.code]), [['sample', 'needs_setting']], 'GET /api/addons lists it');
    // The host says, unasked, that a state changed.
    await H.send([{ type: 'addon-state', id: 'sample', state: { code: 'checking' } }]);
    eq((await get('/api/addons')).body.addons[0].state, { code: 'checking' }, 'a state the host says unasked is the row\'s state');
    await H.send([{ type: 'addon-state', id: 'sample', state: { code: 'needs_setting', field: 'site' } }]);
    await OLD.send([{ type: 'addon-state', id: 'sample', state: { code: 'ok' } }]);
    eq((await get('/api/addons')).body.addons[0].state, { code: 'needs_setting', field: 'site' }, 'and one said by a host it is not on is not');
    const told = H.ops().length;
    await H.register(); await sleep(150);
    eq(H.ops().length, told, 'the same run of the host registering again, with nothing changed, is not told its rows again');
    // A number JSON does not give back as it was.
    const zero = { id: 'zero', name: 'Zero' };
    const { file: z } = (await sendFile(zipOf(entriesOf({ ...filesOf(zero), 'addon.json': JSON.stringify(MAN(zero)).replace('"default":10', '"default":-0') })))).body;
    eq((await post('/api/addons/add', { host_id: 'studio', file: z, floors: [] })).status, 200, 'a default of -0, which comes back from the host as 0, is not another manifest');
    await post('/api/addons/remove', { id: 'zero' });
    // The same name on another add-on.
    const twin = await sendZip({ id: 'twin', name: 'sample' });
    eq([code(twin), twin.body.name], [[409, 'addon_name_taken'], 'sample'], 'another add-on with a name this board already has, in any capitals: addon_name_taken');
  }
  console.log('\nsettings: a plain value is kept, a sensitive one is carried and never kept');
  {
    for (const [body, field] of [[{ id: 'sample', settings: { nope: 'x' } }, 'nope'], [{ id: 'sample', settings: { limit: 'ten' } }, 'limit'], [{ id: 'sample', settings: { site: 'x'.repeat(501) } }, 'site'], [{ id: 'sample', on: 'yes' }, 'on'], [{ id: 'sample', floors: ['nowhere'] }, 'floors'], [{ id: 'sample', settings: [] }, 'settings'], [{}, 'id']]) {
      const r = await post('/api/addons/set', body);
      eq([code(r), r.body.field], [[400, 'bad_request'], field], `a set with a bad ${field}: bad_request, naming it`);
    }
    eq(code(await post('/api/addons/set', { id: 'ghost', on: false })), [404, 'addon_unknown'], 'an id that is not added: addon_unknown');
    eq((await get('/api/addons')).body.addons[0].settings.map((s) => s.set), [false, false, false], 'and a refused set changed nothing');

    H.state.sample = { code: 'needs_setting', field: 'token' };
    const plain = await post('/api/addons/set', { id: 'sample', settings: { site: 'northwind.example.com', limit: 25 } });
    eq([plain.status, plain.body.settings.map((s) => [s.key, s.set, s.value]), plain.body.state], [200, [['site', true, 'northwind.example.com'], ['token', false, undefined], ['limit', true, 25]], { code: 'needs_setting', field: 'token' }], 'plain values are saved and come back; the row says what the host now needs');
    eq(H.ops('sync').at(-1).addons[0].settings, { site: 'northwind.example.com', limit: 25 }, 'and the host is told them');

    answers.length = 0;
    const logAt = log.length;
    H.state.sample = { code: 'ok' };
    const sec = await post('/api/addons/set', { id: 'sample', settings: { token: SECRET } });
    eq([sec.status, sec.body.settings.find((s) => s.key === 'token'), sec.body.state], [200, { key: 'token', type: 'string', title: 'Token', description: null, required: true, sensitive: true, set: true }, { code: 'ok' }], 'a sensitive value is taken: the row says it is set, and carries no value');
    const item = H.ops('secret').at(-1);
    eq([Object.keys(item).sort(), item.id, item.keys, /^[0-9a-f]{64}$/.test(item.take)], [['id', 'keys', 'op', 'req', 'take'], 'sample', ['token'], true], 'the work the host is handed names the setting and a one-time take, and nothing else');
    eq(H.fetched.at(-1), { status: 200, body: { ok: true, id: 'sample', values: { token: SECRET } }, take: item.take }, 'the host fetches the value with the take');
    const again = await fetch(`${B}/api/host/addon-secret`, { method: 'POST', headers: HOSTKEY, body: JSON.stringify({ host_id: 'studio', take: item.take }) });
    eq([again.status, (await again.json()).code], [404, 'take_gone'], 'a second take of the same token is refused');
    const nokey = await fetch(`${B}/api/host/addon-secret`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ take: item.take }) });
    eq(nokey.status, 401, 'and the door is the host\'s: without the board\'s key it is not answered at all');

    // Every route's answer after the set, and every place the board keeps anything.
    await get('/api/addons');
    await sendZip({}, { again: 'sample' });
    await post('/api/addons/check', { id: 'sample' });
    await get('/api/addons/view?id=sample');
    await post('/api/addons/call', { id: 'sample', tool: 'search', arguments: {} });
    await post('/api/addons/set', { id: 'sample', on: true });
    await get('/api/floor'); await get('/api/state'); await get('/api/activity?limit=50');
    const backup = await get('/api/admin/backup');
    assert(answers.length >= 11 && !answers.some((a) => a.includes(SECRET)), `the value is in no answer of any route (${answers.length} answers read)`);
    assert(backup.status === 200 && backup.body.tables.addons?.length === 1 && !backup.text.includes(SECRET), 'nor in the backup export, which does hold the add-on\'s row');
    assert(dbBytes().length > 4096 && !dbBytes().includes(SECRET), 'nor anywhere in the database file or its write-ahead log');
    assert(dbBytes().includes('northwind.example.com'), '(where a plain value is, so the search would find one)');
    assert(log.length >= logAt && !log.includes(SECRET), 'nor in anything the server has logged');

    // A body that is not JSON, on these routes, is not quoted back or logged.
    // (A short one: the parser's own complaint quotes only a body's first characters.)
    const BARE = 'tok-9c41-NOTKEPT';
    const raw = await fetch(`${B}/api/addons/set`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: BARE });
    const rawText = await raw.text();
    await sleep(100);
    eq([raw.status, rawText, log.includes(BARE)], [400, '{"error":"bad_request","code":"bad_request"}', false], 'a body that will not parse is refused with a code, and its words are in neither the answer nor the log');

    // The host cannot take it: the row does not say it is set.
    H.on.secret = () => ({ ok: false, error: 'take_gone' });
    H.state.sample = { code: 'needs_setting', field: 'token' };
    await post('/api/addons/set', { id: 'sample', settings: { token: null } });
    eq([H.ops('forget').at(-1).keys, (await get('/api/addons')).body.addons[0].settings[1].set], [['token'], false], 'a sensitive setting emptied: the host is told to forget it, and the row says it is not set');
    const failed = await post('/api/addons/set', { id: 'sample', settings: { token: SECRET } });
    eq([failed.status, failed.body.settings[1].set, failed.body.state], [200, false, { code: 'needs_setting', field: 'token' }], 'a value the host says it could not take is not marked set, and the row still reads needs_setting');
    eq(failed.body.unsaved, ['token'], 'and the answer names it in `unsaved`');
    // A replaced one: the old value is still kept, so `set` cannot say the new one was dropped.
    H.on.secret = H.on.secret0;
    const kept = await post('/api/addons/set', { id: 'sample', settings: { token: SECRET } });
    eq([kept.body.settings[1].set, 'unsaved' in kept.body], [true, false], '(a value the host takes: set, and no `unsaved` in the answer)');
    H.on.secret = () => ({ ok: false, error: 'addon_failed' });
    const replaced = await post('/api/addons/set', { id: 'sample', settings: { token: `${SECRET}-2` } });
    eq([replaced.status, replaced.body.settings[1].set, replaced.body.unsaved], [200, true, ['token']], 'a replacement the host could not keep: the row still says set (the old one is), and `unsaved` names the key');
    await post('/api/addons/set', { id: 'sample', settings: { token: null } });
    H.on.secret = () => null;
    eq(code(await post('/api/addons/set', { id: 'sample', settings: { token: SECRET } })), [504, 'addon_host_silent'], 'a host that never answers for a sensitive value: 504 addon_host_silent');
    H.on.secret = H.on.secret0;
    H.state.sample = { code: 'ok' };
    eq((await post('/api/addons/set', { id: 'sample', settings: { token: SECRET } })).body.settings[1].set, true, 'and it is set again once the host takes it');
    // The door, while a value waits behind it.
    const knock = async (take, body, headers = {}) => { const r = await fetch(`${B}/api/host/addon-secret`, { method: 'POST', headers: { ...HOSTKEY, ...headers }, body: JSON.stringify({ ...body, take }) }); const t = await r.text(); return [r.status, JSON.parse(t).code, t.includes(SECRET)]; };
    let far = null;
    H.on.secret = async (p) => { far = await knock(p.take, { host_id: 'studio' }, sign()); return H.on.secret0(p); };
    const both = await post('/api/addons/set', { id: 'sample', settings: { token: SECRET } });
    eq([far, both.status, both.body.unsaved ?? null], [[403, 'host_not_yours', false], 200, null], 'asked for through the service, as the owner, with the right take and the right host: 403, and the host itself still takes it after');
    let nameless = null;
    H.on.secret = async (p) => { nameless = await knock(p.take, {}); return H.on.secret0(p); };
    await post('/api/addons/set', { id: 'sample', settings: { token: SECRET } });
    eq(nameless, [403, 'host_not_yours', false], 'and one that does not say which host it is gets nothing for the right take');
    H.on.secret = H.on.secret0;
    eq((await post('/api/addons/set', { id: 'sample', settings: { token: SECRET } })).body.unsaved ?? null, null, '(and it is saved again)');
    assert(!dbBytes().includes(SECRET) && !log.includes(SECRET), 'still in neither the database nor the log');
  }

  console.log('\nthe log: what was done to an add-on, and who did it');
  {
    const LEDGER = { id: 'ledger', name: 'Ledger' };
    const PLAIN = 'plain-3b9d.example.com';
    let n = acts().length;
    /** The rows since the last look. */
    const since = () => { const all = acts(); const out = all.slice(n); n = all.length; return out; };
    const op = (action, detail, who = 'operator') => [`addon.${action}`, who, 'ledger', detail];
    const set = (body, headers) => post('/api/addons/set', { id: 'ledger', ...body }, headers);
    const REMOTE = 'Chris (remote)';
    const own = { add: H.on.add, secret: H.on.secret };
    H.state.ledger = { code: 'ok' };

    await sendZip(LEDGER);
    H.on.add = () => ({ ok: false, error: 'addon_invalid', detail: 'x' });
    const refused = await addZip(LEDGER, { floors: ['alpha'] });
    H.on.add = async (p) => ({ ...await own.add(p), manifest: MAN({ ...LEDGER, description: 'Another.' }) });
    const other = await addZip(LEDGER, { floors: ['alpha'] });
    H.on.add = own.add;
    eq([refused.status, other.status, since()], [409, 409, []], 'choosing a file, an add its computer refuses and one the board refuses after: no row');

    const first = await addZip(LEDGER, { floors: ['alpha'], settings: { site: PLAIN, token: SECRET } });
    eq([first.status, first.body.settings?.map((s) => s.set), since()], [200, [true, true, false], [op('add', 'added "Ledger" 1.0.0')]], 'added with its settings in the one press: one row, the name and the version');

    await set({ on: true, floors: ['alpha'], settings: { site: PLAIN } });
    eq(since(), [], 'a save of everything as it was: no row');
    await set({ on: false }); await set({ on: false });
    eq(since(), [op('off', 'turned off "Ledger"')], 'turned off, and off again: one row');
    await set({ on: true }); await set({ on: true });
    eq(since(), [op('on', 'turned on "Ledger"')], 'turned on, and on again: one row');

    await set({ settings: { site: `2.${PLAIN}`, limit: 25 } });
    eq(since(), [op('set', 'changed "Site", "Limit" of "Ledger"')], 'two plain settings changed in one save: one row, by the names on the screen');
    await set({ settings: { site: `2.${PLAIN}`, limit: 26 } });
    eq(since(), [op('set', 'changed "Limit" of "Ledger"')], 'one changed and one sent as it was: only the one is named');
    await set({ settings: { limit: '' } }); await set({ settings: { limit: '' } });
    eq(since(), [op('set', 'changed "Limit" of "Ledger"')], 'emptied, and emptied again: one row');
    await set({ settings: { token: SECRET2 } });
    eq(since(), [op('set', 'changed "Token" of "Ledger"')], 'a sensitive setting saved: its name');
    H.on.secret = () => ({ ok: false, error: 'store' });
    const dropped = await set({ settings: { token: SECRET } });
    eq([dropped.body.unsaved, since()], [['token'], []], 'one its computer did not keep: no row, since nothing changed');
    let late = null;
    H.on.secret = (p) => { late = p; return null; };
    const silent = await set({ settings: { token: SECRET } }, sign());
    eq([code(silent), since()], [[504, 'addon_host_silent'], []], 'one its computer has not answered for: no row yet');
    await H.send([{ type: 'addon', req: late?.req, op: 'secret', ...await own.secret(late ?? {}) }]);
    eq(since(), [op('set', 'changed "Token" of "Ledger"', REMOTE)], 'and when it says it kept it after all: the row, in the name of whoever saved it');
    H.on.secret = own.secret;
    await set({ settings: { token: null } }); await set({ settings: { token: null } });
    eq(since(), [op('set', 'changed "Token" of "Ledger"')], 'a sensitive one emptied, and emptied again: one row');

    // (A title is given as a team is made; here it is written where that would leave it.)
    const titled = (t) => { const db = new Database(DB); try { db.prepare("INSERT INTO channel_flags (channel, title) VALUES ('beta', ?) ON CONFLICT(channel) DO UPDATE SET title = excluded.title").run(t); } finally { db.close(); } };
    titled('Beta Works');
    await set({ floors: ['beta', 'alpha'] });
    eq(since(), [op('floors', 'put "Ledger" on "Beta Works", "alpha"')], 'put on other floors: their names, as the page draws them');
    titled(null);
    await set({ floors: ['alpha', 'beta'] });
    eq(since(), [], 'the same floors in another order: no row');
    await set({ floors: 'all' }); await set({ floors: 'all' });
    eq(since(), [op('floors', 'put "Ledger" on all floors')], 'on every floor, twice: one row');
    await set({ floors: [] });
    eq(since(), [op('floors', 'put "Ledger" on no floors')], 'and on none');

    for (const body of [{ on: 'yes' }, { on: false, floors: ['nowhere'] }, { on: false, settings: { limit: 'ten' } }]) await set(body);
    eq([code(await post('/api/addons/set', { id: 'ghost', on: false })), since()], [[404, 'addon_unknown'], []], 'a save that is refused changes nothing and has no row');
    const syncs = H.ops('sync').length;
    await H.register({ boot: 'studio-run-log' });
    await waitFor(() => H.ops('sync').length > syncs);
    await post('/api/addons/check', { id: 'ledger' });
    await H.send([{ type: 'addon-state', id: 'ledger', state: { code: 'checking' } }]);
    eq([H.ops('sync').length > syncs, since()], [true, []], 'a computer told its rows afresh, a check and a state it says: no row');
    await H.register();

    const up2 = await addZip({ ...LEDGER, version: '1.1.0' }, { settings: { site: PLAIN, token: SECRET } }, 'ledger');
    eq([up2.status, since()], [200, [op('update', 'updated "Ledger" from 1.0.0 to 1.1.0'), op('set', 'changed "Site" of "Ledger"'), op('set', 'changed "Token" of "Ledger"')]], 'a newer version over it, with two settings changed: from which to which, and the settings');
    await addZip({ ...LEDGER, version: '1.1.0' }, { settings: { site: PLAIN, token: null } }, 'ledger');
    eq(since(), [op('update', 'added "Ledger" 1.1.0 again'), op('set', 'changed "Token" of "Ledger"')], 'the same version over itself: a row, since its files were put in place again, and a sensitive setting emptied with it');

    // The owner through the service, in each of them.
    await set({ on: false, floors: ['alpha'], settings: { site: `3.${PLAIN}`, token: SECRET } }, sign());
    await set({ on: true }, sign());
    eq(since(), [op('off', 'turned off "Ledger"', REMOTE), op('floors', 'put "Ledger" on "alpha"', REMOTE), op('set', 'changed "Site" of "Ledger"', REMOTE), op('set', 'changed "Token" of "Ledger"', REMOTE), op('on', 'turned on "Ledger"', REMOTE)], 'the owner from a phone or a remote window: each row says so');
    const gone = await post('/api/addons/remove', { id: 'ledger' }, sign());
    eq([gone.status, code(await post('/api/addons/remove', { id: 'ledger' })), since()], [200, [404, 'addon_unknown'], [op('remove', 'removed "Ledger" 1.1.0', REMOTE)]], 'removed, and a second press that finds nothing: one row');
    await addZip(LEDGER, { floors: [] });
    const { file } = (await sendZip({ ...LEDGER, version: '1.2.0' }, { again: 'ledger' })).body;
    await post('/api/addons/add', { host_id: 'studio', file, again: true }, sign());
    await post('/api/addons/remove', { id: 'ledger' });
    eq(since(), [op('add', 'added "Ledger" 1.0.0'), op('update', 'updated "Ledger" from 1.0.0 to 1.2.0', REMOTE), op('remove', 'removed "Ledger" 1.2.0')], 'added here, updated from away, removed here');
    await addZip(LEDGER, { floors: [] });
    await addZip({ ...LEDGER, name: 'Abacus', version: '0.1.0' }, { floors: [] });
    await post('/api/addons/remove', { id: 'ledger' });
    eq(since(), [op('add', 'added "Ledger" 1.0.0'), op('update', 'replaced "Ledger" 1.0.0 with "Abacus" 0.1.0'), op('remove', 'removed "Abacus" 0.1.0')], 'another program put over its id: both are named');

    // A setting the version before kept in the open, and this one doesn't: its new value has one row, when it is kept.
    const open = MAN().user_config;
    await addZip({ ...LEDGER, user_config: { ...open, token: { ...open.token, sensitive: undefined } } }, { floors: [], settings: { token: PLAIN } });
    H.on.secret = () => ({ ok: false, error: 'store' });
    await addZip({ ...LEDGER, version: '1.1.0' }, { settings: { token: SECRET } }, 'ledger');
    H.on.secret = own.secret;
    await post('/api/addons/remove', { id: 'ledger' });
    eq(since().map((r) => r[0]), ['addon.add', 'addon.update', 'addon.remove'], 'a setting that becomes a sensitive one, its new value not kept: no row says it was changed');

    // Where a value must never be, and who reads the rows.
    const text = JSON.stringify(acts());
    const feed = await get('/api/activity?limit=1000');
    const rows = feed.body.rows.filter((r) => r.kind.startsWith('admin.addon.'));
    eq([rows.length === acts().length, rows.some((r) => r.kind === 'admin.addon.set' && r.channel === '(server)' && r.actor === REMOTE && r.target === 'ledger' && /"Token"/.test(r.detail))], [true, true], 'the log\'s own answer has every one of them');
    eq([SECRET, SECRET2, PLAIN, 'NEVER-KEPT'].map((v) => [text.includes(v), feed.text.includes(v)]), [[false, false], [false, false], [false, false], [false, false]], 'and no value is in the table or in that answer, a sensitive one or a plain one');
    const hq = (await get('/api/floor')).body.buildings?.[0];
    const guest = await get('/api/activity?limit=1000', sign({ op: 'op_gail', name: 'Gail', role: 'guest', buildings: [hq?.id] }));
    eq([guest.status, guest.body.rows.length > 0, guest.body.rows.filter((r) => /addon/.test(r.kind)).length], [200, true, 0], 'a guest reads the log of its floors, with none of these in it');
    delete H.state.ledger;
  }

  console.log('\non, off and floors');
  {
    const off = await post('/api/addons/set', { id: 'sample', on: false });
    eq([off.body.on, off.body.state, H.ops('sync').at(-1).addons[0].on], [false, { code: 'off' }, false], 'turned off: the row reads off, and the host is told');
    const checks = H.ops('check').length;
    eq([(await post('/api/addons/check', { id: 'sample' })).body, H.ops('check').length], [{ state: { code: 'off' } }, checks], 'Try again on one that is off answers off and asks the host nothing');
    const all = await post('/api/addons/set', { id: 'sample', on: true, floors: 'all' });
    eq([all.body.on, all.body.all_floors, all.body.floors, H.ops('sync').at(-1).addons[0].all_floors], [true, true, [], true], 'on again, on every floor');
    const two = await post('/api/addons/set', { id: 'sample', floors: ['beta', 'alpha', 'beta'] });
    eq([two.body.all_floors, two.body.floors], [false, ['beta', 'alpha']], 'or on the floors named, each once');
    H.state.sample = { code: 'refused', field: 'token', said: 'x' };
    const chk = await post('/api/addons/check', { id: 'sample' });
    eq([chk.status, chk.body, H.ops('check').at(-1).id], [200, { state: { code: 'refused', field: 'token', said: 'x' } }, 'sample'], 'Try again asks the host and answers with the state it gives');
    H.state.sample = { code: 'ok' };
    // Another host answers the question in the asked one's place, first.
    const own = H.on.check;
    H.on.check = async (p) => { await OLD.send([{ type: 'addon', req: p.req, op: 'check', ok: true, state: { code: 'not_answering' } }]); return own(p); };
    eq((await post('/api/addons/check', { id: 'sample' })).body, { state: { code: 'ok' } }, 'an answer is taken only from the host that was asked: another host\'s, sent under the same request, is not heard');
    H.on.check = own;
    eq(code(await post('/api/addons/check', { id: 'ghost' })), [404, 'addon_unknown'], 'an id that is not added: addon_unknown');

    // On no floor (the designer's rule, 19471): said by the board, once, for the row and for the view's window.
    const sampleRow = async () => (await get('/api/addons')).body.addons.find((a) => a.id === 'sample');
    const needs = async () => { const r2 = await sampleRow(); return [r2.state.code, r2.floors, r2.needs_floor === true]; };
    const away = (channel, yes = true) => post(`/api/admin/channel/${yes ? 'archive' : 'unarchive'}`, { channel });
    eq(await needs(), ['ok', ['beta', 'alpha'], false], 'working and on two floors: the row says nothing of needing one');
    await post('/api/addons/set', { id: 'sample', floors: [] });
    eq(await needs(), ['ok', [], true], 'working, on no floor, on a board that has floors: needs_floor');
    await post('/api/addons/set', { id: 'sample', floors: 'all' });
    eq((await needs())[2], false, 'on every floor: no');
    await post('/api/addons/set', { id: 'sample', floors: [] });
    await post('/api/addons/set', { id: 'sample', on: false });
    eq(await needs(), ['off', [], false], 'off: its own line comes first, and nothing is said of a floor');
    await post('/api/addons/set', { id: 'sample', on: true });
    H.state.sample = { code: 'refused', field: 'token' };
    await post('/api/addons/check', { id: 'sample' });
    eq(await needs(), ['refused', [], false], 'refused: the same, as for every state but working');
    H.state.sample = { code: 'ok' };
    await post('/api/addons/check', { id: 'sample' });
    eq(await needs(), ['ok', [], true], '(working again: needs_floor)');
    await post('/api/addons/set', { id: 'sample', floors: ['alpha'] });
    eq((await needs())[2], false, 'on one floor: no');
    const put = await away('alpha');
    eq([put.status, await needs()], [200, ['ok', ['alpha'], true]], 'its only floor put away and others left: needs_floor, though the row still names the floor');
    const every = (await get('/api/state')).body.channels.map((c) => c.channel).filter((c) => c !== 'alpha');
    for (const c of every) await away(c);
    eq([every.length > 0, (await needs())[2]], [true, false], 'every floor of the board put away: there is none to choose, so no');
    for (const c of ['alpha', ...every]) await away(c, false);
    eq(await needs(), ['ok', ['alpha'], false], '(the floors back, and it is on one)');
    await post('/api/addons/set', { id: 'sample', floors: ['beta', 'alpha'] });
  }

  console.log('\nthe view');
  {
    // Another site's page in the owner's browser: the lock every changing route has (auth.adminGuard), on the reads too.
    const cross = { origin: 'https://elsewhere.example' };
    eq([(await get('/api/addons', cross)).status, (await get('/api/addons/view?id=sample', cross)).status, (await post('/api/addons/set', { id: 'sample', on: false }, cross)).status, (await get('/api/addons')).body.addons[0].on], [403, 403, 403, true], 'a page from another site is refused on a read and on a write, and nothing changed');
    const v = await get('/api/addons/view?id=sample');
    eq([v.status, v.cache, Object.keys(v.body)], [200, 'no-store', ['html', 'init']], 'GET /api/addons/view: html and init, no-store');
    assert(v.body.html === `<!doctype html>${VIEW_CSP}${VIEW}` && v.body.html.indexOf('<meta') === v.body.html.indexOf(VIEW_CSP) && v.body.html.indexOf(VIEW_CSP) < v.body.html.indexOf('default-src *') && v.body.html.indexOf(VIEW_CSP) < v.body.html.indexOf('<script>'), 'the html is the author\'s file whole, with the board\'s policy ahead of the author\'s own policy and script');
    eq(v.body.init, { api: 1, addon: { id: 'sample', name: 'Sample', version: '1.0.0' }, floor: 'beta', floors: [{ id: 'beta', name: 'beta' }, { id: 'alpha', name: 'alpha' }], agent: null, can: ['save'] }, 'init names the add-on and only the floors it was added to, and what it can do here');
    const now = async () => { const r = (await get('/api/addons')).body.addons.find((x) => x.id === 'sample'); return [r.view_floors, /^[0-9a-f]{16}$/.test(r.view_is)]; };
    eq(await now(), [v.body.init.floors, true], 'its row carries the same floors, and a word for the view\'s text, for a window that is open');
    eq([code(await get('/api/addons/view?id=ghost')), code(await get('/api/addons/view'))], [[404, 'addon_unknown'], [400, 'bad_request']], 'an id that is not added, and none: refused');
  }

  console.log('\na view\'s call');
  {
    H.on.call = (p) => ({ ok: true, content: [{ type: 'text', text: `found for ${p.arguments.q}` }], structured: { n: 2 }, is_error: false });
    const ok = await post('/api/addons/call', { id: 'sample', tool: 'search', arguments: { q: 'bug' }, floor: 'alpha' });
    eq([ok.status, ok.body, H.ops('call').at(-1).tool, H.ops('call').at(-1).arguments], [200, { ok: true, content: [{ type: 'text', text: 'found for bug' }], structured: { n: 2 } }, 'search', { q: 'bug' }], 'a tool that answers: its content and structured content, as the result message carries them');
    eq((await post('/api/addons/call', { id: 'sample', tool: 'search', arguments: {}, floor: 'gamma' })).body, { ok: false, code: 'off', message: null }, 'a floor it is not on: off');
    for (const [body, field] of [[{ id: 'sample', tool: 'delete_everything' }, 'tool'], [{ id: 'sample', tool: 'search', arguments: 'q' }, 'arguments']]) {
      const r = await post('/api/addons/call', body);
      eq([code(r), r.body.field], [[400, 'bad_request'], field], `a call with a bad ${field} (a tool must be one the manifest lists): bad_request`);
    }
    eq(code(await post('/api/addons/call', { id: 'ghost', tool: 'search' })), [404, 'addon_unknown'], 'an id that is not added: addon_unknown');
    H.on.call = () => ({ ok: true, content: [{ type: 'text', text: 'The token was not accepted.' }], is_error: true, state: { code: 'refused', field: 'token' } });
    eq([(await post('/api/addons/call', { id: 'sample', tool: 'search' })).body, (await get('/api/addons')).body.addons[0].state], [{ ok: false, code: 'refused', message: 'The token was not accepted.' }, { code: 'refused', field: 'token' }], 'a tool that fails where the check says refused: refused, and the row has that state');
    H.on.call = () => ({ ok: true, content: [{ type: 'text', text: 'down' }], is_error: true, state: { code: 'unreachable', host: 'example.com' } });
    eq((await post('/api/addons/call', { id: 'sample', tool: 'search' })).body.code, 'unreachable', 'where the check says unreachable: unreachable');
    H.on.call = () => ({ ok: true, content: [{ type: 'text', text: `No issue has that key. ${x(300)}` }], is_error: true, state: { code: 'ok' } });
    const fault = (await post('/api/addons/call', { id: 'sample', tool: 'search' })).body;
    eq([fault.ok, fault.code, fault.message.startsWith('No issue has that key.'), fault.message.length], [false, 'fault', true, 160], 'where the check is fine: fault, with the tool\'s own words, 160 characters of them');
    for (const error of ['timeout', 'off', 'fault']) {
      H.on.call = () => ({ ok: false, error, message: error === 'fault' ? 'it ended' : undefined });
      eq((await post('/api/addons/call', { id: 'sample', tool: 'search' })).body, { ok: false, code: error, message: error === 'fault' ? 'it ended' : null }, `the host's own ${error}: ${error}`);
    }
    H.on.call = () => ({ ok: true, content: [{ type: 'text', text: x(1024 * 1024) }], is_error: false });
    eq((await post('/api/addons/call', { id: 'sample', tool: 'search' })).body.code, 'fault', 'a result over 1 MB: fault');
    H.on.call = () => null;
    eq((await post('/api/addons/call', { id: 'sample', tool: 'search' })).body, { ok: false, code: 'timeout', message: null }, 'a host that never answers: timeout');
    H.on.call = () => ({ ok: true, content: [], is_error: false });
    await post('/api/addons/set', { id: 'sample', on: false });
    eq((await post('/api/addons/call', { id: 'sample', tool: 'search' })).body.code, 'off', 'an add-on that is off: off');
    await post('/api/addons/set', { id: 'sample', on: true });
  }

  console.log('\na permission for an add-on\'s tool, on the floor and in a phone\'s alert');
  {
    await H.send([{ type: 'ask', channel: 'alpha', agent: 'dev', session_id: 's-dev', request_id: 'rq-1', kind: 'permission', tool: 'mcp__addon-sample__search', tool_input: { q: 'bug' }, summary: 'search', options: [{ n: 1, text: 'Yes' }, { n: 3, text: 'No' }] }]);
    const desk = async (headers) => (await get('/api/floor', headers)).body.channels.find((c) => c.channel === 'alpha')?.desks.find((d) => d.agent === 'dev');
    const d = await desk();
    eq([d.permission?.tool, d.permission?.addon], ['mcp__addon-sample__search', { id: 'sample', name: 'Sample', tool: 'search' }], 'the desk\'s permission keeps its tool as it was and gains addon: id, name, tool');
    const f = (await get('/api/floor')).body;
    eq([f.addons, f.needs.find((n) => n.type === 'permission')?.tool, f.mobile_api], [[{ id: 'sample', name: 'Sample' }], 'mcp__addon-sample__search', 1], '/api/floor gains addons (on, with a view): id and name, no icon on an answer every window polls; needs[] is as it was, and mobile_api has not moved');
    assert(!JSON.stringify(f).includes(Buffer.from(ICON).toString('base64')), 'and no add-on\'s icon is anywhere in /api/floor');
    const push = (await get('/api/push/summary')).body;
    eq(push.operators.flatMap((o) => o.items).filter((i) => i.kind === 'permission').map((i) => i.tool), ['Sample · search'], 'the push summary gives the tool as "<name> · <tool>", never the mcp__ name');
    eq((await get('/api/floor', sign())).body.addons?.map((a) => a.id), ['sample'], 'the owner relayed (a phone) is the owner: it has the field');
    // Another server's tool, and an add-on's id that is not added.
    await H.send([{ type: 'ask', channel: 'alpha', agent: 'dev', request_id: 'rq-1', gone: true }]);
    await H.send([{ type: 'ask', channel: 'alpha', agent: 'dev', session_id: 's-dev', request_id: 'rq-2', kind: 'permission', tool: 'mcp__addon-ghost__search', summary: 'search', options: [{ n: 1, text: 'Yes' }] }]);
    const g = await desk();
    eq([g.permission?.tool, 'addon' in (g.permission ?? {}), (await get('/api/push/summary')).body.operators.flatMap((o) => o.items).map((i) => i.tool)], ['mcp__addon-ghost__search', false, ['mcp__addon-ghost__search']], 'a tool named like an add-on\'s whose id is not added is left exactly as it was, in both');
    await H.send([{ type: 'ask', channel: 'alpha', agent: 'dev', request_id: 'rq-2', gone: true }]);
    await H.send([{ type: 'ask', channel: 'alpha', agent: 'dev', session_id: 's-dev', request_id: 'rq-3', kind: 'permission', tool: 'mcp__addon-sample__search', summary: 'search', options: [{ n: 1, text: 'Yes' }] }]);
  }
  console.log('\nthe public list: nothing is read until it is opened');
  {
    eq(LS.hits.length, 0, 'through every row above (a board started, hosts registered, add-ons added, set, called and replaced) the board asked the list nothing');
    eq([(await get('/api/addons/list?held=1')).body, LS.hits.length], [{ list: null, code: 'not_read' }, 0], 'the copy it holds, before there is one: not_read, and the list is not asked');
    eq(LS.hits.length, 0, 'through every row above (a board started, hosts registered, add-ons chosen, added, set, called and removed) the board asked the list nothing');
    LS.index = { index: 1, addons: [ENTRY('jira'), ENTRY('Bad'), ENTRY('sample', '2.0.0'), ENTRY('future', '1.0.0', {}, { compatibility: { orchestratinator: '>=99.0.0' }, icon: undefined, sites: undefined, server: undefined, user_config: undefined, view: { entry_point: 'view.html', scope: 'board' } }), ENTRY('jira', '3.0.0', { archive: 'x.tgz' })] };
    const r = await get('/api/addons/list');
    eq([r.status, r.cache, Object.keys(r.body)], [200, 'no-store', ['list', 'read_at']], 'GET /api/addons/list: 200, no-store, a list and when it was read');
    eq([LS.hits.length, LS.hits[0]?.method, LS.hits[0]?.url, LS.hits[0]?.headers['user-agent']], [1, 'GET', '/index.json', `appideas-orchestratinator/${PKG.version}`], 'the board read <base>/index.json once, as its own version');
    assert(Math.abs(Date.parse(r.body.read_at) - Date.now()) < 60_000, 'read_at is now', r.body.read_at);
    const [first, second, third] = [0, 1, 2].map((i) => r.body.list?.[i] ?? {});
    eq(r.body.list?.map((e) => e.id), ['jira', 'sample', 'future'], 'the entries in order, a bad one left out');
    eq(Object.keys(first), ['id', 'name', 'version', 'description', 'author', 'icon', 'says', 'settings', 'view', 'asks_floors', 'needs', 'replaces', 'sha256', 'update', 'featured', 'page'], 'an entry has a chosen file\'s fields, its sum, whether it is an update, whether it is featured and its page; no size, path or archive');
    const asFile = (await sendZip({ id: 'jira', name: 'Jira' })).body;
    const { file: _sum, ...drawn } = asFile;
    eq(first, { ...drawn, icon: `data:image/svg+xml;base64,${Buffer.from(ICON_OK).toString('base64')}`, sha256: 'a'.repeat(64), update: false, featured: true, page: 'https://github.com/appideasDOTcom/orchestratinator-add-ons/tree/main/add-ons/jira' },
      'one that is not added: what a file of the same add-on says, settings and all, and its page, which is GitHub\'s whatever address the list is read from');
    const token = second.settings?.find((s) => s.key === 'token');
    eq([second.replaces, second.update, token?.set, token && 'value' in token, second.settings?.find((s) => s.key === 'site')?.value], [{ version: '1.0.0', same_source: false, says: [{ kind: 'program' }, { kind: 'tools' }, { kind: 'site', host: 'example.com' }, { kind: 'window' }], host_id: 'studio' }, false, false, false, 'northwind.example.com'],
      'one whose id is added from a file: what it would replace and on which computer, never an update, its plain settings as they are and its sensitive one not to be kept');
    eq([third.needs, third.icon, third.asks_floors, third.says], ['99.0.0', null, false, [{ kind: 'window' }]], 'one that needs a later board says which, and a view for the whole board asks for no floors');
    const again = await get('/api/addons/list');
    const kept = await get('/api/addons/list?held=1');
    eq([kept.cache, kept.body, LS.hits.length], ['no-store', again.body, 1], 'and asked for the copy it holds (held=1), the same');
    eq([LS.hits.length, again.body.read_at], [1, r.body.read_at], 'opened again inside its 10 minutes: the same read, and the list is not asked');
    // "Check for updates": the person's press reads the repository now.
    LS.index = { index: 1, addons: [...LS.index.addons, ENTRY('newer')] };
    await sleep(5);
    const fresh = await get('/api/addons/list?fresh=1');
    eq([fresh.status, fresh.cache, LS.hits.length, fresh.body.list?.map((e) => e.id), Date.parse(fresh.body.read_at) > Date.parse(r.body.read_at)], [200, 'no-store', 2, ['jira', 'sample', 'future', 'newer'], true],
      'asked afresh (fresh=1) inside the 10 minutes: the list is read again, and what was added to it since is there');
    eq([(await get('/api/addons/list')).body, LS.hits.length], [fresh.body, 2], 'and that read is the copy kept from then on');
    LS.mode = 503;
    const down = await get('/api/addons/list?fresh=1');
    LS.mode = 'ok';
    eq([down.status, down.body, LS.hits.length, (await get('/api/addons/list')).body], [200, { list: null, code: 'list_unreachable' }, 3, fresh.body],
      'asked afresh with the list down: its code, and the copy it had is still the one kept');
    LS.index = { index: 1, addons: LS.index.addons.slice(0, -1) };
    eq([(await get('/api/addons/list?fresh=1')).body.list?.map((e) => e.id), LS.hits.length], [['jira', 'sample', 'future'], 4], '(the list put back as the rows below expect it)');
  }

  console.log('\na guest: refused on every route, and shown no field');
  {
    const [hq] = (await get('/api/buildings')).body.buildings;
    const gail = sign({ op: 'op_gail', name: 'Gail', role: 'guest', buildings: [hq.id] });
    const listHits = LS.hits.length;
    const SUM = 'a'.repeat(64);
    const eight = [
      ['GET', '/api/addons'], ['GET', '/api/addons/list'], ['GET', '/api/addons/list?held=1'], ['POST', '/api/addons/add', { host_id: 'studio', list: 'jira', sha256: SUM, floors: 'all' }], ['POST', '/api/addons/file', { files: b64(filesOf()) }], ['POST', '/api/addons/add', { host_id: 'studio', file: SUM, floors: 'all' }],
      ['POST', '/api/addons/set', { id: 'sample', on: false }], ['POST', '/api/addons/check', { id: 'sample' }], ['POST', '/api/addons/remove', { id: 'sample' }],
      ['POST', '/api/addons/signin', { id: 'sample' }],
      ['GET', '/api/addons/view?id=sample'], ['POST', '/api/addons/call', { id: 'sample', tool: 'search', arguments: {} }],
    ];
    const before = H.ops().filter((p) => p.op !== 'check').length;
    for (const [method, path, body] of eight) {
      const r = await api(method, path, body, gail);
      eq([r.status, r.body?.code], [403, 'relay_guest_scope'], `a guest's ${method} ${path.split('?')[0]}: 403 relay_guest_scope`);
      const o = await api(method === 'GET' ? 'GET' : 'POST', method === 'GET' ? path : '/api/addons/check', method === 'GET' ? undefined : { id: 'sample' }, sign());
      assert(o.status === 200, `(and the owner relayed is answered there: ${o.status})`);
    }
    for (const what of ['addon-secret', 'addon-files']) {
      const door = await fetch(`${B}/api/host/${what}`, { method: 'POST', headers: { ...HOSTKEY, ...gail }, body: JSON.stringify({ host_id: 'op_gail~pc', take: 'x' }) });
      eq([door.status, (await door.json()).code], [403, 'relay_guest_scope'], `a guest's host at /api/host/${what}: 403 relay_guest_scope`);
    }
    const row = (await get('/api/addons')).body.addons[0];
    eq([row.on, row.id, H.ops().filter((p) => p.op !== 'check').length], [true, 'sample', before], 'and nothing a guest sent changed the add-on or reached its host');
    eq(LS.hits.length, listHits, 'nor the list');
    const gf = (await get('/api/floor', gail)).body;
    const gd = gf.channels.find((c) => c.channel === 'alpha')?.desks.find((d) => d.agent === 'dev');
    eq(['addons' in gf, gd?.permission?.tool, 'addon' in (gd?.permission ?? {}), [...shape(gf)].filter((k) => /addon/i.test(k))], [false, 'mcp__addon-sample__search', false, []], 'a guest\'s /api/floor has no addons, and the prompt it is shown has its tool and no addon');
    await H.send([{ type: 'ask', channel: 'alpha', agent: 'dev', request_id: 'rq-3', gone: true }]);
  }

  console.log('\nreplacing it: "Add again" on its own row keeps its sensitive values, and nothing else does');
  {
    const SAYS = [{ kind: 'program' }, { kind: 'tools' }, { kind: 'site', host: 'example.com' }, { kind: 'window' }];
    const sets = (r) => r.body.settings?.map((s) => [s.key, s.set]);
    const row = async () => (await get('/api/addons')).body.addons.find((a) => a.id === 'sample');
    // A new version with a setting gone and one added, pressed on the row.
    const next = { version: '1.1.0', user_config: { site: { type: 'string', title: 'Site', required: true }, token: { type: 'string', title: 'Token', sensitive: true, required: true }, project: { type: 'string', title: 'Project' } }, server: { ...MAN().server, mcp_config: { env: { SITE: '${user_config.site}' } } } };
    const rd = await sendZip(next, { again: 'sample' });
    eq([rd.body.replaces, sets(rd)], [{ version: '1.0.0', same_source: true, says: SAYS, host_id: 'studio' }, [['site', true], ['token', true], ['project', false]]], 'a file chosen on a row that came from a file says what it replaces and where, what the added one asks for, and that every setting is kept');
    const rp = await post('/api/addons/add', { host_id: 'studio', file: rd.body.file, again: true, floors: ['gamma'], settings: { project: 'OPS' } });
    eq([rp.status, rp.body.version, rp.body.floors, rp.body.settings?.map((s) => [s.key, s.set, s.value]), H.ops('add').at(-1).keep], [200, '1.1.0', ['beta', 'alpha'], [['site', true, 'northwind.example.com'], ['token', true, undefined], ['project', true, 'OPS']], true], 'replaced: the host is told to keep, its floors and settings are kept, a key the new version dropped is gone, one it added is set in the same press, and the sensitive value is still set');
    eq((await get('/api/addons')).body.addons.length, 1, 'and it is still one row');
    // Another add-on's file on that row.
    const other = await sendZip({ id: 'notes', name: 'Notes' }, { again: 'sample' });
    eq([code(other), other.body.name], [[409, 'addon_other'], 'Notes'], 'a file of another add-on chosen on that row: addon_other, with the name of what was chosen');
    // A file with the id, dropped on the page and not on the row.
    const rd2 = await sendZip({ version: '9.9.9' });
    eq([rd2.body.replaces, rd2.body.settings.find((s) => s.key === 'token').set], [{ version: '1.1.0', same_source: false, says: SAYS, host_id: 'studio' }, false], 'the same id in a file that was not chosen on the row is another source: the sensitive value will not be kept');
    const rp2 = await post('/api/addons/add', { host_id: 'studio', file: rd2.body.file });
    eq([rp2.status, rp2.body.version, sets(rp2), H.ops('add').at(-1).keep], [200, '9.9.9', [['site', true], ['token', false], ['limit', false]], false], 'added without `again`: the host is told not to keep, the sensitive value is dropped, and the plain ones are kept');
    // Every way settings can come with a replace.
    await post('/api/addons/set', { id: 'sample', settings: { token: SECRET, limit: 25 } });
    eq((await row()).settings.map((s) => s.set), [true, true, true], '(all three are set)');
    const bad = await post('/api/addons/add', { host_id: 'studio', file: rd2.body.file, again: true, settings: { limit: 'ten' } });
    const before = H.ops('add').length;
    eq([code(bad), bad.body.field, H.ops('add').length - before, (await row()).settings.map((s) => s.set)], [[400, 'bad_request'], 'limit', 0, [true, true, true]], 'a bad value on a replace: refused before the host hears of it, and nothing changed');
    const from = H.ops().length;
    const emptied = await post('/api/addons/add', { host_id: 'studio', file: rd2.body.file, again: true, settings: { token: '', limit: null, site: 'new.example.com' } });
    await sleep(150);
    eq([emptied.body.settings.map((s) => [s.key, s.set, s.value]), H.ops().slice(from).map((p) => [p.op, p.keys ?? null])], [[['site', true, 'new.example.com'], ['token', false, undefined], ['limit', false, 10]], [['add', null], ['forget', ['token']], ['sync', null]]], 'given empty, a setting is emptied, the sensitive one by the host too; given a value, it is that');
    const given = await post('/api/addons/add', { host_id: 'studio', file: rd2.body.file, settings: { token: SECRET, site: 'northwind.example.com' } });
    eq([given.body.settings[1].set, H.fetched.at(-1).body.values], [true, { token: SECRET }], 'and a value typed for one that is not kept is saved in the same press');
    // The host's own note does not agree that it is the same.
    H.sources.sample = 'elsewhere';
    H.on.add = async (p) => { const { dropped, ...r } = await H.on.add0(p); return r; };
    const lost = await post('/api/addons/add', { host_id: 'studio', file: rd2.body.file, again: true });
    H.on.add = H.on.add0;
    eq([H.ops('add').at(-1).keep, lost.body.settings[1].set], [true, false], 'a host whose own note does not agree is believed, whether or not it names what it dropped: the board said keep, and the value is not shown as kept');
    // And one that says "same" where the board says it is not.
    await post('/api/addons/set', { id: 'sample', settings: { token: SECRET } });
    eq((await row()).settings[1].set, true, '(the value is set again)');
    H.on.add = async (p) => ({ ...await H.on.add0(p), same_source: true, dropped: [] });
    const forgets = H.ops('forget').length;
    const rp3 = await post('/api/addons/add', { host_id: 'studio', file: rd2.body.file });
    H.on.add = H.on.add0;
    eq([rp3.body.settings[1].set, H.ops('forget').slice(forgets).map((p) => [p.id, p.keys ?? null])], [false, [['sample', null]]], 'a host that says "same" of a file the row was not chosen for is not believed: the value is dropped, and that host is told to forget every key');
    // `again`, on another computer.
    await post('/api/addons/set', { id: 'sample', settings: { token: SECRET } });
    const AWAY = makeHost('attic', { name: 'Attic' });
    hosts.push(AWAY);
    await AWAY.register(); AWAY.run();
    const mv = await post('/api/addons/add', { host_id: 'attic', file: rd2.body.file, again: true });
    eq([mv.body.host_id, mv.body.settings[1].set, AWAY.ops('add').at(-1)?.keep, await waitFor(() => H.ops('remove').at(-1)?.id ?? null)], ['attic', false, false, 'sample'], 'added again on another computer: the value was given to the first one and does not move, and the first is told to give the add-on up');
    const home = await post('/api/addons/add', { host_id: 'studio', file: rd2.body.file });
    eq([home.body.host_id, home.body.settings[1].set], ['studio', false], '(and back)');
    await AWAY.stop();
    AWAY.says = 0; await AWAY.register();
    assert(!dbBytes().includes(SECRET) && !log.includes(SECRET), 'and through all of it the value is in neither the database nor the log');
  }
  console.log('\nthe state: the first that applies, in the contract\'s order');
  {
    const code1 = async (id) => (await get('/api/addons')).body.addons?.find((a) => a.id === id)?.state;
    H.state.sample = { code: 'ok' };
    await post('/api/addons/check', { id: 'sample' });
    eq(await code1('sample'), { code: 'ok' }, 'on, its host here and able, the host says ok: ok');
    // The host stops saying the capability (an older build put back).
    H.says = 0; await H.register();
    eq(await code1('sample'), { code: 'host_old' }, 'the same host without the capability: host_old, over the ok it said');
    eq((await get('/api/addons')).body.can_add, [], 'and it is no longer somewhere to add from');
    const before = H.ops().length;
    const offOld = await post('/api/addons/set', { id: 'sample', on: false });
    eq([offOld.body.state, H.ops().length], [{ code: 'off' }, before], 'off comes before host_old, and a host that cannot run add-ons is sent no work for the change');
    eq(code(await post('/api/addons/set', { id: 'sample', settings: { token: SECRET } })), [409, 'host_old'], 'a sensitive value has nowhere to go on such a host: host_old, and it is not held');
    await post('/api/addons/set', { id: 'sample', on: true });
    eq((await post('/api/addons/call', { id: 'sample', tool: 'search' })).body.code, 'timeout', 'a call with nobody able to run it: timeout');
    // Rows as a backup file can hold them: one that asks for a later board, one whose host is not here.
    const doc = (await get('/api/admin/backup')).body;
    const base = doc.tables.addons[0];
    const need = JSON.stringify({ ...JSON.parse(base.manifest), id: 'later', name: 'Later', compatibility: { orchestratinator: '>=99.0.0' } });
    const made = (id, name, over) => ({ ...base, id, manifest: JSON.stringify({ ...JSON.parse(base.manifest), id, name }), ...over });
    doc.tables.addons = [base,
      { ...base, id: 'later', manifest: need, is_on: 0, host_id: 'elsewhere' },
      made('away-off', 'Away off', { host_id: 'elsewhere', is_on: 0 }),
      made('away-on', 'Away on', { host_id: 'elsewhere', is_on: 1 }),
      made('old-on', 'Old on', { host_id: 'old-mac', is_on: 1 }),
    ];
    const rs = await post('/api/admin/backup/restore', { confirm: 'RESTORE', backup: doc });
    eq([rs.status, rs.body.tables?.addons], [200, { removed: 1, inserted: 5 }], 'a backup that holds the table restores it');
    eq([await code1('later'), await code1('away-off'), await code1('away-on'), await code1('old-on'), await code1('sample')], [{ code: 'needs_board', needs: '99.0.0' }, { code: 'off' }, { code: 'waiting_host' }, { code: 'host_old' }, { code: 'host_old' }], 'needs_board before off; off before waiting_host; waiting_host for a computer that is not here; host_old for one that is and cannot');
    eq((await get('/api/addons')).body.addons.find((a) => a.id === 'away-on').computer, 'elsewhere', 'a row whose computer this board has never seen still names one');
    eq((await post('/api/addons/check', { id: 'away-on' })).body, { state: { code: 'waiting_host' } }, 'and Try again on it answers waiting_host');
    eq(code(await post('/api/addons/set', { id: 'away-on', settings: { token: SECRET } })), [409, 'no_host'], 'a sensitive value for an add-on whose computer is not here: no_host');
    eq((await get('/api/floor')).body.addons.map((a) => a.id).sort(), ['away-on', 'old-on', 'sample'], '/api/floor lists the ones that are on with a view, not one that is off or asks for a later board');
    // The capable host again: it is told the rows a restore put under it.
    H.says = 1; H.state.sample = { code: 'secret_waiting', field: 'token' };
    await H.register();
    eq(await waitFor(async () => ((await code1('sample'))?.code === 'secret_waiting' ? await code1('sample') : null)), { code: 'secret_waiting', field: 'token' }, 'the host saying the capability again is told its rows, and its state is the row\'s again');
    assert(!dbBytes().includes(SECRET) && !log.includes(SECRET) && !readdirSync('./data').filter((f) => f.startsWith('pre-restore-') && !snapshotsBefore.has(f)).some((f) => readFileSync(`./data/${f}`).includes(SECRET)), 'and the value is in neither the database, the log, nor the copy a restore saves first');

    // A backup from before add-ons: no such table in the file.
    const old = (await get('/api/admin/backup')).body;
    delete old.tables.addons; delete old.counts.addons; old.server.version = '0.19.12';
    const ro = await post('/api/admin/backup/restore', { confirm: 'RESTORE', backup: old });
    eq([ro.status, ro.body.ok, 'addons' in (ro.body.tables ?? {}), ro.body.notes?.some((n) => /left untouched.*addons/.test(n))], [200, true, false, true], 'a backup from 0.19.12, with no such table, restores, and says the table was left as it was');
    eq((await get('/api/addons')).body.addons.length, 5, 'the add-ons here are as they were');
  }

  console.log('\nremoving it');
  {
    for (const id of ['later', 'away-off', 'away-on', 'old-on']) await post('/api/addons/remove', { id });
    await OLD.poll();
    eq([OLD.ops(), (await get('/api/addons')).body.addons.map((a) => a.id)], [[], ['sample']], 'removed from a computer that never ran add-ons: the row goes, and that host is sent nothing');
    const rm = await post('/api/addons/remove', { id: 'sample' });
    eq([rm.status, rm.body], [200, { ok: true }], 'POST /api/addons/remove');
    eq(await waitFor(() => H.ops('remove').at(-1)?.id ?? null), 'sample', 'its host is told to take it away');
    eq([(await get('/api/addons')).body.addons, code(await post('/api/addons/remove', { id: 'sample' })), code(await get('/api/addons/view?id=sample'))], [[], [404, 'addon_unknown'], [404, 'addon_unknown']], 'it is gone from the list, and its id is unknown again');
    // With none left, the board is as it was before any was added.
    await sleep(200);
    const ops = H.ops().length;
    await H.register(); await sleep(200);
    eq(H.ops().length, ops, 'with none left the host is sent no `addon` work when it registers');
    const floor1 = (await get('/api/floor')).body;
    const lost = [...shape(floor0)].filter((k) => !shape(floor1).has(k));
    const gained = [...shape(floor1)].filter((k) => !shape(floor0).has(k) && !/^\.channels\[\]\.desks\[\]\.(hosted|session|last_turn|permission|answered)\b/.test(k) && !/^\.(queue|needs|guests)\[\]/.test(k));
    eq([lost, gained, 'addons' in floor1], [[], [], false], '/api/floor has the fields it had before any add-on was added, and no others');
  }

  console.log('\na board that restarts, and a new run of a host');
  {
    const PANEL = { id: 'panel', name: 'Panel', sites: undefined, user_config: undefined, server: undefined, icon: undefined, view: { entry_point: 'view.html', scope: 'board' } };
    const a = await addZip(PANEL);
    eq([a.status, a.body.icon, a.body.says, a.body.settings, a.body.floors, a.body.view], [200, null, [{ kind: 'window' }], [], [], { scope: 'board' }], 'a view alone, for the whole board, is added with no floors named, no icon and no settings');
    await post('/api/addons/check', { id: 'panel' });
    const panel = (await get('/api/addons')).body.addons.find((x) => x.id === 'panel');
    eq([panel.state.code, panel.floors, 'needs_floor' in panel], ['ok', [], false], 'and, working on no floor, it needs none: a view for the whole board with no tools has no use for one');
    eq((await get('/api/addons/view?id=panel')).body.init.floors, [], 'and its view is told no floor\'s name');
    const { file: beforeIt } = (await sendZip({ id: 'lost', name: 'Lost' })).body;
    await H.stop();
    await down(srv);
    srv = start();
    assert(await up(), 'the board restarted');
    eq((await get('/api/addons')).body.addons.map((x2) => [x2.id, x2.state.code]), [['panel', 'checking']], 'the row is kept; its state is not, and reads checking until its host says');
    const syncs = H.ops('sync').length;
    H.state.panel = { code: 'ok' };
    await H.register(); H.run();
    eq(await waitFor(async () => ((await get('/api/addons')).body.addons[0].state.code === 'ok' ? H.ops('sync').length - syncs : null)), 1, 'its host registering is told its rows once, and the state it answers is the row\'s');
    H.boot = 'studio-run-2';
    await H.register();
    eq(await waitFor(() => (H.ops('sync').length - syncs === 2 ? 2 : null)), 2, 'a new run of the host is told them again');
    eq(code(await post('/api/addons/add', { host_id: 'studio', file: beforeIt, floors: 'all' })), [409, 'file_gone'], 'a file chosen before the board restarted is not held after it: file_gone');
    // A floor renamed: the add-on follows it.
    await addZip({ id: 'lane', name: 'Lane', sites: undefined, user_config: undefined, server: undefined, icon: undefined }, { floors: ['gamma'] });
    const rn = await post('/api/admin/rename/floor', { channel: 'gamma', to: 'delta' });
    const lane = (await get('/api/addons')).body.addons.find((x2) => x2.id === 'lane');
    assert(rn.status !== 200 || JSON.stringify(lane.floors) === '["delta"]', 'an add-on on a floor that is renamed is on the floor by its new id', `rename ${rn.status} ${JSON.stringify(rn.body).slice(0, 120)}; floors ${JSON.stringify(lane.floors)}`);
    eq(rn.status, 200, '(the floor was renamed)');
  }


  console.log('\nan add-on that keeps off the floors a guest can reach (shared_floors: false)');
  {
    const [hq] = (await get('/api/buildings')).body.buildings;
    const other = (await post('/api/admin/building/create', { name: 'Side' })).body;
    const side = (await get('/api/buildings')).body.buildings.find((b) => b.name === 'Side')?.id;
    assert(!!side, '(a second building)', other);
    eq((await post('/api/admin/floor/building', { channel: 'beta', building: side })).status, 200, '(and beta is in it)');
    const gail = (over = {}) => sign({ op: 'op_gail', name: 'Gail', role: 'guest', buildings: [side], ...over });
    const cut = (op, buildings) => post('/api/relay/access', { op, buildings }, sign());
    const told = (id) => H.ops('sync').at(-1)?.addons.find((a) => a.id === id);
    const where = (id) => { const a = told(id); return a ? [a.all_floors, [...a.floors].sort()] : null; };
    const row = async (id = 'apart') => (await get('/api/addons')).body.addons.find((a) => a.id === id);
    const settled = async (id, want) => { await waitFor(() => JSON.stringify(where(id)) === JSON.stringify(want), 3000); return where(id); };
    const kept = () => { const db = new Database(DB, { readonly: true }); try { return JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'addons.guests'").get()?.value ?? 'null'); } finally { db.close(); } };

    for (const [v, want] of [['no', 'shared_floors is not true or false.'], [0, 'shared_floors is not true or false.']]) eq((await sendZip({ id: 'apart', shared_floors: v })).body.detail, want, `shared_floors ${JSON.stringify(v)} is refused in words`);
    eq((await sendZip({ id: 'plain', name: 'Plain', shared_floors: true })).body.shared_floors, undefined, 'true is the same as leaving it out');
    await get('/api/floor', gail());
    eq(kept(), null, 'a guest about and no such add-on: nothing is written of the guest');

    const f = await sendZip({ id: 'apart', name: 'Apart', shared_floors: false });
    eq([f.body.shared_floors, f.body.floors_shared], [false, ['beta']], 'chosen, it says which floors it is off: those a guest has reached the board with a card for');
    eq([(await get('/api/addons')).body.floors_shared, (await get('/api/addons?shared=1')).body.floors_shared], [undefined, ['beta']], 'and a setup that stays open can ask which those are now; the page that does not ask is told nothing more');
    const added = await post('/api/addons/add', { host_id: 'studio', file: f.body.file, floors: ['alpha', 'beta'] });
    eq([added.status, added.body.floors, added.body.floors_shared], [200, ['alpha', 'beta'], ['beta']], 'added on a shared floor beside another: the choice is kept as it was made');
    eq(await settled('apart', [false, ['alpha']]), [false, ['alpha']], 'and its computer is told the floor that is not shared, alone');
    eq(kept(), { op_gail: [side] }, 'the guest\'s buildings are written down while it is added');
    await addZip({ id: 'plain', name: 'Plain' }, { floors: ['alpha', 'beta'] });
    eq([await settled('plain', [false, ['alpha', 'beta']]), 'shared_floors' in await row('plain'), 'floors_shared' in await row('plain')], [[false, ['alpha', 'beta']], false, false], 'one that says nothing of it is on both, with no field more');

    await post('/api/addons/set', { id: 'apart', floors: 'all' });
    const free = (await get('/api/state')).body.channels.map((c) => c.channel).filter((c) => c !== 'beta').sort();
    eq(await settled('apart', [false, free]), [false, free], 'on all floors: every one but the shared, named one by one');
    eq((await row()).all_floors, true, '(and the row still says all)');

    // A guest's card that opens more, before the route the request is for.
    const n = H.seen.length;
    await get('/api/floor', gail({ buildings: [side, hq.id] }));
    eq(await settled('apart', [false, []]), [false, []], 'a guest\'s card that opens every building takes it off every floor, at the guest\'s first request');
    assert(H.seen.slice(n).some((w) => w.payload?.op === 'sync'), '(told in the queue, by that request)');
    const r1 = await row();
    eq([r1.on, r1.needs_floor === true, r1.floors_shared.includes('alpha')], [true, false, true], 'it is still on, and "Choose a floor" is not said: floors were chosen');
    const syncs = H.ops('sync').length;
    for (let i = 0; i < 3; i++) await get('/api/floor', gail({ buildings: [side, hq.id] }));
    await sleep(300);
    eq(H.ops('sync').length, syncs, 'and a guest\'s polls after it tell nobody anything');

    eq((await cut('op_gail', [side])).status, 200, '(the card opens one building again)');
    eq(await settled('apart', [false, free]), [false, free], 'the floors it no longer opens have the tools back');
    // A floor moved into a building a guest can reach.
    await post('/api/admin/floor/building', { channel: 'alpha', building: side });
    const less = free.filter((c) => c !== 'alpha');
    eq(await settled('apart', [false, less]), [false, less], 'a floor moved into a building with guests loses them, by the move itself');
    await post('/api/admin/floor/building', { channel: 'alpha', building: hq.id });
    await settled('apart', [false, free]);

    // The board restarts with the guest away.
    await H.stop(); await down(srv); srv = start();
    assert(await up(), '(the board restarted)');
    H.boot = 'studio-run-3'; await H.register(); H.run();
    eq([await settled('apart', [false, free]), (await row()).floors_shared], [[false, free], ['beta']], 'after a restart, with the guest not heard from, it is still off the floor the guest can reach');

    await cut('op_gail', []);
    eq(await settled('apart', [true, []]), [true, []], 'the guest\'s access ended: all floors, as it was chosen');
    eq([(await row()).floors_shared, kept()], [[], null], 'no floor is shared, and nothing is kept of the guest');
    await get('/api/floor', gail());
    await settled('apart', [false, free]);
    for (const id of ['apart', 'plain']) await post('/api/addons/remove', { id });
    eq(kept(), null, 'the add-on removed: nothing is kept, the guest still about');
    await cut('op_gail', []);
    await post('/api/admin/floor/building', { channel: 'beta', building: hq.id });
  }

  console.log('\nthe public list: adding one of its add-ons, in one press');
  const J = (version = '1.0.0', over = {}) => ({ manifest: LMAN('jira', version, over), icon: ICON, view: VIEW });
  const SAYS = [{ kind: 'program' }, { kind: 'tools' }, { kind: 'site', host: 'example.com' }, { kind: 'window' }];
  const A = 'a'.repeat(64); const B2 = 'b'.repeat(64);
  const listed = async () => (await get('/api/addons/list')).body?.list ?? [];
  const inList = async (id = 'jira') => (await listed()).find((e) => e.id === id);
  const addList = (id, sha256 = A, over = {}) => post('/api/addons/add', { host_id: 'studio', list: id, sha256, ...over });
  /** The board lets its copy go when it is asked for one the list has not got: the next ask reads the list. */
  const letGo = () => addList('nope');
  const jiraRow = async () => (await get('/api/addons')).body.addons.find((y) => y.id === 'jira');
  const set3 = (r) => r?.settings?.map((s2) => [s2.key, s2.set]);
  const H2 = makeHost('laptop', { name: 'Laptop' });
  hosts.push(H2);
  {
    // (the board restarted above: it holds no copy of the index)
    LS.index = { index: 1, addons: [ENTRY('jira'), ENTRY('future', '1.0.0', {}, { compatibility: { orchestratinator: '>=99.0.0' } }), ENTRY('twin', '1.0.0', {}, { name: 'panel' })] };
    H.listed.jira = J();
    await H2.register(); H2.run();
    eq((await get('/api/addons')).body.can_add.filter((h) => h.host_id === 'studio' || h.host_id === 'laptop').map((h) => Object.keys(h)), [['host_id', 'name'], ['host_id', 'name']], 'can_add says nothing of the list: a computer that runs add-ons adds from it');
    {
      // Its everyday tools, from the list and from a file with the very same manifest.
      const kept = LS.index; const DAILY = { server: { ...MAN().server, everyday: ['search'] } };
      const toolsOf = (b) => b?.says?.find((s2) => s2.kind === 'tools');
      LS.index = { index: 1, addons: [ENTRY('jira', '1.0.0', {}, DAILY)] };
      H.listed.jira = J('1.0.0', DAILY);
      await letGo();
      const offered = toolsOf(await inList());
      const on = await addList('jira', A, { floors: 'all' });
      const row = toolsOf(await jiraRow());
      const filed = await sendZip(LMAN('jira', '1.0.0', DAILY));
      const some = { kind: 'tools', everyday: ['search'], all: false };
      eq([offered, on.status, row, toolsOf(filed.body), toolsOf(filed.body.replaces)], [some, 200, some, { kind: 'tools' }, some], 'its everyday tools are said by the list and by its row once added; a file with the same manifest says none, and that the added one had them');
      const over = await post('/api/addons/add', { host_id: 'studio', file: filed.body.file });
      eq([over.status, toolsOf(await jiraRow())], [200, { kind: 'tools' }], 'replaced by that file, its row says none');
      eq((await post('/api/addons/remove', { id: 'jira' })).status, 200, '(removed again)');
      LS.index = kept; H.listed.jira = J(); await letGo();
    }
    let hits = LS.hits.length;
    let adds = H.ops('add').length;
    for (const [body, field] of [[{ host_id: 'studio', list: 'Jira/../x', sha256: A }, 'list'], [{ host_id: 'studio', list: 7, sha256: A }, 'list'], [{ host_id: 'studio', list: 'jira' }, 'sha256'], [{ host_id: 'studio', list: 'jira', sha256: 'x' }, 'sha256'], [{ list: 'jira', sha256: A }, 'host_id'], [{ host_id: 'studio', list: 'jira', sha256: A, again: true }, 'again']]) {
      const r = await post('/api/addons/add', body);
      eq([code(r), r.body.field], [[400, 'bad_request'], field], `an add from the list with no usable ${field}: bad_request, naming it`);
    }
    eq([code(await post('/api/addons/add', { host_id: 'old-mac', list: 'jira', sha256: A, floors: 'all' })), LS.hits.length - hits, H.ops('add').length - adds], [[409, 'host_old'], 0, 0], 'a computer that runs no add-ons: host_old. Through all of these the list was asked nothing, and neither was a computer');

    console.log('\nthe public list: each refusal');
    hits = LS.hits.length;
    const gone = await letGo();
    eq([code(gone), LS.hits.length - hits, H.ops('add').length - adds], [[409, 'list_gone'], 1, 0], 'an id the list does not hold: the index is read, then 409 list_gone, and no host is asked');
    await listed();
    eq(LS.hits.length - hits, 2, 'and the board let its copy go: the list opened next is read again');
    // Another version than the one that was on the screen.
    const changed = await addList('jira', B2, { floors: 'all' });
    eq([code(changed), changed.body.entry, H.ops('add').length - adds], [[409, 'list_changed'], await inList(), 0], 'a sum that is not the entry\'s now: 409 list_changed with the entry as the list draws it, and no host is asked');
    // The board's own reasons, before anything is fetched.
    const future = await addList('future', A, { floors: 'all' });
    const twin = await addList('twin', A, { floors: 'all' });
    eq([code(future), future.body.needs, code(twin), twin.body.name], [[409, 'addon_needs_board'], '99.0.0', [409, 'addon_name_taken'], 'panel'], 'one that needs a later board, and one named as an added one is: refused from the entry');
    const nf = await addList('jira', A);
    const ns = await addList('jira', A, { floors: 'all', settings: { limit: 'ten', token: SECRET } });
    eq([nf.body.field, code(ns), ns.body.field, H.ops('add').length - adds], ['floors', [400, 'bad_request'], 'limit', 0], 'so are one with no floors and one with a bad setting, and nothing has been fetched for any of them');
    for (const [codeSaid, detail, computer] of [['list_mismatch', 'The download does not have the sha256 the list gives.', undefined], ['list_unreachable', 'The list answered 404.', 'Studio Mac']]) {
      H.listed.jira = () => ({ ok: false, error: codeSaid, detail });
      hits = LS.hits.length;
      const no = await addList('jira', A, { floors: 'all' });
      eq([code(no), no.body.detail, no.body.computer, LS.hits.length - hits, await jiraRow() ?? null], [[409, codeSaid], detail, computer, 0, null], `the host answers ${codeSaid}: 409 ${codeSaid}${computer ? ', with the computer that could not fetch it' : ', and no computer named'}, and no row`);
      await listed();
      eq(LS.hits.length - hits, 1, 'and the copy is let go');
    }
    // A host that says it added something that is not what the list said.
    H.listed.jira = J('1.0.5');
    const strict = H.on.add;
    H.on.add = async (p) => ({ ...await strict({ ...p, manifest: validateManifest(H.listed.jira.manifest).manifest }) });
    hits = LS.hits.length;
    const removes = H.ops('remove').length;
    const moved = await addList('jira', A, { floors: ['alpha'] });
    eq([code(moved), await jiraRow() ?? null, await waitFor(() => (H.ops('remove').length > removes ? H.ops('remove').at(-1).id : null)), (await listed()).length, LS.hits.length - hits], [[409, 'list_mismatch'], null, 'jira', 3, 1], 'an add that comes back as another version than the entry\'s: 409 list_mismatch, no row, the host is told to take its copy away, and the board\'s copy of the list is let go');
    H.on.add = strict;
    H.listed.jira = () => ({ ok: false, error: 'addon_host_cannot', detail: 'this host has no folder of its own to fetch into' });
    eq(code(await addList('jira', A, { floors: 'all' })), [409, 'addon_host_cannot'], 'and any refusal a file has is sent on as it is');
    // The list cannot be read when one is asked for.
    await letGo();
    LS.mode = 503;
    const down1 = await addList('jira', A, { floors: 'all' });
    const shut = await get('/api/addons/list');
    eq([code(down1), 'computer' in down1.body, shut.status, shut.body], [[409, 'list_unreachable'], false, 200, { list: null, code: 'list_unreachable' }], 'the board cannot reach the list: the add is 409 list_unreachable with no computer (it is not a host\'s), and the list itself is a 200 that says so');
    LS.mode = 'ok'; LS.body = 'not an index';
    eq([code(await addList('jira', A, { floors: 'all' })), (await get('/api/addons/list')).body], [[409, 'list_invalid'], { list: null, code: 'list_invalid' }], 'and a list that is not one: list_invalid, both ways');
    LS.body = null;

    console.log('\nthe public list: added, and an update');
    H.listed.jira = J();
    H.state.jira = { code: 'ok' };
    await listed();
    hits = LS.hits.length;
    const from = H.ops().length;
    const added = await addList('jira', A, { floors: ['alpha'], settings: { site: 'northwind.example.com', token: SECRET }, url: 'http://198.51.100.7/jira.tgz', path: '/etc', version: '6.6.6', size: 1, archive: 'x.tgz' });
    await sleep(150);
    eq([added.status, added.body.id, added.body.version, added.body.host_id, added.body.floors, set3(added.body), added.body.state, LS.hits.length - hits], [200, 'jira', '1.0.0', 'studio', ['alpha'], [['site', true], ['token', true], ['limit', false]], { code: 'ok' }, 0], 'POST /api/addons/add with `list` and its sum, floors and settings: the row, as a file\'s, from the copy the page was drawn from');
    const did = H.ops().slice(from);
    eq([did.map((p) => p.op), Object.keys(did[0] ?? {}).sort(), did[0]?.id, did[0]?.keep, did[0]?.list, did[0]?.manifest], [['add', 'secret', 'sync'], ['id', 'keep', 'list', 'manifest', 'op', 'req'], 'jira', false, { version: '1.0.0', size: 4096, sha256: A }, validateManifest(LMAN()).manifest], 'the host is told the board\'s own copy of the entry, its manifest whole, and nothing the request said: no address, no path');
    eq([dbBytes().includes(SECRET), log.includes(SECRET), added.text.includes(SECRET)], [false, false, false], 'and the value is in no answer, no byte of the database and nothing printed');
    const ro = new Database(DB, { readonly: true });
    eq(ro.prepare('SELECT source FROM addons WHERE id = ?').get('jira')?.source, 'list:jira', 'its source is kept as list:<id>');
    ro.close();
    const here = await inList();
    eq([here?.replaces, here?.update, set3(here), here?.settings?.[1] && 'value' in here.settings[1]], [{ version: '1.0.0', same_source: true, says: SAYS, host_id: 'studio' }, false, [['site', true], ['token', true], ['limit', false]], false], 'the list says it is added, from the list and where, with its settings as they are, at the list\'s own version: no update');
    // A later version is published.
    const NEW = () => ENTRY('jira', '1.1.0', { size: 5000, sha256: B2 }, { sites: ['example.com', 'atlassian.net'] });
    LS.index.addons[0] = NEW();
    hits = LS.hits.length;
    eq([(await inList())?.update, 'update' in (await jiraRow()), LS.hits.length - hits], [false, false, 0], 'inside the board\'s 10 minutes the list is not asked, so the update is not known yet, in the list or on the row');
    await letGo();
    const offered = await inList();
    eq([offered?.version, offered?.replaces?.version, offered?.update, offered?.sha256], ['1.1.0', '1.0.0', true, B2], 'once the list is read again: an update, for the one added from the list');
    eq([offered?.replaces?.says, offered?.says?.filter((s2) => s2.kind === 'site').map((s2) => s2.host), set3(offered)], [SAYS, ['example.com', 'atlassian.net'], [['site', true], ['token', true], ['limit', false]]], 'it says what the added one asks for beside what this one does, and that the sensitive value will be kept');
    hits = LS.hits.length;
    eq([(await jiraRow())?.update, LS.hits.length - hits], ['1.1.0', 0], 'its row in Settings names the version, from the board\'s last read of the list: the row asks the list nothing');
    // Neither offers a press that would be refused.
    H.says = 0; await H.register();
    eq([(await inList())?.update, 'update' in (await jiraRow())], [false, false], 'while the computer it is on runs no add-ons: no update on the list\'s row, none on its row in Settings');
    H.says = 1; await H.register();
    LS.index.addons[0] = ENTRY('jira', '1.1.0', { size: 5000, sha256: B2 }, { compatibility: { orchestratinator: '>=99.0.0' } });
    await letGo();
    const tooNew = await inList();
    eq([tooNew?.needs, tooNew?.replaces?.version, tooNew?.update, 'update' in (await jiraRow())], ['99.0.0', '1.0.0', false, false], 'a newer version this board is too old for: added, what it needs, and no update in either place');
    LS.index.addons[0] = NEW();
    await letGo();
    eq([(await inList())?.update, (await jiraRow())?.update], [true, '1.1.0'], '(and with the list as it was, the update is back in both)');
    // Pressed with the sum of the version that was there before.
    const stale = await addList('jira', A);
    eq([code(stale), stale.body.entry?.version, stale.body.entry?.sha256, (await jiraRow()).version], [[409, 'list_changed'], '1.1.0', B2, '1.0.0'], 'a page drawn before the new version presses with the old sum: list_changed, and what is added stays as it was');
    // The update goes to the computer the add-on is on, whatever is named.
    H.listed.jira = J('1.1.0', { sites: ['example.com', 'atlassian.net'] });
    H2.listed.jira = H.listed.jira;
    const forgets = H.ops('forget').length;
    const up3 = await addList('jira', B2, { host_id: 'laptop' });
    eq([up3.status, up3.body.version, up3.body.host_id, up3.body.floors, (await jiraRow())?.settings.map((s2) => [s2.key, s2.set, s2.value]), H2.ops('add').length, H.ops('add').at(-1)?.keep, H.ops('forget').length - forgets], [200, '1.1.0', 'studio', ['alpha'], [['site', true, 'northwind.example.com'], ['token', true, undefined], ['limit', false, 10]], 0, true, 0],
      'an update naming another computer goes to the one the add-on is on: one row still, its floors and plain setting kept, and its sensitive value still set (the list over the list is the same source)');
    const after = await inList();
    eq([after?.replaces?.version, after?.update, 'update' in (await jiraRow())], ['1.1.0', false, false], 'and there is no update for it, in the list or on its row');
    eq([(await jiraRow()).listed, 'from_file' in (await jiraRow())], [true, false], 'a row added from the list says so (listed), which is how "Add again…" knows to download it');

    console.log('\nthe public list: the same id from a file, and the other way round');
    // `again` on a row that came from the list: a file is not the next version of that.
    const OLDER = { license: 'MIT', id: 'jira', name: 'Jira', version: '0.9.0' };
    const rf = await sendZip(OLDER, { again: 'jira' });
    eq([rf.body.replaces?.same_source, rf.body.replaces?.version, rf.body.settings?.find((s2) => s2.key === 'token')?.set], [false, '1.1.0', false], 'a file chosen on a row that was added from the list is another source: the sensitive value will not be kept');
    const af = await post('/api/addons/add', { host_id: 'studio', file: rf.body.file, again: true });
    eq([af.status, af.body.version, set3(af.body), H.ops('add').at(-1).keep], [200, '0.9.0', [['site', true], ['token', false], ['limit', false]], false], 'and added, `again` and all: the sensitive value is dropped');
    const folders = await inList();
    eq([folders?.replaces?.same_source, folders?.update], [false, false], 'the list shows it added, and offers no update over a file\'s copy, older as it is');
    eq(['listed' in (await jiraRow()), (await jiraRow()).from_file], [false, true], 'and its row has no `listed`, though the list has one of its id');
    await post('/api/addons/set', { id: 'jira', settings: { token: SECRET2 } });
    eq((await jiraRow())?.settings[1].set, true, '(the value is set again)');
    const ab = await addList('jira', B2);
    eq([ab.status, ab.body.version, ab.body.settings?.find((s2) => s2.key === 'token')?.set, H.ops('add').at(-1).keep], [200, '1.1.0', false, false], 'replaced from the list: the sensitive value given to the file\'s program is dropped');
    // One added from a file is not on a computer by the list's word: the list's goes where it is asked.
    await addZip(OLDER);
    const lr = await addList('jira', B2, { host_id: 'laptop' });
    eq([lr.status, lr.body.host_id, H2.ops('add').length], [200, 'laptop', 1], 'the list\'s over one that was added from a file goes to the computer the request names');
    await post('/api/addons/remove', { id: 'jira' });
    eq((await inList())?.replaces, null, 'removed, the list shows it as not added');
    // What a host said is on its row, so a board that restarts still knows it.
    for (const x2 of [H, H2]) await x2.stop();
    await down(srv);
    srv = start();
    assert(await up(), '(the board restarted, and no host has registered with it since)');
    const asked = H.ops('add').length;
    const first = await addList('jira', B2, { floors: 'all' });
    eq([code(first), H.ops('add').length - asked], [[504, 'addon_host_silent'], 0], 'a board that has restarted still knows the host runs add-ons: the add is put to it (and here nobody takes it), not refused as host_old');
  }
  console.log('\nwhich computer is the board\'s own (`here`: what "this computer" on a page rests on)');
  {
    // The rule itself (own, src/updates.js), on a store that holds exactly the computers named, each seen just now.
    const { createUpdates } = await import('../src/updates.js');
    const seenNow = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const ownOf = (env, said) => {
      const u = createUpdates({ store: { listHosts: () => Object.keys(said).map((host_id) => ({ host_id, name: host_id, last_seen: seenNow })), getSetting: (_k, d) => d, setSetting() {} }, version: '0.0.0', commit: null, env });
      for (const [id, body] of Object.entries(said)) if (body) u.noteHost(id, body);
      return u.own();
    };
    const APP = { ORCH_BOARD_SUPERVISOR: 'app' };
    eq([ownOf(APP, { pc: {} }), ownOf(APP, { pc: { supervisor: 'launchd' } }), ownOf(APP, { pc: null })], [null, null, null],
      'the app\'s board knowing one computer, and that one not started by the app (the owner\'s PC, while the app\'s own host is not there): none is its own');
    eq([ownOf(APP, { mac: { supervisor: 'app' } }), ownOf(APP, { mac: { supervisor: 'app' }, pc: { supervisor: 'launchd' } })], ['mac', 'mac'], 'the host the app started is, alone or beside another computer\'s');
    eq([ownOf({}, { mac: { supervisor: 'app' } }), ownOf({}, { mac: { supervised: true } })], [null, null], 'a board that is neither the app\'s nor in a container says none, whatever a host says');
    eq([ownOf({ ORCH_BOARD_CONTAINER: 'abcdef123456' }, { mac: { supervisor: 'app' }, pc: { board_container: 'abcdef123456' } }), ownOf({ ORCH_BOARD_CONTAINER: 'abcdef123456' }, { mac: { supervisor: 'app' } })], ['pc', null],
      'a board in a container goes by who found the container, never by who an app started');
    // Each of these boards is a new run on the same database: the hosts' rows are there, and what each said of itself is not.
    const heres = async () => {
      const b2 = (await get('/api/addons')).body;
      return [b2.can_add.filter((h) => h.here).map((h) => h.host_id), b2.can_add.map((h) => h.host_id).sort(), [...new Set(b2.addons.filter((a) => a.here).map((a) => a.host_id))], b2.addons.filter((a) => a.host_id === 'studio' && !a.here).length];
    };
    const onStudio = (await get('/api/addons')).body.addons.filter((a) => a.host_id === 'studio').length;
    assert(onStudio > 0, `(the board has ${onStudio} add-on(s) on studio for these rows to read)`);
    await H.register(); await H2.register();
    eq(await heres(), [[], ['laptop', 'studio'], [], onStudio], 'a board run bare has nothing to go by: `here` is on no computer and on no row');
    // A board in a container: the host that found the container beside it.
    await down(srv);
    srv = start({ ORCH_BOARD_CONTAINER: 'abcdef123456' });
    assert(await up(), '(a board in a container)');
    await H.register({ board_container: 'abcdef123456' }); await H2.register({ board_container: null });
    eq(await heres(), [['studio'], ['laptop', 'studio'], ['studio'], 0], 'in a container: `here` on the computer whose host found that container beside it, on its rows, and on no other');
    await H.register({ board_container: '999999999999' });
    eq((await heres())[0], [], 'a host that found another container is not this board\'s');
    // A board the app runs: the host the app started.
    await down(srv);
    srv = start({ ORCH_BOARD_SUPERVISOR: 'app' });
    assert(await up(), '(a board the app runs)');
    await H2.register();
    eq(await heres(), [[], ['laptop', 'studio'], [], onStudio], 'the app\'s board, its own host not yet registered with this run and another computer\'s there: `here` on neither (the page names the computer)');
    await H.register({ supervisor: 'app' });
    eq(await heres(), [['studio'], ['laptop', 'studio'], ['studio'], 0], 'once the host the app started has registered: `here` on it and its rows');
    await H2.register({ supervisor: 'app' });
    eq((await heres())[0], [], 'two hosts that say an app started them: the board cannot tell which is its own, so neither');
  }

  console.log('\nan add-on that is signed in to');
  {
    await down(srv);
    srv = start();
    assert(await up(), '(a board as it ships)');
    LS.mode = 'ok';
    LS.index = { index: 1, addons: [ENTRY('crm', '1.0.0', { featured: true }, REMOTE), ENTRY('prog')] };
    H.listed.crm = { manifest: LMAN('crm', '1.0.0', REMOTE), icon: ICON, view: null };
    H.listed.prog = { manifest: LMAN('prog'), icon: ICON, view: VIEW };
    H.says = 1;
    await H.register(); H.run();
    const rowOf = async (id) => (await get('/api/addons')).body.addons.find((y) => y.id === id);
    const crmRow = () => rowOf('crm');
    const press = (id = 'crm', headers) => post('/api/addons/signin', { id }, headers);
    const tell = (state, id = 'crm') => H.send([{ type: 'addon-state', id, state }]);
    const seenNow = (r) => [r?.state, r?.signin, r?.signin_error ?? null];
    // What only the host may ever have: the page's address, the code that comes back, a token.
    const HELD = ['https://auth.example.com/authorize?state=St4te-NEVER-KEPT', 'c0de-NEVER-KEPT', 't0ken-NEVER-KEPT'];
    const more = { url: HELD[0], authorize_url: HELD[0], code_returned: HELD[1], access_token: HELD[2], refresh_token: HELD[2], detail: HELD.join(' '), signin: { token: HELD[2] } };
    H.state.crm = { code: 'needs_sign_in', signed_in: false };
    H.on.signin = () => ({ ok: true, open: true });

    // Before it is added.
    const l = (await get('/api/addons/list')).body.list;
    const [crm, prog] = ['crm', 'prog'].map((id) => l.find((e) => e.id === id));
    eq([crm.signin, crm.says, crm.settings, crm.asks_floors, crm.view, 'signin' in prog], [true, [{ kind: 'tools' }, { kind: 'site', host: 'example.com', sure: true }], [], true, null, false], 'the list says it is signed in to (`signin`), runs no program and is sure of its sites; one with a program says no such thing');
    eq([crm.featured, prog.featured], [true, false], 'and `featured` is what the index says of each');
    const fr = await sendFile(zipOf([...entriesOf(filesOf({ ...REMOTE, id: 'crmfile', name: 'Crm file' })), { name: 'connector.js', data: CONNECTOR }]));
    eq([fr.status, fr.body.signin, fr.body.says], [200, true, crm.says], 'one chosen as a zip says the same');
    const near = await sendZip({ ...REMOTE, server: { ...REMOTE.server, url: 'http://127.0.0.1:9/mcp' } });
    eq([code(near), /^server\.url /.test(near.body.detail ?? '')], [[409, 'addon_invalid'], true], 'one on this computer\'s own http is refused');

    // What is refused before anything is asked of anybody. A sync is not an
    // ask: an earlier section's add-ons can still be on their way to the
    // computer, and one landed in this row's window on Windows, 1 run in 2.
    const asked = () => H.ops().filter((p) => p.op !== 'sync').length;
    let n = asked();
    const wrong = await addList('crm', A, { floors: 'all', signin: 'yes' });
    const prg = await addList('prog', A, { floors: 'all', signin: true });
    eq([code(wrong), wrong.body.field, code(prg), prg.body.field], [[400, 'bad_request'], 'signin', [400, 'bad_request'], 'signin'], '`signin` that is not true or false, and `signin` for one that has a program: bad_request, naming it');
    const farAdd = await post('/api/addons/add', { host_id: 'studio', list: 'crm', sha256: A, floors: 'all', signin: true }, sign());
    eq([code(farAdd), await crmRow() ?? null, asked() - n], [[403, 'host_not_yours'], null, 0], 'the owner through the service: an add that signs in is refused whole, and no computer is asked');

    // One press: added, and its page opening.
    n = H.ops().length;
    const added = await addList('crm', A, { floors: ['alpha'], signin: true });
    const did = H.ops().slice(n);
    eq([did.map((p) => p.op), Object.keys(did.at(-1) ?? {}).sort(), did.at(-1)?.id], [['add', 'sync', 'signin'], ['id', 'op', 'req'], 'crm'], 'an add with `signin`: the computer adds it, is told its rows, and is then asked to sign in, by its id alone');
    eq([added.status, added.body.id, ...seenNow(added.body), 'unsaved' in added.body], [200, 'crm', { code: 'signing_in' }, { signed_in: false }, null, false], 'and the answer is its row, signing in');
    eq((await get('/api/addons')).body.addons.filter((y) => 'signin' in y).map((y) => y.id), ['crm'], 'no other row has a `signin`');
    await tell({ code: 'needs_sign_in', signed_in: false, denied: true });
    eq(seenNow(await crmRow()), [{ code: 'needs_sign_in' }, { signed_in: false }, null], 'the person said no at the service: not signed in, and no error');
    const again = await press();
    eq([again.status, again.body.id, ...seenNow(again.body)], [200, 'crm', { code: 'signing_in' }, { signed_in: false }, null], 'POST /api/addons/signin: its row, signing in');
    eq([(await press()).body.state, H.ops('signin').length], [{ code: 'signing_in' }, 3], 'pressed while one stands: the computer is asked again, which opens the same page');

    // Signed in, by a host that says more than it should.
    answers.length = 0;
    await tell({ code: 'ok', signed_in: true, ...more });
    eq(seenNow(await crmRow()), [{ code: 'ok' }, { signed_in: true }, null], 'accepted: ok, and signed in');
    await tell({ code: 'needs_sign_in', signed_in: false, said: HELD[0], ...more, signin_error: { code: 'failed', host: HELD[0], said: HELD[1], ...more } });
    eq(seenNow(await crmRow()), [{ code: 'needs_sign_in' }, { signed_in: false }, { code: 'failed' }], 'a state that carries an address, a code and a token: a code is what is kept of it');
    H.on.signin = () => ({ ok: false, error: 'site_not_named', host: 'Login.Example.org', ...more });
    const led = await press();
    eq([led.status, ...seenNow(led.body)], [200, { code: 'needs_sign_in' }, { signed_in: false }, { code: 'site_not_named', host: 'login.example.org' }], 'a computer that would not open the page: 200, its row, with why and the host that was tried');
    await get('/api/floor'); await get('/api/addons/list');
    eq([answers.some((t) => t.includes('login.example.org')), answers.some((t) => t.includes('NEVER-KEPT')), dbBytes().includes('NEVER-KEPT'), log.includes('NEVER-KEPT')], [true, false, false, false], 'and none of the three is in an answer, in a byte of the database or in anything printed');

    // How long what went wrong stands.
    await tell({ code: 'needs_sign_in', signed_in: 'yes' });
    eq(seenNow(await crmRow()), [{ code: 'needs_sign_in' }, { signed_in: false }, { code: 'site_not_named', host: 'login.example.org' }], 'a later state that says nothing of it leaves it; and only `true` is signed in');
    await tell({ code: 'ok', signed_in: true });
    eq(seenNow(await crmRow()), [{ code: 'ok' }, { signed_in: true }, null], 'signed in, it is gone');
    const ended = [];
    for (const error of ['stopped', 'denied', 'timeout', 'off', 'addon_none']) { H.on.signin = () => ({ ok: false, error }); ended.push(seenNow((await press()).body)); }
    eq(ended, Array(5).fill([{ code: 'ok' }, { signed_in: true }, null]), 'one that a person or its time ended is no fault, and is not said as one');
    H.on.signin = () => ({ ok: false, error: 'something new', host: HELD[0] });
    const other = await press();
    eq(seenNow(other.body), [{ code: 'ok' }, { signed_in: true }, { code: 'failed' }], 'signing in again on one that is well, and a word the board does not know: failed, with no host, and the row stays well and signed in');
    let during = null;
    H.on.signin = async () => { during = await crmRow(); return { ok: true, open: true }; };
    const well = await press();
    eq([seenNow(during), seenNow(well.body)], [[{ code: 'ok' }, { signed_in: true }, null], [{ code: 'ok' }, { signed_in: true }, null]], 'the press is what clears it, before the computer has answered; and while somebody signs in again a well row\'s state does not change');
    await tell({ code: 'ok', signed_in: true, signin_error: { code: 'unreachable', host: 'auth.example.com' } });
    eq(seenNow(await crmRow()), [{ code: 'ok' }, { signed_in: true }, { code: 'unreachable', host: 'auth.example.com' }], 'one that went wrong again on a well row: said, and the row is still well');
    await tell({ code: 'ok', signed_in: 'no', signin_error: { code: 'made-up' } });
    await tell({ code: 'signed-out', signed_in: false });
    eq(seenNow(await crmRow()), [{ code: 'ok' }, { signed_in: true }, { code: 'unreachable', host: 'auth.example.com' }], 'what is not true or false, a code that is not one and a state that is not one change nothing');
    await H2.register();
    await H2.send([{ type: 'addon-state', id: 'crm', state: { code: 'needs_sign_in', signed_in: false } }]);
    eq((await crmRow()).signin, { signed_in: true }, 'nor does another computer\'s word on it');

    // Who is refused, and when nobody is asked.
    n = H.ops('signin').length;
    eq([code(await press('crm', sign())), code(await press('nobody')), code(await post('/api/addons/signin', {}))], [[403, 'host_not_yours'], [404, 'addon_unknown'], [400, 'bad_request']], 'through the service, the owner too: 403 host_not_yours. An id no row has: addon_unknown. None: bad_request');
    await addList('prog', A, { floors: 'all' });
    const no = await press('prog');
    eq([code(no), no.body.field], [[400, 'bad_request'], 'id'], 'one with a program has nothing to sign in to: bad_request');
    await tell({ code: 'needs_sign_in', signed_in: false }, 'prog');
    eq([(await rowOf('prog')).state, 'signin' in (await rowOf('prog'))], [{ code: 'ok' }, false], 'nor is a host\'s word taken that it needs to be');
    await post('/api/addons/set', { id: 'crm', on: false });
    const off = await press();
    eq([off.status, off.body.state], [200, { code: 'off' }], 'one that is off: its row as it is');
    await post('/api/addons/set', { id: 'crm', on: true });
    H.says = 0; await H.register();
    const old = await press();
    eq([code(old), old.body.computer], [[409, 'host_old'], 'Studio Mac'], 'its computer runs no add-ons now: host_old, naming it');
    H.says = 1; await H.register();
    eq(H.ops('signin').length - n, 0, 'and through all of these no computer was asked');

    // Added, and the sign-in does not start: the add stands.
    const anew = async (over = {}) => { await post('/api/addons/remove', { id: 'crm' }); return addList('crm', A, { floors: ['alpha'], ...over }); };
    H.state.crm = { code: 'ok' };
    n = H.ops('signin').length;
    const plain = await anew();
    eq([plain.status, plain.body.signin, 'signin_error' in plain.body, H.ops('signin').length - n], [200, { signed_in: false }, false, 0], 'removed and added with no `signin`: nothing of the one before is on it, and no page is opened');
    H.state.crm = { code: 'needs_sign_in' };
    H.on.signin = () => ({ ok: false, error: 'no_browser' });
    const none = await anew({ signin: true });
    eq([none.status, ...seenNow(none.body), (await crmRow())?.signin_error], [200, { code: 'needs_sign_in' }, { signed_in: false }, { code: 'no_browser' }, { code: 'no_browser' }], 'an add whose sign-in did not start: 200, the row, and why; the row is there');
    let late = null;
    H.on.signin = (p) => { late = p.req; return null; };
    const unheard = await anew({ signin: true });
    eq([unheard.status, ...seenNow(unheard.body)], [200, { code: 'needs_sign_in' }, { signed_in: false }, null], 'a computer that never says: the add stands as it is');
    eq(code(await press()), [504, 'addon_host_silent'], 'and a press alone is 504 addon_host_silent');
    await H.send([{ type: 'addon', req: late, op: 'signin', ok: false, error: 'unreachable', host: 'auth.example.com' }]);
    eq((await crmRow()).signin_error, { code: 'unreachable', host: 'auth.example.com' }, 'whose answer is kept when it does come');

    // An update that makes a program's add-on one that is signed in to, and one back.
    H.on.signin = () => ({ ok: true, open: true });
    H.state.prog = { code: 'ok' };
    await post('/api/addons/set', { id: 'prog', settings: { site: 'northwind.example.com', token: SECRET } });
    const WITH = { ...REMOTE, view: MAN().view, user_config: MAN().user_config };
    const swapTo = async (id, version, man, state) => {
      LS.index.addons = [ENTRY('crm', '1.0.0', {}, REMOTE), ENTRY(id, version, { sha256: B2 }, man)];
      H.listed[id] = { manifest: LMAN(id, version, man), icon: ICON, view: VIEW };
      H.state[id] = state;
      await letGo();
      return addList(id, B2);
    };
    const over = await swapTo('prog', '1.1.0', WITH, { code: 'needs_sign_in', signed_in: false });
    eq([over.status, over.body.version, ...seenNow(over.body), over.body.settings?.map((y) => [y.key, y.set, y.value]), over.body.all_floors, H.ops('add').at(-1).keep], [200, '1.1.0', { code: 'needs_sign_in' }, { signed_in: false }, null, [['site', true, 'northwind.example.com'], ['token', true, undefined], ['limit', false, 10]], true, true],
      'the list\'s next version is signed in to: it needs a sign-in, and its settings, its sensitive value and its floors are kept, as over any version of the same source');
    await tell({ code: 'ok', signed_in: true }, 'prog');
    const back = await swapTo('prog', '1.2.0', {}, { code: 'ok' });
    eq([back.body.version, back.body.state, 'signin' in back.body, back.body.settings?.[1].set], ['1.2.0', { code: 'ok' }, false, true], 'and the one after has a program again: no `signin` on its row, and its value still kept');
    await tell({ code: 'needs_sign_in', signed_in: false, signin_error: { code: 'failed' } }, 'prog');
    const late2 = await rowOf('prog');
    eq([late2.state, 'signin_error' in late2], [{ code: 'ok' }, false], 'a sign-in of the version before that ends only now changes nothing');
    // From another source: nothing it had is this one's.
    const fz = await sendZip({ ...WITH, id: 'prog', name: 'Prog', license: 'MIT' });
    H.state.prog = { code: 'needs_sign_in' };
    const ff = await post('/api/addons/add', { host_id: 'studio', file: fz.body.file });
    eq([ff.status, ...seenNow(ff.body), ff.body.settings?.[1].set, H.ops('add').at(-1).keep], [200, { code: 'needs_sign_in' }, { signed_in: false }, null, false, false], 'one from a file over it: not signed in, and the sensitive value is dropped');
    H.state.crmfile = { code: 'needs_sign_in' };
    const cf = await addZip({ ...REMOTE, id: 'crmfile', name: 'Crm file' }, { floors: 'all', signin: true });
    eq([cf.body.state, H.files.at(-1).body.files?.map((f) => f.name)], [{ code: 'signing_in' }, ['addon.json', 'icon.svg']], 'a file\'s takes `signin` as the list\'s does, and the computer is handed no connector');

    // The host put files in place over a row's and the board will not keep them: it says the row's state again only when told its rows.
    const add0 = H.on.add;
    H.on.add = async (p) => ({ ...await add0(p), manifest: MAN({ ...REMOTE, id: 'crmfile', name: 'Crm file', description: 'Another.' }) });
    H.state.crmfile = { code: 'not_answering' };
    n = H.ops().length;
    const swapped = await addZip({ ...REMOTE, id: 'crmfile', name: 'Crm file', version: '1.0.1' });
    const then = await waitFor(async () => { const y = await rowOf('crmfile'); return y.state.code === 'not_answering' ? y.version : null; });
    eq([code(swapped), H.ops().slice(n).map((p) => p.op), then], [[409, 'addon_invalid'], ['add', 'sync'], '1.0.0'], 'an add over a row that comes back as something else: refused, the row stands, nothing is taken away, and the computer is told its rows, so the state is what is there now');
    H.on.add = add0;

    for (const id of ['crm', 'prog', 'crmfile']) await post('/api/addons/remove', { id });
    await H.stop();

    // A suite's stand-in for a service, on a board that has been told to take one.
    await down(srv);
    srv = start({ ORCH_ADDON_REMOTE_LOCAL: '1' });
    assert(await up(), '(a board started with ORCH_ADDON_REMOTE_LOCAL=1)');
    await H.register(); H.run();
    H.state.crmfile = { code: 'needs_sign_in' };
    H.on.add = (p) => ({ ok: true, manifest: p.manifest, icon: ICON, view: null, sizes: { connector: null }, same_source: false, dropped: [] });
    const nr = await addZip({ ...REMOTE, server: { ...REMOTE.server, url: 'http://127.0.0.1:9/mcp' }, id: 'crmfile', name: 'Crm file' }, { floors: 'all' });
    eq([nr.status, nr.body.state], [200, { code: 'needs_sign_in' }], 'one whose service is on http://127.0.0.1 is taken there, for a suite with a stand-in');
    H.on.add = add0;
    await post('/api/addons/remove', { id: 'crmfile' });
    await H.stop();
  }

  console.log('\nan add-on at its largest, all the way to its row');
  {
    await down(srv);
    srv = start();
    assert(await up(), '(a board as it ships)');
    await H.register(); H.run();
    // Every byte of it one that JSON writes as two: 4 MB of window is 8 MB in what the computer sends back.
    const wide = { ...filesOf({ id: 'wide', name: 'Wide' }), 'connector.js': x(4 * 1024 * 1024), 'view.html': x(4 * 1024 * 1024, '"') };
    const f = await sendFile(zipOf(entriesOf(wide)));
    const r = await post('/api/addons/add', { host_id: 'studio', file: f.body.file, floors: 'all' });
    const v = await get('/api/addons/view?id=wide');
    eq([f.status, r.status, r.body.version, v.body?.html?.length], [200, 200, '1.0.0', viewHtml(wide['view.html']).length], 'a connector and a view of 4 MB each: chosen, fetched by the computer, added, and the view read back whole');
    const heavy = await fetch(`${B}/api/host/events`, { method: 'POST', headers: { ...HOSTKEY, ...sign() }, body: JSON.stringify({ host_id: 'far-mac', events: [], pad: x(5 * 1024 * 1024) }) });
    assert(heavy.status === 413, 'a computer that came through the service, which has no add-ons, may still say no more than the 4 MB it could', heavy.status);
    // The key is read before the larger limit is given (OR-23). 401 for the heavy ones would mean all of it was parsed first.
    const events = async (mb, key) => (await fetch(`${B}/api/host/events`, { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { 'x-orchestratinator-key': key } : {}) }, body: JSON.stringify({ host_id: 'studio', events: [], pad: x(mb * 1024 * 1024) }) })).status;
    eq([await events(5), await events(5, 'not-the-key')], [413, 413], 'without the key, or with a wrong one, 5 MB of events is over the 4 MB everything else has');
    eq([await events(0), await events(0, 'not-the-key')], [401, 401], 'and a small one is refused for its key, as it was');
    eq(await events(8, KEY), 200, 'with the key, 8 MB is taken');
    await post('/api/addons/remove', { id: 'wide' });
    await H.stop();
    for (const [what, over] of [['with no key set', { ORCH_AUTH_TOKEN: '' }], ['that only warns', { ORCH_AUTH_MODE: 'warn' }]]) {
      await down(srv);
      srv = start(over);
      assert(await up(), `(a board ${what})`);
      eq(await events(8), 200, `a board ${what} takes 8 MB from a host that sends none`);
    }
  }

  console.log('\na chosen file, and the files of an add, are held for a time and no longer');
  {
    await down(srv);
    srv = start({ ORCH_ADDON_FILE_KEEP_MS: '1500', ORCH_ADDON_FILE_TAKE_MS: '300' });
    assert(await up(), '(a board that holds them 1.5 s and 0.3 s, an hour and a minute when it ships)');
    await H.register(); H.run();
    const { file } = (await sendZip({ id: 'brief', name: 'Brief' })).body;
    const add0 = H.on.add;
    H.on.add = async (p) => { await sleep(500); return add0(p); };
    eq([code(await post('/api/addons/add', { host_id: 'studio', file, floors: 'all' })), H.files.at(-1)?.status], [[409, 'file_gone'], 404], 'a host that comes for the files after the take\'s time finds none, and the page is told to send the file again');
    H.on.add = add0;
    await sleep(1600);
    const n = H.ops('add').length;
    eq([code(await post('/api/addons/add', { host_id: 'studio', file, floors: 'all' })), H.ops('add').length - n], [[409, 'file_gone'], 0], 'and past its own time the file is not held: file_gone, and no host is asked');
    await H.stop();
  }
  console.log('\nthe public list: read once a day by the boards people run, while an add-on from it is there');
  {
    const saved = () => { const d = new Database(DB, { readonly: true }); const v = d.prepare(`SELECT value FROM settings WHERE key = 'addons.list'`).get()?.value; d.close(); return v ? JSON.parse(v) : null; };
    const jiraNow = async () => (await get('/api/addons')).body.addons.find((x) => x.id === 'jira');
    const again = async (over) => { await down(srv); LS.hits.length = 0; srv = start(over); assert(await up(), `(a board with ${JSON.stringify(over)})`); await H.register(); };
    const BOX = { ORCH_BOARD_CONTAINER: 'abcdef123456' };
    const FAST = { ORCH_ADDONS_LIST_EVERY_MS: '1000' };
    LS.mode = 'ok';
    LS.index = { index: 1, addons: [ENTRY('jira', '1.0.0'), ENTRY('notes', '1.0.0')] };
    if (await jiraNow()) await post('/api/addons/remove', { id: 'jira' });
    await again({ ...BOX, ...FAST });
    H.run();
    assert((await get('/api/addons')).body.addons.length > 0, '(add-ons from a folder are there, and none from the list)');
    await sleep(2600);
    eq(LS.hits.length, 0, 'none added from the list: a board in a container asks the list nothing, whatever the clock says');
    assert((await get('/api/addons')).body.addons.length > 0, '(add-ons from a file are there, and none from the list)');
    await sleep(2600);
    eq(LS.hits.length, 0, 'none added from the list: a board in a container asks the list nothing, whatever the clock says');
    H.listed.jira = J();
    const put = await addList('jira', A, { floors: ['alpha'] });
    eq(code(put), [200, null], '(one is added from the list)');
    LS.index.addons[0] = ENTRY('jira', '1.1.0', { size: 5000, sha256: 'b'.repeat(64) });
    eq(await waitFor(async () => (await jiraNow())?.update ?? null, 8000), '1.1.0', 'one added, and a later version published: its row names it, and nobody opened the list');
    eq([saved()?.entries, Object.keys(saved() ?? {})], [[{ id: 'jira', version: '1.1.0', compatibility: { orchestratinator: '>=0.20.0' } }], ['at', 'entries']], 'what is written down is that add-on\'s line alone, and when it was read');
    eq((await post('/api/admin/update/settings', { check: false })).status, 200, '(the daily check is switched off)');
    await sleep(300);
    let n = LS.hits.length;
    await sleep(2600);
    eq([LS.hits.length - n, (await jiraNow())?.update], [0, '1.1.0'], 'with "Check for updates" off the list is not read by the clock, and what was read stands');
    eq((await get('/api/addons/list')).status, 200, '(the list can still be opened)');
    await post('/api/admin/update/settings', { check: true });
    n = LS.hits.length;
    assert(await waitFor(() => LS.hits.length > n, 8000), 'switched on again, it is read again');
    await again(BOX);
    eq([(await jiraNow())?.update, LS.hits.length], ['1.1.0', 0], 'a board that restarts still has the row\'s update, and asks the list nothing for it');
    await again(FAST);
    await sleep(2600);
    eq(LS.hits.length, 0, 'a board started bare is a developer\'s or a suite\'s: not on the clock');
    await again({ ORCH_BOARD_SUPERVISOR: 'app', ...FAST });
    assert(await waitFor(() => LS.hits.length > 1, 8000), 'the board the desktop app runs reads it too');
    // The list no longer has what somebody presses: nothing is offered from that copy.
    await again(BOX);
    LS.index = { index: 1, addons: [ENTRY('notes', '1.0.0')] };
    const pressed = await addList('jira', B2);
    eq([code(pressed), 'update' in (await jiraNow()), saved()], [[409, 'list_gone'], false, null], 'an update pressed after its add-on left the list: list_gone, the row offers nothing, and nothing of that read is kept');
    eq(log.split('\n').filter((l) => /add-ons (GET|POST) .* failed/.test(l)), [], 'through the whole suite no add-on route has failed of the board\'s own fault');
    await post('/api/addons/remove', { id: 'jira' });
  }

  console.log('\nthe work record: with no add-on that reads it, nothing is written (0.20.3)');
  {
    await H.stop();
    await down(srv);
    // A board of its own, on a database nothing above has touched.
    const WENV = { DB_PATH: DB2, ORCH_WORK_SWEEP_MS: '150' };
    srv = start(WENV);
    assert(await up(), '(a board with no add-on, on a new database)');
    for (const [c, a] of [['alpha', 'dev'], ['beta', 'dev']]) await say(c, a, `hello from ${a}`);
    const sql = (text, ...args) => { const d = new Database(DB2, { readonly: true }); try { return d.prepare(text).all(...args); } finally { d.close(); } };
    const spans = (where = '1 = 1') => sql(`SELECT * FROM work_spans WHERE ${where} ORDER BY id`);
    const kept = () => sql('SELECT addon_id, key, value FROM addon_store ORDER BY addon_id, key');
    const brief = (r) => [r.channel, r.agent, r.kind, r.ask, r.ended_at === null ? 'open' : 'closed', r.cut];
    const W = makeHost('bench', { name: 'Bench Mac' });
    hosts.push(W);
    W.desks = [{ channel: 'alpha', agent: 'dev', cwd: '/w/alpha' }, { channel: 'beta', agent: 'dev', cwd: '/w/beta' }];
    const TURNS = { turns: true };
    eq((await W.register(TURNS)).status, 200, '(a host with a desk on each of two floors)');
    const state = (channel, s, more = {}) => W.send([{ type: 'state', channel, agent: 'dev', state: s, ...more }]);
    const asks = (rid, more = {}) => W.send([{ type: 'ask', channel: 'alpha', agent: 'dev', session_id: 's-w1', request_id: rid, kind: 'permission', tool: 'Bash', summary: 'ls', options: [{ n: 1, text: 'Yes' }], ...more }]);
    const USAGE = { tokens_in: 53096, tokens_out: 153, cost_usd: 0.0032626900000000004, model: 'claude-work-record-model' };
    await state('alpha', 'working');
    await asks('w-0');
    await asks('w-0', { gone: true });
    await state('alpha', 'idle', { usage: USAGE });
    await W.poll();
    const dbText = () => Buffer.concat(['', '-wal'].filter((e) => existsSync(DB2 + e)).map((e) => readFileSync(DB2 + e)));
    eq([spans(), kept(), W.ops(), dbText().includes(USAGE.model)], [[], [], [], false], 'a desk that worked, waited on a person and stopped, its turn\'s figures reported: no work_spans row, no addon_store row, no `addon` work for its host, and the figures in no byte of the database');
    // An add-on that reads nothing changes none of that.
    const addTo = async (over, add = {}, again) => { const f = await sendZip(over, { again }); return post('/api/addons/add', { host_id: 'bench', file: f.body.file, ...(again ? { again: true } : {}), ...add }); };
    W.run();
    const VIEWONLY = { sites: undefined, user_config: undefined, server: undefined, icon: undefined };
    const plain = await addTo({ ...VIEWONLY, id: 'plain', name: 'Plain', view: { entry_point: 'view.html', scope: 'board' } });
    eq([plain.status, plain.body.can], [200, ['save']], 'an add-on with a view and none of the three is added, and can save a file and nothing else');
    await state('alpha', 'working'); await state('alpha', 'idle', { usage: USAGE });
    eq([spans(), dbText().includes(USAGE.model)], [[], false], 'and with only that one added, a turn still writes nothing');
    eq([code(await get(`/api/addons/read?id=plain&what=work&from=${new Date(Date.now() - 3600_000).toISOString()}&to=${new Date().toISOString()}`)), code(await post('/api/addons/store', { id: 'plain', op: 'keys' })), code(await post('/api/addons/store', { id: 'plain', op: 'set', key: 'a', value: 1 })), kept()], [[403, 'not_granted'], [403, 'not_granted'], [403, 'not_granted'], []], 'it is refused the record and the store, not_granted, and nothing is kept for it');

    console.log('\nthe work record: a reader added, and a desk\'s spans');
    const CLOCK = { ...VIEWONLY, ...NEW, id: 'clock', name: 'Clock', reads: ['work'], storage: true, view: { entry_point: 'view.html', scope: 'floor' } };
    const clock = await addTo(CLOCK, { floors: ['alpha'] });
    eq([clock.status, clock.body.can, clock.body.says], [200, ['read.work', 'store', 'save'], [{ kind: 'window' }, { kind: 'reads' }]], 'an add-on that reads the record and keeps values is added: its row says what it can do, and what it says it does has the line for reading');
    eq([(await get('/api/addons/view?id=clock')).body.init.can, canOf(validateManifest(MAN({ ...NEW, events: ['work.started'] })).manifest), canOf(validateManifest(MAN({ ...NEW, ...REMOTE, view: { entry_point: 'view.html', scope: 'board' }, user_config: undefined })).manifest), canOf(validateManifest(MAN({ view: undefined })).manifest)], [['read.work', 'store', 'save'], ['save', 'events'], ['save'], []], 'a view\'s init says the same; events is for one with a connector that asks for them, save for any with a view, and one with neither a view nor events can do none');
    const read = (q = {}) => get(`/api/addons/read?${new URLSearchParams({ id: 'clock', what: 'work', from: new Date(Date.now() - 3600_000).toISOString(), to: new Date(Date.now() + 60_000).toISOString(), ...q })}`);
    eq([(await read()).body, spans()], [{ rows: [], next: null }, []], 'added, the record is empty: nothing from before it is there');
    const t0 = Date.now();
    await state('alpha', 'working');
    await state('beta', 'working');
    eq(spans().map(brief), [['alpha', 'dev', 'working', null, 'open', 0], ['beta', 'dev', 'working', null, 'open', 0]], 'a desk that starts working opens a span, on every floor and not only the add-on\'s');
    const first = await read();
    const r0 = first.body.rows?.[0] ?? {};
    eq([first.status, first.cache, first.body.rows?.length, first.body.next, Object.keys(r0), [r0.floor, r0.floor_name, r0.agent, r0.agent_name, r0.computer, r0.kind, r0.ask, r0.end, r0.cut]], [200, 'no-store', 1, null, ['id', 'floor', 'floor_name', 'agent', 'agent_name', 'computer', 'session', 'kind', 'ask', 'start', 'end', 'cut'], ['alpha', 'alpha', 'dev', 'dev', 'Bench Mac', 'working', null, null, false]], 'a read answers the add-on\'s own floor alone, no-store: the span, open, with its floor, agent and computer by id and by name, and no figures while it has none');
    // The time, whatever zone the board is in (run under TZ=Europe/Berlin and TZ=UTC too).
    assert(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(r0.start ?? '') && Math.abs(Date.parse(r0.start) - t0) < 30_000, 'its start is the time it started, in UTC, to the millisecond', `start ${r0.start}, sent at ${new Date(t0).toISOString()}, TZ ${process.env.TZ ?? '(none)'}`);
    await asks('w-1');
    eq(spans("channel = 'alpha'").map(brief), [['alpha', 'dev', 'working', null, 'closed', 0], ['alpha', 'dev', 'waiting', 'permission', 'open', 0]], 'a prompt closes the working span and opens a waiting one, asking "permission"');
    await asks('w-1', { gone: true });
    eq(spans("channel = 'alpha'").map(brief).slice(1), [['alpha', 'dev', 'waiting', 'permission', 'closed', 0], ['alpha', 'dev', 'working', null, 'open', 0]], 'the prompt over, it is working again: one desk has one open span, and they do not overlap');
    await state('alpha', 'idle', { usage: USAGE });
    const turn = spans("channel = 'alpha'");
    eq([turn.map(brief).at(-1), turn.map((r) => [r.tokens_in, r.tokens_out, r.cost_usd, r.model]), turn.every((r, i) => i === 0 || r.started_at >= turn[i - 1].ended_at)], [['alpha', 'dev', 'working', null, 'closed', 0], [[null, null, null, null], [null, null, null, null], [53096, 153, 0.0032626900000000004, 'claude-work-record-model']], true], 'the turn ending closes it, and the turn\'s figures are on that last working span alone');
    const figures = (await read()).body.rows.map((r) => [r.kind, r.tokens_in ?? null, r.tokens_out ?? null, r.cost_usd ?? null, r.model ?? null, 'tokens_in' in r]);
    eq(figures, [['working', null, null, null, null, false], ['waiting', null, null, null, null, false], ['working', 53096, 153, 0.0032626900000000004, 'claude-work-record-model', true]], 'and a read carries them on that row, and no such field on a row that has none');
    assert(Date.parse((await read()).body.rows[0].end) >= Date.parse((await read()).body.rows[0].start), 'a closed span\'s end is a time, at or after its start');
    // One vocabulary with a connector's events: permission, question, error.
    await state('alpha', 'working');
    await asks('w-q', { kind: 'question', tool: 'AskUserQuestion', summary: 'a question for you', tool_input: { questions: [{ question: 'Which one?', header: 'Pick', multiSelect: false, options: [{ label: 'A', description: 'the first' }, { label: 'B', description: 'the second' }] }] } });
    eq([brief(spans("channel = 'alpha'").at(-1)), (await read()).body.rows.at(-1).ask], [['alpha', 'dev', 'waiting', 'question', 'open', 0], 'question'], 'a question is a waiting span that asks "question", in the record and on a read');
    await asks('w-p2');
    await asks('w-q', { gone: true });
    const qp = spans("channel = 'alpha'").slice(-2);
    eq([qp.map(brief), qp[1].started_at === qp[0].ended_at, (await read()).body.rows.at(-1).ask], [[['alpha', 'dev', 'waiting', 'question', 'closed', 0], ['alpha', 'dev', 'waiting', 'permission', 'open', 0]], true, 'permission'], 'answered, the permission that waited behind it is the next span from the same instant, asking "permission" on a read too');
    await asks('w-p2', { gone: true });
    await state('alpha', 'idle');
    // A real Claude Code's own hook says "working" about 55 ms into a prompt (PreToolUse for the tool that asks), and the
    // floor keeps that state as it always has. The wait is still the person's.
    {
      W.desks[0].window = 'proc:4242';
      await W.register(TURNS);
      const hook = (extra = {}) => fetch(`${B}/api/ingest`, { method: 'POST', headers: HOSTKEY, body: JSON.stringify({ channel: 'alpha', agent: 'dev', session_id: 's-w1', hook_event_name: 'PreToolUse', cwd: '/w/alpha', ...extra }) }).then((r) => r.status);
      const desk = async () => (await get('/api/floor')).body.channels.find((c) => c.channel === 'alpha').desks.find((x) => x.agent === 'dev');
      const ms = (r) => Date.parse(`${r.ended_at.replace(' ', 'T')}Z`) - Date.parse(`${r.started_at.replace(' ', 'T')}Z`);
      const tail = (n) => spans("channel = 'alpha'").slice(-n);
      await state('alpha', 'working');
      await asks('w-h1');
      await sleep(50);
      const sent = await hook({ tool_name: 'Bash', tool_input: { command: 'ls' } });
      const held = await desk();
      eq([sent, held.hosted.state, held.permission?.request_id, brief(tail(1)[0])], [200, 'working', 'w-h1', ['alpha', 'dev', 'waiting', 'permission', 'open', 0]], 'the hook of the tool that asks sets the desk working on the floor, as before, with the prompt still standing; the waiting span stays open');
      await sleep(400);
      const allow = await post('/api/floor/permission', { channel: 'alpha', agent: 'dev', request_id: 'w-h1', decision: 'allow' });
      const went = await desk();
      const [w1, k1] = tail(2);
      eq([allow.status, brief(w1), ms(w1) >= 430, brief(k1), k1.started_at === w1.ended_at], [200, ['alpha', 'dev', 'waiting', 'permission', 'closed', 0], true, ['alpha', 'dev', 'working', null, 'open', 0], true], 'answered, it is one waiting span of the whole wait, and the work after it starts where it ends');
      eq([went.working, went.stop?.ok, went.hosted.state], [true, true, 'working'], 'and after the Allow the desk reads working and can be stopped: the floor is as it was');
      await asks('w-h1', { gone: true });
      // Two prompts in a row, each with its hook, and a question's.
      await asks('w-h2');
      await sleep(50); await hook({ tool_name: 'Bash', tool_input: { command: 'pwd' } });
      await sleep(150);
      await asks('w-h2', { gone: true });
      await asks('w-hq', { kind: 'question', tool: 'AskUserQuestion', summary: 'a question for you', tool_input: { questions: [{ question: 'Which one?', header: 'Pick', multiSelect: false, options: [{ label: 'A', description: 'the first' }, { label: 'B', description: 'the second' }] }] } });
      await sleep(50); await hook({ tool_name: 'AskUserQuestion', tool_input: {} });
      await sleep(150);
      await asks('w-hq', { gone: true });
      const run = tail(5);
      eq([run.map((r) => [r.kind, r.ask]), ms(run[1]) >= 180, ms(run[3]) >= 180, run.every((r, i) => i === 0 || r.started_at === run[i - 1].ended_at)], [[['working', null], ['waiting', 'permission'], ['working', null], ['waiting', 'question'], ['working', null]], true, true, true], 'a second prompt and then a question, each with its hook: each is one waiting span of its whole wait, with work between and after');
      await state('alpha', 'idle');
      delete W.desks[0].window;
      await W.register(TURNS);
    }
    // Anything else the board files is kept as filed (the store itself, on a file of its own: no route files another today).
    {
      const udb = openDb(DB3);
      const us = makeStore(udb);
      us.registerHost('unit', 'Unit');
      udb.prepare("INSERT INTO addons (id, host_id, manifest) VALUES ('r', 'unit', ?)").run(JSON.stringify({ id: 'r', reads: ['work'] }));
      us.workRefresh();
      us.hostDesk('alpha', 'dev', 'unit', '/w/alpha');
      us.upsertSession({ session_id: 'u-1', channel: 'alpha', agent: 'dev', cwd: '/w/alpha', runner: 'host', pid: null });
      us.setHostedState('alpha', 'dev', 'awaiting');
      const filed = (kind) => { us.setAwaiting('u-1', kind, 'said'); return udb.prepare('SELECT ask FROM work_spans ORDER BY id DESC LIMIT 1').get()?.ask; };
      eq([filed('elicitation_dialog'), filed('error'), filed('permission_prompt'), filed('permission_request'), udb.prepare('SELECT COUNT(*) AS n FROM work_spans').get().n], ['elicitation_dialog', 'error', 'permission', 'permission', 4], 'a kind the board files that is none of the three is kept as filed; an error is "error"; a prompt under either of its names is "permission", and one span (four with the working one before them)');
      us.workAsk(() => 'question');
      us.clearAwaiting('u-1');
      eq(filed('permission_request'), 'question', 'and a prompt the floor says is a question is "question"');
      udb.close();
    }
    // Another thing asked with nothing between is another wait.
    await state('alpha', 'working');
    await asks('w-1b');
    await sleep(5);   // the first wait is asserted longer than nothing, and a send can come back inside a millisecond
    await W.send([{ type: 'error', channel: 'alpha', agent: 'dev', code: 'some_fault', message: 'it broke while it asked' }]);
    const two = spans("channel = 'alpha'").slice(-2);
    eq([two.map(brief), two[1].started_at === two[0].ended_at, two[0].ended_at > two[0].started_at], [[['alpha', 'dev', 'waiting', 'permission', 'closed', 0], ['alpha', 'dev', 'waiting', 'error', 'open', 0]], true, true], 'a prompt and then an error with nothing between are two waiting spans, each with what was asked, the second starting at the instant the first ends, and neither cut');
    await asks('w-1b', { gone: true });
    await state('alpha', 'idle');
    // What is not a figure is not kept.
    await state('alpha', 'working');
    await state('alpha', 'idle', { usage: { tokens_in: -5, tokens_out: '153', cost_usd: 'free', model: 7 } });
    await state('alpha', 'working');
    await state('alpha', 'idle', { usage: { tokens_in: 12.5, tokens_out: 9, cost_usd: -1, model: `m${x(300)}` } });
    await state('alpha', 'working');
    await state('alpha', 'idle', { usage: 'lots' });
    eq(spans("channel = 'alpha'").slice(-3).map((r) => [r.tokens_in, r.tokens_out, r.cost_usd, r.model?.length ?? null]), [[null, null, null, null], [null, 9, null, 200], [null, null, null, null]], 'figures that are not whole numbers, an amount or a name are kept as nothing, each by itself, and a name is cut at 200');
    // Offline, said by the host.
    await state('alpha', 'working');
    await W.stop();
    await fetch(`${B}/api/host/unregister`, { method: 'POST', headers: HOSTKEY, body: JSON.stringify({ host_id: 'bench' }) });
    eq(spans().filter((r) => r.ended_at === null), [], 'a host that says it is going closes its desks\' spans, both floors\'');
    eq(spans().slice(-1).map(brief), [['alpha', 'dev', 'working', null, 'closed', 0]], 'and that is no cut: the host said when');

    console.log('\nthe work record: a computer that goes without a word, and a board that restarts');
    await W.register(TURNS);
    await state('alpha', 'working');
    const openId = spans().at(-1).id;
    // Not heard for ten minutes: what a computer that lost its power looks like to the board.
    { const d = new Database(DB2); d.prepare("UPDATE hosts SET last_seen = datetime('now', '-10 minutes') WHERE host_id = 'bench'").run(); d.close(); }
    const gone = await waitFor(() => { const r = spans(`id = ${openId}`)[0]; return r.ended_at ? r : null; }, 4000);
    eq([gone?.cut, gone?.ended_at === gone?.started_at], [1, true], 'a computer not heard from closes its desk\'s span as cut, at the last time it was heard and never before the span began');
    await W.register(TURNS);
    const atReg = spans().at(-1).id;
    const again = (s) => W.send([{ type: 'turn_state', channel: 'alpha', agent: 'dev', state: s }]);
    await again('working');
    eq(spans().at(-1) && [atReg === openId, spans().at(-1).id > openId, ...brief(spans().at(-1))], [true, true, 'alpha', 'dev', 'working', null, 'open', 0], 'back, the registration alone opens nothing; its turn said again, still working, opens a new span');
    W.run();
    await sleep(1200);
    const before = spans().at(-1);
    await W.stop();
    await down(srv);
    srv = start(WENV);
    assert(await up(), '(the board restarted)');
    const cut = spans(`id = ${before.id}`)[0];
    eq([cut.cut, cut.ended_at !== null, cut.ended_at >= cut.started_at, spans().filter((r) => r.ended_at === null)], [1, true, true, []], 'a board that restarts closes the span it left open as cut, at the last time it heard that computer');
    const viaApi = (await read()).body.rows.find((r) => r.id === before.id);
    eq([viaApi?.cut, Date.parse(viaApi?.end) >= Date.parse(viaApi?.start), Math.abs(Date.parse(viaApi?.end) - Date.now()) < 60_000], [true, true, true], 'and a read says so, its end a time of this hour whatever zone the board is in');
    await W.register(TURNS);
    await again('working');
    eq(spans().slice(-1).map(brief), [['alpha', 'dev', 'working', null, 'open', 0]], 'its host registering and saying the desk still working opens a new one');
    W.run();
    await state('alpha', 'idle');
    // A crash: the board and the computer's program both ended mid-turn. The
    // board still has "working"; the computer that starts again says idle.
    await state('alpha', 'working');
    const crashed = spans().at(-1).id;
    await W.stop(); await down(srv); srv = start(WENV);
    assert(await up(), '(the board started again after a crash)');
    await W.register(TURNS);
    await again('idle');
    const after = spans().at(-1);
    eq([after.id, after.cut, spans().filter((r) => r.ended_at === null).length, sql("SELECT state FROM hosted_desks WHERE channel = 'alpha' AND agent = 'dev'")[0].state], [crashed, 1, 0, 'idle'], 'a start after a crash: the span it left is closed as cut, and the desk its computer says is idle gets no span, however short');
    W.run();

    // Jira OR-140: a board that sleeps with its computer wakes with it, and the computer's first word can come before
    // the 30 s look. That look is put off here, so what is read is what the word alone does. The gap is made by hand:
    // the computer last heard ten minutes ago, and what is open begun twenty minutes ago.
    console.log('\nthe work record: a computer heard again after a sleep (OR-140)');
    {
      const LATE = { ...WENV, ORCH_WORK_SWEEP_MS: '600000' };
      const ALPHA = "channel = 'alpha'";
      const DEV = (kind, ask, open, cut) => ['alpha', 'dev', kind, ask, open, cut];
      const asleep = (by = 600) => { const d = new Database(DB2); d.prepare("UPDATE hosts SET last_seen = datetime('now', ?) WHERE host_id = 'bench'").run(`-${by} seconds`); d.prepare("UPDATE work_spans SET started_at = strftime('%Y-%m-%d %H:%M:%f', 'now', ?) WHERE ended_at IS NULL").run(`-${by * 2} seconds`); const seen = d.prepare("SELECT last_seen FROM hosts WHERE host_id = 'bench'").get().last_seen; d.close(); return { seen, id: spans(ALPHA).at(-1).id }; };
      const since = (r) => Date.now() - Date.parse(`${r.started_at.replace(' ', 'T')}Z`);
      /** The span that was open and all that came after it, and whether the first ended when the computer was last heard. */
      const after = ({ seen, id }) => { const r = spans(`${ALPHA} AND id >= ${id}`); return [r.map(brief), r[0].ended_at === seen, r.slice(1).every((x) => since(x) < 30_000)]; };
      const hook = () => fetch(`${B}/api/ingest`, { method: 'POST', headers: HOSTKEY, body: JSON.stringify({ channel: 'alpha', agent: 'dev', session_id: 's-w1', hook_event_name: 'PreToolUse', cwd: '/w/alpha', tool_name: 'Bash', tool_input: { command: 'ls' } }) }).then((r) => r.status);
      await W.stop(); await down(srv); srv = start(LATE);
      assert(await up(), '(a board whose own look is ten minutes away)');
      await W.register(TURNS);

      await state('alpha', 'working');
      let gap = asleep();
      await W.poll();
      eq(after(gap), [[DEV('working', null, 'closed', 1), DEV('working', null, 'open', 0)], true, true], 'at work across the gap: its first word ends the span as cut, when it was last heard, and begins one from now');
      await W.poll();
      await state('alpha', 'idle', { usage: USAGE });
      eq([after(gap)[0], spans(`${ALPHA} AND id >= ${gap.id}`).map((r) => r.tokens_in)], [[DEV('working', null, 'closed', 1), DEV('working', null, 'closed', 0)], [null, USAGE.tokens_in]], 'the turn over, its figures are on the last span, once, and none on the one that was cut');

      await state('alpha', 'working');
      gap = asleep();
      await state('alpha', 'idle', { usage: USAGE });
      eq([after(gap), spans(`${ALPHA} AND id >= ${gap.id}`).map((r) => r.tokens_in)], [[[DEV('working', null, 'closed', 1), DEV('working', null, 'closed', 0)], true, true], [null, USAGE.tokens_in]], 'and so when that first word is that the turn is over');

      await state('alpha', 'working');
      await asks('w-z');
      gap = asleep();
      await W.poll();
      eq(after(gap), [[DEV('waiting', 'permission', 'closed', 1), DEV('waiting', 'permission', 'open', 0)], true, true], 'waiting across the gap: cut the same way, and waiting still, for the same thing');
      gap = asleep();
      await W.register(TURNS);
      eq(after(gap), [[DEV('waiting', 'permission', 'closed', 1)], true, true], 'heard again by a registration: cut, and nothing is opened by that');
      await again('working');
      eq(after(gap)[0], [DEV('waiting', 'permission', 'closed', 1), DEV('waiting', 'permission', 'open', 0)], 'until its turn is said again, which with the prompt still up is a wait');
      await again('working');
      eq(after(gap)[0].length, 2, 'said once more, nothing changes');
      await asks('w-z', { gone: true });
      eq(spans(ALPHA).slice(-1).map(brief), [DEV('working', null, 'open', 0)], '(answered, it is at work)');

      gap = asleep();
      eq([await hook(), after(gap)], [200, [[DEV('working', null, 'closed', 1)], true, true]], 'a word from the conversation itself before the computer\'s: the span ends when the computer was last heard, not now, and none is begun');
      await W.poll();
      eq(after(gap)[0], [DEV('working', null, 'closed', 1), DEV('working', null, 'open', 0)], 'and the computer\'s word begins it');

      gap = asleep(80);
      await W.poll();
      eq(after(gap)[0], [DEV('working', null, 'open', 0)], 'a gap of 80 s cuts nothing');

      await down(srv); srv = start(LATE);
      assert(await up(), '(the board started again)');
      const shut = spans(ALPHA).at(-1).id;
      asleep();
      await W.poll();
      eq(spans(ALPHA).at(-1).id, shut, 'a board that was itself away opens nothing at the computer\'s first word: its rows are from before');
      await W.register(TURNS);
      await again('working');
      eq([spans(ALPHA).at(-1).id > shut, ...spans(ALPHA).slice(-1).map(brief)], [true, DEV('working', null, 'open', 0)], 'and the turn, said again, opens it');
      await state('alpha', 'idle');
      await down(srv); srv = start(WENV);
      assert(await up(), '(the suite\'s own board again)');
      await W.register(TURNS);
      W.run();
    }

    // An outside review of the released record, 2026-12-27: each of these was a wrong hour on somebody's invoice.
    console.log('\nthe work record: what a fresh reader found wrong in it (0.20.5)');
    {
      const ALPHA = "channel = 'alpha' AND agent = 'dev'";
      const last = () => spans(ALPHA).at(-1).id;
      const since = (id) => spans(`${ALPHA} AND id > ${id}`);
      const kinds = (id) => since(id).map((r) => [r.kind, r.ask, r.ended_at === null ? 'open' : 'closed', r.tokens_in]);
      const edit = (text) => { const d = new Database(DB2); d.prepare(text).run(); d.close(); };
      const hook = (event, extra = {}) => fetch(`${B}/api/ingest`, { method: 'POST', headers: HOSTKEY, body: JSON.stringify({ channel: 'alpha', agent: 'dev', session_id: 's-w1', hook_event_name: event, cwd: '/w/alpha', ...extra }) }).then((r) => r.status);
      const holder = (more) => W.send([{ type: 'holder', channel: 'alpha', agent: 'dev', holders: 1, ...more }]);
      const standing = async () => (await get('/api/floor')).body.channels.find((c) => c.channel === 'alpha').desks.find((x) => x.agent === 'dev').permission?.request_id ?? null;
      const FIG = (n) => ({ ...USAGE, tokens_in: n });
      let at = last();

      // Held by an editor's tab or a terminal: the person's own.
      await state('alpha', 'working');
      await holder({ holder: 'editor', pid: 4711 });
      eq(kinds(at), [['working', null, 'closed', null]], 'an editor takes the conversation: the span ends with that word alone');
      await hook('UserPromptSubmit'); await hook('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' } });
      await W.register({ ...TURNS, desks: [{ ...W.desks[0], outside_pid: 4711 }, W.desks[1]] });
      eq(kinds(at), [['working', null, 'closed', null]], 'and what its tab does is not recorded, whatever its hooks say');
      await holder({ holder: 'floor', window: 'proc:4243', window_open: 'proc:4243' });
      await state('alpha', 'idle');
      at = last();
      await holder({ holder: 'floor', window: 'proc:4243', window_open: 'proc:4243' });
      await state('alpha', 'working');
      await W.register({ ...TURNS, desks: [{ ...W.desks[0], outside_pid: 4711 }, W.desks[1]] });
      eq(kinds(at), [['working', null, 'closed', null]], 'and so when a registration is what says it is held');
      await W.register(TURNS); await state('alpha', 'idle');

      // That tab, gone without a word (its window closed, or killed): the desk still reads as its last hook left it.
      at = last();
      await holder({ holder: 'editor', pid: 4712 });
      await hook('UserPromptSubmit'); await hook('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' } });
      await holder({ holder: null, holders: 0 });
      const left = kinds(at);
      await again('idle');
      eq([left, kinds(at)], [[], []], 'a tab that goes away in the middle of its turn begins no work: nobody runs the conversation then');
      await holder({ holder: 'editor', pid: 4713 });
      await hook('UserPromptSubmit'); await hook('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'ls' } });
      const asked = await standing();
      await holder({ holder: null, holders: 0 });
      await again('idle'); await again('idle');
      eq([!!asked, await standing(), kinds(at)], [true, null, []], 'and one that goes away with its prompt up takes the prompt with it: nothing waits on it for good');
      await holder({ holder: 'editor', pid: 4717 });
      await hook('UserPromptSubmit'); await hook('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'ls' } });
      const asked2 = await standing();
      // A new run of the host registers before it has looked who holds the desk, and says so in the event after.
      await W.register({ ...TURNS, boot: 'bench-run-3' });
      await again('idle');
      eq([!!asked2, (await standing()) === asked2, kinds(at)], [true, true, []], 'a computer\'s program that has just started has not looked yet: the prompt stands, and is no wait of the floor\'s');
      await holder({ holder: null, holders: 0 });
      eq([await standing(), kinds(at)], [null, []], 'and when it has, and that tab went meanwhile, the prompt goes');
      // Another conversation than the desk's: a second tab, or a /resume typed inside one (every order, on a real host: test/host.mjs).
      await W.send([{ type: 'session', channel: 'alpha', agent: 'dev', session_id: 's-w1' }]);
      await holder({ holder: 'editor', pid: 4718 });
      await hook('UserPromptSubmit', { session_id: 's-tab2' }); await hook('PermissionRequest', { session_id: 's-tab2', tool_name: 'Bash', tool_input: { command: 'ls' } });
      const asked3 = await standing();
      await holder({ holder: null, holders: 0 });
      eq([asked3?.split(':')[0], await standing(), kinds(at)], ['s-tab2', null, []], 'and so one asked under another conversation\'s id than the desk\'s: no wait is left open by it');
      await holder({ holder: 'floor', window: 'proc:4243', window_open: 'proc:4243' }); await state('alpha', 'working'); await asks('w-own');
      const wait = kinds(at);
      await hook('SessionEnd', { session_id: 's-tab2' });
      eq([await standing(), kinds(at)], ['w-own', wait], 'a second conversation that ends in the folder leaves the floor\'s ask on the desk, and its wait open');
      eq(wait.at(-1), ['waiting', 'permission', 'open', null], '(the fixture: it was being waited for)');
      await asks('w-own', { gone: true }); await state('alpha', 'working');
      const work = kinds(at);
      await hook('SessionEnd', { session_id: 's-tab3' });
      eq([work.at(-1)[2], kinds(at)], ['open', work], 'and its work going on');
      await state('alpha', 'idle'); await holder({ holder: null, holders: 0 });
      at = last();
      await holder({ holder: 'editor', pid: 4714 });
      await hook('UserPromptSubmit'); await hook('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'ls' } });
      await holder({ holder: 'editor', pid: 4715, holders: 2 });
      eq(!!(await standing()), true, 'while a tab still holds it, its prompt stands');
      await holder({ holder: null, holders: 0 }); await again('idle');
      // The floor's own, taken up while a turn is said to run, is recorded from there.
      await holder({ holder: 'editor', pid: 4716 }); await state('alpha', 'working');
      await holder({ holder: 'floor', window: 'proc:4243', window_open: 'proc:4243' });
      eq(kinds(at), [['working', null, 'open', null]], 'a conversation the floor holds again, at work, is recorded from then');
      await W.register(TURNS); await state('alpha', 'idle');

      // Its folder taken off the floor with a prompt up: the host no longer names the desk.
      at = last();
      await state('alpha', 'working'); await asks('w-g1');
      await W.register({ ...TURNS, desks: [W.desks[1]] });
      eq(kinds(at), [['working', null, 'closed', null], ['waiting', 'permission', 'closed', null]], 'a desk its computer no longer has, with a prompt up when it went, is waited on no more');
      await W.register(TURNS); await state('alpha', 'idle');

      // The host killed outright with a prompt up: its next run says only that nothing runs there.
      at = last();
      await holder({ holder: 'floor', window: 'proc:4244', window_open: 'proc:4244' });
      await state('alpha', 'working');
      await asks('w-k1');
      const stood = await standing();
      await W.register({ ...TURNS, boot: 'bench-run-2' });
      await again('idle');
      eq([stood, await standing(), kinds(at)], ['w-k1', null, [['working', null, 'closed', null], ['waiting', 'permission', 'closed', null]]], 'a computer\'s program killed with a prompt up, and started again: the prompt nobody can answer goes, and the wait ends with it');
      await state('alpha', 'working'); await state('alpha', 'idle', { usage: FIG(11) });
      eq(kinds(at).slice(2), [['working', null, 'closed', 11]], 'and the next turn is work, with its figures');

      // A prompt's mark left in the rows with no prompt standing (a board that was killed): the next turn is work.
      at = last();
      await state('alpha', 'working'); await asks('w-k2');
      await W.stop(); await down(srv); srv = start(WENV); assert(await up(), '(the board started again with a prompt\'s mark in its rows)');
      await W.register(TURNS); await again('idle');
      const from = last();
      await state('alpha', 'working');
      const during = kinds(from);
      await state('alpha', 'idle', { usage: FIG(12) });
      eq([during, kinds(from)], [[['working', null, 'open', null]], [['working', null, 'closed', 12]]], 'a mark whose prompt no longer stands counts no turn as waiting, and the turn keeps its figures');
      W.run();

      // A second Claude Code in the folder: its row is the newer one, and has no prompt.
      at = last();
      await state('alpha', 'working'); await asks('w-k3');
      await sleep(1100);   // (its row is the newer by a whole second, which is what a row's time is kept to)
      await hook('SessionStart', { session_id: 's-second', source: 'startup' });
      await hook('PreToolUse', { session_id: 's-second', tool_name: 'Bash', tool_input: { command: 'ls' } });
      eq(kinds(at), [['working', null, 'closed', null], ['waiting', 'permission', 'open', null]], 'a second Claude Code at work in the same folder does not turn the wait into work');
      await asks('w-k3', { gone: true }); await state('alpha', 'idle');
      edit("UPDATE hosted_desks SET sdk_session_id = 's-w1' WHERE channel = 'alpha' AND agent = 'dev'");
      await sleep(1100);
      await hook('PreToolUse', { session_id: 's-second', tool_name: 'Bash', tool_input: { command: 'ls' } });
      await state('alpha', 'working');
      eq(since(at).at(-1).session_id, 's-w1', 'and the desk\'s next turn is on the desk\'s own conversation, though the other\'s row is the newer');
      await state('alpha', 'idle');
      edit("UPDATE hosted_desks SET sdk_session_id = NULL WHERE channel = 'alpha' AND agent = 'dev'");
      await hook('SessionEnd', { session_id: 's-second' });

      // Figures: every way a turn's end can come with no working span open.
      const fault = () => W.send([{ type: 'error', channel: 'alpha', agent: 'dev', code: 'some_fault', message: 'it broke' }]);
      at = last();
      await state('alpha', 'working'); await fault();
      eq(kinds(at), [['working', null, 'closed', null], ['waiting', 'error', 'open', null]], 'an error that stands is a wait, though the desk reads idle through it');
      await state('alpha', 'idle', { usage: FIG(21) });
      await again('idle');
      eq(kinds(at), [['working', null, 'closed', 21], ['waiting', 'error', 'open', null]], 'the turn\'s end, said after its error: its figures are on its work, and the wait goes on');
      await W.stop(); await down(srv); srv = start(WENV); assert(await up(), '(the board restarted with the error standing)');
      await W.register(TURNS); await again('idle'); W.run();
      eq(kinds(at).slice(1), [['waiting', 'error', 'closed', null], ['waiting', 'error', 'open', null]], 'and goes on after a restart');
      await state('alpha', 'working');
      eq(kinds(at).slice(2), [['waiting', 'error', 'closed', null], ['working', null, 'open', null]], 'until the next turn starts');
      await state('alpha', 'idle', { usage: FIG(22) });

      at = last();
      await state('alpha', 'working'); await asks('w-sub', { via: 'a subagent' });
      await state('alpha', 'idle', { usage: FIG(23) });
      eq(kinds(at), [['working', null, 'closed', 23], ['waiting', 'permission', 'open', null]], 'a turn that ends while a subagent\'s prompt stands keeps its figures');
      await asks('w-sub', { gone: true }); await state('alpha', 'idle');

      at = last();
      await state('alpha', 'working');
      await W.stop(); await down(srv); srv = start(WENV); assert(await up(), '(the board away as the turn ended)');
      await state('alpha', 'idle', { usage: FIG(24) }); await W.register(TURNS); await again('idle'); W.run();
      eq(kinds(at), [['working', null, 'closed', 24]], 'a turn that ended while the board was away keeps its figures');

      at = last();
      const turn = [{ type: 'state', channel: 'alpha', agent: 'dev', state: 'working' }, { type: 'state', channel: 'alpha', agent: 'dev', state: 'idle', usage: { ...FIG(25), turn: 'turn-one' } }];
      await W.send(turn); await W.send(turn);
      eq(since(at).map((r) => r.tokens_in).filter((n) => n !== null), [25], 'a turn told twice, its first answer lost, is counted once');
      await state('alpha', 'working'); await state('alpha', 'idle', { usage: { ...FIG(26), turn: 'turn-two' } });
      eq(since(at).at(-1).tokens_in, 26, 'and the next turn is its own');
      await state('alpha', 'idle', { usage: FIG(27) });
      eq(since(at).at(-1).tokens_in, 26, 'figures from a computer that names no turn, said a second time, do not go over the first');

      // Moved to another computer in the middle of a turn.
      at = last();
      const W2 = makeHost('bench-two', { name: 'Second Mac' });
      hosts.push(W2);
      await state('alpha', 'working');
      W2.desks = [W.desks[0]];
      await W2.register(TURNS);
      eq(since(at).map((r) => [r.host_id, r.ended_at === null]), [['bench', false]], 'a desk another computer says is its own: the work on the first one ends with that');
      await W2.send([{ type: 'state', channel: 'alpha', agent: 'dev', state: 'idle', usage: FIG(28) }]);
      eq(since(at).map((r) => [r.host_id, r.tokens_in]), [['bench', null]], 'and the second one\'s figures are not put on the first one\'s work');
      await W2.send([{ type: 'turn_state', channel: 'alpha', agent: 'dev', state: 'working' }]);
      eq(since(at).map((r) => [r.host_id, r.kind, r.ended_at === null]), [['bench', 'working', false], ['bench-two', 'working', true]], 'a desk another computer runs now: its work there is a span of its own, under that computer\'s name');
      await W2.send([{ type: 'state', channel: 'alpha', agent: 'dev', state: 'idle' }]);
      await W.register(TURNS);

      // The board's clock set back an hour in the middle of a turn.
      at = last();
      await state('alpha', 'working');
      edit("UPDATE work_spans SET started_at = strftime('%Y-%m-%d %H:%M:%f', 'now', '+1 hour') WHERE ended_at IS NULL AND channel = 'alpha'");
      await state('alpha', 'idle');
      eq(since(at).map((r) => r.ended_at === r.started_at), [true], 'a clock set back ends no span before it began');
      edit(`DELETE FROM work_spans WHERE id > ${at} AND channel = 'alpha'`);

      // What 0.20.3 wrote in such a case, found by the board that starts on it.
      edit("INSERT INTO work_spans (channel, agent, host_id, kind, started_at, ended_at) VALUES ('alpha', 'dev', 'bench', 'working', '2026-12-20 10:00:00.000', '2026-12-20 09:00:00.000')");
      await W.stop(); await down(srv); srv = start(WENV); assert(await up(), '(the board started on a record 0.20.3 kept)'); await W.register(TURNS); await again('idle'); W.run();
      eq(since(at).map((r) => [r.started_at, r.ended_at]), [['2026-12-20 10:00:00.000', '2026-12-20 10:00:00.000']], 'a span an earlier version ended before it began is no time at all, and no less');
      edit(`DELETE FROM work_spans WHERE id > ${at} AND channel = 'alpha'`);

      // A floor whose last desk has moved off it.
      edit("INSERT INTO work_spans (channel, agent, host_id, kind, started_at, ended_at) VALUES ('left-floor', 'dev', 'bench', 'working', datetime('now', '-2 hours'), datetime('now', '-1 hour'))");
      const all = await addTo({ ...VIEWONLY, ...NEW, id: 'wide', name: 'Wide', reads: ['work'], view: { entry_point: 'view.html', scope: 'board' } });
      const seen = (await get(`/api/addons/read?${new URLSearchParams({ id: 'wide', what: 'work', from: new Date(Date.now() - 3 * 3600_000).toISOString(), to: new Date().toISOString() })}`)).body.rows ?? [];
      eq([all.status, seen.filter((r) => r.floor === 'left-floor').length], [200, 1], 'the hours of a floor the board no longer lists, its last desk gone from it, are still given to a view of the whole board');
      await post('/api/addons/remove', { id: 'wide' });
      edit("DELETE FROM work_spans WHERE channel = 'left-floor'");
    }

    console.log('\nthe work record: what a read is given, and who is given it');
    {
      const now = new Date().toISOString();
      eq([(await read({ floor: 'alpha' })).body.rows.length > 0, (await read()).body.rows.every((r) => r.floor === 'alpha'), spans("channel = 'beta'").length > 0, code(await read({ floor: 'beta' })), code(await read({ floor: 'nowhere' }))], [true, true, true, [409, 'off'], [409, 'off']], 'only its own floor\'s rows, named or not; a floor it is not on is refused, off, though that floor is recorded');
      // A view for the whole board, with no tools, is never asked for floors: it reads every floor.
      const wide = await addTo({ ...VIEWONLY, ...NEW, id: 'wide', name: 'Wide', reads: ['work'], view: { entry_point: 'view.html', scope: 'board' } });
      const every = (await get(`/api/addons/read?${new URLSearchParams({ id: 'wide', what: 'work', from: new Date(Date.now() - 3600_000).toISOString(), to: now })}`)).body.rows ?? [];
      eq([wide.status, wide.body.floors, [...new Set(every.map((r) => r.floor))].sort(), every.find((r) => r.floor === 'beta')?.floor_name], [200, [], ['alpha', 'beta'], 'beta'], 'a view for the whole board that was asked for no floors reads every floor, each row with its floor\'s id and name');
      await post('/api/addons/remove', { id: 'wide' });
      const bad = async (q, field) => { const r = await read(q); return [code(r), r.body?.field ?? null].join() === [400, 'bad_request', field].join(); };
      assert(await bad({ what: 'desks' }, 'what') && await bad({ from: 'yesterday' }, 'from') && await bad({ to: '1766800000' }, 'to') && await bad({ cursor: '-1' }, 'cursor') && await bad({ cursor: 'x' }, 'cursor'), 'a record there is none of, a time that is not one and a cursor that is no number: bad_request, with the field');
      // No zone: it was read in the zone of the board's computer (QA, #108 L1), so the wrong hours came back anywhere but UTC.
      const bare = (ms) => new Date(ms).toISOString().slice(0, 19);
      assert(await bad({ from: bare(Date.now() - 3600_000) }, 'from') && await bad({ to: bare(Date.now()) }, 'to') && await bad({ to: bare(Date.now()).slice(0, 16) }, 'to'), 'a time with no zone is refused, bad_request with the field');
      // The same hour written at +01:00 and at -05:30 is the same hour.
      const hour = [Date.now() - 3600_000, Date.now() + 60_000];
      const at = (ms, zone, mins) => `${new Date(ms + mins * 60_000).toISOString().slice(0, -1)}${zone}`;
      const idsAt = async (f) => (await read({ from: f(hour[0]), to: f(hour[1]) })).body.rows?.map((r) => r.id);
      const inZ = await idsAt((ms) => new Date(ms).toISOString());
      eq([inZ?.length > 0, await idsAt((ms) => at(ms, '+01:00', 60)), await idsAt((ms) => at(ms, '-05:30', -330))], [true, inZ, inZ], 'a time with an offset is taken: the rows its Z form gives');
      eq([code(await read({ from: now, to: new Date(Date.now() - 1000).toISOString() })), code(await read({ from: new Date(Date.now() - 367 * 86_400_000).toISOString(), to: now })), code(await read({ from: new Date(Date.now() - 366 * 86_400_000).toISOString(), to: new Date(Date.now() - 1000).toISOString() })), code(await get('/api/addons/read?id=ghost&what=work')), code(await get('/api/addons/read?what=work'))], [[400, 'bad_range'], [400, 'bad_range'], [200, null], [404, 'addon_unknown'], [400, 'bad_request']], 'to before from, and more than 366 days: bad_range; 366 days is answered; an id that is not added, and none, are refused as on every route');
      // A span that crosses an end of what was asked for is given whole.
      await state('alpha', 'working');
      await sleep(30);
      const mid = new Date().toISOString();
      await sleep(30);
      const open = (await read({ from: mid })).body.rows;
      eq([open.length, open[0]?.end, Date.parse(open[0]?.start) < Date.parse(mid)], [1, null, true], 'asked from a moment inside an open span: that span, whole, from its own start');
      await state('alpha', 'idle');
      const closed = (await read({ from: new Date(Date.now() - 3600_000).toISOString(), to: mid })).body.rows.at(-1);
      eq([Date.parse(closed.start) < Date.parse(mid), Date.parse(closed.end) > Date.parse(mid), (await read({ from: new Date(Date.now() + 5000).toISOString(), to: new Date(Date.now() + 9000).toISOString() })).body.rows], [true, true, []], 'asked up to a moment inside one: it too, whole, to its own end; and a stretch nothing touches is empty');
      // A page is 1,000 rows.
      { const d = new Database(DB2); const put = d.prepare("INSERT INTO work_spans (channel, agent, host_id, session_id, kind, started_at, ended_at) VALUES ('alpha', 'dev', 'bench', 's', 'working', strftime('%Y-%m-%d %H:%M:%f', 'now', '-2 seconds'), strftime('%Y-%m-%d %H:%M:%f', 'now', '-1 seconds'))"); d.transaction(() => { for (let i = 0; i < 1100; i++) put.run(); })(); d.close(); }
      const all = spans("channel = 'alpha'").map((r) => r.id);
      const p1 = (await read()).body;
      const p2 = (await read({ cursor: String(p1.next) })).body;
      eq([p1.rows.length, p1.next, p1.rows.map((r) => r.id).join() === all.slice(0, 1000).join(), p2.rows?.map((r) => r.id).join() === all.slice(1000).join(), p2.next], [1000, all[999], true, true, null], 'a read is 1,000 rows at most, in order, with where to go on from; the next one has the rest and no more to come');
      // Who.
      const [hq] = (await get('/api/buildings')).body.buildings;
      const gail = sign({ op: 'op_gail', name: 'Gail', role: 'guest', buildings: [hq.id] });
      const cross = { origin: 'https://elsewhere.example' };
      const path = `/api/addons/read?${new URLSearchParams({ id: 'clock', what: 'work', from: new Date(Date.now() - 3600_000).toISOString(), to: now })}`;
      for (const [method, p, body] of [['GET', path], ['POST', '/api/addons/store', { id: 'clock', op: 'keys' }]]) {
        const g = await api(method, p, body, gail);
        const o = await api(method, p, body, sign());
        const c = await api(method, p, body, cross);
        eq([g.status, g.body?.code, o.status, c.status], [403, 'relay_guest_scope', 200, 403], `a guest's ${method} ${p.split('?')[0]}: 403 relay_guest_scope; the owner relayed is answered; a page from another site is refused`);
      }
      eq(kept(), [], 'and nothing a guest or another site sent was kept');
    }

    console.log('\nthe work record: a guest\'s desk on the owner\'s floor is recorded');
    {
      const [hq] = (await get('/api/buildings')).body.buildings;
      const GW = makeHost('op_gail~bench', { addons: 0, name: 'Gail Bench', headers: sign({ op: 'op_gail', name: 'Gail', role: 'guest', buildings: [hq.id] }) });
      hosts.push(GW);
      GW.desks = [{ channel: 'alpha', agent: 'gail-dev', cwd: '/g/alpha' }];
      const reg = await GW.register(TURNS);
      const last = spans().at(-1).id;
      await GW.send([{ type: 'state', channel: 'alpha', agent: 'gail-dev', state: 'working' }]);
      await GW.send([{ type: 'state', channel: 'alpha', agent: 'gail-dev', state: 'idle' }]);
      const mine = (await read({ cursor: String(last) })).body.rows;
      eq([reg.status, mine.map((r) => [r.floor, r.agent, r.computer, r.kind, r.end !== null])], [200, [['alpha', 'gail-dev', 'Gail Bench', 'working', true]]], 'a guest\'s agent working at a desk on the owner\'s floor is in the record, by its agent\'s and its computer\'s name (costmo: "Record them")');
    }

    console.log('\nwhat a view keeps: values, limits, and who');
    {
      const st = (body) => post('/api/addons/store', { id: 'clock', ...body });
      eq([(await st({ op: 'keys' })).body, (await st({ op: 'get', key: 'theme' })).body], [{ keys: [] }, { value: null }], 'nothing kept: no keys, and a key that is not there is null');
      eq([(await st({ op: 'set', key: 'theme', value: { dark: true, rows: [1, 2] } })).status, (await st({ op: 'get', key: 'theme' })).body, (await st({ op: 'set', key: 'a.b_c-9', value: null })).status, (await st({ op: 'get', key: 'a.b_c-9' })).body, (await st({ op: 'keys' })).body], [200, { value: { dark: true, rows: [1, 2] } }, 200, { value: null }, { keys: ['a.b_c-9', 'theme'] }], 'a value is kept as the JSON it was, null is a value, and the keys are listed');
      const no = async (body, field) => { const r = await st(body); return [code(r), r.body?.field].join() === [400, 'bad_request', field].join(); };
      assert(await no({ op: 'set', key: 'theme' }, 'value') && await no({ op: 'get', key: 'Theme' }, 'key') && await no({ op: 'set', key: x(65), value: 1 }, 'key') && await no({ op: 'get' }, 'key') && await no({ op: 'set', key: 'a b', value: 1 }, 'key') && await no({ op: 'drop', key: 'theme' }, 'op') && await no({ key: 'theme' }, 'op'), 'a set with no value, a key that is not lower case letters, digits, dots, underscores and hyphens of 64 at most, and an op there is none of: bad_request, with the field');
      eq([(await st({ op: 'get', key: 'theme' })).body.value.dark, (await st({ op: 'delete', key: 'a.b_c-9' })).status, (await st({ op: 'delete', key: 'never' })).status, (await st({ op: 'keys' })).body], [true, 200, 200, { keys: ['theme'] }], 'a refused set changed nothing; a delete takes the key away, and one of a key that is not there is no fault');
      // One value: 64 KB of JSON.
      const KB64 = 64 * 1024;
      eq([(await st({ op: 'set', key: 'big', value: x(KB64 - 2) })).status, code(await st({ op: 'set', key: 'big', value: x(KB64 - 1) })), (await st({ op: 'get', key: 'big' })).body.value.length], [200, [413, 'store_full'], KB64 - 2], 'a value of 64 KB is kept; one byte more is refused, store_full, and the one before it stands whole');
      // 1 MB an add-on.
      await st({ op: 'delete', key: 'theme' });
      for (let i = 1; i < 16; i++) await st({ op: 'set', key: `big${i}`, value: x(KB64 - 2) });
      eq([kept().reduce((n, r) => n + Buffer.byteLength(r.value), 0), code(await st({ op: 'set', key: 'one-more', value: 1 })), (await st({ op: 'set', key: 'big', value: x(10) })).status, (await st({ op: 'set', key: 'one-more', value: 1 })).status], [1024 * 1024, [413, 'store_full'], 200, 200], '1 MB in all is kept; one byte more is refused; a value made smaller makes room');
      for (let i = 1; i < 16; i++) await st({ op: 'delete', key: `big${i}` });
      // 64 keys.
      for (let i = 0; i < 62; i++) await st({ op: 'set', key: `k${i}`, value: i });
      eq([(await st({ op: 'keys' })).body.keys.length, code(await st({ op: 'set', key: 'k-over', value: 1 })), (await st({ op: 'set', key: 'k0', value: 'again' })).status, (await st({ op: 'get', key: 'k0' })).body], [64, [413, 'store_full'], 200, { value: 'again' }], '64 keys are kept; a 65th is refused; one of the 64 can still be set again');
      for (let i = 0; i < 62; i++) await st({ op: 'delete', key: `k${i}` });
      await st({ op: 'delete', key: 'big' }); await st({ op: 'delete', key: 'one-more' });
      await st({ op: 'set', key: 'theme', value: 'dark' });
      eq(kept(), [{ addon_id: 'clock', key: 'theme', value: '"dark"' }], '(one value is left)');
    }

    console.log('\nwhat a view keeps, and the record: off, replaced, restarted, removed');
    {
      const st = (body) => post('/api/addons/store', { id: 'clock', ...body });
      const theme = async () => (await st({ op: 'get', key: 'theme' })).body.value;
      // Off: nothing is answered, and the record goes on.
      await post('/api/addons/set', { id: 'clock', on: false });
      const n = spans().length;
      await state('alpha', 'working'); await state('alpha', 'idle');
      eq([code(await read()), code(await st({ op: 'get', key: 'theme' })), spans().length - n, kept().length], [[409, 'off'], [409, 'off'], 1, 1], 'switched off, it is answered off for a read and for the store; the record is still kept, since it is still added, and so is what it stored');
      // And a board that starts with it off still keeps the record: off is not removed.
      await W.stop(); await down(srv); srv = start(WENV);
      assert(await up(), '(the board restarted, the add-on off)');
      await W.register(TURNS); W.run();
      const n2 = spans().length;
      await state('alpha', 'working'); await state('alpha', 'idle');
      eq(spans().length - n2, 1, 'a board that starts while it is off keeps the record too');
      await post('/api/addons/set', { id: 'clock', on: true });
      eq([await theme(), (await read({ from: new Date(Date.now() - 5000).toISOString() })).body.rows.length >= 1], ['dark', true], 'on again, the value is there, and so is the span from while it was off');
      // A board that restarts.
      await W.stop(); await down(srv); srv = start(WENV);
      assert(await up(), '(the board restarted)');
      await W.register(TURNS); W.run();
      eq(await theme(), 'dark', 'a board that restarts still has the value');
      // "Add again…" on its own row: the same source.
      const next = await addTo({ ...CLOCK, version: '1.1.0' }, {}, 'clock');
      eq([next.status, next.body.version, W.ops('add').at(-1).keep, await theme()], [200, '1.1.0', true, 'dark'], 'replaced from the same source ("Add again…" on its row): what it kept is kept');
      // The same id in a file dropped on the page: another source.
      const other = await addTo({ ...CLOCK, version: '2.0.0' });
      eq([other.status, other.body.version, W.ops('add').at(-1).keep, await theme(), kept()], [200, '2.0.0', false, null, []], 'replaced from another source: it is another program, and is handed nothing the last one kept');
      await st({ op: 'set', key: 'theme', value: 'light' });
      // A host whose own note does not agree is believed, as for a sensitive value.
      W.sources.clock = 'elsewhere';
      const lost = await addTo({ ...CLOCK, version: '2.1.0' }, {}, 'clock');
      eq([lost.status, W.ops('add').at(-1).keep, await theme()], [200, true, null], 'a host that does not agree it is the same source is believed: forgotten, by the rule its sensitive values go by');
      await st({ op: 'set', key: 'theme', value: 'light' });
      // A version that no longer keeps anything.
      const bare = await addTo({ ...CLOCK, version: '2.2.0', storage: undefined }, {}, 'clock');
      eq([bare.status, bare.body.can, kept()], [200, ['read.work', 'save'], []], 'a next version that keeps nothing: what the last one kept is gone');
      await addTo({ ...CLOCK, version: '2.3.0' }, {}, 'clock');
      await st({ op: 'set', key: 'theme', value: 'light' });

      // A backup: one from 0.20.2 has neither table; one from this version carries both.
      await state('alpha', 'working');
      const doc = (await get('/api/admin/backup')).body;
      await state('alpha', 'idle');
      const rowsThen = spans().length;
      eq([doc.tables.work_spans?.length, doc.tables.addon_store], [rowsThen, [{ addon_id: 'clock', key: 'theme', value: '"light"', updated_at: doc.tables.addon_store?.[0]?.updated_at }]], 'a backup carries the record and what a view kept');
      const old = JSON.parse(JSON.stringify(doc));
      delete old.tables.work_spans; delete old.tables.addon_store;
      { const d = new Database(DB2); d.prepare("INSERT INTO work_spans (channel, agent, host_id, kind, started_at, ended_at) VALUES ('since-made', 'dev', 'bench', 'working', datetime('now', '-2 hours'), datetime('now', '-1 hour'))").run(); d.close(); }
      const ro = await post('/api/admin/backup/restore', { confirm: 'RESTORE', backup: old });
      eq(spans("channel = 'since-made'").length, 0, 'a floor the restore took off the board takes its record with it: one made later under its id starts with none');
      eq([ro.status, ro.body.ok, 'work_spans' in (ro.body.tables ?? {}), 'addon_store' in (ro.body.tables ?? {}), spans().length, await theme()], [200, true, false, false, rowsThen, 'light'], 'a backup from 0.20.2, with neither table, restores, and leaves both as they were');
      await st({ op: 'set', key: 'theme', value: 'changed-since' });
      const rs = await post('/api/admin/backup/restore', { confirm: 'RESTORE', backup: doc });
      eq([doc.tables.work_spans.filter((r) => r.ended_at === null).length, rs.status, rs.body.tables?.work_spans?.inserted, rs.body.tables?.addon_store, spans().length, spans().filter((r) => r.ended_at === null).length, spans().at(-1).cut, await theme()], [1, 200, rowsThen, { removed: 1, inserted: 1 }, rowsThen, 0, 1, 'light'], 'a backup from this version puts both back as the file has them, and the span the file left open is closed as cut');
      // Taken in the middle of a turn, five days ago: that turn ends no later than the file.
      {
        const aged = JSON.parse(JSON.stringify(doc));
        const ago = (ms) => new Date(Date.now() - ms);
        const text = (d) => d.toISOString().replace('T', ' ').replace('Z', '');
        const taken = ago(5 * 86_400_000);
        aged.created_at = taken.toISOString();
        const mid = aged.tables.work_spans.find((r) => r.ended_at === null);
        mid.started_at = text(ago(5 * 86_400_000 + 20 * 60_000));
        await post('/api/admin/backup/restore', { confirm: 'RESTORE', backup: aged });
        const back = spans(`id = ${mid.id}`)[0];
        eq([back.ended_at, back.cut], [text(taken), 1], 'a backup taken in the middle of a turn: that turn is 20 minutes, to when the file was written, and not the five days since');
        // One floor of it, over the floor as it is.
        const here = spans("channel = 'alpha'").length;
        const other = spans("channel != 'alpha'").length;
        const [first] = aged.tables.work_spans.filter((r) => r.channel === 'alpha');
        const more = { ...first, id: 7, started_at: text(ago(9 * 86_400_000)), ended_at: text(ago(9 * 86_400_000 - 3600_000)), cut: 0 };
        const open = { ...first, id: 8, started_at: text(ago(6 * 86_400_000)), ended_at: null, cut: 0 };
        aged.tables.work_spans.push(more, open);
        const rf = await post('/api/admin/backup/restore-floor', { confirm: 'alpha', channel: 'alpha', backup: aged });
        const got = spans("channel = 'alpha'");
        eq([rf.status === 200 ? 200 : JSON.stringify(rf.body).slice(0, 300), got.length - here, spans("channel != 'alpha'").length - other, got.find((r) => r.started_at === more.started_at)?.ended_at, got.filter((r) => r.started_at === open.started_at).map((r) => [r.ended_at, r.cut])], [200, 2, 0, more.ended_at, [[text(taken), 1]]], 'one floor of a backup brings that floor\'s hours: the ones that are not here, beside the ones that are, and one the file left open ends when the file was written');
        await post('/api/admin/backup/restore', { confirm: 'RESTORE', backup: doc });
      }
      // A file whose clock was ahead, and one with a span 0.20.3 ended before it began.
      {
        const ahead = JSON.parse(JSON.stringify(doc));
        ahead.created_at = new Date(Date.now() + 30 * 86_400_000).toISOString();
        const [first] = ahead.tables.work_spans.filter((r) => r.channel === 'alpha');
        ahead.tables.work_spans.push({ ...first, id: 900001, started_at: '2026-12-20 10:00:00.000', ended_at: null, cut: 0 }, { ...first, id: 900002, started_at: '2026-12-19 10:00:00.000', ended_at: '2026-12-19 09:00:00.000', cut: 0 });
        const got = () => { const now = new Date().toISOString().replace('T', ' ').replace('Z', ''); return ['2026-12-20 10:00:00.000', '2026-12-19 10:00:00.000'].map((t) => spans("channel = 'alpha'").filter((r) => r.started_at === t).map((r) => (r.ended_at === r.started_at ? 'none' : r.ended_at <= now ? 'to now' : 'past now'))); };
        await post('/api/admin/backup/restore-floor', { confirm: 'alpha', channel: 'alpha', backup: ahead });
        const one = got();
        await post('/api/admin/backup/restore', { confirm: 'RESTORE', backup: ahead });
        eq([one, got()], [[['to now'], ['none']], [['to now'], ['none']]], 'a file dated ahead of this board, one floor of it or whole: a span it left open ends no later than now, and one it ends before its start is no time');
        await post('/api/admin/backup/restore', { confirm: 'RESTORE', backup: doc });
      }
      // Restored in the middle of a turn: the turn goes on, and is recorded from then.
      {
        await state('alpha', 'working');
        const during = (await get('/api/admin/backup')).body;
        const its = spans("channel = 'alpha'").at(-1).id;
        await post('/api/admin/backup/restore', { confirm: 'RESTORE', backup: during });
        await state('alpha', 'idle', { usage: { ...USAGE, tokens_in: 31 } });
        eq(spans(`channel = 'alpha' AND id >= ${its}`).map((r) => [r.kind, r.cut, r.tokens_in, r.ended_at === null]), [['working', 1, null, false], ['working', 0, 31, false]], 'a restore in the middle of a turn: the work goes on in a span of its own, with the turn\'s figures');
        await post('/api/admin/backup/restore', { confirm: 'RESTORE', backup: doc });
      }
      // The same from a file with no record in it: the open span is this board's own, and ends there.
      {
        await state('alpha', 'working');
        const its = spans("channel = 'alpha'").at(-1).id;
        await post('/api/admin/backup/restore', { confirm: 'RESTORE', backup: old });
        await state('alpha', 'idle', { usage: { ...USAGE, tokens_in: 32 } });
        eq(spans(`channel = 'alpha' AND id >= ${its}`).map((r) => [r.kind, r.cut, r.tokens_in, r.ended_at === null]), [['working', 1, null, false], ['working', 0, 32, false]], 'a backup from 0.20.2 restored in the middle of a turn: the same, the span that was open ends as cut');
        await post('/api/admin/backup/restore', { confirm: 'RESTORE', backup: doc });
      }
      // A file with no reader in it: the record stops.
      const none = JSON.parse(JSON.stringify(doc));
      none.tables.addons = none.tables.addons.filter((a) => a.id !== 'clock');
      await post('/api/admin/backup/restore', { confirm: 'RESTORE', backup: none });
      await state('alpha', 'working'); await state('alpha', 'idle');
      eq([spans().length, kept()], [rowsThen, []], 'restored from a file that has no add-on reading it: nothing more is recorded, and what a view of an add-on that is gone kept is gone');
      await post('/api/admin/backup/restore', { confirm: 'RESTORE', backup: doc });
      await sleep(400);

      // Removed: what it kept goes; the record stops and stays.
      await state('alpha', 'working');
      const had = spans().length;
      const rm = await post('/api/addons/remove', { id: 'clock' });
      const after = spans();
      eq([rm.status, kept(), after.length, after.filter((r) => r.ended_at === null), after.at(-1).cut], [200, [], had, [], 1], 'removed: what it kept is deleted; the rows of the record stay, and the span that was open is closed as cut');
      await state('alpha', 'idle'); await state('alpha', 'working'); await asks('w-2'); await asks('w-2', { gone: true }); await state('alpha', 'idle', { usage: USAGE });
      eq(spans().length, had, 'and with the last reader gone, nothing more is written');
      // Added again: the rows from before are there to read.
      const back = await addTo(CLOCK, { floors: ['alpha'] });
      eq([back.status, (await read()).body.rows.length > 0, (await post('/api/addons/store', { id: 'clock', op: 'keys' })).body], [200, true, { keys: [] }], 'added again, it reads what was recorded before, and starts with nothing kept');
      // A desk at work when the first reader is added is recorded from then.
      await post('/api/addons/remove', { id: 'clock' });
      await state('beta', 'working');
      const m = spans().length;
      await addTo(CLOCK, { floors: ['alpha'] });
      eq(spans().slice(m).map(brief), [['beta', 'dev', 'working', null, 'open', 0]], 'a desk already working when a reader is added is recorded from that moment');
      await state('beta', 'idle');
      // A floor renamed takes its record with it.
      for (const h of hosts.filter((y) => y.desks.some((d) => d.channel === 'alpha') && y.id !== 'studio')) await h.register({ ...TURNS, renames: true });
      const rn = await post('/api/admin/rename/floor', { channel: 'alpha', to: 'atlas' });
      const moved = (await read()).body.rows;
      eq([rn.status === 200 ? 200 : JSON.stringify(rn.body).slice(0, 200), moved.length > 0 && moved.every((r) => r.floor === 'atlas'), spans("channel = 'alpha'").length], [200, true, 0], 'a floor that is renamed keeps its record, under its new id');
      // An agent renamed takes its rows too.
      const ra = await post('/api/admin/rename/agent', { channel: 'atlas', agent: 'dev', to: 'devon' });
      const byAgent = (await read()).body.rows.filter((r) => r.agent === 'dev' || r.agent === 'devon');
      eq([ra.status === 200 ? 200 : JSON.stringify(ra.body).slice(0, 200), byAgent.length > 0 && byAgent.every((r) => r.agent === 'devon')], [200, true], 'an agent that is renamed keeps its record, under its new name');
      // A floor deleted takes its record with it, and no other floor's.
      const onBeta = spans("channel = 'beta'").length;
      const others = spans("channel != 'beta'").length;
      const del = await post('/api/admin/channel/delete', { channel: 'beta', confirm: 'beta' });
      eq([onBeta > 0, del.status === 200 ? 200 : JSON.stringify(del.body).slice(0, 200), spans("channel = 'beta'").length, spans("channel != 'beta'").length], [true, 200, 0, others], 'a floor that is deleted takes its record with it, and no other floor\'s');
      // A computer this board has no row for, and an end the board gave itself, which is kept to the second.
      { const d = new Database(DB2); d.prepare("INSERT INTO work_spans (channel, agent, host_id, kind, started_at, ended_at, cut) VALUES ('atlas', 'dev', 'op_7f3a~studio', 'working', '2026-01-05 09:00:00.250', '2026-01-05 10:00:00', 1)").run(); d.close(); }
      const odd = (await get('/api/addons/read?id=clock&what=work&from=2026-01-05T00:00:00Z&to=2026-01-06T00:00:00Z')).body.rows;
      eq(odd?.map((r) => [r.computer, r.start, r.end, r.cut]), [[null, '2026-01-05T09:00:00.250Z', '2026-01-05T10:00:00.000Z', true]], 'a computer the board has no name for is null and not its id, and every time has its milliseconds');
      // Old rows go: 400 days.
      { const d = new Database(DB2); d.prepare("INSERT INTO work_spans (channel, agent, host_id, kind, started_at, ended_at) VALUES ('atlas', 'dev', 'bench', 'working', datetime('now', '-401 days', '-1 hour'), datetime('now', '-401 days')), ('atlas', 'dev', 'bench', 'working', datetime('now', '-399 days', '-1 hour'), datetime('now', '-399 days'))").run(); d.close(); }
      const total = spans().length;
      await W.stop(); await down(srv); srv = start({ ...WENV, ORCH_WORK_PRUNE_MS: '3000' });
      assert(await up(), '(the board restarted)');
      eq([spans().length, spans().filter((r) => r.ended_at < new Date(Date.now() - 400 * 86_400_000).toISOString().replace('T', ' ')).length], [total - 1, 0], 'a board that starts drops what ended more than 400 days ago, and keeps what ended 399 days ago');
      await W.register(TURNS); W.run();
      await post('/api/addons/remove', { id: 'clock' });
      await post('/api/addons/remove', { id: 'plain' });
      // With no reader left, and no restart (once a day; every 3 s here).
      { const d = new Database(DB2); d.prepare("INSERT INTO work_spans (channel, agent, host_id, kind, started_at, ended_at) VALUES ('atlas', 'dev', 'bench', 'working', datetime('now', '-402 days', '-1 hour'), datetime('now', '-402 days'))").run(); d.close(); }
      const left = spans().length;
      eq([await waitFor(() => (spans().length === left - 1 ? true : null)), spans("ended_at < datetime('now', '-400 days')").length], [true, 0], 'and with the last reader removed, what gets old still goes, on a board that is not restarted');
    }

    console.log('\nan update that begins to read the record, or to be told of events, asks first');
    {
      // The page's own two functions, as it has them: what an update's press does is decided there.
      const app = readFileSync('src/ui/app.js', 'utf8');
      const lifted = `${/^const aoAsked = .*$/m.exec(app)?.[0] ?? ''}\n${/^function aoAsksMore\(r, e\) \{[\s\S]*?^\}/m.exec(app)?.[0] ?? ''}\nreturn aoAsksMore;`;
      const asksMore = new Function(lifted)();
      const man = (over) => validateManifest(MAN({ ...NEW, ...over }), SIZES).manifest;
      const row = (m) => ({ listed: true, says: saysOf(m, { listed: true }) });
      const was = row(man({}));
      eq([asksMore(was, row(man({ version: '1.1.0' }))), asksMore(was, row(man({ version: '1.1.0', reads: ['work'] }))), asksMore(was, row(man({ version: '1.1.0', events: ['work.started'] }))), asksMore(was, row(man({ version: '1.1.0', storage: true }))), asksMore(row(man({ reads: ['work'], events: ['ask.opened'] })), row(man({ version: '1.1.0', reads: ['work'], events: ['ask.opened', 'ask.closed'] })))], [false, true, true, false, false], 'a newer version from the list that asks for nothing more is added at once; one that begins to read the record, or to be told of events, waits for the person\'s yes; storage alone asks nothing, and one that already had both is added at once');
      // And through the board: the list's entry of the newer version says the line its row does not.
      LS.mode = 'ok';
      LS.index = { index: 1, addons: [ENTRY('jira', '1.0.0')] };
      await down(srv); srv = start(WENV);
      assert(await up(), '(the board restarted, to read the list afresh)');
      await W.register(TURNS); W.run();
      const e1 = (await get('/api/addons/list?fresh=1')).body.list?.find((e) => e.id === 'jira');
      W.listed.jira = { manifest: LMAN('jira', '1.0.0'), icon: ICON, view: VIEW };
      const put = await post('/api/addons/add', { host_id: 'bench', list: 'jira', sha256: e1?.sha256, floors: ['beta'] });
      LS.index = { index: 1, addons: [ENTRY('jira', '1.1.0', { sha256: 'c'.repeat(64) }, { ...NEW, reads: ['work'] })] };
      const e2 = (await get('/api/addons/list?fresh=1')).body.list?.find((e) => e.id === 'jira');
      const jira = (await get('/api/addons')).body.addons.find((a) => a.id === 'jira');
      eq([put.status, jira?.update, e2?.says.some((s) => s.kind === 'reads'), jira?.says.some((s) => s.kind === 'reads'), asksMore(jira, e2), spans().length > 0 ? 'rows' : 'none'], [200, '1.1.0', true, false, true, 'rows'], 'an add-on from the list whose newer version reads the record: its row offers the update, the list\'s entry says the line the row does not, and the page asks before it adds');
      await post('/api/addons/remove', { id: 'jira' });
    }
    await W.stop();
  }
} finally {
  for (const h of hosts) await h.stop();
  await down(srv);
  await LS.close();
  rmDb();
  for (const f of readdirSync('./data').filter((n) => n.startsWith('pre-restore-') && !snapshotsBefore.has(n))) rmSync(`./data/${f}`, { force: true });
}

console.log(failures ? `\n${failures} failing` : '\nall green');
process.exit(failures ? 1 : 0);
