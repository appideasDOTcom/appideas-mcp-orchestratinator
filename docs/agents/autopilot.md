# Autopilot (auto-nudge)

## Auto-nudge: the board keeps agents working (issue #71, 2026-12-02)

costmo's brief: "keep your agents working … reduce the number of times the
operator needs to nudge or get involved", on Docker, desktop and mobile,
switched for one agent, a team (whole or select) or a meeting (all or
select). **It is not an agent loop and is never called one in anything an
operator reads**: the control is "Autopilot" everywhere it is named
(costmo, 2026-12-02, by dialog, over the brief's first word "Auto-nudge",
which stays only in a conversation's "Auto-nudged <name>" line and the
words agents receive), its description his own: "Keeps your work moving
forward by nudging agents when something is waiting for them." The public
line is "Keep your agents working". `autopilot` is the code name. Contract **`board.autopilot`**
(`docs/contracts/board.autopilot.json`).

- **The board sends the nudge, not Claude Code's `/loop`** (his ruling of
  2026-11-30, measured in the issue: an agent-run tick is a whole turn that
  re-reads the desk's context with nothing waiting, dies with the process,
  and stops only if the agent obeys). `autopilotDue` in `src/floor.js` is
  the rule, pure; `askAutopilot` runs it on the five-second timer beside
  `askWakes`, over `buildFloor`'s own desks, so "idle", "asking" and
  "nudgeable" are derived once. Nothing is built while no agent's is on.
- **State is a row an agent** (`desk_autopilot` in `src/db.js`), with its
  counters, because the app restarts its board at every launch. Not in
  backups. A seat that ends takes it (`unseat`); a desk hidden or a floor
  archived turns it off at the next look, audited.
- **The interval is a per-agent menu** (his pick by dialog, over one fixed
  number: 1, 5, 15, 30 min, 1 hour, 5 by default), and it is a floor
  between two nudges to one agent, a bell rung by hand included ("Nudge at
  most every"). It is not a timer: nothing is sent on it alone.
- **Three pauses, each said on the agent with a code and a count**: `stale`
  (3 nudges for the same work), `runaway` (50 with nothing from an operator
  on the team: his pick over the issue's 20), `away` (8 h with nothing from
  an operator on the board; paused and not off, site-designer's, so "Resume
  n paused" brings a team back). On again resumes, and so does any
  deliberate nudge by the agent's own operator (`chatTo`).
- **Autopilot changes nobody's Needs you** (costmo, 2026-12-02, 0.17.3,
  reversing 0.17.2's "an agent the board is nudging needs nobody": "The
  autopilot status should also not change the 'Needs you' status. If an
  agent is nudgeable, the operator should have a path to nudge ahead of
  'schedule'"; his phone's Needs you was blank with every agent on
  Autopilot). An agent on it with something waiting is `due`, has its
  `needs[]` row, and counts in the page's `deskNudgeable` (the app's bell,
  tabs and Dock through `orchAttention`) and every Nudge all. The quiet time
  after a nudge follows only the operator's own (`live.nudgedAuto` holds
  the keys whose last nudge was Autopilot's). A paused one's row carries
  `autopilot_paused`. The desktop app needed no code either way. Do not
  bring back the exclusion. An operator's nudge sent while an auto-nudge
  waits in the same turn reaches Claude Code and is joined by it into one
  user record, Autopilot's words then the bare "nudge" (desktop-dev,
  2.1.332, 0.17.3); `fromOf` marks that record by its first words, as
  Autopilot's. **Did Autopilot nudge X?** is
  `diagnose-handoff/autopilot-read.cjs`.
- **What the nudge says was measured on a real Claude Code, and the first
  words failed** (desktop-dev, sim1, 3 of 3): told only "poll your messages
  and list your open tasks", each agent read its mail and then asked the
  operator whether to reply, with nothing due and nothing on Needs you.
  `autoText` now says auto-nudge is on, the operator may not be reading,
  act on what is yours without asking here, questions for agents go on the
  board, stop only for what needs the operator. Re-measured: the agent
  replied on the board in 12 s and left a status. The playbook's §8 says
  the same to agents. Do not shorten those words without measuring again.
- **A working agent gets one nudge for new work, mid-turn** (costmo,
  2026-12-02, reversing the first build's "only when idle": "Sometimes
  agents get corrections to current work, and they check messages between
  scripts … If we wait to deliver nudges, re-doing work is going to be very
  common"). Not for the work it was last nudged for, not right after a
  person's bell, not held to the interval, and no more until it is idle
  (`busySent`, `autoBusy` in memory: a restart mid-spell can send one more).
  No alert. Do not go back to holding nudges to a turn's end.
- **Auto-nudges have their own per-host spacing** (`lastAuto`), apart from
  the wake's: sharing it, the first one waited 62 s behind three asleep
  desks being started.
- **A turn the board sent is marked `nudge: 'autopilot'`** (`fromOf`), drawn
  as one quiet line ("Auto-nudged Bo · 6s"), never his bubble, and it is a
  desk's own line in a meeting's transcript, not a message "you" sent.
- **The page** (brief v0.2 on): nothing new stands on a desk. The bell is
  in a ring while on and the ring is four amber dashes while paused (the
  ring never dims with a blocked bell); the switch is on the nameplate
  card, the room header's "autopilot" (left of select desks) and the
  meeting bar's airplane, the last two opening one list in the app's dialog
  (Everyone with a mixed mark, a row an agent, Resume). While any is
  paused the label is "autopilot · 1 paused", else "n of m": the long
  form ran into a three-desk storey's stats, and colour alone is a pause
  unsaid. Caution as words is `--caution-ink` in the light theme (`--busy`
  is 3.6:1 on white). Its DOM code is "auto-nudge: the drawing"; the lifted
  section must stay pure (it sits inside a section `test:floor` lifts, and
  a listener there was `document is not defined`).
- **Everyone is the one-click stop** (costmo, 2026-12-02, by dialog, QA's
  #75 F1): a press on a mixed Everyone turns everyone OFF, and only all off
  turns everyone on (`autoEveryonePress`, lifted). A checkbox's own toggle
  took mixed to on, so with "2 of 6" showing, the control in reach for
  "stop it" switched four more agents on. The press reads the switch as
  drawn (`data-state`) and writes the new state at once: the list is
  redrawn only when the board answers, and a second press in that gap sent
  the same thing again (R1). Do not bring back the checkbox's toggle.
- **The meeting room's control is an airplane, with no word** (costmo,
  2026-12-02, by dialog, picked from a mock-up of a bell in its ring, a
  rocket and an airplane, each with and without a ring; site-designer's
  drawing). The row is hint · Nudge all · Autopilot · clip · prompts ·
  Send: Nudge all leftmost and Send rightmost, because the most used
  buttons do not belong in the middle. Colour is the state: none the
  clip's ink (`--muted`), some amber (`--caution-ink`), all `--accent`;
  any paused amber, with the plane at two thirds inside the four-dash ring
  a paused desk wears (a bare plane drawn dashed did not read). The words
  are its `aria-label` and title ("Autopilot off", "Autopilot · 1 of 2
  on", "Autopilot · 1 paused"). Hover thickens the stroke and changes no
  colour: the clip's hover turns amber, which would read as "some". The
  path is Lucide's "plane" (ISC); core has no notices file, so the notice
  is a comment beside `AUTO_PLANE_PATH` and travels with the page.
- **A meeting bar measures after it writes the hint** (QA, R2, a
  regression from 0.17.1): the hint shares `.p-actions`, so whether Nudge
  all's names are cut is read after `.p-hint` is written. Read before it,
  the long "Only … hear" hint of the choice being left squeezed "Nudge all"
  into a cut once the Autopilot control took the row's slack, and its hover
  kept the label (check-plate-fit). Anything new in that row changes its
  widths; run check-plate-fit for it.
- Tested by **`test:autopilot`** (the rule, the route, the guards and a
  restart on a stand-in host; the page's lifted rules), `test:service` (a
  guest), **check-autopilot.mjs** (the page, a meeting room included),
  mobile-scratch-board's `check.sh` ("auto-nudge", on the real host), and
  `mutants-autopilot.suite.json`. `board.sh autopilot` seeds one of every
  state for a phone.
- The page's count of a just-nudged agent follows the board's `due` since
  0.17.4.
- **The away pause is a setting, Never by default, and the operator
  coming back ends it** (0.17.5; costmo, 2026-12-03, after the first night
  the 8 h pause was seen on his board, 14:01Z, every agent paused, and his
  acts after it resuming nobody). His question was whether staying awake
  is dangerous here. It is not: the board nudges only an agent with real
  work waiting, never on a timer of its own, and the two guards against
  agents answering each other all night stay (stale 3, runaway 50).
  site-designer, who proposed the away pause, confirmed its reason was the
  morning-after explanation, not safety. So:
  - **Settings ▸ "Pause Autopilot when nobody's here"**: Never (default) or
    after 1, 2, 4, 8, 12, 24, 48 hours (site-designer's menu; the board
    takes any whole hour 0–48). A board setting (`autopilot.away_hours`,
    `POST /api/admin/autopilot`), owner-only, in the General section, so the
    app's General tab has it with no app code. Not on the phone (his pick by
    dialog). `ORCH_AUTOPILOT_HOUR_MS` is the suites' seam; the old
    `ORCH_AUTOPILOT_AWAY_MS` is gone.
  - **Any operator act resumes every agent paused away or runaway**
    (`noteOperator` → `resumePaused`; his pick by dialog for runaway, "Keep,
    lift on return"). Never a guest's (`operatorAct`). stale stays: it is
    about the agent's work.
  - **Set to Never, an agent paused away resumes at the next look** (an
    upgrade from 0.17.4 included).
  - **Any message from its own operator resumes an agent from any pause**,
    not only the bell's word.
  The wider wish of that morning ("new work wakes a desk even with no
  operator back") is what Never gives by default.
- **Measured on a real Claude Code** (2026-12-02, QA's #435, a scratch
  board, the tree's host, one `claude -p` desk on haiku): off with mail
  waiting, nothing sent in 75 s; on with nothing waiting, nothing in 80 s;
  new mail mid-turn drew one auto-nudge between tool calls (1 tool call
  before it, 8 after, all five `sleep`s run, no error), the agent replied
  on the board and went on; mail after that drew no second one in the
  turn; at the turn's end the after-spell rule sent one at once, the agent
  replied without asking, and nothing more. In both runs `/api/floor` read
  the desk `working: false` just after the nudge landed, mid-turn; it did
  not come back on 2026-12-03 (12 samples of 12 working,
  `rounds/0.17.6.md`), and `isWorking` was rewritten in 0.19.3.

## A usage limit is waited out, then the agent is restarted (0.20.0, 2026-12-26)

costmo: "When a a rate limit is hit (for example, a 5 hour session limit or
weekly token limit), autopilot should restart agents (and their work) after
the time limit has passed."

- **Measured first**, on a month of this Mac's transcripts (137 limit
  records, Claude Code 2.1.332 to 2.1.358): every one is an
  `isApiErrorMessage` record with `error: "rate_limit"` and the reset in
  unix seconds, twice (`quotaLimits.resetsAt`,
  `apiErrorParams.rate_limit_info.resetsAt`). The sentence has no date in
  two of its three forms ("You've hit your 5-hour limit · resets 7:10pm
  (America/Los_Angeles)", "…weekly limit · resets 2am", "…Fable limit ·
  resets Dec 25 at 2am…"), so it is never parsed. One reset is shared by
  every desk on the account. 38 of the 137 cut a turn in the middle of a
  tool call.
- **What happened before**: Autopilot nudged into the limit three times a
  minute apart, each drew a new limit record, and it paused as stale, which
  only the operator's message lifts. With no mail waiting it did nothing.
  The transcripts show "Please continue" typed by hand after each.
- **The rule** (`autopilotDue`, `limitText`): the host reads the reset off
  the record (`usageLimitOf` in host/claude.js) and sends it with the error
  turn (`limit`, never stored on the turn); the board keeps it with the
  standing error (`agent_sessions.awaiting_until`, on the desk as
  `session.limit_resets_at`). While it
  stands, an agent on Autopilot is sent nothing until the reset plus
  `LIMIT_GRACE_MS` (a minute: Claude Code's own note says a retry "can come
  before resets_at and be refused again"). Then one chat restarts it, with
  or without mail, running or not, not held to the interval. Once a reset
  (`limitDone`, in memory), and not for one more than a day old.
- **The reset outlives the error where the desk's Claude Code ended.**
  Quitting the app, or an update, ends every Claude Code: SessionEnd empties
  the error (`endSession`), and the SessionStart of the resume would have
  emptied the reset (it is in `CLEARS_AWAITING`). Both were found on real
  runs the same morning (desktop-dev's packaged walk: quit at 10:51, reset
  10:52, started 10:53, never restarted; service-dev-2's scratch board for
  the resume). So `endSession` keeps `awaiting_until`, a startup or resume
  keeps it (`clearAwaiting`'s `keepLimit`), and what empties it is the desk
  going on: a turn starting (`clearDeskError`, every row of the desk), a
  prompt, a dismissal, `/clear`, a new conversation. `limit_resets_at` is
  therefore read without `awaiting_kind`.
- **This is a send with nothing waiting on the board**, which the rule above
  ("nothing is sent on it alone") did not allow. It is his ruling for this
  one case: the work a limit cut is the thing waiting.
- **The error's code stays `api_error`** and the agent stays on Needs you:
  a shipped phone draws an unknown code as its own error, and Autopilot
  hides nobody. No pause code was added.
- **Not built, on purpose**: a dismissal of the error from Needs you ends
  the board's knowledge of the limit with it (a person's act); a desk with
  Autopilot off is never restarted by this rule.
- **The wake does not start a desk into its limit** (`askWakes`,
  `store.deskLimits()`). A desk not running with mail waiting was started
  by `wakeDue` before the reset, whatever Autopilot said: the start read the
  limit again and counted as the wake for that mail. Measured the same day
  on scratch boards and on Windows: with Autopilot on the agent was told
  twice, once into the limit; with it off its mail was never picked up
  after (0.19.12 did that too). Now such a desk is skipped until the reset
  plus the minute. Then the limit rule speaks once (on, about a minute
  after the reset), or the wake does (off, about two).
- **The reset is the desk's, not one conversation row's** (`deskLimits`:
  the latest `awaiting_until` over the desk's rows; `limit_resets_at` is read
  from that map once per floor read). `floorSessions` puts a row that never
  ended first, and a desk often has one: an agent nobody wrote to before the
  app quit gets a new conversation at its first message, and nothing ends
  the first row. With the reset read off `d.session`, that row hid it:
  desktop-dev's packaged walk had two desks started into their limit, and
  ten such rows after one quit of a fresh profile. Which row `d.session` is
  was left alone (older than this).
- **A hook's error with no reset does not write over one already there**
  (`setAwaiting`'s CASE): StopFailure can land after the transcript's
  record, and names no reset.
- **/clear and New session end the reset** (`clearDeskLimit` at the
  SessionStart that follows a cleared conversation carrying one, and in
  both New session routes): a conversation started fresh has no work a
  limit cut. Known and left: a /clear whose SessionEnd lands after the new
  SessionStart keeps it; a new conversation nobody pressed for (no
  transcript to resume) keeps it and is told to carry on; an editor's own
  /clear or prompt in the folder leaves the desk's reset; a clear that is
  not a start does **not** empty every row of the desk, because a prompt in
  an editor tab would then end the floor desk's wait (measured).
- **An agent already on a limit when 0.19.12 is updated is not restarted by
  the rule**: 0.19.12 stored no reset, the record is not read again on an
  ordinary start, and a replayed error is filed in the conversation only
  (QA's 0.17.6 M2). Once a computer, until that agent's next turn. Left: a
  message after the reset simply works.
- **Not shown**: a real limit ending under it (it cannot be made without
  spending one). The first real one is read in the host's and the board's
  records.

### What 0.20.7 changed in the limit rule (OR-31, OR-88, OR-6; 2026-12-29)

- **Nothing the board says by itself is sent to a desk on a limit**
  (`limitedDesks`): the wake, a room's notice, a lead-change notice, the
  lead's mail, a sessions notice and a rename's line all wait for the reset
  plus the grace, and are tried again at the next look, as for a desk that
  is asking. On costmo's Mac (2026-12-27) a meeting-lead notice went out 93 s
  into a limit and was refused. A person's own message still goes, and so
  does a file another agent sends (one send, another agent's act).
- **A turn that starts before the reset plus the grace keeps the reset**
  (`limitAhead`; the host's `working` and the hook's UserPromptSubmit). The
  error is ended as before. The reason is the order things arrive in: the
  refused turn's `working` and `idle` reach the board seconds before the
  transcript's limit record, so the desk read idle with no limit, and
  Autopilot nudged it into the limit ("auto-nudge: 1 unread message", 5 s
  after the notice). What empties the reset early is the agent going on:
  any turn of its own that is not its operator's words, dated after the
  limit's record (`live.limitAt`), and the hook's PreToolUse. After the
  reset plus the grace a turn's start empties it, as it always did.
- **The hook's StopFailure names no reset and no longer empties one**
  whatever stands (`setAwaiting`'s CASE): with the error ended by the turn's
  start, the old test (`awaiting_kind = 'error'`) let it through.
  service-developer-2 found it reading the cure, before any walk.
- **The reset an agent was restarted for is on its `desk_autopilot` row**
  (`limit_done_ms`, unix ms), not in the board's memory: a board restarted
  between the restart and the agent's next turn sent the restart again.
  Kept through Autopilot off and on. The table is not in backups (it is
  about desks running on this board now), so a restored board starts with
  none, which is the rule as it was.
- **A reset with no zone is no reset** (`limitUntil`): `Z` or an offset, or
  the limit stands as an error with no time. Our host always sends `Z`.
- **A room's notice goes at a look at the floor** (`sweep`, at most once in
  2 s), so a row that says one "waits" looks at the floor for longer than
  that, or it passes with the hold taken out.
