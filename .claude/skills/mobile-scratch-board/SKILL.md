---
name: mobile-scratch-board
description: Check contract board.mobile and board.mobile.meetings (check.sh, every route a phone relies on, 91 rows) and stand up a scratch board for the mobile app to be built against — this tree's real server and host on private ports (8961, hop 8962), the suites' stand-in Claude Code behind every desk, seeded with two buildings, two floors, a working desk, a permission and a question standing, a standing meeting room of three desks (one working, one asking), a second meeting holding a second session of one of them, and folders to add. Requests through the hop arrive as the relayed owner, exactly as a phone's do through the service. Use after any change to a route, field or code board.mobile lists, when orchestratinator-mobile-dev needs a board to drive, and before claiming a board.mobile shape from reading code.
---

# A scratch board for the phone

`board.sh up` starts it and prints the key, the relay secret, and a signed
curl. `board.sh reset` returns it to the seed. The commands and what is
seeded are in the header of `board.mjs`.

- **Nothing costs a token or reaches a screen.** The desks' Claude Code is
  `test/host.mjs`'s stand-in, read out of that file at every `up`, so it is
  the one the suites measure. The host has no folder dialog, no editor, no
  terminal, no canary probe and no tmux. That matches the remote case: a
  phone browses the host's folder list.
- **Two doors, both the relayed owner.** The hop (`:8962`) signs every
  request (`verify-ui-change/relay-hop.mjs`). The board (`:8961`) takes a
  request you sign yourself; the recipe is printed by `up`. The service's
  real path (service.tunnel: device Key → the app's hop) lands on the board
  exactly as the hop's requests do.
- **The stand-in answers by words:** `PERMIT <tool>`, `ASK`, `SLOW <ms>`;
  anything else is echoed. `board.sh asks` raises the permission and the
  question again after they are answered.
- **The fixture is under `$TMPDIR/orch-mobile-scratch`** (its real path,
  `/private/var/…` on a Mac, because the host names folders by it and a
  take must name the folder as listed). Set `TMPDIR` to
  `getconf DARWIN_USER_TEMP_DIR` in an agent shell first.
- Ports in use say so and stop; pass `--port`.

The contract it serves is `board.mobile` on the appideas-mcp-orchestratinator
channel. A route or field the contract lists is checked on this board before
it is written there.

## Checking the contract: `check.sh`

`check.sh` resets the board to its seed and drives every route board.mobile
lists through the hop: the fields a phone reads on `/api/floor`, prompts
(choices, a form refused short and taken whole, a stale answer, a deny's
reason reaching the agent), turns paged back and tailed, the stream, chat
queued behind a working turn, stop, open, a screen-only route refused, and
add/browse/take/leave including the 0.17.0 re-take fix. Exit 0 means every
row is green. **Run it after any change to src/floor.js, src/web.js,
src/relay.js or host/ that touches one of those routes**: a shipped phone
cannot be told to upgrade, and the suites test the board's own page, which
moves with the board. A field removed or renamed reads red here.

Proven: with the re-take fix taken out of a copy, exactly its row is red
(after the row was made to wait for a real conversation id: the first cut
compared against the host's `host:…` placeholder and passed with the fix
removed). Read any new row the same way, with a mutant in a copy
(**mutate-in-a-copy**).

**Meeting rooms** (task 376, contract `board.mobile.meetings`): the seed
holds one, made as a phone makes it (`hold: true`, no room window), with a
room message to all three desks and one narrowed to `backend`, whose
permission then stands inside the meeting. `state.json` names it
(`meeting`). The rows read the capability, the meeting's fields, `meeting`
on desks and queue entries, the merged turns with `send` on a message's
copies, a narrowed send, paging, and make / remove / end with every code.
Their mutants are `mutants-mobile-meetings.contract.json` here, with the
loop that ran them in its first line: each is applied in a copy
(**mutate-in-a-copy**) and `check.sh --port <free>` run in the copy with
`MOBILE_SCRATCH_DIR` set, so it never touches a board somebody is using.

**One agent in two meetings** (task 385): the seed's second meeting holds
`backend-2`, a second session of `backend` made with `second: true` and
seated by the scratch host (`state.json`: `meeting2`, `second`). The check
makes another from the hop, sends to it, ends its meeting and waits for
the session to leave the team, which takes up to a minute: the board
leaves any new session alone for its first 30 s.

`MOBILE_SCRATCH_DIR=<dir>` and `--port` give a second board beside the
first (board.mjs and check-contract.mjs read the same variable), which is
how a check runs while mobile-dev's board stays up.

Two limits, both deliberate:
- **The stand-in resumes any id, even one never written.** A real Claude
  Code exits ("No conversation found"). So a resume of a missing
  conversation shows here as the same session id, not as an Error desk;
  test:host holds the argv side.
- **It checks the board's half only.** The service's codes (device Key,
  `board_offline`, `subscription_required`) are service.tunnel's and are
  proven on the dev service.

## What a phone needs, measured in the round that built it

- **Send no `Origin` header**, or exactly the board's origin: a different one
  is `relay_cross_origin`.
- **Prompts are keyed by board, channel, agent and request_id.** `cu-1` on
  two desks at once is normal.
- **A desk removed with leave stays in the payload.** Don't draw
  `!live && !hosted?.live`.
- **A typed answer on a form** chooses the `other: true` row's n *and* sends
  `text`.
- **Browse with no path lists the host's home folder**, not a root: start
  from `roots[0]`.
- **After a desktop app restart, a folder found by browsing must be browsed
  again** before a take (`unknown_folder`). By design: the board binds only
  paths its host has shown since the board started.
