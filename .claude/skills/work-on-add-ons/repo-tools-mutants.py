# The mutants of orchestratinator-add-ons/tools: python3 <this> <repo> <scratch dir>. Each breaks one rule in a copy and names the rows of tools/test.mjs that go red.
import subprocess, shutil, os, sys
R, S = sys.argv[1], sys.argv[2]
M = [
 ('addon.mjs', "args: ['--permission', `--allow-fs-read=${dir}`, '--disallow-code-generation-from-strings', ...(ahead ? [...ahead, file] : guarded(file))],", "args: [...(ahead ? [...ahead, file] : guarded(file))],", 'no permission flags'),
 ('addon.mjs', "env: { ...own, ...envOf(manifest, values) },", "env: { ...process.env, ...envOf(manifest, values) },", 'the whole environment'),
 ('addon.mjs', "  if (raw && typeof raw === 'object' && !raw.compatibility) strict.push(", "  if (false) strict.push(", 'compatibility not required'),
 ('addon.mjs', "  const strict = strictFaults(raw);", "  const strict = [];", 'no strict faults'),
 ('addon.mjs', "    if (!files.has(name)) words.push(`${name} is not in the folder.`);", "    if (false) words.push('');", 'LICENSE and README not required'),
 ('addon.mjs', "    if (text === null) faults.push(`${name} is not text.`);", "    if (text === null) continue;", 'binary allowed'),
 ('addon.mjs', "  if (m.icon && texts.has(m.icon)) faults.push(...iconFaults(texts.get(m.icon)));", "", 'icon unchecked'),
 ('addon.mjs', "  if (m.view && texts.has(m.view.entry_point)) faults.push(...viewFaults(m.view.entry_point, texts.get(m.view.entry_point)));", "", 'view unchecked'),
 ('addon.mjs', "    faults.push(...loads);", "", 'imports unchecked'),
 ('addon.mjs', "for (const n of names) if (!declared.includes(n)) faults.push(", "for (const n of []) if (!declared.includes(n)) faults.push(", 'extra tool allowed'),
 ('addon.mjs', "for (const n of declared) if (!names.includes(n)) faults.push(", "for (const n of []) if (!names.includes(n)) faults.push(", 'missing tool allowed'),
 ('addon.mjs', "        faults.push(`${entry} did not end within ${END_MS / 1000} seconds of stdin closing.`);", "", 'staying allowed'),
 ('addon.mjs', "try { m = JSON.parse(line); } catch { finish(`${entry} wrote a line to stdout that is not JSON; stdout carries only its answers.`); return; }", "try { m = JSON.parse(line); } catch { return; }", 'words on stdout allowed'),
 ('repo.mjs', "if (sha256(archive) !== release.sha256) say(", "if (false) say(", 'sha256 not compared'),
 ('repo.mjs', "    else if (!beside.equals(files.get(name))) say(", "    else if (false) say(", 'folder not compared with archive'),
 ('repo.mjs', "  for (const n of here) if (!names.includes(n)) say(", "  for (const n of []) if (!names.includes(n)) say(", 'extra file allowed'),
 ('repo.mjs', "  if (json(release) !== json(expected)) say(", "  if (false) say(", 'release.json not compared'),
 ('repo.mjs', "  if (m.id !== id) say(", "  if (false) say(", 'id need not be the folder'),
 ('repo.mjs', "    if (order === 0 && !again) return { fault:", "    if (false) return { fault:", 'pack: same version other bytes'),
 ('repo.mjs', "    if (order === 0 && !again) return { fault:", "    if (order === 0 && again) return { fault:", 'pack: --again turned round'),
 ('call.mjs', "if (missing) misuse(", "if (false) misuse(", 'call: a required setting need not be filled'),
 ('call.mjs', "if (!m.server.tools.includes(tool)) misuse(", "if (false) misuse(", 'call: any tool name'),
 ('call.mjs', "[`--allow-fs-read=${shim}`, '--require', shim]", "[`--allow-fs-read=${shim}`]", 'call: the stand-in not loaded'),
 ('validate.mjs', "if (m.server?.entry_point) console.log('The connector started and listed its tools. No tool was called.');", "", 'validate: no-tool-called line gone'),
 ('repo.mjs', "    if (order < 0) return { fault:", "    if (false) return { fault:", 'pack: older version'),
 ('check.mjs', "readFileSync(indexPath, 'utf8') !== index.text", "false", 'index not compared'),
 ('check.mjs', "  if (touched.length && others.length) faults.push(", "  if (false) faults.push(", 'tools with a submission'),
 ('check.mjs', "  if (touched.length > 1) faults.push(", "  if (false) faults.push(", 'two add-ons'),
 ('check.mjs', "    if (order < 0) faults.push(", "    if (false) faults.push(", 'base: older'),
 ('check.mjs', "    if (order === 0 && now.sha256 !== before.sha256) faults.push(", "    if (false) faults.push(", 'base: same version'),
 ('tar.mjs', "    if (type !== '0' && type !== '\\0') throw", "    if (false) throw", 'links and folders unpacked'),
 ('tar.mjs', "    if (textAt(header, 345, 155) || !NAME.test(name) || name.includes('..')) throw", "    if (false) throw", 'any name unpacked'),
 ('tar.mjs', "    if (files.some((f) => f.name.toLowerCase() === name.toLowerCase())) throw", "    if (false) throw", 'a name twice'),
 ('tar.mjs', "    if (files.length === MOST_FILES) throw", "    if (false) throw", 'any number of files'),
 # Survives on purpose: gunzip's own limit (maxOutputLength) is reached first. Kept as the second check.
 ('tar.mjs', "    if (total > MOST_UNPACKED) throw", "    if (false) throw", 'any size (expected to survive)'),
 ('tar.mjs', "    if (inFolder === null || !FOLDER.test(inFolder)) throw", "    if (false) throw", 'a file at the top unpacked'),
 ('tar.mjs', "    if (folder !== null && inFolder !== folder) throw", "    if (false) throw", 'two folders unpacked'),
 ('tar.mjs', "  if (folder === null) throw new ArchiveFault('The archive is empty.');", "", 'an empty archive'),
 ('repo.mjs', "  if (folder !== m.id) say(", "  if (false) say(", 'folder need not be the id'),
 ('addon.mjs', "  if (raw?.author?.name === TEMPLATE_AUTHOR) strict.push(", "  if (false) strict.push(", 'placeholder author allowed'),
 ('addon.mjs', "  if (!first.ok) return [first.fault, ...strict, ...words];", "  if (!first.ok) return [first.fault];", 'first fault only'),
 ('addon.mjs', "  const left = readdirSync(dir).filter((n) => !n.startsWith('.') && !files.has(n)).sort();", "  const left = [];", 'unpacked files not named'),
 ('addon.mjs', "  if (!existsSync(dir) || !statSync(dir).isDirectory()) return { fault: `${dir} is not a folder.` };", "", 'a missing folder'),
 ('tar.mjs', "    field(header, 0, 100, `${folder}/${name}`);", "    field(header, 0, 100, name);", 'packed without the folder'),
]
node = shutil.which('node')
major = int(subprocess.run([node, '-p', 'process.versions.node.split(".")[0]'], capture_output=True, text=True).stdout or 0)
if major < 24: sys.exit(f'Node {major} is first on PATH, and the tools need 24: . scripts/node-floor.sh')

def run(i, f=None, a='', b=''):
    d = os.path.join(S, 'mut', str(i))
    shutil.rmtree(d, ignore_errors=True)
    shutil.copytree(os.path.join(R, 'tools'), os.path.join(d, 'tools'))
    shutil.copytree(os.path.join(R, 'template'), os.path.join(d, 'template'))
    if f:
        p = os.path.join(d, 'tools', f)
        s = open(p).read()
        if a not in s: return None
        open(p, 'w').write(s.replace(a, b, 1))
    r = subprocess.run([node, os.path.join(d, 'tools', 'test.mjs')], capture_output=True, text=True)
    shutil.rmtree(d, ignore_errors=True)
    return (r.returncode, [l[5:] for l in r.stdout.split('\n') if l.startswith('FAIL ')])

# The control first. On 2026-12-25 every mutant read "red" for the same two
# rows: Node 20 was on PATH, and the unbroken tools were red as well.
code, fails = run('control')
if code or fails: sys.exit('the tools are red as they are, so nothing below would mean anything: ' + '; '.join(fails)[:400])
from concurrent.futures import ThreadPoolExecutor
red = 0
with ThreadPoolExecutor(6) as pool:
    for (f, a, b, name), got in zip(M, pool.map(lambda x: run(x[0], *x[1][:3]), enumerate(M))):
        if got is None: print('NOT FOUND', name); continue
        ok = got[0] != 0 and bool(got[1]); red += ok
        print(('red  ' if ok else 'SURVIVED ') + name + ': ' + '; '.join(got[1])[:140])
print(red, 'of', len(M), 'red')
