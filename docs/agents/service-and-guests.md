# The service: buildings, relayed requests, guests, files between agents

## The service round: buildings, a relayed request, guests (M1 2026-11-24, M2 2026-11-25)

costmo's brief that day: a paid service, for the **desktop app only** (the
Docker app never connects to it), for agents on several computers in one
building, and for operating your own board from a phone or
app.orchestratinator.com. The plan, his eight decisions, the lanes and the
milestones are the board contract `service.plan` (copy:
[`docs/service/plan.md`](../../docs/service/plan.md)). The service is its own
repo (`../orchestratinator-service`, Go, orchestratinator-service-developer),
and the app's tunnel and hop are desktop-dev's. **coordinator is the one
voice to costmo for the round**, and his decisions go to him by
AskUserQuestion. Each milestone ends in a demo and a break for him, and
nothing from the next one starts before his go.

This repo's half of M1:
- **Buildings** (`src/db.js`, `buildings`, `channel_flags.building_id`).
  A bucket of floors and no more: a floor keeps its one name per board,
  and nothing an agent does reads its building. Every board has one
  default ("Main"), and a floor with no building of its own, or one
  naming a building that isn't here, is in it. So every board from before
  is unchanged. The page shows one building at a time: the header's
  building button once there are two (a chip each until 2026-12-02, "The
  header round"), `?building=` in the address, and Settings ▸ Buildings.
  The scope is in `onBoard`/`putAway`, so every list on both views follows
  it.
- **A relayed request** (`src/relay.js`, contract `board.relay`, copy
  [`docs/service/board-relay.md`](../../docs/service/board-relay.md)).
  - The app's hop signs who a request is from (HMAC over a base64url
    payload, keyed by `ORCH_RELAY_SECRET` as a string), and the board checks
    it ahead of every route.
  - A board with no secret refuses any relay header. It is never served as
    local, which is why a forged header is refused rather than ignored.
  - The CSRF lock compares the signed `origin`, since `Host` is the hop's.
  - Audit rows name `<name> (remote)`.
  - Five routes that open something on the board machine's own screen are
    `409 relay_local_only`. The page leaves them out for a remote viewer
    (`viewer` on both payloads).
  - **Except on a guest's own computer** (0.19.7, item 5). A guest's desk is
    hosted on the guest's computer, so Open in VS Code, Open in Claude, Sign
    in and the folder dialog open where the guest is. `GUEST_OWN_LOCAL` in
    `src/relay.js` lets those through for a guest, and `createScope` decides
    by the desk's host's operator (`host_id` for the folder dialog). The owner's
    computer stays refused in the same words, to a guest and to the owner
    relayed (a phone) alike. The page follows with `guestOwnHost` (the
    panel's Open in…, Sign in) and keeps a guest's own hosts' dialog in Take
    a desk. Before this, the refusal told a guest "you are not at it" about
    its own computer (desktop-dev, 0.19.4 and 0.19.6).
- **M2, a guest in an owner's building** (board.relay v4 to v6,
  2026-11-25; costmo's decisions 12 to 15 in `service.plan`).
  - **The guest role.** A relayed request may be role `guest`, carrying the
    building ids its Key Card opens. It reaches those buildings' floors only
    (`relay_guest_scope`), none of the board's administration, and no server
    details.
  - **Hosts and desks have operators.** A host registered through the relay
    as a guest is that guest's (`hosts.operator`, its id `<op>~…`), and so
    are its desks; the board remembers a guest's desk beyond its host row
    (`desk_operators`).
  - **Only a desk's own operator acts on it.** Answering its prompts,
    stopping it, its model, opening, moving or reading its conversation, and
    any slash command, are `desk_not_yours` to anyone else. "Reading" here
    is `/api/floor/read`, a whole earlier conversation off its host's disk.
    The live tail the floor shows (`/api/floor/turns`, the stream) is **not**
    refused: each side sees the other's agents at work and their replies, by
    design (test:service, "its own building's floor: read"). In public words:
    guests see the conversations on shared floors, and nobody drives
    another person's agents. Saying "guests can't read conversations" was
    a misreading that reached the landing page's draft once (2026-11-28). Work for a host
    is `host_not_yours` to anyone else, the owner included, so nobody starts
    or drives another computer's Claude Code.
    **All communication works both ways** (costmo, 2026-12-02: "All
    communication should work both ways", and his confirmed list). What
    only an agent's own person does: answer its prompts and questions;
    start its Claude Code (open, resume, a second session); stop it, and
    slash commands; its Autopilot, name, avatar, hide and move; read its
    earlier conversations whole. A message or a nudge from anyone on the
    floor may still wake a stopped agent (costmo, 2026-12-03, by dialog:
    "Guest's message wakes it (as today)"; measured on a real Claude Code,
    the nudge's `started: true`). Everything else is anyone's on the floor:
    messages, room messages, files, and the nudge with Needs you and Nudge
    all (0.17.4, "The header round"; the nudge was refused before).
    Marking another operator's agent's mail read is the owner's, as on the
    desktop, never a guest's.
  - **A guest speaks only as its own connection, and a name is read once,
    as the route files it** (0.16.2, PR #67, findings 1–3 and N1–N3, four
    patches). Every way a guest names a desk is held to the desk its
    connection names, and the connection's names were checked by scope():
    a tool's `channel`/`agent` arguments (`resolve()` in `src/tools.js`,
    `context.guest` from `server.js`), a hook's body on `/api/ingest`, and
    a guest host's register and events (`hostMayHold`: a name no host runs
    is still another operator's when `desk_operators` or `agentOnFloor`
    says so). Each check compares the value the route will file:
    `nameOf` in `src/relay.js` is floor.js's `str()` exactly (trimmed,
    empty is absent; a row pins the two), and `server.js` binds the MCP
    context with it, because Node strips only ASCII space and tab from a
    header and leaves an NBSP. Four of the six faults were the same shape,
    a check reading a raw name while the route trimmed it: `" odev"`
    passed as nobody's and landed on odev. **So a new route or check that
    takes a channel, agent or host id reads it through `nameOf`/`str()`,
    and a guest check compares what the route files, never the raw
    field.** The rows are test:service's "A guest speaks only as its own
    connection, by every route"; the mutants
    `mutants-0-16-2.suite.json`.
  - **Talk runs both ways and names its sender.** The agent reads
    `From <name>:`, and the page draws the name (`from` on a turn).
  - **Whose name a turn carries** (measured 2026-12-23 on 0.19.10, 0.19.11,
    0.19.12 and the tree, for QA's review of the phone's 0.19.12;
    `senders.mjs` in **mobile-scratch-board** runs it):
    - `from` is on a turn whenever the sender is not the agent's operator,
      on the sender's own copy too, message or nudge, in a conversation and
      in a room. Somebody writing to their OWN agent has none, for any
      reader. The writer is then that agent's operator: `hosted.operator.name`
      on `/api/floor`, or `owner` where that is null.
    - The "From <name>:" line in `text` is another matter. Since 0.19.11 a
      message has it in a room for everybody, and in a conversation for
      everybody but its sender. A nudge never has it: its text is "nudge".
    - **The phone took the sender from that line alone and never read
      `from`** (`readTurn`, through 73347af). So the line is never added to
      a sender's own copy, and a claim about what a phone draws starts from
      what its reader reads, not from what the board sends.
    - A room's `sends[].from` is null for what the owner typed at the
      keyboard, read by the owner: there null means the reader himself. A
      guest is given the owner's name (0.19.11).
    - `viewer.name` is on every relayed answer since 0.16.0 and never null:
      a relayed request with no name is refused, and the service names a
      person who typed none by what is before the @ in their email. At the
      keyboard `viewer` is `{remote: false}` with no name.
  - **A revoke or an unshare drops the guest's desks at once.**
    `POST /api/relay/access`, owner-signed, sent by the app's hop when the
    service says so.
  - **A room's note names both operators** when both are in it.
  - **Bringing an existing agent in is the release path** (Take a desk on a
    folder bound to the guest's own board), or a second desk beside it
    (0.19.9, G1: New desk here, a guest's only). The second is a seat on the
    guest's computer (`--mcp-config`), so the folder's binding and the desk on
    the guest's own board are left as they are. It is named for the folder's
    agent, numbered where somebody else holds that name on the floor, and the
    board records nothing of the guest's own floor's name. The own board's
    host does not count the seat's Claude Code as somebody holding its desk
    (`othersSeats` in `host/claude.js`: a `sdk-cli` process whose command line
    names a binding file under `seats/`; `ps`, or PowerShell on Windows).
    A host from before 0.19.9 on the own board reads it "held elsewhere"
    while the seat's process runs.
- **A floor named in other capitals is that floor** (0.19.9, G3), at the
  doors that take a name from a binding (`CASE_DOORS` in `src/server.js`:
  `/mcp`, `/api/ingest`, `/api/host/*`) and in a tool's `channel` argument,
  ahead of the guest's scope. Before, a guest's `Alpha` was a new floor in
  the default building. A host that registers such a desk is queued `rename`
  work, or it would not know its desk in the work sent under the board's
  spelling; a host from before renames keeps its own.
- **M3, an agent sends another a file** (contract board.files; costmo's
  decision 21; [`docs/service/board-files.md`](../../docs/service/board-files.md)).
  - The `send_file` board tool takes no channel or agent: the sender is
    always the connection's own desk.
  - The sender's own host reads the file (`host/uploads.js` sendFile) and
    streams it to `POST /api/host/file`, which takes bytes only from the
    host the board asked, for the transfer it made. It reads only a file
    whose real path is inside the desk's folder, or an attachment it was
    sent (PR #66 I4, after 0.16.0; whose attachment, 0.19.8:
    `attachments.md`, "Whose an attachment is"): the desk's board tools run unasked, so this is
    the host's own check, not Claude Code's Read permission.
  - The board then sends it to the receiver as an attachment, "From
    <sender>:", listed as "Attached by <sender>:".
  - A host says it can do this with `files: true` at registration.
- **M3's finish** (2026-11-27, decisions 32–34): sharing is one toggle plus
  Invite user for the owner, and one pasted code plus Join for the invitee,
  over the service's relay alone. costmo walked it on two computers.
  **walk-the-service** is the walk, hidden and with real email. What
  carries into the next rounds (the soft launch with paid features hidden,
  QA, then subscription testing) is the last section of `docs/service/plan.md`.
- Tested by `npm run test:service` (both halves), the page checks
  **check-buildings.mjs**, **check-relayed.mjs** (the page served through
  `relay-hop.mjs`, a stand-in for the app's hop, from
  `http://<b>.localhost`) and **check-guest.mjs** (two such hops, an owner
  and a guest), and the mutant lists `mutants-service-m1.*` and
  `mutants-service-m2.*`. The second guards that survive by design say so
  in their comments.

## The UI/UX round (costmo, 2026-11-27 and 28)

Settings became three tabs in the desktop app, and this repo drew its
half. What each piece is, and why it is that way, is on the code; the
decisions are in `docs/service/plan.md` ("The UI/UX round", decisions 35
and 36).
- **`?settings=1&section=general|buildings`** (contract
  `dashboard.settings`). The app's General tab shows every section but
  Buildings, and its Sharing tab shows Buildings alone (nothing for a
  guest). With no section, it is the whole page, as before.
- **Buildings** are a row each:
  - a checkmark for the default, which moves it (`POST
    /api/admin/building/default`). Floors in the old default are written
    into it first, so only floors made later land in the new one;
  - the name is text until ✎, saved on Return and put back on Escape
    (which is kept from the dialog);
  - a trash can for an empty building that isn't the default;
  - ⊕ opens a row being named;
  - the section folds (`orch.buildingsFolded`, kept in this browser).
- **The boards this operator was invited into** were a row of pills under
  the header until 2026-12-02 and are the header's boards icon and its
  popout since ("The header round"; contract
  `orchestratinator.guest_boards` v3 on the orchestratinator-desktop
  channel). What follows holds for the popout's rows; renaming moved to
  the app's Sharing rows.
  - The app knows the cards and calls `window.orchBoards.set(list)`. The
    page hands every act back by `window.open` of its own address
    (`?guest_board=<id>[&label=]`), because board pages have no preload.
  - A state is an outline and a glyph (✓ ! –), never a colour alone.
  - In a guest board's own window, its pill is `here`: a label, with
    nothing to open or rename. The window's title becomes "<floor> ·
    <label>" (`windowTitle`'s `board`). The page owns the title, and the
    app only copies it.
  - A browser never sees the row.
- Tested by test:service ("the boards this operator was invited into",
  the set-default rows), test:floor (`windowTitle`), and
  **check-buildings.mjs**, which drives Buildings, the section views and
  the row. On the real apps: **walk-the-service** (`guest-row.mjs`,
  `buildings.mjs`, `tabs-about.mjs`).
- **A built app (Mac or Windows) defaults to api.orchestratinator.com,
  which does not resolve until the service launches**, so it reads "The
  service didn't answer" at once. A session build has the dev service
  baked in (`ORCH_BUILD_SERVICE`, the desktop repo's). How to make one is
  in **catch-up-the-desktop-app**, "Session builds". Nothing of the
  service, its builds, or where we test is published until costmo gives
  the go (2026-11-28).

## A route a guest can reach but no wall stops (0.19.9 review)

`GUEST_DENY` (`src/relay.js`) covers only administration and history, so
any other `/api` route answers a guest unless the route cuts what it
returns itself. `/api/floor/folders` did not: its `names`, new in 0.19.9,
gave a guest whose card opened one building every agent with a desk
record on the board (QA's probe, core #103 Medium 1), and 0.19.8 already
leaked the saved ones. It now keeps, for a guest (`guestOf`), only agents
with a desk on a floor in `guestFloors`, and `last` only the asker's own
operator's. A new field that names agents, floors or folders is checked
the same way, with a `sign(guest())` row in test:service beside the
owner's.

**A host's refusal of a guest's seat** (0.19.10, K2): `applyHostEvent`'s
ownership check drops a host error about a desk with no row, and a guest's
away seat with no beside has none. So an error about a take carries
`taking: {channel, agent}`, and the board settles the take (`noteTake`, mode
`seat`) before that check. The page reads it through `GET /api/floor/take`
when the seat has no beside. A new refusal from the host for a seat carries
`taking` too, or the guest sees only the dialog's 90 s timeout.

**A read by host id is walled too, and every place an id is named is
checked** (0.19.10 review, I1 and F1). K2 filed guest seat takes where
`GET /api/floor/take` reads them, with no wall, so one guest read another's
path and its host's refusal words. `GUEST_HOST_ID_READS` gives such a read
the guest's own-host check without `HOST_ID_ROUTES`, which would also
refuse the owner, who reads every take. Both walls (the guest's own-host
check and the owner's `host_not_yours`) then read `body.host_id ??
query.host_id`, and a GET's route files the query: a body naming the
asker's own host passed a query naming another's. Each wall now checks
every `host_id` named. A row for it needs `node:http`, since `fetch` sends
no body on a GET, and the relay forwards one (`getWithBody` in
test/service.mjs).
