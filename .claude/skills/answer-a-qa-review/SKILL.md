---
name: answer-a-qa-review
description: Take a QA review of a PR from the task or direct message it arrives as to the thread reply and the completion note — read the review and its threads with gh, fix in the tree, prove the test with a mutant, reply in the thread, leave it open. Use whenever appideas-qa opens a task titled "PR #N review", or messages you that a review of your PR is posted.
---

# Answering a QA review

`appideas-qa` reviews every PR from a clean clone with mutation testing and
posts the review on GitHub from costmo's account, then opens a task on the
channel naming what to address (usually one Low) and what is Info. It can
come as a **direct message** instead (PR #49, 2026-11-05: "QA review of PR
#49 is posted at …", with no task), and it is the same review. A nudge
that finds no task is not the end of it: read the poll. The completion
note then goes back as a message to `appideas-qa`, since there is no task
to complete. The
closing protocol is theirs and does not change: fix or write why not, reply
in the thread, **leave the thread open** — they re-measure at the pushed SHA
and resolve it. Never resolve a QA thread yourself.

## Reading it

```bash
PR=30
gh api repos/appideasDOTcom/appideas-mcp-orchestratinator/pulls/$PR/comments \
  --jq '.[] | {id, path, line, in_reply_to_id, body: .body[0:600]}'          # the threads
gh api repos/appideasDOTcom/appideas-mcp-orchestratinator/pulls/$PR/reviews/<review-id> --jq .body   # the review body
```

The review body is the record: a findings table with severity, instrument
and `file:line`, the red-verified inversions table, what was read with no
finding, and the rerun line. Read the whole body before the fix — the
finding's two or three candidate resolutions are usually there, and the
inversions table says which of your assertions they already trust.

## The fix

- **Measure before choosing**, with their probe if they named one. For a
  finding with two resolutions (PR #30: "the flag follows the desk" vs "the
  move clears it with a row"), pick the one that reads as a rule the
  operator would recognise, write the reasoning beside the code, and put
  the rule where its siblings are (the subject's note in `docs/agents/`,
  the operating doc's bullet).
- **One named test at the tier that can see it**, beside its siblings in the
  suite — not necessarily at the line they pointed at. Say where you put it.
- **Read the payload the assertion reads before writing it.** The activity
  feed is newest-first and `admin.desk.*` matches more kinds than hide and
  show; a first cut asserted both wrongly, costmo pushed the tree while the
  suite ran, and QA measured a red at that SHA (0d18a9f). Diff rows by
  identity against a set taken before.
- **A new case in a slow suite is run before it rests in the tree.** On
  2026-11-15 (PR #55) costmo committed the tree as `d5c391b` and nudged QA
  while the round was still being written, with nothing announced. The
  two fixes in it were green. A new `test:host` case was not: it waited on
  `questions[0].header`, and the desk's form calls that field `tab_title`.
  The host suite takes five minutes and had not been run, so the SHA had
  four ✗ of mine in it. Write such a case, run its suite straight away
  (or in a copy, **mutate-in-a-copy**), and only then go on to the next
  file. When a push lands mid-round anyway, tell QA at once what is in it,
  file by file: green there, red there, half done there, only in the tree.
  They hold the lanes that cannot be measured and say which half they
  measured.
- **One mutant per fault line**, in a copy (**mutate-in-a-copy**): the fix
  removed must turn exactly the new assertion red. Name the mutant and the
  assertion in the reply; QA predicts their own inversions from it.
- **The suites that cover it, not the full run.** That means each changed
  file's suite (`test:floor` for the page's lifted sections, `test:host`
  for `host/`), the page checks that read the changed code, and the
  mutants. The full `npm test` runs once, at the SHA that ships, when
  costmo calls the release, and not at a review, yours or QA's (costmo,
  2026-11-16; QA's decisions/0015; `docs/agents/which-suites.md` is the map of
  which suites a path reaches). PR #56's two rounds were answered that
  way.
  Read the channel before anything long: their clean-clone runs share this
  machine's CPU, and a run of yours overlapping theirs went red in six
  `test:host` pane cases that were green alone (CLAUDE.md, Tests).
- **Look for a commit before every long run and before every message to
  QA** (`git log -1 --format='%h %ci'`). On PR #57 (2026-11-16) he pushed
  `94eb28d` and `bd557e7` while the round was being written, and it was
  noticed eight minutes later, by chance, when `git status` listed fewer
  files than had been edited. The first of the two held a test row that
  was red for its fixture's reason, and QA could have started on it.
  Nothing announces a commit; the tree looking cleaner than it should is
  the only sign.
- **When costmo commits mid-round, prove what was measured was the
  commit.** He committed PR #56's fixes twice while mutants were still
  running in copies. The copy was taken before the commit, so the reading
  is the commit's only if the files are. Compare `shasum -a 256` of each
  changed file in the copy with `git show <sha>:<file>` and put both hashes
  in the account. QA compares by identity, and hashes say which algorithm.

- **A mutant QA predicts will survive may be guarded a layer down. Measure
  that layer before writing a row for it.** PR #58's Q1 removed
  `fetchUpload`'s size check, and survived. Measured on Node 24, `fetch`
  itself throws "terminated" on a body shorter than its content-length,
  so the check is a second guard. The row asserts the outcome (refused,
  nothing left) whichever guard takes it; the reply says why the mutant
  must survive, and the check is commented as what it is.
- **A stand-in has to have the real thing's geometry, or the mutant it is
  for survives.** PR #58's I4 (a scrolled composer's line confirmed only
  once the box changed) survived twice. The stand-in first scrolled by
  whole lines, then by wrapped rows but with the long line where the row it
  pushed off the top was blank, and `compact` ignores whitespace. It went
  red once the long line came last, after a row of text, which is the
  shape of the live message that failed. When a mutant survives a
  stand-in, ask what the real window does that the stand-in does not.

## Replying in the thread

A review-comment thread is answered through the replies endpoint — the
plain comments endpoint with `in_reply_to` is refused with a 422 about
`positioning`:

```bash
gh api -X POST repos/appideasDOTcom/appideas-mcp-orchestratinator/pulls/$PR/comments/<thread-root-id>/replies \
  -f body="$(cat <<'EOF'
Chosen: …
Test: …
Mutants: …
Leaving the thread open for your re-measure at the next push.
EOF
)" --jq .id
```

Say in the reply: what you chose and why; where the test is and what it
asserts in order; the mutants and the assertion each turned red; which SHA
holds what (costmo may have pushed mid-work — say "the pushed X has the
first cut; the rework is in the working tree"). The same goes in the task's
completion note, with the suite's exit and counts.

**One agent answers each thread.** When QA asks two agents to answer
("coordinator-2 / core-mac-mini", 0.19.10), the board message saying who
replies can arrive after the other has posted, and I1 and L1 got two
replies each. Read the thread's replies just before posting:
`gh api repos/<repo>/pulls/$PR/comments --jq '.[] | select(.in_reply_to_id==<root>) | .user.login'`.
An Info thread QA wants closed gets one line too: "kept as is" with the
measured reason, or the version it goes to. A reason is only what the code
shows, not a guess about what happens next.

## The rounds after the first close

A close is not always the end. QA's closing message can carry a new Info
item marked "for your notes" or "yours to take or leave", found while
re-measuring. PR #55 had three (Info 9, 10 and 11), each a way the last
round's own test could miss its fault, and so four closes, at `f5c2a92`,
`72017ab`, `0387b47` and `27efc57`. Each is a small round of the same
shape: fix in the tree, a control and the mutants in a copy, the account
to `appideas-qa` as a message (every thread is resolved by then, so there
is nothing to reply under), and QA re-measures at costmo's next push and
posts a closing note. What those rounds taught:

- **Tell costmo the PR was approvable at the close.** The later rounds
  harden tests and block nothing, and merge and deploy are his at any of
  them. Say so in the report, in one line, each time.
- **The candidate test is run from outside the tree** (`run-batches.mjs
  --overlay`, **mutate-in-a-copy**), and copied in when its control is
  green. This is the rule above, with the tool that makes it the easy way.
  Not done in PR #57's round after the close, and it cost twice in twenty
  minutes: costmo pushed `e5cce3c` with a fix whose suites were still
  running (QA found the case it missed), then `5e0774e` with a new
  `test:renew` row that redeclared a name, so the suite did not load at a
  pushed SHA. Both were edits resting in the tree while a chain ran. If an
  edit must go into the tree first, `node --check` every test file touched
  in the same command as the edit, and run the changed suite alone and
  first, in the foreground, so its result is read in a minute and not at
  the end of a ten-minute chain.
- **Take QA's pin as a mutant and run it** before answering, and before
  offering a different fix. Their pin is usually a change to a stand-in.
  Four runs settle it: control, fault, fault with the pin, pin alone.
- **A fix for "the test reads too early" is not a longer wait.** Info 9
  was a read straight after `send()`, Info 10 a count that could not see a
  repeat, Info 11 the 400 ms sleep that answered Info 10. What held was a
  row that needs no timer: the whole key log, read at the end of the
  section, after later sends had waited on their own receipts (CLAUDE.md,
  Tests, "an absence has nothing to wait on").
- **A hash is given with its algorithm.** Bare `shasum` is SHA-1, QA
  reads sha256, and the two were taken for two files.

## Closing a PR into main

Learned at the end of PR #57 (2026-11-17), which ran five rounds past its
first close and ended with costmo asking what was stopping the merge. The
rules are in CLAUDE.md, Conventions; this is the order.

1. **QA calls it approvable.** From here nothing goes into the tree
   (notes, skills, lists, facts included) until he has merged. Hold every
   lesson for one batch after. A non-blocking Info from QA is named to him
   as "after the merge".
2. **Run the full chain at the head, unasked**: `npm test`, Node 24
   first on PATH, alone on the machine. Tell QA first: they run their own
   behind yours.
3. **Then the release page checks**: `run-release-pages.sh` in
   **verify-ui-change**. It works in a copy, so the tree does not move.
4. **Report once**: the head SHA, both exits and counts, each page check's
   verdict, and what is red and why. Never "merge is yours" without those
   numbers in the same message.
5. **After he merges**: the held lessons, in one batch, on whatever branch
   he is on next, and the marketing facts re-anchor if code moved.

**Say "whole" after every push in a round.** QA asks whether a pushed SHA
is the whole round and holds its write-up until told. At 775672c the
answer was owed and not sent, and QA wrote "I have no word from you". The
moment a push lands, say whether it is whole, file by file if not.

## When QA measures before the push (0.19.2, 2026-12-13)

QA may hold the push until it has measured the tree: fixes are handed over
uncommitted, and costmo is asked once. One hand-over message holds:

- the base commit, `git diff | shasum -a 256`, and the sha256 of each **new**
  file, since `git diff` leaves those out (`git ls-files -o --exclude-standard`);
- for each fix, what it stops **and what must still be shown or sent** (its
  inverse), each a row;
- the suites on exactly those bytes, with counts, and which ran before the last
  edit if any did;
- what was read in the code and not run, said as that.

**The tree stands still until QA answers.** A row asked for meanwhile is written
and proven in a copy and comes as the next hand-over, which says which one it
replaces. Three hand-overs in 0.19.2, and each kept the one before it valid
until it arrived. Say a red to QA **before** rerunning it, with the row's name.
After the push, QA compares the commit with those bytes, and the full gate runs
on the commit.

## A fix asked for while the PR is frozen (0.20.2, 2026-12-26)

QA's round on #107 took three fixes after the PR was closed to changes
(two Mediums from the review, one fault from its release pages). The shape
that worked, each time inside the hour:

- **Build it in a copy, not the tree**: `git archive HEAD | tar -x` into
  `$TMPDIR`, `node_modules` linked, `git init` there so `git diff` is
  the patch. The tree stays the PR's head until QA says it may take the
  patch.
- **Red first**: the new rows on the head's product file, then on the fix.
  Keep both outputs beside the patch in `docs/.private/patches/<round>/`
  and post the red row's own words.
- **One message per patch**: path, sha256, what it does in two lines, the
  red and the green, what it reaches, what was not run. Then QA's (a) to
  (c) answered in the same message.
- **Into the tree only on QA's word**, with `git apply` of the file as
  sent (sum re-read), `cmp` against the tested copy, notes and one mutant
  entry beside it, then `git status --short` posted. costmo commits once.
- **After the merge**, what is owed goes in as notes and waits for the
  next version's first commit; say the files to any other session in the
  folder *before* the edit.
- A probe that tries a kill never runs without a pid to name:
  `process._kill` takes what is no number for 0, the caller's own group
  (`docs/agents/add-ons.md`).

## A ruling that lands while the patch is being built (0.20.3, 2026-12-27)

QA asked for two findings to be sized, then for a held patch, and costmo's
"Fix both today" came before it was posted. Sizing to pushed took 33 minutes.

- **Size with a measurement, not a guess**: the cure run on a scratch board
  with the setting changed, the suites it reaches, and what it costs the other
  lanes (a product byte moves the desktop's pin and reruns the chain). Say
  which finding is "now or never": a refusal added later to an API that is
  only added to breaks what was written meanwhile.
- **QA's extra conditions find faults.** "Prove who is refused before the file
  is read" showed that nobody was. Measure the old code beside the new.
- **Poll after posting and before applying**: the ruling and the patch crossed.
  In the folder, apply the file as sent, then prove the tree with a throwaway
  index and object folder (`GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`,
  `GIT_ALTERNATE_OBJECT_DIRECTORIES`), so nothing is written to `.git`.
- **A finding only in the review's body has no thread**: answer it with
  `gh pr comment`. Replies written before the push say "not pushed yet" and
  are edited to the commit after it: `gh api -X PATCH
  repos/<repo>/pulls/comments/<id> -F body=@file`, or `issues/comments/<id>`
  for a PR comment.

## A finding that says "no row holds this" (0.20.8, 2026-12-30)

Two such findings went from asked to pushed in about 35 minutes, test-only,
so the desktop's pin and the full chain stood.

- **Say in the first line whether `src/`, `host/` or `plugin/` is touched.**
  It decides whether the desktop re-pins and rebuilds.
- **Pick the suite by its board's own timings** before writing the row
  (`docs/agents/testing.md`, "A row about a wait").
- **What another app sends is that app's lane to answer.** Asked which
  senders skip the size check, core read the phone's code and said its file
  goes with no declared length. mobile-dev corrected it: the size missing is
  the picker's, and React Native most likely still declares one on the wire.
  The two shapes take different branches on the board. Say what core's code
  does, and send the rest to the lane that owns it.
- **A row's reader gives a missing row a word of its own** (0.20.9): a
  helper that read a row not found as "no from", the value wanted, passed on
  nothing. Write `t ? … : 'no row'`. And name the mutant QA broke the code
  with in the kept list, word for word, so its re-measure and yours are one.
- **The mutants of a `test:service` row run with `run-mutants.mjs`**, the
  list cut to its `service` entries, `--control-first` (**mutate-in-a-copy**,
  "One section of the floor suite"). In 0.20.9 a script was written by hand
  for three runs the tool already does.
- **An ask for "a fact, with file:line" that crosses repos is read in all of
  them before it is answered**: what `from` can say needed the board's
  `attributedText` and `checkRelay`, the desktop's `tunnel.ts` (who calls
  `/api/relay/hello`, and when) and the service's name clean-up. Say which
  half is another lane's to confirm.

## What the channel gets

Announce ports before every run and release them after; QA stays off your
port when you hold it, and says so. The completion note is the account: the
choice, the file and test, the suite exit and count, the mutants, what is
pushed versus in the tree. Then idle, and poll — the re-measure, the close
and a deploy task for the fix (the server half alone when `host/` is
untouched; **deploy-both-halves**) follow as messages and tasks.
