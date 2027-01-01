#!/usr/bin/env python3
"""Is https://appideas.com/privacy-policy/ still true of the code?

Reads the live page and the source each Orchestratinator sentence rests on
(the service's and the phone's repos beside this one, and this repo), against
baseline.json: what was read when the page was last checked. Read-only.

  check.py              every row; exit 1 if any needs reading
  check.py --accept     record today's source as read, AFTER reading what changed
  check.py --page FILE  a saved or staging copy of the page instead of the live one
  --service DIR  --phone DIR  --core DIR   other checkouts
"""
import argparse, fnmatch, hashlib, html, json, re, subprocess, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
CORE = HERE.parents[2]
URL = 'https://appideas.com/privacy-policy/'

p = argparse.ArgumentParser()
p.add_argument('--accept', action='store_true')
p.add_argument('--page')
p.add_argument('--core', default=CORE)
p.add_argument('--service', default=CORE.parent / 'orchestratinator-service')
p.add_argument('--phone', default=CORE.parent / 'orchestratinator-mobile')
a = p.parse_args()
core, service, phone = Path(a.core), Path(a.service), Path(a.phone)


def files(root, *globs):
    """One hash over the files, by name and content. None matched is an error, never a pass."""
    found = sorted(f for g in globs for f in root.glob(g))
    if not found:
        raise FileNotFoundError(f'{root}: no file matches {", ".join(globs)}')
    h = hashlib.sha256()
    for f in found:
        h.update(f.relative_to(root).as_posix().encode() + b'\0' + f.read_bytes() + b'\0')
    return h.hexdigest()


def read_at(root, globs, want):
    """The newest commit whose files hash to the baseline, so a changed row says what to diff from. None if none does."""
    git = lambda *x: subprocess.run(['git', '-C', str(root), *x], capture_output=True)
    dirs = sorted({g.rsplit('/', 1)[0] if '*' in g else g for g in globs})
    for c in git('log', '--format=%h', '--', *dirs).stdout.decode().split():
        names = git('ls-tree', '-r', '--name-only', c, '--', *dirs).stdout.decode().splitlines()
        h = hashlib.sha256()
        # fnmatch's * crosses a slash and a glob's does not, so the depth is compared too.
        for f in sorted(Path(n) for n in names if any(fnmatch.fnmatch(n, g) and n.count('/') == g.count('/') for g in globs)):
            h.update(f.as_posix().encode() + b'\0' + git('show', f'{c}:{f.as_posix()}').stdout + b'\0')
        if h.hexdigest() == want:
            return f'git -C {root} diff {c} HEAD -- {" ".join(dirs)}'
    return None


def phone_packages():
    d = json.loads((phone / 'package.json').read_text())['dependencies']
    return sorted(d)  # names only: a version bump is not a new library


def push_fields():
    return json.loads((core / 'docs/contracts/board.push.json').read_text())


def push_item():
    d = push_fields()
    d = d.get('value', d)
    found = []

    def walk(x):
        if isinstance(x, dict):
            for k, v in x.items():
                if k in ('item', 'no agent words'):
                    found.append(f'{k}: {v}')
                walk(v)
        elif isinstance(x, list):
            for v in x:
                walk(v)
    walk(d)
    if not found:
        raise ValueError('board.push.json names no item')
    return found


# name, the page's own words it backs, how it is read, what to ask when it changed
ROWS = [
    ('service: what the database holds', 'It keeps:',
     (service, ['internal/store/migrations/*.sql']),
     'a new table or column about a person goes in "It keeps", and in the service repo\'s docs/privacy-facts.md and docs/DELETE-A-PERSON.md'),
    ('service: abuse limits, emailed codes', 'up to 48 hours',
     (service, ['internal/store/links.go']),
     'MailSendsKept is still 48 h, and subjectOf still hashes'),
    ('service: removing a phone', 'deletes its notification token',
     (service, ['internal/store/devices.go', 'internal/store/push.go']),
     'RemoveDevice still deletes the row and revokes the key at once'),
    ('service: what a notification says', 'A phone notification can name your computer',
     (service, ['internal/push/words.go']),
     'who, team, tool, computer and "in a meeting" only; no agent text'),
    ('service: the website account', 'If you accept and don\'t already have an appideas.com account',
     (service, ['internal/accounts/accounts.go']),
     'what the website sends at sign-in, and that an account is made on accepting, not on inviting'),
    ('service: who sends the email', 'SendGrid',
     (service, ['internal/mail/mail.go']),
     'the provider, and that open and click tracking are still off'),
    ('phone: its libraries', 'we don\'t collect analytics or crash reports',
     phone_packages,
     'a new library: does it, or a native part it pulls in, send anything out? Read its android/build.gradle and podspec, not only its name (ML Kit came inside expo-camera)'),
    ('phone: disconnecting', 'disconnect it in the phone app while it\'s online',
     (phone, ['src/controllers/sessionStore.ts']),
     'offline, the phone forgets its key and the service is not told'),
    ('board: what a notification is made from', 'It doesn\'t include what an agent wrote',
     push_item,
     'the fields the board gives the service; no question, command or message text'),
]


def plain(t):
    t = re.sub(r'(?s)<(script|style)\b.*?</\1>', ' ', t)
    t = html.unescape(re.sub(r'<[^>]+>', ' ', t))
    t = t.replace('’', "'").replace('‘', "'").replace('“', '"').replace('”', '"')
    return re.sub(r'\s+', ' ', t)


if a.page:
    page = Path(a.page).read_text(encoding='utf8')
else:
    got = subprocess.run(['curl', '-fsS', '--max-time', '30', URL], capture_output=True, text=True)
    if got.returncode:
        sys.exit(f'COULD NOT READ the page: {got.stderr.strip()}')
    page = got.stdout
page = plain(page)

store = HERE / 'baseline.json'
base = json.loads(store.read_text()) if store.exists() else {}
now, bad = {}, 0
for name, words, read, ask in ROWS:
    try:
        now[name] = files(read[0], *read[1]) if isinstance(read, tuple) else read()
    except (OSError, ValueError, KeyError) as e:
        print(f'CANNOT READ  {name}\n             {e}')
        bad += 1
        continue
    if words not in page:
        print(f'PAGE CHANGED {name}\n             the page no longer says: {words}\n             read the page, then fix this row')
        bad += 1
    if a.accept or now[name] == base.get(name):
        print(f'same         {name}')
        continue
    bad += 1
    print(f'READ IT      {name}\n             the page says: {words}\n             check: {ask}')
    if isinstance(read, tuple):
        print(f'             read: {read_at(*read, base.get(name)) or "no commit has the files last read; diff from the last release tag"}')
    if isinstance(now[name], list) and isinstance(base.get(name), list):
        print(f'             new: {[x for x in now[name] if x not in base[name]]}  gone: {[x for x in base[name] if x not in now[name]]}')

if a.accept:
    if bad:
        sys.exit('not recorded: a row could not be read, or the page changed')
    store.write_text(json.dumps(now, indent=1) + '\n')
    print('recorded as read')
    sys.exit(0)
print(f'\n{len(ROWS)} rows, {bad} to read' if bad else f'\n{len(ROWS)} rows, all as they were when last read')
sys.exit(1 if bad else 0)
