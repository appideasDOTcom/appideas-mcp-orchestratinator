---
name: github-release
description: Write the GitHub Release for a shipped Orchestratinator version and put it up as a draft for costmo to publish — where the facts come from, the shape the notes take, the check that the public downloads really are that version (check-downloads.sh), the brand-qa pass, and the one gh command. Use when orchestrator (or costmo) asks for a release's notes, and when the repo's Releases page is behind the newest tag.
---

# The GitHub Release for a version

Done for 0.18.5 (task #500), 0.18.6 (task #513), 0.19.2 and 0.19.3. It needs a task or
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
3. **The downloads.** `.claude/skills/github-release/check-downloads.sh <version>`.
   Every file must answer 200 and both update feeds must name the version.
   The links do not change between versions.
4. **Write** `docs/.private/release-notes-v<new>.md` (gitignored, and
   `send_file` can read it there). Start from the last release's own text:
   `gh release view v<prev> --json body -q .body`. One opening line, **New**
   and **Fixed** as needed, then Download and the last line unchanged. His
   copy rule: say what users get, no technical caveats or disclaimers. No
   prices; they are on the site.
5. **brand-qa-reviewer passes it** (marketing floor): `send_file` with a note
   saying what was checked. Wait for the PASS. From the core floor
   `send_file` doesn't reach them: `send_message` with `channel:
   "appideas-marketing"`, the text in it, and the floor to answer on (0.19.3).
   The draft can go up before the publish; he publishes it only after step 3
   passes, because the links never change and serve the old files until then.
6. **The draft, and its read-back:**

   ```
   gh release create v<new> --draft --verify-tag --title "Orchestratinator <new>" --notes-file docs/.private/release-notes-v<new>.md
   gh release view v<new> --json isDraft,tagName,publishedAt
   gh release view v<new> --json body -q .body | diff -B - docs/.private/release-notes-v<new>.md && echo same
   ```

7. **Hand it over** on the board, naming orchestrator: the Releases page, edit
   the draft at the top (only he sees it), Publish release. `isDraft: false`
   is the proof that he has.
