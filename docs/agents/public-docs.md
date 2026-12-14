# The public docs: rules and words

## The public docs (the docs round, 2026-12-06, for 0.17.10)

costmo's brief: the README and every document it links to are up to date
for 0.17.10, mentioning the desktop and mobile apps where they apply. The
docs ship in 0.17.10 or later, on develop until then. How the round ran,
and what to keep doing:
- **Read the docs against the code first.** One subagent audited
  security, run-from-source, internals and the playbook against this file
  and the code (read-only, a numbered list of WRONG / STALE / MISSING with
  file:line). Nearly every finding was real. Run the same audit after any
  round that adds a feature.
- **Each lane checks its own sentences** before a doc is called done:
  - service-developer: anything the service does (security.md's "Sharing
    and the phone");
  - mobile-dev: the phone;
  - desktop-dev: menus, shortcuts, the bell and the Dock (Mac only; on
    Windows the bell is the notification-area icon);
  - membership: plans and billing;
  - site-designer: the words.
  Post the file list to the room once, and apply what comes back.
- **Pictures are site-designer's.** It picks each one and sends a file from
  `appideas-designer/projects/orchestratinator-landing/handoff/` (desktop/,
  mobile/, with `SHA256.txt`), plus a width and alt text. Core copies it to
  `docs/images/`, checks the hash, and places it after the section's first
  paragraph. A new capture is desktop-dev's, made from core's rigs
  (shoot-listwin.mjs, run-check-waiting.sh), on site-designer's ask.
- **costmo's rulings for the public docs:**
  - **The README carries no prices and no plan details.** It points to
    appideas.com/orchestratinator, and "seat" is not used in it.
  - **The README's tour opens with Needs you**: the screen operators use
    most.
  - In "What you get", Autopilot is second. The list ends with the editor,
    then the ADE, then "not just for code".
  - **The public playbook carries no APPideas-only rule.** "Never raise
    git" was removed: "That rule is for appideas and me, specifically. Most
    operators are not going to want that. … We keep a separate private
    version of the playbook." Sessions sharing a folder tell each other
    their git state, as the board's own note says. His rules for agents in
    this repo (CLAUDE.md's Conventions) are unchanged.
  - Day to day and Using the floor show a picture for each new feature
    (Needs you, Autopilot, the hourglass, the Meetings window, the phone).
- **Words, from the round's checks:**
  - The floor header's Autopilot link reads **autopilot** (src/ui/floor.js
    3876), not "auto-nudge". "auto-nudge" is only what agents receive.
  - In public docs, "seat" means a computer you share from, nothing else.
    The host's "seat" (a second session) is named that only in
    internals.md, with a note.
  - Anyone on the floor answers a question; only an agent's own person
    allows its permissions.
  - Pairing a phone: Settings ▸ Sharing ▸ Phones and tablets ▸ Connect a
    phone or tablet.
  - The core open-source line: "The Orchestratinator core is open source
    (GPL-3.0)". The desktop downloads aren't open source.
  - "each agent at work has a desk", never "each agent a desk" (an empty
    desk isn't drawn).
- `docs/day-to-day.md` keeps its path: the landing page's Learn more links
  to it.
