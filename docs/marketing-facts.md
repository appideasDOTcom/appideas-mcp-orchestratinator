# Marketing facts

What the landing page may say about the orchestratinator, checked against the
code. Every fact names the file and line that holds it, at commit `b0f2674`
(0.20.12 as merged and tagged, 2027-01-02;
first written at `0ce4f1e`, 2026-10-17;
re-anchored at `c6f9474` on 2026-11-02 — sixteen references had moved, none
had changed — at `8f4a703` on 2026-11-03 — six moved and one was placed by
hand, the hook door's host check, which now sits under the Decided 6 wake;
none changed — and again here for issue #20: nine moved and two were placed
by hand, the schema and the backup list, which both grew by `desk_flags`;
the version and the stored-tables facts changed, nothing else — and once
more at `e2df53f`, the PR #30 fix: four moved, none placed by hand, none
changed — and at `cc52a23` for issues #9/#10/#15: twenty-seven moved and
five placed by hand (the hooks list, the hook's payload block and the
hook-content block, which grew; the transcript reader, whose context line
was rewritten); the version, the events, what the plugin sends and the
floor's per-desk table changed in substance — at `46d57a6`, the three
hand-test fixes after the 0.10.9 deploy: twenty-six moved, none placed by
hand; the per-desk rows for a compaction and for a command changed in
substance — and at `9ca6772` for issues #24 and #18: nineteen moved, none
placed by hand; the version changed and one per-desk row was added, moving
a desk from its nameplate card — and at `0acf764` for issue #5 steps 1–2,
0.10.11: six moved and one placed by hand, the host's one `fetch`, which
now sits inside `request()`'s failure handling; the version changed,
nothing else — and at `08a0641` for issue #5 step 3, 0.10.12: one moved,
the `POST /mcp` route, below the board's new hold and slow-request lines;
none placed by hand; the version changed, nothing else — and at `4d742bb`
for the poll time limit (task 264): five moved in src/ui/floor.js, below
its new POLL_TIMEOUT_MS; none placed by hand, none changed — and at
`3a57e39` for issue #23, bulk selection, 0.10.16: fifteen moved, none placed
by hand; the version changed and one per-desk row was added, acting on
several desks at once — and at `ef56655` for 0.10.17 to 0.12.0 (issues
#11, #13, #19, #37, #40, #43, #44, #46): forty-two moved and ten placed by
hand (the seven `src/tools.js` tool lines, twelve lower under
`send_message`'s meeting-room containment; the compose file, which grew; the
no-Docker block in internals.md; the host's permission block). In
substance: the version, the plugin's hook count (it said eight beside a
list of twelve), `send_message`'s line, what the server stores, and **what
leaves the machine** — the update check (#40) contacts GitHub, so "the
server makes no outbound connections" no longer holds and section 4 says
what does. Rows added for popouts, meeting rooms and updating from the
page — and at `56d04eb`, the 0.12.2 bump: none moved, the version
changed, nothing else — and at `5dae536` for the 0.12.3 bump that follows it:
none moved, the version changed, nothing else — and at `d5c391b` for 0.12.4
to 0.12.7 (QA, PR #55 finding 3), in two steps: to the PR's head `1cb1eb2`,
fifty-two moved and three placed by hand, then twelve more moved to
`d5c391b`, which answers the review in `host/window.js` and
`src/ui/floor.js`.
Two are blocks that grew, the host's permission block and the hook's
`reduceToolInput`. The third is the model and effort row, which cited
`pick()`, the picker driver 0.12.7 removes; it now cites the two places the
window's own line is read, `switchedTo` and the receipt for the two
commands. The version changed; that row's wording was already 0.12.7's
— and at `9448dc8` for 0.12.8 and PR #56's first round: seven moved and
one placed by hand, the page's `deskRows`, whose signature changed. Two
facts changed in substance: the version, and the empty-desk line, because
a desk in a meeting is drawn in its box whatever it reads — and at
`9a344f5` for 0.12.9 and the round that answered QA's review of PR #57:
forty-eight moved and seventeen placed by hand. The hand-placed ones are
the eleven `src/tools.js` lines, which all sit lower under `addressed()`;
the move's reopen line in `host/index.js`, which was rewritten and says
the same; the schema block, which grew by `desk_twins`; and the four
`src/db.js` lines of the meeting-room row, a list the script leaves whole
when one of its lines repeats. Three facts changed in substance: the
version, what the server stores (`desk_twins`), and one row added, an
agent with several sessions. No network call was added: a second desk's
binding file is written by the host on its own disk — and at `c26d3db`
for the rounds after QA's close of PR #57, which changed `host/window.js`
alone: eleven moved, none placed by hand. One fact gained a sentence, the
host's: it types into, and closes, only the windows of its own tmux
session, which it names exactly. The version is unchanged — and at
`d108f3f` for 0.12.9 to 0.15.0, where the tmux window layer was replaced
by a Claude Code process per desk spoken to as stream-JSON
(`host/window.js` is gone; `host/agent.js`, `host/desk.js` and
`host/claude.js` hold what it did): forty-two moved and forty-five placed
by hand or rewritten. Every `host/window.js` reference now cites
`host/claude.js`, `host/desk.js` or `host/agent.js`; the ten `src/tools.js`
lines sit lower under `send_message`'s empty-body refusal and
`poll_messages`' `since_ahead`; the schema block grew by `room_told`; the
meeting-room row's four `src/db.js` lines were placed as a list. In
substance: the version (0.15.0, protocol 2); the host's paragraph and its
requirements (a process per desk, no tmux, Node 24, no longer typing into
or reading a screen); the per-desk rows for prompts, answers, compaction,
model and effort, slash commands, the bell, typing, and the two handoffs
(Open in tmux is gone); the hook's `node` fallback; the host's OS line,
which now names the Windows installer and dialog as present and not
claimed; what the plugin sends (a subagent's id), what the host sends
(the ask, and what a registration carries), what the server stores
(`room_told`, attachments staged an hour); and section 4 gained the
desks' own Claude Code and Sign in, the attachment fetch and the update's
`/health` read, all to the same board or Claude Code's own — and at
`86d4e65` for 0.15.0 to 0.19.11 (by way of `0ee631b`, 0.19.10, from which
one more moved, in `src/db.js`): fifty-three moved, and the forty-five
the script left unsure were placed by hand (the `src/tools.js` lines, the
schema, which grew by nine tables and now has a second block,
`BACKUP_TABLES`, the `ask` and `PermissionRequest` cases, the handoffs,
`readTranscript`, `register()`, the desk's `ensure`, commands and send),
with the Linux openers, which the script moved wrongly because they had
been cited for 0.18.2's tree. In substance: the version; eleven tools
(`send_file`); what the server stores and the twelve tables a backup
carries; section 4's sharing, phone and file transfer; the Windows host's
measurement; the two window-layer texts, which no longer say it; rows for
Needs you, Autopilot, a meeting's Lead, several prompts at once, files,
sharing and guests; section 6's install path; and section 7, read again
against the README, with the claims it makes since 0.15.0) — and at
`aa448e7`, 0.19.11 as released: seventy-four moved and seven were placed
by hand (`hostAway` with `deliverable()`, `markNeeds`, the move's two
lines, `leadReroute`, the attribution pair, the host's file route, and
the Linux dialog's comment, which was rewritten). In substance: the
version and its tag, and a source host on Linux, which now opens a folder
dialog through zenity where there is one. Section 4 read against the
diff: no new outbound call, nothing new stored — and at `b0f2674`,
0.20.12 as released (2027-01-02), for 0.19.12 to 0.20.12: ninety-eight
moved, and the forty-two the script left unsure were placed by hand (the
eight `src/tools.js` lines, `send_message`'s now under `registerTool`;
the schema and `BACKUP_TABLES`, which both grew by three tables; the
host's requests to the board, which all go through `askBoard` now; the
`ask` case, `markNeeds`, `leadReroute`, the push summary, Autopilot's
block and `autopilotDue`, the attribution pair, the file route and the
room's unread query; `readTranscript`, `register()`, the desk's answer
and send, the move's pair, the handoffs and the Linux openers; and the
seven add-on references, which had been cited for 0.20's own trees). In
substance: the version and its tag; what the server stores (`addons`,
`work_spans`, `addon_store`) and the fifteen tables a backup carries;
and what the host sends, which gained what a turn used and when a usage
limit resets. Section 4 read against the diff: no outbound call it does
not already name.
Cite
this file; do not restate a fact from memory or from the README. Where a
claim did not hold, it is narrowed here or marked **not claimed**. Where the
answer is not this repo's to give, it says whose it is.

Line numbers are for `b0f2674`. A later commit may move them; the file names
will not. `npm run reanchor-facts <old-sha> <new-sha> -- --write` moves every
reference whose line is found once at the new commit and lists the rest.

## 1. The three parts, and where each runs

**The server.** A Node process serving MCP over Streamable HTTP at `/mcp`
and the dashboard page at `/`, with SQLite underneath. Shipped as one Docker
container; `src/` is baked into the image and the database lives in a named
volume. Runs anywhere Docker runs. Without Docker it runs as `npm start` on
Node 24, the major the image ships (better-sqlite3 13 needs Node-API 10).

- Docker: `Dockerfile:1` (`node:24-bookworm-slim`), `docker-compose.yml:1-44`.
- Transport and tools: `src/server.js:576` (`POST /mcp`), `src/tools.js:89`.
- Node floor: `package.json` `engines.node` `>=24` (the board's image and the
  release gate's major), `src/node-floor.js`; `docs/internals.md`, "Run
  locally without Docker", for the no-Docker path.
- Dashboard and floor pages: `src/ui/index.html`, `src/ui/app.js`,
  `src/ui/floor.js`.

**The plugin.** A Claude Code plugin named `orchestratinator-floor`, served
from this repo's own marketplace. It is only hooks: twelve Claude Code hook
events, each running one detached Node script that posts the session's state
to the server. It has no UI and no settings. There is **no VS Code extension
of our own**; "VS Code" here means Claude Code's own VS Code extension, which
shares plugin installs with the terminal `claude`. One install covers both.

- Manifest: `plugin/.claude-plugin/plugin.json`; marketplace
  `.claude-plugin/marketplace.json:9-16` (`source: ./plugin`).
- The twelve events: `plugin/hooks/hooks.json:4-135` — SessionStart,
  SessionEnd, UserPromptSubmit, PreToolUse, PermissionRequest, Notification,
  Stop, StopFailure, PreCompact, PostCompact, PreModelSwitch,
  PostModelSwitch. All twelve run the identical command line.
- The reporter: `plugin/hooks/report.mjs`. Identity is read from the repo's
  own `.mcp.json` or Claude Code's local-scope entry, never configured
  (`report.mjs:25-29`, `report.mjs:149-194`).
- OS: the hook line is POSIX shell plus a `node`: the Node the desktop app
  keeps a link to at `~/.orchestratinator/bin/node` when it is there (since
  0.18.2), else the one on PATH; with neither the hook does nothing
  (`hooks.json:9`). Measured on macOS, and on Windows, where Claude Code
  runs hooks under Git Bash and `test:plugin` runs
  (`docs/agents/windows.md:277-282`). Linux is expected to work and is
  **not measured**.

**The host.** A Node service on each workstation that runs each desk's
Claude Code as a process of its own and speaks to it as data, through
Claude Code's programmatic interface (stream-JSON in and out): a message
goes in as a record and counts as delivered when Claude Code says it has
taken it (its receipt names the record), and a permission or a question comes out as a request the floor
answers. Nothing is read off a screen and no keys are typed; there is no
tmux (since 0.15.0). It tails each conversation's transcript to the
server, and does what the floor asks: deliver a message, answer a prompt,
stop a turn, start a desk's Claude Code, hand the conversation to the
editor or a terminal. It has no npm dependencies. It only ever reaches
out; the server never connects to a workstation and nothing on the
workstation listens. A desk's Claude Code is started only while no other
Claude Code holds its conversation: one an editor or a terminal of the
operator's own holds is refused, naming its process, and the desk reads
as held outside the floor (`host/desk.js:258-291, 994-995`).

- What a desk's process is, and the protocol: `host/agent.js:1-38`, the
  command line `host/agent.js:73-93`; one desk: `host/desk.js:1-15`.
- The reach-out rule: `host/index.js:25-27`.
- Zero dependencies: `host/package.json` (`"dependencies": {}`),
  `host/install.sh:108-111`.
- Requirements enforced by the installer: a Node 24 (`host/install.sh:75-77`,
  `host/node.sh:19-38`) and a `claude` on PATH (`host/install.sh:78`). No
  tmux.
- **OS: macOS.** The installer writes a LaunchAgent (`host/install.sh:6, 25`).
  "Open in VS Code" uses macOS `open -a` (`host/claude.js:1057`); "Open in
  Claude" drives Terminal.app or iTerm through `osascript`
  (`host/claude.js:1364-1388, 1482`); the folder dialog has a macOS backend
  (`host/dialog.js:1-41, 297`). The tree also carries a Windows installer
  (Task Scheduler, `host/install.ps1:1-35`), a Windows folder dialog
  (`host/dialog.js:42-63, 298`) and Windows Terminal for Open in Claude
  (`host/claude.js:1460-1476`), measured on one PC on the window layer before
  0.15.0, and on the process layer since 0.15.2 (below). A source install's host on Linux
  opens a native folder dialog through zenity when zenity is on its PATH
  and it has a display (`host/dialog.js:65-130`, since 0.19.11; with no
  zenity, as on stock Kubuntu and Fedora, the page draws its own list),
  and has no installer. **Since 0.18.2 (2026-12-10) the desktop app
  ships for Linux** (an AppImage, arm64 and x64; the desktop repo's
  `docs/plan/phase-5-windows-linux.md`). Its host asks the app for the
  folder dialog (`ORCH_FOLDER_DIALOG=parent`), and Open in Claude and Open
  in VS Code have Linux openers (`host/claude.js:1076-1097, 1256-1347`),
  measured on Ubuntu 26.04, Kubuntu 26.04 and Fedora Workstation VMs
  (**linux-vms**, `handoff-walk.sh`). The app was walked there on a real
  Claude Code: New Team, a first message, a permission, a question, and
  Open in Claude.
  **Since 0.15.2 (2026-11-24) the desktop app ships for Windows**, and its
  host was walked there on a real PC: install, Take a desk, a message, a
  permission, a question, attachments, the tray and an update (the desktop
  repo's rounds, board msgs 4321, 4326, 4332, 4340, 4360). Not walked on
  Windows: Claude Code's automatic install by the app (msg 4589). **Open in
  Claude was walked there in 0.18.6** (2026-12-12, desktop-windows, board msg
  10774): from the packaged app, Windows Terminal came to the front on the
  desk's conversation. **Open in VS Code was walked on Windows in 0.18.6**
  (2026-12-12, desktop-windows on a real PC, board msgs 10737–10748): the
  packaged app's host runs VS Code's registered `vscode:` handler on the
  desk's folder and then the link (`openUrlWindows` in `host/claude.js`),
  VS Code came to the front, and a conversation begun in a terminal opened
  in it. **On every platform, VS Code opens only a conversation begun in VS
  Code or a terminal**: its Claude Code hides conversations begun by `claude
  -p`, which is every one begun on the floor, and since 0.18.6 the floor
  offers VS Code only where it opens (`editorOpens` in `host/claude.js`). Say "macOS, Windows and Linux"
  for the app; for the source install's host, macOS, with Windows as the tree's
  `install.ps1`; for the two handoffs (Open in VS Code, Open in Claude), all
  three; for the Claude Code install, macOS only.
- `host/package.json`'s `description` and the header of `host/index.js`
  (`host/index.js:1-27`) describe the process layer. tmux is named there
  only as the layer before 0.15.0, whose windows an upgrade ends
  (`ORCH_TMUX_SESSION`, `host/index.js:33`).

## 2. What the floor shows per desk, and which part each needs

The server's own state (MCP tables) needs neither plugin nor host. The plugin
adds *state* from inside the session. The host adds the full conversation and
every action that reaches a desk's Claude Code. The decider on the server is
one function, `deliverable()` (`src/floor.js:1374-1400`): no host, a host
offline or refused by the board, or the conversation open in another app (an
editor, or `claude` in a terminal) means nothing can be sent to it.

| Shown on the desk | Needs | Where |
| --- | --- | --- |
| Status word, detail line, age, TTL expiry | nothing beyond the MCP tools | `src/tools.js:127-148`, `src/agent-state.js:56-139` |
| Tray: unread, assigned, claimed counts; derived state when no status is set | nothing beyond the MCP tools | `src/agent-state.js:102-139, 223` |
| Needs-you badge and the "Needs you" list: every question, permission, nudge due and standing error, one list, oldest first | plugin (PermissionRequest / Notification hook sets `awaiting_kind`), or for a desk the host runs, the host's `ask` event; nudges and errors are the board's | `src/floor.js:3399-3450`, `src/floor.js:4986-5047`, `src/floor.js:5867-5892`, `src/floor.js:777-800`, `src/db.js:204-209` |
| Permission prompt text, the tool asking; several prompts at once on one desk (parallel tool calls, a subagent beside its parent) stand one behind another and are answered in turn, a subagent's naming it | plugin, or the host for a desk it runs (what Claude Code sent, as data) | `src/floor.js:3399-3414`, `src/floor.js:5031-5044`, `host/desk.js:586-597` |
| Approve / Deny / the question's own choices | host, and only when the floor holds the conversation: the answer goes back to Claude Code as data (allow, deny with the operator's reason, or a question's answers); a prompt asked in another app says to answer it in that app | `src/floor.js:5886-5891`, `src/ui/floor.js:6153, 6164-6165`, `host/index.js:2934-2953`, `host/desk.js:631-656` |
| Live conversation, partial: the typed prompt, the final reply, each tool call as it starts | plugin alone, used only when no host is tailing that desk | `src/floor.js:3169-3180, 3368-3389` |
| Live conversation, complete: every reply, every tool call, subagent turns labelled by description, injected context as labelled lines | host (reads Claude Code's transcript) | `host/claude.js:2324, 2266-2501` |
| The desk compacting, from its start to its end; a compaction the hooks never finish ends on the next prompt, turn or tool, and a `/compact` from the floor is said as it starts ("compacting") and as it ends ("Compacted", or the compaction's own result) | plugin (`PreCompact` / `PostCompact`) for the state; host for a `/compact` from the floor, from Claude Code's own status records, and the summary (drawn as a labelled context line) | `src/floor.js:3335-3344, 3254, 4748-4755`, `host/desk.js:456-460`, `host/claude.js:2432-2434` |
| The model and effort level, what was asked for beside what was confirmed; a change from the floor reaches Claude Code as its own control request, and the host also saves it as the default for new sessions on that machine (`model`, and that model's `effortLevel`, in Claude Code's `settings.json`), or says on the desk why it could not | plugin (`PreModelSwitch` / `PostModelSwitch`, `effort_level`); host (the control request's answer, the transcript's next reply) | `src/floor.js:3354-3366, 4776`, `host/desk.js:76-77, 749-755`, `host/claude.js:2621-2631` |
| A slash command from the composer, said as one line labelled `host` with what was typed and what happened ("/model opus — Set model to … and saved as your default for new sessions"): `/model` and `/effort` are control requests, `/btw` a side question answered on the desk, a bare `/mcp` reconnects the desk's tools, and anything else (`/compact`, `/clear`, `/cost`) goes as a message; after a `/clear` the desk follows the new conversation | host | `src/floor.js:264, 4721`, `host/desk.js:71-84, 743-760`, `host/agent.js:183` |
| Thinking, drawn as a thought bubble | host | `host/claude.js:2473-2474` |
| Service bell (nudge) | host; a desk whose Claude Code is not running has it started first, on its conversation | `src/floor.js:1576`, `src/ui/floor.js:1999-2016`, `host/desk.js:731` |
| Typing to a desk, Enter sends, stop interrupts; a message is delivered when Claude Code's receipt names it, and one sent while a turn runs is taken into that turn and shown as queued | host, floor-held | `src/floor.js:1386`, `host/index.js:2888, 2959`, `host/agent.js:161-171`, `host/desk.js:764-811` |
| Open in VS Code: the desk's Claude Code ends, then the conversation opens in the editor; offered only for a conversation VS Code can open, one begun in VS Code or a terminal | host (macOS, Windows, Linux) | `host/index.js:2974`, `host/claude.js:1038-1065` |
| Open in Claude: the desk's Claude Code ends, then a terminal of the operator's own opens on `claude --resume` of the conversation; what is said there still reaches the floor | host (macOS, Windows, Linux) | `host/index.js:3035-3053`, `host/claude.js:1459-1488` |
| Take a desk (bind a folder from the floor, no `.mcp.json` by hand) | host | `src/floor.js:8896`, `host/dialog.js` |
| Move an agent to another floor from its nameplate card — only the floor is picked, the desk's own folder and host do the rest; a move that ends the desk's running Claude Code opens a new conversation there, one with none running resumes its last; it lands on the new floor drawn, even a floor it left before | host | `src/floor.js:9299, 4230`, `src/ui/floor.js:723`, `host/index.js:1701, 1776` |
| Several desks at once: select desks on a room, check them, and nudge, mark read or hide them together — desks whose Claude Code is running are nudged before those that must start one, a desk that cannot be nudged is named with the reason, the selection closes itself once the action is sent, and a desk it did not reach is named on the room with the reason | host for the nudge; mark read and hide need nothing beyond the board | `src/ui/floor.js:4348, 3648, 3713, 12575` |
| A desk's chat in a window of its own (⧉): the whole panel, live, beside the floor, several at once on one shared stream; it follows its desk to another floor, survives a floor reload, and Re-attach brings it back with whatever was typed | host to send to it; reading needs only what the floor's panel needs | `src/ui/floor.js:8296`, `src/ui/floor.js:4926`, `src/ui/hub.js:1-20` |
| A meeting room: several desks of one floor in one window, one composer, `@names` at the start narrowing a message to some of them, each desk's delivery under the message, and while the room is open its desks' broadcasts reach the room and nobody else on the floor (a direct message still goes where it is addressed) | host for each desk's delivery; the containment is the board's | `src/ui/floor.js:9800, 7599, 7068`, `src/floor.js:10495, 10563`, `src/db.js:1246, 1619, 2015-2016, 3799` |
| One agent in several places at once: a second desk for it on another floor, or on its own floor under its name with a number (`qa-2`), each a session of its own in the same folder; a desk already in a meeting room joins a second room as another session, which closes when it is in no room and is made again by Resume; a second session starts with nothing unread, and a name another agent writes means the session in the writer's room | host, one that says it can seat a second desk in a folder | `src/floor.js:9272, 9525, 1788`, `host/index.js:1809`, `host/seats.js:1-12`, `src/db.js:498`, `src/tools.js:69` |
| Update from the page: the header says a newer build is on the followed branch (`main`, or `develop` in Settings); Update has the host beside the board fetch it, rebuild the server, update the plugin when its hooks changed and restart itself, and the page reloads onto it; refused in words for a dirty clone, another branch, local commits, or a host not under launchd; a host the desktop app runs, and a board it runs, are the app's to update: there the header's **Update available** says the app has downloaded its own update, and opens the app's Settings | host on the board's own machine, **macOS** (launchd restarts it) | `src/updates.js:1-34, 107-132, 158, 167`, `host/update.js:112-116` |
| Recent conversations, search, read a conversation whole | host | `host/history.js:1-29`, `host/index.js:3020-3027` |
| Tool calls on the plugin path carry only one descriptive field (command, path, pattern, description, prompt, url), clipped to 300 characters | plugin | `plugin/hooks/report.mjs:42, 353-381` |
| Autopilot (the board's word to agents is auto-nudge): for one agent, a team's agents or a meeting's, the board rings the bell when the agent has unread mail or an open task, once while it works, at most once per chosen interval (1, 5, 15, 30 or 60 minutes); nothing waiting, nothing sent; an agent stopped by a usage limit is sent nothing until the limit has reset, then one message to carry on, mail or no mail; kept across restarts | host for the nudge; the decision is the board's | `src/floor.js:974-1219`, `src/floor.js:1013, 1150-1172`, `src/floor.js:7858-7894`, `src/db.js:148` |
| A meeting's Lead: a question a member asks the operator with AskUserQuestion goes to the lead as a board message instead, and the lead asks the operator once; a permission is never passed on | host for the members' asks; the rerouting is the board's | `src/floor.js:2071`, `src/floor.js:4041-4059`, `src/floor.js:5024` |
| The permission mode a desk runs in: the one the person left the conversation in, else their settings' `defaultMode`, else `auto`, never Claude Code's `default` unasked; the board's own tools are allowed in the desk's folder, so they never ask | host | `host/desk.js:334-346`, `host/claude.js:1714-1738`, `host/mcp.js:422-435` |
| Several sessions of one agent in one folder are told of each other and how to coordinate on the board: say which files before changing them, and what changed after | host runs them; the notice is the board's | `src/floor.js:2342-2370` |
| An agent sends another a file (`send_file`), one file up to 100 MB, from its host to the receiving agent's computer, which may be a guest's | host on both computers | `src/tools.js:372-388`, `host/uploads.js:373, 441` |
| A guest (a person a building is shared with) sees only the floors in the buildings their card opens; anyone may message, nudge and meet a desk and answer its questions; a desk's permissions, stop, opening, moving, settings and face are its own operator's; a message from anyone but the desk's operator reaches the agent as "From <name>:" | the desktop app and the service carry the guest; the rules are the board's | `src/relay.js:142-173`, `src/floor.js:5576-5593`, `src/floor.js:5205-5210, 8693-8698` |
| Make a team from a template (six, from Software Development on), or with roles of your own, each agent in a new folder | host | `src/team-templates.json:1-7`, `src/team.js:174`, `src/floor.js:9090, 9119` |
| Sign in on a desk runs Claude Code's own `claude auth login` on that computer | host | `host/auth.js:1-24, 173` |

Two honest limits worth not contradicting on the page:

- Nothing is inferred from silence. A desk is drawn asking only because
  Claude Code raised a prompt, and Needs you lists besides that only mail
  or a task waiting for an agent and an error that stands
  (`src/floor.js:777-800`); a quiet desk is drawn quiet
  (`docs/operating.md`, "Nothing on the floor is inferred from silence";
  `src/agent-state.js:102-139`). Since 0.10.8 a desk with nothing live
  behind it — no session reporting, no host, or the host offline — is not
  drawn at all, and comes back on its own when something is; the storey
  still counts it in `N/M here` (`src/ui/floor.js:3314, 3336-3343`, issue #20).
  A desk whose host the board refused for its protocol is drawn, saying
  why it takes nothing (same line).
  The one exception is a desk in a meeting room, which stands in the
  meeting's box on the floor while the meeting lasts, empty or hidden
  (PR #56).
  Do not say "a desk for every agent": say every agent with something
  running has one.
- The floor is a live tail, not an archive: the newest 400 turns per desk
  (`TURN_RETENTION`, `src/db.js:1280`). History is read off the hosts'
  transcripts, not the server (`host/history.js`).

## 3. The eleven MCP tools

All eleven are registered in `src/tools.js` (`send_file` since 0.16.0,
given the board's file broker, which `src/server.js:688` always passes);
the one-liners below are from the descriptions in that file.

| Tool | One line | Line |
| --- | --- | --- |
| `whoami` | Report the channel and agent bound to this connection and who is present on the channel. | `src/tools.js:96` |
| `set_status` | Declare working / waiting / blocked / idle with a detail line and a TTL; shows on the dashboard, nothing reads it back. | `src/tools.js:127` |
| `send_message` | Post to the channel; omit `to` to broadcast, name an agent to direct-message. While the operator has the sender in a meeting room, a broadcast reaches only the room's other desks, and the reply names them. A message with no `body` is refused, not sent empty. | `src/tools.js:154-197` |
| `poll_messages` | Fetch messages addressed to you newer than `since`; returns a cursor. A `since` from another instance is said (`since_ahead`) and read from this board's own record instead. | `src/tools.js:199` |
| `set_contract` | Create or update a shared interface entry by key; bumps the version and records history. | `src/tools.js:251` |
| `get_contract` | Read one contract entry by key, or every entry on the channel. | `src/tools.js:268` |
| `open_task` | Open a task on the channel, optionally assigned to an agent. | `src/tools.js:288` |
| `list_tasks` | List tasks by status and/or mine; stale claims reopen on an actionable listing. | `src/tools.js:311` |
| `claim_task` | Claim an open task so others know you have it. | `src/tools.js:333` |
| `complete_task` | Mark a task done with an optional note. | `src/tools.js:349` |
| `send_file` | Send a file from your computer to another agent on your floor, whichever computer it runs on; it arrives as a message naming where the file is on that computer. One file, up to 100 MB. | `src/tools.js:372-388` |

Claim TTL defaults to 15 minutes (`docker-compose.yml:34`); status TTL to
900 seconds (`docker-compose.yml:36`, `src/tools.js:135-136`).

## 4. What leaves the machine

**Where it goes.** From the plugin and the host, everything goes to one
place: the server named in the repo's own binding (`url` in `.mcp.json`),
on the same origin as `/mcp`. The plugin posts to `<that origin>/api/ingest`
(`plugin/hooks/report.mjs:328-339, 437`); the host talks to
`<that origin>/api/host/*` (`host/index.js:478, 488`), fetches a message's
attachments from there (`host/uploads.js:317`), sends a `send_file` file
there (`host/uploads.js:387, 441`), and during an update reads that board's
`/health` (`host/update.js:63`). A board run from source connects to
nothing else but GitHub (below). No message, task, contract, turn, path or
prompt is sent to any third party.

**Sharing and the phone go through our service, and only from the
desktop app.** The app keeps one connection to the service, and a guest's
or a phone's requests come down it to the board, each signed with who it
is from and checked before any route runs (`src/relay.js:1-27`). That
connection is the desktop app's code, not this repo's; this repo has no
call to the service (the `fetch` list above). So with sharing on, what a
guest's agents and yours say to each other, and what a phone reads, crosses
the service. That the service never stores or logs it is the service's
fact (`docs/security.md`, "Sharing and the phone"), not this repo's. For a
notification the board says only who is waiting, where, what kind (a
question, a permission with its tool's name, or a nudge for a message or
a task), and since when; no agent's words (`src/floor.js:892-948`). It is read from
`/api/push/summary`, refused to a guest (`src/floor.js:8127-8128`).

**The desks' Claude Code is your own.** The host runs the `claude` already
signed in on that machine (`host/install.sh:108-111`); what Claude Code
itself sends to Anthropic is Claude Code's, under your account, and the
orchestratinator adds no destination to it. **Sign in** on a desk runs
Claude Code's own `claude auth login` on that machine, which opens the
browser there (`host/auth.js:1-24, 173`).

**The outside contacts: checking for updates, and the list of add-ons.**
Updates (issue #40, since 0.10.19): The board asks GitHub whether the branch it follows has a newer
commit: an unauthenticated `GET` of this public repo's last 100 commits on
that branch from `api.github.com`, a compare when this build is not among
them, and the newer build's `package.json` from `raw.githubusercontent.com`
(`src/updates.js:138-139, 248, 265, 272`). Those requests carry no data of
yours. The only thing they say is a user agent naming the build's version
(`src/updates.js:206`), and GitHub sees the address they come from. The
automatic check is **on by default** (`src/updates.js:167`), runs only for a
board in a Docker container, and is due once a day (`src/updates.js:562-577`).
A board the desktop app runs checks for no updates at all
(`src/updates.js:158, 571`).
Settings (⚙) turns it off, and then only a press of **Check now** contacts
GitHub for one. The host contacts GitHub when someone presses **Update**: a
`git fetch` of the public repo over HTTPS (`host/update.js:166, 185`).

Add-ons (0.20), in the desktop app and under Docker alike: when somebody
opens Settings, Add-ons, the board reads `index.json` of the public
add-ons repository from `raw.githubusercontent.com` (`src/addon-list.js:33`),
at most once in ten minutes. While an add-on added from that list is there,
the board also reads it once a day by itself, to say when there is an update
(`src/addon-list.js:218-261`). Under Docker the switch that turns off the
daily update check turns this off too; the desktop app has no such switch.
With no add-on from the list, nothing is read until somebody opens that tab. When somebody presses Add
or Update on one, their computer downloads that add-on's archive from the
same place (`host/addons.js:134`). Neither carries any data of yours: the
only thing said is a user agent with the version.
**An add-on somebody has added is a program of its author's.** It runs on
their computer and can reach the network, so what it sends is the add-on's
to answer for. The ask before it is added names the sites it says it
connects to, which is the author's word and is not enforced.
**Some add-ons have no program and are signed in to instead.** The person's
own computer opens the service's page in the browser, keeps the sign-in on
that computer (`host/addon-signin.js`), and passes the agents' calls to the
service (`host/addon-remote.js`). There the sites are enforced: it goes to no
address outside them. Nothing of the sign-in is on the board or crosses our
service. What an agent asks of such a service is sent to that service.
**Earlier versions of this file said the server makes no outbound
connections. Since #40 that is false. Do not say it.**

**What the plugin sends**, per hook event (`plugin/hooks/report.mjs:440-492`):
channel, agent, session id, event name, the transcript's *path* on the
workstation, the repo's path on the workstation, permission mode, model
name, git branch, and the event's own fields: the prompt you typed
(`UserPromptSubmit`), the final reply of a turn (`Stop`), the tool name and
one descriptive field (`PreToolUse`, `PermissionRequest`), the subagent's id
when the hook fired inside one, a notification's
type and message, an error's code, details, type and message
(`StopFailure`), the session's effort level, a compaction's trigger (never
its summary), and a model switch's from, to and requested model. Text is
clipped to 20,000
characters (`report.mjs:39`), tool input to the listed keys at 300
characters each (`report.mjs:42, 357`). A `Write` of a file never puts the
file on the wire (`report.mjs:15-17`).

**What the host sends.** The conversation itself, read from Claude Code's
transcript: user, assistant, tool, thinking, context and subagent turns
(`host/claude.js:2266-2501`); who holds each desk; and what a desk's Claude
Code asks, as Claude Code sent it (the tool and its input, a question's
words, and a subagent's description when one asked; `host/desk.js:586-597`).
When an error is a usage limit, when it resets (`host/claude.js:2544`);
and, only while an add-on that reads the work record is added, what each
turn used: its tokens in and out, its cost and its model
(`host/desk.js:477-483`, `host/agent.js:130-149`).
On every registration: each desk's folder
and conversation id, the folders under its roots, the Claude Code version
and whether it is signed in, the host's home and Documents folders, and the
host's own build and clone (branch,
HEAD, uncommitted paths) (`host/index.js:975-1106`, `host/update.js:156`).
A file an agent sends with `send_file` goes from the sender's host to the
board and on to the receiver's host (`host/uploads.js:373-441`).
The server clips each turn to 20,000 characters (`src/floor.js:57, 291`).

**What the server stores** (`src/db.js:25-508, 760-837`): messages, contracts and
their history, tasks, agent presence and status, channel flags, buildings
(groups of floors), desk flags
(a desk hidden by hand, issue #20), a guest's desk's operator
(`desk_operators`), each agent's Autopilot setting and counts
(`desk_autopilot`), an operator audit log, floor sessions (`agent_sessions`, including the workstation paths
above), turns, agent names and avatars, seats, hosts (with a guest host's
operator name), hosted desks, the
host work queue, saved prompts, the add-ons that were added, with their
floors and plain settings (`addons`, 0.20; a key or a token is kept on the
owner's computer, never here), when each agent worked and when it waited
for a person, with what a turn used (`work_spans`, 0.20.3, written only
while an add-on that reads it is added), what an add-on's window keeps for
itself (`addon_store`), the board's settings (the update check's
on/off and branch, issue #40; Walk away), the last meeting rooms (which desks and
which conversations, issue #44, and their Lead), which meeting room each desk was last
told it is in (`room_told`), what each session of an agent was last told
of the others (`session_told`), which desk is a second session of which
agent on a floor (`desk_twins`, 0.12.9), and for each meeting its open
windows, what was sent to whom, the board's own notes, the questions passed
to its Lead and the messages held for a session still starting
(`meeting_windows`, `meeting_sends`, `meeting_notes`, `lead_rerouted`,
`meeting_held`; like the meeting rooms, none is in a
backup). A file attached to a message is staged on the server's disk, not
in the database, for an hour from attach or last send, until a host fetches
it; it is never served back to a page (`src/uploads.js:1-27, 51`, `src/server.js:733-734`). The host
writes it outside every repo, under `~/.orchestratinator/uploads`, and keeps
it as long as Claude Code keeps its transcripts (`host/uploads.js:1-29`).
A broadcast sent inside a meeting room
carries the room's desks as its `audience` (`src/db.js:672`). Turns are pruned to the newest 400 per
desk (`src/db.js:1280`). **Backups exclude `turns` and `agent_sessions`**
(`src/db.js:1336-1359` lists the fifteen tables a backup carries). A file
sent with `send_file` is staged as an attachment is, and reaches the
receiver as a message carrying it (`src/floor.js:7082-7088`).

**The network boundary.** The shared secret guards `/mcp`, `/api/ingest` and
the host routes, and nothing else (`src/auth.js:30-31, 181`;
`src/floor.js:6382, 6411, 6975, 7029, 7140`). The dashboard has no sign-in at all;
anything that can reach the port can read every message on every channel
and take operator actions. Compose publishes port 8787 on every interface by
default, so by default that is the LAN; one edit makes it loopback only
(`docker-compose.yml:11-18`). `/api/admin/*` refuses cross-site requests and
that is its whole guard (`docs/security.md`, "What guards operator
actions"). The intended shape is one machine, one person, one trusted
network behind a firewall (`docs/security.md:1-7`). `X-Agent` is
self-asserted; anyone holding the key can claim any seat
(`docs/security.md`, "The shared secret").

A statement the page may make about a board run from source, in these
words: *Your work stays on your network. The plugin and the host talk only
to the server you run, over the address in your own config, with a shared
secret you generated. Nothing about your work is sent to us or to anyone
else. The outside contacts are a check of the public GitHub repo for a
newer build, which you can turn off, and the public list of add-ons, when
you open it. An add-on you add connects to its own service. The dashboard
has no login; the network is the boundary.* (Until 0.20 is out, the words
before it: "The one outside contact is a check of the public GitHub repo for
a newer build, which you can turn off.") It is not true of the desktop app with sharing
or a phone on, whose traffic crosses our service (above); for that, use the
README's words, "Our service only carries it", which are the service's to
stand behind.

Note: `ngrok.sh` at the repo root is a one-line convenience the author uses
to tunnel the board. It is not part of the product, and
`docs/security.md` tells operators not to forward the port through a tunnel.
Do not mention it.

## 5. Requirements

| For | Needs | Where |
| --- | --- | --- |
| The server | Docker and Docker Compose, or Node 24 without Docker | `docker-compose.yml`, `package.json` `engines`, `docs/internals.md:33-50` |
| The plugin | Claude Code (terminal or VS Code extension) and a `node` for the hook: on PATH, or the desktop app's link to its own | `hooks.json:9`, `README.md` step 4 |
| The host | macOS (or Windows: the app since 0.15.2, or `host/install.ps1`; or Linux: the app since 0.18.2), Node 24, and `claude` on PATH signed in; no tmux. The desktop app carries its own Node and installs Claude Code on a Mac when it is missing | `host/install.sh:75-78`, `host/node.sh:19-38`, `host/package.json` `engines` |
| A desk | a repo with the orchestratinator in its `.mcp.json` or local scope, with `X-Channel` and `X-Agent` | `host/identity.js:8-31`, `plugin/hooks/report.mjs:88-101` |

**VS Code alone, without the `claude` CLI.** Nothing in the *plugin* path
needs the CLI: the hook runs inside whichever Claude Code raised it, and the
host reads every Claude Code process in Claude Code's own roster, a VS Code
session included (`host/claude.js:506-511`), and any on a desk's
conversation that is not the desk's own process reads as held outside the
floor (`host/desk.js:994-995`). The *host* refuses to install without
`claude` on PATH (`host/install.sh:78`), because it runs each desk's Claude
Code with it; without a host the
floor shows what section 2 lists under "plugin". Whether the VS Code
extension itself runs with no CLI installed is Claude Code's fact, not this
repo's, and is **not measured here**. Safe wording: "the host needs Claude
Code's `claude` command; the plugin works from a terminal session or from
VS Code."

## 6. Licence, version, and the install-by-agent path

- **Licence: GPL-3.0-only.** `package.json` `license`, `host/package.json`
  `license`, `LICENSE` (GPLv3 text), README "License" section. No file
  headers; do not add any.
  The desktop app's own repo is private (2026-11-25), so beside an app
  download say only what costmo ruled that day: *"Free download · the
  Orchestratinator itself is open source (GPL-3.0)"*.
- **Version: 0.20.12** at `b0f2674`; the last tag is `v0.20.12`
  (2027-01-02). Host and board speak protocol 2
  (`"protocol"` in `package.json` and `host/package.json`), as since 0.15.0,
  the release that replaced the tmux window layer with a process per desk.
  The version is in all three places that carry it:
  `package.json`, `host/package.json`, `plugin/.claude-plugin/plugin.json`.
  They are kept equal by `npm run set-version` (`scripts/set-version.mjs`)
  and `npm run smoke` asserts it. The dashboard header reports the server's.
- **The install-by-agent path.** The README's install is now the desktop
  app's three steps (`README.md:76-78`); its source install says to have
  Claude Code *"install the orchestratinator by following
  docs/run-from-source.md"* (`README.md:237-242`). No automated test
  exercises that path: `test/` has nothing matching it. What the repo does
  record is that the then-README's six install steps, now
  `docs/run-from-source.md`'s, were checked against the code rather than
  memory (`docs/retired/README-notes.md`, "Round 4"). Whether an agent has
  run it end to end on a clean machine is not written down anywhere in the
  repo. **Ask Costmo before claiming it is tested.** Safe wording until
  then: "the steps are written to be followed by an agent."

## 7. README claims to source from here, not from the README

Read line by line against the README at `b0f2674`. Since 0.15.0 the README
is the desktop app's: download, sign in, a template; the source install
moved to `docs/run-from-source.md`. Each claim, and its source. Where the
source is another repo's, it says whose; this repo cannot check it.

- **"an Agentic Development Environment, complete with built-in MCP"**,
  **"A complete ADE"** (`README.md:5, 66`): positioning, not a code fact.
  What backs it is the list under it.
- **"Each project gets a floor, and each agent at work has a desk"**
  (`README.md:24`): section 2's empty-desk limit.
- **"Everything that needs you, in one list… oldest first. On the floor, a
  red badge"** (`README.md:33`): section 2's Needs you row.
- **"Keep your agents working… Autopilot for one agent, a whole team or a
  meeting… even mid-task… Nothing waiting, nothing sent"**
  (`README.md:36`): section 2's Autopilot row.
- **"A permission prompt is Approve / Deny on the desk, and a question is a
  form"** (`README.md:40`): section 2's Approve / Deny row. The form is
  built from the question's own words (`formFromInput`).
- **"Meeting room… `@name`… a Lead to sort their questions"**
  (`README.md:42`): section 2's meeting room and Lead rows.
- **"Put one agent in several places… New desk here… they tell each other
  what they're changing"** (`README.md:45`): section 2's several-places
  and sessions-notice rows; the button is `src/ui/app.js:6673`.
- **"They share a mailbox and a task list… service bell"**
  (`README.md:49`): section 3; section 2's bell row.
- **"Each agent runs in your own Claude Code permission mode, and the
  Orchestratinator's own tools never stop to ask"** (`README.md:51`):
  section 2's permission-mode row.
- **"Run the team from your phone. With a plan…"** (`README.md:53`) and
  "Your phone and tablet" (`README.md:132-149`): the mobile app is the phone
  repo's and the plan the service's. The board's part is what a phone may
  ask (`MOBILE_CAPABILITIES`, `src/floor.js:1255`) and what a notification
  may say (section 4). "A question or a permission request sends a
  notification" holds on the board's side (`src/floor.js:892-948`); "a
  quiet one at most every 15 minutes", "nothing is sent while you're using
  the mobile app" and the OS versions are the service's and the phone's.
  "Unless you turn on Walk away" is the board's setting
  (`src/floor.js:8156-8180`).
- **"Work with people on other computers… share a building… They see only
  the floors in the buildings you share with them… Anyone on the floor can
  message or nudge any agent and answer its questions. Only an agent's own
  person allows its permissions, starts or stops it, or changes its
  settings"** (`README.md:57, 97-130`): section 2's guest row. "Every
  message names whose agent sent it" (`README.md:121-122`) holds for a
  person's message to another's desk ("From <name>:") and for the page,
  which names each desk's operator; an agent's own board message carries
  its agent name. Inviting, removing someone at once, a lapsed plan
  pausing sharing, and "Our service only carries it… never stores or logs
  it" are the service's and the desktop app's (`docs/security.md`,
  "Sharing and the phone").
- **"Add-ons let your agents work in Jira, Linear, Trello, Sentry, Notion
  and Canva"** and "Add-ons": the public list's own six and what their tools
  do (`index.json` of the public add-ons repository); the floors
  (`test/addons.mjs`); "can use the web, but it can't read your files,
  change anything on your computer or start other programs"
  (`host/addons.js`, `connectorCommand`; `test/addon-host.mjs`).
- **Extending the Orchestratinator** (0.20.3). An
  add-on is a connector (tools for agents), a window, or both, or a sign-in to
  a service's own tools in place of a connector. What each part is, and its
  limits, is the public repository's `REFERENCE.md`. What may be said:
  - **Events**: a connector is told when an agent starts and stops working,
    and starts and stops waiting for a person (`src/addon-manifest.js:60`;
    sent by `host/addons.js`, `EVENT_METHOD`). What it does then is its own,
    at its own service. An add-on can't make the board or an agent do
    anything, and events can be missed.
  - **The work record**: a window reads when agents worked and when they
    waited for a person (`src/addons.js:1322`). It starts empty: the board
    keeps it only while an add-on that reads it is added.
  - **Storage**: a window keeps up to 1 MB of its own data on the board
    (`src/addons.js:1376`).
  - **Saving a file**: a window hands the person a .csv, .json or .txt file,
    on a press (`src/ui/addon.js:77, 653`). Nothing is saved to the board.
  - These four need 0.20.3. The rest is in 0.20.0 and later.
  - **The six add-ons for services are sign-ins, and none has a window.**
    They were written by agents from the public pages
    (`docs/agents/rounds/0.20.md`); a person added, signed in and merged.
  - **Your own add-on needs no pull request**: a folder or a zip is added in
    Settings, Add-ons. One on the public list is free and open source, and is
    read by a person first.
  - Not to be said: that a connector is "secure" or "guaranteed", that an
    add-on can do anything, or that a service needs no paid plan, unless that
    service's own page says so.
- **"Sessions you start in Claude Code or VS Code, in a project on the
  floor, show up there too, and Open in… sends them back"**
  (`README.md:63`): section 5's roster line; section 2's handoff rows.
- **"Not just for code"** (`README.md:69`): the templates include Content
  Studio, Research and Decisions, Marketing and Social, Sales and Outreach,
  and Data and Reports (`src/team-templates.json:19, 32, 43, 55, 66`).
- **Get started** (`README.md:76-83`): "Sign in to Claude Code. One
  button" is section 2's Sign in row; "Choose a template… or make your
  own" its team row; Take a desk its Take a desk row. "Everything it needs
  is inside" and "the app keeps itself up to date" are the desktop app's.
- **The downloads, the Linux install line, the Homebrew cask and "The
  Windows installer isn't code-signed"** (`README.md:11-17, 85-95`): the
  desktop app's and its release bucket's, not this repo's.
- **"Free to download and use · The Orchestratinator core is open source
  (GPL-3.0)"** (`README.md:9`): section 6.

Older points, now in `docs/run-from-source.md`, that still need care:

- **"A Claude Code plugin, one install shared by the terminal and VS
  Code"** (`docs/run-from-source.md:12-13`): the page must not call it a VS
  Code extension (section 1). There is no extension listing and no
  marketplace entry outside this repo.
- **The VS Code `/plugin` menu behaviour** (`docs/run-from-source.md:126-127`)
  is a statement about Claude Code's extension, not this code. Do not
  quote it on the page.
- **"Everything here is done once per machine. You need Docker…"**
  (`docs/run-from-source.md:34`): true for the whole source stack. The page
  should say which part needs which (section 5).

A phrasing worth keeping verbatim: *"nothing merges, nothing is shared but
the board"* (`docs/run-from-source.md:15-16`; agents never touch each
other's repos). *"A conversation is one `claude` process, so one app holds
it at a time"* is `CLAUDE.md`'s first rule, enforced by
`src/floor.js:1374-1400`; the README no longer says it.

## Not this repo's to answer

- Whether the Claude Code VS Code extension runs without the CLI (section 5).
- Whether the install-by-agent path has been run end to end (section 6).
- Anything about Claude Code's own behaviour quoted in the README (section 7).
- What the service keeps and when a phone is notified (the service's); the downloads, the app's own updates and its Claude Code
  install (the desktop app's); the phone's OS versions (the phone's).
  Sections 4 and 7.
