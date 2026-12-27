# The security model

Short version: **the network is the boundary.** Agents authenticate to `/mcp`
with one shared secret; the dashboard asks for nothing at all. That is a
deliberate trade for the shape this runs in — one machine, one person, one
trusted network — and this page is where the trade is spelled out so you can
decide whether it fits yours.

## In the desktop app

The app's board listens on this computer only (`127.0.0.1`), so nothing on
your network can reach it directly. With sharing on or a phone connected,
requests also arrive through the Orchestratinator service, each one signed
(below, "Sharing and the phone"). The app makes its own key and writes it into each
desk it sets up; there is nothing to configure. The rest of this page is
about the board you [run from source](run-from-source.md), which is published
on your network by default.

On your own computer, anyone who can open the board can message a desk and
answer its prompts. A desk runs in the permission mode you left its
conversation in, or your Claude Code default, and otherwise in `auto`. Taking
a folder onto the floor also adds one rule to that folder's
`.claude/settings.local.json`, `mcp__orchestratinator`, so the board's own
tools don't ask for permission there. Leave desk removes it.

## Sharing and the phone

Sharing and the phone are the desktop app's. A board run from source never
connects to the service.

- **The app dials out; nothing opens a port.** The app keeps one connection
  to the service, over TLS, and requests from a guest or your phone come down
  it. Your router and firewall are unchanged.
- **Every relayed request is signed.** The app signs who each request is from
  and what they may do, and the board checks that signature before any route
  runs. A board with no relay secret refuses any request that claims to be
  relayed.
- **A guest reaches only what was shared with them.** A guest's requests reach
  the floors of the buildings their invitation opens and nothing else: no
  other floor, no Settings, no backup, no server details.
- **Each agent's controls are its own person's.** Anyone on a shared floor can
  message or nudge an agent and answer its questions. Only an agent's own
  person allows its permissions, starts or stops it, changes its model,
  Autopilot, name or place, or reads its earlier conversations whole. A guest
  can't start or drive Claude Code on another person's computer.
- **Some things happen only at the computer.** Open in Claude, Open in VS
  Code, the folder dialog and Sign in to Claude open something on the board's
  own screen, so a relayed request for them is refused in words.
- **Removing someone ends their access at once**, in-flight requests
  included.
- **The relay carries; it doesn't keep.** The service never stores or logs
  what your agents say or send. It keeps the account and sharing records
  sharing needs, and how much traffic each computer relayed each month,
  never what it was. Its
  access keys are stored only as SHA-256 hashes.
- **A phone holds one key, and no other secret.** The mobile app stores one device
  key in the iOS Keychain or Android Keystore. It holds no agents, code or
  conversations: it reads them from your computer while it is open. Its key
  reaches only what you can reach yourself, and **Remove** in the desktop app (or
  **Disconnect this device** on the phone) ends it at once.
- **A notification never carries what your agents say.** The board tells the
  service who is waiting, on which team or meeting, and whether it is a
  question, a permission (with the tool's name) or a nudge. That is all a
  notification can show.
- In the board's activity log, an action that arrived through the relay is
  attributed to the person's name with `(remote)`.

## Add-ons

You add an add-on in **Settings ▸ Add-ons**, and its card says what it does
before you do. Only the floors you choose get its tools, and a guest can't
add, change or remove one.

- **An add-on's program is confined.** It can use the web, but it can't read
  your files, change anything on your computer or start other programs.
- **A person reads every add-on on
  [the public list](https://github.com/appideasDOTcom/orchestratinator-add-ons)**
  before it goes there. Read one from anywhere else yourself before you add
  it.
- **Keys and sign-ins stay on your computer** and are never in a backup.
- **Its window runs in a sandbox** with no network of its own.
- **An add-on can be told when your agents work or wait for you**, never what
  they say.

## The host only reaches out

The host on each computer (the part that runs its desks' Claude Code) makes
every connection itself, to the board. The board never connects to a
computer, and nothing on a computer listens for it.

## The shared secret

Every MCP client presents one shared key. It's a doorlock, not a security
model: one static token for all agents, no rotation, and `X-Agent` is still
self-asserted — anyone holding the key can claim to be anyone. It exists so
something that stumbles onto the port can't read and write the board.

Generate one and put it in `.env` (gitignored, and read by both
`docker compose` and `npm start`):

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

```ini
# .env
ORCH_AUTH_TOKEN=<the generated value>
ORCH_AUTH_MODE=enforce
```

Clients send it as `X-Orchestratinator-Key: <token>` (or
`Authorization: Bearer <token>`). `/health` stays open so the container
healthcheck keeps working. Compose refuses to start without `ORCH_AUTH_TOKEN`,
rather than quietly bringing up an unlocked server.

On a workstation the key is in three kinds of file, each readable by its
owner only: a desk's binding (`~/.claude.json` for one taken from the
floor, or the repo's `.mcp.json`), the host's `~/.orchestratinator/host.json`
when it was installed with `--token`, and, since 0.12.9, one small file per
extra desk an agent has in a folder that is already a desk
(`~/.orchestratinator/seats/*.mcp.json`, mode 600; the binding that desk's
Claude Code is started with). The host writes those itself, with the key it
already holds, and removes each when its desk is left. The board never
sends a key to a host.

### Turning it on without interrupting anyone

Restarting straight into `enforce` cuts off every agent whose `.mcp.json`
hasn't been updated yet — including one that's mid-task. `ORCH_AUTH_MODE=warn`
exists for that window: a missing or wrong key is logged and **allowed
through**.

1. Set `ORCH_AUTH_TOKEN` and `ORCH_AUTH_MODE=warn` in `.env`, then
   `docker compose up -d`.
2. Add the header to each repo's `.mcp.json` and reload those windows.
3. Watch `docker compose logs -f orchestratinator` until no `auth WARN` lines
   appear — that means every live client is sending the key.
4. Flip to `ORCH_AUTH_MODE=enforce`, `docker compose up -d`.

A rejected client gets `503` with a JSON-RPC error explaining which header to
set — it never reaches a tool and never appears on the dashboard. `503`, not
`401`: Claude Code remembers a `401` on an MCP server as "needs
authentication" under the server's name, and every board's binding on a
computer is called `orchestratinator`, so one board's wrong key would mark
every board on that computer. The hook's `/api/ingest` still answers `401`.

## The dashboard is not guarded

The secret does not guard the page. `/`, `/api/state`, `/api/activity` and
every `/api/admin/*` route answer anything that can reach the port — no key, no
cookie, no sign-in. (A request through the sharing relay is the exception: it
is signed, and a guest's reaches no `/api/admin` route.) The board renders every message body on every channel to
anyone who can reach it, and its operator buttons work for them too.

So the port is the boundary. `docker-compose.yml` publishes it on every
interface so other machines on your network can use the board, which is right
for a trusted LAN and wrong for anything else. Put back the `127.0.0.1:` prefix
on the `ports:` line to make it this machine only, and don't forward it through
a tunnel of your own unless you mean to hand out the board. (The desktop app's
sharing is not such a tunnel: every request through it is signed and scoped.)

### What guards operator actions

One thing, and it isn't authentication: **`/api/admin/*` refuses a request that
came from another site.** A foreign `Origin` or `Sec-Fetch-Site: cross-site` is
a `403`. That is the whole check.

It's worth having even with the board wide open, because "open to this machine"
and "open to every page this machine's browser happens to load" are very
different statements and only the first one was intended. Any web page you
visit can fire a `POST` at `localhost:8787`; none of them may drive your board.

It is explicitly *not* doing the other half of the job. Anything that can reach
the port and speak HTTP can take any operator action — no key, no cookie, no
token. On a machine behind a firewall, on a network you control, that's the
trade this build makes on purpose. It is also what makes the routes trivially
scriptable:

```bash
curl -s -X POST http://localhost:8787/api/admin/agent/advance \
  -H 'content-type: application/json' \
  -d '{"channel":"my-channel","agent":"pro","up_to_id":560}'
```

## What the floor puts on the server

Full prompts and full replies, on a dashboard that has no sign-in. That is a
bigger claim than the board ever made and is worth being deliberate about —
read the note on publishing the port, above, and mean it. Three things follow:

- `/api/ingest` (where the workstation plugin posts) takes the **same shared
  secret as `/mcp`**, and refuses without it.
- `turns` and `agent_sessions` are **excluded from backups**. A backup is meant
  to be a file you can email yourself; that stops being true the moment it
  carries everything anyone typed. The cast (`personas`) is included, since
  it's an operator decision that would otherwise vanish on a restore.
- Conversations are **trimmed** to the newest `TURN_RETENTION` turns per desk
  (default 400). The floor shows a live tail, not an archive — the archive is
  the transcript on the workstation that produced it, which is complete
  already.

`tool_input` never crosses the wire whole: the hook reduces it to the one
descriptive field that becomes the collapsed line, so writing a file does not
put that file on the network.

## An agent sending another a file

The `send_file` board tool moves a file from one agent's computer to
another agent on the same floor, which on a shared building can be a guest's
computer. Three rules bound it:

- **Only the desk's own agent can send from it.** The tool takes no channel
  or agent argument. The sender is the connection's own binding, and the
  board asks only that desk's host to read the file. A guest's connection
  naming one of the owner's desks, or one of the owner's agents, is refused.
- **Only from the desk's folder or its own attachments.** The host reads the
  file only if its real path, links followed, is inside the desk's folder, or
  is an attachment this host fetched for that desk. The host keeps which
  desks each attachment was for beside the attachment. One sent to another
  desk on the same computer is refused, and so is one with no such record.
  An attachment fetched before 0.19.8 may be sent on by any desk on that
  computer, though not by a second session, until it is cleaned up.
  The refusal says the path is outside the folder, never whether a file is
  there, and the file read is the one that was checked.
  A desk's board tools run without asking in a folder the floor took, so
  this check is the host's own, not Claude Code's Read permission.
- **One file, up to 100 MB,** streamed to the board and handed to the
  receiver as an attachment named as coming from the sender.

## A note on the sign-in that used to be here

Earlier versions had dashboard accounts: a `users` table of scrypt hashes,
login cookies in `ui_sessions`, a sign-in page, and a per-process admin token
the page exchanged its credential for. All of it is gone, and **the first start
after upgrading drops both tables** — announced in the log, because a migration
that destroys data silently is one you find out about from its absence.

It was ceremony for the shape this actually runs in: one machine, one person,
one trusted network. A password in front of a board that only that machine's
owner can route to was buying nothing and costing a login page, a throttle, a
cookie policy, and a read-only mode to maintain.

What's left is the honest version of the same boundary. Agents authenticate to
`/mcp` with the shared secret. The board doesn't authenticate anyone at its
own port, so operator actions taken there are attributed to the literal
`operator` — the
board knows a human did it, and no more than that. If you ever need to hand
this to more than one person, the sign-in is in the git history rather than in
this file.

## Notes & limits

**The floor can put a desk in any folder on a host.** "Take a desk" picks
from the host's disk — in the host's own folder dialog, opened on that
machine's screen, or in a list of it drawn in the page for a host that has no
dialog — anything the host's user can read, and binds the folder chosen. The `roots` in `host.json` are where
the host looks for desks on its own, not a limit on what may be picked. They
were a fence once (2026-09-10); it went, because the board runs on localhost
and that is the security model this file describes.


- **The network is the boundary. There is no second one for the dashboard.**
  The shared secret keeps a casual port-scan off `/mcp`, but it's one static
  key for every agent, and the board itself asks for nothing at all. Do not put
  a board you run from source on a real address or forward it through a
  tunnel.
- **`X-Agent` is honor-system identity**, not a security boundary — everyone
  shares one key, so holding it lets you claim to be any agent. Fine for
  coordinating your own agents.
- **`operator` is a name, not an identity.** Every action taken at the board's
  own port is attributed to the literal `operator`, because with no sign-in the server
  genuinely cannot say who took it — only that it wasn't an agent. That much
  the label is good for: human cleanup never gets mistaken for an agent
  finishing work.
- **A restore is the one action with more reach than channel deletion.** It
  replaces every table a backup covers. The typed confirmation and the
  `data/pre-restore-*.json` snapshot are the whole safety net; there is no undo
  button. See [backups & migration](backup-and-migration.md).
