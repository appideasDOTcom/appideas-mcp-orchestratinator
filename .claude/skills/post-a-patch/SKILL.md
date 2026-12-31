---
name: post-a-patch
description: Hand an uncommitted fix to QA, desktop-dev or pc-developer during a release round, the way the 0.15.0 round did it — a cumulative diff on the base commit with sha256s, posted on the board as this desk, readings in a second message, and the row that is red without the fix named. Use whenever QA asks for "a patch with sha256s", when another agent cannot reach your scratchpad, and when desktop-dev needs a tree to pack into a scratch app.
---

# Posting a patch during a round

costmo commits; nobody else does (CLAUDE.md, "Git is Chris's"). So in a
release round every fix travels as an uncommitted diff, and three readers
need the same bytes: QA re-measures it, desktop-dev packs the tree into a
scratch app (`npm pack` of this folder), and pc-developer applies it on the
Windows PC, which cannot read this machine's scratchpad. The 0.15.0 round
went A to L this way, and these are the habits that kept the readers on one
tree.

## The patch

- **Cumulative on the last commit costmo made**, never on the previous
  patch: `git diff <base> > $SP/patch-<release>-<letter>.diff`. When he
  commits mid-round (he did, twice), the next patch is on the new commit, and
  the message says the base.
- **For a helper whose clone lacks his newest commits** (the Mac mini and
  the PC don't fetch; 0.19.9): the message lists the layers in order, each
  with its sha256 (the base tag or commit, then each patch), so the tree can
  be rebuilt in a scratch dir: `git archive <base>`, `git init`, commit,
  `git apply` each layer, then `git tag v<last> HEAD` if `version-mixes.sh`
  runs there.
- **Name the commit in every diff, never `HEAD`.** costmo commits when he
  chooses: a patch cut with `git diff HEAD` came out nearly empty because HEAD
  had taken the work a minute before (0.20.7).
- **Fingerprints**: `shasum -a 256` of the diff file, and of every changed
  file (`git status --porcelain | awk '{print $2}' | while read f; do shasum
  -a 256 "$f"; done`). Name `-a 256`; plain shasum is SHA-1 (CLAUDE.md,
  Tests).
- **What changed since the previous patch**, by file, so a reader can tell a
  test-only step from a product change. A test-only patch says so: the
  scratch app's pack stays valid.
- **Only the fix asked for.** When QA freezes scope, a second change waits for
  the follow-up list, however small. An idea that a mutant shows does not
  hold (its row survives) is backed out before the patch goes, not shipped
  "as well".

## Posting it

The body is the diff itself, so it is posted from the file, not retyped:

```
. scripts/node-floor.sh
node .claude/skills/post-a-patch/post-patch.mjs appideas-qa "$SP/patch-015-k.diff" \
  "coordinator → appideas-qa: PATCH K (cumulative on b1a774a). sha256 …"
```

Read its whole output, never through `tail`: the script prints the board's
reply followed by blank lines, so `| tail -2` showed nothing, the post
looked failed, and the patch went out twice to each reader (0.15.1-A).
`| command grep -o '\\"id\\": [0-9]*'` prints the message id. The board's
reply is JSON inside a JSON string, so its quotes arrive escaped, and the
plain pattern `'"id": [0-9]*'` matches nothing. Its grep then exits 1 and
the post looks failed. It had gone, so a second try sent the patch twice
(0.16.2, patch A).

Then a second, short message through the MCP tool with the readings: the
cause in a few lines, the rows and which are red without the fix, the suites
and page checks run with their counts and the load, the mutants, and what is
NOT done. pc-developer gets the same diff posted to it directly; it has asked
for that, because the scratchpad path in a message is no use on Windows.

## Taking a patch in, and proving it is the same tree

What QA asked of every reader in 0.19.11: clone, detach at the base sha,
`git apply --index <patch>` (never commit), then `git write-tree` must equal
the tree QA names. Report the patch's sha256, the tree, the exit code, rows
passed and red, the time, the load and the Node version. In costmo's own
folder the index is not touched: the same tree is read with a throwaway
index (`docs/agents/rounds/0.19.11.md`, "What the QA round taught").

One whole patch replaces the last (v1 to v4), sent with `send_file` with
its sha256 and `git apply --numstat`, and kept in `docs/.private/patches/`.

`walk-tree.sh <base commit> <out file>` here makes that patch for another repo's
build (what the desktop app packs, untracked files too), applies it to the base
in scratch, compares every file, and prints its sha256 and size.

## The proof that goes with it

- A row that is red at the base and green with the fix, for each fix, and
  its mutant in `mutants-<release>.suite.json` (or the page list). A mutant
  that survives means the row does not hold the fix; say so, never post it
  as proven.
- The suites the diff reaches (CLAUDE.md, Conventions table), and for
  anything a person sees, the page check, with a screenshot read by eye.
- For anything a new operator meets, desktop-dev's walk of the real app at
  that tree before it reaches costmo (CLAUDE.md, Tests, "Green suites did not
  prove a new operator's first session").

## A fix found after the PR is approvable: built outside the tree

Once a PR into main is approvable, nothing goes into the tree until costmo
has merged (CLAUDE.md, Conventions). A fault found then, such as 0.16.3's
row 8 (desktop-dev's two-app walk: the room window's own 2 s touch landed
after its hold and undid it), is still built and proven, just not in the
tree. That round it was ready 20 minutes after the report, and QA filed it
as the next round's first item with nothing to redo. The steps:

```
D=.claude/skills/mutate-in-a-copy
C=$($D/copy-repo.sh /tmp/<round>/fix)        # the tree's bytes, no .git
# edit in $C, then run the suites there, on ports of their own
(cd $C && FLOOR_TEST_PORT=8931 npm run test:floor)
# page checks take any folder
PORT=8977 CDP=9347 .claude/skills/verify-ui-change/run-check-meeting-held.sh $C
# the patch, in git's shape, against the base commit
for f in <changed files>; do diff -u --label a/$f --label b/$f $f $C/$f; done > /tmp/<round>/fix.patch
git apply --check /tmp/<round>/fix.patch    # proves it applies to the base
```

**`copy-patch.sh $C <base> <out>` does the last two steps** (0.20.3): new and
deleted files too, applied to a clean clone, with the file list, the patch's
sha256, the product's sum and the tree id that QA compares. Read the file list
before posting. The same patch made by `git add -A` over a copy held seven of
Claude Code's worktrees.

A reader on Windows who has to commit it applies it with `git apply --cached`:
onto a checkout with `core.autocrlf` a plain `git apply` leaves mixed line
endings, and in a repository that is `* -text` they would be committed.

`diff -u` without `--label` writes the scratch path into the header, and
`git apply` refuses it. Post it as any patch: base, sha256 of the patch and
of each file, readings, mutants. Say in the message that the tree is
untouched, and that whether it goes into this PR or the next round is QA's
and costmo's call. Then write the patch's place into the round's memory
file: `/tmp` goes at a reboot, and the board message is what rebuilds it.

## A patch for a scratch app in a phone round (2026-12-01, TEAMS-A to E)

Five patches went to desktop-dev's scratch app (sim1) in one day while
costmo committed between them. What kept it straight:

- **`git diff <base>` leaves out files git has never seen.** A new file
  (a skill's helper, a mutant list) is added with
  `git diff --no-index /dev/null <file> >> "$P"`, never `git add -N`, which
  touches his index.
- **The base moves when he commits.** Each patch says its base in the
  first line and is cumulative on it; when his commit turns out to be the
  last patch exactly (desktop-dev checks the file hash), the next base is
  that commit. Read `git log --oneline -1` and `git status --short` before
  each one.
- **Name the product files and their sha256 after applying**, apart from
  tests, contracts and notes: desktop-dev packs the tree and reads those
  hashes back from the running app.
- **A restart of a visible scratch app is costmo's yes**, asked by the
  round's voice (mobile-dev in the phone rounds), not by core. Say in the
  patch's message whether it needs one now or can wait for the next.
- **"It is restarted" is read, not assumed**: the scratch app's Electron
  line in `ps -Ao lstart,command` carries its start time, and
  `/health`'s `capabilities` says which patch it has. A go that crossed a
  "say go" sat three minutes that day until the board was read.

## When HEAD moves under an open tree (0.17.5 QA round, 2026-12-03)

In a "fix all now" round QA keeps the developer's tree open and measures it
by its diff, while costmo commits it whenever he sees it. That round, HEAD
moved twice under the tree (fb76fee → f33b33e → 1a09a11 → c6e09e3), each
commit taking part of what had been posted. QA's identity check still closed
each step because every post named the chain explicitly:

- **Read `git rev-parse --short HEAD` and `git status --short` before every
  post.** Never reuse the HEAD from the last post.
- **Post the delta over the HEAD as it is now**: `git diff | shasum -a 256`,
  the file list, and one line saying what the commit took, in the shape
  "1a09a11 = f33b33e + db4b3438 (my last delta); the new delta over
  1a09a11 is 4 files, 53d4b03a…". QA confirms the first half by tree
  identity and the second by the hash.
- **Readings name the code they ran on**, not the commit. A reading taken
  on the tree just before costmo committed it is a reading of that commit,
  if `git diff --stat <commit>` touches no code. Say so, and QA does not
  rerun it.
- **Which items are in which commit is asked for, so answer it in one
  line**: "A–H all in f33b33e, src included; nothing more is coming." This
  is what desktop-dev's pin waits on.
- **When the tree goes clean, the commit took all of it** (0.17.11: 30d557d
  landed while the last suites ran). The diff to post is then the commit
  over the last one QA has: `git diff <prev> <head> | shasum -a 256`, the
  file list (`--stat`), the tree (`git rev-parse <head>^{tree}`), and
  whether `#<pr>`'s head on GitHub is that SHA (`gh pr view <n> --json
  headRefOid`). A clean `git status` is what says the measured tree and
  the commit are the same bytes, so check it after the last suite, not
  before.
- **What is not to go in the tree is held, never stashed**: a contract
  publish, or a CLAUDE.md lesson, waits for the merge. The tree QA
  measures holds only the round's fixes.

## A helper's patch, applied on costmo's Mac (0.19.10 review, 2026-12-21)

When the fix is made on another machine (core-mac-mini made task 616 v1
to v3), costmo can only push what is in this folder, so the coordinator on
his Mac applies it, and only on QA's go. While waiting, apply it in a
throwaway clone (`git clone -q --shared . /tmp/x`, check out the base,
`git apply`, `git add -A`, `git write-tree`) and compare the tree with QA's
rig. 0.19.10 read 37824bcf both ways before the go. At the go: the tree is
clean and on the base, the file's sha256, `git apply --check`, apply, then
post `git diff | shasum -a 256` (it equals the patch file's own when the
patch is the whole change), the write-tree from a copied index, and each
file's sha256. QA compares, asks costmo to push, and the pushed commit's
tree closes it.

## Three patches in one review (0.19.5 QA round, 2026-12-17)

QA asked for rows, the rows found faults, and three patches went out in
three hours, each on the head costmo had just pushed. What made each close
in minutes:

- **One patch on the pushed head, whole**: `git diff > /tmp/<name>.patch`,
  its sha256, the sha256 of each file after it, and the tree it makes. The
  tree without touching the index:
  `GIT_INDEX_FILE=/tmp/x.idx; cp .git/index $GIT_INDEX_FILE; git add -u; git write-tree`
  (export it for the two git commands only, then unset and delete it). QA
  stages the patch, reads the same tree, and after costmo's push
  `git rev-parse 'origin/develop^{tree}'` closes it. A later patch replaces
  the earlier one: say "on a clean <head>; do not apply both".
- **To a Windows agent it goes by `mcp__orchestratinator__send_file`**, and
  the file must be inside this folder: copy it to `docs/.private/patches/`
  (gitignored) and send that path. `/tmp` is refused, and the PC cannot
  read the Mac's `/tmp` anyway. Name in the note the sections to run and
  the rows to read by name. The same holds for every agent since 0.19.8
  (G5: `send_file` sends only the sender's own folder and what it was
  sent), the Mac mini's too: `$TMPDIR` is refused. Read the name and size
  in the reply, since a wrong path sends the wrong file (core-mac-mini once
  sent `package.json` for a diff). A seat in another repo whose binding is
  that repo's parent's `.mcp.json` (the phone's) has no folder of core's to
  send from: it posts a `$TMPDIR` path with the sha256, which only an
  agent on the same Mac can read.
- **Write the rows while the ruling is awaited, run nothing heavy until the
  slot is yours.** QA held the test:host slot all day; each time it said
  "yours NOW" the rows were already written.
- **The suite first, its mutants after it, never beside it.** test:host
  beside two test:floor mutant copies read three reds of my own making.
  The mutants are in `mutate-in-a-copy/mutants-0-19-5-qa.suite.json`.
- **costmo may push before the last suite ends.** Read GitHub, say the
  pushed tree is the tested one, and post the run when it ends; do not
  rerun unless QA asks. QA's chain at the pushed head is the release's.
- **The review threads are answered when the patch is handed over**, with
  the patch's sha256 in the thread, and left unresolved: QA resolves them
  on its re-measure (`gh api …/pulls/<n>/comments/<id>/replies -f body=…`).

## One item's patch out of a tree that holds several (0.20.7)

QA takes items one at a time, and two of them touch the same file. The tree is
left as it is:

```
W=$(mktemp -d); git archive <base> | tar -x -C "$W"; cd "$W" && git init -q && git add -A && git -c user.name=x -c user.email=x@x commit -qm base
cp <tree>/<file> <file>                                # each file this item changes, as the tree has it
git apply -R --include='<shared file>' <other item's patch>    # take the other item's lines back out
git diff > <this item>.patch
```

Then prove it both ways: it applies to the base alone, and with the others, in
either order, it gives the tree's own bytes (`git write-tree`). Run the item's
rows in "$W" too: a row that leans on the other item is red there.

## Reading someone else's patch without running it (core-pi, 0.19.9 and 0.19.10)

A reader with no Node (the Pi) checks the sha256, runs `git apply --check` on
the base, and reads the hunks. A patch sent by `send_file` lands in the
reader's app uploads (on the Pi
`~/.config/Orchestratinator/guest-hosts/uploads/<id>/`). The findings came from
code just **outside** the hunk, not the hunk itself:
- what a changed function's callers do with its result (`claimName`'s
  dropped aliases);
- what a read creates as a side effect (`ensurePersona` making a seat row);
- the guest fence in `src/relay.js` for any new route or field;
- the two version mixes: an old host under the new board, and the reverse.
The report lists each finding with file:line and the smallest fix. Eight of
0.19.10's findings were fixed as add-ons before the walk tree.
