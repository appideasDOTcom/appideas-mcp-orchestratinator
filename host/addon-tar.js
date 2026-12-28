/**
 * An add-on's archive: a gzipped tar of a few small text files in one folder
 * named for the add-on's id, so that unpacking it anywhere makes that one
 * folder and nothing beside it.
 *
 * Written here rather than taken from a package because everything in this
 * repository, like an add-on itself, runs on Node's built-in modules alone:
 * whoever checks a submission should not have to trust an install step first.
 *
 * The reader takes only what the writer makes. A tar can also hold folders,
 * links, device files, long-name records and names that climb out of the
 * folder it is unpacked in; each of those is refused by name instead of being
 * handled, since no add-on needs one and each has been a way to write a file
 * somewhere its reader did not expect.
 */

import { gzipSync, gunzipSync } from 'node:zlib';

const BLOCK = 512;
const MB = 1024 * 1024;

/** The most an archive may unpack to: the connector and the view at 4 MB each, and room for the rest. */
export const MOST_UNPACKED = 9 * MB;
/** The most files an archive may hold: the manifest, the connector, the view, the icon, LICENSE and README.md. */
export const MOST_FILES = 6;

/** A file's name inside the folder: the same rule addon.json holds an entry_point to. A device's name on Windows (`nul`, `CON.js`) is no file there, and one that ends in a dot is the file without it, so both are none anywhere. */
const NAME = /^(?!(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$))[A-Z0-9_][A-Z0-9._-]{0,63}(?<!\.)$/i;
/** The folder's name: an add-on's id. */
const FOLDER = /^[a-z][a-z0-9-]{0,23}$/;

export class ArchiveFault extends Error {}

function field(header, at, length, text) {
  header.write(text, at, length, 'latin1');
}

function octal(n, digits) {
  return n.toString(8).padStart(digits, '0');
}

function sumOf(header) {
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : header[i];
  return sum;
}

/**
 * Pack `files` ([{ name, data }]) as a gzipped tar, each inside `folder`.
 *
 * Every header says the same owner, mode and time, and the files go in by
 * name, so the tar's own bytes depend on the files alone. The gzip around it
 * may still differ between two computers (zlib writes which system made it),
 * which is why a release is pinned by the sha256 of the archive as it was
 * submitted, and never by packing again and comparing.
 */
export function packTgz(files, folder) {
  if (!FOLDER.test(String(folder))) throw new ArchiveFault(`${JSON.stringify(folder ?? null)} is not an add-on's id.`);
  const parts = [];
  const sorted = [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const { name, data } of sorted) {
    if (!NAME.test(name) || name.includes('..')) throw new ArchiveFault(`${JSON.stringify(name)} is not a name a file in an add-on can have.`);
    const header = Buffer.alloc(BLOCK);
    field(header, 0, 100, `${folder}/${name}`);
    field(header, 100, 8, '0000644\0');
    field(header, 108, 8, '0000000\0');
    field(header, 116, 8, '0000000\0');
    field(header, 124, 12, `${octal(data.length, 11)}\0`);
    field(header, 136, 12, `${octal(0, 11)}\0`);
    field(header, 156, 1, '0');
    field(header, 257, 6, 'ustar\0');
    field(header, 263, 2, '00');
    field(header, 148, 8, `${octal(sumOf(header), 6)}\0 `);
    parts.push(header, data, Buffer.alloc((BLOCK - (data.length % BLOCK)) % BLOCK));
  }
  parts.push(Buffer.alloc(BLOCK * 2));
  return gzipSync(Buffer.concat(parts), { level: 9 });
}

function textAt(block, at, length) {
  const slice = block.subarray(at, at + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? length : end).toString('latin1');
}

/**
 * Unpack a gzipped tar made by packTgz into { folder, files: [{ name, data }] },
 * each name without the folder. Throws ArchiveFault with one plain sentence
 * for anything else.
 */
export function unpackTgz(archive) {
  let tar = null;
  try {
    tar = gunzipSync(archive, { maxOutputLength: MOST_UNPACKED + BLOCK * (MOST_FILES * 2 + 2) });
  } catch (e) {
    if (e?.code === 'ERR_BUFFER_TOO_LARGE') throw new ArchiveFault(`The archive unpacks to more than ${MOST_UNPACKED / MB} MB.`);
    throw new ArchiveFault('The archive is not a gzip file.');
  }
  const files = [];
  let folder = null;
  let at = 0;
  let total = 0;
  for (;;) {
    if (at + BLOCK > tar.length) throw new ArchiveFault('The archive ends in the middle of a file.');
    const header = tar.subarray(at, at + BLOCK);
    if (header.every((b) => b === 0)) break;
    const full = textAt(header, 0, 100);
    const type = String.fromCharCode(header[156]);
    if (parseInt(textAt(header, 148, 8).trim(), 8) !== sumOf(header)) throw new ArchiveFault('The archive has a damaged entry.');
    if (type !== '0' && type !== '\0') throw new ArchiveFault(`The archive holds something that is not a plain file (${JSON.stringify(full.slice(0, 80))}). Pack it with tools/pack.mjs.`);
    const slash = full.indexOf('/');
    const [inFolder, name] = slash === -1 ? [null, full] : [full.slice(0, slash), full.slice(slash + 1)];
    if (textAt(header, 345, 155) || !NAME.test(name) || name.includes('..')) throw new ArchiveFault(`${JSON.stringify(full.slice(0, 80))} in the archive is not a name a file in an add-on can have.`);
    if (inFolder === null || !FOLDER.test(inFolder)) throw new ArchiveFault(`${JSON.stringify(full.slice(0, 80))} in the archive is not inside a folder named for the add-on. Pack it with tools/pack.mjs.`);
    if (folder !== null && inFolder !== folder) throw new ArchiveFault(`The archive holds two folders, ${folder} and ${inFolder}.`);
    folder = inFolder;
    if (files.some((f) => f.name.toLowerCase() === name.toLowerCase())) throw new ArchiveFault(`The archive holds ${name} twice.`);
    if (files.length === MOST_FILES) throw new ArchiveFault(`The archive holds more than ${MOST_FILES} files.`);
    const sizeText = textAt(header, 124, 12).trim();
    if (!/^[0-7]{1,11}$/.test(sizeText)) throw new ArchiveFault(`The size of ${name} in the archive cannot be read.`);
    const size = parseInt(sizeText, 8);
    total += size;
    if (total > MOST_UNPACKED) throw new ArchiveFault(`The archive unpacks to more than ${MOST_UNPACKED / MB} MB.`);
    const from = at + BLOCK;
    if (from + size > tar.length) throw new ArchiveFault('The archive ends in the middle of a file.');
    files.push({ name, data: Buffer.from(tar.subarray(from, from + size)) });
    at = from + size + ((BLOCK - (size % BLOCK)) % BLOCK);
  }
  if (!tar.subarray(at).every((b) => b === 0)) throw new ArchiveFault('The archive has something after its last file.');
  if (folder === null) throw new ArchiveFault('The archive is empty.');
  return { folder, files };
}
