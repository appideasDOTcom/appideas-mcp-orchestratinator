---
name: mutate-in-a-copy
description: Prove a test fails without the behaviour it names — break the code in a copy of the repo outside the working tree, run the suite there, and read which assertion went red. Use whenever a task asks for "a named test that fails without it", before claiming a test covers something, and any time you are about to edit a file "just to see the test fail". Also runs one section of test/floor.mjs with its mutants in minutes (section-mutants.mjs), and the last release's suites against this tree both ways (version-mixes.sh).
---

# Breaking the code to check the tests — in a copy

A test that has never been seen to fail has not been shown to test anything.
The check is to break the behaviour and watch the named assertion go red.

**Never do it in the working tree.** The working tree is the operator's
commit surface at every moment: he commits when he chooses, and cannot see
that a file is deliberately broken for the next ninety seconds. On
2026-10-01 a mutation run edited `host/index.js` in place with a restore
step after each suite; he committed mid-run, and `8788a6d` went to
`origin/develop` with `this.emit(listing);` missing from `Host.pick()` — the
native folder picker broken, three host-suite assertions red at that SHA,
and QA about to measure it. A restore step is not protection. The window is
minutes long, and a killed or timed-out job leaves the mutant behind for
good.

## The loop

```bash
D="$PWD/.claude/skills/mutate-in-a-copy"
cd "$($D/copy-repo.sh)"                 # a copy under $TMPDIR; node_modules is a symlink
$D/run-mutant.sh "names dropped from the response" floor src/floor.js \
    'hosts, names });' 'hosts });'
# MUTANT [names dropped from the response] (floor): 5 failing —   ✗ the folders response carries the saved name…
```

**The copy's `node_modules` is a symlink to the repo's, so a repo folder
with none (a fresh clone) gives a dangling link**: every mutant and the
control then read red with "server never became healthy". Run `npm ci` in
the repo folder, not in the copy (run-mutants.mjs makes a new copy each
run) (core-mac-mini, 0.19.9).

**An entry noted "(run under SHELL=/bin/bash)" is not run that way by
`run-mutants.mjs`**, which ignores the note: under the default zsh it
survives for the wrong reason. Batch such an entry alone, with
`SHELL=/bin/bash` set on the runner and its own `--control` (0.19.9 host
list, Q2). Timing for a split: test:host's control and each host mutant
take about 460 s on the mini at load 2–3, so control plus six is about 55
minutes.

`copy-repo.sh` refuses a destination inside the repo. `mutate.py` refuses a
file inside any git checkout — the copy has no `.git`, the repo does — and
refuses unless the old text occurs **exactly once**: a mutation that
silently does not apply is a mutant that "survives" against unchanged code.
`run-mutant.sh` puts the file back whatever happened.

Refresh the copy (`copy-repo.sh` again) whenever the tree has changed; a
stale copy tests yesterday's code and tests.

For more than two or three mutants, or for any whose old or new text holds
backticks, `${}` or both kinds of quote, write them as a JSON list and hand
it to `run-mutants.mjs`, which makes the copy once and runs each through
`run-mutant.sh` with no shell in between:

```bash
node .claude/skills/mutate-in-a-copy/run-mutants.mjs /tmp/mutants.json > /tmp/mutants.log
# [["a pill is not the restore control", "floor", "src/ui/app.js", "data-act=\"unarchive\" data-channel", "data-act=\"restore\" data-channel"], …]
```

**Give a background batch its whole time.** A background command's
`timeout` is its whole life, and the default 600000 ms kills a batch with
its control unrun. Each test:host mutant takes 8 to 10 min, and so does
its control (0.19.10: 623 s, 471 s, then the control 465 s). Two host
mutants with `--control` need about 30 min, so start them with
`run_in_background` and `timeout: 3600000`. This was in 0.19.9's record,
was missed, and was paid for again in 0.19.10.

**Red at the old SHA, and batches, are [`run-batches.mjs`](run-batches.mjs).**
A task that asks for "a named test, red at <sha>" wants the new tests run
against the old code. `--base <sha> --base-paths host/ --base-suite host`
puts those paths back to that SHA in a fresh copy, removing files that did
not exist then, and runs today's tests. It is the only honest form of the
claim. Then each batch is a list of mutants applied together for one suite
run, with an empty list as the control. From task 255 (issue #5): fourteen
host mutants went as one base run and five batches, about eight minutes in
all. The base read 11 of 14 new assertions red and the 3 guarding unchanged
behaviour green. Every batch's reds were the ones predicted for its mutants.
In the report, say which assertions are expected to stay green at the base
and why.

**A test being written goes into the copy, not the tree: `--overlay`**
(2026-11-15). The tree is committed whenever costmo chooses, and a copy is
made from the tree, so the easy way to run a new test in a copy is to
write it in the tree first. In PR #55's third round a new window-suite
row stood in the tree, unrun, for the minutes its control took, and was
taken back out by hand. Write the candidate outside the repo and name it:

```bash
cp test/window.mjs "$SP/window.candidate.mjs"      # edit this one
node .claude/skills/mutate-in-a-copy/run-batches.mjs "$SP/batches.json" \
     --overlay test/window.mjs="$SP/window.candidate.mjs"
# overlay: test/window.mjs ← …/window.candidate.mjs (sha256 <the candidate's>)
# control (window, 160s): 0 failing, 406 ✓
# twice (window, 158s): 1 failing, 405 ✓
cp "$SP/window.candidate.mjs" test/window.mjs && shasum -a 256 test/window.mjs   # the overlay's hash
```

The control now proves the candidate, and each batch's mutants can name
text that exists only in it. A candidate kept inside the repo is refused,
and so is a path that would leave the copy. Run once on the markdown
suite with a row added: the control read 38 ✓ against the tree's 37, a
mutant of that row's own words read it red, and without `--overlay` the
same mutant said DID NOT APPLY, because the row is not in the tree.

**A reviewer's pin is a mutant of the stand-in, and it goes in a batch
with the fault** (PR #55 Info 11). QA showed a test's blind spot by making
the window suite's stand-in log one key 600 ms late. That pin is a change
to `test/window.mjs` like any other, so the claim "the new row sees the
fault even then" is four runs of one file: a control, the fault alone,
the fault with the pin, and the pin alone, which must be green, since a
pin that is red by itself proves nothing about the row. The stand-in is
written inside a template literal, so its text in the file already has
doubled backslashes (`'\\t'`), and JSON doubles them again (`"\\\\t"`).
`mutate.py` wants the old text exactly once and says how many times it
found it, which is how a wrong count of backslashes shows. Run a
counter-proposal against the reviewer's pin before sending it: "read the
keys by order" was offered to QA untested in that round, and their pin
passed it too.

**`run-mutants.mjs` reads `test:renew`'s lines too** (2026-11-16). That
suite prints `FAIL <name>` and `ok   <name>` where the others print ✗ and
✓. `run-mutant.sh` has counted both since PR #54; the JSON runner counted
✗ alone, and its first renew mutant read `0 failing — SURVIVED (0 ✓)`
about a run with two reds. **0 ✓ beside 0 failing is a suite the runner
cannot read, never a survivor**: run the mutant by hand in the copy before
believing either number. The lists for one agent with several sessions are
kept here and beside the page check: `mutants-sessions.suite.json` (54,
across `floor`, `seats`, `plugin` and `renew`) and
`../verify-ui-change/mutants-sessions.page.json`. `mutants-pr57.suite.json`
(20: 13 `floor`, 3 `seats`, then one `host`, two `window` and one `renew`
for the killed-window wait, Info 10 and its second round) is the round
that answered QA's review of PR #57: the silent room, a second session's mail, a bind onto a working
seat's name, the two tools that ask which session a name means, and what
a host said about seats across a board restart.

**`stale-mutants.mjs <the round's base commit>` at a round's end** reads every
kept list at once, names the entries this round's edits broke, and exits 1 for
them (0.19.3: four, found only because somebody asked). The older ones are on a Jira card. Point them at the line as it stands and run them.
An entry written in this round and broken later in it is not named, since it is
not at the base commit: only the total goes up by one (0.19.12, 20 to 21).
When a line one mutant removed has become two, the new entry removes both,
or it tests less than it did (0.19.9, the rename list's "host's events").
A list is written as JSON by a script, never by hand, then validated.
**It says a mutant's text is still there, not that its row still goes red.**
When the behaviour moves to another line and the old line stays, the mutant
applies, breaks nothing, and reads as kept. The phone's lists held three of
those for five days (0.20.9, `rounds/0.20.9.md`); only running a list shows
one, as "applied, row green".

**Run `validate-mutants.mjs` on every kept list after a round, not only
the one you wrote.** QA found one kept row that no longer applied (PR #57
Info 6: `cardRefusal` had taken the text it replaced). Validating all of
them that day found two more: a sessions row the round's own fix had
reworded, and a meeting-box page row that had not applied since 0.12.9. A
row that does not apply is not red, it is unread, and the count in the
notes goes on including it.

Validated again on 2026-11-20, after four rounds that had not: thirteen
entries in seven lists no longer applied (the sign-in round added a field
beside five of them, the room notices moved `stillWatched` into
`roomStillWatched` and `roomHolds`, develop's poll kept its own cursor
line). Each was pointed at the line as it stands now, keeping its name and
its fault, and all the lists validate. They were run on 2027-01-02 (OR-143),
the thirteen still in their lists: twelve red, each beside a green control,
and one survived. That one, "the hook does not read a window's own binding"
(`mutants-sessions`), had been caught once and then lost its row without
anybody seeing: the row waited up to 6 s for the right answer, and the host
writes the same answer within a second or so. **A row that waits for a value
something else also writes is green for the other writer.** It reads once now.

**Lines of the seats work that no row reads, and why they are left**
(QA's inversions on PR #57, Info 7; each stayed green there). Two were
given rows in that round: a bind onto a name a seat carries (Q2) and the
folder's own desk falling back onto a conversation its seat is running
(Q3). The rest, by QA's ids, for whoever touches the line next:
- Q1, `sit()` refusing a name that is already a desk at another folder.
  The board never asks for one: a hosted desk under a name makes the name
  taken, and the new desk gets a number. It is the host's belt against a
  board that disagrees with it, and reaching it means a `seat` work item
  written by hand.
- Q9, `open()` refusing a seat whose binding file is missing. The host
  rewrites the file whenever it looks at its desks, so the fixture has to
  delete it and hold the rewrite off.
- Q10, a real binding outranking a seat of the same name in
  `host/identity.js`. `bind()` removes the seat's record before it binds,
  so the two only meet if that removal fails.
- Q11, a moved seat's note said on its own desk and not its folder's.
  That is `index.js`'s handler for a move to a fresh tmux server, which
  `test:renew` does not drive (CLAUDE.md says why: the host suite's host
  is on the default socket beside the live `orch`).
- Q12, History listing a shared folder once.
- P3, Take a desk reading that the name is taken on *another* floor
  (check-sessions' case is the agent's own floor).
- Q7 and Q8 are a second belt in every flow the suites have (QA's words).
None is a finding. A row for any of them needs a fixture of its own, and
was not written at a release check. Several suites at once is
several copies: `--dest` each, and `FLOOR_TEST_PORT` for more than one
floor lane (8911–8913 that day, three lanes, about four minutes for 34).

**Give a hash with its algorithm, and keep the file you measured.** Bare
`shasum` is SHA-1. A SHA-1 sent to QA as "the file I measured" was set
against their sha256 of the same file, and their closing note said the
runs might be of an earlier cut. The measured copy was still in the
scratchpad, so one command settled it. Say `shasum -a 256`, and `git show
<sha>:<path> | shasum -a 256` for the pushed file.

**A red you did not predict in an older section is load first** (task 255,
20:27Z): QA's clean-clone suite started on the same ports during the
tool's base run, and the base read 19 red. Those were the predicted 11,
plus 8 in sections nobody touched (the thought, the subagent's words, the
folder dialog). Read the channel for a QA announcement before believing
those, and rerun once the ports are quiet. Rerun at 20:53Z with nothing
else on them, it read the predicted 11 and 268 ✓.

**`run-mutants.mjs --logs <dir>` keeps every run's whole output**
(2026-11-16). The runner prints eight reds and kept nothing else. In the
round after PR #57's close a host mutant read "9 failing" beside eight
printed rows where QA and I had both predicted eight, and a renew mutant
read a second FAIL in an older section ("the agent that met the refusal
is told it can carry on"). Neither could be named or dismissed without
running again. Run again with the output kept, at load 15: the host
mutant read its eight and the renew mutant its one, control 58 ✓. So
both extras were seen once, in lanes run at load 13 to 56 beside other
lanes, and their text for the host one is not known. Pass `--logs` on
any lane whose reds will be quoted to somebody; the files are
`<n>-<suite>.log` and `control-<suite>.log`.

**`run-mutants.mjs --control` settles it in the same run** (2026-11-14).
It runs each suite in the list once more at the end with nothing mutated:
`CONTROL [nothing mutated] (floor, 10s): 0 failing, 1057 ✓`. That day a
host mutant read three reds: the one predicted, and "a turn written while
the send is still in flight reaches the floor anyway" with "the floor
gained a turn rather than replaying the transcript", in a section 500
lines from the change, at load 5.5 with nothing else on the ports. Run
again beside a control, the control was 320 ✓ and the mutant had its one
red. Report an unpredicted red with what the control read, not as "load".

Keep the JSON file outside the repo while it is scratch. A list that is
still owed a run, or that a check's write-up points at, is kept beside
that check instead (verify-ui-change's `mutants-meeting-box.*.json`,
2026-11-16: thirteen page mutants were stopped unrun to save a turn's
time, and their list was in a scratchpad). A mutant whose new text is the old
text plus a dead branch is a no-op and proves nothing — one was written
that way on 2026-11-02 and had to be discounted in the report; say so if
it happens rather than counting it as a survivor.

The suites take their own ports (8896–8898) and tmux session names by pid,
so the copy runs exactly like the repo — and collides with a run in the
repo or in QA's clone for the same reason. One at a time, and say so on the
channel first, as for any suite run.

## A kept list, and a batch stopped half-way

**Check a kept list before the batch, not during it.**
[`validate-mutants.mjs`](validate-mutants.mjs) reads a page or suite list
against a directory and names every entry whose old text is not there
exactly once (mutate.py's rule), in under a second:

```bash
node .claude/skills/mutate-in-a-copy/validate-mutants.mjs .claude/skills/verify-ui-change/mutants-meeting-box.page.json
# all 25 apply, each exactly once
# 2 of 3 do not apply:                                    (exit 1; run on a list with a stale and a doubled entry)
#   a stale entry: its old text is in src/ui/floor.js 0 times, not once
```

A list kept beside a check goes stale with every edit to the files it
names. In the 0.12.8 round three later edits each broke an entry or two
(a hover rule gained a selector, a move became a function), and each was
found by counting by hand before the list was saved again. Run this after
any such edit, and first thing at the hand-off.

**Stopping a batch takes five kills, and then a look.** A page batch is
`run-page-mutants.mjs`, the `run-page-mutant.sh` it started, the check's
runner (`run-check-*.sh`), the check itself, and under those a seed, a
server and a Chrome on the batch's ports. Killing the first leaves the
rest running the current mutant to its end. On 2026-11-16 a 17-mutant
batch was stopped after four when costmo asked for long runs to wait:

```bash
pgrep -f "run-page-mutants.mjs" | xargs kill; pgrep -f "run-page-mutant.sh" | xargs kill
pgrep -f "run-check-meeting-box.sh" | xargs kill; pgrep -f "check-meeting-box.mjs" | xargs kill
pgrep -f "seed-meeting.mjs http://localhost:8946" | xargs kill
for pid in $(pgrep -f "node src/server.js"); do ps eww -o command= -p $pid | grep -q "PORT=8946" && kill $pid; done
. .claude/skills/verify-ui-change/own-pids.sh   # the check's Chrome, by the pid drive.mjs wrote in the runner's folder
for f in "${TMPDIR:-/tmp}"/check-meeting-box.*/chrome.pids; do command grep -q ' 9286$' "$f" && end_chrome "$f"; done
curl -s -m 1 -o /dev/null localhost:8946/health; echo "rc=$? (7 is down)"
```

What it had finished is still evidence: its log has one block per mutant.
What it had not is written down as owed, with the list kept in the repo
(verify-ui-change, `mutants-meeting-box.*.json`), never left in a
scratchpad.

**`--control` reading `0 ✓` is a suite that did not load.** The same
round, new rows in `test/floor.mjs` declared a name twice. Every mutant
read "SURVIVED (0 ✓)" with "the run threw: SyntaxError", and so did the
control. A `grep -E "✗|PASS|FAIL"` over the suite's own output had printed
nothing at all a minute earlier and was read as quiet success. No verdict
line is a failure; look for the line, not for the absence of a ✗.

**A mutant that does not parse reads red on a fixture row, not its own.**
In 0.16.2's round, two mutants put `??` beside `||` with no parentheses,
which is a SyntaxError in JavaScript. The board never started, and each
read "1 failing: both boards came up", which looks like a kill. It was not
one. Read which row went red: a mutant is proven only by the row that
names its behaviour. Mixing `??` and `||` needs parentheses
(`(a ?? b) || c`).

**A row that throws hides its batch-mates.** In the /mcp and room-notice
round (2026-11-19) a batch held two mutants, one of which took `/mcp`
out of the page's command list. A row then read `.find(…).hint` on the
missing entry, threw a TypeError, and the suite stopped at 546 rows of
1579. The other mutant in that batch was never reached, and the batch
read "4 failing" as if both had been seen. So: write rows so that a
missing thing is a ✗, never an exception (`?.hint ?? ''`), and compare
each batch's ✓ + ✗ with the control's count. A batch that ran fewer rows
than its control proved only what it reached; run its mutants again
alone.

**A row that waits on a throttled look must wait out the throttle.** The
same round's reload row (End, then Open) read green under the mutant
that broke the very rule it named: the board's sweep runs at most once in
2 s, so no sweep ran while the room stood ended, and the row never put
the question to the code. It sleeps past the throttle and looks while
the room is ended now. A row survived by a mutant of the line it is
about is the cue to find the look it never made.

## Choosing the mutants

One per behaviour the task names, each the smallest change that removes it:
a guard deleted, a condition made always-true, a field dropped from a
projection, a sort removed, a limit raised. Name each mutant by what is now
wrong ("a row for a desk the host does not run is served"), not by the edit.

The host and window suites take minutes. Batch mutants into one run **only
when their assertions cannot overlap** — different sections, different
facts — and read which assertions went red, not the count:

- A mutant that breaks a precondition takes everything after it down and
  hides the others. "The host does not say it has a dialog" in the same
  batch as "the work loop waits for the person" produced nine failures, all
  from the first; the second had to be run again alone.
- A mutant that makes a helper return `null` usually ends the suite on a
  `TypeError` at the next line. That is a kill, but check the assertion
  before it was the one you meant.
- **"The old code" is often two edits, and an entry is one replacement.**
  The PR #56 move-race fix moved an intent from after the rescan to the
  rescan itself. A mutant that only put the old line back still had the
  new one, so it was not the old code and could not go red. Build the
  entry from the file in a script: take `old` as the exact span from the
  first edit to the last (comments between included), make `new` from it,
  and run `validate-mutants.mjs` on it. `mutants-move-race.suite.json`
  holds such an entry.
- **Ask whether the test can see the fault every run, not only whether it
  went red once.** A race that lands under load is red one run in many,
  and that is not a test. The move race needed a seam,
  `ORCH_HOST_BIND_GAP_MS`, so that a watch tick always lands in the gap.
  Then the old order was red 3 of 3, and QA showed that the same mutant
  without the seam is green at load 7. Repeat a mutant before calling a
  timing row deterministic.

## Reading a survivor

Zero failing is information, and it is one of three things:

1. **No test covers it.** Write the test, in the repo, then mutate again.
2. **Something downstream makes the mutation invisible.** Removing the
   host's own sort of the recent list changed nothing, because the server
   sorts again when it merges hosts. The host's sort still mattered — it
   runs *before the list is cut to its limit* — so the missing test was
   about the cut, not the order. Ask what the line is for before calling it
   redundant.
3. **The fixture cannot tell.** "A folder named twice is read once" survived
   until the fixture named a folder twice; "search results are ordered
   before they are cut" survived a query that did not match the conversation
   that would have been wrongly kept. A test whose fixture cannot produce
   the wrong answer passes for every implementation. Print what the fixture
   holds before believing either result.

Say plainly what stayed untested and why — "a newer search ending an older
one: the fixture's searches finish in 40 ms, nothing observes it" — rather
than leaving a survivor out of the report.

**A survivor can be the test's clock, not the code's** (PR #32, 2026-11-03):
"two live sessions on one desk" wrote both rows in the same second, so "the
desk's newest" and "the window's session" were the same row and three
mutants that moved a write between them stayed green. The fix was in the
test — `sleep(1100)` and a touch to make the other row strictly newer,
before *each* write under test (the ask itself bumps the window row's
clock, so the second write needed its own gap). When a mutant survives,
read the fixture for a tie before reading the code for a reason.

**A survivor can be a row that reads before the code it guards has run**
(0.17.11, the `ownLocal` row in test:host, two survivals). The row took a
folder whose `.mcp.json` names this board, waited for its desk to read
live, then read the repository root's binding. A `.mcp.json` makes the
desk live at the next rescan, *before* the host's bind work runs, and the
bind is where the mutated `claude mcp remove` happens. So the row read the
root while it was still untouched, mutant or not. The host log in
`--logs` showed it: the row's own message quoted the "binding … importing"
line and nothing after it. The fix waits for the bind's own last line
(`imp-part: bound …`, or a refusal) before reading. Any row that reads
the *result* of host work waits for that work's own log line or event,
never for a state an earlier path can also produce.

**A copy under `$TMPDIR` has two spellings of every path.** `$TMPDIR` is
under `/var/folders/…`, which is a link to `/private/var/folders/…`, and a
child process's `cwd` comes back resolved. So a stand-in or row that
compares a cwd against a fixture path built from `$TMPDIR`
(`at.startsWith(FIX)`) fails in the copy and passes in the repo, and a
mutant can survive the copy alone. test:host's stand-in `claude mcp`
accepts both (`FIX` and `realpathSync(FIX)`), and the nested-folder rows
build their paths with `realpathSync`. Check the two spellings first when
a row passes in the tree and not in a copy, or the reverse.

**One mutant out of a kept list** is a list of one, made from the kept
file by its name, then run as usual:

```
node -e 'const l=require("./.claude/skills/mutate-in-a-copy/mutants-0-17-11-qa.suite.json");
  require("fs").writeFileSync(process.env.TMPDIR+"/one.json", JSON.stringify(l.filter((m)=>m[0].includes("ownLocal"))))'
HOST_TEST_PORT=8873 node .claude/skills/mutate-in-a-copy/run-mutants.mjs $TMPDIR/one.json --dest $TMPDIR/one --control --logs $TMPDIR/one-logs
```

## Page logic

`src/ui/app.js` is a classic browser script with no exports, so its logic
is tested by lifting a section out between two section comments and
importing the slice — see "what the take-a-desk dialog reads" in
`test/floor.mjs`, after `test/markdown.mjs`. To make page behaviour
mutation-checkable, put the decision in a small pure function inside such a
section (`recentFolders`, `savedName`, `takeBody`, `coverageText`,
`markHits`) and leave the DOM code as a caller. What only a real page can
show — what is drawn, in what order, with what focus — goes through
`verify-ui-change` and is reported as measured there, not as tested.

**A page check can be mutation-tested too**, and the DOM callers are
exactly what the lifted tests cannot see: in task 253, "`follow` ignored",
"a disabled button's click not refused" and "the card follows on the
board's 200 instead of waiting for the host" all stayed green in every
suite (QA predicted them green). [`run-page-mutant.sh`](run-page-mutant.sh)
applies the mutant in a copy, serves *the copy* on a private port, runs the
check against it and reports the check's reds; its header carries the
command for `check-card-move.mjs`. Use its own `--dest`-style copy
directory (`copy-repo.sh "$TMPDIR/orch-page-copy"`) — a page mutant can run
beside a suite mutant, since the ports differ, but never in the same copy.

For more than one page mutant, [`run-page-mutants.mjs`](run-page-mutants.mjs)
takes a JSON list and the check command, makes the copy once, runs each
mutant through `run-page-mutant.sh`, and ends with the unmutated check as
the control:

```bash
node .claude/skills/mutate-in-a-copy/run-page-mutants.mjs /tmp/page.json \
  'PORT=8916 CDP=9266 .claude/skills/verify-ui-change/run-check-chatbox.sh "$PWD"'
# [["the operator's height is not a floor", "src/ui/floor.js", "const floorH = Math.max(base, set ?? 0);", "const floorH = base;"], …]
```

The file a page mutant breaks need not be a page file. The check's runner
serves the whole copy, so a mutant in `src/floor.js` is read off the page
the same way. On 2026-11-14 the board's clearing of a refused model change
was removed there, and `run-check-chat-controls.sh` went red on the two
select lines. And until that day the command above printed its own usage:
without `--dest` the tool dropped its first argument. It was run both ways
after the repair.

**An unpredicted red beside the predicted one can be the check's own
race, and the control will not show it** (2026-11-14, check-meeting.mjs).
A mutant in the room's hint line read two reds: the hint, and "everything
else is where it was", with one extra row, Bo's "stopped.". The step
before had posted that turn and the step read the transcript before it
was drawn, so it arrived later as a row nobody expected. The control was
green and so were five tree runs: the race lost about one run in ten.
Read what the extra or missing row *is* before blaming the mutant or the
load; here the fix was a `waitFor` on that row in the check. And **a
survivor can be the check measuring a box that cannot change**: the same
batch's "hint at full length" mutant passed, because the check compared
the Nudge button's rect and that button is a fixed 28px. `scrollHeight`
turned it red (verify-ui-change, check-meeting).

**"THE CHECK DID NOT FINISH" is the machine until shown otherwise; read
`uptime` before the code.** The same day, with another desk's emulator
and Xcode builds holding the load average at 66–90, a control ended that
way once and two of three mutants did in the next batch. Each died in
`open()` (`drive.mjs:96`, the page's first load), before any step of the
check. The check itself was green 4 of 4 on the tree in between. The tool
now prints a control's last lines when it has no verdict, as it already
did for a mutant. A mutant that did not finish is not a result either way:
run it again, and report the run in which it reached a verdict.

Two things a new page check needs before it can be mutation-tested this
way, both learned on issue #13:

- **Its verdict line carries no ✗.** `run-page-mutant.sh` counts that
  character, so a summary like `58 ✓ · 0 ✗ · PASS` is a red on a green run.
  Print `PASS · N of N` or `FAIL · M of N red`.
- **A step that waits can be satisfied by something other than the code
  under test.** The floor panel re-renders every 2 s. With `stashDraft`'s
  fit removed, the steps that set the box's text still passed inside a
  3 s wait, because the render fitted the box for them. Read at once where
  the code acts in the same task. And read mid-gesture where the page
  corrects on release (`press(…, { held })` in drive.mjs).

## Running more than one at a time

Suites with nothing broken go through
`run-suites.sh [--from <port>] <tree> <suite>[@TZ] …` (`--from 9500` while QA has
a round: its runs use 9600 to 9910),
which gives each its own ports and prints exit, green, red and time. `<tree>`
is a copy or this folder.

**The whole chain is `run-all-suites.sh`**: every suite of `npm test` in four
lists side by side, in a copy, in about ten minutes. It refuses to run when
package.json names a suite it does not. `run_in_background`, then read it.
After it, `run-release-pages-three.sh` (**verify-ui-change**).

`copy-repo.sh` with no argument always makes the same directory, and
deletes it first. A second run started while the first is in its suite
pulls the tree out from under it. Give each concurrent run its own
destination (`run-mutants.mjs <json> --dest <dir>`, `copy-repo.sh <dir>`);
the suites' own ports (host 8896, floor 8897, page checks wherever you put
them) decide what can share the CPU, and the host and window suites should
still run alone — under load their pane cases go red on timing (CLAUDE.md,
Tests).

## Mutating a tree that is not the repo

`run-mutants.mjs` and `copy-repo.sh` always copy **the repo the script
lives in**, wherever you run them from. Pointed at a fix held outside the
tree (post-a-patch, "built outside the tree"), every mutant reads `DID NOT
APPLY … occurs 0 times`, because the copy holds the tree's code, not the
fix's (0.16.3's held_wid patch, first try). Make a copy of the scratch tree
itself, and drive `run-mutant.sh` inside it once per mutant:

```
rsync -a --exclude node_modules /tmp/<round>/fix/ /tmp/<round>/fix-m/
ln -s "$PWD/node_modules" /tmp/<round>/fix-m/node_modules
cd /tmp/<round>/fix-m && FLOOR_TEST_PORT=8932 \
  .claude/skills/mutate-in-a-copy/run-mutant.sh "<name>" floor src/floor.js '<old>' '<new>'
```

`mutate.py`'s rules hold there too: the copy has no `.git`, and the old
text must occur exactly once. There is no `--control` on this path, so the
unmutated suite run in the scratch tree, just before, is the control. Say
so in the report.

## The Node the copy runs on

A suite that cannot load better-sqlite3 prints no ✗. On this machine's
default `node` (20.20.1) the server stops on its first import with the
floor's sentence, and a script that opens better-sqlite3 itself segfaults
with no words at all (0.12.6, better-sqlite3 13). Neither is a ✗, so a
mutant run there counts 0 failing and reads as a **survivor**. `run-mutant.sh` and
`run-page-mutant.sh` source `scripts/node-floor.sh`, and `run-mutants.mjs`
and `run-batches.mjs` start each suite through it. Start them from any
shell.

**Two guards against one fault make each one's mutant survive.** Task
497's fix kept the floor's command text off a Teams tile two ways: the
typewriter skipped Teams tiles, and the tiles had no text rows. Each
mutant was green because the other guard held. A reduced-motion check in
the ticker was the same: the paint drew the still marks either way. Keep
the one guard a row can see, delete the other, and point the mutant at
what is left. A survivor that is a second guard is a design question
before it is a test gap.

**A run with no ✗ and no ✓ is not a survivor, and every runner says so**
("THE SUITE DID NOT RUN — not a result", with its last lines). Two causes
were met on 2026-11-08, packaging the above: the Node, and the suite's
name. Every suite is `test:<name>` in package.json but smoke, which is
`smoke`, so `run-mutant.sh … smoke …` ran `npm run test:smoke`, npm said
"Missing script", and the runner counted 0 failing. A mutant the smoke
suite catches on its 62nd line read as surviving, and so did the control
beside it, for the same reason. The runners take `smoke` now. Proven both
ways from a Node 20 shell: `protocol` dropped from `/health` reads `1
failing — ✗ and /health reports it (undefined)`, a comment-only change
reads `SURVIVED (69 ✓)`, and a suite name npm does not have reads as no
result.

## What goes in the report

For each item: the test's section and wording, and the mutant that turned
it red. QA re-runs a sample as "inversions" in its own clone; a report that
names both lets them predict the red before they run it, which is the check
on the check.

## The lists after the window layer went (0.15.0, 2026-11-22)

Every kept list was read against the tree with `validate-mutants.mjs` and
rewritten: 77 entries that broke `host/window.js` or other window-layer code
were dropped (that code is gone, so there is nothing for them to break), two
lists that were nothing else were removed (`attach-typing`,
`claude-2-1-326`), and 13 were re-aimed at where their behaviour lives now
(`host/desk.js`, the board's `ask` case). Every list applies exactly once
again. `mutants-0-15-0.suite.json` is the process layer's own: the receipt,
`/clear`, the refusal while asking, the state events, the saved default,
the background release, the seat watch, task 340's leftover sweep, the
subagent hooks, and `send_message`'s empty body.

Run that day with controls beside every suite (all green): every mutant red
on the row it names, except these, each left with its reason:
- **event batches go out side by side** (`flush()` chained): an ordering
  only a slow board shows, and no seam stages one. Read, not measured.
- **the desk keeps the old session through a /clear**: the init that names
  the new session follows the reset at once, on the stand-in and on 2.1.330,
  so nothing can read the gap.
- **a turn ended 'not logged in' is not noted**: a second guard. Measured on
  2.1.330 with a scratch `CLAUDE_CONFIG_DIR` (signed out): the stream-JSON
  path writes the synthetic "Not logged in" record into the transcript, and
  the relay notes that first.
- **the host closes a working seat's Claude Code for a bind**: the board
  refuses first (it reads the host's `working`), so the host's check is for a
  turn started between the board's look and the bind arriving; no seam
  stages that gap.

Two survivors were real gaps and have rows now: lifecycle `completed` and
`cancelled` arrive *after* the result (measured on 2.1.330) and were read as
a turn starting, leaving a desk "working" for good (the stand-ins send both
now), and an effort saved with no model known was said as saved.

## Three readings from 2026-11-30 (the phone's meeting routes)

- **A mutant caught by a crash is not caught.** `a copy on a desk it did
  not reach` read "1 failing" in 15 s, where the suite takes two minutes:
  the mutation made a later line throw, the suite's catch printed one ✗ and
  stopped. Run a suspicious one again with `--logs <dir>` and read which row
  went red. The fix was in the code (a `?.`), after which the mutant was red
  on the row that names it. A run far shorter than its suite's control is
  the sign. (The service suite really is two seconds: there the control's
  time is the comparison, not a guess.)
- **A kept list goes stale the day its lines are edited.** Four saved
  mutants stopped applying within hours of being written, because later
  edits touched the same lines. `validate-mutants.mjs <list>` after any
  change to a file a list names, and before quoting a list as proof. The
  contract check's list has its own:
  `mobile-scratch-board/run-contract-mutants.sh --check`.
- **Two batches at once need two copies.** `run-mutants.mjs` and
  `run-page-mutants.mjs` both default to `$TMPDIR/orch-mutate-copy`, and a
  second run refreshes the copy under the first. Give one of them
  `--dest <dir>` (and its own `FLOOR_TEST_PORT` and the like).
- **A suite does not refuse a port somebody else is on, so curl every
  port first** (0.17.4, 2026-12-03). `SERVICE_TEST_PORT=8981` put
  test:service on mobile-dev's scratch board (8981/8982, its
  mobile-scratch-board): its own two servers could not bind, `up()` read
  the other board's `/health` as theirs, and fourteen mutants "failed" at
  1 s each, all with the same seven reds (another board's buildings).
  One write landed there: a building named "Lab", deleted afterwards and
  mobile-dev told. So before a batch, curl the port and the ports the
  suite takes beside it (test:service: PORT, +1, +2; the guest probes:
  port, +1, +2), and read a batch whose mutants all fail in seconds with
  the same rows as the wrong board, not as caught. Ports known taken that
  day: 8961/8962 and 8981/8982 (mobile scratch boards), QA's 8970–8976,
  9340–9343, 9884–9906 and 9600–9799.
- **Killing a suite batch leaves its suite's server running in the copy.**
  Ending the runner (by its pid) stops it; the `node src/server.js` of
  the mutant in hand keeps its port, and the next batch on that port reads
  "server never became healthy" as a red (two floor mutants on
  2026-12-03, both caught cleanly once rerun). Find them by the copy:
  `for p in $(pgrep -f "node src/server.js"); do ps -Eww -o command= -p $p | tr ' ' '\n' | grep -q "^PWD=.*<your --dest>" && kill $p; done`.
  A red whose only line is "server never became healthy" or "the board did
  not come back" is not a catch: rerun it alone.

A check that is not an `npm run test:*` suite has its own runner in this
shape: `mobile-scratch-board/run-contract-mutants.sh` runs `check.sh`
against the copy's own scratch board, one mutant at a time.

## Three things from 2026-12-01's batches

- **A background batch is stopped at the harness's limit** (30 minutes by
  default). Seventeen floor mutants at two minutes each ran past it and
  the run was killed at fifteen, with no word in its log. Give the
  background command a `timeout` for the batch (mutants + control, times
  the suite's time), or split the list; the log's `MUTANT` lines say where
  it stopped, and the rest are run as a list of their own.
- **`DID NOT APPLY` on a pattern with backslashes is the list's escaping.**
  In the JSON a source `\n` inside a regex is written `\\n`; written with
  four backslashes it matches nothing. Check a new entry before the batch:
  `python3 -c "import json;m=json.load(open(L));print(open(m[i][2]).read().count(m[i][3]))"`
  should print 1.
- **A mutant that survives because nothing runs the code** (a board timer
  no suite starts) is pinned by its text, as the suites do for handlers:
  a row that reads the source for the call. Say in the row that it pins
  text, and in the report that the behaviour is measured only on a real
  app.

## 0.17.6's lists, and two things from running them (2026-12-03)

- `mutants-0-17-6-core.suite.json` (26: waiting, the sessions notice,
  `addressed`, the API-error state, `clearDeskError`, the folder id, the
  freeze, `mine` rows, the crash loop, `answer_by`, `endProbes`) and
  `mutants-0-17-6.suite.json` (the board-log time, the canary's probe key,
  db.js's startup clean-up), `mutants-attach-slow.suite.json`. All caught
  beside green controls. Run a list split by suite in two `--dest` copies
  with their own ports (`FLOOR_TEST_PORT` for one, `HOST_TEST_PORT`,
  `SEATS_TEST_PORT`, `FLOOR_TEST_PORT` for the other): the floor copy's 15
  and the rest's 7 ran side by side in about 35 minutes at load 120–300.
- **A mutant's incidental reds are findings too.** The freeze mutant also
  turned a seat row red, which read a sessions notice in a host's work list:
  the notices arrive on the board's own timer, and two old rows read that
  list exactly. The fix was in the test (keep the notices apart in that
  section's reader, and hold them with a row of their own), found only
  because the incidental red was read rather than skipped.
- **A row that a mutant survives is too loose, not proven.** The first
  `endProbes` row waited 30 s and checked only at the end; two of three
  mutants survived. It now says the probe settles within 5 s and that no
  Claude Code appears after the stop, watched every 10 ms.

## Four things from 0.17.15's batches (2026-12-09)

- **A mutant that names a field the code does not have is an
  equivalent, not a survivor to test for.** "A bulk New session reopens
  the old conversation" was written `h.session_id ?? null`, but the hosted
  row's column is `sdk_session_id`, so the mutant changed nothing. Before
  writing a row for a survivor, read the mutated line against the shape
  it reads: print the object, or grep the column.
- **A page mutant runs against the check that reads it, which need not be
  the check named for the area.** The Select toolbar's row positions are
  read by check-bulk-session (`rowOf(33)`), not check-select, so two
  layout mutants survived check-select and were red in check-bulk-session.
  When a page mutant survives, grep the checks for what the mutated line
  draws before writing a new row.
- **`run-page-mutants.mjs` copies the tree at each start**, so in a chain
  of lanes (`node … ; node … ; node …`) an edit made while the first runs
  lands in the later ones. That is fine for a check you are fixing, and
  wrong for a control you meant to be the tree you posted. Start the lanes
  together, or edit only after the chain ends.
- **A guard the board repeats survives on the page, by design.** The page
  leaving out desks it cannot start (`sessionPlan`) survives
  check-bulk-session, because the board refuses the same desks by the same
  rule (`switchable`) in the same words. Say so beside the list; do not
  weaken the board to make the page row bite.

## One section of the floor suite, and the last release both ways (0.19.2, 2026-12-14)

**`host-cut.mjs` takes several sections of `test/host.mjs`** (0.19.12), for a
row that leans on earlier ones; its header has the known needs. A mutant that
"survived" there twice had not been reached: the cut had stopped at 4 and at
170 rows of 62 and 394. Read the count before the verdict.

`section-mutants.mjs` in a clone whose `node_modules` is a symlink stops with
EEXIST: `.gitignore` has the folder, not a link. Add `node_modules` to that
clone's `.git/info/exclude`.

**`rename-row-race.mjs`** makes one rare red of `test:host` certain, in a cut
of its section (testing.md, "A stopped host's poll"). Copy its shape for
another race: a switch that widens the gap, and one that is the cure.

**`host-section.sh` does the same for `test/host.mjs`** (0.19.4): one section
alone in a copy in about 16 s, where the whole suite takes eight minutes, or
each mutant of a list against it. Only for a section that starts a host and
desks of its own. The whole suite is still run once on the change.
Not "a new team, made in one go" (and so not P16's rows): it reads
`localCfg` from an earlier section and throws ReferenceError alone, so its
mutants need whole test:host runs (mobile-dev, 0.19.9).
It prints only its verdict lines and stops after a red baseline, so a probe
that logs from the copy shows nothing: append to a file
(`fs.appendFileSync('/tmp/x.out', …)`). A control that needs its own
mutation goes in a separate copy (core-mac-mini, 0.19.10 K5).
It also runs from inside a copy that holds an edit not yet in the folder, and
two sections run side by side when each has its own `TMPDIR` and
`HOST_TEST_PORT` (0.19.12). QA's word is needed first in its round: a section
is still `test:host`. **A host against a board that is not the suite's**, two
boards at once included, needs only a small `http` server that answers
register with `{ok: true, desks: []}` and work with `{work: []}`; copy it from
"a second session of one name on two boards". The desks each host names are
in the bodies of its registrations.

```
.claude/skills/mutate-in-a-copy/host-section.sh "a file that will not come" \
  .claude/skills/mutate-in-a-copy/mutants-0-19-4.suite.json
```

**A question put to a real host** (0.20.5): "what happens when it quits and
starts again?" takes a minute to answer, not a theory. In a copy
(`copy-repo.sh`), put a section of your own before another in `test/host.mjs`:
`console.log('\n  <words>')`, then `hungDesks(name, env)`, which gives a host
with two desks, `say(agent, text)` (a line in its transcript),
`filed(agent, text)` (how many times the floor has it) and `stop()`. Start it
again with `startHost` on the same name and the same root. Print the
readings, and end with an `eq` that states what should be true: a red is the
answer. `host-section.sh` shows only the lines beginning ✓ and ✗, so in the
copy's own script print the lines with your word in them too. Then run it
again with nothing special about it, as the control: that is what turned a
rare case into "every quit".

**`section-mutants.mjs` runs `test/floor.mjs`'s mutants on one section**, 20 to
60 s each in place of 200 s, with a control first:

```bash
node .claude/skills/mutate-in-a-copy/section-mutants.mjs "a meeting reopened by the board" \
  .claude/skills/mutate-in-a-copy/mutants-0-19-2-qa.suite.json [--only "<text in the entry's name>"]
```

The first argument is words of the section's own heading line, and more than
one heading may be given, run in that order. `does not stand alone` means the
section leans on rows before it: name the section it leans on first, or use
`run-mutants.mjs`. Use it while a fix is being shaped; the whole suite still
runs once at the end.

`test/floor.mjs`'s meeting-lead block stands alone: "a meeting's lead", 117
rows, 77 s (2027-01-02). It could not be found before OR-146, because its
heading is inside a block. The one after it, which restarts the board, leans on
"a room's notice rides":

```bash
node .claude/skills/mutate-in-a-copy/section-mutants.mjs "a room's notice rides" "a meeting's lead: this meeting's mail" \
  .claude/skills/mutate-in-a-copy/mutants-0-17-15-lead.suite.json
```

`mutants-or-162-by.suite.json` (OR-162, `by`: who wrote a turn) is one list
for two suites. Its `floor` entries are all held by one section that stands
alone, "who wrote a line", about 2 s a mutant; its `service` entries (a
guest asking, a guest's agent, a room's sends by asker) need the whole of
`test:service`, 30 s each:

```bash
node .claude/skills/mutate-in-a-copy/section-mutants.mjs "who wrote a line" \
  .claude/skills/mutate-in-a-copy/mutants-or-162-by.suite.json
node -e 'const l=require("./.claude/skills/mutate-in-a-copy/mutants-or-162-by.suite.json");
  require("fs").writeFileSync(process.argv[1], JSON.stringify(l.filter((m) => m[1] === "service")))' "$TMPDIR/or-162-service.json"
node .claude/skills/mutate-in-a-copy/run-mutants.mjs "$TMPDIR/or-162-service.json" --control-first
```

`section-mutants.mjs` takes the list's `floor` entries only, and
`run-mutants.mjs` given the whole list would run each of those on all of
`test:floor`, hence the cut. The phone's routes through the hop have their
own list, `../mobile-scratch-board/mutants-or-162-by.contract.json`.

**`version-mixes.sh [v<previous>]`** runs the previous release's own test:host,
test:seats and test:update with this tree's host on its board, then its host on
this tree's board (about 12 minutes a half, a step of every release:
**lead-a-round**). `MIX=new-board` runs one half, enough when `host/` only
moved its version (0.20.11).
A red there is read against the old suite first: v0.18.6's test:host has a race
of its own (CLAUDE.md, "Released as v0.19.2"). Against v0.19.8, the new-host
half has one known red: "with no shell (Windows), the command runs as it is".
Its expected options have no `windowsHide`, which 0.19.9's W1 added. That
row is old, not a regression, and every mix against v0.19.8 shows it.

**The new-host half runs the OLD suite, so a change made on purpose is red
there and the script exits 1.** Against v0.19.10, 9 of 1,207 were, all
0.19.11's own (8 rows that count probes, `Host.probeAgain`, and "a new
Claude Code is said on the desk", which moved to the host's log). Name each
red against the round's record before calling the mix red.

**A row that samples must outlast what decides it.** A row watched for 1.8 s a
thing the board settles on a 2 s sweep, so its mutant was green. Read the timer
the code runs on before choosing how long to watch.

**A green mutant can be the product's line that is not needed.** Two pointed at
one line that did nothing, because another place had already done it. Taking the
line out made the second mutant's own row go red.

## A batch that something kills (0.18.6, 2026-12-12)

Three batches of `test:host` mutants were ended by SIGTERM in one morning,
each about six minutes into a suite, with every process of that lane's group
taken and other lanes left alone. It was not the background command's limit
(that was two hours). **Who sent it was found on 2026-12-13: test:host itself.** Its row that
ends a desk's Claude Code mid-turn read the pid as 0 when an earlier row had
gone red, and `process.kill(0)` is the sender's whole process group: npm, the
runner and the lane. The row signals only a pid it read now. So a suite cut
this way had a red of its own first; read that.

- **`run-mutants.mjs` now starts every suite in its own process group**,
  writes its output straight to its file, and reads a suite ended by a signal
  as no result: it says so, keeps that output as `<file>.cut`, and runs it
  once more. Its exit used to read as "RED by its exit", a catch that never
  happened. Proven by killing a suite's group mid-run: the runner went on and
  the rerun was red on its own rows.
- **If it comes again, read the `.cut` file's last line**: it names the row
  the suite was in, which the old runner lost. A suite cut with the runner
  alive means the signal came from inside that suite's group, or was aimed at
  it. A runner killed as well means it came from outside.
- **Stopping the runner no longer stops its suite.** Find it by the copy, as
  under "Killing a suite batch leaves its suite's server running", and end it
  and its server by pid.
- **`--control-first` for a release round**: the clean run matters more than
  any one mutant, and QA asks for it first.

`mutants-0-18-6.suite.json` (35): 34 were caught, across 2026-12-12's runs.
The last, "an old conversation resumed and left alone counts as spoken in",
is caught since 0.19.3's row (run 2026-12-27). That section, "a desk nobody has
spoken to steps aside", is red by one row alone (102 of 103, 2027-01-02), so
`host-section.sh` runs no mutant on it: use `host-cut.mjs pick
"steps aside for VS Code"`, where the same is so and the count is yours to read.

## A suite repeated

`repeat-suite.sh <suite> <times> [lanes]` runs one suite over and over in a
copy, stops at the first red and keeps that run's whole log. With lanes it
makes a load of its own (`load.mjs`; 80 lanes read 250 to 330 here). Use it for
a red that came once, and for an afternoon on `host`, which has the most that
only timing shows:

```
.claude/skills/mutate-in-a-copy/repeat-suite.sh host 20 80
```

- In 0.19.2 it found three faults older than the round, each of which had been
  one unexplained red. So a red it finds is read: the first red row, the host's
  log beside it, and what the row before it left behind.
- A row that sends something a later row depends on asserts the answer. One
  cascade was a message the board had refused in words, with the answer unread.
- When the row points at two pieces of code overlapping, hold the gap open with
  a seam (`ORCH_HOST_READ_GAP_MS`, `ORCH_HOST_REOPEN_GAP_MS`), so the fault is
  seen every run and its mutant is red every time.

**A row whose fixture never arrives is green for nothing** (0.19.2). The hook
rows for "a late hook leaves the desk idle" passed at once, with the hook sent
under `event` where `/api/ingest` reads `hook_event_name`: the board took the
post and did nothing. What caught it was a row in the same block that wanted
the *opposite* state. A row that says "nothing changed" gets such a partner,
through the same helper.

