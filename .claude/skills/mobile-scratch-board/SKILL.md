---
name: mobile-scratch-board
description: Stand up a scratch board for the mobile app to be built against — this tree's real server and host on private ports (8961, hop 8962), the suites' stand-in Claude Code behind every desk, seeded with two buildings, two floors, a working desk, a permission and a question standing, and folders to add. Requests through the hop arrive as the relayed owner, exactly as a phone's do through the service. Use when orchestratinator-mobile-dev (or anyone checking contract board.mobile) needs a board to drive, and before claiming a board.mobile shape from reading code.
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
