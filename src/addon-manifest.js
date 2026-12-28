/**
 * An add-on's manifest (addon.json, manifest_version 1): the one place its
 * rules are checked (contract board.addons, "addon.json", "the folder" and
 * "the connector > its tools").
 *
 * This file has no imports and reads nothing but its arguments, because it
 * is carried twice: the board's copy is src/addon-manifest.js and the host's
 * is host/addon-manifest.js, byte for byte (the host has no dependencies
 * and is packed without src/). Change one, copy it to the other; smoke holds
 * the two equal. Two readers that each wrote the rules out would agree until
 * the day one of them was edited, and the host would then hand a desk a
 * connector the board had refused.
 *
 * Every fault is one plain sentence, and validateManifest gives the first
 * one only: an author fixes one thing and reads the next.
 */

export const MANIFEST_VERSION = 1;

const MB = 1024 * 1024;
const LIMITS = {
  connector: 4 * MB, view: 4 * MB, icon: 20 * 1024,
  id: 24, name: 40, description: 160, author: 40, sites: 4, settings: 8, key: 64,
  title: 24, settingDescription: 120, options: 12, option: 40, value: 500, helpLabel: 30,
  tools: 40, tool: 40, unless: 8, env: 16, envValue: 500, url: 300, file: 64,
  scopes: 24, scope: 100,
};

const ID = /^[a-z][a-z0-9-]{0,23}$/;
/** A device's name on Windows, alone or before an ending: no file or folder there, so none anywhere. */
const DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;
const VERSION = /^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$/;
const KEY = /^[A-Za-z0-9_-]{1,64}$/;
const TOOL = /^[a-z0-9_]{1,40}$/;
// A service names its own tools and an add-on's author cannot rename them,
// so a remote server's may have upper case letters and hyphens too.
const REMOTE_TOOL = /^[A-Za-z0-9_-]{1,40}$/;
/** An argument of a tool, as its input schema names it. */
const ARGUMENT = /^[A-Za-z0-9_-]{1,64}$/;
/** A scope token (RFC 6749, section 3.3): printable ASCII with no space, quote or backslash. */
const SCOPE = /^[\x21\x23-\x5b\x5d-\x7e]{1,100}$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const REF = /\$\{user_config\.([^}]*)\}/g;
const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/;
/**
 * Characters nobody sees, in a line of text the board draws: the ones that
 * turn the direction of writing, those with no width, blank fillers and tags. With one in
 * it a name draws the same as another add-on's and is not the same name.
 * The two joiners are letters' business in Arabic and Indic scripts and hold
 * emoji together, so they are refused only beside a letter, a digit, a mark
 * or a space of the scripts that never use them, and at either end; a tag,
 * only outside a flag.
 */
const HIDDEN = /[\p{Bidi_Control}\u00ad\u034f\u115f\u1160\u180e\u200b\u2060-\u2064\u3164\ufeff\uffa0]|(?:^|[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}\p{P}\p{Z}])[\u200c\u200d]|[\u200c\u200d](?:$|[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}\p{P}\p{Z}])|(?<![\u{1f3f4}\u{e0020}-\u{e007f}])[\u{e0000}-\u{e007f}]/u;

/** What a view may read of the board's (`reads`). The list is the board's and only grows. */
export const READS = ['work'];
/** What a connector may be told of (`events`). The list is the board's and only grows; an add-on cannot add to it. */
export const EVENTS = ['work.started', 'work.ended', 'ask.opened', 'ask.closed'];
/** The first version that knows `reads`, `storage` and `events`. */
const NEEDS_FROM = [0, 20, 3];

/**
 * Names a connector's environment may not set. The host starts a connector
 * with Node's permission flags and nothing of the person's environment, and
 * each of these would undo that from inside the manifest: NODE_OPTIONS adds
 * flags to the command line the host wrote (--allow-fs-read=*, a preload),
 * the loader's variables put a library into the process before Node runs,
 * OPENSSL_CONF names a file of engines to load, and the certificate ones
 * choose whom TLS trusts, which the contract says a connector is not given.
 * By prefix, so a variable a later Node or loader adds is refused too.
 */
const ENV_REFUSED = /^(NODE_|LD_|DYLD_|ELECTRON_|OPENSSL_|SSL_CERT_)/i;

/** SPDX ids of licences that may be combined with GPL-3.0 work: the public list's rule (strictFaults). */
const GPL_COMPATIBLE = [
  'GPL-3.0-only', 'GPL-3.0-or-later', 'GPL-2.0-or-later', 'AGPL-3.0-only', 'AGPL-3.0-or-later',
  'LGPL-2.1-only', 'LGPL-2.1-or-later', 'LGPL-3.0-only', 'LGPL-3.0-or-later',
  'Apache-2.0', 'MIT', 'MIT-0', 'ISC', '0BSD', 'BSD-2-Clause', 'BSD-3-Clause', 'MPL-2.0',
  'Unlicense', 'CC0-1.0', 'Zlib', 'BSL-1.0', 'Artistic-2.0',
];

const KNOWN = {
  '': ['manifest_version', 'id', 'name', 'version', 'description', 'author', 'license', 'icon', 'compatibility', 'sites', 'shared_floors', 'user_config', 'server', 'view', 'reads', 'storage', 'events'],
  author: ['name', 'url'],
  compatibility: ['orchestratinator'],
  setting: ['type', 'title', 'description', 'required', 'default', 'options', 'sensitive', 'help_url', 'help_label'],
  server: ['type', 'entry_point', 'mcp_config', 'tools', 'everyday', 'check_tool'],
  remote: ['type', 'url', 'scopes', 'tools', 'everyday'],
  mcp_config: ['env'],
  view: ['entry_point', 'scope'],
};

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
/** Characters as a person counts them: an emoji is one, not two. */
const count = (s) => [...s].length;

/** A line of text the board draws: trimmed, with a character on it, no line break or control character, `max` at most. */
function line(v, what, max, { required = true, held = false } = {}) {
  if (v === undefined || v === null) return required ? { fault: `${what} is missing.` } : { value: undefined };
  if (typeof v !== 'string') return { fault: `${what} is not text.` };
  const s = v.trim();
  if (!s) return { fault: `${what} is empty.` };
  if (CONTROL.test(s)) return { fault: `${what} has a line break or a control character in it.` };
  if (!held && HIDDEN.test(s)) return { fault: `${what} has a hidden character in it.` };
  if (count(s) > max) return { fault: `${what} is longer than ${max} characters.` };
  return { value: s };
}

/** An https address, as written. */
function httpsUrl(v, what) {
  if (typeof v !== 'string' || !v.trim()) return { fault: `${what} is not an address.` };
  const s = v.trim();
  if (s.length > LIMITS.url) return { fault: `${what} is longer than ${LIMITS.url} characters.` };
  let u = null;
  try { u = new URL(s); } catch { /* said below */ }
  if (!u || u.protocol !== 'https:' || !hostOfSite(u.hostname) || u.username || u.password) return { fault: `${what} is not an https address.` };
  return { value: s };
}

/**
 * The address of a service's own MCP server: https, with no user or
 * fragment, at a host `sites` covers. It may have a query: a service can
 * take which tools it lists from one. `local` lets http://127.0.0.1 through
 * for a suite's stand-in; the caller says it from its own environment, since
 * this file reads nothing but its arguments, and nothing in a manifest can.
 */
function remoteUrl(v, sites, local) {
  const what = 'server.url';
  if (v === undefined || v === null) return { fault: `${what} is missing.` };
  if (local && typeof v === 'string' && /^http:\/\/127\.0\.0\.1(:[0-9]{1,5})?([/?][^#\s]*)?$/.test(v)) return { value: v };
  const url = httpsUrl(v, what);
  if (url.fault) return url;
  // By the text and not URL.hash, which is empty for a "#" with nothing after it.
  if (url.value.includes('#')) return { fault: `${what} has a fragment in it.` };
  const { hostname } = new URL(url.value);
  if (!sites.some((s) => siteCovers(s, hostname))) return { fault: `${what} is at ${hostname}, which sites does not name.` };
  return url;
}

/** A file's name in the add-on's own folder: no folder in it, ending as `ends` says, and not one of a device's on Windows (`nul`, `CON.js`), which is no file there. */
function fileName(v, what, ends, held) {
  if (typeof v !== 'string' || !v) return { fault: `${what} is missing.` };
  if (v.length > LIMITS.file || !/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(v) || v.includes('..') || (!held && DEVICE.test(v))) {
    return { fault: `${what} is not the name of a file in the add-on's own folder.` };
  }
  if (!ends.some((e) => v.toLowerCase().endsWith(e))) return { fault: `${what} does not end in ${ends.join(', ').replace(/, ([^,]*)$/, ' or $1')}.` };
  return { value: v };
}

/**
 * A full host name of two labels or more, in lower case, or null: a domain
 * ("atlassian.net") or one host under it ("api.atlassian.com"), never a bare
 * ending ("com"), an address in numbers, or anything with a scheme, a port
 * or a path on it. Also what a check's `host` is read through.
 */
export function hostOfSite(text) {
  if (typeof text !== 'string') return null;
  const s = text.trim().toLowerCase();
  if (!s || s.length > 253) return null;
  const labels = s.split('.');
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l))) return null;
  // An ending in digits alone is an IP address, not a name.
  if (/^[0-9]+$/.test(labels[labels.length - 1])) return null;
  return s;
}

/** Whether a manifest's site covers a host: itself and everything under it. */
export function siteCovers(site, host) {
  const s = hostOfSite(site);
  const h = hostOfSite(host);
  return !!s && !!h && (h === s || h.endsWith(`.${s}`));
}

function settingOf(key, v, held) {
  const what = `user_config.${key}`;
  if (!isObject(v)) return { fault: `${what} is not an object.` };
  if (!['string', 'number', 'boolean'].includes(v.type)) return { fault: `${what}.type is not "string", "number" or "boolean".` };
  const out = { type: v.type };
  const title = line(v.title, `${what}.title`, LIMITS.title, { held });
  if (title.fault) return title;
  out.title = title.value;
  const description = line(v.description, `${what}.description`, LIMITS.settingDescription, { required: false, held });
  if (description.fault) return description;
  if (description.value !== undefined) out.description = description.value;
  for (const flag of ['required', 'sensitive']) {
    if (v[flag] !== undefined && typeof v[flag] !== 'boolean') return { fault: `${what}.${flag} is not true or false.` };
    out[flag] = v[flag] === true;
  }
  if (v.options !== undefined) {
    if (v.type !== 'string') return { fault: `${what}.options is on a setting that is not a "string".` };
    if (!Array.isArray(v.options) || !v.options.length) return { fault: `${what}.options is not a list of choices.` };
    if (v.options.length > LIMITS.options) return { fault: `${what}.options has more than ${LIMITS.options} choices.` };
    const options = [];
    for (const o of v.options) {
      const text = line(o, `A choice in ${what}.options`, LIMITS.option, { held });
      if (text.fault) return text;
      if (options.includes(text.value)) return { fault: `${what}.options has "${text.value}" twice.` };
      options.push(text.value);
    }
    out.options = options;
  }
  if (v.default !== undefined && v.default !== null) {
    // A default is in the manifest, which is public: a key or token there
    // is one everybody who reads the repository has.
    if (out.sensitive) return { fault: `${what} is sensitive, so it cannot have a default.` };
    const fault = valueFault(out, v.default);
    if (fault) return { fault: `${what}.default ${fault}.` };
    out.default = v.default;
  }
  if (v.help_url !== undefined) {
    const url = httpsUrl(v.help_url, `${what}.help_url`);
    if (url.fault) return url;
    out.help_url = url.value;
  }
  const label = line(v.help_label, `${what}.help_label`, LIMITS.helpLabel, { required: false, held });
  if (label.fault) return label;
  if (label.value !== undefined) out.help_label = label.value;
  return { value: out };
}

/** Why a value does not fit a setting, as the end of a sentence, or null. */
function valueFault(setting, value) {
  if (setting.type === 'boolean') return typeof value === 'boolean' ? null : 'is not true or false';
  if (setting.type === 'number') return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER ? null : 'is not a number';
  if (typeof value !== 'string') return 'is not text';
  if (count(value) > LIMITS.value) return `is longer than ${LIMITS.value} characters`;
  if (setting.options && !setting.options.includes(value)) return 'is not one of its choices';
  return null;
}

/**
 * Check a parsed addon.json, and the sizes of the files it names.
 *
 * `sizes` is { connector, view, icon } in bytes, null for a file that is not
 * there; leave it out to check the manifest alone. The manifest that comes
 * back is the normalised one: known fields only, in one order, text trimmed.
 * A field this version does not know is dropped here without a word, as the
 * contract says the board does; strictFaults names them for the public list.
 *
 * `local` is for a suite's stand-in service (remoteUrl).
 *
 * `held` is for an add-on that is on the computer already: what an earlier
 * version took is not refused by a rule made since (0.20.5's: a hidden
 * character, a device's name). Refused, an add-on that worked read "Its
 * files are missing" after an update, and adding it again was refused too.
 * A rule added here later goes behind it as well.
 */
export function validateManifest(obj, sizes, { local = false, held = false } = {}) {
  const bad = (fault) => ({ ok: false, fault });
  if (!isObject(obj)) return bad('addon.json is not a JSON object.');
  if (obj.manifest_version !== MANIFEST_VERSION) return bad(`manifest_version is not ${MANIFEST_VERSION}.`);
  const m = { manifest_version: MANIFEST_VERSION };

  if (typeof obj.id !== 'string' || !obj.id) return bad('id is missing.');
  if (!ID.test(obj.id)) return bad(`id is not lower case letters, digits and hyphens, starting with a letter, ${LIMITS.id} at most.`);
  if (!held && DEVICE.test(obj.id)) return bad('id is a name Windows keeps for a device.');
  if (obj.id === 'orchestratinator') return bad('id cannot be "orchestratinator".');
  m.id = obj.id;

  const name = line(obj.name, 'name', LIMITS.name, { held });
  if (name.fault) return bad(name.fault);
  m.name = name.value;

  if (typeof obj.version !== 'string' || !VERSION.test(obj.version)) return bad('version is not three numbers, as in 1.2.3.');
  m.version = obj.version;

  const description = line(obj.description, 'description', LIMITS.description, { held });
  if (description.fault) return bad(description.fault);
  m.description = description.value;

  if (!isObject(obj.author)) return bad('author is missing.');
  const author = line(obj.author.name, 'author.name', LIMITS.author, { held });
  if (author.fault) return bad(author.fault);
  m.author = { name: author.value };
  if (obj.author.url !== undefined) {
    const url = httpsUrl(obj.author.url, 'author.url');
    if (url.fault) return bad(url.fault);
    m.author.url = url.value;
  }

  if (obj.license !== undefined) {
    const license = line(obj.license, 'license', 64, { held });
    if (license.fault) return bad(license.fault);
    m.license = license.value;
  }

  if (obj.icon !== undefined) {
    if (obj.icon !== 'icon.svg') return bad('icon is not "icon.svg".');
    m.icon = 'icon.svg';
  }

  if (obj.compatibility !== undefined) {
    const need = isObject(obj.compatibility) ? obj.compatibility.orchestratinator : null;
    if (typeof need !== 'string' || !need.startsWith('>=') || !VERSION.test(need.slice(2))) return bad('compatibility.orchestratinator is not written as ">=0.20.0".');
    m.compatibility = { orchestratinator: need };
  }

  if (obj.sites !== undefined) {
    if (!Array.isArray(obj.sites)) return bad('sites is not a list.');
    if (obj.sites.length > LIMITS.sites) return bad(`sites has more than ${LIMITS.sites} entries.`);
    const sites = [];
    for (const s of obj.sites) {
      const host = hostOfSite(s);
      if (!host) return bad(`A site in sites, ${JSON.stringify(typeof s === 'string' ? s.slice(0, 80) : s ?? null)}, is not a full host name such as "atlassian.net".`);
      if (!sites.includes(host)) sites.push(host);
    }
    if (sites.length) m.sites = sites;
  }

  // "false": its tools are not given to agents on a floor a guest can reach
  // (contract board.addons, "shared_floors"). Kept only when it says so: left
  // out and true are the same, and a manifest that says neither is as it was.
  if (obj.shared_floors !== undefined) {
    if (typeof obj.shared_floors !== 'boolean') return bad('shared_floors is not true or false.');
    if (!obj.shared_floors) m.shared_floors = false;
  }

  if (obj.user_config !== undefined) {
    if (!isObject(obj.user_config)) return bad('user_config is not an object.');
    const keys = Object.keys(obj.user_config);
    if (keys.length > LIMITS.settings) return bad(`user_config has more than ${LIMITS.settings} settings.`);
    const config = {};
    for (const key of keys) {
      if (!KEY.test(key)) return bad(`A user_config key, ${JSON.stringify(key.slice(0, 80))}, is not letters, digits, underscores and hyphens, ${LIMITS.key} at most.`);
      // JavaScript reads an object's all-digit keys in number order, ahead of
      // the rest, so a key such as "2" would be drawn out of the order the
      // manifest writes it in. And "__proto__" is not a key an object keeps.
      if (/^[0-9]+$/.test(key)) return bad(`A user_config key, "${key}", is digits alone, which cannot keep its place in the order.`);
      if (key === '__proto__') return bad('A user_config key cannot be "__proto__".');
      // What the host keeps for itself is under such a key, beside the
      // sensitive settings (the sign-in, host/addon-signin.js).
      if (key.startsWith('_')) return bad(`A user_config key, "${key}", starts with an underscore.`);
      const setting = settingOf(key, obj.user_config[key], held);
      if (setting.fault) return bad(setting.fault);
      config[key] = setting.value;
    }
    if (keys.length) m.user_config = config;
  }

  if (obj.server !== undefined) {
    const s = obj.server;
    if (!isObject(s)) return bad('server is not an object.');
    if (s.type !== 'node' && s.type !== 'remote') return bad('server.type is not "node" or "remote".');
    const remote = s.type === 'remote';
    const server = { type: s.type };
    if (remote) {
      // Refused and not dropped: an author who wrote one of these thinks a
      // program of theirs runs, or that something of theirs is asked.
      for (const k of ['entry_point', 'mcp_config', 'check_tool']) if (s[k] !== undefined) return bad(`server.${k} does not go with a "remote" server.`);
      if (!m.sites) return bad('sites is missing, and an add-on with a "remote" server has to name every site it goes to.');
      const url = remoteUrl(s.url, m.sites, local);
      if (url.fault) return bad(url.fault);
      server.url = url.value;
      if (s.scopes !== undefined) {
        if (!Array.isArray(s.scopes) || !s.scopes.length) return bad('server.scopes is not a list of scopes.');
        if (s.scopes.length > LIMITS.scopes) return bad(`server.scopes has more than ${LIMITS.scopes} scopes.`);
        const scopes = [];
        for (const t of s.scopes) {
          if (typeof t !== 'string' || !SCOPE.test(t)) return bad(`A scope in server.scopes, ${JSON.stringify(typeof t === 'string' ? t.slice(0, 80) : t ?? null)}, is not printable characters with no space, quote or backslash, ${LIMITS.scope} at most.`);
          if (scopes.includes(t)) return bad(`server.scopes has "${t}" twice.`);
          scopes.push(t);
        }
        server.scopes = scopes;
      }
      // Nothing of this add-on's but a view could read a setting: the
      // service is given the sign-in and nothing else.
      if (m.user_config && (obj.view === undefined || obj.view === null)) return bad('user_config goes with a "remote" server only when the add-on has a view.');
    } else {
      const entry = fileName(s.entry_point, 'server.entry_point', ['.js', '.cjs', '.mjs'], held);
      if (entry.fault) return bad(entry.fault);
      server.entry_point = entry.value;
    }
    if (s.mcp_config !== undefined) {
      if (!isObject(s.mcp_config)) return bad('server.mcp_config is not an object.');
      const env = s.mcp_config.env;
      if (env !== undefined) {
        if (!isObject(env)) return bad('server.mcp_config.env is not an object.');
        const names = Object.keys(env);
        if (names.length > LIMITS.env) return bad(`server.mcp_config.env has more than ${LIMITS.env} variables.`);
        const out = {};
        for (const n of names) {
          if (!ENV_NAME.test(n)) return bad(`A variable in server.mcp_config.env, ${JSON.stringify(n.slice(0, 80))}, is not a name an environment variable can have.`);
          if (ENV_REFUSED.test(n)) return bad(`server.mcp_config.env cannot set ${n}, which changes how the connector itself is run.`);
          const text = env[n];
          if (typeof text !== 'string') return bad(`server.mcp_config.env.${n} is not text.`);
          if (text.length > LIMITS.envValue) return bad(`server.mcp_config.env.${n} is longer than ${LIMITS.envValue} characters.`);
          for (const ref of text.matchAll(REF)) {
            if (!m.user_config || !has(m.user_config, ref[1])) return bad(`server.mcp_config.env.${n} names a setting, ${JSON.stringify(ref[1].slice(0, 80))}, that user_config does not have.`);
          }
          out[n] = text;
        }
        if (names.length) server.mcp_config = { env: out };
      }
    }
    if (!Array.isArray(s.tools) || !s.tools.length) return bad(remote ? 'server.tools is not a list of the service\'s tool names.' : 'server.tools is not a list of the connector\'s tool names.');
    if (s.tools.length > LIMITS.tools) return bad(`server.tools has more than ${LIMITS.tools} tools.`);
    const tools = [];
    for (const t of s.tools) {
      if (typeof t !== 'string' || !(remote ? REMOTE_TOOL : TOOL).test(t)) return bad(`A tool in server.tools, ${JSON.stringify(typeof t === 'string' ? t.slice(0, 80) : t ?? null)}, is not ${remote ? 'letters, digits, underscores and hyphens' : 'lower case letters, digits and underscores'}, ${LIMITS.tool} at most.`);
      if (tools.includes(t)) return bad(`server.tools has "${t}" twice.`);
      tools.push(t);
    }
    server.tools = tools;
    // The ones an agent may use without the person being asked each time, once
    // they have added it from the list (everydayOf). None named: every one
    // asks. One that is everyday in some calls and not in others names what
    // makes the difference: { tool, unless: [argument, ...] } asks whenever a
    // call gives any of those. Jira's one tool for comments adds one, and
    // with a commentId writes over one that is there, which nothing undoes.
    if (s.everyday !== undefined) {
      if (!Array.isArray(s.everyday)) return bad('server.everyday is not a list of tool names.');
      const everyday = [];
      for (const e of s.everyday) {
        const t = isObject(e) ? e.tool : e;
        if (typeof t !== 'string' || !tools.includes(t)) return bad(`A tool in server.everyday, ${JSON.stringify(typeof t === 'string' ? t.slice(0, 80) : t ?? null)}, is not one of server.tools.`);
        if (everyday.some((x) => (x.tool ?? x) === t)) return bad(`server.everyday has "${t}" twice.`);
        if (!isObject(e)) { everyday.push(t); continue; }
        if (Object.keys(e).some((k) => k !== 'tool' && k !== 'unless')) return bad(`"${t}" in server.everyday has a field other than tool and unless.`);
        if (!Array.isArray(e.unless) || !e.unless.length || e.unless.length > LIMITS.unless || !e.unless.every((a) => typeof a === 'string' && ARGUMENT.test(a))) return bad(`"${t}" in server.everyday: unless is not a list of 1 to ${LIMITS.unless} argument names.`);
        everyday.push({ tool: t, unless: [...new Set(e.unless)] });
      }
      if (everyday.length) server.everyday = everyday;
    }
    if (s.check_tool !== undefined) {
      if (typeof s.check_tool !== 'string' || !tools.includes(s.check_tool)) return bad('server.check_tool is not one of server.tools.');
      server.check_tool = s.check_tool;
    }
    m.server = server;
  }

  if (obj.view !== undefined) {
    const v = obj.view;
    if (!isObject(v)) return bad('view is not an object.');
    const entry = fileName(v.entry_point, 'view.entry_point', ['.html'], held);
    if (entry.fault) return bad(entry.fault);
    if (v.scope !== 'board' && v.scope !== 'floor') return bad('view.scope is not "board" or "floor".');
    m.view = { entry_point: entry.value, scope: v.scope };
  }

  if (!m.server && !m.view) return bad('The add-on has neither a server nor a view.');

  // What 0.20.3 added (contract board.addons, "reads", "storage" and
  // "events"). Refused where it could do nothing, and not dropped: a view
  // is what reads and stores, and a program of the add-on's own is what is
  // told. A service's server is not ours to tell anything.
  const listOf = (v, what, known, one) => {
    if (!Array.isArray(v) || !v.length) return { fault: `${what} is not a list of ${one}s.` };
    const out = [];
    for (const e of v) {
      if (typeof e !== 'string' || !known.includes(e)) return { fault: `${one === 'event' ? 'An' : 'A'} ${one} in ${what}, ${JSON.stringify(typeof e === 'string' ? e.slice(0, 80) : e ?? null)}, is not ${known.map((k) => `"${k}"`).join(', ').replace(/, ([^,]*)$/, ' or $1')}.` };
      if (out.includes(e)) return { fault: `${what} has "${e}" twice.` };
      out.push(e);
    }
    return { value: out };
  };
  if (obj.reads !== undefined) {
    const reads = listOf(obj.reads, 'reads', READS, 'record');
    if (reads.fault) return bad(reads.fault);
    if (!m.view) return bad('reads goes only with a view.');
    m.reads = reads.value;
  }
  // Kept only when it says so, as shared_floors is: left out and false are the same.
  if (obj.storage !== undefined) {
    if (typeof obj.storage !== 'boolean') return bad('storage is not true or false.');
    if (obj.storage && !m.view) return bad('storage goes only with a view.');
    if (obj.storage) m.storage = true;
  }
  if (obj.events !== undefined) {
    const events = listOf(obj.events, 'events', EVENTS, 'event');
    if (events.fault) return bad(events.fault);
    if (m.server?.type !== 'node') return bad('events goes only with a "node" server.');
    m.events = events.value;
  }
  // An older board refuses a later need in words; with none written it would
  // add this one and give it nothing, and its view would wait on no answer.
  for (const k of ['reads', 'storage', 'events']) {
    if (m[k] === undefined) continue;
    const need = (m.compatibility?.orchestratinator ?? '>=0.0.0').slice(2).split('.').map(Number);
    const at = need.findIndex((n, i) => n !== NEEDS_FROM[i]);
    if (at !== -1 && need[at] < NEEDS_FROM[at]) return bad(`${k} needs compatibility.orchestratinator to be ">=${NEEDS_FROM.join('.')}" or later.`);
  }

  if (sizes !== undefined && sizes !== null) {
    const size = (k) => (typeof sizes[k] === 'number' && sizes[k] >= 0 ? sizes[k] : null);
    const each = [
      [m.server?.entry_point, 'connector', m.server?.entry_point, 'The connector', '4 MB'],
      [m.view, 'view', m.view?.entry_point, 'The view', '4 MB'],
      [m.icon, 'icon', 'icon.svg', 'The icon', '20 KB'],
    ];
    for (const [named, k, file, what, most] of each) {
      if (!named) continue;
      if (size(k) === null) return bad(`${what}, ${file}, is not in the folder.`);
      if (size(k) > LIMITS[k]) return bad(`${what}, ${file}, is larger than ${most}.`);
    }
  }
  return { ok: true, manifest: m };
}

/**
 * The tools an agent on its floors uses without asking: the everyday ones of
 * an add-on from the public list, as the person added it (costmo, 2026-12-25:
 * "Expected tools don't ask"). None of one from a zip or a folder, which
 * nobody has read, whatever its manifest names. Each is { tool, unless }: a
 * call that gives an argument named in `unless` asks all the same.
 */
export function everydayOf(manifest, { listed = false } = {}) {
  return listed ? (manifest?.server?.everyday ?? []).map((e) => (typeof e === 'string' ? { tool: e, unless: [] } : { tool: e.tool, unless: [...e.unless] })) : [];
}

/**
 * Whether a call of one of its tools runs without asking. An argument that is
 * there at all counts as given, empty or null too, and a call whose arguments
 * cannot be read asks.
 */
export function runsUnasked(everyday, tool, input) {
  const e = everyday.find((x) => x.tool === tool);
  return !!e && (!e.unless.length || (isObject(input) && !e.unless.some((a) => Object.hasOwn(input, a))));
}

/**
 * What the Add screen says about a manifest, as kinds for the board to put
 * its own words to, in the contract's order: a server runs a program and
 * adds tools; each site is one line, and a server that names none is one
 * line with host null; a view adds a window; what it reads of the board's is
 * one line, and so is being told of events. Each of those two is a kind of
 * its own, since the page takes an update at once unless a kind it shows is
 * new. Storage says nothing.
 *
 * A remote server is the service's own, so no program runs here. Its sites
 * are `sure`: this computer goes to no address outside them on the add-on's
 * behalf (host/addon-signin.js), where a connector only says where it goes.
 *
 * `listed`: it comes from the public list, where somebody has read it. Only
 * then do its everyday tools run without asking, so only then does the line
 * of its tools carry them: `everyday`, one text each (its name, and what it
 * asks with), and `all` when no call of any tool it has will ask.
 */
export function saysOf(manifest, { listed = false } = {}) {
  const says = [];
  const remote = manifest?.server?.type === 'remote';
  const runs = everydayOf(manifest, { listed });
  const everyday = runs.map((e) => (e.unless.length ? `${e.tool} unless ${e.unless.join(', ')}` : e.tool));
  if (manifest?.server) says.push(...(remote ? [] : [{ kind: 'program' }]), { kind: 'tools', ...(everyday.length ? { everyday, all: runs.length === manifest.server.tools.length && runs.every((e) => !e.unless.length) } : {}) });
  const sites = manifest?.sites ?? [];
  for (const host of sites) says.push({ kind: 'site', host, ...(remote ? { sure: true } : {}) });
  if (manifest?.server && !sites.length) says.push({ kind: 'site', host: null });
  if (manifest?.view) says.push({ kind: 'window' });
  if (manifest?.reads?.length) says.push({ kind: 'reads' });
  if (manifest?.events?.length) says.push({ kind: 'events' });
  return says;
}

/** A number in decimal, never 1e-7. */
function decimal(n) {
  const s = String(n);
  if (!/e/i.test(s)) return s;
  return n.toFixed(20).replace(/\.?0+$/, '');
}

/** A setting's value as the text an environment variable carries: empty is nothing. */
function textOf(setting, value) {
  const v = value === undefined || value === null || value === '' ? setting?.default : value;
  if (v === undefined || v === null) return '';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return Number.isFinite(v) ? decimal(v) : '';
  return String(v);
}

/**
 * A connector's environment: each variable of mcp_config.env with every
 * ${user_config.<key>} replaced by that setting's value (the manifest's
 * default where none is saved). A variable whose whole value comes out empty
 * is not set at all.
 */
export function envOf(manifest, values) {
  const env = {};
  const given = isObject(values) ? values : {};
  const config = manifest?.user_config ?? {};
  for (const [name, text] of Object.entries(manifest?.server?.mcp_config?.env ?? {})) {
    const out = String(text).replace(REF, (_all, key) => (has(config, key) ? textOf(config[key], has(given, key) ? given[key] : undefined) : ''));
    if (out !== '') env[name] = out;
  }
  return env;
}

/**
 * The first required setting that is empty, in the manifest's order, or
 * null. `set` is the keys that have a saved value; a setting with a default
 * in the manifest is never empty.
 */
export function needsOf(manifest, set) {
  const saved = set instanceof Set ? set : new Set(set ?? []);
  for (const [key, s] of Object.entries(manifest?.user_config ?? {})) {
    if (s.required && !saved.has(key) && (s.default === undefined || s.default === null || s.default === '')) return key;
  }
  return null;
}

/**
 * What the public list's validator refuses and the board lets pass (Stage
 * 2): every field manifest_version 1 does not know, by its path, and a
 * licence that is missing or not on the list. A list of sentences, empty
 * when there is nothing to say.
 */
export function strictFaults(obj) {
  const faults = [];
  if (!isObject(obj)) return faults;
  const unknown = (o, known, at) => {
    if (!isObject(o)) return;
    for (const k of Object.keys(o)) if (!known.includes(k)) faults.push(`${at}${k} is not a field of manifest_version ${MANIFEST_VERSION}.`);
  };
  unknown(obj, KNOWN[''], '');
  unknown(obj.author, KNOWN.author, 'author.');
  unknown(obj.compatibility, KNOWN.compatibility, 'compatibility.');
  if (isObject(obj.user_config)) for (const [k, v] of Object.entries(obj.user_config)) unknown(v, KNOWN.setting, `user_config.${k}.`);
  unknown(obj.server, obj.server?.type === 'remote' ? KNOWN.remote : KNOWN.server, 'server.');
  unknown(obj.server?.mcp_config, KNOWN.mcp_config, 'server.mcp_config.');
  unknown(obj.view, KNOWN.view, 'view.');
  if (typeof obj.license !== 'string' || !obj.license.trim()) faults.push('license is missing.');
  else if (!GPL_COMPATIBLE.includes(obj.license.trim())) faults.push(`license, ${JSON.stringify(obj.license.trim().slice(0, 40))}, is not one of the SPDX ids the list takes: ${GPL_COMPATIBLE.join(', ')}.`);
  return faults;
}
