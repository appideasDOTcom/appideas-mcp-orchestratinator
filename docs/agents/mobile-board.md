# What the board owes the phone

## The mobile app (0.17.0, costmo 2026-11-29)

A phone and tablet app (its own repo, orchestratinator-mobile-dev's) that
remote-controls an operator's own boards through the service. The board
stays on the computer; the phone carries no agents and no MCP. The plan
is contract `mobile.plan`; this repo's half is contract **`board.mobile`**,
the routes, fields and codes a phone relies on.
- **A shipped phone cannot be told to upgrade, so `board.mobile` only
  grows.** A field, route or code it lists is never renamed or removed in
  place; new ones go beside. `MOBILE_API` in `src/floor.js` (served on
  `/health` and `/api/floor` as `mobile_api`) moves only when a promise in
  that contract changes meaning or goes, and a phone that reads a higher
  number says "update the app". A board without it (0.16.3 and older) reads
  as too old. So before changing anything in `/api/floor`'s desk shape,
  `/api/floor/turns`, the stream's events, chat, permission, answer,
  interrupt, open, folders, browse, desk, take or leave, read `board.mobile`.
- **A phone is the board's own page opened remotely**: the service turns
  its device Key into a relayed request signed as role owner (`via=page`),
  so nothing on the board tells a phone from a page, and nothing needs to.
- Built for it: `/api/floor/turns?before=` (paging back), `mobile_api`,
  and the re-take fix (a desk taken, left before anyone spoke in it and
  taken again resumed a conversation never written; `bind()` now goes
  through `resumeId()`). The scratch board a phone is developed against is
  **mobile-scratch-board** (real server and host, the suites' stand-in
  Claude Code, a hop signing as the relayed owner), and its `check.sh`
  drives every route the contract lists and fails on a promise broken.
- **Meeting rooms for a phone** (task 376, costmo 2026-11-30: the phone
  cannot launch without them, "the best place to get work done in the
  system"). Contract **`board.mobile.meetings`**; the model in words is
  board.mobile's "meetings". What a phone has that a room window does not
  need, each additive:
  - **`capabilities: ['meetings']`** on `/health` and `/api/floor`
    (`MOBILE_CAPABILITIES`). `mobile_api` stays 1: a number moved would lock
    every shipped phone out of every updated board.
  - **`/api/floor` says who is in which meeting**: `meeting` on each desk
    and each `queue[]` entry, and `members`, `asking`, `working`, `since`
    and `preview` on each `meetings[]` entry (`meetingSummary`). The page
    reads none of them: its room windows say it.
  - **`POST /api/floor/meeting/send`** is one chat to each chosen desk
    through `chatTo`, the chat route's own body, so a room message is
    refused desk by desk for exactly a desk message's reasons. Recipients
    are the `to` field; the board parses no `@name`. Who each message went
    to is kept (`meeting_sends`), where before only the sending window knew.
  - **`GET /api/floor/meeting/turns`** merges the present desks' turns at
    read time, each after the turn its desk joined after, and marks a room
    message's copies with `send` (`meetingFold`). Nothing is stored twice,
    so a desk taken out of a meeting takes its turns out of that list.
  - **A phone's meeting stands** (`hold: true` on create sets `standing`,
    `src/db.js`). A phone has no window to touch every 30 s, and his ruling
    is that a meeting stays until it is ended. **A phone never calls
    `/meeting/touch`, `/meeting/open` or `/meeting/hold`**: they are a room
    window's.
  - **A meeting made on a phone never opens a room window on the computer
    by itself** (task 377; costmo, 2026-11-30, by dialog, "(b)", over
    leaving it to the 2026-11-20 rule that the app's floor reopens a held
    meeting's room). The two things he was shown about the other choice:
    windows appearing on a computer he has walked away from, and closing
    one ending a meeting he is still driving from the phone. So:
    - A standing meeting is never `held` and never in `meetings_held`,
      which are what the app's floor opens unasked (`heldPlan`). With no
      window on it, it reads `held: false, held_other: true` to every side,
      the page's existing word for "boxed, no window, opens on a click"
      (0.16.3's other side of a shared floor). No page code was needed for
      that half.
    - **A window opened on it by a click is the desktop looking in.** Its
      close does not end the meeting (`/meeting/end` without `final`
      holds it again), and neither does a window that crashed (`standing`
      is live in every read of "live"). That is the 0.16.3 rule, "closing
      one side's window is that side leaving", with the phone as the side
      that never has a window to count. End meeting, on the phone, in the
      room or on the box, ends it. The developer's reading of his second
      point, open to his reversal.
    - `takeGone` does not hold such a desk out for `LEFT_HERE_MS` when its
      window closes: that wait is for an End an older poll missed, and
      there is no End. Without it the box left the floor for about two
      seconds and came back (seen in check-meeting-phone's samples).
    - `standing` and `shown` (a room window is open on it somewhere) are on
      each `meetings[]` entry for the phone, so it reads neither `held`
      flag.
    - **check-meeting-phone.mjs** in **verify-ui-change** is the page, on
      the app's user agent with popups allowed, with
      `mutants-meeting-phone.page.json`; the board's rows are in
      `test:floor` ("a meeting made with hold: true stands").
  - **A phone puts an agent in a second meeting by asking for a second
    session** (task 385; costmo, 2026-11-30, by dialog: "Build it this
    round"). `second: true` on a create or an add: a desk named that is
    already in another open meeting gets a second session made for this
    one (`withSeconds`, through `makeSecond`, the twin route's own body),
    and the session joins in its place; the answer's `second` says which
    and whose. Without it a phone still gets `in_meeting`, and a local
    caller is as it was. Three things behind it:
    - **The board settles what a room window would have watched**
      (`settleSeconds`, run ahead of `sweepTwins`). A window that asks for
      a session watches it arrive and takes one that never starts out of
      its room in its own words; a phone watches nothing. So a session the
      board made (`desk_twins.by_board`) that its host refuses, or has not
      seated in `TWIN_UNSEATED_S`, is taken out of its meeting with a note
      (`meeting_notes`, `notes` on `/meeting/turns`,
      `second_not_started`). One a window asked for is left to the window:
      settled by both, the window's own words and the record's would say
      it twice.
    - **The host's refusal names no session.** It is an error turn on the
      desk the session was made beside, beginning "no new desk on" (`sit()`:
      the new desk has no row to say it on). It is read as the unseated
      session's made before it, and each refusal once (`refusalsRead`):
      the first cut read one refusal as the next session's too (red in
      `test:floor`'s rows when written).
    - **Only an agent's own operator asks for one** (`desk_not_yours`): it
      starts a Claude Code on that operator's computer.
    - **A room message to a session that is still starting is held, not
      refused** (task 387, the same day). The copy would have been
      `not_hosted` and lost while the phone drew "on its way". The send
      answers `ok: true, held: 'starting'` for that desk, the copy waits in
      `meeting_held` with who sent it, and `deliverHeld` hands it to
      `chatTo` once the session is seated, after the room's notice, so it
      is told where it is first. Its send's result then carries `sent_at`,
      which `meetingFold` counts the copy's window from. One that never
      starts turns its held results into `second_not_started`.
      `/meeting/turns` runs the sweep, because a phone looking at a room
      polls little else.
    - **`meeting_seconds` in `capabilities`** says a board takes
      `second: true`, so a phone knows before it offers the tick box.
    - **A desktop room window open on the meeting follows all of it**
      (**check-meeting-second.mjs**, on seed-sessions' host, with
      `mutants-meeting-second.page.json`). The window takes a second
      session a phone added in as a participant and does not write it out
      of the record while it starts; one that never starts leaves the
      window when the board takes it out. Two things its first run showed,
      both fixed in `meetingFollowOut`: the window said a phone's change
      was made "in another meeting-room window" (it says "from another
      window or a phone" now, for an add and a remove alike), and a second
      session that never started was "ops-2 was taken out", by an id
      nobody had seen and with no reason. It reads the board's note and
      says "A second session of Ops did not start, so it is not in this
      room: …".
    Each member of `meetings[]` carries `of`, `n` and `starting`.
    **Measured on a real Claude Code** by mobile-dev: three unbroken walks
    from an iPhone simulator on a real scratch desktop app (core 219c268,
    2026-11-30 and 12-01), a second meeting taking an agent already in
    one. It matched the contract. **Not measured on a real app** (OR-187): a
    message sent while the session is still starting and its held copy
    arriving, and a session that never starts. On the real app the session
    had started before the phone's room was open (20 s or more after the
    create), so the phone never saw `starting: true`. Both are held on the
    scratch board and in `test:floor`, with a stand-in for Claude Code.
  - `check.sh` holds all of it (95 rows then; 160 since the Needs you round), with the mutants in
    `mutants-mobile-meetings.contract.json` beside it.
- **A code is the promise; the sentence is the board's own page's words**
  (task 381, contract `board.mobile.errors`). The phone's design took
  board, floor and desk off its screens (computers, teams, agents), and
  the board's sentences still say "A meeting room is one floor's desks".
  The board does not word them for a phone: nothing tells it a phone from
  its own page opened remotely, and the page does draw floors and desks.
  So a phone words each code it knows in its own nouns and shows the
  board's sentence only for a code it has never heard of. What the board
  owes for that: **a code whose sentence names something carries it as a
  field** (`agents` on `in_meeting`, `not_in_meeting` and `not_on_floor`;
  `path` and `host` on `desk_taken`; `question` on `unanswered`). A new
  code a phone can meet goes into that contract with its fields.
- **What a phone draws after an app restart, and what an errored desk
  carries** (costmo's walk, 2026-12-01; read off the scratch app's board).
  - Every desk is `stopped` after its app restarts: `hosted.live` true and
    `hosted.window_open` false, because a host starts none of its desks.
    That is the normal state, not a fault, and the rule stays. The phone
    drew it as a grey figure with no hair, the same as `offline`, and he
    read it as avatars lost. His ruling: an end user does not know what a
    "stopped agent" is, and the agent stays recognizable (dimmed, not
    greyed). The drawing and the word are the phone's; the board already
    tells the two apart and owes nothing.
  - **What is fixed by a normal interaction is not an error, on any
    interface** (costmo, 2026-12-01, in the room: "for all interfaces, the
    errors that have a 'the next message starts it again' solution, we
    shouldn't be displaying persistent error states. Anything that is
    'fixed' by a normal user interaction isn't actually an error from the
    operator's perspective"; and of the lines on his board, "a bunch of
    'the desk's Claude Code ended (code 143)…' which is totally irrelevant
    and nothing is broken"). The board applies it, so no app keeps a table
    (`applyHostEvent`'s `error` case; contract `board.mobile.errors` v4):
    - **A Claude Code that ended by itself** (`agent_exited`) raises no
      state: no `awaiting_kind`, no queue entry, no needs-you mark. The desk
      reads as not running, and its conversation gets one quiet `host`
      context line with the code. **One ended on purpose says nothing**
      (`ENDED_ON_PURPOSE`: SIGTERM, or 143; the host does not send it, and
      the board drops it from a host that still does). At startup the
      board clears what was filed before (`src/db.js`, beside the
      `awaiting_code` column). Not held by a suite: the host's own SIGTERM
      branch, because the stand-in exits 0 on SIGTERM; a real `claude -p`
      exits 143 (desktop-dev's three desks on sim1).
    - **An error about one request leaves no state** (`PASSING_ERRORS`:
      a message not delivered, a refused take, a busy `/model`, …). It is
      an error turn, marked `passing: true`, which is still what hands a
      lost message back to the box.
    - **What stands**: `agent_missing`, `held_elsewhere`, an answer that
      failed twice, Claude Code's own errors (`api_error`; his ruling for
      the phone by dialog: shown as Needs you, never "Error"),
      `signed_out`, and any code nobody has heard of. A new host error
      code is put in `PASSING_ERRORS` or left to stand on purpose.
      `agent_missing` is also a start in a folder that is not there
      (OR-241, 2026-12-29): the host's sentence then names the folder and
      says nothing of the install, and the code was kept, since the next
      message meets the same thing. A phone draws its own sentence for
      the code, which still says to check that Claude Code is installed.
  - **An errored desk carries a code beside its sentence** (task 414,
    2026-12-01; contract `board.mobile.errors`, "an errored agent"). His
    walk showed the phone's error card quoting "the desk's Claude Code
    ended (code 143)…", the board's nouns, because the host's code was
    dropped in `applyHostEvent`. Now `session.awaiting_code` (read only
    while `awaiting_kind` is `error`), `code` on the queue entry, and
    `code` on an `error` turn (`turns.code`) carry it: the host's own
    (`agent_exited`, `agent_missing`, `not_delivered`, `held_elsewhere`,
    …), or the board's for an error Claude Code wrote, `api_error` or
    `signed_out` (`errorCodeOf`). Claude Code's own short code is not
    promised: a usage limit's has not been measured on a real one, so
    every such error is `api_error` with Claude Code's words. `stop.code:
    no_window` is the stop button's refusal, not a reason.
  - **A turn that starts ends the error before it** (`clearDeskError`, on
    the host's `state: working`). Only the plugin's UserPromptSubmit did
    that, so a desk whose hook did not run read "error" for ever after its
    next reply (the scratch board's stand-in has no plugin, which is how
    it was seen). Not on a relayed turn: the message that ended a process
    was filed after the error that said so. Rows in `test:floor` ("task
    414"), `mutants-error-code.suite.json`, and check.sh's "an errored
    agent", which ends the stand-in with `DIE`.
- **Nudges for a phone** (task 416, costmo 2026-12-01: "There is no place
  on either tablet or phone that I can A) see that an agent needs a nudge,
  B) nudge an agent, or C) nudge all agents that need a nudge (on a floor
  or in a room)"). Contract `board.mobile`, "nudges"; capability `nudges`.
  - **Who needs one is said by the board, once** (`markNudges` in
    `src/floor.js`, run in `floorFor`, which is `/api/floor`'s body).
    `desk.nudge.waiting` (unread plus unclaimed tasks), `due`, `nudged_at`;
    `channel.nudges`; `meetings[].nudges`. The page still derives its own
    three ways (`nudgeWaiting`, `deskNudgeable`, the room's Nudge); a phone
    cannot be told to upgrade, so it reads these and derives nothing.
  - **One route, `POST /api/floor/nudge`**: `{channel, agent}` is the
    bell, due or not; `{channel}` and `{id}` nudge the due agents of a
    floor or a meeting, resolved against the payload the viewer reads, so
    the icon's count and the tap agree. Each is `chatTo` with the bell's
    word; a meeting's is recorded as a room message. `started` on a result
    is an agent that had no process and is being started.
  - **A just-nudged agent is not due for `NUDGE_QUIET_MS` (2 min)**, or
    until it reads its mail (`live.nudged`, set in `chatTo` for the word
    from any door). The developer's number, at site-designer's ask (the
    phone was going to hold the mark for 30 s itself); in the board's
    memory, so a restart forgets it and the agent is due again.
  - **A floor's count leaves out agents in a meeting**, and nudge all on
    the floor leaves them to the meeting: the phone's design (a meeting is
    where its agents are). The desktop's floor tab counts them too, his
    ruling for a tab; these are different surfaces, on purpose.
  - **(Until 2026-12-02; nudges run both ways since, "The header round".) Another operator's agent is never due, and its bell is
    `desk_not_yours`**: a nudge sends an agent to its own mail.
  - **A nudge's turn is marked** (`fromOf`: `nudge: 'operator'` for the
    bell's word, `'floor'` for the board's own wake, `WAKE_PREFIX`).
    site-designer, on the phone's first shots: the wake sentence stood
    under "You → Ingest" in the desktop's nouns. The phone draws one quiet
    line from the mark and never the text.
  - **A due mark that comes back seconds after a nudge-all is new mail**
    (mobile-dev's reading on sim1, read off the board: the agent polled,
    replied, and its roommates answered it). Real agents in a meeting
    answer each other. Not held quiet through that: his call if it reads
    as noisy.
  - Rows: `test:floor` ("Nudges for a phone"), `test:service`,
    check.sh's "nudges" (it gives agents mail over MCP, `mcp.mjs`), and
    `mutants-nudges.suite.json`. **A row in check.sh's later sections
    reads who is where from the board, not from the seed**: by then
    earlier rows have answered the prompts and moved the meeting's
    members (three reds on the first run, all the fixture's).
- **Needs you for a phone** (task 426, costmo 2026-12-01, the round after
  Teams: "Nudges are 'needs you' items. Pending nudges need to be included
  on the Needs you list"). Contract `board.mobile` v10, "needs you";
  capabilities `needs` and `needs_read`.
  - **One list, made by the board** (`markNeeds` in `src/floor.js`, run
    after `markNudges` in `floorFor`): `needs[]` on `/api/floor`, typed
    `nudge | permission | question | error`, oldest first, each with the
    row's words (`text`, one line, 300 characters). The phone had `queue[]`
    and `desk.nudge` and would have joined and typed them itself. `queue[]`
    is unchanged, and the page reads none of this.
  - **A nudge row speaks for the oldest thing waiting**, a message or an
    unclaimed task (`oldestWaiting`, `store.oldestUnread` /
    `oldestAssigned`: one row an agent, since `/api/floor` is every
    window's poll). A just-nudged agent keeps its row, `due: false`, so the
    bell's tap is seen. An agent the board would not nudge has none.
  - **A key names the thing, not the row**: a nudge's carries the newest
    unread id and the newest task id, so new mail is a new key. Both
    routes resolve keys against the viewer's own `needs[]` (`needsNamed`),
    which is what keeps another operator's rows and a guest's other
    buildings out with no check of their own.
  - **Mark as read changes the board, not a view** (his two answers by
    dialog: "Clear the agent's mail", the desktop's Mark read, over a
    "seen" mark; and for an error row "Yes, dismiss it"). `POST
    /api/floor/needs/read` with `{keys}`, `{channel}` (a floor's nudge rows
    outside a meeting) or `{id}` (a meeting's). A nudge row's mail is
    marked read up to the row's own `up_to`, so mail that arrived after the
    draw answers `gone` and stays unread; an open task still waits. An
    error row is `clearDeskError`. A prompt is `not_readable`: it waits on
    an answer. An audit row an agent. Do not re-propose "seen".
  - **`{keys}` on `/api/floor/nudge`** nudges the nudge rows named, for a
    group that is neither a floor nor a meeting (the phone's Types view).
  - **An error row's words are Claude Code's own, without its short code**
    (`errorWords`; site-designer on sim1: "overloaded_error: " stood in
    front of them). The desk's own line keeps "<code>: <words>" (issue #15).
  - **An agent stands as an error through the StopFailure hook, and through
    the board itself** when a relayed turn carries Claude Code's API error
    (`api_error`, `applyHostEvent` in src/floor.js, since 0.17.6). A record
    appended to a transcript by hand on a scratch board before that made a
    turn and no row; the hook's body posted to `/api/ingest` made the row.
  - How each row type is put on a scratch or real board is in
    **mobile-scratch-board**, "Needs you: one of every row type".
  - Rows: `test:floor` ("Needs you for a phone", and the error row beside
    task 414's), `test:service` (a guest naming the owner's row), check.sh's
    "needs you" (160 rows in all), `mutants-needs.suite.json` (12 of 12
    caught beside a green control; the two about a prompt survived until
    the suite had a prompt row of its own, since the phone check's rows are
    not in `npm test`). Grouping,
    hues and the grouping preference are the phone's alone.
- **The composer's tools for a phone** (costmo's second list on the Teams
  walk, 2026-12-01: attach files, model and effort, Sessions, stop, saved
  prompts; contract `board.mobile` v9). Almost all of it was already the
  page's routes, and worked through the relay unchanged; it was unwritten,
  not unbuilt. What was added, each behind a capability:
  - **`attachments`**: a message's files are marked on its turn (`fromOf`
    through `attachedOf`: `words` and `attached: [{name, path}]`), so a
    phone parses no path; and `/meeting/send` takes `files`, since a room
    window sends its files one desk at a time through the chat route and a
    phone has the one route. A copy with files is folded by its `words`
    (`meetingFold`). A second session still starting is refused its copy
    (`second_starting`): a held copy keeps words alone.
  - **`models`**: `/api/floor` carries `models` and `efforts`
    (`MODEL_CHOICES`, `EFFORT_LEVELS`). The page keeps its own
    `MODEL_CHOICES`; `test:floor` holds the two to one list, so a model
    added to one and not the other is red.
  - **Saved prompts were always the board's** (`saved_prompts`,
    `/api/prompts`), never a browser's, so "share them with the system"
    needed nothing built: the phone reads the desktop's library.
  - The service's relay cuts an upload at 128 MiB and at 10 minutes a
    request (service-dev, msg 5841): a slow uplink fails on time, not size.
  - Rows: `test:floor`, and check.sh's "attachments, model and effort,
    sessions, saved prompts" (144 rows in all).
- **Who wrote a line is said by the board** (OR-162, 0.20.9; contract
  `board.mobile` v28, "who wrote a line"; `byOf` in `src/floor.js`). A turn
  has not always carried `from`, and with none the phone worked out the
  writer itself (`writer.ts`, from `mine`, `hosted.operator` and `owner`).
  That was right on today's rows and would have broken, on phones already
  shipped, at the next change to a row's shape. So every turn on every
  route that serves one carries `by`: `{kind: 'person', name, you}`,
  `{kind: 'agent', agent, floor}` or `{kind: 'board'}`.
  - **A person's message has `by.words`**: what was typed, with no "From"
    line, no "Attached by" list and no file names, `''` for files alone; a
    bell has none. The phone's developer asked for it so that no reader
    cuts a name out of `text` by a pattern again. It is inside `by` and
    never the turn's own `words`: shipped phones read that one in place of
    `text` on a turn with files, so it stays on those turns alone.
  - **A room's `sends[]` carry `by` too** (`sendBy`): a person's, with no
    words, named by the kept `from_name` or else the owner's kept name.
    `sends[].from` did not move. A send typed at the keyboard is the
    asker's own for the owner's askers, and for a guest of the owner's
    name, so that a send never disagrees with its copies. The `send` in
    the answer to POST `/api/floor/meeting/send` carries the same `by`.
  - **`agent` and `floor` are in `by` only when the writer is not the
    row's own agent** (another agent's send_file, the `from_agent` rows,
    by today's ids). Such a row has `by.words` too, what stood above its
    list of files: the board's own "A file: <name> (<size>)." and the
    agent's note. The phone's developer asked for it so that its cut of
    the "From" line runs against an older board only. The row's own agent is `{kind: 'agent'}` alone: its
    ids on every row made a page of turns 23% larger as the board sends it
    (twelve real pages of 100 rows; 6% with the kind alone), for what the
    route or a meeting row's `agent` already says. A row and a
    mutant hold that they do not come back.
  - **`from`, `from_agent`, `from_floor`, `nudge`, `text` and `words` did
    not move.** No `from` still means "its own operator typed it" to every
    shipped phone and to the page (the room's own-copy rule is `!t.from`),
    so `by` is beside them and nothing reads it in their place.
  - **It is worked out as a turn is served and stored nowhere**, so it is
    not one of the eight places a stored field crosses
    (`turns-and-history.md`). `fromOf` sets it on every path, and the
    call sites pass what it needs (`turnCtx`: the agent, `deskOperator`,
    the owner's kept name, who asks), looked up once a desk. History's read
    serves its rows without `fromOf`, and takes `by` from it alone.
  - **`you` is the asker's, and `/api/floor` is built for who asks**
    (`buildFloor`'s `asker`). By the name for a signed line, as
    `answer_by.you` is; for an unsigned one by the operator the agent is
    filed under, or the name. So the owner at the keyboard of a board with
    no name for him still reads his own line as `you: true, name: null`.
    A name is never `attributedText`'s stand-ins ("the board owner", "a
    guest"): a line signed with one has `name: null`.
  - **An agent with no operator row is the owner's here**, as
    `profileHolders` reads it, where `mine` calls such a desk everybody's:
    `mine` is about who may answer its prompts, `by` about who typed.
  - **Not built, on purpose: the board keeps no typist.** A line typed in a
    terminal or an editor, a line from before the agent changed operator,
    and a guest's typed answer to a hook-raised question all read as the
    agent's operator's, as they did on every phone before.
  - Rows: `test:floor` ("who wrote a line", which stands alone for
    `section-mutants.mjs`), `test:service` (six askers), check.sh,
    `senders.mjs`, and `mutants-or-162-by.suite.json`.
- **Before a field is called missing, the payload is read** (2026-12-02,
  the question-form restyle). The phone's agent asked for a description
  under each choice, reading the contract as having none. The board had
  sent `options[].detail` since issue #7 (`formFromInput`; `test:floor`,
  "each choice keeps its description"); it was unwritten, as the composer's
  tools were. It is in `board.mobile` now ("question form: a choice's
  description"). So "can the board add X for the phone" starts with the
  builder in `src/floor.js` and a `curl` of `/api/floor`, then the contract
  file. The scratch board's stand-in form carries no descriptions; a real
  Claude Code gives one on nearly every choice.
- **The board's contracts are files, published from the file**
  ([`scripts/contract.mjs`](../../scripts/contract.mjs),
  [`docs/contracts/`](../../docs/contracts/); 2026-11-30). `save <key>` writes a
  contract's value to `docs/contracts/<key>.json`, `set <key>` publishes
  the file, `diff <key>` says whether they agree. It speaks to the board
  as this folder's own desk, with the folder's binding. Two reasons, both
  from one day: `board.mobile.meetings` is 10 KB and went through six
  versions, each retyped whole through the set_contract tool to change a
  paragraph; and the board is not the repo (it was restored from an older
  backup once, and every contract was written again from memory). So a
  revision is an edit to the file and one command, and `save` after it.
  **This repo is public**: `--all` saves `board.*` only, because the
  channel also carries the service's, the phone's and membership's
  contracts, which name where we test and are theirs. The hand-kept
  copies in `docs/service/` (board-relay.md, board-files.md) are older
  prose; the JSON is what was set. The board counts a contract's versions
  itself, so its number can run ahead of a "contract vN" written in the
  file's own `changes` (board.mobile was board v13 for the file's "contract
  v12" in 0.17.3): name the board's number to another agent, and say both
  when they differ.
- **0.17.0 was to be a number, not a release, and then shipped** ("The
  0.17.0 release", below, with phones hidden; shown since 0.17.1, by his
  ruling that the apps behave as though the mobile app is live). His words at the time: the public release is
  likely 0.18.x, after semi-live 0.17.x rounds in which desktop and Docker
  releases may carry mobile features hidden or inert). This repo's half is
  additive and needs no switch; the desktop's Phones and tablets pane has
  its own. Real devices are tested against development code through the
  ngrok dev service, never held for production.

## A send's key (0.19.6, capability `send_keys`)

QA's R3: a phone whose send was taken but whose answer was lost on the way
back sends the message again when Send is pressed, and the agent had it
twice. Since 0.19.6 `POST /api/floor/chat` and `/api/floor/meeting/send`
take `key` (contract `board.mobile`, "send keys"); `keyed()` and
`sendKeyMemory` in `src/floor.js`.

- **Only a taken send is kept** (chat 200; a room send with `ok: true`), for
  ten minutes. A refused one is sent afresh by its retry, or a person who
  fixed the cause would be answered with the refusal again.
- **The key check comes before the files are read.** A repeat's files went
  with the first and may be gone from the board; read again they answered
  `upload_gone` for a message that had arrived.
- **The scope is sender, route, desk or room, then key.** A guest's key is
  never the owner's (`requesterOp`), and one key to two desks is two
  messages.
- **The board does not compare the words.** The same key means the same
  message, so the sender makes a new key whenever the box changes
  (the designer, 13482).
- **In memory on purpose.** A board restarted between a send and its retry
  delivers the retry: that needs a taken request, a lost answer and a
  restart inside the same seconds, and a table would be one more thing a
  backup and a restore carry. Do not move it to the database for tidiness.
- The board's own page sends a key too, since 0.19.11 (`sendKey` in
  `src/ui/floor.js`): one for each message typed in a box, kept until the
  board takes it. A nudge or a pick carries none.
- Rows: `test:floor` ("attachments", the block after `upload_gone`),
  `test:service` (M2, owner and guest with one key), check.sh; mutants
  `mutants-0-19-6.suite.json`, 13 of 13 caught, the floor ones in 15 s with
  `section-mutants.mjs "attachments"`.
