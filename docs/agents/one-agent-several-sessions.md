# Seats: one agent in several places

## One agent, several sessions

0.12.9 (costmo, 2026-11-16). One agent can be in several places at once, each
a session of its own: on several floors, and in several meeting rooms on one
floor. His case is the QA agent reviewing three projects' PRs at once, and
auditing with one agent while reviewing with another. It is built on one
measurement and four of his rulings, and each part of it replaced a sentence
that used to be true here.

**"One agent per checkout" was Claude Code's limit, and it is not one.**
[`docs/desk-from-the-floor.md`](../../docs/desk-from-the-floor.md) said so: local
scope holds one `orchestratinator` entry a directory, so every window in a
folder is that folder's desk. Measured 2026-11-16 on 2.1.325, on a throwaway
board and a tmux socket of its own: a folder bound as `ms-a/qa`, one window
started plain and one with `claude --mcp-config <file>` naming `ms-b/qa`
**under the same server name**. The board counted one MCP session on each
floor and two in all, so the file's entry takes the folder's place in that
window; no approval dialog was drawn. Then, through the tree's host: both
answered `I AM ms-a/qa` and `I AM ms-b/qa` to the same question, a third
answered `I AM ms-a/qa-2`, and one closed and reopened with `--resume <id>
--mcp-config <file>` answered with the word it had been told to remember
before it closed. [`host/seats.js`](../../host/seats.js) is the record.

The host calls such a desk a **seat**. Three things about it, each of which
looks like it could be simpler:

- **A seat is a Claude Code of its own, told apart by the host's record,
  never by directory.** It is started with `--mcp-config <its binding
  file>` (`seatConfig`) and four variables (`agentEnv`), and the host knows
  it from its own seat record (`host/seats.js`). A seat's roster sessions
  are its own process's only; the folder's own desk has the rest, a
  terminal's or an editor's included (`watch` in `host/index.js`).
- **The hook is told which desk its process is.** It finds a desk by
  folder, and in a seat's folder the folder names another desk, so a
  permission prompt raised there would be filed on the wrong desk. The
  process carries `ORCH_DESK_CONFIG` (its binding file, read like a
  `.mcp.json`), `ORCH_DESK_ROOT`, and `ORCH_CHANNEL` / `ORCH_AGENT`. The
  last two are what the hook has let stand in for the folder's names since
  its first commit (2026-08-27), which is why a seat reported correctly
  with the plugin installed before seats were written. The file is what
  keeps it reporting when the folder's own desk has left.
- **A seat never resumes "the folder's newest conversation".** That is
  `resumable()`'s fallback for a pin with no transcript, and in a shared
  folder the newest is most likely the one another desk's process is
  running: two processes on one transcript. A seat starts a new one and
  says so on its desk; the folder's own desk skips conversations its seats
  are running (`seatPids`); and a conversation another process holds is
  refused (`held_elsewhere`).

What the board adds, and costmo's four rulings (each an AskUserQuestion,
2026-11-16; do not re-propose the alternatives):

- **A second session on a floor the agent is already on is named with a
  number: `qa-2`, `qa-3`.** The board files turns, mail, tasks and a room's
  members by floor and agent, so it needs a name of its own there; on
  another floor it keeps the agent's name. `desk_twins` is the link, and the
  link is that row, never the spelling. It carries the agent's name and face
  (copied to its own profile row and kept the same by `setProfile`, not
  looked up through the link, because a profile is read by agent in a dozen
  places) and the nameplate adds the number: "Quinn · 2". `agent.2` was the
  other offer.
- **A plain name means the session in the sender's room.** `addressed` in
  [`src/tools.js`](../../src/tools.js): a message or task to `qa` from somebody in
  a live meeting room with `qa-2` goes to `qa-2`; otherwise to the first
  desk; `qa-2` written out goes exactly there. "Always the first desk" and
  "every session" were the other offers.
- **A session made for a meeting room closes when it is in none**
  (`sweepTwins`): End meeting, a Remove, Bring back, or the room's window
  gone without a word. Closed is the desk's own Leave, never mid-turn (it
  waits for the turn), and the desk leaves the floor whole: seat, row, link,
  and its conversations ended. The conversation stays in the folder, and
  Resume makes the session again on it (`meetingResumePlan`'s `twin` step).
  Keeping it as a desk was the other offer. Four timings, each for a
  reason: 30 s after it is made (its room is recorded a moment later, by the
  room's window), 15 s after a room ends by its window going away (a reload
  ends a room and opens it again; End meeting says `final` and is not
  waited for), two minutes for one its host never seated, and 90 s of
  watching an open room the sweep has found silent (below). The sweep runs
  from the routes a page polls, not on a timer of the board's own.
- **A window that slept is not gone** (QA, PR #57 finding 1;
  `stillWatched`, `TWIN_UNHEARD_MS`). "Gone without a word" was "not live
  after `MEETING_LIVE_SECONDS`", read at one look. A room that is open and
  150 s unheard is also every window stopped together, a laptop asleep, and
  then the page poll that runs the sweep reaches the board before the
  room's touch does. QA measured it: a browser stopped 165 s lost the
  session in 2 of 2 runs, in a meeting nobody had ended, and the room's
  window then saved itself without it. Now the silence counts from the
  look that first finds it. The watch is kept by the room's last touch
  (`live.unheard`: room id, when, and the `live_at` it was silent since),
  so a room heard from and silent again later is watched afresh with no
  look needed in between. 90 s, because a window that is there touches
  within 30 s, or within Chrome's one wake-up a minute when it is hidden.
  A crashed window's session closes that much later than it did. The
  number is the developer's, open to costmo's reversal; how long a room
  contains its broadcasts (150 s) is unchanged. A real sleep
  stops the board's clock too: if the clock has caught
  up by the first request the room reads silent and is watched, and if it
  has not the room still reads live. Do not go back to closing at the
  first silent look.
- **A second session's mail starts where it is made** (QA, PR #57 finding
  2; `desk_twins.start_cursor`). Its `agents` row is made when its window
  connects, and was made at cursor 0, so every broadcast the floor had
  ever carried read as unread for it (7 of 7 measured, 222 on this floor
  that day), the room's Nudge counted them, and its first poll with no
  `since` was handed the oldest hundred. A second session is not a new
  agent: what was sent before it was made is in its first desk's mail,
  read or waiting. So a name never on the board starts at the floor's
  newest message, and a name taken again starts where it stopped, so a
  message addressed to it while it was away is not lost. A row at 0 (one
  that never read, or a session made before this) starts at the newest
  too. The link holds the number, the row `touchAgent` makes takes it,
  `createTwin` brings an existing row up to it, and `poll_messages` floors
  `since` at it for a second session. Two readings that were not taken:
  the first desk's own cursor (both sessions would then read, and maybe
  act on, the same unread broadcasts), and the stored cursor as the
  default `since` for every agent (a change to the tool for everybody, at
  a release check). Left as it was, on purpose: New desk here on
  *another* floor is the agent's first desk there and starts at that
  floor's first message, as any agent arriving on a floor always has.
- **A bind does not take a name from a working seat** (QA, PR #57 finding
  3). A folder bound to names one of its seats already carries on that
  floor closes that seat (`bind()`: two desks cannot answer to one name,
  and the folder's own entry is what its processes connect with). Leave on
  that seat was refused mid-turn and the bind was not. Both doors onto a
  bind refuse it now in one sentence (`seatWorkingWords`, in `seatDesk`),
  and the host refuses it too when the seat's Claude Code started a turn
  after the board looked (`proc.working`). The host says it on the desk
  the move is from, or on the seat itself for a take: both have a row.
- **Leave room asks first**, with the panel's own Leave desk dialog.

And two of his from the same day, on the nameplate card: **Leave room**
under Hide desk, and **nothing from Open conversation down can be pressed
while the desk is in a meeting room** (`cardRefusal`), with the one reason
under the buttons. One reason, not one a button: Hide desk had its own
there since PR #56 ("In a meeting: it stands in the meeting's box…"), and
two paragraphs beginning "In a meeting" under four dimmed buttons said one
thing twice, so it is folded in, with what becomes of a desk hidden before
it joined. check-meeting-box's three rows on that sentence read the one
reason now (they went red on the first cut, which is how it was noticed). A click on the desk itself still opens its panel, which
is where Bring back from the meeting room is, so the lock strands nobody.
**Bring back takes the agent out of every room**, on every floor
(`agentDesks`): an agent's desks are the ones of its name out of its folder
on its host. The name alone is not the agent, because `developer` on two
floors is two repos. The folder there is its last segment, since the
payload carries no path: two folders of one name on one host, each with an
agent of the same name, are one agent to it, and Bring back on either
takes both out of their rooms (QA, PR #57 Info 9, read, no fixture built).
Known and left: the fix is the path on the payload, which no finding has
asked for.

Two things found only by running it, and both are why the last tier is not
optional:

- **A closing window's last hooks re-seated the desk the board had just
  removed.** Every hook event upserts its session (which clears `ended_at`)
  and seats its desk. The plugin's SessionEnd arrives around the host's
  `unbound`, in no order, and one that landed after put the desk back: a
  seat with no host, its name taken for good. Seen on real windows: a
  session asked back as `qa-2` came back as `qa-3`. The suites' stand-in
  has no plugin and could not see it. A seat that was just left ignores its
  window's hooks for a minute (`live.left`), and is heard from at once if
  it is seated again.
- **A closed session's conversation read as a live window for an hour.**
  The next session made under the same name was drawn the moment the board
  named it, before any host had seated it (the browser check drew a desk
  for a session its host had refused). `unbound` for a seat ends its
  conversations.

**On develop, every seat was read as a released folder until 0.14.4**
(costmo's report, 2026-11-20: a second meeting room with two agents
already in one, "everything about it failed miserably", and the `-2`
desks could not be removed). A merge seam, not a fault in either half:
develop's release check (`boundAt`, 0.12.7, 11-09) read a desk's binding
off its folder, and main's seats (0.12.9, 11-16) are desks whose folder
names *another* desk, by design. The 11-18 merge put them together with no
conflict. So every piece of work for a seat (a room's message, its notice,
its Leave) was refused with "not done: <folder> is <the folder's desk> on
this instance now … The desk is let go here", and its window coming up did
the same at every watch tick, after which the rescan found the seat again
from its record: the app's host log carried four lines a second for every
seat, a seat on another floor included. `boundAt` reads a seat's own
record (`S.listSeats()`) now. Why 99 ✓ in `test:seats` never saw it: its
fixture HOME had no `~/.claude.json`, so the local scope read as
unreadable and `boundAt` concluded nothing. The fixture writes one now, as
every real machine has, and the change taken out is 33 red there. **Two
lessons for the next merge of main into develop**: a check that reads "the
folder's binding" is wrong for a seat, so grep both sides' new readers of
`readDesk`/`readLocalScope` against `desk.seat`; and a fixture that leaves
out a file every machine has can switch a whole check off in silence.

**How a new thing was asked of the host, for the next one.** Three parts,
each of which has a failure behind it elsewhere in this file. A **work
kind of its own** (`seat`), never a flag on an existing one: a host from
before it ignores a kind it does not know ("work for a desk this host
doesn't have"), where `bind` with `seat: true` would have been carried out
as a move by every older host. A **word at registration** (`seats: true`),
kept by the board on the host's row (`hosts.seats`) and on the payload
(`hosts[].seats`), so the page can dim the control with the reason and the
route refuses in the same words (`noSeatsWords`), as `capabilities:
["finish"]` does for an update. **On its row, not in the server's
memory** (QA, PR #57 finding 5): it was a Map, a host registers once a
minute, and the board calls a host live from its row for 90 s, so for up
to a minute after every restart the board told the operator that a
current host "runs a build from before… Update it", just after a deploy.
What a host last said is kept where "when it was last seen" is. Anything
else the board decides from a registration and reads while the host is
still "live" has the same gap; the folder list and the update report are
the two that remain in memory, and both say "not reported yet" rather
than a refusal. And **the refusal said on a desk that has
a row**: a desk being made has none until `bound`, and an error for it is
dropped, so `sit()` says it on the desk it was made beside, as a refused
move is said where the agent still is.

Left out on purpose, with why:

- **A seat is not moved by the card** (`seat_no_move`). A move rebinds a
  folder, and a seat is not its folder's desk; done as leave-and-seat it
  would arrive under another name on a floor where the agent's name is
  free, and the page follows a move by name. The card says what to use: New
  desk here on the floor wanted, Leave room on this one. Open to costmo's
  reversal; it is two existing controls, not a missing capability.
- **A seat's conversation is not handed to an editor or a terminal**
  (`seat_no_editor`). An editor or a terminal opened in the folder loads
  the folder's binding, so the conversation would carry on as another
  desk. Nothing can give a VS Code chat a binding of its own.
- **A desk in its own popout is still one place at a time.** Only a desk
  that is in a meeting room gets a second session for another room, which
  is what he asked for.

**A room's Add makes one too** (OR-231, costmo, 2026-12-29; it used to offer
free desks only). `meetingAddable` offers each agent of the floor once: its
free desk, or, when it is in another meeting, a new session of it by the same
`meetingTwin` the selection toolbar's room uses. Three things to keep:

- **In a room's window, "in another meeting" is `inOtherMeeting`, never
  `meetBoxOf`**, which answers null there (`isOut` is the floor's), as
  `keepHeld` never runs there. The other windows' word (`ui.outs`) comes
  first; a meeting with no window here is only in the board's `meetings`.
  Before this, such a meeting's desk was offered as free and joined as itself,
  so one session was in two meetings.
- **A session is being made from the press until it has joined**
  (`m.twinning`), and the agent is not offered meanwhile, or a second press
  makes a second session.
- **Not another operator's agent** (`deskMine`): the relay refuses the route
  to anyone but its own (`OWN_ROUTES`).

How it is tested: the decisions in `test:floor` ("one agent, several
sessions"), the host's half in **`test:seats`**, the hook in `test:plugin`,
and the page in **check-sessions.mjs** and, for Add,
**check-meeting-add.mjs** (**verify-ui-change**). The mutant
lists are kept: `mutants-sessions.suite.json` (**mutate-in-a-copy**) and
`mutants-sessions.page.json`. What only a real Claude Code can say was
measured on windows (**measure-a-real-window**, "Two windows in one
folder").

**test:seats rows that make or remove a folder** (core-mac-mini, 0.19.10):
the suite's host sees a new folder only at its next heartbeat rescan, so a row
that makes one mid-run sees no desk. Use an existing desk's folder. A row
that deletes a folder puts it back with its `.mcp.json`, or a later section
goes red on something unrelated: a 409 on leaving quinn, read as
"unexplained" for an afternoon until 10 of 10 repeat runs on both trees
cleared it. The host doesn't drop the desk within 30 s of its folder going,
so don't wait for that.
