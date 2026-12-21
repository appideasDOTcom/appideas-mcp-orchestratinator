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
