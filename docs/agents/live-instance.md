# The live clone, and the 2026-11-20 clear

## The live instance runs from its own clone, and this one is for development

costmo's ruling, 2026-11-18, by AskUserQuestion through appideas-qa, when
the desktop app's work went back to `develop`: **the operator's live
instance (the board on `localhost:8787`, its host, and the plugin's
marketplace) runs from a second clone pinned to `main`,**
`…/appideas-site-dev/orchestratinator-live`. **This folder,
`…/appideas-site-dev/appideas-mcp-orchestratinator`, is the development
tree**, on `develop`, the 0.14.x line. His addition the same hour: "We'll be
doing desktop development with another agent in another session, so that
decision needs to survive." So it is written here, in the deploy skill, and
in the desktop channel's contract (`orchestratinator.consumed`).

Before it, one folder was both. The board's container was built from it,
the host's LaunchAgent ran its `host/run.sh`, and the plugin's marketplace
was a directory source pointing at it. With the folder on `develop`, the
next host restart (a crash under `KeepAlive`, a reboot, an Update) would
have started develop's host against main's board. Any `docker compose up`
here would have replaced the live board with develop's, which refuses
main's host for its protocol number.

So, in this folder:
- **Never `docker compose up`, `host/install.sh`, `launchctl kickstart` of
  the host, or `claude plugin update`.** Each one acts on the live
  instance. `container_name: appideas-orchestratinator` and port 8787 are
  in `docker-compose.yml`, so a compose run here collides with the live
  container rather than starting a second board beside it. That is a
  refusal by accident; do not "fix" it.
- **Development runs on its own ports**: the suites' defaults, a scratch
  board (`PORT=89xx DB_PATH=<scratch> node src/server.js`), page checks on
  private ports, and probes in scratch folders. A dev host started
  by hand or by the app must not register with `localhost:8787` under the
  live host's id: `ORCH_HOST_ID` defaults to the hostname, which is the
  live host's row and work queue. Give a dev host its own board, or at
  least its own `ORCH_HOST_ID`.
- **A release reaches the live clone through `main`**: a PR, QA's release
  check, costmo's merge, then in the live clone `git pull`, and the deploy
  from there (**deploy-both-halves**), or the page's Update, which
  fast-forwards the clone the host runs from. That is the live clone now.
- **A maintenance fix to the live service is a branch off `main`** (0.12.x,
  as 0.12.12 was), merged forward into `develop` after it ships. Both
  times so far, the forward merge conflicted on the version line, and
  taking main's side dropped develop's `"protocol": 1` beside it (bf8079d,
  e54004b). The field now sits after `"type"`, away from `"version"`, so a
  bump merges cleanly (measured with `git merge-file`). After any forward
  merge, read `"protocol"` in both `package.json` files. And keep
  develop's version: develop is 0.14.0 from the same evening (costmo's
  pick), so a 0.12.x bump merged forward conflicts on that line, and
  main's number is the wrong side to take.

**Two things since, both 2026-11-20.** The desktop app's releases do not
go through `main` at all: they are tags on `develop` ("A new machine's
first windows"). And the live instance has had no host on this machine
since that afternoon's clear, which removed the launchd job, its plist and
`host.json` ("The clear of 2026-11-20"). The container still runs. Until
costmo has `host/install.sh` run from the live clone, a board on 8787 with
no live host is that, not a fault to diagnose.

**Since 2026-11-22, `main` is the 0.14 line, and both releases meet
there.** For 0.14.5, costmo merged PR #61 (develop into main, 82a2dad,
whose tree is the candidate 154e5cc's exactly) and tagged `v0.14.5` on
main. The desktop app pins that tag, and its own `main` took the pin move
(ae2ef9e). So "`main` stays on 0.12.x" in "A new machine's first windows"
and the 0.12.x maintenance branch above are history. A maintenance fix now
branches off main at 0.14.x. The forward-merge rule about `"protocol"`
still holds. The order the round used, each step checked by QA before the
next:
1. Both release chains EXIT=0 at the candidate.
2. The PR merged, and the tag on main.
3. QA's identity check: the tag's tree object equals the candidate's.
4. The desktop pin moves to the tag, and the app's `check` passes at its
   own pin.
5. costmo commits and merges the desktop app.
6. The signed and notarized build, and QA's read of the artefact.
7. `publish:release` on costmo's word, and QA's read-back of the public
   bytes against the artefact's hashes.

There was no desktop tag. **The live clone has not moved**: read the same
day, it is on main at 5caf3b5, so the board on 8787 is still 0.12.12. Its
next `git pull` and deploy (**deploy-both-halves**) moves it to 0.14.5,
which refuses any host that does not send protocol 1. So a live host put
back afterwards has to be installed from the same pulled clone. The page's
Update cannot make this move: it needs a launchd host, and there has been
none since the 11-20 clear.

The database moved with the board: it is the named volume of the live
clone's compose project (`orchestratinator-live_orchestratinator-data`),
copied from the old one (`appideas-mcp-orchestratinator_orchestratinator-data`)
while both boards were stopped. The old volume is left as it was, as the
backup from that moment.

## A new machine's first windows (0.14.0 to 0.14.3)

2026-11-20, the day the desktop app went out as a signed build and costmo
installed it on a second Mac. It showed three things, each fixed the same
day; two were in the window layer and went with it. **This section was written afterwards from the code's own
comments, the commits and the scratch logs of the session that did the
work**: that session's history was lost the same afternoon (the next
section), so nothing here is from memory, and where the record did not say,
this says "not known".

**A desktop release is a tag on `develop`** (costmo, 2026-11-19; recorded
in the app repo's `docs/follow-ups.md`, "Pin a release tag"). The desktop
and Docker releases are separate lines. A desktop release is not a merge to
`main`: he tags `develop` after `npm run release-gate` passes at that
commit, the app names the tag (`#v0.14.3`), and `main` stays on 0.12.x for
the Docker instance. So "a release reaches the live clone through `main`"
above is the Docker line's rule, and "the full chain runs before any merge
to main" reads, for the desktop line, as the gate before the tag. **The
app's version and this repo's are kept the same** (costmo, 2026-11-20). The
app took 0.14.1 alone, which is why there is no `v0.14.1` here: v0.14.0 is
b3127e4, v0.14.2 is d1fe63a, v0.14.3 is 5fcb0b8, v0.14.4 is 58a648f.
**From v0.14.5 (82a2dad) the tag is on `main`**, so the rest of this
paragraph describes 0.14.0 to 0.14.4 ("Since 2026-11-22", near the top).

- **The 0.14.0 gate's reds** (EXIT=1 at 6826bab, EXIT=0 at b3127e4). The
  one that still teaches: `drive.mjs`'s drag sent `mouseMoved` with
  `button: 'none'` while the button was held, and Chrome does not take that
  as a drag, so a textarea's resize handle stayed where it was
  (check-chatbox, check-pop-foot). A move with the button held names the
  button. The other two were in window-layer code, since replaced.
- **Inside the app the header shows the app's version** (0.14.2,
  `headerVersion` in `src/ui/app.js`, lifted into `test:floor`). The app
  was 0.14.1 on an Orchestratinator 0.14.0, the header said one and the
  app's Settings the other, and to a person that is one screen
  contradicting another. The number comes from the user-agent token the
  app already sends (`OrchestratinatorDesktop/<version>`); this instance's
  own number stays on the tooltip. In a browser nothing changed.
- **Backlog from that day, not built**: a meeting room should survive
  closing the app or the floor it came from (`docs/backlog.md`, with what
  each repo's half is).

The header is tested in `test:floor` and check-attention.

## The clear of 2026-11-20, and what the record is since

About 12:30 PST that day costmo ran the app's "A fresh install from
nothing" on this machine, meaning it for the test Mac. Read afterwards.
What it took, because each one explains something that will look wrong
later:

- **The launchd host of the live instance.** The job was booted out and
  its plist and `~/.orchestratinator/host.json` deleted. The Docker board
  on 8787 still runs (0.12.12, main) and has no host on this machine.
  Putting it back is `host/install.sh` run from the live clone, with the
  board's key, and it is costmo's to run or to ask for.
- **`~/.claude` and `~/.claude.json`**: every session's transcript, every
  folder's local-scope binding (so every desk that was not bound by a
  `.mcp.json` is unbound until it is taken again), the settings, the
  installed plugin, and each agent's memory directory.
- **The app's profile, so the app's board.** It was restored at 20:46Z
  from the newest whole backup in Downloads, which is the *Docker* board's
  export of 2026-11-20 03:00Z. On it this floor and the
  orchestratinator-desktop channel stop at 2026-11-19 05:11Z, the hour the
  work moved to the app's board. So the board lost two days of these two
  channels, not seventeen hours: every message and task written on them
  after that hour, and the desktop channel's contracts. A message number
  above 3525 cited in this file or the app's documents names a message
  that no longer exists, or another floor's: the restored board's newest id
  was 3700, and new messages count on from there.
- **The contracts were written again that afternoon**, from this file, the
  code and the app repo's documents, each with a `restated` line:
  `orchestratinator.attention`, `orchestratinator.window_moves`,
  `orchestratinator.app_setup`, and `orchestratinator.consumed` (v9 kept,
  its later sections added, v10). The board counts versions from 1 again,
  so "attention v3" in an older note is the content of today's v1.
- **What survived**: both repos, the Docker board and its volume, and the
  lost sessions' scratch directories under `/private/tmp/claude-501/`,
  which is where the gate results above were read from. `/tmp` goes at a
  reboot. No Time Machine backup exists (off since 2021), and no local
  snapshot.

How all of that was read, as three commands and the order they pay off
in, is the **recover-a-lost-record** skill.

**A desk's Claude Code gets a person's environment and nothing of the
host's** (found by the app's agent that afternoon; decided and built in
0.14.4, costmo having handed the call over: "make the open decision based
on what is going to be smoothest to the operator and end user
experience"). After that day's clear every window the app's host opened
carried the host's settings (`ORCH_URL`, `ORCH_AUTH_TOKEN`, `ORCH_HOST_ID`,
`ORCH_HOST_SUPERVISOR=app`, …) and no `TMPDIR`, so a host, board or suite
started by hand in one silently became the app's (measured: a host suite
run there read one red, the host meant to have no key having the app's).
So `windowEnv()` in `host/claude.js`, which is what a desk's process is
started with (`agentEnv`), gives:
1. **No `ORCH_` variable.** An agent's shell is somebody's terminal, and a
   board, host or suite started in it should behave as it would in any
   other. The suites reach their stand-ins by flag files for the same
   reason.
2. **The key only where the binding names a variable** (`keyVar` in
   `host/identity.js`), and a seat's four variables. A desk with a literal
   key, which is every desk the app binds, gets nothing: its key is in its
   binding.
3. **`TMPDIR` filled when missing** on macOS (`getconf
   DARWIN_USER_TEMP_DIR`), and **`USER` and `LOGNAME`**, because with HOME
   and PATH alone Claude Code says a signed-in Mac is signed out.
4. **None of the markers a Claude Code session sets for its children**
   (`PARENT_SESSION`): a Claude Code that inherits them writes no
   transcript ("A host on Windows").

Leaving the key in, and fixing it in the suites alone, were weighed and not
picked. It is written in `orchestratinator.consumed`,
`host.windows_inherit`.
