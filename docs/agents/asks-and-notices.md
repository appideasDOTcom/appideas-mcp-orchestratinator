# Questions, reconnects, meeting notices, and a signed-out machine

## A question on the floor

From issue #7 (2026-10-01) and 2026-11-22. Each had a reasonable argument
behind the old way, which is why they are here.

- **A form with a question unanswered is never sent.** costmo's ruling. The
  window's own review screen warned "You have not answered all questions"
  and took Enter anyway, and the floor used to match it on the argument that
  a second door should not be stricter than the first. Measured, that
  half-sent: the form submitted one answer short. Now Submit shows the first
  unanswered question and sends nothing, and the route refuses the same form
  (`unansweredOf` in [`src/floor.js`](../../src/floor.js)). A free-text choice
  with nothing typed is not an answer. The page has its own copy of the rule
  (`askUnanswered`) so Submit can show the tab without a round trip;
  `test/floor.mjs` runs both over the same cases. Do not re-propose matching
  the window's leniency.
- **A question is never a menu, and its form is built from its questions.**
  The words have always been in the call (`tool_input.questions`), and the
  board builds the form from them (`formFromInput`): from the host's `ask`
  event for a desk the host runs, from the hook for any other.
- **A typed answer is an answer**, on a desk the host runs. On the window
  layer the free-text row of a single-select withdrew the whole form
  (Claude Code's clarify hatch, measured 2026-11-02 on 2.1.300), so the
  board sent every answer after it as one message in words
  (`clarifyMessage`, costmo's ruling that nothing chosen is dropped).
  Answers as data have no hatch: the typed words go back as that question's
  answer (`host_ask` in `/api/floor/answer`). The withdraw path is left
  only for a prompt that is not a host's ask.
- **A subagent's hooks do not close a question** (costmo's report,
  2026-11-22: a question vanished from the floor while two background
  agents ran, and every message to the desk was then refused with nothing
  on the floor to answer). The plugin forwards `agent_id`, which Claude
  Code sets only inside a subagent, and `CLEARS_AWAITING` in
  `src/floor.js` ignores an event that carries it. Also shipped on its own
  as 0.14.7, a patch on v0.14.6.
- **The floor does not draw a question's previews.** That was not asked for
  and is not backlog by default: a preview is a mock-up of any size, and
  where it would go on the panel is costmo's call.

## /mcp from the floor, a reconnect the board asks for, and a room's notices

costmo, 2026-11-19, three rulings by AskUserQuestion, measured then on
2.1.328 on the window layer, with a scratch board that was stopped and
started again.

- **A bare `/mcp` from a desk's box or a room reconnects the desk's own
  server** (`mcp_reconnect`, with the binding's server name: `server` from
  `deskIn` in `host/identity.js`, since a hand-written `.mcp.json` need not
  call it `orchestratinator`). In a terminal `/mcp` alone opens the "MCP
  servers" panel and reconnects nothing, which is what the floor used to
  meet. `/mcp reconnect <name>` names another server; `/mcp` with any other
  arguments goes as a message.
- **The board asks a host to reconnect a floor desk whose tools dropped**
  (`reconnectDue` in `src/floor.js`, work kind `reconnect`, `reconnect:
  true` at registration, kept on `hosts.reconnects`). The desktop app runs
  its board as a child process, so every launch is a fresh board, MCP
  sessions live in the board's memory, and Claude Code does not connect
  again by itself. He used to `/mcp` each desk by hand. "Dropped" is three
  facts together: a desk the floor holds, no MCP session, and an `agents`
  row. Only an MCP connect or a tool call makes that row, so a desk that
  never connected (every stand-in in the suites) is never asked. An idle
  connected desk never reads as dropped, because Claude Code holds its GET
  stream open and `sweepIdleSessions` skips a streaming session. A desk is
  asked after `RECONNECT_AFTER_MS` (20 s), once more two minutes later, then
  left alone until a session comes back. It is checked at the host's work
  poll and on a 5 s board timer that wakes the poll, because a poll can sit
  25 s in its wait. The host sends `mcp_reconnect` (on the process path the
  tools came back at once, measured) and says it on the desk. A lost
  `reconnect` item is said nowhere (`lostWorkWords`): the board asks again.
- **A desk is told that it entered a meeting room, and that it is back on
  the floor, in front of its next message** (0.20.7, OR-222; costmo by
  dialog, 2026-12-29: "Build the real cure now"). `queueChat` in
  `src/floor.js` puts what `roomNoticePlan` owes the desk on the chat work
  as `before`, and the host sends each note as a text block of its own in
  the same user message (`userLine` in `host/agent.js`), which
  `readTranscript` already files as the agents-only `meeting-room` line.
  Nothing is kept: the plan is worked out again when a message is queued,
  and `room_told` is written then, so a restart loses nothing and a desk
  put in and taken out with nothing said is told nothing. **This reverses
  his November pick, and the paragraph below is how it worked until then**
  (a message at each change; the offers he passed over were this one and
  hidden context from the plugin's UserPromptSubmit hook, which stays
  passed over). What changed his mind is the measurement: as a turn of its
  own every notice was answered, 18 of 18 on Haiku and on Sonnet
  (`room-notice-probe.sh`), each answer a line on the desk and a turn paid
  for. Three wordings were tried first: Haiku fell to 2 of 18, Sonnet
  stayed at 18 ("Noted."). Riding, 0 on both, and each agent still said
  where it was when asked. Do not send it as a turn again, and do not try
  wording again. What still takes a turn: the notice to the lead itself
  (it ends in `LEAD_WAIT`, his sentence, and briefs it before the others
  write), mail passed to and from a lead, the sessions notice (it asks for
  a hello), the rename line, and every notice on a host that does not say
  `before` at registration (`hosts.notes_before`). Each of those is a
  message like any other, so it carries what the desk is owed. Not on a
  command. A lead change rides for the members too. **Joined into one
  text it is the person's turn, tag and all**: the reader's rule is per
  block, so the board never joins them and a host from before is sent the
  turn. A message taken mid-turn keeps its blocks (`queued_command`,
  measured on 2.1.358 with `notice-rides-probe.sh`). A message whose file
  does not arrive is not sent, and the host says its notes alone then.
  A message that never reached the agent gives its notes back
  (`notesUnsaid`): once an item, marked `before_lost` on its row so a loss
  said again after a restart does nothing; back to before the first of
  several lost in a row; and not when a message queued since carries them.
  `live.roomOwed` is when the board first saw the desk in the room: mail to
  or from the lead counts from there (`passLeadMail`), and it becomes
  `room_told.told_at`. `live.roomsEnded` remembers End meeting, since the
  way back is no longer sent at that look. site-designer's rule (board
  message 21996): the person sees only the words they typed, everywhere,
  and the pending row finds its turn by those words;
  `check-notice-rides.mjs` holds it on the page, the title and search rows
  in `test:host` ("OR-222"). Each notice is one line, wholly one `<meeting-room>…</meeting-room>`
  block, so the relay files it as a `context` turn labeled `meeting-room`
  (`contextTagOf`) and the floor draws it as a quiet line, never as his
  bubble. On a real window, each got one short line back ("Okay, I'm in
  the room."), which is the cost of that pick. What each desk was last told
  is the `room_told` table, not memory: the app restarts its board on
  every launch, and a desk told it is in a room is still owed the way
  back. Leaving uses the twin sweep's rule for whether a room still holds
  a desk (`roomHolds`), so a reload of the room's window (End, then Open
  within a second) sends neither notice, End meeting sends the way back at
  once, and a window that crashed sends it after `MEETING_LIVE_SECONDS`
  plus `TWIN_UNHEARD_MS`. A desk moved straight into another room is told
  of the new room only, and told nothing when the new room has the same
  others (`quiet`; his pick the same evening, after a stale room the app
  reopened and the room he opened beside it, the same two desks in each,
  sent the note twice). **A notice is never a queued note**: one that meets
  a working window comes back from the host as `delivery: queued`, and the
  page drew that as his bubble, "queued — the desk is working", which
  nothing retired, because a notice becomes a `context` turn and never a
  user one (desktop-dev, from his screenshot). The board drops a delivery
  for wholly-tagged text (`WHOLE_TAG`), and a context turn carrying the
  queued words retires a note as a user turn does. A second session made for a room is told nothing
  on the way out, because it is being closed. A desk whose window is
  asking, held by an editor, or on an offline host is not marked told,
  and is tried again at the next look. Run from the sweep: every route a
  page polls and every meeting route, a touch included, so a room's own
  window keeps it going with no floor tab open.

How it is tested: the decisions and both board halves in `test:floor`
("what a desk is told…", "reconnecting a floor window…"), the host's
`mcp_reconnect` in `test:host`, the slash menu and a notice's line in
`check-chat-controls.mjs`. The board's half was seen end to end on
2026-11-19, on the window layer: in costmo's app a 22 s relaunch healed by
itself, and a 6-minute one was reconnected by the host about 30 s after, on
both desks. A room opened and ended put both notices in the conversation,
filed as `meeting-room` lines.

## Claude Code signed out on a desk's machine

costmo, 2026-11-19, in the release-prep round (meeting room 22 with
orchestratinator-desktop-dev): "Host signs in". Measured first on 2.1.329, a
window with no credentials and onboarding done, on a tmux socket of its own.
Idle, it is an ordinary composer with "Not logged in · run /login" at the
right of the status row under it, and nothing in the transcript. Sent a
message, it writes one assistant record, `isApiErrorMessage: true`, with the
text "Not logged in · Please run /login", and the composer reads "Once fixed,
resend your message". So the floor drew the desk as idle, then showed the
operator a command as its answer. Both are faults by this file's own rules.

- **The host reads the machine, not each desk** (host/auth.js).
  `claude auth status --json` (`loggedIn`, about 0.25 s at load 67) at every
  heartbeat, and at once when the relay sees that error record (`noteTurn`).
  It says the result at registration (`signed_out`, kept on the host's row).
  The transcript's record counts on its own (`auth.said`), because a
  credential that is there and no longer accepted can still read as signed
  in to `auth status`. A reply from any desk ends that.
- **USER and LOGNAME are filled in when missing** (`claudeEnv`). With HOME
  and PATH alone Claude Code says a signed-in Mac is signed out (the app's
  agent, measured 2026-11-09). launchd gives a LaunchAgent both (read off the
  running host); a host started by another parent may not have them, and
  every desk on it would then read as signed out. `test:host` starts its host
  with both empty for that row.
- **The board refuses what would fail, in words** (`signedOutWhy`, beside
  `askingWhy`): a message, the bell, a room's notice. The desk carries
  `signin` (`signinWhyNot`), and the panel draws a box with **Sign in** in
  the prompt box's place. A prompt the window shows outranks it. The tab
  pulses for it as for a question (`deskAsking`), because nothing the desk is
  asked can be answered until he presses it.
- **Sign in is the host running Claude Code's own sign-in** (`signin` work,
  `POST /api/floor/signin`, an audit row `claude.signin`). `claude auth login`
  with no terminal opens the browser on that machine and waits on a local
  port until the person finishes (the desktop app runs it the same way). It
  waits on a person, so it is started and not awaited, one at a time: a
  second press says the first is still open. A failure is an error turn in
  Claude Code's own last words. The app's own `?signin=1` seam was offered
  by desktop-dev and not used: the host's way is the same on the Docker
  board and in the app.
- **After a sign-in, each running desk's Claude Code is started again on
  its conversation** (`reopenSignedOut`). Whether a running process takes a
  sign-in made by another is not measured: it needs a real account, and an
  agent cannot sign in. A new process reads the credentials as it starts.
  Never mid-turn: a signed-out process cannot be working. It runs on the
  host's line (`later`, drained before each work poll), and the board hears
  "signed in" only after it, so nothing is sent to a desk while it is being
  started again.
- **A host says it can** (`signin: true` at registration, `hosts.signins`).
  A host from before it would drop the work, so the box dims Sign in with
  why. It is a field added, so the protocol number did not move.

**The desktop app's setup reads the sign-in its own way, with no shell**, so
a key only in `~/.zshenv` passes the host's check and not setup's
(`signin-methods-probe.sh`, **measure-a-real-window**, 18, has every method).

How it is tested: `test:host` ("Claude Code signed out on this
machine", the stand-in answers `auth status` and `auth login` from files),
`test:floor` ("Claude Code signed out on a host"), and **check-signin.mjs**
in **verify-ui-change**, with `mutants-signin.page.json` beside it.

## Whose prompt it is, and when it goes (0.20.5)

Two sources put a prompt on a desk: the desk's own Claude Code, by its host
(`host_ask`), and a tab's or a terminal's in the same folder, by the plugin's
hook. Four readers in turn found one more order in which one stood for good or
went while it was still asked. So the orders are a table of eighteen, each on
a desk of its own under a real host: test/host.mjs, "a prompt of the floor's
and one of a tab's, in every order". Thirteen were wrong before it. **A change
to any of this begins by running that section** (`host-section.sh "a prompt of
the floor"`, about 40 s), and a new order is a line in it.

- **A tab's prompt goes when the host says no such Claude Code holds the desk**
  (`case 'holder'`), whatever conversation it names: a second tab, or a
  `/resume` typed inside one, asks under an id the desk never had. The desk
  is said idle in the same word when nothing runs its conversation.
- **Never on a registration.** A host that has just started registers before
  its first look, with nobody as the holder. The first cut of this took a live
  tab's prompt there, at every restart of the host; its row was green, because
  the stand-in host said what the author believed.
- **Nor at the end of the desk's own Claude Code**, which is said before the
  look too: only its own prompts go then (`dropEndedPrompts`).
- **`SessionEnd` takes the ending conversation's prompts and no others**, and
  never the floor's own while its host is heard: any tab closed in the folder
  took the floor's question off the desk, and set a working one idle, until
  the next registration, up to a minute.
- Left so: a second tab killed while the first still holds the desk leaves its
  prompt until the first goes too. The host names one of them.
