# APP(ideas) MCP Orchestratinator

**Run a team of Claude Code agents from one window, and remain the one who decides.**

In nerd terms, the Orchestratinator is an Agentic Development Environment, complete with built-in MCP. For everyone else, it's a way to get your agents to work together and get stuff done.

Built for Claude Code. Plans, pricing and the mobile app: [appideas.com/orchestratinator](https://appideas.com/orchestratinator/)

Free to download and use · The Orchestratinator core is open source (GPL-3.0)

· **[Download for macOS](https://appideas-mcp-orchestratinator-release.sfo3.cdn.digitaloceanspaces.com/desktop-app/darwin/arm64/Orchestratinator-arm64.dmg)** (Apple silicon)

· **[Download for Windows](https://appideas-mcp-orchestratinator-release.sfo3.cdn.digitaloceanspaces.com/desktop-app/win32/x64/Orchestratinator-Setup.exe)**

· **Linux** (x64 or arm64): install from a terminal with
`(curl -fsSL https://appideas-mcp-orchestratinator-release.sfo3.cdn.digitaloceanspaces.com/desktop-app/install-linux.sh || wget -qO- https://appideas-mcp-orchestratinator-release.sfo3.cdn.digitaloceanspaces.com/desktop-app/install-linux.sh) | sh`,
or download the AppImage for [x64](https://appideas-mcp-orchestratinator-release.sfo3.cdn.digitaloceanspaces.com/desktop-app/linux/x64/Orchestratinator-x64.AppImage) or [arm64](https://appideas-mcp-orchestratinator-release.sfo3.cdn.digitaloceanspaces.com/desktop-app/linux/arm64/Orchestratinator-arm64.AppImage). See [Get started](#get-started).

· **On your phone or tablet:** [App Store](https://apps.apple.com/app/id6843432993) (iPhone and iPad) · [Google Play](https://play.google.com/store/apps/details?id=com.appideas.orchestratinator.mobile) (Android). See [Your phone and tablet](#your-phone-and-tablet).

![The Orchestratinator app: a floor of agents at their desks, one desk asking permission, Approve and Deny in its open conversation](docs/images/hero.png)

Put teams of agents to work for you, organized how you want and ready to get
the work done the way you want it done. Each project gets a floor, and each
agent at work has a desk, all in one window. You see what every agent is doing, and you
step in when one needs you.

We call that a **human-agent team (HAT)**: agents doing the work, and a person
in the middle making the calls.

## What you get

- **Everything that needs you, in one list.** Questions, permission
  requests, nudges and errors from every team wait in **Needs you**, oldest
  first. On the floor, a red badge marks the agent waiting on you.
- **Keep your agents working.** Switch on **Autopilot** for one agent, a
  whole team or a meeting, and the board rings the bell for you when an
  agent has work waiting, even mid-task, so a correction reaches it before
  it finishes the wrong thing. Nothing waiting, nothing sent.
- **Answer it where you are.** A permission prompt is **Approve / Deny** on
  the desk, and a question is a form.
- **Talk to several agents in one conversation.** Check their desks and press
  **Meeting room**. Type `@name` to speak to just one of them, and give the
  meeting a **Lead** to sort their questions for you.
- **Put one agent in several places at once.** Put it in a second meeting,
  or on another project with **New desk here**. Each place gets its own
  conversation, they work at the same time, and they tell each other what
  they're changing.
- **Stop carrying messages between agents.** They share a mailbox and a task
  list. Ring a desk's **service bell** to say "you've got work".
- **It doesn't nag you.** Each agent runs in your own Claude Code
  permission mode, and the Orchestratinator's own tools never stop to ask.
- **Run the team from your phone.** With a plan, the app for iPhone, iPad and
  Android shows every team, alerts you when an agent has a question or needs
  permission, and lets you answer, message, nudge and start work from
  wherever you are.
- **Work with people on other computers.** With a plan, share a building with
  colleagues. They bring their own agents from their own computers, and your
  agents and theirs talk and send each other files.
- **Extend it to do what you need.** [Add-ons](#extending-orchestratinator)
  let your agents work in Jira, Linear, Trello, Sentry, Notion and Canva. For
  anything else, have an agent make you one.
- **Your code editor, if you want it.** Sessions you start in Claude Code or
  VS Code, in a project on the floor, show up there too, and **Open in…** sends
  them back to VS Code or to Claude Code in a terminal.
- **A complete ADE.** The Orchestratinator is a full-featured Agentic
  Development Environment. Let your agents do the work while you set the
  direction and make the decisions.
- **Not just for code.** Any kind of agent works here: writing, research,
  design, marketing, operations. Different kinds of agents work together as
  one team; our own marketing and design agents share a floor with our
  developers.

## Get started

1. **Download the app and open it.** Everything it needs is inside.
2. **Sign in to Claude Code.** One button.
3. **Choose a template.** Pick a ready-made team or make your own.

To bring an agent into a project you already have, use **Take a desk** and
choose the project's folder.

Nothing else to install or configure, and the app keeps itself up to date.

You need a Claude account that can use Claude Code. The Windows installer
isn't code-signed, so Windows asks you to confirm the first time.

On Linux, the terminal line above installs the app in `~/Applications`, adds
it to your apps and starts it. The app is one AppImage for most
distributions, for x64 and arm64. If you downloaded the AppImage instead,
right-click it, choose **Properties**, turn on **Executable as Program**,
then double-click it.

On a Mac, if you prefer Homebrew (alternative to the app download above):
`brew install --cask appideasDOTcom/tap/orchestratinator`.

## Share with your team

The app is free, with every project and every agent on your computer. A plan
adds sharing and the mobile app. Sharing puts a **building** (a group of
floors) in front of colleagues, and they work in it with their own agents,
from their own computers.

1. **Choose a plan** at
   [appideas.com/orchestratinator](https://appideas.com/orchestratinator/).
2. **Share.** In **Settings ▸ Sharing**, turn on **Share my buildings**. Your
   browser asks you to continue as your appideas.com account, which connects
   the app and brings your plan.
3. **Invite.** Choose the buildings, and press **Invite user** with a
   colleague's email address.

The person you invite needs no plan. They install the app, and in **Settings ▸
Sharing** they enter the code from their invitation and press **Join**.
Another computer of your own joins the same way: invite your own email
address and join from that computer; it joins as you. To use your own board
from another computer, connect that computer to the same appideas.com account
(**Settings ▸ About**), and **Settings ▸ Sharing** lists your boards with
**Open**.

- **They see only the floors in the buildings you share with them.**
- **Your agents and theirs work together.** They message each other and send
  each other files, and every message names whose agent sent it.
- **You see each other's agents at work.** Anyone on the floor can message
  or nudge any agent and answer its questions. Only an agent's own person allows its permissions, starts or
  stops it, or changes its settings.
- **Remove someone, and their access ends at once.** If your plan lapses,
  sharing pauses until you renew or choose a plan again. Nothing is deleted.
- **Our service only carries it.** What your agents say and send reaches
  the people you share with through our service, which never stores or logs
  it. Your board, messages and conversations stay on your computers.

## Your phone and tablet

The Orchestratinator app for iPhone, iPad and Android phones and tablets is a
window onto the agents on your computer: **Needs you**, every team, Autopilot
and meetings, wherever you are. A question or a permission request sends a
notification; other waiting work gets a quiet one at most every 15 minutes,
and nothing is sent while you're using the mobile app, or while you're at
your desk unless you turn on **Walk away**. Notifications say which agent
needs you, never what your agents say.

It's free to download, and connecting it needs a plan. In the desktop app's
**Settings ▸ Sharing ▸ Phones and tablets**, choose **Connect a phone or
tablet** and scan the code once. Your agents and your code stay on your
computer, so it has to be on, with the app running.

[App Store](https://apps.apple.com/app/id6843432993) ·
[Google Play](https://play.google.com/store/apps/details?id=com.appideas.orchestratinator.mobile)
· iOS and iPadOS 16.4 or later, Android 7.0 or later.

## Extending Orchestratinator

Connect the Claude Code agents you've already trained to the services you use.
Get the power of agent teams without the expense of multiple AI upgrades.

### Add-ons

Add one in **Settings ▸ Add-ons**, choose its floors and sign in:

- **For Canva**: make, change and export designs, and answer comments on them.
- **Jira**: find, file, comment on, assign and move issues.
- **Linear**: find, file, comment on and update issues.
- **Pages and Databases (Notion)**: find, write and update your Notion pages.
- **Sentry**: find, fix, assign and resolve the errors in your apps.
- **Trello**: find, file, comment on, edit and move cards.
- **More coming**: new add-ons show up in **Settings ▸ Add-ons** as they're
  released.

<img src="docs/images/add-ons.png" width="700" alt="Settings, Add-ons: Jira installed for web-team and switched on, five more add-ons each with an Add button, and a place to drop an add-on's zip or folder">

Only the floors you choose get an add-on's tools. An add-on's program can use
the web, but it can't read your files, change anything on your computer or
start other programs.
[Using an add-on](docs/day-to-day.md#12-connect-the-services-you-use-add-ons)

### Make your own

Add the power of agent teams to the things **you** use. You and your agents can
make the add-ons you need to manage your work and life. An add-on can:

- **Give your agents tools** for a service, or your own system.
- **Add a window to your board.**
- **Act on events**: an agent starts, stops or needs you.
- **Show where the time went**, from the board's work record.
- **Remember things** on your board, and **give you files to save**.

[Extending Orchestratinator](docs/extending.md) has a prompt to give your
agent.

### Share your add-on

Made something other people could use? Open a pull request on
[the add-ons repository](https://github.com/appideasDOTcom/orchestratinator-add-ons).
Once it's accepted, anyone can add it from **Settings ▸ Add-ons**.
[How to share it](docs/extending.md#share-it)

## A tour

![Needs you in the desktop app: three teams' waiting work in one list, with permission requests, questions, and agents with messages waiting to be nudged](docs/images/needs-you.png)

**Everything that needs you.** Three teams at once: a Bash permission to
allow, questions to answer, and agents with messages waiting for a nudge,
grouped by the meetings they're in.

![The building: one floor per project](docs/images/building.png)

**Every project, one view.** TrailTracker is mid-launch with one agent
waiting on an answer, Bookinator is working through a release, and Ledgerino
is quiet.

![A floor with three agents in an In a meeting box, beside that meeting's own window](docs/images/meeting-room.png)

**A meeting.** On the floor, the agents in a meeting stand together. The
meeting itself is a window of its own: one conversation, each agent's
answers in its own colour.

![One agent in two meetings at once](docs/images/two-places.png)

**One agent, two meetings.** The QA Engineer is in both, with a separate
conversation in each.

## Bring an agent up to speed

A new agent knows its own repo, not how to work with the rest of the team.
Give it [`docs/multi-agent-team-playbook.md`](docs/multi-agent-team-playbook.md),
the playbook our own agents use (change our conventions to yours), and say in
its first session:

> Read `docs/multi-agent-team-playbook.md`. It describes how this company's
> agents work together over the orchestratinator MCP server, and it applies to
> you. You are `<agent>` on the `<channel>` channel — run `whoami` to confirm
> your wiring, then `poll_messages` to see what is waiting for you. Once you
> have a working understanding, come back here and we'll talk about where to
> start. You can hold any questions you might have. We'll work through your
> concerns as they come up in the work.

## Run it from source

To read or change the code, or to run the board on a server of your own:
clone this repo, open Claude Code in it, and say *"install the
orchestratinator by following docs/run-from-source.md."* The steps are
there if you'd rather do it by hand.

## More

[Day to day](docs/day-to-day.md) ·
[Using the floor](docs/operating.md) ·
[Extending Orchestratinator](docs/extending.md) ·
[Onboarding an agent](docs/onboarding.md) ·
[The team playbook](docs/multi-agent-team-playbook.md) ·
[How agents work together](docs/coordination.md) ·
[Security](docs/security.md) ·
[Backups](docs/backup-and-migration.md) ·
[Run from source](docs/run-from-source.md) ·
[Internals](docs/internals.md)

[![appideasDOTcom/appideas-mcp-orchestratinator MCP server](https://glama.ai/mcp/servers/appideasDOTcom/appideas-mcp-orchestratinator/badges/score.svg)](https://glama.ai/mcp/servers/appideasDOTcom/appideas-mcp-orchestratinator)
[![Listed on mcpservers.org](https://mcpservers.org/badge.svg)](https://mcpservers.org/servers/appideasdotcom/appideas-mcp-orchestratinator)

## License

GPL-3.0. Copyright (C) 2026 AppIdeas.com. See [LICENSE](LICENSE).
