# Add-ons

An add-on is a folder: a manifest (`addon.json`), and either or both of a
connector (one Node file that speaks MCP over stdio) and a view (one HTML
file). In place of a connector it may name a service that hosts its own tools,
which a person signs in to. The whole outside of it is the contract,
[`docs/contracts/board.addons.json`](../contracts/board.addons.json), and what
an author reads is the public repository's `REFERENCE.md`
(`../orchestratinator-add-ons`). This note is why it is built as it is.

"Add-on" everywhere, on screen and in code (costmo, 2026-12-24). "Plugin"
means the Claude Code plugin and nothing else.

Reviewing a submission, the public repository, starting another add-on and
the stand-in list: the **work-on-add-ons** skill.

## Ruled (costmo, 2026-12-24 and 12-25). Do not propose these again

Those with their reason below are there. The rest:

- **A connector is a program, confined and reviewed.** "We need functional AND
  safe."
- **An add-on can't touch the service or core's code**, and the service is not
  available to one. So a sign-in goes straight from the computer to the
  service it is for, and there is no one-button sign-in through ours.
- **Only free add-ons.** An author may link to a website that sells something.
- **For Canva is kept off shared floors, and is called "For Canva"** (2026-12-26,
  by dialog). Sentry, Linear and Pages and Databases are kept off them too, by
  the same day's rulings. Below, "Floors a guest can reach".
- **Jira is tools only**, with no window. A window can come in a later version.
- **A service's name may be used, its logo not.**
- **No switch in the desktop app** for the daily read of the list.
- **Names are up to 40 characters, descriptions 160**, a file 4 MB.
- Settings: the list as cards, "INSTALLED" first and only when there is one,
  Featured, "Learn more" at the bottom. The second click of Remove is
  "Confirm".
- **Ours go on the list as anybody's would**: a fork and a pull request, after
  QA.

## What must stay true

**With none added, nothing is different.** No work, event, request, file,
process or field that 0.19.12 did not have. Suites hold rows for it on the
board, the host and the page. A change that adds "just one read" fails them,
and is wrong.

**No code of an add-on's author runs in the board's page or process.** The
page is one origin and can message a desk, and a desk runs Claude Code on the
person's computer. So a view is a frame and a connector is a program of its
own, and neither gets more by asking.

**A sensitive value stays on the owner's computer.** Never in the board's
database, a backup, a log, any route's answer or the work queue (`host_outbox`
is a table, so it would be in every backup), and never on a command line. The
board holds it in memory under a one-time token until the host it was saved for
takes it, by name. A sign-in never reaches the board at all. That door answers no relayed request, the owner's included,
and a host that registers through the service has no add-ons. The
host keeps it in the system's credential store under the desktop app, and in a
0600 file under Docker or launchd.

**The key goes only to the program it was given to.** An add-on replaced from
the same source keeps its values: the list's over the list's, or a file given
on its own card over a file's. From any other source they are forgotten,
since a folder can claim any id. The source is in the add-on's own
`source.json` and in the host's note beside the folders
(`addon-sources.json`). The second is there because the first goes with the
folder: until it existed, an add-on whose folder somebody had deleted lost its
key when added again from the same place. The folder's own word wins while it
is there. The old note is cleared before the files change and the new one is
written after, so a host killed in between forgets rather than hands over.

**Owner only.** The wall is `GUEST_DENY` in `src/relay.js`, once, ahead of
every route. A host serving a guest's building is never given the capability.

**A permission's words are never cut in silence.** `askSummary`
(`host/desk.js`) has room for 300 characters. An MCP call that is longer has its
long texts shortened first, wherever they stand, so that a short argument after
one is still read; what is cut ends in "…". The page draws all the board keeps
and cuts nothing itself (`rounds/0.20.md`).

**A Node that keeps the network behind `--permission` is asked, not assumed.**
Node 26 does (every connection `ERR_ACCESS_DENIED` without `--allow-net`), and
Node 24 refuses that flag as a bad option and doesn't start. So `netFlagOf`
asks the Node itself, once a path, and the launcher on a desk reads its own
`allowedNodeEnvironmentFlags`. The warning Node 26 prints for the flag is off,
or it would be a failed connector's last words on the screen. The guard's
tries read the same on 24.22.2 and 26.13.0 (2026-12-26).

**What is done to an add-on is in the log, and no value is** (OR-185, `noteAct`
in `src/addons.js`): added, updated, removed, on, off, its floors, a setting by
its title. Each row is written beside its write, so a refused act has none, and
a sensitive setting's comes when the computer says it kept it, in the name of
whoever saved it. A sync is not an act.

**The API is only added to.** Strangers build on the manifest and the message
API, so both are versioned and neither is reshaped.

## The view

`<iframe sandbox="allow-scripts" srcdoc>` on a page of its own (`/addon`),
with a policy the board writes first in the file and `frame-src 'self'` on the
page's own answers. Measured in Chromium 156 and 159, Electron 45, WebKit 27.2
and Firefox 157, each part alone is not enough:

- The sandbox stops cookies, storage, the parent page and the board's API. It
  does not stop sending data out: a `no-cors` fetch, an image, a WebSocket and
  the frame navigating itself all reached an outside server.
- The policy in the file stops the first three. The frame navigating itself
  still got out.
- `frame-src 'self'` on the page stops that one. It must be on every answer of
  the page, a 304 included.

**What still gets out** (0.20.5, 354 ways tried in Chrome 159; WebKit 27.2 and
Firefox 162 on the four that leaked): WebRTC in all three, `prerender` in
Chrome, `preconnect` in Chrome and WebKit, `dns-prefetch` in Chrome and
Firefox. A script in the frame that takes `RTCPeerConnection` away does not
hold: a nested `srcdoc` in a closed shadow root has a fresh one. No meta
policy, attribute or header stops it in WebKit or Firefox. In Chrome 159 the
response header `Connection-Allowlist: ()` on the *frame's own* answer does,
which means a frame loaded from an address of the board's and written into,
not `srcdoc`; on `/addon` itself it breaks the links people press. Not
built: it covers one engine of three. In the app (Electron 45.2.3)
`setWebRTCIPHandlingPolicy('disable_non_proxied_udp')` stops STUN over UDP and
not TURN over TCP, so it was left out too. What holds is the reading before an
add-on is listed (`read-submission.sh` names these), and what a view is told.

A frame that loads a second time has navigated itself and is taken away. So is
one whose add-on is off, missing or of another version: covering it would
leave the old view running over the new version's tools.

`check-addon-browsers.mjs` (verify-ui-change) asks all three engines on the real
page, and goes red in each when any one of the three is taken out. In Firefox a
blocked address leaves the view as it was; in the others the frame goes and the
window says it isn't answering. Safari itself has not been read, only its
engine (OR-187).

A link in a view does nothing. The page opens it, https only, on a press, and
asks first for a site the add-on does not name.

**One press in the view brings one link and one file** (0.20.5, OR-138). A
browser calls a press fresh for 5 s and cannot say which press it is, so until
then one press on Save brought five files to a view that went on asking, in
all three engines; 17 links in WebKit; and the site the bar's question named
could change while it stood. A press on the board's own bar counted for the
view too. The page counts the presses itself, by a script it puts at the head
of the view's document (`HEAR` in `addon.js`). One it cannot hear (a screen
reader's, or a view that wrote its document over again) counts once 5.25 s
have gone by since the last. While the bar asks "Open <host>?" no other link
is taken, and a long host is written to its end: the end is what tells it.

**An open window follows its add-on** (0.20.5). Its floors, its files at the
same version, and its being removed all reach it by its row (`view_floors`,
`view_is`), and every read it makes of the board ends after 8 s: one that
never ended had kept a window from learning anything until it was closed.
Read by `PARTS=window` of check-addons; `mutants-0-20-5-window.page.json`.

**Its window opens where the press was, and the header's list scrolls**
(costmo, 2026-12-27: "the window opens on a different screen. It needs to
open where the click happened"; and what does somebody with 15 see?). It had
been asked for with a size and no place. Now `aoOpenWindow` takes the same
place Needs you and Meetings do, from `window.orchPlace` in `floor.js`:
centred on the press, wholly on that screen, a key's press being the middle
of its button. The place is read before the popout closes, because a row of a
closed one has no box. A second press brings the open window there at the
size the person gave it, one opened before the page was reloaded too. There
is one puzzle piece however many are added: one view opens at once, two or
more are a list with each one's icon and name, which stops at least 8
px above the window's edge and scrolls between its heading and its foot. The
last row in sight is then cut in half (`--rows`): macOS hides the scroll bar,
and a cut between two rows reads as the end. The scroll is on `.hp-rows`,
since on `.hpop` it would clip the tip. Read by `PARTS=place` of
check-addons, a minute.

## The connector

- **How it is confined**: `node --permission --allow-fs-read=<its folder>
  --disallow-code-generation-from-strings`, with only its own settings in the
  environment. Measured refused: files outside its folder, every write,
  running a program, workers, eval. **Not confined: the web.** Node 24 has no
  switch for it, and its docs call the model a seat belt. That is why the ask
  names the sites and why a listed add-on is reviewed. The folder is given by
  its real path (`/private/var`, not `/var`) or node cannot start.
- **It can't reach the computer it runs on** (`host/addon-guard.js`,
  2026-12-25). The permissions leave that open too: a connector could have
  answered its own permission prompt on the board, which asks a local program
  for nothing, or had the disk through Docker's socket. UDP is held too
  (`dgram` keeps its own list, under a private symbol of Node's: if a Node
  renames it, every send throws, and the row in `addon-host` says so). The guard is a few
  lines run before its file (`-e`; its header says why not `--import` or
  `--require`). **Review still reads for code that gets round it**: `vm`,
  `_handle`, `async_hooks`, `process.binding`, a changed prototype of `net`.
  The list on a socket is a fixed value: Node reads
  it one tick after `connect()` returns, and one that could be set again was
  (core-windows). Its lines use nothing a connector can change under them, so
  a new one there takes its built-ins at the top and calls them through
  `Reflect.apply` (desktop-dev got through by `.call`, an iterator and `find`).
- **It can't signal another program** (QA's 0.20.2 round, PR #107 A1). The
  permissions hold no signal: `process.kill` and `process._kill` ended the
  host, the board or the app by pid, and `process._debugProcess` had another
  Node open its debugger. The guard holds all four and lets through the
  connector's own pid only, compared as the number it is. **A pid that is no
  number is group 0 to `process._kill`**, the caller's own process group: a
  row that tries one without the guard ends the suite that runs it, so the
  rows in `addon-host` never run without a pid to name.
- **A saved secret that cannot be read can be replaced** (the same round,
  S1, from desktop #41 F1): `secret_waiting` was made for a Linux keyring
  that is away and comes back, and held Replace meanwhile. On macOS and
  Windows a value that does not decrypt never will, and Remove was the only
  way on. Replace is held only while the add-on's computer is away. A value
  typed over an unreadable one is the person's own: the app drops the one
  set aside, so the old one does not come back with the keyring.
  Its tries, by hand: `guard-tries/` in the **work-on-add-ons** skill
  (srv.mjs beside run.mjs; give the folder's real path, `/private/var`).
  Two ways are left open on purpose (desktop-dev, 19755), since neither gets
  anything from the board or Docker: a UDP broadcast, which this computer
  hears with the rest of the network, and `dns.Resolver` with `setServers` to
  a port here, which can send only a DNS query (Node's HTTP server answers it
  400 and runs no route) and tells the connector whether something listens.
  Review asks why a connector sets its own DNS servers, and refuses one on
  this computer.
  The add-ons repository has the same file, and smoke holds the two together.
- **On Windows** (core-windows, 2026-12-25): `process.execve` is there and
  throws, so the launcher tries it and then spawns; nine variables are handed
  over empty, or libuv fills in the person's (`WINDOWS_EMPTIED`); and a folder
  that is a running program's cwd can't be removed, so our own copy runs
  outside the store, a replace moves the old folder aside before the new one
  goes in, and what will not go waits under a `.` name for the next sync.
- **How a desk gets it**: the `mcp_set_servers` request, once the desk's
  Claude Code is up. It writes no file and needs no new session (44 ms). It is
  never on the first start's command line: a server that does not answer held
  a first turn for 27.7 s there.
- **`mcp_toggle` is never sent.** It writes the person's `~/.claude.json`. A
  probe that sends it, or answers 401 with `WWW-Authenticate` (Claude Code
  saves that to its credentials), runs in a scratch config folder.
- **Only the host can tell "refused" from "not answering".** A desk sees
  whatever text the server chose, so the host starts its own copy for a check
  and ends it after.
- A check looks at the files first (`look`). Before it did, a deleted folder
  read "Isn't answering" until the host's next start.

## Sign in

costmo, 2026-12-25, after the first real Jira run: is there a way to replace
the four settings with simpler clicks, for something we would accept as a
public submission, "so it can't touch the service or core code"? Hence one
general part here, and nothing in it of any one service: MCP's own
authorization. `host/addon-signin.js` is the sign-in, `host/addon-remote.js`
speaks to the service and holds the desks' door, `host/open-url.js` opens the
browser. Measured on Atlassian first (29 s in all, one press of Accept).

- **Every address on the way must be under the manifest's `sites`**, the page
  the person signs in on included. That is what lets the card say "Connects
  to atlassian.com" where a connector's says "Says it connects to".
- **A desk never has the token.** It is handed `http://127.0.0.1:<port>/<id>`
  and a random word. A wrong word is answered 404 and never 401: Claude Code
  saves a sign-in of its own for a server that answers 401.
- **A refresh token changes at each use**, so the new one is saved before the
  new access token is used, one renewal at a time, and once more as the host
  stops. A save that is lost signs the person out.
- **Signed out, the tools stay on the desk and say so in words.** Taken away
  they would vanish in the middle of a turn. Before the first good check of a
  run of the host no desk is handed it: Claude Code keeps a server that had no
  tools when it connected at none.
- **The board holds two facts** (signed in or not, and what the last press
  came to) and nothing else, in memory. A no at the service, and 15 minutes
  with no answer, are no error.
- An organisation's administrator may have to allow the connection, and a
  service can change its tools at any time: only the named ones pass.
- `ORCH_ADDON_REMOTE_LOCAL=1` lets a suite's stand-in on `http://127.0.0.1`
  through, on the board and the host. `ORCH_OPEN_URL=file:<path>` writes the
  address there in place of opening it: **every suite, check and scratch host
  that can reach a sign-in sets it**, or a browser opens on costmo's screen.

## Floors a guest can reach

`"shared_floors": false` in a manifest (contract v28; costmo, 2026-12-26, for
Canva, whose rules say each person uses an account of their own: "Keep it off
shared floors"). The rest is the board's, in `src/addons.js`:

- **A floor counts once a guest has reached the board with a card that opens
  its building**, until the service changes or ends that access. An invitation
  nobody has used is the service's alone and the board can't know of it.
- **It is looked at before the guest's request is routed** (`noteGuest`), so
  the computer is told in the same queue as the guest's first message, and in
  front of it. A poll never causes a sync.
- **The person's choice is kept.** `floors` and `all_floors` stay as chosen;
  `worksOn` is what the computer and a view are told. "Choose a floor" is not
  said when the chosen ones are all shared.
- The host still refuses a call from a desk whose tools are on their way off
  (`beforeTool`, deny, not ask): the owner pressing Allow would not make it a
  floor without guests.
- Guests are written to the database (`addons.guests`) only while such an
  add-on is added: a restart with the guest away must not hand the tools back.
- **It is about whose request an agent acts on, and nothing else.** What an
  agent wrote on a floor before a guest came can be read by that guest.

The page: the designer's SPEC 2e, checked by `run-check-addons-shared.sh`. A
page nobody touches reads its add-ons every 10 s, so a mark comes or goes
within that.

## The work record, storage and `can` (0.20.3, Jira OR-5)

So that a time log can be written wholly outside APP(ideas). The round's
rulings are in `docs/retired/private/0.20.3.md` (private).

- **The record is kept only while an add-on that reads it is added, on or
  off** (costmo, 2026-12-26). `work.on` in `makeStore` is one flag in memory,
  read from the rows when the board starts, at an add, a replace, a remove
  and a restore, and tested once in each store call that changes a desk's
  state. With it off that test is all that happens: the "with none added"
  rows hold it, with a turn's figures reported too.
- **A span is opened and closed in the store, under the calls that write
  `hosted_desks.state` and `awaiting_kind`**, and not at each place in
  `src/floor.js` that makes one. There are a dozen, and the next one written
  would be missed. `noteWork` reads the desk's row as it now stands and makes
  its open span agree, so the order of two calls does not matter.
- **`awaiting` is waiting only while something is asked.** An answer clears
  `awaiting_kind` and leaves the state as it was until the turn says more
  (the answer route), and the agent is working on by then. Read by the state
  alone, a time log would have counted every answered prompt's work as the
  person's delay. And another thing asked with nothing between (a prompt,
  then an error) ends the span and begins the next at one reading of the
  clock, each with its own `ask` (the add-ons agent read the first cut
  keeping the first `ask` for both).
- **Whether a prompt stands is asked of the floor, never read from a mark**
  (`work.askOf`, 0.20.5). While one stands the time is waiting whatever state
  the desk reads: a real Claude Code's PreToolUse hook for the very tool that
  asks reaches the board about 55 ms after the host's ask, and
  `ingestHookEvent` sets the desk `working` with the prompt still up, so a
  permission left open 15 s was 0.06 s waiting and 15.76 s working
  (desktop-dev, 2.1.358). That is 0.20.2's state for every page and phone and
  stays. 0.20.3 read `awaiting_kind` for it, which is on one conversation:
  a second Claude Code in the folder has the newer row and turned the wait
  into work, and a mark left by a board that was killed made the whole next
  turn a wait (QA saw 12.8 s of work filed so). No stand-in runs a hook, so
  the rows post one to `/api/ingest`.
- **An error that stands is a wait until the next turn starts**, though the
  desk reads idle through it: `case 'error'` sets idle as it marks the error,
  so 0.20.3 ended the wait as it began.
- **A conversation an editor or a terminal holds is not recorded**
  (`outside_pid`): its hooks set the desk's state like any other and nobody
  says when it is closed, so one was at work for as long as the board ran.
  `setHostedHolder` and a registration each make the span agree.
- **A process that has gone takes its prompts, a registration included.** A
  host killed outright says no `holder`, and the next registration blanks
  `window_id`, so the prompt stood for good, answered by nobody, and counted
  as waiting. `/api/host/register` now says that change through `holder`
  first.
- **`ask` is "permission", "question" or "error", the words the host's
  `ask.opened` event uses, and it is made when the span is written**
  (the coordinator's ruling after the walks, before the format shipped).
  The rows cannot tell the first two apart: `agent_sessions.awaiting_kind`
  is `permission_request` for both (the `ask` case of `applyHostEvent`).
  Only the floor's standing prompt knows, by its tool being
  `AskUserQuestion`, as everywhere in `src/floor.js`, and it is in memory.
  So the floor hands the store a function (`store.workAsk`) and `noteWork`
  asks it. Mapped at a read, a span from before a restart could not be
  named, and a backup would carry the board's word. Anything else filed is
  kept as filed. A prompt raised by a hook on a desk whose host does not
  ask (`hostAsks` false) is filed before the floor holds it, and reads
  "permission" whatever it is.
- **Times are to the millisecond** (`strftime('%Y-%m-%d %H:%M:%f')`), since a
  turn of under a second is common. Still SQLite's text with no zone: through
  `iso()`, and the rows run under `TZ=Europe/Berlin` and `TZ=UTC`.
- **`cut`** is a span nobody saw end: a board that restarts, a computer not
  heard from (`hostHere`, looked at every 30 s while the record is kept, and
  by no timer otherwise), the last reader removed, a restore. Its end is the
  computer's `last_seen`, never before its start. A registration that keeps a
  desk's state (`turns: true`) opens nothing: what the board has is from
  before, and the host's `turn_state: working` in the events that follow
  opens the next one. Opened at the registration (`hostDesk`), a desk a crash
  left reading working got a working span of 0.01 to 0.05 s at the next
  start, closed when its computer said idle (seen on the three systems'
  walks).
- **Sleep is not work** (Jira OR-140, costmo's yes 2026-12-27). A board that
  sleeps with its computer wakes with it, and the 30 s look alone left the
  night in the record whenever the computer's first word came before it: by
  the moment the sleep began, all of it counted or none. So the word itself
  looks (`heardHost`, under `touchHost` and `registerHost`): after 90 s or
  more unheard (`HOST_STALE_SECONDS`, one limit, now in `src/db.js`) the open
  spans end as cut at the last time it was heard, and its desks begin again
  from now, working or waiting as they stand. A registration opens nothing,
  nor does the first word to a board that has just started: `turn_state` does,
  and with a prompt standing it opens a wait. `noteWork` looks too, since a
  tab's own hook can be first after a sleep. Up to 25 s before the sleep goes
  with it (a poll's length): the board had not heard since.
- **A turn's figures** (`usage` on the host's `state: idle` event at a
  turn's `result`) go on the working span that word closes, each held to
  what it can be. A turn that stopped for a
  person has several working spans and only the last has them. When the word
  finds no working span open (an error came first, a subagent's prompt stands
  on, the board was away) they go on the desk's newest working span, if that
  has none (`noteUsage`); 0.20.3 dropped them. `usage.turn` names the turn,
  so events sent again after a lost answer are counted once. A host from
  before 0.20.5 names none, and a turn whose start and end were both in the
  batch it sends again is counted twice (known, left so). A computer
  sends them only while it holds a reading add-on itself: a desk on another
  of the owner's computers has spans and no figures.
- **A tab that goes away without a word begins nothing.** Closed or killed
  in the middle of its turn, it leaves the desk reading `working`, and the
  holder change to nobody began a span that ran until the next registration
  said idle, up to a minute. So a holder change begins one only when the
  floor is the holder (`setHostedHolder`). And its prompt goes with it, and
  the wait: `asks-and-notices.md`, "Whose prompt it is, and when it goes".
- **A restore in the middle of a turn** ends the file's open span, and the
  desk, which is not the file's, goes on in one of its own from then.
- **A span that ends before it began is mended** at a start and after a
  restore (`work.mend`): 0.20.3 wrote such ones, and its files hold them.
- **A backup's open span ends no later than the file was written**, nor than
  now, should the file's clock have been ahead (`cutFile`, `restoreFloor`).
  Closed at the computer's `last_seen` like any other, a file taken in the
  middle of a turn billed every hour since: 120 of them in the review that
  found it. One floor of a file brings that floor's rows that are not here,
  beside the ones that are.
- **Old rows go at a start, and daily, reader or none** (0.20.5). A floor deleted takes its rows; a floor or an agent renamed keeps
  them (`src/rename.js`).
- **A guest's desk on the owner's floor is recorded** (costmo: "Record
  them"), and a read gives its agent's and its computer's name.
- **Whose floors a read answers**: `worksOn`. A view for the whole board
  with no tools is never asked for floors, so it has none; it reads every
  floor, less the shared ones when it keeps off them (`readFloors`).
- **Storage follows the sensitive values' rule by the same word**: `same` in
  `POST /api/addons/add`. From another source, or from a host whose own note
  does not agree, it is forgotten. In a backup, so plain values only.
- **`can`** is from the manifest (`canOf`), on a row and in `init`.
- **`reads` and `events` are each a kind in `says`**: the page takes an
  update at once unless a kind it shows is new (`aoAsked`).

## A new rule is for an add, never for what is there

`validateManifest` is asked in two ways. At an add and a Replace every rule
stands. An add-on already in the store is read with `held: true`
(`installed`), and a rule made after it was added does not refuse it. 0.20.5's
two rules (a hidden character, a device's name) were applied to both at first.
Walked with add-ons added on the released 0.20.3 and opened by the next
version: "Its files are missing" in Settings, its tools gone from the agent,
and Add again refused with the new rule's words, so there was no way back.
**A rule added to the manifest goes behind `held` too**, with its case in the
row "what an earlier version took" in `test/addons.mjs`.

## A zip or a folder of the person's

The board reads it itself (`src/addon-file.js`), keeps it in memory for an
hour, and the host fetches it by a take. The app's folder picker is no part of
it since 2026-12-25, so it works from any window of the owner's. The zip is
read by its central directory; a backslash in a name is a slash (zips made on
Windows), and names are judged after that.

## The public list

- The Settings section *is* the list (costmo, 2026-12-25), so the board reads
  `index.json` when the owner has it in view, and holds it for ten minutes; and once a day by itself while an add-on added from the list is
  there (costmo, 2026-12-24: "Yes, with the daily check"). With none from the
  list nothing is asked, written or timed. The host fetches the archive and checks its size and
  sha256 against the board's copy before it unpacks anything, and its manifest
  against the one the person was shown. Nothing is sent.
- **"Check now"** (costmo, 2026-12-25: "a link or mechanism to manually
  refresh the list/check for updates"; the designer's SPEC 2d) is
  `GET /api/addons/list?fresh=1`, contract v27: the list read at the press,
  past the ten minutes. The page then reads `/api/addons`, since a row's
  "Update available" comes from the list's read. A failure with cards on the
  screen keeps them. **GitHub serves `index.json` with `max-age=300`**, and a
  changing query string does not get past it (orchestratinator-add-ons,
  measured): a press within five minutes of a merge may rightly show the old
  list. No cache-buster, and no words on screen that say "latest".
- **Featured** is the repository's owner's word, in `featured.json` there and
  in no add-on's own file. When none of those listed is marked, all are: a
  missing file must not draw an empty screen.
- A file may be 4 MB (it was 1): one diff viewer with its languages is 1.04 MB
  minified. What stops a git or file add-on is confinement, not size.
- **The daily read is not on `src/updates.js`'s tick**, though the ruling
  names it: that tick never runs in the desktop app's board. `createDailyRead`
  has a clock of its own, started for a board in a container and for the
  app's. The Updates switch turns it off in Docker. The app has no such
  switch, so there it is always on.
- A row says it has an update from the last good read, however old. It never
  causes a read. That read is kept across a restart (settings, `addons.list`:
  the add-ons from the list, their version and what it needs), and let go when
  the list turns out wrong about one somebody pressed.
- **Update adds at once unless it asks for more**: a line in "What it does" or
  a site the added one didn't have (`aoAsksMore`; costmo, 2026-12-24: "Update
  right away"). Less, or a new required setting, is no reason to ask. "Add
  again…" always asks. One more everyday tool is more, though the line's
  words stay the same (`aoAsked`).
- **Everyday tools run without a prompt** (`server.everyday`; costmo,
  2026-12-25: "Expected tools don't ask"), for an add-on from the list only.
  Every other tool of one from the list asks **in every mode**,
  `bypassPermissions` too, and its prompt has no "don't ask again": the
  ruling is that what can't be undone always asks. One from a zip or a folder
  is as before, in the desk's own mode (ruled the same day: "Yes, the mode
  decides"). A guest who asks the owner's agent gets everyday tools unasked
  too, as the owner (ruled the same day: "Yes, leave it"). It is a PreToolUse callback the host
  answers at each call (`watched` and `beforeTool` in `host/addons.js`), and
  neither of the two simpler ways:
  - the host answering the prompt itself ran a writing tool in **plan mode**
    with nobody asked;
  - permission rules (`--settings`, `apply_flag_settings`) go by a tool's
    name and can't read a call's arguments, which `unless` needs.
  Measured on Claude Code 2.1.357 by `addon-ask-probe.mjs`
  (measure-a-real-window), a subagent's calls included. Run it again when
  Claude Code changes how it asks. `hooks_applied` is in 2.1.295 already, so
  a Claude Code without it is older than the floor's own process layer.
- `ORCH_ADDONS_LIST_EVERY_MS` shortens the day, the look and the wait after a
  failure together, for a suite or a walk.
- `ORCH_ADDONS_LIST` replaces the address, for the board and the host both, or
  turns it off (`off`). **No board or host a skill's script starts reads the
  public list** (OR-142). `scripts/node-floor.sh` sets `off` for every runner
  under `.claude/skills` that sources it, and for nobody else; a value the
  caller gave stays. Two kinds of script say it themselves: one that starts a
  board or a host from Node, and one that clears the `ORCH_` settings (keep the
  name, as the other runners' line does). `real-list-walk.mjs` alone reads the
  public list, on purpose. Both of these print nothing:

  ```bash
  cd .claude/skills   # node scripts that start one and don't name it, then shell runners that lose it
  command grep -rlE "(spawn|fork|start)\(.*(src/server|host/index|'index)\.js" --include='*.mjs' . | xargs grep -L ORCH_ADDONS_LIST | command grep -v seats-win
  command grep -rlE "^[^#]*node\"? [^#]*(src/server|host/index)\.js" --include='*.sh' . | xargs grep -LE "node-floor\.sh|ORCH_ADDONS_LIST"; command grep -rn "ORCH_\[A-Z_\]+.*unset" --include='*.sh' . | command grep -v ADDONS_LIST
  ```

  (`seats-win.mjs` rewrites a suite and starts nothing.)
- `host/addon-tar.js` is the add-ons repository's `tools/tar.mjs`, and the
  manifest's rules are one file in three places. `which-suites.md` says what
  to copy where.

## The public repository's own rules (QA's audit, 2026-12-25)

- **A pull request is judged by main's copy of the tools**, in `judge.yml`
  (`workflow_run`), since `check.yml` runs the fork's copy. The job that has
  the author's files has no permission, and the job that posts the status
  never sees them. Not `pull_request_target`: GitHub's docs say it is blocked
  by default in public repositories. The merge rule names both "judge" and
  "check". costmo asked for checks that use nothing limited or capped, run
  reasonably quickly and leave us reasonably safe. Linux only is ours and QA's
  choice, not his ruling: Windows runners are free there too.
- **The two names alone can be faked; the owner's approval is what holds.** A
  fork that removes `check.yml` and brings jobs named "check" and "judge" turns
  both required names green, and `judge.yml` never starts (pull request 2,
  `15c97fa`, 2026-12-25). It has to touch `.github/` for that, so ruleset
  30540822 asks for a code owner's review (0 other approvals) and
  `.github/CODEOWNERS` names everything but `/add-ons/` and `/index.json`.
  Take neither away while the names are required. costmo's account is the
  owner, so it can't stand in for a stranger in a test, and it can merge past
  every rule.
- **Nothing in the list is a link.** GitHub gives an app a link's own text, and
  every reader in the tools follows it, so `index.json` as a link passed the
  whole judge while every app would have lost the list (QA's H4).
- **License** (costmo, by QA): GPL-3.0 at its root, and the template is MIT-0,
  so that a copy of it can have any license on the list.
- Every file there is `-text` (`.gitattributes`). With Git for Windows'
  default a clone's files were not the archive's, and nobody there could
  submit.
- **A copy of the template is refused until it is finished**: id, name,
  description, author, README and the LICENSE's name. So a kit or a suite that
  packs the template finishes it first (`publish` in `test/addon-both.mjs`,
  `make-list.mjs`).
- Taking an add-on off the list is always red in a pull request: costmo does it on main.

## Traps

- **A connector's lines are read by `linesOf`, never `node:readline`**, here
  and in the public tools. readline ends a line at U+2028 too, which JSON does
  not escape, and it has no limit: a connector that never ended its line ended
  the whole host with "Invalid string length", and again at every start, by
  its check. Over 16 MB the connector is killed, and its pipe closed after
  that, or the person reads "write EPIPE" as its last words.
- A row that waits for "the last thing a desk was handed" passes on what it was
  handed further up. Count from before the act (`test:addon-both` had one).

- A sync leaves alone an add-on added within `NEW_MS` before it, on purpose:
  the board makes the row only when the add's answer reaches it. A test that
  adds and then syncs waits past it (300 ms in the suite).
- Two `test:addons` at once on one port crash the board, and a probe that ends
  early must stop its own board, or the suite talks to that one. Give each run
  its own `ADDONS_TEST_PORT`. The same goes for `test:update` beside it: its
  stand-in GitHub is on 8907, this suite's port, and both go red
  (`UPDATE_TEST_PORT`, 2026-12-27).
- A stand-in host in a page check can say more than the real one does.
  check-addons had "Add again keeps the settings" green while the real host
  forgot the key. What a host decides needs a row in `test:addon-both`.
- A calm add-on window reads its row every 30 s, a covered one every 5 s, so a
  wait of 15 s in a check is too short.
- **A host that finds a sign-in kept for an add-on it has no source note for
  signs it out at the service** (`copyIn`: another source, so what is kept is
  forgotten). Right for a person, and the end of a round's sign-ins if a
  scratch host makes its first Add on that folder (desktop-dev, 2026-12-26).
  The order that is safe is in `round-signins.mjs`.
- **A renewal answered 5xx, 408 or 429 is
  "unreachable" with the service's status in `said`**. Canva answers 429 after
  about twenty renewals in a row: keep the access token between calls, as the
  host does.
- A desktop app started with `ORCH_ADDONS_LIST` passes it to its board and its
  host. Before 2026-12-24's build it dropped it and would have read the real
  address.
