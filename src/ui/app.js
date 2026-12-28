/* orchestratinator dashboard — polls /api/state and /api/activity. */
'use strict';

const REFRESH_MS = 2500;
const PAGE = 200;
/* A desk's popout (issue #19) is this page with ?popout=1. It loads this file
   for its dialogs — a dialog opens in the window it was clicked in — and the
   dialogs read /api/state, so that is polled there. The board is not on
   screen in a popout, so the activity log is not fetched and nothing of the
   board is drawn: each popout adds one /api/state a period, not the board's
   whole poll. */
const POPOUT = new URLSearchParams(location.search).get('popout') === '1'
  // A meeting room's window (issue #44) is a popout of several desks, and
  // the same here: its dialogs, and nothing of the board.
  || new URLSearchParams(location.search).has('meeting')
  // Needs you and Meetings in windows of their own (0.17.7): floor.js draws
  // the list, and this file only its dialogs.
  || ['needs', 'meetings'].some((k) => new URLSearchParams(location.search).get(k) === '1');
/* The settings on their own (costmo, 2026-11-19): `?settings=1` is the
   Settings dialog's sections as a page, drawn by the same code, with no
   header, floor or dialog around them. The desktop app shows it in its
   Settings pane under its own rows, so the app's settings are all in one
   place and none of the board's is written twice (contract
   dashboard.settings on orchestratinator-desktop). Like a popout it polls
   /api/state only. */
const SETTINGS_PAGE = new URLSearchParams(location.search).get('settings') === '1';
/**
 * Which part of the settings page the desktop app shows (costmo, 2026-11-27:
 * Settings in tabs, General | Sharing | About). `general` is every section but
 * Buildings, `buildings` is Buildings alone, for the Sharing tab; anything
 * else, or none, is the whole page as before (a browser's dialog, an app from
 * before the tabs). Contract dashboard.settings.
 */
const SETTINGS_SECTION = SETTINGS_PAGE ? (({ general: 'general', buildings: 'buildings', addons: 'addons' })[new URLSearchParams(location.search).get('section')] ?? null) : null;
/* `?settings=addons` on the board's own page, in a browser: Settings opened
   at Add-ons, once the board has been read (tick). It is what "Manage in
   Settings" and a view's "Open Settings" ask for with window.open; the
   desktop app takes that open for its own Settings pane and never loads it
   (contract board.addons). */
let settingsAt = !SETTINGS_PAGE && new URLSearchParams(location.search).get('settings') === 'addons' ? 'addons' : null;
/* `&addon=<id>` beside it, or beside `?settings=1&section=addons` on the
   settings page: the row to open, which is what a view's own "Open
   Settings" asks for (SPEC 4: that add-on's row, not the first in need). */
const SETTINGS_ADDON = (settingsAt || SETTINGS_SECTION === 'addons') ? (new URLSearchParams(location.search).get('addon') || null) : null;
/* The desktop app says it is the app with a token of its own in the user
   agent (floor.js's APP_UA, contract orchestratinator.consumed). */
const IN_APP = /\bOrchestratinatorDesktop\//.test(navigator.userAgent);

const $ = (id) => document.getElementById(id);
const el = {
  dot: $('live-dot'),
  info: $('about-btn'),
  totals: $('totals'),
  channels: $('channels'),
  logBody: $('log-body'),
  logScroll: $('log-scroll'),
  logCount: $('log-count'),
  filterChannel: $('filter-channel'),
  filterKinds: $('filter-kinds'),
  filterText: $('filter-text'),
  loadMore: $('load-more'),
  refreshNow: $('refresh-now'),
  adminState: $('admin-state'),
  dlg: $('dlg'),
  dlgBody: $('dlg-body'),
  openSettings: $('open-settings'),
  setDlg: $('settings-dlg'),
  setBody: $('set-body'),
  updBtn: $('update-btn'),
  updDlg: $('update-dlg'),
  updBody: $('upd-body'),
};

/* ---------- put away: what the pills read ---------- */

/*
 * Archive is the one way to put a floor away, and a put-away floor is drawn in
 * exactly one place on each view: a pill at the bottom. It is the server's
 * flag — shared, audited, undone by the pill — and nothing on either page is a
 * view preference about which floors exist.
 *
 * There used to be a second way. "Minimize" folded a card into the same pill
 * row, kept the fold in this browser's localStorage, and was undone from the
 * board only; archiving had its own toggle that revealed the cards in place.
 * The two looked alike in the floor picker's tail and in the pill row, and on
 * the live board — with nothing archived at all — every "still archived" floor
 * an operator reported was a minimized one (issue #21, measured 2026-11-02).
 * costmo's ruling was to simplify rather than label: one mechanism, one place
 * it shows. Do not bring a browser-local fold back.
 *
 * These are plain functions over a payload's channel list, on `window` because
 * this is a classic script, so the floor draws its pills with the same code —
 * two pill lists built by different code would be the two-mechanism drift in
 * a new coat — and so `test/floor.mjs` can lift the section and run both
 * views' lists over one payload.
 */

/** Whether a floor is in the building shown (the buildings section, below). A floor the payload files nowhere is shown everywhere, never lost. */
function inBuildingNow(c, id) { return !id || !c?.building || c.building === id; }

/** The channels drawn as cards, rows and choices: everything not put away, in the building shown. */
function onBoard(channels, b = globalThis.buildings?.current?.() ?? null) { return (channels ?? []).filter((c) => !c.archived && inBuildingNow(c, b)); }

/** The channels drawn only as pills — same members, same order, on both views. */
function putAway(channels, b = globalThis.buildings?.current?.() ?? null) {
  return (channels ?? []).filter((c) => c.archived && inBuildingNow(c, b)).sort((a, b2) => a.channel.localeCompare(b2.channel));
}


/** What a picker, a filter or a dropdown may offer: never a put-away floor. */
function pickable(channels) { return onBoard(channels).map((c) => c.channel); }

/**
 * What a pill carries. Read off either payload: the board's channel has agent
 * rows and task counts, the floor's has desks with the board's sign on each
 * and the same counts under `stats`. A pill that hid an unread count would make
 * the page lie by omission, which is the one thing it must not do.
 */
function pillFacts(c) {
  const seats = c.agents ?? (c.desks ?? []).map((d) => d.board ?? {});
  const unread = seats.reduce((n, a) => n + (a.unread ?? 0), 0);
  const tasks = c.tasks ?? c.stats ?? {};
  const unfinished = (tasks.open ?? 0) + (tasks.claimed ?? 0);
  return { unread, unfinished, messages: c.messages ?? c.stats?.messages ?? 0 };
}

function pillTitle(c) {
  const f = pillFacts(c);
  return `${c.channel} — archived; click to restore · ${f.unread} unread · ` +
    `${f.unfinished} unfinished task${f.unfinished === 1 ? '' : 's'} · ${f.messages} message${f.messages === 1 ? '' : 's'}`;
}

/** One pill: the channel's name, its unread count, and the way back. */
function pillHtml(c) {
  const f = pillFacts(c);
  return `<button type="button" class="min-pill" data-act="unarchive" data-channel="${esc(c.channel)}" title="${esc(pillTitle(c))}">
            <span class="min-name">${esc(c.title || c.channel)}</span>
            ${f.unread ? `<span class="min-count">${f.unread}</span>` : ''}
          </button>`;
}

/** The pill list, or nothing at all when nothing is put away. */
function pillBar(channels) {
  const away = putAway(channels);
  return away.length ? `<div class="min-bar">${away.map(pillHtml).join('')}</div>` : '';
}

/* ---------- put away: the pills ---------- */

const ui = {
  limit: PAGE,
  kinds: new Set(['message', 'task', 'contract', 'admin']),
  text: '',
  channel: '',
  expanded: new Set(),
  lastLogSig: null,
  lastChannelSig: null,
  hasMore: false,
  showRetired: false,
  state: null,   // the most recent /api/state, so a dialog can read live counts
  // The saved-prompt library while its manager is open, and which row is being
  // edited — an id, 'new', or null for the plain list. Outside the dialog's DOM
  // because every save redraws the whole thing.
  promptRows: [],
  promptEdit: null,
};

/* ---------- buildings: what the page decides ---------- */

/*
 * A board holds several buildings, and a building is a bucket of floors
 * (src/db.js, `buildings`; the service round, 2026-11-24). Both views show
 * one building at a time, and every list on the page (the cards, the floor
 * picker, the pills, a dialog's floors) is that building's, because they all
 * read onBoard and putAway. Which one is shown is the address's
 * `?building=<id>` when it names one, else this browser's last choice, else
 * the default. A board with one building looks exactly as it did before.
 */

/** The building to show: the one asked for when the board has it, else the default. */
function buildingNow(buildings, wanted) {
  const list = buildings ?? [];
  if (wanted && list.some((b) => b.id === wanted)) return wanted;
  return list.find((b) => b.default)?.id ?? list[0]?.id ?? null;
}


/** A building's link: that building, on its whole set of floors. */
const buildingHref = (id) => `?${new URLSearchParams({ building: id, floor: '' })}`;

/**
 * The header's building button and its popout (costmo, 2026-12-02, in place
 * of a chip each; site-designer's sheet). Nothing with one building. With two
 * or more: the button names the building shown, since nothing else on the
 * page says which one you are in, and each row says its floors and whether
 * it is shared. `channels` are the board's (each carries `building`; a floor
 * filed nowhere is the default's, as onBoard reads it). `shared` is the set of
 * building names somebody was invited to (the app's word, orchSharing).
 * Seen remotely (`machine`, the board's computer), the hover says where the
 * building is, as the chips' label did (costmo, 2026-11-25).
 */
function buildingPicker(buildings, shown, channels = [], shared = new Set(), machine = null) {
  const list = buildings ?? [];
  if (list.length < 2) return null;
  const def = list.find((b) => b.default)?.id ?? list[0].id;
  const count = new Map();
  for (const c of channels ?? []) {
    if (c.archived) continue;
    const id = list.some((b) => b.id === c.building) ? c.building : def;
    count.set(id, (count.get(id) ?? 0) + 1);
  }
  const now = list.find((b) => b.id === shown) ?? list.find((b) => b.id === def);
  return {
    label: now.name,
    title: `Building: ${now.name}${machine ? ` at ${machine}` : ''}. Click to show another.`,
    rows: list.map((b) => ({ id: b.id, name: b.name, on: b.id === now.id, floors: count.get(b.id) ?? 0, shared: shared.has(b.name) || shared.has(b.id) })),
  };
}

/* ---------- end buildings ---------- */

/* ---------- guest boards: what the page decides ---------- */

/**
 * The boards this operator holds an invitation to, as buttons under the
 * header (costmo, 2026-11-27: "don't force the user to go into Settings to
 * connect to a board once it's set up"). The desktop app holds the cards
 * and knows each board's state; the page draws them and hands every act
 * back, because the page has no preload (contract
 * orchestratinator.guest_boards): the app calls
 * `window.orchBoards.set(list)`, and the page opens or renames a board with
 * a window.open of its own address that the app's open handler takes.
 *
 * A state is a colour and a glyph, never a colour alone (site-designer: an
 * outline's red and green are one colour to about one man in twelve).
 */
const GUEST_STATES = {
  available: { glyph: '✓', word: 'Available' },
  blocked: { glyph: '!', word: 'Not available' },
  unknown: { glyph: '–', word: 'Not connected yet' },
};
function guestBoardsList(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  const words = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()).join(', ') : (typeof v === 'string' ? v.trim() : '')) || null;
  for (const b of raw) {
    const id = typeof b?.id === 'string' ? b.id.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim() : id;
    const label = typeof b.label === 'string' && b.label.trim() ? b.label.trim() : name;
    const state = Object.hasOwn(GUEST_STATES, b.state) ? b.state : 'unknown';
    const why = typeof b.why === 'string' && b.why.trim() ? b.why.trim() : null;
    // The board this window is showing (the app says it: only the app knows
    // which window is which board). Drawn as a label, not a button: a click
    // there opened a second copy of the board the person was already on
    // (costmo, 2026-11-28). One at most.
    const here = b.here === true && !out.some((x) => x.here);
    // Whose board, and which of its buildings: the popout row's second line
    // (site-designer, 2026-12-02). Optional; a row without them is its label.
    // The person's own board on another of their computers (0.17.6; costmo:
    // reaching your own board "is not sharing"): the app lists those first
    // and opens one as its owner. Drawn as any row (site-designer, 7006),
    // except that an offline one is muted and opens nothing.
    const mine = b.mine === true;
    // When his own offline computer was last heard from, if the app says
    // (`last_seen`, ISO): its row's second line (site-designer, 7102).
    const lastSeen = mine && typeof b.last_seen === 'string' && Number.isFinite(Date.parse(b.last_seen)) ? b.last_seen : null;
    out.push({ id, name, label, state, why, here, owner: words(b.owner), where: words(b.where), mine, last_seen: lastSeen });
  }
  return out;
}
/** The board this window shows, when it is one of them: its label names the window (windowTitle in floor.js). */
function guestBoardHere(list) { return list.find((b) => b.here) ?? null; }
/** What a row says on hover: its state's word, the board's own name when a label hides it, and the app's reason. */
function guestBoardTitle(b) {
  const parts = [`${b.label} — ${GUEST_STATES[b.state].word}`];
  if (b.label !== b.name) parts.push(`(${b.name})`);
  if (b.why) parts.push(`\n${b.why}`);
  parts.push(b.here ? '\nYou are on this board, in this window.' : '\nClick to open it in a new window.');
  return parts.join(' ');
}
/** The address the app's open handler takes: open the board, or keep a label for it ('' puts the board's own name back). */
function guestBoardUrl(path, id, label = null) {
  const q = new URLSearchParams({ guest_board: id });
  if (label !== null) q.set('label', label.trim());
  return `${path}?${q.toString()}`;
}
/** How long ago his own offline computer was last heard from: "2 hours ago". */
function ownAgo(iso, nowMs = Date.now()) {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return null;
  const s = Math.max(0, Math.round((nowMs - t) / 1000));
  const n = (v, unit) => `${v} ${unit}${v === 1 ? '' : 's'} ago`;
  if (s < 90) return 'a minute ago';
  if (s < 3600) return n(Math.round(s / 60), 'minute');
  if (s < 86400) return n(Math.round(s / 3600), 'hour');
  return n(Math.round(s / 86400), 'day');
}
/** The boards popout's rows (C): its state as a glyph, never a colour alone; Open ⧉, or HERE for this window. */
function guestBoardsPopHtml(list, nowMs = Date.now()) {
  const gl = { available: 'ok', blocked: 'no', unknown: '' };
  const rows = list.map((b) => {
    // His own board says "Yours", the Settings words (site-designer, 7102):
    // his own name under his own board told him nothing.
    const ago = b.mine && b.state !== 'available' ? ownAgo(b.last_seen, nowMs) : null;
    const sub = b.mine
      ? (b.state === 'available' ? 'Yours' : `Yours · offline${ago ? ` · last seen ${ago}` : ''}`)
      : [b.owner, b.where].filter(Boolean).join(' · ') || (b.state === 'available' ? '' : GUEST_STATES[b.state].word.toLowerCase());
    const inner = `<span class="hp-gl ${gl[b.state]}" aria-hidden="true">${GUEST_STATES[b.state].glyph}</span>
        <span class="hp-gr"><span class="hp-nm">${esc(b.label)}</span>${sub ? `<span class="hp-sub">${esc(sub)}</span>` : ''}</span>`;
    if (b.mine && !b.here && b.state !== 'available') {
      const at = b.last_seen ? `\nLast seen ${new Date(b.last_seen).toLocaleString()}` : '';
      return `<div class="hp-row mine off" data-guest-board="${esc(b.id)}" title="${esc(guestBoardTitle(b) + at)}" aria-disabled="true">${inner}</div>`;
    }
    return b.here
      ? `<div class="hp-row here" data-guest-board="${esc(b.id)}" aria-current="page" title="${esc(guestBoardTitle(b))}">${inner}<span class="hp-here">here</span></div>`
      : `<button type="button" class="hp-row" data-guest-board="${esc(b.id)}" data-gb="open" title="${esc(guestBoardTitle(b))}" aria-label="Open ${esc(b.label)} in a new window (${esc(GUEST_STATES[b.state].word)})">${inner}<span class="hp-open hp-link">Open ⧉</span></button>`;
  }).join('');
  return `<h3>${list.some((b) => b.mine) ? 'Boards' : 'Boards shared with you'}</h3>${rows}<div class="hp-ft"><span></span><button type="button" class="hp-link" data-hp="settings" data-section="sharing">Manage in Settings</button></div>`;
}

/* ---------- end guest boards ---------- */

/* ---------- header: what the page decides ---------- */

/*
 * The header (costmo, 2026-12-02; site-designer's sheets, his pick of one
 * row): dot, name and ⓘ on the left; on the right, each only when it
 * applies, D phones · C boards shared with you · B people connected to you ·
 * A the building, a divider, then board/floor, ↻ and ⚙. Version, port,
 * database, uptime and the clock are in ⓘ's panel ("We're trying to
 * de-clutter the interface here"). One popout open at a time, hung under
 * its button.
 *
 * B and D are the owner's and the desktop app's: the app says the sharing
 * switch, who was invited and the paired phones (window.orchSharing,
 * desktop-dev's shape), and the board says who is connected right now
 * (`guests` on /api/floor, owner only; guestPresence in src/floor.js). A
 * browser has no orchSharing, so it draws neither. States are a colour and
 * a glyph, never a colour alone: amber always carries "!" (site-designer:
 * green and amber are one colour to some people).
 */
// Active is "seen within three of the app's reads" (0.17.12). The app reads
// /v1/devices every 30 s (desktop-dev's GUEST_POLL_MS) and an open phone asks
// every 2–4 s, so at 30 s an open phone read 30–34 s old just before each
// read and the icon went grey for a few seconds (costmo: "it looks like" a
// fault). Three reads is his "allow 2 or 3 dropped cycles", with no new traffic.
const PHONE_ACTIVE_MS = 90_000;

/** What the app said through window.orchSharing.set, made safe to read. */
function sharingFrom(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const s = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const words = (v) => (Array.isArray(v) ? v.map(s).filter(Boolean).join(', ') : s(v)) || null;
  const people = (Array.isArray(raw.people) ? raw.people : []).filter((p) => s(p?.id)).map((p) => ({
    id: s(p.id), op: s(p.op), name: s(p.name) ?? s(p.joined) ?? s(p.email), email: s(p.email),
    where: words(p.where), joined: !!p.joined, disconnected_at: s(p.disconnected_at), refused: s(p.refused),
  }));
  const phones = (Array.isArray(raw.phones) ? raw.phones : []).filter((p) => s(p?.id)).map((p) => ({
    id: s(p.id), name: s(p.name) ?? 'A phone', platform: s(p.platform), last_seen_at: s(p.last_seen_at),
  }));
  return { on: raw.on === true, tunnel: ['up', 'retrying', 'down'].includes(raw.tunnel) ? raw.tunnel : 'up', people, phones };
}

/**
 * B: who is connected to this board. A person the app knows (joined) is
 * listed while the board hears from them (connected, or reconnecting) and
 * while the owner has disconnected them, so Reconnect is one click from the
 * header (service.tunnel v24). Somebody the board hears from whom the app
 * does not name (no `op` on its row yet) is still listed, without buttons.
 */
function headerPeople(sharing, guests) {
  if (!sharing?.on) return null;
  const heard = new Map((guests ?? []).map((g) => [g.op, g]));
  const rows = [];
  const named = new Set();
  for (const p of sharing.people) {
    if (!p.joined) continue;
    const g = p.op ? heard.get(p.op) : null;
    if (p.op) named.add(p.op);
    if (p.disconnected_at) rows.push({ id: p.id, name: p.name ?? g?.name ?? 'A guest', where: p.where, state: 'disconnected', at: p.disconnected_at, refused: p.refused });
    else if (g) rows.push({ id: p.id, name: p.name ?? g.name ?? 'A guest', where: p.where, state: g.state, at: g.since, refused: p.refused });
  }
  for (const g of guests ?? []) if (!named.has(g.op)) rows.push({ id: null, name: g.name ?? 'A guest', where: null, state: g.state, at: g.since, refused: null });
  const n = rows.filter((r) => r.state === 'connected').length;
  const shaky = rows.some((r) => r.state === 'reconnecting');
  return {
    rows, connected: n,
    tone: shaky ? 'amber' : n ? 'green' : '',
    // A count only at two or more (costmo); "!" whenever anyone is reconnecting.
    badge: shaky ? '!' : n >= 2 ? String(n) : null,
    title: shaky ? 'People connected to your board: a connection is unsteady' : n ? `People connected to your board: ${n}` : 'People connected to your board: nobody right now',
  };
}

/**
 * D: phones and tablets, from each one's last request to the service
 * (service-dev: an open phone asks every 2–4 s, so seen within 30 s is
 * active). Amber with "!" while this computer cannot reach the service,
 * since no phone can reach the board then.
 */
function headerPhones(sharing, nowMs = Date.now(), walkAway = false) {
  if (!sharing?.phones?.length) return null;
  const rows = sharing.phones.map((p) => {
    const t = Date.parse(p.last_seen_at ?? '');
    return { ...p, active: Number.isFinite(t) && nowMs - t <= PHONE_ACTIVE_MS };
  });
  const cut = sharing.tunnel !== 'up';
  const on = rows.filter((r) => r.active).length;
  const walk = walkAway === true;
  const base = cut ? 'Phones and tablets: this computer cannot reach the service right now' : on ? `Phones and tablets: ${on} active` : 'Phones and tablets: none active';
  return {
    rows, cut, walk,
    tone: cut ? 'amber' : on ? 'green' : '',
    badge: cut ? '!' : null,
    title: walk ? `${base} · Walk away on` : base,
  };
}

/** The right-hand icons, in the row's order, left to right: D, C, B, A. */
function headerIcons({ phones = null, boards = [], people = null, building = null, addons = [] } = {}) {
  const out = [];
  // Add-ons' views (0.20): first in the row, so nothing already there moves.
  // The glyph is the board's own whatever is added, never coloured, no
  // count. One view: the button carries its name and opens its window at
  // once (`open`), a picker with one choice being furniture; two or more
  // have the popout.
  if (addons.length) out.push({ kind: 'addons', glyph: 'addons', tone: '', badge: null, title: addons.length === 1 ? addons[0].name : 'Add-ons', open: addons.length === 1 ? addons[0].id : null });
  if (phones) out.push({ kind: 'phones', glyph: 'phone', tone: phones.tone, badge: phones.badge, title: phones.title, walk: !!phones.walk });
  if (boards.length) out.push({ kind: 'boards', glyph: 'boards', tone: '', badge: null, title: `Boards shared with you: ${boards.length}` });
  if (people) out.push({ kind: 'people', glyph: 'people', tone: people.tone, badge: people.badge, title: people.title });
  if (building) out.push({ kind: 'buildings', glyph: 'buildings', tone: '', badge: null, title: building.title, label: building.label });
  return out;
}

function headerIconHtml(ic, open) {
  const badge = ic.badge ? `<span class="ib-badge" aria-hidden="true">${esc(ic.badge)}</span>` : '';
  const lbl = ic.label ? `<span class="ib-lbl">${esc(ic.label)}</span><span class="ib-car" aria-hidden="true">▾</span>` : '';
  // Walk away's mark on the phone icon (0.17.12): its own element, apart from
  // the badge, so it stands beside the amber "!" rather than replacing it.
  const walk = ic.walk ? '<span class="ib-walk" aria-hidden="true"><svg viewBox="0 0 10 10"><path d="M2.5 7.5l5-5M3.5 2.5h4v4"/></svg></span>' : '';
  // A button that opens a window has no popout: no data-hpop, so the
  // header's own click handler leaves it to the one that opens it.
  if (ic.open) return `<button type="button" class="ib" data-addon="${esc(ic.open)}" data-hkind="${ic.kind}" title="${esc(ic.title)}" aria-label="${esc(ic.title)}"><svg aria-hidden="true"><use href="#hdr-${ic.glyph}"/></svg></button>`;
  return `<button type="button" class="ib${ic.label ? ' wide' : ''}${ic.tone ? ` ${ic.tone}` : ''}${ic.walk ? ' walk' : ''}${open ? ' open' : ''}" data-hpop="${ic.kind}" aria-haspopup="dialog" aria-expanded="${open ? 'true' : 'false'}" title="${esc(ic.title)}" aria-label="${esc(ic.title)}"><svg aria-hidden="true"><use href="#hdr-${ic.glyph}"/></svg>${lbl}${walk}${badge}</button>`;
}

/** "2:02 pm", the reader's own clock. */
function clockAt(iso) {
  const t = Date.parse(iso ?? '');
  return Number.isFinite(t) ? new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).toLowerCase() : null;
}
/**
 * A phone's last use in words (0.17.13, site-designer 9187): one vocabulary
 * and one threshold with the desktop app's Settings ▸ Phones and tablets
 * (lastUsedInWords in its src/main/devices.ts), so the two never say different
 * things of the same phone. Within PHONE_ACTIVE_MS "Active now"; then minutes
 * and hours floored from the same timestamp; from a day on, the date in this
 * computer's own time zone. The header used to say "active now" at 90 s and
 * "last seen a minute ago" (rounded) where Settings said "Used 1 minute ago".
 */
function seenAgo(iso, nowMs = Date.now()) {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return 'Not used yet';
  if (nowMs - t <= PHONE_ACTIVE_MS) return 'Active now';
  const minutes = Math.floor((nowMs - t) / 60_000);
  if (minutes < 60) return `Used ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Used ${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  return `Last used ${new Date(t).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}`;
}

const GLYPH_OF = { connected: ['ok', '✓'], reconnecting: ['am', '!'], disconnected: ['', '–'] };
function peoplePopHtml(people) {
  const rows = people.rows.map((r) => {
    const [cls, g] = GLYPH_OF[r.state] ?? GLYPH_OF.disconnected;
    const at = clockAt(r.at);
    const what = r.state === 'connected' ? (at ? `since ${at}` : 'connected')
      : r.state === 'reconnecting' ? 'reconnecting' : `disconnected${at ? ` at ${at}` : ''}`;
    const sub = [r.where, what].filter(Boolean).join(' · ');
    const acts = r.id
      ? `${r.state === 'disconnected'
        ? `<button type="button" class="hp-btn" data-hp="reconnect" data-id="${esc(r.id)}" title="Let ${esc(r.name)} back in">Reconnect</button>`
        : `<button type="button" class="hp-btn" data-hp="disconnect" data-id="${esc(r.id)}" title="Close ${esc(r.name)}'s connection until you reconnect them. Their invitation stays.">Disconnect</button>`}
        <button type="button" class="hp-btn dg" data-hp="revoke" data-id="${esc(r.id)}" title="Take back ${esc(r.name)}'s invitation">Revoke</button>`
      : '';
    return `<div class="hp-row" data-person="${esc(r.id ?? '')}"><span class="hp-gl ${cls}" aria-hidden="true">${g}</span>
      <span class="hp-gr"><span class="hp-nm">${esc(r.name)}</span><span class="hp-sub">${esc(sub)}</span></span>${acts}</div>${r.refused ? `<div class="hp-err">${esc(r.refused)}</div>` : ''}`;
  }).join('');
  return `<h3>Connected to your board</h3>${rows || '<div class="hp-empty">Nobody is connected right now.</div>'}
    <div class="hp-ft"><span></span><button type="button" class="hp-link" data-hp="settings" data-section="sharing">Invite and manage in Settings</button></div>`;
}

function phonesPopHtml(phones, nowMs = Date.now()) {
  const rows = phones.rows.map((p) => `<div class="hp-row"><span class="hp-gl ${p.active ? 'ok' : ''}" aria-hidden="true">${p.active ? '✓' : '–'}</span>
      <span class="hp-gr"><span class="hp-nm">${esc(p.name)}</span><span class="hp-sub">${esc(seenAgo(p.last_seen_at, nowMs))}</span></span></div>`).join('');
  const cut = phones.cut ? '<div class="hp-empty">This computer can\'t reach the service right now, so phones can\'t reach this board. It keeps trying.</div>' : '';
  return `<h3>Phones and tablets</h3>${cut}${rows}${walkAwayRowHtml(phones)}
    <div class="hp-ft"><span></span><button type="button" class="hp-link" data-hp="settings" data-section="sharing">Pair and manage in Settings</button></div>`;
}

/**
 * Walk away (0.17.12, costmo): while on, the board tells the service the
 * operator is away from the desk whatever the app says (pushSummary in
 * src/floor.js), so pushes reach the phones. Off by default, the board's
 * setting. Disabled only while this computer cannot reach the service
 * (costmo, by dialog: "Only when none paired"; the popout exists only with a
 * phone paired), and its value is kept and still applies then.
 */
function walkAwayRowHtml(phones) {
  const on = phones.walk === true;
  const off = phones.cut;
  // site-designer's spec (0.17.12): the line says what changes, since "Walk
  // away" alone does not; while locked it says why, and that it heals.
  const line = off ? 'Locked until the service is back.' : 'Phone alerts, even at your desk.';
  // The id is the switch's key for patchBody (keyOf): its class and
  // aria-checked change on every press, so matched by place it was replaced
  // and keyboard focus fell to BODY, where the next Space scrolled the page
  // (QA, 0.17.12 F1). Keyed, it is patched in place and keeps focus.
  return `<div class="hp-row hp-walk${off ? ' dim' : ''}"><span class="hp-gr"><span class="hp-nm">Walk away</span><span class="hp-sub">${line}</span></span>
      <button type="button" id="hp-walkaway" class="hp-sw${on ? ' on' : ''}" role="switch" aria-checked="${on ? 'true' : 'false'}" aria-label="Walk away" data-hp="walkaway"${off ? ' disabled' : ''}><span class="hp-knob" aria-hidden="true"></span></button></div>`;
}

function buildingsPopHtml(picker) {
  const rows = picker.rows.map((b) => `<button type="button" class="hp-row${b.on ? ' on' : ''}" data-building="${esc(b.id)}"${b.on ? ' aria-current="true"' : ''}>
      <span class="hp-chk" aria-hidden="true">${b.on ? '✓' : ''}</span>
      <span class="hp-gr"><span class="hp-nm">${esc(b.name)}</span><span class="hp-sub">${b.floors} floor${b.floors === 1 ? '' : 's'}${b.shared ? ' · shared' : ''}</span></span></button>`).join('');
  return `<h3>Building</h3>${rows}<div class="hp-ft"><span></span><button type="button" class="hp-link" data-hp="settings" data-section="buildings">Manage in Settings</button></div>`;
}

/**
 * ⓘ: what the bar used to print. A guest is told nothing of the board's
 * machine (board.relay v4), so no port or database for one; a page seen
 * remotely names the computer the board is on. `update` is the Settings
 * line (latestText) or null where this page offers no updates; `inApp`
 * hands Check for updates to the app's own About.
 */
function aboutPopHtml({ server, totals = {}, viewer = null, app = null, update = null, inApp = false, uptime = '' }) {
  const s = server ?? {};
  const guest = viewer?.role === 'guest';
  const kv = [
    ['Version', `${s.version ?? '?'}${s.commit ? ` (${String(s.commit).slice(0, 7)})` : ''}`],
    app ? ['App', `Orchestratinator Desktop ${app}`] : null,
    viewer?.remote && viewer.machine ? ['Computer', viewer.machine] : null,
    guest ? null : ['Port', s.port],
    guest ? null : ['Database', s.db_path],
    ['Up', uptime],
    ['Claim TTL', s.claim_ttl_minutes != null ? `${s.claim_ttl_minutes} min` : null],
    guest ? null : ['Sessions', `${totals.live_sessions ?? 0} live · session TTL ${s.session_ttl_minutes ?? '?'} min`],
    ['Server time', s.now ? `${String(s.now).replace('T', ' ').slice(0, 19)}Z` : null],
  ].filter((r) => r && r[1] != null && r[1] !== '');
  const check = guest ? '' : (inApp || update !== null) ? '<button type="button" class="hp-link" data-hp="check">Check for updates</button>' : '';
  return `<h3>About this board</h3><dl class="hp-kv">${kv.map(([k, v]) => `<dt>${esc(k)}</dt><dd data-k="${esc(k.toLowerCase().replace(/ /g, '-'))}">${esc(v)}</dd>`).join('')}</dl>
    ${check || update ? `<div class="hp-ft"><span class="muted">${esc(update ?? '')}</span>${check}</div>` : ''}`;
}

/** Walk away's pin applied to a state numbered seq: pure, lifted into test:service; the pin is hdr.walkPin, below. */
function keepWalk(state, seq, pin) {
  if (!pin || !state || seq > pin.upTo) return state;
  // A state that carries a later write than the answer's is another
  // client's change, made after this switch's: the board's word (QA's
  // 0.17.12 I1). A board from before the count says none, and the pin stands.
  const rev = state.push?.walk_away_rev;
  if (Number.isInteger(rev) && Number.isInteger(pin.rev) && rev > pin.rev) return state;
  return { ...state, push: { ...(state.push ?? {}), walk_away: pin.value, ...(Number.isInteger(pin.rev) ? { walk_away_rev: pin.rev } : {}) } };
}
/* ---------- end header ---------- */

/* ---------- a board that is away: what the page decides ---------- */
/**
 * How long this page holds its polls after `fails` in a row went unanswered
 * (a 5xx or no response), when it is a relayed page (task 397).
 *
 * A page open on somebody else's board, or on one's own from away, reaches
 * it through the service, and when that board's computer is off the relay
 * answers every poll 503 board_offline. The page went on at full rate:
 * measured by desktop-dev on a guest's floor window with the owner's app
 * quit, 18 requests per 10 s, every one a 503, and 13 more that failed, for
 * as long as the owner was away, each an auth read and a plan check on the
 * service. So the first three misses are polled as ever (a blip, a restart
 * that is back in seconds), the next three wait 5 s each, and after that a
 * poll goes every 15 s, which is how long the page may take to see the
 * board back. The first answer puts it back to full rate.
 *
 * Not on the board's own machine: there a poll that fails is the board
 * restarting under the app or a deploy, it costs nobody anything, and the
 * page being back within one poll of the board is worth keeping. And not
 * for a poll somebody asked for (the ↻, an action's own refresh), only for
 * the timer's.
 */
const POLL_HOLDS = [0, 0, 0, 0, 5000, 5000, 5000, 15000];
function pollHold(fails, remote) {
  if (!remote || !(fails > 0)) return 0;
  return POLL_HOLDS[Math.min(Math.floor(fails), POLL_HOLDS.length - 1)];
}
/* ---------- end a board that is away ---------- */

/** What the address asked for, then the stored choice. */
let buildingWanted = (() => {
  const q = new URLSearchParams(location.search);
  if (q.get('building')) return q.get('building');
  try { return localStorage.getItem('orch.building') || null; } catch { return null; }
})();
/** The buildings as the last payload said them: either view's, whichever answered last. */
let buildingsSeen = [];
function noteBuildings(list) { if (Array.isArray(list)) buildingsSeen = list; }
function currentBuilding() { return buildingNow(buildingsSeen, buildingWanted); }

/** Show another building: kept in the address and in this browser, both views redrawn. */
function setBuilding(id) {
  buildingWanted = id || null;
  try { localStorage.setItem('orch.building', buildingWanted ?? ''); } catch { /* not worth failing over */ }
  try {
    const q = new URLSearchParams(location.search);
    if (buildingWanted) q.set('building', buildingWanted); else q.delete('building');
    q.set('floor', '');
    history.replaceState(history.state, '', `${location.pathname}?${q}${location.hash}`);
  } catch { /* the address is only for a reload */ }
  ui.lastChannelSig = null;
  window.floorSetFloor?.(null);
  drawHeader();
  tick();
}

/* The header's right-hand icons and their popouts ("header: what the page
   decides"), in a floor or board window only: a popout, a meeting room and
   the settings page have no header. Drawn from what was last heard: the
   buildings and the board's channels (/api/state), who is connected
   (/api/floor's `guests`), and what the desktop app said (orchBoards,
   orchSharing). */
// walkAway: the switch's value while its POST is in flight (null otherwise),
// so a poll answered before the board took it does not flip it back.
const hdr = { open: null, sharing: null, guests: [], addons: [], icons: null, sig: '', popSig: '', walkAway: null, walkPin: null };
// addons: the add-ons that are on and have a view, as /api/floor lists them
// for the owner ({ id, name }); absent from the payload with none, and then
// nothing is drawn. No icon is in that answer, which every window polls:
// the popout reads them from /api/addons when it is opened (hdrIcons), and
// `icons` is what that last said (id -> a data: address or null; null
// itself until it has answered once).
const addonViews = (f) => (Array.isArray(f?.addons) ? f.addons.filter((v) => v && typeof v.id === 'string' && typeof v.name === 'string') : []);
let hdrIconsAsked = 0;
let hdrIconsOut = 0;
/** The icons for the Add-ons popout's rows. Asked when it is opened, and again while it is open when a row has none on record. */
async function hdrIcons() {
  const n = ++hdrIconsAsked;
  hdrIconsOut++;
  let list = null;
  try {
    const res = await fetch('./api/addons', { cache: 'no-store', signal: AbortSignal.timeout(POLL_TIMEOUT_MS) });
    const json = await res.json().catch(() => ({}));
    if (res.ok && Array.isArray(json.addons)) list = json.addons;
  } catch { /* the rows keep their letters */ }
  hdrIconsOut--;
  if (n !== hdrIconsAsked) return;
  hdr.icons = new Map((list ?? []).map((a) => [a.id, typeof a.icon === 'string' ? a.icon : null]));
  // One the floor lists and this answer did not have keeps a letter, and is not asked for again.
  for (const v of hdr.addons) if (!hdr.icons.has(v.id)) hdr.icons.set(v.id, null);
  if (hdr.open === 'addons') drawHeaderPop();
}
// walkPin: Walk away's value as the board answered the switch's POST
// ({value, upTo}: the number of the last /api/state asked before that
// answer). Any state numbered up to it was asked before the write and may
// have been answered before it, so it carries the pinned value; a state
// asked later is the board's word. Never cleared, only replaced by the next
// answer: a slow old poll can land after a newer one, and it is still old.
// stateSeq numbers each /api/state as it is asked.
let stateSeq = 0;
// Only what changed travels (changes.js, 0.19.2); what is read is a whole payload, as before.
const stateReader = window.boardChanges.boardReader('./api/state', { check: () => changesChecked() });
/** A window that reads everything after every poll and compares: a test's switch, and a way to look into one machine's complaint. */
function changesChecked() { try { return localStorage.getItem('orch.changesCheck') === '1'; } catch { return false; } }
window.changesChecked = changesChecked;
window.stateReader = stateReader;
const logReader = window.boardChanges.pageReader();
/** /api/state, with Walk away's answered value kept over a poll asked before it. */
async function getState() {
  const seq = ++stateSeq;
  return keepWalk(await stateReader.read(getJson), seq, hdr.walkPin);
}
const guestBoards = { list: [] };
function headerParts() {
  const v = ui.state?.viewer ?? globalThis.floorViewer?.() ?? null;
  const owner = v?.role !== 'guest';
  const shared = new Set((hdr.sharing?.people ?? []).filter((p) => p.joined && !p.disconnected_at).flatMap((p) => (p.where ?? '').split(', ').filter(Boolean)));
  return {
    v,
    building: buildingPicker(buildingsSeen, currentBuilding(), ui.state?.channels ?? [], shared, v?.remote ? (v.machine ?? null) : null),
    boards: guestBoards.list,
    people: owner ? headerPeople(hdr.sharing, hdr.guests) : null,
    phones: owner ? headerPhones(hdr.sharing, Date.now(), hdr.walkAway ?? ui.state?.push?.walk_away === true) : null,
    addons: owner ? hdr.addons : [],
  };
}
function drawHeader() {
  if (POPOUT || SETTINGS_PAGE) return;
  const group = document.getElementById('hdr-group');
  if (!group) return;
  const parts = headerParts();
  const icons = headerIcons(parts);
  // A popout whose button is gone (the last board left, sharing turned off) closes.
  if (hdr.open && hdr.open !== 'about' && !icons.some((ic) => ic.kind === hdr.open)) closeHeaderPop();
  const html = icons.map((ic) => headerIconHtml(ic, hdr.open === ic.kind)).join('');
  if (hdr.sig !== html) {
    hdr.sig = html;
    const had = document.activeElement?.closest?.('#hdr-group [data-hpop]')?.dataset.hpop ?? null;
    group.innerHTML = html;
    if (had) group.querySelector(`[data-hpop="${had}"]`)?.focus();
  }
  document.getElementById('hdr-div').hidden = !icons.length;
  if (hdr.open) drawHeaderPop(parts);
  // A view added while the popout stands: its icon is asked for.
  if (hdr.open === 'addons' && hdr.icons && !hdrIconsOut && parts.addons.some((v) => !hdr.icons.has(v.id))) hdrIcons();
}
function headerPopHtml(kind, parts) {
  if (kind === 'about') {
    const st = ui.state ?? {};
    return aboutPopHtml({
      server: st.server, totals: st.totals, viewer: parts.v, inApp: IN_APP,
      app: /\bOrchestratinatorDesktop\/(\d+\.\d+\.\d+[\w.+-]*)/.exec(navigator.userAgent)?.[1] ?? null,
      update: st.update ? latestText(st.update) : null,
      // A guest's server object carries no uptime (the board's machine is
      // not its): no Up row then, rather than "Up NaNm" (desktop-dev, 0.17.4).
      uptime: Number.isFinite(st.server?.uptime_seconds) ? duration(st.server.uptime_seconds) : '',
    });
  }
  if (kind === 'buildings' && parts.building) return buildingsPopHtml(parts.building);
  if (kind === 'boards' && parts.boards.length) return guestBoardsPopHtml(parts.boards);
  if (kind === 'people' && parts.people) return peoplePopHtml(parts.people);
  if (kind === 'phones' && parts.phones) return phonesPopHtml(parts.phones);
  if (kind === 'addons' && parts.addons.length > 1) return addonsPopHtml(parts.addons);
  return null;
}
function drawHeaderPop(parts = headerParts()) {
  const pop = document.getElementById('hdr-pop');
  const btn = document.querySelector(`[data-hpop="${hdr.open}"]`);
  const html = hdr.open ? headerPopHtml(hdr.open, parts) : null;
  if (!pop || !btn || html == null) { closeHeaderPop(); return; }
  if (hdr.popSig !== html) {
    hdr.popSig = html;
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    // Patched, not replaced, so a press held across a poll still lands (#37).
    if (pop.hidden || !pop.firstChild) pop.replaceChildren(tpl.content); else patchBody(pop, tpl.content);
  }
  pop.setAttribute('aria-label', btn.getAttribute('aria-label') ?? '');
  pop.dataset.kind = hdr.open;
  pop.hidden = false;
  placeHeaderPop(pop, btn);
}
/** Under its button, kept on screen; the pointer stays over the button's middle. */
function placeHeaderPop(pop, btn) {
  const r = btn.getBoundingClientRect();
  const w = pop.offsetWidth;
  const mid = r.left + r.width / 2;
  const left = Math.max(8, Math.min(window.innerWidth - w - 8, mid - w / 2));
  pop.style.left = `${Math.round(left)}px`;
  const top = Math.round(r.bottom + 9);
  pop.style.top = `${top}px`;
  // Add-ons' list has no end to it: it stops 8 px above the window's bottom
  // edge and its rows scroll (.hp-rows).
  const most = window.innerHeight - top - 8;
  pop.style.maxHeight = pop.dataset.kind === 'addons' ? `${most}px` : '';
  // When they scroll, the last in sight is cut in half: a cut between two
  // reads as the end of the list, and macOS hides the scroll bar (designer).
  // Said on the popout, whose style a redraw leaves alone, so the rows are
  // never whole for a moment, which would move what was scrolled to.
  const rows = pop.dataset.kind === 'addons' ? pop.querySelector('.hp-rows') : null;
  const room = rows ? most - (pop.offsetHeight - rows.offsetHeight) : 0;
  const one = rows?.children[1]?.offsetHeight ?? 0;
  if (one && rows.scrollHeight > room) pop.style.setProperty('--rows', `${Math.max(0, Math.floor((room - one / 2) / one)) * one + Math.floor(one / 2)}px`);
  else pop.style.removeProperty('--rows');
  pop.style.setProperty('--tip', `${Math.round(Math.max(10, Math.min(w - 20, mid - left - 5)))}px`);
}
function openHeaderPop(kind) {
  hdr.open = kind;
  hdr.popSig = '';
  for (const b of document.querySelectorAll('[data-hpop]')) {
    const on = b.dataset.hpop === kind;
    b.classList.toggle('open', on);
    b.setAttribute('aria-expanded', on ? 'true' : 'false');
  }
  hdr.sig = '';
  drawHeader();
  if (kind === 'about') drawHeaderPop();
  if (kind === 'addons') hdrIcons();
}
function closeHeaderPop() {
  const was = hdr.open;
  hdr.open = null;
  hdr.popSig = '';
  const pop = document.getElementById('hdr-pop');
  if (pop) { pop.hidden = true; pop.replaceChildren(); }
  for (const b of document.querySelectorAll('[data-hpop].open')) { b.classList.remove('open'); b.setAttribute('aria-expanded', 'false'); }
  return was;
}
/** Walk away's switch: drawn at once, written by the board, put back if refused. */
async function setWalkAway(want) {
  if (hdr.walkAway !== null) return;
  hdr.walkAway = want;
  drawHeader();
  let got = null;
  let rev = null;
  try {
    const r = await fetch('./api/admin/push/walk-away', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: want }) });
    const body = await r.json().catch(() => ({}));
    if (r.ok && typeof body.walk_away === 'boolean') { got = body.walk_away; rev = body.walk_away_rev; }
  } catch { /* refused or unreachable: the board's own value is drawn again */ }
  if (got !== null) {
    if (ui.state) ui.state.push = { ...(ui.state.push ?? {}), walk_away: got, walk_away_rev: rev };
    // A poll asked before this answer may have been answered before the
    // write and land after it, putting the old value back for a cycle (QA,
    // 0.17.12 F2: about 2.5 s wrong with /api/state slowed). So the answer
    // stands over every poll asked up to now, and the first poll asked
    // after it is the board's word again (getState, keepWalk).
    hdr.walkPin = { value: got, upTo: stateSeq, rev: Number.isInteger(rev) ? rev : null };
  }
  hdr.walkAway = null;
  drawHeader();
}
/** A hand-back to the desktop app: a window.open of this page's address that its open handler takes. */
function askApp(query) {
  try { window.open(`${location.pathname}?${query}`, '_blank'); } catch { /* the app said no: nothing to undo */ }
}
document.addEventListener('click', (e) => {
  // An add-on's window, from the header's button (one view) or its popout's
  // row (two or more). First, and with nothing awaited before the open.
  const view = e.target.closest?.('#hdr-group [data-addon], #hdr-pop [data-addon]');
  if (view) {
    // The place first: a row of a closed popout has none to read.
    const at = window.orchPlace.pointerOf(e, view);
    closeHeaderPop();
    aoOpenWindow(view.dataset.addon, at);
    return;
  }
  const btn = e.target.closest?.('[data-hpop]');
  if (btn) {
    const kind = btn.dataset.hpop;
    if (closeHeaderPop() !== kind) openHeaderPop(kind);
    return;
  }
  const pop = document.getElementById('hdr-pop');
  if (!pop || pop.hidden) return;
  if (!pop.contains(e.target)) { closeHeaderPop(); return; }
  const b = e.target.closest('[data-building]');
  if (b) {
    if ((e.button ?? 0) !== 0) return;
    closeHeaderPop();
    if (e.metaKey || e.ctrlKey || e.shiftKey) { window.open(buildingHref(b.dataset.building), '_blank', 'noopener'); return; }
    setBuilding(b.dataset.building);
    return;
  }
  const gb = e.target.closest('[data-gb="open"]');
  if (gb) { closeHeaderPop(); askApp(guestBoardUrl(location.pathname, gb.dataset.guestBoard).split('?')[1]); return; }
  const act = e.target.closest('[data-hp]');
  if (!act) return;
  const what = act.dataset.hp;
  if (what === 'settings') {
    closeHeaderPop();
    if (IN_APP) askApp(`settings=${act.dataset.section === 'buildings' ? 'sharing' : act.dataset.section}`);
    // "Manage in Settings" under Add-ons is coming for add-ons, as a window's Open Settings is (SPEC 4).
    else if (act.dataset.section === 'addons') openSettings('addons', null, true);
    else openSettings();
    return;
  }
  if (what === 'check') {
    closeHeaderPop();
    // General is where the app's update row is (costmo, 0.17.6: About was
    // the wrong screen). The app also opens General for any check=1.
    if (IN_APP) { askApp('settings=general&check=1'); return; }
    openSettings();
    if (ui.state?.update) updateAction('checknow', act);
    return;
  }
  if (what === 'walkaway') { setWalkAway(act.getAttribute('aria-checked') !== 'true'); return; }
  if (what === 'disconnect' || what === 'reconnect' || what === 'revoke') {
    // The app holds the owner's Key, so it makes the call; its next set()
    // redraws the row, with the service's words when it was refused.
    askApp(`sharing_${what === 'revoke' ? 'remove' : what}=${encodeURIComponent(act.dataset.id)}`);
    act.disabled = true;
  }
});
// Escape closes the popout and nothing else: caught first, so the floor's
// own Escape (which closes an open desk panel) never sees it. Without that,
// reading ⓘ over an open panel and pressing Escape took the panel too
// (check-relayed, 2026-12-02).
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !hdr.open) return;
  e.stopImmediatePropagation();
  e.preventDefault();
  const kind = closeHeaderPop();
  document.querySelector(`[data-hpop="${kind}"]`)?.focus();
}, true);
window.addEventListener('resize', () => { if (hdr.open) drawHeaderPop(); });
window.buildings = { note: (list) => { noteBuildings(list); drawHeader(); }, current: () => currentBuilding(), set: setBuilding, list: () => buildingsSeen };
/* Who is connected right now, from the floor's poll (owner only). */
window.orchHeader = { floor: (f) => { hdr.guests = Array.isArray(f?.guests) ? f.guests : []; hdr.addons = addonViews(f); drawHeader(); } };
window.orchBoards = {
  set: (list) => { guestBoards.list = guestBoardsList(list); drawHeader(); return guestBoards.list.length; },
  get: () => guestBoards.list.map((b) => ({ ...b })),
  here: () => { const b = guestBoardHere(guestBoards.list); return b ? { ...b } : null; },
};
/* The desktop app's word on sharing (desktop-dev's shape, 2026-12-02): the
   switch, the tunnel, who was invited and the paired phones. */
/* The desktop app's word on its own update (desktop-dev's shape, 2026-12-26):
   `set({ version })` once one has downloaded and a restart would install it,
   `set(null)` when there is none. Any page of the app is told, a joined
   board's too: the update is the app's, not the board's. */
window.orchUpdate = {
  set: (raw) => {
    const v = raw && typeof raw === 'object' && typeof raw.version === 'string' ? raw.version.trim().slice(0, 40) : '';
    upd.app = v ? { version: v } : null;
    renderUpdate(ui.state);
    return !!upd.app;
  },
  get: () => (upd.app ? { ...upd.app } : null),
};
window.orchSharing = {
  set: (raw) => { hdr.sharing = sharingFrom(raw); drawHeader(); return !!hdr.sharing; },
  get: () => (hdr.sharing ? JSON.parse(JSON.stringify(hdr.sharing)) : null),
};

/* ---------- formatting ---------- */

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// What a person reads for a floor: the name it was given (a team's typed
// title, costmo's 0.17.11 ruling), else its id. The id stays in every value
// and request. floor.js owns the lookup; a page without it shows the id.
const floorName = (c) => (c && window.floorTitle?.(c)) || c;

function relTime(iso) {
  if (!iso) return '—';
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 10) return 'just now';
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

const absTime = (iso) => (iso ? new Date(iso).toLocaleString() : 'never');

function duration(seconds) {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}

/** Message bodies and contract values arrive JSON-encoded; show them readably. */
function decode(raw) {
  if (raw == null || raw === '') return '';
  try {
    const v = JSON.parse(raw);
    if (typeof v === 'string') return v;
    if (v === null) return '';
    return JSON.stringify(v);
  } catch {
    return String(raw); // truncated by the server, or never was JSON
  }
}

function pretty(raw) {
  if (raw == null || raw === '') return '';
  try { return JSON.stringify(JSON.parse(raw), null, 2); } catch { return String(raw); }
}

const clip = (s, n = 160) => (s.length > n ? `${s.slice(0, n)}…` : s);

/**
 * A message body as one readable line.
 *
 * Bodies are JSON-encoded and may be a string or a structured object, so the
 * raw column is quoted or braced and reads badly in a list. Unwrap a plain
 * string; leave anything else as compact JSON rather than guessing at a shape.
 */
function excerpt(body, n = 90) {
  let text = String(body ?? '');
  try {
    const v = JSON.parse(text);
    text = typeof v === 'string' ? v : JSON.stringify(v);
  } catch { /* not JSON — show it as it is */ }
  return clip(text.replace(/\s+/g, ' ').trim(), n) || '(empty)';
}

/* ---------- channels & agents ---------- */

const TONE_CLASS = { busy: 'busy', waiting: 'waiting', blocked: 'blocked', idle: 'idle' };
const PRESENCE_DOT = { connected: '', recent: 'stale', offline: 'down' };

/** A timestamp that re-renders itself on every tick, so an age can never go stale on screen. */
const age = (iso) => `<span class="age" data-age-ts="${esc(iso ?? '')}">${relTime(iso)}</span>`;

/** Rewrite every live age in place — the cheap half of a render, safe to run on every tick. */
function refreshAges(root) {
  for (const node of root.querySelectorAll('[data-age-ts]')) node.textContent = relTime(node.dataset.ageTs);
}

/** An operator affordance. Always a real button — this board has no read-only mode. */
function actionable(label, act, data, title) {
  const attrs = Object.entries(data).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ');
  return `<button type="button" class="mini" data-act="${esc(act)}" ${attrs} title="${esc(title)}">${esc(label)}</button>`;
}

function agentSub(a, channel) {
  const bits = [];
  // The detail line is the whole point of a self-reported status — lead with it.
  if (a.state.detail) bits.push(`<span class="state-detail">${esc(a.state.detail)}</span>`);
  if (a.last_action) bits.push(`${esc(a.last_action)} · ${age(a.last_action_at)}`);
  else bits.push(`seen ${age(a.last_seen)}`);
  if (a.unread) {
    bits.push(actionable(
      `${a.unread} unread`,
      'unread',
      { channel, agent: a.agent },
      `mark ${a.agent}'s backlog read on its behalf`
    ));
  }
  if (a.assigned_open) {
    bits.push(actionable(
      `${a.assigned_open} assigned`,
      'tasks',
      { channel, agent: a.agent, kind: 'assigned' },
      `close or reassign ${a.agent}'s open tasks`
    ));
  }
  // Work the agent is holding, not merely work pointed at it. Without this it
  // shows up only in the derived state label — which a live self-reported
  // status suppresses — so an agent that reports diligently while holding three
  // claimed tasks said nothing about them anywhere on this row. The dialog
  // behind it already listed them: taskDialog filters on claimed_by too.
  if (a.claimed_tasks?.length) {
    bits.push(actionable(
      `${a.claimed_tasks.length} claimed`,
      'tasks',
      { channel, agent: a.agent, kind: 'claimed' },
      `${a.agent} is holding ${a.claimed_tasks.length} claimed task${a.claimed_tasks.length === 1 ? '' : 's'}`
    ));
  }
  return bits.join('  ·  ');
}

/**
 * The state chip. A self-reported state carries its age so a wrong one is
 * self-evident: "waiting · 40m ago" reads as suspect in a way "waiting" cannot.
 */
function stateChip(a) {
  const tone = a.presence === 'offline' ? 'off' : (TONE_CLASS[a.state.tone] ?? 'idle');
  if (a.state.source !== 'reported') {
    return `<span class="state ${tone}" title="derived from the task board — ${esc(a.agent)} has not reported a status">${esc(a.state.label)}</span>`;
  }
  const title = `self-reported at ${absTime(a.reported_at)}` +
    (a.reported_expires_at ? ` · believed until ${absTime(a.reported_expires_at)}` : '');
  return `<span class="state ${tone}" title="${esc(title)}">${esc(a.state.label)} · ${age(a.reported_at)}</span>`;
}

/**
 * An agent's name, the id underneath it, and the ways to change each.
 *
 * Both are shown because they answer different questions: the name is what
 * people say out loud, the id is what routes a message and what appears in
 * `.mcp.json`. Showing only the name would repeat the mistake this replaced —
 * an arbitrary label standing in for an identifier — and showing only the id
 * makes the board a wall of slugs.
 *
 * Since 0.18.4 (site-designer's SPEC C1) the name is itself the button for
 * today's name-and-look dialog, and the pencil is on the id: it renames the
 * identity inline (costmo's ruling: the rename changes what agents route by).
 * One pencil a row, never two.
 */
function nameplate(channel, a) {
  const name = a.persona ?? a.agent;
  return `<button type="button" class="agent-name persona-btn" data-act="rename"
                  data-channel="${esc(channel)}" data-agent="${esc(a.agent)}" data-persona="${esc(name)}"
                  title="Name and look" aria-label="Name and look: ${esc(name)}">${esc(name)}</button>
          ${idBox('agent', channel, a.agent)}`;
}

/* ---------- renaming an id from the board (0.18.4) ---------- */
//
// SPEC C (site-designer, 2026-12-10): a pencil after the id in a reserved
// slot; pressed, the id becomes a field in the same box and ✓/✕ take the
// pencil's slot and the one reserved after it. Enter or ✓ saves, Esc or ✕
// puts the old id back, leaving the field does neither. No confirm: the old
// id stays an alias, so another rename undoes one (C3). While a host is
// still rewriting the folder's binding, the hourglass takes the ✓/✕ slots
// and the sub-line reads "Renaming…"; a refusal is said in the same place.
// Nothing here appears or disappears by `display` (Rule 0): every slot is
// drawn always and shown by visibility.

/** Which row is being edited, renamed, or refused: the board's word first (state.renaming), then this page's. */
function idRowKey(kind, channel, agent) { return kind === 'channel' ? `c|${channel}` : `a|${channel}|${agent}`; }
function renamingRow(kind, channel, agent) {
  const list = ui.lastState?.renaming ?? [];
  return list.find((r) => r.kind === kind && r.channel === channel && (kind === 'channel' || r.agent === agent)) ?? null;
}
// site-designer's hourglass (handoff/figure/hourglass.svg, the floor's
// HOURGLASS_GLASS), in the text's colour, turning as the floor's does.
const HOURGLASS_SVG = '<svg class="id-glass" viewBox="0 0 10 14" width="10" height="14" aria-hidden="true" fill="currentColor"><g class="hourglassTurn"><rect x="0" y="0" width="10" height="1.6" rx="0.5"/><rect x="0" y="12.4" width="10" height="1.6" rx="0.5"/><path d="M1.6 1.6V3.2C1.6 5.2 4.2 6.2 4.2 7C4.2 7.8 1.6 8.8 1.6 10.8V12.4M8.4 1.6V3.2C8.4 5.2 5.8 6.2 5.8 7C5.8 7.8 8.4 8.8 8.4 10.8V12.4" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/><path d="M2.6 12.4C2.8 11 4.2 10.2 5 10.2C5.8 10.2 7.2 11 7.4 12.4Z"/></g></svg>';

/** The id, its pencil slot and the one after it: an agent's (kind 'agent') or a floor's ('channel'). */
function idBox(kind, channel, agent = null) {
  const id = kind === 'channel' ? channel : agent;
  const key = idRowKey(kind, channel, agent);
  const ed = ui.idEdit?.key === key;
  const busy = !ed && (ui.idSaving === key || (renamingRow(kind, channel, agent) && !renamingRow(kind, channel, agent).error));
  const what = kind === 'channel' ? `the floor ${id}` : id;
  const at = `data-kind="${kind}" data-channel="${esc(channel)}"${kind === 'agent' ? ` data-agent="${esc(agent)}"` : ''}`;
  // The id's own text and its two slots stay in the flow whatever happens,
  // so the row measures the same open and closed (Rule 0). While editing,
  // the field is an overlay over them (site-designer's amended C2, 10376):
  // from the id's left edge to 8 px short of the bell, at least 160 px, ✓
  // and ✕ inside its right end, covering the presence word and the chip
  // rather than moving them. Sized to the id alone, what was typed was
  // clipped to two or three characters (desktop-dev's walk184, c3–c5).
  const text = `<span class="${kind === 'channel' ? 'channel-id' : 'agent-id'} mono" title="${kind === 'channel' ? 'X-Channel — what routes this floor' : 'X-Agent — what routes messages to this desk'}">${esc(id)}</span>`;
  const unchanged = ed && (!ui.idEdit.value || ui.idEdit.value === id);
  const over = ed
    ? `<span class="id-over"><input class="id-edit mono" type="text" value="${esc(ui.idEdit.value)}" spellcheck="false" autocomplete="off" maxlength="64" aria-label="New id for ${esc(what)}" ${at}><button type="button" class="id-btn id-ok" data-act="id-save" ${at} title="Save" aria-label="Save the new id"${unchanged ? ' disabled' : ''}>✓</button><button type="button" class="id-btn id-cancel" data-act="id-cancel" ${at} title="Cancel" aria-label="Cancel">✕</button></span>`
    : '';
  const slots = busy
    ? `<span class="id-slot" title="Renaming…">${HOURGLASS_SVG}</span><span class="id-slot"></span>`
    : ed
      ? '<span class="id-slot"></span><span class="id-slot"></span>'
      : `<button type="button" class="id-slot pencil" data-act="id-edit" ${at} title="Rename ${esc(what)}" aria-label="Rename ${esc(what)}">✎</button><span class="id-slot"></span>`;
  return `<span class="idbox${ed ? ' editing' : ''}${kind === 'channel' ? ' floor-id' : ''}" data-key="${esc(key)}">${text}<span class="id-slots">${slots}</span>${over}</span>`;
}

/**
 * The overlay's place: from the id's left edge to 8 px short of the row's
 * bell, never under 160 px, and the whole height of the id's line, so a
 * chip taller than the id is covered, not left showing above and below it
 * (C2). The field inside keeps the id's own height.
 */
function fitIdOver() {
  const over = el.channels.querySelector('.id-over');
  if (!over) return;
  const box = over.parentElement;
  const row = box.closest('.agent, .channel-head');
  const bell = row?.querySelector(':scope > .b-bell, :scope > .b-bell-slot');
  const B = box.getBoundingClientRect();
  const end = bell ? bell.getBoundingClientRect().left : (row?.getBoundingClientRect().right ?? 0);
  // The line: an agent's first line, or what stands on the head's first
  // line beside the id (its title, the bell), the stats' line left out.
  const line = row?.classList.contains('agent')
    ? [row.querySelector('.agent-line')]
    : [...(row?.children ?? [])].filter((e) => { const r = e.getBoundingClientRect(); const c = (r.top + r.bottom) / 2; return r.height > 0 && c >= B.top - 4 && c <= B.bottom + 4; });
  const rs = line.filter(Boolean).map((e) => e.getBoundingClientRect());
  const top = Math.min(B.top, ...rs.map((r) => r.top));
  const bottom = Math.max(B.bottom, ...rs.map((r) => r.bottom));
  over.style.width = `${Math.max(160, Math.round(end - 8 - B.left))}px`;
  over.style.top = `${Math.floor(top - B.top)}px`;
  over.style.height = `${Math.ceil(bottom - top)}px`;
  over.style.setProperty('--idh', `${B.height}px`);
}
window.addEventListener('resize', fitIdOver);

/** The sub-line's words while a rename applies or after one is refused, or null (the usual line stands). */
function idNote(kind, channel, agent, count = 0) {
  const key = idRowKey(kind, channel, agent);
  if (ui.idError?.key === key) return { danger: true, text: ui.idError.text };
  const r = renamingRow(kind, channel, agent);
  if (r?.error) return { danger: true, text: r.error };
  if (r || ui.idSaving === key) return { danger: false, text: kind === 'channel' && count ? `Renaming… ${count} agent${count === 1 ? '' : 's'}` : 'Renaming…' };
  return null;
}

/** What the field keeps: an id's alphabet as it is typed (C2), so a refusal for spelling rarely happens. */
function idTyped(v) { return String(v).toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9._-]/g, ''); }

async function saveId() {
  const ed = ui.idEdit;
  if (!ed) return;
  const value = ed.value;
  const old = ed.kind === 'channel' ? ed.channel : ed.agent;
  if (!value || value === old) return;
  ui.idSaving = ed.key;
  ui.idError = null;
  ui.idEdit = null;
  ui.lastChannelSig = null;
  if (ui.lastState) renderChannels(ui.lastState);
  try {
    const body = ed.kind === 'channel' ? { channel: ed.channel, to: value } : { channel: ed.channel, agent: ed.agent, to: value };
    const res = await fetch(`./api/admin/rename/${ed.kind === 'channel' ? 'floor' : 'agent'}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      // Refused: the field opens again with what was typed, and the reason
      // stands in the sub-line (C4), in the board's own words.
      ui.idEdit = { ...ed, value };
      ui.idError = { key: ed.key, text: json.code === 'taken' ? `${value} is already in use on this board.` : (json.error ?? `HTTP ${res.status}`) };
    } else {
      // The new id shows at once; the hourglass stays while state.renaming
      // says a host is still rewriting a binding (renamingRow).
      ui.idMoved = { kind: ed.kind, channel: ed.channel, agent: ed.agent, to: value };
    }
  } catch (err) {
    ui.idEdit = { ...ed, value };
    ui.idError = { key: ed.key, text: String(err?.message ?? err) };
  } finally {
    ui.idSaving = null;
    ui.lastChannelSig = null;
    tick();
  }
}

/** After a redraw, the field being edited keeps its text, caret and focus. */
function restoreIdEdit() {
  const ed = ui.idEdit;
  if (!ed) return;
  const box = el.channels.querySelector(`.idbox[data-key="${CSS.escape(ed.key)}"] .id-edit`);
  if (!box) { ui.idEdit = null; return; }
  fitIdOver();
  box.value = ed.value;
  if (ed.focus !== false) {
    box.focus({ preventScroll: true });
    try { box.setSelectionRange(ed.selStart ?? 0, ed.selEnd ?? ed.value.length); } catch { /* not a text field */ }
  }
}

/* ---------- the board's bell (0.18.4) ---------- */
//
// SPEC B: a bell per agent after its state chip, and one with a count on a
// floor's head before its stats, each in a slot reserved always and shown
// only while someone is due. What is due is the board's own word, the
// needs[] nudge rows of /api/floor (markNeeds): due, or just nudged (drawn
// quiet until it falls off). Read by floor.js's poll on this view too
// (boardFloorRead).
// The nudge's own glyph, the service bell the floor and Needs you draw
// (floor.js's BELL_GLYPH, shared through window: one drawing of it). floor.js
// loads after this script, so a bell drawn before it has none, and
// applyBells fills it in.
const bellGlyph = () => window.orchBellGlyph ?? '';

function bellSlot(channel, agent = null) {
  const at = `data-channel="${esc(channel)}"${agent ? ` data-agent="${esc(agent)}"` : ''}`;
  return agent
    ? `<button type="button" class="b-bell" data-act="b-nudge" ${at} aria-label="Nudge ${esc(agent)}" tabindex="-1">${bellGlyph()}</button>`
    : `<button type="button" class="b-bell b-bell-all" data-act="b-nudge-all" ${at} aria-label="Nudge everyone due on ${esc(channel)}" tabindex="-1">${bellGlyph()}<span class="b-count"></span></button>`;
}

/** The nudge rows per desk and the due ones per floor, from the floor payload. */
function bellPlan(f) {
  const desks = new Map();
  const floors = new Map();
  for (const n of f?.needs ?? []) {
    if (n.type !== 'nudge') continue;
    desks.set(`${n.channel}|${n.agent}`, n);
    if (n.due) floors.set(n.channel, [...(floors.get(n.channel) ?? []), n.key]);
  }
  const auto = new Map();
  for (const c of f?.channels ?? []) for (const d of c.desks ?? []) auto.set(`${c.channel}|${d.agent}`, { a: d.autopilot ?? null, host: d.hosted?.host ?? null, persona: d.persona ?? d.agent });
  return { desks, floors, auto };
}

/** Show, fill and title every bell slot on the board, in place: nothing is redrawn. */
function applyBells() {
  const plan = ui.bellPlan;
  if (!plan || !el.channels) return;
  for (const b of el.channels.querySelectorAll('.b-bell')) {
    if (!b.querySelector('svg') && window.orchBellGlyph) b.insertAdjacentHTML('afterbegin', window.orchBellGlyph);
    const { channel, agent } = b.dataset;
    if (agent) {
      const n = plan.desks.get(`${channel}|${agent}`);
      const meta = plan.auto.get(`${channel}|${agent}`);
      const on = !!n;
      b.classList.toggle('shown', on);
      b.classList.toggle('due', !!n?.due);
      b.classList.toggle('auto', !!meta?.a?.on && !meta?.a?.paused);
      b.classList.toggle('auto-paused', !!meta?.a?.paused);
      b.tabIndex = on ? 0 : -1;
      b.title = !on ? '' : n.due ? `Types “nudge” into ${meta?.persona ?? agent}'s window${meta?.host ? ` on ${meta.host}` : ''}` : `${meta?.persona ?? agent} was just nudged`;
    } else {
      const keys = plan.floors.get(channel) ?? [];
      b.classList.toggle('shown', keys.length > 0);
      b.classList.toggle('due', keys.length > 0);
      b.tabIndex = keys.length ? 0 : -1;
      b.dataset.keys = JSON.stringify(keys);
      const count = b.querySelector('.b-count');
      if (count) count.textContent = keys.length ? String(keys.length) : '';
      b.title = keys.length ? `Nudge all ${keys.length} due on ${channel}` : '';
    }
  }
}
// The header's add-ons icon is the same on this view: /api/floor is where
// the board says which add-ons have a window, and this is its read here.
window.boardFloorRead = (f) => { ui.bellPlan = bellPlan(f); applyBells(); hdr.addons = addonViews(f); drawHeader(); };

async function boardNudge(body) {
  try {
    const r = await fetch('./api/floor/nudge', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const json = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(json.error ?? `HTTP ${r.status}`);
    const missed = (json.results ?? []).filter((x) => x && x.ok === false);
    if (missed.length) notify(missed.map((x) => x.error).filter(Boolean).join(' ') || 'Not every agent could be nudged.');
  } catch (err) {
    notify(String(err?.message ?? err));
  }
  window.floorPollNow?.();
}

/** One agent row. `retired` rows get a restore button instead of a trash can. */
function agentRow(c, a) {
  const at = `data-channel="${esc(c.channel)}" data-agent="${esc(a.agent)}"`;
  const acts = a.retired
    ? `<button type="button" class="row-act" data-act="unretire" ${at} title="Put ${esc(a.agent)} back on the board">↩</button>`
    : `<button type="button" class="row-act" data-act="retire" ${at} title="Clear ${esc(a.agent)}'s backlog and take it off the board">🗑</button>`;
  const trash = acts ? `<div class="row-acts">${acts}</div>` : '';
  return `
            <div class="agent${a.retired ? ' retired' : ''}">
              <span class="dot ${PRESENCE_DOT[a.presence]}" title="${esc(a.presence)} · last seen ${esc(absTime(a.last_seen))}"></span>
              <div>
                <div class="agent-line">
                  ${nameplate(c.channel, a)}
                  <span class="presence" title="${a.sessions} live MCP session${a.sessions === 1 ? '' : 's'}">${esc(a.presence)}${a.sessions > 1 ? ` ×${a.sessions}` : ''}</span>
                  ${a.retired ? `<span class="state off" title="retired by the operator ${esc(absTime(a.retired_at))} — it returns by itself if it calls a tool">retired</span>` : stateChip(a)}
                </div>
                ${(() => { const n = idNote('agent', c.channel, a.agent); return n ? `<div class="agent-sub id-note${n.danger ? ' danger' : ''}">${esc(n.text)}</div>` : `<div class="agent-sub">${agentSub(a, c.channel)}</div>`; })()}
              </div>
              ${a.retired ? '<span class="b-bell-slot" aria-hidden="true"></span>' : bellSlot(c.channel, a.agent)}
              ${trash}
            </div>`;
}

/** One channel card: the header line, its affordances, and every agent row. */
function channelCard(c) {
  const retired = c.retired_agents ?? [];
  const rows = c.agents.map((a) => agentRow(c, a)).join('');
  const retiredRows = ui.showRetired ? retired.map((a) => agentRow(c, a)).join('') : '';
  const agents = rows || retiredRows
    ? rows + retiredRows
    : '<div class="empty">no agents seen yet</div>';
  const retiredChip = retired.length
    ? `<button type="button" class="chip tiny${ui.showRetired ? ' on' : ''}" data-act="toggle-retired" title="agents the operator took off this board">
         ${retired.length} retired
       </button>`
    : '';
  const openCount = c.tasks.open + c.tasks.claimed;
  const tasksCell = openCount
    ? `<button type="button" class="mini" data-act="tasks" data-channel="${esc(c.channel)}" title="close or reassign unfinished tasks"><b>${c.tasks.open}</b> open · <b>${c.tasks.claimed}</b> claimed</button>`
    : `<b>${c.tasks.open}</b> open · <b>${c.tasks.claimed}</b> claimed`;

  return `
      <div class="channel${c.archived ? ' archived' : ''}">
        <div class="channel-head">
          ${c.title && c.title !== c.channel ? `<span class="channel-name channel-title">${esc(c.title)}</span>` : ''}
          <span class="channel-name">${idBox('channel', c.channel)}</span>
          ${c.archived ? `<span class="state off" title="archived ${esc(absTime(c.archived_at))} — nothing was deleted">archived</span>` : ''}
          ${retiredChip}
          ${bellSlot(c.channel)}
          <div class="row-acts">
            <button type="button" class="row-act" data-act="channel" data-channel="${esc(c.channel)}" title="Archive or delete this channel">🗑</button>
          </div>
          ${(() => { const n = idNote('channel', c.channel, null, c.agents.length); return n ? `<span class="channel-stats id-note${n.danger ? ' danger' : ''}">${esc(n.text)}</span>` : `<span class="channel-stats">
            ${tasksCell} · <b>${c.tasks.done}</b> done ·
            <b>${c.contracts}</b> contracts · <b>${c.messages}</b> msgs
          </span>`; })()}
        </div>
        ${agents}
      </div>`;
}

function renderChannels(state) {
  ui.lastState = state;
  // The rename's own state (0.18.4) is part of what is drawn: the field,
  // the hourglass and the sub-line. Not the field's text, which a redraw
  // puts back (restoreIdEdit) rather than redrawing on every key.
  const sig = JSON.stringify(state.channels) + JSON.stringify(state.totals) + `|${ui.showRetired}` +
    `|${JSON.stringify(state.renaming ?? [])}|${ui.idEdit?.key ?? ''}|${ui.idSaving ?? ''}|${JSON.stringify(ui.idError ?? null)}`;
  if (sig === ui.lastChannelSig) {
    // Same data — but the ages still have to keep counting up.
    refreshAges(el.channels);
    return;
  }
  ui.lastChannelSig = sig;

  const t = state.totals;
  el.totals.textContent =
    `${t.channels} channel${t.channels === 1 ? '' : 's'} · ${t.agents} agent${t.agents === 1 ? '' : 's'} · ` +
    `${t.connected} connected · ${t.open_tasks} open / ${t.claimed_tasks} claimed`;

  if (!state.channels.length) {
    el.channels.innerHTML = '<div class="empty">No channels yet. Connect an agent with an <code>X-Channel</code> header and it will show up here.</div>';
    return;
  }

  // A put-away channel is never dropped silently: it is a pill under the cards,
  // carrying its unread count, and the pill is the way back.
  const shown = onBoard(state.channels);
  const cards = !shown.length
    ? '<div class="empty">every channel is archived — click a pill to restore one</div>'
    : shown.map(channelCard).join('');
  // Pills last, so they land on their own row beneath the cards.
  // A focused field taken out by the redraw fires focusout in Chrome; that
  // is the redraw, not the operator leaving the field (restoreIdEdit puts
  // the focus back), so the handler is told to let it pass.
  ui.idRedrawing = true;
  el.channels.innerHTML = cards + pillBar(state.channels);
  ui.idRedrawing = false;
  applyBells();
  restoreIdEdit();
}

function renderServer(state) {
  // The version, port, database, uptime and clock are ⓘ's (costmo,
  // 2026-12-02), and its hover names the version the way the bar did: the
  // app's inside the app, this instance's in a browser (headerVersion).
  const shown = headerVersion(navigator.userAgent, state.server.version);
  if (el.info) el.info.title = `About this board · ${shown.text}${shown.title ? ` (${shown.title})` : ''}`;
  if (hdr.open === 'about') drawHeaderPop();
}

function syncChannelFilter(state) {
  // Not a put-away channel: its log rows are still in the feed under "all
  // channels", but the filter offers only the floors on the board.
  const names = pickable(state.channels);
  const current = [...el.filterChannel.options].slice(1).map((o) => o.value);
  if (JSON.stringify(names) === JSON.stringify(current)) return;
  const selected = el.filterChannel.value;
  el.filterChannel.innerHTML =
    '<option value="">all channels</option>' + names.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
  el.filterChannel.value = names.includes(selected) ? selected : '';
}

/* ---------- activity log ---------- */

const KIND_LABEL = {
  'message': ['message', 'message'],
  'task.opened': ['task opened', 'opened'],
  'task.open': ['task reopened', 'opened'],
  'task.claimed': ['task claimed', 'claimed'],
  'task.done': ['task done', 'done'],
  'contract.set': ['contract set', 'contract'],
  // Operator actions. These share one badge tone: what matters when you're
  // scanning the log is that a human reached in, not which button they pressed.
  'admin.advance': ['marked read', 'admin'],
  'admin.retire': ['agent retired', 'admin'],
  'admin.unretire': ['agent restored', 'admin'],
  'admin.task.close': ['task closed', 'admin'],
  'admin.task.reassign': ['task reassigned', 'admin'],
  'admin.message.reassign': ['message re-addressed', 'admin'],
  'admin.channel.archive': ['channel archived', 'admin'],
  'admin.channel.unarchive': ['channel restored', 'admin'],
  'admin.channel.delete': ['channel deleted', 'admin'],
  // Server-wide operator actions. They carry the `(server)` channel because
  // admin_events is channel-scoped and none of these belong to one.
  'admin.user.create': ['user added', 'admin'],
  'admin.user.update': ['user changed', 'admin'],
  'admin.user.enable': ['user enabled', 'admin'],
  'admin.user.disable': ['user disabled', 'admin'],
  'admin.user.delete': ['user deleted', 'admin'],
  'admin.backup.export': ['backup exported', 'admin'],
  'admin.backup.restore': ['backup restored', 'admin'],
};

/** Turn one feed row into the "who" and "what" cells. */
function describe(r) {
  const detail = decode(r.detail);
  if (r.kind === 'message') {
    const who = `${esc(r.actor)}<span class="arrow">→</span>${r.target ? esc(r.target) : '<span class="muted">all</span>'}`;
    return { who, what: `<span class="detail">${esc(clip(detail))}</span>`, raw: r.detail };
  }
  if (r.kind.startsWith('admin.')) {
    const who = `${esc(r.actor ?? 'operator')}${r.target ? `<span class="arrow">→</span>${esc(r.target)}` : ''}`;
    return { who, what: `<span class="detail">${esc(clip(detail))}</span>`, raw: r.detail };
  }
  if (r.kind === 'contract.set') {
    const who = esc(r.actor ?? '—');
    const what =
      `<span class="title">${esc(r.title)}</span> <span class="ref">v${r.version}</span> ` +
      `<span class="detail">= ${esc(clip(detail))}</span>`;
    return { who, what, raw: r.detail };
  }
  // task.*
  const who = r.target && r.kind === 'task.opened'
    ? `${esc(r.actor ?? '—')}<span class="arrow">→</span>${esc(r.target)}`
    : esc(r.actor ?? '—');
  const what =
    `<span class="ref">#${r.ref_id}</span> <span class="title">${esc(r.title)}</span>` +
    (detail ? ` <span class="detail">— ${esc(clip(detail))}</span>` : '');
  return { who, what, raw: r.detail };
}

function passesFilters(r) {
  if (!ui.kinds.has(r.kind.split('.')[0])) return false;
  if (ui.text) {
    const hay = `${r.kind} ${r.channel} ${r.actor ?? ''} ${r.target ?? ''} ${r.title ?? ''} ${r.detail ?? ''}`.toLowerCase();
    if (!hay.includes(ui.text)) return false;
  }
  return true;
}

/** The log is drawn on the rows view alone (styles.css hides it under the floor and the Teams view). */
const logOnView = () => !/\bview-(floor|team)\b/.test(document.body.className);

/**
 * Put the log away with the view that shows it (QA's review of 0.19.2). It is
 * read only while it is shown, so rows left in the hidden page were as old as
 * the switch: a guest whose card had lost a building since still had that
 * building's messages in the page, and saw them again on switching back until
 * the next read. Emptied, with no "Nothing logged yet." in their place: until
 * a read answers, that is not known, and the count says it is being read.
 */
function dropLog() {
  if (ui.lastLogSig === null && !el.logBody.firstChild) return;
  el.logBody.replaceChildren();
  el.logCount.textContent = 'reading…';
  el.loadMore.parentElement.classList.add('hidden');
  ui.lastLogSig = null;
}
window.dropLog = dropLog;

function renderLog(rows) {
  const visible = rows.filter(passesFilters);
  // Re-render only when the data actually changed. Every mutation moves a row's
  // ts (or adds/removes one), so identity + timestamp is enough to notice.
  const sig = `${ui.text}|${ui.channel}|${[...ui.kinds].sort()}|${[...ui.expanded].sort()}|` +
    visible.map((r) => `${r.kind}${r.ref_id}${r.ts}`).join(',');
  if (sig === ui.lastLogSig) {
    // Same data — just keep the relative timestamps honest.
    for (const td of el.logBody.querySelectorAll('td.when')) td.firstChild.textContent = relTime(td.dataset.ts);
    return;
  }
  ui.lastLogSig = sig;

  el.logCount.textContent = `${visible.length} of ${rows.length} loaded`;
  el.loadMore.parentElement.classList.toggle('hidden', !ui.hasMore);

  if (!visible.length) {
    el.logBody.innerHTML = '<tr><td colspan="5" class="empty">Nothing logged yet.</td></tr>';
    return;
  }

  const top = el.logScroll.scrollTop;
  el.logBody.innerHTML = visible.map((r) => {
    const [label, cls] = KIND_LABEL[r.kind] ?? [r.kind, ''];
    const { who, what, raw } = describe(r);
    const key = `${r.kind}:${r.channel}:${r.ref_id}`;
    const open = ui.expanded.has(key);
    const expandable = raw && raw.length > 0;
    return `
      <tr data-key="${esc(key)}" class="${expandable ? 'expand' : ''}">
        <td class="when" data-ts="${esc(r.ts)}" title="${esc(absTime(r.ts))}">${relTime(r.ts)}</td>
        <td class="chan">${esc(r.channel)}</td>
        <td><span class="badge ${cls}">${esc(label)}</span></td>
        <td class="who">${who}</td>
        <td class="what">${what}${open ? `<pre class="raw">${esc(pretty(raw))}</pre>` : ''}</td>
      </tr>`;
  }).join('');
  el.logScroll.scrollTop = top;
}

/* ---------- operator actions ---------- */

/**
 * POST an operator action.
 *
 * No credential to attach: the server's only check is that the request is
 * same-origin, which a fetch from this page satisfies by construction.
 */
/**
 * The floor's endpoints, from the board. Same origin, so the same guard lets it
 * through — the board is nudging into a window the floor owns, which is exactly
 * the kind of thing only the operator should be able to do.
 */
async function floorPost(path, body) {
  const res = await fetch(`./api/floor/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
  return json;
}

async function admin(path, body) {
  const res = await fetch(`./api/admin/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
  return json;
}

/**
 * What a pill does when clicked, on either view: restore the channel. On
 * `window` because the floor's pills are drawn by the same code (pillHtml) and
 * have to do the same thing — a pill that restored on one page and not the
 * other would be the old two-mechanism confusion back again. The board is
 * re-polled at once so the card returns without waiting out the interval;
 * the floor's own poll picks it up on its next tick.
 */
async function restoreChannel(channel) {
  try {
    await admin('channel/unarchive', { channel });
  } catch (err) {
    // No dialog is open to carry the error, so the status dot does: the same
    // place a failed poll reports, which is what a failed write amounts to.
    el.dot.className = 'dot down';
    el.dot.title = `could not restore ${channel}: ${err.message ?? err}`;
  }
  ui.lastChannelSig = null;
  tick();
}

/**
 * What to call an agent, and how to write it where the id also matters.
 *
 * `personas` ships per channel rather than only on agent rows, because a task's
 * requester may have no row here — retired, or on a channel the board is not
 * showing. Falling back to the id is correct rather than defensive: an agent
 * with no persona row yet genuinely has no name but its own.
 */
const nameOf = (channel, agent) =>
  (agent ? findChannel(channel)?.personas?.[agent] : null) ?? agent ?? '';
/** "Appideas Qa (appideas-qa)" — collapses to one when the name adds nothing. */
const nameAndId = (channel, agent) => {
  const name = nameOf(channel, agent);
  return !agent || name === agent ? String(agent ?? '') : `${name} (${agent})`;
};

const findChannel = (name) => (ui.state?.channels ?? []).find((c) => c.channel === name) ?? null;
const findAgent = (channel, agent) => {
  const c = findChannel(channel);
  if (!c) return null;
  return [...(c.agents ?? []), ...(c.retired_agents ?? [])].find((a) => a.agent === agent) ?? null;
};

/* ---------- dialogs: what a click on the dialog itself does ---------- */
/**
 * Whether a dialog holds a field a person types into, which decides whether a
 * click on the `<dialog>` element closes it (issue #11).
 *
 * Closing wipes the dialog, and nothing keeps a draft: the saved-prompts form
 * is redrawn from the saved rows on every change, so an unsaved edit lives
 * only in the DOM the close empties. And the click that closed it was
 * usually not meant as one. Measured with real input on every dialog with a
 * field (`check-backdrop.mjs` in verify-ui-change): pressing in the field
 * and letting go past the dialog's edge closes it, because a click goes to
 * the nearest common ancestor of where the button went down and where it
 * came up, and that is the `<dialog>`. The prompt form opens with its title
 * selected, which invites exactly that drag. A click in the dialog's own
 * padding closes it too, inside its visible box, for the same reason.
 *
 * So a dialog carrying a plain-text field closes from its own buttons and on
 * Escape (unchanged), and from no click on the `<dialog>` at all: not the
 * backdrop, not a drag-out, not the padding. Every other dialog keeps the
 * backdrop dismiss exactly as it was, padding and drag-out included (costmo,
 * #11: "Exactly as Decided", against a version that also narrowed those to a
 * press and release both on the dimmed page). Nothing is lost there: such a
 * dialog holds nothing typed, and reopening it draws it again from the board.
 *
 * "Carries" is presence, not "has something typed": rename and an edited
 * prompt open prefilled, so a dirty check would need every dialog's starting
 * value, and a field emptied on purpose is still a field being worked in. A
 * disabled or read-only field counts. `act()` disables every field while a
 * save is in flight, and a save that fails hands the boxes back with the text
 * still in them. Asked at the click, not when the dialog opens, because a
 * dialog's fields come and go: the prompt list grows its form on New prompt,
 * the move dialog draws its name field only for a new floor, and settings
 * draws type-RESTORE only once a file is chosen.
 */
const TYPED_INPUT = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'number']);
const holdsTyping = (fields) => [...(fields ?? [])].some((f) =>
  f?.tagName === 'TEXTAREA' || (f?.tagName === 'INPUT' && TYPED_INPUT.has(String(f.type ?? 'text').toLowerCase())));
/* ---------- dialogs: opening and closing ---------- */

/**
 * Draw a dialog. `as` is the form a dialog draws from, for the three that
 * draw again when a host answers (History, Sessions, Take a desk): drawn
 * again from the same form while open, the body is patched in place
 * (`patchBody`) rather than replaced. Every other draw replaces it.
 */
let drawnAs = null;
function openDialog(html, { as = null } = {}) {
  const again = as !== null && drawnAs === as && el.dlg.open;
  drawnAs = as;
  const tpl = again ? document.createElement('template') : null;
  if (tpl) tpl.innerHTML = html;
  else el.dlgBody.innerHTML = html;
  const into = tpl ? tpl.content : el.dlgBody;
  // The error belongs with the thing that failed, above the buttons — appended at
  // the end it lands under "Cancel", where it reads as unrelated.
  const err = document.createElement('div');
  err.className = 'dlg-err';
  err.hidden = true;
  const foot = into.querySelector('.dlg-foot');
  if (foot) foot.before(err);
  else into.append(err);
  if (again) patchBody(el.dlgBody, into);
  if (!el.dlg.open) el.dlg.showModal();
}

/**
 * Make `into`'s children what `from`'s are, keeping every element that is
 * still the same control — issue #37.
 *
 * Those three dialogs redraw on a host's answer, which lands on the host's
 * clock, not the operator's. Replaced whole, the body took three things with
 * it, measured with real input (#37): the focus (keys after the answer went
 * to `body`), the caret, and a button held down across the answer, which
 * fired no click, because a click goes to the common ancestor of press and
 * release and the pressed button was no longer in the page (10 of 10 on
 * Cancel). Patched, the text box, the buttons and the rows are the elements
 * they were, and only what the answer changed is written.
 *
 * "The same control" is a key: an element's id, or what it does
 * (`data-do`, `data-go`, `data-id`; the update surfaces' `data-upd` and the
 * build an Update now offers, `data-commit`), or the id of the field inside it — so
 * the label around a text box is the box's. A row whose folder or
 * conversation is another one now is a new element, so a press held on it
 * as the list changed fires nothing rather than opening what was drawn under
 * the pointer. A keyed element is found further down among its siblings,
 * and whatever it passed is removed rather than the element moved up, since
 * a move drops its focus (so a control that changed order is drawn anew);
 * one with no key matches only the element at its own place with the same
 * tag and class. That is what keeps Take a desk's three
 * `label.field`s apart: the Host label arrives above the Agent label when
 * the host list does, and matched by place it would have been patched into
 * the Agent label, box and focus with it.
 *
 * The value of a field is written only where it differs from what the form
 * holds: each of these dialogs records its fields as they are typed, so a
 * typed box is left alone and a value the form changed (a bound folder's
 * agent) is drawn.
 */
const keyOf = (n) => {
  if (n.nodeType !== Node.ELEMENT_NODE) return null;
  if (n.id) return `#${n.id}`;
  const does = ['data-do', 'data-go', 'data-id', 'data-upd', 'data-commit'].map((k) => n.getAttribute(k)).filter((v) => v !== null);
  if (does.length) return `${n.nodeName} ${does.join(' ')}`;
  const inner = n.querySelector('[id]')?.id;
  return inner ? `in #${inner}` : null;
};
function patchBody(into, from) {
  let at = into.firstChild;
  for (const want of [...from.childNodes]) {
    const key = keyOf(want);
    let match = null;
    if (key !== null) {
      for (let n = at; n && !match; n = n.nextSibling) if (n.nodeName === want.nodeName && keyOf(n) === key) match = n;
    } else if (at && at.nodeName === want.nodeName && keyOf(at) === null
      && (want.nodeType !== Node.ELEMENT_NODE || at.getAttribute('class') === want.getAttribute('class'))) {
      match = at;
    }
    if (!match) { into.insertBefore(want, at); continue; }
    // What stands between is gone, and goes. Moving the match up past it
    // instead takes it out of the page and back, which drops its focus:
    // Take a desk's Agent box did, when its host list replaced the block
    // above it.
    while (at !== match) { const next = at.nextSibling; at.remove(); at = next; }
    patchNode(match, want);
    at = match.nextSibling;
  }
  while (at) { const next = at.nextSibling; at.remove(); at = next; }
}
function patchNode(old, want) {
  if (old.nodeType !== Node.ELEMENT_NODE) {
    if (old.nodeValue !== want.nodeValue) old.nodeValue = want.nodeValue;
    return;
  }
  for (const { name } of [...old.attributes]) if (!want.hasAttribute(name)) old.removeAttribute(name);
  for (const { name, value } of [...want.attributes]) if (old.getAttribute(name) !== value) old.setAttribute(name, value);
  if (old.tagName === 'INPUT') {
    if (old.type === 'checkbox' || old.type === 'radio') {
      if (old.checked !== want.hasAttribute('checked')) old.checked = want.hasAttribute('checked');
    // `data-typed`: a field whose value is never in the markup (an add-on's
    // secret, aoFieldHtml), so no draw may write it: it would be emptied.
    } else if (!old.hasAttribute('data-typed') && old.value !== (want.getAttribute('value') ?? '')) old.value = want.getAttribute('value') ?? '';
    return;
  }
  if (old.tagName === 'TEXTAREA') {
    if (old.value !== want.textContent) old.value = want.textContent;
    return;
  }
  const chosen = old.tagName === 'SELECT' ? (want.querySelector('option[selected]') ?? want.querySelector('option'))?.value : undefined;
  patchBody(old, want);
  if (chosen !== undefined && old.value !== chosen) old.value = chosen;
}
/**
 * A closed dialog is finished, and whatever it was waiting on is let go.
 *
 * History, Sessions and Take a desk ask a host and keep reading for its
 * answer behind `mine()`, which is `ui.dlgCtx` and the dialog's own form.
 * Nothing cleared either on a close, and every redraw goes through
 * openDialog(), whose showModal() opens a closed dialog. So a close before
 * the host had answered was undone by the answer. Measured on PR #36 (QA,
 * finding 1, and at the base): History back 0.35–0.6 s after an Escape or
 * its Close button, Sessions about 8 s after (when its loop gives up and
 * says so), Take a desk the same. With Escape and Close now the only ways
 * out of a dialog holding a text field (#11), a dialog that bounced back
 * could not be put away while its host was still answering.
 *
 * Two parts, because a dialog's close is seen twice and late the second
 * time:
 *
 * - **On screen, at the moment of drawing** (`drawsNow`). `el.dlg.open` is
 *   false the instant a dialog closes, however it closed. Each of those
 *   three draws only while it is the current dialog and open, or when its
 *   opener draws it the first time. That covers every late path into the
 *   drawing, including a loop that draws after an `await` without asking
 *   `mine()` again.
 * - **The context, on the `close` event** (`forgetDialog`), so that a loop
 *   still running cannot match the next dialog: one opened without a
 *   context of its own (retire, stop, a channel) left History's or Sessions'
 *   in place, and that loop would have drawn over it once it was open.
 *
 * The first cut had only the second, and the close event is not prompt: in
 * the page check, History's poll redrew it 56 ms after its Close button and
 * the event came 44 ms after that (1 run in 3). The form itself is kept:
 * nothing reads it once its context has gone, and the next opener writes a
 * new one.
 */
function forgetDialog() {
  ui.dlgCtx = null;
}
const drawsNow = (kind, opening) => ui.dlgCtx?.kind === kind && (opening || el.dlg.open);
function closeDialog() {
  if (el.dlg.open) el.dlg.close();
  el.dlgBody.innerHTML = '';
  drawnAs = null;
}

/**
 * Somewhere to put a word from an action with no dialog left behind it.
 *
 * The slot is empty and hidden the rest of the time — it used to carry a standing
 * "read-only" note, and with the sign-in gone there is no standing state to
 * report.
 */
let notifyTimer = null;
function notify(message, { error = true } = {}) {
  clearTimeout(notifyTimer);
  el.adminState.textContent = message;
  el.adminState.classList.toggle('err', error);
  el.adminState.classList.remove('hidden');
  notifyTimer = setTimeout(() => {
    el.adminState.classList.remove('err');
    el.adminState.textContent = '';
    el.adminState.classList.add('hidden');
  }, 6000);
}

/**
 * Run one operator action: lock the dialog while it's in flight, surface the
 * server's own error message rather than a generic one, and refresh the board on
 * success so the result shows immediately instead of up to a poll interval later.
 * Returns whether it succeeded, so a caller keeping the dialog open knows whether
 * it's safe to re-render over the error message.
 */
/**
 * Re-draw whichever dialog is open — or close it, if what it was showing is gone.
 *
 * Every one of these dialogs is opened from a count on the board, so when that
 * count reaches zero the pill that opened it has gone too and there is nothing
 * left in here to act on. Closing is not just tidier than an empty list: it
 * removes the state where a re-render is skipped and the dialog is left showing
 * rows that have already moved somewhere else, which is exactly what reassigning
 * the last message used to do.
 *
 * The channel-scoped list has no count behind it, so it stays open and says it
 * is empty.
 */
function refreshDialog() {
  if (!el.dlg.open || !ui.dlgCtx) return;
  const { channel, agent, kind } = ui.dlgCtx;
  // Not every dialog is a list. A rename has no count behind it and nothing to
  // redraw, so leave it exactly as the operator is using it. The prompt manager
  // is the same: it reads its own endpoint and redraws after each change, and a
  // poll-driven redraw would throw away whatever is half-typed in it.
  // The take-a-desk and leave-desk dialogs hold typing and a choice; a poll
  // must not redraw either.
  if (kind === 'rename' || kind === 'prompts' || kind === 'desk' || kind === 'leave' || kind === 'sessions' || kind === 'history') return;
  if (agent) {
    const a = findAgent(channel, agent);
    const left = !a ? 0
      : kind === 'unread' ? a.unread
      : kind === 'claimed' ? (a.claimed_tasks?.length ?? 0)
      : kind === 'assigned' ? a.assigned_open
      : 1;
    if (!left) { closeDialog(); return; }
  }
  if (kind === 'unread') backlogDialog(channel, agent);
  else taskDialog(channel, agent, kind);
}

async function act(fn, { keepOpen = false } = {}) {
  const scoped = el.dlg.open;
  // Only the controls this call actually disabled are re-enabled afterwards.
  // A blanket re-enable switches on anything that was disabled deliberately —
  // the Nudge button on a desk with no window to type into, for one — and it
  // survives whenever the re-draw that would have rebuilt it is skipped.
  const held = scoped
    ? [...el.dlgBody.querySelectorAll('button, select, input')].filter((b) => !b.disabled)
    : [];
  const toggle = (disabled) => held.forEach((b) => { b.disabled = disabled; });
  if (scoped) toggle(true);
  try {
    await fn();
  } catch (e) {
    const err = scoped ? el.dlgBody.querySelector('.dlg-err') : null;
    if (err) { err.textContent = String(e.message ?? e); err.hidden = false; }
    else notify(String(e.message ?? e));
    if (scoped) toggle(false);
    return false;
  }
  if (!keepOpen) closeDialog();
  await tick();
  if (keepOpen && scoped) toggle(false);
  return true;
}

/**
 * Deal with an agent's backlog on its behalf.
 *
 * Reached from the unread count. Marking read is an operator bookkeeping action,
 * not a message: it moves the agent's cursor so the board stops counting mail the
 * agent is never going to answer. Nothing here talks to the agent — the board has
 * no way to make another window take a turn, and no longer pretends to.
 */
// What the operator is told when the button cannot be pressed. The full
// sentence is on the button's tooltip; this is the version that fits a line.
const NUDGE_BLOCKED = {
  held_by_editor: 'this conversation is open in another app (your editor, or claude in a terminal). Quit it there first.',
  host_offline: 'that desk’s host is offline, so nothing can be typed into its window.',
  not_hosted: 'no host is running this repo, so this desk has no window to type into.',
};

/**
 * "Nudge agent" — types the word into the desk's own window, which is the thing
 * the operator would otherwise go and do by hand. A desk with no window gets
 * one opened first, resuming its conversation, and the title says so before
 * the click — see nudgeable() on the server.
 *
 * Disabled in fact and not only in appearance: `disabled` on the button, so a
 * click cannot fire at all. The reason comes from the server, computed by the
 * same function the chat endpoint refuses with, so the greyed-out state and the
 * refusal can never tell different stories.
 */
function nudgeHead(channel, agent, a) {
  if (!agent) return { button: '', note: '' };
  const n = a?.nudge ?? { ok: false, code: 'not_hosted', reason: 'Nothing is known about this desk yet.' };
  const at = `data-channel="${esc(channel)}" data-agent="${esc(agent)}"`;
  const title = !n.ok ? n.reason
    : n.opens ? `Opens ${agent}'s window on ${n.host} — resuming its conversation — and types “nudge”`
    : `Types “nudge” into ${agent}'s window on ${n.host}`;
  return {
    button: `<button type="button" class="btn nudge" data-do="nudge" ${at}${n.ok ? '' : ' disabled'} title="${esc(title)}">Nudge agent</button>`,
    note: n.ok ? '' : `<p class="dlg-note nudge-why">Can’t nudge — ${esc(NUDGE_BLOCKED[n.code] ?? n.reason)}</p>`,
  };
}

/* ---------- the backlog dialog: whether the board's copy is behind ---------- */

/**
 * Whether this page's /api/state copy of an agent is older than what the
 * caller drew (issue #23 Decided 5).
 *
 * The floor draws a desk's unread pill from /api/floor, polled every 2 s;
 * this dialog reads the board's own /api/state, polled every 2.5 s apart
 * from it. A pill that arrived between the two was clicked and nothing
 * opened: the board's copy still said nothing unread, and the dialog
 * returned on that. Measured, the same at 39d5e4b. Behind means no agent,
 * nothing unread, or a newest message older than the one the caller saw
 * (`seen`, its `unread_max_id`). In that last case the dialog would open on
 * a list without the newest message and mark read short of it. A caller
 * that drew nothing of its own passes no `seen`, and is never behind on
 * that count alone.
 */
function backlogBehind(a, seen = null) {
  if (!a || !a.unread) return true;
  return seen != null && (a.unread_max_id ?? 0) < seen;
}

/* ---------- the backlog dialog ---------- */

async function backlogDialog(channel, agent, seen = null) {
  // Read again before opening on a copy older than the pill that was
  // pressed: the list is only in /api/state, so the floor's own count
  // cannot draw it (Decided 5).
  if (backlogBehind(findAgent(channel, agent), seen)) await freshState();
  const a = findAgent(channel, agent);
  if (!a || !a.unread) return;
  const upTo = a.unread_max_id ?? 0;
  const at = `data-channel="${esc(channel)}" data-agent="${esc(agent)}"`;
  const n = (count) => (count === 1 ? '' : 's');
  ui.dlgCtx = { channel, agent, kind: 'unread' };
  const c = findChannel(channel);
  const names = (c?.agents ?? []).map((x) => x.agent);
  const who = nameAndId(channel, agent);
  const list = a.unread_list ?? [];
  // A guest reaches no /api/admin route, so it gets no reassign, no close and
  // no advance here: its own agent's mail is marked read through Needs you's
  // route, and another operator's is not offered at all (floorReadDoor,
  // 0.17.8's first item). The owner's dialog is as it was.
  const guest = window.floorViewer?.()?.role === 'guest';
  const door = guest ? (window.floorReadDoor?.(channel, agent) ?? null) : { door: 'admin' };

  const rows = list.length ? list.map((m) => guest ? `
    <div class="task-row">
      <div>
        <span class="ref">#${m.id}</span> <span class="title">${esc(excerpt(m.body))}</span>
        <span class="badge ${m.to ? 'opened' : 'claimed'}">${m.to ? 'direct' : 'broadcast'}</span>
        <div class="muted mono tiny">sent by ${esc(nameOf(channel, m.from))} · ${age(m.created_at)}</div>
      </div>
    </div>` : `
    <div class="task-row">
      <div>
        <span class="ref">#${m.id}</span> <span class="title">${esc(excerpt(m.body))}</span>
        <span class="badge ${m.to ? 'opened' : 'claimed'}">${m.to ? 'direct' : 'broadcast'}</span>
        <div class="muted mono tiny">sent by ${esc(nameOf(channel, m.from))} · ${age(m.created_at)}</div>
      </div>
      <div class="task-acts">
        <select class="input" data-reassign-msg="${m.id}" title="point this message at someone else">
          <option value="">— everyone —</option>
          ${names.map((x) => `<option value="${esc(x)}"${m.to === x ? ' selected' : ''}>${esc(nameAndId(channel, x))}</option>`).join('')}
        </select>
        <button type="button" class="btn" data-do="read-to" data-channel="${esc(channel)}" data-agent="${esc(agent)}" data-up-to="${m.id}"
          title="marks this one read, and anything older — read is a single cursor, not a per-message flag">close</button>
      </div>
    </div>`).join('') : '<div class="empty">nothing unread here</div>';

  const nudge = nudgeHead(channel, agent, a);
  openDialog(`
    <div class="dlg-head"><h3>Unread messages · ${esc(who)}</h3>${nudge.button}</div>
    ${nudge.note}
    <p class="dlg-sub">
      on <span class="mono">${esc(channel)}</span> · ${esc(a.presence)}${a.sessions ? ` · ${a.sessions} live session${n(a.sessions)}` : ''} · seen ${age(a.last_seen)}${a.unread > list.length ? ` · showing ${list.length} of ${a.unread}` : ''}
    </p>
    <div class="task-list">${rows}</div>
    ${guest ? `<p class="dlg-note">${door ? 'Mark all read marks these read for this agent. The log keeps the record.' : `Marking ${esc(nameOf(channel, agent))}'s messages read is its own operator's.`}</p>` : `<p class="dlg-note">
      Whether an agent has seen a message is one cursor, not a flag per message — so <b>close</b> marks that
      message read <b>and anything older than it</b>. Closing the top row is the same as marking all read.
      Either way ${esc(nameOf(channel, agent))} never sees them, and the log keeps the record. Changing the dropdown re-addresses
      the message immediately.
    </p>`}
    <div class="dlg-foot">
      <button type="button" class="btn" data-do="cancel">Cancel</button>
      ${!door ? ''
        : door.door === 'needs' ? `<button type="button" class="btn primary" data-do="read-needs" data-key="${esc(door.key)}" ${at}>Mark all read</button>`
        : `<button type="button" class="btn primary" data-do="advance" data-up-to="${upTo}" ${at}>Mark all read (operator)</button>`}
    </div>
  `);
}

/**
 * Rename an agent.
 *
 * The name is an operator decision stored on the server, so everyone looking at
 * this board sees the same one — it is not a per-browser nickname. Deliberately
 * unguarded: no uniqueness check, and no protection against overwriting a name
 * somebody else chose. Both were considered and refused. A guard could only
 * refuse the operator something they asked for on purpose, and the id under the
 * name is what actually distinguishes two desks.
 *
 * Clearing the field restores the derived default rather than leaving a desk
 * blank, which is the only reason this needs a note at all.
 */
const GENDERS = [
  ['neutral', 'Neutral', 'no hair — the figure as it has always been drawn'],
  ['male', 'Male', 'a short, swept cut'],
  ['female', 'Female', 'long hair, past the shoulders'],
];

/**
 * One colour choice: the current value as a swatch, and the choices behind it.
 *
 * The grid is in the markup from the start rather than built on demand, hidden
 * until asked for. It means the chosen value lives in the DOM the whole time —
 * `aria-checked` on a radio — so saving reads the same place whether or not the
 * operator ever opened the picker, and there is no state to keep in step.
 *
 * No contrast rule between the three. An operator may put brown hair on a brown
 * shirt; that is their business, and a picker that refuses combinations is
 * harder to explain than one that does not.
 */
function swatchRow(kind, label, current) {
  const choices = ui.state?.palette?.[kind] ?? [];
  const value = choices.includes(current) ? current : (choices[0] ?? '#888888');
  return `
    <div class="swatch-row" data-kind="${esc(kind)}">
      <span class="swatch-label">${esc(label)}</span>
      <button type="button" class="swatch current" data-do="open-swatches"
              style="--c:${esc(value)}" aria-expanded="false"
              aria-label="${esc(label)} colour, ${esc(value)} — choose another"></button>
      <div class="swatches" role="radiogroup" aria-label="${esc(label)} colour" hidden>
        ${choices.map((c) => `
          <button type="button" class="swatch" role="radio" data-do="pick-swatch" data-color="${esc(c)}"
                  aria-checked="${c === value}" style="--c:${esc(c)}"
                  title="${esc(c)}" aria-label="${esc(c)}"></button>`).join('')}
      </div>
    </div>`;
}

function renameDialog(channel, agent) {
  ui.dlgCtx = { channel, agent, kind: 'rename' };
  const current = nameOf(channel, agent);
  const a = findAgent(channel, agent);
  const gender = a?.gender ?? 'neutral';
  openDialog(`
    <div class="dlg-head"><h3>${esc(current)}</h3></div>
    <p class="dlg-sub">on <span class="mono">${esc(channel)}</span> · <span class="mono">${esc(agent)}</span></p>
    <label class="field">
      <span>Display name</span>
      <input id="persona-name" class="input" type="text" maxlength="40" value="${esc(current)}"
             placeholder="${esc(agent)}" autocomplete="off" spellcheck="false">
    </label>
    <div class="field">
      <span>Avatar</span>
      <select id="persona-gender" class="input">
        ${GENDERS.map(([v, label, why]) =>
          `<option value="${esc(v)}"${gender === v ? ' selected' : ''}>${esc(label)} — ${esc(why)}</option>`).join('')}
      </select>
      ${swatchRow('shirt', 'Shirt', a?.shirt)}
      ${swatchRow('hair', 'Hair', a?.hair)}
      ${swatchRow('skin', 'Skin', a?.skin)}
    </div>
    <p class="dlg-note">
      Everyone sees all of this, and it follows <span class="mono">${esc(agent)}</span> everywhere on the board
      and the floor — the id itself never changes, so messages and tasks keep routing exactly as they do now.
      Leave the name empty to go back to <b>${esc(defaultName(agent))}</b>. Hair and skin show on the floor's
      figures; a neutral avatar has no hair to colour.
    </p>
    <div class="dlg-foot">
      <button type="button" class="btn" data-do="cancel">Cancel</button>
      <button type="button" class="btn primary" data-do="rename-save"
              data-channel="${esc(channel)}" data-agent="${esc(agent)}">Save</button>
    </div>
  `);
  const input = el.dlgBody.querySelector('#persona-name');
  input?.focus();
  input?.select();
  // Enter saves, because a one-field dialog that needs a mouse is a chore.
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); el.dlgBody.querySelector('[data-do="rename-save"]')?.click(); }
  });
}

/**
 * The name an agent gets when nobody has chosen one — the same derivation the
 * server does in `humanName`. Duplicated here only so the dialog can *name* the
 * default it is offering to restore; the server remains the one that assigns it.
 */
function defaultName(agent) {
  const words = String(agent ?? '').split(/[^a-zA-Z0-9]+/).filter(Boolean);
  return words.length ? words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') : String(agent ?? '');
}

function retireDialog(channel, agent) {
  const a = findAgent(channel, agent);
  if (!a) return;
  openDialog(`
    <h3>Remove ${esc(agent)} from the board?</h3>
    <p class="dlg-sub">on <span class="mono">${esc(channel)}</span></p>
    <ul class="dlg-list">
      <li>marks its ${a.unread} unread message${a.unread === 1 ? '' : 's'} read</li>
      <li>closes its ${a.sessions} live MCP session${a.sessions === 1 ? '' : 's'}</li>
      <li>hides the row behind a “retired” chip — nothing is deleted</li>
    </ul>
    <p class="dlg-note">If that agent is still alive it will reconnect, un-retire itself and reappear. Only a window that is really gone stays gone.</p>
    <div class="dlg-foot">
      <button type="button" class="btn" data-do="cancel">Cancel</button>
      <button type="button" class="btn primary" data-do="retire" data-channel="${esc(channel)}" data-agent="${esc(agent)}">Remove</button>
    </div>
  `);
}

/**
 * The task list behind a count pill.
 *
 * `kind` is which pill was clicked, and it decides both the heading and the
 * rows. It used to decide neither: one list matched `assignee === agent ||
 * claimed_by === agent` under a single "Unfinished tasks" heading, so an agent
 * holding one of each got both in one list under a title true of neither, and
 * the dialog's contents did not match the number on the pill that opened it.
 *
 * The filters below are deliberately the same conditions `agentTaskLoad` counts
 * on the server — assigned means open-and-assigned, claimed means claimed-by.
 * A dialog that disagreed with the pill you pressed to reach it is worse than
 * no dialog.
 */
/**
 * Confirm stopping a turn. Opened from the stop sign in the floor's chat panel,
 * which is the only caller — but it lives here because app.js owns the dialogs
 * on this page, the same reason the desk pills call in rather than growing a
 * second copy.
 *
 * It says what Escape does, because "stop" is vaguer than what happens: the
 * turn ends where it is, the work already done stays done, and the conversation
 * is still there to carry on from. Nobody should have to find that out by
 * trying it on an agent they care about.
 *
 * `persona` is passed in rather than looked up: the floor opened this from a
 * desk it is drawing right now, so it holds the better name.
 */
function stopDialog(channel, agent, persona) {
  const who = persona || nameOf(channel, agent);
  openDialog(`
    <h3>Stop ${esc(who)}?</h3>
    <p class="dlg-sub">on <span class="mono">${esc(channel)}</span></p>
    <ul class="dlg-list">
      <li>presses <span class="mono">Escape</span> in its window — the same key you would</li>
      <li>ends the turn where it is; anything already written or run stays</li>
      <li>leaves the conversation open, so you can say what to do instead</li>
    </ul>
    <p class="dlg-note">Claude Code records this in the transcript as <span class="mono">[Request interrupted by user]</span>, so the agent can see it was stopped rather than that it finished.</p>
    <div class="dlg-foot">
      <button type="button" class="btn" data-do="cancel">Cancel</button>
      <button type="button" class="btn danger" data-do="stop-desk" data-channel="${esc(channel)}" data-agent="${esc(agent)}">Stop ${esc(who)}</button>
    </div>
  `);
}

/**
 * The saved-prompt library: list, add, edit, delete.
 *
 * Board-wide, so it takes no channel and no agent — an operator's ten prompts
 * are the operator's, not a channel's. Opened from the floor's compose row,
 * which is the only place a prompt can be used; app.js owns it for the same
 * reason it owns every other dialog on this page.
 *
 * One dialog that redraws itself rather than a stack of them. `ui.promptEdit`
 * is which row is open for editing — an id, the string 'new', or null for the
 * plain list — and it lives outside the DOM because every save redraws the lot.
 *
 * Split in two, and the split is load-bearing. A top-level `function foo` in a
 * classic script IS `window.foo`, so a later `window.foo = () => …` does not
 * publish an entry point beside it — it replaces the declaration, and every
 * internal call to `foo` follows. Written that way, the loader called the entry
 * point, which called the loader, forever: no error, no dialog, and a fetch
 * every round. The drawing keeps its own name and the exported one only opens.
 */
function renderPromptManager() {
  ui.dlgCtx = { kind: 'prompts' };
  const editing = ui.promptEdit ?? null;
  const rows = ui.promptRows ?? [];
  const current = editing !== null && editing !== 'new' ? rows.find((p) => p.id === editing) : null;

  // Plain buttons in the rows; the red one is on the confirmation, which is the
  // click that actually destroys something. A column of red Deletes makes a list
  // you keep prompts in look like a list you empty.
  const list = rows.length
    ? `<ul class="dlg-list prompt-list">${rows.map((p) => `
        <li class="prompt-row${p.id === editing ? ' editing' : ''}">
          <span class="prompt-title">${esc(p.title)}</span>
          <span class="prompt-preview mono">${esc(clip(p.content, 60))}</span>
          <span class="prompt-acts">
            <button type="button" class="btn" data-do="prompt-edit" data-id="${p.id}">Edit</button>
            <button type="button" class="btn" data-do="prompt-ask-delete" data-id="${p.id}">Delete</button>
          </span>
        </li>`).join('')}</ul>`
    : '<p class="dlg-sub">Nothing saved yet. Add the first one below.</p>';

  const form = editing === null ? '' : `
    <div class="prompt-form">
      <label class="field">
        <span>Title</span>
        <input id="prompt-title" class="input" type="text" autocomplete="off" spellcheck="false"
               value="${esc(current?.title ?? '')}" placeholder="What you would call it">
      </label>
      <label class="field">
        <span>Content</span>
        <textarea id="prompt-content" class="input" rows="6"
                  placeholder="The message this puts in the box">${esc(current?.content ?? '')}</textarea>
      </label>
    </div>`;

  openDialog(`
    <div class="dlg-head"><h3>Saved prompts</h3></div>
    <p class="dlg-sub">Shared by every desk on this board. Picking one puts its content in the compose box, where you can edit it before sending.</p>
    ${list}
    ${form}
    <div class="dlg-foot">
      ${editing === null
        ? `<button type="button" class="btn" data-do="cancel">Close</button>
           <button type="button" class="btn primary" data-do="prompt-new">New prompt</button>`
        : `<button type="button" class="btn" data-do="prompt-cancel-edit">Cancel</button>
           <button type="button" class="btn primary" data-do="prompt-save"${editing === 'new' ? '' : ` data-id="${editing}"`}>Save</button>`}
    </div>
  `);
  const title = el.dlgBody.querySelector('#prompt-title');
  title?.focus();
  title?.select();
}

/** Read the library, then draw the manager. Every change comes back through here. */
async function loadPrompts({ edit } = {}) {
  const res = await fetch('./api/prompts', { headers: { accept: 'application/json' } });
  ui.promptRows = res.ok ? ((await res.json()).prompts ?? []) : [];
  if (edit !== undefined) ui.promptEdit = edit;
  renderPromptManager();
  // The floor's picker holds its own copy so it can draw without waiting; tell
  // it the library moved rather than letting it show yesterday's list.
  window.floorPromptsChanged?.();
}

/** What the floor's "Manage…" calls. Declared, not assigned — see above. */
function promptManager() {
  ui.promptEdit = null;
  loadPrompts();
}

/**
 * Confirm a deletion. Its own dialog rather than a state inside the manager:
 * the manager is a list you scan, and a confirmation you can scroll away from
 * is one you answer without reading. Cancel goes back to the list.
 */
function promptDeleteDialog(id) {
  const p = (ui.promptRows ?? []).find((x) => x.id === id);
  if (!p) return;
  openDialog(`
    <h3>Delete “${esc(p.title)}”?</h3>
    <p class="dlg-sub">${esc(clip(p.content, 200))}</p>
    <p class="dlg-note">There is no undo, and nothing else keeps a copy — a backup taken before now would still have it.</p>
    <div class="dlg-foot">
      <button type="button" class="btn" data-do="prompt-cancel-delete">Cancel</button>
      <button type="button" class="btn danger" data-do="prompt-delete" data-id="${p.id}">Delete</button>
    </div>
  `);
}

function taskDialog(channel, agent, kind = null) {
  const c = findChannel(channel);
  if (!c) return;
  // Remembered so an action that keeps the dialog open can rebuild it against
  // the refreshed state instead of leaving a stale row on screen.
  ui.dlgCtx = { channel, agent: agent ?? null, kind };
  const all = c.task_list ?? [];
  const mine = kind === 'claimed'
    ? (t) => t.claimed_by === agent
    : kind === 'assigned'
      ? (t) => t.assignee === agent && t.status === 'open'
      : (t) => t.assignee === agent || t.claimed_by === agent;
  const list = agent ? all.filter(mine) : all;
  const names = (c.agents ?? []).map((a) => a.agent);
  const rows = list.length ? list.map((t) => `
    <div class="task-row">
      <div>
        <span class="ref">#${t.id}</span> <span class="title">${esc(t.title)}</span>
        <span class="badge ${t.status === 'claimed' ? 'claimed' : 'opened'}">${esc(t.status)}</span>
        <!-- Who asked for it. "assigned to X" restated the dropdown sitting
             beside it, and "claimed by X" under a heading about claims read as
             a riddle. Neither told you the one thing the row could not
             otherwise show. -->
        <div class="muted mono tiny">${t.created_by ? `requested by ${esc(nameOf(channel, t.created_by))}` : 'no requester recorded'} · ${age(t.updated_at)}</div>
      </div>
      <div class="task-acts">
        <select class="input" data-reassign="${t.id}" title="reassign">
          <!-- "no assignee" rather than "unassigned": a claimed task has no
               assignee but is very much someone's, and the row says who. -->
          <option value="">— no assignee —</option>
          ${names.map((n) => `<option value="${esc(n)}"${t.assignee === n ? ' selected' : ''}>${esc(nameAndId(channel, n))}</option>`).join('')}
        </select>
        <button type="button" class="btn" data-do="close-task" data-channel="${esc(channel)}" data-id="${t.id}">close</button>
      </div>
    </div>`).join('') : `<div class="empty">${kind === 'claimed' ? 'nothing claimed here' : kind === 'assigned' ? 'nothing assigned here' : 'nothing unfinished here'}</div>`;

  const nudge = nudgeHead(channel, agent, agent ? findAgent(channel, agent) : null);
  openDialog(`
    <div class="dlg-head"><h3>${kind === 'claimed' ? 'Pending claims' : kind === 'assigned' ? 'Pending tasks' : 'Unfinished tasks'}${agent ? ` · ${esc(nameAndId(channel, agent))}` : ''}</h3>${nudge.button}</div>
    ${nudge.note}
    <p class="dlg-sub">on <span class="mono">${esc(channel)}</span>${c.task_list_total > all.length ? ` · showing ${all.length} of ${c.task_list_total}` : ''}</p>
    <div class="task-list">${rows}</div>
    <p class="dlg-note">Closing marks the task done with a note attributed to <span class="mono">operator</span> — it is not deleted, and the log keeps the record. Changing the dropdown reassigns immediately.</p>
    <div class="dlg-foot"><button type="button" class="btn" data-do="cancel">Done</button></div>
  `);
}

function channelDialog(channel) {
  const c = findChannel(channel);
  if (!c) return;
  const agents = (c.agents?.length ?? 0) + (c.retired_agents?.length ?? 0);
  openDialog(`
    <h3>${esc(channel)}</h3>
    <p class="dlg-sub">${agents} agent${agents === 1 ? '' : 's'} · ${c.messages} message${c.messages === 1 ? '' : 's'} · ${c.contracts} contract${c.contracts === 1 ? '' : 's'} · ${c.tasks.open + c.tasks.claimed} unfinished task${c.tasks.open + c.tasks.claimed === 1 ? '' : 's'}</p>
    <div class="dlg-choice">
      <button type="button" class="btn primary" data-do="${c.archived ? 'unarchive' : 'archive'}" data-channel="${esc(channel)}">${c.archived ? 'Restore' : 'Archive'}</button>
      <p>${c.archived
        ? 'Puts the channel back on the board and the floor. Nothing was lost while it was put away — agents could keep working on it the whole time.'
        : 'Puts the channel away, for everyone: off the board and the floor, out of the picker, the filter and the Floor dropdown. Nothing is deleted and agents on it keep working; it stays as a pill at the bottom of both views, and clicking the pill restores it — as does anything new starting on it, such as a desk taken there or a session connecting under its name.'}</p>
    </div>
    <div class="dlg-danger">
      <h4>Delete permanently</h4>
      <p>Destroys ${c.messages} message${c.messages === 1 ? '' : 's'}, every task, and all ${c.contracts} contract${c.contracts === 1 ? '' : 's'} with their version history. There is no undo and no backup other than the Docker volume.</p>
      <div class="dlg-confirm">
        <input class="input mono" id="confirm-name" type="text" autocomplete="off" spellcheck="false" placeholder="type the channel name">
        <button type="button" class="btn danger" data-do="delete" data-channel="${esc(channel)}">Delete</button>
      </div>
    </div>
    <div class="dlg-foot"><button type="button" class="btn" data-do="cancel">Cancel</button></div>
  `);
}

/* ---------- settings: export and restore ---------- */

/**
 * Settings keeps its own state rather than deriving from /api/state, because none
 * of it is coordination data: it is what you have chosen and not yet committed.
 */
const set = {
  drawn: false,       // the settings page has drawn its sections
  backup: null,       // a chosen file, parsed and vetted, awaiting confirmation
  backupName: null,
  restored: null,     // the report from a completed restore
  floors: null,       // the floors the chosen file holds, as the board read them
  floorRestored: null, // the report from a completed one-floor restore
  bldEdit: null,      // the building being named: its id, 'new' for the ⊕ row, or null
};

const setErr = (msg) => {
  const box = el.setBody.querySelector('.set-err');
  if (!box) return;
  box.textContent = String(msg ?? '');
  box.hidden = !msg;
};
const setNote = (msg) => {
  const box = el.setBody.querySelector('.set-note-live');
  if (!box) return;
  box.textContent = String(msg ?? '');
  box.hidden = !msg;
};

/**
 * The sections, as the dialog and the settings page draw them. In the app
 * the copy is labels and controls only, plus what is a warning or a fact
 * needed to act (type RESTORE, what the chosen file holds, errors, the
 * restore's result): costmo, 2026-11-19, through desktop-dev. The browser
 * keeps its paragraphs.
 */
function toolsPanel(compact = IN_APP) {
  const t = ui.state?.totals;
  const prose = (html) => (compact ? '' : html);
  const b = set.backup;
  const counted = b ? Object.entries(b.counts ?? {}).filter(([, n]) => n > 0) : [];

  const chosen = b
    ? `<div class="set-file">
         <div class="set-file-head">${esc(set.backupName ?? 'backup')}</div>
         <div class="muted mono tiny">
           taken ${esc(b.created_at ? new Date(b.created_at).toLocaleString() : 'at an unrecorded time')} ·
           from v${esc(b.server?.version ?? '?')} ·
           ${counted.length ? counted.map(([k, n]) => `${n} ${k}`).join(' · ') : 'no rows at all'}
         </div>
         ${b.auth?.shared_secret_fingerprint
           ? `<div class="muted mono tiny">its agents used shared secret ${esc(b.auth.shared_secret_fingerprint)} — the key itself is not in the file</div>`
           : ''}
       </div>
       <div class="dlg-confirm">
         <input class="input mono" id="restore-confirm" type="text" autocomplete="off" spellcheck="false" placeholder="type RESTORE">
         <button type="button" class="btn danger" data-set="restore">Restore</button>
       </div>
       ${floorRestoreHtml(set.floors, compact)}`
    : '';

  const floorDone = set.floorRestored
    ? `<div class="set-done">
         <b>Restored ${set.floorRestored.rows} rows of ${esc(set.floorRestored.channel)}.</b> Every other floor is as it was.
         ${Object.entries(set.floorRestored.renumbered ?? {}).map(([t, r]) => `<div>${r.count} ${esc(t.replace(/_/g, ' '))} numbered differently here (from #${r.from} on the file's instance, #${r.to} here), because this board had used those numbers.</div>`).join('')}
         <div>${set.floorRestored.snapshot?.saved
           ? `The board as it was is saved at <span class="mono">${esc(set.floorRestored.snapshot.path)}</span>.`
           : 'The pre-restore snapshot could not be written.'}</div>
       </div>`
    : '';
  const done = set.restored
    ? `<div class="set-done">
         <b>Restored ${set.restored.rows} rows.</b>
         ${(set.restored.notes ?? []).map((n) => `<div>${esc(n)}</div>`).join('')}
         <div>${set.restored.snapshot?.saved
           ? `The board as it was is saved at <span class="mono">${esc(set.restored.snapshot.path)}</span>.`
           : 'The pre-restore snapshot could not be written.'}</div>
       </div>`
    : '';

  // A guest of this board (board.relay v4) has this browser's own settings
  // and none of the board's: its buildings, backups and updates are the
  // owner's, and the board refuses them to a guest.
  if (SETTINGS_SECTION === 'buildings') return ui.state?.viewer?.role === 'guest' ? '' : buildingsSection(compact);
  // The desktop app's Add-ons tab: the section alone (empty for a guest, addonsSection).
  if (SETTINGS_SECTION === 'addons') return addonsSection();
  if (ui.state?.viewer?.role === 'guest') return `${autoRefreshSection(compact)}${floorsSection()}`;
  return `
    ${autoRefreshSection(compact)}
    ${floorsSection()}
    ${autopilotSection(ui.state?.autopilot, compact)}
    ${SETTINGS_SECTION === 'general' ? '' : buildingsSection(compact)}
    ${addonsSection()}
    ${updatesSection(ui.state?.update, compact)}
    <div class="set-tool">
      <div>
        <h4 class="set-h">Export a backup</h4>
        ${prose(`<p>Downloads this whole board as one JSON file: every message, task, contract with its history, agent,
          channel flag, and operator-action record.
          ${t ? `Right now that is ${t.channels + t.archived_channels} channel(s) and ${t.agents + t.retired_agents} agent(s).` : ''}</p>
        <p><b>One thing is deliberately not in it:</b> the shared MCP secret — only a fingerprint of it, so you can
          check the new host has the same one. Everything else in the file is board data, and there are no
          dashboard accounts to carry.</p>`)}
      </div>
      <button type="button" class="btn primary" data-set="export">Export</button>
    </div>

    <div class="set-tool">
      <div>
        <h4 class="set-h risky">Recover from a backup</h4>
        ${compact ? '<p class="set-warn">Replaces everything on this board. Not a merge.</p>' : `<p>Replaces everything on this board with the contents of a backup file. Not a merge: ids are per-board, so
          blending two histories would give you one task <span class="mono">#14</span> that means two different things.</p>
        <p>Before overwriting, the current board is written to the data directory next to the database, so a restore
          you regret is recoverable. Live agent sessions are closed and reconnect by themselves.</p>`}
        <label class="set-picker">
          <input type="file" id="restore-file" accept=".json,application/json">
        </label>
        ${chosen}
        ${done}
        ${floorDone}
      </div>
    </div>
    <div class="set-err" hidden></div>
    <p class="set-note-live" hidden></p>
    ${prose(`<p class="dlg-note">Moving to a new host: export here, start the new instance with the same
      <span class="mono">ORCH_AUTH_TOKEN</span> in its <span class="mono">.env</span> (that part does not travel in the
      file), then restore there. Agents keep the same <span class="mono">.mcp.json</span> apart from the URL.</p>`)}`;
}

/* ---------- header version: what the page decides ---------- */

/*
 * The number in the header. In a browser it is this instance's, the build
 * that answered. Inside the desktop app it is the app's own, the number the
 * app's Settings shows (costmo's ruling, 2026-11-20, through the app's
 * agent): the app was 0.14.1 on an Orchestratinator 0.14.0, the header said
 * one and Settings the other, and to a person that is one screen
 * contradicting another, so one of them is broken. The app's number is in
 * the user-agent token it already sends, OrchestratinatorDesktop/<version>
 * (contract orchestratinator.consumed, dashboard.floor), so nothing new is
 * passed. This instance's own number is kept on the header's tooltip there,
 * since it is still what a host's protocol and an update are about.
 */
function headerVersion(userAgent, instanceVersion) {
  const app = /\bOrchestratinatorDesktop\/(\d+\.\d+\.\d+[\w.+-]*)/.exec(String(userAgent ?? ''))?.[1] ?? null;
  return app
    ? { text: `v${app}`, title: `Orchestratinator desktop app ${app} · its Orchestratinator is ${instanceVersion}` }
    : { text: `v${instanceVersion}`, title: '' };
}

/* ---------- header version: end ---------- */

/* ---------- auto-refresh: what the page decides ---------- */

/*
 * Auto-refresh is a setting (costmo, 2026-11-19): it was a switch in the
 * header and is a row in Settings now, in the browser's dialog and in the
 * desktop app's pane (the settings page). Kept in localStorage, so a
 * browser's tabs share it and every window of the app does too: the app's
 * pane is a page on the board's origin in the floor windows' own session,
 * so a change there reaches each window as a `storage` event. ↻ stays in
 * the header: it is an action, not a setting. Only "off" is stored as
 * off, so a fresh browser polls, as the switch's `checked` did.
 */
const AUTO_REFRESH_KEY = 'orch.autoRefresh';
/** Whether a stored value means on. */
function autoRefreshOn(stored) { return stored !== 'off'; }
/** What is stored for a choice. */
function autoRefreshValue(on) { return on ? 'on' : 'off'; }

/* ---------- auto-refresh: end ---------- */

function readAutoRefresh() {
  try { return autoRefreshOn(localStorage.getItem(AUTO_REFRESH_KEY)); } catch { return true; }
}

function autoRefreshSection(compact = IN_APP) {
  const on = readAutoRefresh();
  return `
    <div class="set-tool set-auto" id="set-auto">
      <div>
        <h4 class="set-h">Auto-refresh</h4>
        ${compact ? '' : `<p>Redraws the board view every few seconds. Off, the board view changes only when you
          press <span class="mono">↻</span>; the floor's desks and chats stay live either way. Kept in this browser,
          for all of its tabs.</p>`}
      </div>
      <label class="set-check"><input type="checkbox" id="autorefresh" data-set-auto ${on ? 'checked' : ''}>
        <span>${compact ? 'Every window' : 'On'}</span></label>
    </div>`;
}

/* ---------- autopilot away: what the page decides ---------- */
/*
 * Pause Autopilot when nobody's here (0.17.5; costmo: a board-wide
 * setting, Never by default; site-designer's row, msg 6718). The board
 * takes any whole hour from 0 (Never) to 48; the menu offers these. The
 * help line is composed from the board's own guard numbers, so it changes
 * with them. Owner-only: a guest's Settings has none of the board's.
 */
const AWAY_CHOICES = [0, 1, 2, 4, 8, 12, 24, 48];
function awayLabel(h) { return h ? `After ${h} hour${h === 1 ? '' : 's'}` : 'Never'; }
function awayHelp(stale, runaway) {
  return `Autopilot nudges an agent only when work is waiting. It still pauses an agent nudged ${stale} times about the same work, or ${runaway} times without you.`;
}
function awayOptions(current) {
  const hours = AWAY_CHOICES.includes(current) ? AWAY_CHOICES : [...AWAY_CHOICES, current].sort((a, b) => a - b);
  return hours.map((h) => ({ value: h, label: awayLabel(h), selected: h === current }));
}
/* ---------- /autopilot away: what the page decides ---------- */
// compact: the desktop app's pane, labels and controls only (costmo,
// 2026-11-19, "dashboard.settings"), so the help line is left out there;
// an error stays, being a fact needed to act (QA, 0.17.5 round).
function autopilotSection(a, compact = IN_APP) {
  if (!a) return '';
  return `
    <div class="set-tool set-away" id="set-away">
      <div>
        <h4 class="set-h">Pause Autopilot when nobody's here</h4>
        ${compact ? '' : `<p class="muted">${esc(awayHelp(a.stale, a.runaway))}</p>`}
        <p class="set-err" id="away-err" hidden></p>
      </div>
      <select class="input" id="away-hours" data-set-away aria-label="Pause Autopilot when nobody's here">
        ${awayOptions(a.away_hours ?? 0).map((o) => `<option value="${o.value}"${o.selected ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}
      </select>
    </div>`;
}

async function setAwayHours(sel) {
  const want = Number(sel.value);
  const err = el.setBody.querySelector('#away-err');
  if (err) err.hidden = true;
  sel.disabled = true;
  try {
    const r = await fetch('/api/admin/autopilot', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ away_hours: want }) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
    if (ui.state?.autopilot) ui.state.autopilot.away_hours = body.away_hours;
  } catch (e) {
    sel.value = String(ui.state?.autopilot?.away_hours ?? 0);
    if (err) { err.textContent = `Not saved: ${e.message}`; err.hidden = false; }
  } finally { sel.disabled = false; }
}

/*
 * "Open new floors" (costmo, 2026-11-19): what the ⧉ beside a floor's name
 * opens, this browser's choice. The rule and the key are floor.js's
 * (window.floorOpen); this is only the row. Left out where floor.js did not
 * load, and in the desktop app, whose Preferences own the choice.
 */
function floorsSection() {
  const fo = window.floorOpen;
  if (!fo || fo.inApp()) return '';
  const mode = fo.get();
  return `
    <div class="set-tool set-floors" id="set-floors">
      <div>
        <h4 class="set-h">Open new floors</h4>
        <p>What the <span class="mono">⧉</span> beside a floor's name in the floor picker opens. A ⌘-click or a
          middle-click on the name still opens a tab. Kept in this browser.</p>
        <p class="muted">A web page cannot open a full browser window, so a new window is one of its own with no
          tab strip, the size of this one.</p>
      </div>
      <select class="input" id="floor-open" data-set-floor-open aria-label="Open new floors">
        <option value="tab"${mode === 'window' ? '' : ' selected'}>In tabs</option>
        <option value="window"${mode === 'window' ? ' selected' : ''}>In windows</option>
      </select>
    </div>`;
}

/**
 * Buildings: make one, rename one, delete an empty one, choose the default,
 * and say which building each floor is in. In Settings, because with one
 * building there is no picker in the header to hang a control on, and the
 * desktop app's Settings pane is this page (SETTINGS_PAGE), so it is there
 * too.
 *
 * Drawn as costmo asked on 2026-11-27: a row is a checkmark (the default,
 * pressed to move it), the name as text, and two icons, ✎ and a trash can.
 * A name is a field only while ✎ is in force: Return or ✓ saves it, Escape
 * or ✕ puts it back. Nothing to add a building shows until the circled +
 * is pressed, which opens a row already being named. The section folds,
 * since a board may hold many, and the fold is kept in this browser
 * (`orch.buildingsFolded`) as auto-refresh is: it is about one person's
 * screen, not the board.
 */
const BLD_FOLD_KEY = 'orch.buildingsFolded';
function buildingsFolded() { try { return localStorage.getItem(BLD_FOLD_KEY) === '1'; } catch { return false; } }
const ICON = {
  check: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  edit: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 2.5l3 3L6 13H3v-3z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
  trash: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.8 6.5v5M9.2 6.5v5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  close: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  add: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.25" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10 6v8M6 10h8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  fold: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};
function buildingsSection(compact = IN_APP) {
  const list = ui.state?.buildings ?? buildingsSeen;
  if (!list.length) return '';
  const folded = buildingsFolded();
  const editing = set.bldEdit ?? null;
  const floors = (ui.state?.channels ?? []).map((c) => ({ channel: c.channel, building: c.building, archived: c.archived }))
    .sort((a, b) => a.channel.localeCompare(b.channel));
  const count = (id) => floors.filter((f) => f.building === id).length;
  const editBtns = (id) => `<button type="button" class="ibtn ok" data-set="building-save" data-id="${esc(id)}" title="Save (Return)" aria-label="Save">${ICON.check}</button>
        <button type="button" class="ibtn" data-set="building-cancel" data-id="${esc(id)}" title="Cancel (Escape)" aria-label="Cancel">${ICON.close}</button>`;
  const rows = list.map((b) => {
    const n = count(b.id);
    const why = b.default ? `${b.name} is the default building, where new floors arrive. It can be renamed, not deleted.`
      : n ? `Move its ${n} floor${n === 1 ? '' : 's'} to another building first.` : `Delete ${b.name}`;
    const mark = b.default
      ? `<button type="button" class="ibtn bld-default on" aria-pressed="true" disabled title="The default building: new floors arrive here" aria-label="${esc(b.name)} is the default building">${ICON.check}</button>`
      : `<button type="button" class="ibtn bld-default" aria-pressed="false" data-set="building-default" data-id="${esc(b.id)}" title="Make ${esc(b.name)} the default: new floors will arrive here" aria-label="Make ${esc(b.name)} the default building">${ICON.check}</button>`;
    const name = editing === b.id
      ? `<input class="input bld-name-input" type="text" maxlength="60" value="${esc(b.name)}" data-building-name="${esc(b.id)}" aria-label="Name of the ${esc(b.name)} building">`
      : `<span class="bld-name" data-building-label="${esc(b.id)}">${esc(b.name)}</span>`;
    const acts = editing === b.id ? editBtns(b.id)
      : `<button type="button" class="ibtn" data-set="building-edit" data-id="${esc(b.id)}" title="Rename ${esc(b.name)}" aria-label="Rename ${esc(b.name)}">${ICON.edit}</button>
        <button type="button" class="ibtn danger" data-set="building-delete" data-id="${esc(b.id)}" title="${esc(why)}" aria-label="${esc(why)}"${b.default || n ? ' disabled' : ''}>${ICON.trash}</button>`;
    return `<div class="set-bld${editing === b.id ? ' editing' : ''}" data-building-row="${esc(b.id)}">
        ${mark}${name}
        <span class="muted tiny bld-count">${n} floor${n === 1 ? '' : 's'}</span>
        <span class="bld-acts">${acts}</span>
      </div>`;
  }).join('');
  const adding = editing === 'new'
    ? `<div class="set-bld editing" data-building-row="new">
        <span class="ibtn bld-default placeholder" aria-hidden="true"></span>
        <input class="input bld-name-input" type="text" maxlength="60" id="building-new" placeholder="New building name" aria-label="New building name">
        <span class="bld-acts">${editBtns('new')}</span>
      </div>`
    : '';
  const options = (sel) => list.map((b) => `<option value="${esc(b.id)}"${b.id === sel ? ' selected' : ''}>${esc(b.name)}</option>`).join('');
  const floorRows = list.length < 2 ? '' : floors.map((f) => `<div class="set-bld-floor">
        <span class="mono">${esc(f.channel)}</span>${f.archived ? ' <span class="muted tiny">archived</span>' : ''}
        <select class="input" data-set-floor-building="${esc(f.channel)}" aria-label="Building for ${esc(f.channel)}">${options(f.building)}</select>
      </div>`).join('');
  return `
    <div class="set-tool set-buildings${folded ? ' folded' : ''}" id="set-buildings">
      <div>
        <div class="set-bld-head">
          <button type="button" class="ibtn fold" data-set="buildings-fold" aria-expanded="${folded ? 'false' : 'true'}" aria-controls="set-bld-body" title="${folded ? 'Show' : 'Hide'} the buildings">${ICON.fold}</button>
          <h4 class="set-h" data-set="buildings-fold">Buildings <span class="muted bld-total">${list.length}</span></h4>
          <button type="button" class="ibtn add" data-set="building-add" title="Add a building" aria-label="Add a building">${ICON.add}</button>
        </div>
        <div class="set-bld-body" id="set-bld-body"${folded ? ' hidden' : ''}>
          ${compact ? '' : '<p>A building is a set of floors. Each floor is in one, and the header shows one building at a time once there are two. Floors keep their names; nothing an agent does changes. The checked building is the default, where new floors arrive.</p>'}
          <div class="set-bld-list">${rows}${adding}</div>
          ${floorRows ? `<h4 class="set-h set-bld-sub">Which building each floor is in</h4>${floorRows}` : ''}
          <div class="set-bld-err set-err" hidden></div>
        </div>
      </div>
    </div>`;
}

/** Start, save or leave naming a building (the ✎ row or the ⊕ row). */
function buildingEdit(id) {
  set.bldEdit = id;
  if (id === 'new' && buildingsFolded()) { try { localStorage.setItem(BLD_FOLD_KEY, '0'); } catch { /* drawn open anyway */ } }
  document.activeElement?.blur?.();
  renderBuildingsSection();
  const input = id === 'new' ? el.setBody.querySelector('#building-new') : el.setBody.querySelector(`[data-building-name="${CSS.escape(id)}"]`);
  if (input) { input.focus(); input.select?.(); }
}
async function buildingSave(id) {
  const input = id === 'new' ? el.setBody.querySelector('#building-new') : el.setBody.querySelector(`[data-building-name="${CSS.escape(id)}"]`);
  const name = input?.value ?? '';
  const done = id === 'new' ? await buildingAct('building/create', { name }, { keepEdit: true }) : await buildingAct('building/rename', { id, name }, { keepEdit: true });
  if (done) { set.bldEdit = null; renderBuildingsSection(); }
  else input?.focus?.();
}
function buildingCancel() {
  set.bldEdit = null;
  setBldErr(null);
  document.activeElement?.blur?.();
  renderBuildingsSection();
}
function setBldErr(msg) {
  const err = el.setBody.querySelector('#set-buildings .set-bld-err');
  if (!err) return;
  err.hidden = !msg;
  err.textContent = msg ?? '';
}

/** Redraw the section when what it shows changed, but never under a field being typed in. */
function renderBuildingsSection() {
  if (!(el.setDlg.open || SETTINGS_PAGE)) return;
  const sec = el.setBody.querySelector('#set-buildings');
  if (!sec) return;
  if (sec.contains(document.activeElement) && document.activeElement.matches('input, select')) return;
  const html = buildingsSection().trim();
  if (sec.outerHTML.trim() === html) return;
  const box = document.createElement('div');
  box.innerHTML = html;
  const next = box.firstElementChild;
  if (!next) return;
  // What is being typed, and a refusal said about it, outlive the redraw.
  // The guard above holds only while focus is in a field, and a click on ✓
  // moves it to the button: a poll asked before the last change, landing
  // then, drew the section from that older state and emptied the field (a
  // release-gate red at 7194e2f; check-buildings, "a poll from before").
  for (const old of sec.querySelectorAll('#building-new, [data-building-name]')) {
    const sel = old.id === 'building-new' ? '#building-new' : `[data-building-name="${CSS.escape(old.dataset.buildingName)}"]`;
    const now = next.querySelector(sel);
    if (now) now.value = old.value;
  }
  const err = sec.querySelector('.set-bld-err'), errNow = next.querySelector('.set-bld-err');
  if (err && errNow && !err.hidden && set.bldEdit) { errNow.hidden = false; errNow.textContent = err.textContent; }
  const act = sec.contains(document.activeElement) ? document.activeElement : null;
  sec.replaceWith(next);
  if (act?.dataset?.set) next.querySelector(`[data-set="${CSS.escape(act.dataset.set)}"]${act.dataset.id ? `[data-id="${CSS.escape(act.dataset.id)}"]` : ''}`)?.focus({ preventScroll: true });
}

async function buildingAct(path, body, { keepEdit = false } = {}) {
  setBldErr(null);
  try {
    const res = await fetch(`./api/admin/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
    ui.state = await getState();
    noteBuildings(ui.state.buildings);
    drawHeader();
    // Drawn from the answer just fetched. The tick below draws it too, but
    // a poll already in flight was asked before this action and returns at
    // once, so this is the draw that is sure to be current. A page mutant
    // dropping it survives check-buildings by design: the next poll repaints.
    if (keepEdit) set.bldEdit = null;
    document.activeElement?.blur?.();
    renderBuildingsSection();
    ui.lastChannelSig = null;
    tick();
    return json;
  } catch (e) {
    setBldErr(e.message ?? String(e));
    return null;
  }
}

/* ---------- add-ons: the Settings section (0.20) ---------- */

/*
 * Other people's connectors and views, added by the board's owner (contract
 * board.addons). Where each thing stands and every word of it are the
 * designer's (appideas-designer, projects/orchestratinator-addons/SPEC.md,
 * sections 1 to 4): a line that is not there is not written here.
 *
 * What the page decides, each with why:
 *
 * - **Nothing is asked until Settings is on screen.** With none added the
 *   board gains one section in Settings and no request anywhere else
 *   (contract, "with none added"), so the added ones are read when the
 *   section is shown and re-read on a clock only while there is something to
 *   wait for (aoWatch); the public list is read when it is looked at
 *   (aoSight). The header's icon comes from /api/floor, which is read already.
 * - **A guest gets nothing, not even the heading**: the board answers a
 *   guest 403, and the section is not drawn on that, nor asked for when the
 *   page already knows the viewer is one.
 * - **A secret is never in the markup.** Its field has no `value`
 *   attribute. A row's Save empties the field as it reads it, before the
 *   request is sent, and the model holds none. A setup's is in its field and
 *   in the setup's own memory until Add (`secrets`), because a failed add
 *   leaves everything typed in place. The board never sends one back.
 * - **One thing is open at a time on the whole screen** (SPEC 1): an added
 *   row, a setup, or a row's box for "Add again…". aoLeave closes whatever
 *   else is open.
 * - **The section is patched, never replaced** (patchNode), so the switch,
 *   a field being typed in and a button held down are the elements they
 *   were when the list is read again a second later.
 * - **A write wins over a read asked before it.** Each read is numbered as
 *   it is asked, and one asked before a write was answered is dropped: it
 *   may have been answered first, and would put the switch back for a beat.
 */
const AO_FOLD_KEY = 'orch.addonsFolded';
const ao = {
  updateWas: new Map(), // id -> the version its "Update to" was last pressed for: the button's word while the board no longer names an update (after a download that failed)
  list: null,           // the rows, in the order they were added; null until the board has answered
  canAdd: [],           // the owner's computers an add-on can be added on now
  none: false,          // the board has no add-ons for this viewer (a guest's 403, an older board's 404)
  asked: 0,             // reads and writes, numbered as they are asked
  written: 0,           // every read numbered up to this is older than a write
  readAt: 0,
  pending: new Map(),   // id -> writes not yet answered
  open: null,           // the opened installed one's id: one at a time
  was: null,            // the one a press of Update or "Add again…" opened: closed again with its setup
  cols: 1,              // the grid's columns, as the browser made them (aoPlace)
  hold: null,           // the id of what was pressed, which keeps its height on the screen through the next draw
  opened: false,        // this showing of Settings has opened the row that needs something
  confirm: null,        // the row whose foot asks "Remove …?"
  replacing: new Set(), // `${id}\n${key}`: a saved secret on Replace
  busy: new Set(),      // `${id}\n${key}` being saved, or an id being checked or removed
  since: new Map(),     // id -> when it was first seen checking
  line: new Map(),      // id -> its line before it was checking
  // The public list: 'none' until it has been looked at, then 'reading' ('slow' once that has taken 400 ms), 'ok', 'invalid' or 'unreachable'.
  pub: { state: 'none', list: [], slow: false, q: '', seq: 0, seen: false, check: null, failed: null, said: null },
  inView: false,        // the list's place is in sight (aoSight)
  known: null,          // the owner's computers, here or away; null until they have been asked for
  gone: null,           // the line over the list for one that left it, gone at the next press
  setup: null,          // the one setup that is open (aoSetupOpen)
  kept: new Map(),      // plain values and ticks of a setup something else was opened over, until Settings closes
  again: null,          // the row whose body is the box ("Add again…")
  box: null,            // the line under the box, gone at the next press or drop
  sending: null,        // a file being read and sent
  over: false,          // a file is held over the screen
  fresh: null,          // the add-on just added, until its computer has said how it is
  focus: null,          // the id of the control the next draw gives the focus, or several to try in order
  show: null,           // the id of what the next draw brings into sight
  reveal: false,        // Settings was opened for this section: brought into sight once it is drawn
  came: false,          // this showing of Settings is from a view's own Open Settings or the popout's "Manage in Settings", so a field may take the focus (SPEC 4)
  want: SETTINGS_PAGE ? SETTINGS_ADDON : null, // the row it was opened for: opened once, whatever else is in need
  heard: new Map(),     // id -> how its sign-in went wrong, once a press has put that line away
  notes: new Map(),     // `${id}\n${key}` (under that field), id (the row), `${id}\n\ncheck` (its Try again), `${id}\n\nsignin` (its Sign in), `${id}\n\nupdate` (beside Update to) or `${id}\n\nremove` (the question's place): the one line for a change not taken (SPEC 4a), gone at the next press
  typed: new Map(),     // `${id}\n${key}` -> what was typed into a plain field whose save was not taken: the field keeps it
  snap: new Map(),      // id -> the row as it was before the changes still out, to go back to when one is not taken
  offered: new Set(),   // `${id}\n${key}`: a refused key put on Replace once while its row is open
  updating: null,       // the row whose "Update to <version>" is being downloaded
};
let aoTimer = null;

/*
 * A change in one window reaches the board's other windows at once. Every
 * window of one board is one origin, so each hears this channel; after an
 * add-ons write the board took, the window that made it says which add-on,
 * and a hearer does one thing: it reads again, what it would have read on
 * its clock. Nothing else is in the message, and nothing is believed from
 * it. The clocks stay: a window in another browser, and the desktop app's
 * windows when they do not share a session, hear nothing here.
 */
const aoBc = (() => { try { return new BroadcastChannel('orch.addons'); } catch { return null; } })();
function aoTell(id) { try { aoBc?.postMessage({ id: String(id ?? '') }); } catch { /* the clocks still read */ } }
if (aoBc) {
  aoBc.onmessage = () => {
    // The header's icon comes from the floor's poll, and the popout's rows from the list.
    try { window.floorPollNow?.(); } catch { /* its own clock reads it */ }
    if (hdr.open === 'addons') hdrIcons();
    if (ao.list !== null && aoOnScreen()) aoRead();
  };
}

const aoGuest = () => ui.state?.viewer?.role === 'guest';
/** Whether this page's Settings has the section at all: not the app's General or Sharing tab. */
const aoHere = () => SETTINGS_SECTION === null || SETTINGS_SECTION === 'addons';
const aoOnScreen = () => aoHere() && (SETTINGS_PAGE ? !document.hidden : el.setDlg.open);
function aoFolded() { try { return localStorage.getItem(AO_FOLD_KEY) === '1'; } catch { return false; } }
/** "0.21" for 0.21.0, as the designer writes it; any other version as it is. */
const aoVer = (v) => String(v ?? '').replace(/^(\d+\.\d+)\.0$/, '$1');
const aoRow = (id) => ao.list?.find((r) => r.id === id) ?? null;
/** No request here waits for good: past the board's own longest wait on a computer (ADDON_ADD_WAIT_MS, 40 s) nothing is coming. */
const AO_LIMIT_MS = 60_000;
const aoLimit = (signal) => (signal ? AbortSignal.any([signal, AbortSignal.timeout(AO_LIMIT_MS)]) : AbortSignal.timeout(AO_LIMIT_MS));
const aoPost = async (path, body, { signal } = {}) => {
  try {
    const res = await fetch(`./api/addons/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: aoLimit(signal) });
    return { ok: res.ok, status: res.status, json: await res.json().catch(() => ({})) };
  } catch { return { ok: false, status: 0, json: {} }; }
};

/** The board's floors a person can choose: every building's, never a put-away one, by the name each is read by. */
function aoBoardFloors() {
  return (ui.state?.channels ?? []).filter((c) => !c.archived).map((c) => ({ id: c.channel, name: c.title || floorName(c.channel) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
/** More than one computer here, or a page seen from somewhere else: a working row's line says which computer ("2 floors on Studio Mac"). */
function aoMulti() {
  return new Set([...ao.canAdd.map((h) => h.host_id), ...(ao.list ?? []).map((r) => r.host_id)]).size > 1 || !!ui.state?.viewer?.remote;
}
/**
 * Whether a computer is the one this page is being looked at on. "This
 * computer" is said only then (SPEC 3): anywhere else the computer is
 * named, with one computer as with several, because a name is always true
 * and this line is what a person agrees to in the ask.
 *
 * Three things, all of them: the page is not seen through the service; its
 * address is this computer's own; and the board says the computer is its
 * own (`here`, on its entry in `can_add` and on each row that is on it).
 * The board says that of one computer at most, and of none when it cannot
 * tell (a board the app runs whose own host has not registered yet): then
 * the name is said. The page guesses nothing of its own: it once took the
 * only computer an app's board knew to be the app's, which is another
 * computer's whenever the app's own host is late.
 */
function aoThisComputer(name, hostId = null) {
  if (!name || !hostId || ui.state?.viewer?.remote) return false;
  if (!/^(localhost|127(?:\.\d{1,3}){3}|\[::1\]|[^.]+\.localhost)$/.test(location.hostname)) return false;
  return ao.canAdd.some((h) => h.host_id === hostId && h.here === true) || (ao.list ?? []).some((r) => r.host_id === hostId && r.here === true);
}
/** " on Studio Mac", where that is not the computer the page is looked at on: a sign-in opens its page in the browser there (SPEC 2c). */
const aoOn = (name, hostId) => (name && !aoThisComputer(name, hostId) ? ` on ${name}` : '');
/** Whether a sign-in can be asked for from this page. Never through the service: its page would open where the person who pressed cannot see it, so the board refuses, and nothing here offers it. */
const aoCanSign = () => !ui.state?.viewer?.remote;
/** Every computer of the owner's this page has heard of: those that can take an add-on, those that have one, and the rest. */
const aoComputers = () => new Set([...ao.canAdd.map((h) => h.host_id), ...(ao.list ?? []).map((r) => r.host_id), ...(ao.known ?? []).map((h) => h.host_id)]);
/** Whether its floors are the person's to choose: it gives agents tools, or its window works on one floor. */
/** What an add-on's tools are said to be: its everyday ones run without asking, and pressing Add is the yes to that. */
const aoToolsLine = (s) => (!s.everyday?.length ? 'Adds tools for your agents' : s.all ? 'Adds tools your agents can use without asking' : 'Adds tools your agents can use, some without asking');
/** What one line of `says` asks for, each part of it: a tool that runs without asking is one to agree to by itself, whatever the line's words. */
const aoAsked = (x) => [`${x.kind}:${x.host ?? ''}`, ...(x.everyday ?? []).map((t) => `everyday:${t}`)];
/**
 * The floors an add-on stays off because a guest can reach them (the board's
 * `floors_shared`, of one whose manifest says `shared_floors: false`; none for
 * any other). The board works out which they are, and holds the add-on off
 * them whatever is ticked here (designer, SPEC 2e).
 */
const aoShared = (x) => new Set(x?.shared_floors === false ? x.floors_shared ?? [] : []);
const aoFloored = (r) => (r.says ?? []).some((s) => s.kind === 'tools') || r.view?.scope === 'floor';
/**
 * Whether an added one's Floors list is drawn: with two or more floors on
 * the board; and with one, when the add-on is on none a person can choose
 * (designer, 19471). Without the second half an add-on added before the
 * board's first floor, or one whose only floor was put away, was on no
 * floor with nothing on screen to give it one. With one floor and the
 * add-on on it there is nothing to choose, and no list. It is never put on
 * a floor by itself: that would give its tools to agents nobody chose.
 */
function aoFloorsDrawn(r) {
  if (!aoFloored(r)) return false;
  const all = aoBoardFloors();
  if (all.length >= 2) return true;
  return all.length === 1 && !r.all_floors && !(r.floors ?? []).includes(all[0].id);
}

/** "Says it" marks what only the author claims. The board says `sure` of one that is signed in to: its computer goes to no address outside its sites (SPEC 3). */
const aoConnects = (s) => (s.sure === true ? 'Connects to' : 'Says it connects to');
/** "What it does": the board's own lines for what the manifest asks for (SPEC 3), sites on one line. */
function aoDoes(says, computer, hostId = null) {
  const out = [];
  const sites = (says ?? []).filter((s) => s.kind === 'site' && s.host).map((s) => s.host);
  let sited = false;
  for (const s of says ?? []) {
    if (s.kind === 'program') out.push(computer && !aoThisComputer(computer, hostId) ? `Runs a program on ${computer}` : 'Runs a program on this computer');
    else if (s.kind === 'tools') out.push(aoToolsLine(s));
    else if (s.kind === 'site' && !s.host) out.push("Doesn't say which sites it connects to");
    else if (s.kind === 'site' && !sited) { sited = true; out.push(`${aoConnects(s)} ${sites.join(', ')}`); }
    else if (s.kind === 'window') out.push('Adds a window');
    else if (s.kind === 'reads') out.push('Reads when your agents worked');
    else if (s.kind === 'events') out.push('Is told when your agents start and stop working');
  }
  return out;
}
/**
 * The same lines; with `was` (the lines the person has already agreed to:
 * the add-on that is added now, or the ask they were shown before), each
 * line that is not among them carries "New", and the sites that are new
 * come last, in semibold (SPEC 2a, "An update"). "New" goes to the next
 * line together with the word or the address it marks, never by itself.
 */
function aoDoesHtml(says, computer, hostId = null, was = null) {
  if (!was) return `<ul class="ao-does">${aoDoes(says, computer, hostId).map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`;
  const had = new Set(was.flatMap(aoAsked));
  const isNew = (x) => aoAsked(x).some((k) => !had.has(k));
  // Its last few letters and "New" are one piece that does not break, so an address longer than the line still ends with it.
  const withNew = (text) => {
    const at = text.length - (/[\x21-\x7e]{1,4}$/.exec(text)?.[0].length ?? 0);
    return `${esc(text.slice(0, at))}<span class="al-with">${esc(text.slice(at))} <span class="al-new">New</span></span>`;
  };
  const line = (x, text) => (isNew(x) ? withNew(text) : esc(text));
  const named = (says ?? []).filter((x) => x.kind === 'site' && x.host);
  const fresh = named.filter(isNew);
  const out = [];
  let sited = false;
  for (const x of says ?? []) {
    if (x.kind === 'program') out.push(line(x, computer && !aoThisComputer(computer, hostId) ? `Runs a program on ${computer}` : 'Runs a program on this computer'));
    else if (x.kind === 'tools') out.push(line(x, aoToolsLine(x)));
    else if (x.kind === 'site' && !x.host) out.push(line(x, "Doesn't say which sites it connects to"));
    else if (x.kind === 'site' && !sited) {
      sited = true;
      const hosts = [...named.filter((y) => !isNew(y)).map((y) => esc(y.host)), ...fresh.map((y, i) => `<b class="al-fresh">${i === fresh.length - 1 ? withNew(y.host) : esc(y.host)}</b>`)];
      out.push(`${aoConnects(x)} ${hosts.join(', ')}`);
    } else if (x.kind === 'window') out.push(line(x, 'Adds a window'));
    else if (x.kind === 'reads') out.push(line(x, 'Reads when your agents worked'));
    else if (x.kind === 'events') out.push(line(x, 'Is told when your agents start and stop working'));
  }
  return `<ul class="ao-does">${out.map((l) => `<li>${l}</li>`).join('')}</ul>`;
}

function aoTile(r, { big = false, letter = false } = {}) {
  const inner = r.icon && !letter ? `<img src="${esc(r.icon)}" alt="">` : esc([...String(r.name ?? '')][0] ?? '');
  return `<span class="ao-ic${big ? ' big' : ''}">${inner}</span>`;
}

/** The label of the setting a state names; for a needed one the board did not name, the first that is required and empty. */
function aoLabel(r, key, { needed = false } = {}) {
  const s = (r.settings ?? []).find((x) => x.key === key) ?? (needed ? (r.settings ?? []).find((x) => x.required && !x.set) : null);
  return s?.title ?? null;
}

/**
 * The one line a row says (SPEC 4, first match wins: the board has already
 * chosen the state, in that order) and its tone. "Checking…" only after a
 * second of it: until then the row keeps the line it had, so a check that
 * takes 200 ms does not flash a word.
 */
function aoLine(r) {
  const s = r.state ?? {};
  switch (s.code) {
    case 'needs_board': return { text: `Needs Orchestratinator ${aoVer(s.needs)}`, tone: 'warn' };
    case 'off': return { text: '', tone: '' };
    case 'waiting_host': return { text: `Waiting for ${r.computer}`, tone: '' };
    case 'host_old': return { text: `${r.computer} needs an update`, tone: 'warn' };
    case 'missing': return { text: 'Its files are missing', tone: 'warn' };
    case 'needs_sign_in': return { text: 'Not signed in', tone: 'warn' };
    case 'signing_in': return { text: `Signing in${aoOn(r.computer, r.host_id)}…`, tone: '' };
    case 'needs_setting': { const l = aoLabel(r, s.field, { needed: true }); return { text: l ? `Needs its ${l}` : 'Needs a setting', tone: 'warn' }; }
    case 'secret_waiting': {
      if (r.signin) return { text: "Can't read its saved sign-in", tone: '' };
      const secrets = (r.settings ?? []).filter((x) => x.sensitive);
      const l = aoLabel(r, s.field) ?? (secrets.length === 1 ? secrets[0].title : null);
      return { text: l ? `Can't read its saved ${l}` : "Can't read its saved keys", tone: '' };
    }
    case 'checking': return Date.now() - (ao.since.get(r.id) ?? Date.now()) >= 1000 ? { text: 'Checking…', tone: '' } : (ao.line.get(r.id) ?? { text: '', tone: '' });
    case 'not_answering': return { text: "Isn't answering", tone: 'bad' };
    case 'refused': { const l = aoLabel(r, s.field); return { text: l ? `${l} was refused` : 'Its settings were refused', tone: 'warn' }; }
    case 'unreachable': return { text: s.host ? `Can't reach ${s.host}` : "Can't reach its service", tone: '' };
    default: {
      // The list has a newer one (`update`, from the board's last read of
      // it): said when all else is well, in the floors' place. It is not a
      // fault, so the row does not open by itself (SPEC 2a).
      // Working, and on none of the board's floors (`needs_floor`, which
      // the board says only of a working one, so every other state's line
      // has come first, Off included): in place of "0 floors", in caution
      // (designer, 19471). With no floor on the board it is not said, and
      // "0 floors" stays below.
      if (r.needs_floor) return { text: 'Choose a floor', tone: 'warn' };
      // It stands while that update downloads and after a download that
      // failed, when the board has let its copy of the list go: there still is one.
      if (aoUpdateVer(r)) return { text: 'Update available', tone: '' };
      // Working: the floors, for one whose tools agents have. One with none has an empty line.
      if (!(r.says ?? []).some((x) => x.kind === 'tools')) return { text: '', tone: '' };
      // Counted as the ticks a person can see: a floor that is put away is
      // kept by the board, and is there again when it comes back (designer, 19479).
      const names = new Map(aoBoardFloors().map((f) => [f.id, f.name]));
      const chosen = r.all_floors ? [...names.keys()] : (r.floors ?? []).filter((f) => names.has(f));
      const shared = aoShared(r);
      const on = chosen.filter((f) => !shared.has(f));
      // Not "Choose a floor": one was chosen, and it comes back by itself.
      if (chosen.length && !on.length) return { text: chosen.length === 1 ? 'Its floor is shared' : 'Its floors are shared', tone: '' };
      const where = r.all_floors && on.length === chosen.length ? 'All floors' : on.length === 1 ? names.get(on[0]) : `${on.length} floors`;
      return { text: aoMulti() ? `${where} on ${r.computer}` : where, tone: '' };
    }
  }
}

/** The version "Update to" offers: the board's, or, while it downloads and after a download that failed, the one it was pressed for. */
function aoUpdateVer(r) {
  return r.update ?? (ao.updating === r.id || ao.notes.has(`${r.id}\n\nupdate`) ? ao.updateWas.get(r.id) : null) ?? null;
}

/** After every answer: when each row was first seen checking, and what it said before. */
function aoNote() {
  const here = new Set();
  for (const r of ao.list ?? []) {
    here.add(r.id);
    if (r.state?.code === 'checking') { if (!ao.since.has(r.id)) ao.since.set(r.id, Date.now()); } else { ao.since.delete(r.id); ao.line.set(r.id, aoLine(r)); }
  }
  for (const m of [ao.since, ao.line]) for (const id of [...m.keys()]) if (!here.has(id)) m.delete(id);
  if (ao.open && !here.has(ao.open)) ao.open = null;
  if (ao.confirm && !here.has(ao.confirm)) ao.confirm = null;
  for (const m of [ao.notes, ao.typed]) for (const k of [...m.keys()]) if (!here.has(k.split('\n')[0])) m.delete(k);
  // What was open in a row that is gone goes with it, and so does a setup of one that another window has added meanwhile.
  const s = ao.setup;
  if ((ao.again && !here.has(ao.again)) || (s && !s.busy && (s.at === 'row' ? !here.has(s.id) : s.at === 'list' && here.has(s.id)))) aoLeave({ cancel: true });
  aoFresh();
  aoOffer();
}

/**
 * A key the other service refused is shown on Replace, however its row came
 * to be open: by itself, by the person's press, or already open when the
 * refusal arrived (SPEC 4). Once for each time the row is open, so ✕ can
 * still put "Saved" back.
 */
function aoOffer() {
  const r = ao.open ? aoRow(ao.open) : null;
  const s = r?.state;
  const rk = r && s?.code === 'refused' && s.field ? `${r.id}\n${s.field}` : null;
  for (const k of [...ao.offered]) if (k !== rk) ao.offered.delete(k);
  if (!rk || ao.offered.has(rk)) return;
  const f = (r.settings ?? []).find((x) => x.key === s.field);
  if (!f?.sensitive || !f.set) return;
  ao.offered.add(rk);
  ao.replacing.add(rk);
}

/** The control a row's state asks the person for: the field it names (SPEC 4, "the field, focused"). Null when it names none that is drawn. */
function aoFieldFor(r) {
  const s = r?.state ?? {};
  if (s.code === 'needs_setting') {
    const f = (r.settings ?? []).find((x) => x.key === s.field) ?? (r.settings ?? []).find((x) => x.required && !x.set);
    return f ? `ao-in-${r.id}-${f.key}` : null;
  }
  if (s.code === 'refused' && s.field && (r.settings ?? []).some((x) => x.key === s.field)) return `ao-in-${r.id}-${s.field}`;
  return null;
}

/**
 * Whether "Check for updates" would update that row's computer (SPEC 4,
 * host too old): the button is drawn only where it would, since anywhere
 * else the line has already named the computer and a press would change
 * nothing there. The page's own check updates the computer the board runs
 * on (update.host); the app's updates the computer the app is on, which a
 * page can only know when the board has one computer.
 */
function aoUpdatesThat(r) {
  const u = ui.state?.update ?? null;
  if (IN_APP) {
    if (ui.state?.viewer?.remote) return false;
    if (u) return u.host?.supervisor === 'app' && u.host.name === r.computer;
    return aoComputers().size === 1;
  }
  return !!u?.host && u.host.supervisor !== 'app' && u.host.name === r.computer;
}

/** A yes or no, in an added card or in a setup (`pre`): one line, the box and its label at its right, as a floor is (SPEC 1). It has no label over it. */
function aoYesHtml(s, { fid, at, value, pre = '', held = '' }) {
  return `<label class="ao-yn"${s.description ? ` title="${esc(s.description)}"` : ''}><input type="checkbox" data-ao="${pre}bool" id="${fid}" ${at}${held}${value === true ? ' checked' : ''}>${esc(s.title)}</label>`;
}
/** Any other plain setting's control: a choice, a number or a text. */
function aoPlainHtml(s, { fid, at, value, pre = '', held = '' }) {
  const tip = s.description ? ` title="${esc(s.description)}"` : '';
  const same = `id="${fid}" ${at} aria-label="${esc(s.title)}"${tip}${held}`;
  if (Array.isArray(s.options)) {
    const v = value ?? '';
    // A choice not made reads "Not set", never a blank line (SPEC 1).
    const blank = !s.required || v === '' ? `<option value=""${v === '' ? ' selected' : ''}>Not set</option>` : '';
    return `<select class="input" data-ao="${pre}choice" ${same}>${blank}${s.options.map((o) => `<option value="${esc(o)}"${o === v ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  }
  const num = s.type === 'number';
  // An empty field of a setting that is not required says so in the field (SPEC 1); a required one says nothing.
  return `<input class="input" type="${num ? 'number' : 'text'}"${num ? ' step="any"' : ' maxlength="500" spellcheck="false"'} data-ao="${pre}${num ? 'number' : 'text'}" ${same} autocomplete="off"${s.required ? '' : ' placeholder="Optional"'} value="${esc(value ?? '')}">`;
}
/** The one link under a field: the author's words, or the link's own host. */
function aoHelpHtml(s, id) {
  if (!s.help_url) return '';
  let host = '';
  try { host = new URL(s.help_url).hostname; } catch { /* drawn with the author's words or not at all */ }
  const words = s.help_label || host;
  return words ? `<a class="ao-link ao-help" id="${id}" href="${esc(s.help_url)}" target="_blank" rel="noopener noreferrer">${esc(words)}</a>` : '';
}

/** One setting: its label over its control (a yes or no: at its right). A secret's field never carries a value. */
function aoFieldHtml(r, s) {
  const id = esc(r.id);
  const key = esc(s.key);
  const fid = `ao-in-${id}-${key}`;
  const at = `data-id="${id}" data-key="${key}"`;
  const tip = s.description ? ` title="${esc(s.description)}"` : '';
  // Its computer is not here to take a value, and the board would refuse one.
  const away = ['waiting_host', 'host_old'].includes(r.state?.code);
  const opt = s.required ? '' : ' placeholder="Optional"';
  let ctl;
  let yes = null;
  if (s.sensitive) {
    const rk = `${r.id}\n${s.key}`;
    const busy = ao.busy.has(rk);
    if (s.set && !ao.replacing.has(rk)) {
      // Replace stays usable while the saved one cannot be read
      // (secret_waiting). It was held then, for a Linux keyring that is away
      // and comes back. But on macOS and Windows a value that does not
      // decrypt never will (a login keychain reset, a profile moved to
      // another PC), and the person could not type it again: Remove and add
      // again was the only way on (QA, desktop #41 F1). A value typed here is
      // the person's own and stands over the old one, on every computer.
      ctl = `<span class="muted ao-saved" id="ao-saved-${id}-${key}">Saved</span>
        <button type="button" class="btn" id="ao-rep-${id}-${key}" data-ao="replace" ${at}${away ? ' disabled' : ''}>Replace</button>`;
    } else {
      const off = away || busy ? ' disabled' : '';
      ctl = `<input class="input" type="password" id="${fid}" data-ao="secret" data-typed ${at} autocomplete="off" spellcheck="false" aria-label="${esc(s.title)}"${tip}${opt}${off}>
        ${s.set
          ? `<button type="button" class="ibtn ok" id="ao-ok-${id}-${key}" data-ao="secret-save" ${at} title="Save (Return)" aria-label="Save"${off}>${ICON.check}</button>
        <button type="button" class="ibtn" id="ao-no-${id}-${key}" data-ao="secret-cancel" ${at} title="Cancel (Escape)" aria-label="Cancel"${busy ? ' disabled' : ''}>${ICON.close}</button>`
          : `<button type="button" class="btn primary" id="ao-save-${id}-${key}" data-ao="secret-save" ${at}${off}>Save</button>`}`;
    }
  } else {
    // What was typed and not taken stays in the field (SPEC 4a); the line under it says it was not kept.
    const rk = `${r.id}\n${s.key}`;
    const as = { fid, at, value: ao.typed.has(rk) ? ao.typed.get(rk) : s.value };
    if (s.type === 'boolean') yes = aoYesHtml(s, as); else ctl = aoPlainHtml(s, as);
  }
  const said = ao.notes.get(`${r.id}\n${s.key}`);
  const note = said ? `<div class="ao-note" id="ao-note-${id}-${key}">${esc(said)}</div>` : '';
  const help = aoHelpHtml(s, `ao-help-${id}-${key}`);
  if (yes) return `<div class="ao-f" id="ao-f-${id}-${key}">${yes}${note || help ? `<div>${note}${help}</div>` : ''}</div>`;
  return `<div class="ao-f" id="ao-f-${id}-${key}"><label for="${fid}"${tip}>${esc(s.title)}</label><div><div class="ao-c">${ctl}</div>${note}${help}</div></div>`;
}

/** The floors a row, or a setup, lets a person tick: "All floors" first, and with it on every floor is ticked and held. */
function aoFloorsHtml({ what, id = '', all, ticked, held = false, shared = new Set(), name = '' }) {
  const at = id ? ` data-id="${esc(id)}"` : '';
  const pre = id ? `ao-fl-${esc(id)}` : 'as-fl';
  return `<div class="ao-fl" id="${pre}">
    <label><input type="checkbox" id="${pre}-all" data-ao="${what}-all"${at}${all ? ' checked' : ''}${held ? ' disabled' : ''}> All floors</label>
    ${aoBoardFloors().map((f, i) => (shared.has(f.id) ? `<label class="ao-sh" title="${esc(name)} stays off floors that have guests."><input type="checkbox" id="${pre}-${i}" data-ao="${what}-floor"${at} data-floor="${esc(f.id)}" disabled> ${esc(f.name)} · shared</label>` : `<label><input type="checkbox" id="${pre}-${i}" data-ao="${what}-floor"${at} data-floor="${esc(f.id)}"${all || ticked.has(f.id) ? ' checked' : ''}${all || held ? ' disabled' : ''}> ${esc(f.name)}</label>`)).join('')}
  </div>`;
}

/*
 * One add-on is one card (SPEC 1). What draws one is here, in small pieces:
 * the upper part, the one line that was said about it, the foot, and what is
 * inside an opened one. Nothing here knows what a press does.
 *
 * - `ac` on every card; `ao` on an installed one, `al-row` on one of the
 *   list. `ao-press-<id>` is the button that opens an installed one.
 * - An opened card takes the whole grid row it is in, and its place in the
 *   markup does not change: a card that moved there would lose the focus, a
 *   field's caret and the button held down. So its row is worked out from
 *   the columns the browser really made (aoPlace), and again when the width
 *   changes.
 */

/** The upper part of a card: icon, name, "by <author>"; under them the list's description, and a line of its own. */
function aoTopHtml(r, { id, letter = false, sum = '', link = false, under = '' }) {
  const a = r.author ?? {};
  // An https address or no link, by this page's own look at it: esc() makes
  // a value safe in the attribute and says nothing of where it goes.
  const https = (u) => { try { return new URL(u).protocol === 'https:'; } catch { return false; } };
  const by = a.name ? (link && https(a.url) ? `<a class="ac-lk" id="${id}-by" href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">${esc(a.name)}</a>` : esc(a.name)) : '';
  return `<div class="ac-top">
      <div class="ac-hd">${aoTile(r, { big: true, letter })}<div class="ac-id"><div class="ac-nm" title="${esc(r.name)}">${esc(r.name)}</div>${by ? `<div class="ac-by">by ${by}</div>` : ''}</div></div>
      ${sum ? `<div class="ac-sum">${esc(sum)}</div>` : ''}${under}
    </div>`;
}
/** A card's foot: what is said at the left, the controls together at the right. */
const aoFootHtml = (left, right, at = '') => `<div class="ac-ft"${at}>${left}<span class="ac-ct">${right}</span></div>`;
/** What is inside an opened card: two columns, or one under the other where they do not fit. With nothing for the right one, Floors stands there (SPEC 1). */
function aoTwoHtml({ does = '', host = '', floors = '', settings = '' }) {
  const right = settings || floors;
  return `<div class="ac-two"><div>${does}${host}${settings ? floors : ''}</div>${right ? `<div>${right}</div>` : ''}</div>`;
}
/** The grid of cards. `open`: the place of the opened one, which takes the whole row it is in. */
const aoRowOf = (open, cols) => Math.floor(open / cols) + 1;
function aoGridHtml(id, cards) { return `<div class="ac-g" id="${id}" role="list">${cards.join('')}</div>`; }
/** Where an opened card stands: `i` is its place among the cards of its grid. */
const aoAt = (open, i) => (open ? ` style="grid-row:${aoRowOf(i, ao.cols)}" data-at="${i}"` : '');

/**
 * The columns the browser made of the width there is. Read off the grid
 * itself, never worked out from the window's width: a scroll bar, the
 * dialog's own edges and the app's window all have a say in it.
 */
function aoPlace(sec) {
  const g = sec.querySelector('.ac-g');
  const cols = g ? getComputedStyle(g).gridTemplateColumns : '';
  // Not laid out (a folded section), it has no columns yet.
  if (!/px/.test(cols)) return;
  const n = cols.trim().split(/\s+/).length;
  if (n === ao.cols) return;
  ao.cols = n;
  for (const c of sec.querySelectorAll('.ac-g > .ac.open')) c.style.gridRow = String(aoRowOf(Number(c.dataset.at), n));
}
/** The width changed with no draw between: the opened card's row is set there and then. */
let aoWide = null;
let aoWided = null;
function aoWidth(sec) {
  if (sec === aoWided) return;
  aoWide ??= new ResizeObserver(() => { if (aoWided?.isConnected) aoPlace(aoWided); });
  if (aoWided) aoWide.unobserve(aoWided);
  aoWided = sec;
  aoWide.observe(sec);
}

/** The button a state asks for, in the foot before Settings (SPEC 4); an action that is a field is inside the card. '' for none. */
function aoActHtml(r) {
  const id = esc(r.id);
  const code = r.state?.code;
  const busy = ao.busy.has(r.id) ? ' disabled' : '';
  const going = ao.updating === r.id;
  const wait = going || aoHeld() ? ' disabled' : '';
  // What it asks for is being given inside the card.
  const inside = ao.again === r.id || (ao.setup?.at === 'row' && ao.setup.id === r.id);
  const check = IN_APP || ui.state?.update ? `<button type="button" class="btn" id="ao-upd-${id}" data-ao="update">Check for updates</button>` : '';
  let act = '';
  if (code === 'needs_board') act = check;
  // Only where that check updates that computer: anywhere else the line names it, and there is no button.
  else if (code === 'host_old') act = aoUpdatesThat(r) ? check : '';
  else if (code === 'missing') {
    if (inside) return '';
    // One from the public list is downloaded again. It brings the list's version, so no Update stands beside it.
    if (r.listed === true) return `<button type="button" class="btn" id="ao-again-${id}" data-ao="again-list" data-id="${id}"${wait}>${going ? 'Downloading…' : 'Add again…'}</button>`;
    act = `<button type="button" class="btn" id="ao-again-${id}" data-ao="again" data-id="${id}"${aoHeld() ? ' disabled' : ''}>Add again…</button>`;
  } else if (['needs_sign_in', 'signing_in'].includes(code)) act = aoCanSign() ? `<button type="button" class="btn" id="ao-signin-${id}" data-ao="signin" data-id="${id}"${ao.busy.has(`${r.id}\n\nsignin`) ? ' disabled' : ''}>Sign in${esc(aoOn(r.computer, r.host_id))}</button>` : '';
  else if (code === 'secret_waiting' || code === 'not_answering') act = `<button type="button" class="btn" id="ao-check-${id}" data-ao="check" data-id="${id}"${busy}>Try again</button>`;
  // Update, after the state's own button when there is one, because the
  // update may be the cure (SPEC 2a). The board lets its copy of the list go
  // after a download that failed, and with it `update` on this row: the line
  // says "Try again", so the button stays, at the version it was pressed
  // for, until the next press.
  const to = aoUpdateVer(r);
  if (to && !inside) act += `<button type="button" class="btn" id="ao-update-${id}" data-ao="update-to" data-id="${id}" title="Update to ${esc(to)}"${wait}>${going ? 'Downloading…' : 'Update'}</button>`;
  return act;
}

/** Why a sign-in did not come about (SPEC 2c). The host in it is the one that was really tried. */
function aoSignFault(r) {
  const { code, host } = r.signin_error;
  if (code === 'no_browser') return `${r.computer} couldn't open a browser.`;
  if (host && code === 'sign_in_unsupported') return `${host} doesn't allow this sign-in.`;
  if (host && code === 'site_not_named') return `Stopped. It led to ${host}, which ${r.name} doesn't name.`;
  if (host && code === 'unreachable') return `Can't reach ${host}. Try again.`;
  return "That didn't work. Try again.";
}
/** Account, where settings would be: only once it is signed in. "Sign in again" is for a browser that was on the wrong account, and the sign-in it has stays until the new one is accepted. */
function aoAccountHtml(r) {
  if (!r.signin?.signed_in) return '';
  const id = esc(r.id);
  const held = ['off', 'needs_board', 'waiting_host', 'host_old'].includes(r.state?.code) || ao.busy.has(`${r.id}\n\nsignin`) ? ' disabled' : '';
  return `<div class="ao-f" id="ao-f-${id}--account"><span class="l">Account</span><div class="ao-c"><span class="muted ao-saved" id="ao-account-${id}">Signed in</span>${aoCanSign() ? `
        <button type="button" class="btn" id="ao-signin-${id}" data-ao="signin" data-id="${id}"${held}>Sign in again${esc(aoOn(r.computer, r.host_id))}</button>` : ''}</div></div>`;
}

/**
 * The one line that was said about an installed one (SPEC 1): a press in
 * the foot that was not taken, a Try again with no answer, an update that
 * failed; else how its sign-in went wrong, until the next press of it; else
 * what the add-on itself said, which stays as long as its state.
 */
function aoSaidHtml(r) {
  const id = esc(r.id);
  for (const [key, at] of [[r.id, 'ao-note'], [`${r.id}\n\ncheck`, 'ao-unheard'], [`${r.id}\n\nsignin`, 'ao-unheard'], [`${r.id}\n\nupdate`, 'ao-update-said']]) {
    const text = ao.notes.get(key);
    if (text) return `<div class="ac-say" id="${at}-${id}">${esc(text)}</div>`;
  }
  const wrong = r.signin_error && ao.heard.get(r.id) !== JSON.stringify(r.signin_error) && !['off', 'needs_board', 'missing', 'signing_in'].includes(r.state?.code) ? aoSignFault(r) : '';
  if (wrong) return `<div class="ac-say" id="ao-signfault-${id}">${esc(wrong)}</div>`;
  return r.state?.code === 'not_answering' && r.state.said ? `<div class="ac-say" id="ao-said-${id}">It said: ${esc(r.state.said)}</div>` : '';
}

/** What is inside an opened installed one: what it does, its floors, its settings, and the last line. */
function aoBodyHtml(r) {
  const id = esc(r.id);
  // Its update's setup, or what "Add again…" is given, in the body's place.
  if (ao.setup?.at === 'row' && ao.setup.id === r.id) return `<div class="ac-in" id="ao-body-${id}">${aoSetupHtml(ao.setup)}</div>`;
  if (ao.again === r.id) return `<div class="ac-in" id="ao-body-${id}"><div class="ao-give">${aoBoxHtml()}</div><div class="ac-end"><span class="sp"></span><button type="button" class="btn" id="ao-again-no" data-ao="su-cancel">Cancel</button></div></div>`;
  const missing = r.state?.code === 'missing';
  const busy = ao.busy.has(r.id) ? ' disabled' : '';
  const two = aoTwoHtml({
    does: missing ? '' : `<div class="ao-f" id="ao-f-${id}--does"><span class="l">What it does</span>${aoDoesHtml(r.says, r.computer, r.host_id)}</div>`,
    floors: aoFloorsDrawn(r) ? `<div class="ao-f" id="ao-f-${id}--floors"><span class="l">Floors</span>${aoFloorsHtml({ what: 'row', id: r.id, all: r.all_floors === true, ticked: new Set(r.floors ?? []), shared: aoShared(r), name: r.name })}</div>` : '',
    settings: missing ? '' : aoAccountHtml(r) + (r.settings ?? []).map((s) => aoFieldHtml(r, s)).join(''),
  });
  let end;
  if (ao.confirm === r.id) {
    const saved = (r.settings ?? []).filter((s) => s.sensitive && s.set);
    // A Remove the board did not take says so in the question's place; Cancel and Remove stay.
    const ask = ao.notes.get(`${r.id}\n\nremove`) ?? (saved.length === 1 ? `Remove ${r.name} and its saved ${saved[0].title}?` : saved.length ? `Remove ${r.name} and its saved keys?` : r.signin?.signed_in ? `Remove ${r.name} and its sign-in?` : `Remove ${r.name}?`);
    end = `<span class="ao-ask" id="ao-ask-${id}">${esc(ask)}</span>
      <button type="button" class="btn" id="ao-rm-no-${id}" data-ao="remove-no" data-id="${id}">Cancel</button>
      <button type="button" class="btn dg" id="ao-rm-yes-${id}" data-ao="remove-yes" data-id="${id}"${busy}>Confirm</button>`;
  } else {
    // How an author tries a change (SPEC 1). With its files missing the same button is in the foot.
    const again = r.from_file === true && !missing ? `<button type="button" class="btn" id="ao-again-${id}" data-ao="again" data-id="${id}"${aoHeld() ? ' disabled' : ''}>Add again…</button>` : '';
    end = `<span id="ao-by-${id}">${missing ? '' : esc(r.version ?? '')}</span><span class="sp"></span>${again}
      <button type="button" class="btn dg" id="ao-rm-${id}" data-ao="remove" data-id="${id}">Remove</button>`;
  }
  return `<div class="ac-in" id="ao-body-${id}">${two}<div class="ac-end" id="ao-ft-${id}">${end}</div></div>`;
}

/** An installed add-on. `i`: its place in the grid. */
function aoRowHtml(r, i) {
  const id = esc(r.id);
  const open = ao.open === r.id;
  const line = aoLine(r);
  const code = r.state?.code;
  const foot = aoFootHtml(`<span class="ac-ln${line.tone ? ` ${line.tone}` : ''}" id="ao-ln-${id}">${esc(line.text)}</span>`,
    `${aoActHtml(r)}<button type="button" class="btn" id="ao-press-${id}" data-ao="toggle" data-id="${id}" aria-expanded="${open ? 'true' : 'false'}" aria-controls="ao-body-${id}"${aoHeld() ? ' disabled' : ''}>Settings</button><input type="checkbox" class="an-sw" role="switch" id="ao-sw-${id}" data-ao="on" data-id="${id}" aria-label="${esc(r.name)}"${r.on ? ' checked' : ''}${code === 'needs_board' ? ' disabled' : ''}>`, ` id="ao-ct-${id}"`);
  return `<div class="ac ao${open ? ' open' : ''}" id="ao-${id}" role="listitem" data-ao-row="${id}" data-state="${esc(code ?? '')}"${aoAt(open, i)}>
    ${aoTopHtml(r, { id: `ao-${id}`, letter: code === 'missing', link: true, under: aoSaidHtml(r) })}
    ${foot}
    ${open ? aoBodyHtml(r) : ''}
  </div>`;
}


/**
 * The section: Buildings' own (`.set-tool.set-buildings`, its head, its
 * fold), straight after Buildings in the browser's dialog and alone at
 * `?settings=1&section=addons` for the desktop app's tab, where it does not
 * fold because the tab is the fold. "Installed" and its cards first, then
 * the list's, then the box for a zip or a folder. Empty for a guest and for a board that
 * has no add-ons; a hidden place-holder until the board has answered, which
 * the first answer fills (aoDraw).
 */
function addonsSection() {
  if (!aoHere() || !ui.state || aoGuest() || ao.none) return '';
  if (ao.list === null) return '<div id="set-addons" hidden></div>';
  // In a browser it folds, with none added too: the public list is in it.
  const folds = SETTINGS_SECTION !== 'addons';
  const shut = folds && aoFolded();
  // One being added this moment is in the list still, whatever the board has already written.
  const rows = ao.list.filter((r) => !(ao.setup?.busy && ao.setup.at === 'list' && ao.setup.id === r.id));
  const n = rows.length;
  const s = ao.setup;
  // The foot of the screen: the box, or the setup of what it was given, as
  // an opened card. Away while "Add again…" is open in a card.
  const foot = s?.at === 'box' ? `<div class="ac-one" id="ao-own">${aoListRowHtml(s.k, { setup: s, details: false })}</div>`
    : s?.again || ao.again ? '' : `<div class="ao-foot" id="ao-foot">${aoBoxHtml()}</div>`;
  // With none installed the list has no heading of its own, and the search stands on the section's.
  const more = aoMoreHtml(n);
  // The tab of the app is named Add-ons already: with some installed its first heading is "Installed".
  const head = folds ? `<div class="set-bld-head">
          <button type="button" class="ibtn fold" id="ao-fold" data-ao="fold" aria-expanded="${shut ? 'false' : 'true'}" aria-controls="set-ao-body" title="${shut ? 'Show' : 'Hide'} the add-ons">${ICON.fold}</button>
          <h4 class="set-h" id="ao-h" data-ao="fold">Add-ons${n && shut ? ` <span class="muted bld-total">${n}</span>` : ''}</h4>${shut ? '' : aoListCheckHtml()}${n || shut ? '' : more.search}
        </div>` : n ? '' : aoHeadHtml('ao-h', 'Add-ons', 0, aoListCheckHtml() + more.search);
  // Under the button's heading: the first thing in the body, but in the app with some installed, where that heading is "Installed".
  const failed = aoFailedHtml();
  return `
    <div class="set-tool set-buildings set-addons${shut ? ' folded' : ''}" id="set-addons">
      <div>
        ${head}
        <div class="set-bld-body" id="set-ao-body"${shut ? ' hidden' : ''}>${folds || !n ? failed : ''}${n ? `<div class="am" id="ao-have">${aoHeadHtml('ao-have-h', 'Installed', n, folds ? '' : aoListCheckHtml())}${folds ? '' : failed}${aoGridHtml('ao-list', rows.map(aoRowHtml))}</div>` : ''}${more.html}${foot}${AO_LEARN}</div>
      </div>
    </div>`;
}
/** A heading of the section, on its own line; the search stands on it, at the right (SPEC 2). */
const aoHeadHtml = (id, text, n = 0, q = '') => `<div class="am-h"><h4 class="set-h" id="${id}">${text}${n ? ` <span class="muted bld-total">${n}</span>` : ''}</h4>${q}</div>`;
/** The last thing in the section, in every state of it (costmo, 2026-12-25): what add-ons can do, in the public repository's own words. */
const AO_LEARN = '<div class="ao-more"><a class="ac-det" id="ao-learn" href="https://github.com/appideasDOTcom/orchestratinator-add-ons" target="_blank" rel="noopener noreferrer">Learn more</a></div>';
/**
 * "Check now": the list read again at a press (costmo, 2026-12-25: "a link
 * or mechanism to manually refresh the list/check for updates"; the
 * designer's SPEC 2d). On the section's first heading line, whichever that
 * is. Its three words change in a fixed width. While it reads it is
 * aria-disabled and not disabled, so the focus stays on it.
 */
function aoListCheckHtml() {
  const c = ao.pub.check;
  const word = c === 'reading' ? 'Checking…' : c === 'done' ? 'Checked' : 'Check now';
  return `<button type="button" class="btn ao-check" id="ao-check" data-ao="al-check" title="Look for new add-ons and updates" aria-label="${word}, add-ons"${c === 'reading' ? ' aria-disabled="true"' : ''}${ao.setup?.busy ? ' disabled' : ''}>${word}</button>`;
}
/** A check that failed with cards on the screen: they stay, and the list's own words stand under the button's heading until the next press. */
const aoFailedHtml = () => (ao.pub.failed ? `<div class="al-line" id="al-failed"><span>${ao.pub.failed === 'list_invalid' ? "Can't read the list." : "Can't reach the list."}</span></div>` : '');

/**
 * Draw the section again, in place. What is being typed is left exactly as
 * it is, caret and undo with it: patchNode writes a field from its `value`
 * attribute, so the field with the focus is drawn with what it holds now,
 * and a secret's field, which never has that attribute, is marked
 * `data-typed` and is never written by a draw at all (patchNode). Only
 * aoSecretSave and a Replace put away empty one, and a setup's is put back
 * from the setup's own memory where a draw made its field anew.
 */
function aoDraw() {
  if (!(el.setDlg.open || SETTINGS_PAGE)) return;
  const sec = el.setBody.querySelector('#set-addons');
  if (!sec) return;
  const tpl = document.createElement('template');
  tpl.innerHTML = addonsSection().trim();
  const next = tpl.content.firstElementChild;
  if (!next) { sec.remove(); return; }
  const active = document.activeElement;
  if (active?.id && sec.contains(active) && active.matches('input.input:not([type="password"])')) {
    next.querySelector(`#${CSS.escape(active.id)}`)?.setAttribute('value', active.value);
  }
  // What was pressed keeps its height on the screen, whatever closed above it (SPEC 1).
  const held = ao.hold ? document.getElementById(ao.hold) : null;
  const from = held?.getBoundingClientRect().top;
  patchNode(sec, next);
  aoPlace(sec);
  aoWidth(sec);
  if (held?.isConnected) {
    const by = held.getBoundingClientRect().top - from;
    if (by) (SETTINGS_PAGE ? document.scrollingElement : el.setDlg).scrollTop += by;
  }
  ao.hold = null;
  if (ao.reveal && !sec.hidden) { ao.reveal = false; sec.scrollIntoView({ block: 'start' }); }
  if (ao.setup) for (const i of sec.querySelectorAll('[data-ao="su-secret"]')) { const v = ao.setup.secrets.get(i.dataset.key) ?? ''; if (i.value !== v) i.value = v; }
  if (ao.focus) {
    // Once: a control that is not there in this draw is not hunted for in later ones.
    const to = [ao.focus].flat().map((id) => document.getElementById(id)).find((x) => x && !x.disabled);
    ao.focus = null;
    to?.focus({ preventScroll: ao.show !== null });
  }
  if (ao.show) {
    // Brought into sight whole when it fits, by its top when it does not.
    const to = document.getElementById(ao.show);
    ao.show = null;
    const box = to?.closest('.ac') ?? to;
    if (box && !sec.hidden) box.scrollIntoView({ block: box.offsetHeight + 24 <= (SETTINGS_PAGE ? window.innerHeight : el.setDlg.clientHeight) ? 'nearest' : 'start' });
  }
  aoSight();
  aoSeen();
  aoWatch();
}

/** Read the list. Never for a guest; an answer older than a write is dropped. */
async function aoRead() {
  if (!aoHere() || !ui.state || aoGuest()) return;
  const n = ++ao.asked;
  ao.readAt = Date.now();
  // A setup open for one that keeps off shared floors: which those are now, since a guest may have come while it stood (SPEC 2e).
  const asks = ao.setup?.k?.shared_floors === false ? ao.setup : null;
  let res;
  let json = {};
  try {
    res = await fetch(`./api/addons${asks ? '?shared=1' : ''}`, { cache: 'no-store', signal: AbortSignal.timeout(POLL_TIMEOUT_MS) });
    json = await res.json().catch(() => ({}));
  } catch { return; }
  // Not this viewer's (a guest), or a board from before add-ons: no section.
  if (res.status === 403 || res.status === 404) { ao.none = true; ao.list = null; aoDraw(); return; }
  if (!res.ok || !Array.isArray(json.addons) || n <= ao.written) return;
  const first = ao.list === null;
  ao.none = false;
  // One that was removed is back in the list, as it would be added now: the page's copy has it as one to replace.
  if (ao.list?.some((r) => !json.addons.some((x) => x.id === r.id))) ao.pub.seen = false;
  ao.list = json.addons;
  ao.canAdd = Array.isArray(json.can_add) ? json.can_add : [];
  if (asks && ao.setup === asks && Array.isArray(json.floors_shared)) asks.k = { ...asks.k, floors_shared: json.floors_shared };
  aoNote();
  if (!ao.opened) { ao.opened = true; aoOpenNeedy(); }
  // With none that can take one, and for a setup's Host, the rest of them are asked for too.
  if (ao.known !== null && (!ao.canAdd.length || ao.setup)) aoHosts();
  // The section's place is drawn with the rest of Settings: one that was drawn before there was a list has none.
  if (first && !el.setBody.querySelector('#set-addons') && (el.setDlg.open || SETTINGS_PAGE) && !set.backup && !set.restored) renderSettings();
  aoDraw();
}

/**
 * A card whose state asks for something inside it (a needed setting, a
 * refused key, the floors) opens by itself the next time Settings is opened
 * (SPEC 4): the first such card, or the one Settings was opened for (a
 * view's own Open Settings names its add-on). One whose action is a button
 * stays closed: the button is in its foot.
 *
 * Its field takes the focus only when the person came for add-ons: from a
 * view's own Open Settings or the Add-ons popout's "Manage in Settings"
 * (ao.came), or on the app's own tab. Opened from ⚙, the row is open and the
 * focus and the scroll are left where they were: a focus moves the page to
 * it, and somebody who came to change Auto-refresh was carried down to
 * Add-ons.
 */
function aoOpenNeedy() {
  if (ao.setup || ao.again) return;
  const wanted = ao.want ? aoRow(ao.want) : null;
  ao.want = null;
  // One that works and is on no floor (`needs_floor`) is in need too, last:
  // any row whose state asks for something opens before it. It has no
  // field to focus (aoFieldFor), so the focus goes nowhere.
  const r = wanted ?? (ao.list ?? []).find((x) => ['needs_setting', 'refused'].includes(x.state?.code))
    ?? (ao.list ?? []).find((x) => x.needs_floor === true);
  if (!r) return;
  ao.open = r.id;
  ao.confirm = null;
  aoOffer();
  if (ao.came || SETTINGS_SECTION === 'addons') ao.focus = aoFieldFor(r);
}

/** Settings has come on screen: the list is read, and a row that needs something opens once. */
function aoShown() {
  if (!aoHere()) return;
  ao.opened = false;
  ao.confirm = null;
  ao.replacing.clear();
  ao.offered.clear();
  ao.notes.clear();
  ao.typed.clear();
  ao.heard.clear();
  aoLeave();
  ao.box = null;
  ao.gone = null;
  ao.fresh = null;
  ao.pub.seen = false;
  // The app loads this tab before it is looked at. What the board has of the
  // list is drawn there and then: drawn when it was seen, the page stood
  // without its list for a moment, and the app's window, which is as high as
  // the page, went down and up again (desktop's walk, 0.20).
  if (SETTINGS_SECTION === 'addons' && document.hidden && ui.state && !aoGuest()) aoListHeld().then(aoRead); else aoRead();
}

/**
 * The settings page is on screen again (the app's pane uncovered, its window
 * back from behind another). With a row or a setup open, the
 * person was in the middle of something: they went to fetch a token and
 * came back. So the list is read again and nothing else is touched: the row
 * stays open, what was typed stays, the focus is not moved, and a line under
 * a field stays. It was aoShown, which opened the first row in need over the
 * one they had come for and put away what they had typed (desktop's walk,
 * 0.20). Only with no row open does the first in need open by itself, as
 * when Settings is first shown. The row the address named is not asked for
 * again: this page may outlive the visit it was loaded for.
 */
function aoBack() {
  if (!aoHere()) return;
  if (ao.setup || ao.again || (ao.open && aoRow(ao.open))) { aoWatch(); aoRead(); return; }
  aoShown();
}

/**
 * The clock, running only while the section is on screen with rows in it, a
 * setup open, or no computer that can take one: "Checking…" appears after a
 * second, and a state the host changes (a check that ends, a computer that
 * comes back) is read without a press. Every 3 s while something is
 * unsettled, every 10 s otherwise.
 */
function aoWatch() {
  const want = aoOnScreen() && ao.list !== null && (ao.list.length > 0 || !!ao.setup || (ao.known !== null && !ao.canAdd.length));
  if (want && !aoTimer) aoTimer = setInterval(aoBeat, 1000);
  else if (!want && aoTimer) { clearInterval(aoTimer); aoTimer = null; }
}
function aoBeat() {
  if (!aoOnScreen()) { aoWatch(); return; }
  aoDraw();
  const calm = ao.canAdd.length > 0 && !(ao.setup && aoHostLine(ao.setup.hostId)) && (ao.list ?? []).every((r) => ['ok', 'off', 'needs_board'].includes(r.state?.code));
  if (Date.now() - ao.readAt >= (calm ? 10_000 : 3000)) aoRead();
}

/**
 * What is said of a change the board did not take (SPEC 4a, "under the
 * field, on a save"): one line, with the computer's own name. A computer
 * that did not answer is never "Not saved", because it may still take the
 * value late, and the board keeps a late answer.
 */
function aoNotTaken(got, r, body) {
  const code = got.json?.code;
  const c = got.json?.computer ?? r.computer;
  if (code === 'addon_host_silent') return `${c} didn't answer. Try again.`;
  if (code === 'no_host') return `Not saved. ${c} isn't connected.`;
  if (code === 'host_old') return `Not saved. ${c} needs an update.`;
  if (code === 'addon_host_cannot') return `Not saved. ${c} can't run add-ons.`;
  if (code === 'bad_request') {
    // "That value can't be used" is for a setting. A floor the board no
    // longer has is said as that; any other refusal of a switch or a floor
    // has no better word than to try again.
    if (!body.settings) return body.floors !== undefined && got.json.field === 'floors' ? 'Not saved. That floor is gone.' : 'Not saved. Try again.';
    const v = Object.values(body.settings)[0];
    return typeof v === 'string' && [...v].length > 500 ? 'Not saved. 500 characters at most.' : "Not saved. That value can't be used.";
  }
  return 'Not saved. Try again.';
}

/**
 * Change one add-on: the switch, its floors, a setting. `apply` draws the
 * change at once on the row this page holds; the board's answer is the row
 * as it now is, taken when no later change of the same row is still out.
 *
 * Not taken, the row goes back to what it was before the changes still out,
 * and one line says so (aoNotTaken): under the field for a setting (`key`),
 * else on the row. A secret's field is empty again by then, so that line is
 * the only sign its value was not kept.
 */
async function aoSet(id, body, apply = null, { key = null } = {}) {
  const r = aoRow(id);
  if (!r) return null;
  const nk = key === null ? id : `${id}\n${key}`;
  // What the field held as this save left: an earlier save of the same field,
  // answered late, must not put away what was typed since.
  const typed = ao.typed.get(nk);
  ao.notes.delete(nk);
  if (!ao.pending.get(id)) ao.snap.set(id, JSON.parse(JSON.stringify(r)));
  if (apply) apply(r);
  ao.written = ++ao.asked;
  ao.pending.set(id, (ao.pending.get(id) ?? 0) + 1);
  aoNote();
  aoDraw();
  const got = await aoPost('set', { id, ...body });
  ao.pending.set(id, ao.pending.get(id) - 1);
  ao.written = ao.asked;
  const last = !ao.pending.get(id);
  if (got.ok && got.json.id === id) {
    if (last && ao.list) ao.list = ao.list.map((x) => (x.id === id ? got.json : x));
    if (key !== null && ao.typed.get(nk) === typed) ao.typed.delete(nk);
    aoTell(id);
  } else if (got.status === 404 && ao.list) ao.list = ao.list.filter((x) => x.id !== id);
  else {
    ao.notes.set(nk, aoNotTaken(got, r, body));
    if (last) {
      const was = ao.snap.get(id);
      if (was && ao.list) ao.list = ao.list.map((x) => (x.id === id ? was : x));
      aoRead();
    }
    // A floor that is gone: the list of floors on this page is older than
    // the board's, so it is read again and the ticks are drawn from it.
    if (body.floors !== undefined && got.json?.code === 'bad_request') tick();
  }
  if (last) ao.snap.delete(id);
  aoNote();
  aoDraw();
  return got.ok ? got.json : null;
}

/** A row's floors, changed by one box. "All floors" off leaves every floor ticked, each now the person's to untick. */
function aoFloorChange(box) {
  const r = aoRow(box.dataset.id);
  if (!r) return;
  if (box.dataset.ao === 'row-all') {
    // The ones that were ticked on the screen: one that is shared was not.
    const shared = aoShared(r);
    const floors = box.checked ? 'all' : aoBoardFloors().map((f) => f.id).filter((f) => !shared.has(f));
    aoSet(r.id, { floors }, (x) => { x.all_floors = box.checked; if (!box.checked) x.floors = floors; });
    return;
  }
  // The ones it has that this list does not show (a floor put away) stay as they are.
  const floors = (r.floors ?? []).filter((f) => f !== box.dataset.floor);
  if (box.checked) floors.push(box.dataset.floor);
  aoSet(r.id, { floors }, (x) => { x.all_floors = false; x.floors = floors; });
}

/** A plain setting, saved on leaving its field. Empty is "not set". */
function aoFieldChange(box) {
  const r = aoRow(box.dataset.id);
  const s = r?.settings?.find((x) => x.key === box.dataset.key);
  if (!s || s.sensitive) return;
  let value;
  if (box.dataset.ao === 'bool') value = box.checked;
  else if (box.dataset.ao === 'number') value = box.value.trim() === '' || !Number.isFinite(Number(box.value)) ? null : Number(box.value);
  else value = box.value === '' ? null : box.value;
  // A typed field keeps what was typed if the save is not taken (SPEC 4a); a box or a choice goes back.
  if (box.dataset.ao === 'text' || box.dataset.ao === 'number') ao.typed.set(`${r.id}\n${s.key}`, box.value);
  aoSet(r.id, { settings: { [s.key]: value } }, (x) => { const f = x.settings?.find((y) => y.key === s.key); if (f) { f.value = value; f.set = value !== null; } }, { key: s.key });
}

/**
 * Save a secret. The field is emptied as its value is read, before the
 * request leaves: from the press on, the key is in the request and nowhere
 * on the page. Nothing is kept here to put back if the board says no, so a
 * Save that is not taken leaves an empty field, and the line under it
 * (aoNotTaken) is the only thing that says so.
 */
async function aoSecretSave(id, key) {
  const rk = `${id}\n${key}`;
  const input = document.getElementById(`ao-in-${id}-${key}`);
  if (!input || ao.busy.has(rk)) return;
  const value = input.value;
  if (!value) return;
  input.value = '';
  ao.busy.add(rk);
  if (document.activeElement === input) input.blur();
  const row = await aoSet(id, { settings: { [key]: value } }, null, { key });
  ao.busy.delete(rk);
  if (row) {
    // The board answers with the row even when the computer's store would
    // not keep the key. On a first save the field still says it is not set;
    // on a replacement the earlier value is still kept, `set` is still true,
    // and `unsaved` is the only sign (contract, POST /api/addons/set). Either
    // way the field stays, empty, and this line under it says why.
    const kept = (row.settings ?? []).find((x) => x.key === key)?.set === true && !(Array.isArray(row.unsaved) && row.unsaved.includes(key));
    if (kept) { ao.replacing.delete(rk); ao.offered.delete(rk); aoOffer(); } else ao.notes.set(rk, 'Not saved. Try again.');
  }
  aoDraw();
}

async function aoCheck(id) {
  if (ao.busy.has(id)) return;
  ao.busy.add(id);
  aoDraw();
  const got = await aoPost('check', { id });
  ao.busy.delete(id);
  const r = aoRow(id);
  if (got.ok && got.json.state && r) { r.state = got.json.state; ao.written = ao.asked; aoTell(id); }
  // Its computer did not answer: said beside the button. One that turns out
  // to be away or too old is answered with that state, and the row's own
  // line says it, so nothing more is said here.
  else if (got.json?.code === 'addon_host_silent' && r) ao.notes.set(`${id}\n\ncheck`, `${r.computer} didn't answer. Try again.`);
  // Failed some other way (the board's own fault, or the board not reached): the same place (designer, 19467).
  else if (!got.ok && r) ao.notes.set(`${id}\n\ncheck`, "That didn't work. Try again.");
  aoNote();
  aoDraw();
}

/**
 * Sign in, and Sign in again: the add-on's computer opens the service's own
 * page in its browser. What comes of it is on the row, whichever way it
 * went, so all that is said here is that the press was not taken.
 */
async function aoSignIn(id) {
  const key = `${id}\n\nsignin`;
  if (ao.busy.has(key)) return;
  ao.busy.add(key);
  aoDraw();
  const got = await aoPost('signin', { id });
  ao.busy.delete(key);
  // The same thing going wrong again is said again.
  ao.heard.delete(id);
  const r = aoRow(id);
  if (got.ok && got.json.id) aoRowIn(got.json);
  else if (got.json?.code === 'addon_host_silent' && r) ao.notes.set(key, `${r.computer} didn't answer. Try again.`);
  // One that turns out to be away or too old says so in its own line.
  else if (['no_host', 'host_old'].includes(got.json?.code)) aoRead();
  else if (!got.ok && r) ao.notes.set(key, "That didn't work. Try again.");
  aoDraw();
}

async function aoRemove(id) {
  if (ao.busy.has(id)) return;
  ao.busy.add(id);
  aoDraw();
  const got = await aoPost('remove', { id });
  ao.busy.delete(id);
  if (got.ok || got.status === 404) {
    ao.written = ao.asked;
    ao.list = (ao.list ?? []).filter((r) => r.id !== id);
    ao.pub.seen = false;
    for (const k of [...ao.replacing]) if (k.startsWith(`${id}\n`)) ao.replacing.delete(k);
    aoTell(id);
  } else {
    // The board removes without waiting for the computer, so only the board
    // can fail it: said in the question's place, which stays with its buttons.
    ao.notes.set(`${id}\n\nremove`, 'Not removed. Try again.');
  }
  aoNote();
  aoDraw();
}

/** Check for updates, from a row or a refusal: the app's own check in the app, the page's in a browser. */
function aoUpdate(btn) {
  if (IN_APP) { askApp('settings=general&check=1'); return; }
  if (ui.state?.update) updateAction('checknow', btn);
}

/* ---------- add-ons: the public list ---------- */

/*
 * The list is part of the screen: no press opens it (costmo, 2026-12-25).
 * The board reads it off GitHub when this page asks, so the page asks only
 * when somebody is looking at it: the app's tab on screen, or the browser's
 * section unfolded and scrolled into view (aoSight). Once for each showing
 * of Settings, never on a clock, never because Settings was opened for
 * something else, and never by the app's page loaded ahead and hidden.
 *
 * It holds only what is not added. An added one is a row above, and what
 * the list has newer for it is said there (`update` on the row).
 */

const aoOrder = (list) => [...list].sort((x, y) => String(x.name ?? '').localeCompare(String(y.name ?? ''), undefined, { sensitivity: 'base' }));

/** Watch the list's place for coming into sight. The place is a new element after each opening of Settings, and is not in sight until the browser says so. */
let aoEye = null;
let aoEyed = null;
function aoSight() {
  const at = el.setBody.querySelector('#ao-more');
  if (at === aoEyed) return;
  aoEye ??= new IntersectionObserver((seen) => {
    const last = seen.filter((s) => s.target === aoEyed).at(-1);
    if (!last) return;
    ao.inView = last.isIntersecting;
    aoSeen();
  });
  if (aoEyed) aoEye.unobserve(aoEyed);
  aoEyed = at;
  ao.inView = false;
  if (at) aoEye.observe(at);
}
/** The list is being looked at: read it, once for this showing. An open setup is left alone: it holds its own copy of what it shows. */
function aoSeen() {
  if (!ao.inView || !aoOnScreen() || ao.list === null || ao.pub.seen || (SETTINGS_SECTION !== 'addons' && aoFolded())) return;
  if (ao.setup) return;
  ao.pub.seen = true;
  aoListRead();
  aoHosts();
}

/** How long the list is waited for: the board's own limit on GitHub is 10 s (LIST_WAIT_MS, src/addon-list.js). */
const AO_LIST_MS = 15_000;
/** Ask the board for the list: `{ list }`, or `{ code }` when it has none to give. `held`: only the copy it has, which asks GitHub nothing. */
async function aoListFetch({ held = false, fresh = false } = {}) {
  try {
    const res = await fetch(`./api/addons/list${held ? '?held=1' : fresh ? '?fresh=1' : ''}`, { cache: 'no-store', signal: AbortSignal.timeout(AO_LIST_MS) });
    const json = await res.json().catch(() => null);
    if (res.ok && Array.isArray(json?.list)) return { list: json.list };
    return { code: json?.code === 'list_invalid' ? 'list_invalid' : 'list_unreachable' };
  } catch { return { code: 'list_unreachable' }; }
}
function aoListPut(got) {
  // A read that worked: a check's "Can't reach the list." is no longer so.
  if (got.list) { ao.pub.state = 'ok'; ao.pub.failed = null; ao.pub.list = aoOrder(got.list); } else { ao.pub.state = got.code === 'list_invalid' ? 'invalid' : 'unreachable'; ao.pub.list = []; }
}
/** The board's own copy of the list, for a page nobody sees yet. It is not a read of it (`seen` stays false), so being seen asks as ever, and with none there is nothing to draw. */
async function aoListHeld() {
  const seq = ao.pub.seq;
  const got = await aoListFetch({ held: true });
  if (got.list && ao.pub.seq === seq) aoListPut(got);
}
/** Read the list. Rows that are drawn stay until the new ones come; with none, nothing is drawn for 400 ms and then the quiet spinner. */
async function aoListRead() {
  const p = ao.pub;
  const seq = ++p.seq;
  if (p.state !== 'ok') {
    p.state = 'reading';
    p.slow = false;
    setTimeout(() => { if (p.seq === seq && p.state === 'reading') { p.slow = true; aoDraw(); } }, 400);
  }
  aoDraw();
  const got = await aoListFetch();
  if (p.seq !== seq) return;
  aoListPut(got);
  aoDraw();
}
/**
 * The press of "Check now": the list past the ten minutes the board keeps
 * it, then the installed ones, whose "Update available" comes from that
 * read, then one draw. Cards on the screen stay through it and through a
 * failure: only a list that was never read has the list's own states.
 */
const AO_CHECK_MS = { least: 400, said: 2000 };
async function aoListCheck() {
  const p = ao.pub;
  if (p.check === 'reading' || ao.setup?.busy) return;
  const had = p.state === 'ok';
  const seq = ++p.seq;
  // An earlier check's "Checked" would end this one's early.
  clearTimeout(p.said);
  p.check = 'reading';
  p.failed = null;
  p.seen = true;
  if (!had) { p.state = 'reading'; p.slow = false; setTimeout(() => { if (p.seq === seq && p.state === 'reading') { p.slow = true; aoDraw(); } }, 400); }
  ao.hold = 'ao-check';
  aoDraw();
  const [got] = await Promise.all([aoListFetch({ fresh: true }), new Promise((ok) => { setTimeout(ok, AO_CHECK_MS.least); })]);
  // Something else read the list meanwhile (an add that found it gone): its answer is the newer one.
  if (p.seq !== seq) { p.check = null; aoDraw(); return; }
  if (got.list || !had) aoListPut(got); else p.failed = got.code;
  p.check = got.list ? 'done' : null;
  if (got.list) {
    await aoRead();
    p.said = setTimeout(() => { if (p.check === 'done') { p.check = null; aoDraw(); } }, AO_CHECK_MS.said);
  }
  aoHosts();
  aoDraw();
}

/**
 * The owner's computers, here or away, for the setup's Host and for why
 * nothing can be added now: the board's own list names only those that can
 * take one (`can_add`).
 */
async function aoHosts() {
  try {
    const res = await fetch('./api/floor/folders');
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !Array.isArray(json.hosts)) return;
    ao.known = json.hosts.map((h) => ({ host_id: h.host_id, name: h.name, live: h.live === true }));
  } catch { return; }
  aoWatch();
  aoDraw();
}
/** Every computer an add-on could be put on, by name: those that can take one now, and the rest. */
function aoHostList() {
  const out = new Map();
  for (const h of ao.known ?? []) out.set(h.host_id, h.name);
  for (const h of ao.canAdd) out.set(h.host_id, h.name);
  return [...out].map(([host_id, name]) => ({ host_id, name }));
}
const aoCanTake = (hostId) => ao.canAdd.some((h) => h.host_id === hostId);
/** Why a computer cannot take an add-on now (SPEC 4a), or null when it can. `old` names one whose line is that it needs an update. */
function aoHostLine(hostId) {
  if (aoCanTake(hostId)) return null;
  const h = (ao.known ?? []).find((x) => x.host_id === hostId);
  const name = h?.name ?? (ao.list ?? []).find((r) => r.host_id === hostId)?.computer ?? null;
  if (!name) return ao.known === null ? { text: '', old: null } : { text: 'No computer is connected.', old: null };
  // Here and not able to take one is a computer from before add-ons; not here is only away.
  return h?.live ? { text: `${name} needs an update.`, old: name } : { text: `${name} isn't connected.`, old: null };
}
/** With no computer that can take one: a line for each over the rows. None while the page has not heard of them yet. */
function aoCannot() {
  if (ao.canAdd.length || ao.known === null) return [];
  if (!ao.known.length) return [{ text: 'No computer is connected.', old: null }];
  return ao.known.map((h) => (h.live ? { text: `${h.name} needs an update.`, old: h.name } : { text: `Waiting for ${h.name}`, old: null }));
}
const aoCheckLink = (id) => (IN_APP || ui.state?.update ? `<button type="button" class="al-link" id="${id}" data-ao="update">Check for updates</button>` : '');
/** The check beside "<computer> needs an update.", only where it would update that computer (aoUpdatesThat). */
const aoCheckFor = (line, id) => (line?.old && aoUpdatesThat({ computer: line.old }) ? aoCheckLink(id) : '');

/** Everything a person gives with is held: an add is on its way. */
const aoHeld = () => !!ao.setup?.busy;


/** One card of the list (SPEC 2), or what came from a zip or a folder; and, opened, its setup. `i`: its place in the grid, null outside one. */
function aoListRowHtml(e, { setup = null, details = true, i = null } = {}) {
  const id = esc(e.id);
  const link = details ? `<a class="ac-det" id="al-det-${id}" href="${esc(e.page ?? '')}" target="_blank" rel="noopener noreferrer">Details</a>` : '';
  const get = !e.needs && ao.canAdd.length ? `<button type="button" class="btn" id="al-get-${id}" data-ao="al-get" data-id="${id}"${aoHeld() ? ' disabled' : ''}>Add</button>` : '';
  const under = !setup && e.needs ? `<div class="ac-say al-under" id="al-needs-${id}"><span>Needs Orchestratinator ${esc(aoVer(e.needs))}</span>${aoCheckLink(`al-upd-${id}`)}</div>` : '';
  return `<div class="ac al-row${setup ? ' open' : ''}" id="${details ? 'al-row' : 'ab-row'}-${id}" role="listitem"${i === null ? '' : aoAt(!!setup, i)}>
      ${aoTopHtml(e, { id: `al-${id}`, sum: e.description ?? '', under })}
      ${setup ? aoSetupHtml(setup, { details: link }) : aoFootHtml(link, get)}
    </div>`;
}

/**
 * The list, under the installed ones: its heading and search, why nothing
 * can be added, and the cards or the list's own state. `html`, and `search`
 * for the section's own heading, which it stands on with none installed.
 *
 * The cards are the featured ones. While something that is not installed is
 * not featured the search is there, however few the cards, and finds in all
 * of them (SPEC 2, "Featured"). An older board says nothing of it: all are.
 */
function aoMoreHtml(n) {
  const p = ao.pub;
  const s = ao.setup?.at === 'list' ? ao.setup : null;
  const added = new Set(ao.list.map((r) => r.id));
  // One being added this moment stays here until it is: the board's row for it may be read a beat before its answer.
  const rest = p.list.filter((e) => !added.has(e.id) || (s?.busy && s.id === e.id)).map((e) => (s?.id === e.id ? s.k : e));
  const gone = ao.gone ? `<div class="al-line" id="al-gone"><span>${esc(ao.gone)}</span></div>` : '';
  // Everything in the list is installed: neither the heading nor a line.
  if (p.state === 'ok' && !rest.length && n) return { html: `<div class="am none" id="ao-more">${gone}</div>`, search: '' };
  const few = rest.some((e) => e.featured === false);
  const front = rest.filter((e) => e.featured !== false || e.id === s?.id);
  const search = p.state === 'ok' && (few || front.length > 8)
    ? `<input class="input" type="search" id="al-q" data-ao="al-q" placeholder="${few ? 'search all add-ons…' : 'search…'}" aria-label="Search add-ons" value="${esc(p.q)}" autocomplete="off" spellcheck="false" maxlength="80">` : '';
  let rows = '';
  let lines = '';
  if (p.state === 'none' || p.state === 'reading') rows = `<div class="al-state" id="al-state" data-state="reading">${p.state === 'reading' && p.slow ? '<span class="pspin" aria-hidden="true"></span>' : ''}</div>`;
  else if (p.state !== 'ok') rows = `<div class="al-state" id="al-state" data-state="${p.state}"><span>${p.state === 'invalid' ? "Can't read the list." : "Can't reach the list."}</span><button type="button" class="btn" id="al-again" data-ao="al-again">Try again</button></div>`;
  else if (!rest.length) rows = '<div class="al-state" id="al-state" data-state="empty"><span>The list is empty.</span></div>';
  else {
    const q = search ? p.q.trim().toLowerCase() : '';
    // An open setup stays whatever is searched for: it holds what somebody typed.
    const shown = q ? rest.filter((e) => e.id === s?.id || `${e.name ?? ''}\n${e.author?.name ?? ''}\n${e.description ?? ''}`.toLowerCase().includes(q)) : front;
    if (shown.length) rows = aoGridHtml('al-rows', shown.map((e, i) => aoListRowHtml(e, { setup: s?.id === e.id ? s : null, i })));
    // Every featured one installed, and others there: only the search says so.
    else if (q) rows = '<div class="al-state" id="al-state" data-state="nomatch"><span>Nothing matches.</span></div>';
    lines = aoCannot().map((l, i) => `<div class="al-line" id="al-cannot-${i}"><span>${esc(l.text)}</span>${aoCheckFor(l, `al-cannot-upd-${i}`)}</div>`).join('');
  }
  return {
    html: `<div class="am${n ? '' : ' first'}" id="ao-more">${n ? aoHeadHtml('ao-more-h', 'More add-ons', 0, search) : ''}${lines}${gone}${rows}</div>`,
    search: n ? '' : search,
  };
}

/* ---------- add-ons: the setup ---------- */

/*
 * Adding is one step (costmo, 2026-12-25): Add opens the row where it
 * stands, with what the add-on does, its computer, its settings and its
 * floors, and one press sends all of it. Nothing is downloaded before that
 * press. `ao.setup` is the one that is open; it stands in the list (`at:
 * 'list'`), in the box's place for a zip or a folder ('box'), or in an
 * added row for its update and for "Add again…" ('row').
 *
 * - k: what is drawn, in the board's one shape for a listed add-on and for
 *   a file. A setup keeps its own copy, so the list being read again never
 *   changes what somebody is agreeing to.
 * - was: the lines already agreed to, against which "New" is marked.
 * - vals: the plain settings as typed, by key. Drawn into the fields, so a
 *   redraw keeps them; kept in ao.kept when something else is opened.
 * - secrets: what was typed into a secret's field. Only here and in the
 *   field: never in the markup, never kept, and gone with the setup.
 * - sent: a file's own bytes as they were sent, to send again when the
 *   board no longer holds them.
 */
const aoKeptKey = (s) => `${s.at}\n${s.id}`;

function aoSetupOpen({ at, id, k, was = null, word = 'Add', file = null, sent = null, again = false }) {
  aoLeave();
  const s = { at, id, k, was, word, file, sent, again, hostId: null, vals: new Map(), secrets: new Map(), replacing: new Set(), all: false, floors: new Set(), busy: false, note: null, stop: null };
  const r = word === 'Add' ? null : aoRow(id);
  // Nothing is ticked beforehand on a new one: this gives somebody else's
  // tools to agents that can act on this computer. One that is replaced
  // has the floors it has.
  if (r) { s.all = r.all_floors === true; s.floors = new Set(r.floors ?? []); s.hostId = r.host_id; }
  const kept = ao.kept.get(aoKeptKey(s));
  if (kept) { s.vals = new Map(kept.vals); s.all = kept.all; s.floors = new Set(kept.floors); if (at !== 'row') s.hostId = kept.hostId; }
  ao.setup = s;
  if (at !== 'row') ao.was = null; else if (ao.open !== id) ao.was = id;
  ao.open = at === 'row' ? id : null;
  ao.confirm = null;
  aoSetupHost(s);
  ao.focus = aoSetupFocus(s);
  ao.show = 'as';
  aoHosts();
  aoDraw();
}

/**
 * What is open closes, because something else is opened or the person said
 * Cancel (`cancel`). Plain values and ticks are kept until Settings closes,
 * except on Cancel; a secret is dropped either way, from memory and from
 * its field.
 */
function aoLeave({ cancel = false } = {}) {
  const s = ao.setup;
  ao.again = null;
  ao.sending = null;
  ao.over = false;
  if (!s) return;
  if (cancel) ao.kept.delete(aoKeptKey(s)); else ao.kept.set(aoKeptKey(s), { vals: new Map(s.vals), all: s.all, floors: new Set(s.floors), hostId: s.hostId });
  for (const i of el.setBody.querySelectorAll('#as input[type="password"]')) i.value = '';
  s.secrets.clear();
  s.stop?.abort();
  ao.setup = null;
}

/** Cancel, or Escape: the setup or the row's box closes, and the control that opened it has the focus. */
function aoCancel() {
  const s = ao.setup;
  const back = s?.at === 'list' ? `al-get-${s.id}` : s?.at === 'box' ? 'ao-zip' : [`ao-update-${s?.id}`, `ao-again-${s?.id ?? ao.again}`];
  const busy = !!s?.busy;
  const id = s?.at === 'row' ? s.id : ao.again;
  aoLeave({ cancel: true });
  // Everything is back where it was: a card its Update or "Add again…" opened is closed.
  if (id && ao.was === id) ao.open = null;
  ao.was = null;
  ao.focus = back;
  aoDraw();
  // Stopped while it was being added: whether it was is the board's word, so its rows are read.
  if (busy) aoRead();
}

/** The computer a setup is for. Chosen once, and then the person's: it does not change under what they are agreeing to when a computer comes or goes. */
function aoSetupHost(s) {
  s.hostId ??= (ao.canAdd.find((h) => aoThisComputer(h.name, h.host_id)) ?? ao.canAdd[0] ?? ao.known?.[0])?.host_id ?? null;
  return s.hostId;
}
/** An update goes to the computer the add-on is on, and so does what is added again: nothing to choose. */
const aoSetupHosts = (s) => (s.at === 'row' ? [] : aoHostList());
/** The settings a setup draws: all of them; for an update, those the new version adds. */
function aoSetupSettings(s) {
  if (s.word !== 'Update') return s.k.settings ?? [];
  const had = new Set((aoRow(s.id)?.settings ?? []).map((x) => x.key));
  return (s.k.settings ?? []).filter((x) => !had.has(x.key));
}
const aoSetupFloored = (s) => s.word !== 'Update' && (s.k.asks_floors ?? aoFloored(s.k)) === true;
/** Whether the Floors list is drawn: with one floor it is not, and that floor is used (SPEC 2a), unless it is one the add-on stays off (2e). */
const aoSetupChooses = (s) => { const all = aoBoardFloors(); return aoSetupFloored(s) && (all.length >= 2 || (all.length === 1 && aoShared(s.k).has(all[0].id))); };
/** What is sent for floors: undefined for nothing to say, null while there are floors to choose and none is ticked. */
function aoSetupFloors(s) {
  if (!aoSetupFloored(s)) return undefined;
  const all = aoBoardFloors();
  if (s.all) return 'all';
  // The ones it has that this list does not show (a floor put away) stay as they are.
  const shared = aoShared(s.k);
  const live = all.filter((f) => s.floors.has(f.id) && !shared.has(f.id));
  if (all.length < 2 && !all.some((f) => shared.has(f.id))) {
    if (s.word !== 'Add' && live.length === all.length) return undefined;
    return all.map((f) => f.id);
  }
  return live.length ? [...s.floors].filter((f) => live.some((x) => x.id === f) || s.word !== 'Add') : null;
}
/** A plain setting's value as the setup has it: what was typed, else what the board says. */
const aoSetupVal = (s, f) => (s.vals.has(f.key) ? s.vals.get(f.key) : f.value);
/** Whether a setting has nothing in it yet. */
function aoSetupEmpty(s, f) {
  if (f.sensitive) return !(s.secrets.get(f.key) || (f.set && !s.replacing.has(f.key)));
  const v = aoSetupVal(s, f);
  return v === null || v === undefined || v === '';
}
/** What is sent for settings: only what was typed, each as /set takes it. An empty one that was never filled in is not sent. */
function aoSetupValues(s) {
  const out = {};
  for (const f of aoSetupSettings(s)) {
    if (f.sensitive) { const v = s.secrets.get(f.key); if (v && !(f.set && !s.replacing.has(f.key))) out[f.key] = v; continue; }
    if (!s.vals.has(f.key)) continue;
    const v = s.vals.get(f.key);
    const n = f.type === 'number' ? (String(v ?? '').trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v)) : v === '' ? null : v;
    if (n === null && !f.set && (f.value === null || f.value === undefined)) continue;
    out[f.key] = n;
  }
  return out;
}

/** Whether its one press signs in too: a new one of that kind, or an update that makes it one. What is only replaced keeps the sign-in it has, or says "Not signed in". */
const aoSetupSigns = (s) => s.k.signin === true && aoCanSign() && (s.word === 'Add' || (s.word === 'Update' && !aoRow(s.id)?.signin));
/** Where the focus goes when a setup opens: the first empty required setting, else the first floor, else its button (SPEC 2a). */
function aoSetupFocus(s) {
  const need = aoSetupSettings(s).find((f) => f.required && aoSetupEmpty(s, f));
  if (need) return `as-in-${need.key}`;
  if (aoSetupChooses(s)) { const shared = aoShared(s.k), i = aoBoardFloors().findIndex((f) => !shared.has(f.id)); return s.all || i < 0 ? 'as-fl-all' : `as-fl-${i}`; }
  return 'as-add';
}

/** One setting in a setup: the row's own field, with no Save, because Add saves it. */
function aoSetupField(s, f) {
  const key = esc(f.key);
  const held = s.busy ? ' disabled' : '';
  const tip = f.description ? ` title="${esc(f.description)}"` : '';
  let ctl;
  if (f.sensitive && f.set && !s.replacing.has(f.key)) {
    ctl = `<span class="muted ao-saved" id="as-saved-${key}">Saved</span><button type="button" class="btn" id="as-rep-${key}" data-ao="su-replace" data-key="${key}"${held}>Replace</button>`;
  } else if (f.sensitive) {
    ctl = `<input class="input" type="password" id="as-in-${key}" data-ao="su-secret" data-typed data-key="${key}" autocomplete="off" spellcheck="false" aria-label="${esc(f.title)}"${tip}${f.required ? '' : ' placeholder="Optional"'}${held}>${f.set ? `<button type="button" class="ibtn" id="as-no-${key}" data-ao="su-keep" data-key="${key}" title="Cancel" aria-label="Cancel"${held}>${ICON.close}</button>` : ''}`;
  }
  const help = aoHelpHtml(f, `as-help-${key}`);
  const as = { fid: `as-in-${key}`, at: `data-key="${key}"`, pre: 'su-', value: aoSetupVal(s, f), held };
  if (f.type === 'boolean') return `<div class="ao-f" id="as-f-${key}">${aoYesHtml(f, as)}${help ? `<div>${help}</div>` : ''}</div>`;
  ctl ??= aoPlainHtml(f, as);
  return `<div class="ao-f" id="as-f-${key}"><label for="as-in-${key}"${tip}>${esc(f.title)}</label><div><div class="ao-c">${ctl}</div>${help}</div></div>`;
}

/**
 * The setup, inside the opened card: what it does, its computer and its
 * floors at the left, its settings at the right, then the version, Cancel
 * and Add (SPEC 1, 2a). In a card of the list, and in the box's place,
 * that last line is the card's foot; in an installed one the foot stays
 * where it was, and the line is the last inside.
 */
function aoSetupHtml(s, { details = '' } = {}) {
  const k = s.k;
  const hostId = aoSetupHost(s);
  const hosts = aoSetupHosts(s);
  const name = aoHostList().find((h) => h.host_id === hostId)?.name ?? aoRow(s.id)?.computer ?? null;
  const cannot = aoHostLine(hostId);
  const held = s.busy ? ' disabled' : '';
  const line = (l, id, cls = 'as-say') => (l?.text ? `<div class="${cls}" id="${id}"><span>${esc(l.text)}</span>${l.update ? aoCheckLink(`${id}-upd`) : aoCheckFor(l, `${id}-upd`)}</div>` : '');
  const two = aoTwoHtml({
    does: `<div class="ao-f" id="as-does"><span class="l">What it does</span>${aoDoesHtml(k.says, name, hostId, s.was)}</div>`,
    host: hosts.length > 1 ? `<div class="ao-f" id="as-f--host"><label for="as-host">Host</label><div><div class="ao-c"><select class="input" id="as-host" data-ao="su-host"${held}>
      ${hosts.map((h) => `<option value="${esc(h.host_id)}"${h.host_id === hostId ? ' selected' : ''}>${esc(h.name)}</option>`).join('')}
    </select></div>${cannot && !s.busy ? line(cannot, 'as-cannot', 'as-under') : ''}</div></div>` : '',
    floors: aoSetupChooses(s) ? `<div class="ao-f" id="as-f--floors"><span class="l">Floors</span>${aoFloorsHtml({ what: 'su', all: s.all, ticked: s.floors, held: s.busy, shared: aoShared(k), name: k.name })}</div>` : '',
    settings: aoSetupSettings(s).map((f) => aoSetupField(s, f)).join(''),
  });
  const none = aoSetupFloors(s) === null;
  const say = s.note ? line(s.note, 'as-note') : hosts.length < 2 && cannot && !s.busy ? line(cannot, 'as-cannot') : '';
  const ver = `<span id="as-ver">${esc(k.version ?? '')}${s.at === 'box' && k.replaces ? ` · replaces ${esc(k.replaces.version ?? '')}` : ''}</span>`;
  const ctl = `<button type="button" class="btn" id="as-cancel" data-ao="su-cancel">Cancel</button><button type="button" class="btn primary" id="as-add" data-ao="su-add"${s.busy || none || cannot ? ' disabled' : ''}>${s.busy ? 'Adding…' : none ? 'Choose a floor' : `${esc(s.word)}${aoSetupSigns(s) ? ` and sign in${esc(aoOn(name, hostId))}` : ''}`}</button>`;
  if (s.at === 'row') return `<div class="as" id="as" data-setup="row">${two}${say}<div class="ac-end" id="as-ft">${ver}<span class="sp"></span>${ctl}</div></div>`;
  return `<div class="as" id="as" data-setup="${esc(s.at)}"><div class="ac-in">${two}${say}</div>${aoFootHtml(`<span class="ac-ln">${ver}${details}</span>`, ctl, ' id="as-ft"')}</div>`;
}

/**
 * Why something was not added, in the one line the SPEC gives each cause
 * (2a and 4a), with the computer's own name. `file`: it came from a zip or
 * a folder and not from the list.
 */
function aoSays(json, { name = '', computer = null, file = false } = {}) {
  const code = json?.code;
  const c = json?.computer ?? computer;
  if (code === 'list_unreachable') return { text: json.computer ? `${json.computer} couldn't download it. Try again.` : "Can't reach the list." };
  if (code === 'list_invalid') return { text: "Can't read the list." };
  if (code === 'list_mismatch') return { text: "The download doesn't match the list, so it wasn't added." };
  if (code === 'list_gone') return { text: `${name} is no longer in the list.` };
  if (code === 'addon_none') return { text: "That isn't an add-on." };
  if (code === 'addon_invalid') return { text: json.detail ? `That add-on can't be read: ${String(json.detail).replace(/\.\s*$/, '')}.` : "That add-on can't be read." };
  // One file of it, by its name; with none named it is the whole that is too big (SPEC 2b).
  if (code === 'too_large') return { text: json.file ? `${json.file} is too big. 4 MB at most.` : 'Too big. 13 MB at most.' };
  if (code === 'addon_many') return { text: 'One at a time.' };
  if (code === 'addon_other') return { text: "That's a different add-on." };
  if (code === 'addon_needs_board') return { text: `${json.name ?? name} needs Orchestratinator ${aoVer(json.needs)} or later.`, update: true };
  if (code === 'addon_name_taken') return { text: `An add-on called ${json.name ?? name} is already added.` };
  if (file && (code === 'addon_changed' || code === 'file_gone')) return { text: "That didn't work. Choose it again." };
  if (c && code === 'addon_host_silent') return { text: `${c} didn't answer. Try again.` };
  if (c && code === 'no_host') return { text: `${c} isn't connected.` };
  if (c && code === 'host_old') return { text: `${c} needs an update.`, old: c };
  if (c && code === 'addon_host_cannot') return { text: `${c} can't run add-ons.` };
  return { text: "That didn't work. Try again." };
}

/** Add, Replace or Update in a setup: one request with all of it, and one answer. */
async function aoSetupGo() {
  const s = ao.setup;
  if (!s || s.busy) return;
  const floors = aoSetupFloors(s);
  if (floors === null || aoHostLine(s.hostId)) return;
  s.busy = true;
  s.note = null;
  s.stop = new AbortController();
  const signal = s.stop.signal;
  aoDraw();
  // Built for each send and never kept: the secrets are in it.
  const send = () => {
    const settings = aoSetupValues(s);
    return aoPost('add', {
      host_id: s.hostId, ...(s.file === null ? { list: s.id, sha256: s.k.sha256 } : { file: s.file, ...(s.again ? { again: true } : {}) }),
      ...(floors === undefined ? {} : { floors }), ...(Object.keys(settings).length ? { settings } : {}), ...(aoSetupSigns(s) ? { signin: true } : {}),
    }, { signal });
  };
  const mine = () => ao.setup === s;
  let got = await send();
  if (!mine()) return;
  // The board let the file go (an hour, or a restart): sent again by itself, once.
  if (got.json?.code === 'file_gone' && s.sent) {
    const re = await aoFileSend(s.sent, { again: s.again ? s.id : null, signal });
    if (!mine()) return;
    if (re.ok && re.json.file) { s.file = re.json.file; got = await send(); if (!mine()) return; }
  }
  s.busy = false;
  s.stop = null;
  if (got.ok && got.json.id) { aoSetupDone(s, got.json, floors); return; }
  const code = got.json?.code;
  if (code === 'list_changed' && got.json.entry) {
    // The list moved on. Nothing was added: drawn again from the new entry,
    // with "New" on what was not there, all that was typed and ticked kept,
    // and Add to press.
    const e = got.json.entry;
    const shown = new Set((s.k.says ?? []).flatMap(aoAsked));
    s.was = s.at === 'row' ? (aoRow(s.id)?.says ?? []).filter((x) => shown.has(aoAsked(x)[0])).map((x) => (x.everyday ? { ...x, everyday: x.everyday.filter((t) => shown.has(`everyday:${t}`)) } : x)) : s.k.says ?? [];
    s.k = e;
    ao.pub.list = ao.pub.list.map((x) => (x.id === e.id ? e : x));
    ao.show = 'as';
  } else if (code === 'list_gone' && s.at === 'list') {
    aoLeave({ cancel: true });
    ao.pub.list = ao.pub.list.filter((x) => x.id !== s.id);
    ao.gone = aoSays(got.json, { name: s.k.name }).text;
    aoListRead();
  } else {
    s.note = aoSays(got.json, { name: s.k.name, computer: aoHostList().find((h) => h.host_id === s.hostId)?.name ?? aoRow(s.id)?.computer ?? null, file: s.file !== null });
    ao.show = 'as-ft';
    // A floor that is gone: the ticks are drawn again from the board's floors.
    if (code === 'bad_request' && got.json.field === 'floors') tick();
    // One that turned out to be away, too old or taken: the page's own copy of who can take one is behind.
    aoRead();
    aoHosts();
  }
  aoDraw();
}

/**
 * It is added. A new one is the last of the added ones, on and closed, in
 * sight and with the focus: there is nothing left to set up. It opens by
 * itself only for a key it needs or one that is refused, which may be known
 * now or a few seconds from now (aoFresh). An installed one stays as it
 * was before its setup, open or closed.
 */
function aoSetupDone(s, row, floors) {
  aoLeave({ cancel: true });
  aoRowIn(row);
  ao.confirm = null;
  ao.open = s.at === 'row' && ao.was !== row.id ? row.id : null;
  ao.was = null;
  ao.focus = `ao-press-${row.id}`;
  ao.show = `ao-${row.id}`;
  // The computer added it and would not keep a key: said under that field, as a Save that was not taken.
  for (const key of Array.isArray(row.unsaved) ? row.unsaved : []) ao.notes.set(`${row.id}\n${key}`, 'Not saved. Try again.');
  ao.fresh = row.id;
  aoFresh();
  aoDraw();
  // A replaced one keeps its floors on the board whatever an add says of
  // them, so ticks that were changed in its setup are set as a row's are.
  if (floors !== undefined && (floors === 'all' ? !row.all_floors : row.all_floors || [...floors].sort().join('\n') !== [...(row.floors ?? [])].sort().join('\n'))) aoSet(row.id, { floors }, (x) => { x.all_floors = floors === 'all'; if (floors !== 'all') x.floors = floors; });
  aoRead();
}
/** The add-on just added, until its computer has said how it is: opened, with the field its state names focused, when that is a missing or a refused key. */
function aoFresh() {
  const r = ao.fresh ? aoRow(ao.fresh) : null;
  const code = r?.state?.code;
  if (code === 'checking') return;
  ao.fresh = null;
  if (!r || !['needs_setting', 'refused'].includes(code)) return;
  if (ao.setup || ao.again || (ao.open && ao.open !== r.id)) return;
  ao.open = r.id;
  aoOffer();
  // The person may have gone on to something else while it was being checked.
  const on = document.activeElement;
  if (!on || on === document.body || on === el.setDlg || on.id === `ao-press-${r.id}` || on.id.startsWith('as-')) ao.focus = aoFieldFor(r) ?? ao.focus;
}

/** A row the board has just added or replaced takes its place in Settings, and the other windows are told. */
function aoRowIn(row) {
  ao.written = ao.asked;
  const at = (ao.list ?? []).findIndex((r) => r.id === row.id);
  if (at >= 0) ao.list[at] = row; else ao.list = [...(ao.list ?? []), row];
  // Its first check keeps the line it had for a second (aoLine), and
  // "Update available" is no longer true of it.
  if (ao.line.get(row.id)?.text === 'Update available') ao.line.set(row.id, aoLine({ ...row, state: { code: 'ok' } }));
  aoTell(row.id);
  aoNote();
}

/* ---------- add-ons: a zip or a folder ---------- */

/*
 * One box takes either, dropped or chosen, from the computer the person is
 * sitting at (SPEC 2b). A zip goes to the board whole. Of a folder the page
 * reads addon.json, then the files it names, and sends only those: a folder
 * somebody works in holds node_modules and more. What cannot be taken is
 * one line under the box.
 *
 * There is one box at a time, so a drop has one meaning: with "Add again…"
 * open it is the box in that row, and while a file's own setup stands in
 * the box's place there is none and a drop does nothing.
 */
/** The most one file of an add-on may be, its connector or its view. */
const AO_FILE_MOST = 4 * 1024 * 1024;
// The most the board takes of a request. A zip is held to this and not to the 4 MB: one of a whole repository has more in it than the add-on, and the board counts only that.
const AO_ZIP_MOST = 13 * 1024 * 1024;
const AO_FILE_SKIP = new Set(['__MACOSX', '.DS_Store', 'Thumbs.db', 'desktop.ini']);
/** Whether a box is on the screen to take something: at the foot, or in the row whose "Add again…" is open. */
const aoBoxThere = () => ao.list !== null && !aoGuest() && !(ao.setup && (ao.setup.at === 'box' || ao.setup.again));
const aoBoxHeld = () => aoHeld() || ao.sending !== null;

function aoBoxHtml() {
  const held = aoBoxHeld() ? ' disabled' : '';
  return `<div class="ad${ao.over ? ' over' : ''}" id="ao-box"><span>Drop an add-on's zip or folder here</span><button type="button" class="btn" id="ao-zip" data-ao="zip"${held}>Choose zip…</button><button type="button" class="btn" id="ao-folder" data-ao="folder"${held}>Choose folder…</button></div>
    ${ao.box ? `<div class="ao-refusal" id="ao-refusal"><span>${esc(ao.box.text)}</span>${ao.box.update ? aoCheckLink('ao-refusal-upd') : ''}</div>` : ''}`;
}

/** Send what was given to the board, which reads it and keeps it for the add. */
async function aoFileSend(sent, { again = null, signal } = {}) {
  try {
    const res = await fetch(`./api/addons/file${again ? `?again=${encodeURIComponent(again)}` : ''}`, { method: 'POST', headers: { 'content-type': sent.type }, body: sent.body, signal });
    return { ok: res.ok, status: res.status, json: await res.json().catch(() => ({})) };
  } catch { return { ok: false, status: 0, json: {} }; }
}

/**
 * Something was given: `read` makes what is sent of it, or the reason it
 * cannot be. Its setup opens in the box's place. Nothing that is open
 * closes until then, so a wrong file costs nobody what they typed.
 */
async function aoGiven(read) {
  if (!aoBoxThere() || aoBoxHeld()) return;
  const mark = ao.sending = {};
  const again = ao.again;
  ao.box = null;
  aoDraw();
  const mine = () => ao.sending === mark;
  let refused = null;
  let json = null;
  const sent = await read().catch(() => ({ code: 'addon_changed' }));
  if (!mine()) return;
  if (sent.code) refused = sent;
  else {
    const got = await aoFileSend(sent, { again });
    if (!mine()) return;
    if (got.ok && got.json.id) json = got.json; else refused = got.status === 413 ? { code: 'too_large', file: got.json?.file } : got.json;
  }
  ao.sending = null;
  if (!json) {
    ao.box = aoSays(refused, { file: true });
    ao.show = ao.again ? `ao-body-${ao.again}` : 'ao-foot';
    aoDraw();
    return;
  }
  const r = json.replaces ? aoRow(json.id) : null;
  aoSetupOpen({ at: again ? 'row' : 'box', id: json.id, k: json, was: json.replaces ? r?.says ?? json.replaces.says ?? [] : null, word: json.replaces ? 'Replace' : 'Add', file: json.file, sent, again: !!again });
}

/** A zip, whole. Too big is said before a byte of it is read, and what is no zip is not sent. */
async function aoZipOf(file) {
  if (file.size > AO_ZIP_MOST) return { code: 'too_large' };
  const bytes = await file.arrayBuffer();
  if (String.fromCharCode(...new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength))) !== 'PK') return { code: 'addon_none' };
  return { type: 'application/zip', body: new Blob([bytes]) };
}

const aoBase64 = (file) => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).replace(/^[^,]*,/, ''));
  r.onerror = () => rej(r.error);
  r.readAsDataURL(file);
});
/**
 * A folder: `kids()` lists it, each `{ name, dir, file(), kids() }`. With no
 * addon.json at its top and one folder in it, that folder is taken, as a
 * zip's is.
 */
async function aoFolderOf(kids) {
  const list = async (from) => (await from()).filter((k) => !AO_FILE_SKIP.has(k.name));
  let here = await list(kids);
  const top = (l) => l.find((k) => !k.dir && k.name === 'addon.json');
  if (!top(here) && here.length === 1 && here[0].dir) here = await list(here[0].kids);
  if (!top(here)) return { code: 'addon_none' };
  const first = await top(here).file();
  if (first.size > AO_FILE_MOST) return { code: 'too_large', file: first.name };
  let man = null;
  try { man = JSON.parse(await first.text()); } catch { /* the board says what is wrong with it */ }
  const names = new Set([man?.icon, man?.server?.entry_point, man?.view?.entry_point].filter((n) => typeof n === 'string' && n !== 'addon.json'));
  const files = [first];
  for (const k of here) if (!k.dir && names.has(k.name)) files.push(await k.file());
  const big = files.find((f) => f.size > AO_FILE_MOST);
  if (big) return { code: 'too_large', file: big.name };
  const out = {};
  for (const f of files) out[f.name] = await aoBase64(f);
  return { type: 'application/json', body: JSON.stringify({ files: out }) };
}
/** A dropped folder. `readEntries` gives a hundred at a time, and an empty answer is the end. */
const aoDirKids = (dir) => async () => {
  const reader = dir.createReader();
  const all = [];
  for (;;) {
    const some = await new Promise((res, rej) => reader.readEntries(res, rej));
    if (!some.length) break;
    all.push(...some);
  }
  return all.map((e) => ({ name: e.name, dir: e.isDirectory, file: () => new Promise((res, rej) => e.file(res, rej)), kids: e.isDirectory ? aoDirKids(e) : null }));
};
/** A chosen folder: a flat list of files, each with its path from the folder's own name down. */
const aoListKids = (files, depth = 1) => async () => {
  const out = new Map();
  for (const f of files) {
    const parts = String(f.webkitRelativePath || f.name).split('/');
    const name = parts[depth] ?? null;
    if (name === null) continue;
    if (parts.length === depth + 1) out.set(name, { name, dir: false, file: async () => f });
    else if (!out.has(name)) out.set(name, { name, dir: true, kids: aoListKids(files.filter((x) => String(x.webkitRelativePath).split('/')[depth] === name), depth + 1) });
  }
  return [...out.values()];
};

/** The two choosers. Not in the section, which is drawn again every second: one of them may be open on the person's screen for minutes. */
const aoChoosers = Object.fromEntries(['zip', 'folder'].map((what) => {
  const i = document.createElement('input');
  i.type = 'file';
  i.id = `ao-choose-${what}`;
  i.hidden = true;
  if (what === 'folder') i.webkitdirectory = true; else i.accept = '.zip,application/zip';
  i.addEventListener('change', () => {
    const files = [...i.files];
    // Emptied, so that the same file chosen again is a change too.
    i.value = '';
    if (files.length) aoGiven(() => (what === 'folder' ? aoFolderOf(aoListKids(files)) : aoZipOf(files[0])));
  });
  el.setBody.after(i);
  return [what, i];
}));

const aoHasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
/** Whether something let go here is given to the box: anywhere on the app's tab, and anywhere in the section in a browser. */
function aoDropCounts(e) {
  if (!aoOnScreen() || !aoBoxThere() || aoBoxHeld()) return false;
  if (SETTINGS_SECTION === 'addons') return true;
  const at = e.target instanceof Element ? e.target : e.target?.parentElement;
  return !aoFolded() && !!at?.closest('#set-addons');
}
function aoOver(on) { if (ao.over !== on) { ao.over = on; aoDraw(); } }
// Heard before the floor's own (floor.js), and only with Settings on
// screen. A file let go on a page is opened by the browser in its place, so
// both events are always answered here, whether or not the drop counts.
document.addEventListener('dragover', (e) => {
  if (!(SETTINGS_PAGE || el.setDlg.open) || !aoHasFiles(e)) return;
  e.preventDefault();
  e.stopPropagation();
  const counts = aoDropCounts(e);
  e.dataTransfer.dropEffect = counts ? 'copy' : 'none';
  aoOver(counts);
}, true);
document.addEventListener('dragleave', (e) => { if (ao.over && !e.relatedTarget) aoOver(false); }, true);
document.addEventListener('drop', (e) => {
  if (!(SETTINGS_PAGE || el.setDlg.open) || !aoHasFiles(e)) return;
  e.preventDefault();
  e.stopPropagation();
  const counts = aoDropCounts(e);
  aoOver(false);
  if (!counts) return;
  aoHush();
  // Read now: a drop's items are gone once its event has been handled.
  const given = [...e.dataTransfer.items].filter((i) => i.kind === 'file').map((i) => ({ entry: i.webkitGetAsEntry?.() ?? null, file: i.getAsFile() }));
  if (!given.length) return;
  if (given.length > 1) { aoGiven(async () => ({ code: 'addon_many' })); return; }
  const { entry, file } = given[0];
  aoGiven(() => (entry?.isDirectory ? aoFolderOf(aoDirKids(entry)) : aoZipOf(file)));
}, true);

/* ---------- add-ons: an update, and one whose files are missing ---------- */

/**
 * Whether a newer version asks for something the added one did not: a line
 * in what it does, or a site. Then its setup is drawn; otherwise the press
 * on Update is the yes (costmo, 2026-12-24: "Update right away"). Something
 * taken away is not a reason to ask, nor is a new setting it needs: the row
 * says so afterwards (designer, 19529).
 */
function aoAsksMore(r, e) {
  if (r.listed !== true || !Array.isArray(r.says) || !Array.isArray(e.says)) return true;
  const had = new Set(r.says.flatMap(aoAsked));
  return e.says.flatMap(aoAsked).some((k) => !had.has(k));
}

/**
 * Update, in a card's foot: its computer downloads it, and it is updated
 * there and then, with the card left as it was, open or closed. One that
 * asks for more has its setup drawn in its card, with Update in place of Add.
 *
 * `again`: "Add again…" on one from the list whose files are gone. Always
 * the setup: Replace for the version it had, Update when the list has a
 * newer one by now.
 */
async function aoUpdateTo(id, { again = false } = {}) {
  const r = aoRow(id);
  if (!r || ao.updating || aoHeld()) return;
  if (r.update) ao.updateWas.set(id, r.update); else if (again) ao.updateWas.delete(id);
  ao.updating = id;
  aoDraw();
  const mine = () => ao.updating === id;
  let refused = null;
  let e = ao.pub.state === 'ok' && !again ? ao.pub.list.find((x) => x.id === id && x.version === r.update) ?? null : null;
  if (!e) {
    const got = await aoListFetch();
    if (!mine()) return;
    if (got.list) { aoListPut(got); e = got.list.find((x) => x.id === id) ?? null; if (!e) refused = { code: 'list_gone' }; } else refused = { code: got.code };
  }
  for (let twice = false; e && !again && !aoAsksMore(r, e); twice = true) {
    const got = await aoPost('add', { host_id: r.host_id, list: id, sha256: e.sha256 });
    if (!mine()) return;
    if (got.ok && got.json.id) {
      ao.updating = null;
      aoRowIn(got.json);
      // The button that was pressed is gone, so its row has the focus,
      // unless the person has gone on to another control meanwhile.
      const on = document.activeElement;
      if ((!on || on === document.body || on === el.setDlg || on.id === `ao-update-${id}`)) ao.focus = `ao-press-${id}`;
      aoDraw();
      aoRead();
      return;
    }
    // The list moved on since it was read: what it has now is held to the same test, once.
    e = got.json?.code === 'list_changed' && !twice ? got.json.entry ?? null : null;
    if (!e) refused = got.json;
  }
  ao.updating = null;
  if (e) {
    // Settings was closed meanwhile, or something else was opened: nothing is opened over it.
    if (aoOnScreen() && (!ao.open || ao.open === id) && !ao.setup && !ao.again) {
      const newer = !again || e.version !== r.version;
      ao.hold = `ao-${id}`;
      aoSetupOpen({ at: 'row', id, k: e, was: r.says ?? [], word: newer ? 'Update' : 'Replace', again: false });
    }
  } else {
    ao.notes.set(`${id}\n\nupdate`, aoSays(refused, { name: r.name, computer: r.computer }).text);
    // The board may have let its copy of the list go: the row is read as it is now.
    aoRead();
  }
  aoDraw();
}

/* ---------- add-ons: what a press does ---------- */

/** What was said of something not taken is gone at the next press or drop (SPEC 2, 4a). */
function aoHush() {
  // How a sign-in went wrong is on the row until the next one: here it is put away as any other line is.
  const wrong = (ao.list ?? []).filter((r) => r.signin_error && ao.heard.get(r.id) !== JSON.stringify(r.signin_error));
  for (const r of wrong) ao.heard.set(r.id, JSON.stringify(r.signin_error));
  if (!wrong.length && !ao.notes.size && !ao.gone && !ao.pub.failed && !ao.box && !ao.setup?.note) return;
  ao.notes.clear();
  ao.gone = null;
  ao.pub.failed = null;
  ao.box = null;
  if (ao.setup) ao.setup.note = null;
  aoDraw();
}

/** How long after "Remove …?" is drawn its Confirm takes no press: it stands where Remove was, and the second press of a double one removed the add-on. */
const AO_CONFIRM_MS = 600;

function aoClick(e) {
  // Not at a press on a box of its own: the draw would put the box back
  // before its change is read, and the press did nothing (aoChange does it
  // instead). Any other box, Auto-refresh's, says nothing there.
  if (!(e.target.type === 'checkbox' && e.target.dataset.ao)) aoHush();
  const b = e.target.closest('[data-ao]');
  if (!b || b.disabled) return;
  const d = b.dataset;
  const s = ao.setup;
  switch (d.ao) {
    case 'fold': {
      try { localStorage.setItem(AO_FOLD_KEY, aoFolded() ? '0' : '1'); } catch { /* this draw still follows it */ }
      aoDraw();
      break;
    }
    case 'toggle':
      aoLeave();
      ao.open = ao.open === d.id ? null : d.id;
      ao.was = null;
      ao.confirm = null;
      ao.hold = b.id;
      // Opened by the person: they came for this add-on, so the field its state names has the focus (SPEC 4).
      aoOffer();
      if (ao.open) ao.focus = aoFieldFor(aoRow(ao.open));
      aoDraw();
      break;
    case 'replace':
      ao.replacing.add(`${d.id}\n${d.key}`);
      ao.focus = `ao-in-${d.id}-${d.key}`;
      aoDraw();
      break;
    case 'secret-save': aoSecretSave(d.id, d.key); break;
    case 'secret-cancel':
      ao.replacing.delete(`${d.id}\n${d.key}`);
      { const i = document.getElementById(`ao-in-${d.id}-${d.key}`); if (i) i.value = ''; }
      ao.focus = `ao-rep-${d.id}-${d.key}`;
      aoDraw();
      break;
    case 'remove': ao.confirm = d.id; ao.confirmAt = performance.now(); ao.focus = `ao-rm-no-${d.id}`; aoDraw(); break;
    case 'remove-no': ao.confirm = null; ao.focus = `ao-rm-${d.id}`; aoDraw(); break;
    case 'remove-yes': if (performance.now() - (ao.confirmAt ?? 0) >= AO_CONFIRM_MS) aoRemove(d.id); break;
    case 'check': aoCheck(d.id); break;
    case 'signin': aoSignIn(d.id); break;
    case 'update': aoUpdate(b); break;
    case 'update-to': aoUpdateTo(d.id); break;
    case 'again-list': aoUpdateTo(d.id, { again: true }); break;
    // "Add again…" on one that came from a file: the inside of its card becomes the box.
    case 'again':
      aoLeave();
      if (ao.open !== d.id) ao.was = d.id;
      ao.open = ao.again = d.id;
      ao.confirm = null;
      ao.focus = 'ao-zip';
      aoDraw();
      break;
    case 'al-get': {
      const it = ao.pub.list.find((x) => x.id === d.id);
      if (!it) break;
      ao.hold = `al-row-${it.id}`;
      aoSetupOpen({ at: 'list', id: it.id, k: it });
      break;
    }
    case 'al-again': aoListRead(); aoHosts(); break;
    case 'al-check': aoListCheck(); break;
    // The chooser is opened here, in the press itself: a browser opens one for nothing else.
    case 'zip': case 'folder': if (aoBoxThere() && !aoBoxHeld()) aoChoosers[d.ao].click(); break;
    case 'su-cancel': aoCancel(); break;
    case 'su-add': aoSetupGo(); break;
    case 'su-replace': if (s) { s.replacing.add(d.key); ao.focus = `as-in-${d.key}`; aoDraw(); } break;
    case 'su-keep': if (s) { s.replacing.delete(d.key); s.secrets.delete(d.key); ao.focus = `as-rep-${d.key}`; aoDraw(); } break;
    default: break;
  }
}

function aoChange(e) {
  const t = e.target.closest?.('[data-ao]');
  if (!t) return;
  const s = ao.setup;
  // Before what this change says, with the box as it was pressed put back in it.
  if (t.type === 'checkbox') { const on = t.checked; aoHush(); t.checked = on; }
  switch (t.dataset.ao) {
    // Drawn at once and sent; the board's answer is the row as it now is.
    case 'on': aoSet(t.dataset.id, { on: t.checked }, (r) => { r.on = t.checked; }); break;
    case 'row-all': case 'row-floor': aoFloorChange(t); break;
    case 'bool': case 'choice': case 'text': case 'number': aoFieldChange(t); break;
    case 'su-all': if (s) { s.all = t.checked; aoDraw(); } break;
    case 'su-floor': if (s) { if (t.checked) s.floors.add(t.dataset.floor); else s.floors.delete(t.dataset.floor); aoDraw(); } break;
    case 'su-host': if (s) { s.hostId = t.value; aoDraw(); } break;
    case 'su-bool': if (s) s.vals.set(t.dataset.key, t.checked); break;
    case 'su-choice': if (s) s.vals.set(t.dataset.key, t.value); break;
    default: break;
  }
}

// A secret's field: Return saves it, and on Replace Escape puts "Saved"
// back. Escape is kept from the dialog, which would otherwise close on it.
// Return in any other field of a card leaves it, which is what saves it.
function aoKey(e) {
  const t = e.target.closest?.('input[data-ao]');
  if (!t) return;
  const d = t.dataset;
  if (d.ao === 'secret') {
    if (e.key === 'Enter') { e.preventDefault(); aoSecretSave(d.id, d.key); }
    else if (e.key === 'Escape' && ao.replacing.has(`${d.id}\n${d.key}`)) {
      e.preventDefault();
      e.stopPropagation();
      t.value = '';
      ao.replacing.delete(`${d.id}\n${d.key}`);
      ao.focus = `ao-rep-${d.id}-${d.key}`;
      aoDraw();
    }
  } else if ((d.ao === 'text' || d.ao === 'number') && e.key === 'Enter') { e.preventDefault(); t.blur(); }
  else if ((d.ao === 'su-text' || d.ao === 'su-number' || d.ao === 'su-secret') && e.key === 'Enter') aoSetupReturn(e);
}

// Return in a setup's field presses its button, and does nothing while the
// button is held. A required setting still empty holds Return and not the
// button: an add-on may be added without its key, on purpose, by pressing Add.
// 229 is the Return that ends an input method's word in Safari, which says
// isComposing: false on it.
function aoSetupReturn(e) {
  if (e.isComposing || e.keyCode === 229) return;
  e.preventDefault();
  const s = ao.setup;
  const b = document.getElementById('as-add');
  if (!s || !b || b.disabled || aoSetupSettings(s).some((f) => f.required && aoSetupEmpty(s, f))) return;
  b.click();
}

/** Typing: the search, and a setup's fields, each kept as it is typed so that a redraw draws it back. */
function aoInput(e) {
  const t = e.target;
  const s = ao.setup;
  if (t?.id === 'al-q') { ao.pub.q = t.value; aoDraw(); return; }
  if (!s || !t?.dataset?.key) return;
  if (t.dataset.ao === 'su-secret') s.secrets.set(t.dataset.key, t.value);
  else if (t.dataset.ao === 'su-text' || t.dataset.ao === 'su-number') s.vals.set(t.dataset.key, t.value);
}
el.setBody.addEventListener('click', aoClick);
el.setBody.addEventListener('change', aoChange);
el.setBody.addEventListener('keydown', aoKey);
el.setBody.addEventListener('input', aoInput);
// Escape closes what is open here and not Settings (SPEC 2a), wherever the
// focus is. The dialog would close on it, so it is answered before that.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || !(ao.setup || ao.again) || !aoOnScreen()) return;
  e.preventDefault();
  aoCancel();
});
/** Settings has closed: nothing of a setup outlives it, and no key stays in a field nobody sees. */
function aoClosed() {
  aoLeave({ cancel: true });
  ao.kept.clear();
  ao.fresh = null;
  ao.pub.q = '';
  for (const i of el.setBody.querySelectorAll('#set-addons input[type="password"]')) i.value = '';
}
el.setDlg.addEventListener('close', () => { if (!el.setDlg.open) aoClosed(); aoWatch(); });
document.addEventListener('visibilitychange', () => { if (SETTINGS_PAGE && !document.hidden && ui.state) aoBack(); else aoWatch(); });

/* ---------- add-ons: a view's window ---------- */

/**
 * Open an add-on's window: /addon?id=<id>, a page of its own (addon.html),
 * at the press (`at`, in screen coordinates), as Meetings and Needs you
 * are. With no place asked for it opened on another screen than the press
 * (costmo, 2026-12-27, on three). A second press brings the one this page
 * opened to the press, at the size the person gave it; closed and opened
 * again it is fresh at 900 × 700. window.open comes before anything is
 * awaited (a browser counts a press as spent once its handler has
 * awaited), and a window the browser would not open is not a fault:
 * nothing is said.
 */
const AO_WIN = { width: 900, height: 700 };
const aoWins = new Map();
function aoOpenWindow(id, at) {
  const had = aoWins.get(id);
  if (had && !had.closed) { try { window.orchPlace.raise(had, at, AO_WIN); return; } catch { /* closed under the press */ } }
  let w = null;
  try { w = window.open(`./addon?id=${encodeURIComponent(id)}`, `orch-addon-${id}`, window.orchPlace.features(at, AO_WIN)); } catch { /* refused */ }
  if (!w) { aoWins.delete(id); return; }
  aoWins.set(id, w);
  // One this page opened before it was reloaded: the browser finds it by its
  // name and leaves it where it stood, so it is brought here too.
  try { if (w.location.href !== 'about:blank') window.orchPlace.raise(w, at, AO_WIN); } catch { /* closed meanwhile */ }
}

/** The header popout with two or more views: a row each, icon and name, and Settings at the foot. */
function addonsPopHtml(list) {
  // Until /api/addons has answered once the tile is empty: a letter that
  // turns into the icon a moment later reads as two different add-ons.
  const tile = (v) => (hdr.icons ? aoTile({ name: v.name, icon: hdr.icons.get(v.id) ?? null }) : '<span class="ao-ic"></span>');
  const rows = list.map((v) => `<button type="button" class="hp-row" data-addon="${esc(v.id)}">${tile(v)}<span class="hp-gr"><span class="hp-nm" title="${esc(v.name)}">${esc(v.name)}</span></span></button>`).join('');
  return `<h3>Add-ons</h3><div class="hp-rows">${rows}</div><div class="hp-ft"><span></span><button type="button" class="hp-link" data-hp="settings" data-section="addons">Manage in Settings</button></div>`;
}

function renderSettings() {
  el.setBody.innerHTML = toolsPanel();
}

function openSettings(at = null, addon = null, came = false) {
  // In the desktop app the board's settings are in the app's Settings pane
  // (costmo, 2026-11-19: the ⚙ opens it). The page asks for the settings
  // page as a new window, and the app opens its pane instead of a window
  // (contract dashboard.settings). A browser keeps the dialog.
  if (IN_APP && !SETTINGS_PAGE) {
    try { window.open(`${location.pathname}?settings=1`, '_blank'); } catch { /* the app said no: nothing to undo */ }
    return;
  }
  set.restored = null;
  set.backup = null;
  set.backupName = null;
  renderSettings();
  if (!el.setDlg.open) el.setDlg.showModal();
  // Add-ons are read when Settings is opened, and at no other time with none added.
  // From a view's own Open Settings (`came`, by the address) the person came
  // for that add-on: its row is the one opened, and the field its state
  // names takes the focus. The Add-ons popout's "Manage in Settings" is
  // coming for add-ons too (`came`, no add-on named: the first row in need).
  // ⚙ opens a row in need as well, but leaves the focus alone: the person
  // may be here for another setting, and a focused field scrolls Settings
  // to it.
  ao.came = at === 'addons' && came;
  ao.want = at === 'addons' ? addon : null;
  aoShown();
  if (at === 'addons') {
    // Asked for by name ("Manage in Settings", a view's "Open Settings"): open, and in sight once drawn.
    try { localStorage.setItem(AO_FOLD_KEY, '0'); } catch { /* shown folded */ }
    ao.reveal = true;
    aoDraw();
  }
}

/**
 * Download the backup.
 *
 * Fetched rather than linked so the failure is a sentence in the panel instead of
 * a browser error page. The blob round-trip is what turns the response back into
 * a file the browser will save.
 */
async function exportBackup() {
  setErr(null);
  setNote('preparing…');
  try {
    const res = await fetch('./api/admin/backup');
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `HTTP ${res.status}`);
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'orchestratinator-backup.json';
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
    // "ready", not "saved": a page is never told what the person chose in the
    // Save window, and a Cancel there still read "saved" (desktop-windows,
    // 0.19.4, 12668). Handed over is all this page knows.
    setNote(`ready ${name} · ${(blob.size / 1024).toFixed(0)} kB`);
    tick();   // the export is itself a logged operator action
  } catch (e) {
    setNote(null);
    setErr(e.message ?? e);
  }
}

/**
 * Vet the chosen file in the browser before anything is sent.
 *
 * The server validates it again — that check is the real one. This exists so that
 * picking the wrong file is a sentence on screen rather than a destructive request
 * that happens to get refused, and so you can read what you are about to overwrite
 * your board with while there is still nothing to undo.
 */
async function chooseBackupFile(file) {
  set.backup = null;
  set.backupName = null;
  set.restored = null;
  set.floors = null;
  set.floorRestored = null;
  setErr(null);
  setNote(null);
  try {
    const doc = JSON.parse(await file.text());
    if (doc?.format !== 'orchestratinator-backup') throw new Error('that file is not an orchestratinator backup');
    if (!doc.tables || typeof doc.tables !== 'object') throw new Error('that backup has no tables in it');
    set.backup = doc;
    set.backupName = file.name;
  } catch (e) {
    renderSettings();
    setErr(`could not read ${file.name}: ${e.message ?? e}`);
    return;
  }
  // The floors it holds, as the board reads them, for "bring over one floor".
  // A board from before it answers 404, and the page offers the whole-board
  // restore alone.
  try {
    const res = await fetch('./api/admin/backup/floors', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ backup: set.backup }) });
    if (res.ok) set.floors = (await res.json()).floors ?? null;
  } catch { set.floors = null; }
  renderSettings();
}

/**
 * One floor of the chosen file (costmo, 2026-11-19): the floors it holds, as
 * the board read them (POST /api/admin/backup/floors), a pick, and the
 * floor's name typed to confirm, as a floor's delete is. The board's rules
 * are on restoreFloor in src/db.js: only that floor here is replaced, and
 * only when it holds nothing the file does not.
 */
function floorRestoreHtml(floors, compact) {
  if (!floors?.length) return '';
  const when = (t) => (t ? new Date(`${String(t).replace(' ', 'T')}Z`).toLocaleString() : 'no messages');
  return `<div class="set-floor-restore">
    <h5 class="set-h">Or bring over one floor</h5>
    ${compact ? '<p class="set-warn">Replaces that floor only. Every other floor stays.</p>' : `<p>Replaces only that floor on this board with the file's copy, and every other floor is left as it is.
      Refused, with nothing changed, if this board has anything on that floor the file does not. A row this board already has
      keeps its number; one whose number this board has used for something else is numbered after everything here.</p>`}
    <div class="dlg-confirm">
      <select class="input" id="restore-floor-pick">${floors.map((f) =>
        `<option value="${esc(f.channel)}">${esc(f.channel)} \u2014 ${f.messages} message${f.messages === 1 ? '' : 's'}, newest ${esc(when(f.newest))}${f.here ? '' : ' \u00b7 not on this board'}</option>`).join('')}</select>
    </div>
    <div class="dlg-confirm">
      <input class="input mono" id="restore-floor-confirm" type="text" autocomplete="off" spellcheck="false" placeholder="type the floor's name">
      <button type="button" class="btn danger" data-set="restore-floor">Restore floor</button>
    </div>
  </div>`;
}

async function restoreFloor() {
  const channel = el.setBody.querySelector('#restore-floor-pick')?.value ?? '';
  const typed = el.setBody.querySelector('#restore-floor-confirm')?.value.trim() ?? '';
  setErr(null);
  if (typed !== channel) { setErr(`type ${channel} to restore that floor`); return; }
  setNote(`restoring ${channel}…`);
  const buttons = [...el.setBody.querySelectorAll('button, input, select')];
  buttons.forEach((b) => { b.disabled = true; });
  try {
    const res = await fetch('./api/admin/backup/restore-floor', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ channel, confirm: typed, backup: set.backup }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
    set.floorRestored = json;
    set.backup = null;
    set.backupName = null;
    set.floors = null;
    renderSettings();
    ui.lastChannelSig = null;
    ui.lastLogSig = null;
    tick();
  } catch (e) {
    buttons.forEach((b) => { b.disabled = false; });
    setNote(null);
    setErr(e.message ?? e);
  }
}

async function restoreBackup() {
  const typed = el.setBody.querySelector('#restore-confirm')?.value.trim() ?? '';
  setErr(null);
  setNote('restoring…');
  const buttons = [...el.setBody.querySelectorAll('button, input')];
  buttons.forEach((b) => { b.disabled = true; });
  try {
    const res = await fetch('./api/admin/backup/restore', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: typed, backup: set.backup }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
    set.restored = json;
    set.backup = null;
    set.backupName = null;
    renderSettings();
    ui.lastChannelSig = null;
    ui.lastLogSig = null;
    tick();
  } catch (e) {
    buttons.forEach((b) => { b.disabled = false; });
    setNote(null);
    setErr(e.message ?? e);
  }
}

el.openSettings.addEventListener('click', () => openSettings());

// A building chip is a link, so ⌘-click and middle-click open it elsewhere,
// as a floor chip's do; a plain click stays in the page.
document.getElementById('building-pick')?.addEventListener('click', (e) => {
  const a = e.target.closest('[data-building]');
  if (!a) return;
  if ((e.button ?? 0) !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  setBuilding(a.dataset.building);
});

el.setDlg.addEventListener('click', (e) => {
  // The same rule as the operator dialog (holdsTyping): once a file is chosen
  // the dialog carries type-RESTORE, and a click outside it does not close.
  if (e.target === el.setDlg) {
    if (!holdsTyping(el.setBody.querySelectorAll('input, textarea'))) el.setDlg.close();
    return;
  }
  if (e.target.closest('[data-set="close"]')) el.setDlg.close();
});

// The sections' own buttons are handled on their body, which the settings
// page moves out of the dialog (SETTINGS_PAGE), so they work in both.
el.setBody.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-set]');
  if (!btn) return;
  switch (btn.dataset.set) {
    case 'export': exportBackup(); break;
    case 'restore': restoreBackup(); break;
    case 'restore-floor': restoreFloor(); break;
    case 'building-add': buildingEdit('new'); break;
    case 'building-edit': buildingEdit(btn.dataset.id); break;
    case 'building-save': buildingSave(btn.dataset.id); break;
    case 'building-cancel': buildingCancel(); break;
    case 'building-default': buildingAct('building/default', { id: btn.dataset.id }); break;
    case 'building-delete': buildingAct('building/delete', { id: btn.dataset.id }); break;
    case 'buildings-fold': {
      const folded = !buildingsFolded();
      try { localStorage.setItem(BLD_FOLD_KEY, folded ? '1' : '0'); } catch { /* this draw still follows it */ }
      const sec = el.setBody.querySelector('#set-buildings');
      sec?.classList.toggle('folded', folded);
      const body = sec?.querySelector('.set-bld-body');
      if (body) body.hidden = folded;
      const tog = sec?.querySelector('button.fold');
      if (tog) { tog.setAttribute('aria-expanded', folded ? 'false' : 'true'); tog.title = `${folded ? 'Show' : 'Hide'} the buildings`; }
      break;
    }
    default: break;
  }
});

// Naming a building: Return saves, Escape puts the name back. Escape is
// kept from the dialog, which would otherwise close on it with the name
// half-typed.
el.setBody.addEventListener('keydown', (e) => {
  const input = e.target.closest?.('#building-new, [data-building-name]');
  if (!input) return;
  const id = input.id === 'building-new' ? 'new' : input.dataset.buildingName;
  if (e.key === 'Enter') { e.preventDefault(); buildingSave(id); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); buildingCancel(); }
});

el.setBody.addEventListener('change', (e) => {
  const auto = e.target.closest('[data-set-auto]');
  if (auto) { setAutoRefresh(auto.checked); return; }
  const open = e.target.closest('[data-set-floor-open]');
  if (open) { window.floorOpen?.set(open.value); return; }
  const away = e.target.closest('[data-set-away]');
  if (away) { setAwayHours(away); return; }
  const fb = e.target.closest('[data-set-floor-building]');
  if (fb) { buildingAct('floor/building', { channel: fb.dataset.setFloorBuilding, building: fb.value }); return; }
  const input = e.target.closest('#restore-file');
  if (!input?.files?.[0]) return;
  chooseBackupFile(input.files[0]);
});

el.setDlg.addEventListener('close', () => { set.backup = null; set.backupName = null; set.floors = null; });

/* ---------- updates: what the page decides ---------- */

/*
 * Issue #40. The board checks GitHub for a newer build (src/updates.js) and
 * the host beside it carries the update out (host/update.js); everything the
 * page decides about that is in this section, pure, so test/update.mjs lifts
 * it and runs it over payloads the server built. The drawing is the next
 * section.
 *
 * The button in the header is the one place an update is offered, and never
 * while checking is off: `available` is false then, whatever a press of
 * Check now found. While an update runs it reads "Updating…" instead, so the
 * progress can be reopened from where it was started.
 */

/** Every step the host carries out, in order, with the words the page uses. */
const UPDATE_STEPS = [
  ['preflight', 'Check the clone'],
  ['fetch', 'Fetch from GitHub'],
  ['checkout', 'Move the clone to the commit'],
  ['server', 'Rebuild and restart the server'],
  ['plugin', 'Update the plugin'],
  ['host', 'Restart the host'],
];

const sha7 = (sha) => (typeof sha === 'string' && sha ? sha.slice(0, 7) : null);
const updRunning = (run) => !!run && (run.state === 'queued' || run.state === 'running');

/**
 * The header's button, or null for none. A run that stopped after the board
 * was rebuilt keeps it, as "Update stopped": past the rebuild nothing is
 * newer, so without it the failure had no way onto the page (PR #42
 * finding 1).
 */
function updateButton(u, app = null) {
  // The desktop app's own update, downloaded and waiting for a restart
  // (window.orchUpdate; contract board.header.update). It comes before the
  // board's: an app's board offers none of its own (`available` is false
  // under the app's supervisor), and a board joined from this app is not
  // this computer's to update.
  if (app?.version) return { label: 'Update available', title: `Version ${app.version} is ready to install`, app: true };
  if (!u) return null;
  if (updRunning(u.run)) return { label: 'Updating…', title: `Updating to ${u.run.version ?? sha7(u.run.commit)} — show progress` };
  if (u.stopped) return { label: 'Update stopped', title: `The update to ${u.stopped.version ?? sha7(u.stopped.commit)} stopped at "${u.stopped.step}" — the board is on it, the rest may not be` };
  if (u.available && u.latest) return { label: 'Update available', title: `${u.latest.version ?? ''} ${sha7(u.latest.sha)} on ${u.branch} — this board is ${sha7(u.current.commit) ?? 'on an unknown commit'}`.trim() };
  return null;
}

/** "3 min ago", from an ISO time, for "when it last checked". */
function updAgo(iso, nowMs = Date.now()) {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return null;
  const s = Math.max(0, Math.round((nowMs - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

/** What "Latest" says in Settings: the commit, or "You have the latest", or why it cannot say. */
function latestText(u) {
  const st = u?.standing?.state;
  // Never "You have the latest" while an update stands stopped half-way.
  if (u?.stopped) return `The update to ${u.stopped.version ? `v${u.stopped.version} · ` : ''}${sha7(u.stopped.commit)} stopped at "${u.stopped.step}". This board is on it; the host ${u.host?.build?.commit && u.host.build.commit !== u.current?.commit ? `runs ${sha7(u.host.build.commit)}` : 'and the plugin may not be'}.`;
  if (!u || st === 'unchecked') return `Not checked on ${u?.branch ?? 'this branch'} yet`;
  if (st === 'latest') return 'You have the latest';
  const l = u.latest;
  const what = l ? `${l.version ? `v${l.version} · ` : ''}${sha7(l.sha)}` : '?';
  if (st === 'ahead') return `${what} — this build is ahead of ${u.branch}`;
  // A host the desktop app runs is updated by the app, so the page offers
  // nothing (`available` is false for it) and says here who does.
  if (st === 'behind' && u.host?.supervisor === 'app') return `${what} — newer than this build. The Orchestratinator app installs updates on this machine, not this page.`;
  if (st === 'behind') return `${what} — ${u.standing.behind_by ? `${u.standing.behind_by} commit${u.standing.behind_by === 1 ? '' : 's'} newer than this build` : 'newer than this build'}`;
  if (st === 'diverged') return `${what} — this build was made from commits that are not on ${u.branch}`;
  return `${what}${u.standing?.why ? ` — ${u.standing.why}` : ''}`;
}

/** What "Last checked" says, with the failure of the last attempt if it failed. */
function checkedText(u, nowMs = Date.now()) {
  if (!u?.checked_at && !u?.tried_at) return 'Never';
  const ok = u.checked_at ? updAgo(u.checked_at, nowMs) : null;
  const failed = u.error && u.tried_at && (!u.checked_at || Date.parse(u.tried_at) >= Date.parse(u.checked_at));
  if (failed) return `${ok ? `${ok}; ` : ''}the last try (${updAgo(u.tried_at, nowMs)}) failed`;
  return ok;
}

/** The steps as the dialog draws them: every one, reported or still to come. */
function updateStepRows(run) {
  const by = new Map((run?.steps ?? []).map((s) => [s.step, s]));
  return UPDATE_STEPS.map(([step, label]) => {
    const s = by.get(step);
    return { step, label, state: s?.state ?? 'pending', detail: s?.detail ?? null };
  });
}

/**
 * What an update will interrupt, as sentences for the confirmation (Don't
 * break: "Confirm before the update starts, and the confirmation names what
 * will be interrupted"). The two restarts are the deploy skill's "Before
 * touching anything".
 */
function interruptLines(u) {
  const n = u?.interrupts?.sessions ?? 0;
  const w = u?.interrupts?.windows ?? [];
  const lines = [
    `The server is rebuilt and restarted. The board goes away for a short while, and presence blanks for every desk (${n} connected now) until each one's next tool call.`,
    `The host on ${u?.host?.name ?? 'this machine'} restarts. ${w.length
      ? `The relay pauses for a few seconds on ${w.length} open window${w.length === 1 ? '' : 's'}: ${w.slice(0, 6).join(', ')}${w.length > 6 ? `, +${w.length - 6} more` : ''}. The windows themselves keep running.`
      : 'No window is open on it now.'}`,
    'The plugin is updated if plugin/ changed. Windows already open keep the hooks they started with until they restart.',
  ];
  return lines;
}

/**
 * Reload once the server answers as the build an update asked for. Only for
 * an update, and only when this page was loaded from another build, so the
 * page that has already reloaded does not reload again. Any other change of
 * build (a deploy by hand, the desktop app's update) is reloadsForBuild's,
 * and waits for nobody to be using the page.
 */
function reloadsFor(pageCommit, answeredCommit, run) {
  return !!(run && pageCommit && answeredCommit && answeredCommit === run.commit && pageCommit !== answeredCommit);
}

/**
 * The board's build as a page reads it off /api/state: its version and its
 * commit (null on a board with no git, the desktop app's).
 */
function boardBuild(state) {
  const v = state?.server?.version;
  return v ? `${v} ${state.server.commit ?? ''}`.trim() : null;
}

/**
 * Reload when the board this page is on now runs another build than it did
 * at the page's first read, and nobody is using the page (0.19.3, QA 11536).
 * The update button reloads only a page that started the update itself, and
 * a board the desktop app runs never has one, so a window open on another
 * computer kept the old page until somebody reloaded it: a page from before
 * 0.19.2 reads the whole log every 2.5 s. Against the first read, never the
 * page's own build, so a page another server served (the service's, for a
 * guest) is reloaded once for a change and never in a loop.
 */
function reloadsForBuild(pageBuild, answeredBuild, quiet) {
  return !!(quiet && pageBuild && answeredBuild && pageBuild !== answeredBuild);
}

/**
 * Nobody is using the page: no dialog open, and no key, click, touch or
 * scroll for QUIET_MS. A draft in a chat box is kept across a reload
 * (floor.js, draftKey), but a half-typed dialog or other field, files added
 * to a message and not sent, or the place a reader scrolled to is not. So
 * those hold it, and so does what is begun and not sent (`begun`), wherever
 * the cursor is: a question part answered, the reason for a refusal, an id or
 * a building being renamed. Read from the cursor alone, a click on the
 * question's own text was enough to lose the answers (QA, 0.19.3 task 568).
 * Others make it wait longer: with something in hand (the cursor
 * in a chat box or an empty field, a conversation open to read, agents being
 * selected) the page is in use until HELD_QUIET_MS has passed untouched.
 * Never for ever: a window left for the day has its cursor in the chat box
 * it was last typed in, and that is the window this is for.
 */
const QUIET_MS = 10_000;
const HELD_QUIET_MS = 120_000;
/** `idle`: ms since the last touch. `field` is what has the cursor: null, 'kept' (its words survive a reload, it is empty, or it is the log's filter) or 'words'. */
function quietEnough(idle, { dialog = false, field = null, files = false, begun = false, inHand = false } = {}) {
  if (dialog || files || begun || field === 'words') return false;
  return idle >= (field || inHand ? HELD_QUIET_MS : QUIET_MS);
}

/* ---------- updates: the dialog ---------- */

const upd = {
  app: null,          // the desktop app's own downloaded update, { version } (window.orchUpdate)
  pageCommit: null,   // the build this page was loaded from: the first state's
  pageBuild: null,    // the board's version and commit at the first state (boardBuild)
  watching: null,     // the run whose server step this page is waiting out
  away: false,        // the board did not answer the last health read
  error: null,        // a refused Check now / Update, in words
  note: null,
  busy: false,
};

function updatesSection(u, compact = IN_APP) {
  if (!u) return '<div id="set-updates"></div>';
  const cur = u.current ?? {};
  const hint = (html) => (compact ? '' : ` <span class="muted">— ${html}</span>`);
  return `
    <div class="set-tool set-updates" id="set-updates">
      <div>
        <h4 class="set-h">Updates</h4>
        <label class="set-check"><input type="checkbox" data-upd="check" ${u.check ? 'checked' : ''}>
          <span><b>Check for updates</b>${hint('once a day, from GitHub, add-ons included. Off, the board contacts GitHub only when you press Check now or view the list of add-ons.')}</span></label>
        <label class="set-check"><input type="checkbox" data-upd="dev" ${u.dev ? 'checked' : ''}>
          <span><b>Use the development version</b>${hint('follow <span class="mono">develop</span> instead of <span class="mono">main</span>.')}</span></label>
        <dl class="set-facts">
          <dt>Current</dt><dd class="mono">v${esc(cur.version ?? '?')} · ${esc(sha7(cur.commit) ?? 'commit unknown')}</dd>
          <dt>Latest on ${esc(u.branch)}</dt><dd>${u.latest?.url && u.standing?.state !== 'latest'
            ? `<a href="${esc(u.latest.url)}" target="_blank" rel="noopener">${esc(latestText(u))}</a>` : esc(latestText(u))}</dd>
          <dt>Last checked</dt><dd>${esc(checkedText(u) ?? 'Never')}</dd>
        </dl>
        ${u.error ? `<div class="set-err">${esc(u.error)}</div>` : ''}
        ${upd.note ? `<p class="muted tiny">${esc(upd.note)}</p>` : ''}
      </div>
      <button type="button" class="btn" data-upd="checknow" ${upd.busy ? 'disabled' : ''}>Check now</button>
    </div>`;
}

function updatePanel(u) {
  const run = u?.run ?? null;
  const target = run && (updRunning(run) || run.state !== 'done' || run.commit === u.current?.commit) ? run : null;
  const to = (r) => `${r.version ? `v${r.version} · ` : ''}${sha7(r.commit ?? r.sha)}`;
  // A failed or refused step's words are the banner above the list, which
  // names the step; they are not repeated under it.
  const steps = target ? `<ol class="upd-steps">${updateStepRows(target).map((s) => `
      <li class="upd-step ${esc(s.state)}"><span class="upd-mark" aria-hidden="true"></span>
        <span><b>${esc(s.label)}</b> <span class="muted tiny">${esc(s.state === 'pending' ? '' : s.state)}</span>
        ${s.detail && s.state !== 'failed' && s.state !== 'refused' ? `<span class="muted tiny upd-detail">${esc(s.detail)}</span>` : ''}</span></li>`).join('')}</ol>` : '';
  let head;
  let body = '';
  if (target && updRunning(target)) {
    head = `Updating to ${esc(to(target))}`;
    body = `<p>${upd.away
      ? `The board is away while its container is replaced. This page reloads itself when the board answers as ${esc(sha7(target.commit))}.`
      : 'Every part on this machine is being moved to the new build. This page reloads itself once the server answers as it.'}</p>`;
  } else if (target && target.state === 'done') {
    head = `Updated to ${esc(to(target))}`;
    body = '<p>The server, the host and the plugin are on this build.</p>';
  } else if (target) {
    head = target.state === 'refused' ? 'The update was refused' : 'The update stopped';
    body = `<div class="set-err">${esc(target.error ?? target.state)}</div>`;
    // Stopped past the rebuild: say what is on which build, and offer to
    // finish it, which runs the steps again and skips what is done.
    if (u?.stopped && u.stopped.id === target.id) {
      const hostOn = u.host?.build?.commit;
      body += `<p>The board is on ${esc(to(target))}. ${hostOn
        ? `The host on ${esc(u.host.name)} runs ${esc(sha7(hostOn))}${hostOn === target.commit ? ', the same build' : ', the build the update started from'}.`
        : 'No host beside the board has reported since.'}</p>
        ${u.refusal
          ? `<div class="set-err">${esc(u.refusal)}</div>`
          : `<p>Finishing runs the steps again and skips what is done: the board is not rebuilt, the plugin is updated if it changed since ${esc(sha7(target.from))}, and the host on ${esc(u.host?.name ?? 'this machine')} restarts.</p>
             <div class="upd-actions"><button type="button" class="btn primary" data-upd="start" data-commit="${esc(target.commit)}" ${upd.busy ? 'disabled' : ''}>Finish the update</button></div>`}`;
    }
  }
  // The offer, under a finished or failed run as well, while there is one.
  let offer = '';
  if (!target || !updRunning(target)) {
    if (u?.available && u.latest) {
      const cmp = u.current?.commit ? `https://github.com/${u.repo}/compare/${u.current.commit}...${u.latest.sha}` : u.latest.url;
      offer = `
        ${target ? '<hr class="upd-rule">' : ''}
        <p><b>${esc(to(u.latest))}</b> is the newest commit on <span class="mono">${esc(u.branch)}</span>${u.latest.message ? ` — ${esc(u.latest.message)}` : ''}.
          This board is v${esc(u.current?.version ?? '?')} · ${esc(sha7(u.current?.commit) ?? 'commit unknown')}.
          <a href="${esc(cmp)}" target="_blank" rel="noopener">What changed</a></p>
        ${u.refusal
          ? `<div class="set-err">${esc(u.refusal)}</div>`
          : `<p>Updating will:</p><ul class="upd-int">${interruptLines(u).map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
             <div class="upd-actions"><button type="button" class="btn primary" data-upd="start" data-commit="${esc(u.latest.sha)}" ${upd.busy ? 'disabled' : ''}>Update now</button>
               <button type="button" class="btn" data-upd="close">Not now</button></div>`}`;
      head ??= `Update to ${esc(to(u.latest))}`;
    } else if (!target) {
      head = 'No update';
      offer = `<p>${esc(latestText(u))}.</p>`;
    }
  }
  return `
    <div class="set-head"><h3>${head}</h3><button type="button" class="btn" data-upd="close" title="Close">✕</button></div>
    ${body}${steps}${offer}
    ${upd.error ? `<div class="set-err">${esc(upd.error)}</div>` : ''}`;
}

/** What the page has in hand now, for quietEnough. */
let lastTouch = Date.now();
for (const t of ['keydown', 'pointerdown', 'wheel', 'touchstart', 'input']) addEventListener(t, () => { lastTouch = Date.now(); }, { capture: true, passive: true });
/**
 * A name typed over an id or a building's and not saved. A field opened and
 * left as it was has nothing to lose, so it holds nothing by itself. The
 * building's is for Settings as a page of its own, where no dialog holds it.
 */
function renameBegun() {
  const ed = ui.idEdit;
  if (ed?.value && ed.value !== (ed.kind === 'channel' ? ed.channel : ed.agent)) return true;
  return [...el.setBody.querySelectorAll('.bld-name-input')].some((i) => i.value.trim() && i.value !== i.defaultValue);
}
function pageQuiet() {
  const a = document.activeElement;
  const typing = !!a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
  const floor = window.floorInHand?.() ?? {};
  // The log's filter is a way of looking, not something being written: left
  // with words in it, it holds the page two minutes and not for ever.
  const filter = a === el.filterText || a === el.filterChannel;
  return quietEnough(Date.now() - lastTouch, {
    dialog: !!document.querySelector('dialog[open]'),
    field: !typing ? null : a.id === 'p-text' || filter || (a.tagName !== 'SELECT' && !String(a.value ?? a.textContent ?? '').trim()) ? 'kept' : 'words',
    files: !!floor.files, begun: !!floor.begun || renameBegun(), inHand: !!floor.inHand,
  });
}

function renderUpdate(state) {
  const u = state?.update ?? null;
  upd.pageCommit ??= state?.server?.commit ?? null;
  upd.pageBuild ??= boardBuild(state);
  if (reloadsForBuild(upd.pageBuild, boardBuild(state), pageQuiet())) { window.floorCarry?.(); location.reload(); return; }
  const b = updateButton(u, upd.app);
  el.updBtn.hidden = !b;
  if (b) { el.updBtn.textContent = b.label; el.updBtn.title = b.title; el.updBtn.dataset.app = b.app ? '1' : ''; }
  if (el.updDlg.open) drawIfChanged(el.updBody, updatePanel(u));
  const sec = el.setDlg.open || SETTINGS_PAGE ? el.setBody.querySelector('#set-updates') : null;
  if (sec) {
    // Patched, for the same reason as the dialog (#37). It used to be
    // `sec.outerHTML = html` when `sec.outerHTML !== html`, and the two
    // never matched: the template starts with whitespace and the element
    // does not. So every poll replaced the section, Check now with it, and
    // a press across a poll fired nothing (QA's 4 of 5 with no redraw at
    // bf49ba1; measured, the button was a new element 4 times in 10 s of a
    // still board). What was drawn is kept on the element instead.
    const html = updatesSection(u);
    if (sec.dataset.sig !== html) {
      const tpl = document.createElement('template');
      tpl.innerHTML = html.trim();
      patchNode(sec, tpl.content.firstElementChild);
      sec.dataset.sig = html;
    }
  }
  if (updRunning(u?.run)) watchUpdate(u.run);
}

/**
 * Redraw only on a difference, so a poll does not knock focus off a button,
 * and draw a difference as a patch (#37), so a button held down across it
 * is still the button on release. Replaced, the update dialog's ✕ fired 0
 * of 5 presses with a redraw 50 ms into each (QA, at bf49ba1); a click goes
 * to the common ancestor of press and release, and the pressed one was gone.
 * An Update now that offers another build is another button
 * (`data-commit` is in its key), so a press held across a newer commit
 * arriving updates to neither. An empty box (the first draw) is drawn whole.
 */
function drawIfChanged(box, html) {
  if (box.dataset.sig === html) return;
  box.dataset.sig = html;
  if (!box.firstChild) { box.innerHTML = html; return; }
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  patchBody(box, tpl.content);
}

/**
 * While an update runs, read /health every two seconds whatever auto-refresh
 * says: the server goes away for the rebuild, and the page has to notice it
 * coming back as the new build to reload onto it.
 */
function watchUpdate(run) {
  if (upd.watching?.id === run.id) { upd.watching = run; return; }
  upd.watching = run;
  const loop = async () => {
    const r = upd.watching;
    if (!r) return;
    let commit = null;
    try {
      const res = await fetch('./health', { signal: AbortSignal.timeout(3000), cache: 'no-store' });
      commit = (await res.json())?.commit ?? null;
      if (upd.away) { upd.away = false; tick(); }
    } catch {
      if (!upd.away) { upd.away = true; if (el.updDlg.open) drawIfChanged(el.updBody, updatePanel({ ...(ui.state?.update ?? {}), run: r })); }
    }
    if (reloadsFor(upd.pageCommit, commit, r)) { location.reload(); return; }
    // Done with: a finished run (seen by the poll) stops the watch.
    if (!updRunning(ui.state?.update?.run) && !upd.away) { upd.watching = null; return; }
    setTimeout(loop, 2000);
  };
  setTimeout(loop, 2000);
}

function openUpdate() {
  upd.error = null;
  el.updBody.dataset.sig = '';
  drawIfChanged(el.updBody, updatePanel(ui.state?.update));
  if (!el.updDlg.open) el.updDlg.showModal();
}

async function updateAction(act, btn) {
  if (act === 'close') { el.updDlg.close(); return; }
  upd.busy = true;
  upd.error = null;
  try {
    if (act === 'start') {
      const r = await admin('update/start', { commit: btn.dataset.commit });
      if (ui.state) ui.state.update = r.update;
    } else if (act === 'checknow') {
      const r = await admin('update/check', {});
      upd.note = r.throttled ? (r.note ?? r.error ?? null) : null;
      if (ui.state) ui.state.update = r.update;
    } else if (act === 'check' || act === 'dev') {
      const r = await admin('update/settings', { [act]: btn.checked });
      if (ui.state) ui.state.update = r.update;
    }
  } catch (err) {
    upd.error = err.message;
    if (act === 'checknow' || act === 'check' || act === 'dev') upd.note = err.message;
  } finally {
    upd.busy = false;
    renderUpdate(ui.state);
    if (el.updDlg.open) drawIfChanged(el.updBody, updatePanel(ui.state?.update));
  }
}

// The app's update is carried out in the app's Settings (General, "Restart
// to Update"); a board's own in this page's dialog. No `check=1`: the press
// is not a new look for one.
el.updBtn.addEventListener('click', () => { if (el.updBtn.dataset.app) askApp('settings=general'); else openUpdate(); });
el.updDlg.addEventListener('click', (e) => {
  if (e.target === el.updDlg) { el.updDlg.close(); return; }
  const btn = e.target.closest('[data-upd]');
  if (btn) updateAction(btn.dataset.upd, btn);
});
el.setBody.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-upd]');
  if (btn) updateAction(btn.dataset.upd, btn);
});
el.setBody.addEventListener('change', (e) => {
  const box = e.target.closest('input[data-upd]');
  if (box) updateAction(box.dataset.upd, box);
});

/* ---------- polling ---------- */

let inFlight = false;
// Polls in a row that went unanswered, and until when the timer's polls are
// held for it (pollHold). `remote` is what the last payload said of this
// viewer, the floor's or the board's: it cannot be read off a 503.
let pollFails = 0;
let pollHeldUntil = 0;
const pageIsRemote = () => !!(ui.state?.viewer?.remote ?? globalThis.floorViewer?.()?.remote);
// The floor's own poll (floor.js) holds by the same rule.
window.pollHold = pollHold;

/* A poll the board has not answered in this long fails, the dot says so, and
   the next tick runs (task 264). Without a limit one request held open kept
   `inFlight` set for as long as it hung: measured behind a forwarder that kept
   the browser's connection across a board's restart — no poll at all for the
   34 s measured, the dot green and "connected", though a fresh board was
   answering — and the live board's `slow GET /api/state 46764ms` under memory
   pressure is the same freeze with no restart in it. About three periods of
   REFRESH_MS, against 7–35 ms normally. The signal covers the body too. */
const POLL_TIMEOUT_MS = 8000;

async function getJson(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(POLL_TIMEOUT_MS) });
    if (!res.ok) {
      // The status and the body go with the error, for refusalOf.
      const e = new Error(`HTTP ${res.status}`);
      e.status = res.status;
      e.body = await res.json().catch(() => null);
      throw e;
    }
    return await res.json();
  } catch (err) {
    throw err?.name === 'TimeoutError' ? new Error(`no answer in ${POLL_TIMEOUT_MS / 1000} s`) : err;
  }
}

/* ---------- a short outage: what the page decides ---------- */
/**
 * A board that stops answering for a moment (0.17.6, costmo's item 4: "short
 * outages need to be less interrupting … the remote interface [can] remain,
 * but be effectively frozen for further use until it comes back"; design
 * v2.39). For FREEZE_AFTER_MS nothing changes: a poll can fail once and
 * the next answer. Then until FREEZE_FOR_MS the page stays as it was, under
 * a layer that takes every click and key, with "Reconnecting…" on it. Past
 * that, today's offline state: the layer lifts and the composer says why.
 * Coming back lifts everything with no message. Typed text is kept.
 */
const FREEZE_AFTER_MS = 3000;
const FREEZE_FOR_MS = 120000;
function freezePlan(downSince, nowMs) {
  if (!downSince) return 'live';
  const d = nowMs - downSince;
  return d < FREEZE_AFTER_MS ? 'live' : d < FREEZE_FOR_MS ? 'frozen' : 'down';
}
function freezeWords(machine) {
  return machine ? `Reconnecting to ${machine}\u2026` : 'Reconnecting\u2026';
}
/**
 * A relayed board the service will not open for this viewer until somebody
 * acts: the owner's license is on another of their computers (service.tunnel
 * v31, 0.17.8; costmo's ruling, "Move license here"). That is an answer, not
 * an outage: the page does not freeze under "Reconnecting…" for two minutes
 * and then say the board isn't answering, which is what any other refusal
 * reads as. It says why at once, and polls on the held schedule (15 s), so a
 * Move made on that computer clears it with no click. The words are
 * site-designer's phone line (L6, as amended in 8025), with the offline
 * clause of the desktop's L1.
 */
// A guest's board its owner has paused (0.19.9, N1; service.tunnel v11 and
// v17, both 403 with nothing but the code): an answer too, lifted by the
// next request that passes, so the held poll is what notices it.
const PAUSED_CODES = new Set(['sharing_paused', 'invitation_paused']);
const REFUSAL_CODES = new Set(['license_elsewhere', ...PAUSED_CODES]);
function refusalOf(status, body) {
  if (status !== 403 || !body || !REFUSAL_CODES.has(body.error)) return null;
  if (PAUSED_CODES.has(body.error)) return { code: body.error, licensed: null, several: false };
  const lb = body.licensed_board && typeof body.licensed_board === 'object' ? body.licensed_board : null;
  const name = typeof lb?.name === 'string' && lb.name.trim() ? lb.name.trim() : null;
  // service.tunnel v32 (seat packs, costmo 2026-12-06): an account may
  // license several computers, and license_elsewhere then comes only when
  // every one is in use. Naming one of them (the oldest, which is what
  // licensed_board stays) would be wrong, so with more than one the words
  // say all are in use (site-designer 8524; "seat" for "license" by costmo's
  // ruling of 2026-12-06, SEATS-WORDS.md). `seats` absent is v31: one.
  // v32.1 (QA F3 on service #12) withdrew "all in use" for total > 1 alone:
  // it holds only when every seat is used. With one free, license_elsewhere
  // means this board is another computer's, and the one-seat sentence (use
  // that computer's app) is the nearer one. `>=` is the defensive form
  // (0.17.13, item 11): a count the service has not caught up with reads as
  // full, never as a seat that is not there. A `seats` with no `used` is read
  // as not all in use.
  const total = Number(body.seats?.total);
  const used = Number(body.seats?.used);
  return { code: body.error, licensed: lb ? { name, online: lb.online !== false } : null, several: Number.isFinite(total) && total > 1 && Number.isFinite(used) && used >= total };
}
function refusalWords(ref, machine) {
  // The desktop's words for a guest (guest-sessions.ts) and the phone's.
  if (ref?.code === 'sharing_paused') return 'The owner has paused sharing. Nothing has been deleted.';
  if (ref?.code === 'invitation_paused') return 'The owner\u2019s invitations are paused until their plan is renewed.';
  if (ref?.several) return `All your seats are in use. To use ${machine ? machine : 'this board\u2019s computer'} from here, choose Move seat here in its Orchestratinator app\u2019s Settings.`;
  const where = ref?.licensed?.name ?? 'another computer';
  const offline = ref?.licensed?.name && ref.licensed.online === false ? ', which is offline' : '';
  return `Your seat is on ${where}${offline}. To use ${machine ? machine : 'this board\u2019s computer'} from here, choose Move seat here in its Orchestratinator app\u2019s Settings.`;
}
/* ---------- end a short outage ---------- */

const freeze = { since: 0, el: null };
/** This page's own poll was refused for a reason somebody must act on (refusalOf): its words, or null. The board view draws it (floor.js drawBoardDown). */
let appRefusal = null;
window.appRefusal = () => appRefusal;
/** Every poll says whether the board answered (this file's tick and the floor's). */
function noteReach(ok) {
  // A board that answers but has just started, its own host not back
  // (the floor's `starting`, 0.17.6), is not back for this page either:
  // /api/state answering would otherwise lift what the floor's poll holds.
  if (ok && window.floorHolding?.()) ok = false;
  if (ok) freeze.since = 0;
  else if (!freeze.since) freeze.since = Date.now();
  drawFreeze();
}
function drawFreeze() {
  const st = freezePlan(freeze.since, Date.now());
  if (st !== freeze.was) { freeze.was = st; window.drawBoardDown?.(); }
  document.body.classList.toggle('frozen', st === 'frozen');
  if (st === 'frozen' && !freeze.el) {
    const viewer = window.floorViewer?.() ?? ui.state?.viewer ?? null;
    freeze.el = document.createElement('div');
    freeze.el.id = 'freeze';
    freeze.el.innerHTML = `<div class="freeze-toast" role="status" aria-live="polite"><span class="pspin" aria-hidden="true"></span><span>${esc(freezeWords(viewer?.remote ? viewer.machine : null))}</span></div>`;
    // Nothing under it is pressed, scrolled or focused by the pointer.
    for (const ev of ['pointerdown', 'mousedown', 'click', 'dblclick', 'wheel', 'touchstart', 'contextmenu']) freeze.el.addEventListener(ev, (e) => { e.preventDefault(); e.stopPropagation(); }, { passive: false });
    document.body.appendChild(freeze.el);
  } else if (st !== 'frozen' && freeze.el) {
    freeze.el.remove();
    freeze.el = null;
  }
}
// And no key while frozen, caught first so no field, shortcut or dialog sees it.
document.addEventListener('keydown', (e) => {
  if (!freeze.el) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);
setInterval(drawFreeze, 500);
window.orchReach = noteReach;
window.orchOutage = () => freezePlan(freeze.since, Date.now());

async function tick({ background = false } = {}) {
  if (inFlight) return;
  if (background && document.hidden) return; // don't poll a tab nobody is looking at
  // A relayed page whose board has stopped answering polls it less (pollHold).
  if (background && Date.now() < pollHeldUntil) return;
  inFlight = true;
  try {
    if (POPOUT || SETTINGS_PAGE) {
      ui.state = await getState();
      noteBuildings(ui.state.buildings);
      renderBuildingsSection();
      // The settings page is drawn whole once, on its first state, and
      // patched after that like the dialog (renderUpdate), so a chosen
      // backup file and a half-typed RESTORE survive every poll.
      if (SETTINGS_PAGE && !set.drawn) { set.drawn = true; if (!set.backup && !set.restored) renderSettings(); aoShown(); }
      // A floor renamed or made since is in the rows' lines and lists.
      else aoDraw();
      // A popout has no header, but it is a page on the old build too: it
      // watches an update and reloads onto the new one like the floor does
      // (issue #40). The reload keeps its ?popout= address, so it comes back
      // as the same desk's popout.
      renderUpdate(ui.state);
      el.dot.className = 'dot';
      pollFails = 0; pollHeldUntil = 0;
      noteReach(true);
      return;
    }
    const qs = new URLSearchParams({ limit: String(ui.limit) });
    if (ui.channel) qs.set('channel', ui.channel);
    // The log is on the rows view alone (styles.css hides it under the floor
    // and the Teams view), and 200 rows of it were read every 2.5 s by every
    // window whatever it showed: 212 KB a time on costmo's board (0.19.2). So
    // a window reads it while it shows it; setView empties it at the switch
    // away (dropLog) and asks at the switch back.
    const logShown = logOnView();
    const [state, activity] = await Promise.all([
      getState(),
      logShown ? logReader(`./api/activity?${qs}`, getJson) : null,
    ]);
    if (activity) ui.hasMore = activity.count >= ui.limit;
    ui.state = state;
    noteBuildings(state.buildings);
    drawHeader();
    renderBuildingsSection();
    aoDraw();
    if (settingsAt && !IN_APP) {
      settingsAt = null;
      // Once: a reload of this address is the board, not Settings again.
      try { const q = new URLSearchParams(location.search); q.delete('settings'); q.delete('addon'); history.replaceState(history.state, '', `${location.pathname}${q.size ? `?${q}` : ''}${location.hash}`); } catch { /* the address is only for a reload */ }
      openSettings('addons', SETTINGS_ADDON, true);
    }
    renderServer(state);
    renderUpdate(state);
    syncChannelFilter(state);
    renderChannels(state);
    // Shown still: a switch to the floor while this was being read has put the
    // log away (dropLog), and an answer landing after it would fill it again.
    if (activity && logOnView()) renderLog(activity.rows);
    el.dot.className = 'dot';
    el.dot.title = `connected · updated ${new Date().toLocaleTimeString()}`;
    pollFails = 0; pollHeldUntil = 0;
    if (appRefusal) { appRefusal = null; window.drawBoardDown?.(); }
    noteReach(true);
  } catch (err) {
    el.dot.className = 'dot down';
    el.dot.title = `cannot reach the server: ${err?.message ?? err}`;
    // Refused for a reason somebody must act on (refusalOf): an answer, so
    // no freeze, and the held 15 s poll to notice it lifting.
    const ref = refusalOf(err?.status, err?.body);
    if (ref) {
      pollFails = POLL_HOLDS.length;
      pollHeldUntil = Date.now() + pollHold(pollFails, true);
      // Said in words on either view (QA's L2 on b487843): the board view
      // polls only this, so without them it was a red dot on a board that
      // had silently stopped updating.
      appRefusal = refusalWords(ref, window.floorViewer?.()?.machine ?? ui.state?.viewer?.machine ?? null);
      el.dot.title = appRefusal;
      window.drawBoardDown?.();
      noteReach(true);
      return;
    }
    // Not a refusal: whatever this page was refused for has passed, and an
    // outage is said as one (QA's N1 on d606a2d: the license words stood
    // over a later outage on the board view).
    if (appRefusal) { appRefusal = null; window.drawBoardDown?.(); }
    pollFails += 1;
    pollHeldUntil = Date.now() + pollHold(pollFails, pageIsRemote());
    noteReach(false);
  } finally {
    inFlight = false;
  }
}

/**
 * /api/state as of now, for a dialog about to open on it (backlogDialog).
 * A poll already on its way is waited out first and then asked again: it
 * may have been asked before the thing the caller saw, and tick() returns
 * at once while one is in flight, so calling it then reads nothing new.
 * (The poll never redraws an open dialog; refreshDialog runs only after an
 * action inside one. An earlier version of this note said otherwise.) Each
 * poll is bounded by POLL_TIMEOUT_MS, so the wait is too.
 */
async function freshState() {
  while (inFlight) await new Promise((r) => setTimeout(r, 50));
  await tick();
}

/* ---------- events ---------- */

el.filterKinds.addEventListener('click', (e) => {
  const btn = e.target.closest('.chip');
  if (!btn) return;
  const kind = btn.dataset.kind;
  if (ui.kinds.has(kind)) ui.kinds.delete(kind); else ui.kinds.add(kind);
  btn.classList.toggle('on', ui.kinds.has(kind));
  ui.lastLogSig = null;
  tick();
});

el.filterText.addEventListener('input', () => {
  ui.text = el.filterText.value.trim().toLowerCase();
  ui.lastLogSig = null;
  tick();
});

el.filterChannel.addEventListener('change', () => {
  ui.channel = el.filterChannel.value;
  ui.lastLogSig = null;
  tick();
});

el.loadMore.addEventListener('click', () => {
  ui.limit += PAGE;
  ui.lastLogSig = null;
  tick();
});

el.refreshNow.addEventListener('click', () => tick());

// Clicking a row reveals the full stored value (message body, task note,
// contract value) pretty-printed.
el.logBody.addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-key]');
  if (!tr || !tr.classList.contains('expand')) return;
  const key = tr.dataset.key;
  if (ui.expanded.has(key)) ui.expanded.delete(key); else ui.expanded.add(key);
  ui.lastLogSig = null;
  tick();
});

// Channel and agent affordances. Delegated, because renderChannels replaces the
// whole grid on every change and directly-bound listeners would go with it.
el.channels.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const { channel, agent } = btn.dataset;
  const action = btn.dataset.act;

  // The reveal toggle is view state, not an operator action — it works whether
  // or not this browser can write.
  if (action === 'toggle-retired') {
    ui.showRetired = !ui.showRetired;
    ui.lastChannelSig = null;
    tick();
    return;
  }

  // A pill restores. That is an operator action on the server — the same route
  // the channel dialog's Restore takes, with the same audit row — and the card
  // comes back on the next poll, which the tick asks for at once. There is no
  // local redraw to make it feel instant: the fact lives on the server, and a
  // page that drew the card before the server agreed would be showing a
  // restore that could still fail.
  if (action === 'unarchive') {
    restoreChannel(channel);
    return;
  }

  // The board's bell (0.18.4, SPEC B): one agent, or every due agent on a floor.
  if (action === 'b-nudge') { if (btn.classList.contains('due')) boardNudge({ channel, agent }); return; }
  if (action === 'b-nudge-all') {
    let keys = [];
    try { keys = JSON.parse(btn.dataset.keys || '[]'); } catch { /* none */ }
    if (keys.length) boardNudge({ keys });
    return;
  }
  // Renaming an id inline (0.18.4, SPEC C).
  if (action === 'id-edit') {
    const kind = btn.dataset.kind;
    const key = idRowKey(kind, channel, agent);
    ui.idError = null;
    ui.idEdit = { key, kind, channel, agent: agent ?? null, value: kind === 'channel' ? channel : agent };
    ui.lastChannelSig = null;
    if (ui.lastState) renderChannels(ui.lastState);
    return;
  }
  if (action === 'id-save') { saveId(); return; }
  if (action === 'id-cancel') {
    ui.idEdit = null; ui.idError = null; ui.lastChannelSig = null;
    if (ui.lastState) renderChannels(ui.lastState);
    return;
  }

  if (action === 'unread') backlogDialog(channel, agent);
  else if (action === 'tasks') taskDialog(channel, agent ?? null, btn.dataset.kind ?? null);
  else if (action === 'rename') renameDialog(channel, agent);
  else if (action === 'retire') retireDialog(channel, agent);
  else if (action === 'channel') channelDialog(channel);
  // Restoring is trivially reversible and self-explanatory, so it skips the
  // confirmation step the other actions get.
  else if (action === 'unretire') act(() => admin('agent/unretire', { channel, agent }));
});

// The id field (0.18.4): the alphabet as it is typed, Enter saves, Esc cancels.
el.channels.addEventListener('input', (e) => {
  const f = e.target.closest?.('.id-edit');
  if (!f || !ui.idEdit) return;
  const at = f.selectionStart ?? f.value.length;
  const kept = idTyped(f.value);
  if (kept !== f.value) { const cut = f.value.length - kept.length; f.value = kept; try { f.setSelectionRange(Math.max(0, at - cut), Math.max(0, at - cut)); } catch { /* fine */ } }
  ui.idEdit.value = kept;
  ui.idEdit.selStart = f.selectionStart; ui.idEdit.selEnd = f.selectionEnd;
  if (ui.idError) { ui.idError = null; ui.lastChannelSig = null; if (ui.lastState) renderChannels(ui.lastState); return; }
  const ok = f.parentElement.querySelector('.id-ok');
  const old = ui.idEdit.kind === 'channel' ? ui.idEdit.channel : ui.idEdit.agent;
  if (ok) ok.disabled = !kept || kept === old;
});
el.channels.addEventListener('keydown', (e) => {
  const f = e.target.closest?.('.id-edit');
  if (!f || !ui.idEdit) return;
  if (e.key === 'Enter') { e.preventDefault(); saveId(); }
  else if (e.key === 'Escape') {
    e.preventDefault(); e.stopPropagation();
    ui.idEdit = null; ui.idError = null; ui.lastChannelSig = null;
    if (ui.lastState) renderChannels(ui.lastState);
  }
});
// A redraw gives the field its focus back only if it had it: leaving the
// field neither saves nor cancels (C2), and must not be undone by a poll.
el.channels.addEventListener('focusin', (e) => { if (ui.idEdit && e.target.classList?.contains('id-edit')) ui.idEdit.focus = true; });
el.channels.addEventListener('focusout', (e) => { if (ui.idEdit && !ui.idRedrawing && e.target.classList?.contains('id-edit')) ui.idEdit.focus = false; });
document.addEventListener('selectionchange', () => {
  const f = document.activeElement;
  if (ui.idEdit && f?.classList?.contains('id-edit')) { ui.idEdit.selStart = f.selectionStart; ui.idEdit.selEnd = f.selectionEnd; }
});

el.dlgBody.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-do]');
  if (!btn) return;
  const d = btn.dataset;
  const reRender = (ok) => { if (ok) refreshDialog(); };

  switch (d.do) {
    case 'cancel':
      closeDialog();
      break;
    // --- saved prompts. The list is already in hand, so moving between the list
    // and the form is a redraw, not a fetch; only a write re-reads.
    case 'prompt-new':
      ui.promptEdit = 'new';
      renderPromptManager();
      break;
    case 'prompt-edit':
      ui.promptEdit = Number(d.id);
      renderPromptManager();
      break;
    case 'prompt-cancel-edit':
      ui.promptEdit = null;
      renderPromptManager();
      break;
    case 'prompt-save': {
      // Deliberately not checked here first. "Not empty" and "no duplicate
      // title" are the server's rules — it has the unique index behind it — and
      // a copy in the form would be a second place for them to drift. A refusal
      // arrives in .dlg-err with whatever the operator typed still in the boxes.
      const title = el.dlgBody.querySelector('#prompt-title')?.value ?? '';
      const content = el.dlgBody.querySelector('#prompt-content')?.value ?? '';
      const id = d.id ? Number(d.id) : null;
      act(() => (id === null
        ? admin('prompt/create', { title, content })
        : admin('prompt/update', { id, title, content })
      ).then(() => loadPrompts({ edit: null })), { keepOpen: true });
      break;
    }
    case 'prompt-ask-delete':
      promptDeleteDialog(Number(d.id));
      break;
    case 'prompt-cancel-delete':
      ui.promptEdit = null;
      loadPrompts();
      break;
    case 'prompt-delete':
      act(() => admin('prompt/delete', { id: Number(d.id) })
        .then(() => loadPrompts({ edit: null })), { keepOpen: true });
      break;
    case 'advance':
      act(() => admin('agent/advance', { channel: d.channel, agent: d.agent, up_to_id: Number(d.upTo) }));
      break;
    // A guest's own agent (floorReadDoor): Needs you's mark read, by the
    // agent's nudge row, since a guest reaches no /api/admin route.
    case 'read-needs':
      act(async () => {
        const got = await floorPost('needs/read', { keys: [d.key] });
        if (!got?.read?.length) throw new Error(got?.skipped?.[0]?.code === 'gone' ? 'Nothing to mark read any more.' : `Not marked read (${got?.skipped?.[0]?.code ?? 'refused'}).`);
        return got;
      });
      break;
    // --- take a desk / leave a desk. See deskDialog below.
    case 'desk-look':
      // The folder the picker stands in, listed again by the host.
      readDeskForm();
      browseTo(ui.deskForm?.path ?? null);
      break;
    case 'desk-pick':
      // The host's own folder dialog, on its own screen.
      readDeskForm();
      pickFolder();
      break;
    case 'desk-take': {
      readDeskForm();
      const body = { ...takeBody(ui.deskForm), ...newFloorBuilding(ui.deskForm) };
      // Where this folder sits is where the next dialog opens — however it
      // was chosen, the dialog, a recent row or the page's own list.
      rememberDir(localStorage, body.host_id, ui.deskForm.listing?.parent ?? null);
      // A move — the folder bound as this agent on another floor — waits for
      // the host the way the card's does, and is said in the dialog if it is
      // refused (PR #33 finding 1). A take or an import lands at once, as it
      // always has: the operator watches the desk come up.
      // Under another agent it is a move too, on the same floor or another
      // (costmo, 2026-12-07: "Becomes new agent"), left from the old name.
      const was = ui.deskForm.listing?.self?.other_board ? null : ui.deskForm.listing?.self?.bound ?? null;
      const moving = was && (was.agent !== body.agent || was.channel !== body.channel) ? { channel: was.channel, agent: body.agent, fromAgent: was.agent, to: body.channel } : null;
      const hostName = (ui.deskForm.hosts ?? []).find((h) => h.host_id === body.host_id)?.name ?? null;
      // A release waits the same way, on the board's own record of the take:
      // the desk it leaves is on another instance, so there is no desk here
      // for the host to say a refusal on.
      act(async () => {
        const before = moving && !body.from_board ? await lastTurnIdOf(moving.channel, moving.fromAgent) : null;
        const r = await floorPost('desk', body);
        // A name in another alphabet is named by the board: follow its ids.
        if (r.channel) body.channel = r.channel;
        if (r.agent) body.agent = r.agent;
        if (moving) { moving.agent = body.agent; moving.to = body.channel; }
        // A plain take waits for the host's word too (costmo, 2026-12-07:
        // sd-card-modeler was counted on the floor, never drawn, and its
        // chat said "No host … is running that repo" after the host had
        // refused it). Refused, the dialog says why and the board takes the
        // desk it drew away; seated, the desk is opened as before.
        if (r.mode === 'release' || r.mode === 'take') await waitForTake(body, hostName, r.mode);
        else if (moving && r.mode === 'move') await waitForMove(moving, before, hostName);
        // The page goes to the floor the desk was taken onto, as a seat and
        // the card's move do (0.18.5). Without `follow` a floor named in this
        // take is not in the payload yet, render() dropped the filter, and
        // the page landed on all floors with the new desk nowhere in view.
        await window.floorOpenDesk?.(body.channel, body.agent, { follow: true });
      });
      break;
    }
    case 'desk-seat': {
      // "New desk here": the folder's agent, seated on this floor as well.
      // Waited for like a move, and said in the dialog if the host refuses.
      readDeskForm();
      const body = { ...takeBody(ui.deskForm, { seat: true }), ...newFloorBuilding(ui.deskForm) };
      rememberDir(localStorage, body.host_id, ui.deskForm.listing?.parent ?? null);
      // A folder bound to another instance names a desk there, not here: no
      // refusal to read off this board's desk of the same name.
      const beside = ui.deskForm.listing?.self?.other_board ? null : ui.deskForm.listing?.self?.bound ?? null;
      const hostName = (ui.deskForm.hosts ?? []).find((h) => h.host_id === body.host_id)?.name ?? null;
      act(async () => {
        const before = beside ? await lastTurnIdOf(beside.channel, beside.agent) : null;
        const r = await floorPost('desk', body);
        if (r.channel) body.channel = r.channel;
        await waitForSeat({ channel: body.channel, agent: r.agent ?? body.agent, beside, host_id: body.host_id }, before, hostName);
        await window.floorOpenDesk?.(body.channel, r.agent ?? body.agent, { follow: true });
      });
      break;
    }
    case 'desk-leave':
      act(() => floorPost('desk/leave', { channel: d.channel, agent: d.agent }));
      break;
    case 'desk-move': {
      // The card's move (#18). Accepted, the operator is taken to the floor
      // the agent is going to — from all floors as well as from one
      // (Decided 3) — and lands on its desk to watch it come up there.
      const body = moveBody(ui.moveForm ?? {});
      if (!body.to) break;
      const host = ui.moveForm?.host ?? null;
      act(async () => {
        const before = await lastTurnIdOf(body.channel, body.agent);
        await floorPost('desk/move', body);
        await waitForMove(body, before, host);
        await window.floorOpenDesk?.(body.to, body.agent, { follow: true });
      });
      break;
    }
    // --- the session picker. See sessionDialog below. The floor is told the
    // moment the reopen is queued so its link can spin until the desk's
    // conversation actually changes — the receipt for the click is there,
    // not here.
    case 'session-resume': {
      const fm = ui.sessForm;
      if (!fm) break;
      const id = d.id;
      act(() => floorPost('reopen', { channel: fm.channel, agent: fm.agent, session_id: id })
        .then(() => { window.floorReopen?.(fm.channel, fm.agent, id, fm.current); }));
      break;
    }
    case 'session-new': {
      const fm = ui.sessForm;
      if (!fm) break;
      act(() => floorPost('reopen', { channel: fm.channel, agent: fm.agent, session_id: null })
        .then(() => { window.floorReopen?.(fm.channel, fm.agent, null, fm.current); }));
      break;
    }
    case 'session-look':
      askSessions();
      break;
    // --- history across every desk. See historyDialog below.
    case 'history-search':
      runHistorySearch();
      break;
    case 'history-clear':
      if (ui.histForm) { ui.histForm.search = null; ui.histForm.query = ''; ui.histForm.seq++; renderHistoryDialog(); }
      break;
    case 'history-look':
      askRecent();
      break;
    case 'history-read': {
      // Opened to read in its own desk's panel — the floor script's, which
      // owns the panel. The dialog closes: the conversation is the answer.
      const find = ui.histForm?.search ? ui.histForm.search.query : null;
      closeDialog();
      window.floorRead?.(d.channel, d.agent, d.id, d.title || null, { find });
      break;
    }
    case 'retire':
      act(() => admin('agent/retire', { channel: d.channel, agent: d.agent }));
      break;
    case 'close-task':
      act(() => admin('task/close', { channel: d.channel, id: Number(d.id) }), { keepOpen: true }).then(reRender);
      break;
    // The word, into the window, via the host — the same path the floor's own
    // compose box uses. Not typed into a textarea and submitted: that would
    // depend on a panel being open and would fail in ways the endpoint does not.
    //
    // Unlike every other action in here, this one closes the dialog on success
    // rather than re-rendering it. Nudging changes nothing the dialog is
    // showing, so a dialog left open after the click is a dialog that looks
    // like it did nothing: the operator clicks Nudge, sees no change, clicks
    // Done, and the floor updates as they land back on it — which reads as
    // though Done is what sent it. Closing is the acknowledgement. A nudge that
    // is refused keeps the dialog, because then there is a reason to show.
    case 'nudge':
      act(() => floorPost('chat', { channel: d.channel, agent: d.agent, text: 'nudge' }))
        .then((ok) => { if (ok) window.floorNudged?.(d.channel, d.agent, 'nudge'); });
      break;
    // Escape, into the window, via the host. Closes on success like the nudge
    // above and for the same reason — the change it makes is on the floor
    // behind this dialog, not in it. A refusal keeps it open: by the time the
    // prompt has been read the turn may simply have ended, and "nothing is
    // running at this desk right now" is the answer, not an error to swallow.
    case 'stop-desk':
      act(() => floorPost('interrupt', { channel: d.channel, agent: d.agent }));
      break;
    // Same endpoint as "Mark all read", a different cursor. Closing one row is
    // "read to here", which is the only thing a single cursor can mean.
    case 'read-to':
      act(
        () => admin('agent/advance', { channel: d.channel, agent: d.agent, up_to_id: Number(d.upTo) }),
        { keepOpen: true }
      ).then(reRender);
      break;
    // An empty field means "give it back the derived name" rather than "leave it
    // blank" — the endpoint requires a non-empty persona, so send the default.
    // Opening one picker closes any other: two grids open at once in a dialog
    // this size pushes the buttons off the bottom.
    case 'open-swatches': {
      const row = btn.closest('.swatch-row');
      const grid = row.querySelector('.swatches');
      const opening = grid.hidden;
      for (const g of el.dlgBody.querySelectorAll('.swatches')) g.hidden = true;
      for (const b of el.dlgBody.querySelectorAll('[data-do="open-swatches"]')) b.setAttribute('aria-expanded', 'false');
      grid.hidden = !opening;
      btn.setAttribute('aria-expanded', String(opening));
      if (opening) grid.querySelector('[aria-checked="true"]')?.focus();
      break;
    }
    case 'pick-swatch': {
      const row = btn.closest('.swatch-row');
      for (const b of row.querySelectorAll('[data-do="pick-swatch"]')) b.setAttribute('aria-checked', 'false');
      btn.setAttribute('aria-checked', 'true');
      const swatch = row.querySelector('.swatch.current');
      swatch.style.setProperty('--c', btn.dataset.color);
      swatch.setAttribute('aria-expanded', 'false');
      row.querySelector('.swatches').hidden = true;
      swatch.focus();
      break;
    }
    case 'rename-save': {
      const typed = (el.dlgBody.querySelector('#persona-name')?.value ?? '').trim();
      const persona = typed || defaultName(d.agent);
      const gender = el.dlgBody.querySelector('#persona-gender')?.value ?? 'neutral';
      const colour = (kind) =>
        el.dlgBody.querySelector(`.swatch-row[data-kind="${kind}"] [aria-checked="true"]`)?.dataset.color;
      const patch = { channel: d.channel, agent: d.agent, persona, gender };
      // Only fields with a value are sent — omitting one means "leave it", and
      // sending undefined would be the same as sending nothing anyway.
      for (const kind of ['shirt', 'hair', 'skin']) {
        const c = colour(kind);
        if (c) patch[kind] = c;
      }
      // One request, so a dialog that changed several things cannot half-succeed.
      act(() => floorPost('profile', patch));
      break;
    }
    case 'archive':
      act(() => admin('channel/archive', { channel: d.channel }));
      break;
    case 'unarchive':
      act(() => admin('channel/unarchive', { channel: d.channel }));
      break;
    case 'delete': {
      // Sent as typed. The server compares it too — this is a confirmation, not
      // the check itself, so a UI bug can't be what lets a channel through.
      const typed = el.dlgBody.querySelector('#confirm-name')?.value ?? '';
      act(() => admin('channel/delete', { channel: d.channel, confirm: typed.trim() }));
      break;
    }
    default:
      break;
  }
});

// Reassign applies on change rather than behind a save button: there's one field,
// and the log records every move.
el.dlgBody.addEventListener('change', (e) => {
  if (!ui.dlgCtx) return;
  const { channel, agent, kind } = ui.dlgCtx;

  const msg = e.target.closest('[data-reassign-msg]');
  if (msg) {
    act(
      () => admin('message/reassign', { channel, id: Number(msg.dataset.reassignMsg), to: msg.value || null }),
      { keepOpen: true }
    ).then(reassigned => { if (reassigned) refreshDialog(); });
    return;
  }

  const sel = e.target.closest('[data-reassign]');
  if (!sel) return;
  act(
    () => admin('task/reassign', { channel, id: Number(sel.dataset.reassign), assignee: sel.value || null }),
    { keepOpen: true }
  ).then((ok) => { if (ok) refreshDialog(); });
});

// Clicking the backdrop closes, unless the dialog holds a text field — see
// holdsTyping. <dialog> already handles Esc, for every dialog.
el.dlg.addEventListener('click', (e) => {
  if (e.target === el.dlg && !holdsTyping(el.dlgBody.querySelectorAll('input, textarea'))) closeDialog();
});
// Escape, a form's own close, closeDialog(): every way a dialog ends comes
// through here. `close` is a queued task rather than part of close(), so a
// dialog opened in the same breath is already open when it runs, and its
// body and context are not this one's to clear.
el.dlg.addEventListener('close', () => {
  if (el.dlg.open) return;
  el.dlgBody.innerHTML = '';
  forgetDialog();
});

const poll = () => tick({ background: true });
let autoRefresh = readAutoRefresh();
let timer = autoRefresh ? setInterval(poll, REFRESH_MS) : null;
/** Start or stop this window's poll, and show the choice wherever it is drawn here. */
function applyAutoRefresh(on) {
  const box = el.setBody.querySelector('[data-set-auto]');
  if (box) box.checked = on;
  if (on === autoRefresh) return;
  autoRefresh = on;
  clearInterval(timer);
  timer = on ? setInterval(poll, REFRESH_MS) : null;
  if (on) tick();
}
/** The choice made here: kept, then applied. Other windows hear it as `storage`. */
function setAutoRefresh(on) {
  try { localStorage.setItem(AUTO_REFRESH_KEY, autoRefreshValue(on)); } catch { /* this window still follows it */ }
  applyAutoRefresh(on);
}
// Another tab, or the app's Settings pane, changed it.
window.addEventListener('storage', (e) => {
  if (e.key === AUTO_REFRESH_KEY || e.key === null) applyAutoRefresh(readAutoRefresh());
});
// Catch up as soon as the tab is looked at again.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && autoRefresh) tick();
});

// The settings page: the dialog's body, moved onto a page of its own.
if (SETTINGS_PAGE) {
  document.body.classList.add('view-settings');
  document.title = 'Settings';
  const page = document.createElement('main');
  page.className = 'dlg set-page';
  page.id = 'set-page';
  page.append(el.setBody);
  document.body.append(page);
  renderSettings();
}

tick();

/* ---------- take a desk: what the dialog reads ---------- */

/** How many recent folders the dialog offers. Short on purpose: the flat list
 *  of every candidate was taken out of this dialog for being 95 names from
 *  nowhere, and a recent list that grows is that list again. */
const RECENT_MAX = 5;

/**
 * The folders to offer as "Recently opened": the ones Claude Code has
 * actually been run in, newest first, a handful of them.
 *
 * A folder nobody has opened is not recent, whatever its place in the host's
 * list. One bound to another instance is left out as well. It used to be
 * because such a row's only answer was a refusal; it can be released and
 * taken now (releaseNoteText), and it is still left out, so that five places
 * do not fill with another instance's desks on a machine that runs two. It
 * is reached by standing in it. Sorted here as well as by the host, so the
 * order does not depend on every hop between the two keeping it.
 */
function recentFolders(folders, max = RECENT_MAX) {
  return (Array.isArray(folders) ? folders : [])
    .filter((f) => f && f.path && f.last_active && !f.other_board)
    .sort((a, b) => String(b.last_active).localeCompare(String(a.last_active)))
    .slice(0, max);
}

/**
 * The name somebody has saved for an agent, or null when nobody has.
 *
 * Names are kept by agent id for the whole board, so this is the name the
 * desk will carry the moment it is seated. Null is drawn as "none" rather
 * than as the name the board would derive from the id: the dialog says what
 * is saved, and nothing is saved.
 */
function savedName(names, agent) {
  const id = String(agent ?? '').trim();
  const name = id && names && Object.hasOwn(names, id) ? names[id] : null;
  return typeof name === 'string' && name.trim() ? name.trim() : null;
}

/**
 * The name typed in the Agent field when it is more than its id: "Human
 * Resources" for human-resources (site-designer, 2026-12-07: the wizard's
 * Name → Role rule). Kept from the blur that converted it (`fm.agentName`),
 * or read off the box while it is still being typed, and only while the id
 * is still the one it makes. The board keeps it only for an id nobody has
 * named (`persona_new`), so a take never renames an agent.
 */
function typedName(fm) {
  if (!fm?.agentTyped) return null;
  const id = agentIdOf(fm);
  const raw = String(fm.agentName ?? fm.agent ?? '').trim().replace(/\s+/g, ' ');
  return raw && id && raw !== id && idFrom(raw) === id ? raw.slice(0, 40) : null;
}

/** The NAME line: the agent's name on the board, else the one being typed for it. */
const nameShown = (fm) => savedName(fm.names, agentIdOf(fm)) ?? typedName(fm) ?? (agentKey(fm) && !agentIdOf(fm) ? agentKey(fm).slice(0, 40) : null);

/** Where this browser keeps the folder the last choice was made in, per host. */
const DESK_DIR_KEY = 'orch.desk.dir';

/**
 * The folder the last choice on this host was made in, or null.
 *
 * Per host, because a path is a path on one machine; per browser, like the
 * floor filter and the view, because it is this person's habit and nobody
 * else's. Anything in the store that is not an absolute path is no memory at
 * all — the store is the browser's and can hold whatever was once put there.
 */
/** Absolute on the host's machine: `/…`, or a drive on Windows (`C:\…`).
 *  The board's own copy of the rule is isAbsPath in src/floor.js. */
const hostAbsPath = (p) => typeof p === 'string' && (p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p));

function rememberedDir(storage, hostId) {
  try {
    const dir = JSON.parse(storage.getItem(DESK_DIR_KEY) ?? '{}')?.[hostId];
    return hostAbsPath(dir) ? dir : null;
  } catch { return null; }
}

/**
 * Remember where a choice was made: the chosen folder's parent, which is
 * where its siblings are — seating several agents in a row is choosing
 * neighbours, and the dialog should open among them, not back at home.
 *
 * Only ever a hint. The host opens the nearest folder that still exists, so
 * a remembered folder that has since gone costs nothing but being wrong.
 */
function rememberDir(storage, hostId, dir) {
  if (!hostId || !hostAbsPath(dir)) return;
  try {
    let all = {};
    try { all = JSON.parse(storage.getItem(DESK_DIR_KEY) ?? '{}') ?? {}; } catch { /* unreadable: start again */ }
    if (typeof all !== 'object' || Array.isArray(all)) all = {};
    all[hostId] = dir;
    storage.setItem(DESK_DIR_KEY, JSON.stringify(all));
  } catch { /* not worth failing over */ }
}

/**
 * An id made from whatever was typed: an agent's, or a new floor's. Never
 * refused for its characters (the design owner's spec, 2026-12-07): accents
 * lose their marks, "&" is "and", spaces and underscores are hyphens, and
 * anything else that is not a-z, 0-9 or a hyphen is dropped. "Human
 * Resources" is human-resources, "Café_Ops!!" is cafe-ops, "R&D" is r-and-d.
 * Only an empty result is no id, and the dialog says so on the field.
 *
 * The board's own rule (NAME_RE in src/floor.js) is unchanged and still
 * refuses a bad name from any other caller: the page converts, so the board
 * never sees one from here. Pure, and reused beyond Take a desk.
 */
function idFrom(text) {
  return String(text ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '');
}

/**
 * The agent id the form names. The folder's own agent is sent exactly as the
 * folder names it, even where the board's rule allows what idFrom would
 * change (capitals, a dot): converted, a folder bound as `Dev.Ops` would
 * read as a new agent and be moved. Anything else is converted.
 */
function agentIdOf(fm) {
  const typed = String(fm?.agent ?? '').trim();
  const bound = fm?.listing?.self?.bound?.agent ?? null;
  return bound && typed === bound ? typed : idFrom(typed);
}

/** The floor the form names: one on the board as it is, a new one converted. */
function channelIdOf(fm) {
  return fm?.channel === '__new__' ? idFrom(fm.newChannel) : (fm?.channel ?? '');
}

/** A letter or a digit in any script: the board's HAS_TEXT (src/team.js). */
const nameHasText = (t) => /[\p{L}\p{N}]/u.test(String(t ?? ''));

/**
 * The agent the form names, for the dialog's own decisions (ready, renamed):
 * its id, or the words as typed when they are in an alphabet idFrom keeps
 * nothing of ("设计师", "Дизайнер"). Those are sent as `agent_text` and the
 * board gives New team's fallback id (0.17.13, QA's #82 review: Take a desk
 * refused them). The same for a new floor's name, sent as `channel_text`.
 */
function agentKey(fm) {
  const id = agentIdOf(fm);
  const typed = String(fm?.agent ?? '').trim();
  return id || (nameHasText(typed) ? typed : '');
}
function channelKey(fm) {
  const id = channelIdOf(fm);
  const typed = fm?.channel === '__new__' ? String(fm?.newChannel ?? '').trim() : '';
  return id || (nameHasText(typed) ? typed : '');
}

/** Said on a field whose text makes no id at all ("!!!"): the one refusal. */
const ID_EMPTY_WHY = 'Use at least one letter or digit.';

/**
 * A field left (blur): its text shown as the id it will be sent as. Text
 * that makes no id is left as typed, marked bad, and Take stays dimmed; an
 * empty field is not an error, only not ready. `fm.agent` and
 * `fm.newChannel` are written, and the two marks set.
 */
function settleIds(fm) {
  const agentText = String(fm.agent ?? '').trim();
  const agentId = agentIdOf(fm);
  fm.agentBad = !!agentText && !agentId && !nameHasText(agentText);
  if (agentId && agentText !== agentId) fm.agentName = agentText;
  if (agentId) fm.agent = agentId;
  const floorText = String(fm.newChannel ?? '').trim();
  const floorId = idFrom(floorText);
  fm.channelBad = fm.channel === '__new__' && !!floorText && !floorId && !nameHasText(floorText);
  if (floorId) fm.newChannel = floorId;
}

/**
 * The agent that last worked in a folder with no binding, or null: the board's
 * `last` (GET /api/floor/folders), keyed by the folder as the desk's host
 * reported it. Proposed in place of the folder's name (costmo, 2026-12-20:
 * after a Leave the box said `appideas-membership` for the folder membership
 * had worked in, and the operator had to remember which name was used). A
 * trailing separator is not a different folder.
 */
function lastAgentAt(last, path) {
  if (!last || typeof path !== 'string' || !path) return null;
  const bare = path.replace(/[\\/]+$/, '');
  const hit = last[path] ?? last[bare] ?? last[`${bare}/`] ?? last[`${bare}\\`] ?? null;
  return hit && typeof hit.agent === 'string' && hit.agent ? hit : null;
}

/** The folder's last segment, on either machine's separators. */
const folderNameOf = (self, path) => self?.name || String(path ?? '').split(/[\\/]/).filter(Boolean).pop() || '';

/** A new floor typed in Take a desk is made in the building on screen. */
function newFloorBuilding(fm) {
  const b = currentBuilding();
  return fm.channel === '__new__' && b ? { building: b } : {};
}

/**
 * What a take sends: the host, the folder, the floor and the agent.
 *
 * No name. The dialog reads the one the agent already carries, and a take
 * that sends none makes no change to it — so seating an agent can never
 * rename it on every floor it sits on, which a typed field here could.
 */
function takeBody(fm, { seat = false } = {}) {
  const channel = channelIdOf(fm);
  // A folder bound to another instance: the take names the instance it is
  // leaving, as the dialog showed it. That is what makes it a release, and
  // the board refuses one whose address is no longer what the host reads.
  const leaving = fm.listing?.self?.other_board ?? null;
  const named = typedName(fm);
  const agent = agentIdOf(fm);
  // Words that make no id go as typed, and the board names them.
  const agentText = !agent && agentKey(fm) ? { agent_text: agentKey(fm) } : {};
  const channelText = !channel && channelKey(fm) ? { channel_text: channelKey(fm) } : {};
  return { host_id: fm.hostId, path: fm.path, channel, agent, open: true, ...agentText, ...channelText, ...(named ? { persona_new: named } : {}), ...(seat ? { seat: true } : {}), ...(leaving && !seat ? { from_board: leaving } : {}) };
}

/**
 * Whether the folder the dialog stands in can be taken at all: any folder on
 * this instance or bound to nothing, and one bound to another instance when
 * the host can release it (a host from before that says nothing, and the
 * board would refuse it as `old_host`).
 */
function takeable(self, host) {
  return !!self && (!self.other_board || host?.release === true);
}

/**
 * What a release does, in one sentence, before the click that does it. Plain
 * text; the dialog escapes it.
 *
 * It names the instance being left, because that is the confirmation: the
 * request carries the same address and is refused if the folder no longer
 * says it. And it says the two things a person would otherwise find out
 * afterwards. The binding comes out of the folder's own .mcp.json when that
 * is where it is, which is a change in the repo's tree. And what the other
 * instance holds for this agent (its messages, tasks and floor) stays there:
 * the conversations are the folder's and come with it.
 */
function releaseNoteText(agent, to, board, scope) {
  const where = scope === 'project' ? 'its entry comes out of the folder\'s .mcp.json (other servers stay)' : 'its entry comes out of Claude Code\'s local scope';
  return `Releases it from ${board} and seats it here as ${agent} on ${to}: ${where}, and the folder is bound to this instance. A window open in the folder closes and a new conversation opens here — the one it was on stays in its folder, in the session picker and History; with no window open, it opens on its last conversation. Its messages and tasks on ${board} stay there. Refused while a turn is running.`;
}

/**
 * A refused take, in the words a person reads (site-designer, 9028): a
 * folder that has gone since it was chosen, or anything else, each with
 * what to do next. Take stays on, so a retry is one click.
 */
function takeRefusalWords(said) {
  return /does not exist|no such file|ENOENT|isn't there|is not there/i.test(String(said ?? ''))
    ? 'That folder isn\'t there any more. Choose it again, or choose another folder.'
    : 'This agent couldn\'t be added. Try Take again, or choose another folder.';
}

/**
 * What the host did with a take, read off `GET /api/floor/take`: 'seated',
 * `{ refused }` in the host's words, or null while it has said neither (or
 * this instance remembers no such take).
 */
function takeOutcome(take) {
  if (take?.state === 'seated') return 'seated';
  if (take?.state === 'refused') return { refused: take.error ?? 'The host refused and did not say why.' };
  return null;
}

/**
 * "New desk here" (costmo, 2026-11-16): the third way to take a folder that
 * is already somebody's desk. Beside Move, which takes the agent off the
 * floor it is on, this seats it here as well: a new session on this floor,
 * and the session it has — on that floor, on this one, on any other — is
 * left running. One agent, several sessions.
 *
 * Offered whenever the folder names an agent on this board, a floor is
 * chosen and the host can do it (`seats`, which a host from before this
 * does not say). `label` is the button, `note` the sentence under the form
 * while it is the thing about to happen, and `why` the reason it is dimmed.
 * On the agent's own floor, or one where somebody already answers to its
 * name, the new desk takes the name with a number (qa-2), and the note says
 * so before anything is pressed.
 */
function seatOffer(bound, channel, host, taken = false) {
  if (!bound || !channel) return null;
  const numbered = taken || bound.channel === channel;
  const offer = {
    label: 'New desk here',
    note: `New desk here starts a new session of ${bound.agent} on ${channel}${numbered ? `, under its name with a number (${bound.agent}-2)` : ''}, in the same folder. The session it has on ${bound.channel} is left running, and so is every other one.`,
    why: null,
  };
  if (host && host.seats !== true) offer.why = `${host.name ?? 'This host'} runs a build from before one agent could have several sessions. Update it, and this will be offered.`;
  return offer;
}

/**
 * Whether a new desk the board has accepted is there, read off the floor
 * payload the way a move is (moveOutcome): 'seated' once the desk is on its
 * floor with its host running it, `{ refused }` once the desk it was made
 * beside has said an error newer than `beforeId` — where the host says a
 * refusal, because the new desk has no row to say it on (sit() in
 * host/index.js) — and null while neither.
 */
function seatOutcome(floor, { channel, agent, beside }, beforeId) {
  const deskOn = (ch, a) => (floor?.channels ?? []).find((c) => c.channel === ch)?.desks?.find((d) => d.agent === a) ?? null;
  if (deskOn(channel, agent)?.hosted?.live) return 'seated';
  const t = beside ? deskOn(beside.channel, beside.agent)?.last_turn : null;
  if (t?.role === 'error' && (beforeId == null || t.id > beforeId)) return { refused: t.text };
  return null;
}

/**
 * What a move does, in one sentence, for both doors onto it — Take a desk's
 * move and the nameplate card's Move to another floor (#18 Decided 2: the
 * same essential UX). Plain text; the dialog escapes it.
 *
 * A new conversation when the move closes the window the floor holds (#24
 * Decided 2), the last one when there is no window to close (Decided 3,
 * costmo's ruling on task 254). The old conversation is not lost, and the
 * sentence says where it is.
 */
function moveNoteText(agent, to, from) {
  return `Moves it: rebinds the folder as ${agent} on ${to}. If the floor holds its window, that window closes and a new conversation opens there — the one it was on stays in its folder, in the session picker and History; with no window open, it opens on its last conversation. Its seat leaves ${from}. Refused while a turn is running.`;
}

/**
 * The floors the card's move offers: the floors Take a desk offers (on the
 * board, never a put-away one — the caller passes `pickable(...)`), less the
 * one the desk is on, which is not a move. A new floor by name is the
 * dialog's last option, as in Take a desk.
 */
function moveFloors(names, current) {
  return [...new Set(names ?? [])].filter((c) => c && c !== current).sort();
}

/** What the card's move sends: the desk, and where to. No host, no path —
 *  the board has both on the desk already (POST /api/floor/desk/move). */
function moveBody(fm) {
  const to = fm.to === '__new__' ? (fm.newChannel ?? '').trim() : (fm.to ?? '');
  return { channel: fm.channel, agent: fm.agent, to };
}

/**
 * Whether a move the board has accepted has been made, read off the floor
 * payload: 'seated' once the desk is on the target floor with its host
 * running it there (the host's `bound`), `{ refused }` once the desk it was
 * moving from has said an error newer than `beforeId` (the host's refusal is
 * said there — see bind() in host/index.js), and null while neither.
 *
 * The board accepting a move is not the move: the host can still refuse it
 * (a window the board took for idle is working, an `mcp add` fails), and
 * the page used to take the operator to the target floor on the board's 200
 * alone — onto a floor the agent never reached, with nothing there saying
 * why (QA, PR #33 finding 1). "When the move is made, the operator is taken
 * to the floor" (#18 Decided 3) is this function saying 'seated'.
 */
function moveOutcome(floor, { channel, agent, to, fromAgent = null }, beforeId) {
  // A move under a new name (Take a desk, a bound folder given another
  // agent) leaves from the old name and sits down under the new one.
  const deskOn = (ch, a) => (floor?.channels ?? []).find((c) => c.channel === ch)?.desks?.find((d) => d.agent === a) ?? null;
  if (deskOn(to, agent)?.hosted?.live) return 'seated';
  const t = deskOn(channel, fromAgent ?? agent)?.last_turn;
  if (t?.role === 'error' && (beforeId == null || t.id > beforeId)) return { refused: t.text };
  return null;
}

/**
 * What the host listed, and the form filled from the folder it stands in.
 *
 * What the operator typed stays (the design owner's spec and costmo's
 * ruling, 2026-12-07). A name typed before a folder is chosen is kept
 * whatever folder is chosen after it, bound or not: `agentTyped`, set by
 * typing, and cleared only by emptying the box or a change of host. With
 * nothing typed, the folder fills the box: the agent it is bound as, or an
 * id made from its name (`~/code/Garden Planner` is garden-planner). So a
 * name the folder filled in follows the operator to the next folder, and a
 * typed one does not. It used to be the other way round: a bound folder's
 * agent overwrote anything typed, and an unbound folder emptied the box.
 * A bound folder given another agent is a move under the new name
 * (seatDesk in src/floor.js), which the title and button say.
 *
 * One exception, a folder bound to another instance: its agent is the
 * folder's whatever was typed, because the release keeps its name (the host
 * refuses a release under another, bind() in host/index.js).
 *
 * Filled once per folder: the same folder listed again (Look again) changes
 * nothing. "Not a new folder" is decided when the folder is chosen, not
 * when its listing arrives (issue #37), so a name typed while the listing
 * was on its way is kept too.
 *
 * The floor is the operator's, not the folder's, when the dialog was
 * opened from a floor (`wantChannel`; costmo, 2026-11-16). Standing on a
 * floor and pressing Take a desk means "bring an agent here", so choosing
 * a folder does not change the floor: it stays the one the dialog opened
 * on, or whatever the operator has picked since. A folder bound on another
 * floor is then a move to this one, which the title and the note under
 * the form say before anything is pressed. It used to take the folder's
 * own floor, so the operator chose a folder to bring over and the dialog
 * quietly became "bring it onto the floor it is already on". Opened from
 * all floors, where no floor is being looked at, a bound folder still
 * proposes its own.
 *
 * A folder with no binding proposes the agent that last worked in it, and,
 * opened from all floors, that agent's floor if it is still there
 * (lastAgentAt; costmo, 2026-12-20). Its name otherwise.
 *
 * A folder bound to another instance proposes no floor: the floor it names
 * is that instance's, and the dialog starts on the floor it was opened
 * from, like an unbound folder (costmo, 2026-11-08, asked both ways: "The
 * floor you opened from").
 */
function takeListing(fm, got) {
  fm.listing = got;
  if (got.path) fm.path = got.path;
  if (fm.prefilled !== fm.path) {
    const b = got.self?.bound ?? null;
    if (b && got.self?.other_board) fm.agent = b.agent;
    else if (!fm.agentTyped) fm.agent = b ? b.agent : (lastAgentAt(fm.last, fm.path)?.agent ?? idFrom(folderNameOf(got.self, fm.path)));
    const was = b ? null : lastAgentAt(fm.last, fm.path);
    if (!fm.wantChannel) { if (b && !got.self?.other_board) fm.channel = b.channel; else if (was && !fm.agentTyped && (fm.floors ?? []).includes(was.channel)) fm.channel = was.channel; }
    else if (!fm.channel) fm.channel = fm.wantChannel;
    fm.prefilled = fm.path;
  }
}

/* ---------- take a desk: the dialog ---------- */

/**
 * Take a desk: pick the folder the agent lives in, and it becomes a desk on a
 * floor — no file to edit, no terminal.
 *
 * The folder is chosen in the operating system's own folder dialog, opened
 * by the host on the machine it runs on — the operator's — because that is
 * the dialog a person already knows, and the folders are that machine's.
 * "Choose folder…" asks for it (`POST /api/floor/pick`) and the page reads
 * where it has got to: the host says the dialog is open, and from then on
 * the wait is for the person rather than for a clock. It opens in the folder
 * the last choice was made in, which this browser remembers per host.
 *
 * A host with no dialog of its own (see host/dialog.js: only macOS has one
 * so far) gets the picker this dialog had before, drawn here: it opens on
 * the host's home folder and shows the folders inside it, and you open
 * folders until you are standing in the agent's. Each level is one round
 * trip (`POST /api/floor/browse`, then the GET until the host's time on it
 * moves). So does a host whose dialog failed, with what it said. The first
 * version of all was a flat list of every folder that might be a desk, by
 * its last path segment — 95 names from nowhere, on the first machine it ran
 * on (2026-09-10).
 *
 * Either way it goes anywhere that account can read; the roots in host.json
 * are where the host looks for desks on its own, not a limit on what you may
 * pick.
 *
 * The folder you stand in fills the form, unless a name was typed first
 * (takeListing). The Agent field is never locked: a bound folder given
 * another agent, or another floor, is a move (costmo, 2026-12-07: "Becomes
 * new agent"); its own agent on its own floor is an import into local
 * scope; an unbound folder is a take, named from the folder or as typed.
 * Whatever is typed is converted to an id on blur (idFrom), never refused.
 * One dialog, three modes, decided by what the folder says and what you
 * pick. The floor starts as the one
 * you are standing on and a folder does not change it (takeListing). And a
 * fourth, decided by the folder alone: one bound to another instance is
 * released from it and seated here (releaseNoteText), where the dialog used
 * to say "Change it there".
 *
 * Two things beside the picker are read rather than asked for. The agent's
 * name is the one it already carries on the board — shown, not typed, and
 * "none" when nobody has saved one — and above the picker sits a short
 * "Recently opened" list: the top of the host's own folder list, which it
 * already sorts newest activity first, so the folder somebody was just in is
 * one click instead of a walk down from home.
 *
 * Drawn by renderDeskDialog and redrawn on every choice, so the operator's
 * picks live in ui.deskForm rather than in the DOM. The poll never redraws
 * it: 'desk' is in refreshDialog's skip list.
 */
function deskDialog({ channel = null, hostId = null, path = null } = {}) {
  ui.dlgCtx = { kind: 'desk' };
  ui.deskForm = {
    hosts: null, names: {}, last: {}, hostId, path, listing: null, waiting: false, seq: 0,
    // picking: null | 'asking' | 'open' — where the host's own dialog has got
    // to. listMode: the page's list is drawn although the host has a dialog,
    // because that dialog failed, and pickError is what it said.
    picking: null, listMode: false, pickError: null, pickNote: null,
    wantChannel: channel, channel, newChannel: '', agent: '', agentTyped: false, agentBad: false, channelBad: false, prefilled: null, error: null,
  };
  renderDeskDialog({ opening: true });
  loadFolders();
}

/** The hosts with their roots and folder lists, and the names saved on this
 *  board, read when the dialog opens: where a picker can start, what was
 *  opened recently, and what each agent is called. */
async function loadFolders() {
  const fm = ui.deskForm;
  if (!fm) return;
  try {
    const res = await fetch('./api/floor/folders');
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
    // Seen through the service (contract board.relay), a host's own folder
    // dialog would open on a screen nobody here is at, and the board refuses
    // it: the page's own list is the way, as for a host with no dialog.
    // Not for a guest: the board lists a guest only its own hosts, on the
    // computer it is at, and lets their dialog through (0.19.7, item 5).
    const v = ui.state?.viewer;
    fm.hosts = (json.hosts ?? []).map((h) => (v?.remote && v.role !== 'guest' ? { ...h, dialog: false } : h));
    fm.names = json.names ?? {};
    fm.last = json.last ?? {};
    // The floors there are now: a last floor that has gone is not proposed
    // (a take onto it would make it again).
    fm.floors = pickable(ui.state?.channels);
    fm.error = null;
  } catch (e) {
    fm.hosts = [];
    fm.names = {};
    fm.last = {};
    fm.error = `Could not read the host list — ${e.message}`;
  }
  if (ui.dlgCtx?.kind !== 'desk' || ui.deskForm !== fm) return;
  const live = fm.hosts.filter((h) => h.live);
  if (!fm.hostId || !fm.hosts.some((h) => h.host_id === fm.hostId)) fm.hostId = live[0]?.host_id ?? fm.hosts[0]?.host_id ?? null;
  const host = fm.hosts.find((h) => h.host_id === fm.hostId) ?? null;
  renderDeskDialog();
  // A host with a dialog of its own is asked for nothing until somebody
  // presses the button — unless the caller named a folder, which is looked at
  // to fill the form. One without lists its home folder here, as before.
  if (host?.live && (fm.path || !host.dialog)) browseTo(fm.path ?? null);
}

/**
 * Ask the host to open its own folder dialog, and wait for the choice.
 *
 * Two waits, and only the first is on a clock. The host has 8 s to say the
 * dialog is open — a host that cannot be reached must not leave a button
 * spinning — and once it has, the wait is for a person, who takes as long as
 * they take: it ends when the host says chosen, cancelled or failed, or when
 * this dialog is closed. (The host closes a dialog nobody touches, after ten
 * minutes, and says cancelled.)
 *
 * A dialog that fails, or a host that never opens one, falls back to the
 * page's own list with what was said — a way forward rather than a dead
 * button. A chosen folder arrives as the host's own listing of it, the same
 * record the list would have produced, so the form below is filled one way.
 */
async function pickFolder() {
  const fm = ui.deskForm;
  if (!fm || !fm.hostId || fm.picking) return;
  const seq = ++fm.seq;
  const hostName = (fm.hosts ?? []).find((h) => h.host_id === fm.hostId)?.name ?? fm.hostId;
  const mine = () => ui.dlgCtx?.kind === 'desk' && ui.deskForm === fm && fm.seq === seq;
  const get = async (what, extra = '') => {
    const res = await fetch(`./api/floor/${what}?host_id=${encodeURIComponent(fm.hostId)}${extra}`);
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
    return json;
  };
  const toList = (why) => {
    fm.picking = null;
    fm.pickError = why;
    fm.listMode = true;
    browseTo(fm.path ?? null);
  };
  fm.picking = 'asking';
  fm.listMode = false;
  fm.waiting = false;
  fm.error = null;
  fm.pickError = null;
  fm.pickNote = null;
  renderDeskDialog();
  try {
    let last = (await get('pick')).at ?? null;
    const start = rememberedDir(localStorage, fm.hostId);
    await floorPost('pick', { host_id: fm.hostId, ...(start ? { start } : {}) });
    const asked = Date.now();
    for (;;) {
      await new Promise((r) => setTimeout(r, 500));
      if (!mine()) return;
      const got = await get('pick').catch(() => null);
      if (!mine()) return;
      if (got && got.at && got.at !== last) {
        last = got.at;
        if (got.state === 'open') {
          fm.picking = 'open';
          renderDeskDialog();
        } else if (got.state === 'chosen') {
          const listing = await get('browse', `&path=${encodeURIComponent(got.path)}`);
          if (!mine()) return;
          if (!listing.at) throw new Error(`${hostName} chose ${got.path} and did not say what is in it`);
          rememberDir(localStorage, fm.hostId, got.parent ?? listing.parent ?? null);
          fm.picking = null;
          takeListing(fm, listing);
          renderDeskDialog();
          return;
        } else if (got.state === 'cancelled') {
          fm.picking = null;
          fm.pickNote = got.why ? `The folder dialog was closed — ${got.why}.` : null;
          renderDeskDialog();
          return;
        } else if (got.state === 'failed') {
          toList(got.error ?? 'The folder dialog failed.');
          return;
        }
      }
      if (fm.picking === 'asking' && Date.now() - asked > 8000) {
        toList(`${hostName} did not open its folder dialog in 8 s.`);
        return;
      }
    }
  } catch (e) {
    if (!mine()) return;
    toList(String(e.message ?? e));
  }
}

/**
 * Open one folder on the host: ask, then read until the host has answered.
 *
 * `keep` is for a folder taken from the recent list. That list is the host's
 * last report and a folder on it can have gone since — so the open is tried,
 * and when the host says it cannot, the picker stays standing where it was
 * and says which path failed, in the host's own words. Without it a failed
 * open is where the picker now stands: no crumbs, no rows, and no way back.
 */
async function browseTo(path, { keep = false } = {}) {
  const fm = ui.deskForm;
  if (!fm || !fm.hostId) return;
  const seq = ++fm.seq;
  const stood = { path: fm.path, listing: fm.listing };
  // Opening a folder here is the choice now: a host dialog still on screen
  // has nobody waiting on it (its seq is stale), so the form stops saying one is.
  fm.picking = null;
  fm.waiting = true;
  fm.error = null;
  // What was typed stays, whatever folder is opened (takeListing).
  fm.path = path;
  renderDeskDialog();
  const mine = () => ui.dlgCtx?.kind === 'desk' && ui.deskForm === fm && fm.seq === seq;
  const read = async () => {
    const res = await fetch(`./api/floor/browse?host_id=${encodeURIComponent(fm.hostId)}${path ? `&path=${encodeURIComponent(path)}` : ''}`);
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
    return json;
  };
  try {
    const before = (await read()).at ?? null;
    await floorPost('browse', { host_id: fm.hostId, ...(path ? { path } : {}) });
    for (let i = 0; i < 16 && mine(); i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (!mine()) return;
      const got = await read().catch(() => null);
      if (got && got.at && got.at !== before) {
        if (keep && got.error) {
          fm.path = stood.path;
          fm.listing = stood.listing;
          fm.error = got.error;
        } else {
          takeListing(fm, got);
        }
        fm.waiting = false;
        renderDeskDialog();
        return;
      }
    }
    if (!mine()) return;
    fm.waiting = false;
    fm.error = 'The host did not answer in 8 s.';
  } catch (e) {
    if (!mine()) return;
    fm.waiting = false;
    fm.error = String(e.message ?? e);
  }
  // Unanswered, a recent folder is not where the picker stands either: the
  // form is still the old folder's, and a take must not carry the new path.
  if (keep) { fm.path = stood.path; fm.listing = stood.listing; }
  renderDeskDialog();
}

/** Copy what is in the boxes into ui.deskForm, so a redraw keeps it. */
function readDeskForm() {
  const fm = ui.deskForm;
  if (!fm) return;
  const v = (id) => el.dlgBody.querySelector(`#${id}`)?.value;
  if (v('desk-host') !== undefined) fm.hostId = v('desk-host') || null;
  if (v('desk-channel') !== undefined) fm.channel = v('desk-channel') || null;
  if (v('desk-new-channel') !== undefined) fm.newChannel = v('desk-new-channel') ?? '';
  if (v('desk-agent') !== undefined) fm.agent = v('desk-agent') ?? '';
}

const agoText = (isoStr) => {
  if (!isoStr) return 'never opened';
  const s = Math.max(0, (Date.now() - Date.parse(isoStr)) / 1000);
  if (s < 90) return 'just now';
  if (s < 5400) return `${Math.round(s / 60)}m ago`;
  if (s < 172800) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
};

/** The path from the root to here, one crumb per folder. */
function crumbsOf(root, path) {
  // A Windows host's paths are `C:\…`, joined with its own separator.
  const sep = /^[A-Za-z]:[\\/]/.test(path) && path.includes('\\') ? '\\' : '/';
  const split = sep === '\\' ? /[\\/]/ : '/';
  const base = root && path.startsWith(root) ? root : path;
  const rest = path.slice(base.length).split(split).filter(Boolean);
  const out = [{ name: base.split(split).filter(Boolean).pop() ?? base, path: base }];
  let p = base;
  for (const part of rest) {
    p = p.endsWith(sep) ? `${p}${part}` : `${p}${sep}${part}`;
    out.push({ name: part, path: p });
  }
  return out;
}

function renderDeskDialog({ opening = false } = {}) {
  const fm = ui.deskForm;
  // Only while this is the dialog on screen, or its opener's first draw —
  // see forgetDialog.
  if (!fm || !drawsNow('desk', opening)) return;
  const hosts = fm.hosts ?? [];
  const liveHosts = hosts.filter((h) => h.live);
  const host = hosts.find((h) => h.host_id === fm.hostId) ?? null;
  const L = fm.listing && !fm.listing.error ? fm.listing : null;
  const self = L?.self ?? null;
  const bound = self?.bound ?? null;
  const channelNow = channelKey(fm);
  const agentNow = agentKey(fm);
  // Its own agent on its own floor is an import; another floor, or another
  // agent (costmo, 2026-12-07: "Becomes new agent"), is a move.
  const renamed = !!bound && !self?.other_board && !!agentNow && agentNow !== bound.agent;
  const mode = self?.other_board ? 'release' : !bound ? 'take' : bound.channel === channelNow && !renamed ? 'import' : 'move';
  // The floors on the board, never a put-away one — plus whatever the form
  // already holds, so a floor archived while the dialog is open keeps its place
  // in the dropdown rather than silently becoming another floor.
  const channels = [...new Set([...pickable(ui.state?.channels), ...(fm.channel && fm.channel !== '__new__' ? [fm.channel] : [])])].sort();
  if (!fm.channel && channels.length) fm.channel = channels[0];
  const crumbs = L ? crumbsOf(L.root, L.path) : [];
  const dirs = L?.entries ?? [];
  const recent = recentFolders(host?.folders);
  const name = nameShown(fm);
  // Which picker is drawn: the host's own dialog behind a button, or the
  // page's list — for a host with no dialog, and for one whose dialog failed.
  const native = host?.dialog === true && !fm.listMode;
  const onHost = hosts.length > 1 ? ` on ${esc(host?.name ?? '')}` : '';
  const pickState = fm.picking === 'asking' ? `Asking ${esc(host?.name ?? 'the host')} to open its folder dialog…`
    : fm.picking === 'open' ? `The folder dialog is open on ${esc(host?.name ?? 'the host')} — choose there.`
    : fm.waiting ? 'looking…'
    : fm.pickNote ? esc(fm.pickNote)
    : '';

  const title = mode === 'release' ? `Release ${esc(bound?.agent ?? self.name)} from ${esc(self.other_board)}`
    : mode === 'import' ? `Bring ${esc(self.name)} onto the floor`
    : mode === 'move' ? `Move ${esc(bound.agent)} to ${esc(floorName(channelNow) || '…')}${renamed ? ` as ${esc(agentNow)}` : ''}` : 'Take a desk';
  const primary = mode === 'release' ? 'Release and seat here'
    : mode === 'import' ? 'Bring onto the floor' : mode === 'move' ? `Move to ${esc(floorName(channelNow) || '…')}${renamed ? ` as ${esc(agentNow)}` : ''}` : 'Take desk';
  const dirRow = (f) => {
    const marks = [
      f.bound && !f.other_board ? `${f.bound.channel} / ${f.bound.agent}` : null,
      f.other_board ? 'another instance' : null,
      f.sessions > 0 ? 'opened by Claude' : null,
    ].filter(Boolean);
    return `<button type="button" class="dir-row" data-go="${esc(f.path)}" title="Open ${esc(f.name)}"><span class="dir-name">${esc(f.name)}</span><span class="dir-marks">${marks.map(esc).join(' · ')}</span></button>`;
  };
  // A recent folder carries its path as well as its name — a name alone is
  // what made the old flat list unreadable — and opens like any other row,
  // except that a path which has gone leaves the picker where it stands.
  const recentRow = (f) => {
    const marks = [
      f.bound ? `${f.bound.channel} / ${f.bound.agent}` : null,
      agoText(f.last_active),
    ].filter(Boolean);
    return `<button type="button" class="dir-row recent-row" data-go="${esc(f.path)}" data-recent="1" title="Open ${esc(f.path)}"><span class="recent-what"><span class="dir-name">${esc(f.name)}</span><span class="recent-path mono"><bdi>${esc(f.path)}</bdi></span></span><span class="dir-marks">${marks.map(esc).join(' · ')}</span></button>`;
  };
  // What the folder you are standing in says about itself: the sentence the
  // form is filled from, so the two can never disagree.
  let here = '';
  if (self) {
    const where = bound?.scope === 'project' ? 'its .mcp.json' : "Claude Code's local scope";
    if (self.other_board) here = `<b>${esc(self.name)}</b> is <span class="mono">${esc(bound?.agent ?? '?')}</span> on <span class="mono">${esc(bound?.channel ?? '?')}</span> at <span class="mono">${esc(self.other_board)}</span>, another instance, according to ${where}.`;
    else if (bound) here = `<b>${esc(self.name)}</b> is <span class="mono">${esc(bound.agent)}</span> on <span class="mono">${esc(bound.channel)}</span>, according to ${where}.`;
    else here = `<b>${esc(self.name)}</b> is not a desk yet.${self.sessions > 0 ? ` Claude Code has opened it before (${self.sessions} conversation${self.sessions === 1 ? '' : 's'}).` : ''}`;
  }
  const notes = [];
  if (fm.error) notes.push(`<b>${esc(fm.error)}</b>`);
  else if (fm.hosts === null) notes.push('Reading the host list…');
  // Inside the app the host is the app's own, so "install the host" is the
  // wrong remedy there: New team's in-app sentence (noHostLine in team.js).
  else if (!hosts.length) notes.push(IN_APP ? "This computer's Orchestratinator isn't running agents. Quit and reopen the app." : 'No host is registered on this board, so there is nobody to bind a folder. Install the host on a machine that has the repos.');
  else if (!liveHosts.length) notes.push('Every host on this board is offline right now.');
  else if (fm.listing?.error) notes.push(`<b>${esc(fm.listing.error)}</b>`);
  if (self && mode === 'release') {
    notes.push(takeable(self, host)
      ? esc(releaseNoteText(bound?.agent ?? fm.agent, channelNow || '…', self.other_board, bound?.scope))
      : `${esc(host?.name ?? 'This host')} runs a build from before a folder could be released from another instance. It can once it is updated.`);
  } else if (self) {
    if (mode === 'take') {
      // No trust question follows a take: a desk's Claude Code runs -p, which
      // asks none (CLAUDE.md, "No trust question and no MCP approval"). The
      // note said one would come, and on a real 2.1.337 none did (0.17.11 walk).
      notes.push('Binds this folder as the agent you name, on the floor you pick, and opens a window there. Nothing in the folder is edited.');
    } else if (mode === 'import') {
      notes.push(`Brings it onto the floor as it is. The binding moves into Claude Code's local scope${bound.scope === 'project' ? ' and the orchestratinator entry comes out of its .mcp.json (other servers stay)' : ''}. A window already open there is not touched.`);
    } else {
      notes.push(esc(moveNoteText(renamed ? agentNow : bound.agent, channelNow, bound.channel)));
    }
  }
  const canGo = !!(host?.live && takeable(self, host) && channelNow && agentNow && !fm.waiting && !fm.picking);
  // "New desk here": the folder's agent seated on this floor as well, its
  // other sessions left running (seatOffer). Whether somebody already
  // answers to its name here is read off the board's own copy of the floor.
  const nameTaken = !!bound && (ui.state?.channels ?? []).find((c) => c.channel === channelNow)?.agents?.some((a) => a.agent === bound.agent && !a.retired);
  // Offered for the folder's own agent only: under another name it is a move.
  // A guest has it for a folder bound to its own board too (0.19.9, G1):
  // the button alone, beside Release and its sentence.
  const away = !!self?.other_board && ui.state?.viewer?.role === 'guest';
  const offered = self && (!self.other_board || away) && !renamed ? seatOffer(bound, channelNow, host, nameTaken) : null;
  const seat = offered && away ? { ...offered, note: offered.why ?? '' } : offered;
  if (seat && !fm.error && !away) notes.push(esc(seat.why ?? seat.note));
  openDialog(`
    <div class="dlg-head"><h3>${title}</h3></div>
    <p class="dlg-sub">${native ? 'choose' : 'open'} the folder your agent lives in, then pick its floor</p>
    ${hosts.length > 1 ? `
    <label class="field">
      <span>Host</span>
      <select id="desk-host" class="input">
        ${hosts.map((h) => `<option value="${esc(h.host_id)}"${h.host_id === fm.hostId ? ' selected' : ''}${h.live ? '' : ' disabled'}>${esc(h.name)}${h.live ? '' : ' — offline'}</option>`).join('')}
      </select>
    </label>` : ''}
    ${recent.length ? `
    <div class="dlg-recent-head">Recently opened</div>
    <div class="dlg-dirs dlg-recent" role="list" aria-label="Recently opened">
      ${recent.map(recentRow).join('')}
    </div>` : ''}
    ${native ? `
    <div class="desk-pick">
      <button type="button" class="btn" data-do="desk-pick"${host?.live && !fm.picking && !fm.waiting ? '' : ' disabled'}>${L ? 'Choose another folder' : 'Choose folder'}${onHost}…</button>
      <span class="muted desk-pick-state">${pickState}</span>
    </div>
    ${L ? `<p class="desk-chosen mono" title="${esc(L.path)}"><bdi>${esc(L.path)}</bdi></p>` : ''}` : `
    ${fm.pickError ? `<p class="dlg-note desk-pick-failed"><b>${esc(fm.pickError)}</b> Its folders are listed here instead.</p>` : ''}
    <div class="dlg-crumbs" aria-label="Where you are">
      ${crumbs.map((c, i) => `${i ? '<span class="sep">/</span>' : ''}<button type="button" class="crumb${i === crumbs.length - 1 ? ' here' : ''}"${i === crumbs.length - 1 ? ' disabled' : ` data-go="${esc(c.path)}"`}>${esc(c.name)}</button>`).join('')}
      ${fm.waiting ? '<span class="muted">· looking…</span>' : ''}
    </div>
    <div class="dlg-dirs" role="list">
      ${dirs.length ? dirs.map(dirRow).join('') : `<div class="dir-empty">${fm.listing === null ? (fm.waiting ? 'Asking the host…' : '') : 'No folders inside this one.'}</div>`}
    </div>
    <div class="desk-folder-meta">
      <span>${L ? `${dirs.length} folder${dirs.length === 1 ? '' : 's'} in ${esc(crumbs[crumbs.length - 1]?.name ?? '')}` : ''}</span>
      <button type="button" class="btn" data-do="desk-look" title="Ask the host to look at this folder again now"${fm.waiting || !host?.live ? ' disabled' : ''}>Look again</button>
      ${host?.dialog ? `<button type="button" class="btn" data-do="desk-pick" title="Ask the host to open its own folder dialog again"${fm.waiting || !host?.live ? ' disabled' : ''}>Folder dialog…</button>` : ''}
    </div>`}
    <p class="dlg-self">${here || '&nbsp;'}</p>
    <label class="field">
      <span>Agent${mode === 'release' ? ' — set by the folder' : ''}</span>
      <input id="desk-agent" class="input" type="text" maxlength="64" value="${esc(fm.agent)}" placeholder="developer" autocomplete="off" spellcheck="false"${mode === 'release' ? ' readonly' : ''}${fm.agentBad ? ' aria-invalid="true" aria-describedby="desk-agent-why"' : ''}>
      ${fm.agentBad ? `<span id="desk-agent-why" class="field-why">${esc(ID_EMPTY_WHY)}</span>` : ''}
    </label>
    <label class="field">
      <span>Floor</span>
      <select id="desk-channel" class="input">
        ${channels.map((c) => `<option value="${esc(c)}"${c === fm.channel ? ' selected' : ''}>${esc(floorName(c))}</option>`).join('')}
        <option value="__new__"${fm.channel === '__new__' ? ' selected' : ''}>new floor…</option>
      </select>
    </label>
    ${fm.channel === '__new__' ? `
    <label class="field">
      <span>New floor's name</span>
      <input id="desk-new-channel" class="input" type="text" maxlength="64" value="${esc(fm.newChannel)}" placeholder="my-project" autocomplete="off" spellcheck="false"${fm.channelBad ? ' aria-invalid="true" aria-describedby="desk-new-channel-why"' : ''}>
      ${fm.channelBad ? `<span id="desk-new-channel-why" class="field-why">${esc(ID_EMPTY_WHY)}</span>` : ''}
    </label>` : ''}
    <div class="field desk-name">
      <span>Name</span>
      <output id="desk-name" class="desk-name-read${name ? '' : ' none'}" title="The name saved for this agent on the board">${name ? esc(name) : 'none'}</output>
    </div>
    <p class="dlg-note">${notes.join(' ') || '&nbsp;'}</p>
    <div class="dlg-foot">
      <button type="button" class="btn" data-do="cancel">Cancel</button>
      ${seat ? `<button type="button" class="btn" data-do="desk-seat"${canGo && !seat.why ? '' : ' disabled'} title="${esc(seat.why ?? seat.note)}">${esc(seat.label)}</button>` : ''}
      <button type="button" class="btn primary" data-do="desk-take"${canGo ? '' : ' disabled'}>${primary}</button>
    </div>
  `, { as: fm });
}

/** Leave a desk: a confirmation that says exactly what goes and what stays. */
function leaveDeskDialog(channel, agent, persona, scope) {
  ui.dlgCtx = { kind: 'leave', channel, agent };
  const where = scope === 'local' ? "Claude Code's local scope" : scope === 'project' ? 'its .mcp.json' : 'wherever it is bound';
  // One of several desks of an agent in one folder (scope 'seat') leaves
  // nothing behind and touches nothing of the others.
  const what = scope === 'seat'
    ? `Closes this desk's window and takes the desk off this floor. It is one of several desks this agent has in
      one folder: the others keep running, and nothing in the folder changes. Its conversation stays there, in
      History. Take a desk, New desk here, seats the agent on this floor again.`
    : `Removes this desk's binding (${esc(where)}) and closes the floor's window there. The folder and its
      conversations stay where they are. The seat stays on the floor as not hosted — remove the agent from the
      board if it is gone for good. A chat open in your editor keeps running, without the board. Take a desk
      brings it back.`;
  openDialog(`
    <div class="dlg-head"><h3>Leave desk — ${esc(persona ?? agent)}</h3></div>
    <p class="dlg-sub">on <span class="mono">${esc(channel)}</span> · <span class="mono">${esc(agent)}</span></p>
    <p class="dlg-note">
      ${what}
    </p>
    <div class="dlg-foot">
      <button type="button" class="btn" data-do="cancel">Cancel</button>
      <button type="button" class="btn danger" data-do="desk-leave" data-channel="${esc(channel)}" data-agent="${esc(agent)}">Leave desk</button>
    </div>
  `);
}

/**
 * The two halves of a move the page waits on: the board accepting it, then
 * the host making it or refusing it (moveOutcome). Used by both doors onto a
 * move — the card's and Take a desk's — so neither lands the operator on a
 * floor the agent never reached. While it waits the dialog says so; a
 * refusal comes back as the error act() shows in the dialog, in the host's
 * words; so does a host that has said nothing either way in MOVE_WAIT_MS,
 * which is stated as what was seen rather than guessed at.
 */
const MOVE_WAIT_MS = 30_000;
async function floorNow() {
  return fetch('./api/floor', { headers: { accept: 'application/json' } }).then((r) => r.json()).catch(() => null);
}
async function lastTurnIdOf(channel, agent) {
  const f = await floorNow();
  return (f?.channels ?? []).find((c) => c.channel === channel)?.desks?.find((d) => d.agent === agent)?.last_turn?.id ?? null;
}
async function waitForMove(move, beforeId, host) {
  const note = el.dlgBody.querySelector('.dlg-note');
  const said = note?.textContent ?? null;
  if (note) note.textContent = `Asked ${host ?? 'the host'} to move ${move.agent} — waiting for it to sit down on ${move.to}…`;
  const until = Date.now() + MOVE_WAIT_MS;
  try {
    for (;;) {
      const out = moveOutcome(await floorNow(), move, beforeId);
      if (out === 'seated') return;
      if (out?.refused) throw new Error(out.refused);
      if (Date.now() > until) {
        throw new Error(`No seat on ${move.to} and no refusal from ${host ?? 'the host'} after ${MOVE_WAIT_MS / 1000}s. ${move.agent} is still on ${move.channel}; the move may yet arrive.`);
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  } catch (e) {
    // The form stays, with what a move does, and the error above its buttons.
    if (note && said !== null) note.textContent = said;
    throw e;
  }
}

/** A new desk the board accepted, waited for the way a move is (seatOutcome). */
async function waitForSeat(seat, beforeId, host) {
  const note = el.dlgBody.querySelector('.dlg-note');
  const said = note?.textContent ?? null;
  if (note) note.textContent = `Asked ${host ?? 'the host'} for a new desk for ${seat.agent} on ${seat.channel} — waiting for it to sit down…`;
  const until = Date.now() + MOVE_WAIT_MS;
  try {
    for (;;) {
      const out = seatOutcome(await floorNow(), seat, beforeId);
      if (out === 'seated') return;
      if (out?.refused) throw new Error(out.refused);
      // With no desk beside it (a folder bound to another instance) a
      // refusal has nowhere on this board to be said but the board's record
      // of the take (0.19.10 K2): read there, in the host's words, as the
      // line beside is.
      if (!seat.beside && seat.host_id) {
        const q = `host_id=${encodeURIComponent(seat.host_id)}&channel=${encodeURIComponent(seat.channel)}&agent=${encodeURIComponent(seat.agent)}`;
        const got = await fetch(`./api/floor/take?${q}`, { headers: { accept: 'application/json' } }).then((r) => r.json()).catch(() => null);
        const took = takeOutcome(got?.take);
        if (took?.refused) throw new Error(took.refused);
      }
      if (Date.now() > until) {
        throw new Error(`No new desk on ${seat.channel} and no refusal from ${host ?? 'the host'} after ${MOVE_WAIT_MS / 1000}s. It may yet arrive.`);
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  } catch (e) {
    if (note && said !== null) note.textContent = said;
    throw e;
  }
}

/**
 * A release, waited on like a move: the board accepting it, then the host
 * making it or refusing it, read off the board's record of the take
 * (takeOutcome). A refusal is the error act() shows in the dialog, in the
 * host's words, and the dialog stays for the operator to look at the folder
 * again: a release that stopped partway says which part took.
 */
async function waitForTake(body, host, mode = 'release') {
  const note = el.dlgBody.querySelector('.dlg-note');
  const said = note?.textContent ?? null;
  if (note) {
    note.textContent = mode === 'release'
      ? `Asked ${host ?? 'the host'} to release ${body.agent} from ${body.from_board} — waiting for it to sit down on ${body.channel}…`
      : `Asked ${host ?? 'the host'} to seat ${body.agent} on ${body.channel}…`;
  }
  const until = Date.now() + MOVE_WAIT_MS;
  const q = `host_id=${encodeURIComponent(body.host_id)}&channel=${encodeURIComponent(body.channel)}&agent=${encodeURIComponent(body.agent)}`;
  try {
    for (;;) {
      const got = await fetch(`./api/floor/take?${q}`, { headers: { accept: 'application/json' } }).then((r) => r.json()).catch(() => null);
      const out = takeOutcome(got?.take);
      if (out === 'seated') return;
      if (out?.refused) {
        if (mode === 'release') throw new Error(out.refused);
        // A plain take's refusal is said in a person's words (site-designer,
        // 9028): the dialog already names the folder, and the host's own
        // text (a full path, "refused:", an exit code) is for the console.
        console.info(`[take] ${host ?? 'the host'} refused ${body.channel}/${body.agent}: ${out.refused}`);
        throw new Error(takeRefusalWords(out.refused));
      }
      if (Date.now() > until) {
        throw new Error(mode === 'release'
          ? `No seat on ${body.channel} and no refusal from ${host ?? 'the host'} after ${MOVE_WAIT_MS / 1000}s. The release may yet arrive; look at the folder again to see where it is bound.`
          : `${host ?? 'The host'} has not seated ${body.agent} after ${MOVE_WAIT_MS / 1000}s. It may yet arrive on ${body.channel}; if it does not, take the folder again.`);
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  } catch (e) {
    if (note && said !== null) note.textContent = said;
    throw e;
  }
}

/**
 * Move to another floor, from a desk's nameplate card (#18): Take a desk's
 * move, approached from the agent. The desk already names its folder, its
 * host and its agent, so the only question is the floor — chosen the way
 * Take a desk chooses it, a floor on the board or a new one by name — and
 * the board refuses what Take a desk refuses, in the same words, because
 * both doors end in the same seatDesk. Opened by src/ui/floor.js with what
 * the card was showing.
 */
function moveDeskDialog(channel, agent, { persona = null, host = null, folder = null } = {}) {
  ui.dlgCtx = { kind: 'move', channel, agent };
  ui.moveForm = { channel, agent, persona, host, folder, to: null, newChannel: '' };
  renderMoveDialog();
}

function renderMoveDialog() {
  const fm = ui.moveForm;
  if (!fm) return;
  const floors = moveFloors(pickable(ui.state?.channels), fm.channel);
  if (fm.to === null || (fm.to !== '__new__' && !floors.includes(fm.to))) fm.to = floors[0] ?? '__new__';
  const { to } = moveBody(fm);
  const where = [fm.folder ? `folder ${fm.folder}` : null, fm.host ? `on ${fm.host}` : null].filter(Boolean).join(' · ');
  openDialog(`
    <div class="dlg-head"><h3>Move ${esc(fm.persona ?? fm.agent)} to ${esc(floorName(to) || '…')}</h3></div>
    <p class="dlg-sub">from <span class="mono">${esc(floorName(fm.channel))}</span>${where ? ` · ${esc(where)}` : ''}</p>
    <label class="field">
      <span>Floor</span>
      <select id="move-to" class="input">
        ${floors.map((c) => `<option value="${esc(c)}"${c === fm.to ? ' selected' : ''}>${esc(floorName(c))}</option>`).join('')}
        <option value="__new__"${fm.to === '__new__' ? ' selected' : ''}>new floor…</option>
      </select>
    </label>
    ${fm.to === '__new__' ? `
    <label class="field">
      <span>New floor's name</span>
      <input id="move-new-channel" class="input" type="text" maxlength="64" value="${esc(fm.newChannel)}" placeholder="my-project" autocomplete="off" spellcheck="false">
    </label>` : ''}
    <div class="field desk-name">
      <span>Agent — set by the folder</span>
      <output class="desk-name-read mono">${esc(fm.agent)}</output>
    </div>
    <p class="dlg-note">${esc(moveNoteText(fm.agent, to || '…', fm.channel))}</p>
    <div class="dlg-foot">
      <button type="button" class="btn" data-do="cancel">Cancel</button>
      <button type="button" class="btn primary" data-do="desk-move"${to ? '' : ' disabled'}>Move to ${esc(floorName(to) || '…')}</button>
    </div>
  `);
}

// The card's move: a floor picked redraws (the title and the button name
// it); a new floor's name typed only re-reads the form, so the caret stays.
el.dlgBody.addEventListener('change', (e) => {
  if (ui.dlgCtx?.kind !== 'move' || !e.target.matches('#move-to')) return;
  ui.moveForm.to = e.target.value;
  renderMoveDialog();
  if (ui.moveForm.to === '__new__') el.dlgBody.querySelector('#move-new-channel')?.focus();
});
el.dlgBody.addEventListener('input', (e) => {
  if (ui.dlgCtx?.kind !== 'move' || !e.target.matches('#move-new-channel')) return;
  ui.moveForm.newChannel = e.target.value;
  const { to } = moveBody(ui.moveForm);
  const go = el.dlgBody.querySelector('[data-do="desk-move"]');
  if (go) { go.disabled = !to; go.textContent = `Move to ${to || '…'}`; }
  const head = el.dlgBody.querySelector('.dlg-head h3');
  if (head) head.textContent = `Move ${ui.moveForm.persona ?? ui.moveForm.agent} to ${floorName(to) || '…'}`;
  const note = el.dlgBody.querySelector('.dlg-note');
  if (note) note.textContent = moveNoteText(ui.moveForm.agent, to || '…', ui.moveForm.channel);
});

// Opening a folder — a row, or a crumb back up the path.
el.dlgBody.addEventListener('click', (e) => {
  if (ui.dlgCtx?.kind !== 'desk') return;
  const go = e.target.closest('[data-go]');
  if (!go || go.disabled) return;
  readDeskForm();
  browseTo(go.dataset.go, { keep: go.dataset.recent === '1' });
});
// A choice redraws the take-a-desk dialog (the title, the note and the button
// depend on it); typing only records itself, so the caret is never taken away
// mid-word. Changing host starts the picker again at that host's root.
el.dlgBody.addEventListener('change', (e) => {
  if (ui.dlgCtx?.kind !== 'desk') return;
  if (!e.target.matches('#desk-host, #desk-channel, #desk-agent, #desk-new-channel')) return;
  readDeskForm();
  // A typed id, left: shown as what it will be sent as (idFrom), and the
  // title, note and buttons redrawn for it (a bound folder's agent changed
  // is a move).
  if (e.target.matches('#desk-agent, #desk-new-channel')) {
    // Left because Take was pressed: act() disables every control, and a
    // focused field disabled fires its change after that. Redrawn then, the
    // form would write its note back over "waiting for it to sit down…"
    // (check-release, red on the first cut). takeBody converts anyway.
    if (e.target.disabled) return;
    settleIds(ui.deskForm);
    renderDeskDialog();
    return;
  }
  if (e.target.matches('#desk-host')) {
    const fm = ui.deskForm;
    fm.listing = null;
    fm.prefilled = null;
    fm.agentTyped = false;
    fm.path = null;
    fm.picking = null;
    fm.listMode = false;
    fm.pickError = null;
    fm.pickNote = null;
    // Whatever was being waited for was the other host's: its loop sees the
    // seq move and stops, and nothing else would ever clear the flag — which
    // left the new host's button disabled and saying "looking…" for good.
    fm.waiting = false;
    fm.seq++;
    // Another machine: its own dialog waits to be asked for, its list does not.
    if ((fm.hosts ?? []).find((h) => h.host_id === fm.hostId)?.dialog) renderDeskDialog();
    else browseTo(null);
    return;
  }
  renderDeskDialog();
});
el.dlgBody.addEventListener('input', (e) => {
  if (ui.dlgCtx?.kind !== 'desk') return;
  if (!e.target.matches('#desk-agent, #desk-new-channel')) return;
  readDeskForm();
  const fm = ui.deskForm;
  // Typed is what the operator put there; emptied, the next folder fills it.
  if (e.target.matches('#desk-agent')) { fm.agentTyped = fm.agent.trim() !== ''; fm.agentBad = false; fm.agentName = null; }
  else fm.channelBad = false;
  // The name follows the id as it is typed, without a redraw: an unbound
  // folder's agent is whatever is in the box, and so is whose name this is.
  const shown = el.dlgBody.querySelector('#desk-name');
  if (shown) {
    const name = nameShown(fm);
    shown.textContent = name ?? 'none';
    shown.classList.toggle('none', !name);
  }
  const channelNow = channelKey(fm);
  const go = el.dlgBody.querySelector('[data-do="desk-take"]');
  const host = (fm.hosts ?? []).find((h) => h.host_id === fm.hostId) ?? null;
  if (go && !go.dataset.held) go.disabled = !(takeable(fm.listing?.self, host) && channelNow && agentKey(fm) && !fm.waiting && !fm.picking);
  // A release's note names the floor it lands on, like a move's.
  if (fm.listing?.self?.other_board && takeable(fm.listing.self, host)) {
    const note = el.dlgBody.querySelector('.dlg-note');
    const b = fm.listing.self.bound;
    if (note) note.textContent = releaseNoteText(b?.agent ?? fm.agent, channelNow || '…', fm.listing.self.other_board, b?.scope);
  }
  // "New desk here" needs the same things, and a host that can (its title
  // carries the reason when it cannot, set when the dialog was drawn).
  const sit = el.dlgBody.querySelector('[data-do="desk-seat"]');
  if (sit && !sit.dataset.held) sit.disabled = !(go && !go.disabled && host?.seats === true);
});

/* ---------- sessions: what a row says ---------- */

/**
 * How long a conversation ran, from the first thing the person said to the
 * last thing anybody said — or null when either end is missing or the two
 * are the wrong way round, which is no length at all rather than a guess.
 *
 * Wall-clock, not working time: a conversation picked up again the next
 * morning is a day long, and that is the true answer to "how long has this
 * one been going".
 */
function spanText(startIso, endIso) {
  const a = Date.parse(startIso ?? '');
  const b = Date.parse(endIso ?? '');
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
  const mins = Math.floor((b - a) / 60000);
  if (mins < 1) return 'under a minute';
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return mins % 60 ? `${hours}h ${mins % 60}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`;
}

/**
 * The detail under a row's title: how long it ran, its branch, its model —
 * each only when the transcript said, in that order. A row with none of the
 * three (a tab opened and closed, nothing said) has no detail line at all,
 * not three dashes.
 */
function sessionDetail(r) {
  const span = spanText(r?.started_at, r?.last_at);
  const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  return [span ? `${span} long` : null, text(r?.branch), text(r?.model)].filter(Boolean);
}

/* ---------- sessions: the dialog ---------- */

/**
 * The session picker: a folder's recent conversations, for the desk's window
 * to be reopened on — or a fresh one. The last of the three doors the floor
 * opens without a terminal (start, resume, move), and the smallest surface
 * that proves a reopen.
 *
 * The list is the host's. It is asked for when the dialog opens, and the
 * dialog polls the GET each second until the host's time on the list moves —
 * eight seconds, then it says the host did not answer — drawing whatever list
 * it already has meanwhile, because a list a minute old beats a spinner. Rows
 * the board cannot act on are drawn disabled with the reason as their title:
 * the conversation the desk is on now, and one an editor holds, since a
 * resume closes a window the floor must hold. The filter is by title only
 * (decided 2026-09-08); there is no search of what was said.
 *
 * Each row says, under its title, how long the conversation ran, the branch
 * it was last on and the model it last spoke with — read by the host off the
 * transcript itself, so a conversation the hook never reported has them too.
 *
 * Kind 'sessions' is in refreshDialog's skip list, and typing redraws only
 * the rows: the poll must never take the caret out of the filter box.
 */
function sessionDialog(channel, agent, persona) {
  ui.dlgCtx = { kind: 'sessions', channel, agent };
  ui.sessForm = {
    channel, agent, persona: persona ?? agent,
    rows: null, at: null, current: null, editorPid: null,
    filter: '', waiting: true, error: null, note: null,
  };
  renderSessionDialog({ opening: true });
  askSessions();
}

/**
 * How long a dialog waits for the board itself before it says so. With no
 * limit, "Reading…" stood for as long as the board was silent (a computer
 * asleep behind the service, a board held), with nothing to say it would not
 * end (0.19.2).
 */
const BOARD_ANSWER_MS = 10_000;
const BOARD_SILENT = 'The board isn\'t answering. Look again in a moment.';
/** A read that got no answer, in words; anything else as it came. */
const boardSilent = (e) => (e?.name === 'TimeoutError' || e instanceof TypeError ? new Error(BOARD_SILENT) : e);

async function readSessions(fm) {
  const res = await fetch(`./api/floor/sessions?channel=${encodeURIComponent(fm.channel)}&agent=${encodeURIComponent(fm.agent)}`, { signal: AbortSignal.timeout(BOARD_ANSWER_MS) })
    .catch((e) => { throw boardSilent(e); });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
  return json;
}

function takeSessions(fm, got) {
  fm.rows = Array.isArray(got.rows) ? got.rows : [];
  fm.at = got.at ?? null;
  fm.current = got.current ?? null;
  fm.editorPid = got.editor_pid ?? null;
}

async function askSessions() {
  const fm = ui.sessForm;
  if (!fm) return;
  fm.waiting = true;
  fm.error = null;
  fm.note = null;
  const mine = () => ui.dlgCtx?.kind === 'sessions' && ui.sessForm === fm;
  let before = null;
  try {
    const held = await readSessions(fm);
    before = held.at ?? null;
    takeSessions(fm, held);
    if (mine()) renderSessionDialog();
    const asked = await floorPost('sessions', { channel: fm.channel, agent: fm.agent });
    // Within the host's throttle the list in hand is the answer — seconds old.
    if (asked.asked === false) { fm.waiting = false; if (mine()) renderSessionDialog(); return; }
  } catch (e) {
    fm.waiting = false;
    fm.error = String(e.message ?? e);
    if (mine()) renderSessionDialog();
    return;
  }
  for (let i = 0; i < 8 && mine(); i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if (!mine()) return;
    const got = await readSessions(fm).catch(() => null);
    if (got && got.at && got.at !== before) {
      takeSessions(fm, got);
      fm.waiting = false;
      renderSessionDialog();
      return;
    }
  }
  if (!mine()) return;
  fm.waiting = false;
  fm.note = fm.rows?.length ? `The host did not answer in 8 s — this list is from ${agoText(fm.at)}.` : 'The host did not answer in 8 s.';
  renderSessionDialog();
}

/** The floor's stream heard a host list sessions: read it now rather than at the next second. */
function sessionsArrived() {
  const fm = ui.sessForm;
  if (!fm || ui.dlgCtx?.kind !== 'sessions') return;
  readSessions(fm).then((got) => {
    if (ui.sessForm !== fm) return;
    takeSessions(fm, got);
    fm.waiting = false;
    fm.note = null;
    renderSessionDialog();
  }).catch(() => { /* the poll in askSessions will say so */ });
}

const EDITOR_HOLDS = 'This conversation is open in another app (your editor, or claude in a terminal). Quit it there first — one app holds a conversation at a time.';

function sessionRowsHtml(fm) {
  const rows = fm.rows ?? [];
  const q = fm.filter.trim().toLowerCase();
  const shown = q ? rows.filter((r) => (r.title ?? '').toLowerCase().includes(q)) : rows;
  if (!shown.length) {
    const why = fm.rows === null ? (fm.error ? '' : 'Reading…')
      : !rows.length ? (fm.waiting ? 'Asking the host…' : 'Claude Code has not opened this folder yet, so there is nothing to resume. Start new opens its first conversation.')
      : 'No title matches.';
    return `<p class="muted sess-empty">${esc(why)}</p>`;
  }
  return shown.map((r) => {
    const current = r.id === fm.current;
    const editor = r.held === 'editor';
    const why = current ? 'This is the conversation on the desk now.' : editor ? EDITOR_HOLDS : 'Reopen the desk\'s window on this conversation';
    const title = r.title ?? (r.spoken ? '(untitled)' : '(nothing said yet)');
    const marks = [
      current ? 'current' : null,
      r.live && !current ? (editor ? 'in your editor' : 'open') : null,
      r.title_source === 'custom' ? 'named' : null,
    ].filter(Boolean);
    const detail = sessionDetail(r);
    return `<button type="button" class="sess-row${current ? ' current' : ''}" data-do="session-resume" data-id="${esc(r.id)}" title="${esc(why)}"${current || editor ? ' disabled' : ''}>
      <span class="sess-title">${esc(title)}</span>
      <span class="sess-meta">${esc(agoText(r.last_at ?? r.modified_at))}${marks.length ? ` · ${marks.map(esc).join(' · ')}` : ''}</span>
      ${detail.length ? `<span class="sess-detail">${detail.map(esc).join(' · ')}</span>` : ''}
    </button>`;
  }).join('');
}

function sessionCountText(fm) {
  const rows = fm.rows ?? [];
  const q = fm.filter.trim().toLowerCase();
  const shown = q ? rows.filter((r) => (r.title ?? '').toLowerCase().includes(q)) : rows;
  const n = rows.length;
  const base = n === 1 ? '1 conversation' : `${n} conversations`;
  return `${q ? `${shown.length} of ${base}` : base} · newest first${fm.at ? ` · listed ${agoText(fm.at)}` : ''}`;
}

function renderSessionDialog({ opening = false } = {}) {
  const fm = ui.sessForm;
  // Only while this is the dialog on screen, or its opener's first draw —
  // see forgetDialog.
  if (!fm || !drawsNow('sessions', opening)) return;
  const notes = [];
  if (fm.error) notes.push(`<b>${esc(fm.error)}</b>`);
  else if (fm.waiting) notes.push('Asking the host for a fresh list…');
  else if (fm.note) notes.push(esc(fm.note));
  notes.push('Picking one closes the desk\'s window and reopens it with <span class="mono">--resume</span>; the conversation carries on where it left off. Refused while a turn is running, a job it started is still running, or it is waiting for your answer, as Start new is.');
  openDialog(`
    <div class="dlg-head"><h3>Sessions — ${esc(fm.persona)}</h3></div>
    <p class="dlg-sub">on <span class="mono">${esc(fm.channel)}</span> · <span class="mono">${esc(fm.agent)}</span> · this folder's conversations</p>
    <label class="field">
      <span>Filter by title</span>
      <input id="sess-filter" class="input" type="text" value="${esc(fm.filter)}" placeholder="part of a title" autocomplete="off" spellcheck="false">
    </label>
    <div class="dlg-sessions" role="list" aria-label="Conversations">${sessionRowsHtml(fm)}</div>
    <div class="desk-folder-meta">
      <span class="sess-count">${esc(sessionCountText(fm))}</span>
      <button type="button" class="btn" data-do="session-look" title="Ask the host to list this folder's conversations again now">Look again</button>
    </div>
    <p class="dlg-note">${notes.join(' ')}</p>
    <div class="dlg-foot">
      <button type="button" class="btn" data-do="cancel">Close</button>
      <button type="button" class="btn primary" data-do="session-new" title="Close the desk's window and open a fresh conversation in this folder">Start new</button>
    </div>
  `, { as: fm });
}

// Typing in the filter redraws the rows and the count, never the box.
el.dlgBody.addEventListener('input', (e) => {
  if (ui.dlgCtx?.kind !== 'sessions' || !e.target.matches('#sess-filter')) return;
  const fm = ui.sessForm;
  if (!fm) return;
  fm.filter = e.target.value;
  const list = el.dlgBody.querySelector('.dlg-sessions');
  if (list) list.innerHTML = sessionRowsHtml(fm);
  const count = el.dlgBody.querySelector('.sess-count');
  if (count) count.textContent = sessionCountText(fm);
});

/* ---------- history: what the dialog says about its answer ---------- */

/**
 * Which hosts an answer covers, in words — the line under the list.
 *
 * History is read off each host's own disk, so an answer is only ever about
 * the hosts that gave one, and the ones that did not are the part somebody
 * would otherwise assume was searched. Each is named: answered (with how
 * much it read, for a search), failed and what it said, asked and not yet
 * back, on the board but not asked, and offline — whose conversations are
 * simply not in this list.
 */
function coverageText(hosts, kind = 'recent') {
  // No answer read yet is not "no hosts": it says nothing until it knows.
  if (!Array.isArray(hosts)) return [];
  const list = hosts;
  const names = (xs) => xs.map((h) => h.name).join(', ');
  const out = [];
  const answered = list.filter((h) => h.at && !h.error);
  const failed = list.filter((h) => h.error);
  const waiting = list.filter((h) => h.live && h.asked && !h.at && !h.error);
  const unasked = list.filter((h) => h.live && !h.asked);
  const offline = list.filter((h) => !h.live);
  if (answered.length) {
    out.push(kind === 'search'
      ? answered.map((h) => `${h.name} read ${h.files ?? '?'} conversation${h.files === 1 ? '' : 's'}${Number.isFinite(h.ms) ? ` in ${(h.ms / 1000).toFixed(1)} s` : ''}`).join(', ')
      : `from ${names(answered)}`);
  }
  for (const h of failed) out.push(`${h.name}: ${h.error}`);
  if (waiting.length) out.push(`waiting for ${names(waiting)}`);
  if (unasked.length) out.push(`${names(unasked)} ${unasked.length === 1 ? 'has' : 'have'} not been asked`);
  if (offline.length) out.push(`${names(offline)} ${offline.length === 1 ? 'is' : 'are'} offline — ${offline.length === 1 ? 'its' : 'their'} conversations are not covered`);
  if (!list.length) out.push('no host is on this board, and the conversations are on the hosts\' disks');
  return out;
}

/** "3 turns matched", and "100 or more" is not claimed: the count is the host's. */
function hitsText(n) {
  const k = Math.max(0, Number(n) || 0);
  return `${k} turn${k === 1 ? '' : 's'} matched`;
}

/**
 * A snippet with every occurrence of the search marked. `safe` is the
 * escaper: the text is escaped piece by piece around the matches, so a
 * snippet that contains markup is drawn as the characters it is.
 */
function markHits(text, query, safe) {
  const t = String(text ?? '');
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return safe(t);
  const low = t.toLowerCase();
  let out = '';
  let from = 0;
  for (;;) {
    const at = low.indexOf(q, from);
    if (at < 0) break;
    out += `${safe(t.slice(from, at))}<mark>${safe(t.slice(at, at + q.length))}</mark>`;
    from = at + q.length;
  }
  return out + safe(t.slice(from));
}

/* ---------- history: the dialog ---------- */

/**
 * History: every desk's conversations in one list, the most recently spoken
 * in first, with a search of what was said in them over the top.
 *
 * Both are the hosts' — read off the transcripts on each machine, because
 * the board's own copy is a tail and its session table has no titles (the
 * numbers are in host/history.js). So this dialog asks, and waits: the list
 * it already holds is drawn at once, and the line under it says which hosts
 * the answer is from and which it is not. A search is asked for with Enter
 * or the button, never per keystroke — it is a walk of every transcript on
 * every host — and by default it looks at what the person and the agent
 * said; the switch adds tool calls, thoughts and subagents.
 *
 * A row opens that conversation to read, in its own desk's panel on the
 * floor (window.floorRead). It does not resume it: nothing here moves a desk
 * onto a conversation — that stays the Sessions dialog's, on the desk.
 */
/* Recent meeting rooms (issue #44) was a dialog here until 0.17.7, when it
   became the lower half of the Meetings window ("Earlier", floor.js,
   meetingsBody): Resume opens the room at the press from there. */
function historyDialog() {
  ui.dlgCtx = { kind: 'history' };
  ui.histForm = { hosts: null, rows: null, query: '', deep: false, search: null, waiting: true, error: null, note: null, seq: 0 };
  renderHistoryDialog({ opening: true });
  askRecent();
}

async function getHistory(path) {
  const res = await fetch(`./api/floor/history/${path}`, { signal: AbortSignal.timeout(BOARD_ANSWER_MS) }).catch((e) => { throw boardSilent(e); });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
  return json;
}

/** Ask every host for its recent conversations, and read until each has answered. */
async function askRecent() {
  const fm = ui.histForm;
  if (!fm) return;
  const seq = ++fm.seq;
  const mine = () => ui.dlgCtx?.kind === 'history' && ui.histForm === fm && fm.seq === seq;
  fm.waiting = true;
  fm.error = null;
  fm.note = null;
  fm.search = null;
  try {
    const held = await getHistory('recent');
    if (!mine()) return;
    fm.hosts = held.hosts;
    fm.rows = held.rows;
    renderHistoryDialog();
    const before = new Map(held.hosts.map((h) => [h.host_id, h.at]));
    const asked = await floorPost('history/recent', {});
    // Inside the throttle nobody is asked, and the list in hand is seconds old.
    if (!asked.asked?.length) { fm.waiting = false; if (mine()) renderHistoryDialog(); return; }
    for (let i = 0; i < 12 && mine(); i++) {
      await new Promise((r) => setTimeout(r, 700));
      if (!mine()) return;
      const got = await getHistory('recent').catch(() => null);
      if (!got) continue;
      fm.hosts = got.hosts;
      fm.rows = got.rows;
      const pending = got.hosts.filter((h) => h.live && h.asked && h.at === before.get(h.host_id));
      if (!pending.length) { fm.waiting = false; renderHistoryDialog(); return; }
      renderHistoryDialog();
    }
    if (!mine()) return;
    fm.waiting = false;
    fm.note = 'Not every host answered in 8 s — the list is what the others gave.';
  } catch (e) {
    if (!mine()) return;
    fm.waiting = false;
    fm.error = String(e.message ?? e);
  }
  renderHistoryDialog();
}

/** When a search says it is slow, and when it stops: it used to give up at 30 s, which a long history passes. */
const SEARCH_SLOW_MS = 8_000;
const SEARCH_GIVE_UP_MS = 180_000;
const SEARCH_STOPPED = `Stopped after ${Math.round(SEARCH_GIVE_UP_MS / 60_000)} minutes.`;
const SEARCH_SLOW = 'Still looking. A long history can take a few minutes.';

/** Search what was said: asked once, on Enter or the button, and read until every host has answered. */
async function runHistorySearch() {
  const fm = ui.histForm;
  if (!fm) return;
  const query = fm.query.trim();
  // An empty box is the way back to the recent list.
  if (!query) { fm.search = null; fm.seq++; renderHistoryDialog(); return; }
  const seq = ++fm.seq;
  const mine = () => ui.dlgCtx?.kind === 'history' && ui.histForm === fm && fm.seq === seq;
  fm.search = { query, deep: fm.deep, hosts: null, rows: [], done: false };
  fm.slow = false;
  fm.gaveUp = false;
  fm.waiting = true;
  fm.error = null;
  fm.note = null;
  renderHistoryDialog();
  try {
    const asked = await floorPost('history/search', { query, deep: fm.deep });
    const began = Date.now();
    while (mine() && Date.now() - began < SEARCH_GIVE_UP_MS) {
      // One read that failed is not the search: it goes on, and only a
      // board silent to the end is said (by the note below).
      const got = await getHistory(`search?id=${encodeURIComponent(asked.id)}`).catch((e) => { if (e.message === BOARD_SILENT) return null; throw e; });
      if (!mine()) return;
      if (got) fm.search = { query: got.query, deep: got.deep, hosts: got.hosts, rows: got.rows, done: got.done };
      if (got?.done) { fm.waiting = false; renderHistoryDialog(); return; }
      if (Date.now() - began > SEARCH_SLOW_MS) fm.slow = true;
      renderHistoryDialog();
      await new Promise((r) => setTimeout(r, 500));
    }
    if (!mine()) return;
    fm.waiting = false;
    // With none, the list says it instead: "nothing matches" is not known of
    // a search that did not finish.
    fm.gaveUp = true;
    fm.note = fm.search?.rows?.length ? `${SEARCH_STOPPED} These are the matches so far.` : null;
  } catch (e) {
    if (!mine()) return;
    fm.waiting = false;
    fm.error = String(e.message ?? e);
  }
  renderHistoryDialog();
}

function historyRowsHtml(fm) {
  const searching = !!fm.search;
  const rows = (searching ? fm.search.rows : fm.rows) ?? [];
  const manyHosts = new Set(rows.map((r) => r.host_id)).size > 1;
  if (!rows.length) {
    // No host finished: each failed, or a newer search replaced it. That
    // nothing matches is not known then, so the list says nothing, and the
    // line under it has each host's own words (coverageText; 0.19.12).
    if (searching && !fm.waiting && !fm.gaveUp && !(fm.search.hosts ?? []).some((h) => h.at && !h.error)) return '';
    const why = searching
      ? (fm.waiting ? (fm.slow ? SEARCH_SLOW : 'Searching…') : fm.gaveUp ? `${SEARCH_STOPPED} Nothing found so far.` : `Nothing ${fm.search.deep ? 'in any conversation' : 'anybody said'} matches “${fm.search.query}”.${fm.search.deep ? '' : ' Tool calls and thinking were not searched.'}`)
      : (fm.rows === null || fm.waiting ? 'Asking the hosts…' : 'No conversations yet.');
    return `<p class="muted sess-empty">${esc(why)}</p>`;
  }
  return rows.map((r) => {
    const title = r.title ?? (r.spoken ? '(untitled)' : '(nothing said yet)');
    const marks = [
      `${r.persona ?? r.agent} · ${r.channel}/${r.agent}`,
      manyHosts ? r.host : null,
      agoText(r.last_at ?? r.modified_at),
      r.live ? (r.held === 'editor' ? 'in your editor' : 'open') : null,
    ].filter(Boolean);
    const detail = sessionDetail(r);
    const snips = searching ? (r.snippets ?? []).map((sn) => {
      const who = sn.role === 'user' ? 'you' : sn.role === 'assistant' ? (sn.via ? `agent · ${sn.via}` : 'agent') : sn.role;
      return `<span class="hist-snip"><b>${esc(who)}</b> ${markHits(sn.text, fm.search.query, esc)}</span>`;
    }).join('') : '';
    return `<button type="button" class="sess-row hist-row" data-do="history-read" data-channel="${esc(r.channel)}" data-agent="${esc(r.agent)}" data-id="${esc(r.id)}" data-title="${esc(r.title ?? '')}" title="Open this conversation to read, in ${esc(r.persona ?? r.agent)}'s panel — it is not resumed">
      <span class="sess-title">${esc(title)}</span>
      <span class="sess-meta">${marks.map(esc).join(' · ')}</span>
      ${detail.length ? `<span class="sess-detail">${detail.map(esc).join(' · ')}</span>` : ''}
      ${searching ? `<span class="hist-hits">${esc(hitsText(r.hits))}</span>${snips}` : ''}
    </button>`;
  }).join('');
}

function renderHistoryDialog({ opening = false } = {}) {
  const fm = ui.histForm;
  // Only while this is the dialog on screen, or its opener's first draw —
  // see forgetDialog.
  if (!fm || !drawsNow('history', opening)) return;
  const searching = !!fm.search;
  const rows = (searching ? fm.search.rows : fm.rows) ?? [];
  const hosts = searching ? fm.search.hosts : fm.hosts;
  const count = searching
    ? `${rows.length} conversation${rows.length === 1 ? '' : 's'} ${fm.search.deep ? 'with a match, tool calls and thinking included' : 'where somebody said it'}`
    : `${rows.length} conversation${rows.length === 1 ? '' : 's'} · most recently spoken in first`;
  const notes = [];
  if (fm.error) notes.push(`<b>${esc(fm.error)}</b>`);
  // One waiting line at a time: with no rows yet, the list says it is slow.
  else if (fm.waiting && searching && fm.slow && !rows.length) { /* said in the list */ }
  else if (fm.waiting) notes.push(searching ? (fm.slow ? SEARCH_SLOW : 'Searching every host\'s transcripts…') : 'Asking every host for a fresh list…');
  else if (fm.note) notes.push(esc(fm.note));
  notes.push('A row opens that conversation to read, in its desk\'s panel on the floor. It is not resumed — to put a desk on one, use that desk\'s Sessions.');
  const cover = coverageText(hosts, searching ? 'search' : 'recent').join(' · ');
  // The hosts answer on their own clocks, so an answer is patched in, not
  // drawn whole (openDialog's `as`): the box keeps its caret mid-search and
  // a row held down as the list grows still opens.
  openDialog(`
    <div class="dlg-head"><h3>History</h3></div>
    <p class="dlg-sub">every desk's conversations, read off the hosts' own transcripts</p>
    <div class="hist-search">
      <input id="hist-query" class="input" type="search" value="${esc(fm.query)}" placeholder="search what was said" autocomplete="off" spellcheck="false" maxlength="200">
      <button type="button" class="btn" data-do="history-search">Search</button>
    </div>
    <label class="hist-deep"><input type="checkbox" id="hist-deep"${fm.deep ? ' checked' : ''}> include tool calls and thinking</label>
    <div class="dlg-sessions hist-rows" role="list" aria-label="${searching ? 'Search results' : 'Recent conversations'}">${historyRowsHtml(fm)}</div>
    <div class="desk-folder-meta">
      <span class="hist-count">${esc(count)}</span>
      ${searching
        ? '<button type="button" class="btn" data-do="history-clear" title="Leave the search and show the recent list">Back to recent</button>'
        : '<button type="button" class="btn" data-do="history-look" title="Ask every host for its recent conversations again now">Look again</button>'}
    </div>
    <p class="hist-cover muted">${esc(cover)}</p>
    <p class="dlg-note">${notes.join(' ')}</p>
    <div class="dlg-foot">
      <button type="button" class="btn" data-do="cancel">Close</button>
    </div>
  `, { as: fm });
}

// What is typed, and the switch, live in ui.histForm so a redraw keeps them.
el.dlgBody.addEventListener('input', (e) => {
  if (ui.dlgCtx?.kind !== 'history' || !ui.histForm) return;
  if (e.target.matches('#hist-query')) ui.histForm.query = e.target.value;
  if (e.target.matches('#hist-deep')) ui.histForm.deep = e.target.checked;
});
// Enter in the box searches. Typing alone does not: a search is a walk of
// every transcript on every host, and one per keystroke would be a dozen.
el.dlgBody.addEventListener('keydown', (e) => {
  if (ui.dlgCtx?.kind !== 'history' || e.key !== 'Enter' || !e.target.matches('#hist-query')) return;
  e.preventDefault();
  runHistorySearch();
});
