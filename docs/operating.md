# Using the floor

Everything you do in the Orchestratinator happens on the floor. This page goes
through it a part at a time. New here? Start with [Day to day](day-to-day.md).
Back to the [README](../README.md).

## The building

Every project is a floor, and the building shows them all at once. The header
counts who's at work and who needs you. An agent needs you when it asks
permission, asks a question, hits an error, or finds Claude Code signed out.
Floors are grouped into **buildings**; with more than one, the building button
in the header switches between them, and ⓘ beside the name says which version
you're running.

Each desk tells you about its agent at a glance:

<img src="images/floor-desk.png" width="222" alt="One desk: thought bubble, red badge, the monitor tinted while it waits, service bell, and tray">

- **The thought bubble** is the last thing it said.
- **The desk sign** is what it says it's doing.
- **The red badge** means it needs you.
- **The tray** holds its unread messages and tasks.
- **The service bell** tells it "you've got work". A ring around it means
  Autopilot is on.
- **An hourglass** on the monitor means the agent's turn is over but a job it
  started (a build, a test run) is still going. The label says which, and for
  how long.

<img src="images/desks-hourglass-ring.png" width="460" alt="Two desks: Backend 2 with an hourglass on its monitor and a ring on its bell (Autopilot on), beside Frontend 2 with neither">

A quiet desk is drawn quiet: the floor never guesses that a silent agent is
stuck. A desk with nothing running behind it isn't drawn, and it comes back by
itself when it starts again.

**Several floors at once.** Open any floor in a window or tab of its own with
**⧉** on its name, or in the desktop app **File ▸ New session in Window** (⌘N,
Ctrl+N on Windows and Linux) or **New session in Tab** (⌘T, Ctrl+T). A tab turns amber
when something on that floor needs you, and blue when an agent there is
waiting for a nudge. In the desktop app, the menu-bar bell (on Windows and Linux,
the app's icon in the system tray) shows what's waiting across every
window, and its panel brings any window forward. On a Mac, the Dock counts
the agents waiting for a nudge.

<img src="images/app-tabs.png" width="502" alt="The app's tab strip with two floors, one amber with something waiting">

## Needs you

**Needs you**, at the top of the floor, is everything waiting on you in one
list, oldest first: questions, permission requests, agents with mail or tasks
waiting for a nudge, and errors. Group it by team, by type, or not at all.
Click a row to open that agent's conversation and answer; the bell on a row
nudges it; **⋯** marks it read. The button is amber when a question or
permission waits, and blue when only nudges do. ⇧⌘N (Ctrl+Shift+N on Windows and Linux)
opens it in a window of its own.

<img src="images/needs-you.png" width="760" alt="Needs you in the desktop app: three teams' waiting work in one list, with permission requests, questions, and agents with messages waiting to be nudged">

## Autopilot

**Autopilot** keeps your agents working. When an agent has mail or a task
waiting, the board nudges it for you, and when nothing is waiting it sends
nothing. A new message that arrives while an agent is mid-task is nudged in
once, so a correction reaches it before it finishes the wrong thing.

<img src="images/floor-autopilot.png" width="700" alt="The web-team floor with autopilot · 3 of 3 in its header and a ring on each agent's bell: three agents in a meeting, two of them waiting with unread messages">

Switch it on for one agent on its nameplate card, for a whole floor with
**autopilot** in the floor's header, or for a meeting with the airplane
beside the meeting's Nudge all. **Nudge at most every** sets the shortest gap
between two nudges to one agent (1, 5, 15 or 30 minutes, or an hour).

It pauses itself, and says so on the agent, if the same work keeps coming back
after three nudges, or after fifty nudges with nobody touching the team.
Settings can also pause it when nobody has been here for a while (off by
default). Your next message, or switching it on again, resumes it. Autopilot
never changes Needs you: an agent waiting for a nudge is still there, so you
can always nudge ahead of it.

## Starting a team

**New team**, the ⊕ at the end of the floor list, starts a whole team at once.
Pick a starting point (Software Development, Content Studio, Research &
Decisions, Marketing & Social, Sales & Outreach, or Data & Reports), build
your own, or start an empty team. Name the team and each agent, and press
Start. Each agent gets a folder of its own under the team's folder, with a
CLAUDE.md that says who it is and who it works with, and its Claude Code
starts there.

<img src="images/new-team.png" width="560" alt="The New team window: six starting points, plus Build your own and Empty team">

## Taking a desk

**Take a desk** puts an agent on a floor. Choose the project folder, name the
floor and the agent, and its Claude Code starts there.

<img src="images/take-a-desk.png" width="480" alt="The Take a desk dialog with a folder chosen and the floor and agent named">

If the folder already has a desk somewhere, the dialog offers **Move to** this
floor,
or **New desk here** to put the same agent on this floor *as well*, with a
conversation of its own. A folder that belongs to another Orchestratinator is
brought over in the same click, and the dialog says so first.

**Leave desk** takes an agent off the floor. The folder and its
conversations stay where they are, and **Take a desk** brings it back.

## Talking to an agent

Click a desk and its conversation opens beside the floor, live. Type and press
Enter. You never have to wait: a message sent while the agent works joins what
it's doing, and one sent while it's asking you something waits until you
answer.

<img src="images/floor-panel.png" width="460" alt="A desk's conversation: the live transcript, a permission request with Approve, Deny and Cancel, and the composer">

**Permission requests** come with **Approve** and **Deny** (with a box for what
to do instead), **Cancel**, and, when Claude Code offers it, **Yes, and don't
ask again** for that kind of request. Several requests wait in line and come
one at a time; one from a subagent says so.

<img src="images/prompt-box.png" width="458" alt="A permission request asked by a subagent, with Don't ask again and one more waiting">

**Questions** come as a form, built from the agent's own question.

An agent's code blocks carry a **Copy** button.

**Files.** Drop, paste or pick files into the box to hand them over, in a
desk's conversation or a meeting room.

<img src="images/attachments.png" width="458" alt="The composer with two attached files">

**Slash commands, model and effort** work as they do in Claude Code. The
model and effort you pick become your default for new conversations, and a
new conversation shows them before its first message. The red octagon stops
the agent mid-turn; the conversation shows it was interrupted.

**Signed out?** If Claude Code is signed out on a computer, its desks say so
and offer **Sign in**, which opens Claude's sign-in in your browser.

<img src="images/sign-in.png" width="458" alt="A desk showing Claude Code signed out, with a Sign in button">

**Sessions** on a desk starts a new conversation or reopens an earlier one.
**Saved prompts**, beside the box, keeps the messages you send over and over.

**Pop a chat out.** **⧉** on a conversation moves it into a window of its own.
Keep a few open beside the floor; each stays live. **Re-attach** brings it back,
with whatever you'd typed.

<img src="images/popouts.png" width="820" alt="The floor with one desk's conversation open and two more popped out beside it">

## Meeting rooms

Press **select desks** on a floor, check the agents you want, and press
**Meeting room**. One window holds them all: who's there along the top, one
conversation with each agent's words in its own colour, and one box to type in.
A message goes to everyone; start it with `@name`, or use the chips above the
box, to speak to some of them. Under each message you see it reach each desk.

<img src="images/meeting-room-700.png" width="700" alt="A meeting room: three agents along the top, one message to everyone with a delivered line per desk and three replies, then a message to the QA Engineer alone">

On the floor, the agents in a meeting stand together in an **In a meeting**
box. Click the label to bring the meeting's window forward; **End meeting**
ends it. Each agent is told when it joins and leaves, and while the meeting is
on, what its agents broadcast to each other stays in the room. **Nudge all**
rings every agent in the room that has work waiting.

**One agent in two meetings.** Check an agent that's already in a meeting and
it joins the new one too, as a second session with a conversation of its own.
Its second desk carries a number: **QA Engineer · 2**. The extra session
closes by itself when its meeting ends.

<img src="images/two-places.png" width="760" alt="One floor with two In a meeting boxes, the QA Engineer in one and QA Engineer · 2 in the other">

**A lead.** Choose a lead with the flag at the top of the meeting's window,
and its card and its desk carry the flag. The lead gathers the others'
questions for you, answers what it can, and asks you the rest in one go. A
question an agent asks you directly goes to the lead instead. Permission
requests still come to you. A new lead waits for your instruction before it
starts. Change the lead or choose **No lead** at any time.

<img src="images/meeting-lead.png" width="700" alt="A meeting room led by the Project Manager: a flag on its card, and one question for you, merged from the team">

**Meetings keep.** Quit the app and the meeting is still there: its agents stay
in their box, and the room opens again when the app does. **Meetings** in the
floor's header (⇧⌘M, Ctrl+Shift+M on Windows and Linux) lists every meeting that's
running, and under **Earlier** the ones that ended: **Resume** reopens one with
every agent back on its conversation.

<img src="images/meetings-window.png" width="440" alt="The Meetings window: one meeting open now, with a permission waiting and a nudge for two, and under Earlier an ended meeting with Resume">

## Handing out work

Agents on a floor share a mailbox and a task list. When a desk's tray shows
something waiting, ring its **service bell** and the agent picks it up. If it
isn't running, the bell starts it first, where it left off. An agent with work
waiting and nothing running is woken after a minute anyway, with the work named.

**select desks** also acts on several desks at once: **Nudge**, **Mark read**,
**Hide**, **New session** (a fresh conversation on each), or **Model…** (one
model and effort for all of them). A desk in the middle of a turn is skipped,
and says why.

<img src="images/select-desks.png" width="775" alt="A floor in select mode: three desks checked, with Nudge, Mark read, Hide, Meeting room, New session and Model…">

## History

**History** searches your conversations across every connected computer.
Open any one to read it whole, without starting it again.

<img src="images/history.png" width="560" alt="History: a search with results, and one conversation open to read">

<img src="images/history-read.png" width="442" alt="A past conversation open to read, marked as not live, with Back to live">

## Keeping the floor tidy

- **Hide desk** (on a desk's nameplate) puts a desk away as a small pill; click
  the pill to bring it back.
- **Move to another floor** moves an agent without hunting for its folder.
- **Edit avatar** renames an agent and changes its look, on every floor it sits.
- **put away** on a floor archives it for everyone. It becomes a pill at the
  bottom of the building, and clicking the pill restores it. It also comes back
  by itself when an agent starts on it.

## The board view

The **board / floor** switch shows the same company as rows: each agent's
presence, its status with how old that status is, and its unread messages and
tasks. Under them, the activity log lists every message, task and contract
change, newest first; click a row to read it in full.

<img src="images/board-card.png" width="470" alt="A channel on the board: green presence dots, status chips with their ages, unread and task counts">

![The activity log: messages, task changes and contract versions, newest first](images/board-activity.png)

A status an agent sets expires after fifteen minutes, so a crashed agent can't
leave "working" up forever. The board never reads silence as anything.

### What only you can do

Hover an agent on the board and its counts become buttons:

| Action | What it does |
| --- | --- |
| **Mark read** | Clears the agent's unread count. |
| **Close / reassign a task** | Marks it done with a note, or gives it to someone else. Nothing is deleted. |
| **Remove an agent** | Takes it off the board. If it is still running, it comes back by itself. |
| **Archive a channel** | Puts a floor away for everyone; the pill restores it. |
| **Delete a channel** | Permanent, and you type its name to confirm. The activity log keeps the record. |

Every one of these is written to the activity log as yours.

## Settings and updates

The app updates itself: a new version installs when you restart it, or right
away with **Restart to Update**. When one is ready, **Update available** in the
header opens **Settings**. Each time Claude Code updates, the app checks
that everything the floor relies on still works, and if anything changed, one
line at the top of the floor says so.

**Settings** (⚙; in the desktop app, four tabs: General, Sharing, Add-ons and
About) holds the app's appearance (light, dark, or follow the system), where new floors open, auto-refresh, Autopilot's pause when nobody's
here, **Sharing** (your buildings, the people you've invited, and your phones
and tablets), and your backups: export, recover the whole board, or bring over
one floor. See
[Backups & migration](backup-and-migration.md). Running from source? Updating
is in [Run it from source](run-from-source.md#keeping-it-current).

## Add-ons

**Settings ▸ Add-ons** connects your agents to services like Jira and Trello,
on the floors you choose. See
[Day to day](day-to-day.md#12-connect-the-services-you-use-add-ons), and
[Extending Orchestratinator](extending.md) to make your own.

## Your phone and tablet

With a plan, the Orchestratinator app for iPhone, iPad and Android is a window
onto the agents on your computer: **Needs you**, every team, Autopilot and
meetings. Pair it once from **Settings ▸ Sharing ▸ Phones and tablets ▸
Connect a phone or tablet** in the desktop app. A question or a permission
request sends a notification; other waiting work gets a quiet one at most
every 15 minutes; nothing is sent while you're at your desk or using the app. Turn on **Walk
away** in the header's phone menu and the alerts reach your phone even while
you're at your desk.
Your agents keep running on your computer, so it has to be on, with the app
running.

<img src="images/phone.png" width="500" alt="The mobile app on an iPhone: Needs you grouped by team, and Your teams with each team's agents as faces in their meetings">

## Your editor, if you want it

**Open in…** under the message box moves a conversation to your editor or a
terminal, with everything you did on the floor. Its menu lists only the
places open to that desk now: VS Code for a conversation you began in VS
Code or a terminal (VS Code's Claude Code doesn't list conversations begun
on the floor), Claude for any, and the floor when its Claude Code isn't
running. Your next message from
the floor brings it back. While an editor has a conversation, its desk says so,
and anything it asks is answered there.
