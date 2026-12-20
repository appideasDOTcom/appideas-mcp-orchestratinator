---
name: github-release
description: Write the GitHub Release for a shipped Orchestratinator version and put it up as a draft for costmo to publish — where the facts come from, the shape the notes take, the check that the public downloads really are that version (check-downloads.sh), the brand-qa pass, and the one gh command. Use when orchestrator (or costmo) asks for a release's notes, and when the repo's Releases page is behind the newest tag.
---

# The GitHub Release for a version

Done for 0.18.5 (task #500), 0.18.6 (task #513), 0.19.2, 0.19.3, 0.19.4 (#586),
0.19.5 (#591) and 0.19.6 (#596, marketing floor, room 105; published by
costmo 2026-12-18 16:03 UTC). 0.19.7 and 0.19.8 together (#611): two drafts, publish the older
first so the newer is Latest. It needs a task or
costmo's word each time. **He publishes; an agent only makes the draft.**
It is not a commit, a tag or a push, and it never creates a tag.

1. **Is it needed?** `gh release list -L 3` against `git tag --sort=-v:refname | head -3`
   (after `git fetch --tags`).
2. **What is in it.** `git log --oneline v<prev>..v<new>`, then the round's
   record, `docs/agents/rounds/<version>.md`, and `docs/backlog.md`, then the diff of README,
   `docs/operating.md` and `docs/marketing-facts.md`. Also the desktop repo's
   `git log v<prev>..v<new>`, since the notes speak for the app too.
   Leave out a fault that was made and fixed inside the same round: no user
   ever had it. For each "Fixed" line, check the old behaviour in
   `git show v<prev>:<file>` or the round's record.
   Also left out, each measured in 0.19.6 and passed by brand-qa that way:
   a change that only guards against a fault the round's own change would
   cause (the desktop's cookie write at quit, against the new Mac kill); a
   core change users see only through a phone version not yet in the stores
   (a send's `key`); a service change not yet deployed to production (the
   relay page's "seat" wording).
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
   prices; they are on the site.
   **When the version carries a phone release** (costmo's layout,
   2026-12-18): a `## Phone app` section between Fixed and Download, one
   line, "- **Version <x.y.z> of the phone app is a maintenance release**
   for iPhone, iPad and Android." (or what that release is), and the
   opening's second sentence becomes "For the desktop app, the phone app
   and the open-source core." brand-qa checks the line against the phone
   repo's tag (app.json version, supportsTablet, Android package) and its
   round record.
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
   line; `diff -B` already ignores it.

7. **Hand it over** on the board, naming orchestrator: the Releases page, edit
   the draft at the top (only he sees it), Publish release. `isDraft: false`
   is the proof that he has.
