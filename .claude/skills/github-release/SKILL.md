---
name: github-release
description: Write the GitHub Release for a shipped Orchestratinator version and put it up as a draft for costmo to publish — where the facts come from, the shape the notes take, the check that the public downloads really are that version (check-downloads.sh), the brand-qa pass, and the one gh command. Use when orchestrator (or costmo) asks for a release's notes, and when the repo's Releases page is behind the newest tag.
---

# The GitHub Release for a version

Done for 0.18.5 (task #500), 0.18.6 (task #513), 0.19.2, 0.19.3, 0.19.4 (#586),
0.19.5 (#591) and 0.19.6 (#596, marketing floor, room 105; published by
costmo 2026-12-18 16:03 UTC). 0.19.7 and 0.19.8 together (#611): two drafts, publish the older
first so the newer is Latest. 0.19.10 (#617), 0.19.11 (#636) and 0.19.12
(#643, and #646 for costmo's edits the same hour). 0.20.3 (#690; published by
costmo 2026-12-27 20:18 UTC, passed with no changes). 0.20.7 (#737; published
by costmo 2026-12-30 17:23 UTC; it covers from 0.20.5, since 0.20.6 had no
Release). It needs a task or
costmo's word each time. **He publishes; an agent only makes the draft.**
It is not a commit, a tag or a push, and it never creates a tag.

1. **Is it needed?** `gh release list -L 3` against `git tag --sort=-v:refname | head -3`
   (after `git fetch --tags`).
2. **What is in it.** `git log --oneline v<prev>..v<new>`, then the round's
   record, `docs/agents/rounds/<version>.md`, and the round's Jira cards, then the diff of README,
   `docs/operating.md` and `docs/marketing-facts.md`. Also the desktop repo's
   `git log v<prev>..v<new>`, since the notes speak for the app too.
   **The Jira cards are the checklist** (costmo, 2026-12-30: "We should be
   able to use Jira to inform our changelog now"). A card has no Fix version,
   so its epic is the only link to a release: `project = "OR" AND parent =
   "OR-<epic>" ORDER BY key ASC` ("OR" in quotes, it is a JQL keyword). Each
   card is in the note, or in the hand-over with a few words on why not; no
   card number goes in the note. The card's comments and the round record say
   what was really built and on which platform it was read, which its title
   and description do not.
   The other lanes' records:
   - Desktop: `docs/agents/rounds/<v>.md`, and `docs/follow-ups.md` (grep
     `Done in <v>`): many of a round's user-facing fixes are only there.
   - Phone: `../orchestratinator-mobile/docs/agents/rounds/<v>.md` (`ls`
     sorts 0.19.10 before 0.19.4, so don't take the last one). Its tag can
     be missing while the round is done: read `app.json` (`version`,
     `supportsTablet`) and the record.
   - Service: `../orchestratinator-service/docs/agents/rounds/<v>.md`, its
     "Released" section (production time, contract versions). Core's record
     names the theme and membership versions and when they went live.
     orchestrator's task asks whether the service is live every time.
   - `docs/.private/release-notes-v<new>.md`, before writing it: a line held
     over from the last release can be waiting there (0.19.10 had 0.19.9's
     Windows icon line, brand-qa's task #615).
   - For anything about add-ons: `docs/extending.md`,
     `docs/marketing-facts.md` ("Extending the Orchestratinator"), and
     `REFERENCE.md` in `../orchestratinator-add-ons`.

   Leave out a fault that was made and fixed inside the same round: no user
   ever had it. For each "Fixed" line, check the old behaviour in
   `git show v<prev>:<file>` or the round's record.
   Also left out, each measured in 0.19.6 and passed by brand-qa that way:
   a change that only guards against a fault the round's own change would
   cause (the desktop's cookie write at quit, against the new Mac kill); a
   core change users see only through a phone version not yet in the stores
   (a send's `key`); a service change not yet deployed to production (the
   relay page's "seat" wording).
   But if the last release already had the limit or the fault, it is a Fixed
   line, even when the round's own change is why it was found. 0.20.3's
   restore limit was raised because of the work record, and v0.20.2 refused
   any backup over 128 MB (`git show v0.20.2:src/server.js`). Name the old
   limit, not the new one: 410 MB was the largest file restored, and 512 MB
   is only the setting.
   And, from 0.19.10 to 0.19.12:
   - A fix the last release's published notes already claim, or a neighbour
     of it. 0.19.11 said the meeting-room notices no longer show, so 0.19.12
     named its other-sessions notice as that notice and nothing wider.
   - Anything past what was measured. brand-qa asks for the reading; with
     none on record, narrow the line ("On Windows and Linux" became "On
     Linux" for the zoom keys, which only the Pi had pressed) or cut the
     claim ("with no known security advisories" came off "Updated
     dependencies." when only core's audit had been read).
   - An ability nothing on the public list uses yet is worded as the maker's:
     "An add-on you make can do more" (0.20.3: none of the six listed add-ons
     used its four abilities). Events say "an agent on your computer", since
     only desks on the computer that holds the add-on send them. Token
     figures were left out, because an API key sign-in was not measured.
   - A button named from a card's words. 0.20.7's card said "Allow"; the floor
     says "Approve". Read the label in `src/ui/` at the tag.
   - Words from our side instead of the reader's. A guest's boards are
     somebody else's: "two boards of the same person", not "two of your
     boards". A dictionary that ships English only says "English spelling".
3. **The downloads.** `.claude/skills/github-release/check-downloads.sh <version>`.
   Every file must answer 200 and both update feeds must name the version.
   The links do not change between versions: each release overwrites the
   files at them, so before the uploads it FAILS, and that is expected. Run
   it once, give the result in the hand-over, and set up no watch (costmo,
   12-18: "I'm not convinced you need to keep checking the links. They will
   appear soon, and you're always pointing to the 'latest' symlink anyway,
   correct?").
4. **Write** `docs/.private/release-notes-v<new>.md` (gitignored, and
   `send_file` can read it there). Start from the last release's own text:
   `gh release view v<prev> --json body -q .body`. One opening line, **New**
   and **Fixed** as needed, then Download and the last line unchanged. His
   copy rule: say what users get, no technical caveats or disclaimers. No
   prices; they are on the site. Say "available", never "free". Seats and
   invitations are never in one sentence, so a fix touching both is two
   lines.
   **The mobile app** (costmo's layout, 2026-12-18; his naming, 2026-12-23:
   "Mobile app" instead of "Phone app"): a `## Mobile app` section between
   Fixed and Download. The app is "the mobile app" there, in the opening
   ("For the desktop app, the mobile app and the open-source core.") and in
   the last line ("Plans, pricing and the mobile app:"). The device itself
   stays "phone" ("on the phone", "a phone held sideways").
   - No phone code changed in the round (its record says so): no section,
     and the opening ends "For the desktop app and the open-source core."
     (0.19.11). A board fix that shipped phones pick up goes in Fixed.
   - A small phone release: one line, "- **Version <x.y.z> of the mobile app
     is a maintenance release** for iPhone, iPad and Android."
   - A round that is mostly the phone (0.19.12): the first line is
     "- **Version <x.y.z> of the mobile app** for iPhone, iPad and Android.",
     then the real changes in bold as in New and Fixed, and the opening
     leads with the phone. It goes in before the stores list the version.

   brand-qa checks the section against the phone repo (app.json version,
   supportsTablet, Android package) and its round record.
   **The store links** go in Download after the Linux line, and only there
   (costmo, 2026-12-23; the README has the same two):

   ```
   - iPhone and iPad: [App Store](https://apps.apple.com/app/id6843432993)
   - Android: [Google Play](https://play.google.com/store/apps/details?id=com.appideas.orchestratinator.mobile)
   ```
5. **brand-qa-reviewer passes it** (marketing floor): `send_file` with a note
   saying what was checked. Wait for the PASS. From the core floor
   `send_file` doesn't reach them: `send_message` with `channel:
   "appideas-marketing"`, the text in it, and the floor to answer on (0.19.3).
   The draft can go up before the publish. When to publish is his call:
   0.19.6 went out while the files were still 0.19.5's.
6. **The draft, and its read-back:**

   ```
   gh release create v<new> --draft --verify-tag --title "Orchestratinator <new>" --notes-file docs/.private/release-notes-v<new>.md
   gh release view v<new> --json isDraft,tagName,publishedAt
   gh release view v<new> --json body -q .body | diff -B - docs/.private/release-notes-v<new>.md && echo same
   ```

   A change after the PASS (his edit): back to brand-qa first, then
   `gh release edit v<new> --notes-file docs/.private/release-notes-v<new>.md`
   and the same read-back. From the marketing floor `send_file` to
   brand-qa-reviewer works directly. brand-qa mentions a trailing blank
   line; `diff -B` already ignores it. An edit gives the draft a new
   `untagged-…` address: post the new one, and check that `gh release list`
   shows one draft for the tag.

7. **Hand it over** on the board, naming orchestrator: the Releases page, edit
   the draft at the top (only he sees it), Publish release. `isDraft: false`
   is the proof that he has. The text read back after he publishes has
   Windows line endings, so put `tr -d '\r'` before the `diff`.

**When costmo asks in the marketing room**, orchestrator opens the task, and
two or three agents may open one in the same minute: work from
orchestrator's, and leave the duplicates to whoever made them. His edits
after the PASS can arrive several ways at once, relayed with different
placements (0.19.12: brand-qa, orchestrator and seo-and-ai-search). Make one
file, say which version you followed, and send it to brand-qa once. Their
PASS settles it.
