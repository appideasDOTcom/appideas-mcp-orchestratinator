# Extending Orchestratinator

Connect the Claude Code agents you've already trained to the services you use:
Jira, Linear, Trello, Sentry, Notion and Canva, with more coming. Get the power
of agent teams without the expense of multiple AI upgrades.
[Day to day](day-to-day.md#12-connect-the-services-you-use-add-ons) shows how
to add one.

If there's no add-on for what you need, you and your agents can make one. This
page shows how. An add-on gives your agents tools, your board a new window, or
both.

You don't have to be a programmer. An add-on is a folder with a few text
files, and an agent can write it for you, with no change to Orchestratinator
itself.

## What an add-on can do

| You want | Use | It needs |
|---|---|---|
| Agents that work in a service, or in a system of your own | [Tools](#tools-for-your-agents) | A connector, or a sign-in |
| Something to look at: a list, a chart, a report | [A window](#a-window-on-your-board) | A view |
| Something to happen when an agent starts, stops or needs you | [Events](#events-act-when-something-happens) | A connector |
| Hours and waiting time, by agent or project | [The work record](#the-work-record-see-where-the-time-went) | A view |
| A window that remembers what you put in it | [Storage](#storage-remember-things) | A view |
| A spreadsheet or another file to keep | [Saving a file](#saving-a-file) | A view |

A **connector** is one JavaScript file that gives agents their tools. A
**view** is one HTML file, shown in a window of its own. One add-on can have
both.

### Tools for your agents

*Build: an add-on that looks up an order in your shop, so the agent answering
a customer can check it.*

There are two ways to give agents tools:

- **A connector** works with any service that has an API, and with a system of
  your own on the web or on another computer.
- **A sign-in** is for a service that runs its own MCP server and lets people
  sign in to it. You write no program: people press **Add and sign in**, and
  their agents have the tools.

Reference: [the connector](https://github.com/appideasDOTcom/orchestratinator-add-ons/blob/main/REFERENCE.md#the-connector),
[a sign-in](https://github.com/appideasDOTcom/orchestratinator-add-ons/blob/main/REFERENCE.md#a-sign-in-instead-of-a-connector)

### A window on your board

*Build: today's orders in a window beside your agents, with a button that
refreshes them.*

The window opens on your board like Meetings and Needs you, and the template
already has Orchestratinator's look, in light and dark.

Reference: [the view](https://github.com/appideasDOTcom/orchestratinator-add-ons/blob/main/REFERENCE.md#the-view)

### Events: act when something happens

*Build: a post in your team's chat when an agent has a question for you.*

Your connector can be told when an agent on your computer starts or stops
working, and when it starts or stops waiting for you. What it does then is up
to you: post a message, update a status page, start a timer in another
service.

Reference: [events](https://github.com/appideasDOTcom/orchestratinator-add-ons/blob/main/REFERENCE.md#events)

### The work record: see where the time went

*Build: a timesheet with this week's hours for each project, and how long
agents waited for an answer.*

A view can read when each agent worked, when it waited for a person, and the
tokens a turn used. The record starts when you add an add-on that reads it. It
holds names, times and what a turn used, never what anyone wrote.

<img src="images/work-sample.png" width="720" alt="The Work Sample add-on's window: for each of six agents on trailtracker-mobile, its computer, hours worked, hours waiting and tokens over the last 7 days, with a Save CSV button">

[Work Sample](https://github.com/appideasDOTcom/orchestratinator-add-ons/tree/main/add-ons/work-sample)
is a small one to copy from. It uses the work record, storage and saving a
file.

Reference: [the work record](https://github.com/appideasDOTcom/orchestratinator-add-ons/blob/main/REFERENCE.md#the-work-record)

### Storage: remember things

*Build: hourly rates you type into that timesheet once.*

A view can keep a little data on your board, and it's there the next time you
open the window. Keys and passwords go in the add-on's settings, not here.

Reference: [storage](https://github.com/appideasDOTcom/orchestratinator-add-ons/blob/main/REFERENCE.md#storage)

### Saving a file

*Build: a button that saves the timesheet for your spreadsheet.*

You press a button in the window, and the file is saved to your computer, as
CSV, JSON or plain text.

Reference: [saving a file](https://github.com/appideasDOTcom/orchestratinator-add-ons/blob/main/REFERENCE.md#saving-a-file)

## Make one with your agent

You need Git and [Node](https://nodejs.org) 24 or later.

1. **Get the add-ons repository**, in a terminal. It has the template, the
   reference and the tools that check your work:

   ```
   git clone https://github.com/appideasDOTcom/orchestratinator-add-ons.git
   ```

2. **Take a desk** in that folder.
3. **Say what you want.** Change the second sentence to your own idea:

   ```
   Read README.md and REFERENCE.md. I want an add-on that lets my agents look
   up an order in our shop by its number. Copy the template to a new folder
   beside this one and make it there. Ask me what you need to know first, but
   never for a key or a password: make those settings, and I'll fill them in
   myself. When it's done, run tools/validate.mjs on it, fix what it finds, and
   tell me where the folder is.
   ```

4. **Add it.** Open **Settings ▸ Add-ons** and drop the folder at the foot of
   the page. Fill in its settings and choose the floors that get it.
5. **Try it.** Ask an agent on one of those floors to use it: *"Look up order
   1042."*

To change it, tell your agent what to change. Then press **Settings** on the
add-on's card, press **Add again…**, and drop the folder again. It keeps its
settings.

## Make one by hand

Copy the repository's `template` folder and edit it. It's a small add-on that
already works, with a comment at each part you would change. The
[README](https://github.com/appideasDOTcom/orchestratinator-add-ons#make-an-add-on)
has the steps, and the
[reference](https://github.com/appideasDOTcom/orchestratinator-add-ons/blob/main/REFERENCE.md)
is the whole add-ons API.

## You stay in charge

- **Only the floors you choose** get an add-on's tools.
- **A connector can use the web**, but it can't read your files, change
  anything on your computer or start other programs.
- **An add-on you made follows each agent's permission mode**, like the rest
  of its tools.
- **Turn it off or remove it** whenever you like, in **Settings ▸ Add-ons**.

## Share it

If other people could use what you made, put it on the list. Fork the add-ons
repository, pack your add-on into it, and open a pull request. Automatic checks
run on it, and then a person reads it. Once it's accepted, anyone can add it
from **Settings ▸ Add-ons**. Every add-on on the list is free and open source.

[How to share it](https://github.com/appideasDOTcom/orchestratinator-add-ons#share-it)
