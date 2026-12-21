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

`app/` is not kept here, because it is the desktop repo's code. Before a
run, copy `src/main/tunnel.ts` (and `relay-hop.ts`, which it imports) from
orchestratinator-desktop at the commit being measured into `app/`, beside a
`package.json` of `{"type":"module"}`. Node 24 runs the `.ts` as it is.
A variant under test (a drain, say) goes beside it under its own name.

## A run

    node run.mjs <tunnel.ts|variant.ts> <rate B/s> <WIN> <CONN> <size MB>
    node run.mjs tunnel.ts 1048576 4194304 1073741824 95

The second line is the service's real settings in Go's http2 defaults:
4 MiB stream window, 1 GiB connection window. Give each run about 3 s
before the next one: a run started while the last one's ports are still
held hangs. Then end that runner by its pid, never by name.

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
