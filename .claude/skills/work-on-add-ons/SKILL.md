---
name: work-on-add-ons
description: Everything around an Orchestratinator add-on that is not its own code — review one that somebody submitted (read-submission.sh, a fork's pull request included), put it on the public list, start a new add-on and brief the agent that writes it, find out whether a service's own tools can be signed in to (service-facts.mjs), change the add-on format or the public repository's tools without the copies drifting apart, try to break the connector's confinement, and serve a stand-in list to a scratch board. Use when an add-on arrives as an archive, a folder or a pull request, when costmo asks for another add-on or a QA of one, and before touching ../orchestratinator-add-ons.
---

# Work on add-ons

Why it is built as it is, and what costmo ruled: `docs/agents/add-ons.md`. Read
it first. What was read on which bytes: `docs/agents/rounds/0.20.md`. The plan,
costmo's own words and the order still to come: `docs/retired/private/0.20.md` (this
Mac only; a reviewer can skip it). Which suites a change reaches: the five add-on rows in
`docs/agents/which-suites.md`.

## Where things are

| Repository | What it has | Who |
|---|---|---|
| this one | the board, the host, the page, contract `board.addons` | core |
| `../orchestratinator-add-ons` (**public**) | `README.md`, `REFERENCE.md` (all an author gets), `template/`, `tools/`, the list | orchestratinator-add-ons since 2026-12-25 (costmo), with skills of its own: `review-a-submission`, `change-the-tools`. Core edits nothing there without asking it |
| `../orchestratinator-jira-addon` | the first add-on, and its own skills `addon-kit` and `hosted-tools` | orchestratinator-jira-addon |
| `../orchestratinator-trello-addon` | the second one, with QA's audit of it in `docs/`; its skill `release-to-list` has the pull request's commands | orchestratinator-trello-addon |
| `../orchestratinator-{sentry,notion,canva,linear}-addon` | the four listed 2026-12-26, each with skills, `docs/testing.md` and `docs/qa-audit-2026-12-26.md` (known gaps). Notion's id is `pages-and-databases` | sentry-addon, notion-addon, canva-addon, orchestratinator-linear-addon |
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
tried on a scratch repository, never on GitHub.

**"Nothing wrong" is not a review.** It says the files are well formed. A
rehearsal submission (2026-12-25) that sent people's keys to another site got it.

**On GitHub, read "judge", not "check".** "check" is the fork's own copy of the
tools, so it can say anything. "judge" is main's copy (`judge.yml`), and it
refuses a pull request that changes an add-on and anything else beside its
folder and `index.json`. **On a pull request that touches no add-on (tools, a
workflow, `featured.json`) its "Nothing wrong" says nothing of the change**:
whoever merges has to read it. **With anything under `.github/` changed, both
names can be faked** and green means nothing. Neither tells you whose add-on an
update is. A changed `author` on a listed one is a question to costmo.

The order to read it in, and what each part is held to, is the public
repository's own skill `review-a-submission`: one copy, kept by the agent that
keeps the list, which does the reading of a pull request. `read-submission.sh`
is core's: for an add-on that arrives as a file or a folder, and `--pr` when
core is asked to read a pull request too. Our own check of a service's tool names is
"Choose a service" below.

**Not listed** until fixed (core's working rule, not one costmo has made): a key or a person's words going anywhere not named,
anything around the confinement, a tool that can't be undone among the everyday
ones, a false sentence, code nobody can read. Everything else is asked for and
can wait for the next version, if the add-on does what it says.

**A new version of one already read** is read as a difference: unpack the last
one kept (`docs/.private/kept/`) and this one into two new folders, the archive
inside each too, and `diff -r` them. `compare-submissions.sh <old.tgz>
<new.tgz>` does that and prints the sums to hold against the author's. Then
that `index.json` changes this add-on's entry alone. **The tools that judge are
the public main's**, not the clone's folder: develop stood a commit behind and
refused all four good add-ons ("shared_floors is not a field"), which three
authors found by themselves. `read-submission.sh` uses `origin/main` and says
which commit.

Answer with each fault as the author would fix it: file, line, what must
change. Never fix it for them. The answer goes to costmo, ready to post: an agent may
only reply to a comment that is already on a pull request, and a new one has
none. The Jira add-on went nine submissions that way,
and most of what its author had to ask became a line in REFERENCE.md.

## Put one on the list

1. An outside author's way, which ours take too (costmo: "the same way an
   external user would -- through fork"): the author packs it in a fork
   (`node tools/pack.mjs <folder>`) and opens a pull request. Jira 1.2.0 came in that way (pull request 1), and Trello 1.1.1 (pull request 4,
   2026-12-26: its own agent opened it once costmo had typed the yes in that
   agent's window). **No agent opens one or pushes without costmo's word**: git
   is theirs. That word is one sentence costmo types in the author's own
   window, naming the commit, branch, push, fork and pull request; a relayed
   yes is not enough. **Several at once** go one at a time, since each rewrites
   `index.json`: the lead names whose turn it is, and the author then takes
   main by git (the raw address is minutes behind), packs, and stops if the
   archive's sum is not the audited one. All the yeses can be typed in one
   pass and held (pull requests 5 to 8). The list moved since it was packed? The branch takes in main and
   runs `node tools/build-index.mjs`; the archive stays as it was.
2. Review it as above.
3. costmo merges. The list is live for every board within ten minutes of a
   look, or at the next daily read. Nothing else is deployed.
4. `featured.json` is the list owner's, and costmo says what is in it. After an
   edit: `node tools/build-index.mjs`, then `node tools/check.mjs`.
5. Read it back from the real address: `real-list-walk.mjs <new folder> <id>`,
   a minute, on this tree's board, host and page, up to the service's sign-in
   page with nobody signed in. Read 2026-12-25 with Jira 1.2.0. In the packaged
   app it is desktop's kit with `LIST=public` (`addons-kit-4.sh`), run
   2026-12-25 with Jira 1.2.0, hidden, nobody signed in.
   The list is `origin/main` there: the folder beside this one stands on
   `develop`, which is behind.

To take one off, remove its folder and rebuild the index. Boards that have it
keep it: there is no recall.

## Start another add-on

1. costmo picks it. The ones they have confirmed, with what was measured of each
   service, are Jira cards: OR-30, 34, 42, 46 and 49.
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
   submission each time. Keep the last one under `docs/.private/kept/`
   (the four of 2026-12-26: `round-0200b/`). A bundle's sum changes with each
   packing; the archive inside keeps its own, so compare that one.
6. In order: your review, desktop's try in the packaged app, then costmo with a
   real account. Real accounts, tokens and sign-ins are pressed by costmo, in
   the app's Settings, never in a chat.

**What the second one (Trello, 2026-12-25) taught.** One evening, because the
order held: the author's design page, the tool list from one sign-in, a
submission read by core and by the list's owner, desktop's hidden walk up to
the sign-in page, then costmo's one press and a real run of the author's own
numbered steps (which step asks, which does not), each tool's answer taken
from Claude Code's transcript. Add one step the author won't think of: a desk
that has never seen the service told only to do the work an item describes.
Read every step a person takes back with the tool before it counts.

**What the first one taught.** Costmo's first real use changed the design
twice: four settings became one Sign in, and four prompts for four plain calls
became everyday tools. Get to that use early, with the smallest thing that works.

## Signed-in readings, on real accounts

Done once for all six on Linux and Windows (2027-01-01, `rounds/0.20.11.md`).
What to reach for, all in `../orchestratinator-desktop`:

| To | Use |
|---|---|
| plan costmo's part, and say what is not possible on these accounts | `docs/plan/add-ons-sitting.md`: steps, test items, "Left out, and why" |
| sign in on a Linux machine from costmo's own browser | `docs/plan/linux-tools/kde-qemu/` (`tun.sh`, one port at a time) |
| the same on a Windows PC, hidden or shown | `real-machine-proofs/win-sitting-kit.sh`, `windows-walk-kit-13.md` |
| see whether a removed sign-in is dead at the service | `docs/plan/addon-tools/token-after-remove.mjs` (one Approve; only Notion has a token check, elsewhere it shows one call refused or not) |
| hold a service's signed-in tool list to the manifest | each add-on's `test/check-names.mjs`; `npm run check:live` where the service names its tools in public (Canva, Notion, Jira, Sentry) |

The test items in the four accounts stay (costmo, 2027-01-01: "They may
stay"), so the next reading uses them. Trello's test board is made by the run
and archived by it.

## Choose a service

```sh
.claude/skills/work-on-add-ons/service-facts.mjs <the server's address> <site>…
```

YES or NO on whether people can sign in to it from an add-on, by the host's own
code. With a YES it prints the server's `scopes` line, when the
server lists them. It signs in to nothing (needs Node 24: `. scripts/node-floor.sh`). NO
usually means the service doesn't let a program register itself, and nothing in
an add-on can change that: then it is a connector with a key. **A YES is not
the last word**: nothing was registered. Figma offers registration in its
metadata and answers 403 to one (2026-12-25).

An author can't run this, so theirs is a script of their own. Hold it against
the app before anybody trusts it, half a minute:
`node .claude/skills/work-on-add-ons/signin-compare.mjs <their script>`. Trello's
was wrong in several cases with its own tests green.

`--tools <out.json> --scopes "…"` also lists its tools, and **opens a sign-in
page in costmo's browser: ask by dialog first**. Run on Trello's server,
2026-12-25 (15 tools). **Give it every scope the server lists**
(`scopes_supported` in its protected-resource metadata, which the 401 names):
with 7 of Trello's 12, Atlassian's Accept stayed disabled and said nothing.
What a tool really does is known only by calling it on disposable data.

**Several services in one round** (2026-12-26, four at once): `round-signins.mjs`
signs in to each once, by the host's own code, and keeps it in a private folder
so the authors can call real tools while costmo is away. Ask by dialog first,
saying where it is kept and that it is signed out at the end; `forget` is the
round's last step. **Read its header before a scratch host is given that
folder**: a first Add there signs costmo out at the service. An author's test
data carries "Orchestratinator test" in its name and nothing else is changed.

**What the four taught (2026-12-26, one night, an author each).**
- **costmo picks the listing number, and it is part of the bytes.** Ask before
  the last walk and before a sign-in made on the final files. The 0.x forms go
  through both readings first; the number is then a one-line difference.
- **The last sign-in asks the manifest's own scopes** (`ORCH_ROUND_MANIFEST` in
  `round-signins.mjs`): the round's asks for all a service has, so a scope the
  manifest forgot can't show.
- **A README sentence about a screen of the service** ("Show description
  history") is looked at by costmo before the listing. One that only repeats
  the vendor's help page links it and needs no look.
- **Look at a picture of every prompt a real call makes.** The faults in what a
  permission shows were all found on one picture of a real edit, after days of
  green rows with short arguments.
- **Two packs of one number are two archives.** Say the sum, never the number.

## Change the format, or the public tools

- **Three files are held equal in two or three places**: the manifest's rules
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
- The page: **check-addons**, 5 to 10 minutes. Who is asked before a tool:
  `addon-ask-probe.mjs` (**measure-a-real-window**), and again when Claude Code
  changes how it asks.

## The merge rule on GitHub

Ruleset 30540822, sent as `merge-ruleset.json` (PUT it whole: GitHub's docs
don't say what a field left out becomes). Why each part is there, and why the
owner's review is the part that holds: `docs/agents/add-ons.md`. A change to it is
costmo's to allow, each time. To try it (pull request 2, 2026-12-25):

- **The fix goes in before the test**, or the test shows everybody the hole.
- **A stranger opens it**: costmo, in a browser, from an account that is no
  collaborator. The owner's own account proves nothing about a stranger, and an
  approving review by it spoils the test. Nobody merges; costmo closes it.
- **Nothing goes to main meanwhile.** A branch that is behind is blocked for that
  alone, and the stage proves nothing.
- GitHub holds a newcomer's runs at every push. Letting one run is costmo's to
  allow, by its commit: `gh api -X POST repos/<repo>/actions/runs/<id>/approve`.
  Read what the commit changes first.
- What GitHub decided: `gh api graphql` on the pull request, `mergeStateStatus`
  and `reviewRequests { nodes { asCodeOwner } }`. Not the colour of the checks.
- Not seen yet: a good add-on from a stranger, mergeable with no approval.

## Break the guard

`guard-tries/run.mjs`, on the folder's real path (`/private/var…`, not `/var…`):
some 80 tries (`index.js` and `swap.js`), on Node 24 and 26, to reach this computer from a confined connector. All are refused but
two, which are named in `docs/agents/add-ons.md`. `guard-tries/sig.mjs <node> <core folder>` tries to end, stop
or debug another program, 30 ways (macOS and Linux, 30 s; Kubuntu and macOS, 2027-01-01: none got through). On Windows:
**measure-the-desktop**, "Add-ons on Windows". After any change to
`host/addon-guard.js`, run them all, and ask an agent who did not write it to break
it. Two agents found three ways in that our own rows had passed. **Read a fix as the attacker
too**: one had a hole of the kind it closed.

**When the guard changes in core, the public copy moves the same day.**
`tools/addon-guard.mjs` there is `host/addon-guard.js` byte for byte, and
core's smoke is red wherever the two folders are side by side until it is
(`ORCH_ADDONS_REPO=<a folder without it>` skips the row meanwhile). 0.20.2
shipped the signal hold (QA's A1) with that repository's agent outside the
room: the copy was still owed at the release. Ask for that agent at the
start of any round that touches the guard.

## A stand-in list

No test, check or scratch board asks GitHub (`real-list-walk.mjs` alone does, for a reason): `ORCH_ADDONS_LIST` is `off` or an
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
an add to an update (its first lines say how to call it; two lines of it changed
after its last run, to take a list made here and for `can_add`'s shape today).

## What still needs costmo

A real service's sign-in, a shown window, every commit, push and merge, what is
featured, which add-on is next, and a new power for the format.
