// G5 on Windows: sendFile's folder and attachment checks with what Windows
// has and macOS does not: junctions (no privilege needed), drive-letter and
// path case, 8.3 short names, \\?\ paths, alternate data streams, and a file
// symlink only where this user may make one. A board of a few lines stands in.
// node g5win.mjs <patched core> <scratch>
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { mkdirSync, writeFileSync, rmSync, symlinkSync, realpathSync, linkSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
const shortOf = (p) => execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', `$f = New-Object -ComObject Scripting.FileSystemObject; if (Test-Path -LiteralPath '${p}' -PathType Container) { $f.GetFolder('${p}').ShortPath } else { $f.GetFile('${p}').ShortPath }`], { encoding: 'utf8', windowsHide: true }).trim();

const [core, scratchIn] = process.argv.slice(2);
rmSync(scratchIn, { recursive: true, force: true });
mkdirSync(scratchIn, { recursive: true });
const box = realpathSync.native(scratchIn);
const ups = join(box, 'ups');
process.env.ORCH_HOST_UPLOADS = ups;
const { sendFile, fetchUpload } = await import(pathToFileURL(join(core, 'host', 'uploads.js')).href);
const mine = join(box, 'mine'), away = join(box, 'away'), bob = join(box, 'bob');
for (const d of [join(mine, 'sub'), away, bob, ups]) mkdirSync(d, { recursive: true });
writeFileSync(join(mine, 'ok.txt'), 'MINE');
writeFileSync(join(away, 'there.txt'), 'NOT YOURS');
writeFileSync(join(mine, 'swap.txt'), 'CHECKED');
mkdirSync(join(mine, 'realsub'));
writeFileSync(join(mine, 'realsub', 'in.txt'), 'IN');
// Junctions: no privilege needed on Windows.
symlinkSync(away, join(mine, 'j-out'), 'junction');
symlinkSync(join(mine, 'realsub'), join(mine, 'j-in'), 'junction');
symlinkSync(join(box, 'nowhere'), join(mine, 'j-dangling'), 'junction');
let fileLinks = true;
try { symlinkSync(join(away, 'there.txt'), join(mine, 'l-out')); } catch (e) { fileLinks = e.code; }
// A hard link: no privilege either; it is a second name for the same file.
let hard = true;
try { linkSync(join(away, 'there.txt'), join(mine, 'hard.txt')); } catch (e) { hard = e.code; }
writeFileSync(join(mine, 'ok.txt:hidden'), 'STREAM');

const took = [];
const board = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (req.url.startsWith('/api/host/upload')) { res.writeHead(200, { 'content-length': '8' }); res.end('ATTACHED'); return; }
  if (req.url.startsWith('/api/host/file?')) took.push(Buffer.concat(chunks).toString());
  res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}');
});
await new Promise((r) => board.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${board.address().port}`;
const send = async (path, cwd = mine, seat = null) => {
  took.length = 0;
  const r = await sendFile({ url, token: 'k', hostId: 'h', transfer: 't', path, cwd, seat });
  return r.ok ? `SENT ${took[0]}` : /is outside/.test(r.error) ? 'OUTSIDE' : /does not exist/.test(r.error) ? 'MISSING' : `ERR ${r.error.replace(box, '<box>')}`;
};
const rows = [];
const row = (what, got, want) => { const ok = got === want; rows.push(ok); console.log(`${ok ? 'ok ' : 'BAD'} ${what}: ${got}${ok ? '' : `  (want ${want})`}`); };

const short = shortOf(mine);
const lower = mine.toLowerCase(), upper = mine.toUpperCase();
const drive = mine[0] === 'C' ? `c${mine.slice(1)}` : mine;
console.log('file symlinks:', fileLinks, ' hard link:', hard, ' short name:', short);

row('own file', await send('ok.txt'), 'SENT MINE');
row('own file, absolute', await send(join(mine, 'ok.txt')), 'SENT MINE');
row('own file, path in lower case', await send(join(lower, 'ok.txt')), 'SENT MINE');
row('own file, path in upper case', await send(join(upper, 'ok.txt')), 'SENT MINE');
row('own file, cwd in lower case', await send('ok.txt', lower), 'SENT MINE');
row('own file, drive letter lower', await send(join(drive, 'ok.txt')), 'SENT MINE');
row('own file, 8.3 short path', await send(join(short, 'ok.txt')), 'SENT MINE');
row('own file, cwd as 8.3 short path', await send('ok.txt', short), 'SENT MINE');
row('own file, \\\\?\\ path', await send(`\\\\?\\${join(mine, 'ok.txt')}`), 'SENT MINE');
row('own file, forward slashes', await send(join(mine, 'ok.txt').replace(/\\/g, '/')), 'SENT MINE');
row('through a junction inside the folder', await send('j-in\\in.txt'), 'SENT IN');
row('outside, absolute', await send(join(away, 'there.txt')), 'OUTSIDE');
row('outside, not there', await send(join(away, 'nope.txt')), 'OUTSIDE');
row('climbing out with ..', await send('..\\away\\there.txt'), 'OUTSIDE');
row('outside through a junction', await send('j-out\\there.txt'), 'OUTSIDE');
row('outside through a junction, not there', await send('j-out\\nope.txt'), 'OUTSIDE');
row('a dangling junction', await send('j-dangling\\x.txt'), 'OUTSIDE');
row('outside, \\\\?\\ with ..', await send(`\\\\?\\${mine}\\..\\away\\there.txt`), 'OUTSIDE');
row('outside, upper case', await send(join(away, 'there.txt').toUpperCase()), 'OUTSIDE');
row('outside, 8.3 short path', await send(join(shortOf(away), 'there.txt')), 'OUTSIDE');
row('a stream of an own file', await send('ok.txt:hidden'), 'SENT STREAM');
row('own missing file', await send('gone.txt'), 'MISSING');
if (fileLinks === true) row('outside through a file symlink', await send('l-out'), 'OUTSIDE');
// The swap: the folder's own file replaced by a junction's file once checked.
const sending = send('swap.txt');
rmSync(join(mine, 'swap.txt'));
const swapped = await sending;
row('a file removed right after the check is not read from elsewhere', /SENT CHECKED|MISSING|ERR/.test(swapped) && !/NOT YOURS/.test(swapped) ? 'safe' : swapped, 'safe');
// A folder of the path swapped for a junction out of it after the check.
writeFileSync(join(mine, 'realsub', 'in.txt'), 'IN');
const s2 = send('realsub\\in.txt');
try { renameSync(join(mine, 'realsub'), join(mine, 'realsub-was')); symlinkSync(away, join(mine, 'realsub'), 'junction'); writeFileSync(join(away, 'in.txt'), 'NOT YOURS'); } catch (e) { console.log('swap setup', e.code); }
const s2r = await s2;
row('a folder swapped for a junction out after the check', /NOT YOURS/.test(s2r) ? s2r : 'safe', 'safe');

// Attachments: the desk's own, another desk's, a seat, a desk around the uploads.
const A = 'attachaaaa1111';
const at = await fetchUpload({ url, token: 'k', hostId: 'h', file: { id: A, name: 'shot.png' }, desk: { cwd: mine } });
row('own attachment', await send(at), 'SENT ATTACHED');
row('own attachment, cwd in lower case', await send(at, lower), 'SENT ATTACHED');
row('own attachment, cwd as 8.3', await send(at, short), 'SENT ATTACHED');
row('own attachment, path in upper case', await send(at.toUpperCase()), 'SENT ATTACHED');
row('another desk\'s attachment', await send(at, bob), 'OUTSIDE');
row('another desk, path in upper case', await send(at.toUpperCase(), bob), 'OUTSIDE');
row('a second session in the same folder', await send(at, mine, 'c/mine-2'), 'OUTSIDE');
row('a desk whose folder holds the uploads', await send(at, box), 'OUTSIDE');
row('the record', await send(join(ups, A, '.desks.json')), 'OUTSIDE');
row('the record, upper case', await send(join(ups, A, '.DESKS.JSON')), 'OUTSIDE');
{
  const full8 = shortOf(join(ups, A, '.desks.json'));
  const name8 = full8.split('\\').pop();
  console.log('8.3 of the record:', full8);
  row('the record by its 8.3 name (long folders)', await send(join(ups, A, name8)), 'OUTSIDE');
  row('the record by its 8.3 path', await send(full8), 'OUTSIDE');
  row('own attachment by its 8.3 name (long folders)', await send(join(ups, A, shortOf(at).split('\\').pop())), 'SENT ATTACHED');
}
symlinkSync(join(ups, A), join(bob, 'j-ups'), 'junction');
row('another desk through a junction to the attachment folder', await send('j-ups\\shot.png', bob), 'OUTSIDE');

board.close();
rmSync(box, { recursive: true, force: true });
console.log(`${rows.filter(Boolean).length} of ${rows.length}`);
