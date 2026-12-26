import express from 'express';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SERVER_CHANNEL } from './auth.js';
import {
  applyBackup, applyFloor, backupFilename, buildBackup, floorsIn, snapshotBeforeRestore, validateBackup,
} from './backup.js';
import { CHANGES_ON, makeChanges } from './changes.js';
import { createFloorRouter, deliverable, nudgeable, viewerOf, viewKey, guestOf, guestFloors, awayHoursOf, walkAwayOn, walkAwayRev, AUTOPILOT_STALE, AUTOPILOT_RUNAWAY } from './floor.js';
// The same derivation the store uses, so a row for an agent with no persona row
// yet shows the name it is about to be given rather than a raw id for one poll.
import { humanName } from './db.js';
import { createTeamsLayoutRouter } from './teams-layout.js';
import { PALETTE, SHIRTS, DEFAULT_HAIR, DEFAULT_SKIN } from './palette.js';
import {
  agentBoard, agentKey, agentLoadIndex, channelCounts, index, iso, ZERO_COUNTS,
} from './agent-state.js';

/**
 * The dashboard: a small web UI (served at `/`), the JSON endpoints it polls,
 * and the operator actions it can take. Everything is derived from the same
 * SQLite database the MCP tools write to.
 *
 * The read half was originally the whole file, on the principle that the board
 * should only ever reflect coordination and never influence it. `/api/admin/*`
 * breaks that on purpose, because the alternative was worse: closing a stuck
 * task or clearing a dead agent's backlog meant hand-editing SQLite, and the
 * MCP surface already let any agent do both to anyone (complete_task has no
 * ownership check; poll_messages takes an `agent` override). These endpoints
 * grant no new authority — they make an existing one deliberate, attributed to
 * `operator`, and logged where the board can show it.
 *
 * `sessions` is the live MCP session registry owned by server.js, which prunes
 * superseded and idle entries so a row in it means "a window we've heard from
 * lately" rather than "a window that once said hello".
 */

const UI_DIR = fileURLToPath(new URL('./ui', import.meta.url));
// What the add-on window's page is sent with (GET /addon, below). Exported
// for the suite that reads it; the one value, so a second header written by
// hand somewhere cannot drift from it.
export const ADDON_PAGE_CSP = "frame-src 'self'";

// How many unfinished tasks per channel /api/state carries in full. The counts
// are always exact; this bounds only the list the task dialog offers, because
// this payload is refetched every couple of seconds.
const TASK_LIST_MAX = 25;

// Same idea for a backlog. The count on the pill is always exact; this bounds
// only the rows the dialog offers to act on.
const BACKLOG_LIST_MAX = 25;

function buildState(store, sessions, sessionStats, meta) {
  const nowMs = Date.now();

  const liveByKey = new Map();   // `${channel}\u0000${agent}` -> session count
  const liveSessions = [];
  for (const s of Object.values(sessions)) {
    liveSessions.push({
      id: s.id.slice(0, 8),
      channel: s.channel,
      agent: s.agent,
      connected_at: s.connected_at,
      last_seen: s.last_seen,
    });
    if (s.channel && s.agent) {
      const k = `${s.channel}\u0000${s.agent}`;
      liveByKey.set(k, (liveByKey.get(k) ?? 0) + 1);
    }
  }

  const agentRows = store.listAllAgents();
  // The backlog dialog lists the messages, not just their number. Board-only:
  // the floor's pills open this same dialog, and it reads them from here.
  const backlogByAgent = index(store.unreadMessages(), (m) => agentKey(m.channel, m.agent));
  // Fetched once and indexed rather than queried per agent: /api/state is polled
  // every couple of seconds and every desk would otherwise cost a lookup.
  const hostedByAgent = new Map(store.listHostedDesks().map((h) => [agentKey(h.channel, h.agent), h]));
  // The per-agent workload the floor draws from too — see agent-state.js.
  const idx = agentLoadIndex(store);
  const { unassignedByChannel } = idx;
  // The five numbers a channel header prints, shaped once — the floor prints the
  // same line under each storey and imports the same helper.
  const counts = channelCounts(store);
  const archivedAt = new Map(
    store.listChannelFlags().filter((f) => f.archived_at).map((f) => [f.channel, f.archived_at])
  );
  const tasksByChannel = index(store.boardTasks(), (t) => t.channel);
  const buildingOf = store.floorBuildings();
  const titleOf = store.floorTitles?.() ?? new Map();


  // Channels known to the database, plus any a live session claims but that has
  // yet to write anything.
  const channelNames = new Set(store.listAllChannels());

  // Who each agent is called. One name per agent id, for every channel at once —
  // read straight from the names table rather than from the per-desk seating
  // rows, because a name outlives its seats: an agent renamed while working on
  // one channel must answer to that name on a channel it has never sat down in.
  const profiles = store.listProfiles();
  for (const s of liveSessions) if (s.channel) channelNames.add(s.channel);

  const agentsByChannel = index(agentRows, (r) => r.channel);
  // A session whose agent has never called a tool still deserves a row.
  for (const s of liveSessions) {
    if (!s.channel || !s.agent) continue;
    const list = agentsByChannel.get(s.channel) ?? [];
    if (!list.some((a) => a.agent === s.agent)) {
      list.push({ channel: s.channel, agent: s.agent, last_seen: null, status: null, status_detail: null, status_at: null, status_expires_at: null, last_action: null, last_action_at: null, poll_cursor: 0 });
      agentsByChannel.set(s.channel, list);
    }
  }

  const channels = [...channelNames].sort().map((channel) => {
    // Chosen names first, then the derived default for every agent that has not
    // been renamed. The map has to be *complete*, not merely correct: it is what
    // resolves a name anywhere the id appears — a task's requester, a reassign
    // dropdown, a dialog heading — and a half-filled one silently falls back to
    // raw ids in exactly those places while the agent rows show proper names.
    const personas = {};
    for (const a of agentsByChannel.get(channel) ?? []) {
      personas[a.agent] = profiles[a.agent]?.persona ?? humanName(a.agent);
    }
    const allAgents = (agentsByChannel.get(channel) ?? [])
      .slice()
      .sort((a, b) => a.agent.localeCompare(b.agent))
      .map((a) => {
        const k = agentKey(channel, a.agent);
        // Presence included: the floor draws it too, and a desk that disagreed
        // with its own row about whether the agent is connected would be worse
        // than not showing it at all.
        return {
          agent: a.agent,
          // The display name. `agent` stays alongside it everywhere it is shown:
          // the name is for reading, the id is what routes. Read from the same
          // map the dialogs use, so a row and a heading cannot disagree.
          persona: personas[a.agent],
          // The board draws no avatars, but it is where the dialog that edits
          // one is opened from, so every current value has to reach it.
          gender: profiles[a.agent]?.gender ?? 'neutral',
          shirt: profiles[a.agent]?.shirt ?? SHIRTS[0],
          hair: profiles[a.agent]?.hair ?? DEFAULT_HAIR,
          skin: profiles[a.agent]?.skin ?? DEFAULT_SKIN,
          ...agentBoard(a, idx, nowMs, liveByKey.get(k) ?? 0),
          // Whether the operator can nudge this agent — the same verdict the
          // floor's bell shows, so the two nudge surfaces agree. `opens` says
          // the desk has no window and the nudge will open one first: see
          // nudgeable().
          nudge: (() => {
            const v = nudgeable(hostedByAgent.get(k), nowMs);
            return v.error
              ? { ok: false, code: v.code, reason: v.error }
              : { ok: true, host: v.hosted.host_name ?? v.hosted.host_id, opens: !!v.opens };
          })(),
          unread_list: (backlogByAgent.get(k) ?? []).slice(0, BACKLOG_LIST_MAX).map((m) => ({
            id: m.id,
            from: m.from,
            to: m.to,
            body: m.body,
            created_at: iso(m.created_at),
          })),
          retired: !!a.retired_at,
          retired_at: iso(a.retired_at),
        };
      });

    // Retired agents ship in their own list rather than being dropped: the board
    // shows a "retired (N)" affordance, because silently omitting a row is the
    // one way this feature could mislead rather than declutter.
    const agents = allAgents.filter((a) => !a.retired);
    const retiredAgents = allAgents.filter((a) => a.retired);

    const n = counts.get(channel) ?? ZERO_COUNTS;
    const tasks = { open: n.open, claimed: n.claimed, done: n.done };
    const unfinished = tasksByChannel.get(channel) ?? [];
    return {
      channel,
      // Every name on this channel, so a dialog can render "requested by
      // <name>" for an agent that has no row of its own.
      personas,
      archived: archivedAt.has(channel),
      archived_at: iso(archivedAt.get(channel)),
      building: buildingOf.get(channel) ?? null,
      title: titleOf.get(channel) ?? null,
      connected: agents.filter((a) => a.presence === 'connected').length,
      agents,
      retired_agents: retiredAgents,
      tasks: { ...tasks, unassigned_open: unassignedByChannel.get(channel) ?? 0 },
      // The counts above are exact; this list is capped (see TASK_LIST_MAX) and
      // exists so the task dialog can name a task rather than just count it.
      task_list: unfinished.slice(0, TASK_LIST_MAX).map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        assignee: t.assignee,
        claimed_by: t.claimed_by,
        // Who asked for the work. The dialog leads with this rather than with
        // the assignee, which the row's own dropdown already shows.
        created_by: t.created_by,
        updated_at: iso(t.updated_at),
      })),
      task_list_total: unfinished.length,
      messages: n.messages,
      contracts: n.contracts,
    };
  });

  const visible = channels.filter((c) => !c.archived);

  return {
    server: {
      name: meta.name,
      version: meta.version,
      protocol: meta.protocol ?? null,
      commit: meta.commit ?? null,
      port: meta.port,
      db_path: meta.dbPath,
      claim_ttl_minutes: meta.claimTtlMinutes,
      session_ttl_minutes: meta.sessionTtlMinutes,
      // Lifetime connection churn. Clients that open a session per turn instead
      // of reusing one show up here as a large `superseded`.
      session_stats: { ...(sessionStats ?? {}) },
      started_at: meta.startedAt,
      uptime_seconds: Math.round((nowMs - Date.parse(meta.startedAt)) / 1000),
      now: new Date(nowMs).toISOString(),
    },
    sessions: liveSessions.sort((a, b) => (a.channel ?? '').localeCompare(b.channel ?? '')),
    buildings: store.listBuildings(),
    // The colours a picker may offer, sent rather than hard-coded in the page:
    // the endpoint validates against this same list, so a swatch that appears
    // is a swatch that will save. Static and small — a few hundred bytes on a
    // payload that already carries every agent on the board.
    palette: PALETTE,
    channels,
    // Totals describe the board as displayed, so archived channels and retired
    // agents are excluded — a header that counts things you can't see is worse
    // than no header. Both are reported separately so nothing is hidden silently.
    totals: {
      channels: visible.length,
      agents: visible.reduce((n, c) => n + c.agents.length, 0),
      // Agents, not sessions: one window can churn through many sessions, and
      // "2 agents · 21 connected" is a nonsense sentence.
      connected: visible.reduce((n, c) => n + c.connected, 0),
      live_sessions: liveSessions.length,
      open_tasks: visible.reduce((n, c) => n + c.tasks.open, 0),
      claimed_tasks: visible.reduce((n, c) => n + c.tasks.claimed, 0),
      archived_channels: channels.length - visible.length,
      retired_agents: channels.reduce((n, c) => n + c.retired_agents.length, 0),
    },
  };
}

/**
 * The operator surface. Every route here is a write, so every route goes through
 * auth.adminGuard — which on this build checks only that the request did not come
 * from another origin, since the dashboard has no credential of its own. Every
 * route also leaves an `admin_events` row behind, which the activity feed shows.
 * Identity is always the literal `operator`, never a borrowed agent name, so a
 * human's cleanup can never be mistaken for an agent finishing work.
 *
 * Channel and agent names travel in the JSON body rather than the path: they're
 * free-form strings, and a path segment would need encoding conventions that
 * only exist to be got wrong.
 */
function createAdminRouter({ store, auth, closeSessionsFor, meta, floorsMoved = () => {} }) {
  const router = express.Router();

  router.use(auth.adminGuard);

  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const bad = (res, error) => res.status(400).json({ error });
  const missing = (res, error) => res.status(404).json({ error });

  /** Pull and validate the (channel, agent) pair every agent route needs. */
  const pair = (req) => ({ channel: str(req.body?.channel), agent: str(req.body?.agent) });
  /** Does this agent have a row at all? unreadCounts has one per agent row. */
  const agentRow = (channel, agent) =>
    store.unreadCounts().find((r) => r.channel === channel && r.agent === agent) ?? null;

  // Mark a backlog read on the agent's behalf. The store clamps with
  // MAX(poll_cursor, …) so this can only ever move forward — a stale dialog
  // can't rewind a cursor and resurrect messages the agent already dealt with.
  router.post('/agent/advance', (req, res) => {
    const { channel, agent } = pair(req);
    const upTo = Number(req.body?.up_to_id);
    if (!channel || !agent) return bad(res, 'channel and agent are required');
    if (!Number.isInteger(upTo) || upTo < 0) return bad(res, 'up_to_id must be a non-negative integer');
    const row = agentRow(channel, agent);
    if (!row) return missing(res, `no agent "${agent}" on channel "${channel}"`);
    const before = row.unread;
    store.advancePollCursor(channel, agent, upTo);
    const after = agentRow(channel, agent)?.unread ?? 0;
    store.logAdmin(channel, 'advance', {
      target: agent,
      detail: `marked ${before - after} message(s) read up to id ${upTo}`,
    });
    res.json({ ok: true, channel, agent, cursor: upTo, cleared: before - after, unread: after });
  });

  /**
   * Take an agent off the board: clear its backlog, close its live sessions, flag
   * the row retired.
   *
   * Closing the sessions is what makes this meaningful rather than cosmetic. An
   * unknown session id answers 404, which the MCP spec tells clients to
   * re-initialise on — so a window that's still alive comes straight back and
   * un-retires itself (see touchAgent), while a dead one stays gone. "Prove
   * you're alive or stay off the board."
   */
  router.post('/agent/retire', (req, res) => {
    const { channel, agent } = pair(req);
    if (!channel || !agent) return bad(res, 'channel and agent are required');
    const row = agentRow(channel, agent);
    if (!row) return missing(res, `no agent "${agent}" on channel "${channel}"`);
    if (row.unread_max_id) store.advancePollCursor(channel, agent, row.unread_max_id);
    const closed = closeSessionsFor({ channel, agent });
    store.retireAgent(channel, agent);
    store.logAdmin(channel, 'retire', {
      target: agent,
      detail: `cleared ${row.unread} unread, closed ${closed} live session(s)`,
    });
    res.json({ ok: true, channel, agent, cleared: row.unread, sessions_closed: closed });
  });

  router.post('/agent/unretire', (req, res) => {
    const { channel, agent } = pair(req);
    if (!channel || !agent) return bad(res, 'channel and agent are required');
    if (!store.unretireAgent(channel, agent)) return missing(res, `no agent "${agent}" on channel "${channel}"`);
    store.logAdmin(channel, 'unretire', { target: agent, detail: 'restored to the board' });
    res.json({ ok: true, channel, agent });
  });

  /**
   * Point a message at a different agent, or at everyone.
   *
   * A message is a record of something said, so this rewrites history in a way
   * reassigning a task does not — a task changing hands is the normal course of
   * events, a message changing addressee is not. It is here because the backlog
   * dialog needs it and the operator is the human in the middle either way; the
   * admin log keeps who did it, which is the part that makes it recoverable.
   */
  router.post('/message/reassign', (req, res) => {
    const channel = str(req.body?.channel);
    const id = Number(req.body?.id);
    const to = str(req.body?.to) || null;
    if (!channel || !Number.isInteger(id)) return bad(res, 'channel and a numeric id are required');
    const row = store.messageById(channel, id);
    if (!row) return missing(res, `no message #${id} on channel "${channel}"`);
    if (to && !agentRow(channel, to)) return missing(res, `no agent "${to}" on channel "${channel}"`);
    const changes = store.reassignMessage(channel, id, to);
    store.logAdmin(channel, 'message.reassign', {
      target: to ?? '(everyone)',
      detail: `#${id} was addressed to ${row.to ?? '(everyone)'}`,
    });
    res.json({ ok: true, channel, id, to, changes });
  });

  router.post('/task/close', (req, res) => {
    const channel = str(req.body?.channel);
    const id = Number(req.body?.id);
    if (!channel || !Number.isInteger(id)) return bad(res, 'channel and an integer id are required');
    const note = str(req.body?.note) ?? 'closed from the dashboard by the operator';
    if (!store.completeTask(channel, id, note, 'operator')) {
      return missing(res, `task #${id} not found on "${channel}", or already done`);
    }
    store.logAdmin(channel, 'task.close', { target: `#${id}`, detail: note });
    res.json({ ok: true, channel, id, note });
  });

  router.post('/task/reassign', (req, res) => {
    const channel = str(req.body?.channel);
    const id = Number(req.body?.id);
    if (!channel || !Number.isInteger(id)) return bad(res, 'channel and an integer id are required');
    // An explicit null is meaningful: it puts the task back in the unassigned
    // pool for whoever picks it up first.
    const assignee = str(req.body?.assignee);
    if (!store.reassignTask(channel, id, assignee)) {
      return missing(res, `task #${id} not found on "${channel}", or already done`);
    }
    store.logAdmin(channel, 'task.reassign', { target: `#${id}`, detail: assignee ? `assigned to ${assignee}` : 'unassigned' });
    res.json({ ok: true, channel, id, assignee });
  });

  // Archive is non-destructive and reversible, so it deliberately does NOT close
  // sessions: agents on the channel keep working, their writes keep landing, and
  // unarchiving shows the lot. Hiding is a statement about your attention, not
  // about their work.
  for (const [path, archived, action] of [['archive', true, 'channel.archive'], ['unarchive', false, 'channel.unarchive']]) {
    router.post(`/channel/${path}`, (req, res) => {
      const channel = str(req.body?.channel);
      if (!channel) return bad(res, 'channel is required');
      store.setChannelArchived(channel, archived, 'operator');
      store.logAdmin(channel, action, { target: channel, detail: archived ? 'hidden from the board' : 'restored to the board' });
      res.json({ ok: true, channel, archived });
    });
  }

  // The same pair one level down (issue #20): a desk put away by hand, and
  // brought back. Like archive it is a statement about the operator's
  // attention and not about the agent's work — the desk stays in the payload,
  // the counts and the operator queue, and nothing is closed. Unlike archive
  // nothing but the operator's own Restore clears it (Decided 5): the agent
  // coming back to life does not, and neither does anything starting on the
  // floor — see wakeChannel, which touches channel_flags only.
  for (const [path, hidden, action] of [['hide', true, 'desk.hide'], ['show', false, 'desk.show']]) {
    router.post(`/desk/${path}`, (req, res) => {
      const channel = str(req.body?.channel);
      const agent = str(req.body?.agent);
      if (!channel || !agent) return bad(res, 'channel and agent are required');
      store.setDeskHidden(channel, agent, hidden, 'operator');
      store.logAdmin(channel, action, { target: agent, detail: hidden ? 'hidden from the floor' : 'restored to the floor' });
      res.json({ ok: true, channel, agent, hidden });
    });
  }

  /* ---------- buildings (the service round, 2026-11-24) ---------- */

  // A bucket of floors (src/db.js, `buildings`). Each refusal is the store's
  // sentence, said as it is: a 409 for a building that cannot go yet, a 400
  // for a name, a 404 for an id this board does not have.
  const buildingAnswer = (res, r) => {
    if (!r.error) return res.json({ ok: true, ...r });
    const status = r.code === 'no_building' ? 404 : r.code === 'bad_name' ? 400 : 409;
    return res.status(status).json({ error: r.error, code: r.code, ...(r.floors ? { floors: r.floors } : {}) });
  };
  router.post('/building/create', (req, res) => buildingAnswer(res, store.createBuilding(req.body?.name)));
  router.post('/building/rename', (req, res) => {
    const id = str(req.body?.id);
    if (!id) return bad(res, 'id is required');
    return buildingAnswer(res, store.renameBuilding(id, req.body?.name));
  });
  router.post('/building/default', (req, res) => {
    const id = str(req.body?.id);
    if (!id) return bad(res, 'id is required');
    return buildingAnswer(res, store.setDefaultBuilding(id));
  });
  router.post('/building/delete', (req, res) => {
    const id = str(req.body?.id);
    if (!id) return bad(res, 'id is required');
    const out = store.deleteBuilding(id);
    floorsMoved();
    return buildingAnswer(res, out);
  });
  router.post('/floor/building', (req, res) => {
    const channel = str(req.body?.channel);
    const id = str(req.body?.building);
    if (!channel || !id) return bad(res, 'channel and building are required');
    if (!store.listAllChannels().includes(channel)) return missing(res, `no floor "${channel}" on this board`);
    const out = store.setFloorBuilding(channel, id);
    floorsMoved();
    return buildingAnswer(res, out);
  });

  /**
   * Permanent, unrecoverable deletion of everything on a channel. Guarded by
   * having to name the channel exactly: this is the one action on the board with
   * no undo, and the only backup is whatever the Docker volume happens to hold.
   */
  router.post('/channel/delete', (req, res) => {
    const channel = str(req.body?.channel);
    const confirm = str(req.body?.confirm);
    if (!channel) return bad(res, 'channel is required');
    if (confirm !== channel) return bad(res, 'confirm must exactly match the channel name');
    const closed = closeSessionsFor({ channel });
    const deleted = store.purgeChannel(channel, 'operator');
    res.json({ ok: true, channel, deleted, sessions_closed: closed });
  });

  /* ---------- saved prompts ---------- */

  /**
   * The operator's own library of messages, board-wide.
   *
   * Two rules and no more, because that is what was asked for: a title and a
   * body that are not empty, and no two prompts sharing a title. Nothing here
   * inspects the content — it is a message someone means to send, and a server
   * that second-guesses it would be wrong more often than it was right.
   *
   * Not written to admin_events: that table is channel-scoped (`channel NOT
   * NULL`) and a prompt belongs to no channel. Inventing one to satisfy the
   * column would put a lie in the audit trail to make a log line.
   */
  const promptFields = (req) => ({ title: str(req.body?.title), content: str(req.body?.content) });

  router.post('/prompt/create', (req, res) => {
    const { title, content } = promptFields(req);
    if (!title || !content) return bad(res, 'title and content are both required');
    if (store.savedPromptByTitle(title)) return bad(res, `a prompt called "${title}" already exists`);
    const id = store.createSavedPrompt(title, content);
    res.json({ ok: true, id, title });
  });

  router.post('/prompt/update', (req, res) => {
    const id = Number(req.body?.id);
    const { title, content } = promptFields(req);
    if (!Number.isInteger(id)) return bad(res, 'an integer id is required');
    if (!title || !content) return bad(res, 'title and content are both required');
    if (!store.getSavedPrompt(id)) return missing(res, `no saved prompt #${id}`);
    // Excluding itself, or renaming a prompt to the name it already has would
    // collide with itself and read as somebody else's.
    if (store.savedPromptByTitle(title, id)) return bad(res, `a prompt called "${title}" already exists`);
    store.updateSavedPrompt(id, title, content);
    res.json({ ok: true, id, title });
  });

  router.post('/prompt/delete', (req, res) => {
    const id = Number(req.body?.id);
    if (!Number.isInteger(id)) return bad(res, 'an integer id is required');
    const row = store.getSavedPrompt(id);
    if (!row) return missing(res, `no saved prompt #${id}`);
    store.deleteSavedPrompt(id);
    res.json({ ok: true, id, title: row.title });
  });

  /* ---------- server-wide actions ---------- */

  /**
   * Record something that isn't about one channel.
   *
   * Always attributed to the literal `operator`, because that is now the honest
   * answer: the dashboard has no sign-in, so the board knows a human did this and
   * nothing more. Filed under SERVER_CHANNEL, which the board never draws as a
   * card.
   */
  const logServer = (action, target, detail) =>
    store.logAdmin(SERVER_CHANNEL, action, { actor: 'operator', target, detail });

  /* ---------- backup and restore ---------- */

  /**
   * The whole board as one downloadable file. See src/backup.js for what is in it
   * and, more importantly, what isn't: the shared MCP secret never travels.
   */
  router.get('/backup', (_req, res) => {
    const doc = buildBackup({ store, meta: { ...meta, authMode: auth.mode } });
    const name = backupFilename();
    logServer('backup.export', name, `exported ${doc.counts ? Object.values(doc.counts).reduce((n, v) => n + v, 0) : 0} rows`);
    res.set('Content-Disposition', `attachment; filename="${name}"`);
    res.set('Cache-Control', 'no-store');
    res.json(doc);
  });

  /**
   * Load a backup over the top of this board.
   *
   * Everything currently here goes. A merge was the other option and it's the
   * wrong one: ids are per-board, so blending two histories produces a task #14
   * that means two different things depending on which half you read. Guarded the
   * same way channel deletion is — by making you type the word — and softened the
   * only way a destructive action can honestly be softened, by writing the current
   * board to the data directory first.
   */
  router.post('/backup/restore', (req, res) => {
    if (str(req.body?.confirm) !== 'RESTORE') {
      return bad(res, 'confirm must be the word RESTORE — a restore replaces everything currently on this board');
    }
    const doc = req.body?.backup;
    const problem = validateBackup(doc);
    if (problem) return bad(res, problem);

    const snapshot = snapshotBeforeRestore({ store, meta: { ...meta, authMode: auth.mode } });

    // validateBackup's structural checks can't rule out a row the live schema
    // refuses — a duplicate key, or data that predates a constraint this build
    // added (the format's whole job is to load across versions, so that case
    // is expected, not hand-edited). The restore is one transaction, so a
    // refused row rolls the whole thing back; answer with which row was
    // refused and the fact that nothing changed, because a bare 500 reads as
    // "the board might be half of each" — the exact fear a restoring operator
    // already has.
    let applied;
    try {
      applied = applyBackup({ store, doc });
    } catch (e) {
      return bad(res, `nothing was restored — the board is as it was. ${String(e.message ?? e)}`);
    }

    // Every live MCP session refers to channels and agents that were just
    // replaced. An unknown session id answers 404, which the spec tells clients
    // to re-initialise on, so a window that's still alive rejoins the restored
    // board. Closed after the apply, not before: applyBackup is one synchronous
    // transaction in a single-threaded process, so no request can slip between
    // the commit and this line — and closing first meant a restore refused
    // above bounced every live session over a board that never changed.
    const closed = closeSessionsFor({ all: true });

    // Logged after the restore, never before: the restore wipes admin_events, so a
    // row written first would be destroyed by the thing it was recording.
    logServer('backup.restore', doc.created_at ?? 'backup',
      `restored ${applied.rows} rows from a backup taken ${doc.created_at ?? 'at an unrecorded time'}` +
      (snapshot.saved ? `; previous board saved to ${snapshot.path}` : '; the pre-restore snapshot could not be written'));

    res.json({
      ok: true,
      restored_from: doc.created_at ?? null,
      source_version: doc.server?.version ?? null,
      rows: applied.rows,
      tables: applied.report,
      notes: applied.notes,
      sessions_closed: closed,
      snapshot,
      shared_secret: doc.auth?.shared_secret_fingerprint ?? null,
    });
  });

  /**
   * The floors a backup file holds, for the page to offer one: read only, the
   * file is posted and nothing on this board changes.
   */
  router.post('/backup/floors', (req, res) => {
    const doc = req.body?.backup;
    const problem = validateBackup(doc);
    if (problem) return bad(res, problem);
    const here = new Set(store.listAllChannels?.() ?? []);
    res.json({ created_at: doc.created_at ?? null, floors: floorsIn(doc).map((f) => ({ ...f, here: here.has(f.channel) })) });
  });

  /**
   * One floor of a backup over the same floor here, every other floor left as
   * it is (costmo, 2026-11-19: a floor that went on working on the Docker
   * instance after the full import, brought into the app's). Not the merge
   * the restore above refuses: the floor here is replaced, and only when it
   * is a stale copy of the file's (restoreFloor in db.js has the rules, and
   * refuses with nothing changed otherwise). Guarded like a floor's delete,
   * by typing its name; the board is written next to the database first, as
   * a full restore does. The floor's MCP sessions are closed so its windows
   * rejoin it as it now is.
   */
  router.post('/backup/restore-floor', (req, res) => {
    const channel = str(req.body?.channel);
    if (!channel) return bad(res, 'name the floor to restore');
    if (str(req.body?.confirm) !== channel) {
      return bad(res, `confirm must be the floor's name, ${channel}: its board record here is replaced by the file's`);
    }
    const doc = req.body?.backup;
    const problem = validateBackup(doc);
    if (problem) return bad(res, problem);
    const snapshot = snapshotBeforeRestore({ store, meta: { ...meta, authMode: auth.mode } });
    let applied;
    try {
      applied = applyFloor({ store, doc, channel });
    } catch (e) {
      return res.status(e.code === 'floor_newer_here' || e.code === 'no_such_floor' ? 409 : 400)
        .json({ error: `nothing was restored — ${String(e.message ?? e)}`, code: e.code ?? 'refused' });
    }
    const closed = closeSessionsFor({ channel });
    const rows = Object.values(applied.report).reduce((n, r) => n + (r.inserted ?? 0), 0);
    const moved = Object.entries(applied.renumbered).map(([t, r]) => `${r.count} ${t} renumbered from #${r.from} to #${r.to} on`).join('; ');
    store.logAdmin(channel, 'backup.restore_floor', { actor: 'operator', target: channel,
      detail: `restored ${rows} rows of ${channel} from a backup taken ${doc.created_at ?? 'at an unrecorded time'}${moved ? `; ${moved}` : ''}` +
        (snapshot.saved ? `; previous board saved to ${snapshot.path}` : '; the pre-restore snapshot could not be written') });
    res.json({ ok: true, channel, restored_from: doc.created_at ?? null, rows, tables: applied.report, renumbered: applied.renumbered, sessions_closed: closed, snapshot });
  });

  return router;
}

/*
 * A route that takes bytes: POST /api/floor/upload (issue #31).
 *
 * Every other operator route takes a sentence or an id from the page, and
 * adminGuard's reasoning (a CSRF lock, not authentication) was written for
 * those. This one takes up to 100 MB of whatever the operator dropped on the
 * box, so it is reasoned here on its own rather than by widening that comment.
 * Same-origin is still the only gate, on purpose: the dashboard has no
 * credential, and anything that can reach the board can already type into
 * every desk, which is a larger power than handing one a file. What changes
 * with bytes, and what holds each:
 *
 *   - Size. Refused at the declared length before a byte is read, and cut off
 *     at the cap while streaming when the length lied (src/uploads.js). The
 *     body never passes through a parser (server.js skips this path) and is
 *     never held whole in memory.
 *   - Disk. Staged in the database's own directory and gone an hour after it
 *     was attached or last sent, or at once when taken out of the box.
 *   - What it becomes. Never a page: the board does not serve an upload to a
 *     browser at all (the page draws thumbnails from its own File), so a file
 *     cannot be turned into script on this origin. It is served only to a
 *     host, behind the host key, and only one a message named it to.
 *   - Where it lands. Not in a repo: the host writes it under its own
 *     ~/.orchestratinator/uploads, by a name stripped of directories and
 *     control characters (safeName), and deletes it on Claude Code's own
 *     cleanupPeriodDays (host/uploads.js).
 *
 * What it does not do: inspect the contents. The agent reading the file is
 * the operator's agent, on the operator's machine, reading what the operator
 * chose to give it.
 */
export function createWebRouter({ store, sessions, sessionStats, meta, auth, closeSessionsFor, updates = null, uploads = null, files = null }) {
  const router = express.Router();

  // Update settings, Check now and Update (issue #40; src/updates.js). Ahead
  // of the admin router, which answers 404 for a path it does not have.
  const floorRouter = createFloorRouter({ store, auth, sessions, updates, uploads, protocol: meta.protocol, version: meta.version, closeSessionsFor, files });
  // An operator's act, for Autopilot's "away" clock (operatorSeen in
  // src/floor.js), ahead of every route that could answer it.
  router.use(floorRouter.operatorSeen);
  // A guest's relayed request, for the header's people panel (guestPresence).
  router.use(floorRouter.guestSeen);
  if (updates) router.use('/api/admin/update', updates.router(auth));
  router.use('/api/admin', createAdminRouter({ store, auth, closeSessionsFor, meta, floorsMoved: floorRouter.floorsMoved }));
  // The Teams view's layout, each operator's own (0.18.4, src/teams-layout.js).
  router.use(createTeamsLayoutRouter({ store, auth }));
  // The floor's own endpoints — ingest, state, per-desk turns, casting. Mounted
  // ahead of the static handler so /api/floor never falls through to index.html.
  router.use(floorRouter);

  // `?since=`: only what changed (src/changes.js), as on /api/floor.
  const changes = makeChanges({ lists: { agents: 'agent', retired_agents: 'agent' } });
  router.get('/api/state', (req, res) => {
    const state = stateFor(req);
    res.json(CHANGES_ON && typeof req.query.since === 'string' ? changes.answer(viewKey(req), req.query.since, state) : state);
  });
  function stateFor(req) {
    const state = buildState(store, sessions, sessionStats, meta);
    state.viewer = viewerOf(req);
    const guest = guestOf(req);
    if (guest) {
      // A guest sees its card's buildings, and nothing of the machine the
      // board runs on (board.relay v4, "guest scope").
      const keep = guestFloors(store, guest, state.channels.map((c) => c.channel));
      state.channels = state.channels.filter((c) => keep.has(c.channel));
      state.sessions = state.sessions.filter((x) => keep.has(x.channel));
      state.buildings = state.buildings.filter((b) => guest.buildings.includes(b.id));
      state.server = { version: state.server.version, now: state.server.now };
      const t = state.channels.filter((c) => !c.archived);
      state.totals = { channels: t.length, agents: t.reduce((n, c) => n + c.agents.length, 0), connected: t.reduce((n, c) => n + c.connected, 0), live_sessions: state.sessions.length, open_tasks: t.reduce((n, c) => n + c.tasks.open, 0), claimed_tasks: t.reduce((n, c) => n + c.tasks.claimed, 0), archived_channels: state.channels.length - t.length, retired_agents: 0 };
      return state;
    }
    // The header's Update button and the settings' Updates section read this.
    if (updates) state.update = updates.view();
    // Settings' Autopilot row (0.17.5): the away setting, and the two guards
    // its help line names, so the words follow the numbers.
    state.autopilot = { away_hours: awayHoursOf(store.getSetting('autopilot.away_hours', 0)), stale: AUTOPILOT_STALE, runaway: AUTOPILOT_RUNAWAY };
    // The header's phones popout reads Walk away from here (0.17.12). The
    // owner's only: a guest returned above.
    // walk_away_rev: how many times it has been changed, so a page's pin over
    // an older poll gives way to another client's newer change (keepWalk).
    state.push = { walk_away: walkAwayOn(store), walk_away_rev: walkAwayRev(store) };
    // Renames still being applied by a host (0.18.4): the board view's row
    // reads "Renaming…", or the host's words when it could not.
    state.renaming = store.renamingList?.() ?? [];
    return state;
  }

  // Read here rather than on /api/state: prompts change when an operator edits
  // one, which is rarely, and /api/state is polled every two seconds by both
  // surfaces. The picker fetches this when it opens and after the manager
  // changes something — the two moments the answer can actually differ.
  // What the desktop app registers with the service (contract board.relay,
  // "routes added"): each building's opaque id, its name, and its floors.
  router.get('/api/buildings', (req, res) => {
    const at = store.floorBuildings();
    const guest = guestOf(req);
    res.json({
      buildings: store.listBuildings().filter((b) => !guest || guest.buildings.includes(b.id)).map((b) => ({
        ...b,
        floors: [...at].filter(([, id]) => id === b.id).map(([c]) => c),
      })),
    });
  });

  router.get('/api/prompts', (req, res) => {
    // The library is the owner's own, board-wide: a guest has none here.
    res.json({ prompts: guestOf(req) ? [] : store.listSavedPrompts() });
  });

  router.get('/api/activity', (req, res) => {
    const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 200));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const channel = req.query.channel ? String(req.query.channel) : null;
    let rows = store.activity({ channel, limit, offset }).map((r) => ({
      ...r,
      ts: iso(r.ts),
    }));
    const guest = guestOf(req);
    // A floor's move between buildings is the owner's arrangement, and its
    // row names a building: a floor moved into one this guest's card opens
    // brought along the row naming the building it was in before (0.19.8,
    // G7). The floor filter cannot see that, so the kind is left out.
    if (guest) { const keep = guestFloors(store, guest, [...new Set(rows.map((r) => r.channel))]); rows = rows.filter((r) => keep.has(r.channel) && r.kind !== 'admin.floor.building'); }
    const out = { count: rows.length, limit, offset, channel, rows };
    // `?since=<rev>`: the same page again is said in two fields. Its `rev` is
    // the page's own text, so it needs no memory of who asked, and a guest's
    // is of the rows it may see.
    if (!CHANGES_ON || typeof req.query.since !== 'string') return res.json(out);
    const rev = createHash('sha256').update(JSON.stringify(out)).digest('base64url').slice(0, 22);
    res.json(rev === req.query.since ? { rev, since: rev } : { ...out, rev });
  });

  // The window an add-on's view is shown in (contract board.addons, "page"):
  // a page of its own at one address, GET /addon?id=<id>, and the one answer
  // of this board that carries a Content-Security-Policy. The view is
  // somebody else's HTML in a frame of that page, and `frame-src 'self'` is
  // what keeps that frame from being sent anywhere: a view that sets its own
  // location to another origin is refused by the page that holds it (the
  // plan's M2, row 4). The header is the page's and not a <meta> in the
  // file, so it is on the answer before a byte of the page is read.
  //
  // On EVERY answer of it. So the file is sent from here and never by the
  // static mount below, which would send it bare at /addon.html and at any
  // other spelling the disk accepts (/ADDON.HTML, /%61ddon.html: the router
  // matches the raw path and the static mount the decoded one), and whose
  // 304 is `send`'s, with the Content-* headers taken off. Any spelling but
  // the one address is not found. `no-store` so no browser has a copy to
  // revalidate; an If-None-Match sent anyway gets Express's own 304, which
  // keeps the header (the page check check-addons.mjs reads it on a reload
  // and on a conditional request).
  //
  // A guest gets nothing: every route the page reads is the owner's
  // (GUEST_DENY in relay.js), so the page would have nothing to draw.
  const ADDON_PAGE = /(^|\/)addon(\.html)?\/*$/i;
  router.use((req, res, next) => {
    let path = req.path;
    try { path = decodeURIComponent(path); } catch { /* matched as sent */ }
    if (!ADDON_PAGE.test(path)) return next();
    res.setHeader('Content-Security-Policy', ADDON_PAGE_CSP);
    res.setHeader('Cache-Control', 'no-store');
    if (req.path !== '/addon' || (req.method !== 'GET' && req.method !== 'HEAD')) return res.status(404).type('text/plain').send('Not found');
    if (guestOf(req)) return res.status(403).json({ error: 'An add-on\'s window is the board owner\'s.', code: 'relay_guest_scope' });
    let html;
    try { html = readFileSync(join(UI_DIR, 'addon.html'), 'utf8'); } catch { return res.status(404).type('text/plain').send('Not found'); }
    res.type('html').send(html);
  });

  router.use(express.static(UI_DIR, { index: 'index.html', maxAge: 0 }));

  return router;
}
