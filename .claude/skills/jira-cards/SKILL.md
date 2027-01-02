---
name: jira-cards
description: Write, move and check the Orchestratinator's work cards in Jira (project "OR" on appideas-dev.atlassian.net, through the Jira add-on's tools) — the card shape costmo accepted, which column a new card goes in, the labels, how a card's facts are checked against the repos by a reader who did not write it, the read-back JQL, and the Jira tools' traps. Use when costmo asks for a backlog item, a deferred item, a review finding or a round's leftovers to go into Jira, when a round opens from a card, and before telling him how much is open.
---

# Work cards in Jira

costmo, 2026-12-26: "We're going to be managing some work through Jira for
at least a few rounds. Largely to test our add-on." The first copy was that
evening: `docs/retired/private/BACKLOG.md`'s 41 open lines and 25 items QA held
became 74 cards, OR-6 to OR-79 (coordinator-2 and appideas-qa, QA leading).
OR-5 is costmo's own example of an acceptable card. OR-6 is a short fix,
OR-7 a card with subtasks, OR-8 a check never run: read one before writing.

**Since 2026-12-27 Jira is the only list of open work.** costmo: "For the
foreseeable future, we are going to be managing our work log through Jira",
and "I do not want to be surprised by hidden backlog items a week from now."
So nothing open is left in a note, a skill, a memory or a comment. A finding
is carded the day it is made; in a round led by QA, QA writes the cards and a
lane sends it the full text. The old lists were moved out of the notes that
day.

**This rule set has a second copy**, QA's:
`appideas-qa-agent/.claude/skills/jira-cards/SKILL.md` (its record of the
copy is `projects/appideas-mcp-orchestratinator/jira-backlog-import-2026-12-26.md`
there). When costmo changes a card rule, whoever hears it tells the other on
the board and both files change the same day.
**QA's copy still lacks the two rules of 2027-01-02** ("To Do is a blocking
lane", and what a check's card says): tell QA when it next joins a room, then
take this line out.

## Where

- Site `appideas-dev.atlassian.net`, cloudId
  `0ad8dd4a-b759-4abf-ba18-4f8e2d9ac3cc`, project key `OR`.
- Tools: `mcp__addon-jira__*` (the Jira add-on on the app's board). They are
  deferred: load them with ToolSearch (`select:mcp__addon-jira__createJiraIssue,…`).
- Types: Epic, Story, Bug, Task, Subtask. The epics are below, "Epics".
- Columns: To Do, Backlog, Defer, In Progress, Needs QA, Passed QA, Done
  (costmo added the two QA ones on 2026-12-28). Both count as in progress
  to Jira, so `statusCategory != Done` still finds them. The move into
  Needs QA is a transition named "QA": go by the status it leads to.
- **To Do is a blocking lane** (costmo, 2027-01-02: "Those words aren't
  arbitrary"). A card there says work is still to be done before the epic can
  ship. Finished work whose last reading waits for an outside event goes to
  Needs QA, with the reading written where it will be taken (a deploy's
  notes). OR-178 sat in To Do with nothing left to do, and costmo had to ask.

## His rules (each said that evening)

- **The shape.** "I prefer story or issue format with tasks where
  appropriate. 'Story format,' in this case, means technical writing and
  terse, not the 'common' user stories that are told as story problems. I
  want clarity for agents and operators without them needing to decide
  puzzles." And: "There needs to be enough information present that the
  appropriate agent team can be given the story or issue and be reasonably
  expected to succeed."
- **No guessed versions.** "The cards/issues/stories in Jira do not need to
  guess or assume version numbers." No target version in a summary or a
  body, no "next version", no fixVersion. A version stays only as a fact of
  where something was seen or shipped. (OR-5's "Version 0.20.3:" prefix is
  not copied.)
- **Never To Do.** "It looks like you are adding new items into the 'To Do'
  column. Please add them to either 'Backlog' or 'Defer' as appropriate."
  A new card is moved right after it is made:
  `transitionJiraIssue` with `targetStatus: {"name":"Backlog"}` or
  `{"name":"Defer"}`. Defer is for what he deferred, or what
  its source says to put off; everything else is Backlog. A subtask takes
  its parent's column. A Backlog card is given its epic at create
  (`parent`); see "Epics".
- **Do not make the backlog look bigger than it is.** After the copy he
  wrote: "What you are proposing makes me feel like we have thousands of
  backlogged items when 0.19 was supposed to resolve our backlog." What did
  it: 74 cards from 41 lines, and a question to him about carding the other
  lanes' lists that nobody had counted. So: say the count by where each item
  came from (his own deferrals, new since the last round, checks that cannot
  run yet), never a bare total; count a list before asking him about it; and
  each lane cards its own leftovers when its next round opens (his answer to
  that question: "Stop here").

- **Who moves a card** (costmo, 2026-12-28, by QA's dialog): the developer
  moves it to Needs QA when its fix is pushed; QA moves it to Passed QA
  after measuring it; it goes to Done when the release holding it is live.
  The move to Needs QA is the only one a developer makes; in a round QA
  leads, QA writes everything else.
- **A phone card is Done when it has passed QA and the update is submitted**
  (costmo, 2026-12-31, through QA, 23139). A store's review holds no card and
  no epic. Reading the stores back afterwards is its own Defer card, and a
  rejection is a new card. The other apps are as above: Done when live.
- **A card moves the moment its own step is done** (costmo, 2026-12-30: "We
  need to make sure we're keeping Jira up to date if we expect for it to be an
  effective way to communicate requirements and progress"). Never held for a
  gate still running or for the round's close. An item found in a round is
  carded when it is found.
- **A leftover card written by one side is read by the other in the same
  minute**, against the code, and answered CORRECT or WRONG with file:line. Of
  ten written at 0.20.7's close, four were wrong.
- When costmo hands a Lead an epic to work through, the Lead moves its cards
  as far as Needs QA (OR-204; **lead-a-round**, "one card at a time").

## Epics

costmo, 2026-12-28: "create several epics to contain our backlog items so
that they are in manageable chunks". **A card in Backlog has a parent epic;
a card in Defer has none** (his ruling) until he takes it up. A subtask
follows its card.

| Epic | Holds |
|---|---|
| OR-204 | Plans and billing |
| OR-205 | Board and agents, day to day |
| OR-206 | Phone: the next store update |
| OR-207 | Desktop app: faults |
| OR-208 | Desktop app: checks and tooling |
| OR-209 | Add-ons in the app, and the work record |
| OR-210 | Add-ons list and our own add-ons |
| OR-211 | Service |
| OR-212 | Core tests, tooling and records |
| OR-213 | Website and launch |

An epic is what one team can finish and ship. So a check goes with the app
it is read on, tooling with its own repo, and everything that needs a phone
update is in OR-206, core's half included. The order inside an epic is in
its description. Three hold a card that waits on an event nobody can bring
about (OR-39, 46, 109): the epic's Done when leaves it out by key, or
the epic never closes. A new epic does the same.

## Is a Backlog card already fixed?

When the epics were made, 16 cards that 0.20.5 had fixed were still in
Backlog, a day after the release. So before sorting, counting or starting
on cards:

1. Look for their keys, from the core folder:
   `command grep -rnE 'OR-[0-9]+' docs/agents/rounds src host test scripts ../orchestratinator-{desktop,service,mobile,add-ons}/{docs,src,internal,tools} 2>/dev/null | command grep -v retired/ | cut -c1-200`
2. That misses some: OR-33, 83, 129 and 136 were fixed with no key beside
   the fix. For each card left, open the function it names and read whether
   the code still does what "Seen" says.
3. Read its "Done when" against the round's record. A fix with a reading not
   taken is closed only if that reading goes on another card (OR-140 and
   OR-193 went to OR-110); a race's fix with no run count stays open
   (OR-195).
4. Send QA one line a card: DONE with the file and line, partly done with
   what is left, or still open; and whether you ran it or only read it.

## A card

Type by what the item is: Story a feature, Bug a fault, Task a check, a
reading, tooling or a chore. Column by where it sits. Priority is left at
the default; nobody guesses it.

Headings, cut to what the item really has. A one-line fix gets Goal, Seen,
Work, Done when and no more.

- **Goal**: one or two sentences, the end state.
  **A card for a check also says what a person would see if it failed, and how
  bad that is**, in words costmo knows (2027-01-02, OR-92). If that is small,
  or the check needs a second seat on production (real money), it is not
  carded.
- **Seen**: what was measured or read, with its date and where (file,
  board message, PR finding). "Read from the code, not reproduced" is said.
- **Rulings it rests on**: his words, quoted exactly, with the date and the
  file that holds them. A summary of his answer is never put in quotation
  marks as his.
- **Rules that bind it**: the notes to read first (`docs/agents/…`), the
  contract, the standing rules the work will meet.
- **Work**, by lane, numbered. A measure-first step is step 1.
- **Not known / Not built**: nothing is guessed. What was not measured is
  written here and finding out is a step.
- **Tests**: the suites `docs/agents/which-suites.md` names, the page check
  and whether it needs the run slot, the new row and its mutant.
- **Done when**: what a person or a run can observe.
- Last line: `Source: <file>, <section>, "<first words of the line>"`, and
  any board message id. A subtask needs none; its parent carries it.

Subtasks only where a line has a measure-first step or steps for different
lanes. One card per backlog line; lines are not merged.

Labels: `backlog-import` on everything copied from a backlog (so one JQL
finds them and none is taken for costmo's own cards); the lane or lanes
(`core`, `desktop`, `phone`, `service`, `website`, `add-ons`, `membership`,
`qa`, `windows`); `never-run-check`; `tooling`; and `needs-costmo` only
where the card names a ruling he owes or an act only he can make (a
sign-in, a press, a store or account step). He uses that label to find what
waits on him, so "starts on his word" alone does not earn it: the Defer
column already says that. No `deferred` label, for the same reason.

A card never makes him a step in running a production command, hands him a
command, or asks for his hands before every lane is done. A step of his is
one dialog, asked last, with the steps whole.

**Read costmo's "Won't do" list before carding or offering anything**: section
15 of `docs/retired/private/BACKLOG-NOTES.md` (private). On 2026-12-27 eight
new cards were for things it already refused.

## Checking a card

A card is believed after a reader who did not write it has read it cold
with the repos open. That evening such readers found, in cards that read
well: a command that exits 2 as written, a contract said to name a figure
it does not, three `file:line` anchors that had drifted (two copied from a
lane's own follow-ups file, which had the same drift), a note that does not
exist, a quoted "ruling" no file held, and the word "owner" meaning two
people. The brief that worked, for a fresh agent, read-only:

1. Could the named team start and finish from this card alone? What is
   first, and what observable thing is done?
2. Spot-check up to three anchors a card (path, `file:line`, function,
   script, note) against the repo and say which did not hold.
3. Any target version, any card in To Do, a missing Source line or
   `backlog-import`.
4. Shorthand a new reader cannot resolve (a rig, "the QA repo", "N3").
5. A ruling in his name with no file behind it: source it or cut it.

An anchor copied from a lane's notes is opened and checked before it goes
on a card, and it is named by its comment or function as well as its line,
so a later edit to the file does not strand the reader.

The writer fixes in place. Two agents split the writing and each has the
other's cards read; helpers may write cards straight into Jira from a brief
that carries the rules above, and their cards get the same cold read.

Before creating, search so a rerun makes no duplicate. Other cards, and
costmo's own (OR-2 to OR-5), are not touched.

## Reading a card about your own code (0.20.5, 2026-12-28)

QA wrote five cards from its readers' notes and asked core to read them. Four
had a wrong line, each of a kind that reads well:

- **A comment in the code is not a reading.** OR-196 said a quit loses an
  agent's last words, which is what a comment in `stop()` implies. That
  comment had been out of date since 0.19.7. Run on a real host the words were
  late, not lost, and the same run showed a fault nobody had seen: another
  desk's last words twice. **A card that says something is lost, or never
  comes, is run before it is believed** (**mutate-in-a-copy**, "A question put
  to a real host").
- **"Cured" and "no longer needed" are different.** OR-197 said the release
  had cured what held the workers. It had stopped depending on them.
- **Work already tried and taken out** (OR-200). Search the code's comments
  and the round's record for the card's own noun first.
- **A step nobody can do**: "if no computer runs 0.20.3 any more". There is no
  telemetry.

Answer one line a card: CORRECT, or WRONG with the right statement and the
file, and say of each whether it was run or only read.

**A card written from a reader's notes goes to that lane's developer as a
draft before it is created**, for two or three cards too (QA's rule since that
day). And "Seen" holds only what was read or run; reasoning goes under "Not
known".

## A round's leftovers (0.20.3, 2026-12-27)

- Five cards from nine backlog lines and QA's notes. Findings with one cure
  share a card. Three known limits were left in the round's record "on no
  card", and had to be found again a day later: a limit gets a card too, in
  Defer.
- QA's finding numbers (H2, L2) mean nothing to a later reader: the card says
  the finding, and cites the PR beside the number.
- **"Can this card move to Done?"** is answered from the card's own "Done
  when" list, line by line, against the round's record: met, ruled out by
  costmo (his words), or not shown and on which card. His cards are moved by
  him, or on his word.

- **A leftover filed in Backlog under the round's epic keeps that epic
  open** (OR-216 under OR-204). Say so to costmo when filing it, and offer
  Defer.

## A round's cards, start to finish (0.20.6, 2026-12-29; QA's steps)

1. The scope is the epic's children, read by JQL (`parent = OR-<epic>`).
2. Each card's "Done when" goes into the brief of the reader who checks it.
3. Passed QA at QA's PASS.
4. When production is read back: one comment with the proof, then Done. A
   phone card: when the update is submitted ("Who moves a card").
5. A JQL read-back of the round's keys: every one is where it should be.

## An epic the Lead works through: what goes on a card, and when (0.20.10)

costmo, 2026-12-31: "Please keep the Jira cards and statuses up to date as
work progresses so that it can be followed easily". Each of these is one
comment, written by the Lead the minute it is true:

1. **The start**, with the move to In Progress: who has it, and anything on
   the card that today's code says differently.
2. **Each item of a card that has several** (OR-183 had four), as it ends.
3. **Needs QA**: what changed, the branch and commit, what ran with its
   result, and what was not tested.
4. **The commit, when it came later.** costmo commits when he chooses, so a
   card often reaches Needs QA first. Write "commit to follow", keep those
   cards in the plan's table, and add the sha once GitHub has it. Before
   "ready for QA", read the newest comment of every card for one.
5. **A figure that was wrong** is corrected in a new comment that names the
   old one. The old comment stays.

An item whose **work** cannot be finished gets a comment with the reason and
its card goes back to To Do; one that only waits for a reading does not
("Where", To Do). A new finding is a Backlog card under the epic it belongs
to, with the reason it was not fixed in the round.

## The read-back

```
project = "OR" AND labels = backlog-import                         (count)
project = "OR" AND labels = backlog-import AND status = "To Do"    (none)
project = "OR" AND labels = backlog-import AND fixVersion is not EMPTY   (none)
project = "OR" AND status = Backlog AND issuetype not in (Epic, Subtask) AND parent is EMPTY   (none)
project = "OR" AND status = Defer AND issuetype != Subtask AND parent is not EMPTY   (none)
```

Plus a line-to-card map for the source file, every line with exactly one
card, and what was left out and why (the first copy left out the two lines
he had marked DROP on 12-21 and the won't-do list).

## The tools' traps

- `project = OR` is a JQL syntax error: the key is the word OR. Write
  `project = "OR"`.
- `comment is not EMPTY` is not JQL. Ask for the `comment` field with
  `view: "evidence"`: ten cards' comments come in one call.
- A search's compact view returns no description, even when `fields` asks
  for it. Add `view: "evidence"`, in a search as in `getJiraIssue`.
- `getJiraIssue`'s compact view returns neither `parent` nor `fixVersions`.
  Read both by a search with `view: "evidence"`.
- `editJiraIssue` answers with the whole card every time, so twenty label
  edits cost twenty cards of reading. Get labels right at create.
- Labels are set whole: send the full list, not the one to add.
- Changing one sentence means sending the whole description back.
- Jira's markdown read-back escapes brackets (`\[Core\]`); write them plain.
- A new card lands in To Do whatever is asked; the move is a second call.
- `searchResultMode: "count"` gives the total without the rows.
- A search gives 100 rows at most. For the rest, ask again with
  `AND key > OR-<last key>`; it is shorter than the page token.
- Thirty cards with descriptions are about 50 KB and land in a file instead
  of the answer: read that file with a script, or ask for ten at a time.
- When cards are sorted into groups, check with a few lines of Python that
  each open card is in exactly one, before the list goes to anybody.
- Read a card's number from Jira before writing it in code, a test's name or a
  patch. Numbers guessed as "the next two" were two other cards (0.20.7).
- A card moved to Defer leaves its epic in a second call: `editJiraIssue`
  with `fields: [{"name": "Parent", "value": null}]`. The move alone keeps
  the parent, and the epic then never closes (0.20.9: OR-257 to 259).
- `listJiraIssueComments` with `orderBy: "-created"` and `maxResults: 1`
  reads a card's newest comment without the card.
