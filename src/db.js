import './node-floor.js';
import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { shirtForSeat } from './palette.js';
import { SERVER_CHANNEL } from './auth.js';
import { relayedBy } from './relay.js';
import { makeRenamer } from './rename.js';
import { unreadOf } from './unread.js';
import { feedOf } from './feed.js';

/**
 * Open (and migrate) the SQLite database.
 *
 * Everything is scoped by `channel` — a channel is one coordination space,
 * typically one free/pro plugin pair. A single container/DB serves any number
 * of channels, so adding a new plugin-pair never requires a schema or infra
 * change: the two new agents just use a new channel name.
 */
export function openDb(path) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS messages (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      channel     TEXT NOT NULL,
      from_agent  TEXT NOT NULL,
      to_agent    TEXT,                    -- NULL = broadcast to the whole channel
      body        TEXT NOT NULL,           -- JSON-encoded
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel, id);

    CREATE TABLE IF NOT EXISTS contracts (
      channel     TEXT NOT NULL,
      key         TEXT NOT NULL,
      value       TEXT NOT NULL,           -- JSON-encoded
      version     INTEGER NOT NULL DEFAULT 1,
      updated_by  TEXT,
      updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (channel, key)
    );

    CREATE TABLE IF NOT EXISTS contract_history (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      channel     TEXT NOT NULL,
      key         TEXT NOT NULL,
      value       TEXT NOT NULL,
      version     INTEGER NOT NULL,
      updated_by  TEXT,
      updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      channel     TEXT NOT NULL,
      title       TEXT NOT NULL,
      body        TEXT,
      status      TEXT NOT NULL DEFAULT 'open',  -- open | claimed | done
      created_by  TEXT,
      assignee    TEXT,
      claimed_by  TEXT,
      note        TEXT,
      created_at  TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_tasks_channel ON tasks(channel, status);

    CREATE TABLE IF NOT EXISTS agents (
      channel     TEXT NOT NULL,
      agent       TEXT NOT NULL,
      last_seen   TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (channel, agent)
    );

    -- Operator-set flags on a channel. A channel is otherwise a derived key (see
    -- listAllChannels), so archiving needs somewhere of its own to live.
    CREATE TABLE IF NOT EXISTS channel_flags (
      channel     TEXT PRIMARY KEY,
      archived_at TEXT,
      archived_by TEXT
    );

    -- Buildings (the service round, costmo 2026-11-24): a board holds many,
    -- and every floor belongs to one. A bucket of floors and no more: a floor
    -- (a channel) is still named once per board, and nothing an agent does
    -- reads which building it is in. The id is opaque and stable across
    -- renames (b_ + 10 base32), because the desktop app registers it with
    -- the service, which never needs a floor's name. Exactly one row is the
    -- default (ensureDefaultBuilding), and a floor with no building of its
    -- own (channel_flags.building_id NULL, or naming a building that is not
    -- here, as after a one-floor restore from another board) is in it, so
    -- every board from before this is unchanged: one building, every floor.
    CREATE TABLE IF NOT EXISTS buildings (
      id          TEXT PRIMARY KEY,
      name        TEXT NOT NULL,
      is_default  INTEGER NOT NULL DEFAULT 0,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_buildings_name ON buildings(name COLLATE NOCASE);

    -- Whose a guest's desk is, kept beyond its host row (board.relay v6,
    -- desktop-dev's revoke re-walk): a guest's desk can outlive its host's
    -- record (the window died, the host went), and a revoke must still find
    -- it to end it. Written when a guest's host files a desk or a guest's
    -- agent connects as a new name; read by deskOperator when no host runs
    -- the desk. The owner's desks have no row. Not in BACKUP_TABLES: it names
    -- operators of a service session, not the team's work.
    CREATE TABLE IF NOT EXISTS desk_operators (
      channel    TEXT NOT NULL,
      agent      TEXT NOT NULL,
      operator   TEXT NOT NULL,
      name       TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (channel, agent)
    );

    -- The same flag one level down (issue #20): a desk the operator has put
    -- away by hand. Shared and audited like archive, and for the same reason
    -- — a browser-local hide was the "minimize" removed in #21, and every
    -- floor reported as "still archived" turned out to be one of those. A
    -- hidden desk stays in every payload and every count; only the drawing
    -- changes. Cleared by the operator's own Restore and nothing else: not by
    -- the agent coming back, and not by wakeChannel's doors (Decided 5).
    CREATE TABLE IF NOT EXISTS desk_flags (
      channel     TEXT NOT NULL,
      agent       TEXT NOT NULL,
      hidden_at   TEXT,
      hidden_by   TEXT,
      PRIMARY KEY (channel, agent)
    );

    -- Auto-nudge (issue #71, costmo 2026-12-02: "keep your agents working").
    -- One row an agent, the board's own state like a hidden desk's: every
    -- window, operator and phone reads one value, and it survives a restart
    -- of the board or the host. on_at NULL is off, and the row is kept so
    -- the interval last chosen is the one it comes back on. Counters are
    -- here and not in memory because the app restarts its board at every
    -- launch, and a guard that forgot its count would never trip.
    --   sig / sig_count   the work it was last nudged for, and how many
    --                     times in a row (the stale guard)
    --   unattended        nudges since its operator last did anything on
    --                     its floor (the runaway guard)
    -- Not in backups: it is about desks running on this board now.
    CREATE TABLE IF NOT EXISTS desk_autopilot (
      channel      TEXT NOT NULL,
      agent        TEXT NOT NULL,
      on_at        TEXT,
      on_by        TEXT,
      period_s     INTEGER NOT NULL DEFAULT 300,
      paused_at    TEXT,
      paused_code  TEXT,
      paused_count INTEGER,
      last_ms      INTEGER,
      sent         INTEGER NOT NULL DEFAULT 0,
      sig          TEXT,
      sig_count    INTEGER NOT NULL DEFAULT 0,
      unattended   INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (channel, agent)
    );

    -- Operator actions taken from the dashboard. These exist so the board can
    -- explain itself: an unread count dropping from 139 to 0 with nothing in the
    -- log is indistinguishable from a bug. Unioned into the activity feed.
    CREATE TABLE IF NOT EXISTS admin_events (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      channel     TEXT NOT NULL,
      action      TEXT NOT NULL,           -- advance | retire | unretire | task.close | ...
      actor       TEXT NOT NULL DEFAULT 'operator',
      target      TEXT,                    -- agent or task the action applied to
      detail      TEXT,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_admin_events_channel ON admin_events(channel, id);

    -- ─── The floor ────────────────────────────────────────────────────────────
    -- Everything above is what agents say to *each other*. Everything below is
    -- what each agent's own Claude Code session is doing — the half a human
    -- could previously only see by looking at the window. It is written by the
    -- hook plugin on each workstation (see plugin/), never by an MCP tool.
    --
    -- This exists because the people operating this system were reading N chat
    -- windows and a dashboard at once to answer one question: who is stuck, and
    -- on what. The board could never answer it, by design — it cannot see inside
    -- an agent's turn. Claude Code can, and will tell us, so we ask it.

    -- A Claude Code session, mapped onto a (channel, agent) by the hook. The
    -- hook resolves that identity by reading the repo's own .mcp.json — the same
    -- file that already declares X-Channel/X-Agent — so a workstation needs no
    -- configuration beyond installing the plugin.
    CREATE TABLE IF NOT EXISTS agent_sessions (
      session_id       TEXT PRIMARY KEY,
      channel          TEXT NOT NULL,
      agent            TEXT NOT NULL,
      cwd              TEXT,
      transcript       TEXT,                -- path to the JSONL, for backfill
      model            TEXT,
      permission_mode  TEXT,
      git_branch       TEXT,
      -- The operator queue is derived from these three. awaiting_kind is the
      -- Notification hook's notification_type — permission_prompt, idle_prompt.
      -- Set when Claude Code says it needs a human; cleared by the next turn.
      awaiting_kind    TEXT,
      awaiting_message TEXT,
      awaiting_since   TEXT,
      ended_at         TEXT,
      started_at       TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_agent ON agent_sessions(channel, agent, updated_at);

    -- One row per turn boundary. Tool calls are their own rows rather than being
    -- folded into the assistant text, because the floor collapses them to a
    -- single line and expands on click — which it can only do if they were never
    -- flattened together in the first place.
    CREATE TABLE IF NOT EXISTS turns (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      channel     TEXT NOT NULL,
      agent       TEXT NOT NULL,
      session_id  TEXT NOT NULL,
      role        TEXT NOT NULL,            -- user | assistant | tool | error | context | thinking
      text        TEXT,
      tool_name   TEXT,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_turns_agent ON turns(channel, agent, id);

    -- Who each agent is on the floor. Assigned on first sight and editable by
    -- the operator, stored here rather than in a browser because a floor where
    -- two people disagree about which desk is which stops being a shared
    -- reference — the one job it has.
    -- What an agent is called and how it is drawn, for every channel at once.
    --
    -- Keyed by the agent id and nothing else, because that is what an operator
    -- means by "the name": X-Agent identifies the worker, so an agent called
    -- coordinator, renamed on one channel, is renamed on all of them. The derived default
    -- already behaved this way — it comes from the id, so it is the same
    -- everywhere — and a per-channel override made the two disagree the moment
    -- anybody used it.
    --
    -- A row exists only for an agent somebody has actually customised, and every
    -- column in it is nullable for the same reason: NULL means "the default",
    -- so changing a default reaches every agent that was happy with it rather
    -- than only the ones seen since. The name derives from the agent id; the
    -- gender is neutral, which is the avatar drawn with no hair at all.
    CREATE TABLE IF NOT EXISTS agent_profile (
      agent      TEXT PRIMARY KEY,
      persona    TEXT,
      gender     TEXT,
      shirt      TEXT,
      hair       TEXT,
      skin       TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Where an agent sits, which is per channel because a room is per channel.
    -- The table keeps its name for the sake of every database already carrying
    -- it; what it no longer keeps is the agent's name. Older copies still have a
    -- persona column here, and migratePersonas removes it after lifting the
    -- operator-chosen names into agent_names above.
    CREATE TABLE IF NOT EXISTS personas (
      channel     TEXT NOT NULL,
      agent       TEXT NOT NULL,
      seat        INTEGER,
      assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (channel, agent)
    );

    -- ─── Hosting ──────────────────────────────────────────────────────────────
    -- A host is a workstation service (host/) that runs each desk's Claude Code
    -- in a tmux pane and connects it to the floor, so a desk becomes a chat.
    -- Hosts only ever reach *out* to this server: they register, then hold a
    -- request open asking for work. Nothing here connects to a workstation.
    CREATE TABLE IF NOT EXISTS hosts (
      host_id       TEXT PRIMARY KEY,
      name          TEXT NOT NULL,
      registered_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_seen     TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Which desks a host runs, and the SDK session each one last had — kept
    -- across host restarts so the conversation resumes rather than restarts.
    CREATE TABLE IF NOT EXISTS hosted_desks (
      channel        TEXT NOT NULL,
      agent          TEXT NOT NULL,
      host_id        TEXT NOT NULL,
      cwd            TEXT NOT NULL,
      sdk_session_id TEXT,
      state          TEXT NOT NULL DEFAULT 'idle',   -- idle | working | awaiting | offline
      updated_at     TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (channel, agent)
    );

    -- Work waiting for a host: a message to deliver, a permission decision to
    -- apply, an interrupt. A table rather than memory so a message typed while
    -- the server restarts is still there when the host next asks.
    CREATE TABLE IF NOT EXISTS host_outbox (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      host_id     TEXT NOT NULL,
      channel     TEXT NOT NULL,
      agent       TEXT NOT NULL,
      kind        TEXT NOT NULL,              -- chat | permission | interrupt | handback | open
      payload     TEXT NOT NULL,              -- JSON
      created_at  TEXT NOT NULL DEFAULT (datetime('now')),
      taken_at    TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_host_outbox_pending ON host_outbox(host_id, taken_at, id);

    -- ─── Operator furniture ───────────────────────────────────────────────────
    -- The handful of messages an operator sends over and over, kept so they can
    -- be picked instead of retyped. Board-wide rather than per-channel: there
    -- are about ten of them and they are the operator's, not a channel's, so
    -- scoping them per channel would mean saving the same text four times.
    --
    -- The unique index is the duplicate-title rule. Enforced here rather than
    -- only in the form because the form is one of two ways in — the other is a
    -- restored backup — and a rule that lives in one caller is not a rule.
    -- NOCASE so "Deploy" and "deploy" collide, which is what a person means by
    -- "no duplicate titles".
    CREATE TABLE IF NOT EXISTS saved_prompts (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      title      TEXT NOT NULL,
      content    TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_saved_prompts_title ON saved_prompts(title COLLATE NOCASE);

    -- ─── Add-ons ──────────────────────────────────────────────────────────────
    -- One row an add-on the owner has added (contract board.addons): what its
    -- manifest says, the two files the page draws (the icon and the view; the
    -- connector's file stays on the computer that runs it), where it came
    -- from, and what the owner chose for it. In BACKUP_TABLES: which add-ons
    -- a board has, their floors and their plain settings are the operator's
    -- choices, as a saved prompt is.
    --
    -- No sensitive value is ever in this table, and that is what lets it be
    -- backed up. A key or a token is kept by the owner's computer alone
    -- (host/addon-secrets.js); here secret_keys lists which settings have
    -- one saved, by name, so the page can say "saved" without the board ever
    -- having been able to say what.
    CREATE TABLE IF NOT EXISTS addons (
      id          TEXT PRIMARY KEY,
      host_id     TEXT NOT NULL,
      manifest    TEXT NOT NULL,              -- JSON, as validateManifest normalised it
      icon        TEXT,                       -- icon.svg's text
      view        TEXT,                       -- the view's html, as the author wrote it
      source      TEXT,                       -- where it was added from: list:<id>, or file
      is_on       INTEGER NOT NULL DEFAULT 1,
      all_floors  INTEGER NOT NULL DEFAULT 0,
      floors      TEXT NOT NULL DEFAULT '[]', -- JSON, floor ids
      settings    TEXT NOT NULL DEFAULT '{}', -- JSON, plain values only
      secret_keys TEXT NOT NULL DEFAULT '[]', -- JSON, the sensitive settings that have a value saved on the host
      added_at    TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- When agents worked (0.20.3; contract board.addons, "the work record"):
    -- one row a stretch of a hosted desk's time in which it was working, or
    -- waiting on a person. Written only while an add-on that reads it is
    -- added (makeStore, "the work record"), so a board with none has the
    -- table and never a row. Times and names only: no word of a turn, a
    -- message, a task or a prompt is in any column. In BACKUP_TABLES: it
    -- cannot be made again from anything else the board keeps.
    --
    -- Times are UTC to the millisecond (a turn of under a second is common,
    -- and to the second it would be no time at all). ended_at is NULL while
    -- the span is open. cut = 1: the board closed it itself, at the last
    -- time it heard the desk's computer, since nobody said when it ended.
    -- The last four are the turn's, as its computer reported them when the
    -- turn ended, on the working span that report closed and no other.
    CREATE TABLE IF NOT EXISTS work_spans (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      channel    TEXT NOT NULL,
      agent      TEXT NOT NULL,
      host_id    TEXT,
      session_id TEXT,
      kind       TEXT NOT NULL,              -- working | waiting
      ask        TEXT,                       -- for waiting: permission | question | error, or what the board filed
      started_at TEXT NOT NULL,
      ended_at   TEXT,
      cut        INTEGER NOT NULL DEFAULT 0,
      tokens_in  INTEGER,
      tokens_out INTEGER,
      cost_usd   REAL,
      model      TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_work_spans_open ON work_spans(channel, agent) WHERE ended_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_work_spans_floor ON work_spans(channel, id);

    -- What an add-on's view keeps for itself (0.20.3; contract board.addons,
    -- "storage"): a few plain values under its own keys, each JSON. In
    -- BACKUP_TABLES, so it is for plain values only, as addons.settings is:
    -- nothing in code can tell a secret from any other text, so the public
    -- reference says not to put one here and a listed add-on is read for it.
    CREATE TABLE IF NOT EXISTS addon_store (
      addon_id   TEXT NOT NULL,
      key        TEXT NOT NULL,
      value      TEXT NOT NULL,              -- JSON
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (addon_id, key)
    );

    -- ─── Board settings ───────────────────────────────────────────────────────
    -- What an operator chooses for the whole board rather than for one browser
    -- (issue #40: "Settings are per board, not per browser", so the daily
    -- update check runs once per board, not once per open tab). Key/value
    -- with JSON values, because there are a handful and they are read whole.
    -- Not in BACKUP_TABLES: a backup is the team's work, and a restore that
    -- also turned update checking back on would be a setting changed by a
    -- file nobody looked inside. The rows live in the /data volume beside
    -- everything else, so a rebuild keeps them.
    CREATE TABLE IF NOT EXISTS settings (
      key        TEXT PRIMARY KEY,
      value      TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- ─── Meeting rooms (issue #44) ────────────────────────────────────────────
    -- A meeting room is a window on the operator's screen holding several
    -- desks of one floor, and the window is what holds them: which desks are
    -- in one right now is said by the window itself, the way a popout says
    -- it (src/ui/floor.js, "meeting rooms: the window"). This row is only
    -- what Resume needs once the window is gone: the floor, and each
    -- participant as the room ended — its agent, the conversation it was
    -- on, the folder and host it was bound to (how a move is recognised),
    -- and the turn it joined after (where its part of the transcript
    -- starts). The participants column is that list as JSON, read and written whole,
    -- because it is two or three entries and never queried into.
    --
    -- Bounded, newest first, and pruned on every new room (MEETINGS_KEEP in
    -- src/floor.js): most rooms are used once, and nobody is asked to tidy
    -- them. Not in BACKUP_TABLES: a list of windows that were open is not
    -- the team's work, and a restored one would name sessions on disks that
    -- may not be this machine's.
    CREATE TABLE IF NOT EXISTS meeting_rooms (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      channel      TEXT NOT NULL,
      participants TEXT NOT NULL,
      started_at   TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
      ended_at     TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_meeting_rooms_updated ON meeting_rooms(updated_at);

    -- Which meeting room each desk was last told it is in (costmo,
    -- 2026-11-19): a desk is sent one message as it enters a room and one
    -- as it is back on the floor (roomNoticePlan in src/floor.js). A row is
    -- "told it is in room N"; no row is "on the floor". A table, not memory,
    -- because the desktop app restarts its board on every launch, and a desk
    -- told it is in a room before a restart is still owed the way back.
    -- Not in BACKUP_TABLES, for meeting_rooms' reason.
    CREATE TABLE IF NOT EXISTS room_told (
      channel    TEXT NOT NULL,
      agent      TEXT NOT NULL,
      meeting_id INTEGER NOT NULL,
      told_at    TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (channel, agent)
    );

    -- What each running session of an agent was last told about the other
    -- sessions in its folder (0.17.6, costmo's item 2; sessionNoticePlan in
    -- src/floor.js): \`others\` is the sorted list of their desk keys it was
    -- told of, '' for "you are the only one". A table for room_told's reason:
    -- the app restarts its board at every launch. Not in BACKUP_TABLES.
    CREATE TABLE IF NOT EXISTS session_told (
      channel    TEXT NOT NULL,
      agent      TEXT NOT NULL,
      others     TEXT NOT NULL,
      session_id TEXT,
      told_at    TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (channel, agent)
    );

    -- ─── One agent, several sessions (costmo, 2026-11-16) ─────────────────────
    -- A second session of an agent on a floor it already has a desk on. The
    -- board files turns, unread mail, tasks and a meeting room's members by
    -- (channel, agent), so a second session on the same floor needs a name
    -- of its own there: the agent's with a number after it (qa-2, qa-3;
    -- costmo's pick). This row is what says qa-2 is qa: the nameplate shows
    -- qa's name and face with the number, a message to plain "qa" from
    -- somebody in a meeting room with qa-2 goes to qa-2, and a rename of
    -- either renames both. The link is this row and never the spelling: an
    -- agent whose own name ends in a number is nobody's second session.
    --
    -- On another floor the agent keeps its own name and needs no row here;
    -- that it shares a folder is the host's to know (hosted_desks.scope =
    -- 'seat', host/seats.js).
    --
    -- for_meeting: made for a meeting room, and closed when it comes out of
    -- one (costmo: "Close it"). One made by Take a desk's "New desk here"
    -- stays until Leave room.
    --
    -- Not in BACKUP_TABLES, for meeting_rooms' reason: it names windows on a
    -- machine, and a restored row would name one that is not there.
    CREATE TABLE IF NOT EXISTS desk_twins (
      channel     TEXT NOT NULL,
      agent       TEXT NOT NULL,
      base        TEXT NOT NULL,
      n           INTEGER NOT NULL,
      for_meeting INTEGER NOT NULL DEFAULT 0,
      created_at  TEXT NOT NULL DEFAULT (datetime('now')),
      start_cursor INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (channel, agent)
    );
  `);

  // An earlier cut of the floor queued "nudges" for a desk's own hook to hand
  // to the agent at its next turn boundary. It worked, and it was the wrong
  // shape: a message that lands "eventually" is not a chat. Hosting replaced it.
  dropTables(db, ['nudges'], 'the floor now hosts sessions instead of queueing nudges');

  // v0.9 carried dashboard logins: a `users` table of scrypt hashes and a
  // `ui_sessions` table of live cookies. Both are gone — the dashboard is open
  // to whoever can reach the port, which on a single-user machine behind a
  // firewall is the whole of the intended model. Dropped rather than left
  // orphaned, because a table of password hashes for a feature that no longer
  // exists is a liability with no reader: any backup, snapshot, or `.dump` of
  // this file would go on carrying credentials nothing can check.
  dropTables(db, ['ui_sessions', 'users'], 'dashboard sign-in was removed');

  // Presence detail added after v0.1 — the dashboard reads these to show an
  // approximate last-known state per agent. Added by migration so an existing
  // volume keeps its data.
  addColumn(db, 'agents', 'status', 'TEXT');                        // self-reported state: working|waiting|blocked|idle
  addColumn(db, 'agents', 'status_at', 'TEXT');
  addColumn(db, 'agents', 'last_action', 'TEXT');                   // last tool called
  addColumn(db, 'agents', 'last_action_at', 'TEXT');
  addColumn(db, 'agents', 'poll_cursor', 'INTEGER NOT NULL DEFAULT 0'); // highest message id read

  // A status carries its own expiry so a crashed agent can't leave "waiting" on
  // the board forever — past it the dashboard falls back to inference. Rows
  // written before this column existed have NULL and are aged off the old
  // server-wide default instead (see STATUS_TTL_MINUTES in web.js).
  addColumn(db, 'agents', 'status_detail', 'TEXT');                 // the human-readable line
  addColumn(db, 'agents', 'status_expires_at', 'TEXT');

  // Who said a turn, when it was not the desk's own thread: the description of
  // the subagent (Agent tool) whose transcript it was read from, NULL for the
  // conversation itself. A column rather than a prefix baked into the text, so
  // the chat panel can label it and the bubble can still quote it plainly.
  addColumn(db, 'turns', 'via', 'TEXT');
  // Why an error was said, as a code (contract board.mobile.errors, "an
  // errored agent", task 414): the host's own code for its error, or
  // api_error / signed_out for one Claude Code wrote. A phone words each
  // code it knows in its own nouns; the sentence stays for every other
  // reader and for a code it has never heard of. Null on every turn that
  // is not an error, and on an error from a board or host before this.
  addColumn(db, 'turns', 'code', 'TEXT');
  addColumn(db, 'agent_sessions', 'awaiting_code', 'TEXT');
  // When the usage limit a desk stands on resets, as an ISO time in UTC
  // (0.20.0; the host reads it off Claude Code's record, usageLimitOf). Set
  // with the error, and emptied by everything that ends the error because
  // the desk went on (a turn starting, a prompt, a dismissal, a new
  // session). NOT by endSession: quitting the app ends every Claude Code,
  // and a limit waited out with the app closed, or across an update, is
  // exactly the one Autopilot is there to restart (desktop-dev's walk of
  // tree 1: quit at 10:51, reset at 10:52, started at 10:53, and the desk
  // was never restarted). Not a SQLite time: it is Anthropic's clock, kept
  // as it was sent.
  addColumn(db, 'agent_sessions', 'awaiting_until', 'TEXT');
  // The usage-limit reset an agent on Autopilot was already restarted for
  // (unix ms; OR-6). Empty on a board updated: the rule as it was.
  addColumn(db, 'desk_autopilot', 'limit_done_ms', 'INTEGER');
  // A Claude Code that ended by itself stopped being an error on 2026-12-01
  // (the `error` case in src/floor.js). What was filed before: the state is
  // dropped, an end somebody asked for (SIGTERM, 143) is taken out of the
  // conversation, and any other becomes the quiet line it would be today.
  db.exec(`UPDATE agent_sessions SET awaiting_kind = NULL, awaiting_message = NULL, awaiting_since = NULL, awaiting_code = NULL
            WHERE awaiting_kind = 'error' AND awaiting_message LIKE 'the desk''s Claude Code ended (%'`);
  db.exec(`DELETE FROM turns WHERE role = 'error'
              AND (text LIKE 'the desk''s Claude Code ended (SIGTERM)%' OR text LIKE 'the desk''s Claude Code ended (code 143)%')`);
  db.exec(`UPDATE turns SET role = 'context', tool_name = 'host', code = 'agent_exited'
            WHERE role = 'error' AND text LIKE 'the desk''s Claude Code ended (%'`);
  // An error a later turn of its desk should have ended, filed before
  // clearDeskError ended it on every row of the desk (0.19.7, item 1): it
  // stood on an older row and came back at each restart. Its words were
  // said once, as an error turn, when it was filed.
  db.exec(`UPDATE agent_sessions SET awaiting_kind = NULL, awaiting_message = NULL, awaiting_since = NULL, awaiting_code = NULL
            WHERE awaiting_kind = 'error' AND awaiting_since IS NOT NULL
              AND EXISTS (SELECT 1 FROM turns t
                           WHERE t.channel = agent_sessions.channel AND t.agent = agent_sessions.agent
                             AND t.role IN ('user', 'assistant') AND t.created_at > agent_sessions.awaiting_since)`);
  // A take the host refused left its desk on the floor until 0.17.11: the
  // seat is made when the take is asked for, and nothing took it away. It
  // was counted in "x/y here", never drawn, and its chat said no host runs
  // the repo (costmo, 2026-12-07: sd-card-modeler, and three more tries
  // within two minutes on his board). A refusal takes the seat away now
  // (applyHostEvent). What was left before is healed, not just cleared
  // (mobile-dev and site-designer, 9027/9028: clearing loses the agent he
  // asked for, and "take it again" hands him the repair): the board asks
  // the host for the same take again, from the work it sent the first time
  // (`neverSeated`, sent by the floor router at its start). Only a seat
  // with nothing to ask again from (its work pruned after a day, or its
  // host gone from the board) is cleared here.
  //
  // Such a desk is one the operator took (a desk.take row) that was never
  // bound or moved here, has no host's row, never connected (no agents
  // row), never spoke (no turns), and is not a second session.
  // Kept on the handle for makeStore, which opens no database of its own.
  const neverSeated = db.neverSeated = [];
  // Read below, and added further down for every other reader: here first,
  // since a database from before them reaches this heal first.
  addColumn(db, 'host_outbox', 'boot', 'TEXT');
  addColumn(db, 'host_outbox', 'done_at', 'TEXT');
  {
    const never = db.prepare(`SELECT p.channel, p.agent FROM personas p
      WHERE EXISTS (SELECT 1 FROM admin_events e WHERE e.channel = p.channel AND e.target = p.agent AND e.action = 'desk.take')
        AND NOT EXISTS (SELECT 1 FROM admin_events e WHERE e.channel = p.channel AND e.target = p.agent AND e.action IN ('desk.bound', 'desk.moved'))
        AND NOT EXISTS (SELECT 1 FROM hosted_desks h WHERE h.channel = p.channel AND h.agent = p.agent)
        AND NOT EXISTS (SELECT 1 FROM agents a WHERE a.channel = p.channel AND a.agent = p.agent)
        AND NOT EXISTS (SELECT 1 FROM turns t WHERE t.channel = p.channel AND t.agent = p.agent)
        AND NOT EXISTS (SELECT 1 FROM desk_twins w WHERE w.channel = p.channel AND w.agent = p.agent)`).all();
    const lastBind = db.prepare(`SELECT o.id, o.host_id, o.payload, o.taken_at, o.done_at FROM host_outbox o
      WHERE o.channel = ? AND o.agent = ? AND o.kind = 'bind' AND EXISTS (SELECT 1 FROM hosts h WHERE h.host_id = o.host_id)
      ORDER BY o.id DESC LIMIT 1`);
    // A folder some desk is seated on now, on the same host (QA's #82
    // re-measure): a refused take of /p/f, then main/fay seated on /p/f, and
    // the old take re-sent would rebind main/fay's folder to the old name.
    const seatedAt = db.prepare(`SELECT channel, agent FROM hosted_desks
      WHERE host_id = ? AND (cwd = ? OR rtrim(cwd, '/\\') = rtrim(?, '/\\')) LIMIT 1`);
    const clear = (channel, agent, why) => {
      for (const t of ['personas', 'desk_flags', 'desk_autopilot']) db.prepare(`DELETE FROM ${t} WHERE channel = ? AND agent = ?`).run(channel, agent);
      db.prepare(`INSERT INTO admin_events (channel, action, actor, target, detail) VALUES (?, 'desk.take.refused', 'the board', ?, ?)`)
        .run(channel, agent, `its desk was taken off the floor: a take from before 0.17.11 that never seated, ${why}`);
    };
    // One folder, one desk asked for again: the newest take of it. A person
    // whose take was refused tries again, under another name or on another
    // floor (costmo's board held four takes of his SD folder in 48 minutes,
    // three names, two floors), and the last try is what he wanted; asking
    // for every one would put four agents in one folder.
    const newest = new Map();
    for (const { channel, agent } of never) {
      const w = lastBind.get(channel, agent);
      // A bind the host has taken and not yet said done is in flight, not
      // refused: the board restarted while the host was binding it (QA's #82
      // review, Low: re-sent, it was a second bind, and the feed called it "a
      // take from before 0.17.11"). It is left as it is, neither asked again
      // nor cleared: the host's `bound` or its refusal settles it, and a host
      // that went away has it handed back or said lost at its next
      // registration (takeHostWork's guarantee). A refused take has always
      // been said done, since the host says each item finished.
      if (w?.taken_at && !w.done_at) continue;
      let payload = null;
      try { payload = w ? JSON.parse(w.payload) : null; } catch { payload = null; }
      if (!payload?.path) { clear(channel, agent, 'with nothing left to ask again from'); continue; }
      // A refused move or release is never sent again (QA's #82 review,
      // 0.17.11): its work carries `from` (the desk it moves) or `release`
      // (the instance it leaves), and re-sent at an upgrade it would stop a
      // working desk's Claude Code, or release a folder, with nobody asking.
      // The agent is still where it was; only the seat made for the move goes.
      if (payload.from || payload.release) { clear(channel, agent, payload.from ? `a move from ${payload.from.channel ?? 'another floor'} the host refused, which is not asked again` : 'a release from another instance the host refused, which is not asked again'); continue; }
      const owner = seatedAt.get(w.host_id, payload.path, payload.path);
      if (owner) { clear(channel, agent, `its folder is ${owner.channel}/${owner.agent}'s now`); continue; }
      const t = { id: w.id, channel, agent, host_id: w.host_id, payload, pending: !w.taken_at };
      const key = `${w.host_id}\n${payload.path}`;
      const had = newest.get(key);
      if (had && had.id > t.id) { clear(channel, agent, `taken again later as ${had.agent} on ${had.channel}`); continue; }
      if (had) clear(had.channel, had.agent, `taken again later as ${agent} on ${channel}`);
      newest.set(key, t);
    }
    neverSeated.push(...newest.values());
  }

  // Who a broadcast reaches, when not the whole channel: `,bo,cy,dee,`, the
  // participants of the meeting room its sender was in (issue #44, costmo:
  // "Conversations within a room need to be contained"). NULL is the whole
  // channel, as every broadcast was before. Delimited rather than JSON so the
  // three readers below test it with one instr().
  addColumn(db, 'messages', 'audience', 'TEXT');
  // When a meeting room's window last said it is open (issue #44). A room
  // contains its participants' broadcasts only while this is recent
  // (MEETING_LIVE_SECONDS): a window that crashed or was killed never sends
  // its end, and must not keep a floor's agents talking past each other.
  addColumn(db, 'meeting_rooms', 'live_at', 'TEXT');
  // A meeting kept while no window shows it (0.14.4, costmo 2026-11-20:
  // "a meeting room shouldn't disappear from a floor unless/until the
  // meeting is ended"). Set when the desktop app, quitting, tells the room's
  // window so (`window.orchMeeting.hold()` → /api/floor/meeting/hold), which
  // then closes without ending the record. A held room is live whatever
  // live_at says, so it goes on containing its desks' broadcasts and holding
  // its second sessions, and the floor draws its box. Cleared when a window
  // opens or touches the room again, and by End. Closing the room's own
  // window still ends it (his ruling the same day), and a crash with no word
  // still lapses after MEETING_LIVE_SECONDS, as before.
  addColumn(db, 'meeting_rooms', 'held_at', 'TEXT');
  // A meeting on a shared floor (0.16.3, costmo 2026-11-29): the owner and
  // a guest each open a room window on the one record, and either adds and
  // removes desks. `rev` counts changes to who is in it, so each window
  // follows the record and never takes another window's change for its own
  // (its saves are deltas, against what it last saw). `ended_final` is an
  // End meeting rather than a window going away: a window still open on a
  // room that ends reads it as "this meeting has ended", where a window that
  // finds its room ended by a reload's end opens it again, as before.
  addColumn(db, 'meeting_rooms', 'rev', 'INTEGER NOT NULL DEFAULT 0');
  // The conversation a desk was on when it was told it is in a room
  // (0.16.3). A /clear in a room starts a new conversation that has never
  // heard the note (desktop-dev's walk on 0.16.2: no meeting-room line on
  // either new conversation), so a desk whose conversation changed under the
  // room is told again (roomNoticePlan).
  addColumn(db, 'room_told', 'session_id', 'TEXT');
  // Who the desk was last told leads its room (0.17.14): the leader's id, ''
  // for "nobody", null for never said (a row from before, or a room it was
  // moved into quietly), which reads as nobody. A move to another room
  // clears it (setRoomTold), so the new room's lead is said there.
  addColumn(db, 'room_told', 'lead', 'TEXT');
  // The former leads this desk was told still hold its questions ("still
  // theirs… do not ask it again"), comma-separated (0.17.14, QA's M1b). When
  // one of them leaves the room, the desk is told to ask again, whether or
  // not the room's lead changes then (leadNoticePlan). Cleared with `lead`
  // on a move to another room.
  addColumn(db, 'room_told', 'waits', 'TEXT');
  addColumn(db, 'meeting_rooms', 'ended_final', 'INTEGER NOT NULL DEFAULT 0');
  // Whose app held the meeting (0.16.3, QA's Low 1 on PR #70): null for the
  // owner, else the guest's operator id. Only the side that held a meeting
  // has its room reopened by itself; the other side's floor boxes it, and a
  // click there opens it (costmo's ruling: "never unasked"). Read only while
  // held_at is set.
  addColumn(db, 'meeting_rooms', 'held_op', 'TEXT');
  // The room window that held it (desktop-dev's two-app walk, 2026-11-29):
  // the window lives on for a moment after its hold while the app quits,
  // and its own touch 2 s after opening landed in that moment, cleared the
  // hold and put its window row back, so the relaunched app found a live
  // meeting with a stale window and opened nothing. A later touch or save
  // from this window changes nothing; a new window (a relaunch) has a new id.
  addColumn(db, 'meeting_rooms', 'held_wid', 'TEXT');
  // A meeting made on a phone (board.mobile.meetings; costmo, 2026-11-30,
  // by dialog: "(b)"). A phone has no room window to keep a meeting alive
  // or to end it by closing, and he ruled that such a meeting never opens a
  // room window on the computer by itself. So it stands on its own: open
  // until End meeting, whatever windows open, close or crash on it
  // (`standing = 1` is live in every read of "live" below), and never in
  // `heldMeetings`, which is the list the desktop app's floor reopens by
  // itself. `held_at` still says whether a window shows it: set when none
  // does. Set once, at creation (`hold: true`), and kept across a Resume.
  addColumn(db, 'meeting_rooms', 'standing', 'INTEGER NOT NULL DEFAULT 0');
  // Who leads the meeting (0.17.14, costmo: "Appointing a meeting leader"):
  // the agent id it is in the room as, or null. The leader gathers the
  // others' questions for the operator and keeps the work moving; the
  // board tells everyone in the room who it is and sends a member's
  // AskUserQuestion to it instead of the operator (leadReroute in
  // src/floor.js). Kept across End and Resume; cleared when the leader
  // leaves the record (setMeetingParticipants, endMeeting). It counts
  // only while the leader is present (`meetingLead`).
  addColumn(db, 'meeting_rooms', 'lead', 'TEXT');
  // A second session the board itself made for a meeting, for a phone
  // (task 385), told apart from one a room window asked for: the window
  // watches its own and takes it out of its room in its own words, and a
  // phone watches nothing, so the board settles these (settleSeconds in
  // src/floor.js). On the row, not in memory: the app starts a fresh board
  // at every launch, and a standing meeting has no window to tidy it.
  addColumn(db, 'desk_twins', 'by_board', 'INTEGER NOT NULL DEFAULT 0');
  // The room windows open on each meeting, one row a window (its page's own
  // id) with when it last said so. Closing one window ends the meeting only
  // when no other has said it is open within MEETING_LIVE_SECONDS (costmo's
  // ruling, 2026-11-29: "that side leaves"). Not in BACKUP_TABLES, for
  // meeting_rooms' reason.
  db.exec(`CREATE TABLE IF NOT EXISTS meeting_windows (
    meeting_id INTEGER NOT NULL,
    wid        TEXT NOT NULL,
    op         TEXT,
    seen_at    TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (meeting_id, wid)
  )`);
  // What was sent to a meeting room and to whom (board.mobile, "meetings";
  // task 376). A room's message is one chat to each chosen desk, and each
  // desk's conversation records only its own copy, so who it went to was
  // known to the window that sent it and nobody else. Kept here, a phone,
  // the desktop's window and the other side of a shared floor read one
  // "you → Bo, Cy". `results` is each desk's answer from the chat checks.
  // Pruned with its meeting. Not in BACKUP_TABLES, for meeting_rooms' reason.
  db.exec(`CREATE TABLE IF NOT EXISTS meeting_sends (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    meeting_id INTEGER NOT NULL,
    text       TEXT NOT NULL,
    recipients TEXT NOT NULL,
    results    TEXT NOT NULL,
    from_name  TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_meeting_sends_meeting ON meeting_sends(meeting_id, id)`);
  // What the board has to say in a meeting that is nobody's words (task
  // 385): a second session made for it that never started, taken back out,
  // with why. A room window says such a thing itself, from what it watched;
  // a phone was not watching, so the board keeps it for the meeting's
  // conversation (`notes` on /api/floor/meeting/turns). Pruned with its
  // meeting. Not in BACKUP_TABLES, for meeting_rooms' reason.
  db.exec(`CREATE TABLE IF NOT EXISTS meeting_notes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    meeting_id INTEGER NOT NULL,
    agent      TEXT NOT NULL,
    base       TEXT,
    code       TEXT NOT NULL,
    text       TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_meeting_notes_meeting ON meeting_notes(meeting_id, id)`);
  // The agent a note is about besides its own: for lead_rerouted, the lead
  // the question went to (0.17.14; a phone words the note itself).
  // After the table is made: above it, a new board's first start found no
  // table and never came up.
  addColumn(db, 'meeting_notes', 'to_agent', 'TEXT');
  // The questions the board passed to a meeting's lead (leadReroute in
  // src/floor.js), by the request id Claude Code gave each (0.17.15, QA's L2
  // on 0.17.14). A heartbeat says a standing ask again until its host has
  // answered it, and it is passed on once. In memory, a board restarted
  // before the deny reached the member's Claude Code passed it on a second
  // time: two messages to the lead, two lines in its conversation, two
  // notes in the room. On disk, as room_told is, because the desktop app
  // restarts its board at every launch. Bounded to the newest 500, as the
  // Map it replaces was (pruned at each insert). Not in BACKUP_TABLES: a
  // request id names a prompt on one machine's running Claude Code.
  db.exec(`CREATE TABLE IF NOT EXISTS lead_rerouted (
    request_id TEXT PRIMARY KEY,
    at         TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  // A room message held for a second session that is still starting (task
  // 387): the board made that session for a phone's meeting, and a message
  // to the room in the seconds before its computer has it would be refused
  // (`not_hosted`) and lost, while the phone says "on its way". Held here,
  // as its own host holds a message for a desk that is asking, and sent
  // when the session is seated (deliverHeld in src/floor.js); one that
  // never starts takes its held messages with it, said on the send. `sender`
  // is who sent it (the relay's identity), for the attribution line. On
  // disk, not in memory: the app starts a fresh board at every launch.
  db.exec(`CREATE TABLE IF NOT EXISTS meeting_held (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    send_id    INTEGER NOT NULL,
    meeting_id INTEGER NOT NULL,
    channel    TEXT NOT NULL,
    agent      TEXT NOT NULL,
    text       TEXT NOT NULL,
    sender     TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  // Where a second session's mail starts (QA, PR #57 finding 2). Its
  // `agents` row is made when its window connects, and was made at cursor 0:
  // every broadcast the floor ever carried read as unread for it (7 of 7
  // measured; 222 on the live floor that day), and the room's Nudge counted
  // them. A second session is not a new agent. What was sent before it was
  // made is in its first desk's mail, read or waiting, so it starts at the
  // floor's newest message; a name taken again starts where it stopped, so
  // nothing addressed to it while it was away is lost. Written when the
  // link is (insertTwin), used for the row touchAgent makes and as the
  // floor under its polls (src/tools.js). Added by migration: the table
  // shipped to the live instance without it.
  addColumn(db, 'desk_twins', 'start_cursor', 'INTEGER NOT NULL DEFAULT 0');

  // Where a guest's desk starts reading: the floor's newest message when the
  // name was first that operator's. A name is the board's whole idea of who
  // an agent is, and a guest's desk can take a name an earlier guest's desk
  // left (a revoke frees it). Read from 0, the new desk was handed the old
  // one's mail and a meeting room's contained broadcasts, which name their
  // audience by agent (desktop-dev's M3 walk, 2026-11-25: a new partner's
  // partner-agent read a room message from an earlier walk's). The owner's
  // desks have no row and read as they always have.
  addColumn(db, 'desk_operators', 'start_cursor', 'INTEGER NOT NULL DEFAULT 0');

  // Retired = the operator has taken this agent off the board. Deliberately a
  // flag and not a DELETE: the row is recreated by `touchAgent` the moment the
  // agent connects again, so a delete would be undone by the next reconnect and
  // look like the button didn't work. Any real activity clears it (see
  // touchAgent) — hiding an agent that is actually working is the one failure
  // worse than a cluttered board.
  addColumn(db, 'agents', 'retired_at', 'TEXT');

  // Where a session was first heard about: 'hook' for one a window reported
  // itself, 'host' for one the host saw in `claude agents --json`. The same
  // session is usually both, and which arrived first is of no consequence —
  // it is kept because it says whether a desk has the plugin installed at all.
  // `pid` and `parent_session` are informational; nothing depends on them now
  // that a window is found by asking rather than by watching a process.
  addColumn(db, 'agent_sessions', 'runner', 'TEXT');
  addColumn(db, 'agent_sessions', 'pid', 'INTEGER');
  addColumn(db, 'agent_sessions', 'parent_session', 'TEXT');
  // What the floor's chat controls show (issues #10 and #15, 0.10.9). `effort`
  // is the session's level as the hooks report it (`effort.level` on every
  // tool-context event); `model_requested` / `effort_requested` are what the
  // floor asked for and the window has not yet confirmed — set by the chat
  // route, cleared by the hook or the host receipt that confirms it, so the
  // page can show asked-for and confirmed apart. `compacting_since` /
  // `compacting_trigger` are the window's PreCompact, cleared by PostCompact
  // (and by the boundary the transcript writes, in case the hook never came).
  addColumn(db, 'agent_sessions', 'effort', 'TEXT');
  addColumn(db, 'agent_sessions', 'model_requested', 'TEXT');
  addColumn(db, 'agent_sessions', 'effort_requested', 'TEXT');
  addColumn(db, 'agent_sessions', 'compacting_since', 'TEXT');
  addColumn(db, 'agent_sessions', 'compacting_trigger', 'TEXT');
  // A desk used to have a *driver* — 'floor' or 'terminal' — because a window
  // somebody had open was believed to own its session outright, so the host had
  // to stand aside and the floor became a copy-and-paste box. That was never
  // true: a live Claude Code window can be typed into (see host/window.js), and
  // with it there is nothing to arbitrate. One conversation per repo, two doors
  // onto it, no ownership. These three columns described the arbitration.
  dropColumns(db, 'hosted_desks', ['driver', 'terminal_session_id', 'resume_fork'],
    'a desk has no driver any more — both doors reach the same window');

  // How a person sits down at a desk.
  //
  // The floor can type into a desk's window; so can whoever is attached to it.
  // But nothing on the floor ever said *where* that window is, so the second
  // door existed and was invisible — you could watch a conversation you had no
  // way to join. These carry the address: which tmux session the host runs, and
  // which window in it belongs to this desk.
  addColumn(db, 'hosts', 'tmux_session', 'TEXT');
  // Whether the host can put a second desk in a folder (host/seats.js), as
  // it said at its last registration. A column and not the server's memory
  // (QA, PR #57 finding 5): the board calls a host live from `last_seen`
  // here for 90 s, a host registers once a minute, and for the time between
  // a board restart and the next registration memory had nothing, so the
  // board told the operator that a live, current host "runs a build from
  // before…" — after every deploy. What a host last said is as durable as
  // when it was last seen.
  addColumn(db, 'hosts', 'seats', 'INTEGER NOT NULL DEFAULT 0');
  // Whether the host fetches a message's attachments (issue #31,
  // host/uploads.js). Kept on the row for the reason `seats` is: a host from
  // before them types the words and drops the files without a word, so the
  // board refuses files to it, and a restarted board must still know which
  // hosts can take them.
  addColumn(db, 'hosts', 'uploads', 'INTEGER NOT NULL DEFAULT 0');
  // Whether the host takes `reconnect` work: typing `/mcp reconnect` into a
  // floor window whose tools dropped (reconnectDue in src/floor.js). On the
  // row for `seats`' reason. A host from before it would drop the work.
  addColumn(db, 'hosts', 'reconnects', 'INTEGER NOT NULL DEFAULT 0');
  // Claude Code signed out on the host's machine (costmo, 2026-11-19: the
  // host signs in on the click). `signins`: the host takes `signin` work and
  // runs `claude auth login` for it; a host from before it would drop the
  // work, so the board offers Sign in only on one that says so. `signed_out`:
  // its own reading at its last registration (host/auth.js), on the row for
  // `seats`' reason, so a restarted board still draws the desks that way.
  addColumn(db, 'hosts', 'signins', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'hosts', 'signed_out', 'INTEGER NOT NULL DEFAULT 0');
  // `refused`: the words a host was refused in at its last registration,
  // for its protocol (protocolRefusal), and null once one is accepted. On
  // the row, for `seats`' reason: every check of "can this desk be typed
  // into" reads the desk's row joined to its host's, and a refused host's
  // desks used to read live for up to HOST_STALE_SECONDS and take messages
  // nobody would deliver, then say only "offline" (F4, 0.14.5 review).
  addColumn(db, 'hosts', 'refused', 'TEXT');
  // A host's work, past being handed out (milestone audit 2026-11-17,
  // finding 4). `boot`: which run of the host took it, so the next run can
  // tell work it never finished from work it is doing. `done_at`: the host
  // said it was carried out, or the board closed it as lost. See
  // takeHostWork for the guarantee these two make possible.
  addColumn(db, 'host_outbox', 'boot', 'TEXT');
  addColumn(db, 'host_outbox', 'done_at', 'TEXT');
  addColumn(db, 'hosted_desks', 'window_id', 'TEXT');
  // And when a repo's Claude Code is running somewhere the floor cannot reach —
  // an editor's own panel, with no stdin to type into — this is the pid of it,
  // so the floor can say so and say what to do instead of failing on send.
  addColumn(db, 'hosted_desks', 'outside_pid', 'INTEGER');
  // A tmux window in this desk's repo, whether or not a session has registered
  // in it yet — deliberately not `window_id`, which means "a window the floor
  // can type into". They differ throughout Claude Code's startup.
  addColumn(db, 'hosted_desks', 'window_open', 'TEXT');
  // How many live processes claim this desk's conversation. Normally 1.
  addColumn(db, 'hosted_desks', 'holders', 'INTEGER');
  // Terminals attached to the host's tmux session. A property of the session
  // rather than of this desk, carried per desk because that is the row the
  // floor already reads. It is the receipt an attach spins against.
  addColumn(db, 'hosted_desks', 'clients', 'INTEGER');
  // Where the desk's binding was read from: 'local' (Claude Code's own
  // ~/.claude.json, what the floor writes) or 'project' (the repo's
  // .mcp.json). Says which file a person should look in, and which one a
  // leave takes the entry out of.
  addColumn(db, 'hosted_desks', 'scope', 'TEXT');

  // Which building a floor is in. On channel_flags because that is already
  // the row an operator's statement about a floor lives on: it is backed up,
  // restored one floor at a time, and swept by purgeChannel with the floor.
  addColumn(db, 'channel_flags', 'building_id', 'TEXT');
  // A floor's display title and whether the operator made it as a floor
  // (Team templates, costmo 2026-12-07). `title` is what a person typed
  // ("My New Project"); the channel id is made from it (my-new-project),
  // and the page shows the title wherever it names the floor ("Typed name",
  // his ruling by dialog). Null shows the id, as every floor from before.
  // `made_at`: the floor was made on purpose, by New team, so it is a floor
  // with nobody on it yet. Before this a floor existed only as the trace of
  // something on it (listAllChannels), and Empty team needs one that is a
  // name and nothing else. On channel_flags for building_id's reason: backed
  // up, restored with the floor, and swept by purgeChannel with it.
  addColumn(db, 'channel_flags', 'title', 'TEXT');
  addColumn(db, 'channel_flags', 'made_at', 'TEXT');
  // Whether the host takes `team` work: make a team's folders, write each
  // new folder's CLAUDE.md and bind every agent (Team templates). On the row
  // for `seats`' reason; a host from before it would drop the work.
  addColumn(db, 'hosts', 'teams', 'INTEGER NOT NULL DEFAULT 0');
  // Whether the host takes `rename` work (0.18.4, src/rename.js): rewrite a
  // folder's binding to a floor's or an agent's new id. On the row for
  // `seats`' reason; a host from before it would drop the work, and its
  // folders would keep the old id for good.
  addColumn(db, 'hosts', 'renames', 'INTEGER NOT NULL DEFAULT 0');
  // Whether the host sends a board's notes in front of a message as blocks of
  // their own (`before` on chat work, OR-222). On the row, as `renames` is,
  // so a board that restarted still knows before the host registers again: a
  // host from before it would drop the field, and the note with it.
  addColumn(db, 'hosts', 'notes_before', 'INTEGER NOT NULL DEFAULT 0');
  // Whose a host is (board.relay v4, M2): NULL for a host registered at the
  // board's own machine, which is the owner's; the service's operator id for
  // one registered through the relay as a guest. A desk belongs to its host's
  // operator, and only that operator answers its prompts or moves it.
  addColumn(db, 'hosts', 'operator', 'TEXT');
  // It reads and sends a file for its own desk's send_file (board.files). Said
  // at every registration; a host from before says nothing and is not asked.
  addColumn(db, 'hosts', 'files', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'hosts', 'operator_name', 'TEXT');
  // It says each of its own desks' turns, start and end, as they happen and
  // again at every registration (`turns`, 0.17.7). Kept for isWorking
  // (0.19.3): for such a host's own Claude Code its word is the turn, and a
  // command cut off by a quit that said nothing is not one still running.
  addColumn(db, 'hosts', 'turns', 'INTEGER NOT NULL DEFAULT 0');
  // How far ahead of the board's clock the host's runs, in ms, as it said at
  // its last registration (`clock`, 0.17.7; `hostSkew` in src/floor.js). On
  // the row since 0.19.9 so a board restart keeps it: a host's held events
  // reach a restarted board within a second, its registration only after
  // its work poll's backoff (up to a heartbeat), and meanwhile its work and
  // error times were bounded by the board's own now. NULL: never said.
  addColumn(db, 'hosts', 'clock_skew_ms', 'INTEGER');
  // Whether the host runs add-ons, and at which version of that (`addons`
  // at registration, 0.20; contract board.addons, "the host"). On the row for
  // `seats`' reason: a board that restarted still knows. 0 for a host from
  // before, and for any host registered as a guest's, whatever it says: an
  // owner cannot put a program on a guest's computer.
  addColumn(db, 'hosts', 'addons', 'INTEGER NOT NULL DEFAULT 0');
  ensureDefaultBuilding(db);
  // The default was "Main" for the first day (4bdd410), and costmo named it
  // Headquarters the next morning. A board that still has the old default
  // name takes the new one, once: the settings row records that it was done,
  // so an operator who names a building "Main" afterwards keeps it.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'migration.headquarters'").get()) {
    const renamed = db.prepare("UPDATE buildings SET name = ? WHERE is_default = 1 AND name = 'Main' AND NOT EXISTS (SELECT 1 FROM buildings WHERE name = ? COLLATE NOCASE)")
      .run(DEFAULT_BUILDING_NAME, DEFAULT_BUILDING_NAME).changes;
    db.prepare("INSERT INTO settings (key, value) VALUES ('migration.headquarters', ?)").run(renamed ? 'renamed' : 'kept');
  }

  migratePersonas(db);
  migrateAgentNames(db);
  addColumn(db, 'agent_profile', 'shirt', 'TEXT');
  addColumn(db, 'agent_profile', 'hair', 'TEXT');
  addColumn(db, 'agent_profile', 'skin', 'TEXT');
  migrateShirts(db);
  spellGenders(db);

  return db;
}

/**
 * New team kept the wizard's own `m` and `f` until 0.20.0, and any value but
 * male and female draws with no hair. Written as what they meant, so a team
 * already made gets the avatars its operator was shown. At every start, and
 * after a restore, since a backup from before then carries them.
 */
function spellGenders(db) {
  db.prepare("UPDATE agent_profile SET gender = CASE gender WHEN 'm' THEN 'male' ELSE 'female' END WHERE gender IN ('m', 'f')").run();
}

/**
 * Retire the arrival-order cast in databases that still carry it.
 *
 * Only rows whose name is still exactly a cast name are rewritten — anything an
 * operator typed is theirs and is left alone. The test is imperfect by
 * construction: an operator who deliberately named someone "Ada" loses it here,
 * once. That is accepted rather than solved, because the alternative is a
 * `named_by` column existing forever to record a distinction that stops
 * mattering the moment this has run.
 *
 * Seats are untouched, so no desk moves.
 */
function migratePersonas(db) {
  const cols = db.prepare(`PRAGMA table_info(personas)`).all().map((c) => c.name);
  if (!cols.includes('persona')) return;   // already migrated

  const rows = db.prepare(`SELECT channel, agent, persona, assigned_at FROM personas`).all();
  const cast = new Set(CAST);

  // A name worth keeping is one an operator actually chose: not a cast name,
  // and not the default this agent would derive anyway. Where the same agent
  // was named differently on two channels the most recent wins, because a
  // global name can only be one thing and the last thing said is the best
  // available guess at what the operator currently wants.
  const chosen = new Map();
  for (const r of rows) {
    if (!r.persona || cast.has(r.persona) || r.persona === humanName(r.agent)) continue;
    const prev = chosen.get(r.agent);
    if (!prev || String(r.assigned_at ?? '') >= String(prev.assigned_at ?? '')) chosen.set(r.agent, r);
  }

  const insert = db.prepare(
    `INSERT INTO agent_names (agent, persona, named_at) VALUES (?, ?, COALESCE(?, datetime('now')))
     ON CONFLICT(agent) DO NOTHING`
  );
  db.transaction(() => {
    for (const [agent, r] of chosen) insert.run(agent, r.persona, r.assigned_at);
  })();

  const conflicts = [...chosen.keys()].filter(
    (a) => new Set(rows.filter((r) => r.agent === a && r.persona && !cast.has(r.persona)).map((r) => r.persona)).size > 1
  );
  console.log(
    `[db] names are now global: kept ${chosen.size} operator-chosen name${chosen.size === 1 ? '' : 's'}` +
    `, everything else derives from its agent id` +
    (conflicts.length ? ` · ${conflicts.join(', ')} had different names on different channels — kept the most recent` : '')
  );

  // The column is gone rather than left to rot: two places holding a name is
  // how they come to disagree, and a reader finding `personas.persona` would
  // reasonably believe it.
  dropColumns(db, 'personas', ['persona'], 'a name belongs to the agent now, not to one of its desks');
}

/**
 * Give every agent that already has a seat the shirt that seat implied.
 *
 * Before this the colour was a CSS rule keyed on seat, so it existed only while
 * the page was open. Writing it down changes nothing on screen — the values are
 * the same five, in the same order — and it is what makes the colour editable
 * without the edit being undone by the next re-render.
 */
function migrateShirts(db) {
  const seated = db.prepare(
    `SELECT p.agent, MIN(p.seat) AS seat FROM personas p
      WHERE NOT EXISTS (SELECT 1 FROM agent_profile a WHERE a.agent = p.agent AND a.shirt IS NOT NULL)
      GROUP BY p.agent`
  ).all();
  if (!seated.length) return;
  const set = db.prepare(
    `INSERT INTO agent_profile (agent, shirt) VALUES (?, ?)
     ON CONFLICT(agent) DO UPDATE SET shirt = COALESCE(shirt, excluded.shirt)`
  );
  db.transaction(() => {
    for (const r of seated) set.run(r.agent, shirtForSeat(r.seat));
  })();
  console.log(`[db] recorded a shirt colour for ${seated.length} agent${seated.length === 1 ? '' : 's'} from the seat each already had`);
}

/**
 * `agent_names` held one thing about an agent; `agent_profile` holds several.
 *
 * Renamed rather than extended because a table called "names" that also carries
 * how somebody is drawn misleads the next reader, and more avatar settings are
 * coming. Short-lived table, so this only ever matches a database written in the
 * window between the two.
 */
function migrateAgentNames(db) {
  const has = db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='agent_names'`).get();
  if (!has) return;
  const moved = db.prepare(
    `INSERT INTO agent_profile (agent, persona, updated_at)
     SELECT agent, persona, named_at FROM agent_names
     WHERE TRUE ON CONFLICT(agent) DO UPDATE SET persona = COALESCE(agent_profile.persona, excluded.persona)`
  ).run().changes;
  db.exec(`DROP TABLE agent_names`);
  console.log(`[db] agent_names -> agent_profile (${moved} name${moved === 1 ? '' : 's'} carried over)`);
}

/** The default building's name on a board that has never had one (costmo, 2026-11-25). */
export const DEFAULT_BUILDING_NAME = 'Headquarters';

/** An opaque building id: b_ and ten base32 characters (50 bits). */
export function newBuildingId() {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  const bytes = randomBytes(10);
  let id = 'b_';
  for (const b of bytes) id += alphabet[b & 31];
  return id;
}

/**
 * Exactly one default building, made on a board that has none: at first
 * open (every board from before buildings), and after a restore from a
 * file written before them, which leaves this table untouched or empties
 * it. Two defaults (a restore of a hand-edited file) keep the oldest.
 */
export function ensureDefaultBuilding(db) {
  const defaults = db.prepare('SELECT id FROM buildings WHERE is_default = 1 ORDER BY created_at, id').all();
  if (defaults.length === 1) return defaults[0].id;
  if (defaults.length > 1) {
    db.prepare('UPDATE buildings SET is_default = 0 WHERE is_default = 1 AND id != ?').run(defaults[0].id);
    return defaults[0].id;
  }
  // A board whose buildings all lost the mark keeps its oldest as the default.
  const oldest = db.prepare('SELECT id FROM buildings ORDER BY created_at, id LIMIT 1').get();
  if (oldest) {
    db.prepare('UPDATE buildings SET is_default = 1 WHERE id = ?').run(oldest.id);
    return oldest.id;
  }
  const id = newBuildingId();
  db.prepare('INSERT INTO buildings (id, name, is_default) VALUES (?, ?, 1)').run(id, DEFAULT_BUILDING_NAME);
  return id;
}

function addColumn(db, table, column, decl) {
  const exists = db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
  if (!exists) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${decl}`);
}

/**
 * Remove tables a past version created, and say so once.
 *
 * Announced rather than silent: this deletes rows from an existing volume, and a
 * migration that destroys data without a word in the log is one you find out
 * about from its absence.
 */
function dropTables(db, tables, why) {
  const present = tables.filter(
    (t) => !!db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`).get(t)
  );
  if (!present.length) return;
  for (const t of present) db.exec(`DROP TABLE IF EXISTS ${t}`);
  console.log(`[orchestratinator] migration: dropped ${present.join(', ')} — ${why}`);
}

/**
 * Remove columns a past version added, and say so once.
 *
 * The same bargain as dropTables: this discards data in an existing volume, so
 * it is announced. A SQLite too old for DROP COLUMN leaves them in place, which
 * is harmless — nothing reads them any more — and says so rather than failing
 * a startup over a column nobody wants.
 */
function dropColumns(db, table, columns, why) {
  const present = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  const doomed = columns.filter((c) => present.includes(c));
  if (!doomed.length) return;
  const dropped = [];
  for (const c of doomed) {
    try {
      db.exec(`ALTER TABLE ${table} DROP COLUMN ${c}`);
      dropped.push(c);
    } catch (err) {
      console.warn(`[orchestratinator] migration: left ${table}.${c} in place (${err.message}); nothing reads it`);
    }
  }
  if (dropped.length) console.log(`[orchestratinator] migration: dropped ${table}.${dropped.join(', ')} — ${why}`);
}

const n = (v) => (typeof v === 'bigint' ? Number(v) : v);

/* How long a meeting room contains its participants' broadcasts after its
   window last said it is open. The window says so every MEETING_TOUCH_MS (30 s,
   src/ui/floor.js), and Chrome throttles a hidden window's timers to one
   wake-up a minute, so 150 s rides out a minimized room and still lets go of
   a crashed one within three minutes. */
export const MEETING_LIVE_SECONDS = 150;

/** A meeting_rooms row with its participants parsed; a list that will not parse is an empty one. */
function meetingRow(r) {
  if (!r) return null;
  let participants = [];
  try { participants = JSON.parse(r.participants); } catch { /* an empty room */ }
  return { ...r, participants: Array.isArray(participants) ? participants : [] };
}

/**
 * How long a self-reported status stays believable when the caller doesn't say.
 * Deliberately short: an expired status is treated as absent and the dashboard
 * falls back to inference, so the failure mode of a crashed agent is "we stop
 * claiming to know" rather than a stale label the human keeps trusting.
 * Settable to 0 so a test can prove the fallback actually fires.
 */
export const STATUS_TTL_SECONDS = Math.max(0, Number(process.env.STATUS_TTL_SECONDS ?? 900));

/**
 * A host that hasn't been heard from for this long is offline. Hosts long-poll
 * for work in ~25-second requests and re-register once a minute, so the default
 * means two missed check-ins. The chat composer switches to copy-only the
 * moment a host is offline, because "Send" to a host that isn't there is the
 * one lie the floor is not allowed to tell. (src/floor.js passes it on; here
 * because the work record ends its spans by the same limit.)
 */
export const HOST_STALE_SECONDS = Math.max(30, Number(process.env.FLOOR_HOST_TTL_SECONDS ?? 90));

/**
 * How many turns are kept per desk. The floor shows a live tail, not an archive
 * — the archive is the transcript on the workstation that produced it, which is
 * complete and which this server has no business duplicating in full.
 */
export const TURN_RETENTION = Math.max(20, Number(process.env.TURN_RETENTION ?? 400));

/**
 * The cast this system used to hand out: Ada, Bo, Cleo… assigned in arrival
 * order. It is kept for one reason only — `migratePersonas` needs to recognise
 * an auto-assigned name in an existing database — and nothing assigns from it
 * any more.
 *
 * It was replaced because a name given by arrival order is arbitrary, and an
 * arbitrary name used as an identifier is worse than no name: two channels each
 * called their first agent Ada, so "Ada" meant nothing on its own and the
 * operator had to translate it back to an X-Agent every time. A name derived
 * from the agent's own id cannot drift from what it names.
 */
export const CAST = [
  'Ada', 'Bo', 'Cleo', 'Dex', 'Edie', 'Finn', 'Greta', 'Hugo',
  'Ines', 'Jonas', 'Kira', 'Lou', 'Mira', 'Nico', 'Opal', 'Piper',
];

/**
 * The name an agent is given when nobody has chosen one: its own id, made
 * readable. Words split on anything that is not a letter or a digit, and each
 * gets its first character upper-cased — `appideas-qa` becomes `Appideas Qa`.
 *
 * The rest of each word is left exactly as written, so an id that already
 * carries capitals keeps them (`QA` stays `QA` rather than becoming `Qa`).
 * An id with nothing alphanumeric in it is returned unchanged, because a blank
 * nameplate would be worse than an ugly one.
 */
export function humanName(agent) {
  const raw = String(agent ?? '');
  const words = raw.split(/[^a-zA-Z0-9]+/).filter(Boolean);
  if (!words.length) return raw;
  return words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
}

/**
 * Every table a backup carries, and the only tables a restore will write.
 *
 * All board data and nothing else. Nothing here is a credential, which is what
 * makes a backup file safe to email to yourself — see describeAuth in backup.js
 * for the one secret that stays behind, and applyBackup for what happens to the
 * `users` table an older backup may still carry.
 *
 * `turns` and `agent_sessions` are deliberately absent. They hold what people
 * actually typed to their agents and what those agents typed back, which is a
 * very different thing to hand someone than a task list — and the sentence
 * above, about a backup being safe to email to yourself, would stop being true
 * the moment they were included. They are also reconstructible: the transcripts
 * they were built from still sit on each workstation under ~/.claude/projects.
 * `personas` and `agent_profile` are included because where an agent sits and
 * how it is named and drawn are both operator decisions that would otherwise be
 * silently lost on a restore. The hosting tables are
 * runtime state — hosts re-register within a minute of any restart — and a
 * restored copy of them would only describe machines that may not exist.
 */
export const BACKUP_TABLES = [
  'messages',
  'contracts',
  'contract_history',
  'tasks',
  'agents',
  'channel_flags',
  'buildings',
  'desk_flags',
  'admin_events',
  'personas',
  'agent_profile',
  'saved_prompts',
  // Holds no sensitive value by construction (the table's own comment), so
  // it does not change what the paragraph above says a backup is safe for.
  // A file from before add-ons has no such table and leaves this one as it
  // is (applyBackup's "left untouched").
  'addons',
  // 0.20.3. Times and names, and an add-on's own plain values: neither
  // holds a word anybody typed, nor a sensitive value. A file from 0.20.2
  // has neither table and leaves both as they are.
  'work_spans',
  'addon_store',
];

/**
 * Wrap a database handle in a small set of channel-scoped data operations.
 * Because there is exactly one Node process, better-sqlite3's synchronous
 * calls serialize all writes for us — no cross-process locking to manage.
 */
export function makeStore(db) {
  // A claim older than this reverts to `open` so an abandoned task (agent
  // claimed it, then its turn died before complete_task) can't sit invisibly
  // in `claimed`. Should comfortably exceed your longest expected task.
  const CLAIM_TTL = `-${Math.max(0, Number(process.env.CLAIM_TTL_MINUTES ?? 15))} minutes`;

  // What every agent has not read, kept between reads (src/unread.js).
  const unread = unreadOf(db);

  /* ───────── the work record (0.20.3; contract board.addons) ─────────
   *
   * Kept only while an add-on that reads it is added, on or off (costmo,
   * 2026-12-26: "The work record is kept only while an add-on that reads it
   * is added"). `work.on` is that, in memory: set when the board starts,
   * when an add-on is added or removed, and when a backup is restored, and
   * never asked of the database at a desk's change of state. With it off,
   * each of the store's calls below that changes a desk's state does one
   * test of it and nothing else, which is what "with none added, nothing is
   * different" asks.
   *
   * A span is opened and closed here, under the calls that write
   * hosted_desks.state, and not at each place in src/floor.js that makes
   * one: there are a dozen, and the next one written would be missed. What
   * is read is the row as it now stands, so the order of two calls does not
   * matter, and a call that changed nothing changes nothing here.
   */
  const NOW_MS = "strftime('%Y-%m-%d %H:%M:%f', 'now')";
  const work = {
    on: false,
    heard: new Set(),
    // (channel, agent) => 'question' | 'permission' | null: the prompt standing on a desk, as the floor holds it.
    askOf: null,
    // The computers heard since this board started (heardHost).
    seen: new Set(),
    // desk -> the last turn whose figures it was told (noteUsage).
    told: new Map(),
    desk: db.prepare(
      `SELECT d.state, d.host_id, d.outside_pid, d.sdk_session_id,
              (SELECT s.session_id || char(10) || COALESCE(s.awaiting_kind, '') FROM agent_sessions s
                WHERE s.channel = d.channel AND s.agent = d.agent
                ORDER BY (s.ended_at IS NULL) DESC, s.updated_at DESC LIMIT 1) AS newest
         FROM hosted_desks d WHERE d.channel = ? AND d.agent = ?`
    ),
    open: db.prepare('SELECT id, host_id, kind, ask, started_at FROM work_spans WHERE channel = ? AND agent = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1'),
    begin: db.prepare(
      `INSERT INTO work_spans (channel, agent, host_id, session_id, kind, ask, started_at)
       VALUES (@channel, @agent, @host_id, @session_id, @kind, @ask, @at)`
    ),
    // One reading of the clock for a span's end and the next one's start: they touch.
    now: db.prepare(`SELECT ${NOW_MS} AS at`),
    // Every open one of the desk, should there ever be two: one desk has one open span.
    // Never before its start, should the board's clock have been set back.
    end: db.prepare('UPDATE work_spans SET ended_at = MAX(started_at, ?) WHERE channel = ? AND agent = ? AND ended_at IS NULL'),
    last: db.prepare(
      `SELECT id, host_id, tokens_in, tokens_out, cost_usd, model FROM work_spans
        WHERE channel = ? AND agent = ? AND kind = 'working' ORDER BY started_at DESC, id DESC LIMIT 1`
    ),
    usage: db.prepare('UPDATE work_spans SET tokens_in = @tokens_in, tokens_out = @tokens_out, cost_usd = @cost_usd, model = @model WHERE id = @id'),
    desksOf: db.prepare('SELECT channel, agent FROM hosted_desks WHERE host_id = ?'),
    sessionDesk: db.prepare('SELECT channel, agent FROM agent_sessions WHERE session_id = ?'),
    // Closed by the board itself: at the last time the desk's computer was
    // heard, and never before the span began (a computer's clock is not in
    // this: both times are the board's own).
    cut: db.prepare(
      `UPDATE work_spans SET cut = 1,
              ended_at = MAX(started_at, COALESCE((SELECT h.last_seen FROM hosts h WHERE h.host_id = work_spans.host_id), started_at))
        WHERE ended_at IS NULL AND (@host_id IS NULL OR host_id = @host_id)`
    ),
    // A backup's: nothing after the file was written is known to it. Closed by
    // `cut` alone, a span the file left open ran to the last time its computer
    // was heard, which is now: a file taken in the middle of a turn and
    // restored five days later billed the five days.
    cutFile: db.prepare(
      `UPDATE work_spans SET cut = 1, ended_at = MAX(started_at, MIN(COALESCE(@at, started_at), ${NOW_MS}))
        WHERE ended_at IS NULL AND (@channel IS NULL OR channel = @channel)`
    ),
    // 0.20.3 ended a span before it began when the board's clock was set
    // back, and its rows, and its backup files, still hold such ones.
    mend: db.prepare('UPDATE work_spans SET ended_at = started_at WHERE ended_at < started_at'),
    // A computer last heard HOST_STALE_SECONDS ago or more.
    away: db.prepare(
      `SELECT 1 FROM hosts WHERE host_id = ?
          AND CAST(strftime('%s', 'now') AS INTEGER) - CAST(strftime('%s', last_seen) AS INTEGER) >= ?`
    ),
    openHosts: db.prepare('SELECT DISTINCT host_id FROM work_spans WHERE ended_at IS NULL AND host_id IS NOT NULL'),
  };
  /** A turn's figures as its computer said them, each held to what it can be: anything else is not kept. */
  const usageOf = (u) => {
    const whole = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
    const some = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
    const said = u !== null && typeof u === 'object' && !Array.isArray(u) ? u : {};
    const model = typeof said.model === 'string' && said.model.trim() ? said.model.trim().slice(0, 200) : null;
    return { tokens_in: whole(said.tokens_in), tokens_out: whole(said.tokens_out), cost_usd: some(said.cost_usd), model };
  };
  /**
   * A desk's row may have changed: its open span is made to agree with it.
   * `usage` is the turn's figures, when the call that got here was a turn's
   * end; they go on the working span this closes, or, when it closes none,
   * on the desk's newest working span if that has none yet (noteUsage).
   * `endOnly`: a registration, which ends what is no longer the desk's and
   * begins nothing (hostDesk).
   */
  function noteWork(channel, agent, usage = null, { endOnly = false } = {}) {
    const closed = agree(channel, agent, endOnly);
    if (usage) noteUsage(channel, agent, usage, closed);
  }
  /**
   * A turn's figures, kept on one span. The turn's end does not always find
   * its working span open: an error ends it a moment before (the span open
   * then is the wait), a board that was down when the turn ended cut it as
   * it started, and a computer that registers before its held word of the
   * end has had it cut. In each the figures belong to the desk's newest
   * working span, and only while that one has none: two reports of one end
   * are one turn's figures.
   */
  function noteUsage(channel, agent, usage, id = null) {
    const u = usageOf(usage);
    if (Object.values(u).every((v) => v === null)) return;
    // Said already: a computer sends its events again when the answer to them
    // was lost, and the turn's start with them, which began a second span.
    if (typeof usage.turn === 'string') {
      const desk = `${channel}\n${agent}`;
      if (work.told.get(desk) === usage.turn) return;
      work.told.set(desk, usage.turn);
    }
    if (id === null) {
      const l = work.last.get(channel, agent);
      if (!l || [l.tokens_in, l.tokens_out, l.cost_usd, l.model].some((v) => v !== null)) return;
      if (l.host_id !== (work.desk.get(channel, agent)?.host_id ?? null)) return;
      id = l.id;
    }
    work.usage.run({ id, ...u });
  }
  /** noteWork's own work on the spans: the id of the working span it closed, or null. */
  function agree(channel, agent, endOnly) {
    const d = work.desk.get(channel, agent);
    // Not heard for too long: what is open ended when it last was, and the
    // next begins when it is heard again (heardHost). A tab's own hook can
    // get here first after a sleep, and would close the span as of now.
    if (d?.host_id && work.away.get(d.host_id, HOST_STALE_SECONDS)) { work.cut.run({ host_id: d.host_id }); return null; }
    const [session, mark] = String(d?.newest ?? '').split('\n');
    // The prompt standing on the desk, asked of the floor, which holds it: a
    // prompt's mark in the rows is on one conversation, and says neither that
    // a second Claude Code in the folder has none (its row is the newer one,
    // and the wait became work), nor that the prompt went with a board that
    // restarted (the mark stayed, and the next turn was a wait). With no
    // floor on the store there is only the mark.
    //
    // While one stands the time is waiting whatever state the desk reads. A
    // real Claude Code's PreToolUse hook, for the very tool that asks,
    // reaches the board about 55 ms after the host's ask and sets the desk
    // back to `working` (ingestHookEvent, as 0.20.2 does for every page and
    // phone, and left so). Read by the state, a permission left open 15 s
    // was 0.06 s of waiting and 15.76 s of work (desktop-dev, 2.1.358; no
    // stand-in runs a hook).
    const marked = mark === 'permission_request' || mark === 'permission_prompt';
    const prompt = work.askOf ? work.askOf(channel, agent) : marked && d?.state !== 'idle' ? 'permission' : null;
    // An error that stands is a wait too, and the desk reads idle through it
    // (src/floor.js, case 'error'): it ends when the next turn starts, which
    // is what takes the error off the desk.
    const error = mark === 'error' && d?.state !== 'working';
    // Otherwise `awaiting` is waiting only while something is asked. An
    // answer ends the ask and leaves the state as it was until the turn says
    // more (src/floor.js, the answer route), and the agent is working on by then.
    //
    // A conversation an editor's tab or a terminal holds is the person's own
    // and is not recorded (contract, "what is recorded"): its hooks set the
    // desk's state like any other, and nobody says when it is closed, so one
    // was at work for as long as the board ran.
    const kind = !d || d.state === 'offline' || d.outside_pid ? null
      : prompt || error ? 'waiting'
        : d.state === 'awaiting' ? (mark ? 'waiting' : 'working')
          : d.state === 'working' ? 'working' : null;
    const open = work.open.get(channel, agent);
    // Another thing asked, with nothing between (a prompt, then an error),
    // is another wait: the first span ends and the next begins at the same
    // instant, each with its own `ask`. A prompt said again under its second
    // name is the same one (setAwaiting keeps its clock for the same reason).
    //
    // What is asked is kept in the words a connector's events use
    // (contract board.addons, "the work record"): "permission", "question",
    // "error"; anything else the board files is kept as filed. The rows say
    // permission_request for a permission and a question alike, and only the
    // floor's standing prompt knows which (its tool, src/floor.js), so the
    // name is made here, when the span is written, and never at a read: a
    // backup carries the word, and a read after a restart could not make it.
    const said = kind !== 'waiting' ? null : error ? 'error' : prompt ?? (marked ? 'permission' : mark);
    // A desk another computer runs now is another span: each names its own.
    const moved = !!open && !!d && open.host_id !== d.host_id;
    if (!moved && (open?.kind ?? null) === kind && (kind !== 'waiting' || (open.ask ?? null) === said)) return null;
    if (endOnly && !moved && kind) return null;
    const { at } = work.now.get();
    if (open) work.end.run(at, channel, agent);
    if (kind && !endOnly) {
      const own = d.sdk_session_id && !d.sdk_session_id.startsWith('host:') ? d.sdk_session_id : null;
      work.begin.run({ channel, agent, host_id: d.host_id, session_id: own ?? (session || d.sdk_session_id || null), kind, ask: said, at: open && open.started_at > at ? open.started_at : at });
    }
    return open?.kind === 'working' ? open.id : null;
  }
  /** The same, for a call that names a conversation and not its desk. */
  function noteSession(sessionId) {
    const s = work.sessionDesk.get(sessionId);
    if (s) noteWork(s.channel, s.agent);
  }
  /**
   * A computer is heard: `write` puts that in its row. After a gap of
   * HOST_STALE_SECONDS its open spans end first, as cut, at the time it was
   * last heard before. The 30 s look (cutWorkGone) is not enough for that:
   * a board that slept with its computer wakes with it, and unless the look
   * came before the computer's first word, the night was counted as work
   * (Jira OR-140; by where in the 30 s the sleep fell, it was or was not).
   *
   * `reopen`: its desks begin again from now, at work or waiting as they
   * stand. Not at a registration, which may be another run of the host with
   * nothing running, and not at the first word since this board started,
   * whose rows are from before: both say each desk's turn themselves
   * (`turn_state`), and a span opened ahead of that would be a few
   * hundredths of a second for a desk that is idle.
   */
  const heardHost = db.transaction((hostId, write, reopen) => {
    const known = work.seen.has(hostId);
    work.seen.add(hostId);
    const gap = work.on && !!work.away.get(hostId, HOST_STALE_SECONDS);
    if (gap) work.cut.run({ host_id: hostId });
    const n = write();
    if (gap && reopen && known) for (const d of work.desksOf.all(hostId)) noteWork(d.channel, d.agent);
    return n;
  });
  /** Whether an add-on that reads the record is added, on or off: read from the rows, at the few times they change. */
  function workRefresh() {
    const on = db.prepare('SELECT manifest FROM addons').all().some((r) => {
      try { const reads = JSON.parse(r.manifest)?.reads; return Array.isArray(reads) && reads.includes('work'); } catch { return false; }
    });
    if (on === work.on) return;
    // The last reader has gone: nothing more is written, so nothing may stay open.
    if (!on) work.cut.run({ host_id: null });
    work.on = on;
    for (const fn of work.heard) fn(on);
  }
  // A board that starts finds the spans the last run left open: nobody saw them end.
  work.cut.run({ host_id: null });
  work.mend.run();
  workRefresh();

  const q = {
    insertMessage: db.prepare(
      `INSERT INTO messages (channel, from_agent, to_agent, body, audience)
       VALUES (@channel, @from, @to, @body, @audience)`
    ),
    pollMessages: db.prepare(
      `SELECT id, from_agent AS "from", to_agent AS "to", body, created_at
       FROM messages
       WHERE channel = @channel AND id > @since
         AND ( to_agent = @me OR (to_agent IS NULL AND from_agent != @me AND (audience IS NULL OR instr(audience, ',' || @me || ',') > 0)) )
       ORDER BY id ASC
       LIMIT @limit`
    ),
    getContract: db.prepare(
      `SELECT key, value, version, updated_by, updated_at
       FROM contracts WHERE channel = @channel AND key = @key`
    ),
    listContracts: db.prepare(
      `SELECT key, value, version, updated_by, updated_at
       FROM contracts WHERE channel = @channel ORDER BY key`
    ),
    getContractVersion: db.prepare(
      `SELECT version FROM contracts WHERE channel = @channel AND key = @key`
    ),
    upsertContract: db.prepare(
      `INSERT INTO contracts (channel, key, value, version, updated_by, updated_at)
       VALUES (@channel, @key, @value, @version, @by, datetime('now'))
       ON CONFLICT(channel, key)
       DO UPDATE SET value = @value, version = @version, updated_by = @by, updated_at = datetime('now')`
    ),
    insertContractHistory: db.prepare(
      `INSERT INTO contract_history (channel, key, value, version, updated_by)
       VALUES (@channel, @key, @value, @version, @by)`
    ),
    openTask: db.prepare(
      `INSERT INTO tasks (channel, title, body, assignee, created_by)
       VALUES (@channel, @title, @body, @assignee, @by)`
    ),
    listTasksAll: db.prepare(
      `SELECT * FROM tasks WHERE channel = @channel ORDER BY id DESC`
    ),
    claimTask: db.prepare(
      `UPDATE tasks SET status = 'claimed', claimed_by = @by, updated_at = datetime('now')
       WHERE channel = @channel AND id = @id AND status = 'open'`
    ),
    reapStaleClaims: db.prepare(
      `UPDATE tasks
       SET status = 'open', claimed_by = NULL, note = 'claim expired — auto-reopened', updated_at = datetime('now')
       WHERE channel = @channel AND status = 'claimed' AND updated_at <= datetime('now', @ttl)`
    ),
    completeTask: db.prepare(
      `UPDATE tasks
       SET status = 'done', note = @note, claimed_by = COALESCE(claimed_by, @by), updated_at = datetime('now')
       WHERE channel = @channel AND id = @id AND status != 'done'`
    ),
    touchAgent: db.prepare(
      // A second session's row starts at its link's start_cursor, and a
      // guest's desk at its desk_operators one (see the columns); anybody
      // else's at 0, as it always did.
      `INSERT INTO agents (channel, agent, last_seen, last_action, last_action_at, poll_cursor)
       VALUES (@channel, @agent, datetime('now'), @action, datetime('now'),
               MAX(COALESCE((SELECT start_cursor FROM desk_twins WHERE channel = @channel AND agent = @agent), 0),
                   COALESCE((SELECT start_cursor FROM desk_operators WHERE channel = @channel AND agent = @agent), 0)))
       ON CONFLICT(channel, agent) DO UPDATE SET
         last_seen      = datetime('now'),
         last_action    = COALESCE(@action, last_action),
         last_action_at = CASE WHEN @action IS NULL THEN last_action_at ELSE datetime('now') END,
         -- A retired agent that calls a tool is back, whatever the board said.
         retired_at     = NULL`
    ),
    setAgentStatus: db.prepare(
      `INSERT INTO agents (channel, agent, last_seen, status, status_detail, status_at, status_expires_at, poll_cursor)
       VALUES (@channel, @agent, datetime('now'), @status, @detail, datetime('now'), datetime('now', @ttl),
               MAX(COALESCE((SELECT start_cursor FROM desk_twins WHERE channel = @channel AND agent = @agent), 0),
                   COALESCE((SELECT start_cursor FROM desk_operators WHERE channel = @channel AND agent = @agent), 0)))
       ON CONFLICT(channel, agent) DO UPDATE SET
         last_seen         = datetime('now'),
         status            = @status,
         status_detail     = @detail,
         status_at         = datetime('now'),
         status_expires_at = datetime('now', @ttl),
         retired_at        = NULL`
    ),
    advancePollCursor: db.prepare(
      `UPDATE agents SET poll_cursor = MAX(poll_cursor, @cursor)
       WHERE channel = @channel AND agent = @agent`
    ),
    // The highest message id this instance has ever issued. From SQLite's own
    // counter for the AUTOINCREMENT column, not MAX(id): deleting a floor
    // takes its messages with it, and MAX(id) would then fall below cursors
    // this instance itself handed out.
    messageHighWater: db.prepare(
      `SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'messages'), 0) AS id`
    ),
    pollCursorOf: db.prepare(
      `SELECT poll_cursor FROM agents WHERE channel = @channel AND agent = @agent`
    ),
    listAgents: db.prepare(
      `SELECT agent, last_seen, status, status_detail, status_at, status_expires_at,
              last_action, last_action_at
       FROM agents WHERE channel = @channel AND retired_at IS NULL ORDER BY agent`
    ),

    // --- operator actions (see src/web.js) ----------------------------------
    retireAgent: db.prepare(
      `UPDATE agents SET retired_at = datetime('now')
       WHERE channel = @channel AND agent = @agent AND retired_at IS NULL`
    ),
    unretireAgent: db.prepare(
      `UPDATE agents SET retired_at = NULL WHERE channel = @channel AND agent = @agent`
    ),
    reassignTask: db.prepare(
      `UPDATE tasks SET assignee = @assignee, updated_at = datetime('now')
       WHERE channel = @channel AND id = @id AND status != 'done'`
    ),
    setChannelArchived: db.prepare(
      `INSERT INTO channel_flags (channel, archived_at, archived_by)
       VALUES (@channel, @at, @by)
       ON CONFLICT(channel) DO UPDATE SET archived_at = @at, archived_by = @by`
    ),
    insertAdminEvent: db.prepare(
      `INSERT INTO admin_events (channel, action, actor, target, detail)
       VALUES (@channel, @action, @actor, @target, @detail)`
    ),
    listChannelFlags: db.prepare(`SELECT channel, archived_at, archived_by, building_id, title, made_at FROM channel_flags`),
    // The tasks a desk has to do: open ones assigned to it and the ones it
    // has claimed (wakeDue in src/floor.js).
    wakeTasks: db.prepare(
      `SELECT channel, CASE WHEN status = 'claimed' THEN COALESCE(claimed_by, assignee) ELSE assignee END AS agent, id
         FROM tasks
        WHERE status IN ('open', 'claimed')
          AND (CASE WHEN status = 'claimed' THEN COALESCE(claimed_by, assignee) ELSE assignee END) IS NOT NULL`
    ),
    channelFlag: db.prepare(`SELECT archived_at FROM channel_flags WHERE channel = ?`),
    setDeskHidden: db.prepare(
      `INSERT INTO desk_flags (channel, agent, hidden_at, hidden_by)
       VALUES (@channel, @agent, @at, @by)
       ON CONFLICT(channel, agent) DO UPDATE SET hidden_at = @at, hidden_by = @by`
    ),
    listDeskFlags: db.prepare(`SELECT channel, agent, hidden_at, hidden_by FROM desk_flags WHERE hidden_at IS NOT NULL`),
    deskHidden: db.prepare(`SELECT 1 FROM desk_flags WHERE channel = ? AND agent = ? AND hidden_at IS NOT NULL`),

    // Saved prompts. Ordered here rather than in the picker: two surfaces list
    // them (the compose menu and the manager) and an order decided twice is an
    // order that eventually disagrees with itself. NOCASE so the list reads
    // alphabetically to a person rather than to ASCII, which would file every
    // lower-case title after every upper-case one.
    // Meeting rooms (issue #44). `ended_at` is cleared again when a room's
    // window opens on it — a reload, or a Resume — so "ended" always means
    // "no window has it now, as far as the board was told".
    insertMeeting: db.prepare(`INSERT INTO meeting_rooms (channel, participants, live_at) VALUES (?, ?, datetime('now'))`),
    getMeeting: db.prepare(`SELECT id, channel, participants, lead, started_at, updated_at, ended_at, rev, ended_final, standing FROM meeting_rooms WHERE id = ?`),
    standMeeting: db.prepare(`UPDATE meeting_rooms SET standing = 1 WHERE id = ?`),
    unstandMeeting: db.prepare(`UPDATE meeting_rooms SET standing = 0 WHERE id = ? AND ended_at IS NULL`),
    meetingHeldBy: db.prepare(`SELECT held_wid FROM meeting_rooms WHERE id = ? AND ended_at IS NULL AND held_at IS NOT NULL`),
    setMeetingParticipants: db.prepare(
      `UPDATE meeting_rooms SET participants = ?, updated_at = datetime('now'), live_at = datetime('now'),
              rev = rev + (CASE WHEN participants = ? THEN 0 ELSE 1 END) WHERE id = ?`
    ),
    setMeetingLead: db.prepare(`UPDATE meeting_rooms SET lead = ?, updated_at = datetime('now'), rev = rev + 1 WHERE id = ? AND lead IS NOT ?`),
    openMeeting: db.prepare(`UPDATE meeting_rooms SET ended_at = NULL, held_at = NULL, ended_final = 0, updated_at = datetime('now'), live_at = datetime('now') WHERE id = ?`),
    seeMeetingWindow: db.prepare(
      `INSERT INTO meeting_windows (meeting_id, wid, op) VALUES (?, ?, ?)
       ON CONFLICT(meeting_id, wid) DO UPDATE SET seen_at = datetime('now'), op = excluded.op`
    ),
    dropMeetingWindow: db.prepare(`DELETE FROM meeting_windows WHERE meeting_id = ? AND wid = ?`),
    dropMeetingWindows: db.prepare(`DELETE FROM meeting_windows WHERE meeting_id = ?`),
    otherMeetingWindows: db.prepare(
      `SELECT COUNT(*) AS n FROM meeting_windows WHERE meeting_id = ? AND wid <> ? AND seen_at > datetime('now', ?)`
    ),
    pruneMeetingWindows: db.prepare(`DELETE FROM meeting_windows WHERE meeting_id NOT IN (SELECT id FROM meeting_rooms)`),
    pruneMeetingSends: db.prepare(`DELETE FROM meeting_sends WHERE meeting_id NOT IN (SELECT id FROM meeting_rooms)`),
    pruneMeetingNotes: db.prepare(`DELETE FROM meeting_notes WHERE meeting_id NOT IN (SELECT id FROM meeting_rooms)`),
    pruneMeetingHeld: db.prepare(`DELETE FROM meeting_held WHERE meeting_id NOT IN (SELECT id FROM meeting_rooms)`),
    insertMeetingHeld: db.prepare(`INSERT INTO meeting_held (send_id, meeting_id, channel, agent, text, sender) VALUES (?, ?, ?, ?, ?, ?)`),
    meetingHeld: db.prepare(`SELECT id, send_id, meeting_id, channel, agent, text, sender, created_at FROM meeting_held ORDER BY id`),
    deleteMeetingHeld: db.prepare(`DELETE FROM meeting_held WHERE id = ?`),
    getMeetingSend: db.prepare(`SELECT id, results FROM meeting_sends WHERE id = ?`),
    setMeetingSendResults: db.prepare(`UPDATE meeting_sends SET results = ? WHERE id = ?`),
    insertMeetingNote: db.prepare(`INSERT INTO meeting_notes (meeting_id, agent, base, code, text, to_agent) VALUES (?, ?, ?, ?, ?, ?)`),
    meetingNotes: db.prepare(`SELECT id, meeting_id, agent, base, code, text, to_agent, created_at FROM meeting_notes WHERE meeting_id = ? ORDER BY id`),
    insertMeetingSend: db.prepare(`INSERT INTO meeting_sends (meeting_id, text, recipients, results, from_name) VALUES (?, ?, ?, ?, ?)`),
    meetingSends: db.prepare(
      `SELECT id, meeting_id, text, recipients, results, from_name, created_at FROM meeting_sends
        WHERE meeting_id = ? AND created_at >= datetime(?) ORDER BY id`
    ),
    openMeetings: db.prepare(
      // `held` for a standing meeting is "no window shows it": held, or its
      // window not heard from within the live window (it crashed).
      `SELECT id, channel, participants, lead, started_at, updated_at, ended_at, rev, standing, held_op,
              (SELECT MAX(n.id) FROM meeting_notes n WHERE n.meeting_id = meeting_rooms.id) AS note_id,
              (held_at IS NOT NULL OR (standing = 1 AND (live_at IS NULL OR live_at <= datetime('now', ?)))) AS held
         FROM meeting_rooms
        WHERE ended_at IS NULL AND (live_at > datetime('now', ?) OR held_at IS NOT NULL OR standing = 1) ORDER BY id`
    ),
    touchMeeting: db.prepare(`UPDATE meeting_rooms SET live_at = datetime('now'), held_at = NULL WHERE id = ? AND ended_at IS NULL`),
    holdMeeting: db.prepare(`UPDATE meeting_rooms SET held_at = datetime('now'), held_op = ?, held_wid = ?, live_at = datetime('now') WHERE id = ? AND ended_at IS NULL`),
    heldMeetings: db.prepare(
      `SELECT id, channel, participants, lead, started_at, updated_at, ended_at, held_op FROM meeting_rooms
        WHERE ended_at IS NULL AND held_at IS NOT NULL AND standing = 0 ORDER BY id`
    ),
    liveMeetings: db.prepare(
      `SELECT id, channel, participants, lead, started_at, updated_at, ended_at FROM meeting_rooms
        WHERE channel = ? AND ended_at IS NULL AND (live_at > datetime('now', ?) OR held_at IS NOT NULL OR standing = 1) ORDER BY live_at DESC, id DESC`
    ),
    endMeeting: db.prepare(
      `UPDATE meeting_rooms SET participants = ?, ended_at = datetime('now'), updated_at = datetime('now'), live_at = NULL, held_at = NULL,
              ended_final = ?, rev = rev + 1 WHERE id = ?`
    ),
    recentMeetings: db.prepare(
      `SELECT id, channel, participants, lead, started_at, updated_at, ended_at FROM meeting_rooms ORDER BY updated_at DESC, id DESC LIMIT ?`
    ),
    pruneMeetings: db.prepare(
      `DELETE FROM meeting_rooms WHERE id NOT IN (SELECT id FROM meeting_rooms ORDER BY updated_at DESC, id DESC LIMIT ?)`
    ),
    // Every room on a floor with when its window last spoke, for the sweep
    // that closes a second session once it is in no room (src/floor.js).
    meetingsOn: db.prepare(
      `SELECT id, channel, participants, lead, started_at, updated_at, ended_at, live_at,
              CAST((julianday('now') - julianday(ended_at)) * 86400 AS INTEGER) AS ended_s,
              (ended_at IS NULL AND (live_at > datetime('now', ?) OR held_at IS NOT NULL OR standing = 1)) AS live
         FROM meeting_rooms WHERE channel = ?`
    ),
    allMeetings: db.prepare(
      `SELECT id, channel, participants, lead, started_at, updated_at, ended_at, live_at,
              CAST((julianday('now') - julianday(ended_at)) * 86400 AS INTEGER) AS ended_s,
              (ended_at IS NULL AND (live_at > datetime('now', ?) OR held_at IS NOT NULL OR standing = 1)) AS live
         FROM meeting_rooms ORDER BY id`
    ),
    listRoomTold: db.prepare(`SELECT channel, agent, meeting_id, session_id, lead, waits, told_at FROM room_told`),
    wasRerouted: db.prepare(`SELECT 1 FROM lead_rerouted WHERE request_id = ?`),
    insertRerouted: db.prepare(`INSERT OR IGNORE INTO lead_rerouted (request_id) VALUES (?)`),
    pruneRerouted: db.prepare(`DELETE FROM lead_rerouted WHERE rowid NOT IN (SELECT rowid FROM lead_rerouted ORDER BY rowid DESC LIMIT ?)`),
    // `told_at` is when the desk's part in this meeting began, as the board
    // knows it (0.17.15): kept when the same room tells it again (a /clear
    // there, a quiet re-tell), set anew on a move to another room or after
    // a leave (which deletes the row). passLeadMail counts mail from then.
    setRoomTold: db.prepare(
      `INSERT INTO room_told (channel, agent, meeting_id, session_id) VALUES (?, ?, ?, ?)
       ON CONFLICT(channel, agent) DO UPDATE SET
         lead = CASE WHEN room_told.meeting_id = excluded.meeting_id THEN room_told.lead ELSE NULL END,
         waits = CASE WHEN room_told.meeting_id = excluded.meeting_id THEN room_told.waits ELSE NULL END,
         told_at = CASE WHEN room_told.meeting_id = excluded.meeting_id THEN room_told.told_at ELSE datetime('now') END,
         meeting_id = excluded.meeting_id, session_id = excluded.session_id`
    ),
    setRoomToldLead: db.prepare(`UPDATE room_told SET lead = ? WHERE channel = ? AND agent = ?`),
    setRoomToldSince: db.prepare(`UPDATE room_told SET told_at = ? WHERE channel = ? AND agent = ?`),
    setRoomToldWaits: db.prepare(`UPDATE room_told SET waits = ? WHERE channel = ? AND agent = ?`),
    clearRoomTold: db.prepare(`DELETE FROM room_told WHERE channel = ? AND agent = ?`),
    listSessionTold: db.prepare(`SELECT channel, agent, others, session_id FROM session_told`),
    setSessionTold: db.prepare(
      `INSERT INTO session_told (channel, agent, others, session_id) VALUES (?, ?, ?, ?)
       ON CONFLICT(channel, agent) DO UPDATE SET others = excluded.others, session_id = excluded.session_id, told_at = datetime('now')`
    ),
    clearSessionTold: db.prepare(`DELETE FROM session_told WHERE channel = ? AND agent = ?`),
    // One agent, several sessions: the link from a second session to its agent.
    twinOf: db.prepare(`SELECT channel, agent, base, n, for_meeting, by_board, created_at, start_cursor,
                               CAST((julianday('now') - julianday(created_at)) * 86400 AS INTEGER) AS age_s
                          FROM desk_twins WHERE channel = ? AND agent = ?`),
    markTwinByBoard: db.prepare(`UPDATE desk_twins SET by_board = 1 WHERE channel = ? AND agent = ?`),
    listTwins: db.prepare(`SELECT channel, agent, base, n, for_meeting, by_board, created_at,
                                  CAST((julianday('now') - julianday(created_at)) * 86400 AS INTEGER) AS age_s
                             FROM desk_twins ORDER BY channel, base, n`),
    insertTwin: db.prepare(
      // start_cursor: where the name stopped when it has been on the board
      // before, else the floor's newest message. A row at 0 is one that
      // never read (or was made before this column), and starts at the
      // newest too.
      `INSERT INTO desk_twins (channel, agent, base, n, for_meeting, start_cursor)
       VALUES (@channel, @agent, @base, @n, @for_meeting,
               COALESCE(NULLIF((SELECT poll_cursor FROM agents WHERE channel = @channel AND agent = @agent), 0),
                        (SELECT COALESCE(MAX(id), 0) FROM messages WHERE channel = @channel)))
       ON CONFLICT(channel, agent) DO UPDATE SET base = excluded.base, n = excluded.n, for_meeting = excluded.for_meeting,
         start_cursor = excluded.start_cursor, created_at = datetime('now')`
    ),
    deleteTwin: db.prepare(`DELETE FROM desk_twins WHERE channel = ? AND agent = ?`),
    agentRow: db.prepare(`SELECT agent, retired_at FROM agents WHERE channel = ? AND agent = ?`),
    agentKeys: db.prepare(`SELECT channel, agent FROM agents`),
    hostedRow: db.prepare(`SELECT state FROM hosted_desks WHERE channel = ? AND agent = ?`),
    liveSession: db.prepare(`SELECT 1 FROM agent_sessions WHERE channel = ? AND agent = ? AND ended_at IS NULL LIMIT 1`),
    profileOf: db.prepare(`SELECT persona, gender, shirt, hair, skin FROM agent_profile WHERE agent = ?`),
    copyProfile: db.prepare(
      `INSERT INTO agent_profile (agent, persona, gender, shirt, hair, skin)
       VALUES (@agent, @persona, @gender, @shirt, @hair, @skin)
       ON CONFLICT(agent) DO UPDATE SET
         persona = excluded.persona, gender = excluded.gender, shirt = excluded.shirt,
         hair = excluded.hair, skin = excluded.skin, updated_at = datetime('now')`
    ),
    twinsOfBase: db.prepare(`SELECT DISTINCT agent FROM desk_twins WHERE base = ?`),
    // Every conversation still open on a desk, ended: for a seat that has
    // been left, whose window its host closed (the `unbound` case in
    // src/floor.js says why they cannot be left open).
    endDeskSessions: db.prepare(
      `UPDATE agent_sessions SET ended_at = datetime('now'), awaiting_kind = NULL, awaiting_message = NULL, awaiting_until = NULL
        WHERE channel = ? AND agent = ? AND ended_at IS NULL`
    ),
    getSetting: db.prepare(`SELECT value, updated_at FROM settings WHERE key = ?`),
    setSetting: db.prepare(
      `INSERT INTO settings (key, value) VALUES (@key, @value)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
    ),
    listSavedPrompts: db.prepare(
      `SELECT id, title, content, created_at, updated_at
         FROM saved_prompts ORDER BY title COLLATE NOCASE`
    ),
    getSavedPrompt: db.prepare(`SELECT id, title, content FROM saved_prompts WHERE id = ?`),
    savedPromptByTitle: db.prepare(`SELECT id FROM saved_prompts WHERE title = ? COLLATE NOCASE`),
    insertSavedPrompt: db.prepare(
      `INSERT INTO saved_prompts (title, content) VALUES (?, ?)`
    ),
    updateSavedPrompt: db.prepare(
      `UPDATE saved_prompts SET title = ?, content = ?, updated_at = datetime('now') WHERE id = ?`
    ),
    deleteSavedPrompt: db.prepare(`DELETE FROM saved_prompts WHERE id = ?`),

    // --- dashboard reads (see src/web.js) -----------------------------------
    listAllAgents: db.prepare(
      `SELECT channel, agent, last_seen, status, status_detail, status_at, status_expires_at,
              last_action, last_action_at, poll_cursor, retired_at
       FROM agents ORDER BY channel, agent`
    ),
    // Every unfinished task, so the board can offer one by id instead of just
    // counting it. Bounded because /api/state is polled every couple of seconds.
    boardTasks: db.prepare(
      `SELECT id, channel, title, status, assignee, claimed_by, created_by, updated_at
       FROM tasks WHERE status != 'done' ORDER BY channel, id DESC LIMIT 2000`
    ),
    // Every channel the board and the floor exist on, from one query — the two
    // views draw from this one list so they cannot disagree about which floors
    // there are. `personas` is in the union because a desk can exist with no
    // agents row behind it (a window posts hook events before its agent ever
    // calls an MCP tool, and that is deliberate), and a channel holding only
    // such desks was a storey on the floor with no row on the board — no trash
    // can, no archive, nothing to put it away with (issue #6: two of them on
    // the live board, measured 2026-11-02). purgeChannel sweeps personas, so a
    // delete still removes the channel; a new agents row still brings a deleted
    // one back.
    listAllChannels: db.prepare(
      `SELECT channel FROM (
         SELECT channel FROM agents    UNION SELECT channel FROM messages
         UNION SELECT channel FROM tasks UNION SELECT channel FROM contracts
         UNION SELECT channel FROM personas
         UNION SELECT channel FROM channel_flags WHERE made_at IS NOT NULL
       ) WHERE channel IS NOT NULL ORDER BY channel`
    ),
    // One name, from the three indexes that lead with `channel`: what
    // floorInCase asks before it reads every floor.
    floorHas: db.prepare(
      `SELECT 1 FROM agents WHERE channel = @channel
       UNION ALL SELECT 1 FROM personas WHERE channel = @channel
       UNION ALL SELECT 1 FROM channel_flags WHERE channel = @channel AND made_at IS NOT NULL
       LIMIT 1`
    ),
    countTasksByStatus: db.prepare(
      `SELECT channel, status, COUNT(*) AS n FROM tasks GROUP BY channel, status`
    ),
    countMessages: db.prepare(
      `SELECT channel, COUNT(*) AS n FROM messages GROUP BY channel`
    ),
    countContracts: db.prepare(
      `SELECT channel, COUNT(*) AS n FROM contracts GROUP BY channel`
    ),
    // Open work each agent is on the hook for: claimed by them, or assigned and
    // still open. Unassigned open tasks are counted per-channel instead.
    agentTaskLoad: db.prepare(
      `SELECT channel, claimed_by AS agent, 'claimed' AS bucket, COUNT(*) AS n
         FROM tasks WHERE status = 'claimed' AND claimed_by IS NOT NULL
        GROUP BY channel, claimed_by
       UNION ALL
       SELECT channel, assignee, 'assigned', COUNT(*)
         FROM tasks WHERE status = 'open' AND assignee IS NOT NULL
        GROUP BY channel, assignee
       UNION ALL
       SELECT channel, NULL, 'unassigned', COUNT(*)
         FROM tasks WHERE status = 'open' AND assignee IS NULL
        GROUP BY channel`
    ),
    claimedTasks: db.prepare(
      `SELECT id, channel, title, claimed_by, updated_at FROM tasks
       WHERE status = 'claimed' ORDER BY updated_at DESC`
    ),
    // What each agent has not read, counted and listed, is src/unread.js's
    // (0.19.2): `unread_max_id` is the id the operator's "mark read" must
    // advance to, the highest message this agent can see now and NOT the
    // channel's max, so a message that arrives between render and click stays
    // unread; `unread_min_id` is the oldest, which a Needs you row speaks for
    // (oldestWaiting in src/floor.js reads the message by this id).
    // What one desk in a led meeting has not read from the others it is
    // passed mail with (0.17.14, passLeadMail in src/floor.js): a member's
    // from the lead, the lead's from its members. The newest id, how many,
    // and who sent them. A direct message, or a broadcast that reaches it.
    // `@from` is a JSON array of agent ids. `@after` is when the desk's part
    // in this meeting began (room_told.told_at): mail from the same agents
    // before it belongs to earlier meetings or none (0.17.15, QA's Info on
    // 0.17.14: a lead was told of 8 messages from earlier meetings).
    // `@bfrom`: whose broadcasts count, a JSON array too. For most desks
    // it is `@from`; for a former lead it is the present lead alone
    // (0.20.0, passLeadMail).
    unreadFrom: db.prepare(
      `SELECT MAX(m.id) AS id, COUNT(m.id) AS n, group_concat(DISTINCT m.from_agent) AS senders
         FROM agents a
         JOIN messages m
           ON m.channel = a.channel AND m.id > a.poll_cursor
          AND m.created_at >= @after
          AND m.from_agent IN (SELECT value FROM json_each(@from))
          AND (m.to_agent = a.agent OR (m.to_agent IS NULL AND m.from_agent IN (SELECT value FROM json_each(@bfrom))
               AND (m.audience IS NULL OR instr(m.audience, ',' || a.agent || ',') > 0)))
        WHERE a.channel = @channel AND a.agent = @agent`
    ),
    // The oldest thing each agent has not read, and the oldest open task
    // assigned to it and not claimed: what a Needs you row says about a
    // pending nudge (markNeeds in src/floor.js). One row an agent, not the
    // backlog: /api/floor is polled every two seconds by every window.
    oldestUnread: db.prepare(
      `SELECT a.channel, a.agent, m.id, m.from_agent AS "from", m.body, m.created_at
         FROM agents a
         JOIN messages m ON m.id = (
           SELECT MIN(m2.id) FROM messages m2
            WHERE m2.channel = a.channel AND m2.id > a.poll_cursor
              AND (m2.to_agent = a.agent OR (m2.to_agent IS NULL AND m2.from_agent != a.agent AND (m2.audience IS NULL OR instr(m2.audience, ',' || a.agent || ',') > 0))))
        WHERE a.retired_at IS NULL`
    ),
    // Messages by id, for the oldest unread of each agent (unread_min_id).
    messagesByIds: db.prepare(
      `SELECT id, channel, from_agent AS "from", body, created_at FROM messages
        WHERE id IN (SELECT value FROM json_each(?))`
    ),
    oldestAssigned: db.prepare(
      `SELECT t.channel, t.assignee AS agent, t.id, t.title, t.created_by AS "from", t.created_at, n.newest
         FROM tasks t
         JOIN (SELECT channel, assignee, MIN(id) AS oldest, MAX(id) AS newest FROM tasks
                WHERE status = 'open' AND assignee IS NOT NULL GROUP BY channel, assignee) n
           ON n.oldest = t.id`
    ),
    reassignMessage: db.prepare(
      `UPDATE messages SET to_agent = @to WHERE channel = @channel AND id = @id`
    ),
    messageById: db.prepare(
      `SELECT id, channel, from_agent AS "from", to_agent AS "to", body, created_at
         FROM messages WHERE channel = @channel AND id = @id`
    ),
    activity: db.prepare(
      // One row per interesting database write, newest first. `detail` is capped
      // so a huge contract value can't blow up the response.
      // `seq` breaks ties: datetime('now') has one-second resolution, so a task
      // opened and completed in the same second would otherwise sort randomly.
      `WITH feed AS (
         SELECT 'message' AS kind, id AS ref_id, channel, created_at AS ts, 0 AS seq,
                from_agent AS actor, to_agent AS target, NULL AS title,
                substr(body, 1, 2000) AS detail, NULL AS status, NULL AS version
           FROM messages
         UNION ALL
         SELECT 'task.opened', id, channel, created_at, 0,
                created_by, assignee, title, substr(body, 1, 2000), 'open', NULL
           FROM tasks
         UNION ALL
         -- The task's latest transition. A still-open task only earns a row here
         -- if it was touched after creation (i.e. a stale claim auto-reopened).
         SELECT 'task.' || status, id, channel, updated_at, 1,
                COALESCE(claimed_by, created_by), assignee, title, substr(note, 1, 2000), status, NULL
           FROM tasks WHERE status != 'open' OR updated_at > created_at
         UNION ALL
         SELECT 'contract.set', id, channel, updated_at, 0,
                updated_by, NULL, key, substr(value, 1, 2000), NULL, version
           FROM contract_history
         UNION ALL
         -- seq 2 so an operator action sorts after the task/message rows it
         -- caused when both land in the same one-second tick.
         SELECT 'admin.' || action, id, channel, created_at, 2,
                actor, target, action, substr(detail, 1, 2000), NULL, NULL
           FROM admin_events
       )
       SELECT * FROM feed
        WHERE (@channel IS NULL OR channel = @channel)
        ORDER BY ts DESC, seq DESC, ref_id DESC
        LIMIT @limit OFFSET @offset`
    ),

    // ─── The floor ──────────────────────────────────────────────────────────
    upsertSession: db.prepare(
      // Any activity clears `ended_at`: a resumed session is a live session, and
      // leaving the tombstone set would grey out a desk somebody is sitting at.
      // COALESCE on the detail columns because most hook events carry only the
      // common fields, and a Stop must not blank the model a SessionStart knew.
      `INSERT INTO agent_sessions
         (session_id, channel, agent, cwd, transcript, model, permission_mode, git_branch,
          runner, pid, parent_session, effort, updated_at)
       VALUES (@session_id, @channel, @agent, @cwd, @transcript, @model, @permission_mode,
               @git_branch, @runner, @pid, @parent_session, @effort, datetime('now'))
       ON CONFLICT(session_id) DO UPDATE SET
         channel         = excluded.channel,
         agent           = excluded.agent,
         cwd             = COALESCE(excluded.cwd, cwd),
         transcript      = COALESCE(excluded.transcript, transcript),
         model           = COALESCE(excluded.model, model),
         effort          = COALESCE(excluded.effort, effort),
         permission_mode = COALESCE(excluded.permission_mode, permission_mode),
         git_branch      = COALESCE(excluded.git_branch, git_branch),
         runner          = COALESCE(excluded.runner, runner),
         pid             = COALESCE(excluded.pid, pid),
         parent_session  = COALESCE(excluded.parent_session, parent_session),
         ended_at        = NULL,
         updated_at      = datetime('now')`
    ),
    setAwaiting: db.prepare(
      // Re-notifying for the same reason must not restart the clock. The queue is
      // ranked by how long a human has been the blocker, and a permission prompt
      // that re-fires every few seconds would otherwise always look brand new —
      // which is exactly backwards from what the operator needs to see.
      `UPDATE agent_sessions
          SET awaiting_kind    = @kind,
              awaiting_message = @message,
              -- Read only while awaiting_kind is 'error', and every writer of
              -- the kind goes through one of these two statements, so a
              -- code never outlives its error.
              awaiting_code    = @code,
              -- The hook's word on the same failure names no reset, and can
              -- come after the transcript's, which does: it is kept. Also
              -- when no error stands: a turn started into a limit still
              -- ahead keeps the reset and ends the error (limitAhead in
              -- floor.js), and the hook's StopFailure for the refusal then
              -- emptied it until the transcript's record came (OR-88,
              -- service-developer-2's reading).
              awaiting_until   = CASE WHEN @until IS NULL AND @kind = 'error' THEN awaiting_until ELSE @until END,
              -- One prompt announces itself twice under two different names —
              -- PermissionRequest, then a permission_prompt notification about
              -- six seconds later — and counting those as two waits restarted
              -- the clock, so every prompt's age read six seconds short. Same
              -- wait, so same start.
              awaiting_since   = CASE WHEN awaiting_since IS NOT NULL AND (
                                        awaiting_kind = @kind
                                        OR (awaiting_kind IN ('permission_request', 'permission_prompt')
                                            AND @kind IN ('permission_request', 'permission_prompt'))
                                      )
                                      THEN awaiting_since ELSE datetime('now') END,
              updated_at       = datetime('now')
        WHERE session_id = @session_id`
    ),
    clearAwaiting: db.prepare(
      `UPDATE agent_sessions
          SET awaiting_kind = NULL, awaiting_message = NULL, awaiting_since = NULL,
              awaiting_until = CASE WHEN @keep THEN awaiting_until END,
              updated_at = datetime('now')
        WHERE session_id = @session_id`
    ),
    // The chat controls' columns — see the migration above for what each is.
    // Asked-for is set by desk (the newest session is the one the panel shows),
    // confirmed by session (the hook names it) or by desk (a host receipt does
    // not).
    setRequested: db.prepare(
      `UPDATE agent_sessions
          SET model_requested  = CASE WHEN @model IS NULL THEN model_requested ELSE @model END,
              effort_requested = CASE WHEN @effort IS NULL THEN effort_requested ELSE @effort END,
              updated_at = datetime('now')
        WHERE session_id = (SELECT session_id FROM agent_sessions
                             WHERE channel = @channel AND agent = @agent
                             ORDER BY (ended_at IS NULL) DESC, updated_at DESC LIMIT 1)`
    ),
    // By session, for the route: the window's session is the one the host
    // drives (the roster's, on the hosted desk), and with two live sessions on
    // one desk "the newest live" was the other one (QA, PR #32 finding 1).
    setRequestedFor: db.prepare(
      `UPDATE agent_sessions
          SET model_requested  = CASE WHEN @model IS NULL THEN model_requested ELSE @model END,
              effort_requested = CASE WHEN @effort IS NULL THEN effort_requested ELSE @effort END,
              updated_at = datetime('now')
        WHERE session_id = @session_id`
    ),
    setModel: db.prepare(
      `UPDATE agent_sessions
          SET model = @model, model_requested = NULL, updated_at = datetime('now')
        WHERE session_id = @session_id`
    ),
    setEffort: db.prepare(
      `UPDATE agent_sessions
          SET effort = @effort, effort_requested = NULL, updated_at = datetime('now')
        WHERE session_id = @session_id`
    ),
    setDeskEffort: db.prepare(
      `UPDATE agent_sessions
          SET effort = @effort, effort_requested = NULL, updated_at = datetime('now')
        WHERE session_id = (SELECT session_id FROM agent_sessions
                             WHERE channel = @channel AND agent = @agent
                             ORDER BY (ended_at IS NULL) DESC, updated_at DESC LIMIT 1)`
    ),
    setCompacting: db.prepare(
      `UPDATE agent_sessions
          SET compacting_since = datetime('now'), compacting_trigger = @trigger, updated_at = datetime('now')
        WHERE session_id = @session_id`
    ),
    clearCompacting: db.prepare(
      `UPDATE agent_sessions
          SET compacting_since = NULL, compacting_trigger = NULL, updated_at = datetime('now')
        WHERE session_id = @session_id`
    ),
    // No touch of updated_at: clearing a flag on an older row must not make
    // it the desk's newest — measured on the probe, a stale flag on the
    // conversation before a /clear was cleared and the panel flipped to that
    // conversation for a second.
    clearDeskCompacting: db.prepare(
      `UPDATE agent_sessions
          SET compacting_since = NULL, compacting_trigger = NULL
        WHERE channel = @channel AND agent = @agent AND compacting_since IS NOT NULL`
    ),
    // Raise and clear addressed by *desk* rather than by session, for callers
    // that are not the hook — the operator answering a prompt, and the host
    // reporting that an answer never landed.
    //
    // Both target the newest session for the desk, which is exactly the row the
    // floor payload reads. A host event carries no session id of its own and
    // falls back to `hosted_desks.sdk_session_id`, which is set by a different
    // message than the one that created the session row; when those two have not
    // met yet it lands on a placeholder, and an error filed there is an error
    // nobody sees.
    setDeskAwaiting: db.prepare(
      `UPDATE agent_sessions
          SET awaiting_kind    = @kind,
              awaiting_message = @message,
              -- Read only while awaiting_kind is 'error', and every writer of
              -- the kind goes through one of these two statements, so a
              -- code never outlives its error.
              awaiting_code    = @code,
              awaiting_until   = @until,
              -- One prompt announces itself twice under two different names —
              -- PermissionRequest, then a permission_prompt notification about
              -- six seconds later — and counting those as two waits restarted
              -- the clock, so every prompt's age read six seconds short. Same
              -- wait, so same start.
              awaiting_since   = CASE WHEN awaiting_since IS NOT NULL AND (
                                        awaiting_kind = @kind
                                        OR (awaiting_kind IN ('permission_request', 'permission_prompt')
                                            AND @kind IN ('permission_request', 'permission_prompt'))
                                      )
                                      THEN awaiting_since ELSE datetime('now') END,
              updated_at       = datetime('now')
        WHERE session_id = (SELECT session_id FROM agent_sessions
                             WHERE channel = @channel AND agent = @agent
                             ORDER BY (ended_at IS NULL) DESC, updated_at DESC LIMIT 1)`
    ),
    clearDeskAwaiting: db.prepare(
      `UPDATE agent_sessions
          SET awaiting_kind = NULL, awaiting_message = NULL, awaiting_since = NULL, awaiting_until = NULL,
              updated_at = datetime('now')
        WHERE session_id = (SELECT session_id FROM agent_sessions
                             WHERE channel = @channel AND agent = @agent
                             ORDER BY (ended_at IS NULL) DESC, updated_at DESC LIMIT 1)`
    ),
    // An error only: a turn that starts ends the error before it, and never
    // a prompt that stands (the `state` case in src/floor.js).
    // On every row of the desk, not only its newest (0.19.7, item 1). An
    // error is filed on the newest live row, and during a restart that can
    // be an older row nothing ever ended (a host's, from before the hook
    // rows). A turn then ended it only on the new session's row, and the
    // floor, which falls back to the newest live row while the pinned one
    // has ended, showed it again at every restart after: measured on
    // costmo's board, a work_lost from 2026-12-16 standing again 48 h later
    // on session 8d1d32b5 after eight newer sessions. Only the newest row's
    // clock moves, as before: an older row touched now would become the
    // newest live row, the one the floor falls back to and the next error
    // is filed on.
    clearDeskError: db.prepare(
      `UPDATE agent_sessions
          SET awaiting_kind = NULL, awaiting_message = NULL, awaiting_since = NULL,
              updated_at = CASE WHEN session_id = (SELECT session_id FROM agent_sessions
                                                     WHERE channel = @channel AND agent = @agent
                                                     ORDER BY (ended_at IS NULL) DESC, updated_at DESC LIMIT 1)
                                THEN datetime('now') ELSE updated_at END
        WHERE awaiting_kind = 'error' AND channel = @channel AND agent = @agent`
    ),
    // The limit a desk stood on, on every row of the desk, an ended one
    // included (endSession keeps it): run with clearDeskError.
    clearDeskLimit: db.prepare(
      `UPDATE agent_sessions SET awaiting_until = NULL WHERE awaiting_until IS NOT NULL AND channel = @channel AND agent = @agent`
    ),
    // Desks on a usage limit, by when it resets. The desk's, not one row's:
    // an older conversation nothing ever ended outranks the limited one once
    // that has ended (floorSessions), and hid its reset (desktop-dev's walk
    // of tree 4: two desks started into their limit).
    deskLimits: db.prepare(
      `SELECT channel, agent, MAX(awaiting_until) AS awaiting_until FROM agent_sessions
        WHERE awaiting_until IS NOT NULL GROUP BY channel, agent`
    ),
    endSession: db.prepare(
      `UPDATE agent_sessions
          SET ended_at = datetime('now'), awaiting_kind = NULL, awaiting_message = NULL,
              awaiting_since = NULL, compacting_since = NULL, compacting_trigger = NULL,
              updated_at = datetime('now')
        WHERE session_id = @session_id`
    ),
    // The desk's last ended session: what a /clear carries forward. The
    // window keeps its process, and with it the model and effort it had
    // (measured on the probe: the first reply after /clear named the model
    // picked for the session before it).
    lastEndedSession: db.prepare(
      `SELECT session_id, model, effort, awaiting_until FROM agent_sessions
        WHERE channel = ? AND agent = ? AND ended_at IS NOT NULL
        ORDER BY ended_at DESC, updated_at DESC LIMIT 1`
    ),
    setDeskModel: db.prepare(
      `UPDATE agent_sessions
          SET model = @model, model_requested = NULL, updated_at = datetime('now')
        WHERE session_id = (SELECT session_id FROM agent_sessions
                             WHERE channel = @channel AND agent = @agent
                             ORDER BY (ended_at IS NULL) DESC, updated_at DESC LIMIT 1)`
    ),
    insertTurn: db.prepare(
      `INSERT INTO turns (channel, agent, session_id, role, text, tool_name, via, code)
       VALUES (@channel, @agent, @session_id, @role, @text, @tool_name, @via, @code)`
    ),
    // Keyed by channel+agent rather than session: a resumed session gets a new
    // session_id but it is the same desk, and a chat panel that emptied itself
    // every time somebody ran /resume would be worse than no chat panel.
    recentTurns: db.prepare(
      // Optionally one conversation only. A desk can have more than one session
      // on it, and the panel should show the one you are in. `sessions` is a
      // JSON array rather than one id because a conversation can span ids: a
      // fork carries its parent's history, and the two read as one.
      //
      // `before` is always a number (the wrapper passes the largest id when
      // none is asked): `(@before IS NULL OR id < @before)` kept SQLite from
      // using the index's range on id, so a page back walked every turn newer
      // than it (QA's review of #72: 39 ms on a 300,000-turn desk;
      // 15.65 ms -> 0.08 ms on a synthetic one, 0.17.3).
      `SELECT id, session_id, role, text, tool_name, via, code, created_at
         FROM turns
        WHERE channel = @channel AND agent = @agent AND id > @since
          AND id < @before
          AND (@sessions IS NULL OR session_id IN (SELECT value FROM json_each(@sessions)))
          AND (@hide IS NULL OR role <> 'context' OR tool_name IS NULL OR tool_name NOT IN (SELECT value FROM json_each(@hide)))
        ORDER BY id DESC
        LIMIT @limit`
    ),
    // The same, for a member of a reopened meeting: the stretches it was at its
    // own desk left out (meetingGap in src/floor.js; inMeetingGap is this rule
    // for one turn). In the query and not read past in pages: an agent can say
    // any number of things between an End and a Reopen, and a short page is
    // how a reader knows it has reached the start (QA, 0.19.2).
    turnsOutsideGaps: db.prepare(
      `SELECT id, session_id, role, text, tool_name, via, code, created_at
         FROM turns
        WHERE channel = @channel AND agent = @agent AND id > @since AND id < @before
          AND NOT EXISTS (SELECT 1 FROM json_each(@gaps) g
                WHERE turns.id <= json_extract(g.value, '$.to')
                  AND julianday(turns.created_at) > julianday(json_extract(g.value, '$.from')))
          AND (@hide IS NULL OR role <> 'context' OR tool_name IS NULL OR tool_name NOT IN (SELECT value FROM json_each(@hide)))
        ORDER BY id DESC
        LIMIT @limit`
    ),
    // The newest reopen a host said finished, in the window openReopens
    // reads: its line of reopens still moving (settleResumes).
    lastReopenDone: db.prepare(
      `SELECT MAX(done_at) AS at FROM host_outbox
        WHERE host_id = ? AND kind = 'reopen' AND done_at IS NOT NULL AND done_at >= datetime('now', '-10 minutes')`
    ),
    openReopens: db.prepare(
      `SELECT COUNT(*) AS n FROM host_outbox
        WHERE channel = ? AND agent = ? AND kind = 'reopen' AND done_at IS NULL AND created_at >= datetime('now', '-10 minutes')`
    ),
    reopensOwed: db.prepare(
      `SELECT DISTINCT channel, agent FROM host_outbox
        WHERE kind = 'reopen' AND done_at IS NULL AND created_at >= datetime('now', '-10 minutes')`
    ),
    floorSessions: db.prepare(
      `SELECT session_id, channel, agent, cwd, transcript, model, permission_mode, git_branch,
              runner, pid, parent_session, effort, model_requested, effort_requested,
              compacting_since, compacting_trigger,
              awaiting_kind, awaiting_message, awaiting_code, awaiting_until, awaiting_since, ended_at, started_at, updated_at
         FROM agent_sessions
        -- A live session outranks an ended one whatever the clock says. A
        -- /clear ends one session and starts the next in the same second,
        -- and on updated_at alone the two tied — the board showed the old
        -- row's compacting flag or the new row's empty model depending on
        -- which won (costmo, qa-probe/scratch, 2026-11-03).
        ORDER BY (ended_at IS NULL) DESC, updated_at DESC`
    ),
    getSession: db.prepare(
      `SELECT session_id, channel, agent, cwd, runner, pid, parent_session,
              awaiting_kind, ended_at, updated_at
         FROM agent_sessions WHERE session_id = ?`
    ),
    // Windows open on a desk, newest first — the candidates to drive it.
    liveHookSessions: db.prepare(
      `SELECT session_id, cwd, pid, awaiting_kind, ended_at, updated_at
         FROM agent_sessions
        WHERE channel = ? AND agent = ? AND runner = 'hook' AND ended_at IS NULL
        ORDER BY updated_at DESC`
    ),
    turnsInSessions: db.prepare(
      `SELECT COUNT(*) AS n, MAX(created_at) AS last_at FROM turns
        WHERE channel = ? AND agent = ? AND session_id IN (SELECT value FROM json_each(?))`
    ),
    // Which conversations the board has heard at all, for the session picker
    // to say "known" — a reopen of one of these joins at the end rather than
    // replaying a tail the panel already shows.
    sessionsWithTurns: db.prepare(`SELECT DISTINCT session_id FROM turns WHERE channel = ? AND agent = ?`),
    // The newest turn carrying text, per desk — what the avatar's bubble says.
    lastTurns: db.prepare(
      `SELECT t.channel, t.agent, t.role, t.text, t.tool_name, t.via, t.code, t.created_at, t.id
         FROM turns t
         JOIN (SELECT channel, agent, MAX(id) AS id
                 FROM turns WHERE text IS NOT NULL AND text != ''
                GROUP BY channel, agent) last
           ON last.channel = t.channel AND last.agent = t.agent AND last.id = t.id`
    ),
    turnCounts: db.prepare(`SELECT channel, agent, COUNT(*) AS n FROM turns GROUP BY channel, agent`),
    /* The last thing an agent SAID or THOUGHT, and the last few things it DID —
       the floor's thought bubble draws the first, its monitor types the second.
       Thinking counts (2026-09-03, at the operator's ask): a thought bubble is
       where a thought belongs, and between replies it is the one line that says
       what the desk is doing. A desk that
       reads "Bash: grep -rn ..." tells an operator what a tool call looked like,
       which is the one thing the chat panel behind it already shows in full;
       what it cannot get anywhere else at a glance is what the agent is telling
       them.

       Per desk, not per table, and that is the point. Both started as one query
       over every turn: a MAX(id) GROUP BY for the message, a ROW_NUMBER() window
       for the commands. Correct, and measured at 80k turns they cost 18ms and
       52ms *per call* — on a payload every open browser polls every two seconds,
       against a table that only grows. Driven off idx_turns_agent one desk at a
       time the same work is 0.15ms and 0.23ms for twenty desks. A seek per desk
       beats a scan per poll. */
    deskLastMessage: db.prepare(
      `SELECT id, text, created_at, session_id
         FROM turns
        WHERE channel = ? AND agent = ? AND role IN ('assistant', 'thinking')
          AND text IS NOT NULL AND text != ''
        ORDER BY id DESC LIMIT 1`
    ),
    deskCommands: db.prepare(
      `SELECT id, text
         FROM turns
        WHERE channel = ? AND agent = ? AND role = 'tool'
          AND text IS NOT NULL AND text != ''
        ORDER BY id DESC LIMIT ?`
    ),
    /* The newest thing the operator said, whoever they said it through — the
       floor's compose box, the bell, or the keyboard at the window itself.
       Compared against deskLastMessage to answer one question: has the agent
       said anything since it was spoken to? Same seek off idx_turns_agent as
       its two neighbours, for the reason written above them.

       `[Request interrupted by user]` is filed as a user turn, but Claude Code
       writes it, not the operator — so counting it would put "Thinking…" in the
       bubble at the exact moment the operator stopped the agent thinking, which
       is the stale-bubble problem this query exists to fix, inverted. The
       bracket has to close for the line to be only the marker: interrupting by
       typing leaves the marker with the real message after it, and that one IS
       the operator speaking. */
    /* The text comes back as well as the id. Both callers want a different half
       of the same row: the queue asks "has this desk been spoken to since it
       last spoke", which is an id comparison, and the delivery note asks "is
       the message I am about to say is queued already in the conversation",
       which can only be answered by the words. */
    // The same two, in one conversation (QA's #86 Low 2: the bubble of a
    // conversation resumed from History is its own last line).
    deskLastMessageIn: db.prepare(
      `SELECT id, text, created_at, session_id
         FROM turns
        WHERE channel = ? AND agent = ? AND session_id = ? AND role IN ('assistant', 'thinking')
          AND text IS NOT NULL AND text != ''
        ORDER BY id DESC LIMIT 1`
    ),
    deskLastUserTurnIn: db.prepare(
      `SELECT id, text, created_at, session_id
         FROM turns
        WHERE channel = ? AND agent = ? AND session_id = ? AND role = 'user'
          AND NOT (text LIKE '[Request interrupted%' AND text LIKE '%]')
        ORDER BY id DESC LIMIT 1`
    ),
    deskLastUserTurn: db.prepare(
      `SELECT id, text, created_at, session_id
         FROM turns
        WHERE channel = ? AND agent = ? AND role = 'user'
          AND NOT (text LIKE '[Request interrupted%' AND text LIKE '%]')
        ORDER BY id DESC LIMIT 1`
    ),
    /* The newest turn of any kind, for the one caller that needs a single
       desk's rather than every desk's — see lastTurns above for the bulk form.
       Same shape, same "a turn with no text is not a turn" rule. */
    deskLastTurn: db.prepare(
      `SELECT id, role, tool_name, via, created_at
         FROM turns
        WHERE channel = ? AND agent = ? AND text IS NOT NULL AND text != ''
        ORDER BY id DESC LIMIT 1`
    ),
    listPersonas: db.prepare(
      `SELECT p.channel, p.agent, n.persona AS persona, p.seat
         FROM personas p LEFT JOIN agent_profile n ON n.agent = p.agent`
    ),
    seatsInChannel: db.prepare(`SELECT agent, seat FROM personas WHERE channel = ?`),
    getPersona: db.prepare(
      `SELECT n.persona AS persona, p.seat
         FROM personas p LEFT JOIN agent_profile n ON n.agent = p.agent
        WHERE p.channel = ? AND p.agent = ?`
    ),
    upsertSeat: db.prepare(
      `INSERT INTO personas (channel, agent, seat)
       VALUES (@channel, @agent, @seat)
       ON CONFLICT(channel, agent) DO UPDATE SET
         seat        = COALESCE(excluded.seat, seat),
         assigned_at = datetime('now')`
    ),
    getName: db.prepare(`SELECT persona FROM agent_profile WHERE agent = ?`),
    // The name-shaped twin of setShirtIfUnset: fills a blank, never overwrites.
    setNameIfUnset: db.prepare(
      `INSERT INTO agent_profile (agent, persona) VALUES (@agent, @persona)
       ON CONFLICT(agent) DO UPDATE SET
         persona = COALESCE(persona, excluded.persona), updated_at = datetime('now')`
    ),
    listProfiles: db.prepare(`SELECT agent, persona, gender, shirt, hair, skin FROM agent_profile`),
    // The agent that last worked in each folder (Take a desk's suggestion,
    // lastAgents below). A subagent's session and a second session are left
    // out: neither is a name anybody chose for the folder. SQLite's bare
    // columns with MAX() come from the row that holds the maximum.
    lastAgentsByCwd: db.prepare(
      `SELECT s.cwd, s.channel, s.agent, MAX(s.updated_at) AS at FROM agent_sessions s
        WHERE s.cwd IS NOT NULL AND s.cwd <> '' AND s.parent_session IS NULL
          AND NOT EXISTS (SELECT 1 FROM desk_twins w WHERE w.channel = s.channel AND w.agent = s.agent)
        GROUP BY s.cwd`
    ),
    // A desk's own last conversation in one folder (D2, 0.19.9): what a take
    // of the same names there resumes.
    lastSessionAt: db.prepare(
      `SELECT session_id FROM agent_sessions
        WHERE channel = ? AND agent = ? AND parent_session IS NULL AND (cwd = ? OR rtrim(cwd, '/\\') = rtrim(?, '/\\'))
        ORDER BY updated_at DESC, started_at DESC LIMIT 1`
    ),
    // Whether an agent has had a desk on any floor (noFaceYet in
    // src/floor.js): one a host has now, or one the audit remembers.
    everSeated: db.prepare(
      `SELECT 1 FROM hosted_desks WHERE agent = @agent
       UNION ALL SELECT 1 FROM admin_events WHERE target = @agent AND action IN ('desk.take', 'desk.bound', 'desk.moved')
       LIMIT 1`
    ),
    getShirt: db.prepare(`SELECT shirt FROM agent_profile WHERE agent = ?`),
    setShirtIfUnset: db.prepare(
      `INSERT INTO agent_profile (agent, shirt) VALUES (@agent, @shirt)
       ON CONFLICT(agent) DO UPDATE SET shirt = COALESCE(shirt, excluded.shirt)`
    ),
    // One row per agent, every channel at once. COALESCE so setting one field
    // never silently clears another: the caller passes NULL for "leave it".
    upsertProfile: db.prepare(
      `INSERT INTO agent_profile (agent, persona, gender, shirt, hair, skin)
       VALUES (@agent, @persona, @gender, @shirt, @hair, @skin)
       ON CONFLICT(agent) DO UPDATE SET
         persona    = COALESCE(@persona, persona),
         gender     = COALESCE(@gender, gender),
         shirt      = COALESCE(@shirt, shirt),
         hair       = COALESCE(@hair, hair),
         skin       = COALESCE(@skin, skin),
         updated_at = datetime('now')`
    ),
    // Turns would otherwise grow without bound: this is full conversation text
    // arriving at every turn boundary from every window on the network. Trimmed
    // to the newest N per desk, which is more than the live tail can show.
    pruneTurns: db.prepare(
      `DELETE FROM turns
        WHERE id IN (
          SELECT id FROM (
            SELECT id, ROW_NUMBER() OVER (PARTITION BY channel, agent ORDER BY id DESC) AS rn
              FROM turns
          ) WHERE rn > @keep
        )`
    ),

    // ─── Hosting ────────────────────────────────────────────────────────────
    upsertHost: db.prepare(
      `INSERT INTO hosts (host_id, name, tmux_session, seats, uploads, reconnects, signins, signed_out, last_seen)
       VALUES (@host_id, @name, @tmux_session, @seats, @uploads, @reconnects, @signins, @signed_out, datetime('now'))
       ON CONFLICT(host_id) DO UPDATE SET
         name = excluded.name, tmux_session = excluded.tmux_session, seats = excluded.seats,
         uploads = excluded.uploads, reconnects = excluded.reconnects, signins = excluded.signins,
         signed_out = excluded.signed_out, refused = NULL, last_seen = datetime('now')`
    ),
    setHostRefused: db.prepare(`UPDATE hosts SET refused = ? WHERE host_id = ?`),
    touchHost: db.prepare(`UPDATE hosts SET last_seen = datetime('now') WHERE host_id = ?`),
    listHosts: db.prepare(`SELECT host_id, name, tmux_session, seats, uploads, signins, signed_out, teams, registered_at, last_seen, operator, operator_name FROM hosts ORDER BY name`),
    hostUploads: db.prepare(`SELECT uploads FROM hosts WHERE host_id = ?`),
    hostReconnects: db.prepare(`SELECT reconnects FROM hosts WHERE host_id = ?`),
    hostTeams: db.prepare(`SELECT teams FROM hosts WHERE host_id = ?`),
    hostRenames: db.prepare(`SELECT renames FROM hosts WHERE host_id = ?`),
    setHostRenames: db.prepare(`UPDATE hosts SET renames = ? WHERE host_id = ?`),
    hostBefore: db.prepare(`SELECT notes_before FROM hosts WHERE host_id = ?`),
    setHostBefore: db.prepare(`UPDATE hosts SET notes_before = ? WHERE host_id = ?`),
    setHostTeams: db.prepare(`UPDATE hosts SET teams = ? WHERE host_id = ?`),
    upsertHostedDesk: db.prepare(
      // Re-registering brings a desk back from offline; the session id it had
      // is deliberately left alone so the host can resume it.
      // scope is kept when a registration does not name one — an older host
      // sends none — rather than blanked.
      `INSERT INTO hosted_desks (channel, agent, host_id, cwd, window_id, outside_pid, window_open, holders, scope, state, updated_at)
       VALUES (@channel, @agent, @host_id, @cwd, @window_id, @outside_pid, @window_open, @holders, @scope, 'idle', datetime('now'))
       ON CONFLICT(channel, agent) DO UPDATE SET
         host_id = excluded.host_id, cwd = excluded.cwd,
         window_id = excluded.window_id, outside_pid = excluded.outside_pid,
         window_open = excluded.window_open, holders = excluded.holders,
         scope = COALESCE(excluded.scope, hosted_desks.scope),
         -- A host that says each desk's turn again (turn_state, 0.17.7)
         -- keeps what the board has, offline aside; one from before is
         -- reset to idle as it always was, with nothing to put it back.
         state = CASE WHEN @keep_state = 1 AND hosted_desks.state IS NOT NULL AND hosted_desks.state != 'offline' THEN hosted_desks.state ELSE 'idle' END,
         updated_at = datetime('now')`
    ),
    setHostedHolder: db.prepare(
      // Only who is holding the desk. Deliberately not the upsert: that resets
      // state to 'idle', and the holder changes while a turn is running.
      `UPDATE hosted_desks SET window_id = @window_id, outside_pid = @outside_pid,
              window_open = @window_open, holders = @holders, clients = @clients,
              updated_at = datetime('now')
        WHERE channel = @channel AND agent = @agent`
    ),
    setHostedSession: db.prepare(
      // Whichever conversation is live in that repo right now. It changes when
      // the person there starts a new one, and that is not an event to
      // negotiate — it is simply the conversation now.
      `UPDATE hosted_desks SET sdk_session_id = @sdk_session_id, updated_at = datetime('now')
        WHERE channel = @channel AND agent = @agent`
    ),
    setHostedState: db.prepare(
      `UPDATE hosted_desks SET state = @state, updated_at = datetime('now')
        WHERE channel = @channel AND agent = @agent`
    ),
    setHostState: db.prepare(
      `UPDATE hosted_desks SET state = @state, updated_at = datetime('now') WHERE host_id = @host_id`
    ),
    listHostedDesks: db.prepare(
      `SELECT d.channel, d.agent, d.host_id, d.cwd, d.sdk_session_id, d.state, d.updated_at,
              d.window_id, d.outside_pid, d.window_open, d.holders, d.clients, d.scope,
              h.name AS host_name, h.last_seen AS host_seen, h.tmux_session AS host_tmux,
              h.signins AS host_signins, h.signed_out AS host_signed_out, h.refused AS host_refused,
              h.operator AS host_operator, h.operator_name AS host_operator_name,
              h.turns AS host_turns
         FROM hosted_desks d
         LEFT JOIN hosts h ON h.host_id = d.host_id`
    ),
    hostedDesk: db.prepare(
      `SELECT d.channel, d.agent, d.host_id, d.cwd, d.sdk_session_id, d.state, d.updated_at,
              d.window_id, d.outside_pid, d.window_open, d.holders, d.clients, d.scope,
              h.name AS host_name, h.last_seen AS host_seen, h.tmux_session AS host_tmux,
              h.signins AS host_signins, h.signed_out AS host_signed_out, h.refused AS host_refused, h.turns AS host_turns
         FROM hosted_desks d
         LEFT JOIN hosts h ON h.host_id = d.host_id
        WHERE d.channel = ? AND d.agent = ?`
    ),
    enqueueHostWork: db.prepare(
      `INSERT INTO host_outbox (host_id, channel, agent, kind, payload)
       VALUES (@host_id, @channel, @agent, @kind, @payload)`
    ),
    pendingHostWork: db.prepare(
      `SELECT id, channel, agent, kind, payload, created_at FROM host_outbox
        WHERE host_id = ? AND taken_at IS NULL ORDER BY id`
    ),
    markWorkTaken: db.prepare(`UPDATE host_outbox SET taken_at = datetime('now'), boot = ? WHERE id = ?`),
    markWorkDone: db.prepare(`UPDATE host_outbox SET done_at = datetime('now') WHERE id = ? AND host_id = ? AND done_at IS NULL`),
    releaseWork: db.prepare(`UPDATE host_outbox SET taken_at = NULL, boot = NULL WHERE id = ? AND host_id = ? AND boot = ? AND done_at IS NULL`),
    workItem: db.prepare(`SELECT id, channel, agent, kind, payload, created_at FROM host_outbox WHERE id = ? AND host_id = ?`),
    notesWork: db.prepare(
      `SELECT o.id, o.channel, o.agent, o.kind, o.payload, o.created_at FROM host_outbox o
        JOIN host_outbox x ON x.id = ? AND x.host_id = o.host_id AND x.channel = o.channel AND x.agent = o.agent
       WHERE o.kind = 'chat' AND o.payload LIKE '%"before_was"%' ORDER BY o.id`
    ),
    markNotesLost: db.prepare(`UPDATE host_outbox SET payload = json_set(payload, '$.before_lost', json('true')) WHERE id = ?`),
    unfinishedWork: db.prepare(
      `SELECT id, channel, agent, kind, payload, created_at FROM host_outbox
        WHERE host_id = ? AND taken_at IS NOT NULL AND done_at IS NULL AND boot IS NOT NULL AND boot <> ? ORDER BY id`
    ),
    pruneHostWork: db.prepare(
      `DELETE FROM host_outbox WHERE taken_at IS NOT NULL AND taken_at < datetime('now', '-1 day')`
    ),
    rekeyTurns: db.prepare(
      `UPDATE turns SET session_id = @to WHERE channel = @channel AND agent = @agent AND session_id = @from`
    ),
    deleteSession: db.prepare(`DELETE FROM agent_sessions WHERE session_id = ?`),
  };

  /**
   * Delete every trace of a channel. A channel isn't a row anywhere — it's a key
   * shared across many tables (see listAllChannels) — so this has to sweep all of
   * them, in one transaction, or a half-deleted channel keeps reappearing from
   * whichever table still holds it. The floor tables are swept too: deleting a
   * channel and leaving its conversations behind would be the worst of both, a
   * board that forgets and a transcript store that doesn't.
   *
   * `admin_events` is deliberately NOT swept. It records what the operator did
   * rather than what the channel contained, and an audit trail you can erase by
   * deleting the thing it describes is not an audit trail. Keeping it costs
   * nothing on the board either: listAllChannels doesn't read this table, so the
   * channel still disappears — the log just goes on remembering you deleted it.
   */
  const unseat = db.transaction((channel, agent) => {
    db.prepare('DELETE FROM personas WHERE channel = ? AND agent = ?').run(channel, agent);
    db.prepare('DELETE FROM hosted_desks WHERE channel = ? AND agent = ?').run(channel, agent);
    // A desk put away by hand (issue #20) is a flag on this seat, and the
    // seat ends here — so does the flag. Left behind, it was found again by
    // the next desk of the same name on this floor (a move back), which
    // arrived hidden with no row saying why (QA, PR #30). The caller logs
    // the restore; this keeps the row from outliving the seat.
    db.prepare('DELETE FROM desk_flags WHERE channel = ? AND agent = ?').run(channel, agent);
    // Auto-nudge is the seat's too (issue #71: off when a desk moves or leaves).
    // Said in the activity feed when it was on (QA, #75 F4: the contract says
    // "turned off by the board … moves or leaves. Audited.", and a hide, an
    // archive and the route each wrote a row while this wrote none).
    const ap = db.prepare('SELECT on_at FROM desk_autopilot WHERE channel = ? AND agent = ?').get(channel, agent);
    db.prepare('DELETE FROM desk_autopilot WHERE channel = ? AND agent = ?').run(channel, agent);
    if (ap?.on_at) logAdmin(channel, 'autopilot.off', { actor: 'the board', target: agent, detail: 'turned off: its desk left this floor' });
  });

  /* ---------- buildings ---------- */

  const BUILDING_NAME_MAX = 60;
  function listBuildings() {
    return db.prepare('SELECT id, name, is_default, created_at FROM buildings ORDER BY is_default DESC, created_at, id').all()
      .map((b) => ({ id: b.id, name: b.name, default: b.is_default === 1, created_at: b.created_at }));
  }
  function floorBuildings(channels = q.listAllChannels.all().map((r) => r.channel)) {
    const known = new Set(db.prepare('SELECT id FROM buildings').all().map((r) => r.id));
    const def = ensureDefaultBuilding(db);
    const own = new Map(db.prepare('SELECT channel, building_id FROM channel_flags WHERE building_id IS NOT NULL').all()
      .map((r) => [r.channel, r.building_id]));
    const out = new Map();
    for (const c of channels) {
      const b = own.get(c);
      out.set(c, b && known.has(b) ? b : def);
    }
    return out;
  }
  /** A name an operator typed: trimmed, one line, not empty, not too long, not taken. */
  function buildingNameError(name, exceptId = null) {
    if (typeof name !== 'string' || !name.trim()) return 'A building needs a name.';
    if (/[\r\n]/.test(name)) return 'A building name is one line.';
    if (name.trim().length > BUILDING_NAME_MAX) return `A building name is at most ${BUILDING_NAME_MAX} characters.`;
    const taken = db.prepare('SELECT id, name FROM buildings WHERE name = ? COLLATE NOCASE').get(name.trim());
    if (taken && taken.id !== exceptId) return `There is already a building called "${taken.name}".`;
    return null;
  }
  const createBuilding = db.transaction((name, by = 'operator') => {
    const error = buildingNameError(name);
    if (error) return { error, code: 'bad_name' };
    const id = newBuildingId();
    db.prepare('INSERT INTO buildings (id, name, is_default) VALUES (?, ?, 0)').run(id, name.trim());
    logAdmin(SERVER_CHANNEL, 'building.create', { actor: by, target: id, detail: `made building "${name.trim()}"` });
    return { id, name: name.trim() };
  });
  const renameBuilding = db.transaction((id, name, by = 'operator') => {
    const was = db.prepare('SELECT name FROM buildings WHERE id = ?').get(id);
    if (!was) return { error: 'No such building.', code: 'no_building' };
    const error = buildingNameError(name, id);
    if (error) return { error, code: 'bad_name' };
    if (was.name === name.trim()) return { id, name: was.name };
    db.prepare('UPDATE buildings SET name = ? WHERE id = ?').run(name.trim(), id);
    logAdmin(SERVER_CHANNEL, 'building.rename', { actor: by, target: id, detail: `renamed "${was.name}" to "${name.trim()}"` });
    return { id, name: name.trim() };
  });
  /**
   * Only an empty building goes, and never the default: a floor is always in
   * a building, and deleting one with floors would have to choose where they
   * go, which is the operator's choice to make by moving them first. An
   * archived floor counts, since it is still the building's.
   */
  const deleteBuilding = db.transaction((id, by = 'operator') => {
    const b = db.prepare('SELECT name, is_default FROM buildings WHERE id = ?').get(id);
    if (!b) return { error: 'No such building.', code: 'no_building' };
    if (b.is_default) return { error: `"${b.name}" is the default building, where every new floor arrives, so it cannot be deleted. Rename it instead.`, code: 'default_building' };
    const floors = [...floorBuildings()].filter(([, bid]) => bid === id).map(([c]) => c);
    if (floors.length) return { error: `"${b.name}" still has ${floors.length} floor${floors.length === 1 ? '' : 's'} (${floors.join(', ')}). Move them to another building first.`, code: 'building_not_empty', floors };
    db.prepare('DELETE FROM buildings WHERE id = ?').run(id);
    db.prepare('UPDATE channel_flags SET building_id = NULL WHERE building_id = ?').run(id);
    logAdmin(SERVER_CHANNEL, 'building.delete', { actor: by, target: id, detail: `deleted building "${b.name}"` });
    return { id, deleted: true };
  });
  /**
   * Which building new floors arrive in (costmo, 2026-11-27: the default is
   * a checkmark that can be moved). A floor with no building of its own is
   * in the default, so moving the default alone would carry every such
   * floor with it, a move nobody asked for. So each floor that is in the
   * old default now is written into it by name first, and only floors that
   * arrive after the change land in the new one.
   */
  const setDefaultBuilding = db.transaction((id, by = 'operator') => {
    const b = db.prepare('SELECT name, is_default FROM buildings WHERE id = ?').get(id);
    if (!b) return { error: 'No such building.', code: 'no_building' };
    if (b.is_default) return { id, name: b.name, moved: false };
    const old = ensureDefaultBuilding(db);
    const pin = db.prepare(`INSERT INTO channel_flags (channel, building_id) VALUES (?, ?)
                ON CONFLICT(channel) DO UPDATE SET building_id = excluded.building_id`);
    for (const [channel, bid] of floorBuildings()) if (bid === old) pin.run(channel, old);
    db.prepare('UPDATE buildings SET is_default = 0 WHERE is_default = 1').run();
    db.prepare('UPDATE buildings SET is_default = 1 WHERE id = ?').run(id);
    logAdmin(SERVER_CHANNEL, 'building.default', { actor: by, target: id, detail: `made "${b.name}" the default building` });
    return { id, name: b.name, moved: true };
  });
  /**
   * A floor made on purpose, by New team (Team templates): it is on the
   * board from this moment, with nobody on it, under the title the person
   * typed and in the building given (or the default). A floor that is
   * already here keeps what it has; only a title is added if it has none.
   */
  const makeFloor = db.transaction((channel, { title = null, building = null, by = 'operator' } = {}) => {
    const had = db.prepare('SELECT made_at, title FROM channel_flags WHERE channel = ?').get(channel);
    db.prepare(`INSERT INTO channel_flags (channel, title, made_at) VALUES (?, ?, datetime('now'))
                ON CONFLICT(channel) DO UPDATE SET made_at = COALESCE(made_at, excluded.made_at),
                  title = COALESCE(title, excluded.title)`).run(channel, title);
    if (building && db.prepare('SELECT 1 FROM buildings WHERE id = ?').get(building)) {
      db.prepare('UPDATE channel_flags SET building_id = ? WHERE channel = ?').run(building, channel);
    }
    if (!had?.made_at) logAdmin(channel, 'floor.made', { actor: by, target: channel, detail: title ? `made as "${title}"` : 'made' });
    return { channel, title: had?.title ?? title };
  });
  /**
   * A team's floor whose start came to nothing, taken back (0.17.11 walk,
   * F4: a team folder the host could not make left an empty floor with no
   * words). Only a floor made on purpose, and only while nothing has
   * happened on it: no message, task, contract, seated desk, conversation,
   * turn or meeting. Anything there and it is left alone, with null: what
   * somebody has started is never deleted behind them. The audit keeps its
   * rows, so what was made and taken back is still read.
   */
  const unmakeFloor = db.transaction((channel, by = 'operator') => {
    if (!db.prepare('SELECT made_at FROM channel_flags WHERE channel = ?').get(channel)?.made_at) return null;
    for (const table of ['messages', 'tasks', 'contracts', 'hosted_desks', 'agent_sessions', 'turns', 'meeting_rooms', 'desk_twins']) {
      if (db.prepare(`SELECT 1 FROM ${table} WHERE channel = ? LIMIT 1`).get(channel)) return null;
    }
    return purgeChannel(channel, by);
  });
  /** A floor's display title; empty or null clears it, and the id shows. */
  const setFloorTitle = db.transaction((channel, title, by = 'operator') => {
    const t = typeof title === 'string' && title.trim() ? title.trim() : null;
    db.prepare(`INSERT INTO channel_flags (channel, title) VALUES (?, ?)
                ON CONFLICT(channel) DO UPDATE SET title = excluded.title`).run(channel, t);
    logAdmin(channel, 'floor.title', { actor: by, target: channel, detail: t ? `titled "${t}"` : 'title cleared' });
    return { channel, title: t };
  });
  const setFloorBuilding = db.transaction((channel, id, by = 'operator') => {
    const b = db.prepare('SELECT name, is_default FROM buildings WHERE id = ?').get(id);
    if (!b) return { error: 'No such building.', code: 'no_building' };
    const from = floorBuildings([channel]).get(channel);
    db.prepare(`INSERT INTO channel_flags (channel, building_id) VALUES (?, ?)
                ON CONFLICT(channel) DO UPDATE SET building_id = excluded.building_id`).run(channel, id);
    if (from !== id) logAdmin(channel, 'floor.building', { actor: by, target: channel, detail: `moved to building "${b.name}"` });
    return { channel, building: id, moved: from !== id };
  });
  /**
   * An operator action's audit row. Done from a page relayed through the
   * service (src/relay.js), the actor is the person the service signed in,
   * not the literal `operator`: the board can no longer assume whoever
   * acted was at this machine's keyboard.
   */
  function logAdmin(channel, action, { actor = 'operator', target = null, detail = null } = {}) {
    const remote = actor === 'operator' ? relayedBy() : null;
    if (remote) actor = `${remote.name} (remote)`;
    return n(q.insertAdminEvent.run({ channel, action, actor, target, detail }).lastInsertRowid);
  }

  const purgeChannel = db.transaction((channel, by) => {
    const counts = {};
    for (const table of ['messages', 'tasks', 'contracts', 'contract_history', 'agents',
      'channel_flags', 'desk_flags', 'agent_sessions', 'turns', 'personas', 'hosted_desks', 'host_outbox', 'meeting_rooms', 'desk_twins', 'room_told', 'session_told', 'desk_operators', 'desk_autopilot']) {
      counts[table] = db.prepare(`DELETE FROM ${table} WHERE channel = ?`).run(channel).changes;
    }
    // The floor's work record goes with it. Not in the list above: its
    // count would be a new word in the audit row of every floor deleted,
    // on a board that has never had a reader too.
    db.prepare('DELETE FROM work_spans WHERE channel = ?').run(channel);
    q.insertAdminEvent.run({
      channel,
      action: 'channel.delete',
      actor: by,
      target: channel,
      detail: JSON.stringify(counts),
    });
    return counts;
  });

  /**
   * Prepared statements are cheap but not free, and a restore touches every table
   * generically. Build the per-table SQL once, on first use.
   */
  const tableCache = new Map();
  function tableInfo(table) {
    if (!BACKUP_TABLES.includes(table)) throw new Error(`refusing to touch unknown table "${table}"`);
    let info = tableCache.get(table);
    if (!info) {
      const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
      info = {
        columns,
        selectAll: db.prepare(`SELECT * FROM ${table}`),
        deleteAll: db.prepare(`DELETE FROM ${table}`),
      };
      tableCache.set(table, info);
    }
    return info;
  }

  /**
   * Coerce one value into something SQLite will accept.
   *
   * A backup file is JSON that a human can open and edit, so it can come back
   * holding a `true` where the column holds a 1, or an object where the column
   * holds an encoded string. Failing the whole restore on that would be a poor
   * trade — every one of these has an unambiguous storage form.
   */
  function bindable(v) {
    if (v === undefined || v === null) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'number' || typeof v === 'string' || typeof v === 'bigint') return v;
    return JSON.stringify(v);
  }

  /**
   * Replace the contents of the backed-up tables wholesale.
   *
   * "Replace" and not "merge", because the job this exists for is moving a board
   * to a new host: a merge would leave the destination holding a blend of two
   * histories with ids that mean different things in each. Unknown columns in the
   * file are reported and skipped rather than failing the restore, so a backup
   * taken before a migration still loads.
   *
   * One transaction over every table: a half-restored board is worse than a
   * refused one, and better-sqlite3 rolls the lot back if any insert throws.
   */
  const restoreBackup = db.transaction((tables, { at = null } = {}) => {
    const report = {};
    for (const [table, rows] of Object.entries(tables)) {
      if (!BACKUP_TABLES.includes(table)) { report[table] = { skipped: 'unknown table' }; continue; }
      if (!Array.isArray(rows)) { report[table] = { skipped: 'not an array of rows' }; continue; }
      const { columns, deleteAll } = tableInfo(table);
      const removed = deleteAll.run().changes;
      // Column set is taken from the file's own rows, intersected with the live
      // schema — so a file written by an older or newer build still loads.
      const present = [...new Set(rows.flatMap((r) => Object.keys(r ?? {})))];
      const use = present.filter((c) => columns.includes(c));
      const ignored = present.filter((c) => !columns.includes(c));
      let inserted = 0;
      if (use.length && rows.length) {
        const stmt = db.prepare(
          `INSERT INTO ${table} (${use.join(', ')}) VALUES (${use.map((c) => `@${c}`).join(', ')})`
        );
        for (const row of rows) {
          try {
            stmt.run(Object.fromEntries(use.map((c) => [c, bindable(row?.[c])])));
          } catch (err) {
            // A row this schema refuses — a duplicate key, a constraint added
            // since the file was written. The transaction rolls the whole
            // restore back; what the caller needs from here is *which table and
            // row*, because "UNIQUE constraint failed" alone sends someone
            // grepping a file that may hold a hundred thousand rows.
            err.message = `"${table}" row ${inserted + 1} of ${rows.length} was refused: ${err.message}`;
            throw err;
          }
          inserted++;
        }
      }
      report[table] = { removed, inserted, ...(ignored.length ? { ignored_columns: ignored } : {}) };
    }
    // A file from before buildings leaves this table untouched; one that
    // carries it replaces it whole. Either way there is one default after.
    // floorBuildings makes one too at its next read, so this is the second
    // guard: a mutant dropping it survives test:service by design.
    ensureDefaultBuilding(db);
    // The add-ons are the file's now. What a view kept goes with an add-on
    // the file does not have; a span the file left open is closed no later
    // than the file was written, since nobody saw it end (work.cutFile); and
    // whether the record is kept is read again.
    db.prepare('DELETE FROM addon_store WHERE addon_id NOT IN (SELECT id FROM addons)').run();
    // A file from before the record (0.20.2) leaves its rows as they were:
    // a floor the restore took off this board takes its rows with it, as one
    // that is deleted does, or a floor made later under the same id would be
    // shown another's hours.
    if (!Array.isArray(tables.work_spans)) {
      const here = new Set(q.listAllChannels.all().map((r) => r.channel));
      for (const { channel } of db.prepare('SELECT DISTINCT channel FROM work_spans').all()) if (!here.has(channel)) db.prepare('DELETE FROM work_spans WHERE channel = ?').run(channel);
    }
    if (Array.isArray(tables.work_spans)) work.cutFile.run({ at: sqlTimeOf(at), channel: null });
    work.cut.run({ host_id: null });
    work.mend.run();
    workRefresh();
    // The desks are not the file's: one at work goes on, in a span of its
    // own from now. Without it the turn's figures went on the span the file
    // left open, days old perhaps, and the rest of the turn on none.
    if (work.on) for (const d of db.prepare('SELECT d.channel, d.agent FROM hosted_desks d JOIN hosts h ON h.host_id = d.host_id').all()) noteWork(d.channel, d.agent);
    return report;
  });

  /**
   * One floor of a backup over the same floor here, and nothing else (costmo,
   * 2026-11-19: bring the e3-roominator floor over from the Docker instance
   * without losing what was said on it since the last full import). The
   * reasons a whole-board merge was refused (web.js, "Load a backup over the
   * top of this board") are about ids, so ids are what this is careful with:
   *
   * - **Nothing here is lost.** Refused, before any write, when this floor
   *   here holds a message, task or audit row the file does not, a task the
   *   file has older, or a contract at a later version. The floor here is
   *   then not a stale copy of the file's, and replacing it would drop work.
   * - **An id never means two things.** Message, task, contract-history and
   *   audit ids count per instance. The file's ids are kept up to the first
   *   one this instance has already given to a row of another floor; that row
   *   and every one after it on the floor is numbered above everything here,
   *   in the file's order. So the floor reads in the order it was written,
   *   the rows already shared with the last import keep their numbers, and
   *   the renumbered ones are said in the report.
   * - **Read positions are carried.** An agent's poll_cursor is a message id
   *   on the file's instance; it is moved to the new number of the newest
   *   message it had read. An agent that remembers a number from the other
   *   instance may be handed some messages again; it is never handed fewer.
   * - **Names here win** (agent_profile is per agent, not per floor): a
   *   profile from the file is taken only for an agent with none here.
   *
   * `tables` is the file's tables, already filtered to `channel`.
   */
  const ID_TABLES = ['messages', 'tasks', 'contract_history', 'admin_events'];
  const FLOOR_TABLES = ['messages', 'contracts', 'contract_history', 'tasks', 'agents', 'channel_flags', 'desk_flags', 'admin_events', 'personas'];
  // What a row is, apart from its number: how a row here is found in a file
  // whose instance numbered it differently (or that this one renumbered on an
  // earlier floor restore). A task is the same task whatever its status.
  const ROW_IS = {
    messages: (r) => `${r.from_agent}|${r.to_agent ?? ''}|${r.created_at}|${r.body}`,
    tasks: (r) => `${r.created_by ?? ''}|${r.created_at}|${r.title}`,
    contract_history: (r) => `${r.key}|${r.version}|${r.updated_at}`,
    admin_events: (r) => `${r.action}|${r.actor ?? ''}|${r.target ?? ''}|${r.created_at}|${r.detail ?? ''}`,
  };
  /** A file's own time as SQLite's text, UTC to the millisecond; null when it has none that can be read. */
  const sqlTimeOf = (at) => { const ms = Date.parse(at ?? ''); return Number.isFinite(ms) ? new Date(ms).toISOString().replace('T', ' ').replace('Z', '') : null; };
  const restoreFloor = db.transaction((channel, tables, { at = null } = {}) => {
    const rowsOf = (t) => (Array.isArray(tables[t]) ? tables[t] : []).filter((r) => r && r.channel === channel);
    const hereOf = (t) => db.prepare(`SELECT * FROM ${t} WHERE channel = ?`).all(channel);

    // What this floor here has that the file does not. A floor restore's own
    // audit row is this instance's, and is kept across the restore below.
    const lost = [];
    const ownAudit = (r) => r.action === 'backup.restore_floor';
    for (const t of ['messages', 'tasks', 'admin_events']) {
      const file = new Map(rowsOf(t).map((r) => [ROW_IS[t](r), r]));
      for (const h of hereOf(t)) {
        if (t === 'admin_events' && ownAudit(h)) continue;
        const f = file.get(ROW_IS[t](h));
        if (!f) { lost.push(`${t === 'messages' ? 'message' : t === 'tasks' ? 'task' : 'audit row'} #${h.id} (${h.created_at})`); continue; }
        if (t === 'tasks' && String(h.updated_at ?? '') > String(f.updated_at ?? '')) lost.push(`task #${h.id}, changed here at ${h.updated_at} after the file's copy`);
      }
    }
    {
      const file = new Map(rowsOf('contracts').map((r) => [r.key, r]));
      for (const h of hereOf('contracts')) {
        const f = file.get(h.key);
        if (!f || Number(f.version) < Number(h.version)) lost.push(`contract ${h.key} v${h.version}`);
      }
    }
    if (lost.length) {
      const err = new Error(`this instance has ${lost.length} thing${lost.length === 1 ? '' : 's'} on ${channel} the file does not: ${lost.slice(0, 5).join('; ')}${lost.length > 5 ? '; …' : ''}. Nothing was changed.`);
      err.code = 'floor_newer_here';
      throw err;
    }
    // The numbers this floor's rows have here, by what each row is, and the
    // floor restores' own audit rows, which stay.
    const hereIds = {};
    for (const t of ID_TABLES) hereIds[t] = new Map(hereOf(t).filter((r) => !(t === 'admin_events' && ownAudit(r))).map((r) => [ROW_IS[t](r), r.id]));
    const keptAudit = hereOf('admin_events').filter(ownAudit);
    // Which building this floor is in here is this instance's: the file's id
    // names a building on the instance it came from. Kept, so a floor brought
    // over again stays where the operator put it.
    const hereBuilding = db.prepare('SELECT building_id FROM channel_flags WHERE channel = ?').get(channel)?.building_id ?? null;

    const report = {};
    const idMaps = {};
    for (const t of FLOOR_TABLES) {
      const { columns } = tableInfo(t);
      const removed = db.prepare(`DELETE FROM ${t} WHERE channel = ?`).run(channel).changes;
      let rows = rowsOf(t);
      let renumbered = 0;
      if (ID_TABLES.includes(t)) {
        // A row this floor already has here keeps its number here. Any other
        // keeps the file's number while that is free and later than every
        // number given so far; else it is numbered above everything, in the
        // file's order, so the floor still reads in the order it was written.
        rows = rows.slice().sort((a, b) => Number(a.id) - Number(b.id));
        if (t === 'admin_events') rows = rows.filter((r) => !ownAudit(r)).concat(keptAudit);
        const taken = db.prepare(`SELECT 1 FROM ${t} WHERE id = ?`);
        const seq = db.prepare(`SELECT seq FROM sqlite_sequence WHERE name = ?`).get(t)?.seq ?? 0;
        const top = db.prepare(`SELECT MAX(id) AS m FROM ${t}`).get().m ?? 0;
        const reused = new Set(hereIds[t].values());
        let next = Math.max(seq, top, ...reused, ...rows.map((r) => Number(r.id))) + 1;
        let last = 0;
        const map = new Map();
        const given = new Set();
        rows = rows.map((r) => {
          const fileId = Number(r.id);
          const mine = t === 'admin_events' && keptAudit.includes(r) ? r.id : hereIds[t].get(ROW_IS[t](r));
          let id;
          if (mine != null) id = mine;
          else if (fileId > last && !taken.get(fileId) && !reused.has(fileId) && !given.has(fileId)) id = fileId;
          else id = next++;
          given.add(id);
          if (mine == null || !(t === 'admin_events' && keptAudit.includes(r))) map.set(fileId, id);
          if (id !== fileId) renumbered++;
          last = Math.max(last, id);
          return id === fileId ? r : { ...r, id };
        });
        idMaps[t] = { map };
      }
      if (t === 'agents') {
        // A read position, moved to where its message now is: the new number
        // of the newest message at or below it on the file's instance.
        const m = idMaps.messages?.map ?? new Map();
        const old = [...m.keys()].sort((a, b) => a - b);
        rows = rows.map((r) => {
          const c = Number(r.poll_cursor ?? 0);
          if (!c) return r;
          let at = null;
          for (const id of old) { if (id <= c) at = id; else break; }
          return at === null ? r : { ...r, poll_cursor: m.get(at) };
        });
      }
      const present = [...new Set(rows.flatMap((r) => Object.keys(r ?? {})))];
      const use = present.filter((c) => columns.includes(c));
      let inserted = 0;
      if (use.length && rows.length) {
        const stmt = db.prepare(`INSERT INTO ${t} (${use.join(', ')}) VALUES (${use.map((c) => `@${c}`).join(', ')})`);
        for (const row of rows) {
          try {
            stmt.run(Object.fromEntries(use.map((c) => [c, bindable(row?.[c])])));
          } catch (err) {
            err.message = `"${t}" row ${inserted + 1} of ${rows.length} on ${channel} was refused: ${err.message}`;
            throw err;
          }
          inserted++;
        }
      }
      report[t] = { removed, inserted, ...(renumbered ? { renumbered } : {}) };
    }

    if (hereBuilding) {
      db.prepare(`INSERT INTO channel_flags (channel, building_id) VALUES (?, ?)
                  ON CONFLICT(channel) DO UPDATE SET building_id = excluded.building_id`).run(channel, hereBuilding);
    }

    // The work record: the file's rows the floor does not have here, beside
    // the ones it does, which stay. Hours are nobody's copy of anything, so
    // neither side is dropped and none is a reason to refuse. Numbered here:
    // a row's id is this board's. One the file left open ends no later than
    // the file was written, nor than now, should that computer's clock have
    // been ahead (as work.cutFile).
    if (Array.isArray(tables.work_spans)) {
      const is = (x) => `${x.agent}|${x.kind}|${x.started_at}`;
      const here = new Set(hereOf('work_spans').map(is));
      const rows = rowsOf('work_spans').filter((x) => !here.has(is(x))).sort((a, b) => Number(a.id) - Number(b.id));
      const cols = tableInfo('work_spans').columns.filter((c) => c !== 'id' && rows.some((x) => c in x));
      const end = [sqlTimeOf(at) ?? '', work.now.get().at].sort()[0];
      if (rows.length) {
        const put = db.prepare(`INSERT INTO work_spans (${cols.join(', ')}) VALUES (${cols.map((c) => `@${c}`).join(', ')})`);
        for (const x of rows) {
          const open = x.ended_at === null || x.ended_at === undefined;
          put.run(Object.fromEntries(cols.map((c) => [c, bindable(open && c === 'cut' ? 1 : open && c === 'ended_at' ? (end > x.started_at ? end : x.started_at) : x[c])])));
        }
        work.mend.run();
      }
      report.work_spans = { removed: 0, inserted: rows.length };
    }

    // Profiles are per agent: taken only for an agent with none here.
    const agentsHere = new Set(rowsOf('agents').map((r) => r.agent).concat(rowsOf('personas').map((r) => r.agent)));
    const profiles = (Array.isArray(tables.agent_profile) ? tables.agent_profile : []).filter((r) => r && agentsHere.has(r.agent));
    let adopted = 0, kept = 0;
    if (profiles.length) {
      const { columns } = tableInfo('agent_profile');
      const has = db.prepare(`SELECT 1 FROM agent_profile WHERE agent = ?`);
      for (const r of profiles) {
        if (has.get(r.agent)) { kept++; continue; }
        const use = Object.keys(r).filter((c) => columns.includes(c));
        db.prepare(`INSERT INTO agent_profile (${use.join(', ')}) VALUES (${use.map((c) => `@${c}`).join(', ')})`)
          .run(Object.fromEntries(use.map((c) => [c, bindable(r[c])])));
        adopted++;
      }
    }
    report.agent_profile = { adopted, kept };
    const renumberedIds = Object.fromEntries(Object.entries(idMaps)
      .map(([t, v]) => [t, [...v.map].filter(([a, b]) => a !== b)])
      .filter(([, moved]) => moved.length)
      .map(([t, moved]) => [t, { from: Math.min(...moved.map(([a]) => a)), to: Math.min(...moved.map(([, b]) => b)), count: moved.length }]));
    return { report, renumbered: renumberedIds };
  });

  const setContract = db.transaction((channel, key, value, by) => {
    const row = q.getContractVersion.get({ channel, key });
    const version = (row?.version ?? 0) + 1;
    q.upsertContract.run({ channel, key, value, version, by });
    q.insertContractHistory.run({ channel, key, value, version, by });
    return { version };
  });

  /**
   * Give an agent a face the first time the floor sees it, then leave it alone.
   *
   * Stability is the whole point: people learn the room by where somebody sits,
   * so a cast that reshuffles on reconnect would cost more comprehension than
   * the metaphor buys. The first free name in CAST wins, which makes the
   * assignment deterministic per channel rather than dependent on who connected
   * first on any given morning. An operator rename goes through setPersona and
   * is never undone by this.
   */
  /**
   * Hand a host everything waiting for it, and mark it taken, in one
   * transaction — so a host that asks twice (a retried request, say) cannot be
   * handed the same message twice and deliver it twice.
   *
   * The guarantee, since the milestone audit (2026-11-17, finding 4): every
   * item a host takes is carried out once, handed out again because it was
   * never started, or said lost on its desk. Never silently gone, which is
   * what a host stopping mid-line did before.
   *   - The host says what it finished (`doneHostWork`, on its next poll).
   *   - A host stopping gracefully finishes the item in hand and hands back
   *     the ones it never started (`releaseHostWork`).
   *   - Each run of a host has a `boot`, and the next run's registration
   *     closes what an earlier run took and never finished
   *     (`unfinishedHostWork`; what happens to each kind is LOST_WORK in
   *     src/floor.js).
   * At most once for anything that acts on a window: the host can die
   * after typing and before saying so, and typing a message twice into a
   * conversation is the worse failure. A host from before `boot` takes as
   * it always did, and nothing it takes is ever closed as lost.
   */
  const takeHostWork = db.transaction((hostId, boot = null) => {
    const rows = q.pendingHostWork.all(hostId);
    for (const r of rows) q.markWorkTaken.run(boot, r.id);
    return rows.map(workOf);
  });
  const workOf = (r) => {
    let payload = {};
    try { payload = JSON.parse(r.payload); } catch { /* a bad row is an empty job */ }
    return { id: r.id, channel: r.channel, agent: r.agent, kind: r.kind, payload, created_at: r.created_at };
  };
  /**
   * An add-on's row as the board reads it. Each JSON column is read to the
   * shape it should have or to that shape's empty: a backup file is one a
   * person can open and edit, and a restored row that will not parse must
   * not take the list down with it.
   */
  const addonOf = (r) => {
    const read = (text, empty, ok) => { try { const v = JSON.parse(text); return ok(v) ? v : empty; } catch { return empty; } };
    const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
    const names = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
    return {
      id: r.id, host_id: r.host_id,
      manifest: read(r.manifest, {}, isObj),
      icon: r.icon ?? null,
      ...('has_view' in r ? { has_view: !!r.has_view } : { view: r.view ?? null }),
      source: r.source ?? null,
      on: !!r.is_on, all_floors: !!r.all_floors,
      floors: read(r.floors, [], names), settings: read(r.settings, {}, isObj), secret_keys: read(r.secret_keys, [], names),
      // SQLite's own text: read it through iso() before it is compared or sent.
      added_at: r.added_at,
    };
  };
  const doneHostWork = db.transaction((hostId, ids) => {
    let n = 0;
    for (const id of ids) n += q.markWorkDone.run(id, hostId).changes;
    return n;
  });
  const releaseHostWork = db.transaction((hostId, boot, ids) => {
    let n = 0;
    for (const id of ids) n += q.releaseWork.run(id, hostId, boot).changes;
    return n;
  });
  /** What earlier runs of this host took and never finished. Closes nothing: see closeHostWork. */
  const unfinishedHostWork = (hostId, boot) => q.unfinishedWork.all(hostId, boot).map(workOf);

  /**
   * One agent, several sessions: the names that are one agent's. `agent`'s
   * own, the agent it is a second session of, and every second session of
   * that one, on any floor — a profile is the agent's, not a floor's.
   */
  function familyOf(agent) {
    const bases = new Set([agent, ...db.prepare('SELECT DISTINCT base FROM desk_twins WHERE agent = ?').all(agent).map((r) => r.base)]);
    const all = new Set(bases);
    for (const b of bases) for (const r of q.twinsOfBase.all(b)) all.add(r.agent);
    return [...all];
  }

  /**
   * A second session's name on a floor: the agent's with the first free
   * number from 2 (costmo's pick: agent-2, agent-3). Free is no seat, no
   * live desk and no working agent under it there: a second session that
   * closed gave its name back, and the next one takes it again, so a floor
   * does not count upward for ever. `as` is a name asked for by number — a
   * meeting room resumed, bringing its second session back as it was — and
   * is taken when it is free and is this agent's with a number.
   */
  const NAME_MAX = 64;
  const TWIN_PENDING_S = 120;
  /**
   * Whether nobody answers to `name` on `channel`: no agent on the board
   * under it, no desk a host is running, no window reporting.
   *
   * Not "no seat". A seat is made the moment the board takes a desk, so it
   * is drawn while the host works, and it stays behind when the host
   * refuses (as a refused move's does, #20: undrawn, because nothing is
   * live behind it). Read as taken, a New desk here that its host refused
   * once came back on the retry under the name with a number, on a floor
   * where nobody was using the name (seen in the browser check).
   */
  function nameFree(channel, name) {
    if (name.length > NAME_MAX) return false;
    const a = q.agentRow.get(channel, name);
    if (a && !a.retired_at) return false;
    const h = q.hostedRow.get(channel, name);
    if (h && h.state !== 'offline') return false;
    // A second session the board named a moment ago is on its way to its
    // host: taken, or two asked for in one breath would share a name. One
    // nobody has seated in TWIN_PENDING_S is not coming.
    const t = q.twinOf.get(channel, name);
    if (t && t.age_s < TWIN_PENDING_S) return false;
    return !q.liveSession.get(channel, name);
  }
  function twinName(channel, base, as = null) {
    const free = (name) => nameFree(channel, name);
    const numbered = as && as.startsWith(`${base}-`) && /^[1-9][0-9]{0,3}$/.test(as.slice(base.length + 1)) ? Number(as.slice(base.length + 1)) : null;
    if (numbered && numbered >= 2 && free(as)) return { agent: as, n: numbered };
    for (let n = 2; n < 1000; n++) {
      const name = `${base}-${n}`;
      if (name.length > NAME_MAX) return null;
      if (free(name)) return { agent: name, n };
    }
    return null;
  }

  const createTwin = db.transaction((channel, base, { forMeeting = false, as = null } = {}) => {
    const pick = twinName(channel, base, as);
    if (!pick) return null;
    q.insertTwin.run({ channel, agent: pick.agent, base, n: pick.n, for_meeting: forMeeting ? 1 : 0 });
    // A row the name already has is brought up to where it starts: one that
    // never read is at 0, and the unread count is taken from the row.
    q.advancePollCursor.run({ channel, agent: pick.agent, cursor: q.twinOf.get(channel, pick.agent)?.start_cursor ?? 0 });
    // The agent's name and face, copied to the second session's own row and
    // kept the same from here by setProfile. Copied and not looked up
    // through the link at every read: a profile is read by agent in a dozen
    // places, on both surfaces, and the one that forgot the link would draw
    // one agent with two faces.
    const p = q.profileOf.get(base) ?? {};
    q.copyProfile.run({
      agent: pick.agent, persona: p.persona ?? humanName(base),
      gender: p.gender ?? null, shirt: p.shirt ?? null, hair: p.hair ?? null, skin: p.skin ?? null,
    });
    q.unretireAgent.run({ channel, agent: pick.agent });
    ensurePersona(channel, pick.agent);
    return pick.agent;
  });

  function ensurePersona(channel, agent) {
    const existing = q.getPersona.get(channel, agent);
    // A seat row can exist with no name — that is the normal case now, and it
    // means "call it whatever the id derives to".
    if (existing) return { persona: existing.persona ?? humanName(agent), seat: existing.seat };
    // Seat is still arrival order — it decides where the desk is drawn, and
    // desks staying where people learned them is worth keeping. The *name* is
    // not: it comes from the agent's own id, so it means the same thing on
    // every channel and needs no translation back to an X-Agent.
    //
    // Deliberately no uniqueness check. Two agents may end up sharing a name,
    // here or after an operator renames one, and that is allowed: the id below
    // the name is what identifies them, and a guard would only be able to
    // refuse an operator something they asked for on purpose.
    const seat = q.seatsInChannel.all(channel).length;
    q.upsertSeat.run({ channel, agent, seat });
    // The shirt is written down now and never derived again. Every other
    // default resolves at read time so it can be improved later, but this one
    // depends on arrival order: leave it underived and an agent's shirt would
    // change whenever a desk ahead of it was removed. It is a fact about when
    // this agent arrived, so it is recorded once, here.
    q.setShirtIfUnset.run({ agent, shirt: shirtForSeat(seat) });
    return { persona: q.getName.get(agent)?.persona ?? humanName(agent), seat };
  }

  // A leader who is no longer in a meeting's record leads nothing: removed,
  // brought back, moved, its desk gone. Cleared, not hidden, so the same
  // desk added again later is a member until somebody appoints it again.
  // An absent entry (a Resume that could not bring it back) is still in the
  // record and keeps the lead; it counts again once the desk is back.
  function dropLeadGone(id, participants) {
    const lead = q.getMeeting.get(id)?.lead;
    if (lead && !(participants ?? []).some((p) => p?.agent === lead)) {
      q.setMeetingLead.run(null, id, null);
      // Said in the room, as a note the board keeps (a phone has no window
      // to have watched it go): site-designer's words, PROPOSAL v1 §2.
      const name = q.getName.get(lead)?.persona ?? humanName(lead);
      q.insertMeetingNote.run(id, lead, null, 'lead_left', `${name} left, so this meeting has no lead. Questions come to you.`, null);
    }
  }

  // Renaming a floor's or an agent's id, and the aliases the old ids leave
  // (0.18.4): src/rename.js.
  const renamer = makeRenamer(db, logAdmin);

  let floorScans = 0;
  return {
    ...renamer,
    // `audience` (issue #44): the agents a broadcast reaches, or null for the
    // whole channel — see the column.
    insertMessage: (channel, from, to, body, audience = null) =>
      n(q.insertMessage.run({ channel, from, to, body, audience: audience?.length ? `,${audience.join(',')},` : null }).lastInsertRowid),
    pollMessages: (channel, me, since, limit) =>
      q.pollMessages.all({ channel, me, since, limit }),

    getContract: (channel, key) => q.getContract.get({ channel, key }) ?? null,
    listContracts: (channel) => q.listContracts.all({ channel }),
    setContract,

    openTask: (channel, title, body, assignee, by) =>
      n(q.openTask.run({ channel, title, body, assignee, by }).lastInsertRowid),
    listTasks: (channel, status, mine) => {
      let rows = q.listTasksAll.all({ channel });
      if (status) rows = rows.filter((r) => r.status === status);
      if (mine) rows = rows.filter((r) => r.assignee === mine || r.claimed_by === mine);
      return rows;
    },
    claimTask: (channel, id, by) => q.claimTask.run({ channel, id, by }).changes,
    completeTask: (channel, id, note, by) => q.completeTask.run({ channel, id, note, by }).changes,
    reapStaleClaims: (channel) => q.reapStaleClaims.run({ channel, ttl: CLAIM_TTL }).changes,

    touchAgent: (channel, agent, action = null) => q.touchAgent.run({ channel, agent, action }),
    setAgentStatus: (channel, agent, status, detail = null, ttlSeconds = STATUS_TTL_SECONDS) =>
      q.setAgentStatus.run({ channel, agent, status, detail, ttl: `+${Math.max(0, Math.floor(ttlSeconds))} seconds` }),
    advancePollCursor: (channel, agent, cursor) =>
      q.advancePollCursor.run({ channel, agent, cursor }).changes,
    messageHighWater: () => q.messageHighWater.get().id,
    pollCursorOf: (channel, agent) => q.pollCursorOf.get({ channel, agent })?.poll_cursor ?? 0,
    listAgents: (channel) => q.listAgents.all({ channel }),
    /** Every (channel, agent) that has an agents row: only an MCP connect or a tool call makes one (touchAgent, set_status). */
    agentKeys: () => q.agentKeys.all(),

    // --- operator actions -----------------------------------------------------
    retireAgent: (channel, agent) => q.retireAgent.run({ channel, agent }).changes,
    /** A desk moved to another floor leaves its old seat and its old hosted
     *  row behind; both go, in one step, so the old floor does not keep an
     *  empty desk for a folder that now sits somewhere else. */
    unseat: (channel, agent) => { const r = unseat(channel, agent); if (work.on) noteWork(channel, agent); return r; },
    unretireAgent: (channel, agent) => q.unretireAgent.run({ channel, agent }).changes,
    reassignTask: (channel, id, assignee) => q.reassignTask.run({ channel, id, assignee }).changes,
    setChannelArchived: (channel, archived, by) =>
      q.setChannelArchived.run({ channel, at: archived ? new Date().toISOString().replace('T', ' ').slice(0, 19) : null, by }).changes,
    /** A desk put away by hand, or brought back — see desk_flags for the rules. */
    setDeskHidden: (channel, agent, hidden, by) =>
      q.setDeskHidden.run({ channel, agent, at: hidden ? new Date().toISOString().replace('T', ' ').slice(0, 19) : null, by }).changes,
    /**
     * An archived floor unarchives itself when something STARTS on it (issue
     * #21, Decided 6 — costmo, 2026-11-02): a desk taken there from the Take a
     * desk dialog, an MCP session connecting under its name, a window's session
     * opening on it. Not when an agent already on it writes — archive is still
     * not a session kill, and a floor with a working agent stays put away
     * until something new arrives. The three callers are the three doors;
     * nothing else restores a channel but the operator's own Restore.
     *
     * The audit row says why it came back. A floor reappearing with no record
     * of what brought it back reads as the archive having failed, and the
     * operator's first question is "who did that" — so the actor is whatever
     * started, and the detail names the door. Returns whether it restored
     * anything, so a caller can say so; a channel that was not archived is
     * left exactly as it is, with no row.
     */
    wakeChannel: (channel, why, by = 'system') => {
      if (!q.channelFlag.get(channel)?.archived_at) return false;
      q.setChannelArchived.run({ channel, at: null, by });
      q.insertAdminEvent.run({ channel, action: 'channel.unarchive', actor: by, target: channel, detail: `restored to the board — ${why}` });
      return true;
    },
    purgeChannel,
    unmakeFloor,
    logAdmin,

    // --- backup / restore -----------------------------------------------------
    dumpTable: (table) => tableInfo(table).selectAll.all(),
    /** `at`: when the file was written, which is as late as anything in it can have ended. */
    restoreBackup: (...args) => { const report = restoreBackup(...args); spellGenders(db); return report; },
    restoreFloor: (...args) => { const report = restoreFloor(...args); spellGenders(db); return report; },
    /**
     * Take on names a legacy backup kept per desk — see applyBackup, which is
     * the only caller and holds the reasoning. A name already on this board
     * wins over the file's, the same rule migratePersonas applied to a live
     * database: the file is the past, and the board may have been renamed
     * since. Returns what happened rather than a row count, because "kept"
     * only matters when the two disagreed.
     */
    adoptNames: db.transaction((rows) => {
      let adopted = 0, kept = 0;
      for (const r of rows) {
        const standing = q.getName.get(r.agent)?.persona ?? null;
        if (standing) {
          if (standing !== r.persona) kept++;
          continue;
        }
        q.setNameIfUnset.run({ agent: r.agent, persona: r.persona });
        adopted++;
      }
      return { adopted, kept };
    }),

    // --- the owner's name, for attribution (board.relay v4) ---------------------
    /** The last owner identity a relayed request verified (GET /api/relay/hello), or null. */
    ownerName: () => { try { return JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'relay.owner'").get()?.value ?? 'null')?.name ?? null; } catch { return null; } },
    setOwner: (op, name) => db.prepare(`INSERT INTO settings (key, value) VALUES ('relay.owner', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`).run(JSON.stringify({ op, name })).changes,

    // --- whose a host and a desk are (board.relay v4) ---------------------------
    setHostOperator: (hostId, op, name) => db.prepare('UPDATE hosts SET operator = ?, operator_name = ? WHERE host_id = ?').run(op ?? null, op ? (name ?? null) : null, hostId).changes,
    /**
     * The operator a desk belongs to: {op, name} of its host's guest, {op:
     * null} for the owner's host, else the guest it was last known as
     * (desk_operators), else null (nobody's yet).
     */
    deskOperator: (channel, agent) => {
      const r = db.prepare(`SELECT h.operator, h.operator_name FROM hosted_desks d JOIN hosts h ON h.host_id = d.host_id WHERE d.channel = ? AND d.agent = ?`).get(channel, agent);
      if (r) return { op: r.operator ?? null, name: r.operator_name ?? null };
      const k = db.prepare('SELECT operator, name FROM desk_operators WHERE channel = ? AND agent = ?').get(channel, agent);
      return k ? { op: k.operator, name: k.name ?? null } : null;
    },
    /**
     * The guest a desk is. Called on every event batch from a guest's host,
     * so the same operator again only refreshes the name. A name that becomes
     * this operator's (new, or an earlier operator's) starts reading at the
     * floor's newest message: the row's start_cursor, and the agents row's
     * cursor moved up to it, so its unread count and its polls begin there.
     */
    setDeskOperator: (channel, agent, op, name) => {
      const was = db.prepare('SELECT operator FROM desk_operators WHERE channel = ? AND agent = ?').get(channel, agent);
      if (was && was.operator === op) {
        return db.prepare("UPDATE desk_operators SET name = ?, updated_at = datetime('now') WHERE channel = ? AND agent = ?").run(name ?? null, channel, agent).changes;
      }
      const start = q.messageHighWater.get().id;
      const n = db.prepare(`INSERT INTO desk_operators (channel, agent, operator, name, start_cursor) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(channel, agent) DO UPDATE SET operator = excluded.operator, name = excluded.name,
          start_cursor = excluded.start_cursor, updated_at = datetime('now')`).run(channel, agent, op, name ?? null, start).changes;
      q.advancePollCursor.run({ channel, agent, cursor: start });
      return n;
    },
    /**
     * Whether the board knows this name as an agent still on the floor (an
     * agents row not retired). With no desk_operators row and no host, such
     * a row was made by a non-relayed connection, the owner's own: a guest's
     * first connect gets its operator row before its agents row (scope() in
     * src/relay.js), and a revoke retires the row and clears the operator,
     * so a revoked guest's name reads free again (QA, PR #66 L2).
     */
    agentOnFloor: (channel, agent) => { const a = q.agentRow.get(channel, agent); return !!a && !a.retired_at; },
    /**
     * Whose an agent's name is, on every floor it is on. A face is chosen
     * by name for every floor and every session (agent_profile, setProfile,
     * familyOf), so who may change it is whoever holds the name everywhere
     * (0.17.4, QA's carry-over: a guest named the owner's agent from a
     * shared floor where that agent had no desk, and its face changed on
     * the owner's private floor). Each entry is a desk's operator by
     * deskOperator's rule, or, for an agents row nobody has an operator row
     * for (an agent the owner runs from a .mcp.json of his own), the owner.
     */
    profileHolders: (agent) => {
      const out = [];
      for (const a of familyOf(agent)) {
        const chans = new Set([
          ...db.prepare('SELECT channel FROM hosted_desks WHERE agent = ?').all(a).map((r) => r.channel),
          ...db.prepare('SELECT channel FROM desk_operators WHERE agent = ?').all(a).map((r) => r.channel),
          ...db.prepare('SELECT channel FROM agents WHERE agent = ? AND retired_at IS NULL').all(a).map((r) => r.channel),
        ]);
        for (const channel of chans) {
          const r = db.prepare('SELECT h.operator, h.operator_name FROM hosted_desks d JOIN hosts h ON h.host_id = d.host_id WHERE d.channel = ? AND d.agent = ?').get(channel, a);
          const k = r ? null : db.prepare('SELECT operator, name FROM desk_operators WHERE channel = ? AND agent = ?').get(channel, a);
          out.push({ channel, agent: a, op: r ? (r.operator ?? null) : (k?.operator ?? null), name: r ? (r.operator_name ?? null) : (k?.name ?? null) });
        }
      }
      return out;
    },
    /** Where a guest's desk starts reading (0 for any other desk). */
    operatorStartOf: (channel, agent) => db.prepare('SELECT start_cursor FROM desk_operators WHERE channel = ? AND agent = ?').get(channel, agent)?.start_cursor ?? 0,
    clearDeskOperator: (channel, agent) => db.prepare('DELETE FROM desk_operators WHERE channel = ? AND agent = ?').run(channel, agent).changes,
    desksOfOperator: (op) => db.prepare('SELECT channel, agent FROM desk_operators WHERE operator = ?').all(op),
    /** A host whose operator's access ended (POST /api/relay/access): unheard from as of now, so it reads offline at once, not after the liveness window. Its next registration, if its access returns, brings it back. */
    retireHost: (hostId) => db.prepare("UPDATE hosts SET last_seen = datetime('now', '-1 day') WHERE host_id = ?").run(hostId).changes,
    setHostFiles: (hostId, yes) => db.prepare('UPDATE hosts SET files = ? WHERE host_id = ?').run(yes ? 1 : 0, hostId).changes,
    setHostTurns: (hostId, yes) => db.prepare('UPDATE hosts SET turns = ? WHERE host_id = ?').run(yes ? 1 : 0, hostId).changes,
    /** The host's clock against the board's (`clock_skew_ms`); null forgets it. */
    setHostSkew: (hostId, ms) => db.prepare('UPDATE hosts SET clock_skew_ms = ? WHERE host_id = ?').run(Number.isFinite(ms) ? Math.round(ms) : null, hostId).changes,
    hostSkews: () => db.prepare('SELECT host_id, clock_skew_ms FROM hosts WHERE clock_skew_ms IS NOT NULL').all(),
    hostTakesFiles: (hostId) => db.prepare('SELECT files FROM hosts WHERE host_id = ?').get(hostId)?.files === 1,
    hostOperator: (hostId) => {
      const r = db.prepare('SELECT operator, operator_name FROM hosts WHERE host_id = ?').get(hostId);
      return { op: r?.operator ?? null, name: r?.operator_name ?? null };
    },

    // --- buildings --------------------------------------------------------------
    listBuildings,
    /** channel → building id, every floor resolved (none of its own, or an
     *  id not here, is the default's). */
    floorBuildings,
    createBuilding,
    renameBuilding,
    setDefaultBuilding,
    deleteBuilding,
    setFloorBuilding,
    makeFloor,
    setFloorTitle,
    /** channel → display title, for every floor that has one. */
    floorTitles: () => new Map(db.prepare('SELECT channel, title FROM channel_flags WHERE title IS NOT NULL').all().map((r) => [r.channel, r.title])),

    // --- dashboard reads ------------------------------------------------------
    listAllAgents: () => q.listAllAgents.all(),
    listChannelFlags: () => q.listChannelFlags.all(),
    wakeTasks: () => q.wakeTasks.all(),
    /* ---- auto-nudge (desk_autopilot; the rules are in src/floor.js) ---- */
    listAutopilot: () => db.prepare('SELECT * FROM desk_autopilot').all(),
    autopilotOf: (channel, agent) => db.prepare('SELECT * FROM desk_autopilot WHERE channel = ? AND agent = ?').get(channel, agent) ?? null,
    /** On, off, or the interval alone. Turning on (or resuming) starts every count again. */
    setAutopilot: (channel, agent, { on = null, period = null, by = null } = {}) => {
      db.prepare('INSERT OR IGNORE INTO desk_autopilot (channel, agent) VALUES (?, ?)').run(channel, agent);
      if (period != null) db.prepare('UPDATE desk_autopilot SET period_s = ? WHERE channel = ? AND agent = ?').run(period, channel, agent);
      if (on === true) {
        db.prepare(`UPDATE desk_autopilot SET on_at = COALESCE(CASE WHEN paused_at IS NULL THEN on_at END, datetime('now')), on_by = ?, paused_at = NULL, paused_code = NULL, paused_count = NULL,
                      sig = NULL, sig_count = 0, unattended = 0 WHERE channel = ? AND agent = ?`).run(by, channel, agent);
      } else if (on === false) {
        db.prepare(`UPDATE desk_autopilot SET on_at = NULL, on_by = NULL, paused_at = NULL, paused_code = NULL, paused_count = NULL,
                      last_ms = NULL, sent = 0, sig = NULL, sig_count = 0, unattended = 0 WHERE channel = ? AND agent = ?`).run(channel, agent);
      }
    },
    pauseAutopilot: (channel, agent, code, count) =>
      db.prepare(`UPDATE desk_autopilot SET paused_at = datetime('now'), paused_code = ?, paused_count = ? WHERE channel = ? AND agent = ? AND on_at IS NOT NULL AND paused_at IS NULL`).run(code, count, channel, agent).changes,
    autopilotSent: (channel, agent, sig, nowMs) =>
      db.prepare(`UPDATE desk_autopilot SET last_ms = ?, sent = sent + 1, unattended = unattended + 1,
                    sig_count = CASE WHEN sig IS ? THEN sig_count + 1 ELSE 1 END, sig = ? WHERE channel = ? AND agent = ?`).run(nowMs, sig, sig, channel, agent),
    /** The reset this agent was restarted for (floor.js, autopilotDue's limitDone). Kept through off and on, as the Map it replaced was. */
    autopilotLimitDone: (channel, agent, resetMs) =>
      db.prepare('UPDATE desk_autopilot SET limit_done_ms = ? WHERE channel = ? AND agent = ?').run(resetMs, channel, agent).changes,
    /** Nothing is waiting for it: the stale guard starts again at its next work. */
    autopilotCaughtUp: (channel, agent) =>
      db.prepare('UPDATE desk_autopilot SET sig = NULL, sig_count = 0 WHERE channel = ? AND agent = ? AND sig IS NOT NULL').run(channel, agent),
    /** Its operator did something on this floor: the runaway guard starts again. */
    autopilotAttended: (channel) => db.prepare('UPDATE desk_autopilot SET unattended = 0 WHERE channel = ? AND unattended > 0').run(channel),
    dropAutopilot: (channel, agent) => db.prepare('DELETE FROM desk_autopilot WHERE channel = ? AND agent = ?').run(channel, agent),
    /** Only the desks currently hidden — a cleared flag is a row with nothing to say. */
    listDeskFlags: () => q.listDeskFlags.all(),
    isDeskHidden: (channel, agent) => !!q.deskHidden.get(channel, agent),

    // --- saved prompts --------------------------------------------------------
    // The duplicate-title check is a read the caller makes before writing, and
    // the unique index behind it is what makes that safe: this is one process,
    // so nothing can slip between the two, and if anything ever does the write
    // fails rather than quietly making a second "Deploy".
    listSavedPrompts: () => q.listSavedPrompts.all(),
    /** A board setting, parsed; `fallback` when it was never set or will not parse. */
    getSetting: (key, fallback = null) => {
      const row = q.getSetting.get(key);
      if (!row) return fallback;
      try { return JSON.parse(row.value); } catch { return fallback; }
    },
    setSetting: (key, value) => q.setSetting.run({ key, value: JSON.stringify(value) }).changes,
    // --- meeting rooms (issue #44) ---------------------------------------------
    /** A new room, then the oldest beyond `keep` dropped: the list bounds itself. */
    createMeeting: (channel, participants, keep) => {
      const id = n(q.insertMeeting.run(channel, JSON.stringify(participants)).lastInsertRowid);
      q.pruneMeetings.run(keep);
      q.pruneMeetingWindows.run();
      q.pruneMeetingSends.run();
      q.pruneMeetingNotes.run();
      q.pruneMeetingHeld.run();
      return id;
    },
    meeting: (id) => meetingRow(q.getMeeting.get(id)),
    setMeetingParticipants: (id, participants) => {
      const j = JSON.stringify(participants);
      const changed = q.setMeetingParticipants.run(j, j, id).changes;
      dropLeadGone(id, participants);
      return changed;
    },
    /** Meeting `id`'s leader is `agent` (an agent id in its record), or none (null). Changes counted, 0 when it already was. */
    setMeetingLead: (id, agent) => q.setMeetingLead.run(agent ?? null, id, agent ?? null).changes,
    /** The name an agent goes by on the board (its profile's, else the one made from its id). */
    personaName: (agent) => q.getName.get(agent)?.persona ?? humanName(agent),
    // An agent as the board names it to other agents (0.17.14, F3 of the
    // Lead walk): "Ava (own1)" when it has a name of its own, else its id,
    // which is what send_message takes.
    agentLabel: (agent) => {
      const p = q.getName.get(agent)?.persona;
      return p && p.trim() && p.trim().toLowerCase() !== String(agent).toLowerCase() ? `${p.trim()} (${agent})` : agent;
    },
    /** `after`: a datetime('now')-shaped time; only mail written at or after it counts. */
    unreadFrom: (channel, agent, from, after, broadcastsFrom = from) => {
      const r = q.unreadFrom.get({ channel, agent, from: JSON.stringify(from), bfrom: JSON.stringify(broadcastsFrom), after: String(after ?? '') });
      return r?.id ? { id: r.id, n: r.n, from: String(r.senders ?? '').split(',').filter(Boolean) } : null;
    },
    openMeeting: (id) => q.openMeeting.run(id).changes,
    /** `final`: End meeting, for every window on it; otherwise the last window going away. */
    endMeeting: (id, participants, final = false) => {
      const changed = q.endMeeting.run(JSON.stringify(participants), final ? 1 : 0, id).changes;
      dropLeadGone(id, participants);
      q.dropMeetingWindows.run(id);
      return changed;
    },
    /** A room message's copy for `agent`, held until its second session has started. `sender`: the request's relay identity, or null. */
    holdMeetingSend: (sendId, meetingId, channel, agent, text, sender = null) =>
      n(q.insertMeetingHeld.run(sendId, meetingId, channel, agent, text, sender ? JSON.stringify(sender) : null).lastInsertRowid),
    meetingHeld: () => q.meetingHeld.all().map((r) => { let sender = null; try { sender = r.sender ? JSON.parse(r.sender) : null; } catch { /* nobody */ } return { ...r, sender }; }),
    dropMeetingHeld: (id) => q.deleteMeetingHeld.run(id).changes,
    /** One desk's result on a room message, replaced: what became of a held copy. */
    setMeetingSendResult: (sendId, agent, result) => {
      const row = q.getMeetingSend.get(sendId);
      if (!row) return 0;
      let results = [];
      try { results = JSON.parse(row.results); } catch { /* none */ }
      if (!Array.isArray(results)) results = [];
      return q.setMeetingSendResults.run(JSON.stringify(results.map((r) => (r?.agent === agent ? { agent, ...result } : r))), sendId).changes;
    },
    /** Something the board says in meeting `id` about `agent` (a second session of `base`): a `code` and the words. */
    addMeetingNote: (id, agent, base, code, text, to = null) => n(q.insertMeetingNote.run(id, agent, base ?? null, code, text, to ?? null).lastInsertRowid),
    meetingNotes: (id) => q.meetingNotes.all(id),
    /** A message sent to meeting `id`: the words, the desks it was for, and each desk's answer. Its id. */
    addMeetingSend: (id, text, recipients, results, fromName = null) =>
      n(q.insertMeetingSend.run(id, text, JSON.stringify(recipients), JSON.stringify(results), fromName ?? null).lastInsertRowid),
    /** Meeting `id`'s sends from `fromIso` on (SQLite time or ISO), oldest first. */
    meetingSends: (id, fromIso) => q.meetingSends.all(id, String(fromIso ?? '1970-01-01').replace('T', ' ').replace(/Z$/, '')).map((r) => {
      const j = (v) => { try { const x = JSON.parse(v); return Array.isArray(x) ? x : []; } catch { return []; } };
      return { ...r, recipients: j(r.recipients), results: j(r.results) };
    }),
    /** A room window says it is open on meeting `id` (0.16.3): `wid` is its page's own id, `op` whose it is (null for the owner). */
    seeMeetingWindow: (id, wid, op = null) => q.seeMeetingWindow.run(id, wid, op).changes,
    /** A window closing that is not the last: it alone leaves. */
    dropMeetingWindow: (id, wid) => q.dropMeetingWindow.run(id, wid).changes,
    /** How many other windows on meeting `id` have said they are open within `liveSeconds`. */
    otherMeetingWindows: (id, wid, liveSeconds = MEETING_LIVE_SECONDS) => n(q.otherMeetingWindows.get(id, wid ?? '', `-${liveSeconds} seconds`).n),
    /** Every open meeting the board holds (live or held), on every floor: what each floor draws a box for. */
    openMeetings: (liveSeconds = MEETING_LIVE_SECONDS) => q.openMeetings.all(`-${liveSeconds} seconds`, `-${liveSeconds} seconds`).map((r) => ({ ...meetingRow(r), held: !!r.held, standing: !!r.standing })),
    /** A meeting made on a phone: it stands until End meeting (the `standing` column has the why). */
    standMeeting: (id) => q.standMeeting.run(id).changes,
    /** Take back a stand a room window's reload made (takeStandBack in src/floor.js). */
    unstandMeeting: (id) => q.unstandMeeting.run(id).changes > 0,
    recentMeetings: (limit) => q.recentMeetings.all(limit).map(meetingRow),
    /** Every room on a floor, each with `live` (open and heard from lately) and `ended_s` (seconds since it ended). */
    meetingsOn: (channel, liveSeconds = MEETING_LIVE_SECONDS) =>
      q.meetingsOn.all(`-${liveSeconds} seconds`, channel).map((r) => ({ ...meetingRow(r), live: !!r.live })),
    /** Every room on every floor, shaped as meetingsOn's. */
    allMeetings: (liveSeconds = MEETING_LIVE_SECONDS) =>
      q.allMeetings.all(`-${liveSeconds} seconds`).map((r) => ({ ...meetingRow(r), live: !!r.live })),
    /** The room each desk was last told it is in (room_told). */
    listRoomTold: () => q.listRoomTold.all(),
    setRoomTold: (channel, agent, meetingId, sessionId = null) => q.setRoomTold.run(channel, agent, meetingId, sessionId).changes,
    clearRoomTold: (channel, agent) => q.clearRoomTold.run(channel, agent).changes,
    /** Whether the question with this request id was passed to a meeting's lead (lead_rerouted). */
    wasRerouted: (requestId) => !!q.wasRerouted.get(String(requestId)),
    /** Record that it was; the table keeps the newest `keep`. */
    noteRerouted: (requestId, keep = 500) => {
      const added = q.insertRerouted.run(String(requestId)).changes;
      if (added) q.pruneRerouted.run(keep);
      return added;
    },
    /** Who the desk was told leads its room: an agent id, or '' for nobody. */
    setRoomToldLead: (channel, agent, lead) => q.setRoomToldLead.run(lead ?? '', channel, agent).changes,
    /**
     * When the desk's part in its room began, where that was before it was
     * told (OR-222: the note waits for the desk's next message, and mail
     * written to it meanwhile is still this meeting's). datetime('now')-shaped.
     */
    setRoomToldSince: (channel, agent, at) => q.setRoomToldSince.run(at, channel, agent).changes,
    /** The former leads the desk was told still hold its questions: a comma list. */
    setRoomToldWaits: (channel, agent, waits) => q.setRoomToldWaits.run(waits || null, channel, agent).changes,
    /** What each session was last told of the others in its folder (session_told). */
    listSessionTold: () => q.listSessionTold.all(),
    setSessionTold: (channel, agent, others, sessionId = null) => q.setSessionTold.run(channel, agent, others, sessionId).changes,
    clearSessionTold: (channel, agent) => q.clearSessionTold.run(channel, agent).changes,
    // --- one agent, several sessions -------------------------------------------
    /** The link from a second session to its agent, or null: `{ base, n, for_meeting, age_s }`. */
    twinOf: (channel, agent) => q.twinOf.get(channel, agent) ?? null,
    listTwins: () => q.listTwins.all(),
    /** A second session the board made for a phone's meeting, and so the board's to take back out if it never starts. */
    markTwinByBoard: (channel, agent) => q.markTwinByBoard.run(channel, agent).changes,
    /** A second session of `base` on `channel`: its name, or null when none is free. */
    createTwin: (channel, base, opts) => createTwin(channel, base, opts),
    dropTwin: (channel, agent) => q.deleteTwin.run(channel, agent).changes,
    endDeskSessions: (channel, agent) => { const n = q.endDeskSessions.run(channel, agent).changes; if (work.on) noteWork(channel, agent); return n; },
    nameFree,
    familyOf,
    /** The window says the room is still open; false when the board has it ended (a reload's end landed after its open). */
    touchMeeting: (id) => q.touchMeeting.run(id).changes > 0,
    /** The desktop app is quitting with this room's window open: keep the meeting (held_at), and whose app it was (`op`, null for the owner). False when it has ended. */
    /** The room window that holds meeting `id` now, or null (held_wid). */
    meetingHeldBy: (id) => q.meetingHeldBy.get(id)?.held_wid ?? null,
    holdMeeting: (id, op = null, wid = null) => q.holdMeeting.run(op ?? null, wid ?? null, id).changes > 0,
    /** Open meetings no window shows, because the app quit with them open. */
    heldMeetings: () => q.heldMeetings.all().map(meetingRow),
    /**
     * The open, live meeting room `agent` is in on `channel`, or null: whose
     * participants its broadcasts reach. In it, not absent: a desk Resume
     * could not bring back is kept in the record for the next Resume, but it
     * is on the floor, and talks and hears as the floor does (QA, PR #49
     * finding 1).
     */
    liveMeetingOf: (channel, agent, liveSeconds = MEETING_LIVE_SECONDS) =>
      q.liveMeetings.all(channel, `-${liveSeconds} seconds`).map(meetingRow)
        .find((r) => r.participants.some((p) => p.agent === agent && !p.absent)) ?? null,
    getSavedPrompt: (id) => q.getSavedPrompt.get(id) ?? null,
    /** The prompt holding this title, if any — `exceptId` skips the row being edited. */
    savedPromptByTitle: (title, exceptId = null) => {
      const row = q.savedPromptByTitle.get(title);
      return row && row.id !== exceptId ? row : null;
    },
    createSavedPrompt: (title, content) => n(q.insertSavedPrompt.run(title, content).lastInsertRowid),
    updateSavedPrompt: (id, title, content) => q.updateSavedPrompt.run(title, content, id).changes,
    deleteSavedPrompt: (id) => q.deleteSavedPrompt.run(id).changes,
    boardTasks: () => q.boardTasks.all(),
    listAllChannels: () => q.listAllChannels.all().map((r) => r.channel),
    /** How many times floorInCase has read every floor's name (the suite's). */
    floorScans: () => floorScans,
    /**
     * A floor name as the board has it when it differs only in capitals
     * (0.19.9, G3): a name the board has exactly, or nowhere, is as written.
     */
    floorInCase: (name) => {
      // Asked on every MCP call and hook event, so a name the board has
      // exactly is answered by one indexed row; reading every floor's name
      // walks the messages too.
      if (!name || q.floorHas.get({ channel: name })) return name;
      floorScans += 1;
      const ids = q.listAllChannels.all().map((r) => r.channel);
      if (ids.includes(name)) return name;
      const low = name.toLowerCase();
      return ids.find((c) => c.toLowerCase() === low) ?? name;
    },
    channelStats: () => ({
      tasks: q.countTasksByStatus.all(),
      messages: q.countMessages.all(),
      contracts: q.countContracts.all(),
    }),
    agentTaskLoad: () => q.agentTaskLoad.all(),
    claimedTasks: () => q.claimedTasks.all(),
    unreadCounts: () => unread.counts(),
    unreadMessages: () => unread.messages(),
    oldestUnread: () => q.oldestUnread.all(),
    messagesByIds: (ids) => (ids.length ? q.messagesByIds.all(JSON.stringify(ids)) : []),
    oldestAssigned: () => q.oldestAssigned.all(),
    messageById: (channel, id) => q.messageById.get({ channel, id }),
    reassignMessage: (channel, id, to) => q.reassignMessage.run({ channel, id, to: to || null }).changes,
    // Kept until a table it is made of changes (src/feed.js). The rows are
    // shared between readers: copy one before altering it.
    activity: feedOf(db, (page) => q.activity.all(page)),

    // ─── The floor ──────────────────────────────────────────────────────────
    upsertSession: (s) =>
      q.upsertSession.run({
        session_id: s.session_id,
        channel: s.channel,
        agent: s.agent,
        cwd: s.cwd ?? null,
        transcript: s.transcript ?? null,
        model: s.model ?? null,
        permission_mode: s.permission_mode ?? null,
        git_branch: s.git_branch ?? null,
        runner: s.runner ?? null,
        pid: s.pid ?? null,
        parent_session: s.parent_session ?? null,
        effort: s.effort ?? null,
      }).changes,
    getSession: (sessionId) => q.getSession.get(sessionId) ?? null,
    // The chat controls' columns (issues #10 / #15). Asked-for by desk,
    // confirmed by session or by desk — see the statements.
    setRequested: (channel, agent, { model = null, effort = null } = {}) =>
      q.setRequested.run({ channel, agent, model, effort }).changes,
    setRequestedFor: (sessionId, { model = null, effort = null } = {}) =>
      q.setRequestedFor.run({ session_id: sessionId, model, effort }).changes,
    setModel: (sessionId, model) => q.setModel.run({ session_id: sessionId, model }).changes,
    setEffort: (sessionId, effort) => q.setEffort.run({ session_id: sessionId, effort }).changes,
    setDeskEffort: (channel, agent, effort) => q.setDeskEffort.run({ channel, agent, effort }).changes,
    setDeskModel: (channel, agent, model) => q.setDeskModel.run({ channel, agent, model }).changes,
    lastEndedSession: (channel, agent) => q.lastEndedSession.get(channel, agent) ?? null,
    setCompacting: (sessionId, trigger = null) => q.setCompacting.run({ session_id: sessionId, trigger }).changes,
    clearCompacting: (sessionId) => q.clearCompacting.run({ session_id: sessionId }).changes,
    clearDeskCompacting: (channel, agent) => q.clearDeskCompacting.run({ channel, agent }).changes,
    liveHookSessions: (channel, agent) => q.liveHookSessions.all(channel, agent),
    /** A conversation's session ids, newest first: the session and the ones it was forked from. */
    sessionChain: (sessionId) => {
      const chain = [];
      let id = sessionId;
      while (id && chain.length < 8 && !chain.includes(id)) {
        chain.push(id);
        id = q.getSession.get(id)?.parent_session ?? null;
      }
      return chain;
    },
    turnsInSessions: (channel, agent, sessions) =>
      q.turnsInSessions.get(channel, agent, JSON.stringify(sessions ?? [])),
    sessionsWithTurns: (channel, agent) => q.sessionsWithTurns.all(channel, agent).map((r) => r.session_id),
    /** `until`: when the usage limit this error is resets (ISO), or null. */
    setAwaiting: (sessionId, kind, message = null, code = null, until = null) => {
      const n = q.setAwaiting.run({ session_id: sessionId, kind, message, code: kind === 'error' ? code : null, until: kind === 'error' ? until : null }).changes;
      if (work.on) noteSession(sessionId);
      return n;
    },
    // Each of these changes what a desk waits on, which the work record
    // reads beside its state (noteWork): one test while it is not kept.
    clearAwaiting: (sessionId, { keepLimit = false } = {}) => { const n = q.clearAwaiting.run({ session_id: sessionId, keep: keepLimit ? 1 : 0 }).changes; if (work.on) noteSession(sessionId); return n; },
    clearDeskAwaiting: (channel, agent) => { const n = q.clearDeskAwaiting.run({ channel, agent }).changes; if (work.on) noteWork(channel, agent); return n; },
    clearDeskError: (channel, agent, { keepLimit = false } = {}) => { if (!keepLimit) q.clearDeskLimit.run({ channel, agent }); const n = q.clearDeskError.run({ channel, agent }).changes; if (work.on) noteWork(channel, agent); return n; },
    setDeskAwaiting: (channel, agent, kind, message = null, code = null) => {
      const n = q.setDeskAwaiting.run({ channel, agent, kind, message, code: kind === 'error' ? code : null, until: null }).changes;
      if (work.on) noteWork(channel, agent);
      return n;
    },
    deskLimits: () => q.deskLimits.all(),
    clearDeskLimit: (channel, agent) => q.clearDeskLimit.run({ channel, agent }).changes,
    endSession: (sessionId) => { const n = q.endSession.run({ session_id: sessionId }).changes; if (work.on) noteSession(sessionId); return n; },
    insertTurn: (t) =>
      n(q.insertTurn.run({
        channel: t.channel,
        agent: t.agent,
        session_id: t.session_id,
        role: t.role,
        text: t.text ?? null,
        tool_name: t.tool_name ?? null,
        // The statement names every parameter, so a caller that omits one
        // fails the whole insert — which is what happened the day this column
        // was added to the statement and not here.
        via: t.via ?? null,
        code: t.code ?? null,
      }).lastInsertRowid),
    // Oldest-first, because that is the order a conversation is read in.
    // `before`: older than that turn id, for paging back (board.mobile: a
    // phone opens a desk at its newest page and scrolls up for more).
    // `hide`: context tags left out in the query, so a page of `limit` is
    // that many served rows and since/before step past what is left out.
    recentTurns: (channel, agent, { since = 0, before = null, limit = 80, sessions = null, hide = null } = {}) =>
      q.recentTurns.all({ channel, agent, since, before: before ?? Number.MAX_SAFE_INTEGER, limit, sessions: sessions?.length ? JSON.stringify(sessions) : null, hide: hide?.length ? JSON.stringify(hide) : null }).reverse(),
    turnsOutsideGaps: (channel, agent, gaps, { since = 0, before = null, limit = 80, hide = null } = {}) =>
      q.turnsOutsideGaps.all({ channel, agent, gaps: JSON.stringify(gaps), since, before: before ?? Number.MAX_SAFE_INTEGER, limit, hide: hide?.length ? JSON.stringify(hide) : null }).reverse(),
    /** How many reopens a host still owes this desk: asked, and not said finished. */
    openReopens: (channel, agent) => n(q.openReopens.get(channel, agent).n),
    /** Every desk a host still owes a reopen, as openReopens counts them: one read for a floor. */
    reopensOwed: () => q.reopensOwed.all(),
    /** SQLite time text, or null: read it through iso(). */
    lastReopenDone: (hostId) => q.lastReopenDone.get(hostId)?.at ?? null,
    floorSessions: () => q.floorSessions.all(),
    lastTurns: () => q.lastTurns.all(),
    turnCounts: () => q.turnCounts.all(),
    deskLastMessage: (channel, agent, session = null) => (session ? q.deskLastMessageIn.get(channel, agent, session) : q.deskLastMessage.get(channel, agent)) ?? null,
    // Reversed here rather than in SQL: the screen types them in the order they
    // happened, and LIMIT has to keep the newest end.
    deskCommands: (channel, agent, n) => q.deskCommands.all(channel, agent, n).reverse(),
    deskLastUserTurn: (channel, agent, session = null) => (session ? q.deskLastUserTurnIn.get(channel, agent, session) : q.deskLastUserTurn.get(channel, agent)) ?? null,
    deskLastTurn: (channel, agent) => q.deskLastTurn.get(channel, agent) ?? null,
    // Names filled in here rather than in SQL: the derivation is JavaScript, and
    // duplicating it as SQL string surgery is exactly how two answers to "what
    // is this agent called" start to disagree.
    listPersonas: () => q.listPersonas.all().map((r) => ({ ...r, persona: r.persona ?? humanName(r.agent) })),
    /**
     * Everything an operator has chosen, as { agent: { persona, gender } }.
     *
     * Separate from `listPersonas` because that one is per *desk* and only
     * knows agents that have taken a seat. A profile outlives its seats: an
     * agent renamed on one channel must answer to that name on a channel where
     * it has never posted a hook event, which is most of them.
     */
    listProfiles: () => Object.fromEntries(
      q.listProfiles.all().map((r) => [r.agent, {
        persona: r.persona, gender: r.gender, shirt: r.shirt, hair: r.hair, skin: r.skin,
      }])
    ),
    /** A desk's own last conversation in a folder, or null (D2). */
    lastSessionAt: (channel, agent, cwd) => q.lastSessionAt.get(channel, agent, cwd, cwd)?.session_id ?? null,
    /** The agent that last worked in each folder: [{ cwd, channel, agent }]. */
    lastAgentsByCwd: () => q.lastAgentsByCwd.all().map(({ cwd, channel, agent }) => ({ cwd, channel, agent })),
    /**
     * Set what an operator has chosen about an agent — for every channel at once,
     * because these belong to the agent and not to one of its desks.
     *
     * Fields left `undefined` are untouched, so the name and the avatar can be
     * edited independently without either erasing the other. `channel` is
     * accepted and ignored: every caller has one to hand, and the admin log
     * records which board the operator was looking at when they did it.
     */
    // One agent's sessions are one agent (desk_twins): what is chosen for
    // any of its names is chosen for all of them.
    setProfile: (_channel, agent, { persona = null, gender = null, shirt = null, hair = null, skin = null } = {}) =>
      familyOf(agent).reduce((n, a) => n + q.upsertProfile.run({ agent: a, persona, gender, shirt, hair, skin }).changes, 0),
    ensurePersona,
    /** Whether an agent has had a desk on this board, on any floor. */
    everSeated: (agent) => !!q.everSeated.get({ agent }),
    /** Whether this floor has a seat for the agent: a desk the board draws. */
    hasSeat: (channel, agent) => !!q.getPersona.get(channel, agent),
    pruneTurns: (keep = TURN_RETENTION) => q.pruneTurns.run({ keep }).changes,

    // ─── Hosting ────────────────────────────────────────────────────────────
    // `seats`: whether it said it can put a second desk in a folder; a host
    // from before seats says nothing, and is not asked for one.
    // `uploads`: whether it fetches a message's attachments (issue #31).
    // `signins` / `signedOut`: it runs Claude Code's sign-in for `signin`
    // work, and whether Claude Code is signed out there now (host/auth.js).
    registerHost: (hostId, name, tmuxSession = null, seats = false, uploads = false, reconnects = false, { signins = false, signedOut = false } = {}) =>
      heardHost(hostId, () => q.upsertHost.run({ host_id: hostId, name, tmux_session: tmuxSession, seats: seats ? 1 : 0, uploads: uploads ? 1 : 0, reconnects: reconnects ? 1 : 0, signins: signins ? 1 : 0, signed_out: signedOut ? 1 : 0 }).changes, false),
    hostTakesUploads: (hostId) => !!q.hostUploads.get(hostId)?.uploads,
    hostReconnects: (hostId) => !!q.hostReconnects.get(hostId)?.reconnects,
    /** Whether the host takes `team` work (Team templates), from its last registration. */
    hostTakesTeams: (hostId) => !!q.hostTeams.get(hostId)?.teams,
    setHostTeams: (hostId, yes) => q.setHostTeams.run(yes ? 1 : 0, hostId).changes,
    // --- add-ons (contract board.addons) ----------------------------------------
    /** Which version of add-ons the host runs, from its last registration: 0 is none. */
    hostAddons: (hostId) => Number(db.prepare('SELECT addons FROM hosts WHERE host_id = ?').get(hostId)?.addons) || 0,
    setHostAddons: (hostId, n) => db.prepare('UPDATE hosts SET addons = ? WHERE host_id = ?').run(Number.isInteger(n) && n > 0 ? n : 0, hostId).changes,
    /** Every add-on, oldest first. `view: false` leaves the view's html (up to 4 MB a row) unread, for a reader that only lists. */
    listAddons: ({ view = true } = {}) => db.prepare(`SELECT id, host_id, manifest, icon, ${view ? 'view' : 'view IS NOT NULL AS has_view'}, source, is_on, all_floors, floors, settings, secret_keys, added_at FROM addons ORDER BY added_at, id`).all().map(addonOf),
    getAddon: (id) => { const r = db.prepare('SELECT * FROM addons WHERE id = ?').get(id); return r ? addonOf(r) : null; },
    /** How many there are: what every "with none added, nothing new" check asks first. */
    countAddons: () => db.prepare('SELECT COUNT(*) AS n FROM addons').get().n,
    /**
     * Add one, or replace the one with its id. A replace keeps when it was
     * first added, so the list does not reorder under the person.
     */
    putAddon: (a) => db.prepare(
      `INSERT INTO addons (id, host_id, manifest, icon, view, source, is_on, all_floors, floors, settings, secret_keys)
       VALUES (@id, @host_id, @manifest, @icon, @view, @source, @is_on, @all_floors, @floors, @settings, @secret_keys)
       ON CONFLICT(id) DO UPDATE SET host_id = excluded.host_id, manifest = excluded.manifest, icon = excluded.icon, view = excluded.view,
         source = excluded.source, is_on = excluded.is_on, all_floors = excluded.all_floors, floors = excluded.floors,
         settings = excluded.settings, secret_keys = excluded.secret_keys`
    ).run({
      id: a.id, host_id: a.host_id, manifest: JSON.stringify(a.manifest), icon: a.icon ?? null, view: a.view ?? null, source: a.source ?? null,
      is_on: a.on ? 1 : 0, all_floors: a.all_floors ? 1 : 0, floors: JSON.stringify(a.floors ?? []),
      settings: JSON.stringify(a.settings ?? {}), secret_keys: JSON.stringify(a.secret_keys ?? []),
    }).changes,
    /** Change what the owner chose for one: any of on, all_floors, floors, settings, secret_keys. */
    setAddon: (id, { on, all_floors, floors, settings, secret_keys } = {}) => {
      const set = []; const args = [];
      if (on !== undefined) { set.push('is_on = ?'); args.push(on ? 1 : 0); }
      if (all_floors !== undefined) { set.push('all_floors = ?'); args.push(all_floors ? 1 : 0); }
      if (floors !== undefined) { set.push('floors = ?'); args.push(JSON.stringify(floors)); }
      if (settings !== undefined) { set.push('settings = ?'); args.push(JSON.stringify(settings)); }
      if (secret_keys !== undefined) { set.push('secret_keys = ?'); args.push(JSON.stringify(secret_keys)); }
      return set.length ? db.prepare(`UPDATE addons SET ${set.join(', ')} WHERE id = ?`).run(...args, id).changes : 0;
    },
    /** Its row, and what its view kept. The work record stays until it is old: added again, a reader finds it. */
    removeAddon: (id) => {
      const n = db.prepare('DELETE FROM addons WHERE id = ?').run(id).changes;
      db.prepare('DELETE FROM addon_store WHERE addon_id = ?').run(id);
      return n;
    },

    // --- what a view keeps (contract board.addons, "storage") -------------------
    /** One value as it was stored (JSON text), or undefined. */
    addonStoreGet: (id, key) => db.prepare('SELECT value FROM addon_store WHERE addon_id = ? AND key = ?').get(id, key)?.value,
    /** Every key an add-on has, in order, each with the bytes of its value. */
    addonStoreKeys: (id) => db.prepare('SELECT key, LENGTH(CAST(value AS BLOB)) AS bytes FROM addon_store WHERE addon_id = ? ORDER BY key').all(id),
    addonStoreSet: (id, key, value) => db.prepare(
      `INSERT INTO addon_store (addon_id, key, value) VALUES (?, ?, ?)
       ON CONFLICT(addon_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
    ).run(id, key, value).changes,
    addonStoreDelete: (id, key) => db.prepare('DELETE FROM addon_store WHERE addon_id = ? AND key = ?').run(id, key).changes,
    /** All of it: an add-on replaced from another source is another program, and is handed nothing the last one kept. */
    addonStoreClear: (id) => db.prepare('DELETE FROM addon_store WHERE addon_id = ?').run(id).changes,

    // --- the work record (contract board.addons, "the work record") -------------
    /** Whether it is being kept: an add-on that reads it is added. */
    workOn: () => work.on,
    /** Read that again from the rows: after an add-on is added, replaced or removed (src/addons.js). */
    workRefresh: () => { workRefresh(); return work.on; },
    /** A desk's open span made to agree with its row as it stands (src/addons.js, at the first reader's add). Nothing while the record is not kept. */
    noteWork: (channel, agent) => { if (work.on) noteWork(channel, agent); },
    /** A turn's figures, when its end changed nothing on the desk (src/floor.js, 'state'). */
    noteUsage: (channel, agent, usage) => { if (work.on && usage) noteUsage(channel, agent, usage); },
    /** The floors that have a record: one can outlive the last desk that was on it. */
    workFloors: () => db.prepare('SELECT DISTINCT channel FROM work_spans').all().map((r) => r.channel),
    /** Told when that changes, with the new word. */
    onWork: (fn) => { work.heard.add(fn); },
    /** How the floor says which kind of prompt stands on a desk (noteWork): a permission and a question are one word in the rows. */
    workAsk: (fn) => { work.askOf = fn; },
    /**
     * Spans of these floors that touch [from, to), oldest first by id, past
     * `cursor`. One that crosses either end is given whole. The times are
     * SQLite's text, UTC: read them through iso().
     */
    readWork: ({ channels, from, to, cursor = 0, limit = 1000 }) => (channels.length ? db.prepare(
      `SELECT id, channel, agent, host_id, session_id, kind, ask, started_at, ended_at, cut, tokens_in, tokens_out, cost_usd, model
         FROM work_spans
        WHERE channel IN (${channels.map(() => '?').join(', ')}) AND id > ? AND started_at < ? AND (ended_at IS NULL OR ended_at > ?)
        ORDER BY id LIMIT ?`
    ).all(...channels, cursor, to, from, limit) : []),
    /**
     * Close, as cut, every open span whose computer `gone` says is away: at
     * the last time it was heard. A desk still working when it is heard
     * again begins another then (heardHost).
     */
    cutWorkGone: (gone) => {
      let n = 0;
      for (const { host_id: hostId } of work.openHosts.all()) if (gone(hostId)) n += work.cut.run({ host_id: hostId }).changes;
      return n;
    },
    /** Rows that ended more than `days` ago go. An open one never does. */
    pruneWork: (days = 400) => db.prepare(`DELETE FROM work_spans WHERE ended_at IS NOT NULL AND ended_at < datetime('now', ?)`).run(`-${Math.max(1, Math.floor(days))} days`).changes,
    /** Whether the host takes `rename` work (0.18.4), from its last registration. */
    hostTakesRenames: (hostId) => !!q.hostRenames.get(hostId)?.renames,
    setHostRenames: (hostId, yes) => q.setHostRenames.run(yes ? 1 : 0, hostId).changes,
    /** Whether the host sends notes in front of a message (`before`, OR-222). */
    hostTakesBefore: (hostId) => !!q.hostBefore.get(hostId)?.notes_before,
    setHostBefore: (hostId, yes) => q.setHostBefore.run(yes ? 1 : 0, hostId).changes,
    touchHost: (hostId) => heardHost(hostId, () => q.touchHost.run(hostId).changes, true),
    /** The words a host was refused in at registration (F4), or null to clear them. A host with no row has no desks to say them on. */
    setHostRefused: (hostId, why) => q.setHostRefused.run(why ?? null, hostId).changes,
    listHosts: () => q.listHosts.all(),
    setHostedHolder: (channel, agent, { windowId = null, outsidePid = null, windowOpen = null, holders = 0, clients = 0 } = {}) => {
      const n = q.setHostedHolder.run({ channel, agent, window_id: windowId, outside_pid: outsidePid, window_open: windowOpen, holders, clients }).changes;
      // Work begins at this only when the floor is the holder. A tab that
      // went away without a word leaves the desk reading `working`, and with
      // nobody holding it that was work until the next registration.
      if (work.on) noteWork(channel, agent, null, { endOnly: !windowId });
      return n;
    },
    hostDesk: (channel, agent, hostId, cwd, { windowId = null, outsidePid = null, windowOpen = null, holders = 0, scope = null, keepState = false } = {}) => {
      const n = q.upsertHostedDesk.run({
        channel, agent, host_id: hostId, cwd, window_id: windowId, outside_pid: outsidePid,
        window_open: windowOpen, holders, scope, keep_state: keepState ? 1 : 0,
      }).changes;
      // A registration that resets the desk to idle ends its span.
      // One whose state is kept has nothing to open here: what the board
      // has is from before, and the host says each desk's turn in the events
      // that follow (`turn_state`, src/floor.js), which opens it. Opened here,
      // a desk a crash left reading working got a span of a few hundredths
      // of a second at the next start, until its computer said idle.
      // It ends one, though: a conversation an editor holds now, or a desk
      // that is another computer's.
      if (work.on) noteWork(channel, agent, null, { endOnly: keepState });
      return n;
    },
    setHostedSession: (channel, agent, sdkSessionId) =>
      q.setHostedSession.run({ channel, agent, sdk_session_id: sdkSessionId }).changes,
    // `usage`: a turn's figures, from the report that ended it (noteWork).
    setHostedState: (channel, agent, state, usage = null) => {
      const n = q.setHostedState.run({ channel, agent, state }).changes;
      if (work.on) noteWork(channel, agent, usage);
      return n;
    },
    setHostState: (hostId, state) => {
      const n = q.setHostState.run({ host_id: hostId, state }).changes;
      if (work.on) for (const d of work.desksOf.all(hostId)) noteWork(d.channel, d.agent);
      return n;
    },
    listHostedDesks: () => q.listHostedDesks.all(),
    hostedDesk: (channel, agent) => q.hostedDesk.get(channel, agent) ?? null,
    enqueueHostWork: (hostId, channel, agent, kind, payload) =>
      n(q.enqueueHostWork.run({ host_id: hostId, channel, agent, kind, payload: JSON.stringify(payload ?? {}) }).lastInsertRowid),
    takeHostWork,
    /** One item of a host's, whatever has become of it, or null (notesUnsaid). */
    hostWorkItem: (hostId, id) => { const r = q.workItem.get(id, hostId); return r ? workOf(r) : null; },
    /** The messages of this item's desk, on its host, that carried a room's notes, oldest first (notesUnsaid). */
    notesWork: (id) => q.notesWork.all(id).map(workOf).filter((w) => w.payload.before?.length),
    /** Say on an item that its notes were given back: on its row, so it holds over a restart of the board. */
    markNotesLost: (id) => q.markNotesLost.run(id).changes,
    doneHostWork,
    releaseHostWork,
    unfinishedHostWork,
    /** Hand a taken item out again: it was never started, or it is safe to do twice. */
    rehandHostWork: (id) => db.prepare(`UPDATE host_outbox SET taken_at = NULL, boot = NULL WHERE id = ? AND done_at IS NULL`).run(id).changes,
    pruneHostWork: () => q.pruneHostWork.run().changes,
    /** Desks left by a take that never seated, found as this board started, with the work to ask again (see the clean-up beside `awaiting_code`). Read once. */
    neverSeated: () => (db.neverSeated ?? []).splice(0),
    /**
     * A hosted session only learns its own id on its first turn, so the message
     * that started it was filed under a placeholder. Move those turns to the
     * real id and drop the placeholder, so the conversation is one conversation.
     */
    rekeySession: db.transaction((channel, agent, from, to) => {
      const moved = q.rekeyTurns.run({ channel, agent, from, to }).changes;
      q.deleteSession.run(from);
      return moved;
    }),
  };
}
