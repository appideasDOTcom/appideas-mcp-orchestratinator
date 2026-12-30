# Meeting rooms: the window, the box on the floor, a shared floor

**A meeting room is a popout of several desks, out the popout's way**
(issue #44, 0.12.0). It is this page with `?meeting=<id>`, opened from a
room's selection toolbar or from Resume. Its code names are `meeting…`,
never `room…`, because `room(c)` is a channel's drawing (Decided 1). Seven
things behind it each look like they could be done more simply:
- **Presence is the popout's, under the same lock names.** The window takes
  `popLockName` for each participant with `ifAvailable` and says `here`
  with `meeting` on `orch.popouts`. So the floor's panel, the detach
  button, a floor nudge and the hub all step aside for it with no new
  machinery, and Decided 3's "one place at a time" is the lock: a desk
  whose popout or another room holds it is not taken, and the room says
  so. That holds for a session, not for an agent: Add offers one that is in
  another meeting as a new session
  ([one agent, several sessions](one-agent-several-sessions.md)). The floor's `here` handler used to drop every other key a window id
  held (a popout following a move). A meeting's `here` skips that, or each
  participant's `here` would undo the last one's.
- **No route types for a room.** A message is one `/api/floor/chat` per
  recipient, in `nudgePlan`'s order (windowed desks first), with every
  check that route makes. Each desk's delivery is read off that desk's
  turns and note (`meetingEntry`). The room's own send is only the
  addressing, never the record (CLAUDE.md's "a delivery is what the window
  recorded"). A user turn the room did not send, or whose send a reload
  lost, is folded by the same words within two minutes
  (`MEET_GROUP_MS`). Two identical messages typed into two windows inside
  that time read as one; that is the limit, and it was chosen over N
  copies of every message.
- **The prompt box is the panel's, lifted, not copied.** `drawAlert`
  draws a desk's box into any slot, and the handlers read the desk off
  the box (`targetOf`: `data-for-agent`, else `ui.open`). A new control in
  a prompt box goes through `targetOf` too, or it answers the open desk
  from a meeting room, which has none.
- **A desk leaves the room on moved, binding gone, or gone, never on a host
  offline.** deskFate reads a host gone offline as "left", and a host
  restart is that for a few seconds. A room losing its desks to a restart
  was the failure; such a desk stays, reads "away", and its messages are
  refused in the board's words.
- **A reload is End then Open.** pagehide ends the record with keepalive,
  because closing the window ends the meeting and the page cannot tell a
  close from a reload. The reloaded window's `/meeting/open` clears
  `ended_at`, and the floor holds its desks out for `REJOIN_MS`
  (`rejoin`), so its panel does not flash a composer. So "ended" is not
  final, and the Recent list leaves out rooms open in a window
  (`floorOpenMeetings`) rather than trusting the column.
- **In the app a close stands the meeting, and only the last window's close
  does** (0.19.9, N3). With another window on the room (the other side of a
  shared floor) that side just leaves. A reload by hand (View, Reload) reads
  as a close as the page goes, so the reloaded page keeps the same window id
  (`POP_ID`, kept in `sessionStorage` for a `reload` navigation alone) and
  the board takes the stand back when that id speaks again
  (`takeStandBack`).
- **Resume reuses the room's row, and asks before it reopens.** A new row
  per resume filled the list with copies of one room. The host's
  conversation list is asked first: `reopen` of an id gone from disk makes
  the host open the folder's newest instead (`resumable()`), which would
  move a desk off whatever it was on for nothing. A desk whose reopen
  fails (refused, the host's error turn, another conversation opened, 90 s)
  leaves the resumed room with the reason, so "in the room" always means
  "on the conversation it had". Add puts it back on whatever it is on now.
- **A resumed room shows what was said before, from each desk's own
  turns.** Each participant's part starts after the turn it first joined
  after (`since`, kept in the record), under its current conversation. The
  original addressing was the old window's and is gone, so an old message
  reads `you → Bo` there.

**A nudge is needed when a participant has unread mail on the board, and
the room says so** (costmo, on the first preview: "no indication that a
nudge is needed, nor is there any way to nudge"). Each participant is two
rows: its name, state and ✕, then its badges. The badges are the desk's
own `signPills` (✉ unread, ☰ assigned, ☑ claimed), each opening the floor's
dialog through `openPill`, so Mark all read, read to here, reassign and
Nudge agent are the backlog dialog's. Then its bell, the floor's `strike()`,
which now returns the board's refusal so the room can say it in the
transcript, having no drawn bell to put it on. Then its stop sign.
The five stand against the box's right edge, in this order from the left:
claimed, assigned, unread, bell, Stop, with Stop under the ✕ (0.20.8,
OR-230; "The participants' boxes stand still" below).
**Nudge** beside Send is "nudge all": one room message with each desk's
delivery under it (`meetingNudgeChip`).

**The room's Nudge goes only to the desks with something waiting, and
says how much** (costmo, 2026-11-16, 0.12.9). It used to nudge every desk
the To chips chose and read "Nudge everyone · 3 unread", so a room where
one agent had mail sent all of them off to check in. Now it reads
"Nudge all (3)", or "Nudge Bo (2)" when the chips narrow it to one, and
the click types the word into the chosen desks that have something waiting
and no others; the message in the transcript names who it went to.
**Narrowed to several it reads "Nudge 2"** (costmo, 2026-12-29, by dialog;
0.20.8, OR-231): one number, the agents the press will nudge
(`plan.send.length`), in place of their names and, for that case only, of
the count of what waits. "Nudge", dimmed, when it would nudge none. The
hover still names each agent, what waits for it, and why one cannot be
nudged. Two of his
picks: the count is unread messages **plus unclaimed tasks**
(`board.unread + board.assigned_open`, the ✉ and ☰ badges added; unread
alone was the other offer, and left the count missing while a task was
waiting), and with nothing waiting the button has no count and is
**dimmed, with why** (nudging everyone anyway was the other offer). A task
a desk has *claimed* is not waiting: it already knows about it. The bell
on a desk's box is the deliberate nudge, waiting or not, and is unchanged.
A desk with something waiting that the board will not nudge is still
counted, and is refused in the room in the board's words when the rest
are sent. Do not bring back "nudge everyone chosen".

**A room's conversation is contained, and that is the board's job, not
the page's** (costmo, on the second preview: agents on the floor outside a
room received its participants' broadcasts). A broadcast from an agent in
an open, live room is stamped with the room's participants
(`messages.audience`, `,bo,cy,`), and the three readers of "messages for
this agent" — `pollMessages`, `unreadCounts`, `unreadMessages` — skip it
for anyone outside, so the ✉ pill and the backlog agree with the poll. The
agent's `send_message` reply names who it reached. A direct message goes
where it is addressed, in or out of a room: an agent naming a recipient is
not the room's conversation, and refusing it would strand a real
escalation. costmo ruled it (2026-11-05), over refusing it and over
delivering it marked; do not re-propose either. "Live" is the window's 30 s `touch` within
`MEETING_LIVE_SECONDS` (150 s), not "not ended", because a crashed window
never sends its end and must not keep a floor's agents apart. Chrome
throttles a hidden window's timers to a minute, which the 150 s rides out.
A touch that finds the room ended (a reload's end landing after its open)
opens it again. (The floor's envelopes flew to the roommates only; the
delivery animation was removed in 0.20.0.)

A participant wears its desk's colours: its shirt down the left edge of
its box, its turns and its To chip, and its hair across the top of the box
and the chip (not the turns). The hair is costmo's call for recognition, "if
slightly", and may be undone. The payload's hair already falls back to
`DEFAULT_HAIR`. The unread and needs-you outlines colour every side, so the
stylesheet puts the hair back on top after them.

**Narrowing is chips plus `@name`, the names stripped** (costmo,
2026-11-05, both by AskUserQuestion). Names at the start of the box
(`meetingMentions`: id or persona, any case, `@everyone`/`@all`) choose
who hears that one message, and the agents receive the words after them.
An `@` later in a sentence is the operator's words. A name that is nobody
in the room sends nothing and leaves the box as it was. Mentions outrank
the chips for that message.

**A click on a name's chip means that desk, so with everyone lit it is a
solo** (costmo, 2026-11-14; `meetingToClick`). The chips were plain
toggles. With everyone lit, the first click on Bo took Bo *out*, and
"only Bo" in a room of four was three clicks on the others. He read it as
working "the opposite of how one would expect". His rule: everyone lit, a
click leaves only that desk; one lit, a click on it gives everyone back
and a click on another adds that one; some lit but not all, a click
toggles. So the chips never reach "nobody" by a click: the last lit chip
gives everyone back. A room still stands at nobody when the one desk
chosen leaves it, and a click then adds the desk clicked. Each chip's
tooltip says what a click on it will do (`meetingToTitle`, which reads it
off `meetingToClick`). The **everyone** chip is as it was. Do not bring
the plain toggle back.

**A choice that comes to name the whole room is everyone, stored as
everyone** (`meetingToLeft`; QA, PR #55 finding 2). The chips and the hint
are drawn from who is lit, the stored choice was a list, and the two came
apart when desks left: narrowed to Bo with the others removed, the room lit
**everyone** and said everyone hears, while the choice was still "Bo". A
desk added next was not lit, and the next message went to Bo alone in a
room that had just said everyone hears. Now a desk leaving takes itself out
of the choice, and a choice naming every desk left becomes everyone, as
`meetingToClick` already wrote it. This was the developer's pick of QA's
two readings (the other: keep the list and say "Only Bo" in a room of
one), on the ground that the page had already told the operator everyone
hears. It is open to costmo's reversal. The rule below about a desk added
to a narrowed room stands: such a room no longer reads as narrowed.

**The chips' choice stays after a send** (costmo, the same day, reversing
#44 Decided 2's "narrowed for this one message"). It used to go back to
everyone once a message was taken, so a run of messages to one desk was a
click before each. Now it stays until the operator changes it, and it is
kept on the page only (`ui.meeting.to`): a reload, or the room opened
again, starts at everyone, which he asked for. An `@name` at the start of
the box is still for that one message and leaves the chips as they were.
A desk added while the room is narrowed is not lit, because the choice
was made without it. Do not re-propose the reset.

**A participant's box is a control: a click on it hides or shows that
desk's part of the transcript** (costmo, 2026-11-14; `meetingShown`,
`m.hide`). The click is any part of the box that is not one of its
buttons. Each button has a `data-act` of its own and the handler takes
the nearest, so the box gets only the clicks that landed on none of them,
a dimmed button's included. Five things were decided in building it, none
of them his words, so each is open to his reversal:
- **A desk's conversation is what it said and what was said to it.** Its
  own turns go. A message goes only when every desk it went to is hidden,
  and one that stays is drawn whole, with the hidden desk's delivery line
  under it: a refusal is still said. The room's notes always stay.
- **Hiding is not muting.** A hidden desk still hears what the chips or an
  `@name` send it, and its prompt box still stands against the composer:
  a question that needs the operator is never put away. The line under
  the box says that a hidden desk will hear the next message
  (`meetingHiddenNote`: "Bo's replies hidden", or "2 replies hidden"); what
  else it says is in "Fewer words at the bottom" below. A longer line once
  squeezed "Nudge everyone · 1 unread" onto two lines at the room's own
  width, seen in the check's picture and pinned there; since 0.20.8 the
  line takes only the room the buttons leave.
- **It lives on the page, like the chips' choice.** A reload or the room
  opened again shows everyone.
- **A hidden desk that leaves the room is shown again**, because what it
  said stays in the transcript and it has no box left to click.
- **The row of boxes keeps focus through its own redraw.** It is drawn
  whole whenever a desk's state changes, so Enter on a focused box worked
  once and then the next poll left focus on the body, one check run in
  two. `renderMeeting` now puts focus back on the same control of the
  same desk, which also holds for a bell or a pill reached by Tab.

The filter runs over the list `meetingItems` made and reorders nothing,
which is what puts a desk's turns back "properly inline" when it is shown
again. A reply being typed by a hidden desk is not drawn either; no
fixture streams a reply, so that one line is read, not measured.

**A desk Resume could not bring back for a reason that may pass stays in
the room's record, `absent`, and absent is on the floor**: it is not in
the room for containment either way, so its broadcasts reach the floor
and the room's do not reach it (QA, PR #49 finding 1: `liveMeetingOf`
and the audience matched the whole record). Busy window, host offline, an editor, out in
another window, the host refusing the reopen, or a 90 s timeout. The first
cut dropped any desk it skipped, so one busy window took a desk out of the
room for good. An absent entry is kept exactly as it was (`absentKept` in
src/floor.js). End does not re-read its conversation, because what its
desk is on now is not what it had in the room. A desk still being reopened
is saved the same way until the reopen lands. Saved as present, its record
took the conversation it was leaving, which the page check caught as
`sess-bo-x3`. A desk gone for good is not kept: moved, left, or its
conversation deleted. A reload leaves absent desks absent, and Resume
tries them again.

**Two forms on one page share radio groups unless their names differ.** A
radio group is by name across the document, not per form. With `q0` on
every form, ticking a choice in one participant's form unticked the other's
(check-meeting.mjs: "1 of 3 answered" on a form ticked in full). `askHtml`
names each input by its prompt's request id. The panel only ever drew one
form, which is why the name was never scoped before. A prompt box's
answering spinner is per desk for the same reason (`ui.answering` is a Map).

Left out on purpose. **Model and effort controls**: a desk's select types
`/model` or `/effort` into its own window, so a room would need one per
desk; `/model sonnet` narrowed to one desk takes the same route. **A reading view**: History
reads a meeting desk in the floor's panel, because reading types into
nothing (renderPanel's `outMeeting` branch). **Audit rows**: a room is a
window arrangement, like a popout, and popouts write none; the reopens a
Resume makes write their own `desk.reopen`. **`meeting_rooms` in backups**: it names
sessions on disks that may not be this machine's. `check-meeting.mjs` in
**verify-ui-change** drives all of it.

**A meeting outlives a quit of the desktop app, and closing its own window
still ends it** (0.14.4; costmo, 2026-11-20, "a meeting room shouldn't
disappear from a floor unless/until the meeting is ended", then three
rulings by AskUserQuestion the same hour). A room's window closing ends its
meeting because the page cannot tell a close from a reload, and that
stays: **closing the room's own window ends it** (his pick over "only End
meeting ends it"). (Since 0.17.8 a close in the desktop app makes the meeting standing
instead, and since 0.19.3 the page's own reload says `reload` and changes
nothing: `rounds/0.17.8.md`, `rounds/0.19.3.md`. A reload by a person in the
app is still a close, so a walk that reloads a room itself calls
`floorCarry()` first.) What changed is that a close caused by the app quitting
does not, and a floor closing never did, since a room no longer closes
with the window that opened it (the app's half, `outlivesOpener`):
- **The app's word is `window.orchMeeting.hold()`**, which the app calls
  in every room's window before it quits and waits for (bounded at 3 s,
  its half). It posts `/api/floor/meeting/hold`, which sets `held_at`, and
  the window's pagehide then lets its desks go (`leaveHeld`) without
  ending the record. A room already ended answers false, and its close ends
  it as any close does. Contract `orchestratinator.consumed`,
  `dashboard.meeting_hold`. A crash with no word lapses as before.
  **A quit within a room's first 2 s lost the hold in 0.16.3, and does not
  since 2026-11-30.** The window lives a moment longer while the app
  quits, and its own first touch (`setTimeout(meetingTouch, 2000)` in
  `startMeeting`) landed after `/hold`, cleared `held_at` and put its
  window row back, so the relaunched app read a live meeting open
  elsewhere and opened nothing (desktop-dev's two-app walk, 2 of 2; a room
  open 37 s held in 3 of 3). The board keeps which window held it
  (`held_wid`), and that window's later touches and saves change nothing
  (`heldHere`); a new window, the relaunch's, has a new id and clears the
  hold as before. The page sends none either (`m.held` in `meetingTouch`
  and `meetingSave`). Rows in `test:floor` and check-meeting-held ("a
  window that has held its meeting says nothing more", which leaves the
  window open 33 s after its hold).
- **A held meeting is a live one** wherever "live" is read
  (`liveMeetings`, `meetingsOn`, `allMeetings`): it contains its desks'
  broadcasts, its second sessions are not swept, its desks are still told
  they are in it. A touch or an open clears the hold, End clears it.
- **While no window shows it, its desks stay in it** (his pick over
  "usable from the floor"). `/api/floor` lists `meetings_held`, the floor
  writes each desk into `ui.outs` as `kept` (`heldPlan`, lifted into
  `test:floor`), so the box stands, and a desk's panel offers **Open the
  meeting room** in place of a message box and of Bring back, which asks a
  window there is none of. "In a meeting" opens the room; End meeting
  ends it on the board. Whether a meeting is held is read off the payload
  first (`meetingKept`): a held window's `gone` carries `rejoin`, and End
  pressed in that moment was sent to a window that was not there (the page
  check's first run).
- **In the app, a floor that loads with a held meeting no window shows
  opens its room** (his pick over "never by itself"), once per page, behind
  a Web Lock per meeting so two floor windows at a launch open it once, and
  only after `HELD_OPEN_AFTER_MS` so an open room has answered `who`. The
  app keeps no list of rooms. A browser opens nothing by itself (a popup
  needs a click there), and its box is a click away. The app has no popup
  blocker (desktop-dev, msg 3710), so the open needs no gesture.
  **When it opens** (0.19.10, R1): the first poll comes before the wait
  ends, so the room opens on the second, about 4 to 5 s after the app's
  start on a Mac (+4.4 s on the mini, on 0.19.8 → 0.19.9 too) and 18 s
  after Restart to Update's press on the Pi. A walk waits up to 10 s for
  the window. One look at 4 s read "not back", and it cost a ruling, a
  reproduction and a Linux run (`rounds/0.19.10.md`). A meeting made by
  route (`standing`, the phone's) is never opened by itself.

`check-meeting-held.mjs` in **verify-ui-change** is the page (with popups
allowed, as in the app), `mutants-meeting-held.page.json` beside it, and
the board's rows are in `test:floor` with `mutants-0-14-4.suite.json`.

**A meeting's desks stand in a box of their own on the floor** (costmo,
2026-11-16; "a meeting on the floor" in `src/ui/floor.js`). A 2.5px light
grey edge, "In a meeting" on its upper left corner, and **End meeting**,
a button, on its upper right. On one floor the boxes are at the top, one
per meeting, stacked, three desks to a row, the floor's full width, and the
desks in no meeting follow under them. In the building a storey stays one
row: costmo's pick of three (stack above the row; box inside the row; no
box in the building). A meeting's desks come first in the row with the box
around them and scroll with it, so a meeting of four is four wide there and
the button reads "End" around a single desk. End acts at once, as the
room's own button does; asking first was offered and not chosen. Do not
re-propose the stacked building or a confirmation. Six things behind it:
- **Where a desk stands is the plan's, by agent.** `roomGeometry` and
  `deskXY(i)` are gone: a desk's place stopped being a function of its
  index. `floorPlan` returns `at`, the boxes and the room's size, and
  `room()` and the scroll arrows read it. A floor with
  no meeting is laid out to the old numbers in the old order of arithmetic;
  `test/floor.mjs` keeps the two old functions as the reference and reads
  the layout constants out of floor.js by name.
- **Who is boxed is what the rooms' windows say** (`ui.outs`), the record
  that already takes a desk's composer off the floor's panel. Not the
  board's `meeting_rooms`: that row is for Resume and containment, and it
  lags a window by up to `MEETING_LIVE_SECONDS`. So the box is drawn in
  this browser's floor tabs only, which is where the window is.
- **The box is one box from the click.** The desks are out from the
  Meeting room click under no room number, tagged with that click
  (`batch`). The window then says `here` a desk at a time, and its first
  word names the room for the whole batch. Without that the floor drew two
  boxes for a moment (page mutant, red).
- **A `here` or `gone` that changes a box draws the rooms then**, not at
  the next poll. Both handlers used to redraw the panel only, because
  nothing on the floor moved when a desk went out.
- **End meeting on the floor is a message to the room's window** (`end`),
  which runs its own `endMeeting()`. The floor does not end the board's
  record: while the window stood, its next touch would open it again. A
  window that has not ended 1.5 s later did not hear it (one loaded before
  this build knows no `end`), and the floor closes it by its handle
  (`ui.popWins`), which ends a meeting as a closed window always has. A
  floor tab that did not open the window has no handle: the placard reads
  "Ending…" for 6 s and is a button again on a box that still stands.
- **A room that ended is not "ending" when it is resumed.** Resume reuses
  the room's number, and a box that came back four seconds after its End
  still read "Ending…" and could not be pressed (the page check's first
  run). `render()` drops the state for any room with no desk out.
- **End's 1.5 s close closes only the windows it asked.** The timer used
  to look up whatever window held the room's number when it fired, and
  Resume reuses the number: a room ended from the floor and resumed inside
  the 1.5 s had its new window closed by the old End. Not reported by
  anyone. It was found while writing PR #56 finding 1's rows, which ran 0.6 s
  after a Resume on the check's own fixture. `endMeetingHere` now keeps the
  handles it held at the press, and the check has a row for a room resumed
  inside the timer.
- **A desk in a meeting stands in its box, hidden or empty** (QA, PR #56
  finding 1; the developer's pick of QA's three, open to costmo's
  reversal). The box says who is in the room's window. With hide applied
  inside it, a hidden participant left the box and its sentences ("Bo and
  Dee are in a meeting room" with Cy in the room), and a meeting whose
  every desk was hidden had no box, no In a meeting and no End on the
  floor, while its window held three. `deskRows(c, boxed)` draws a boxed
  desk whatever its flag, and makes no pill of it. `floorRows` is the
  page's reading, and every caller that means "what the floor draws" uses
  it. The flag is kept, so the desk is a pill again when the meeting ends.
  Hide is refused while a desk is boxed, said under the card's dimmed
  buttons (since 0.12.9 in the card's one reason for a desk in a meeting
  room, `cardRefusal`, which carries what becomes of a desk hidden before
  it joined) and on the room's line for a bulk Hide (`hideRefusal`): pressed,
  it would write a flag that changes nothing until the meeting ends, a
  button that seems to do nothing. The other two picks, counting a hidden
  participant in the box's words only and leaving it as a pill, were not
  chosen. The first leaves the all-hidden meeting with no box to put the
  words on, and the second is a pill outside the box that speaks for it.

**"In a meeting" is a button too: a click brings that room's window to the
pointer** (costmo, the same day: three monitors, a dozen windows, rooms
that look alike, some minimized, some covered). `raiseMeeting` focuses the
window through its handle, fits it to the screen the click was made on if
it is larger, moves it so it is centred on the pointer and wholly on that
screen (`meetingRaisePlace`), and focuses it again. Focus comes first
because a minimized window has no place to be moved to until it is back.
A floor tab with no handle sends `focus` with the place, and the window
moves itself; whether it may raise itself is the browser's call. What was
measured, and where: on a headless Chrome the calls arrive in that order,
the browser's own bounds show the window under the pointer, and an
oversized window is resized first. Two things a headless browser cannot
say, so they were costmo's to see on his screen, and neither was held for
(his word: as close as reasonably possible, without delaying progress):
- **A minimized window. Measured by costmo on real Chrome on macOS**
  (2026-11-16): a click on In a meeting for a room whose window was
  minimized brought the window back, to the front, under the pointer, as
  for a covered one. Headless had left it minimized after `focus()`, which
  is headless's stand-in window and not Cocoa's: the check has no row for
  it, and his reading is the measurement. The fallback that was named in
  case it did not come back (close a window still `hidden` after a second
  and open the room again at the pointer) is not needed and is not to be
  built: it would reload rooms that are raised perfectly well.
- **Another monitor.** Measured by costmo on two 4K monitors and a
  laptop, the same day: without the browser's window-management
  permission, a room on another monitor came to the front and stopped in
  the corner of its own screen nearest the pointer. Chrome keeps a moved
  window on the screen it is on. So when the room's window stands on
  another screen than the click (`meetingElsewhere`: its centre is outside
  that screen), `raiseMeeting` asks for the permission from inside the
  click (`getScreenDetails()`), and makes the same move again once it is
  given. Chrome puts the question to the operator once per site. It is
  asked only then: never on a desktop of one screen (`screen.isExtended`),
  never for a window already on this screen. Refused, the behaviour is
  what he saw, which he called acceptable. That the grant makes the move
  cross is Chrome's documented behaviour and was not seen by me: the page
  check stages the desktop (`leave()`), so it proves the asking and the
  second move, not the crossing. His to see.

He reported the monitor case first, after trying it. He confirmed the
minimized case later the same day, when asked what the window did.

**In the desktop app the move is the raise** (costmo's report,
2026-11-19: minimized, nothing; covered, moved but left behind). Electron
ignores a page's `focus()` on a window completely: no restore, no focus,
and nothing reaches the app's main. Measured on Electron 45.2.3 in a
scratch script. A page's `moveTo` does reach main, as
`content-bounds-updated`, in every case: covered, minimized, the room
moving itself, and a move to the spot it already stands on. The app
raises the window there. So the page moves a window only to raise it,
and both raise paths always move. That is a contract,
`orchestratinator.window_moves` on the orchestratinator-desktop channel.
A page-driven move added for any other reason would raise that window in
the app, so it changes that entry first.

**A native menu on the wrong screen in the app is the window's position,
not the page** (costmo, 2026-12-01: Take a desk's Floor dropdown opened two
monitors away, in the released 0.17.0 app too). Every dropdown here is a
plain `<select>`, so macOS draws its menu where Electron says the window
is. On macOS 27.2.1 with Electron 45.2.3 a window dragged by hand
sometimes kept its old position (plain Electron too, 2 of 6, desktop-dev's
measurement). The fix is the app's (`src/main/window-drift.ts`, the last
section of its `docs/desktop-app.md`). So such a report goes to
desktop-dev with the control's markup, and no page-drawn picker is built
for it.

Riding along: a desk's open nameplate card now follows the desk when the
rooms are redrawn, since desks move with nothing clicked. One thing not
built, deliberate for now: the board view shows nothing of a meeting.
(A box for a meeting whose every desk was hidden or empty was the other,
and PR #56 finding 1 showed it was a meeting with no trace on the floor;
see the bullet above.) `check-meeting-box.mjs` in **verify-ui-change** is
the page. QA ran its twenty-five page mutants in PR #56's review: 23 red,
and the two greens were rows that saw their fault only by chance (a redraw
inside a reload's gap; the one-screen guard), both pinned since. The list
and the command are kept beside the check (`mutants-meeting-box.page.json`).

## The participants' boxes stand still (0.20.5, OR-194)

A box is a control with a ✕ on it, and it stands in a row that wraps, so
anything that changes one box's width puts another agent's ✕ under the
pointer. Three rounds of one evening found the same fault by three roads:
the state word, a badge, the word "hidden". So:

- **Nothing an agent does, and no press on a box, changes its width.** The
  widest state words stand unseen under the one shown, each badge has a
  column of its own, and "hidden" sits on the top edge, out of the row. A
  word or a badge added later takes a place that is always kept, or none.
- **And it stays small**: about 164px for a short name, five in a row of
  900px. The first fix kept everything at its own size and was 217px.
- **A ✕ takes no press for 0.6 s after a box has left** (`MEET_MOVED_MS`):
  equal boxes put the next ✕ exactly under a removed one. It counts only
  when a box that stays has moved: one that joins stands last, and the last
  one leaving moves nobody.
- **One save of the room at a time** (`meetingSave`, `saveAgain`), each with
  15 s: an agent taken out and added back inside one request stood in the
  window and not in the record, and Resume lost it. A save with no answer
  forgets that those it took out were recorded, so one added back is sent,
  and says one taken in once more.

- **The bell and Stop stand at the box's right edge** (0.20.8, OR-230;
  costmo's screenshots, 2026-12-29). The kept columns stood against the
  left, so the bell came after 98px of kept room: in the middle of a long
  name's box, lined up with nothing. `.m-row-badges` is `justify-content:
  end` with its columns in the order claimed, tasks, unread, bell, Stop:
  Stop's right edge is the ✕'s, and a lone unread badge is beside the bell.
  `renderMeeting` draws the buttons in that order (`MEET_PILL_ORDER`), so
  Tab follows what is seen. The columns' widths and the box's are as they
  were.

Rows in check-meeting, by a real pointer pressed twice; the mutants are
`mutants-0-20-5-meeting.page.json`, and 0.20.8's
`mutants-0-20-8-meeting.page.json`.

## The header, a hidden agent, fewer words at the bottom (0.20.8, OR-231)

costmo, 2026-12-29: "There's too much repeated reading and extra
information about things that the interface is supposed to make clear. It
makes everything seem more chaotic. Simplify."

- **The header is one row, and End meeting is never on two lines.** What
  gives way, in order: the team's name is cut with "…" (whole on its
  hover), then Add a desk narrows, then the lead's name is cut. A flex row
  shrinks its items together, so the order is in the weights
  (`.m-head` in the stylesheet, each a thousand times the next). Read at
  440, 760 and 1200px in check-meeting.
- **A hidden agent's shirt and hair are at about 35% of their colour, and
  its HIDDEN tag is in the text colour, semi-bold.** He asked for
  "slightly", so no more than that. Its badges, bell, Stop and ✕ are at
  full strength, because they still work, and one that needs you keeps its
  amber. The rule that fades the two edges is the last of the box's rules
  in the stylesheet: the unread and needs-you outlines put the shirt back.
- **Fewer words at the bottom. One agent may be named; two or more are a
  number.** The names were written out in the message box, on the Nudge
  button and in the line below, under chips that already show them.
  - The box: "Message everyone…", "Message Bo…", "Message 3 agents…",
    "Choose who hears this…" (`meetingPlaceholder`). How to send and how
    to narrow ("Enter sends, Shift+Enter for a new line", "Start with
    @name for some") are its hover (`MEET_BOX_HELP`).
  - **The line under the box speaks only when it says something the window
    does not already show** (his ruling, by dialog; `meetingHint`). Who the
    chips choose is on the chips, so it is empty for that. It says: names
    at the start of the box ("Only Bo hears this", "Only 2 hear this"), a
    hidden desk that will hear the message ("Bo's replies hidden", "2
    replies hidden"), the two joined ("Only 2 hear this. Bo's replies
    hidden"), and a name nobody has ("Nobody here is called @zed"). Names
    that come to the whole room (`@everyone`) are not "only" anybody, so
    nothing is said for them but a hidden reply. Do not bring back
    "Everyone in the room hears this" or "until you choose again".
  - The line comes and goes, so it takes the room the buttons leave, two
    lines at most (the buttons' height); cut, it is whole on its hover. At
    its words' width it pushed the Nudge button narrower as it came
    (OR-194's rule 0). It keeps 106px of its own, there or not: with no
    floor, a long name on the Nudge button left it 28px at 440px and
    "Nobody here is called @zed" was a few letters (service-developer-2's
    read of the first cut). The name on the button is what is cut.

Rows in `test:floor` (the three tables, word for word), check-meeting and
check-plate-fit (one long name on the Nudge button; the line at its
longest). The mutants are `mutants-0-20-8-meeting.page.json`,
`mutants-0-20-8-plate-fit.page.json` and `mutants-0-20-8-meeting.suite.json`,
beside the 0.20.5 list. `seed-meeting.mjs` takes `board` in its control file
(mail and tasks for a desk), which is how check-meeting has the page draw all
three badges.

## Meeting rooms on a shared floor, /clear, and the visibility boxes (0.16.3)

costmo, 2026-11-29, three shortcomings and three rulings by AskUserQuestion.
What each piece is, and why, is on the code.
- **A meeting is the board's record, seen from both sides.** The floor
  used to box a meeting from this browser's own room windows (`ui.outs`)
  alone, so on a shared floor the other side saw everyone at their desks.
  `/api/floor` now carries `meetings`: every open meeting, with its
  agents by the record and a `rev`. Each floor boxes any whose desks no
  window in this browser has, through the held-meeting path (`heldPlan`).
  His rulings:
  - **The other side opens a room window by clicking the box**, never
    unasked. Only a *held* meeting reopens by itself, and only on the
    side whose app held it: the board keeps whose it was (`held_op`), and
    `/api/floor` says `held` to that side alone and `held_other` to the
    other (QA, PR #70 Low 1: the owner's held room opened on the guest's
    screen, and that open cleared the owner's hold).
  - **Closing one side's window is that side leaving.** The board counts
    room windows (`meeting_windows`, a page's `POP_ID`), and a close ends
    the meeting only when no other window has touched it within
    `MEETING_LIVE_SECONDS`. A hold drops the holding window, and a save
    that lands on an ended room registers none (PR #70 Low 2: it left the
    next Resume's close "leaving" a meeting with no other window).
  - **End meeting ends it for both** (`ended_final`). The other window's
    touch reads `final` and says "This meeting has ended", where a
    non-final end (a reload's) is opened again as before.
- **Either side adds and removes.** A window saves its own changes
  (`add`/`remove`) against the record, never its whole list, which would
  undo the other window's change. Each window follows the record
  (`meetingFollowRecord`): a desk added or removed there is joined or
  taken out here, with a note. A desk this browser cannot take (out in a
  popout of its own) is said once and not marked absent while another
  window is open on the room (`others` on `/open`). A delta's `absent`
  takes the desk out of the present list, which Resume relies on.
- **A desk a room window here has just let go of is not kept for its
  meeting for 6 s** (`LEFT_HERE_MS`, `ui.leftHere`), unless the meeting is
  held. A poll answered just before the board heard an End still lists
  the meeting. Kept from it, the ended meeting was boxed again, and Recent
  meeting rooms took it for one open in a window and left it out (red in
  check-meeting's Resume rows, and in a HEAD-versus-tree A/B). Kept
  entries for a meeting the board no longer lists go at once. The cost:
  after a side closes its own window, its floor takes up to 6 s to box the
  meeting again from the other side.
  **Bring back on the floor notes the desk the same way** (`bringBack`,
  0.20.2). It did not: the floor takes the desk out itself, the room's
  `gone` then finds it already back and notes nothing, and a read of the
  floor sent before the board heard the room put the desk straight back in
  the box, for the 2 s to the next read and `POP_TTL_MS` more. About one
  press in twenty, and what turned check-meeting-box red in QA's 0.20.2
  round. Its row presses from inside the page as a read is sent; **a timer
  in a page behind another tab runs once a second, so such a row reads the
  page from the check, not from a timer in it.**
- **A guest reaches a room only on its own buildings' floors.** A room is
  named by its number alone, so the relay's scope never saw its floor:
  `roomOr404` checks it (this was a gap before 0.16.3).
- **/clear from a room settles on Claude Code's own record of it.** It
  writes no user turn, only a `command-name` context turn on the new
  conversation (desktop-dev's walk of 0.16.2 on 2.1.331). That record is
  the message's receipt (`meetingEntry`), folded under it, and reads
  "cleared — a new conversation". The room used to draw the raw line,
  then say "not recorded — send again" on one desk and "in line" for ever
  on the next.
- **A desk cleared in a room is told again that it is in the room.**
  `room_told.session_id` is the conversation the note went to. The note
  is sent again when the desk is on another one *and the room's own
  record has it there* (the room's window saves that on a /clear). A desk
  moved while its room stood ended, which Resume is about to reopen on
  the room's own conversation, is not told on the way out: without that
  rule, check-meeting's busy-Resume rows went red.
- **Since 0.20.7 a room's notice takes no turn of its own** (OR-222): it
  rides in front of the desk's next message, and a desk cleared in a room
  is owed it again the same way. The rule, the measurement and what still
  takes a turn are in `asks-and-notices.md`, "A desk is told that it
  entered a meeting room".
- **The participant boxes take the To chips' rule** (`meetingShowClick`).
  With everyone shown, a click shows only that desk; a click on the only
  one shown shows everyone. A click on another adds it, and otherwise a
  click toggles. The solo desk leaving shows everyone (`meetingShowLeft`).
- Tested by test:floor and test:service (the rows say 0.16.3), and on the
  page by check-meeting (the boxes, /clear) and **check-meeting-shared.mjs**
  (two relay hops, an owner and a guest, both directions). The mutant lists
  are `mutants-0-16-3.suite.json`, `mutants-meeting-shared.page.json` and
  `mutants-meeting-0-16-3.page.json`. check-meeting-box's "typed into
  nobody's window" row was red at 0.16.2 (it counted the room notices) and
  now leaves them out.

- **A room message no desk got stands where it was sent** (OR-240,
  2026-12-29; the designer's rule). A send keeps `after`, the newest turn on
  the room's floor as it was made (`meetingAfter`, the number a room's note
  takes), and `meetingItems` uses it for an entry with no place of its own:
  one refused, before it was sent or by the board at the send, or a desk with
  no turn served. Without it
  one such entry put the whole message at the top of the room, above all
  that was said before, in 0.20.6 too. Page check `check-refused-send.mjs`.
