# tunnel-n7: a small request behind a big file in an owner's tunnel

The rig from 0.19.9 N7 (core-windows). It measures how long a guest's
small request waits while a large file goes through an owner's tunnel. The
tunnel is HTTP/2 over a WebSocket from the desktop app to the service, and
what decides the wait is the service's windows and how the app drains the
socket. Nothing in it is Windows-only. Every part runs on 127.0.0.1, and
nothing reaches a real service.

## Parts

| File | Stands in for |
|---|---|
| `serve.mjs` | the owner's board: `/api/host/upload` streams SIZE bytes, `/ping` answers at once (port 8979) |
| `svc.mjs` | the service's side: a WebSocket at `/v1/tunnel` and an HTTP/2 client over it, initial stream window WIN, connection window CONN. It asks for the big file, then times small requests until the file is in, and prints one JSON line (port 8981) |
| `throttle.mjs` | the owner's upload line: a TCP hop at RATE bytes/s, app → service (port 8982) |
| `app.mjs` | the desktop app: its `Tunnel` class, from `app/<file>` |
| `run.mjs` | starts all four, prints the reading, and ends each process it started by its own handle |
| `fetch.mjs` | separate: a host's `fetchUpload` from a core tree, pinging the board every 200 ms (a host's event loop during a big download) |
| `pull.mjs` | separate: a guest pulling a big file through the real dev service, timing small calls beside it (0.19.10 S1). Reads `kit.env` beside it (S1_KEY, S1_BASE, S1_BIG, S1_SMALL), which the service developer sends and which is deleted when the measuring ends |

`app/` is not kept here, because it is the desktop repo's code. Before a
run, copy `src/main/tunnel.ts` (and `relay-hop.ts`, which it imports) from
orchestratinator-desktop at the commit being measured into `app/`, beside a
`package.json` of `{"type":"module"}`, and a `relay-hop.js` of
`export * from './relay-hop.ts';` (tunnel.ts imports `./relay-hop.js`).
Node 24 runs the `.ts` as it is.
A variant under test (a drain, say) goes beside it under its own name.

## A run

    node run.mjs <tunnel.ts|variant.ts> <rate B/s> <WIN> <CONN> <size MB> [RTT ms]
    node run.mjs tunnel.ts 1048576 4194304 1073741824 95 100

The second line is the service's real settings in Go's http2 defaults:
4 MiB stream window, 1 GiB connection window. RTT (0 by default) holds each
direction RTT/2 ms in the hop, so one stream's top speed shows as window ÷
RTT. The runner ends once the reading is printed. Give each run about 3 s
before the next one: a run started while the last one's ports are still
held hangs.

## What it read (0.19.9, Node 24, e3-pc15)

A small request's p50 / max in ms, with 95 MB going through:

| Setup | 1 MB/s | 5 MB/s |
|---|---|---|
| As 0.19.9 ships (4 MiB / 1 GiB, no drain) | 3988 / 4103 | 638 / 744 |
| The app draining the socket at 256 KiB | 1107 / 1132 | 219 / 234 |
| The app draining at 16 KiB | 644 / 798 | not run |
| The service's windows at 64 KiB | 44 / 76 | not run |

The 95 MB took the same time in every row. desktop-dev built the drain in
0.19.9. The service's window is in the backlog, and this rig is how to
read it again.

## What it read (0.19.10 S1, Node 24, e3-pc15)

40 MB, desktop a79a70b's tunnel.ts (with the drain): the 40 MB time / a
small request's p50, in ms.

| Windows | 1 MB/s, RTT 20 / 100 / 250 | 5 MB/s, RTT 20 / 100 / 250 |
|---|---|---|
| 4 MiB / 1 GiB | 42101/1112 · 42002/1109 · 42190/1370 | 8514/233 · 8534/331 · 8697/462 |
| 1 MiB / 4 MiB | 42206/854 · 42016/850 · 42135/846 | 8566/119 · 8506/118 · 14888/263 |
| 256 KiB / 1 MiB | 42333/196 · 42210/195 · 60599/313 | 8536/43 · 19412/111 · 44182/260 |
| 64 KiB | 43329/54 · 112656/121 · 271759/323 | 33952/53 · 109655/119 · 223607/320 |

Through the real dev service (pull.mjs, 95 MB, one run each), MB/s and a
small call's p50 / p90 / max in ms, from the PC: 4 MiB 0.51, 184/8137/13850;
1 MiB 0.74, 1657/2051/3077; 256 KiB 0.49, 914/1272/1706. The service took
1 MiB / 4 MiB in 0.19.10 (broker.go).
