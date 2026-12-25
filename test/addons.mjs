// Add-ons, the board's half (0.20; contract board.addons, and
// docs/contracts/board.addons.json is the words these rows hold it to).
// The manifest's validator row by row, then a real board on a scratch
// database with a stand-in for the host: it speaks to the real /api/host/*
// routes and answers `addon` work from a table of folders, so every route
// here is the one a page calls and every event the one a host sends.
//   npm run test:addons
import './../src/node-floor.js';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { createHmac } from 'node:crypto';
import Database from 'better-sqlite3';
import { mkdirSync, rmSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { MANIFEST_VERSION, validateManifest, saysOf, envOf, needsOf, hostOfSite, siteCovers, strictFaults } from '../src/addon-manifest.js';
import { addonTool, versionAtLeast, needsBoard, ADDONS_SINCE, viewHtml, VIEW_CSP, cleanState } from '../src/addons.js';
import { LIST_BASE, LIST_PAGE, LIST_KEEP_MS, LIST_MOST, LIST_WAIT_MS, ARCHIVE_MOST, listBase, listEntry, iconInOrder, createAddonList, createDailyRead, LIST_EVERY_MS, LIST_RETRY_MS } from '../src/addon-list.js';

// No row here asks the public list anything: every board and every reader
// below is given a stand-in on 127.0.0.1 by name, and a name left in this
// process's own environment is not one of them.
delete process.env.ORCH_ADDONS_LIST;

const PORT = Number(process.env.ADDONS_TEST_PORT ?? 8907);
const KEY = 'addons-suite-key';
const RELAY = 'd'.repeat(64);
const DB = `./data/addons-${process.pid}.db`;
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
const setting = (over) => ({ user_config: { k: { type: 'string', title: 'K', ...over } }, server: { type: 'node', entry_point: 'c.js', tools: ['t'] } });
const server = (over) => ({ server: { type: 'node', entry_point: 'c.js', tools: ['t'], ...over } });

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
    ['a name of 24', { name: x(24) }, { name: x(25) }, /^name is longer than 24 characters\.$/],
    ['a name with something in it', { name: 'J' }, { name: '  ' }, /^name is empty\.$/],
    ['a name on one line', { name: 'Jira Cloud' }, { name: 'Jira\nCloud' }, /^name has a line break/],
    ['a version of three numbers', { version: '10.20.30' }, { version: '1.2' }, /^version is not three numbers/],
    ['a description of 80', { description: x(80) }, { description: x(81) }, /^description is longer than 80 characters\.$/],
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
    ['a server of type node', server({}), server({ type: 'python' }), /^server\.type is not "node"\.$/],
    ['a connector named .js, .cjs or .mjs', server({ entry_point: 'connector.mjs' }), server({ entry_point: 'connector.ts' }), /^server\.entry_point does not end in \.js, \.cjs or \.mjs\.$/],
    ['a connector in the add-on\'s own folder', server({ entry_point: 'built.connector.cjs' }), server({ entry_point: 'dist/connector.js' }), /^server\.entry_point is not the name of a file in the add-on's own folder\.$/],
    ['and not above it', server({ entry_point: 'c.js' }), server({ entry_point: '../c.js' }), /is not the name of a file in the add-on's own folder\.$/],
    ['40 tools', server({ tools: [...Array(40)].map((_, i) => `t${i}`) }), server({ tools: [...Array(41)].map((_, i) => `t${i}`) }), /^server\.tools has more than 40 tools\.$/],
    ['a tool name of 40', server({ tools: [x(40)] }), server({ tools: [x(41)] }), /is not lower case letters, digits and underscores, 40 at most\.$/],
    ['a tool name in lower case', server({ tools: ['search_issues2'] }), server({ tools: ['searchIssues'] }), /^A tool in server\.tools, "searchIssues", is not lower case/],
    ['each tool once', server({ tools: ['a', 'b'] }), server({ tools: ['a', 'a'] }), /^server\.tools has "a" twice\.$/],
    ['at least one tool', server({ tools: ['a'] }), server({ tools: [] }), /^server\.tools is not a list of the connector's tool names\.$/],
    ['a check tool that is one of the tools', server({ check_tool: 't' }), server({ check_tool: 'check' }), /^server\.check_tool is not one of server\.tools\.$/],
    ['a variable that names a setting there is', { user_config: { site: { type: 'string', title: 'S' } }, ...server({ mcp_config: { env: { SITE: 'https://${user_config.site}/x' } } }) }, server({ mcp_config: { env: { SITE: '${user_config.nope}' } } }), /^server\.mcp_config\.env\.SITE names a setting, "nope", that user_config does not have\.$/],
    ['a variable with a name a variable can have', server({ mcp_config: { env: { MY_VAR2: 'x' } } }), server({ mcp_config: { env: { 'MY-VAR': 'x' } } }), /is not a name an environment variable can have\.$/],
    ['a variable that is text', server({ mcp_config: { env: { A: '1' } } }), server({ mcp_config: { env: { A: 1 } } }), /^server\.mcp_config\.env\.A is not text\.$/],
    ['a view that is .html', { view: { entry_point: 'panel.html', scope: 'board' } }, { view: { entry_point: 'view.js', scope: 'board' } }, /^view\.entry_point does not end in \.html\.$/],
    ['a view\'s scope', { view: { entry_point: 'view.html', scope: 'board' } }, { view: { entry_point: 'view.html', scope: 'desk' } }, /^view\.scope is not "board" or "floor"\.$/],
    ['a connector or a view', { server: undefined, user_config: undefined }, { server: undefined, view: undefined, user_config: undefined }, /^The add-on has neither a server nor a view\.$/],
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
  for (const [k, most, words] of [['connector', MB, 'The connector, connector.js, is larger than 1 MB.'], ['view', MB, 'The view, view.html, is larger than 1 MB.'], ['icon', 20 * 1024, 'The icon, icon.svg, is larger than 20 KB.']]) {
    eq([validateManifest(MAN(), { ...SIZES, [k]: most }).ok, validateManifest(MAN(), { ...SIZES, [k]: most + 1 }).fault, /is not in the folder\.$/.test(validateManifest(MAN(), { ...SIZES, [k]: null }).fault ?? '')], [true, words, true], `the ${k}: ${most} bytes is taken, one more is refused, and a file that is not there is said`);
  }
  eq([validateManifest(MAN({ icon: undefined }), { connector: 1, view: 1, icon: null }).ok, validateManifest(MAN()).ok], [true, true], 'a file the manifest does not name is not asked for, and a manifest is checked alone when no sizes are given');
  eq([validateManifest(null).fault, validateManifest([]).fault], ['addon.json is not a JSON object.', 'addon.json is not a JSON object.'], 'what is not an object is said to be that');
}

console.log('\nthe manifest: what the board and the host read out of it');
{
  const m = validateManifest(MAN(), SIZES).manifest;
  eq(saysOf(m), [{ kind: 'program' }, { kind: 'tools' }, { kind: 'site', host: 'example.com' }, { kind: 'window' }], 'what the Add screen says: a program, its tools, each site, a window, in that order');
  eq(saysOf(validateManifest(MAN({ sites: undefined }), SIZES).manifest).filter((s) => s.kind === 'site'), [{ kind: 'site', host: null }], 'a connector that names no site is one line with no host');
  eq(saysOf(validateManifest(MAN({ sites: undefined, server: undefined, user_config: undefined }), SIZES).manifest), [{ kind: 'window' }], 'a view alone says a window and nothing about sites');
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
/** One line of index.json as the list's own tools write it (indexEntry in its tools/addon.mjs). */
const ENTRY = (id = 'jira', version = '1.0.0', over = {}) => ({
  id, name: id[0].toUpperCase() + id.slice(1), version, description: `The ${id} add-on.`, author: { name: 'APPideas' }, license: 'MIT', icon: ICON_OK,
  sites: ['atlassian.net'], server: true, tools: 3, view: true, compatibility: { orchestratinator: '>=0.20.0' },
  path: `add-ons/${id}`, archive: `${id}-${version}.tgz`, size: 4096, sha256: 'a'.repeat(64), ...over,
});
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
  eq(whole, { id: 'jira', name: 'Jira', version: '1.0.0', description: 'The jira add-on.', author: { name: 'APPideas' }, icon: ICON_OK, sites: ['atlassian.net'], server: true, tools: 3, view: true, compatibility: { orchestratinator: '>=0.20.0' }, size: 4096, sha256: 'a'.repeat(64) },
    'a line the list\'s tools wrote is taken, and what is kept of it has no path, no archive name and no address');
  eq([ARCHIVE_MOST, listEntry(ENTRY('jira', '1.0.0', { size: ARCHIVE_MOST }))?.size, listEntry(ENTRY('jira', '1.0.0', { size: ARCHIVE_MOST + 1 }))], [4 * 1024 * 1024, 4 * 1024 * 1024, null], 'an archive of 4 MB is listed, and one a byte larger is not');
  const bad = [
    ['an id that is not one', { id: 'Jira' }], ['an id that climbs', { id: '../jira' }], ['a version that is not three numbers', { version: '1.0' }], ['a version with a path in it', { version: '1.0.0/../x' }],
    ['a name too long for a row', { name: x(25) }], ['a description of 81', { description: x(81) }], ['no author', { author: undefined }], ['a site that is an address', { sites: ['https://atlassian.net/'] }],
    ['a size of none', { size: 0 }], ['a size that is not a whole number', { size: 10.5 }], ['a size that is text', { size: '4096' }],
    ['a sha256 of 63', { sha256: 'a'.repeat(63) }], ['a sha256 that is not hex', { sha256: 'g'.repeat(64) }], ['a sha256 in capitals', { sha256: 'A'.repeat(64) }],
    ['an archive by another name', { archive: 'jira-1.0.1.tgz' }], ['an archive that is an address', { archive: 'https://example.com/jira-1.0.0.tgz' }], ['an archive in another folder', { archive: '../other/jira-1.0.0.tgz' }],
    ['a path that is another add-on\'s', { path: 'add-ons/other' }], ['a path that is an address', { path: 'https://example.com/add-ons/jira' }],
    ['neither a server nor a view', { server: false, view: false, tools: 0 }], ['tools with no server', { server: false, tools: 2 }], ['41 tools', { tools: 41 }], ['server said as text', { server: 'yes' }],
    ['an icon with a script in it', { icon: '<svg viewBox="0 0 24 24"><script>1</script></svg>' }], ['an icon that loads an address', { icon: '<svg viewBox="0 0 24 24"><use href="https://example.com/x.svg#a"/></svg>' }],
    ['an icon of another size', { icon: '<svg viewBox="0 0 48 48"></svg>' }], ['an icon over 20 KB', { icon: `<svg viewBox="0 0 24 24"><path d="${x(20 * 1024)}"/></svg>` }], ['an icon that is not text', { icon: 7 }],
    ['a version of the app that is not written as one', { compatibility: { orchestratinator: 'latest' } }],
  ];
  for (const [what, over] of bad) assert(listEntry(ENTRY('jira', '1.0.0', over)) === null, `${what}: left out`);
  eq([listEntry(null), listEntry([]), listEntry('jira')], [null, null, null], 'and what is not an entry at all');
  eq([listEntry(ENTRY('jira', '1.0.0', { icon: null }))?.icon, listEntry(ENTRY('jira', '1.0.0', { sites: [], server: false, tools: 0 }))?.sites, listEntry(ENTRY('jira', '1.0.0', { compatibility: undefined }))?.compatibility], [null, [], null], 'no icon, no site and no version asked for are each an entry still');
  eq([iconInOrder(ICON_OK), iconInOrder('<?xml version="1.0"?>\n<svg viewBox=\'0 0 24 24\'><path fill="url(#g)" d="M0 0"/></svg>'), iconInOrder('<p>x</p>'), iconInOrder('<svg viewBox="0 0 24 24" onload="x()"></svg>'), iconInOrder('<svg viewBox="0 0 24 24"><a href="#x"/></svg>'), iconInOrder('<svg viewBox="0 0 24 24"><style>*{}</style></svg>')],
    [true, true, false, false, false, false], 'an icon is held to the list\'s own rules for one');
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
    eq([LIST_KEEP_MS, LIST_MOST, LIST_WAIT_MS], [600000, 512 * 1024, 10000], 'kept 10 minutes, 512 KB at most, 10 s at most');
    LP.index = { index: 1, addons: [ENTRY('jira'), ENTRY('Bad'), ENTRY('notes', '2.1.0', { icon: null }), { id: 'half' }, 'text', null, ENTRY('wide', '1.0.0', { size: ARCHIVE_MOST + 1 }), ENTRY('jira', '9.9.9'), ENTRY('zeta', '0.0.1', { sha256: 'short' })] };
    const L = reader();
    await sleep(150);
    eq(LP.hits.length, 0, 'a reader that nobody has asked has fetched nothing');
    const a = await L.get();
    eq([[...(a.entries?.keys() ?? [])], a.entries?.get('jira').version, a.at], [['jira', 'notes'], '1.0.0', clock.t], 'every bad entry is left out and the rest are listed; an id said twice is its first line');
    const hit = LP.hits[0];
    eq([LP.hits.length, hit.method, hit.url, hit.headers['user-agent']], [1, 'GET', '/index.json', 'appideas-orchestratinator/9.8.7'], 'one GET of <base>/index.json, as the version that asks');
    eq(Object.keys(hit.headers).filter((h) => !['host', 'connection', 'user-agent', 'accept', 'accept-language', 'accept-encoding', 'sec-fetch-mode'].includes(h)), [], 'and nothing sent with it but what any fetch sends: no cookie, no key, no name', Object.keys(hit.headers).join(','));
    clock.t += LIST_KEEP_MS - 1;
    const b = await L.get();
    eq([LP.hits.length, b === a], [1, true], 'asked again a millisecond short of 10 minutes on: the copy, and no fetch');
    clock.t += 1;
    await L.get();
    eq(LP.hits.length, 2, 'at 10 minutes it is read again');
    const two = reader();
    await Promise.all([two.get(), two.get(), two.get()]);
    eq(LP.hits.length, 3, 'three asks at once are one read');
    two.drop();
    await two.get();
    eq(LP.hits.length, 4, 'a copy that was let go is read again at the next ask');
    // one entry, for a read of it
    const e1 = await two.entryOf('jira');
    eq([e1.entry?.id, LP.hits.length], ['jira', 4], 'an entry that is in the copy is answered from it');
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
    eq([...((await reader().get()).entries?.keys() ?? [])], ['jira'], 'an index of exactly 512 KB is read');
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
const rmDb = () => { for (const e of ['', '-wal', '-shm']) rmSync(DB + e, { force: true }); };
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
 * the real routes, and answers `addon` work from `folders` (path -> what a
 * folder holds) and `on` (op -> answer). Everything it was handed is in
 * `seen`, and every value it fetched in `fetched`.
 */
function makeHost(id, { addons = 1, name = id, headers = {}, lists = false } = {}) {
  const h = {
    // `lists`: whether it says `addons_list: 1`. `listed`: id -> what its fetch of that add-on finds (a folder's shape), or a function that answers the read itself.
    lists, listed: {},
    listRead: (p) => {
      const f = h.listed[p.list?.id];
      if (typeof f === 'function') return f(p);
      if (!f) return { ok: false, error: 'list_unreachable', detail: 'The list answered 404.' };
      return { ok: true, manifest: f.manifest, icon: f.icon ?? null, source: `list:${p.list.id}`, sizes: { connector: 2000, view: f.view == null ? null : Buffer.byteLength(f.view), icon: f.icon == null ? null : Buffer.byteLength(f.icon) } };
    },
    id, name, says: addons, boot: `${id}-run-1`, desks: [], seen: [], fetched: [], folders: {}, sources: {}, state: {}, done: [], stopped: false, loop: null,
    register: async (over = {}) => {
      const r = await fetch(`${B}/api/host/register`, { method: 'POST', headers: { ...HOSTKEY, ...headers }, body: JSON.stringify({ host_id: id, name, protocol: PKG.protocol, boot: h.boot, desks: h.desks, ...(h.says ? { addons: h.says } : {}), ...(h.lists ? { addons_list: 1 } : {}), ...over }) });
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
    on: {
      read: (p) => { if (p.list !== undefined) return h.listRead(p); const f = h.folders[p.path]; return f ? { ok: true, manifest: f.manifest, icon: f.icon ?? null, source: f.source ?? p.path, sizes: { connector: f.connector ?? 2000, view: f.view == null ? null : Buffer.byteLength(f.view), icon: f.icon == null ? null : Buffer.byteLength(f.icon) } } : { ok: false, error: 'addon_none' }; },
      add: (p) => {
        const f = p.list !== undefined ? h.listed[p.list.id] : h.folders[p.path];
        if (!f) return { ok: false, error: 'addon_none' };
        if (f.manifest.id !== p.expect_id) return { ok: false, error: 'addon_changed' };
        const source = p.list !== undefined ? `list:${p.list.id}` : f.source ?? p.path;
        const same = h.sources[f.manifest.id] === source;
        const dropped = same ? [] : (h.kept[f.manifest.id] ?? []);
        if (!same) h.kept[f.manifest.id] = [];
        h.sources[f.manifest.id] = source;
        return { ok: true, manifest: f.manifest, icon: f.icon ?? null, view: f.view ?? null, source, same_source: same, dropped };
      },
      sync: (p) => ({ ok: true, states: p.addons.map((a) => ({ id: a.id, state: h.state[a.id] ?? { code: 'ok' } })) }),
      check: (p) => ({ ok: true, state: h.state[p.id] ?? { code: 'ok' } }),
      secret: async (p) => {
        const r = await fetch(`${B}/api/host/addon-secret`, { method: 'POST', headers: { ...HOSTKEY, ...headers }, body: JSON.stringify({ host_id: id, take: p.take }) });
        const body = await r.json();
        h.fetched.push({ status: r.status, body, take: p.take });
        if (!r.ok) return { ok: false, error: body.code };
        h.kept[p.id] = [...new Set([...(h.kept[p.id] ?? []), ...Object.keys(body.values)])];
        return { ok: true, set: Object.keys(body.values) };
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
const dbBytes = () => Buffer.concat(['', '-wal'].filter((e) => existsSync(DB + e)).map((e) => readFileSync(DB + e)));

const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/></svg>';
const VIEW = '<meta http-equiv="Content-Security-Policy" content="default-src *"><script>parent.postMessage({orch:1,type:"ready",api:1},"*")</script><p>Sample</p>';
const SECRET = 'tok-7f3c9a1e55d24b0c-NEVER-KEPT';
const SECRET2 = 'tok-second-11aa22bb33-NEVER-KEPT';
const FOLDER = '/Users/someone/addons/sample';
const sampleFolder = (over = {}) => ({ manifest: MAN(over), icon: ICON, view: VIEW });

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
  const floor0 = (await get('/api/floor')).body;
  const state0 = (await get('/api/state')).body;
  const named = (b) => [...shape(b)].filter((k) => /addon/i.test(k));
  eq([named(floor0), named(state0), named((await get('/api/push/summary')).body)], [[], [], []], '/api/floor, /api/state and the push summary hold no field of add-ons');
  const list0 = await get('/api/addons');
  eq([list0.status, list0.body, list0.cache], [200, { addons: [], can_add: [{ host_id: 'studio', name: 'Studio Mac' }] }, 'no-store'], 'GET /api/addons: none, the one computer an add-on could be added from, and no-store');
  H.run();

  console.log('\nreading a folder: what the Add screen draws, and each refusal');
  H.folders[FOLDER] = sampleFolder();
  {
    const r = await post('/api/addons/read', { host_id: 'studio', path: FOLDER });
    eq(r.status, 200, 'a folder with an add-on in it is read');
    eq(Object.keys(r.body), ['id', 'name', 'version', 'description', 'author', 'icon', 'says', 'settings', 'view', 'replaces'], 'the answer has the contract\'s fields');
    eq([r.body.id, r.body.name, r.body.version, r.body.description, r.body.author, r.body.view, r.body.replaces], ['sample', 'Sample', '1.0.0', 'A sample add-on.', { name: 'APPideas' }, { scope: 'floor' }, null], 'what the manifest says of itself');
    eq(r.body.icon, `data:image/svg+xml;base64,${Buffer.from(ICON).toString('base64')}`, 'the icon is an address an image can draw');
    eq(r.body.says, [{ kind: 'program' }, { kind: 'tools' }, { kind: 'site', host: 'example.com' }, { kind: 'window' }], 'what it says it does, as kinds the page words');
    eq(r.body.settings, [
      { key: 'site', type: 'string', title: 'Site', description: null, required: true, sensitive: false, set: false, value: null },
      { key: 'token', type: 'string', title: 'Token', description: null, required: true, sensitive: true, set: false },
      { key: 'limit', type: 'number', title: 'Limit', description: null, required: false, sensitive: false, set: false, value: 10 },
    ], 'its settings in the manifest\'s order, a sensitive one with no value field at all');
    eq((await get('/api/addons')).body.addons, [], 'and nothing was added by reading');
    eq(H.ops('read').map((p) => [p.path, typeof p.req]), [[FOLDER, 'string']], 'the host was asked once, with the path and a request id');

    eq(code(await post('/api/addons/read', { host_id: 'studio', path: '/Users/someone/empty' })), [409, 'addon_none'], 'a folder with no addon.json: addon_none');
    H.on.read0 = H.on.read;
    H.on.read = () => ({ ok: false, error: 'addon_invalid', detail: 'version is not three numbers, as in 1.2.3.' });
    const inv = await post('/api/addons/read', { host_id: 'studio', path: FOLDER });
    eq([code(inv), inv.body.detail], [[409, 'addon_invalid'], 'version is not three numbers, as in 1.2.3.'], 'a manifest the host refuses: addon_invalid, with its one sentence');
    // A host that finds, when asked, that it cannot run add-ons says so in
    // a word of its own (host/addons.js), and that is not a fault in the folder.
    H.on.read = () => ({ ok: false, error: 'addon_host_cannot', detail: 'no folder for add-ons can be made at /Users/someone/.orchestratinator/addons' });
    const cannot = await post('/api/addons/read', { host_id: 'studio', path: FOLDER });
    eq([code(cannot), cannot.body.detail], [[409, 'addon_host_cannot'], 'no folder for add-ons can be made at /Users/someone/.orchestratinator/addons'], 'a host that cannot run add-ons after all: addon_host_cannot, its own code, with the host\'s why');
    H.on.read = () => ({ ok: false, error: 'addon_something_new', detail: 'a word this board does not know' });
    const odd = await post('/api/addons/read', { host_id: 'studio', path: FOLDER });
    eq([code(odd), odd.body.detail], [[409, 'addon_invalid'], 'a word this board does not know'], 'and a refusal the board does not know is still addon_invalid, with what the host said');
    H.on.read = (p) => ({ ...H.on.read0(p), manifest: { ...MAN(), id: 'Not Valid' } });
    const own = await post('/api/addons/read', { host_id: 'studio', path: FOLDER });
    eq([code(own), /^id is not lower case/.test(own.body.detail ?? '')], [[409, 'addon_invalid'], true], 'a manifest a host passed that the board\'s own check refuses: addon_invalid too');
    H.on.read = (p) => ({ ...H.on.read0(p), sizes: { connector: 1024 * 1024 + 1, view: 10, icon: 10 } });
    eq((await post('/api/addons/read', { host_id: 'studio', path: FOLDER })).body.detail, 'The connector, connector.js, is larger than 1 MB.', 'and a file over its limit by the host\'s own sizes');
    H.on.read = H.on.read0;
    H.folders['/x/newer'] = sampleFolder({ id: 'newer', name: 'Newer', compatibility: { orchestratinator: '>=99.0.0' } });
    const nb = await post('/api/addons/read', { host_id: 'studio', path: '/x/newer' });
    eq([code(nb), nb.body.needs, nb.body.name], [[409, 'addon_needs_board'], '99.0.0', 'Newer'], 'a manifest that asks for a later board: addon_needs_board, with the version and the name');
    H.folders['/x/now'] = sampleFolder({ id: 'now', name: 'Now', compatibility: { orchestratinator: `>=${PKG.version}` } });
    eq((await post('/api/addons/read', { host_id: 'studio', path: '/x/now' })).status, 200, 'one that asks for this board\'s own version is read');
    // The public template's own line, on whatever this tree's version reads today.
    H.folders['/x/template'] = sampleFolder({ id: 'template', name: 'Template', compatibility: { orchestratinator: '>=0.20.0' } });
    eq((await post('/api/addons/read', { host_id: 'studio', path: '/x/template' })).status, 200, `an add-on written for >=0.20.0 is read by this board, whose version reads ${PKG.version}`);
    for (const [body, field] of [[{ path: FOLDER }, 'host_id'], [{ host_id: 'studio' }, 'path'], [{ host_id: 'studio', path: 'relative/folder' }, 'path']]) {
      const r2 = await post('/api/addons/read', body);
      eq([code(r2), r2.body.field], [[400, 'bad_request'], field], `a request with no usable ${field}: bad_request, naming it`);
    }
    const nohost = await post('/api/addons/read', { host_id: 'nobody', path: FOLDER });
    eq([code(nohost), nohost.body.computer], [[409, 'no_host'], 'nobody'], 'a computer that is not on this board: no_host');
    H.on.read = () => null;
    const t0 = Date.now();
    const silent = await post('/api/addons/read', { host_id: 'studio', path: FOLDER });
    eq([code(silent), Date.now() - t0 >= WAIT_MS - 50], [[504, 'addon_host_silent'], true], 'a host that takes the question and never answers: 504 addon_host_silent, at the end of the wait');
    H.on.read = H.on.read0;
  }

  console.log('\na host from before add-ons, and a guest\'s computer');
  const OLD = makeHost('old-mac', { addons: 0, name: 'Old Mac' });
  hosts.push(OLD);
  await OLD.register();
  {
    const r = await post('/api/addons/read', { host_id: 'old-mac', path: FOLDER });
    eq([code(r), r.body.computer], [[409, 'host_old'], 'Old Mac'], 'a host that does not say the capability is refused as host_old, with the computer\'s name');
    await OLD.poll();
    eq(OLD.ops(), [], 'and is sent nothing');
    const [hq] = (await get('/api/buildings')).body.buildings;
    const GH = makeHost('op_gail~pc', { addons: 1, name: 'Gail PC', headers: sign({ op: 'op_gail', name: 'Gail', role: 'guest', buildings: [hq.id] }) });
    hosts.push(GH);
    eq((await GH.register()).status, 200, 'a guest\'s host registers, saying it runs add-ons');
    eq(code(await post('/api/addons/read', { host_id: 'op_gail~pc', path: FOLDER })), [403, 'host_not_yours'], 'a guest\'s computer is refused: an owner cannot put a program on it');
    eq((await get('/api/addons')).body.can_add, [{ host_id: 'studio', name: 'Studio Mac' }], 'can_add lists neither the older host nor the guest\'s, whatever the guest\'s host said');
    await GH.poll();
    eq(GH.ops(), [], 'and the guest\'s host is sent nothing');
    // The same for one the service passes on as the owner's.
    const FAR = makeHost('far-mac', { addons: 1, lists: true, name: 'Far Mac', headers: sign() });
    hosts.push(FAR);
    eq((await FAR.register()).status, 200, 'the owner\'s own host, come through the service, registers saying it runs add-ons');
    eq((await get('/api/addons')).body.can_add.some((h) => h.host_id === 'far-mac'), false, 'and no add-on can be added on it');
    // What the board keeps of each host's word (hosts.addons), read from its file.
    const db = new Database(DB, { readonly: true });
    const kept = Object.fromEntries(db.prepare('SELECT host_id, addons FROM hosts').all().map((r) => [r.host_id, r.addons]));
    db.close();
    eq(kept, { studio: 1, 'old-mac': 0, 'op_gail~pc': 0, 'far-mac': 0 }, 'the capability is kept for the owner\'s host that said it, and never for a guest\'s, whatever it said');
  }

  console.log('\nadding it');
  {
    eq(code(await post('/api/addons/add', { host_id: 'studio', path: '/x/unread', floors: 'all' })), [409, 'addon_changed'], 'a folder that was not read first is not added: nobody was shown what it says');
    eq(H.ops('add'), [], 'and the host is not asked to copy it');
    for (const floors of [undefined, 'everywhere', ['alpha', 'no-such-floor'], [7]]) {
      const r = await post('/api/addons/add', { host_id: 'studio', path: FOLDER, floors });
      eq([code(r), r.body.field], [[400, 'bad_request'], 'floors'], `floors as ${JSON.stringify(floors) ?? 'nothing'}: bad_request`);
    }
    H.state.sample = { code: 'needs_setting', field: 'site' };
    const r = await post('/api/addons/add', { host_id: 'studio', path: FOLDER, floors: ['alpha', 'beta'] });
    eq(r.status, 200, 'read, then added to two floors');
    eq(Object.keys(r.body), ['id', 'name', 'version', 'description', 'author', 'icon', 'on', 'all_floors', 'floors', 'computer', 'host_id', 'says', 'settings', 'state', 'view'], 'the row has the contract\'s fields');
    eq([r.body.on, r.body.all_floors, r.body.floors, r.body.computer, r.body.host_id, r.body.state, r.body.view], [true, false, ['alpha', 'beta'], 'Studio Mac', 'studio', { code: 'needs_setting', field: 'site' }, { scope: 'floor' }], 'on, on its floors, on its computer, with the state its host said');
    eq(H.ops('add').map((p) => [p.path, p.expect_id]), [[FOLDER, 'sample']], 'the host was asked to copy that folder, and told the id that was read');
    eq(H.ops('sync').at(-1).addons, [{ id: 'sample', on: true, all_floors: false, floors: ['alpha', 'beta'], settings: {} }], 'and then told its rows: the add-on, on, its floors, its plain settings');
    eq((await get('/api/addons')).body.addons.map((a) => [a.id, a.state.code]), [['sample', 'needs_setting']], 'GET /api/addons lists it');
    // The host says, unasked, that a state changed.
    await H.send([{ type: 'addon-state', id: 'sample', state: { code: 'checking' } }]);
    eq((await get('/api/addons')).body.addons[0].state, { code: 'checking' }, 'a state the host says unasked is the row\'s state');
    await H.send([{ type: 'addon-state', id: 'sample', state: { code: 'needs_setting', field: 'site' } }]);
    await OLD.send([{ type: 'addon-state', id: 'sample', state: { code: 'ok' } }]);
    eq((await get('/api/addons')).body.addons[0].state, { code: 'needs_setting', field: 'site' }, 'and one said by a host it is not on is not');
    const ops = H.ops().length;
    await H.register(); await sleep(150);
    eq(H.ops().length, ops, 'the same run of the host registering again, with nothing changed, is not told its rows again');
    // The same name on another add-on.
    H.folders['/x/twin'] = sampleFolder({ id: 'twin', name: 'sample' });
    const taken = await post('/api/addons/read', { host_id: 'studio', path: '/x/twin' });
    eq([code(taken), taken.body.name], [[409, 'addon_name_taken'], 'sample'], 'another add-on with a name this board already has, in any capitals: addon_name_taken');
    // The folder changes between the read and the add.
    H.folders['/x/shift'] = sampleFolder({ id: 'shift', name: 'Shift' });
    await post('/api/addons/read', { host_id: 'studio', path: '/x/shift' });
    H.folders['/x/shift'] = sampleFolder({ id: 'shifted', name: 'Shift' });
    eq(code(await post('/api/addons/add', { host_id: 'studio', path: '/x/shift', floors: 'all' })), [409, 'addon_changed'], 'a folder whose id is not the one that was read: addon_changed');
    eq((await get('/api/addons')).body.addons.map((a) => a.id), ['sample'], 'and it is not added');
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
    await post('/api/addons/read', { host_id: 'studio', path: FOLDER });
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
    H.on.secret0 = H.on.secret;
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
    eq(v.body.init, { api: 1, addon: { id: 'sample', name: 'Sample', version: '1.0.0' }, floor: 'beta', floors: [{ id: 'beta', name: 'beta' }, { id: 'alpha', name: 'alpha' }], agent: null }, 'init names the add-on and only the floors it was added to');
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
    LS.index = { index: 1, addons: [ENTRY('jira'), ENTRY('Bad'), ENTRY('sample', '2.0.0', { name: 'Sample' }), ENTRY('future', '1.0.0', { compatibility: { orchestratinator: '>=99.0.0' }, icon: null, sites: [], server: false, tools: 0 }), ENTRY('jira', '3.0.0', { archive: 'x.tgz' })] };
    const r = await get('/api/addons/list');
    eq([r.status, r.cache, Object.keys(r.body)], [200, 'no-store', ['list', 'read_at']], 'GET /api/addons/list: 200, no-store, a list and when it was read');
    eq([LS.hits.length, LS.hits[0]?.method, LS.hits[0]?.url, LS.hits[0]?.headers['user-agent']], [1, 'GET', '/index.json', `appideas-orchestratinator/${PKG.version}`], 'the board read <base>/index.json once, as its own version');
    assert(Math.abs(Date.parse(r.body.read_at) - Date.now()) < 60_000, 'read_at is now', r.body.read_at);
    const [first, second, third] = [0, 1, 2].map((i) => r.body.list?.[i] ?? {});
    eq(r.body.list?.map((e) => e.id), ['jira', 'sample', 'future'], 'the entries in order, a bad one left out');
    eq(Object.keys(first), ['id', 'name', 'version', 'description', 'author', 'icon', 'sites', 'server', 'tools', 'view', 'needs', 'added', 'update', 'page'], 'an entry has the contract\'s fields, and no size, sum, path or archive');
    eq(first, { id: 'jira', name: 'Jira', version: '1.0.0', description: 'The jira add-on.', author: { name: 'APPideas' }, icon: `data:image/svg+xml;base64,${Buffer.from(ICON_OK).toString('base64')}`, sites: ['atlassian.net'], server: true, tools: 3, view: true, needs: null, added: null, update: false, page: 'https://github.com/appideasDOTcom/orchestratinator-add-ons/tree/main/add-ons/jira' },
      'one that is not added: its words, its icon as an address an image can draw, and its page, which is GitHub\'s whatever address the list is read from');
    eq([second.added, second.update], [{ version: '1.0.0', host_id: 'studio' }, false], 'one whose id is added from a folder: added, with its version and computer, and never an update');
    eq([third.needs, third.icon, third.sites], ['99.0.0', null, []], 'one that needs a later board says which');
    const again = await get('/api/addons/list');
    eq([LS.hits.length, again.body.read_at], [1, r.body.read_at], 'opened again inside its 10 minutes: the same read, and the list is not asked');
  }

  console.log('\na guest: refused on every route, and shown no field');
  {
    const [hq] = (await get('/api/buildings')).body.buildings;
    const gail = sign({ op: 'op_gail', name: 'Gail', role: 'guest', buildings: [hq.id] });
    const listHits = LS.hits.length;
    const eight = [
      ['GET', '/api/addons'], ['GET', '/api/addons/list'], ['POST', '/api/addons/read', { host_id: 'studio', list: 'jira' }], ['POST', '/api/addons/add', { host_id: 'studio', list: 'jira', floors: 'all' }], ['POST', '/api/addons/read', { host_id: 'studio', path: FOLDER }], ['POST', '/api/addons/add', { host_id: 'studio', path: FOLDER, floors: 'all' }],
      ['POST', '/api/addons/set', { id: 'sample', on: false }], ['POST', '/api/addons/check', { id: 'sample' }], ['POST', '/api/addons/remove', { id: 'sample' }],
      ['GET', '/api/addons/view?id=sample'], ['POST', '/api/addons/call', { id: 'sample', tool: 'search', arguments: {} }],
    ];
    const before = H.ops().filter((p) => p.op !== 'check').length;
    for (const [method, path, body] of eight) {
      const r = await api(method, path, body, gail);
      eq([r.status, r.body?.code], [403, 'relay_guest_scope'], `a guest's ${method} ${path.split('?')[0]}: 403 relay_guest_scope`);
      const o = await api(method === 'GET' ? 'GET' : 'POST', method === 'GET' ? path : '/api/addons/check', method === 'GET' ? undefined : { id: 'sample' }, sign());
      assert(o.status === 200, `(and the owner relayed is answered there: ${o.status})`);
    }
    const door = await fetch(`${B}/api/host/addon-secret`, { method: 'POST', headers: { ...HOSTKEY, ...gail }, body: JSON.stringify({ host_id: 'op_gail~pc', take: 'x' }) });
    eq([door.status, (await door.json()).code], [403, 'relay_guest_scope'], 'a guest\'s host at the door for sensitive values: 403 relay_guest_scope');
    const row = (await get('/api/addons')).body.addons[0];
    eq([row.on, row.id, H.ops().filter((p) => p.op !== 'check').length], [true, 'sample', before], 'and nothing a guest sent changed the add-on or reached its host');
    eq(LS.hits.length, listHits, 'nor the list');
    const gf = (await get('/api/floor', gail)).body;
    const gd = gf.channels.find((c) => c.channel === 'alpha')?.desks.find((d) => d.agent === 'dev');
    eq(['addons' in gf, gd?.permission?.tool, 'addon' in (gd?.permission ?? {}), [...shape(gf)].filter((k) => /addon/i.test(k))], [false, 'mcp__addon-sample__search', false, []], 'a guest\'s /api/floor has no addons, and the prompt it is shown has its tool and no addon');
    await H.send([{ type: 'ask', channel: 'alpha', agent: 'dev', request_id: 'rq-3', gone: true }]);
  }

  console.log('\nreplacing it: the same folder keeps its sensitive values, another folder loses them');
  {
    // The same folder, a new version with a setting renamed and one added.
    H.folders[FOLDER] = sampleFolder({ version: '1.1.0', user_config: { site: { type: 'string', title: 'Site', required: true }, token: { type: 'string', title: 'Token', sensitive: true, required: true }, project: { type: 'string', title: 'Project' } }, server: { ...MAN().server, mcp_config: { env: { SITE: '${user_config.site}' } } } });
    const rd = await post('/api/addons/read', { host_id: 'studio', path: FOLDER });
    eq([rd.body.replaces, rd.body.settings.map((s) => [s.key, s.set])], [{ version: '1.0.0', same_source: true, says: [{ kind: 'program' }, { kind: 'tools' }, { kind: 'site', host: 'example.com' }, { kind: 'window' }] }, [['site', true], ['token', true], ['project', false]]], 'a read of a folder whose id is added says what it replaces, from the same source, what the added one asks for, and what will be kept');
    const rp = await post('/api/addons/add', { host_id: 'studio', path: FOLDER, floors: ['gamma'] });
    eq([rp.status, rp.body.version, rp.body.floors, rp.body.settings.map((s) => [s.key, s.set, s.value])], [200, '1.1.0', ['beta', 'alpha'], [['site', true, 'northwind.example.com'], ['token', true, undefined], ['project', false, null]]], 'replaced from the same folder: its floors and plain settings are kept, a key the new version dropped is gone, and the sensitive value is still set');
    eq((await get('/api/addons')).body.addons.length, 1, 'and it is still one row');
    // Another folder that claims the id.
    const OTHER = '/Users/someone/Downloads/sample';
    H.folders[OTHER] = sampleFolder({ version: '9.9.9' });
    const rd2 = await post('/api/addons/read', { host_id: 'studio', path: OTHER });
    eq([rd2.body.replaces, rd2.body.settings.find((s) => s.key === 'token').set], [{ version: '1.1.0', same_source: false, says: [{ kind: 'program' }, { kind: 'tools' }, { kind: 'site', host: 'example.com' }, { kind: 'window' }] }, false], 'a read of another folder with that id says it is another source, and that the sensitive value will not be kept');
    const rp2 = await post('/api/addons/add', { host_id: 'studio', path: OTHER });
    eq([rp2.status, rp2.body.version, rp2.body.settings.map((s) => [s.key, s.set])], [200, '9.9.9', [['site', true], ['token', false], ['limit', false]]], 'replaced from another folder: the sensitive value is dropped, and the plain ones are kept');
    // A host that says "same" for a folder the row was not added from.
    await post('/api/addons/set', { id: 'sample', settings: { token: SECRET } });
    eq((await get('/api/addons')).body.addons[0].settings[1].set, true, '(the value is set again)');
    const THIRD = '/tmp/claims-the-id';
    H.folders[THIRD] = sampleFolder({ version: '9.9.10' });
    H.on.add0 = H.on.add;
    H.on.add = (p) => ({ ...H.on.add0(p), same_source: true, dropped: [] });
    await post('/api/addons/read', { host_id: 'studio', path: THIRD });
    const forgets = H.ops('forget').length;
    const rp3 = await post('/api/addons/add', { host_id: 'studio', path: THIRD });
    H.on.add = H.on.add0;
    eq([rp3.body.settings[1].set, H.ops('forget').slice(forgets).map((p) => [p.id, p.keys ?? null])], [false, [['sample', null]]], 'a host that says "same source" of a folder the row did not come from is not believed: the value is dropped, and that host is told to forget every key');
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
    H.folders['/x/board-view'] = { manifest: MAN({ id: 'panel', name: 'Panel', sites: undefined, user_config: undefined, server: undefined, icon: undefined, view: { entry_point: 'view.html', scope: 'board' } }), view: '<p>panel</p>' };
    await post('/api/addons/read', { host_id: 'studio', path: '/x/board-view' });
    const a = await post('/api/addons/add', { host_id: 'studio', path: '/x/board-view' });
    eq([a.status, a.body.icon, a.body.says, a.body.settings, a.body.floors, a.body.view], [200, null, [{ kind: 'window' }], [], [], { scope: 'board' }], 'a view alone, for the whole board, is added with no floors named, no icon and no settings');
    await post('/api/addons/check', { id: 'panel' });
    const panel = (await get('/api/addons')).body.addons.find((x) => x.id === 'panel');
    eq([panel.state.code, panel.floors, 'needs_floor' in panel], ['ok', [], false], 'and, working on no floor, it needs none: a view for the whole board with no tools has no use for one');
    eq((await get('/api/addons/view?id=panel')).body.init.floors, [], 'and its view is told no floor\'s name');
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
    // A floor renamed: the add-on follows it.
    H.folders['/x/floor-view'] = { manifest: MAN({ id: 'lane', name: 'Lane', sites: undefined, user_config: undefined, server: undefined, icon: undefined }), view: '<p>lane</p>' };
    await post('/api/addons/read', { host_id: 'studio', path: '/x/floor-view' });
    await post('/api/addons/add', { host_id: 'studio', path: '/x/floor-view', floors: ['gamma'] });
    const rn = await post('/api/admin/rename/floor', { channel: 'gamma', to: 'delta' });
    const lane = (await get('/api/addons')).body.addons.find((x2) => x2.id === 'lane');
    assert(rn.status !== 200 || JSON.stringify(lane.floors) === '["delta"]', 'an add-on on a floor that is renamed is on the floor by its new id', `rename ${rn.status} ${JSON.stringify(rn.body).slice(0, 120)}; floors ${JSON.stringify(lane.floors)}`);
    eq(rn.status, 200, '(the floor was renamed)');
  }

  console.log('\nthe public list: reading one of its add-ons');
  const J = (version = '1.0.0', over = {}) => ({ manifest: MAN({ id: 'jira', name: 'Jira', version, ...over }), icon: ICON, view: VIEW });
  const SAYS = [{ kind: 'program' }, { kind: 'tools' }, { kind: 'site', host: 'example.com' }, { kind: 'window' }];
  const ASKED = { id: 'jira', version: '1.0.0', size: 4096, sha256: 'a'.repeat(64) };
  const listed = async () => (await get('/api/addons/list')).body?.list ?? [];
  const H2 = makeHost('laptop', { name: 'Laptop', lists: true });
  hosts.push(H2);
  {
    // (the board restarted above: it holds no copy of the index)
    LS.index = { index: 1, addons: [ENTRY('jira'), ENTRY('future', '1.0.0', { compatibility: { orchestratinator: '>=99.0.0' } }), ENTRY('twin', '1.0.0', { name: 'panel' })] };
    H.listed.jira = J();
    let hits = LS.hits.length;
    let reads = H.ops('read').length;
    const old = await post('/api/addons/read', { host_id: 'studio', list: 'jira' });
    eq([code(old), old.body.computer, LS.hits.length - hits, H.ops('read').length - reads], [[409, 'host_old'], 'Studio Mac', 0, 0], 'a host that says `addons: 1` and not `addons_list`: 409 host_old with its name, and neither the list nor the host is asked');
    eq(code(await post('/api/addons/add', { host_id: 'studio', list: 'jira', floors: 'all' })), [409, 'host_old'], 'and the same for an add');
    eq((await get('/api/addons')).body.can_add.find((h) => h.host_id === 'studio'), { host_id: 'studio', name: 'Studio Mac' }, 'can_add says nothing of the list for that host');
    H.lists = true;
    await H.register();
    await H2.register(); H2.run();
    eq((await get('/api/addons')).body.can_add.filter((h) => h.host_id === 'studio' || h.host_id === 'laptop').map((h) => [h.host_id, h.list]).sort(), [['laptop', true], ['studio', true]], 'and `list: true` once each says `addons_list`: a page draws the list\'s Add only for such a computer');
    eq([(await post('/api/addons/read', { host_id: 'studio', list: 'Jira/../x' })).body, (await post('/api/addons/read', { host_id: 'studio', list: 7 })).body?.field, (await post('/api/addons/read', { list: 'jira' })).body?.field], [{ error: 'bad_request', code: 'bad_request', field: 'list' }, 'list', 'host_id'], '`list` that is not an id is 400 bad_request, and so is a new one with no computer named');
    // What the request says of the entry is not what the host is told.
    const r = await post('/api/addons/read', { host_id: 'studio', list: 'jira', url: 'http://198.51.100.7/jira.tgz', path: '/etc', version: '6.6.6', size: 1, sha256: 'f'.repeat(64), archive: 'x.tgz' });
    eq([r.status, Object.keys(r.body ?? {})], [200, ['id', 'name', 'version', 'description', 'author', 'icon', 'says', 'settings', 'view', 'replaces', 'host_id', 'computer']], 'POST /api/addons/read with `list`: a folder\'s answer, and which computer fetched it');
    eq([r.body.id, r.body.version, r.body.says, r.body.replaces, r.body.host_id, r.body.computer, LS.hits.length - hits], ['jira', '1.0.0', SAYS, null, 'studio', 'Studio Mac', 1], 'what the archive\'s own manifest says, from the computer asked; the index was read once for it');
    const told = H.ops('read').at(-1);
    eq([Object.keys(told ?? {}).sort(), told?.list], [['list', 'op', 'req'], ASKED], 'the host is told the id, version, size and sha256 of the board\'s own copy of the index, and nothing the request said: no address, no path');

    console.log('\nthe public list: each refusal');
    hits = LS.hits.length; reads = H.ops('read').length;
    const gone = await post('/api/addons/read', { host_id: 'studio', list: 'nope' });
    eq([code(gone), LS.hits.length - hits, H.ops('read').length - reads], [[409, 'list_gone'], 1, 0], 'an id the list does not hold: the index is read again for this ask, then 409 list_gone, and no host is asked');
    await listed();
    eq(LS.hits.length - hits, 2, 'and the board let its copy go: the list opened next is read again');
    for (const [codeSaid, detail, computer] of [['list_mismatch', 'The download does not have the sha256 the list gives.', undefined], ['list_unreachable', 'The list answered 404.', 'Studio Mac']]) {
      H.listed.jira = () => ({ ok: false, error: codeSaid, detail });
      hits = LS.hits.length;
      const no = await post('/api/addons/read', { host_id: 'studio', list: 'jira' });
      eq([code(no), no.body.detail, no.body.computer, LS.hits.length - hits], [[409, codeSaid], detail, computer, 0], `the host answers ${codeSaid}: 409 ${codeSaid}${computer ? ', with the computer that could not fetch it' : ', and no computer named'}`);
      await listed();
      eq(LS.hits.length - hits, 1, 'and the copy is let go');
    }
    H.listed.jira = J('1.0.1');
    hits = LS.hits.length;
    eq([code(await post('/api/addons/read', { host_id: 'studio', list: 'jira' })), (await listed()).length, LS.hits.length - hits], [[409, 'list_mismatch'], 3, 1], 'an archive whose manifest says another version than the list: list_mismatch, and the copy is let go');
    H.listed.jira = { manifest: { ...MAN({ id: 'jira', name: 'Jira' }), name: x(30) }, icon: ICON, view: VIEW };
    eq(code(await post('/api/addons/read', { host_id: 'studio', list: 'jira' })), [409, 'addon_invalid'], 'an archive whose manifest is not in order: addon_invalid, as a folder\'s');
    H.listed.jira = () => ({ ok: false, error: 'addon_host_cannot', detail: 'this host has no folder of its own to fetch into' });
    eq(code(await post('/api/addons/read', { host_id: 'studio', list: 'jira' })), [409, 'addon_host_cannot'], 'and any refusal a folder has is sent on as it is');
    // The board's own two reasons, before anything is fetched.
    reads = H.ops('read').length;
    const future = await post('/api/addons/read', { host_id: 'studio', list: 'future' });
    const twin = await post('/api/addons/read', { host_id: 'studio', list: 'twin' });
    eq([code(future), future.body.needs, code(twin), twin.body.name, H.ops('read').length - reads], [[409, 'addon_needs_board'], '99.0.0', [409, 'addon_name_taken'], 'panel', 0], 'one that needs a later board, and one named as an added one is: refused from the entry, and nothing is fetched');
    // The list cannot be read when one is asked for.
    await post('/api/addons/read', { host_id: 'studio', list: 'nope' });   // (lets the copy go)
    LS.mode = 503;
    const down1 = await post('/api/addons/read', { host_id: 'studio', list: 'jira' });
    const shut = await get('/api/addons/list');
    eq([code(down1), 'computer' in down1.body, shut.status, shut.body], [[409, 'list_unreachable'], false, 200, { list: null, code: 'list_unreachable' }], 'the board cannot reach the list: the read is 409 list_unreachable with no computer (it is not a host\'s), and the list itself is a 200 that says so');
    LS.mode = 'ok'; LS.body = 'not an index';
    eq([code(await post('/api/addons/read', { host_id: 'studio', list: 'jira' })), (await get('/api/addons/list')).body], [[409, 'list_invalid'], { list: null, code: 'list_invalid' }], 'and a list that is not one: list_invalid, both ways');
    LS.body = null;
    eq(code(await post('/api/addons/add', { host_id: 'studio', list: 'future' })), [409, 'addon_changed'], 'an add of one that was never read: 409 addon_changed');

    console.log('\nthe public list: adding it, and an update');
    H.listed.jira = J();
    await post('/api/addons/read', { host_id: 'studio', list: 'jira' });
    // What the host copied in is not the version that was read and shown.
    H.listed.jira = J('1.0.5');
    const moved = await post('/api/addons/add', { host_id: 'studio', list: 'jira', floors: ['alpha'] });
    eq([code(moved), (await get('/api/addons')).body.addons.some((a) => a.id === 'jira'), await waitFor(() => H.ops('remove').at(-1)?.id ?? null)], [[409, 'addon_changed'], false, 'jira'], 'an add that comes back as another version than the one read: 409 addon_changed, no row, and the host is told to take its copy away');
    H.listed.jira = J();
    await post('/api/addons/read', { host_id: 'studio', list: 'jira' });
    const added = await post('/api/addons/add', { host_id: 'studio', list: 'jira', floors: ['alpha'], url: 'http://198.51.100.7/jira.tgz', path: '/etc' });
    eq([added.status, added.body.id, added.body.version, added.body.host_id, added.body.floors], [200, 'jira', '1.0.0', 'studio', ['alpha']], 'POST /api/addons/add with `list`: the row, as a folder\'s');
    const toldAdd = H.ops('add').at(-1);
    eq([Object.keys(toldAdd ?? {}).sort(), toldAdd?.list, toldAdd?.expect_id], [['expect_id', 'list', 'op', 'req'], ASKED, 'jira'], 'the host is told to add the entry that was read, by the board\'s own four words for it, and no path');
    const ro = new Database(DB, { readonly: true });
    eq(ro.prepare('SELECT source FROM addons WHERE id = ?').get('jira')?.source, 'list:jira', 'its source is kept as list:<id>');
    ro.close();
    eq((await listed()).find((e) => e.id === 'jira'), { ...(await listed()).find((e) => e.id === 'jira'), added: { version: '1.0.0', host_id: 'studio' }, update: false }, 'the list says it is added, at the list\'s own version: no update');
    await post('/api/addons/set', { id: 'jira', settings: { site: 'northwind.example.com', token: SECRET } });
    eq((await get('/api/addons')).body.addons.find((a) => a.id === 'jira')?.settings.map((s2) => [s2.key, s2.set]), [['site', true], ['token', true], ['limit', false]], '(a plain and a sensitive setting are saved)');
    // A later version is published.
    LS.index.addons[0] = ENTRY('jira', '1.1.0', { size: 5000, sha256: 'b'.repeat(64) });
    hits = LS.hits.length;
    eq([(await listed()).find((e) => e.id === 'jira')?.update, LS.hits.length - hits], [false, 0], 'inside the board\'s 10 minutes the list is not asked, so the update is not known yet');
    const jiraRow = async () => (await get('/api/addons')).body.addons.find((x) => x.id === 'jira');
    eq(['update' in (await jiraRow()), LS.hits.length - hits], [false, 0], 'and its row in Settings says nothing of one, and asks the list nothing');
    await post('/api/addons/read', { host_id: 'studio', list: 'nope' });   // (lets the copy go)
    const offered = (await listed()).find((e) => e.id === 'jira');
    eq([offered?.version, offered?.added, offered?.update], ['1.1.0', { version: '1.0.0', host_id: 'studio' }, true], 'once the list is read again: an update, for the one added from the list');
    hits = LS.hits.length;
    eq([(await jiraRow())?.update, LS.hits.length - hits], ['1.1.0', 0], 'its row in Settings names the version, from the board\'s last read of the list: the row asks the list nothing');
    // Neither offers a press that would be refused.
    H.lists = false; await H.register();
    eq([(await listed()).find((e) => e.id === 'jira')?.update, 'update' in (await jiraRow())], [false, false], 'while the computer it is on does not fetch from the list: no update on the list\'s row, none on its row in Settings');
    H.lists = true; await H.register();
    LS.index.addons[0] = ENTRY('jira', '1.1.0', { size: 5000, sha256: 'b'.repeat(64), compatibility: { orchestratinator: '>=99.0.0' } });
    await post('/api/addons/read', { host_id: 'studio', list: 'nope' });   // (lets the copy go)
    const tooNew = (await listed()).find((e) => e.id === 'jira');
    eq([tooNew?.needs, tooNew?.added?.version, tooNew?.update, 'update' in (await jiraRow())], ['99.0.0', '1.0.0', false, false], 'a newer version this board is too old for: added, what it needs, and no update in either place');
    LS.index.addons[0] = ENTRY('jira', '1.1.0', { size: 5000, sha256: 'b'.repeat(64) });
    await post('/api/addons/read', { host_id: 'studio', list: 'nope' });   // (lets the copy go)
    eq([(await listed()).find((e) => e.id === 'jira')?.update, (await jiraRow())?.update], [true, '1.1.0'], '(and with the list as it was, the update is back in both)');
    // The update is read by the computer the add-on is on, whatever is named.
    H.listed.jira = J('1.1.0', { sites: ['example.com', 'atlassian.net'] });
    H2.listed.jira = J('1.1.0');
    const up1 = await post('/api/addons/read', { id: 'jira', list: 'jira', host_id: 'laptop' });
    eq([up1.status, up1.body.host_id, up1.body.computer, H2.ops('read').length, H.ops('read').at(-1)?.list], [200, 'studio', 'Studio Mac', 0, { id: 'jira', version: '1.1.0', size: 5000, sha256: 'b'.repeat(64) }], 'POST /api/addons/read { id, list } naming another computer: it goes to the one the add-on is on, and the answer names that one');
    eq([up1.body.replaces, up1.body.says?.filter((s2) => s2.kind === 'site').map((s2) => s2.host), up1.body.settings?.map((s2) => [s2.key, s2.set])], [{ version: '1.0.0', same_source: true, says: SAYS }, ['example.com', 'atlassian.net'], [['site', true], ['token', true], ['limit', false]]],
      'it says what it replaces, what the added one asks for beside what this one does, and that the sensitive value will be kept');
    const up2 = await post('/api/addons/read', { id: 'jira', list: 'jira' });
    eq([up2.status, up2.body.host_id], [200, 'studio'], 'with no computer named at all it is the same');
    eq([(await post('/api/addons/read', { id: 'jira', list: 'future', host_id: 'studio' })).body, code(await post('/api/addons/read', { id: 'ghost', list: 'ghost', host_id: 'studio' }))], [{ error: 'bad_request', code: 'bad_request', field: 'id' }, [404, 'addon_unknown']], '`id` that is not `list` is 400, and one that is not added 404 addon_unknown');
    const forgets = H.ops('forget').length;
    const up3 = await post('/api/addons/add', { list: 'jira', host_id: 'laptop' });
    const rowNow = (await get('/api/addons')).body.addons.find((a) => a.id === 'jira');
    eq([up3.status, up3.body.version, up3.body.host_id, up3.body.floors, rowNow?.settings.map((s2) => [s2.key, s2.set, s2.value]), H2.ops('add').length, H.ops('forget').length - forgets], [200, '1.1.0', 'studio', ['alpha'], [['site', true, 'northwind.example.com'], ['token', true, undefined], ['limit', false, 10]], 0, 0],
      'the update is added on that computer: one row still, its floors and plain setting kept, and its sensitive value still set (a later version from the list is the same source)');
    const after = (await listed()).find((e) => e.id === 'jira');
    eq([after?.added, after?.update], [{ version: '1.1.0', host_id: 'studio' }, false], 'and the list has no update for it');
    eq('update' in (await jiraRow()), false, 'nor has its row in Settings');
    eq((await jiraRow()).listed, true, 'a row added from the list says so (listed), which is how "Add again…" knows to download it');

    console.log('\nthe public list: the same id from a folder, and the other way round');
    H.folders['/x/jira'] = J('0.9.0');
    const rf = await post('/api/addons/read', { host_id: 'studio', path: '/x/jira' });
    eq([rf.body.replaces, rf.body.settings?.find((s2) => s2.key === 'token')?.set], [{ version: '1.1.0', same_source: false, says: [...SAYS.slice(0, 3), { kind: 'site', host: 'atlassian.net' }, SAYS[3]] }, false], 'a folder that holds the id of one added from the list is another source: its read says the sensitive value will not be kept');
    const af = await post('/api/addons/add', { host_id: 'studio', path: '/x/jira' });
    eq([af.status, af.body.version, af.body.settings?.map((s2) => [s2.key, s2.set])], [200, '0.9.0', [['site', true], ['token', false], ['limit', false]]], 'replaced from the folder: the sensitive value is dropped');
    const folders = (await listed()).find((e) => e.id === 'jira');
    eq([folders?.added, folders?.update], [{ version: '0.9.0', host_id: 'studio' }, false], 'the list shows it added, and offers no update over a folder\'s copy, older as it is');
    eq('listed' in (await get('/api/addons')).body.addons.find((x) => x.id === folders.id), false, 'and one added from a folder has no `listed`, though the list has one of its id');
    // One added from a folder is not on a computer by the list's word: a list read goes where it is asked.
    const lr = await post('/api/addons/read', { host_id: 'laptop', list: 'jira' });
    eq([lr.status, lr.body.host_id, lr.body.computer, H2.ops('read').length, lr.body.replaces?.same_source], [200, 'laptop', 'Laptop', 1, false], 'a list read of one that was added from a folder goes to the computer the request names');
    await post('/api/addons/set', { id: 'jira', settings: { token: SECRET2 } });
    eq((await get('/api/addons')).body.addons.find((a) => a.id === 'jira')?.settings[1].set, true, '(the value is set again)');
    const back = await post('/api/addons/read', { host_id: 'studio', list: 'jira' });
    eq([back.body.replaces?.same_source, back.body.settings?.find((s2) => s2.key === 'token')?.set], [false, false], 'and the list\'s over the folder\'s is another source too');
    const ab = await post('/api/addons/add', { host_id: 'studio', list: 'jira' });
    eq([ab.status, ab.body.version, ab.body.settings?.find((s2) => s2.key === 'token')?.set], [200, '1.1.0', false], 'replaced from the list: the sensitive value given to the folder\'s program is dropped');
    await post('/api/addons/remove', { id: 'jira' });
    eq((await listed()).find((e) => e.id === 'jira')?.added, null, 'removed, the list shows it as not added');
    // What a host said of the list is on its row, so a board that restarts still knows it.
    for (const x2 of [H, H2]) await x2.stop();
    await down(srv);
    srv = start();
    assert(await up(), '(the board restarted, and no host has registered with it since)');
    const asked = H.ops('read').length;
    const first = await post('/api/addons/read', { host_id: 'studio', list: 'jira' });
    eq([code(first), H.ops('read').length - asked], [[504, 'addon_host_silent'], 0], 'a board that has restarted still knows the host fetches from the list: the read is put to it (and here nobody takes it), not refused as host_old');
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
    H.listed.jira = J();
    eq(code(await post('/api/addons/read', { host_id: 'studio', list: 'jira' })), [200, null], '(one of the list\'s is read)');
    const put = await post('/api/addons/add', { host_id: 'studio', list: 'jira', floors: ['alpha'] });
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
    const pressed = await post('/api/addons/read', { id: 'jira', list: 'jira', host_id: 'studio' });
    eq([code(pressed), 'update' in (await jiraNow()), saved()], [[409, 'list_gone'], false, null], 'an update pressed after its add-on left the list: list_gone, the row offers nothing, and nothing of that read is kept');
    await post('/api/addons/remove', { id: 'jira' });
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
