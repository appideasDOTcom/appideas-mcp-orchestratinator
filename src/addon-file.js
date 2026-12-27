/**
 * An add-on somebody chose from their computer: a zip, or a folder's files
 * as the page read them (0.20; contract board.addons, POST /api/addons/file).
 *
 * Until this, the board never read a byte of an add-on it had not been
 * handed by the owner's own host. These are bytes nobody listed and nobody
 * looked at, sent by a page, so this file does as little with them as it
 * can. Everything here is a function of its arguments: nothing is written to
 * a disk, nothing is unpacked anywhere, and a name in a zip is only ever
 * compared, never opened.
 *
 * A zip is read by its central directory and by nothing else in it. Every
 * entry there is judged, wanted or not, before one byte is inflated: a zip
 * with a link or a climbing name in it is not one an add-on's author made
 * by zipping a folder. Then only addon.json and the files it names are
 * inflated, each held to the size its own entry gives. So a zip of a whole
 * repository, pictures and all, is taken, and a bomb in it is never opened.
 *
 * No dependency: node:zlib has the two things a zip needs, inflate and
 * crc32, and the rest is a table of fixed fields.
 */
import { createHash } from 'node:crypto';
import { crc32, inflateRawSync } from 'node:zlib';
import { validateManifest } from './addon-manifest.js';
import { iconInOrder } from './addon-list.js';

const KB = 1024;
const MB = 1024 * KB;
/** The most a request's body may be: a zip as it was chosen, or a folder's files as base64 in JSON. */
export const FILE_MOST = 13 * MB;
/** The most entries a zip or a folder may hold, whatever they are. */
export const FILE_MOST_ENTRIES = 200;
/** The most addon.json may be, as the host has it (host/addons.js, MANIFEST_MAX). */
const MANIFEST_MOST = 256 * KB;

/** The most any one file of an add-on may be: its connector or its view (LIMITS in addon-manifest.js). */
const ONE_MOST = 4 * MB;

/** Why what was chosen is not taken: a route's code, one plain sentence for `addon_invalid`, and the file's name for `too_large`. */
export class FileFault extends Error {
  constructor(code, detail = null, file = null) { super(detail ?? code); this.code = code; this.detail = detail; this.file = file; }
}
const invalid = (detail) => new FileFault('addon_invalid', detail);
const damaged = () => invalid('The zip is damaged.');
const quoted = (name) => JSON.stringify(name.slice(0, 80));

/**
 * What every name is held to, a zip's and a folder's. None of these is ever
 * used as a path here or on the host; they are refused because no zip or
 * folder a person made has one, and each has been a way out of the folder a
 * file is unpacked in.
 */
function nameInOrder(name) {
  return name !== '' && !name.includes('\0') && !name.includes('..') && !name.includes('\\') && !name.startsWith('/') && !name.includes('//') && !/^[A-Za-z]:/.test(name);
}

/** What a Mac puts in a zip and a folder by itself: read past, wherever the rest is. */
const ignored = (name) => name.startsWith('__MACOSX/') || /(^|\/)\.DS_Store$/.test(name);

/** The entries, once each is known to be in order: how many, their names, and none twice. */
function inOrder(entries) {
  if (entries.length > FILE_MOST_ENTRIES) throw invalid(`It holds more than ${FILE_MOST_ENTRIES} files.`);
  const seen = new Set();
  for (const e of entries) {
    if (!nameInOrder(e.name)) throw invalid(`${quoted(e.name)} is not a name a file in an add-on can have.`);
    if (e.dir) continue;
    // By letters alone, as a Mac's or a PC's disk would take them: with
    // Connector.js beside connector.js, the one that ran could be the one
    // whoever unzipped it to look had not seen.
    const key = e.name.toLowerCase();
    if (seen.has(key)) throw invalid(`It holds ${quoted(e.name)} twice.`);
    seen.add(key);
  }
  return entries;
}

const EOCD = 0x06054b50;
const EOCD64_AT = 0x07064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/** Where the record that ends a zip stands, or -1. It ends with a comment of up to 64 KB (GitHub writes the commit there), and must end the file. */
function endOf(zip) {
  for (let at = zip.length - 22; at >= Math.max(0, zip.length - 22 - 0xffff); at--) {
    if (zip.readUInt32LE(at) === EOCD && at + 22 + zip.readUInt16LE(at + 20) === zip.length) return at;
  }
  return -1;
}

/** A name's text: UTF-8 where it is that, else its bytes one by one. Only plain letters are ever looked for in it. */
function nameText(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return bytes.toString('latin1'); }
}

/**
 * A zip's entries: [{ name, dir, size, read() }], in its own order. Every
 * rule the design gives a zip is here, and each is one line, so each can be
 * taken out and seen missed (test/addons.mjs, "a zip: what is refused").
 */
export function readZip(zip) {
  const end = endOf(zip);
  if (end < 0) throw invalid('That is not a zip file.');
  const count = zip.readUInt16LE(end + 10);
  const size = zip.readUInt32LE(end + 12);
  const from = zip.readUInt32LE(end + 16);
  // zip64 is for more than 4 GB or 65,535 files. It says so by these values
  // here, or by its own record ahead of this one.
  const far = (end >= 20 && zip.readUInt32LE(end - 20) === EOCD64_AT) || count === 0xffff || size === 0xffffffff || from === 0xffffffff;
  if (far) throw invalid('The zip is in the zip64 form, which is for files over 4 GB.');
  if (zip.readUInt16LE(end + 4) !== 0 || zip.readUInt16LE(end + 6) !== 0 || zip.readUInt16LE(end + 8) !== count) throw invalid('The zip is one part of several.');
  if (from + size > end) throw damaged();
  const entries = [];
  let at = from;
  for (let i = 0; i < count; i++) {
    if (at + 46 > from + size || zip.readUInt32LE(at) !== CENTRAL) throw damaged();
    const flags = zip.readUInt16LE(at + 8);
    const method = zip.readUInt16LE(at + 10);
    const crc = zip.readUInt32LE(at + 16);
    const packed = zip.readUInt32LE(at + 20);
    const whole = zip.readUInt32LE(at + 24);
    const nameLength = zip.readUInt16LE(at + 28);
    const next = at + 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    if (next > from + size) throw damaged();
    const attributes = zip.readUInt32LE(at + 38);
    const local = zip.readUInt32LE(at + 42);
    // Some zips made on Windows have a backslash between a folder and its
    // file. It is a slash from here on, so every check of a name is of what
    // the name means and none is of how it was written.
    const name = nameText(zip.subarray(at + 46, at + 46 + nameLength)).replaceAll('\\', '/');
    // Bit 0 is a password; 6 and 13 are the two later ways of saying one.
    if (flags & (1 | 1 << 6 | 1 << 13)) throw invalid('The zip has a password.');
    if (packed === 0xffffffff || whole === 0xffffffff || local === 0xffffffff) throw invalid('The zip is in the zip64 form, which is for files over 4 GB.');
    // The upper half is a Unix mode, whichever system the entry says made
    // it. None, a file and a folder are taken; a link, a pipe and a device
    // are not.
    const kind = (attributes >>> 16) & 0o170000;
    if (kind !== 0 && kind !== 0o100000 && kind !== 0o040000) throw invalid(`${quoted(name)} in the zip is a link or a device, not a file.`);
    if (method !== 0 && method !== 8) throw invalid(`${quoted(name)} in the zip is packed in a way this does not read.`);
    if (method === 0 && packed !== whole) throw damaged();
    entries.push({ name, dir: name.endsWith('/') || kind === 0o040000, size: whole, read: () => {
      // The local header is read for its own length and for nothing it says.
      if (local + 30 > from || zip.readUInt32LE(local) !== LOCAL) throw damaged();
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      if (start + packed > from) throw damaged();
      const bytes = zip.subarray(start, start + packed);
      let data = null;
      // Cut off at the size its entry gives, which was held to the
      // manifest's limits before this: an entry that says 2 KB and holds a
      // gigabyte is inflated to 2 KB and refused.
      try { data = method === 0 ? Buffer.from(bytes) : inflateRawSync(bytes, { maxOutputLength: Math.max(1, whole) }); } catch { throw damaged(); }
      if (data.length !== whole || crc32(data) !== crc) throw damaged();
      return data;
    } });
    at = next;
  }
  if (at !== from + size) throw damaged();
  return inOrder(entries);
}

/** A folder's files as the page sends them, { "<name>": "<base64>" }, as the entries a zip gives. A name may have the chosen folder in front, as a browser writes it. */
export function readFolder(files) {
  if (files === null || typeof files !== 'object' || Array.isArray(files)) throw new FileFault('bad_request');
  const entries = Object.entries(files).map(([name, text]) => {
    if (typeof text !== 'string' || text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) throw new FileFault('bad_request');
    const size = text.length / 4 * 3 - (text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0);
    return { name, dir: false, size, read: () => Buffer.from(text, 'base64') };
  });
  return inOrder(entries);
}

/** The sum an add-on's files are known by, here and on the host that comes for them: names in order, each with its bytes as base64. */
export function sumOf(files) {
  const rows = files.map((f) => [f.name, f.data]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

/**
 * The add-on in a zip's or a folder's entries: { manifest, icon, view,
 * files: [{ name, data }], sum }, `data` as base64, which is how it is
 * handed on. Throws a FileFault: `addon_none` with no addon.json at the top
 * or in the one folder everything is in, `too_large` with the name of a
 * file over 4 MB, else `addon_invalid` with its sentence.
 *
 * An add-on that is signed in to (server.type "remote") has no connector:
 * its manifest names no such file, and one lying beside it is read past like
 * anything else in the folder. `local` is for a suite's stand-in service
 * (validateManifest).
 *
 * The whole of what is ever inflated is addon.json (256 KB) and the three
 * files it may name (4 MB, 4 MB and 20 KB), since each one's size is held
 * to its limit before it is opened: under the 9 MB an archive may unpack to, with no count
 * to keep.
 */
export function addonOf(entries, { local = false } = {}) {
  const here = entries.filter((e) => !ignored(e.name));
  let top = '';
  if (!here.some((e) => e.name === 'addon.json')) {
    // "Download ZIP" puts everything in one folder named for the branch, and
    // so does zipping a folder by its own name.
    const folders = new Set(here.map((e) => (e.name.includes('/') ? e.name.slice(0, e.name.indexOf('/') + 1) : '')));
    if (folders.size !== 1 || folders.has('')) throw new FileFault('addon_none');
    [top] = folders;
  }
  const at = new Map(here.filter((e) => !e.dir).map((e) => [e.name, e]));
  const named = (name) => (typeof name === 'string' ? at.get(top + name) ?? null : null);
  // Said by its name and before anything else is said of the add-on: a
  // folder's page refuses it the same way without sending it.
  const small = (name) => { if ((named(name)?.size ?? 0) > ONE_MOST) throw new FileFault('too_large', null, name.slice(0, 80)); };
  const first = named('addon.json');
  if (!first) throw new FileFault('addon_none');
  small('addon.json');
  if (first.size > MANIFEST_MOST) throw invalid('addon.json is larger than 256 KB.');
  const words = first.read();
  let obj = null;
  try { obj = JSON.parse(words.toString('utf8')); } catch { throw invalid('addon.json is not JSON.'); }
  for (const name of [obj?.icon, obj?.server?.entry_point, obj?.view?.entry_point]) small(name);
  const size = (name) => named(name)?.size ?? null;
  const v = validateManifest(obj, { connector: size(obj?.server?.entry_point), view: size(obj?.view?.entry_point), icon: size(obj?.icon) }, { local });
  if (!v.ok) throw invalid(v.fault);
  const m = v.manifest;
  const bytes = new Map([['addon.json', words]]);
  for (const name of [m.server?.entry_point, m.view?.entry_point, m.icon]) if (name) bytes.set(name, named(name).read());
  const icon = m.icon ? bytes.get(m.icon).toString('utf8') : null;
  if (icon !== null && !iconInOrder(icon)) throw invalid('icon.svg is not a plain SVG with viewBox="0 0 24 24".');
  const files = [...bytes].map(([name, data]) => ({ name, data: data.toString('base64') })).sort((a, b) => (a.name < b.name ? -1 : 1));
  return { manifest: m, icon, view: m.view ? bytes.get(m.view.entry_point).toString('utf8') : null, files, sum: sumOf(files) };
}
