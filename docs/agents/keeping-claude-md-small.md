# Keeping CLAUDE.md small

For any agent, in any repo. How to split a CLAUDE.md that has grown, and how to
work so that it does not need doing again. Asked for by costmo on 2026-12-14,
after his 5-hour limit read 28% before any work was done.

## Why it matters

Claude Code sends CLAUDE.md with **every request of every session** in its
folder. Nothing about a session is cheaper to fix, and nothing costs more when
it is left. Measured that day from the transcripts:

| | CLAUDE.md | Tokens, about |
|---|---|---|
| core, before | 518 KB | 190,000 |
| core, after | under 40 KB | 14,000 |
| mobile, desktop, service, before | 305, 156, 105 KB | 110,000, 57,000, 39,000 |

- In core it was about half of what a session cost. What the agents wrote was
  12% of usage, so a lower model or effort was never the fix.
- It is paid again in full when the cache is cold: a new session, an hour
  idle, or a switch of account.
- A file that long is also followed less well. The rule that matters is one
  line in thousands.

**It is also why agents compacted early.** costmo saw auto-compact (set at
400,000) come soon after work started. Every auto-compact from 12-08 to 12-14,
read from the transcripts, medians:

| Repo | CLAUDE.md | Starts at | Auto-compacts after |
|---|---|---|---|
| QA | 0.4 KB | 30,000 tokens | 245 requests, 68 min |
| desktop | 156 KB | 221,000 | 186 requests, 52 min |
| mobile | 305 KB | 185,000 | 114 requests, 28 min |
| core | 518 KB | 231,000 | 150 requests, 31 min |

CLAUDE.md is loaded again after a compact, so core came back from one at about
220,000, with half the room already gone, and compacted again. The ones that
came within 10 minutes (10 of 63) were all old conversations picked up at
300,000 or more: that part is the resuming, not the file.

After the split a new session in core opened at 39,000 tokens, where it had
been 213,000 (the second figure includes the board's tools and memory). A new
Claude Code, asked to plan five changes, found the ruling or the trap in all
five from the index.

Nobody decided on 518 KB. Each round added its record, and each addition was
reasonable.

## What belongs in CLAUDE.md

One question: **would a session working on something else entirely need this?**

| Keep in CLAUDE.md | Goes in a note |
|---|---|
| What must never be done here, and where the live system is | How a subsystem works and why |
| How costmo wants work done | What a round did, measured and got wrong |
| Rules that cut across the code, one or two lines each, with the note named | The story behind a rule |
| Rulings not to propose again, one line each, with the note named | The ruling's alternatives and his words |
| The index: before touching *this*, read *that* | Everything the index points to |

Some things belong in neither: what the code, a comment beside it, git or the
backlog already says.

These are also loaded without being asked for, so the same question applies:
- **`@path` imports in CLAUDE.md** are expanded into it. They save nothing.
  Name the file in backticks, or link it.
- **A CLAUDE.md in a parent folder**, and `~/.claude/CLAUDE.md`.
- **Your memory's `MEMORY.md`**: one short line a memory. The fact is in its
  own file.
- **Each skill's `description`**: what it does and when to use it. The rest is
  in the body, which loads only when the skill is used.

- **Files your CLAUDE.md tells every session to read first.** A 400-byte
  CLAUDE.md that opens with "read AGENTS.md, then these three" costs whatever
  those hold. Split them the same way.

## Splitting one that has grown

Do it in a **new session with nothing else in hand**: you need the whole file
once, and you should not carry it on into other work. About an hour.

1. **Copy the old file** somewhere outside the repo.
2. **Read what cites it**: `command grep -rn "CLAUDE.md" .` Code comments and
   skills usually cite a section by its title. Keep every title word for word
   and they all still resolve with one grep.
3. **Move, do not summarize.** Whole sections go into `docs/agents/` with a
   script that takes line ranges and checks that each line is used exactly
   once. Subject notes by subject (`host.md`, `meeting-rooms.md`), a round's
   record as `rounds/<version>.md`. Fix relative links for the new folder.
   Over about 30 KB, look for a place to divide a note.
4. **Write the new CLAUDE.md**: the sections that pass the question above,
   kept as they were; then the index table, by file or area; then the
   cross-cutting rules and the rulings, a line or two each. Read every moved
   section for these. Search it for "never", "do not" and "ruled", because a
   rule left inside a round's story is one the next agent will break.
5. **Prove nothing was lost**, from this repo:
   `node scripts/notes-check.mjs <your repo> --proof <the old copy>`. It names
   every old line found in neither place. Only lines you changed on purpose
   should be there.
6. **Check the result**: `node scripts/notes-check.mjs <your repo>` holds the
   size, that every note is named, and that every name has a note.
7. **Test it as a stranger.** In a copy, ask a new Claude Code (`claude -p`,
   read-only) what it would read before three real changes, and one thing that
   was ruled against. A wrong answer is a row to fix in the index.
8. **Fix whatever tells agents to write into CLAUDE.md**: skills, memory,
   checklists. Left alone, they grow it back.

Leave it in the tree for costmo to review. If the repo is public, the notes
are as public as the CLAUDE.md they came from: move, and add nothing private.

## Keeping it small

- **A round's record is a new file**, `docs/agents/rounds/<version>.md`,
  written at the round's end. It adds nothing to CLAUDE.md by itself.
- **A rule that outlives the round goes in the subject's note**, at the place
  somebody changing that code will read, in the same sitting. Then the round's
  file can be left alone for good.
- **Correct a note where it is wrong.** Do not add a later paragraph that
  reverses an earlier one: the reader pays for both and may stop at the first.
- **Adding to CLAUDE.md is the exception.** Ask the question above first. One
  or two lines, with the note named, and look for a line it replaces.
- **A new note gets its row in the index the same minute.** A note nobody is
  pointed to does not exist.
- **A suite holds it.** `test/smoke.mjs` here fails when CLAUDE.md passes
  50,000 bytes or a note is not named. Add the same to your own suite: one
  row that runs `notes-check.mjs`, or the same two tests in your language.
  When it goes red, move something out. Do not raise the number.

That last one is what makes this maintenance rare. The habits above slip, and a
red suite does not.

## The rest of a session's cost

- **Start a new session for new work**, and each morning. Resuming
  yesterday's conversation sends all of it again at full price; a new session
  with a good index costs a fraction. Keep a conversation only while you are
  in the middle of something it alone holds.
- **Before a session ends, write down what it knows** (the round's file, the
  backlog, a memory), so the next one does not need the conversation.
- **A helper starts from nothing and loads its own context**: 59% of what QA's
  helpers cost was that. Give one a narrow brief and the files to read, and do
  not start several that each read the same ones.
- **Read the part of a file you need**, and send long output to a file and
  grep it. What is read stays in the conversation and is sent again with every
  request after it.
