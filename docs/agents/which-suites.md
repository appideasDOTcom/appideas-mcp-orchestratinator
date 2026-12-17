# Which suites a change reaches

  Which suites a change reaches, read from the paths each `test/*.mjs`
  names (QA's map, with two additions from that reading):

  | Changed | Run |
  |---|---|
  | `src/ui/*` | `test:floor`, and the page checks for the area (**verify-ui-change**); `test:markdown` also reads `floor.js` (the renderer), `test:update` reads `app.js`; a desk's glass or sign **check-waiting**, a failed poll **check-freeze**, the head's buttons or the Needs you and Meetings windows **check-listwin**, and those windows empty **check-empty-lists** |
  | waiting (`readRecord`'s background/tool records, `waitingNow`, `cleanWaiting`, `desk.waiting`) or the sessions notice (`sessionNoticePlan`, `noticeSessions`, `otherSessions`) | `test:agent`, `test:floor`, `test:host`, `test:seats`; on a real Claude Code `sessions-probe.sh` (**measure-a-real-window**) |
  | a desk's turn state (`state` / `turn_state` events, `keep_state` in `upsertHostedDesk`, `hostSkew`, the crash loop, `isWorking`, a hook's `late`) | `test:floor`, `test:host`, `test:service`; on a real Claude Code `state-probe.sh` (**measure-a-real-window**) |
  | server `src/*.js` | `smoke`, `test:admin`, `test:auth`, `test:boardlog`, `test:floor` |
  | `host/index.js`, `dialog.js`, `history.js`, `log.js` | `test:host`, and `test:seats` for `index.js`; `test:floor` and `test:update` also read `index.js` |
  | `host/dialog-win.ps1` | `test:host` (the command rows); what it does on a screen only by hand on Windows, from a hidden scheduled task, with somebody watching (the header of `host/dialog.js`) |
  | `host/front-win.ps1`, `host/install.ps1` | no suite: by hand on Windows through pc-developer (**measure-the-desktop**, Windows) |
  | `host/supervise.mjs` | `test:host` ("the supervisor Windows runs the host under") |
  | `host/agent.js` | `test:agent`, and `test:host` and `test:seats`, whose host runs it; a change to how a `user` record or `command_lifecycle` is read, `bulk-session-probe.sh` (**measure-a-real-window**) |
  | `host/desk.js` | `test:host`, `test:seats`, and `test:floor` (`commandPlan`); a change to `watch`'s follow, `idleOwn` or `report`, `step-aside-probe.sh` (**measure-a-real-window**) |
  | `host/claude.js` | `test:claude`, `test:host`, `test:seats`; its Linux handoffs on a real desktop, `handoff-walk.sh` (**linux-vms**) |
  | `host/seats.js`, `host/identity.js` | `test:seats`, `test:host` |
  | `host/mcp.js` (binding entries, `allowBoardTools`, `writeJson`) | `test:host`, `test:seats`; a change to a JSON write keeps the mode rows (664, not 600: the umask hides a dropped chmod at 600) and the symlink row green, `mutants-0-18-5-qa.suite.json` |
  | a desk inside a repository made above it (`localFiledElsewhere`, `localScopeKey`'s ceiling, `M.editLocalEntry`, `keepsOwnLocal`, the `in-repo:` binding file in `seatConfig`) | `test:host` (its later-repository rows), `test:seats`, `mutants-0-18-5-inrepo.suite.json`; on a real Claude Code the desktop repo's `walk-git-root.mjs`; a phone's view `board.sh reset --in-repo` (**mobile-scratch-board**) |
  | the MCP session sweep (`sweepIdleSessions`, `relayKept`) | `test:service` ("an idle relayed session is kept while its Claude Code runs"), run three times: local, `TZ=Europe/Berlin` and `TZ=UTC` (a stored SQLite time read without `iso()` is green in PST); a guest desk idle past 15 min, the desktop repo's **service-walks** |
  | `host/auth.js` | `test:host` |
  | `host/exec.js` | `test:claude`, `test:host`, `test:update`, `test:seats` |
  | `host/version.js` | `test:host` (its unit rows and the version line on a desk) |
  | `host/canary.js` | `test:host` (`probeNode` only); the checks themselves only on a real Claude Code, `protocol-probe.mjs` (**measure-a-real-window**) |
  | `src/updates.js`, `host/update.js` | `test:update` |
  | a page reloading itself for another build (`reloadsForBuild`, `quietEnough`, `floorInHand`, `floorCarry`) | `test:update`, **check-rebuilt**, **check-rebuilt-windows** (a room and a detached chat, 3.5 min), **check-rebuilt-begun** (what is begun and not sent: `answerBegun`, `renameBegun`, `unsentWords`; 6 min), and again with `ORCH_AS_APP=1` (the room's window as the app's) |
  | a conversation opened to read (`readWhole`, `/api/floor/read`) | `test:floor`, `test:host`, **check-reading** |
  | Open in VS Code or Claude remembered over a restart (`keepHanded`), or a message met by an ending Claude Code (`Desk.say`) | `test:host`, `test:seats`; on a real Claude Code `step-aside-probe.sh` (**measure-a-real-window**) |
  | a meeting's lead (`meetingLead`, `leadReroute`, `leadNoticePlan`, `passLeadMail`, `/api/floor/meeting/lead`, the page's lead select, flag and Meetings row) | `test:floor`, `test:service`, **check-meeting-lead**, and mobile-scratch-board's `check.sh`; the plate flag also **check-plate-fit**; the Lead's words (`LEAD_BRIEF`, `LEAD_WAIT`) also desktop-dev's Lead walk on real desks, before and after ("The 0.18.3 round") |
  | several desks at once (`bulkDesks`, `/api/floor/desks/new`, `/api/floor/desks/model`, the page's `sessionPlan`, `modelPick*`, the selection toolbar's rows), or a desk's thought bubble (`last_message`, `heard`) | `test:floor`, `test:service`, **check-bulk-session**, **check-select**, and mobile-scratch-board's `check.sh`; on a real Claude Code `bulk-session-probe.sh` (**measure-a-real-window**) |
  | auto-nudge (`autopilot*`, `desk_autopilot`, `/api/floor/autopilot`, the page's auto-nudge sections) | `test:autopilot`, `test:floor`, `test:service`, **check-autopilot.mjs**, and mobile-scratch-board's `check.sh`; the meeting bar's row also **check-plate-fit** and **check-meeting**; the rule on a real Claude Code, `autopilot-probe.sh` (**measure-a-real-window**) |
| `src/uploads.js` | `test:floor`, and `test:host`, whose board runs it |
  | `host/uploads.js` | `test:host`, and `test:floor`, which reads its header |
  | a message's `delivery` note: what names it (`heldNoteText`), what matches it to its turn (`squash` on the board and on the page, `attachMatch`), its fields (`held`, `waits`), `deliveryNote`'s words | `test:floor` ("a message queued behind a running turn": every shape × a Mac's and Windows' paths) and `test:host` ("a file that will not come", the naming rows); mobile-scratch-board's `check.sh`; **and the phone's own reader and screen on the shape, asked of mobile-dev** (a shipped phone reads any `held` as held behind a prompt: `rounds/0.19.5.md`); on a screen, desktop-windows' slow-file walk (both senders, words and none, one file and several); mutants `mutants-0-19-5-qa.suite.json` |
  | what changed (`src/changes.js`, `src/ui/changes.js`, `src/unread.js`, `src/feed.js`, `viewKey`), or a field added to `/api/floor` or `/api/state` | `test:traffic`, `test:service`, **check-changes**, `SINCE=1` on mobile-scratch-board's `check.sh`; the bytes, `load-before-after.sh`, and the files a window saves, `saved-files.sh` (**measure-live-data**) |
  | a meeting reopened by the board (`resumePlan`, `settleResumes`, `meetingGap`, the host's `exact` reopen) | `test:floor`, `test:service`, `test:host`, mobile-scratch-board's `check.sh`; on a real Claude Code `meeting-resume-probe.sh` (**measure-a-real-window**) |
  | `host/install.sh`, `host/node.sh`, `host/run.sh` | `test:host` (its install rows, on stand-ins) |
  | what a guest is shown or let into (`guestFloors`, `guestReach`, a list added to `/api/floor`, `/api/state` or `/api/activity`) | `test:service`, `test:floor`, **check-guest**, **check-changes**; mutants `mutants-0-19-2-qa.suite.json` |
  | `src/relay.js`, `src/files.js`, buildings in `src/db.js` / `src/web.js` | `test:service`, and **check-relayed.mjs** / **check-buildings.mjs** / **check-guest.mjs** for the page; what a guest does to an owner's real desk (nudge, refusals, presence, revoke, waking a stopped one), `guest-probe.sh` and `guest-wake-probe.sh` (**measure-a-real-window**) |
  | push (`pushSummary`, `/api/push/*`, Walk away's `push.walk_away`) or the header's phones popout (`headerPhones`, `PHONE_ACTIVE_MS`) | `test:floor`, `test:service`, **check-buildings.mjs**; the summary on a real desk `push-probe.sh`, and a real push to a device item 14 of **measure-a-real-window** |
  | a route, field or code contract `board.mobile` or `board.mobile.meetings` lists (`/api/floor`'s desk and meeting shapes, turns, stream, chat, permission, answer, interrupt, open, folders, browse, desk, take, leave, and the meeting routes; in `src/floor.js`, `src/web.js`, `src/relay.js` or `host/`) | the suites above for the file, and **mobile-scratch-board**'s `check.sh` (a shipped phone cannot be told to upgrade) |
  | `registerTools`, `makeStore`, `openDb` or `createFiles` (name or arguments), a tool added or removed, the MCP SDK's `server/mcp.js` or `server/stdio.js` | the suites for the file, and `check-glama.sh tree` (**glama-listing**): Glama's listing runs these by name over stdio, and a broken build drops it from Glama's search with every suite green |
  | what the service stores or a notification says, a phone library, or who handles people's data (in any of the repos) | `check.py` (**check-privacy-page**): appideas.com/privacy-policy/ promises it in public, and no suite sees that |
  | `scripts/set-version.mjs`, `scripts/check-lock.mjs` | `smoke` |
  | `Dockerfile`, `package.json`'s dependencies, `package-lock.json` | no suite: a real `docker build` in a scratch tag, `npm ls` inside it against the lock, and `node -v` against the gate's |
  | `scripts/release-gate.sh`, `scripts/coverage/` | themselves: a seeded red in a copy for the gate; for coverage, `report.mjs` over a known set of snapshots |
  | `plugin/` | `test:plugin`, and `test:seats`, which runs the hook |
  | a version bump | `smoke` |
