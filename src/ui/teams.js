/*
 * The Teams view (0.18.4; costmo, 2026-12-10, meeting room, his rulings in
 * coordinator 10347; site-designer's SPEC.md, section A and Rule 0). Every
 * team at a glance, one card each, in columns that keep their place: the
 * tablet's Teams view, on the desktop page.
 *
 * Loaded after floor.js and drawn from the floor's own /api/floor, through
 * window.floorTeams (src/ui/floor.js): the same payload, the same desk
 * drawing (person, monitor, bell), and nothing the board says derived a
 * second time (desk.nudge, channel.nudges, meetings[].nudges, needs[]).
 * floor.js calls window.teamsShown(on) when the view switch moves and
 * window.teamsDraw() after each floor poll.
 *
 * Where each team stands is the operator's, kept on the board per operator
 * and per building (GET/POST /api/floor/teams-layout, src/teams-layout.js),
 * so it is the same in every window and on every computer the operator
 * opens the board from.
 */
(() => {
  /* ---------- teams view: what the page decides ----------
     Pure, so test/floor.mjs lifts this section and runs it. */

  // The spec's tokens (A2, A3, A5, A8), and the drawing's own numbers the
  // height estimate counts with. Each of the drawing's numbers is a CSS
  // length in styles.css ("The Teams view"); change both or neither.
  const TEAM_PAD = 24;          // teamPad, each side
  const TEAM_GAP = 14;          // teamColumnGap
  const TEAM_MIN = 340;         // teamColumnMin
  const TEAM_MAX = 440;         // teamColumnMax
  const DESK_MIN = 120;         // deskMin
  const CARD_BORDER = 1;
  const CARD_PAD = 12;
  const CARD_HEAD = 52;         // the header: the name over its "where" line, open or folded
  const BODY_GAP = 8;           // between each meeting box and the desks
  const TILE_PAD = 4;           // round each desk, inside its tile
  const SCENE_RATIO = 74 / 160; // the desk drawing's box (floor.js, TEAM_SCENE)
  const PLATE_GAP = 4;
  // The nameplate is a box of its own, the iPad's (task 497, costmo: "the
  // box that contains the name and status are missing"): a border, 6 above
  // and below, two lines of name (16 each, always), 2, the state's row (18).
  const PLATE_H = 2 + 6 + 32 + 2 + 18 + 6;
  // A meeting box: its border (2), padding (8), heading (28) and a gap (8)
  // over its members, each the same desk as on the team (the iPad's).
  const MEET_BORDER = 2;
  const MEET_PAD = 8;
  const MEET_HEAD = 28;
  const DRAG_SLOP = 4;          // a move this far with the button held is a drag

  /** How many columns at this window width (A3). */
  function teamColumns(width) {
    const avail = Math.max(0, width - 2 * TEAM_PAD);
    const most = Math.max(1, Math.floor((avail + TEAM_GAP) / (TEAM_MIN + TEAM_GAP)));
    const least = Math.max(1, Math.ceil((avail + TEAM_GAP) / (TEAM_MAX + TEAM_GAP)));
    return Math.min(most, least);
  }

  /** How wide each of `n` columns is at this window width. */
  function teamColWidth(width, n) {
    const avail = Math.max(0, width - 2 * TEAM_PAD);
    return (avail - (n - 1) * TEAM_GAP) / n;
  }

  /** Desks a row inside a card this wide (A8): at least two, each at least DESK_MIN. */
  function desksAcross(inner) {
    return Math.max(2, Math.floor(inner / DESK_MIN));
  }

  /** One desk tile's height at this width (its scene, the gap and its nameplate). */
  const tileHeight = (tileW) => TILE_PAD * 2 + (tileW - TILE_PAD * 2) * SCENE_RATIO + PLATE_GAP + PLATE_H;

  /**
   * A card's height, open and folded, from what it holds: its desks (those
   * not in a meeting) and its meeting boxes, each of which holds its members
   * as desks (`meetings`: how many each holds; a number is that many empty
   * boxes). Counted with the drawing's own numbers, so it is the height the
   * card is drawn at, and a re-deal can use it for a card that is folded now
   * (A4: EXPANDED heights) without drawing it open first.
   */
  function teamHeight({ desks = 0, meetings = [] } = {}, colW) {
    const inner = colW - 2 * CARD_BORDER - 2 * CARD_PAD;
    const across = desksAcross(inner);
    const rows = Math.ceil(desks / across);
    const boxes = Array.isArray(meetings) ? meetings : new Array(Number(meetings) || 0).fill(0);
    // A meeting's members stand in the team's own grid: as many a row.
    const meetTile = tileHeight((inner - 2 * MEET_BORDER - 2 * MEET_PAD) / across);
    const meetH = (n) => 2 * MEET_BORDER + 2 * MEET_PAD + MEET_HEAD + (n ? BODY_GAP + Math.ceil(n / across) * meetTile : 0);
    const items = (desks ? 1 : 0) + boxes.length;
    const body = rows * tileHeight(inner / across) + boxes.reduce((h, n) => h + meetH(n), 0) + BODY_GAP * Math.max(0, items - 1);
    const folded = 2 * CARD_BORDER + CARD_HEAD;
    return { folded, expanded: folded + (items ? body + CARD_PAD : 0), across };
  }

  /** The operator's order, read row-wise: every column's first, then every second… (A4). */
  function teamFlatten(columns) {
    const out = [];
    const deepest = Math.max(0, ...columns.map((c) => c.length));
    for (let i = 0; i < deepest; i += 1) for (const c of columns) if (i < c.length) out.push(c[i]);
    return out;
  }

  /** The column a card goes to: the least height so far, the leftmost on a tie. */
  function shortestOf(heights) {
    let at = 0;
    for (let i = 1; i < heights.length; i += 1) if (heights[i] < heights[at]) at = i;
    return at;
  }

  /** Deal `order` into `n` columns, each team to the shortest column so far (A4). */
  function teamDeal(order, n, heightOf) {
    const columns = Array.from({ length: n }, () => []);
    const heights = new Array(n).fill(0);
    for (const id of order) {
      const at = shortestOf(heights);
      columns[at].push(id);
      heights[at] += (heights[at] ? TEAM_GAP : 0) + heightOf(id);
    }
    return columns;
  }

  /**
   * The layout to draw, from the stored one and the teams there are now
   * (A4). With the column count unchanged, every team keeps its place: a
   * team gone is dropped, and a new one goes to the bottom of the shortest
   * column (as drawn: a folded team is its header). With no layout, or a
   * different column count, the teams are re-dealt: in the stored order
   * read row-wise, new teams after it in the board's order, each to the
   * column with the least EXPANDED height so far.
   */
  function teamLayout(stored, ids, n, expandedOf, drawnOf = expandedOf) {
    const here = new Set(ids);
    const folded = [...new Set((stored?.folded ?? []).filter((id) => here.has(id)))];
    const fits = stored && stored.cols === n && Array.isArray(stored.columns) && stored.columns.length === n;
    if (!fits) {
      const seen = new Set();
      const was = (stored?.columns ? teamFlatten(stored.columns) : []).filter((id) => here.has(id) && !seen.has(id) && seen.add(id));
      const order = [...was, ...ids.filter((id) => !seen.has(id))];
      return { cols: n, columns: teamDeal(order, n, expandedOf), folded };
    }
    const placed = new Set();
    const columns = stored.columns.map((c) => c.filter((id) => here.has(id) && !placed.has(id) && placed.add(id)));
    const heights = columns.map((c) => c.reduce((h, id, i) => h + (i ? TEAM_GAP : 0) + drawnOf(id), 0));
    for (const id of ids) {
      if (placed.has(id)) continue;
      const at = shortestOf(heights);
      heights[at] += (columns[at].length ? TEAM_GAP : 0) + drawnOf(id);
      columns[at].push(id);
      placed.add(id);
    }
    return { cols: n, columns, folded };
  }

  /**
   * A layout with each renamed floor under its id now (0.18.4): `renamed` is
   * /api/floor's renamed[], every old floor id with the id it reads as now.
   * The board rewrites the stored layouts itself at a rename (rewriteLayouts
   * in src/rename.js), but this page read its copy before, and teamLayout
   * took the old id for a team gone and the new one for a team new: bottom
   * of the shortest column, fold lost, and draw() saved that over the
   * board's right one (QA, #90 T1). The same layout back when nothing it
   * names was renamed.
   *
   * An old id that is a floor again (`live`, the payload's floors now) is
   * that floor, not the renamed one: followRenames' rule in floor.js, kept
   * here too behind the board's (0.19.8, QA 10418). The board drops such an
   * alias when the name is taken again, so this is the second guard.
   */
  function teamRenamed(layout, renamed, live = null) {
    if (!layout || !Array.isArray(layout.columns)) return layout;
    const here = new Set(live ?? []);
    const to = new Map((renamed ?? []).filter((x) => x?.kind === 'channel' && x.from && x.to && !here.has(x.from)).map((x) => [x.from, x.to]));
    if (!to.size) return layout;
    const ids = [...teamFlatten(layout.columns), ...(layout.folded ?? [])];
    if (!ids.some((id) => to.has(id))) return layout;
    const one = (id) => to.get(id) ?? id;
    return { ...layout, columns: layout.columns.map((c) => c.map(one)), folded: (layout.folded ?? []).map(one) };
  }

  /** Two layouts that would be stored the same. */
  const teamSame = (a, b) => !!a && !!b && a.cols === b.cols
    && JSON.stringify(a.columns) === JSON.stringify(b.columns)
    && JSON.stringify([...a.folded].sort()) === JSON.stringify([...b.folded].sort());

  /** `id` put at `index` of column `col` (the index counted without it). */
  function teamMove(layout, id, col, index) {
    const columns = layout.columns.map((c) => c.filter((x) => x !== id));
    const to = Math.max(0, Math.min(col, columns.length - 1));
    columns[to].splice(Math.max(0, Math.min(index, columns[to].length)), 0, id);
    return { ...layout, columns };
  }

  /** Alt+arrow on a team's header (A5): one place up, down, or across; null where it cannot go. */
  function teamKeyMove(layout, id, key) {
    const col = layout.columns.findIndex((c) => c.includes(id));
    if (col < 0) return null;
    const i = layout.columns[col].indexOf(id);
    const len = layout.columns[col].length;
    if (key === 'ArrowUp') return i > 0 ? teamMove(layout, id, col, i - 1) : null;
    if (key === 'ArrowDown') return i < len - 1 ? teamMove(layout, id, col, i + 1) : null;
    const to = key === 'ArrowLeft' ? col - 1 : key === 'ArrowRight' ? col + 1 : -1;
    if (to < 0 || to >= layout.columns.length) return null;
    return teamMove(layout, id, to, Math.min(i, layout.columns[to].length));
  }

  /** Where a dragged card goes in a column: after every card whose middle is above the pointer (A7). */
  function teamInsertAt(mids, y) {
    return mids.filter((m) => m < y).length;
  }

  /** A team folded, or unfolded. Only its own fold changes. */
  function teamFold(layout, id) {
    const folded = layout.folded.includes(id) ? layout.folded.filter((x) => x !== id) : [...layout.folded, id];
    return { ...layout, folded };
  }

  /**
   * One team's header counts (A5): "n need you" and "n due", meeting
   * members included (A9), and its Nudge all, which reaches the due at
   * their desks (a meeting has its own): the board's channel.nudges.
   */
  function teamCounts(c, stateOf) {
    const desks = c.desks ?? [];
    return {
      need: desks.filter((d) => stateOf(d) === 'needs-you').length,
      due: desks.filter((d) => !!d.nudge?.due).length,
      all: Number(c.nudges) || 0,
    };
  }

  /**
   * The count line and the page's Nudge all (A2): the teams shown, who
   * needs you and who needs a nudge on them. The Nudge all is the due
   * nudge rows of Needs you on those teams, sent by their keys.
   */
  function teamPageCounts(floors, needs, stateOf) {
    const shown = new Set(floors.map((c) => c.channel));
    let need = 0;
    let nudge = 0;
    for (const c of floors) {
      const t = teamCounts(c, stateOf);
      need += t.need;
      nudge += t.due;
    }
    const keys = (needs ?? []).filter((r) => r.type === 'nudge' && r.due === true && shown.has(r.channel)).map((r) => r.key);
    return { teams: floors.length, need, nudge, keys };
  }

  /** The tablet's words for the count line. */
  function teamCountWords({ teams, need, nudge }) {
    return [
      teams === 1 ? '1 team' : `${teams} teams`,
      need === 1 ? '1 needs you' : `${need} need you`,
      nudge === 1 ? '1 needs a nudge' : `${nudge} need a nudge`,
    ].join(' · ');
  }

  /**
   * A desk's state as the iPad says it (task 497; costmo: the iPad read
   * "Asleep" where this view read "Ready"). The tablet's own order, from
   * orchestratinator-mobile's readBoard.ts readState and readAsk, on the
   * same /api/floor fields, first match wins:
   * - offline: its host is not live (and a desk no host runs at all);
   * - asking: a prompt stands, whoever answers it;
   * - Claude Code stopped on its own error (`api_error`): asking for its own
   *   operator, idle for anyone else;
   * - error: any other error that stands, one a message does not put right
   *   (`agent_exited` does);
   * - working;
   * - stopped (the tablet's "Asleep"): the host is live and no Claude Code
   *   runs for the desk (`window_open` not true): its next message starts it;
   * - idle: a Claude Code runs and is not working.
   * The floor and the board view keep their own (deskState): this is the
   * Teams view's alone, held to the tablet's.
   */
  function teamDeskState(d) {
    const h = d?.hosted ?? {};
    if (h.live !== true) return 'offline';
    const p = d.permission;
    if (p && typeof p === 'object' && typeof p.request_id === 'string') return 'asking';
    const mine = d.mine !== false;
    const s = d.session ?? {};
    if (s.awaiting_kind === 'error' && s.awaiting_code !== 'agent_exited') {
      if (s.awaiting_code === 'api_error') return mine ? 'asking' : 'idle';
      return 'error';
    }
    if (d.working === true) return 'working';
    if (h.window_open !== true) return 'stopped';
    return 'idle';
  }

  /**
   * What a desk's state row draws (the tablet's StateTag): an icon and a
   * word, never colour alone. Waiting on a job of its own is said only when
   * idle (the tablet's showsWaiting). A prompt another operator answers is a
   * quiet "Waiting for <name>", never the call to act; another operator's
   * error is said quietly too.
   */
  function teamStateTag(d, state = teamDeskState(d)) {
    if (state === 'idle' && d?.waiting) return { icon: 'waiting', word: 'Waiting', tone: 'waiting' };
    if (state === 'asking') {
      const p = d.permission;
      if (p && typeof p === 'object' && p.answerable === false) {
        const by = p.answer_by ?? null;
        return { icon: null, word: by?.you && by.host ? `Waiting on ${by.host}` : `Waiting for ${by?.name ?? 'its operator'}`, tone: 'quiet' };
      }
      return { icon: 'asking', word: 'Needs you', tone: 'asking' };
    }
    const words = { error: 'Error', working: 'Working', idle: 'Idle', stopped: 'Asleep', offline: 'Offline' };
    const tone = state === 'error' && d?.mine === false ? 'quiet' : state;
    return { icon: state, word: words[state] ?? 'Idle', tone };
  }

  /**
   * What a desk's glass shows on the Teams view (the tablet's DeskScene,
   * costmo 2026-12-11: "when agent is working, the screen is green and the
   * lines are arbitrary and animated"): 'on' (green, and the marks typing
   * while it works) for working or waiting on a job of its own, 'needs'
   * (amber) for a prompt or an error that is this viewer's, else off. Never
   * the floor's typed commands: this view is for seeing everything at once.
   */
  function teamGlass(state, tag) {
    if (state === 'working' || tag?.tone === 'waiting') return 'on';
    if ((state === 'asking' || state === 'error') && tag?.tone !== 'quiet') return 'needs';
    return null;
  }

  /**
   * A team's "where" line (the tablet's teams.where): "<building> · <computer>",
   * the computer alone when the two read the same. The computer is its
   * hosts' names, without the " (app)" the desktop app puts on its own host's
   * ("costmo4.local (app)"): the tablet says the computer, "costmo4.local".
   */
  function teamWhere(building, hosts) {
    const place = [...new Set((hosts ?? []).filter(Boolean).map((h) => String(h).replace(/ \(app\)$/, '')))].join(', ');
    if (!place) return building ?? '';
    return !building || building === place ? place : `${building} · ${place}`;
  }

  /* ---------- teams view: the drawing ---------- */

  const tv = {
    shown: false,
    built: false,
    building: undefined,   // the building the stored layout is for
    stored: undefined,     // undefined: not read yet; null: none stored
    readFailed: false,     // a board that could not answer: draw, save nothing
    readAgainAt: 0,        // after a failed read, when a draw reads again
    followed: null,        // the column count when another window's save was read (teamsBc)
    reading: 0,
    layout: null,          // what is drawn
    saveSeq: 0,
    cards: new Map(),      // team id -> its card element
    cols: [],
    drag: null,
    clickGuard: 0,
  };
  const F = () => window.floorTeams;
  const root = () => document.getElementById('teams');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const say = (words) => (typeof notify === 'function' ? notify(words) : null);
  const isGuest = () => F()?.payload()?.viewer?.role === 'guest';
  const buildingNow = () => window.buildings?.current?.() ?? null;

  // The nudge is the service bell everywhere (site-designer, 10365): the
  // floor's and Needs you's BELL_GLYPH, shared by floor.js, never redrawn.
  const bellIcon = () => window.orchBellGlyph ?? '';
  const plusIcon = (s) => `<svg viewBox="0 0 18 18" width="${s}" height="${s}" aria-hidden="true"><circle cx="9" cy="9" r="7.75"/><path d="M9 5.25v7.5M5.25 9h7.5"/></svg>`;
  const chevron = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>';
  // The tablet's header buttons: lucide's Users and Plus, each in an
  // outlined circle (TeamsPane.tsx, headerButton).
  const usersIcon = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
  const plainPlus = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
  // The state row's glyphs, 14 each (the tablet's StateTag): a filled dot
  // working, a ring idle, its crescent asleep (ASLEEP_MARK), a triangle for an
  // error, a cloud struck through offline, a turning hourglass waiting.
  const STATE_GLYPH = {
    working: '<circle cx="7" cy="7" r="5" class="fill"/>',
    idle: '<circle cx="7" cy="7" r="5"/>',
    stopped: '<path d="M12 8.7A5.6 5.6 0 0 1 5.3 2 5.6 5.6 0 1 0 12 8.7Z" class="fill"/>',
    error: '<path d="M7 1.8 12.6 12H1.4Z"/><path d="M7 5.6v3"/><path d="M7 10.4v.1"/>',
    offline: '<path d="M4.4 11.5h5.9a2.6 2.6 0 0 0 .5-5.1A3.6 3.6 0 0 0 4 5.3a3 3 0 0 0 .4 6.2Z"/><path d="M1.5 1.5l11 11"/>',
    waiting: '<g class="tm-hourglass"><path d="M3.5 1.5h7M3.5 12.5h7M4.5 1.5c0 3 5 3.5 5 5.5s-5 2.5-5 5.5M9.5 1.5c0 3-5 3.5-5 5.5s5 2.5 5 5.5"/></g>',
  };
  const stateGlyph = (icon) => (STATE_GLYPH[icon] ? `<svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true">${STATE_GLYPH[icon]}</svg>` : '');
  const peopleIcon = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="6" cy="5.5" r="2.5"/><path d="M1.5 13.5a4.5 4.5 0 0 1 9 0z"/><circle cx="11.5" cy="6" r="2"/><path d="M10.6 9.6a3.6 3.6 0 0 1 4.4 3.9h-3.3"/></svg>';

  /** A Nudge all: the bell with its count, always in its slot, shown only with someone due. */
  function allButton(attrs, n, label) {
    return `<button type="button" class="tm-all" ${attrs} data-n="${n}" aria-label="${esc(label)}" title="${esc(label)}"${n > 0 ? '' : ' tabindex="-1" aria-hidden="true"'} style="visibility:${n > 0 ? 'visible' : 'hidden'}">`
      + `<span class="tm-allBell">${bellIcon()}</span><span class="tm-allN">${n > 0 ? n : ''}</span></button>`;
  }
  /** Patch a Nudge all in place, so a focused one keeps focus. */
  function setAll(btn, n, label) {
    if (!btn) return;
    btn.dataset.n = String(n);
    btn.style.visibility = n > 0 ? 'visible' : 'hidden';
    btn.setAttribute('aria-label', label);
    btn.title = label;
    if (n > 0) { btn.removeAttribute('tabindex'); btn.removeAttribute('aria-hidden'); } else { btn.setAttribute('tabindex', '-1'); btn.setAttribute('aria-hidden', 'true'); }
    btn.querySelector('.tm-allN').textContent = n > 0 ? String(n) : '';
  }

  function build() {
    const r = root();
    if (!r || tv.built) return;
    tv.built = true;
    r.innerHTML = '<div class="tm-top"><span class="tm-count" aria-live="polite"></span><span class="tm-flex"></span>'
      + allButton('data-tm-all="page"', 0, 'Nudge all')
      + `<button type="button" class="tm-new" title="New team" aria-label="New team"${isGuest() ? ' style="visibility:hidden" tabindex="-1" aria-hidden="true"' : ''}>${plusIcon(18)}</button></div>`
      + '<div class="tm-cols"></div>';
    r.addEventListener('click', onClick);
    r.addEventListener('keydown', onKey);
    r.addEventListener('pointerdown', onPointerDown);
  }

  /**
   * After a read that failed, how long until a draw reads again. One failed
   * read stopped every save for the session with nothing said (0.19.8, QA's
   * #90 T2): readingFor still named the building, so no draw read it again.
   * Not at once: the read's own draw would read again, and a board that
   * cannot answer would be asked as fast as it fails.
   */
  const TEAMS_READ_AGAIN_MS = 4000;

  /** The stored layout for the building in view, read once per building, and again after a failed read or another window's save. */
  async function readLayout(building, { follow = false } = {}) {
    const seq = ++tv.reading;
    try {
      const r = await fetch(`./api/floor/teams-layout?building=${encodeURIComponent(building ?? '')}`, { headers: { accept: 'application/json' } });
      const body = await r.json().catch(() => ({}));
      if (seq !== tv.reading) return;
      if (!r.ok) throw new Error(body.error ?? `teams layout (${r.status})`);
      // What the board keeps is drawn, not the layout dealt while it could
      // not be read, nor this window's copy from before another's save.
      if (tv.readFailed || follow) tv.layout = null;
      tv.stored = body.layout ?? null;
      tv.readFailed = false;
    } catch {
      if (seq !== tv.reading) return;
      // A board that cannot say: the teams are dealt and drawn, and nothing
      // is saved over a layout it may still hold, until a later draw has
      // read it (TEAMS_READ_AGAIN_MS).
      if (!follow) tv.stored = null;
      tv.readFailed = true;
      tv.readAgainAt = Date.now() + TEAMS_READ_AGAIN_MS;
    }
    tv.readingFor = undefined;
    draw();
  }

  /**
   * Another window of this page that saved a layout says so here, and this
   * one reads it (0.19.8): the layout was read once per building, so a drag
   * or a fold in one Teams window was not drawn in another until it
   * reloaded. A window that follows does not save the re-deal its own width
   * makes of it (`followed`, the column count then) until the operator acts
   * in it or its width changes: two windows of different widths would
   * otherwise each save their own columns and send the other to read them,
   * for ever. Same origin only, as BroadcastChannel is; a guest's app and
   * another computer read it at their next load.
   */
  const teamsBc = (() => { try { return new BroadcastChannel('orch.teams'); } catch { return null; } })();
  if (teamsBc) {
    teamsBc.onmessage = (e) => {
      const m = e.data;
      if (!m || m.kind !== 'saved' || tv.stored === undefined || (tv.building ?? '') !== (m.building ?? '')) return;
      // A drag in hand lands with a save of its own, which the other window
      // then reads; read now, the drop would find no layout to land in.
      if (tv.drag) return;
      tv.followed = tv.layout?.cols ?? -1;
      readLayout(tv.building, { follow: true });
    };
  }

  /** Save a layout; on a refusal, put back the one before it and say so once (A7). */
  async function saveLayout(layout, before) {
    if (tv.readFailed) return;
    const seq = ++tv.saveSeq;
    tv.stored = layout;
    try {
      const r = await fetch('./api/floor/teams-layout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ building: tv.building ?? '', cols: layout.cols, columns: layout.columns, folded: layout.folded }),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error ?? `The board did not keep the teams' places (${r.status}).`);
      if (seq === tv.saveSeq) teamsBc?.postMessage({ kind: 'saved', building: tv.building ?? '' });
    } catch (err) {
      if (seq !== tv.saveSeq) return;
      // Put back what the board keeps, on the screen too, and save nothing
      // more until the operator acts again: with the drawn layout left as it
      // was, draw() saw it differ from the stored one and saved it again, a
      // POST and a notice every draw for as long as the board refused.
      tv.layout = before ?? null;
      tv.stored = before ?? null;
      tv.saveRefused = true;
      say(String(err.message ?? err));
      draw();
    }
  }

  /** Change the layout by an act of the operator's: drawn now, saved now. */
  function commit(next) {
    const before = tv.stored;
    tv.saveRefused = false;
    tv.followed = null;
    tv.layout = next;
    saveLayout(next, before);
    draw();
  }

  const shapeOf = (c, meetingsOf) => ({ desks: deskRows(c).length, meetings: meetingsOf(c.channel).map((m) => membersOf(c, m).length) });
  /**
   * A meeting's members as desks, in the order the room lists them: each is
   * drawn in the meeting's box exactly as at its desk (task 497, the iPad's
   * MeetingBox). Every one present whose desk is on this team, hidden or
   * empty included, as the floor's own box keeps them (deskRows in floor.js).
   */
  const membersOf = (c, m) => {
    const desks = new Map((c.desks ?? []).map((d) => [d.agent, d]));
    return (m.members ?? []).filter((p) => !p.absent).map((p) => desks.get(p.agent)).filter(Boolean);
  };
  /** The desks a card draws: the floor's own drawn desks, less those in a meeting (they are in its box, A9). */
  const deskRows = (c) => (F().drawn(c) ?? []).filter((d) => d.meeting == null);

  function draw() {
    const f = F();
    if (!tv.shown || !f || !f.floorTab()) return;
    build();
    const r = root();
    if (!r || tv.drag) return;
    const payload = f.payload();
    const building = buildingNow();
    if (building !== tv.building) {
      tv.building = building;
      tv.stored = undefined;
      tv.layout = null;
    }
    if (tv.stored === undefined) {
      if (tv.readingFor !== (building ?? '')) { tv.readingFor = building ?? ''; readLayout(building); }
      drawTop(payload, []);
      return;
    }
    if (tv.readFailed && tv.readingFor === undefined && Date.now() >= tv.readAgainAt) { tv.readingFor = building ?? ''; readLayout(building); }
    const floors = f.read() ? f.floors() : [];
    const ids = floors.map((c) => c.channel);
    const byId = new Map(floors.map((c) => [c.channel, c]));
    const meetings = payload?.meetings ?? [];
    const meetingsOf = (ch) => meetings.filter((m) => m.channel === ch);
    const width = r.getBoundingClientRect().width || document.documentElement.clientWidth;
    const n = teamColumns(width);
    const colW = teamColWidth(width, n);
    // A floor renamed since the layout was read keeps its place (teamRenamed).
    const live = (payload?.channels ?? []).map((c) => c.channel);
    tv.stored = teamRenamed(tv.stored, payload?.renamed, live);
    tv.layout = teamRenamed(tv.layout, payload?.renamed, live);
    const folded = new Set(tv.layout?.folded ?? tv.stored?.folded ?? []);
    const hOf = (id) => teamHeight(shapeOf(byId.get(id), meetingsOf), colW);
    const base = tv.layout && tv.layout.cols === n ? tv.layout : tv.stored;
    const next = f.read() ? teamLayout(base, ids, n, (id) => hOf(id).expanded, (id) => (folded.has(id) ? hOf(id).folded : hOf(id).expanded)) : (tv.layout ?? { cols: n, columns: Array.from({ length: n }, () => []), folded: [] });
    tv.layout = next;
    if (tv.followed != null && tv.followed !== n) tv.followed = null;
    if (f.read() && !tv.saveRefused && tv.followed == null && !teamSame(next, tv.stored)) saveLayout(next, tv.stored);
    drawTop(payload, floors);
    drawColumns(next, byId, meetingsOf, colW);
  }

  function drawTop(payload, floors) {
    const r = root();
    const st = F().state;
    const p = teamPageCounts(floors, payload?.needs ?? [], st);
    r.querySelector('.tm-count').textContent = teamCountWords(p);
    const all = r.querySelector('.tm-all[data-tm-all="page"]');
    all.dataset.keys = JSON.stringify(p.keys);
    setAll(all, p.keys.length, `Nudge all ${p.keys.length} due on these teams`);
    const plus = r.querySelector('.tm-new');
    const guest = isGuest();
    plus.style.visibility = guest ? 'hidden' : 'visible';
    if (guest) { plus.setAttribute('tabindex', '-1'); plus.setAttribute('aria-hidden', 'true'); } else { plus.removeAttribute('tabindex'); plus.removeAttribute('aria-hidden'); }
  }

  function drawColumns(layout, byId, meetingsOf, colW) {
    const wrap = root().querySelector('.tm-cols');
    while (tv.cols.length < layout.cols) {
      const c = document.createElement('div');
      c.className = 'tm-col';
      wrap.appendChild(c);
      tv.cols.push(c);
    }
    while (tv.cols.length > layout.cols) tv.cols.pop().remove();
    const focus = document.activeElement;
    const keep = focus && root().contains(focus) ? focus : null;
    const seen = new Set();
    layout.columns.forEach((ids, ci) => {
      const col = tv.cols[ci];
      col.style.width = `${colW}px`;
      col.dataset.col = String(ci);
      ids.forEach((id, i) => {
        const c = byId.get(id);
        if (!c) return;
        seen.add(id);
        const card = cardFor(id);
        drawCard(card, c, layout.folded.includes(id), meetingsOf(id), colW);
        // Moved only when it is not already in its place: a move takes focus.
        if (col.children[i] !== card) col.insertBefore(card, col.children[i] ?? null);
      });
      while (col.children.length > ids.filter((x) => byId.has(x)).length) col.lastElementChild.remove();
    });
    for (const [id, card] of tv.cards) if (!seen.has(id)) { card.remove(); tv.cards.delete(id); }
    if (keep && !root().contains(document.activeElement) && keep.isConnected) keep.focus({ preventScroll: true });
  }

  function cardFor(id) {
    let card = tv.cards.get(id);
    if (card) return card;
    card = document.createElement('section');
    card.className = 'tm-card';
    card.dataset.tmTeam = id;
    // The tablet's header (task 497): the name over "<building> · <computer>"
    // at the left; at the right, Nudge all, Start a meeting and "+", the "+"
    // last, at the edge. The fold and the drag are this view's own: the
    // chevron before the name, and the header itself is what is dragged (no
    // grip: it stood where the tablet's "+" is). A guest has the "+" too: it
    // takes desks on its own computer (HOST_ID_ROUTES), and only New team is
    // the owner's (costmo's report from his PC, 2026-12-13).
    card.innerHTML = `<div class="tm-head" tabindex="0" role="button" aria-expanded="true">`
      + `<span class="tm-fold" aria-hidden="true">${chevron}</span>`
      + '<span class="tm-titles"><span class="tm-line"><span class="tm-name"></span><span class="tm-counts"></span></span><span class="tm-where"></span></span>'
      + '<span class="tm-flex"></span>'
      + allButton(`data-tm-all="team" data-tm-team="${esc(id)}"`, 0, 'Nudge all')
      + `<button type="button" class="tm-circle tm-meetStart" data-tm-team="${esc(id)}">${usersIcon}</button>`
      + `<button type="button" class="tm-circle tm-add" data-tm-team="${esc(id)}">${plainPlus}</button>`
      + '</div><div class="tm-body"><div class="tm-meets"></div><div class="tm-grid"></div></div>';
    tv.cards.set(id, card);
    return card;
  }

  function drawCard(card, c, folded, meetings, colW) {
    const f = F();
    const title = f.title(c.channel);
    const t = teamCounts(c, f.state);
    card.classList.toggle('folded', folded);
    const head = card.querySelector('.tm-head');
    head.setAttribute('aria-expanded', String(!folded));
    head.setAttribute('aria-label', `${title}: ${folded ? 'folded' : 'open'}. Enter folds or unfolds; Alt and an arrow moves it.`);
    const name = card.querySelector('.tm-name');
    if (name.textContent !== title) { name.textContent = title; name.title = title; }
    // One run of words straight after the name (site-designer's D2):
    // reserved slots for each count left "data ··· 1 due" floating off the
    // name. Words with the flex space after them move nothing as they change.
    const counts = card.querySelector('.tm-counts');
    const words = [t.need ? `${t.need} need you` : '', t.due ? `${t.due} due` : ''].filter(Boolean).join(' · ');
    if (counts.textContent !== words) { counts.textContent = words; counts.title = words; }
    setAll(card.querySelector('.tm-all'), t.all, `Nudge all ${t.all} due on ${title}`);
    const add = card.querySelector('.tm-add');
    if (add) { add.title = `Add an agent to ${title}`; add.setAttribute('aria-label', add.title); }
    const start = card.querySelector('.tm-meetStart');
    const startWords = `Start a meeting with ${title}`;
    if (start.title !== startWords) { start.title = startWords; start.setAttribute('aria-label', startWords); }
    const payload = f.payload();
    const building = (payload?.buildings ?? []).find((b) => b.id === c.building)?.name ?? null;
    const where = teamWhere(building, (c.desks ?? []).map((d) => d.hosted?.host ?? d.hosted?.host_id ?? null));
    const whereEl = card.querySelector('.tm-where');
    if (whereEl.textContent !== where) { whereEl.textContent = where; whereEl.title = where; }
    const inner = colW - 2 * CARD_BORDER - 2 * CARD_PAD;
    const across = desksAcross(inner);
    // The team's own grid, never the first `.tm-grid` in the card: a meeting's
    // box holds one too and stands above it. Found first, it was the one drawn
    // into, so while a team had a meeting every desk outside it kept its old
    // state and one taken out of the meeting was on no grid (0.18.4 to 0.18.6).
    const grid = card.querySelector(':scope > .tm-body > .tm-grid');
    grid.style.gridTemplateColumns = `repeat(${across}, minmax(0, 1fr))`;
    drawDesks(grid, c, deskRows(c));
    drawMeetings(card.querySelector('.tm-meets'), c, meetings, across);
    card.classList.toggle('tm-none', !deskRows(c).length && !meetings.length);
  }

  /** The state row's words: a state, never anything a desk said (A8), in the tablet's words (teamStateTag). */
  const stateWords = (d) => teamStateTag(d).word;

  /**
   * Draw `rows` as desk tiles into `grid`. A meeting's members are `inert`:
   * the same desk, drawn the same, but the meeting box is the one thing to
   * press (the tablet's), so they take no focus and their bell is art.
   */
  function drawDesks(grid, c, rows, inert = false) {
    const f = F();
    grid.style.display = rows.length ? '' : 'none';
    const have = new Map([...grid.children].map((x) => [x.dataset.tmDesk, x]));
    rows.forEach((d, i) => {
      let tile = have.get(d.agent);
      if (!tile) {
        tile = document.createElement('div');
        tile.className = `tm-tile${inert ? ' tm-inert' : ''}`;
        tile.dataset.tmDesk = d.agent;
        tile.dataset.tmChannel = c.channel;
        tile.innerHTML = `<div class="tm-art">${inert ? '' : '<button type="button" class="tm-bell"></button>'}</div>`
          + '<div class="tm-nameplate"><div class="tm-plate"></div><div class="tm-state"><span class="tm-sIcon"></span><span class="tm-sWord"></span></div></div>';
        if (!inert) {
          tile.tabIndex = 0;
          tile.setAttribute('role', 'button');
          const at = f.bellAt;
          const b = tile.querySelector('.tm-bell');
          b.style.left = `calc(${(at.x * 100).toFixed(3)}% - 16px)`;
          b.style.top = `calc(${(at.y * 100).toFixed(3)}% - 16px)`;
          b.dataset.tmChannel = c.channel;
          b.dataset.tmAgent = d.agent;
        }
      }
      have.delete(d.agent);
      if (grid.children[i] !== tile) grid.insertBefore(tile, grid.children[i] ?? null);
      const name = f.plateName(d);
      const state = teamDeskState(d);
      const tag = teamStateTag(d, state);
      if (tile.dataset.tmState !== state) tile.dataset.tmState = state;
      // The tablet fades the figure alone, its colours kept, for asleep and offline.
      tile.classList.toggle('tm-faded', state === 'stopped' || state === 'offline');
      if (!inert) tile.setAttribute('aria-label', `${name}: ${tag.word}. Opens the desk on the floor.`);
      const plate = tile.querySelector('.tm-plate');
      if (plate.textContent !== name) { plate.textContent = name; plate.title = name; }
      const row = tile.querySelector('.tm-state');
      const rowSig = JSON.stringify(tag);
      if (row.dataset.sig !== rowSig) {
        row.dataset.sig = rowSig;
        row.dataset.tone = tag.tone;
        row.classList.toggle('tm-chip', tag.icon === 'asking');
        row.querySelector('.tm-sIcon').innerHTML = tag.icon === 'asking' ? bellIcon() : stateGlyph(tag.icon);
        row.querySelector('.tm-sIcon').hidden = !tag.icon;
        row.querySelector('.tm-sWord').textContent = tag.word;
        row.title = tag.word;
      }
      const bell = tile.querySelector('.tm-bell');
      if (bell) {
        const blocked = f.blocked(d);
        const label = blocked ? `Cannot nudge ${d.persona}` : `Nudge ${d.persona}`;
        bell.setAttribute('aria-label', label);
        bell.title = blocked ?? label;
        bell.classList.toggle('blocked', !!blocked);
        bell.dataset.blocked = blocked ?? '';
      }
      const art = tile.querySelector('.tm-art');
      const faded = state === 'stopped' || state === 'offline';
      const glass = teamGlass(state, tag);
      const sig = JSON.stringify([f.state(d), faded, glass, !!f.waiting(d), d.nudge?.ok, d.nudge?.due, d.nudge?.nudged_at, d.nudge?.opens, d.autopilot?.on, d.autopilot?.paused,
        d.shirt, d.hair, d.skin, d.gender, d.seat, f.ringing(c.channel, d.agent) ? 1 : 0]);
      if (art.dataset.sig !== sig) {
        art.dataset.sig = sig;
        art.querySelector('svg.tm-scene')?.remove();
        art.insertBefore(f.scene(d, c.channel, { faded, glass }), bell ?? null);
      }
    });
    for (const gone of have.values()) gone.remove();
  }

  /**
   * Each meeting on the team, in a box at the top of the card (the tablet's
   * MeetingBox, task 497): "In a meeting" and "Open ›" over its members,
   * each the same desk as at its place, in the team's own grid. The box is
   * what is pressed: it opens the room. Called "In a meeting" and nothing
   * more (costmo, 2026-12-11: "'In a meeting' is sufficient label for the top
   * of a meeting on the Team view. We do not need to add the participant
   * names to that label"), which supersedes the first cut's "<Lead>'s
   * meeting" (site-designer's D3): the members are drawn in the box.
   */
  function drawMeetings(wrap, c, meetings, across) {
    const f = F();
    wrap.style.display = meetings.length ? '' : 'none';
    const have = new Map([...wrap.children].map((x) => [x.dataset.tmMeet, x]));
    meetings.forEach((m, i) => {
      const id = String(m.id);
      let box = have.get(id);
      if (!box) {
        box = document.createElement('div');
        box.className = 'tm-meet';
        box.dataset.tmMeet = id;
        box.tabIndex = 0;
        box.setAttribute('role', 'button');
        box.innerHTML = `<div class="tm-meetHead"><span class="tm-meetIcon">${usersIcon}</span><span class="tm-meetName">In a meeting</span><span class="tm-flex"></span>`
          + '<span class="tm-meetOpen">Open ›</span>'
          + allButton(`data-tm-all="meeting" data-tm-id="${esc(id)}"`, 0, 'Nudge all')
          + '</div><div class="tm-grid tm-meetGrid"></div>';
      }
      have.delete(id);
      if (wrap.children[i] !== box) wrap.insertBefore(box, wrap.children[i] ?? null);
      const people = membersOf(c, m);
      const names = people.map((d) => f.plateName(d));
      box.setAttribute('aria-label', `In a meeting: ${names.join(', ')}. Opens the meeting room.`);
      const due = Array.isArray(m.nudges) ? m.nudges.length : 0;
      setAll(box.querySelector('.tm-all'), due, `Nudge all ${due} due in this meeting`);
      const grid = box.querySelector('.tm-meetGrid');
      grid.style.gridTemplateColumns = `repeat(${across}, minmax(0, 1fr))`;
      drawDesks(grid, c, people, true);
    });
    for (const gone of have.values()) gone.remove();
  }

  /* ---------- presses ---------- */

  async function post(path, body) {
    const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const out = await r.json().catch(() => ({}));
    return { ok: r.ok, body: out };
  }

  /** A Nudge all: one call, the due only (the board picks them by the same rule it counts with). */
  async function nudgeAll(btn) {
    const kind = btn.dataset.tmAll;
    const body = kind === 'page' ? { keys: JSON.parse(btn.dataset.keys || '[]') }
      : kind === 'meeting' ? { id: Number(btn.dataset.tmId) }
      : { channel: btn.dataset.tmTeam };
    btn.disabled = true;
    try {
      const { ok, body: out } = await post('./api/floor/nudge', body);
      if (!ok) { say(out.error ?? 'Nothing was nudged.'); return; }
      for (const r of out.results ?? []) if (r.ok) F().nudged(r.channel ?? body.channel ?? meetingChannel(body.id), r.agent);
      const refused = (out.results ?? []).filter((r) => !r.ok);
      if (refused.length) say(`${refused.map((r) => r.agent).join(', ')}: ${refused[0].error ?? 'not nudged'}`);
    } catch (err) {
      say(String(err.message ?? err));
    } finally {
      btn.disabled = false;
      F().tick();
    }
  }
  const meetingChannel = (id) => (F().payload()?.meetings ?? []).find((m) => String(m.id) === String(id))?.channel ?? null;

  /** A desk's bell (A8): nudges in place, or says why it cannot. */
  async function strikeBell(btn) {
    const channel = btn.dataset.tmChannel;
    const agent = btn.dataset.tmAgent;
    if (btn.dataset.blocked) { say(btn.dataset.blocked); return; }
    if (F().ringing(channel, agent)) return;
    try {
      const { ok, body } = await post('./api/floor/nudge', { channel, agent });
      if (!ok) { say(body.error ?? 'The nudge was not sent.'); return; }
      if (body.none) return;
      F().nudged(channel, agent);
      const art = btn.closest('.tm-art');
      const bell = art?.querySelector('.tm-bellArt');
      F().paintRing(bell, Date.now());
      setTimeout(() => { if (bell?.isConnected) F().paintRing(bell, null); }, F().ringMs() + 60);
    } catch (err) {
      say(String(err.message ?? err));
    }
  }

  function fold(id) {
    if (!tv.layout) return;
    commit(teamFold(tv.layout, id));
  }

  function onClick(e) {
    if (Date.now() < tv.clickGuard) { e.preventDefault(); e.stopPropagation(); return; }
    const t = e.target;
    const all = t.closest('.tm-all');
    if (all) { if (all.dataset.n !== '0') nudgeAll(all); return; }
    if (t.closest('.tm-new')) { if (!isGuest()) window.teamWizard?.(); return; }
    const add = t.closest('.tm-add');
    if (add) { window.deskDialog?.({ channel: add.dataset.tmTeam }); return; }
    // Start a meeting: the floor's own way of starting one, on that team's
    // floor (select desks, then Meeting room).
    const start = t.closest('.tm-meetStart');
    if (start) { F().startMeeting(start.dataset.tmTeam); return; }
    const bell = t.closest('.tm-bell');
    if (bell) { strikeBell(bell); return; }
    const meet = t.closest('.tm-meet');
    if (meet) {
      const at = F().pointerOf(e, meet);
      if (!F().openMeetingAt(meet.dataset.tmMeet, at)) say('The browser blocked the window.');
      return;
    }
    const tile = t.closest('.tm-tile');
    if (tile) { openDesk(tile); return; }
    const head = t.closest('.tm-head');
    if (head) fold(head.closest('.tm-card').dataset.tmTeam);
  }

  /** The rest of a desk (A8): the floor view, on that floor, with that desk's panel open. */
  function openDesk(tile) {
    F().setView('floor');
    F().openDesk(tile.dataset.tmChannel, tile.dataset.tmDesk);
  }

  function onKey(e) {
    const head = e.target.closest?.('.tm-head');
    if (head && e.target === head) {
      const id = head.closest('.tm-card').dataset.tmTeam;
      if ((e.key === 'Enter' || e.key === ' ') && !e.altKey) { e.preventDefault(); fold(id); return; }
      if (e.altKey && /^Arrow(Up|Down|Left|Right)$/.test(e.key) && tv.layout) {
        e.preventDefault();
        const next = teamKeyMove(tv.layout, id, e.key);
        if (!next) return;
        commit(next);
        tv.cards.get(id)?.querySelector('.tm-head')?.focus({ preventScroll: false });
      }
      return;
    }
    const box = e.target.closest?.('.tm-tile, .tm-meet');
    if (box && e.target === box && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      if (box.classList.contains('tm-tile')) openDesk(box);
      else if (!F().openMeetingAt(box.dataset.tmMeet, F().pointerOf(e, box))) say('The browser blocked the window.');
    }
  }

  /* ---------- dragging a team (A7) ---------- */

  function onPointerDown(e) {
    if (e.button !== 0 || tv.drag) return;
    const head = e.target.closest('.tm-head');
    if (!head || e.target.closest('button')) return;
    const card = head.closest('.tm-card');
    tv.drag = null;
    const start = { x: e.clientX, y: e.clientY, id: card.dataset.tmTeam, card, head, pointer: e.pointerId, live: false };
    const move = (ev) => {
      if (ev.pointerId !== start.pointer) return;
      if (!start.live) {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) <= DRAG_SLOP) return;
        start.live = true;
        lift(start, ev);
      }
      follow(ev);
    };
    const up = (ev) => {
      if (ev.pointerId !== start.pointer) return;
      document.removeEventListener('pointermove', move, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', cancel, true);
      if (start.live) { tv.clickGuard = Date.now() + 300; drop(ev); }
    };
    const cancel = (ev) => {
      if (ev.pointerId !== start.pointer) return;
      document.removeEventListener('pointermove', move, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', cancel, true);
      if (start.live) putBack();
    };
    document.addEventListener('pointermove', move, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', cancel, true);
  }

  function lift(start, ev) {
    const { card } = start;
    const rect = card.getBoundingClientRect();
    const gap = document.createElement('div');
    gap.className = 'tm-gap';
    gap.style.height = `${rect.height}px`;
    tv.drag = { ...start, rect, dx: ev.clientX - rect.left, dy: ev.clientY - rect.top, gap, from: card.parentElement };
    card.classList.add('tm-lifted');
    card.style.width = `${rect.width}px`;
    card.style.left = `${rect.left}px`;
    card.style.top = `${rect.top}px`;
    document.body.classList.add('tm-dragging');
    // Out of the flow at once: the column it came from closes up (A7).
    root().appendChild(card);
  }

  /** Where each card in the given columns stands, to slide them from it (150 ms). */
  function tops(cols) {
    const m = new Map();
    for (const col of cols) for (const x of col.children) m.set(x, x.offsetTop);
    return m;
  }
  function slide(before) {
    for (const [x, was] of before) {
      if (!x.isConnected || x.classList.contains('tm-gap')) continue;
      const d = was - x.offsetTop;
      if (!d) continue;
      x.style.transition = 'none';
      x.style.transform = `translateY(${d}px)`;
      void x.offsetWidth;
      x.style.transition = 'transform 150ms ease';
      x.style.transform = '';
    }
  }

  /** The column under the pointer, or null outside the columns (a drop there puts it back). */
  function columnAt(x, y) {
    const wrap = root().querySelector('.tm-cols');
    const box = wrap.getBoundingClientRect();
    if (y < box.top || x < box.left - TEAM_GAP || x > box.right + TEAM_GAP) return null;
    for (const col of tv.cols) {
      const r = col.getBoundingClientRect();
      if (x >= r.left - TEAM_GAP / 2 && x <= r.right + TEAM_GAP / 2) return col;
    }
    return null;
  }

  function follow(ev) {
    const d = tv.drag;
    if (!d) return;
    d.card.style.left = `${ev.clientX - d.dx}px`;
    d.card.style.top = `${ev.clientY - d.dy}px`;
    const col = columnAt(ev.clientX, ev.clientY);
    const before = tops(tv.cols);
    if (!col) {
      if (d.gap.isConnected) { d.gap.remove(); slide(before); }
      d.at = null;
      return;
    }
    const cards = [...col.children].filter((x) => x !== d.gap);
    const y = ev.clientY - col.getBoundingClientRect().top;
    const index = teamInsertAt(cards.map((x) => x.offsetTop + x.offsetHeight / 2), y);
    const at = { col: Number(col.dataset.col), index };
    if (d.at && d.at.col === at.col && d.at.index === at.index && d.gap.isConnected) return;
    d.at = at;
    col.insertBefore(d.gap, cards[index] ?? null);
    slide(before);
  }

  function settle() {
    const d = tv.drag;
    if (!d) return null;
    d.gap.remove();
    d.card.classList.remove('tm-lifted');
    d.card.style.width = '';
    d.card.style.left = '';
    d.card.style.top = '';
    document.body.classList.remove('tm-dragging');
    for (const col of tv.cols) for (const x of col.children) { x.style.transition = ''; x.style.transform = ''; }
    tv.drag = null;
    return d;
  }

  function putBack() {
    const d = settle();
    if (!d) return;
    // Back where it was: the next draw places every card by the layout.
    d.from.appendChild(d.card);
    draw();
  }

  function drop() {
    const d = tv.drag;
    if (!d) return;
    const at = d.gap.isConnected ? d.at : null;
    settle();
    d.from.appendChild(d.card);
    if (!at || !tv.layout) { draw(); return; }
    commit(teamMove(tv.layout, d.id, at.col, at.index));
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !tv.drag) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    // The pointer is still down; its up finds no drag and changes nothing.
    tv.clickGuard = Date.now() + 300;
    putBack();
  }, true);

  let resizeFrame = 0;
  window.addEventListener('resize', () => {
    if (!tv.shown) return;
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => draw());
  });

  window.teamsShown = (on) => {
    tv.shown = !!on;
    if (!on && tv.drag) putBack();
    if (on) draw();
  };
  window.teamsDraw = () => draw();
  // floor.js chose the view before this file loaded (a reload on the Teams
  // view), so its first teamsShown went to nobody.
  if (document.body.classList.contains('view-team')) window.teamsShown(true);
})();
