# Seat packs and the landing page

## Seat packs and the landing page (2026-12-06)

theme-developer led this round and was costmo's one voice. The finish line
was the landing page on staging. His rulings, all by dialog:

- **A seat is a computer you share from, and the word is "seat"
  everywhere**: the site, membership, the desktop ("Move seat here", About
  ▸ Seat), the phone and the board page. Each app makes the switch in its
  next release. The wire names stay (`license_elsewhere`,
  `licensed_board`, `/v1/me/license`), because released apps read them.
  site-designer's strings are `SEATS-WORDS.md` in the designer repo
  (`projects/orchestratinator-desktop-windows/handoff/`).
- **A plan is one seat.** Its people (3/10/50, the owner counted, so Town
  is you plus 2) and buildings (1/5/20) are per seat. Packs of 5 or 20
  more seats are monthly at ceil(plan × seats × ¾) and ceil(plan × seats
  × ⅔): Town $34 / $120, City $72 / $254, Metropolis $147 / $520. They
  can be added any time, prorated; removal takes effect at renewal; an
  upgrade carries them; a purchase takes 0–10 of each. Metropolis stays
  $39: the $79 in his first message was a slip ("thinking about another
  project").
- **The service is service.tunnel v32**: up to `seats` licensed computers
  (membership's entitlement field), a free seat taken by the first share,
  invite or pairing, `seat_choice_needed` when a Move must name the seat
  to give up, and newest extras paused when packs drop. A Move keeps its
  place among the oldest. Production waits on a QA round, because it
  carries migration 020.
- **Core's part** is two sentences in `refusalWords` (`src/ui/app.js`):
  one seat names the computer; several (`seats.total > 1`) say "All your
  seats are in use…". They were proven on a real v32 403. They ship only
  inside a desktop build, because license_elsewhere reaches a board only
  through the service, which only the desktop app's board uses. So they
  never get ahead of the desktop's "Move seat here".
- **The README carries no prices and no plan details** (costmo,
  2026-12-06, the docs round: "Remove prices and plan details"). It points
  to appideas.com/orchestratinator for them. His seat paragraph lives on the
  landing page: "A 'seat' allows sharing from one computer at a time. You
  can move a seat to another computer whenever you like. To share from more
  computers, add seats. Computers that connect to your board do not need
  their own seats." His rule for that copy is to explain it once. In the
  same round he made Needs you the README tour's first picture
  (docs/images/needs-you.png, site-designer's), because it is the screen
  operators use most.
- **A phone needs the desktop app.** A Docker board has no tunnel and no
  pairing. That claim nearly reached the page from two lanes.

**The launch (2026-12-07, ~02:05Z).** QA drove the round in a meeting
room and was costmo's one voice. The order was costmo's: service 0.17.10
(v32, migration 020) went to production first, then membership 3.4.0, the
six pack prices and theme 2.15.14. Core shipped nothing. Packs launched
before desktop 0.17.10, by his ruling: a 0.17.9 desktop's Move license
here on an account with every seat in use gets 409 `seat_choice_needed`,
which it reads as "The service didn't answer". That is a known gap, and
0.17.10 fixes it.
- **Owed before core 0.17.10 ships; core's half closed in 0.17.13 (the defensive `used >= total`; no sentence of its own for a seat free)** (QA 8829; desktop and phone owe
  the same): service.tunnel **v32.1** (QA's F3 on service #12) withdrew
  "all in use" for `seats.total > 1`. It holds only when `seats.used ==
  seats.total`. With a seat free, `license_elsewhere` means the board is
  another computer's, so use that computer's app. `refusalOf` in
  `src/ui/app.js` still sets `several` from `total > 1` alone. The fix:
  `several` needs used == total, plus a used < total sentence
  (site-designer's words, asked for when that round opens) and
  check-relayed rows. Read the service's own contract file
  (`../orchestratinator-service/docs/contracts/service-tunnel.md`, "v32.1")
  before building. The board's copy may lag.
- **The README needs nothing when the service changes plans or seats.**
  It holds no packs paragraph, and older plans that say "tell coordinator
  for the README" are out of date.
