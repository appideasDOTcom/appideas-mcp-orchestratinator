# The demo stand-in Claude Code

A Claude Code for demo recordings. The app or a host runs it in place of
`claude`, and each desk plays the words a script gives it. The floor, Needs
you, the meeting rooms and the board are the real app's, fed by made-up data,
with no model and nothing private on screen.

```
node scripts/demo-agent/install.mjs <dir> [demo.json]   # writes <dir>/claude, claude.cjs, demo.json; prints <dir>/claude
node scripts/demo-agent/seed-canary.mjs <host dir> <host config file> <version>   # no first-run probe line
node scripts/demo-agent/dry-run.mjs <demo.json>         # plays a whole script on a scratch board, ~5 min
node scripts/demo-agent/check.mjs                       # its own check, under a scratch HOME (Node 24: . scripts/node-floor.sh)
```

Point the app's (or host's) Claude Code at `<dir>/claude`, and run it under a
scratch HOME or config directory. It writes what Claude Code writes under
`~/.claude`, or `CLAUDE_CONFIG_DIR` when that is set: the roster, transcripts
and local MCP entries. It also writes `demo-agent-state.json`, which records
which turn each desk is on.

Before the app starts, run `seed-canary.mjs` with the app's own bundled host
folder, the `ORCH_HOST_CONFIG` file the app gives its host, and the version in
the installed demo.json. Otherwise the host checks the stand-in on first
launch (it passes every row) and writes a "host" line saying so into every
desk's chat.

`dry-run.mjs` reports any board call the board refuses, a task closed before
it was opened, a turn that never ends, ECHO, and any task left open for a
desk (that one is a Needs you item, so the last shot could never reach
"Nobody needs you"). It plays turns in rounds, not in the shots' order.
send_file needs the app's host, so the dry run reports it and does not count
it as a fault.

The skill **demo-stand-in** lists every fault seen on footage, with its cause.

## What it does with no script

- Passes the host's protocol check (`host/canary.js`, every row), so the floor
  shows no "checks differ" banner.
- Answers `--version`, `auth`, `agents`, `stop`, `mcp add/remove/list` and
  every `plugin …` at once. `plugin list --json` reads back what `plugin
  install` added. The wrapper answers `--version` and `auth status` in sh,
  before Node starts, so the app's 20 s sign-in check is met under any load.
- Stays silent on the board's own notices: a message that is wholly one
  tagged block, such as a meeting room's enter note or a lead change.
- Holds its board's MCP stream open for as long as it runs, as Claude Code
  does, so the board counts the desk as connected. It calls `whoami` at its
  first message, so the board has it as an agent that has called a tool.
- Never says "ECHO". A desk with no script says "On it.".

## demo.json

One file. Desks are keyed by their folder's name, the last part of the path.

```jsonc
{
  "claude_version": "auto",     // what the floor shows; "auto" = the claude on PATH when install.mjs runs
  "model": "claude-opus-5-5",
  "desks": {
    "billing-api": {
      "history": [ ... ],       // written once into the desk's conversation, before its first turn
      "turns":   [ ... ],       // one per message the desk gets
      "fallback": ["On it."]    // a message no turn takes; [] = say nothing
    }
  }
}
```

**history**: `{ "at", "you", "tools": [step…], "say": [lines], "reply" }`.
`at` is a date, or relative to the moment the desk first starts: `"-2d 09:05"`
(two days ago at 09:05 local time), `"-3h"`, `"-45m"`. Use relative times so
a recording made months later still shows recent work.

**turns**: `{ "when", "steps": [step…], "reply", "mid" }`. A message takes
the first unused turn whose `when` words it contains (case-insensitive). If
none matches, it takes the first unused turn that has no `when`. Each turn
plays once, even across a quit and reopen. `reply` is the turn's last words:
`{Header}` there is that question's answer, and `{answers}` is all of them.
`mid` is added to the reply if a message arrived during the turn. A turn with
no steps and no reply ends without a word.

**steps**, each paced as written (`ms`), or by length for words:

| Step | What the floor shows |
|---|---|
| `{ "say": "…" }` | a line from the agent |
| `{ "tool": "Bash", "command": "…", "ms": 6000, "output": "…" }` | a tool run; the desk reads working. Also Read, Edit, Write, Grep, Glob, WebFetch… with their usual field (`file_path`, `pattern`, `url`) |
| `{ "permit": { "tool", "command", "description", "ms", "output" }, "denied": "…" }` | a permission in Needs you. Allowed, it runs as the tool step would, so don't follow it with the same tool step. Denied, the turn ends with `denied`'s words |
| `{ "ask": [ { "header", "question", "options": ["A", "B"] } ], "denied": "…" }` | a question in Needs you |
| `{ "board": "<tool>", "args": { … }, "content": "…" }` | a real call to the board's tool (`send_message`, `open_task`, `complete_task`, `claim_task`, `set_status`, `send_file`), drawn as the agent's tool line. For `send_file`, `content` is written to `args.path` in the folder first. For `complete_task` and `claim_task`, `args.title` finds the task's id |
| `{ "wait": 2000 }` | a pause |

`example.json` uses every step type.
