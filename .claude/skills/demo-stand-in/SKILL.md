---
name: demo-stand-in
description: The scripted stand-in Claude Code that marketing's demo recorder runs the real app on (scripts/demo-agent/, core's piece of it) — how it is installed, seeded and checked, how to check a new demo.json, and what each fault seen on footage turned out to be. Use when the marketing floor (tool-developer, orchestratinator-desktop-dev, content-and-copy, brand-qa-reviewer) brings a recording problem to core, when a change reaches what the stand-in mimics (stream-JSON, the protocol probe, transcripts, MCP sessions), and before answering "is that what real users see?" about a frame of demo footage.
---

# The demo stand-in

Marketing records the real desktop app from made-up data that "presents as
real" (costmo's ruling, 2026-12-18: what real people would see and do counts
as real). The recorder is tool-developer's. The Orchestratinator shots (its
setup, reset, seating and shot scripts) are orchestratinator-desktop-dev's.
The words are content-and-copy's, in one `demo.json`, and brand-qa-reviewer
passes them. **Core's piece is the Claude Code every desk runs:**
`scripts/demo-agent/`, a scripted stand-in that speaks stream-JSON as the
host reads it. README.md there has the demo.json format. Step 6's footage was
final on 2026-12-18, at take 6 (board room 110, messages 14157–14379).

```
. scripts/node-floor.sh
node scripts/demo-agent/check.mjs                 # its check: green, ~1 min, own board on 8964, scratch HOME
node scripts/demo-agent/dry-run.mjs <demo.json>   # a whole script on a scratch board (8965), ~5 min
node scripts/demo-agent/install.mjs <dir> <demo.json>              # what the rig runs
node scripts/demo-agent/seed-canary.mjs <app's host dir> <ORCH_HOST_CONFIG> <version>
```

No suite runs check.mjs. Run it whenever a change reaches what it mimics
(docs/agents/which-suites.md has the row). A row in it that is meant to prove
a fix gets a mutant: the "connected" row only went red once the scratch
board's idle sweep was cut to 3 s (`SESSION_TTL_MINUTES=0.05`), because
15 minutes hides a missing stream.

## What each fault on footage turned out to be

Read the frame, then the board, before naming a cause. Half of these were
not the stand-in.

| Seen on footage | Cause | Where it was fixed |
|---|---|---|
| "Claude Code … N of 33 checks differ" banner | the suites' stand-in fails the probe | claude.cjs answers every probe message as Claude Code does: every row (33 since 0.20.7, with `generate_session_title`) against the real `probeClaude` |
| "ECHO:…" | the same stand-in | scripted turns, a fallback, never ECHO |
| a "host · … checked with the floor's protocol probe" line in every chat | real: once per desk per new Claude Code version, and every take is a fresh profile | `seed-canary.mjs` keeps the result under the **app's own** host's `PROBE_REV` |
| the app waits 60 s at launch | `claude plugin list --json` unanswered | claude.cjs records what `plugin install` was asked for, and lists it |
| "Sign in to Claude" after the reopen, under load ~390 | Node's start missed the app's 20 s sign-in check | the wrapper answers `auth status` and `--version` in sh |
| a desk's bind fails: "rescan did not find the desk" | the app sets `CLAUDE_CONFIG_DIR`, and the stand-in wrote `$HOME/.claude.json` | claude.cjs uses the config dir for .claude.json, the roster and transcripts, as Claude Code does |
| "never called an MCP tool", "no agents seen yet" | the stand-in never called its board | `whoami` at its first message |
| "12 agents · 0 connected", all OFFLINE | calls only, so the board swept the idle sessions | claude.cjs holds the MCP GET stream open for its life |
| "0 connected", all RECENT, right after the reopen shot | **real**: a quit ends every desk's Claude Code, and a desk sleeps until a message or Open wakes it | the rig wakes the desks off camera (desktop-dev's shots.mjs) |
| a meeting full of "On it." | each room notice reached every desk as a message | a message that is wholly one `<tag>…</tag>` block gets no reply; `"fallback": []` for a desk that should stay quiet |
| Needs you never empties ("A task · …") | **real**: an open task assigned to a desk is a Needs you item | in the data: each assignee claims its own task |
| the floor scrolls ~68 px when a chat opens | the rig's `scrollIntoView({block:'center'})` before each click | in the rig: `block:'nearest'`. Not a floor bug: nothing scrolled on the real page at four sizes |
| an off-camera answer refused, so send_file never ran | the answer route takes options by number | in the rig: `[{choose:[n]}]` |

## Things to know before changing it

- The host gives its Claude Codes a person's environment, not its own
  (`windowEnv`). So the script is found **beside claude.cjs**, not through a
  variable, and the app's `CLAUDE_CONFIG_DIR` does arrive.
- A permit step runs its own command once it's allowed, so a following tool
  step with the same command runs it twice.
- A turn is used once, kept in `demo-agent-state.json`. A quit and reopen
  carries on; it does not play turn one again.
- send_file needs a host to read the file. On a board with no host it answers
  `no_host`, so only a run in the app proves it.
- check.mjs gives its scratch board a key of its own. Without one, the repo's
  `.env` token locks it, and every board call reads "Unauthorized".
- Two product notes brand-qa raised for costmo's batch, through orchestrator.
  Neither is started, and core does not start them unasked:
  - drop the probe line when the check passes;
  - keep room and lead notices out of what the person reads.
