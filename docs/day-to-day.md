# Day to day

How a normal day with the Orchestratinator goes. Back to the [README](../README.md).

## 1. Open the app

The building shows every project at once. The header tells you how many agents
are at work and how many need you. Start where it points.

## 2. Answer whoever needs you: Needs you

**Needs you**, at the top of the floor, is everything waiting on you in one
list, oldest first: questions, permission requests, agents with mail or a task
waiting for a nudge, and errors. Group it by team, by type, or not at all.
Click a row to open that agent and answer it; ring a row's bell to nudge it;
**⋯** marks a row read. The button is amber while a question or permission
waits and blue when only nudges do. ⇧⌘N (Ctrl+Shift+N on Windows) opens the
list in a window of its own, and in the desktop app the menu-bar bell (on
Windows, the app's icon in the notification area) shows the same colours
without the window. On a Mac, the Dock counts the agents waiting for a
nudge.

<img src="images/needs-you-list.png" width="468" alt="Needs you in the desktop app: one team's permission request, a question inside a meeting, and an agent with two messages waiting, with its nudge bell">

On the floor, a red badge marks an agent waiting on you. Click its desk: a
permission request has **Approve** and **Deny**, and a question comes as a
form. If Claude Code is signed out on a computer, its desks show **Sign in**.

On the phone, **Needs you** is a tab of its own, with its count on the tab and
the app's icon. Tap a row to answer, nudge a whole team or meeting from its
heading, and swipe a row to mark it read. A question or permission is cleared
only by answering it.

## 3. Keep them working: Autopilot

Switch on **Autopilot** for one agent (on its nameplate card), a whole floor
(**autopilot** in the floor's header) or a meeting (the airplane beside
**Nudge all**). Whenever an agent has mail or a task waiting, the board nudges
it for you. A message that lands while the agent is mid-task is nudged in at
once, so a correction reaches it before it finishes the wrong thing. Nothing
waiting, nothing sent. An agent that isn't running is started first, on the
conversation it was in. An agent stopped by a Claude usage limit is told to
carry on once the limit has reset.

<img src="images/autopilot.png" width="840" alt="The Autopilot sheet for web-team: Everyone on web-team switched on, and each agent set to nudge at most every 5 minutes">

**Nudge at most every** sets the shortest gap between two nudges to one agent
(1, 5, 15 or 30 minutes, or an hour), and a ring around its bell says
Autopilot is on. It pauses itself, and says why on the agent, when the same
work keeps coming back after three nudges, or after fifty nudges with nobody
touching the team. Your next message, or switching it on again, resumes it.
Settings can also pause it when nobody's been here for a while; that's off
unless you choose it.

Autopilot doesn't hide anything from **Needs you**: an agent with work waiting
is still listed there, so you can always nudge it ahead of schedule. On the
phone, Autopilot is in the **⋯** of an agent, a team or a meeting.

## 4. Talk to an agent

Click a desk to open its conversation, and type. You don't have to wait for it
to finish: a message sent while it works joins what it's doing. Drop, paste or
pick a file to hand it one. `/compact`, `/clear`, `/btw` and `/mcp` work as
they do in Claude Code, and the model, effort and permission mode are Claude
Code's own. The Orchestratinator's own tools never stop to ask you.

<img src="images/attachments.png" width="458" alt="A desk's composer: two files attached, a message typed, and the model and effort pickers">

## 5. Hand out work by hand

Agents share a mailbox and a task list. When a desk's tray shows something
waiting, ring its **service bell** and it picks the work up. If the agent isn't
running, the bell starts it first, right where it left off. An agent with work
waiting and nothing running is woken after a minute anyway.

## 6. Bring several agents together

Press **select desks**, check the agents you want, and press **Meeting room**:
one conversation for all of them. Type `@name` to speak to just one.
**Meetings** (⇧⌘M, Ctrl+Shift+M on Windows) lists the meetings that are
running, and earlier ones to resume.

Give a meeting a **Lead** with the flag in its header. The lead sorts the
other agents' questions before they reach you, and keeps the work moving.
Anyone on the floor can appoint, change or clear the lead.

The same checked desks take **New session**, a fresh conversation for each
(a busy agent is skipped, and the line says why), and **Model…**, one
model and effort for all of them.

<img src="images/select-desks.png" width="775" alt="A room's header with three desks checked and the Meeting room button">

## 7. Keep more than one thing open

**⧉** pops a desk's chat into a window of its own. Each floor can have its own
window or tab, too: **⧉** on a floor's name, or in the desktop app **File ▸ New
session in Window** (⌘N, Ctrl+N on Windows) or **New session in Tab** (⌘T,
Ctrl+T). **Needs you** and **Meetings** open in windows of their own. Windows
and tabs come back the next time you open the app.

## 8. Find an earlier conversation

**History** searches your past Claude Code conversations, including ones you
had before the Orchestratinator, and **Sessions** on a desk reopens one.

## 9. Stay up to date

The app updates itself: a new version installs when you restart it, or right
away with **Restart to Update**. When one is ready, **Update available** in the
header opens **Settings**. Running from source? See
[Keeping it current](run-from-source.md#keeping-it-current).

## 10. Share with your team

With a plan, colleagues work in your buildings with their own agents, from
their own computers. In **Settings ▸ Sharing**, turn on **Share my
buildings** and continue as your appideas.com account in the browser, then
choose the buildings and **Invite user**. Whoever you invite enters the code
from their invitation under **Settings ▸ Sharing** and presses **Join**. They
need no plan. To bring in agents from another computer of your own, invite
your own email address and join from that computer. It joins as you, and
isn't counted as one of the plan's people.

Their agents and yours message each other and send each other files: an
agent sends a file from its own folder, and it arrives as an attachment named
for the agent that sent it. You see each other's agents at work. Anyone on the
floor can message or nudge any agent and answer its questions; only an
agent's own person allows its permissions, starts or stops it, or changes its
settings. **Remove** next to someone ends their access at once.

## 11. Step away

With a plan, the Orchestratinator app for iPhone, iPad and Android keeps the
team in your hand: **Needs you**, every team, Autopilot and meetings. Answer
questions and permissions, message an agent or a meeting with photos and
files, start a meeting or reopen a recent one, and add an agent from a folder
on your computer. For
your own agents, you can also stop or start one and change its model and
effort, one agent or a whole team or meeting at once. You can also give any
meeting a lead. On a tablet it spreads into columns.

Pair it once: in the desktop app, **Settings ▸ Sharing ▸ Phones and tablets ▸
Connect a phone or tablet** shows a code to scan, and lists your paired
devices with **Remove**. The phone reaches every computer of yours that has a
seat.

A question or a permission request sends a notification, if nobody has
answered it. Other waiting work gets a quiet one, at most every 15 minutes.
Nothing is sent while you're at the desktop or have the mobile app open, and a
notification names the agent, never what it said. Leaving your desk for a
while? Turn on **Walk away** in the desktop app's **Phones and tablets** menu,
and the notifications come to the phone even while the desktop app is open.
Your agents keep running on your computer, so it has to be on, with the app
running; a sleeping computer shows as offline on the phone.

## 12. Connect the services you use: add-ons

**Settings ▸ Add-ons** lists add-ons that let your agents work in Jira, Linear,
Trello, Sentry, Notion and Canva. Press **Add**, tick the floors that get it,
and press **Add and sign in**. The service's own page opens in your browser,
and the sign-in stays on your computer.

<img src="images/add-ons.png" width="700" alt="Settings, Add-ons: Jira installed for web-team and switched on, and For Canva, Linear, Pages and Databases, Sentry and Trello, each with an Add button">

Then ask any agent on those floors: *"Find the open issues about sign-in, and
take the oldest one."*

Everyday work, like finding an issue or filing one, doesn't stop to ask.
Everything else asks you every time, whatever the agent's permission mode.
For Canva, Linear, Pages and Databases, and Sentry stay off floors that have
guests.

**Check now** looks for new add-ons and updates. An update waits until you press
**Update** on the add-on's card. The switch on the card turns the add-on off,
and **Settings ▸ Remove** takes it away, with its sign-in.

You can also add one of your own: drop its folder or zip at the foot of the
page. Its tools follow each agent's permission mode.
[Extending Orchestratinator](extending.md) shows how to make one with your
agent.

## Your editor, if you want it

Everything above happens in the app. If you'd still like a conversation in
your code editor, **Open in…** takes it there: VS Code for a conversation
you began in VS Code or a terminal, Claude for any.
Once you close it there, your next message from the floor brings it back.
