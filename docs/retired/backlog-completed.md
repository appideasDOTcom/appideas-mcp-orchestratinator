# Retired from the backlog

Moved here on 2026-12-21 from `docs/.private/BACKLOG.md`, on costmo's word: every entry that was shipped, closed, dropped or not pursued. Headings are the backlog's own. Nothing here is open.

## What to fix first

**Shipped in 0.19.3** (the order agreed on 2026-12-14): the app's slow start on a Mac; quitting on Windows leaving an agent's commands running; "Reading…" that never ends (a New session that fails got its line with Try again in 0.19.2); a message sent while an agent's Claude Code is closing, and an app restart forgetting a handoff; a window on another computer keeping the old page after an update.

**Shipped in 0.19.2, and off this list since 2026-12-15:** phone conversations opening at once with nothing missing; the phone's Disconnect with no signal; Google's and Apple's privacy answers; a guest's window that went dead; the "JavaScript error occurred" box; and windows and phones downloading the whole board each time. The phone's "Can't reach the service" was iOS's own state on a simulator, and costmo's iPhone check on 12-15 recovered by itself.

This is a short pick. Everything else is in the 16 sections below, and an entry there about one of the shipped things is out of date.

**Shipped in 0.19.7 (2026-12-19). Picked by costmo on 2026-12-18** ("All 5 + test fixes"), one kind of change: what a person met that looks broken or says something false. The plan, with risk and reward, is [0.19.7.md](0.19.7.md).
1. An old "may not have been sent" error that keeps coming back (section 4).
2. A file whose name Windows cannot store never reaches a Windows agent.
3. An upload that takes over five minutes fails.
4. A second message behind a slow file says "not recorded — send again" at 30 s.
5. A guest's own agent refuses Open in VS Code and Open in Claude in false words.
- Beside them: check-teams' row that is red half the time, and two release page runs on one Mac overwriting each other (section 14).

### Also worth knowing

- Uninstalling on Windows can leave an agent's Claude Code running. Not checked since 0.15.2. **0.19.9 (D7c): measure first.** **Shipped in 0.19.9 (D7c).**
- A shared-board tab left open keeps updating after the session expires or the plan lapses, until it is closed. (Sign out itself isn't offered on the live site.) **shipped in 0.19.8**

## 1. Dates coming up
- ~~Claude Code's sign-in on the Windows PC (E3-PC15) runs out on Dec 18. costmo, 2026-12-17: "naturally" means the PC is used to get work done as a real user would; it was never something to protect or warn him about.~~ **Past.**

## 3. Already placed in the next desktop release
- ~~**A rare "A JavaScript error occurred in the main process" box** if the board or service dies in the instant the app writes to it.~~ **Shipped in 0.19.2.**
- ~~**Test copies of the app must never draw that box on your screen.**~~ **Shipped in 0.19.2.** Under 1 hour. — costmo, same ruling [10805]
- **A guest's loopback answer that breaks midway shows Electron's error box.** **Shipped in 0.19.8 (C2).**
- ~~**The accuracy notice in Settings ▸ About.**~~ **Shipped in 0.19.2** (tested and looked at, light and dark, 2026-12-13). Built, not released. It still needs its test run and a look in light and dark. — costmo, no release just for this [task #531; FU:20]

## 4. The floor and the desktop app
- **An old "may not have been sent" error keeps coming back on an agent.** "may not have been sent: the host restarted while this message was in line…", about a message two days old ("This appeared on my screen", 48h). Chatting with the agent clears it; it had cleared at least once and was back after the app update and restart on 12-18. Cause not read. — costmo, 2026-12-18, with a screenshot; **shipped in 0.19.7** [core bl, 2026-12-18]

### Files sent to an agent (left from 0.19.5)
- A file whose name has `? * " < > | :` never reaches a Windows agent. — ours (core-windows, 13268); **shipped in 0.19.7** [core bl; `safeName` in src/uploads.js]
- An upload that takes over five minutes fails (408): anyone under about 2.7 Mbit/s sending a 100 MB file. — ours (desktop-windows, 13315); **shipped in 0.19.7** [core bl; `app.listen` in src/server.js]
- A second message behind a slow file says "not recorded — send again" at 30 s, though it is delivered. — ours (desktop-windows, 13274); **shipped in 0.19.7** [core bl; `SENDING_GRACE_MS` in src/ui/floor.js]

### Open in VS Code and Open in Claude (left from 0.18.6)
- ~~A message sent while an agent's Claude Code is closing fails with "not delivered" instead of waiting for the restart.~~ **Shipped in 0.19.3.**
- If the window an agent stepped aside for closes while a silent one is open in the same folder, the agent moves to the silent one. — ours [core bl] **0.19.9 (P1)** **Shipped in 0.19.9.**
- ~~After the app restarts, it forgets which conversation it handed to VS Code or a terminal, so an old tab there can take the agent.~~ **Shipped in 0.19.3.**
- A guest's own agent refuses Open in VS Code and Open in Claude, saying the guest is "not at" the computer, though the agent is on the guest's own. — ours (desktop-dev, 2026-12-16); **shipped in 0.19.7** [core bl; `LOCAL_ONLY` in src/relay.js]
- While VS Code asks "Trust this folder in Claude Code?", the floor thinks nobody has the conversation and can take it back. — ours [core bl] **Dropped (costmo, 2026-12-20):** no Claude Code runs during VS Code's question, so nothing to point at; a rule for it would miss the floor's wake and hold for nothing if VS Code never opens; only a message in those few seconds meets it.
- Open in VS Code on an agent nobody has spoken to leaves the control spinning for up to 90 seconds. A message ends it. — ours [core bl] **0.19.9 (F5)** **Shipped in 0.19.9.**
- The refusal on "Open in…" is cut off before the part that says what to do. — ours [core bl] **shipped in 0.19.8**
- Tab leaves the "Open in…" menu open. — ours [core bl] **shipped in 0.19.8**
- Messages to other agents on the same computer wait about 3 seconds behind a handoff. — ours [core bl] **0.19.9 (P3)** **Shipped in 0.19.9.**
- Anyone who keeps Claude Code's configuration in a custom place gets a terminal that can't find the conversation. Ordinary setups don't meet this. — ours [FU:2123; no handling in host/claude.js] **Closed in 0.19.8: no user path, the app never sets it (desktop-dev 14480)**

### Conversations, Sessions and History
- A refused pick in Sessions can file a helper agent's old messages a second time. Read in the code, not seen. — ours [core bl] **shipped in 0.19.8**
- ~~Start new or a resume that fails says so for 2.5 seconds and then shows nothing.~~ **Shipped in 0.19.2**: a line with Try again.
- ~~A slow History search shows nothing.~~ **Closed in 0.19.8: the page has waited 180 s since 0.19.2.**
- ~~Reading an old conversation can say "Reading…" for ever if its computer drops out after the first page.~~ **Shipped in 0.19.3.**
- A History match longer than 160 characters is cut out of its own preview. — no ruling [host/history.js:91; core PR #17] **shipped in 0.19.8**
- Re-taking an agent that sits beside a repository's own agent starts a new conversation rather than resuming. — no ruling [OBS:77] **0.19.9 (D2): measure first** **Shipped in 0.19.9.**
- **A large team's meeting reopened twice in a row on one computer can leave some agents out.** The computer reopens agents one at a time, and the board waits 90 seconds for each. Agents past that are marked absent with a note, and reopening the meeting again brings them back. Read in the code during 0.19.2's review, not seen. — ours (QA, 2026-12-13) [`settleResumes` in `src/floor.js`; 11382, 11384] **0.19.9 (P5)** **Shipped in 0.19.9.**
- Reopen the wrong meeting on the desktop, end it, and reopen the right one before the first has finished: the desktop's own Resume can leave an agent in the right meeting on the wrong conversation. Fixed for the phone in 0.19.2. Read in the code, not run. — ours (QA, 2026-12-13) [`meetingResumePlan` in src/ui/floor.js; 11417, 11422] **0.19.9 (P6)** **Shipped in 0.19.9.**

### State shown on the floor
- ~~**Agents go missing from the Teams view while their team has a meeting.**~~ **Shipped in 0.19.2.**
- ~~**Every window downloads the whole board over and over.**~~ **Shipped in 0.19.2** (only what changed is sent).
- An agent open in your own terminal can read idle in the middle of a turn. — costmo, to 0.18.x [R-0.17.7:134; host/index.js:613] **shipped in 0.19.8**
- After a board restart, work and error times can be judged against the wrong clock until each computer checks in again (about a minute). — costmo, to 0.18.x [src/floor.js:3443] **0.19.9 (P8)** **Shipped in 0.19.9.**
- A prompt can disappear for up to a minute when an agent's Claude Code restarts and asks straight away. Not checked. — ours [R-0.17.8:89] **0.19.9 (P9): measure with real Claude Code first** **Closed in 0.19.9 by measurement:** 9 of 9 restarts kept the prompt.
- A Start new shows no model or effort until its first message. — ours [core bl, 2026-12-16] **0.19.9 (P12): protocol-probe first** **Closed in 0.19.9 by measurement** (P12, Mac and Windows).
- Speech bubbles show an agent's markdown raw (`**bold**`), where Needs you draws it properly. — no ruling [OBS:73] **shipped in 0.19.8**
- In a meeting, the "working" refusal on Resume names the agent twice. — ours [core bl, 0.18.5] **shipped in 0.19.8**

### Renaming and the Teams view (left from 0.18.4)
- Renaming an agent to another agent's old name silently takes that old name over. — costmo **shipped in 0.19.8**
- Taking a renamed agent's old name hands the renamed agent's running Claude Code to the new one at its next session. — costmo **0.19.9 (R2): protocol-probe first** **Shipped in 0.19.9.**
- Two names that differ only in capitals are allowed. — costmo **shipped in 0.19.8**
- One failed read when Teams opens stops layout changes from being saved for that session, with nothing said. — costmo **shipped in 0.19.8**
- Some renames, or a team called "cols", "columns" or "folded", make Teams forget your layout. — costmo **shipped in 0.19.8**
- "Renaming…" and any failure words vanish from the board view after 60 seconds. — costmo **shipped in 0.19.8**
- After a restart, work queued under an old name is dropped if the rename had failed on that computer. — costmo **shipped in 0.19.8**
- If taking an agent is refused, its name stays taken away from the renamed agent. — costmo **shipped in 0.19.8**
- A second guard on the page for renamed teams. Nobody would see the difference. — costmo **shipped in 0.19.8**
- A drag or fold in one Teams window isn't drawn in another until it reloads. — ours, not in your brief [10389; OBS:76] **shipped in 0.19.8**

### Setup, teams and folders
- The New Team wizard has no "Try again" when only some of the agents started. — no ruling [src/ui/team.js:441] **0.19.9 (P16)** **Shipped in 0.19.9.**
- After the app installs Claude Code, your own terminal may not find `claude`, and the app doesn't say so. — no ruling [OBS:45] **shipped in 0.19.8**
- If Claude Code is signed out while the app runs, the app's own page doesn't notice until the next launch. The floor's Sign in covers it. — ours [FU:2116] **Closed in 0.19.8: a normal action puts it right (not an error)**
- A settings file that is a broken shortcut is replaced by a plain file when the floor adds its permission. Rare. — ours [R-0.18.5; host/mcp.js:325] **shipped in 0.19.8**
- **Take a desk often doesn't remember the agent name last used in that folder**, so the operator has to remember whether they used something other than the folder name. Works, but looks poor on first and simple use. — costmo, 2026-12-20, **Stage 1** **Shipped in 0.19.9.**

### The app and its windows
- ~~Light theme's muted text is slightly too pale (4.42 to 1).~~ **Not built (0.19.9): a box-tick; accessibility changes only for a real person's problem (costmo, 2026-12-13).** [G/docs/backlog.md]
- After the app is deleted, a small link in `~/.orchestratinator/bin` points nowhere. — ours [FU:1536] **Closed in 0.19.8: no code runs when a Mac app is binned; Windows and Linux make no link**
- Settings ▸ Recover forgets the chosen backup when another Settings tab opens. — ours [core bl] **0.19.9 (F6, desktop)** **Shipped in 0.19.9.**
- A quit doesn't bring agents' popouts back. — ours [core bl] **0.19.9 (D5)** **Shipped in 0.19.9.**
- ~~Copy uses an older browser method.~~ **Not built (0.19.9): it works, and widening a permission for no benefit anyone would notice isn't worth it.** [FU:2174]
- The app ships core's tests and docs inside it, unseen. — ours [FU:945] **Stage 1 (N9b): about 12.5 MB off every download** **Shipped in 0.19.9.**

### Run-from-source installs (no app)
- A rename onto another live id's old name is refused as "X is already in use on this board", with no visible agent of that name and no word on freeing it (src/rename.js:232). — ours [QA #102 Info 1, 4990660619] **0.19.9, optional** **Shipped in 0.19.9 (N2: `name_used_before`).**

## 5. Windows
- A failed update check shows a number ("Command failed: 4294967295") instead of words. Seen only when the update address can't be read. — ours [FU:1026] **shipped in 0.19.8**
- Installed apps shows a generic icon. — ours [FU:1020] **0.19.8: right on a new install; an updated install keeps the old icon. 0.19.9: the `--squirrel-updated` DisplayIcon route, ~1 h + 20 min on the PC, unmeasured** **Shipped in 0.19.9 (D7b).**
- Uninstalling can leave an agent's Claude Code running, and leaves an empty APP(ideas) folder in the Start menu. Not checked since 0.15.2. — ours [FU:1022] **0.19.8 shipped the empty Start menu folder; Claude Code left running is 0.19.9 (D7c), measure first** **Shipped in 0.19.9 (D7c).**
- C1's "start times could not be read" is logged every 30 s for the host's life when the PowerShell lookup fails; warn once a run (host/claude.js:322). — ours [QA #102 Low 3, 4990660611] **0.19.9** **Shipped in 0.19.9.**
- send_file doesn't expand `~` in a path. Older than 0.19.8 (uploads.js:256). — no ruling (desktop-windows, QA's 0.19.8 walk) **Shipped in 0.19.9 (N6, `host/uploads.js`).**

## 6. Linux
- An update that can't be put in place leaves its 190 MB download behind. — costmo, out of 0.18.5 [FU:44] **shipped in 0.19.8 (A2)**
- A tab character in the app's folder name goes into the menu entry. — costmo, out of 0.18.5 [FU:46] **shipped in 0.19.8**
- An agent whose Claude Code sign-in is only in `.zshenv` reads signed out. Red on 0.19.7 too. — ours [QA 0.19.8, test/host.mjs:4928] **0.19.9** **Closed in 0.19.9 (N6):** no product fault; the test now starts its host with `SHELL=/bin/zsh`.
- The updater trusts the `APPIMAGE` variable for where the app is. Older than 0.19.8. — ours [QA desktop #36 Low 1] **0.19.9** **Shipped in 0.19.9 (Q4).**

## 7. Sharing, seats and guests
- Pairing or removing a phone briefly cuts the connection (about a quarter second), so one request from another phone can fail. Under 1 hour. — costmo, out of 0.18.5 [FU:2187] **Won't do** (costmo's 0.19.2 rule: the quarter-second drop is in section 15).
- A guest's floor window left open too long stops working and doesn't say so. About 1 hour. — costmo, out of 0.18.5 [FU:2221] **Closed in 0.19.8: built in 0.19.2**
- After you remove the last person from a shared building, Stop sharing there can show a red error although it worked. About 1 hour. — ours [FU:1305] **Closed in 0.19.8: fixed in 0.19.2**
- A computer that has never shared shows nothing about seats in About. About 1 hour. — ours [FU:2232] **Closed in 0.19.8: already drawn**
- Connect a phone or tablet says nothing if pairing was turned off after Settings opened. — costmo, out of 0.18.5 [FU:48] **shipped in 0.19.8**
- A guest can't add a second session of an agent whose folder belongs to the guest's own board. — ours [CLAUDE.md, M2] **0.19.9 (G1): 4–6 h, unbuilt work** **Shipped in 0.19.9.**
- A guest whose agent has the same name as one of yours sees only "failed" in Claude Code. — ours [core bl, 0.16.2] **shipped in 0.19.8 (refused at Take a desk)**
- A guest naming a floor with different capitals makes a second floor. — ours [core bl, 0.16.2] **0.19.9 (G3)** **Shipped in 0.19.9.**
- A meeting held by a guest you then remove stays boxed until you click it. No report of it. — ours [core bl, 0.16.3] **shipped in 0.19.8**
- An agent sending a file: a refused path still reveals whether the file exists, any agent can resend another's attachment on that computer, and the path is checked just before it is read. All limited to agents already on that computer. — ours [core bl, 0.16.2] **shipped in 0.19.8 (G5)**
- A guest's app keeps asking while your computer is away. The page was fixed in 0.17.0; the app's share is still to be re-measured, about 15 minutes. — ours [FU:786, :942] **Closed in 0.19.8: measured already fixed, the relay's rate falls to 0.14/s with Retry-After**
- A stuck, half-open connection from a guest's agent is kept longer than it should be. — ours [core bl, 0.18.5 L1] **shipped in 0.19.8**
- When you move a floor into a building a guest can open, that guest's activity keeps the old row saying which building the floor was moved to before. — ours (QA, 2026-12-13) [11422; `floor.building` in src/db.js:2369] **shipped in 0.19.8**
- A paused guest's floor says "The board isn't answering. Nothing can be sent until it is back." while the service is saying the invitation is paused. — ours (V1's walk, 0.19.8) **0.19.9** **Shipped in 0.19.9.**
- ~~A window another computer has open on your board keeps the old page after your app updates.~~ **Shipped in 0.19.3**: the page reloads itself when its board comes back as another build.

### Stores
- ~~The live privacy answers don't match our own privacy policy.~~ **Done 2026-12-15**: costmo published Apple's and submitted Google's, now in review. The answers are in the phone repo's docs/store/CONSOLE-ANSWERS.md.

### Bugs and wording
- ~~**Opening a conversation, desk or meeting.** Today: one request for the newest 80 entries (over half are tool lines), a spinner until it arrives, then all 80 drawn at once. Measured on a simulator, the drawing is 0.04 to 0.27 s, so it doesn't explain the seconds costmo saw; waiting for every computer at a cold start, and a leftover request on coming back, each can. Nothing is kept between opens, and every 2-second check and every key typed draws the whole list again. On a cold start nothing shows until every computer has answered. Wanted: a small first page already at the end; older pages filled in above without moving the reader; only changed rows redrawn; recent conversations kept in memory; each computer drawn as it answers. The board already supports it on every version the phone accepts, and keeps the newest 400 entries an agent. — costmo, 2026-12-13, next phone update [11102, 11103, 11123; plan: 0.19.2.md; useConversation.ts; DeskPane.tsx:558; MeetingPane.tsx:910; useFollowEnd.ts]~~ **Shipped in 0.19.2.**
- ~~**Skipped messages after time in the background.** With more than 80 new entries, only the newest 80 arrive and the rest are never asked for. The board's half was measured 2026-12-13 (199 waiting, 80 sent, 119 skipped); not yet seen on a phone. — costmo's item above covers it [httpBoardApi.ts:87; db.js recentTurns]~~ **Shipped in 0.19.2.**
- ~~The app can stay on "Can't reach the Orchestratinator service" after a network drop until it is restarted. Seen once, in a simulator; cause unknown. The phone developer's first pick. — ours [phone obs, 12-05]~~ **Closed 2026-12-15: iOS's own state on a simulator; costmo's iPhone recovered by itself.**
- **Taken in 0.19.6, the phone round** (its "smaller bugs", 2026-12-17; the phone repo says which were already fixed): the seat message on an offline computer, browsing to a folder again, Loading for 2 seconds on a new session, "The second session didn't start" drawn at the end, full-speed checks while the service struggles, the designer's three, and an empty session id. They are struck below.
- ~~With every seat in use, an offline computer shows the seat message instead of "Offline".~~
- ~~Adding an agent can ask you to browse to the folder again, where it could do that itself.~~
- ~~A new session shows Loading for up to 2 seconds.~~
- ~~"The second session didn't start" is drawn at the end of the room instead of at its time.~~
- ~~The app keeps checking at full speed when the service is struggling.~~
- ~~From the designer, not checked: the iPad "Needs you" pill is too wide; Autopilot leftovers; "Add a team" with the new wizard.~~
- ~~In a meeting, the To choice goes back to Everyone after you look at another agent and return.~~ **Ruled by costmo in 0.19.6: the To choice is kept.**
- ~~An empty session id from the board would be followed.~~
- ~~Left from 0.19.6: a message of files alone reads as `<id>/<name>` on another device (a `files` field on `desk.delivery` would let it draw the names); `held: 'compacting'` drawn in the wrong words; the designer's hairline above a short Prompts list on two panes. — ours [core bl; 13496, 13270, 13759] **0.19.8: the page draws it as the file; a note behind a leftover desk is still raw (0.19.9)**~~ **0.19.10: drawn as its file on the phone (M2); compacting read correct (M3), hairline gone (M6).**

## 9. The service
- A tab you left open on a shared board keeps its live view after your session expires or the plan lapses, until the tab closes. Sign out is hidden in production, so nobody meets it that way. Small. — ours, next service change [svc obs; internal/web/site.go:330] **shipped in 0.19.8**
- After you remove a guest, phone alerts can take up to 15 seconds to notice. — costmo, out of 0.18.5 [internal/push/watch.go:19; 10516] **shipped in 0.19.8**
- ~~A web page seen when a seat is on another computer still says "license".~~ **Shipped in 0.19.6**: "seat".
- Reinstalling the app leaves the old copy listed until someone presses Forget. — ours, nothing retires them automatically [5531] **Closed in 0.19.8: Forget for offline boards is in Settings since 0.17.7, walked**
- ~~0.18.6 is merged but not live.~~ Production runs v0.19.6 since 2026-12-18.

### Computers
- ~~Open in VS Code on a real Linux desktop, and on a Mac with VS Code running but no window open.~~ **Not pursued (costmo, 2026-12-20: VS Code edge cases).** [R-0.18.6; core bl]
- ~~The Linux app on a real Intel or AMD machine.~~ **Closed 2026-12-20:** there is no such machine to hand, and the Pi (arm64), the three Linux VMs and the x86 emulation runs cover it. The x86 AppImage is the same code with another Electron binary from the same build config. [desktop phase-5]
- ~~Autopilot in the app~~ **Closed 2026-12-20:** costmo has used Autopilot a lot in the app; his use counts. [FU:689]

### Core
- Two release page runs on one Mac overwrite each other's copy (`$TMPDIR/orch-release-pages`), so the first one's checks stop with "command not found". The folder needs a name per run. — ours (QA, 2026-12-13); **shipped in 0.19.7** [`run-release-pages.sh`; 11457]

### Desktop
- From QA's 0.19.8 review (desktop #36): A2's read-only-folder row can't fail; nothing bounds D7(a)'s 10 s wait at uninstall; A1's error code is logged nowhere; publish doesn't pre-check icon.ico. **0.19.9** **Shipped in 0.19.9 (Q4).**

### Service and membership
- From QA's 0.19.8 review (service #27): the 60 s interval has no test pinning it; one membership-error row tests a case production can't produce; a narrow race (Narrow before Store). **0.19.9** **Shipped in 0.19.9 (Q5).**

## 16. On old lists, but finished

Some files still show these as open. They are not.

- A guest's page checking at full speed while your board is away (the page's half).
- "Thinking…" shown while a prompt waits for you.
- The old folder-trust question, which the floor's Claude Code no longer asks.
- Taking an agent onto a new floor landing on "all floors", and most of the meeting Resume wording.
- A guest's idle agents losing their tools every 15 minutes or so, and late alerts after an upgrade.
- Agents inside a repository made above them.
- A usage limit or other Claude error missing from Needs you.
- A board restart losing work or an open question. Work that can't be safely repeated is said on the agent, with your words handed back.
- Forget for old computers, on the desktop and the phone.
- Guests seeing the old name of a renamed building.
- An expired code for someone invited again (fixed, with a test).
- A guest who was removed, invited again and then left still reading "removed you".
- Clear words when the Linux app can't install an update from its folder.
- Phones and guests reading offline for a minute at start when nobody is signed in to Claude Code, and empty teams after the built-in board restarts.
- Tests that secrets stay out of the service's error logs.
- The Windows release script reporting failure after success.
- The 0.17.13 and 0.17.14 leftovers, apart from the phone's device checks.
- The designer's store pictures and text, in both stores since 2026-12-05.
- The site's "from the apps' next release" lines about seats. Gone from the live product page (read 2026-12-13).
- The Beta mark, the "not in the app stores yet" line, and the FAQ's "Is there a Linux app?".

### Files sent to an agent (left from 0.19.5), in part
- A held bubble kept past 10 minutes, and a Deny reason lost over a restart's gap (0.19.5's review). **Shipped in 0.19.8.**

## Found stale on 2026-12-21, against the lanes' own records

- Seat packs chosen before logging in go back to none at checkout, for existing customers only. The page shows the right price. 2 to 3 hours. — no ruling [11053, 11094] **Shipped in membership 3.4.3, live 2026-12-16** (AIM follow-up-tasks.md:382).
- A warning before sending a large file on cellular. — ours [phone brief] **Shipped in phone 0.19.6 (C).**
- File names and a thumbnail under messages you send. — ours [MeetingPane.tsx:1029] **Shipped in phone 0.19.6 (B).**
- Tablet: popovers instead of sheets, and separate Attach and Prompts buttons. — ours [phone brief, R10] **Shipped in phone 0.19.6 (D).**
- Choice descriptions on a single-question card. Today they are only in the larger sheet. — ours, needs the designer [phone obs, 12-02] **Shipped in phone 0.19.2 (P11)**: the card draws each choice's detail (AskCard.tsx).
- Installing our repo on a PC with no Python fails. GitHub's builds are fine. [OBS:78] **Closed 2026-12-13:** a plain install worked 3 of 3 (desktop OBS:78).
- The copy script drops `--` (desktop OBS:49). **Shipped in 0.19.10** (`in-a-copy.mjs`).

## Done, moved 2026-12-21: finished stages and history taken out of open entries

1. **Stage 1: core, desktop, Windows and Linux.** Released as 0.19.9 ([0.19.9.md](0.19.9.md)). Defined as everything open in sections 4–7 that is not a feature, but it took only the items marked "0.19.9" (costmo's 2026-12-19 rulings and QA's 0.19.8 findings). The faults it left are in 0.19.11 (costmo, 2026-12-21).
2. **Stage 2: the phone.** Released as 0.19.10 ([0.19.10.md](0.19.10.md)). It took section 8 only, so phone work filed elsewhere was missed (the offline Disconnect in section 12, and items only in the phone repo's own list). **costmo, 2026-12-21: everything that needs a phone update is one group, wherever it is filed.**
§8 note: Every item needs a new store release. You kept the phone out of 0.18.5, and no 0.18 release so far has included it. [10516]
§8 note: Ruled 2026-12-17: see Won't do. Kept, not in 0.19.6 (costmo, 2026-12-17): teams shared with you (buildings joined on the desktop, not shown on the phone).
- A program started in a particular way from Git Bash can outlive its stopped agent. — ours [CLAUDE.md, task 348 F5] **0.19.9 (P18): measured, any `&` in a Bash call escapes `taskkill /T`; only a Job object per agent reaches it; rig kept** **0.19.9 built a Job object and costmo ruled it back ("Back to 0.19.8 = Mac"). Open: the background-work entry in core's `docs/backlog.md`, not taken.**
- **Android, corrected 2026-12-15 (costmo: the old list was "grossly out of date").** Proven on costmo's own tablet (K10C, Android 13): pairing by scanning the code with the camera (costmo, in December and again on 12-15); push notifications (12-05, 9:32 a.m. Pacific, 0.17.9); and on 0.19.2 from Google Play on 12-15, the update over 0.17.9, conversations, the keyboard, sending a message, Airplane Mode, upright and sideways, light and dark. On the emulator: tapping a notification opens the agent, and answering a permission (12-05), and a meeting with its Lead (12-15). The phone repo's `docs/agents/android-proven.md` is the one current list.

- Windows: a program run through cmd.exe outlives its limit. **Closed 2026-12-21:** since 0.19.9 (W1) `claude.cmd` runs its program directly (host/plan.js `shimTarget`).

- Remove "(License key in today's app)" from the account page. [AIM:335] **Shipped in membership 3.4.3 (membership 15692).**
- Pre-ship misses `/orchestratinator/`; dropping `service-plans` leaves plans in the buy panel. [theme PR #14] **Done: pre-ship walks it; verify-landing-page.py:445-465 fails a product with no button (theme-developer 15693).**
- The banned-claims check doesn't run on the live page; nothing catches a half-filled section. [ship-to-production.md] **Half done: pre-ship.sh:110-125 runs the claims check on the rendered pages (theme-developer 15693).**
- Seat packs: automated tests; membership's CLAUDE.md paragraph. [AIM:348] **The paragraph is done: docs/agents/plans.md (membership 15692).**

- Disconnect while offline: tell the service once back online, so the key stops working and alerts stop. [sessionStore.ts:184] **Shipped in phone 0.19.2 (P4): sessionStore.ts:186 hands the Disconnect to owedStore.ts, which tells the service once reachable (mobile-dev 15694, read 2026-12-21).**

- Service: a test that passes with its feature removed; a missing stop that could leak on reconnects; the 60 s interval unpinned. [svc obs] **Shipped in 0.19.9 (Q5) (service-developer-2 15696).**

- A desktop quit leaves its process for up to 7 minutes on a busy Mac. [core bl] **Mitigated in 0.19.6: the process is ended 20 s after a quit (desktop-dev 15697).**
- Two copies of the app on one board confuse "someone is at the computer". [R-0.17.8] **Shipped in 0.19.9 (N3a, presence.ts) (desktop-dev 15697).**
- A page reload, or a guest closing theirs, read as leaving. [R-0.17.8] **Shipped in 0.19.9 (N3: a reload keeps its window id).**
- The hand-installed host guard treats `localhost` and `127.0.0.1` as two boards. [OBS:28] **Done: board.ts:52 sameBoard (desktop-dev 15697).**
- A revoked guest still listed as "reconnecting". [designer, 6466] **Done: guestPresence skips a cut operator (src/floor.js:495-505, read 2026-12-21).**
- Windows: if the app dies without stopping, nothing cleans up. [task 340] **Shipped in 0.19.7 (item 6, task 340) with the desktop half (HOST_STOP_GRACE_MS).**
- Desktop: no test for the per-computer limit line; `sharingAsked` with no service. [FU] **Per-computer limit row done: test/seats.spec.ts:302.**
- Desktop: no test for a key check that never answers, a quit during Claude Code's install, a quit with a room that never answers, a host that ignores its stop. [FU] **The room case has a unit row (meeting-hold.spec.ts:14).**
- Desktop: the build copy misses a damaged `node_modules`; the mutation tool can use the wrong install; a killed run leaves its board. [FU, OBS] **Mutation tool's install check done: scripts/mutate.mjs:69.**
- Desktop: an engine-strict `.npmrc` for Node 26; `.github/modernize` stops lint; npm audit in dev tooling. [OBS] **engine-strict .npmrc done.**

- [Membership] Otter Blocks' older Stripe library runs for our checkout. **Closed 2026-12-21:** the Stripe checkout tests run on staging with Otter Blocks active (15.10.0 loads), and passed at their releases; PHPUnit's contract test covers a site without Otter (membership 15699).

## 0.19.11

- [Membership] Free sign-up doesn't check the request came from our site. **Done 0.19.11, 2026-12-21:** inc/class-aim-api-service.php signup() refuses a missing/foreign Origin; AIM_API::is_same_origin() (inc/class-aim-api.php:136); ServiceApiTest 5 rows, mutant 5/5 red; PHPUnit 1051/1051; staging 403 aim_cross_origin (membership 15720).
- [Website] An mcpservers.org badge beside Glama's. **Done 0.19.11, 2026-12-21:** README.md:209, patch sha256 886f5f86… applied on 0ee631b (seo-and-ai-search).
- [Designer] No golden baseline for the svg-mono, png, tier and desktop icon sets. **Done 0.19.11, 2026-12-21:** validate.py goldens 9→68 entries; desktop-icon check_goldens.py, 29 files; mutants fail, re-saved PNG passes (designer 15731).
- [Membership] "Give a plan" failing at Stripe leaves a $0 order; two within a second both go through. **Done 0.19.11, 2026-12-21:** inc/class-aim-comp.php mark_failed(); has_unsettled_plan_comp() counts paid-unlicensed; CompTest rows, 5/5 mutants red; PHPUnit 1055/1055; comp-plan.sh sandbox pass (membership 15749).
- [Website] Text links on ordinary pages: #AD4D09, underlined (decided by site-designer). **Done 0.19.11, 2026-12-21:** theme 2.16.17, src/scss/_links.scss; 12-page probe rgb(173,77,9) underlined; landing pages byte-identical (theme-developer 15745).
- [Website] M3 sourced: host/mcp.js:299-306, :345-362; test/host.mjs:2040-2096 (brand-qa 15738).
- [Website] Letting AI agents buy a plan. **Closed 0.19.11 (costmo 12-21): works today; the live page gives agents the Offers and plan links in JSON-LD (seo-and-ai-search).**
- [Membership] Seat packs have no automated tests. **Done 0.19.11:** QA's 13 F5.6 inversions green→red; SeatPacksTest, PlanChangeTest, Subscriptions/BuyPanelHeldPlan Jest rows; PHPUnit 1060/1060, Jest 540/540 (membership 15785).
- [Desktop] Mac: a quit into an update with another instance open. **Done 0.19.11:** ShipIt waits for the last instance; 0.19.9→0.19.10 on the mini, codesign passes (desktop-mac-mini 15786). The shared ShipIt cache fault it found is fixed this round.
- [Website] Nothing catches a half-filled landing section before a release. **Done 0.19.11:** scripts/verify-landing-page.py HalfFilled, pre-ship step 4; 5 mutants fail, intact passes; 6 landing pages 0 failures (theme-developer 15812).
- [Membership] Two plans on one account: the key just pasted decides. **Done 0.19.11:** remember_pasted()/pasted_license_id(), from_licenses(…, $pasted); 7/7 mutants red; PHPUnit 1065/1065 (membership 15813).
- [Core] test:claude stops partway on Windows; test:service fails as committed on Windows; Windows page checks never clear old Chrome profiles. **Done 0.19.11:** core-windows patch ea206c02 (test/claude.mjs:625, test/service.mjs source(), drive.mjs runningCommands); PC: claude 172 (8 known), service 746/0 LF and CRLF, sweep probe {true,true}; unfixed runs red (15817).
- [Website] The portfolio says "MCP Orchestratinator" and "self-hosted". (theme) **Done 0.19.11:** theme 2.16.17 step 2026-12-21-portfolio-orchestratinator-card, on staging; brand-qa PASS 15836. Production with costmo's `wp appideas-theme update`.
- [Core] check-sessions isn't in the release page run; unused `countTable`; test:service leaves a backup in `data/`. **Done 0.19.11:** run-release-pages.sh ALL + sessions (81/81); countTable and its statement removed (src/db.js); test/service.mjs removes each restore's snapshot (746/0, data/ unchanged); smoke 91, admin 116, auth 95, board-log 15, floor 2710, all 0 failures, load 70-105.
- [Membership] An upgrade during a seat-pack removal can charge too little (no Keep after an upgrade, costmo 12-21). **Done 0.19.11:** removal_final (schema 20), Keep refused with existing words, keepable:false; 6/6 mutants red; PHPUnit 1070, Jest 541; seat-packs.sh, plan-upgrade.sh sandbox pass (membership 15848).
- [Service] Erase a removed phone's name on old records. **Done 0.19.11:** devices.go:218-246 Remove deletes the Key; migration 022; TestMigration022ErasesWhatRemovedPhonesLeft; privacy-facts.md:19,:24. make verify clean, 84.4%; prove subset 40/40 (service 15855).
- [Service] Pasting a plan key makes a new key and leaves the old one working: revoke the old one when the new one is made. **Done 0.19.11:** license.go BoardKey; TestAPlanKeyIsRevokedWhenAnotherKeyTakesItsBoard + lock-order test. make verify clean, 84.4%; prove subset 40/40 (service 15855).
- [Service] A relayed stream cut partway leaves no access-log line. **Done 0.19.11:** logging.go:101-135, TestAStreamEndedPartwayIsStillLogged. make verify clean, 84.4%; prove subset 40/40 (service 15855).
- [Service] `watch.go` compares `any` values; `prove-tests-can-fail.py` "\s" warning; old store-screenshot keys on development. **Done 0.19.11:** watch.go sameConn + test; py r-prefix, parses under -W error; Alex Morgan/Jordan Lee keys cleared (401), walk.sh:149 fixed. make verify clean, 84.4%; prove subset 40/40 (service 15855).
- [Desktop] The slow-quit fix at normal priority. **Done 0.19.11:** nice 0, 6 quits 571-826 ms, published 0.19.10 and this round's copy (desktop-mac-mini 15896).
- [Desktop] Windows: an uninstall deletes the `node.exe` another install uses. **Done 0.19.11:** squirrel.ts:143 ownNode (desktop-windows patch); squirrel.spec green Mac+PC, 3 mutants. (desktop-dev 15899)
- [Desktop] A clock set back stops a guest's renewal. **Done 0.19.11:** guest-renewal.ts:42; guest-renewal.spec:52, mutant caught. (desktop-dev 15899)
- [Desktop] A stray line under People you invited when nobody is invited. **Done 0.19.11:** settings.css:296; service.spec:666. (desktop-dev 15899)
- [Desktop] Old `credentials.json` files stay readable by other accounts. **Done 0.19.11:** credentials.ts:35 made 0600 at start; credentials.spec:112, mutant caught. (desktop-dev 15899)
- [Website] Live-site claim M4 needs a source. **Done 0.19.11:** product fixed: desktop.ts:1181, no keyless /v1/pairing; service.spec:1593 (service.seen [] before and after); claim holds as worded. (desktop-dev 15899)
- [Desktop] A packaged test launch takes orchestratinator: links on Windows. **Done 0.19.11:** join-link.ts:61; join-link.spec, mutant caught (desktop-windows, desktop-dev 15899)
- [Desktop] `.github/modernize` stops lint; one stale comment (guest-renewal.ts). **Done 0.19.11:** eslint.config.js ignores it, lint clean (desktop-dev 15899)
- [Membership] A leftover account ID is made for a deleted buyer. (service) **Done 0.19.11:** account_id_for_user() mints nothing for a missing user; person() null; buyer/returned_to null only for a deleted account; 2/2 mutants; PHPUnit 1084 (membership 15908). Service side: service-developer-2 reads null.
- [Membership] WordPress's export and erase tools miss orders, licenses and the event log. (privacy page) **Done 0.19.11:** inc/class-aim-privacy.php (exporter + eraser); PrivacyTest 9 rows, 10/10 mutants; PHPUnit 1093; dev site export/erase run; no privacy-page change; brand-qa PASS 15923 (membership 15921).
- [Website] GA4 hits and utm tags on production. **Done 0.19.11:** walk-download-tracker.js on production 17/17 events; utm tags in page_view dl; plan=city panel opens (theme-developer 15950).
- [Core] 148 kept mutants no longer apply. **Done 0.19.11:** stale-mutants.mjs 0 of 1627; 143 re-anchored, 5 removed (behaviour ruled away: needs/nudges 2026-12-02, buildingPicker, board-tab polling 0.18.4); not yet run red.
- [Core] 60 skill scripts stop processes by command line. **Done 0.19.11:** own-pids.sh (end_chrome/end_pids), drive.mjs ORCH_CDP_PIDFILE + endBrowser; 46 run-check-*.sh and the rest converted; ask/reading/freeze/sessions green with no Chrome or board left; handoff-walk.sh and two-rooms-fixture.sh by reading only.
- [Desktop] R2 on Linux. **Done 0.19.11:** arm64 AppImage ee6cedb0, CC 2.1.345, local scope and --mcp-config seat path; reconnected under the new name before the take; whoami per desk correct (core-pi 15993).
- [Membership] Abandoned checkouts' accounts and orders are never cleaned up. (privacy page) **Done 0.19.11:** inc/class-aim-abandoned-checkouts.php daily job, 7 days, Stripe-confirmed unpaid; AbandonedCheckoutsTest 44 rows, 31/32 breaks red (A6 equivalent); PHPUnit 1137; staging sandbox walk 13/13; privacy bullet passed (membership 16019-20).
- [Service] Fold v33.2 to v36 into the `service.tunnel` contract. **Done 0.19.11:** service.tunnel v56 set by coordinator-2 from service's folded file; 36 old keys unchanged but version_note, v37-v33.2 added; diff = board.
- [Desktop] G1 on Linux. **Done 0.19.11:** arm64 copy as guest of the mini's owner app; New desk here made hq/g1c via the guest host's seat file; the folder's own lin/g1c untouched; whoami per side correct (core-pi 16049).
- [Desktop] The slow-quit fix: a Dock click around a quit. **Done 0.19.11:** a reopen 0.3 s into a quit opens a fresh window on the same profile; the lingering-process case can't be made on cue, and is read in the loaded rerun if one turns up (desktop-mac-mini 16053).
- [Desktop] Real Claude Code: whether `claude plugin update` repoints a directory marketplace. **Done 0.19.11:** yes on CC 2.1.349; equip's stale repair works as built (desktop-mac-mini 16061).
- [Desktop] Docs: how to move to another board later. **Done 0.19.11:** docs/run-from-source.md:186-199 (host); the app has Board ▸ Change Board… (desktop-dev 16022); brand-qa review sent 16085.
- [Website] The internal marketing facts file stops at 0.15.0. **Done 0.19.11:** docs/marketing-facts.md re-anchored to 86d4e65, 204 same / 0 moved / 0 unsure; changed facts corrected; README claims cited.
- [Desktop] Real Claude Code: a clean exit. **Done 0.19.11:** CC 2.1.349 haiku; /exit does not end a -p desk; code 0 only when the host closes input; desk-exit-probe rows green (desktop-mac-mini 16089).
- [Desktop] Real Claude Code: the record order around a permission. **Done 0.19.11:** CC 2.1.349: tool_use precedes can_use_tool by 5-12 ms, same tool_use_id; the run counts from the answer; L2 stands (desktop-mac-mini).
- [Desktop] Real Claude Code: a dialog the floor declines. **Done 0.19.11:** CC 2.1.349, an MCP elicitation answered with the host's deny becomes {action:cancel}, turn ends success (desktop-mac-mini 16092).
- [Desktop] A guest's files alone to the owner's desk, on a screen. **Done 0.19.11:** walked on the mini, owner and guest screens PASS (files-alone-owner.png, files-alone-guest.png); its finding is fixed this round (desktop-mac-mini 16096).
- [Desktop] Real Claude Code: a restart after Sign in. **Done 0.19.11:** measured on the mini (desktop-mac-mini 16126): a running signed-out desk takes a sign-in made by another process only after ~30 s (still "Not logged in" at +5…+25 s, in at +31.2 s, catching up on all 7 messages). A new process is signed in at once, so the host's restart is what makes it immediate.
- [Service] An email to a plan's buyer when a new computer uses the key. **Done 0.19.11:** v34.go tellBuyer, no computer name, at most once an hour with the held-back count; words v1.2 word for word; three named tests; prove 88/88; live on the dev service 0.19.11+7a39f82 (service 16108). Brand-qa PASS on the rendered N=1/N=3 (16120). The address is the buyer's WordPress email from /service/license/account's `account`, at every paste, browser sign-in or not (service 16138).
- [Service] Test walks can't sign in on staging (reCAPTCHA). **Done 0.19.11:** AIM_RECAPTCHA_TEST_TOKEN in staging's wp-config passes aim_service_signup and aim_service_signin_link only; never checkout or login, never under 32 characters, never on appideas.com/www (inc/class-aim-recaptcha.php). 8 rows in RecaptchaTest, 9/9 breaks RED, PHPUnit 1145/1145; live on staging: a wrong token 403, the test token passed (membership 16146).
- [Website] Stripe and reCAPTCHA scripts load for every `/orchestratinator/` visitor. **Done 0.19.11:** loadStripe from @stripe/stripe-js/pure (stripe.js:11), reCAPTCHA preloaded when BuyPanel opens (index.jsx:238); BuyPanelScripts.test.jsx 3 rows, 2/2 breaks RED, Jest 544/544. On staging: page load fetches nothing from Stripe or Google; at add-a-card, Stripe.js loads and 5 card frames mount only after "Add payment method" (membership 16146, 16148).
- [Membership] PR #14's I5 (an upgrade offered without a same-size pack). **Closed 0.19.11:** moot, production has all six pack prices (Town 9/10, City 11/12, Metropolis 13/14; /wp-json/aim/v1/products read 20:23Z, membership 16173).
- [Website] Pre-ship's banned-claims check does not render /orchestratinator/ (k11, k36) (QA PR #15 Info 4). **Done 0.19.11:** pre-ship step 2c renders every landing slug against the unscoped bans plus its own; k11 exempts catalogue-filled price cells only; all 6 landing pages 0 failures; mutants fail k11 and a planted Tokes line fires k36 (theme-developer 16177).
- [Service] A used pairing code presented again within 10 minutes mints a new Key. **Closed 0.19.11:** already fixed since v23 (0.17.3); a code redeems once (internal/store/devices.go:19, RedeemPairCode, service 16178).
- [Desktop] A guest's host slowed by a large file on Windows. **Done 0.19.11 (no code change):** measured on e3-pc15, published 0.19.10 guest app, dev service 0.19.11+7a39f82. A 95 MB file and 3 × 20 MB arrived whole, with 0 timed-out/not-delivered/retry lines (about 40 on 0.19.4/0.19.5). /api/floor through the hop: p90 under 2 s during the files, 0 failures in 380. The host alone: max 33 ms, lag 4 ms. Fixed by 0.19.9's drain and 0.19.10's S1 windows (core-windows 16180).
- [Core] The light --muted text is 4.42:1 on --bg (styles.css:24) (designer 16171). **Dropped 0.19.11:** costmo's 12-13 rule, contrast work is out unless a real person has a real problem; none has.
- [Membership] No runbook for rotating token signing keys. **Done 0.19.11:** docs/licensing-architecture.md, "Rotating the signing key" (membership 16202).
- [Membership] "(License key in today's app)" leaves the plan key label. **Closed 0.19.11:** already removed 2026-12-16 (plans.md:89; Subscriptions/index.jsx:136 reads "Settings ▸ About") (membership 16202).
- [Desktop] A meeting whose Lead is offline, with real Claude Code (part of a line). **Done 0.19.11:** the owner desk's question stood with the operator by +3 s (desk.permission, needs[]), with no lead_rerouted (deliverable() refuses an offline host); answered, idle at +3 s (desktop-mac-mini 16219).
- [Core] No page row for a guest desk in its own popout when the owner opens the meeting's window (0.16.3 Info 2). **Done 0.19.11:** check-meeting-shared.mjs, four new rows, PASS 31 of 31 on the tree (load 13–18); mutants `others = 0` (src/floor.js) and the page ignoring `others` (src/ui/floor.js) each turn the four red in a copy; mutants-meeting-shared.page.json has both. No src change.
- [Desktop] Activating another account's key leaves the last account's seat in use: release it. **Done 0.19.11:** service-connection.ts:1034, useKey gives the seat back as Sign out does; service-connection.spec (desktop-dev 16243: unit tier 885/885, 28 of 28 new mutants caught).
- [Desktop] macOS "prefer tabs" in full screen: a new floor window joins as a system tab. **Done 0.19.11:** no code change: Electron 45.2.3 disallows system tabbing with no tabbing identifier; a row at floor-windows.spec.ts:339 with a mutant (desktop-dev 16243: unit tier 885/885, 28 of 28 new mutants caught).
- [Desktop] A very short sharing pause can be missed. **Done 0.19.11:** guest-sessions.ts:209; guest-sessions.spec, 3 mutants (desktop-dev 16243: unit tier 885/885, 28 of 28 new mutants caught).
- [Desktop] Under heavy load signed-out can read as signed in. **Done 0.19.11:** claude.ts:46, a timed-out look is asked once more; claude.spec (desktop-dev 16243: unit tier 885/885, 28 of 28 new mutants caught).
- [Desktop] Settings can open the wrong tab. **Done 0.19.11:** policy.ts:130 letInFor; policy.spec and settings.spec (desktop-dev 16243: unit tier 885/885, 28 of 28 new mutants caught).
- [Desktop] Another computer taking a board's connection: this one gets only a general message. (designer) **Done 0.19.11:** content-and-copy's string (brand-qa PASS 15983), desktop.ts:1320; service.spec (desktop-dev 16243: unit tier 885/885, 28 of 28 new mutants caught).
- [Desktop] Moving a seat between browser sign-in and plan key can show the wrong phone sentence. (service) **Done 0.19.11:** license.ts:389 reads v37 plan_key; license.spec, 2 mutants (desktop-dev 16243: unit tier 885/885, 28 of 28 new mutants caught).
- [Desktop] About shows nothing while the browser sign-in waits; a second press says "Sign-in cancelled." **Done 0.19.11:** settings.ts:1389; service.spec, 2 mutants (desktop-dev 16243: unit tier 885/885, 28 of 28 new mutants caught).
- [Desktop] The bell's window row can count a desk twice. **Done 0.19.11:** tray-menu.ts:125; tray-menu.spec, attention.spec (desktop-dev 16243: unit tier 885/885, 28 of 28 new mutants caught).
- [Desktop] Signed in by a plan key, Phones and tablets lists only this computer's phones. (designer) **Done 0.19.11:** devices.ts:162 and settings.ts:705 read v37 removable; devices.spec, service.spec (desktop-dev 16243: unit tier 885/885, 28 of 28 new mutants caught).
- [Desktop] A plan key pasted against a service without the route says "didn't answer". **Done 0.19.11:** license.ts:163; license.spec (desktop-dev 16243: unit tier 885/885, 28 of 28 new mutants caught).
- [Desktop] An invitation link opened twice leaves the code field empty. **Done 0.19.11:** joined-boards.ts:79; service.spec (desktop-dev 16243: unit tier 885/885, 28 of 28 new mutants caught).
- [Desktop] After Cancel at the seat question, the plan key must be pasted again. **Done 0.19.11:** desktop.ts:1131; service.spec (desktop-dev 16243: unit tier 885/885, 28 of 28 new mutants caught).
- [Desktop] A Claude Code sign-out while the app runs isn't seen by the app's own page. **Closed 0.19.11, no change:** the floor's own Sign in covers the running case, the app's page is under the floor then, and a false "signed out" would stop a working host (15329, desktop-dev 16268).
- [Desktop] macOS/Linux: `~/.orchestratinator/bin/node` points nowhere once the app is deleted. **Closed 0.19.11, no fault:** a trashed Mac app or deleted AppImage runs no code; the link left makes a hook do nothing on a computer with no app (desktop-dev 16268).
- [Desktop] The host's dialog close can't take Electron's native folder dialog down. **Dropped 0.19.11:** Electron 45.2.3 cannot close an open folder dialog; the only route changes how the dialog comes forward on three systems, for a dialog left open 10 minutes (desktop-dev 16268).
- [Desktop] reportTop's open-picker term changes nothing on a tall screen. **Closed 0.19.11, no fault:** traced: the term adds the 16 px for the popout's shadow when the picker is last in the tab; a comment says so (desktop-dev 16268, a read of the code).
- [Desktop] A meeting whose Lead is signed out, with real Claude Code. **Done 0.19.11:** real Claude Code on both hosts; the owner desk's question stood with the operator by +3 s, no lead_rerouted (floor.js:3787 signedOutWhy); answered, idle at +3 s (desktop-mac-mini 16270).
- [Service] The access log has no Key kind: a `via` word on `BOARD relay` lines (the path stays out by rule). **Done 0.19.11:** named prove 7/7, make verify clean at 84.5% (service 16273).
- [Membership] PR #14's I3 and I4. **Done 0.19.11:** I3 measured on a Stripe test clock, no fault (a waiting removal is applied at renewal). I4 a real fault (the buyer paid for one pack and held the other), fixed: Remove and Keep are refused with the existing aim_addon_busy while the renewal is a draft (AIM_Stripe::renewal_is_drafted); 5 rows, 4/4 breaks RED, PHPUnit 1150/1150, the sandbox walk agrees after (membership 16289).
- [Desktop] A room raised while resizing comes out one title bar short. **Closed 0.19.11, no fault:** floor.spec.ts:161 reads the room's outer size as [620, 540] after the floor's resize; mutant caught (desktop-dev 16292).
- [Desktop] /health says `commit: null` in the app. **Done 0.19.11:** board-launch.ts pinnedCommit passes ORCH_BUILD_COMMIT; board-launch.spec 5/5, built-in-board.spec 14/14, 2 mutants caught (desktop-dev 16292).
- [Desktop] R2 and G1 on Windows. **Done 0.19.11:** copy OrchW1911 (3e21dc4), real Claude Code 2.1.353. R2-1–4 PASS; R2-5a failed on 0ee631b (host/index.js:1245, C:/ keys against C:\ dirs) and passes on core-windows' keyAbove patch (sha 76947cc1…; test:seats and test:host all passed on the Mac); R2-5b–f PASS on the patch; G1 PASS by a real press (desktop-windows 16310).
- [Desktop] A Windows shot of the board page's header (owed since 0.17.4). **Done 0.19.11:** desktop-windows' three shots on 3e21dc4 (1440, 1000, ⓘ open); the designer: MATCH, nothing wrapped or clipped (16329).
- [Desktop] On a Mac, the paperclip's chooser and drop/paste on a desk (part of a line). **Done 0.19.11:** on the mini with real Claude Code: a drop and a pasted PNG made chips and reached the agent with the exact bytes; the paperclip opened AppKit's open panel, read from the window list (desktop-mac-mini 16319, 16333).
- [Desktop] On the Pi: the board key saved as basic_text though the keyring is open (found 0.19.11, desktop-pi 16259). **Done 0.19.11:** credentials.ts passwordStore names the keyring for a profile with no secrets; an existing profile keeps what it had, so none is reset (credentials.spec 21/21, 9 of 9 mutants). On the Pi, build 94759016…: a fresh profile uses gnome-libsecret and reads its key after a relaunch; a copy of the Pi's own 0.19.10 profile keeps "auto", its key and its sign-in (desktop-pi 16339). Open in Claude through lxterminal: opened in front (16282).
- [Desktop] Replace this plan key: a button that makes a new key for the account and revokes the old one at once. **Done 0.19.11:** service v37 POST /v1/me/license/replace (buyer only, by browser sign-in; the plan taken back from any account that used the old key); desktop service-connection.ts:608, settings.ts:1282, a service.spec row plus 9 mutants; brand-qa PASS on words (16149); the designer MATCH on 14 shots (16348); walked in the real app on the dev service: the new key at +494 ms, the old key 404 key_unknown after, the new 200 (desktop-dev 16346).
- [Desktop] A Legal panel: the shipped license files, and links to the privacy policy and terms on appideas.com. (designer) **Done 0.19.11:** legal.ts:40, forge.config.ts:115; all four files in the Mac package (Resources/licenses) and on the arm64 build (desktop-pi 15980); settings.spec.ts:407 opens each file, 18/18; brand-qa PASS (15982), the designer MATCH (16348) (desktop-dev 16362).
- [Desktop] One sentence covers "seats changed five times" and a refused key. **Closed 0.19.11, nothing to build:** the service never refuses a look for its Key (v34.go:189), and after five changed answers "The service didn't answer. Try again in a moment." is true; a second sentence would be new words (desktop-dev 16362).
- [Core] Windows: a desk's background work outlives Leave and quit. **Dropped 0.19.11 by costmo ("Drop the line"):** Windows stays like the Mac. The route core-windows measured (16375) is recorded in docs/retired/core-backlog-completed.md; not built.
- [Desktop] Two computers as one board, one taking the connection as it is forgotten, can add an extra computer. **Closed 0.19.11, stale:** 0.17.13's takeBack is gone; since 0.19.4 registerHere (service-connection.ts:1085) keeps the id the service answers, so nothing is left over (desktop-dev 16385, read from the code).
- [Desktop] An update downloaded, then a SIGTERM, exits without its shutdown. **Closed 0.19.11, no person's path:** only a `kill` meets it; Cmd-Q, Restart to Update, logout and shutdown all take macOS's quit event, which shuts down properly (measured 2026-11-29) (desktop-dev 16385).
- [Core] Windows with no Node on PATH: the version check's probe starts on `node` and reads "1 of 32" falsely (host/canary.js probeNode looks for bin/node, the app carries node.exe). **Done 0.19.11:** probeNode looks for node.exe on win32 (core-windows' patch, sha 99523b4b…); the test:host row is red on 0ee631b and on a mutant; test:host all passed on the Mac; in the app on the PC from a PATH with no Node: the banner without the patch, 32 of 32 and no banner on both hosts with it (desktop-windows 16380).
- [Core] A guest's agent idle 15 minutes loses its tool session, and each reconnect draws a "host … reconnected" card. **Closed 0.19.11, no code change:** already fixed by 0.18.5's relayKept. The PC's guest-host log, 29 Nov to now: periodic reconnects every ~22 min until 12-08, then 5 lines in 9 days, each after a run of 504s beside an app update, none from idling (core-windows 16391).
- [Service] An app from before 0.19.9's drain against the 1 MiB / 4 MiB windows (part of a line). **Done 0.19.11:** the v0.19.8 tunnel code and today's, each owning a stand-in board on the dev service: 95 MB whole twice each, every answer 200, nothing refused, cut or stalled; the network moved more than the two apps differ (service 16400).
- [Desktop] A slow or waiting login shell is never ended (machine.ts:57, SIGTERM ignored by zsh -i): the app sits on "Looking at this machine…". **Done 0.19.11 (found and fixed in the round):** machine.ts:57 ends the login-shell read with SIGKILL at its time; machine.spec.ts:44, 22/22; mutant with killSignal removed caught (desktop-mac-mini 16392, desktop-dev 16421).
- [Desktop] Windows: a leftover sessions/<pid>.json refusing a desk (part of a line). **Done 0.19.11, nothing to build:** real Claude Code 2.1.353 on OrchW1911p: Leave and the app's quit remove the files; only a forced end leaves one, and the next start takes the desk anyway (held=floor, no held_by_editor); pid reuse is guarded by 0.19.8's C1 (core-windows 16429).
- [Desktop] The full suite never run on Windows (part of a line). **Done 0.19.11:** 3e21dc4 + patch 5 on the PC, hidden: 1,075 passed, 56 skipped, 6 red, each placed: two pass alone (load), three are Windows rows fixed by patch 5b (tests only), one is desktop-dev's own bell-count row (desktop-windows 16431).
- [Desktop] The packaged check never run on Windows (part of a line). **Done 0.19.11:** test:packaged PASSED on the PC on the 3e21dc4 build with patch 6 (check-packaged.mjs gets a Windows path; its mutant red); HKCU's orchestratinator: link unchanged across its three launches (desktop-windows 16437).
- [Service] An upload past 10 minutes. **Done 0.19.11:** measured: 9 min passes whole; at 11 min the relay answered a bare 499 (found); fixed to 408 (relay.go:414, TestAnUploadTheReadWindowEndedIsToldSo, prove 17/17, contract service.tunnel.v37.1); walked on the dev service: 408 at 600.0 s, logged 408 (service 16332, 16408, 16440).
- [Desktop] The slow-quit fix: a real slow quit with agents seated, under load. **Closed 0.19.11 on measurement:** on the mini at load 82–96, three real agents seated and one message answered: four quits at 591–697 ms, 0 of 6 past 10 s, no "still there" line; a slow quit could not be made, so the 20 s cut-off stands untested by a real case (desktop-mac-mini 16456).
- [Desktop] Windows: the four cache-move checks on a build, and the cache's "could not be read" line. **Done 0.19.11:** on OrchW1911p (3e21dc4): settle moved and deleted the cache 111 ms in; held files (None/Read/ReadWrite) gave both app.log lines and the app opened each time, the next launch clean; the race at 0/60/110 ms and at exit came back each time; a quit 6 s into a 60,000-file delete left 55,422 files, gone 4 s after the next start (desktop-windows 16465).
- [Desktop] Linux: a press in the bell's menu can be lost. **Done 0.19.11:** on the Pi under labwc, build 94a03c0d: costmo's one press of Quit ended the copy and its host (22:08:26Z); the menu is no longer rebuilt under the press (desktop-pi 16474).
- [Desktop] A guest's open window to an offline owner (part of a line). **Done 0.19.11:** two hidden apps on the dev service, the owner away 180 s: the guest page made 63 requests (550 on 2026-11-30), read "This board's computer is offline…", and was back 13 s after the owner returned (desktop-mac-mini 16478).
- [Service] Run the delete-a-person procedure's two production steps once. **Done 0.19.11 (costmo: "Run it, 0 rows"):** every step of docs/DELETE-A-PERSON.md ran on production with an example.test address: 0 people found, "Nothing is left", both transactions COMMIT (one expired login_state removed by the steps' housekeeping line). This Mac was in the trusted sources 22:07:37–22:09:50Z; after: the app's rule only, and /v1/me 401 ×3 (service 16482).
- [Desktop] On the Pi: a folder chosen in the dialog (part of a line). **Done 0.19.11:** costmo's Select at 22:11:08Z; the Take a desk form took /home/pi/pi-r19111/desks/D (desktop-pi 16484).
- [Desktop] On the Pi: a restart (part of a line). **Done 0.19.11:** after costmo's reboot (22:18Z) the Pi's own 0.19.10 app, started by hand, brought its local host up with all 10 desks and its guest host with both; desktop-pi resumed its own session with its history (desktop-pi 16495).
- [Desktop] Windows: agents after a quit and relaunch; --user-data-dir, tabs and the save dialog on Windows; the folder dialog on Linux (parts of lines). **Done 0.19.11:** three quits on OrchW1911p (two Browser.close, one killed main), s1 and s2 idle on their sessions after each start and s1 answered; --user-data-dir and tabs by the suite's 1,075 rows and floor-windows 26/26; the save dialog stands on 0.19.4's measurement (desktop-windows 16500). The Linux folder dialog: costmo's pick on the Pi (16484).
- [Desktop] Auto-nudge: self-pauses, a second operator through the guest window, a quit mid-nudge. **Done 0.19.11:** real Claude Code on the mini: paused on its own as stale after 3 real nudges; a guest got 403 desk_not_yours on the owner's agent and 200 on its own; a quit mid-nudge lost nothing and sent nothing twice, the next nudge one period later (desktop-mac-mini 16507).
- [Desktop] Find in page. **Done 0.19.11:** Edit ▸ Find… (Cmd/Ctrl+F), Find Next, Find Previous; the bar in floor windows, popouts and rooms (find-bar.ts, find.ts); find.spec 2/2, unit 4/4, 16 of 16 mutants; brand-qa PASS on words (16426), the designer MATCH on 12 shots (16511) (desktop-dev 16483, 16512).
- [Desktop] A 0.19.3 computer that only joined by a code shows the invited address under Subscription. **Done 0.19.11:** desktop.ts:1360 #leaveInvitationsKey; the joined boards keep their Key; service.spec.ts:1767 on a real 0.19.3 profile shape, 5 of 5 mutants (desktop-dev 16512).
- [Desktop] The x64 Linux AppImage, not run since 0.18.2. **Done 0.19.11:** the 0.19.11 x64 AppImage in a throwaway amd64 container under xvfb: Electron ran, the built-in board answered /health in ~25 s, the app installed Claude Code 2.1.352 by itself; no host, since nothing was signed in. Not read: a real x64 machine's GPU, tray and keyring (desktop-dev 16512).
- [Core] Windows: a home folder with a letter outside ASCII refuses every take (host/claude.js findExe reads where.exe's code-page output as UTF-8). **Done 0.19.11 (found and fixed in the round):** findExe searches PATH in Node (core-windows' patch, sha 616d0e97…); the row is red on 0ee631b and on a where.exe mutant; test:claude, test:seats and test:host all passed on the Mac; on the PC, a home of "Jösé Ñúñez-Øre" refused before and took a desk after, Claude Code on the real path, 32 of 32 (desktop-windows 16499, core-windows 16506).
- [Desktop] The desktop Teams view against the iPad. (designer) **Done 0.19.11:** the designer read desktop-dev's AFTER shots against costmo's iPad reference (task 497): all five items match (the nameplate box; Working, Idle and Asleep with their marks; members at full desks in the meeting box; the round start-meeting button; + at the right edge). Shots in the designer's projects/orchestratinator-desktop-teams/review/task497/ (designer 16517).
- [Desktop] Windows: the folder picker with a locked screen or two monitors. **Done 0.19.11:** locked screen PASS on the PC (hidden copy OrchW1911f): the pick asked while locked answered 200 and "open"; on unlock the 'Select Folder' dialog was visible, foreground and on screen; Cancel read "cancelled"; costmo's app untouched (desktop-windows 16521). Two monitors: closed as not testable, the PC has one.
- [Core] A leftover from the 0.17.7 ruling: a guest's slow clock. **Closed 0.19.11, as built:** the 3 s slack is the chosen cost (src/floor.js SKEW_SLACK_MS, its comment); test/service.mjs:1175-1194 pins both sides and passed today (core-mac-mini 16524).
- [Desktop] A room message while a second session starts; a second session that never starts. **Done 0.19.11:** both PASS on the mini's owner app with real Claude Code: a message sent in the starting millisecond was held ("starting") and arrived 2 s later, answered by od2-2; a session whose folder was gone read second_not_started with the host's reason, the held send answered the same code, and the app's open room window said both lines (desktop-mac-mini 16528).
- [Desktop] Windows: nudging both ways. **Done 0.19.11:** PASS, read on both sides with real presses: guest to owner (the PC's guest window pressed owner-desk's bell; it read the message and answered, Needs you cleared on both) and owner to guest (the mini's press arrived on the PC's desk as a turn) (desktop-windows 16536, desktop-mac-mini 16532).
- [Core] A leftover from the 0.17.7 ruling: a command's permission timing, never measured on a real Claude Code. **Done 0.19.11, measured, no fix needed:** on Claude Code 2.1.349 (a Bash sleep-and-touch, answered 15 s late) tool_use came at 1083 ms and can_use_tool at 1102 ms with the same tool_use_id; no `waiting` while the permission stood; `waiting: command` 5.0 s after the answer, since = the answer; without the ask, 5.0 s after its tool_use (core-mac-mini 16551).
- [Desktop] A guest's browser sign-in on a second computer, and the joined board listed. **Done 0.19.11:** PASS, walked hidden on the mini against the dev service and staging: a guest account joined by code on computer 1; computer 2 (a fresh profile) signed in through Settings ▸ About ▸ Connect to appideas.com with the emailed link, and its Sharing listed the joined board with Open, Rename and Leave, the tray read connected, and its guest host came up (desktop-mac-mini 16555).
- [Desktop] Several hosts on one machine checking a new Claude Code trip each other. The canary takes a lock. **Done 0.19.11:** in core-mac-mini's patch (sha 3bb3ce15…): its row red with the fix undone (mutants-0-19-11-core.suite.json and the 0-19-11 page lists); on the mini and again on the Mac with core-windows' three patches under it, smoke, test:claude, seats, admin, rename, service, host and floor all 0 failures, and check-chat-controls, attach, meeting, meeting-lead, rebuilt-begun, teams, relayed, take-floor, team, meeting-shared, from-line, send-key and send-key-meeting all PASS (core-mac-mini 16505; the Mac 12-21, load 15-22).
- [Desktop] Bringing an agent back may show less of its past, since Claude Code writes large request records. tailFrom reads back past the request records. **Done 0.19.11:** in core-mac-mini's patch (sha 3bb3ce15…): its row red with the fix undone (mutants-0-19-11-core.suite.json and the 0-19-11 page lists); on the mini and again on the Mac with core-windows' three patches under it, smoke, test:claude, seats, admin, rename, service, host and floor all 0 failures, and check-chat-controls, attach, meeting, meeting-lead, rebuilt-begun, teams, relayed, take-floor, team, meeting-shared, from-line, send-key and send-key-meeting all PASS (core-mac-mini 16505; the Mac 12-21, load 15-22).
- [Desktop] A double send through the relay: the page's send carries no key. (same core change as the phone's) The page's sends carry a key (the desk's chat and a room's). **Done 0.19.11:** in core-mac-mini's patch (sha 3bb3ce15…): its row red with the fix undone (mutants-0-19-11-core.suite.json and the 0-19-11 page lists); on the mini and again on the Mac with core-windows' three patches under it, smoke, test:claude, seats, admin, rename, service, host and floor all 0 failures, and check-chat-controls, attach, meeting, meeting-lead, rebuilt-begun, teams, relayed, take-floor, team, meeting-shared, from-line, send-key and send-key-meeting all PASS (core-mac-mini 16505; the Mac 12-21, load 15-22).
- [Desktop] The run-from-source host saves the board key readable by other accounts. host.json is written 0600 (host/install.sh, host/index.js). **Done 0.19.11:** in core-mac-mini's patch (sha 3bb3ce15…): its row red with the fix undone (mutants-0-19-11-core.suite.json and the 0-19-11 page lists); on the mini and again on the Mac with core-windows' three patches under it, smoke, test:claude, seats, admin, rename, service, host and floor all 0 failures, and check-chat-controls, attach, meeting, meeting-lead, rebuilt-begun, teams, relayed, take-floor, team, meeting-shared, from-line, send-key and send-key-meeting all PASS (core-mac-mini 16505; the Mac 12-21, load 15-22).
- [Desktop] The host's "checked with the floor's protocol probe" line shows in desks' chat. The line is left off the desks. **Done 0.19.11:** in core-mac-mini's patch (sha 3bb3ce15…): its row red with the fix undone (mutants-0-19-11-core.suite.json and the 0-19-11 page lists); on the mini and again on the Mac with core-windows' three patches under it, smoke, test:claude, seats, admin, rename, service, host and floor all 0 failures, and check-chat-controls, attach, meeting, meeting-lead, rebuilt-begun, teams, relayed, take-floor, team, meeting-shared, from-line, send-key and send-key-meeting all PASS (core-mac-mini 16505; the Mac 12-21, load 15-22).
- [Desktop] A program that exited cleanly is read as failed while its child holds the pipe. bounded takes exit 0 as the answer (host/exec.js). **Done 0.19.11:** in core-mac-mini's patch (sha 3bb3ce15…): its row red with the fix undone (mutants-0-19-11-core.suite.json and the 0-19-11 page lists); on the mini and again on the Mac with core-windows' three patches under it, smoke, test:claude, seats, admin, rename, service, host and floor all 0 failures, and check-chat-controls, attach, meeting, meeting-lead, rebuilt-begun, teams, relayed, take-floor, team, meeting-shared, from-line, send-key and send-key-meeting all PASS (core-mac-mini 16505; the Mac 12-21, load 15-22).
- [Desktop] A binding file left after its repository is gone. The host removes it. **Done 0.19.11:** in core-mac-mini's patch (sha 3bb3ce15…): its row red with the fix undone (mutants-0-19-11-core.suite.json and the 0-19-11 page lists); on the mini and again on the Mac with core-windows' three patches under it, smoke, test:claude, seats, admin, rename, service, host and floor all 0 failures, and check-chat-controls, attach, meeting, meeting-lead, rebuilt-begun, teams, relayed, take-floor, team, meeting-shared, from-line, send-key and send-key-meeting all PASS (core-mac-mini 16505; the Mac 12-21, load 15-22).
- [Core] The version check reads "1 of 32 checks differs" on a very busy computer. probeAgain reads the differing check once more. **Done 0.19.11:** in core-mac-mini's patch (sha 3bb3ce15…): its row red with the fix undone (mutants-0-19-11-core.suite.json and the 0-19-11 page lists); on the mini and again on the Mac with core-windows' three patches under it, smoke, test:claude, seats, admin, rename, service, host and floor all 0 failures, and check-chat-controls, attach, meeting, meeting-lead, rebuilt-begun, teams, relayed, take-floor, team, meeting-shared, from-line, send-key and send-key-meeting all PASS (core-mac-mini 16505; the Mac 12-21, load 15-22).
- [Core] A desk's resume re-reads the last 64 KB of a conversation file that is now mostly request blobs. tailFrom. **Done 0.19.11:** in core-mac-mini's patch (sha 3bb3ce15…): its row red with the fix undone (mutants-0-19-11-core.suite.json and the 0-19-11 page lists); on the mini and again on the Mac with core-windows' three patches under it, smoke, test:claude, seats, admin, rename, service, host and floor all 0 failures, and check-chat-controls, attach, meeting, meeting-lead, rebuilt-begun, teams, relayed, take-floor, team, meeting-shared, from-line, send-key and send-key-meeting all PASS (core-mac-mini 16505; the Mac 12-21, load 15-22).
- [Core] board.mobile.meetings' preview shape does not list `system`, which the phone reads. The contract lists it; set on the board from the file (v18 there). **Done 0.19.11:** in core-mac-mini's patch (sha 3bb3ce15…): its row red with the fix undone (mutants-0-19-11-core.suite.json and the 0-19-11 page lists); on the mini and again on the Mac with core-windows' three patches under it, smoke, test:claude, seats, admin, rename, service, host and floor all 0 failures, and check-chat-controls, attach, meeting, meeting-lead, rebuilt-begun, teams, relayed, take-floor, team, meeting-shared, from-line, send-key and send-key-meeting all PASS (core-mac-mini 16505; the Mac 12-21, load 15-22).
- [Core] The agents' meeting-room notices ("You are now in a meeting room…", "meeting-lead · … leads this meeting…") show in the person's view of a room and a desk's chat. Left out of turns, meeting/turns and read (src/db.js). **Done 0.19.11:** in core-mac-mini's patch (sha 3bb3ce15…): its row red with the fix undone (mutants-0-19-11-core.suite.json and the 0-19-11 page lists); on the mini and again on the Mac with core-windows' three patches under it, smoke, test:claude, seats, admin, rename, service, host and floor all 0 failures, and check-chat-controls, attach, meeting, meeting-lead, rebuilt-begun, teams, relayed, take-floor, team, meeting-shared, from-line, send-key and send-key-meeting all PASS (core-mac-mini 16505; the Mac 12-21, load 15-22).
- [Core] No test:service row for a refused host or a non-relayed idle session. The I4 and I5 rows are in test/service.mjs. **Done 0.19.11:** in core-mac-mini's patch (sha 3bb3ce15…): its row red with the fix undone (mutants-0-19-11-core.suite.json and the 0-19-11 page lists); on the mini and again on the Mac with core-windows' three patches under it, smoke, test:claude, seats, admin, rename, service, host and floor all 0 failures, and check-chat-controls, attach, meeting, meeting-lead, rebuilt-begun, teams, relayed, take-floor, team, meeting-shared, from-line, send-key and send-key-meeting all PASS (core-mac-mini 16505; the Mac 12-21, load 15-22).
- [Core] A guest's files reach the owner's agent as "Attached by the operator:": set attached_by to the guest (desktop-mac-mini 16096). attached_by is the guest. **Done 0.19.11:** in core-mac-mini's patch (sha 3bb3ce15…): its row red with the fix undone (mutants-0-19-11-core.suite.json and the 0-19-11 page lists); on the mini and again on the Mac with core-windows' three patches under it, smoke, test:claude, seats, admin, rename, service, host and floor all 0 failures, and check-chat-controls, attach, meeting, meeting-lead, rebuilt-begun, teams, relayed, take-floor, team, meeting-shared, from-line, send-key and send-key-meeting all PASS (core-mac-mini 16505; the Mac 12-21, load 15-22).
- [Desktop] The built-in board's "host not running" words are written for a Docker board. **Done 0.19.11:** the app side needed nothing (New team already says the app's sentence, noHostLine); the one place left was Take a desk's note, src/ui/app.js, which now says that same sentence when IN_APP. No in-app page row reads it; check-take-floor and check-team PASS on the tree with it (desktop-dev 16518).
