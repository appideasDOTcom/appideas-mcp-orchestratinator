# The mutants of orchestratinator-add-ons/tools: python3 <this> <repo> <scratch dir> [<shard> <of>].
# Each breaks one rule in a copy and names the first row of tools/test.mjs that goes red: a run stops there, and only a survivor runs whole.
import subprocess, shutil, os, sys
R, S = sys.argv[1], sys.argv[2]
shard, of = (int(sys.argv[3]), int(sys.argv[4])) if len(sys.argv) > 4 else (0, 1)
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
 ('addon.mjs', "  if (raw?.author?.name === TEMPLATE.author) strict.push(", "  if (false) strict.push(", 'placeholder author allowed'),
 ('addon.mjs', "  if (!first.ok) return [first.fault, ...strict, ...words];", "  if (!first.ok) return [first.fault];", 'first fault only'),
 ('addon.mjs', "  const left = readdirSync(dir).filter((n) => !n.startsWith('.') && !files.has(n)).sort();", "  const left = [];", 'unpacked files not named'),
 ('addon.mjs', "  if (!existsSync(dir) || !statSync(dir).isDirectory()) return { fault: `${dir} is not a folder.` };", "", 'a missing folder'),
 ('tar.mjs', "    field(header, 0, 100, `${folder}/${name}`);", "    field(header, 0, 100, name);", 'packed without the folder'),
 # QA's audit of 2026-12-25: 23 of these 24 survived the suite of that day.
 ('addon-manifest.mjs', "if (ENV_REFUSED.test(n)) return", "if (false) return", 'QA: env may set NODE_OPTIONS'),
 ('addon-manifest.mjs', "if (!host) return bad(`A site", "if (false) return bad(`A site", 'QA: a site may be anything'),
 ('addon-manifest.mjs', "if (out.sensitive) return", "if (false) return", 'QA: a key may have a public default'),
 ('addon-manifest.mjs', "if (!sites.some((s) => siteCovers(s, hostname))) return", "if (false) return", 'QA: a sign-in address outside sites'),
 ('addon-manifest.mjs', "if (!m.sites) return bad('sites is missing", "if (false) return bad('sites is missing", 'QA: a sign-in with no sites'),
 ('addon-manifest.mjs', "if (typeof t !== 'string' || !tools.includes(t)) return bad(`A tool in server.everyday", "if (false) return bad(`A tool in server.everyday", 'QA: everyday names a tool that is not there'),
 ('addon-manifest.mjs', "if (!u || u.protocol !== 'https:' ||", "if (!u ||", 'QA: http links allowed'),
 ('addon-manifest.mjs', "if (obj.id === 'orchestratinator') return", "if (false) return", 'QA: id orchestratinator allowed'),
 ('addon-manifest.mjs', "connector: 4 * MB", "connector: 400 * MB", 'QA: connector of any size'),
 ('addon-manifest.mjs', "icon: 20 * 1024", "icon: 2000 * 1024", 'QA: icon of any size'),
 ('addon-manifest.mjs', "|| v.includes('..')) {", ") {", 'QA: a file name may climb out'),
 ('addon-manifest.mjs', "if (CONTROL.test(s)) return", "if (false) return", 'QA: control characters in text'),
 ('addon.mjs', "...(ahead ? [...ahead, file] : guarded(file))", "...(ahead ? [...ahead, file] : [file])", 'QA: no guard against this computer'),
 ('addon.mjs', "'--disallow-code-generation-from-strings', ", "", 'QA: eval allowed'),
 ('addon.mjs', "if (t?.inputSchema?.type !== 'object') faults", "if (false) faults", 'QA: a tool with no inputSchema'),
 ('addon.mjs', "[/<foreignObject[\\s>/]/i, 'a foreignObject'], ", "", 'QA: icon: foreignObject'),
 ('addon.mjs', "[/<image[\\s>/]/i, 'an image'], ", "", 'QA: icon: image'),
 ('addon.mjs', "[/<style[\\s>/]/i, 'a style sheet'],", "", 'QA: icon: style'),
 ('addon.mjs', "[/\\son[a-z]+\\s*=/i, 'an event attribute'],", "", 'QA: icon: events'),
 ('addon.mjs', ", [/<link\\b[^>]*\\bhref\\s*=/i, 'a <link> to another file'],", ",", 'QA: view: link'),
 ('addon.mjs', "[/<meta\\b[^>]*\\bhttp-equiv\\s*=/i, 'a <meta http-equiv>'], ", "", 'QA: view: meta'),
 ('addon.mjs', "[/@import\\b/i, 'an @import'],", "", 'QA: view: @import'),
 ('addon.mjs', "const MOST_WORDS = 100 * KB", "const MOST_WORDS = 100000 * KB", 'QA: README of any size'),
 ('addon.mjs', "for (const name of files.keys()) if (!names.includes(name)) faults.push", "for (const name of []) if (!names.includes(name)) faults.push", 'QA: an extra file inside the archive'),
 ('repo.mjs', "if (archive.length !== release.size) say(", "if (false) say(", 'QA: release.json size not compared'),
 ('tar.mjs', "!== sumOf(header)) throw", "!== sumOf(header) && false) throw", 'QA: a damaged archive header'),
 ('tar.mjs', "if (!tar.subarray(at).every((b) => b === 0)) throw", "if (false) throw", 'QA: data after the last file'),
 ('call.mjs', "values[key] = Number(text);", "values[key] = text;", 'QA: call: a number as text'),
 ('call.mjs', "process.exitCode = content.length && !out.result.isError ? 0 : 1;", "process.exitCode = !out.result.isError ? 0 : 1;", 'QA: call: no-content result passes'),
 # What the audit's fixes brought.
 ('../.gitattributes', "* -text", "# * -text", 'git turns line endings round'),
 ('check.mjs', "'--no-renames', ", "", 'base: a moved template is not named'),
 ('check.mjs', "    if (before && !existsSync(nowPath)) faults.push(", "    if (false) faults.push(", 'base: an add-on taken off'),
 ('check.mjs', "for (const path of links) faults.push(link(path));", "", 'a link in the list'),
 ('check.mjs', "isLink(join(root, path))) faults.push", "false) faults.push", 'base: a link anywhere else'),
 ('repo.mjs', "  const top = ['add-ons', 'index.json', 'featured.json']", "  const top = ['add-ons', 'featured.json']", 'index.json as a link'),
 ('check.mjs', "if (Buffer.byteLength(index.text) > INDEX_MOST) faults.push(", "if (false) faults.push(", 'an index of any size'),
 ('addon.mjs', "(?<![${JOINED}])\\\\u200c", "\\\\u200c", 'a Persian name refused'),
 ('addon.mjs', "(?<![${JOINED}\\\\p{Ext", "(?<![\\\\p{Ext", 'a Hindi name refused'),
 ('addon.mjs', "^(?![^]*notice shall be included)[^]*permission", "permission", 'the text of MIT taken for MIT-0'),
 ('check.mjs', "    if (!now) continue;", "", 'base: a release.json that cannot be read'),
 ('check.mjs', "for (const name of straysIn(root)) faults.push(", "for (const name of []) faults.push(", 'strays in add-ons/'),
 ('check.mjs', "faults.push(...sameNames(root));", "", 'two with one name'),
 ('check.mjs', "{ start: !process.argv.includes('--no-start') }", "{}", '--no-start starts them'),
 ('repo.mjs', "  if (taken) return { fault:", "  if (false) return { fault:", 'pack: a name another has'),
 ('addon.mjs', "  if (data && data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf) return", "  if (false) return", 'a byte order mark'),
 ('addon.mjs', "    for (let at = chunk.indexOf('\\n'); at !== -1 && !over; at = chunk.indexOf('\\n', from)) {", "    chunk = chunk.replace(/[\\u2028\\u2029]/g, '\\n');\n    for (let at = chunk.indexOf('\\n'); at !== -1 && !over; at = chunk.indexOf('\\n', from)) {", 'a line separator ends a line'),
 ('addon.mjs', "    if (rest.length <= LINE_MOST) return;", "    if (rest.length <= LINE_MOST * 4) return;\n    if (rest) throw new Error('grew');", 'a line of any length'),
 ('addon.mjs', "  if (broken) faults.push(", "  if (false) faults.push(", 'an icon that is not whole'),
 ('addon.mjs', "faults.push('icon.svg does not have xmlns=", "void ('icon.svg does not have xmlns=", 'an icon with no xmlns'),
 ('addon.mjs', "      if (open.pop() !== name) return", "      if (!open.pop()) return", 'icon: tags closed out of order'),
 ('addon.mjs', "if (new Set(names).size !== names.length) return", "if (false) return", 'icon: an attribute twice'),
 ('addon.mjs', "if (n.includes(':') && !prefixes.has(n.split(':')[0])) return", "if (false) return", 'icon: a prefix not declared'),
 ('addon.mjs', "      if (!open.length && seen) return", "      if (false) return", 'icon: two at the top'),
 ('addon.mjs', "      if (!open.length && words.trim()) return", "      if (false) return", 'icon: words outside'),
 ('addon.mjs', " && !comment(m.index + m[0].search(/\\S/))", "", 'a package named in a comment'),
 ('addon.mjs', "(https?:\\/\\/|\\/\\/[a-z0-9-]+\\.[a-z])/i,", "(https?:)?\\/\\//i,", 'a comment after data ='),
 ('addon.mjs', "      if (me?.name !== manifest.id || me?.version !== manifest.version) faults.push(", "      if (false) faults.push(", 'answers under another version'),
 ('addon.mjs', "        if (!cursor) break;", "        break;", 'one page of tools'),
 ('addon.mjs', "      if (!(await request('ping')).result) faults", "      if (false) faults", 'ping not asked'),
 ('addon.mjs', "      if (!(await request('orchestratinator/unknown')).error) faults", "      if (false) faults", 'an unknown request not asked'),
 ('addon.mjs', "        if (c) faults.push(`What tools/list says", "        if (false) faults.push(`What tools/list says", 'a hidden character in a tool'),
 ('addon.mjs', "  strict.push(...hiddenFaults(raw));", "", 'a hidden character in the manifest'),
 ('addon.mjs', "\\\\p{Extended_Pictographic}\\\\p{Emoji_Modifier}\\\\ufe0f])", "])", 'an emoji refused'),
 ('addon.mjs', "if (raw?.[k] === TEMPLATE[k]) strict.push", "if (false) strict.push", 'the template\'s id and name'),
 ('addon.mjs', "raw.description.startsWith(TEMPLATE.description)) strict.push", "false) strict.push", 'the template\'s description'),
 ('addon.mjs', "  if (TEMPLATE.readme.some((t) => says('README.md').includes(t))) strict.push", "  if (false) strict.push", 'the template\'s README'),
 ('addon.mjs', "  if (says('LICENSE').includes(TEMPLATE.author)) strict.push", "  if (false) strict.push", 'the template\'s copyright line'),
 ('addon.mjs', "  if (wants && says('LICENSE').trim() && !wants.test(says('LICENSE'))) strict.push", "  if (false) strict.push", 'a license over another\'s text'),
 ('call.mjs', "    if ([...text].length > 500) misuse(", "    if (false) misuse(", 'call: a setting of any length'),
 ('call.mjs', "process.exitCode = content.length && !out.result.isError ? 0 : 1;", "process.exit(content.length && !out.result.isError ? 0 : 1);", 'call: a long result cut short'),
 ('../template/connector.js', "  if (unknown !== undefined) return failure(", "  if (false) return failure(", 'template: a misspelt argument dropped'),
 ('../template/connector.js', " && text !== '.' && text !== '..'", "", 'template: an id that climbs'),
]
M = M[shard::of]
node = shutil.which('node')
major = int(subprocess.run([node, '-p', 'process.versions.node.split(".")[0]'], capture_output=True, text=True).stdout or 0)
if major < 24: sys.exit(f'Node {major} is first on PATH, and the tools need 24: . scripts/node-floor.sh')

def run(i, f=None, a='', b=''):
    d = os.path.join(S, 'mut', f'{shard}-{i}')
    shutil.rmtree(d, ignore_errors=True)
    for n in ('tools', 'template'): shutil.copytree(os.path.join(R, n), os.path.join(d, n))
    shutil.copy(os.path.join(R, '.gitattributes'), d)
    os.mkdir(os.path.join(d, 'tmp'))
    if f:
        p = os.path.normpath(os.path.join(d, 'tools', f))
        s = open(p).read()
        if a not in s: shutil.rmtree(d); return None
        open(p, 'w').write(s.replace(a, b, 1))
    # (its scratch folder is under this one, since a run that is stopped does not clear it)
    r = subprocess.Popen([node, os.path.join(d, 'tools', 'test.mjs')], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env={**os.environ, 'TMPDIR': os.path.join(d, 'tmp')})
    fails, last = [], []
    for l in r.stdout:
        last = (last + [l.strip()])[-6:]
        if l.startswith('FAIL '): fails.append(l[5:].strip()); r.kill(); break
    code = r.wait()
    # Red with no row named: the suite itself fell over, which is said as that.
    if code and not fails: fails = ['THE SUITE STOPPED: ' + ' '.join(last)[-200:]]
    shutil.rmtree(d, ignore_errors=True)
    return (code, fails)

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
