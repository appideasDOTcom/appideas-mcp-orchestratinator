/* The window an add-on's view is shown in: /addon?id=<id> (contract
 * board.addons, "the view" and "message API, api 1"; the designer's SPEC.md,
 * section 5). The bar at the top is the board's. Under it is one frame
 * holding the add-on's own HTML, which is somebody else's code, so this file
 * is written on the footing that everything the frame says may be hostile.
 *
 * Four rules everything here follows from, each with what it stops:
 *
 * 1. The frame is `<iframe sandbox="allow-scripts" srcdoc>` and never `src`.
 *    Given by srcdoc under that sandbox, the view's origin is null: it has
 *    no cookie of the board's, no storage, and no address of its own that
 *    this board would then be answering requests from. A `src` would need a
 *    route that serves an author's HTML from the board's origin, and one
 *    careless open of that address outside a sandbox would run it as the
 *    board. The sandbox carries `allow-scripts` and nothing else, ever:
 *    with `allow-same-origin` beside it the frame is the board's origin
 *    again and can take the sandbox off itself.
 *
 * 2. The page makes every request, never the frame. The view's own CSP
 *    (written in by the board, VIEW_CSP in src/addons.js) leaves it no
 *    network at all, and the page's `frame-src 'self'` keeps it from
 *    leaving by navigating. So its only way out is a message to this
 *    page, and what the page does on a message is the whole of what a view
 *    can do: call one of its OWN add-on's tools (the board checks the tool
 *    against the manifest, and the id is this window's, never the
 *    message's), read what its manifest was granted and keep a little of
 *    its own on the board (the same: the board decides, by this window's
 *    id), ask for a link to be opened, and ask for a file to be saved.
 *
 * 3. A link is a way out, and an address can carry data, so `open` is
 *    guarded: https only; only while a press in this window is still fresh,
 *    which the page reads from `navigator.userActivation.isActive` because
 *    a view's word that "the person clicked" is worth nothing, and a view
 *    with no press could otherwise send what it has read to any address on
 *    a timer; at once only for a site the manifest names (which the person
 *    was shown when they added it); and for any other, only after the
 *    person presses Open on a question the BOARD draws in its own bar,
 *    naming the real host.
 *
 * 4. A file is the person's too, so `save` is guarded like `open`: only
 *    while a press is fresh, one of three plain types and 4 MB at most. No
 *    browser asks for a press before a download this page starts, so the
 *    limits are only here. The name is the view's word and is cleaned, and
 *    its ending is the type's: a browser keeps `run.command` as it was sent.
 *
 * 5. One press brings one file, and one link. A browser calls a press fresh
 *    for five seconds and cannot say it is the same one, so a view that went
 *    on asking had five save dialogs from it (Jira OR-138). The presses are
 *    counted by a script of this page's at the head of the view's own
 *    document (HEAR), and `paid` spends them.
 *
 * Anything else a view sends is ignored. The one message that reads the
 * board is `read`, and only what the person was told of on the Add screen:
 * none is added without a line there for it.
 */
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ID = new URLSearchParams(location.search).get('id') ?? '';
  const bar = $('vw-bar');
  const body = $('vw-body');

  /** At most this many of a view's calls, reads and stores run at once (contract, "call"). */
  const CALLS_AT_ONCE = 4;
  /** How long one of them may take, on the page's own clock, from when it is sent. */
  const CALL_MS = 30_000;
  /** Calls waiting for a place. Past this a call is answered `fault` at once:
   *  a view in a loop must not grow this window without end. */
  const CALLS_WAITING = 100;
  /** The frame has this long to say `ready` before the window says it isn't answering. */
  const READY_MS = 10_000;
  /** How long the board may take to answer a read: POLL_TIMEOUT_MS of the page's own polls (app.js), which this script cannot share. */
  const READ_MS = 8000;
  /** All an add-on may keep on the board, in bytes (contract, "storage"): one value over it is not sent. */
  const KEEP_MOST = 1024 * 1024;
  /** What a view may have saved, and the ending each type's file gets. */
  const SAVE_AS = new Map([['text/csv', 'csv'], ['application/json', 'json'], ['text/plain', 'txt']]);
  /** The most one file may be, in bytes. */
  const SAVE_MOST = 4 * 1024 * 1024;
  /** One file in this long; what comes sooner is dropped. */
  const SAVE_EVERY_MS = 1000;
  /** Longer than any browser calls a press fresh (5 s in all three): a fresh one this long after a file or a link is another press. */
  const PRESS_MS = 5250;
  /** The most of a view's name for a file that is kept, in bytes, before its ending. A disk stops at 255, and past it the desktop app saved nothing and said nothing. */
  const NAME_MOST = 120;
  /** Names Windows keeps for itself, whatever follows their first dot. */
  const NOT_A_NAME = /^(con|nul|prn|aux|conin\$|conout\$|(?:com|lpt)[0-9¹²³])(?= *(?:\.|$))/i;
  /** The spinner is drawn only for a load slower than this. */
  const SPIN_MS = 400;

  // The header's own glyph (index.html, #hdr-addons), for a view with no icon
  // of its own in a cover: this page has none of index.html's symbols.
  const GLYPH = '<path d="M3 8.2h4.4a2.9 2.9 0 1 1 5.2 0H17v4.1a2.9 2.9 0 1 1 0 5.2V21.5H3z"/>';

  const st = {
    row: null,        // this add-on, as GET /api/addons lists it
    init: null,       // what GET /api/addons/view gave to start the view with
    floor: null,      // the floor the picker is on
    frame: null,      // the <iframe>, once there is one
    madeFor: null,    // the row's version when that frame was made
    ready: false,     // the view has said `ready`
    silent: false,    // READY_MS passed with no word, or the view went somewhere else
    heard: null,      // how a sign-in went wrong, once a press here has put its line away
    unheard: null,    // { act, text }: the line under a cover's button for a press that was not taken (Try again, Turn on)
    checking: null,   // when the state was first read as checking
    slow: false,      // SPIN_MS passed with no word
    gone: false,      // the board has no add-on of this id, or no longer
    told: null,       // the floors the view was last told of
    loading: false,   // the view is being fetched
    ask: null,        // { url, host }: a link to a host the add-on did not name
    word: null,       // what this frame's presses are said with (HEAR)
    pressed: { open: [], save: [] }, // when each press in the view came that has brought no link, and no file, yet
    busy: false,      // a cover's own action is under way
    remote: null,     // whether this page is seen through the service; read only for one that is not signed in (seenFrom)
    timers: [],
    barSig: null,
    coverSig: null,
  };

  /* ---------- reading the board ---------- */

  async function getJson(path, signal = AbortSignal.timeout(READ_MS)) {
    const res = await fetch(path, { cache: 'no-store', signal });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, json };
  }
  async function postJson(path, payload, signal) {
    const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, json };
  }

  /**
   * This add-on's row. The list is the only place a state is read from, and
   * an answer without this id in it means it has been removed: its window
   * closes (SPEC 5). An answer that is not the list (the board away, a guest
   * refused) changes nothing: what is drawn stays until the board says.
   */
  let reading = null;
  let more = false;
  let missed = false; // the last read got no answer: the clock below asks again soon
  /** Asked while a read is out, it reads once more after it: that answer may be older than what this was asked for. */
  function readRow() {
    if (reading) { more = true; return reading; }
    reading = (async () => { do { more = false; await readOnce(); } while (more); reading = null; })();
    return reading;
  }
  async function readOnce() {
    missed = true;
    try {
      const r = await getJson('./api/addons');
      if (!r.ok || !Array.isArray(r.json.addons)) return;
      missed = false;
      const row = r.json.addons.find((a) => a.id === ID) ?? null;
      if (!row) {
        // Only a window a page opened can be closed by it: any other is left with no view in it.
        dropFrame();
        st.gone = true;
        st.row ??= { id: ID, name: ID };
        draw();
        window.close();
        return;
      }
      if (st.gone) { st.gone = false; dropFrame(); }
      st.row = row;
      // When it was first seen checking: its line is drawn a second later, and nothing else would draw it then.
      if (row.state?.code !== 'checking') st.checking = null;
      else if (st.checking === null) { st.checking = Date.now(); setTimeout(draw, 1000); }
      draw();
    } catch { /* the board is away: the next read says */ }
  }

  /* ---------- what is drawn ---------- */

  const label = (key) => st.row?.settings?.find((s) => s.key === key)?.title ?? null;

  /**
   * " on Studio Mac", where that is not the computer this window is looked
   * at on: a sign-in opens the service's page in the browser there (SPEC
   * 2c). The same three things as in Settings (aoThisComputer in app.js).
   */
  const onWhich = (r) => (r.here === true && st.remote === false && /^(localhost|127(?:\.\d{1,3}){3}|\[::1\]|[^.]+\.localhost)$/.test(location.hostname) ? '' : ` on ${r.computer}`);
  let from = null;
  /** Asked of the board once, and only by a window that would offer Sign in: through the service there is none to offer, since the page would open where the person who pressed cannot see it. */
  function seenFrom() {
    from ??= getJson('./api/state').then((r) => { if (!r.ok) throw new Error('state'); st.remote = r.json.viewer?.remote === true || r.json.viewer?.role === 'guest'; draw(); }).catch(() => { from = null; });
  }

  /** Why a sign-in did not come about, until the next press in this window: the words of SPEC 2c, as Settings has them (aoSignFault in app.js). */
  function signFault(r) {
    if (!r.signin_error || JSON.stringify(r.signin_error) === st.heard) return null;
    const { code, host } = r.signin_error;
    if (code === 'no_browser') return `${r.computer} couldn't open a browser.`;
    if (host && code === 'sign_in_unsupported') return `${host} doesn't allow this sign-in.`;
    if (host && code === 'site_not_named') return `Stopped. It led to ${host}, which ${r.name} doesn't name.`;
    if (host && code === 'unreachable') return `Can't reach ${host}. Try again.`;
    return "That didn't work. Try again.";
  }

  const ver = (v) => String(v ?? '').replace(/^(\d+\.\d+)\.0$/, '$1');

  /**
   * What stands in the frame's place, or null for the frame itself: the
   * state's own line and its one action. A cover is for what needs the
   * person (SPEC 5). A state that heals by itself has none, because what
   * the view already shows is still worth reading: the bar says it (lineOf).
   */
  function coverOf() {
    const r = st.row;
    if (!r) return null;
    const s = r.state ?? {};
    const name = r.name;
    if (st.gone) return { line: `${name} is off.`, act: 'settings', word: 'Open Settings' };
    if (s.code === 'off') return { line: `${name} is off.`, act: 'on', word: 'Turn on' };
    if (s.code === 'needs_board') return { line: `${name} needs Orchestratinator ${ver(s.needs)}.`, act: 'settings', word: 'Open Settings' };
    if (s.code === 'host_old') return { line: `${r.computer} needs an update.`, act: 'settings', word: 'Open Settings' };
    if (s.code === 'missing') return { line: `${name}'s files are missing.`, act: 'settings', word: 'Open Settings' };
    if (s.code === 'needs_sign_in' || s.code === 'signing_in') {
      seenFrom();
      const line = `${name} isn't signed in.`;
      if (s.code === 'signing_in') return { line, wait: `Signing in${onWhich(r)}…` };
      return st.remote === false ? { line, act: 'signin', word: `Sign in${onWhich(r)}`, wrong: signFault(r) } : { line };
    }
    if (s.code === 'needs_setting') {
      const l = label(s.field) ?? r.settings?.find((x) => x.required && !x.set)?.title ?? null;
      return { line: l ? `${name} needs its ${l}.` : `${name} needs a setting.`, act: 'settings', word: 'Open Settings' };
    }
    if (s.code === 'refused') {
      const l = label(s.field);
      return { line: l ? `${name}'s ${l} was refused.` : `${name}'s settings were refused.`, act: 'settings', word: 'Open Settings' };
    }
    if (s.code === 'secret_waiting') {
      if (r.signin) return { line: `${name} can't read its saved sign-in.`, act: 'check', word: 'Try again' };
      const l = label(s.field);
      return { line: l ? `${name} can't read its saved ${l}.` : `${name} can't read its saved keys.`, act: 'check', word: 'Try again' };
    }
    if (s.code === 'not_answering') return { line: `${name} isn't answering.`, act: 'check', word: 'Try again' };
    // A view that works on one floor, and the add-on is on none of the
    // board's (`needs_floor`, said only of a working one): there is no
    // floor to show it for (designer, 19471). A view for the whole board
    // needs none, and is not covered for this.
    if (r.needs_floor && r.view?.scope === 'floor') return { line: `${name} isn't on a floor.`, act: 'settings', word: 'Open Settings' };
    if (st.silent && !st.ready) return { line: `${name} isn't answering.`, act: 'reload', word: 'Reload' };
    return null;
  }

  /**
   * The bar's line for a state that heals by itself: the row's own line in
   * Settings, word for word (aoLine in app.js). "Checking…" only once it
   * has been checking for a second, as there: most checks are over sooner.
   */
  function lineOf() {
    const r = st.row;
    const s = r?.state ?? {};
    if (s.code === 'waiting_host') return `Waiting for ${r.computer}`;
    if (s.code === 'unreachable') return s.host ? `Can't reach ${s.host}` : "Can't reach its service";
    if (s.code === 'checking') return st.checking !== null && Date.now() - st.checking >= 1000 ? 'Checking…' : null;
    return null;
  }

  const floorsOf = () => (st.gone ? [] : st.row?.view_floors ?? []);
  const floorNameOf = (id) => floorsOf().find((f) => f.id === id)?.name ?? null;

  function tile(row) {
    return row?.icon
      ? `<span class="ao-ic"><img src="${esc(row.icon)}" alt=""></span>`
      : `<span class="ao-ic">${esc([...String(row?.name ?? '')][0] ?? '')}</span>`;
  }

  /** What a frame is made from: another version, or the same one with another view in it, is another frame. */
  const viewOf = (r) => `${r?.version} ${r?.view_is}`;

  /** The floor shown is one the add-on is on, and the view is told when they change under it. */
  function keepFloors() {
    const floors = floorsOf();
    if (!floors.some((f) => f.id === st.floor)) st.floor = floors[0]?.id ?? null;
    const now = JSON.stringify(floors);
    if (st.ready && st.told !== null && st.told !== now) { st.told = now; tell('floor', { floor: st.floor, floors }); }
  }

  function draw() {
    const r = st.row;
    if (!r) return;
    // An add-on that is not to run at all (off, or one this board is too
    // old for) has no frame. None is made for it at open (below); one made
    // before it was turned off went on running under the cover, so it is
    // taken away here, and made again when the cover lifts, as at open. The
    // other covering states keep theirs: a state that comes and goes should
    // not restart a view the person was using.
    //
    // Nor has one whose files are gone (`missing`), or whose version is no
    // longer the one this frame was made from (an update, or added again,
    // which an author does with the version as it was):
    // what the board holds now is another view, and the old one went on
    // running in this window, over the new one's tools, until it was closed.
    const other = st.madeFor !== null && viewOf(r) !== st.madeFor;
    if (st.frame && (st.gone || ['off', 'needs_board', 'missing'].includes(r.state?.code) || other)) dropFrame();
    keepFloors();
    // The title is the page's, never the add-on's: the app's bell panel lists
    // this window by it, as "Meetings" and "Meeting room · <floor>" are.
    const fname = st.floor ? floorNameOf(st.floor) : null;
    const title = fname ? `${r.name} · ${fname}` : r.name;
    if (document.title !== title) document.title = title;

    const floors = floorsOf();
    const line = lineOf();
    const barSig = JSON.stringify([r.name, r.icon, st.ask, line, floors.length >= 2 ? [floors, st.floor] : null]);
    if (barSig !== st.barSig) {
      st.barSig = barSig;
      const picking = document.activeElement?.id === 'vw-floor';
      // The link question takes the line's place, and the picker's, while it stands.
      bar.innerHTML = `${tile(r)}<b title="${esc(r.name)}">${esc(r.name)}</b>${st.ask
        ? `<span class="vw-asks"><span class="vw-ask" id="vw-ask">Open ${esc(st.ask.host)}?</span><button type="button" class="btn" id="vw-ask-no">Cancel</button><button type="button" class="btn primary" id="vw-ask-yes">Open</button></span>`
        : `${line ? `<span class="vw-line" id="vw-line">${esc(line)}</span>` : ''}${floors.length >= 2
          ? `<select class="input" id="vw-floor" aria-label="Floor">${floors.map((f) => `<option value="${esc(f.id)}"${f.id === st.floor ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}</select>`
          : ''}`}`;
      if (picking) $('vw-floor')?.focus();
    }

    const cover = coverOf();
    // A press that was not taken, else how the sign-in went wrong.
    const under = cover && st.unheard && st.unheard.act === cover.act ? st.unheard.text : cover?.wrong ?? null;
    const sig = cover ? JSON.stringify([cover, st.busy, st.unheard]) : null;
    if (sig !== st.coverSig) {
      st.coverSig = sig;
      $('vw-cover')?.remove();
      if (cover) {
        const el = document.createElement('div');
        el.className = 'lw-empty';
        el.id = 'vw-cover';
        el.innerHTML = `<svg class="lw-empty-bell" viewBox="0 0 24 24" width="64" height="64" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true">${GLYPH}</svg><div class="lw-empty-title">${esc(cover.line)}</div>${cover.act
          ? `<button type="button" class="btn" id="vw-act" data-act="${cover.act}"${st.busy ? ' disabled' : ''}>${esc(cover.word)}</button>`
          : cover.wait ? `<div class="vw-signing" id="vw-signing">${esc(cover.wait)}</div>` : ''}${under ? `<div class="vw-unheard" id="vw-unheard">${esc(under)}</div>` : ''}`;
        body.append(el);
      }
    }
    // Under a cover, and until it has said `ready`, the frame is there and
    // not seen: a view half drawn, or one whose add-on is off, is not shown,
    // and nothing in it takes a press or the keyboard meanwhile.
    st.frame?.classList.toggle('under', !!cover || !st.ready);
    let wait = $('vw-wait');
    const spin = !cover && !st.ready && st.slow;
    if (spin && !wait) {
      wait = document.createElement('div');
      wait.className = 'vw-wait';
      wait.id = 'vw-wait';
      wait.innerHTML = '<span class="pspin" aria-hidden="true"></span>';
      body.append(wait);
    } else if (!spin && wait) wait.remove();

    // With a state that covers, no frame is made: an add-on that is off or
    // has no key is not run to be hidden. It is made when the cover lifts.
    if (!cover && !st.frame && !st.loading) loadView();
  }

  /* ---------- the frame ---------- */

  function dropFrame() {
    for (const t of st.timers.splice(0)) clearTimeout(t);
    st.frame?.remove();
    st.frame = null;
    st.madeFor = null;
    st.ready = false;
    st.silent = false;
    st.slow = false;
    st.ask = null;
    st.told = null;
    st.word = null;
    st.pressed = { open: [], save: [] };
    // What the old frame asked for is nobody's now: a result is posted only
    // to the frame that asked (settle), and what waits is not sent at all.
    calls.waiting.length = 0;
  }

  /**
   * Tells this page of each press in the view: a mouse down, a finger or a
   * pen up, a key down; and of a key still held. It stands before the author's first byte, so
   * what it reads with is the browser's own (a view can change every one of
   * these afterwards), and it takes itself out of the document, so `word`,
   * which this page believes a press by, is nowhere a view can read it. By
   * the frame's own message and not a port of its own: only messages from
   * one window keep their order, and a press has to be here before the save
   * it is for.
   */
  const HEAR = (word) => `<script>(() => { 'use strict';
const page = parent; const { apply } = Reflect;
const own = (of, k) => Object.getOwnPropertyDescriptor(of.prototype, k).get;
const mouse = own(PointerEvent, 'pointerType'), again = own(KeyboardEvent, 'repeat');
const say = (held) => page.postMessage({ orch: 1, type: 'press', word: '${word}', held: held === true }, '*');
addEventListener('pointerdown', (e) => { if (e.isTrusted && apply(mouse, e, []) === 'mouse') say(); }, true);
addEventListener('pointerup', (e) => { if (e.isTrusted && apply(mouse, e, []) !== 'mouse') say(); }, true);
addEventListener('keydown', (e) => { if (e.isTrusted) say(apply(again, e, [])); }, true);
document.currentScript.remove(); })()</script>`;

  const spentAt = { open: -Infinity, save: -Infinity };
  /**
   * Whether a fresh press is still unspent on `what`. One HEAR cannot see (a
   * screen reader's, or in a view that wrote its document over again) counts
   * once the last one spent can no longer be the fresh one.
   */
  const paid = (what) => {
    const now = performance.now();
    st.pressed[what] = st.pressed[what].filter((at) => now - at < PRESS_MS);
    return st.pressed[what].length > 0 || now - spentAt[what] > PRESS_MS;
  };
  /** The oldest goes first: a view may take a second or two over each, and two presses are two files. */
  const spend = (what) => { st.pressed[what].shift(); spentAt[what] = performance.now(); };
  // A press on this page's own bar or cover is not one in the view, and the browser calls both fresh.
  for (const type of ['pointerdown', 'pointerup', 'keydown']) window.addEventListener(type, () => { st.pressed = { open: [], save: [] }; spend('open'); spend('save'); }, true);

  async function loadView() {
    st.loading = true;
    st.timers.push(setTimeout(() => { st.slow = true; draw(); }, SPIN_MS));
    try {
      const r = await getJson(`./api/addons/view?id=${encodeURIComponent(ID)}`, AbortSignal.timeout(READY_MS));
      // No such view: removed (the list says so, and the window closes), or
      // an add-on that has none. Not asked for again by itself.
      if (r.status === 404) await readRow();
      if (!r.ok || typeof r.json.html !== 'string') throw new Error('view');
      st.init = r.json.init ?? {};
      const frame = document.createElement('iframe');
      frame.className = 'vw-frame under';
      frame.id = 'vw-frame';
      frame.title = st.row?.name ?? '';
      // The whole of the sandbox. See the head of this file before adding a
      // token here: there is none that leaves the view outside the board.
      frame.setAttribute('sandbox', 'allow-scripts');
      // A frame given by srcdoc loads once. A second load is a document the
      // view went to by itself, and the one address it can reach is this
      // board's (frame-src 'self'): no add-on's code, with the add-on's name
      // in the bar over it. So the frame is taken away and the window says
      // what it says of a view that never speaks, with Reload.
      let loads = 0;
      frame.addEventListener('load', () => {
        if (++loads < 2 || st.frame !== frame) return;
        dropFrame();
        st.silent = true;
        draw();
      });
      st.word = [...crypto.getRandomValues(new Uint32Array(4))].join('-');
      // After the board's own policy (VIEW_CSP in src/addons.js), before the author's first byte.
      frame.srcdoc = r.json.html.replace(/^<!doctype html><meta [^>]*>/i, (d) => d + HEAR(st.word));
      st.frame = frame;
      // By the row's word, not the answer's: the two are read at different
      // moments, and a frame checked against a version its row has not
      // reached yet would be dropped and made again until it had.
      st.madeFor = viewOf(st.row);
      body.prepend(frame);
      st.timers.push(setTimeout(() => { if (!st.ready) { st.silent = true; draw(); } }, READY_MS));
    } catch {
      // No view to show and no word for why: the same thing the person sees
      // when a view never speaks, with the same way on.
      st.silent = true;
    }
    st.loading = false;
    draw();
  }

  /* ---------- the theme a view is given ---------- */

  // The board's colours under the contract's names. Read as the browser
  // resolved them (an rgb() a view can use anywhere), from a probe element,
  // since a custom property's own text may be another var() or a color-mix.
  const COLORS = { bg: '--bg', surface: '--surface', surface_2: '--surface-2', border: '--border', text: '--text', muted: '--muted', accent: '--accent', good: '--idle-ink', caution: '--caution-ink', bad: '--block' };
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  function themeNow() {
    const probe = document.createElement('span');
    probe.hidden = true;
    document.body.append(probe);
    const colors = {};
    for (const [name, v] of Object.entries(COLORS)) {
      probe.style.color = `var(${v})`;
      colors[name] = getComputedStyle(probe).color;
    }
    probe.remove();
    return { theme: dark.matches ? 'dark' : 'light', colors };
  }
  function fontsNow() {
    const cs = getComputedStyle(document.documentElement);
    return { ui: cs.getPropertyValue('--sans').trim(), mono: cs.getPropertyValue('--mono').trim() };
  }

  /** Say something to the view. To its window and no other; `*` because a sandboxed frame's origin is null and names nothing. */
  function tell(type, fields, to = st.frame?.contentWindow) {
    if (!to || to !== st.frame?.contentWindow) return;
    to.postMessage({ orch: 1, type, ...fields }, '*');
  }

  dark.addEventListener('change', () => { if (st.ready) tell('theme', themeNow()); });

  /* ---------- a view's calls ---------- */

  const calls = { running: 0, waiting: [] };

  function pump() {
    while (calls.running < CALLS_AT_ONCE && calls.waiting.length) run(calls.waiting.shift());
  }

  /** One of a view's own add-on's tools, by the board and its computer. */
  async function askTool({ tool, args, floor }, signal) {
    // The id is this window's, whatever the view sent: a view calls its
    // own add-on's tools and nobody else's.
    const r = await postJson('./api/addons/call', { id: ID, tool, arguments: args, ...(floor ? { floor } : {}) }, signal);
    if (r.ok && r.json.ok === true) return { ok: true, content: Array.isArray(r.json.content) ? r.json.content : [], structured: r.json.structured ?? null };
    if (r.ok && r.json.ok === false) return { ok: false, code: String(r.json.code ?? 'fault'), message: r.json.message ?? null };
    return { ok: false, code: 'fault', message: typeof r.json.error === 'string' ? r.json.error : null };
  }

  /** What the board says no to in a `read` or a `store`, by its own code; any other is `fault`. */
  const NOT_SO = new Set(['not_granted', 'off', 'bad_range', 'store_full', 'bad_request']);
  const refused = (r) => (NOT_SO.has(r.json.code) ? { ok: false, code: r.json.code, message: null }
    : { ok: false, code: 'fault', message: typeof r.json.error === 'string' ? r.json.error : null });

  /** What the add-on's manifest lets it read (`reads`), for this window's id. No floor named is every floor it is on. */
  async function askRead(m, signal) {
    const q = new URLSearchParams({ id: ID });
    for (const k of ['what', 'from', 'to', 'floor', 'cursor']) if (m[k] !== undefined && m[k] !== null) q.set(k, String(m[k]));
    const r = await getJson(`./api/addons/read?${q}`, signal);
    return r.ok ? { ok: true, content: [], structured: { rows: Array.isArray(r.json.rows) ? r.json.rows : [], next: r.json.next ?? null } } : refused(r);
  }

  /** The little an add-on keeps on the board (`storage`), this window's own. */
  async function askStore({ op, key, value }, signal) {
    const r = await postJson('./api/addons/store', { id: ID, op, key, value }, signal);
    // Too large for something on the way to the board, which says so with no code.
    if (r.status === 413) return { ok: false, code: 'store_full', message: null };
    if (!r.ok) return refused(r);
    return { ok: true, content: [], structured: op === 'get' ? { value: r.json.value ?? null } : op === 'keys' ? { keys: Array.isArray(r.json.keys) ? r.json.keys : [] } : null };
  }

  async function run(c) {
    calls.running++;
    const stop = new AbortController();
    let late = false;
    const timer = setTimeout(() => { late = true; stop.abort(); }, CALL_MS);
    let out;
    try {
      out = await c.ask(stop.signal);
    } catch {
      out = late ? { ok: false, code: 'timeout', message: null } : { ok: false, code: 'fault', message: null };
    }
    clearTimeout(timer);
    calls.running--;
    tell('result', { id: c.id, ...out }, c.from);
    // A call that failed may have changed what the board knows (the host
    // runs the add-on's check after one): the state is read again, so a
    // refused key covers the view with its own line. A `read` or a `store`
    // the board turned down for what was asked says nothing of the state.
    if (!out.ok && !['not_granted', 'bad_range', 'store_full', 'bad_request'].includes(out.code)) readRow();
    pump();
  }

  /** Whether a value can go to the board as JSON: a message can carry more than JSON has. */
  function plain(v) {
    try { JSON.stringify(v); return true; } catch { return false; }
  }

  /** A `call`, a `read` or a `store`: one queue, so a view has four of them at once and no more. */
  function onAsk(m, from) {
    const id = m.id;
    if (typeof id !== 'string' && !(typeof id === 'number' && Number.isFinite(id))) return;
    const fail = (code = 'fault') => tell('result', { id, ok: false, code, message: null }, from);
    let ask;
    if (m.type === 'call') {
      const args = m.arguments ?? {};
      if (typeof m.tool !== 'string' || typeof args !== 'object' || Array.isArray(args) || !plain(args)) return fail();
      const c = { tool: m.tool, args, floor: st.floor };
      ask = (signal) => askTool(c, signal);
    } else if (m.type === 'read') {
      // Words and numbers only: anything else has no one way to stand in an address.
      if (['what', 'from', 'to', 'floor', 'cursor'].some((k) => m[k] !== undefined && m[k] !== null && !['string', 'number'].includes(typeof m[k]))) return fail('bad_request');
      ask = (signal) => askRead(m, signal);
    } else {
      if (!plain([m.op, m.key, m.value])) return fail('bad_request');
      // Past 4 MB the board cannot read the request, and would say bad_request.
      if (m.op === 'set' && new Blob([JSON.stringify(m.value) ?? '']).size > KEEP_MOST) return fail('store_full');
      ask = (signal) => askStore(m, signal);
    }
    if (calls.waiting.length >= CALLS_WAITING) return fail();
    calls.waiting.push({ id, ask, from });
    pump();
    return undefined;
  }

  /* ---------- a view's links ---------- */

  /** Whether the add-on named this host: an entry covers itself and everything under it (contract, "sites"). */
  function named(host) {
    const sites = (st.row?.says ?? []).filter((s) => s.kind === 'site' && typeof s.host === 'string').map((s) => s.host.toLowerCase());
    return sites.some((s) => host === s || host.endsWith(`.${s}`));
  }

  function onOpen(m) {
    // Under a cover the view is not seen, so nobody can have pressed
    // anything in it: no window, and no question in the bar. (The page's
    // own press, on the cover's button or the bar, would otherwise count
    // for it.) A `call` under a cover is still answered, by the board's
    // own state.
    if (coverOf()) return;
    // The one being asked about stays: its host was read, and Open is under the pointer.
    if (st.ask) return;
    let url;
    try { url = new URL(typeof m.url === 'string' ? m.url : ''); } catch { return; }
    if (url.protocol !== 'https:' || !url.hostname) return;
    // The press. Read here, on the page, from the browser: a press inside
    // the frame counts for the page that holds it (the plan's D6), and
    // nothing the view says about it is asked or believed. Where a browser
    // cannot say, there is no press to go on, so every link asks: the
    // person's press on Open in the board's own bar is then the press.
    const ua = navigator.userActivation;
    if (ua && (!ua.isActive || !paid('open'))) return;
    spend('open');
    const host = url.hostname.toLowerCase();
    if (ua && named(host)) { leave(url.href); return; }
    st.ask = { url: url.href, host };
    draw();
  }

  /** Open a link in the person's browser. `noopener`: the page opened learns nothing of this one. */
  function leave(href) {
    try { window.open(href, '_blank', 'noopener,noreferrer'); } catch { /* refused by the browser: nothing to undo */ }
  }

  /* ---------- a view's file ---------- */

  /**
   * A plain file name for what a view called its file, ending as its type
   * does. A slash is a space, as any white space is, and so is what Windows
   * takes in no name (: * ? " < > |); control characters and the ones that
   * show nothing or turn the direction of writing are dropped (they can make
   * one ending read as another), and so are dots at the start. A joiner
   * inside a Persian word goes too: Chromium writes _ for one it is given. A name
   * Windows keeps for itself gets a _ before it. With nothing left, the
   * add-on's own name.
   */
  function fileName(name, ending) {
    const tidy = (s) => {
      const t = String(typeof s === 'string' ? s : '').replace(/[\s/\\:*?"<>|]+/g, ' ').replace(/[\p{Cc}\p{Cs}\p{Cf}]/gu, '').trim();
      const own = t.toLowerCase().endsWith(`.${ending}`) ? t.slice(0, -ending.length - 1) : t;
      let kept = '';
      let size = 0;
      for (const c of own.replace(/^[.\s]+/, '')) {
        size += new TextEncoder().encode(c).length;
        if (size > NAME_MOST) break;
        kept += c;
      }
      return kept.replace(/[.\s]+$/, '').replace(NOT_A_NAME, '_$1');
    };
    return `${tidy(name) || tidy(st.row?.name) || 'file'}.${ending}`;
  }

  let savedAt = -Infinity;
  function onSave(m) {
    // As for a link: not under a cover, and only on a press the browser vouches for.
    if (coverOf() || !navigator.userActivation?.isActive) return;
    const ending = SAVE_AS.get(m.mime);
    if (!ending || typeof m.text !== 'string') return;
    // Two presses inside a second are one double click.
    if (!paid('save') || performance.now() - savedAt < SAVE_EVERY_MS) return;
    const file = new Blob([m.text], { type: m.mime });
    if (file.size > SAVE_MOST) return;
    spend('save');
    savedAt = performance.now();
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName(m.name, ending);
    a.click();
    URL.revokeObjectURL(url);
  }

  /* ---------- what the view says ---------- */

  window.addEventListener('message', (e) => {
    // Only this window's own frame is listened to. Any other window that can
    // reach this one (an opener, a page that opened it by name, a frame
    // inside the view) could otherwise call the add-on's tools with the
    // owner's key, or ask for a link.
    if (!st.frame || e.source !== st.frame.contentWindow) return;
    const m = e.data;
    if (!m || typeof m !== 'object' || m.orch !== 1 || typeof m.type !== 'string') return;
    if (m.type === 'ready') {
      const r = st.row ?? {};
      st.ready = true;
      st.silent = false;
      tell('init', {
        api: 1,
        addon: st.init?.addon ?? { id: ID, name: r.name ?? ID, version: r.version ?? null },
        ...themeNow(),
        fonts: fontsNow(),
        floor: st.floor,
        floors: floorsOf(),
        agent: null,
        // What this board lets this add-on do beside its tools: a view asks here, and not by the board's version.
        can: Array.isArray(r.can) ? r.can : [],
      });
      st.told = JSON.stringify(floorsOf());
      draw();
    } else if (m.type === 'press') {
      if (m.word !== st.word) return;
      // A key held is one press, and the browser calls it fresh for as long: `paid`'s time starts over.
      if (m.held) spentAt.open = spentAt.save = performance.now();
      else for (const l of Object.values(st.pressed)) l.push(performance.now());
    }
    else if (m.type === 'call' || m.type === 'read' || m.type === 'store') onAsk(m, e.source);
    else if (m.type === 'open') onOpen(m);
    else if (m.type === 'save') onSave(m);
    // Any other type is ignored (contract, "envelope").
  });

  /* ---------- the bar and the covers ---------- */

  bar.addEventListener('change', (e) => {
    if (e.target.id !== 'vw-floor') return;
    st.floor = e.target.value || null;
    tell('floor', { floor: st.floor });
    draw();
  });

  bar.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !st.ask) return;
    const href = st.ask.url;
    st.ask = null;
    draw();
    if (b.id === 'vw-ask-yes') leave(href);
  });

  body.addEventListener('click', async (e) => {
    const b = e.target.closest('#vw-act');
    if (!b || st.busy) return;
    const act = b.dataset.act;
    if (act === 'settings') {
      // Asked of the app as a window, which opens its Settings pane instead;
      // a browser opens the board with Settings at Add-ons. Either way the
      // address names this add-on, so it is this one's row that is opened
      // and not the first in need. Before anything is awaited, or it is not
      // this press's to open.
      try { window.open(`./?settings=addons&addon=${encodeURIComponent(ID)}`, '_blank'); } catch { /* refused: nothing to undo */ }
      return;
    }
    if (act === 'reload') {
      dropFrame();
      draw();
      return;
    }
    st.busy = true;
    draw();
    // A board that is not reached is a press not taken, like one it refuses.
    const r = await (act === 'on' ? postJson('./api/addons/set', { id: ID, on: true })
      : act === 'check' ? postJson('./api/addons/check', { id: ID })
      : act === 'signin' ? postJson('./api/addons/signin', { id: ID }) : Promise.resolve(null)).catch(() => ({ ok: false, status: 0, json: {} }));
    // Said under the button. Try again: its computer did not answer, or it
    // failed some other way. (One that is away or too old is answered with
    // that state, and the cover changes to it.) Turn on: the board did not
    // take it (designer, 19467).
    if ((act === 'check' || act === 'signin') && r && !r.ok) st.unheard = { act, text: r.json?.code === 'addon_host_silent' ? `${st.row?.computer ?? ''} didn't answer. Try again.`.trim() : "That didn't work. Try again." };
    else if (act === 'on' && r && !r.ok) st.unheard = { act, text: 'Not turned on. Try again.' };
    // The board's other windows read again at once (app.js, aoBc).
    if (r?.ok) tellWindows();
    st.busy = false;
    // A new try: the same fault a second time is said a second time.
    if (act === 'signin') st.heard = null;
    await readRow();
    draw();
  });

  // What was said of a Try again that got no answer goes at the next press,
  // anywhere in the window. After the press's own handler above, which has
  // by then read what it needs: a new line, if there is one, comes with its
  // answer.
  // So does how a sign-in went wrong, which the board goes on saying until
  // the next Sign in.
  document.addEventListener('click', () => {
    const wrong = st.row?.signin_error ? JSON.stringify(st.row.signin_error) : null;
    if (!st.unheard && (!wrong || wrong === st.heard)) return;
    st.unheard = null;
    st.heard = wrong ?? st.heard;
    draw();
  });

  /* ---------- keeping up ---------- */

  // The state is read when the person comes back to this window, after a
  // call fails, and on a slow clock while it is on screen: every 5 s while
  // something is not right (so a cover lifts by itself once Settings has put
  // it right), every 30 s otherwise (so a removed add-on's window closes).
  let lastRead = 0;
  setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    const calm = !missed && st.row?.state?.code === 'ok' && !coverOf();
    if (Date.now() - lastRead < (calm ? 30_000 : 5_000)) return;
    lastRead = Date.now();
    readRow();
  }, 1000);
  // A change made in another of the board's windows (Settings turning this
  // add-on off, a key saved) is heard at once and read: nothing is in the
  // message but an add-on's id, and nothing is believed from it. The clock
  // above stays for a window that hears nothing (another browser).
  const bc = (() => { try { return new BroadcastChannel('orch.addons'); } catch { return null; } })();
  function tellWindows() { try { bc?.postMessage({ id: ID }); } catch { /* the clocks still read */ } }
  if (bc) bc.onmessage = () => { lastRead = Date.now(); readRow(); };
  const back = () => { if (document.visibilityState === 'visible') { lastRead = Date.now(); readRow(); } };
  document.addEventListener('visibilitychange', back);
  window.addEventListener('focus', back);

  // What every board window gives the desktop app (contract
  // orchestratinator.attention): this one shows no desks, so it is always
  // calm, and a wait for a change never ends.
  const calmReport = () => ({ version: 0, nudges: 0, asking: false, board: { nudges: 0, asking: false } });
  window.orchAttention = {
    get: calmReport,
    next: (since) => (Number(since ?? -1) < 0 ? Promise.resolve(calmReport()) : new Promise(() => {})),
    nudgeAll: () => Promise.resolve({ sent: [], refused: [] }),
  };

  lastRead = Date.now();
  readRow();
})();
