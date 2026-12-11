import express from 'express';
import { requesterOp } from './relay.js';

/*
 * The Teams view's layout, kept on the board (0.18.4; costmo, 2026-12-10).
 *
 * Which team stands in which column, in what order, and which are folded.
 * On the board and not in the browser's localStorage, by his ruling: the
 * desktop app's page origin is a port that can change between launches (a
 * new origin is an empty localStorage), and a guest looking at an owner's
 * floors keeps a layout of its own. So it is one row per operator and per
 * building, in the `settings` table:
 *
 *   key    teams.layout.<op>.<building>     op is the guest's own, or `owner`
 *   value  { cols, columns: [[channel, …], …], folded: [channel, …] }
 *
 * The values are plain channel ids, on purpose: a floor rename rewrites
 * every channel id inside a `teams.layout.` value, so a renamed team keeps
 * its place and its fold (the coordinator's constraint, 0.18.4).
 *
 * What the board does not do with it: check the ids against the floors
 * there are. A layout names floors that come and go (the page drops a gone
 * one and deals a new one in, src/ui/teams.js), and a stale id in it is
 * harmless: only its own operator ever reads it back. It is bounded, so a
 * page cannot fill the table.
 *
 * Saving a layout is not the operator acting, for Autopilot's away pause
 * (operatorAct in src/floor.js leaves this route out): a page saves it by
 * itself after a resize re-deals the columns, which is a window, not a
 * person at the board.
 */

export const TEAMS_LAYOUT_PREFIX = 'teams.layout.';
/** The bounds a stored layout is held to. */
export const TEAMS_LAYOUT_LIMITS = { cols: 64, ids: 2000, idLen: 200, building: 64 };

/** The settings key for one operator's layout in one building. */
export function teamsLayoutKey(op, building) {
  return `${TEAMS_LAYOUT_PREFIX}${op ?? 'owner'}.${building}`;
}

/** A building as a request names it (`?building=`, or the body's): an id, or `_` for none named. Null when it is not one. */
export function teamsBuildingOf(raw) {
  if (raw == null || raw === '') return '_';
  const s = String(raw);
  return s.length <= TEAMS_LAYOUT_LIMITS.building && /^[A-Za-z0-9_.:-]+$/.test(s) ? s : null;
}

/**
 * A layout as a page sends it, checked: `{ layout }` with each list's
 * strings kept as sent, or `{ error, code }`. A channel id is any non-empty
 * string up to the bound (the board's ids are made by idFrom, but a floor
 * from before or a rename's id is still a string); one may not stand in two
 * places at once.
 */
export function teamsLayoutOf(body) {
  const L = TEAMS_LAYOUT_LIMITS;
  const bad = (error) => ({ error, code: 'bad_layout' });
  if (!body || typeof body !== 'object' || Array.isArray(body)) return bad('A layout is an object: { cols, columns, folded }.');
  const { cols, columns, folded = [] } = body;
  if (!Number.isInteger(cols) || cols < 1 || cols > L.cols) return bad(`cols is a whole number from 1 to ${L.cols}.`);
  if (!Array.isArray(columns) || columns.length !== cols) return bad('columns is a list of cols lists.');
  if (!Array.isArray(folded)) return bad('folded is a list of channel ids.');
  const isId = (x) => typeof x === 'string' && x.length > 0 && x.length <= L.idLen;
  const placed = new Set();
  let n = 0;
  for (const col of columns) {
    if (!Array.isArray(col)) return bad('columns is a list of cols lists.');
    for (const id of col) {
      if (!isId(id)) return bad(`A channel id is a string of 1 to ${L.idLen} characters.`);
      if (placed.has(id)) return bad(`${id.slice(0, 64)} stands in two places.`);
      placed.add(id);
      n += 1;
    }
  }
  if (n > L.ids || folded.length > L.ids) return bad(`A layout holds at most ${L.ids} teams.`);
  for (const id of folded) if (!isId(id)) return bad(`A channel id is a string of 1 to ${L.idLen} characters.`);
  return { layout: { cols, columns: columns.map((c) => [...c]), folded: [...new Set(folded)] } };
}

/**
 * GET  /api/floor/teams-layout?building=<id>   → { layout: {…} | null }
 * POST /api/floor/teams-layout  { building, cols, columns, folded } → { ok, layout }
 * Each the requesting operator's own (requesterOp: a guest's op, else the
 * owner). A guest names only a building its card opens.
 */
export function createTeamsLayoutRouter({ store, auth }) {
  const router = express.Router();
  const where = (req, res, raw) => {
    const building = teamsBuildingOf(raw);
    if (building == null) { res.status(400).json({ error: 'building is a building id.', code: 'bad_building' }); return null; }
    if (req.relay?.role === 'guest' && building !== '_' && !(req.relay.buildings ?? []).includes(building)) {
      res.status(403).json({ error: 'That building is not one this guest\'s card opens.', code: 'relay_guest_scope' });
      return null;
    }
    return teamsLayoutKey(requesterOp(req), building);
  };
  router.get('/api/floor/teams-layout', (req, res) => {
    const key = where(req, res, req.query?.building);
    if (!key) return;
    const v = store.getSetting(key, null);
    // Read back through the same check: a row written by hand, or by an
    // older build, is no layout rather than a page that throws on it.
    const got = v ? teamsLayoutOf(v) : null;
    res.json({ layout: got?.layout ?? null });
  });
  router.post('/api/floor/teams-layout', auth.adminGuard, (req, res) => {
    const key = where(req, res, req.body?.building);
    if (!key) return;
    const got = teamsLayoutOf(req.body);
    if (got.error) return res.status(400).json(got);
    store.setSetting(key, got.layout);
    res.json({ ok: true, layout: got.layout });
  });
  return router;
}
