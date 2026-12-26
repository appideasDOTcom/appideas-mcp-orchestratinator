# Popouts, floor tabs, what the app reads from a window, Settings

**A desk's chat can be detached into a popup of its own, and every window
shares one stream** (issue #19, 0.10.18). The popout is this page with
`?popout=1&channel=&agent=`. It loads both scripts and draws only the panel,
with the desk drawn into it by the floor's own `desk()`, so every control in
it is the floor's code and every dialog is app.js's, opened in the window it
was clicked in. Rebuilding the panel as a separate page would be the second
implementation the pills' comment warns about. Five things behind it each
look like they could be done more simply:
- **No window opens a stream of its own.** A browser holds six
  connections to one host over HTTP/1.1, shared by all its windows, and the
  issue measured every fetch hanging once six streams were open. So
  `src/ui/hub.js` is a SharedWorker. Each window tells it which desk it
  shows, the worker holds one `/api/floor/stream?desks=[…]` for all of them,
  and every event names its desk. Measured on a mutant with the hub removed,
  so each window opened its own stream (`check-popout.mjs`): with the floor
  and popouts opening one by one, the check died waiting 10 s for a popout
  to draw its chat. With the hub, a fetch from the floor and six popouts
  answered in 2–13 ms, and every window's stream delivered. A worker outlives a
  deploy while any window is open, so a change to its messages bumps
  `HUB_P`. A browser with no SharedWorker, or one whose worker fails to
  start, gets the old one stream per window.
- **A stream the browser has closed for good is not held** (0.19.8, H1). An
  EventSource whose reconnect is answered 401 or 403 closes and never tries
  again. The service ends a held stream at a session's end or a plan's lapse
  (V1), and the worker kept the closed one under the same key, so the
  conversation's live stream stayed shut until a reload (desktop-mac-mini, 3.5
  minutes after a renew). `reconcile()` now opens it again at a window's
  next want, no sooner than 5 s after it closed, doubling to 60 s while it
  is refused: each try is a request the relay answers and his bill pays. A
  change of desks reopens at once. Walked on the dev service: back 1–17 s
  after a short lapse, up to 47 s after a long one. `HUB_P` was not bumped:
  the messages are the same, and a worker from before the fix serves only
  until every window of that board has closed (the app's update restarts
  them; a browser left open across a deploy keeps the old worker that long).
- **Which desks are out lives in the popouts, not in storage, and no timer
  keeps it.** Each popout holds a Web Lock named for its desk for as long
  as it is open, then says `here` on a BroadcastChannel (and again when a
  floor asks `who`), and says `gone` on pagehide. The floor keeps what it
  hears (`ui.outs`) and asks for the same lock, which the browser grants it
  only when the popout's window is gone, crashed included. It used to be a
  2 s beat with a 7 s expiry. QA measured that failing (PR #41 finding 1):
  Chrome gives a minimized window one timer wake-up a minute, so the floor
  drew a desk's composer beside its popout's in 9 samples of 25. The hub
  is the same rule one level down: each window holds a lock and says
  `hello` with its name, and the worker drops the window when it is granted
  it, not after 30 s of quiet. Web Locks need a secure context (localhost
  is one), and without them it is the beat and the silence, as before. A
  stored list would go stale against the windows it describes. A reloaded
  floor knows within milliseconds, and popouts cannot be reopened after a
  reload anyway, because the browser blocks `window.open` without a click.
  So they survive the reload instead.
- **A closed window is held out for 1.5 s before the floor takes the chat
  back** (`REJOIN_MS`). A popout being reloaded says `gone` and then `here`,
  and without the hold the floor's panel would open the chat and put it
  away again. Re-attach and Bring chat back here are not held: those are
  the operator asking for it now. And a closed window takes the panel only
  when the panel is shut or already on that desk (costmo, task 273). On
  another desk it is left alone, text and focus with it, because closing a
  window is not asking for that chat. QA measured the first cut taking the
  panel from a half-typed message and leaving focus on BODY.
- **"Left" is said after 4 s, not at once** (`FATE_GRACE_MS`). Read in
  `bind()` in `host/index.js`: a move re-registers the host without the old
  binding just before it reports the new one, so for a moment the desk
  reads as left. A move is recognised by the same agent bound to the same
  folder on the same host on another floor (`deskFate`). The payload carries
  no cwd, so it is the host's name and the folder's basename.
- **A popout polls less than a floor.** app.js polls only `/api/state`
  there, for its dialogs. (Until 0.20.0 a floor also asked `/api/activity`
  each period for the delivery animation; that went with the animation, so
  nothing in `floor.js` asks it now.)
  So a popout costs one `/api/floor`, one `/api/state` and its turns per
  period. The issue measured the live `/api/floor` at 250 KB in 20 ms. That
  is per window, and sharing it through the worker was not done; it is the
  next step if many popouts ever show up in the board's slow-request lines.

One change rode along: a scroll inside the chat panel no longer closes the
nameplate card. The card closed on any scroll, captured from every element,
so the transcript's own follow-the-newest-turn closed a card in the popout
the moment a turn arrived (red in the check once in five runs). The
transcript moves no desk, on the floor or in a popout.

The desk in a popout is drawn at the floor's own size (costmo, after a
first cut drew it smaller). The floor tab writes how many pixels it draws
per unit to `localStorage['orch.deskScale']`, and each popout sizes its
desk from that, again on the `storage` event, so a floor dragged wider
grows every popout's desk with it. With no floor to read, the floor's
widest is used. A popout wide enough to keep `POP_CHAT_MIN` (420 px) of chat
beside the desk puts the desk in a column of its own (`pop-wide`).
In that column the panel's foot stands under the desk (issue #43): the four controls, then the seat links, and the composer
beside it is the box and the Send row alone. `popLayout` moves the
`.p-foot` element there and back, so it stays one element. The other
ways to do this break things that already work. A second copy of the
foot gives every reader of the panel two of each control. CSS cannot
take the foot out of `.p-compose` without `display: contents`, and a
`display: contents` composer has no box, so `boxRoom`, which measures
from the panel's last child, reads a room of nothing. `drawPopDesk`
replaces only the desk's SVG, never the slot's children, because the
foot lives in the slot. The floor's own panel and a narrow popout are
untouched. `check-pop-foot.mjs` in **verify-ui-change** is the page.

Where #13's chat box meets a popout: `boxRoom` measures against the
panel's `max-height`, and a popout's panel has none, because it is the
window's height. So in a popout the room is the panel's own height, and
the transcript keeps its popout `min-height` (140px) instead of 60. Before
that, 18 lines or a drag took the box to 1,123px and the send row out of
the window at every size (`check-popout.mjs`, red at 440x980, 1100x760 and
440x700). In a window too short for the desk at the floor's size, the desk
gives way down to half (`popDeskScale`), never the send row.

Over the chat (a narrow popout), the desk gives way to the box too
(costmo, #43 follow-up, "Transcript, then desk"). The 140px transcript
and a desk sized for a box at its starting height left a popout under
~800px tall no room for the box. It sat at 55px, neither growing nor
taking a drag, and that was so before #43. Now the narrow transcript
keeps 60px, the floor's `BOX_TURNS_KEEP`. The box's room is its free
room plus `ui.popSlack`, which is how much shorter the desk can still
be drawn. popLayout leaves room for the box at `ui.boxDrawn`, so the box
grows into the transcript first and then into the desk, down to
`POP_DESK_MIN`. A drag moves the desk as it goes, on `pointermove`.
fitBox hands back to popLayout when the box's height *or its free room*
changes. The box's height alone was not enough: after a reload the
meta line filled in after the desk was sized, and the send row stood 6px
off the panel (`check-pop-foot.mjs`, red on that mutant). popLayout
depends only on the parts that are not the desk, so its call back into
fitBox finds both as it left them, and the two settle (the check counts
redraws over 2 s of quiet). Nothing stops the operator from making it
cramped. A long message or a deliberate drag can take the transcript to
60px and the desk to half its size. costmo's ruling on that (2026-11-05):
"trusting that our users are adults … we've struck a decent balance".
The bounds that do hold are the send row and the controls, which always
stay on the panel, and an emptied box, which gives the room back. Do not
add a cap on the drag, or a floor under the transcript, in the name of
protecting the operator from their own choice.

**A panel's turns are fetched under a session, and an answer is used only
under the session it was requested for** (issue #46, 0.10.22). A popout opens
its desk before its first `/api/floor`, so `sessionFilter()` had nothing to
scope by, and the first turns request went out unscoped. On a desk whose
new session had no turns yet, the answer was entirely the session before
it. When it landed after the first poll had reset the panel to the new
session, it stayed, because nothing clears a list whose filter does not
change again. That is why it showed only on a new session. So `loadTurns`
asks nothing until `/api/floor` has answered once, and drops an answer whose
filter is no longer the panel's. QA found either guard enough on its own
to turn the check green. Both stay, for reasons that come from reading the
code, not from a measurement. Without the first, an unscoped answer that
beats the first poll draws the old session for a moment before the reset
wipes it, and the check does not look in that window. Without the second,
the floor's own panel is exposed to the same late answer whenever a
session changes under it mid-request.
A new caller of `/api/floor/turns`, or anything else scoped by
`sessionFilter()`, needs the same check after its `await`. The race read
red in 1 of 8 runs to 2 of 3, and never on the first run, so
`run-check-popout-session.sh` in **verify-ui-change** runs it 12 times.

What a popout is not: a third seat (the conversation's process is
unchanged; only the page holding its composer moves), and part of a
room's selection (#23: selection is the floor's, and the popout's desk is
in no room). `check-popout.mjs` in **verify-ui-change** drives all of it,
including a floor reload and close. A popup opens only on real input
(`press()`), never on a dispatched click.

**Several floors at once: a tab each, and each tab keeps its own floor**
(costmo, 2026-11-19, task 315 from the desktop app's agent, his picks by
AskUserQuestion to both of us). The floor a tab stands on used to live
only in localStorage `orch.floor`, which every tab shares, so a reload or a
second tab landed on whatever floor was picked last anywhere, and in the
desktop app, which has no address bar and no "new tab", there was no way
to have two floors up at all. Four parts, in "floor windows: what the page
decides" in `src/ui/floor.js`:
- **The address carries the floor**: `?floor=<channel>`, `?floor=` for all
  floors, `&view=board` for the rows view. Read at load, where it outranks
  the stored choice; kept current with `replaceState` on every draw
  (`syncAddress`), not only on a pick, because a floor put away under a tab
  drops it to all floors with nothing clicked. A bare `/` is still the
  stored choice, and `setFloor` still writes it, so a fresh open lands
  where the operator last was. All floors is written as `?floor=` and not
  left out: left out, a reload fell back to another tab's floor. The
  desktop app saves each window's address at quit and reopens it, so the
  forms are in its contract (`orchestratinator.consumed`,
  `dashboard.floor`). Only a floor tab writes it (`ui.floorTab`); a popout
  and a meeting room keep their own addresses and titles.
- **The title names the floor, first**: "lab · orchestratinator", "All
  floors · orchestratinator", "Board · orchestratinator". First because a
  macOS tab, a Dock or Window menu and a crowded browser strip cut a title
  from the end. A board with one floor is titled by it. The app copies the
  page's title to its window.
- **Each floor chip is a link** (`<a href="?floor=lab">`), so ⌘-click,
  middle-click and the browser's "Open Link in New Tab" work as on any
  page. A plain click is still the page's (`preventDefault`, then
  `setFloor`): followed, the link lands on the same floor by a reload,
  which throws away an open panel and a draft. `opensElsewhere` decides;
  Alt is not one of its keys, since Alt on a link downloads.
- **⧉ on each floor's chip opens it in a new tab** ("Open lab in a new
  window", costmo's pick over one button, a right-click menu, or the app's
  menu alone): `window.open(…, '_blank', 'noopener')`, no features and no
  target name, so each press opens one more and the new tab is a peer, not
  the opener's child. In the desktop app it is a window of the app's own
  (its agent maps Electron's disposition: the ⧉ to a window, a ⌘-click or
  middle-click to a macOS tab behind), and the app adds File ▸ New Floor
  Window ⌘N, macOS tabs and reopening at launch. The all-floors chip has
  no ⧉ (his pick's picture), but is a link like the rest.
- **Where the ⧉ opens is a setting: "Open new floors: In tabs | In
  windows", In tabs by default** (costmo, 2026-11-19, the same day). In a
  browser it is a row at the top of Settings, kept in this browser
  (`orch.floorOpen`), not a board row like the update settings: it is about
  one browser's windows, and a row on the board would reach the app's
  pages too. "In windows" is `window.open` with a `popup` features string,
  the size of the window it came from and set down 24 px, because a page
  cannot open a full browser window: the browser gives it one with no tab
  strip, and the row says so. **Inside the desktop app the page offers
  nothing and always opens with no features**: the app's own Preferences
  pane has the setting and maps the request, and two settings for one
  button would fight. The app says it is the app with
  `OrchestratinatorDesktop/<version>` on the user agent, its own token,
  not Electron's (any Electron browser carries that). There the ⧉ reads
  "Open <floor> in a new session", his word from the app's menu, since the
  page does not know which the app will do. The rule is `floorOpenMode` in
  the lifted section; Settings reaches it through `window.floorOpen`.
Two floor tabs were already safe together before this: each asks `who`
and holds its own record of which desks are out, and the hub is shared by
every window of the origin. What two tabs on one desk do (both may open
its panel) is as it was. `check-floor-windows.mjs` in **verify-ui-change**
is the page, with seventeen page mutants beside it, and it runs at every
release.

**A floor in the address is dropped only once a payload says it is not
there** (costmo, 2026-11-19: in the app every ⧉ opened all floors).
render() puts a tab on all floors when its floor is not among the floors
it has, which is right for a floor put away under it. Before the first
`/api/floor` answer it has none, and any draw then dropped the address's
floor for good: on his board a meeting room was open, it answered the new
tab's `who` with `here`, and that redraw came first. A failed first poll
does the same. The drop now waits for `floorRead`. The app's suite and
check-floor-windows both passed before, because neither had a room open:
desktop-dev found the mechanism from the app's side the same hour.

**What each window reports to the desktop app, and its nudge all**
(costmo, the same day). The app pulses a tab or window blue when it has
desks waiting for a nudge and amber when one is asking (amber wins),
badges counts over one, colours its tray bell and badges the Dock from
the whole board, lists windows in its tray, and offers "nudge all" per
window. All of that is drawn by the app; what a window *has* is the
page's, because only the page knows which desks it shows. So every page
window exposes `window.orchAttention` (`get`, `next(v)`, `nudgeAll`),
which the app's main process calls with executeJavaScript: the board's
pages have no preload, on purpose, so there is no event to send. The
contract is `orchestratinator.attention` on the orchestratinator-desktop
channel; the decisions are "window attention: what the page decides" in
`src/ui/floor.js`. Four of them were the developers', agreed between the
two agents in the room, and are open to his reversal:
- **A nudge is a desk, not a message**: the count is how many desks a
  nudge all would type into, which is desks with something waiting (the
  meeting room's rule, `nudgeWaiting`) that the board would nudge now. A
  desk with mail on an offline host is not counted. The room's own
  "Nudge all (N)" counts messages and tasks, by his pick (0.12.9); this is
  a different number on purpose, the badge on a button that nudges desks.
- **Asking is a prompt**: a permission menu, a question form or a startup
  question on a live desk. An error turn sets `awaiting_kind` too, and the
  floor counts it in "need you", but nothing waits on an answer to it.
- **A desk out in a popout or a room counts on its floor's tab as well
  as in that window** (costmo, the same evening, reversing the first cut:
  "If there's a nudge or pending permission/decision prompt, I want for
  the tab background to have the animated background color effect ...
  even if the agent is in a room on the floor"). The first cut gave such
  a desk to its window only, so the tray's list of windows counted it
  once. But a room window has no tab strip, so the tab stopped pulsing
  for exactly the desks he was talking to in a room. Now a sum over
  windows can count a desk twice. The board's values (the bell, the
  Dock) still count every desk once. A floor tab's nudge all reaches
  such a desk too, because the badge is the number a click sends, and
  the room folds that nudge into its transcript like any user turn it
  did not send. Which desks are out is the page's (`ui.outs`), so
  `test:floor` cannot see this rule: check-attention's page mutant (the
  old rule put back) is what holds it. Do not bring back "counted
  once".
- **A room's nudge all is every participant with something waiting**,
  whatever its To chips choose, and goes through the room's own send so
  the transcript records it.
A floor tab on the rows view reads `/api/floor` for the report only inside
the app (its user-agent token): the rows view polls nothing of the floor,
and a browser's board tab is left as it was. `check-attention.mjs` in
**verify-ui-change** drives the calls the app makes, and runs at every
release.

**Every setting is behind ⚙, and in the desktop app every setting is in
its Settings pane, drawn by this page** (costmo, 2026-11-19, four picks by
AskUserQuestion, with desktop-dev in meeting room 20; the contract is
`dashboard.settings` on the orchestratinator-desktop channel). Four parts:
- **`?settings=1` is the Settings dialog's sections as a page of their
  own** (`SETTINGS_PAGE` in `src/ui/app.js`), titled "Settings", with no
  header, floor or dialog around them; it polls `/api/state` like a popout
  and nothing of the floor (floor.js leaves the address alone). The app's
  pane shows it in a view under the app's own rows, on the floor windows'
  session. **Embedded, not rebuilt in the app**, his pick: the update and
  restore wording and rules exist once. The section's handlers sit on
  `#set-body`, not the dialog, because the page moves that element out of
  the dialog. The page is drawn whole once, on its first state, and patched
  after (renderUpdate), so a chosen backup and a half-typed RESTORE survive
  its polls.
- **In the app the copy is labels and controls only** (his answer to
  desktop-dev), plus what is a warning or a fact needed to act: the restore
  warning, what the chosen file holds, type RESTORE, errors, the result.
  `toolsPanel(compact)`; a browser keeps its paragraphs. Open new floors is
  left out there, as before: the app's own row has it.
- **The ⚙ in an app window opens the app's pane**, not a dialog (his
  answer, asked twice because desktop-dev's round had read "hidden"): the
  page `window.open`s `?settings=1` with no features and the app's open
  handler turns any board address with `settings=1` into its pane.
- **Auto-refresh is a setting**: a row in Settings, no longer a switch in
  the header; ↻ stays there, being an action. It is localStorage
  `orch.autoRefresh` (only `off` is off, so a fresh browser polls as the
  switch did), and every window applies a change at once on the `storage`
  event: a browser's tabs, and every app window, since the pane is a page
  on the same origin and session.
- **A board started with `ORCH_BOARD_SUPERVISOR=app` has no updates at
  all** (his pick: Updates in the app's pane only for a Docker board). The
  app sets it on its built-in board. `view()` is null, so the page draws no
  Updates section and no Update button, in a browser too; the update routes
  refuse in words (409); the timer and the tick both do nothing, so either
  guard alone keeps GitHub uncontacted and a mutant removing one survives
  by design. A Docker board seen from the app keeps its section, now in
  the app's pane.
Not covered by the check: a later change patched into the settings page's
Updates section (Check now on a scratch board would ask the real GitHub).
`check-settings.mjs` in **verify-ui-change** is the page, with
`mutants-settings.page.json` beside it; the server's rows are in
`test:update`, the stored value in `test:floor`
(`mutants-settings.suite.json`).

## "Update available" beside the ⓘ (0.20.0)

costmo: "I want update available to be more obvious." `#update-btn` sits in
`.brand` straight after `#about-btn`, class `update-link`, in the attention
orange. On a Docker board it is drawn from `/api/update` as before and opens
the Update dialog. In the desktop app the app tells the page:
`window.orchUpdate.set({ version })` when its updater has a download ready,
`set(null)` when it has not, `get()` to read it. The page then shows the
link whatever `/api/update` says, and a press asks the app for Settings at
General (`askApp('settings=general')`), where the app's own Restart to
Update is. The page keeps no state of its own about the app's update: a
reload reads nothing until the app calls `set` again, which it does on every
page load. Rows: `test/update.mjs` ("the app's own update") and
check-settings ("the desktop app: Update available beside the ⓘ").
