# Moving a desk, and releasing a folder from another instance

## Moving a desk to another floor

Issues #24 and #18, 0.10.10 (2026-11-03, task 253; measured on 2.1.300).
A move is a seat change two doors lead to — Take a desk naming a folder
bound elsewhere, and **Move to another floor** on the desk's nameplate card
— and both end in one function, `seatDesk` in [`src/floor.js`](../../src/floor.js),
so they refuse the same things in the same words. Four rules, each the
opposite of what ran before.

- **A move that ends the floor's Claude Code starts a new conversation**
  (costmo, #24 Decided 2). It used to reopen on the one the window had been
  on, and that was refused every time on the live board, 10 of 10
  (2026-10-19 → 11-02): the window just closed was still in Claude Code's
  roster, and the check that refuses a conversation another process holds
  took it for an editor. Telling the floor's own closing process from a
  real second holder by timing is the brittle part, and it was ruled;
  resuming without asking is two copies of one conversation. The old
  conversation stays in its folder; the picker and History reach it.
- **A move whose desk runs no Claude Code opens on the last conversation**
  (costmo, #24 Decided 3: "Last conversation"), the open path in `bind`.
  There is no closing process for it to meet, and a real second holder (an
  editor) is still refused there, naming its pid.
- **A move un-retires the agent's row on the floor it lands on** (#24
  Decided 1, ruled by QA). Every move retires the row it leaves, a retired
  agent has no desk, and only that agent's next MCP connect un-retired it —
  so a move *back* was in no floor's payload until its window connected,
  and for good when the window never came: 5 of the 10 refused live moves,
  the reported one among them. The `bound` handler un-retires beside the
  retire.
- **The card's route takes no path** (`POST /api/floor/desk/move`
  `{channel, agent, to}`). The folder and host are the board's own record of
  the desk (`hosted_desks`), so Take a desk's check — "never a path the board
  has not seen the host name" — is not widened for anything: this route never
  reaches it, and every request that carries a path still goes through it.
  The `bind` work no longer carries `resume`: it said `true` on every move
  and nothing read it.
- **A move the host refuses is said where the agent still is, and the page
  waits to find out** (QA, PR #33 finding 1). The board accepting a move is
  not the move: the host can still refuse it — a window the board took for
  idle is working, an `mcp add` fails. `bind()` used to say that for the
  *target* desk, which has no hosted row until `bound`, so the board dropped
  it (`applyHostEvent`'s ownership check) and no floor said anything — while
  the card's move had already taken the operator to the target. Now a
  refusal before anything is rebound is said on the desk it was moving
  *from* ("not moved to <floor> — …"), and both doors onto a move keep their
  dialog open until `moveOutcome` in `src/ui/app.js` reads the desk seated on
  the target (then the page follows) or that refusal (then the dialog shows
  it, and the page stays). The target's seat, made when the board took the
  move, stays behind undrawn (#20) — a new floor named in a refused move is
  an empty storey until removed, as with any take the host refuses.

- **A move or import whose new binding cannot be written puts the old one
  back** (0.19.12; `putBindingBack` in `host/mcp.js`): the local entry whole,
  the `.mcp.json` byte for byte, and the refusal says so. Written to the file,
  because `claude mcp add` failing is what it answers. An entry added by hand
  under another server name goes too, after the new one is written
  (`otherNamed`): beside the new one it came first, and the folder was still
  the old desk. A release is unchanged: the binding it takes away is another
  instance's, and its refusal already says the folder is bound to nothing.

- **Take a desk opened from a floor keeps that floor when a folder is
  chosen** (costmo, 2026-11-16, 0.12.8; `takeListing` in `src/ui/app.js`).
  A bound folder used to put its own floor in the form, so an operator
  standing on a floor who chose a folder to bring over got "bring it onto
  the floor it is already on". Now the floor is the operator's: the one
  the dialog opened on, or whatever they have picked in it since, and a
  folder bound elsewhere is a move to it, said by the title, the note and
  the button ("Move to lab") before anything is pressed. Opened from all
  floors, where no floor is being looked at, a bound folder still proposes
  its own. The reading taken of "should not change": a floor the operator
  picked by hand in the dialog also survives the next folder, where an
  unbound folder used to put it back to the floor the dialog opened on.
  Read on a page with a folder bound on another floor: from `lab` the
  form held `lab` and "Move to lab"; from all floors it held the folder's
  floor and "Bring onto the floor". The folder was chosen through
  `browseTo()`, which is what a row's click calls, not through a click.

Two page facts behind the card. **"All floors" with two or more floors is
the building, and a storey there is navigation** — a click on a desk rides
to its floor, so no card is ever open in it; a card opens on one floor, or
on a board with a single floor, where nothing is collapsed and no floor is
chosen. `floorOpenDesk(…, { follow: true })` goes to the target from both,
fetching `/api/floor` first, because a floor named a moment ago is not in
the payload yet and `render()` drops a filter naming a floor it does not
have. And **a desk with a hosted row is exactly as live as its host**
(`live_` in `buildFloor`), so the card's disabled Move — Take a desk's
`no_host` words under it — is only ever seen on a desk no host runs; a desk
whose host is gone is not drawn at all (#20).

`seed-move.mjs` + `check-card-move.mjs` in **verify-ui-change** drive the
card on both views.

**`bound` keeps what the registration just said** (0.20.5). The host
registers, then says `bound`, and the handler wrote the desk's row again with
no process, no holder and state idle. Until the next registration, up to a
minute, `hostAsks` was false: the plugin's hook raised a prompt in front of
the host's own and the first Approve went to it. So for a row of the same
host in the same folder, not offline, process, holder and state are kept.
Rows in `test:floor` ("taken again while its Claude Code runs"). Any other
event that writes the whole row is the same trap.

## Releasing a folder from another instance

Task #292, 0.12.7 (2026-11-08; measured on 2.1.300 with two real hosts and
a real window, in both directions). Take a desk on a folder bound to
another instance used to say "is bound to <address>, not this board. Change
it there." It now releases the folder from that instance and seats it here.
The need was the desktop app: it runs an instance of its own, so every repo
of an operator who already uses the Docker one was bound elsewhere and
refused, and the instance being left may not be running to change anything
on.

**"Instance" is costmo's word, and the page's, for one running
orchestratinator.** This file says "board" for that all over, and also for
the rows-per-agent view. He asked what "board" meant (2026-11-08). New
words an operator reads say instance, release, and the address. The older
text is not renamed.

- **The reversal is costmo's, and it is narrow on purpose** ("We need to be
  able to 'release' an agent so that it can be opened by another
  instance"). `host/mcp.js` said an entry pointing at another instance is
  never touched, and that went in with Take a desk itself. No failure is
  recorded behind it; it is the one-instance rule applied to the config
  file. What it protected is kept by the shape. Only the folder the
  operator named is touched, on their click, on the floor taking it. The
  request names the instance being left (`from_board`). The board checks
  that against the host's last reading and the host against the disk at the
  bind, so a binding that changed since the click is refused, not followed.
  The host still only writes entries for its own instance, and a third
  instance's entry in the same file stays. Do not widen it to a host
  releasing on its own judgment.
- **A release is never a move.** `from` on a bind names a desk on *this*
  instance for the `bound` handler to unseat and retire. The names a
  folder carries elsewhere are nobody here, or, after a restore, a real row
  that is going nowhere. So `seatDesk` has a fourth mode, `release`, that
  sends `release: { board }` and no `from`, whatever floor it lands on.
- **Both scopes are cleared.** Local scope by the name each entry was
  written under (`localEntries`; a hand-added one need not be called
  `orchestratinator`), and the folder's `.mcp.json` for the named
  instance. Leaving the file's entry was not an option: beside a local one
  it raises the approval question on every fresh window, and under another
  server name the window connects to both instances. That file may be
  tracked, so a release can dirty a repo's tree, as an import already does.
  The dialog says so before the click.
- **The conversation goes by a move's two rules.** A Claude Code running in
  the folder is ended and a new conversation opens (#24's race is the same
  race): this host stops its own, and the instance being left lets its own
  go when it reads the folder's new binding (`letGoIfReleased`). With none
  running, the desk arrives on the conversation somebody last spoke in
  (`lastSpokenIn`, the session picker's bounded reads), because this host
  never watched the folder and has no pin. Measured on the window layer:
  the resumed conversation answered `whoami` as the new instance. With
  `open: false` nothing is opened, which is what a caller working through
  a list wants.
- **What became of a take is read from `GET /api/floor/take`**
  (`live.takes`: asked, then seated or refused in the host's words). The
  desk being released has no row on this instance, and the board drops a
  host's error for a desk it has no row for. That was the gap PR #33 closed
  for a move only, and a plain take's refusal was lost the same way; both
  are on record now. The host's refusals carry `taking` so the board knows
  which take. The dialog waits on it (`waitForTake`).
- **A host says it can (`release: true` at registration), and the protocol
  number did not move.** A host from before this reads the work as a plain
  take and leaves the old binding beside the new one, so the board refuses
  to ask one (`old_host`) and the dialog disables its button with the
  reason. A field was added and nothing was reshaped, which is the
  protocol's own rule.
- **The host being left looks before it acts** (`boundAt`,
  `letGoIfReleased` in `host/index.js`). It learns a binding has gone at
  its next rescan, up to a heartbeat later. Measured before the fix: the
  instance that was left received every turn of the new conversation for
  40 s, because its host found the other host's Claude Code by its folder
  and followed it. It now reads the binding when work arrives for a desk
  and when a Claude Code comes up in its folder (`Desk.watch`), and lets
  the desk go: 0.9 s on the same rig. A local-scope file that cannot be
  read concludes nothing. A host on an older build still takes its
  heartbeat.
- **A poll says when its cursor is another instance's** (`since_ahead`).
  Ids count per instance, so an agent arriving with a remembered `since`
  above this one's newest id polled empty for ever, and the empty poll
  wrote that number down as what the agent had read. The poll now reads
  from this instance's own record of the agent and says so. "Newest" is
  SQLite's counter for the column (`sqlite_sequence`), not `MAX(id)`:
  deleting a floor takes its messages, and `MAX(id)` would then fall below
  cursors this instance handed out itself.

Two calls on the dialog were costmo's, asked both ways (2026-11-08). A
folder bound elsewhere stays out of **Recently opened**, so five places do
not fill with another instance's desks on a machine that runs two; it is
reached with the folder dialog. And the dialog starts on **the floor it was
opened from**, not the floor the folder had on the other instance, which is
not offered at all unless this instance has a floor of that name. The agent
keeps the name the folder gives it. The first cut proposed the floor it
had; do not put that back.

What a release does not bring: messages, tasks, contracts and the agent's
floor on the other instance. Those come by backup and restore, and the
app's "bring everything over" is built on this route in its own repo. The
conversations are the folder's and come with it.

`two-instances.sh` in **measure-a-real-window** is the rig it was measured
with (two throwaway instances and a host each, on the window layer), and
`check-release.mjs` in **verify-ui-change** is the page.
