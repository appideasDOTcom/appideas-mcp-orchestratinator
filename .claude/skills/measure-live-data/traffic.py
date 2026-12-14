#!/usr/bin/env python3
"""How much data Orchestratinator moves on this Mac, and which half of it uses the internet.

  python3 -I traffic.py [seconds] [board-port]      default: 60 seconds, 6724

Read-only: netstat, nettop, ps and two GETs of each board route. No root, nothing left running.
macOS only. Written 2026-12-13 for the 0.19.2 "before" and "after" figures.

Reading it:
- lo0 is traffic inside the Mac; en0 is the network. One transfer inside the Mac is counted once
  as sent and once as received, so a monitor that lists programs (Stats) shows it on two rows.
- Compare a before and an after only with the same windows open and similar work going on.
- "changed" is what differs between two reads 3 s apart, with the clock fields left out.
"""
import json, subprocess, sys, time, urllib.request

SECS = int(sys.argv[1]) if len(sys.argv) > 1 else 60
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 6724
CLOCKS = {'now', 'last_seen', 'folders_at', 'uptime_seconds'}

def run(*a):
    return subprocess.run(a, capture_output=True, text=True).stdout

def links():
    out = {}
    for line in run('/usr/sbin/netstat', '-ibn').split('\n')[1:]:
        p = line.split()
        if len(p) >= 10 and p[2].startswith('<Link'):
            # From the end: lo0 has no address column, so counting from the start misreads it.
            try: out[p[0]] = (int(p[-5]), int(p[-2]))
            except ValueError: pass
    return out

def diffs(a, b, path='', out=None):
    out = [] if out is None else out
    if isinstance(a, dict) and isinstance(b, dict):
        for k in sorted(a.keys() | b.keys()):
            if k not in CLOCKS: diffs(a.get(k), b.get(k), f'{path}.{k}', out)
    elif isinstance(a, list) and isinstance(b, list) and len(a) == len(b):
        for x, y in zip(a, b): diffs(x, y, path + '[]', out)
    elif a != b: out.append(path)
    return out

print(time.strftime('%Y-%m-%d %H:%M:%SZ', time.gmtime()), '| load', run('/usr/sbin/sysctl', '-n', 'vm.loadavg').strip())
for route in ('/api/floor', '/api/state'):
    reads = []
    try:
        for i in range(2):
            t = time.time()
            with urllib.request.urlopen(f'http://127.0.0.1:{PORT}{route}', timeout=15) as r: body = r.read()
            reads.append((json.loads(body), len(body), (time.time() - t) * 1000))
            if i == 0: time.sleep(3)
        d = diffs(reads[0][0], reads[1][0])
        print(f'{route}: {reads[1][1]/1000:.0f} KB, {reads[1][2]:.0f} ms, changed fields: {len(d)} {sorted(set(d))[:6]}')
    except Exception as e: print(f'{route}: NOT READ ({e})')

nt = subprocess.Popen(['nettop', '-P', '-x', '-d', '-s', str(SECS), '-L', '2', '-J', 'bytes_in,bytes_out'],
                      stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
peak = {}; first = last = links(); t0 = t = time.time()
while time.time() - t0 < SECS:
    time.sleep(1); now = links(); n = time.time()
    for k in now:
        if k in last: peak[k] = max(peak.get(k, 0), (now[k][0] - last[k][0]) / (n - t) / 1e6, (now[k][1] - last[k][1]) / (n - t) / 1e6)
    last, t = now, n
took = t - t0
for k in ('lo0', 'en0'):
    if k in first: print(f'{k}: in {(last[k][0]-first[k][0])/took/1e6:.2f}, out {(last[k][1]-first[k][1])/took/1e6:.2f} MB/s average over {took:.0f} s, peak {peak.get(k,0):.2f} one way')
text = nt.communicate(timeout=SECS + 60)[0]
rows = [r.split(',') for r in text.split('bytes_in')[-1].split('\n')[1:] if r.count(',') >= 2]
if not rows: print('per program: NOT READ (nettop gave nothing)')
for r in sorted(rows, key=lambda r: -(int(r[1]) + int(r[2])))[:8]:
    print(f'  {r[0]:24} in {int(r[1])/SECS/1e6:.3f}  out {int(r[2])/SECS/1e6:.3f} MB/s')
print('app processes (main, server, host, network, windows; test copies add more):')
for l in run('ps', '-Axo', 'pid,%cpu,time,etime,command').split('\n'):
    if '.app/Contents/' in l and ('MacOS/Orchestratinator' in l or 'MacOS/Electron' in l):
        kind = next((w.split('=')[1] for w in l.split() if w.startswith(('--utility-sub-type', '--type=renderer', '--type=gpu'))), 'main')
        print('  ', ' '.join(l.split()[:4]), kind)
