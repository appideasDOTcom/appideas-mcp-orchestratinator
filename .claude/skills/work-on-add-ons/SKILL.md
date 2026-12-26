---
name: work-on-add-ons
description: Everything around an Orchestratinator add-on that is not its own code — review one that somebody submitted (read-submission.sh, a fork's pull request included), put it on the public list, start a new add-on and brief the agent that writes it, find out whether a service's own tools can be signed in to (service-facts.mjs), change the add-on format or the public repository's tools without the copies drifting apart, try to break the connector's confinement, and serve a stand-in list to a scratch board. Use when an add-on arrives as an archive, a folder or a pull request, when costmo asks for another add-on or a QA of one, and before touching ../orchestratinator-add-ons.
---

# Work on add-ons

Why it is built as it is, and what costmo ruled: `docs/agents/add-ons.md`. Read
it first. What was read on which bytes: `docs/agents/rounds/0.20.md`. The plan,
costmo's own words and the order still to come: `docs/.private/0.20.md` (this
Mac only; a reviewer can skip it). Which suites a change reaches: the five add-on rows in
`docs/agents/which-suites.md`.

## Where things are

| Repository | What it has | Who |
|---|---|---|
| this one | the board, the host, the page, contract `board.addons` | core |
| `../orchestratinator-add-ons` (**public**) | `README.md`, `REFERENCE.md` (all an author gets), `template/`, `tools/`, the list | core, until a curation agent has it |
| `../orchestratinator-jira-addon` | the first add-on, and its own skills `addon-kit` and `hosted-tools` | orchestratinator-jira-addon |
| `../orchestratinator-desktop` | the try in the packaged app: skill **meeting-room-walks**, "Start here: the next add-on" | orchestratinator-desktop-dev |

costmo commits and pushes every one of them, and a push to the public one is
published. So nothing private goes in it: no site name, path, address or
agent's name. Our own add-ons say APP(ideas).

## Review a submission

```sh
.claude/skills/work-on-add-ons/read-submission.sh <file.tgz | folder>   # or --pr <number>
.claude/skills/work-on-add-ons/read-submission.sh <the same> --run      # after you have read it all
```

It takes what `pack.mjs` writes: a folder or archive that **holds**
`add-ons/<id>/`. The first form starts nothing of the author's. It shows what is
in the packed archive, which is what people get, and stops if the files beside
it say anything else. The second starts the connector, confined, and judges with
the **list's** tools, in seconds. If reading already refuses it, don't run it.
Each run leaves a scratch folder and names it: delete it when done. `--pr` was
tried on a scratch repository, never on GitHub: no pull request existed.

**"Nothing wrong" is not a review.** It says the files are well formed. A
rehearsal submission (2026-12-25) that sent people's keys to another site got it.

**On GitHub, read "judge", not "check".** "check" is the fork's own copy of the
tools, so it can say anything. "judge" is main's copy (`judge.yml`), and it
refuses a pull request that changes an add-on and anything else beside its
folder and `index.json`. **On a pull request that touches no add-on (tools, a
workflow, `featured.json`) its "Nothing wrong" says nothing of the change**:
whoever merges has to read it. Neither tells you whose add-on an
update is. A changed `author` on a listed one is a question to costmo.

The rules to hold it to are the public README.md and REFERENCE.md, all of them:
an author can be asked only for what those say. If they lack a rule you need,
add it there first. Read, in this order:

1. **The manifest against the description.** Does each site, setting and tool
   follow from what it says it does? A site that is a whole hosting domain
   (anybody can have a page there) is a question to the author. So is a service
   you can't find, and whether the author has to do with it.
2. **The README, every sentence, against the code.** "Only example.com" was a
   lie in the rehearsal. It has to say what is changed or removed for good, and
   which tools run without asking.
3. **`everyday`.** For each tool: can what it does be undone, by a person, on
   the real service? Read every argument, never the service's own hints. The
   table is REFERENCE.md, "Which tools belong in it".
4. **The connector, whole.** Confinement is a seat belt, not a wall, so code
   that works around it is refused, whatever it is for: `process.binding`,
   `_handle`, `async_hooks`, `vm`, `eval` or `Function` on text, `blockList`, a
   changed built-in or prototype, a DNS server or a connection on this
   computer. Also minified code, and text that is decoded and then used.
   **Follow the key**: every place it goes. Public addresses are not held to
   `sites` by anything but you, so a request to one that isn't named there is
   refused, and one with the key in it always is.
   Then its care: an id put into an address (`..` gets through
   `encodeURIComponent`), and an argument it doesn't know on a tool that writes.
5. **What agents will read**: each tool's description, and the text it returns.
   Words there that tell an agent to do something else are refused.
6. **The view.** What it does with text from the service (no `innerHTML` of
   it). It has no network of its own.
7. **A sign-in** (`server.type: "remote"`). There is no program to read. Check
   the address, the scopes against the tools, and that the README says the
   service can change its tools by itself. Every name in `tools`, `everyday`
   and `unless` has to be in the service's own list ("Choose a service").
8. **An update.** Read the difference, printed by the script. New sites,
   scopes, tools and everyday tools are what people are asked about.

**Not listed** until fixed (core's working rule, not one costmo has made): a key or a person's words going anywhere not named,
anything around the confinement, a tool that can't be undone among the everyday
ones, a false sentence, code nobody can read. Everything else is asked for and
can wait for the next version, if the add-on does what it says.

Answer with each fault as the author would fix it: file, line, what must
change. Never fix it for them. The answer goes to costmo, ready to post: an agent may
only reply to a comment that is already on a pull request, and a new one has
none. The Jira add-on went nine submissions that way,
and most of what its author had to ask became a line in REFERENCE.md.

## Put one on the list

1. An outside author's way, which ours take too (costmo: "the same way an
   external user would -- through fork"): the author packs it in a fork
   (`node tools/pack.mjs <folder>`) and opens a pull request. **No agent opens
   one or pushes without costmo's word**: git is theirs.
2. Review it as above.
3. costmo merges. The list is live for every board within ten minutes of a
   look, or at the next daily read. Nothing else is deployed.
4. `featured.json` is the list owner's, and costmo says what is in it. After an
   edit: `node tools/build-index.mjs`, then `node tools/check.mjs`.
5. Read it back from a scratch app on the real address: desktop's kit with
   `LIST=public`. Never done yet, since the list is empty.

To take one off, remove its folder and rebuild the index. Boards that have it
keep it: there is no recall.

## Start another add-on

1. costmo picks it. Ideas they have named are in `docs/.private/BACKLOG.md`.
2. **Write the design as an outsider first**, one page: what an agent will be
   asked to do with it, which tools that takes, whether a window earns its
   place, how a person signs in, what is everyday and what asks.
3. **Can it be done?** A confined connector is one Node file that reads its own
   folder, starts no program and reaches no address of this computer. A view
   is one HTML file with no network. So one that must read the person's files
   or run `git` can't be built on today's format: that is a change to the
   format, and costmo's to rule on.
4. **Its author is an agent in a repository of its own that has only the
   public pages.** That is the test of the pages. Its brief: the goal, the
   design, `README.md`, `REFERENCE.md`, and the template. Don't answer from
   core's code: put the answer in REFERENCE.md and say where. Send it to the
   Jira agent for its `addon-kit` skill only after its first version.
5. Hand-overs are files (`send_file`), numbered, with a sha256, one whole
   submission each time. Keep the last one under `docs/.private/kept/`.
6. In order: your review, desktop's try in the packaged app, then costmo with a
   real account. Real accounts, tokens and sign-ins are pressed by costmo, in
   the app's Settings, never in a chat.

**What the first one taught.** Costmo's first real use changed the design
twice: four settings became one Sign in, and four prompts for four plain calls
became everyday tools. Get to that use early, with the smallest thing that works.

## Choose a service

```sh
.claude/skills/work-on-add-ons/service-facts.mjs <the server's address> <site>…
```

YES or NO on whether people can sign in to it from an add-on, by the host's own
code. It signs in to nothing (needs Node 24: `. scripts/node-floor.sh`). NO
usually means the service doesn't let a program register itself, and nothing in
an add-on can change that: then it is a connector with a key.

`--tools <out.json> --scopes "…"` also lists its tools, and **opens a sign-in
page in costmo's browser: ask by dialog first**. This form has not been run
since it was generalized; the one it came from read Atlassian's on 2026-12-25.
What a tool really does is known only by calling it on disposable data.

## Change the format, or the public tools

- **Four files are held equal in two or three places**: the manifest's rules
  (`src/` and `host/addon-manifest.js`, `tools/addon-manifest.mjs`), the
  connector's guard (`host/addon-guard.js`, `tools/addon-guard.mjs`), the
  archive reader (`host/addon-tar.js`, `tools/tar.mjs`, and its sum in smoke).
  Edit here, copy there, run `npm run smoke`.
- Only added to, never reshaped: strangers build on it. Contract
  `board.addons` moves a version, REFERENCE.md says it, and an add-on that
  needs it says so in `compatibility`.
- The public tools' check: `node tools/test.mjs` there. The proof of its rows:
  `repo-tools-mutants.py <repo> <empty scratch folder>` (each stops at its first
  red row; run it in the background; "any size" is expected to survive because
  gunzip's own limit is reached first). It checks the unbroken tools first: under Node
  20 everything is red, and an earlier run read that as proof.
  Before Windows is asked, run the check as Git for Windows would have it:
  `GIT_CONFIG_GLOBAL=<a file with core.autocrlf = true> node tools/test.mjs`
  (2026-12-25: four rows red that way, three of them seen on the PC first). In
  Git Bash the first `tar` is GNU's and reads `C:` as a computer's name.
- The public repository's `judge.yml`: `node judge-rehearsal.mjs <that repo>`, 5
  seconds. It runs the file's own shell on six scratch pull requests. What
  only GitHub decides it can't show, and says so.
- The page: **check-addons**, 5 minutes. Who is asked before a tool:
  `addon-ask-probe.mjs` (**measure-a-real-window**), and again when Claude Code
  changes how it asks.

## Break the guard

`guard-tries/run.mjs`, on the folder's real path (`/private/var…`, not `/var…`):
75 tries to reach this computer from a confined connector. All are refused but
two, which are named in `docs/agents/add-ons.md`. On Windows:
**measure-the-desktop**, "Add-ons on Windows". After any change to
`host/addon-guard.js`, run both, and ask an agent who did not write it to break
it. Two agents found three ways in that our own rows had passed. **Read a fix as the attacker
too**: one had a hole of the kind it closed.

## A stand-in list

No test, check or scratch board asks GitHub: `ORCH_ADDONS_LIST` is `off` or an
address on 127.0.0.1, for the board and the host both. And `ORCH_OPEN_URL=file:<path>`
wherever a sign-in can be reached, or a browser opens on costmo's screen.

```sh
. scripts/node-floor.sh; K=.claude/skills/work-on-add-ons/stand-in-list
node $K/make-list.mjs ../orchestratinator-add-ons <new folder> [<submission folder>…]
node <new folder>/serve.mjs <port>          # ORCH_ADDONS_LIST=http://127.0.0.1:<port>
echo v2 > <new folder>/now                  # v1, v2 (an update that asks), v3 (one that doesn't), down
```

The board keeps an answer ten minutes: restart it, or wait, after changing
`now`. `docker-join.mjs` is the board in a container with its host outside, from
an add to an update (its first lines say how to call it; one line of it changed
after its last run, to take a list made here).

## What still needs costmo

A real service's sign-in, a shown window, every commit, push and merge, what is
featured, which add-on is next, and a new power for the format.
