/*
 * New team (Team templates, 0.17.11; costmo 2026-12-07). The design is
 * site-designer's, taken whole: PROPOSAL.md and the frames in
 * appideas-designer/projects/orchestratinator-team-wizard (review/wizard-*),
 * drawn on this stylesheet by its mock.py, whose CSS and face() are the
 * source of what is below.
 *
 * Start → Team for a template or Build your own (a template's rows are
 * filled in), Start → Name for Empty team. The folders are made for the
 * person: one line with Change, and Change shows the team folder and, read
 * only, the folder each agent gets in it. An existing folder is Take a
 * desk's path, never the wizard's (costmo: "We can't add confusion or chaos
 * to the interface to accommodate advanced/technical users").
 *
 * Every card and every Step 2 is drawn from the board's templates
 * (`GET /api/floor/team/templates`, src/team.js): no template name, role or
 * count is in this file. A classic script, loaded after app.js, whose
 * globals it uses (openDialog, el, ui, esc, floorPost, …), and it
 * exposes `window.teamWizard` (the floor's New team button) and
 * `window.orchNewTeam` (the desktop app's File ▸ New team…).
 */

/* ---------- new team: what the wizard decides ---------- */

/** The id rule, the board's own (idFrom in src/team.js): "Public Relations"
 *  → public-relations, "Research & Decisions" → research-and-decisions.
 *  test:floor holds this copy, app.js's and the board's to one answer. */
function twId(text) {
  return String(text ?? '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '');
}

/** The faces a row is drawn with, in row order: mock.py's, from palette.js's
 *  lists, so the desk that comes up wears the face the wizard showed (the
 *  board keeps it only for an id with no look yet). */
const TEAM_SHIRT = ['#7aa2ff', '#b39bfa', '#6cc48a', '#e8b339', '#f08a80', '#64c4c4'];
const TEAM_HAIR = ['#5a4130', '#9a6a3f', '#b1583a', '#d9a441', '#7a4f33', '#e8c99b'];
const TEAM_SKIN = ['#d5ab88', '#f7dece', '#af7e57', '#f3d2a2', '#7c533e', '#f7dece'];
const teamLook = (i) => ({
  gender: i % 2 ? 'f' : 'm',
  shirt: TEAM_SHIRT[i % 6], hair: TEAM_HAIR[(i * 2 + 1) % 6], skin: TEAM_SKIN[(i * 5 + 2) % 6],
});

/** At most this many agents start with a team (the board's TEAM_MAX_AGENTS). */
const TEAM_MAX = 20;

/** A row of Step 2: the name typed, the role typed over it (or not), and
 *  the face. `uid` keeps a row's inputs the same elements across a redraw. */
let teamUid = 0;
function teamRow(name = '', { description = null, look = null } = {}) {
  teamUid += 1;
  return { uid: `r${teamUid}`, name, role: '', roleTyped: false, description, look: look ?? null };
}

/** Step 2's rows for a template: its starting roles, in order; and its
 *  Suggested chips: the rest. */
function templateRows(t) {
  const roles = Array.isArray(t?.roles) ? t.roles : [];
  return {
    rows: roles.filter((r) => r.start).map((r) => teamRow(r.name, { description: r.brief ?? null })),
    suggested: roles.filter((r) => !r.start).map((r) => ({ name: r.name, description: r.brief ?? null })),
  };
}

/** A letter or a digit in any script: the board's HAS_TEXT (src/team.js).
 *  "日本語チーム" and "Δέλτα" have letters and make no id; the board gives
 *  them one (team, agent, with -2) and keeps the words as typed. Only text
 *  with none at all ("!!!", "🚀🚀") is cautioned (QA's #82 review). */
const hasText = (t) => /[\p{L}\p{N}]/u.test(String(t ?? ''));

/** A row's role, the id it goes by on the board: what was typed in Role,
 *  converted, or else its name, converted ("Role follows name"). */
const rowRole = (r) => twId(r.roleTyped ? r.role : r.name);

/** A row that counts: anything typed in it. A blank row is not counted. */
const rowCounts = (r) => !!(String(r.name ?? '').trim() || (r.roleTyped && String(r.role ?? '').trim()));

/**
 * What Step 2 can send, and what stops it: the agents that count, the roles
 * on the team twice ("Already on this team", said on each), a row whose
 * name gives no id, and whether Start is on.
 */
function teamCheck(tw) {
  const rows = (tw.rows ?? []).filter(rowCounts);
  const seen = new Map();
  for (const r of rows) { const id = rowRole(r); if (id) seen.set(id, (seen.get(id) ?? 0) + 1); }
  const dupes = new Set([...seen].filter(([, n]) => n > 1).map(([id]) => id));
  const empty = new Set(rows.filter((r) => !rowRole(r) && !hasText(r.roleTyped ? r.role : r.name)).map((r) => r.uid));
  const title = String(tw.title ?? '').trim();
  const titleOk = !!title && hasText(title) && title.length <= 64;
  const n = rows.length;
  return { rows, n, dupes, empty, titleOk, ok: titleOk && n > 0 && n <= TEAM_MAX && !dupes.size && !empty.size };
}

/**
 * Why Start (or Create team) is off when the person can fix it, said where
 * the fix is (site-designer's audit, 2026-12-07: "each one must either heal
 * by itself or name the one action that fixes it"). A title is judged only
 * once typed, so a fresh Build your own does not open on a caution.
 */
function titleWhy(tw) {
  const t = String(tw.title ?? '').trim();
  return tw.titleTyped && !(t && hasText(t)) ? 'Use at least one letter or digit.' : '';
}
function rowsWhy(chk) {
  return chk.n === 0 ? 'Add at least one agent.' : '';
}
/** A start that failed on the way (the board's 500, a dropped connection):
 *  plain words, and the raw text to the console. A board's own refusal is
 *  already a sentence for a person, and is said as it is. */
function startFailWords(message) {
  const m = String(message ?? '');
  return !m || /^HTTP \d+$|fetch|network|load failed|abort/i.test(m) ? "Your team couldn't start. Try Start again." : m;
}

/** "Start 4 agents", "Start 1 agent". */
const startWords = (n) => `Start ${n} agent${n === 1 ? '' : 's'}`;

/**
 * The floor id the board will give a team of this title (floorFor in
 * src/team.js): its id, or `team` for a title with no Latin letter, then -2,
 * -3… past every floor the board has, archived ones included (`floors`, from
 * GET /api/floor/team/templates). test:floor holds it to the board's answer.
 */
function teamFloorId(title, floors = []) {
  const base = twId(title) || (hasText(title) ? 'team' : '');
  if (!base) return '';
  // In any capitals, as the board compares them (floorFor, 0.19.8).
  const have = new Set((floors ?? []).map((c) => String(c).toLowerCase()));
  if (!have.has(base)) return base;
  for (let n = 2; n < 1000; n++) {
    const id = `${base.slice(0, 64 - `-${n}`.length)}-${n}`;
    if (!have.has(id)) return id;
  }
  return base;
}

/**
 * The team folder as the Folders line shows it: the person's choice, or
 * `<home>/Documents/orchestratinator/<team>/` (costmo, 2026-12-07), with the
 * home written `~` on a host whose paths are `/…`. On Windows the real path
 * is shown: `~` means nothing there.
 *
 * `<team>` is the floor id the board will give the team, because that is
 * what the host names the default folder by (host/index.js, the `team`
 * work). Named from the title alone, a second "Garden" read `…/garden/` and
 * landed in `…/garden-2/` (0.17.13, found by desktop-dev's first-session
 * walk; costmo: fix it now). Still unseen from here: a folder of that name
 * left on disk with no floor (its floor deleted), which the host steps past
 * with its own -2.
 */
function teamFolder(host, title, base = null, floors = []) {
  const sep = host?.sep === '\\' ? '\\' : '/';
  const slug = teamFloorId(title, floors) || '…';
  // The host's own Documents when it says it (on Windows it may be
  // OneDrive's, 0.17.13), else Documents under its home, as before.
  const docs = host?.documents ? host.documents.replace(/[\\/]+$/, '') : host?.home ? [host.home.replace(/[\\/]+$/, ''), 'Documents'].join(sep) : null;
  const full = base || (docs ? [docs, 'orchestratinator', slug].join(sep) : null);
  if (!full) return `~/Documents/orchestratinator/${slug}/`;
  // `sep === '/'` changes nothing a host sends (a Windows home and its
  // folders are backslashed, so never start with `<home>/`): kept to say ~ is
  // a POSIX form, and an equivalent mutant left out of mutants-team.suite.json.
  const shown = sep === '/' && host?.home && (full === host.home || full.startsWith(`${host.home}/`)) ? `~${full.slice(host.home.length)}` : full;
  return shown.endsWith(sep) ? shown : `${shown}${sep}`;
}

/** What POST /api/floor/team is sent. */
function teamBody(tw, { building = null } = {}) {
  const { rows } = teamCheck(tw);
  const empty = tw.kind === 'empty';
  return {
    title: String(tw.title ?? '').trim(),
    ...(building ? { building } : {}),
    ...(empty ? {} : {
      host_id: tw.hostId,
      ...(tw.base ? { base: tw.base } : {}),
      ...(tw.template?.id ? { template: tw.template.id } : {}),
      agents: rows.map((r, i) => ({
        name: String(r.name ?? '').trim() || rowRole(r),
        agent: rowRole(r),
        ...(r.description ? { description: r.description } : {}),
        look: r.look ?? teamLook(i),
      })),
    }),
  };
}

/**
 * Where a team's start stands, from the board's record of each agent's take
 * (GET /api/floor/take; null when the board has none). Start waits on it
 * rather than leaving at once (0.17.11 walk, F4): a team folder the host
 * could not make refused every agent, and the person was left on an empty
 * floor with no words. `done` once every agent is seated or refused.
 */
function teamOutcome(agents, takes) {
  const seated = [];
  const refused = [];
  agents.forEach((a, i) => {
    const t = takes[i];
    if (t?.state === 'seated') seated.push(a);
    else if (t?.state === 'refused') refused.push({ ...a, error: t.error ?? null });
  });
  return { seated, refused, done: seated.length + refused.length === agents.length };
}

/**
 * What the wizard says when agents did not start, in site-designer's words
 * (2026-12-07, on 0.17.11's walk F4): plain words by cause, never the code
 * or the path, which the host's log keeps and the Folders line already
 * shows. The cause is read off the host's sentence ("not started: the team
 * folder … could not be made (EACCES)"): a permission refused on a Mac in
 * Documents is the Don't Allow on macOS's one question about it.
 */
function teamFailWhy(r, { mac = false } = {}) {
  const said = String(r?.error ?? '');
  const code = /\(([A-Z][A-Z0-9_]+)\)\s*$/.exec(said)?.[1] ?? null;
  const denied = code === 'EACCES' || code === 'EPERM';
  const words = code ?? (said.replace(/^not started: /, '') || 'its computer did not say why');
  return { denied, documents: denied && mac && /[\\/]Documents([\\/]|$)/.test(said), words, team: /team folder/.test(said) };
}
function teamFailWords(out, { mac = false } = {}) {
  if (!out.seated.length) {
    const w = teamFailWhy(out.refused[0], { mac });
    if (w.documents) return "Your team couldn't start because Orchestratinator isn't allowed to use your Documents folder. Allow it in System Settings ▸ Privacy & Security ▸ Files and Folders, then press Start again. Or choose another team folder with Change.";
    if (w.denied) return "Your team couldn't start because Orchestratinator isn't allowed to make a folder there. Choose another team folder with Change.";
    return `Your team couldn't start: the team folder couldn't be made (${w.words}). Try Start again, or choose another team folder with Change.`;
  }
  const reason = (r) => {
    const w = teamFailWhy(r, { mac });
    if (w.denied) return "Orchestratinator isn't allowed to make its folder there";
    // A folder made and a take refused after it (a binding that failed) is
    // the host's own sentence; only a folder that could not be made is put
    // in plain words.
    return /could not be made/.test(r?.error ?? '') ? `its folder couldn't be made (${w.words})` : String(r?.error ?? 'its computer did not say why').replace(/^not started: /, '');
  };
  const n = out.seated.length + out.refused.length;
  return `${out.seated.length} of ${n} agents started. ${out.refused.map((r) => `${r.name || r.agent} didn't start: ${reason(r)}.`).join(' ')}`;
}

/**
 * Whether Step 2 can start, while the computers are read again (costmo,
 * 2026-12-07: stuck at Step 2 on a first run, because the wizard opened
 * before the app's own host had connected). Not an error while it may fix
 * itself (site-designer): 'waiting' for TEAM_HOST_GRACE_MS from when no
 * host that can make a team was first seen, then 'none'. A host that drops
 * away mid-wizard waits the same, from when it went.
 */
const TEAM_HOST_GRACE_MS = 30_000;
// In the desktop app the host is the app's own, and the app starts it again
// when it has not registered (desktop-dev's lane), so the page waits longer
// before its last-resort line: the app heals it first.
const TEAM_HOST_GRACE_APP_MS = 120_000;
function hostWait(host, missingSince, now, { inApp = false, app = null } = {}) {
  const kind = inApp ? app?.kind ?? null : null;
  // The board lists a host live for 90 s after its last beat, so a host the
  // app has just seen fail still reads ready there, and a Start then queues
  // a team for nobody (desktop-dev's walk of patch G, 8996). The app's word
  // on its own host outranks the list; another computer's host does not.
  const appDown = kind === 'failed' || kind === 'needs-key' || kind === 'refused' || kind === 'setup';
  if (host && !(appDown && (!app.host_id || app.host_id === host.host_id))) return host.teams ? 'ready' : 'old';
  // The desktop app says what its own host is doing (window.orchHost,
  // desktop-dev 8981): starting and restarting heal by themselves, with no
  // clock; failed, needs-key and refused are said at once, each with its one
  // action; stood-down means a hand-installed host is the one to wait for,
  // as in a browser. running (up, not yet listed) and an app that says
  // nothing keep the long grace, so a host that never lists is still said.
  if (kind === 'starting' || kind === 'restarting') return 'waiting';
  if (appDown) return 'app';
  const grace = inApp && kind !== 'stood-down' ? TEAM_HOST_GRACE_APP_MS : TEAM_HOST_GRACE_MS;
  return missingSince != null && now - missingSince >= grace ? 'none' : 'waiting';
}
/** The app's own host, in site-designer's words (2026-12-07): one line and
 *  one action, or null for a state that is not said. `older` on refused is
 *  which side is behind, when the app can tell. */
function appHostLine(app) {
  switch (app?.kind) {
    case 'failed': return { text: "Orchestratinator couldn't start running agents on this computer. It tries again every 5 minutes, or you can try now.", action: { id: 'retry', label: 'Try again', busy: 'Trying…' } };
    case 'needs-key': return { text: "This app is connected to a board on another computer, and needs that board's key to run agents here.", action: { id: 'key', label: 'Add the key…' } };
    case 'refused': return app.older === 'board'
      ? { text: 'The board this app is connected to runs an older version. Whoever runs that board needs to update it.', action: null }
      : { text: 'This app is an older version than its board, so the board can\'t run agents through it.', action: { id: 'update', label: 'Check for updates' } };
    // Claude Code on this computer is not ready (signed out, being
    // installed, or its install failed; desktop-dev 9059, QA's #19 review at
    // host-page.ts:37). The words and the action are the app's own setup
    // page's, so the wizard and that page never say two things. Without
    // this the app said `starting` and Start read "Getting ready…" for ever.
    case 'setup': return {
      text: app.detail || "This computer isn't ready to run agents yet.",
      action: app.action ? { id: 'setup', label: app.action } : null,
    };
    default: return null;
  }
}
/** Where each action hands back to the app (the board's pages have no
 *  preload, so a hand-back is a window.open of this page's own address). */
const APP_HOST_ACTS = { retry: '?host_restart=1', key: '?board_change=1', update: '?settings=general&check=1', setup: '?host_setup=1' };
/** The one amber line when no computer came. On a board with no host it
 *  says how to install one, and the wizard carries on by itself when it
 *  registers (watchHosts reads on after the grace); site-designer's words.
 *  Inside the desktop app the host is the app's own: those words wait on
 *  what the app knows (desktop-dev). */
const HOST_INSTALL_URL = 'https://github.com/appideasDOTcom/appideas-mcp-orchestratinator/blob/main/docs/run-from-source.md#install';
function noHostLine({ inApp = false } = {}) {
  return inApp
    ? { text: "This computer's Orchestratinator isn't running agents. Quit and reopen the app.", link: null }
    : { text: 'No computer is running agents for this board yet. Install the host on the computer that has your projects, and this carries on by itself.', link: { href: HOST_INSTALL_URL, text: 'How to install the host →' } };
}

/** The host a team runs on: the one chosen, else the first live one that
 *  can make teams, else the first live one (said refused on Start). */
function teamHost(hosts, chosen) {
  const live = (hosts ?? []).filter((h) => h.live);
  return live.find((h) => h.host_id === chosen) ?? live.find((h) => h.teams) ?? live[0] ?? null;
}

/* ---------- new team: the wizard ---------- */

(() => {
  const IN_APP_TEAM = /\bOrchestratinatorDesktop\//.test(navigator.userAgent);

  /**
   * The desktop app's word on its own host (desktop-dev 8981; contract
   * dashboard.new_team): `set({ kind, detail, older, host_id, action })`, kind one
   * of starting | running | restarting | failed | refused | needs-key |
   * stood-down | setup. On setup, `detail` and `action` are the app's own
   * setup words (the line, and its button's label, or none). `host_id` names the app's own host, so failed, refused and
   * needs-key outrank the board still listing that host (and no other). Called by the app's main process with
   * executeJavaScript on every board page, as orchKeys and orchBoards are.
   * The wizard redraws on a change; nothing else reads it yet.
   */
  if (!window.orchHost) {
    let state = null;
    window.orchHost = {
      set(s) {
        const next = s && typeof s === 'object' && typeof s.kind === 'string' ? { kind: s.kind, detail: typeof s.detail === 'string' ? s.detail : null, older: s.older === 'board' || s.older === 'app' ? s.older : null, host_id: typeof s.host_id === 'string' && s.host_id ? s.host_id : null, action: typeof s.action === 'string' && s.action.trim() ? s.action.trim().slice(0, 60) : null } : null;
        if (JSON.stringify(next) === JSON.stringify(state)) return true;
        state = next;
        const tw = ui.teamWiz;
        if (tw) { tw.trying = null; if (tw.step === 'team') refreshTeam(); }
        return true;
      },
      get: () => state,
    };
  }
  /** mock.py's face(i): the floor's person, head and shoulders. */
  const HAIRP = {
    m: [null, 'M -11.8 6 A 12 12 0 0 1 11.3 0 C 4 4 -3 2 -11.8 6 Z'],
    f: ['M -14 24 C -16 6 -14 -6 0 -6 C 14 -6 16 6 14 24 Z', 'M -12 4 A 12 12 0 0 1 12 4 C 7 -5 -7 -5 -12 4 Z'],
  };
  function face(look, px = 30) {
    const [back, front] = HAIRP[look.gender === 'f' ? 'f' : 'm'];
    return `<svg class="tw-fc" width="${px}" height="${px}" viewBox="-21 -9 42 42" aria-hidden="true">`
      + (back ? `<path d="${back}" fill="${esc(look.hair)}"/>` : '')
      + `<path d="M -20 44 q 0 -26 20 -26 q 20 0 20 26 z" fill="${esc(look.shirt)}"/><circle cx="0" cy="4" r="12" fill="${esc(look.skin)}"/>`
      + (front ? `<path d="${front}" fill="${esc(look.hair)}"/>` : '')
      + '</svg>';
  }

  /** Each row keeps the face it was given when it appeared, so removing a
   *  row does not repaint everyone under it. */
  const lookFor = (tw, r) => {
    if (!r.look) { r.look = teamLook(tw.faces); tw.faces += 1; }
    return r.look;
  };

  function steps(at, names) {
    return `<div class="tw-steps">${names.map((n, i) => {
      const k = i + 1;
      const cls = k === at ? 'on' : k < at ? 'done' : '';
      return `<span class="${cls}"><span class="tw-sdot">${k < at ? '✓' : k}</span>${k === at ? `<b>${esc(n)}</b>` : esc(n)}</span>`;
    }).join('<span class="tw-ln"></span>')}</div>`;
  }

  function startHtml(tw) {
    const ts = tw.templates ?? [];
    let off = 0;
    const cards = ts.map((t) => {
      const n = (t.roles ?? []).filter((r) => r.start).length;
      const fs = Array.from({ length: n }, (_, k) => face(teamLook(off + k))).join('');
      off += n;
      return `<button type="button" class="tw-card" data-tw="tpl" data-id="${esc(t.id)}"><span class="tw-fs">${fs}</span><span class="tw-t">${esc(t.name)}</span><span class="tw-d">${esc(t.summary ?? '')}</span></button>`;
    }).join('');
    const head = tw.first ? 'Build your team' : 'New team';
    return `${steps(1, ['Start', 'Team'])}<div class="dlg-head"><h3>${head}</h3></div>`
      + '<p class="tw-lead">Pick a starting point. You can change anyone on the next step, and later.</p>'
      + `<div class="tw-cards">${tw.templates === null ? '<p class="tw-lead">Reading the templates…</p>' : cards}`
      + '<button type="button" class="tw-card own" data-tw="own"><span class="tw-gl plus">+</span><span class="tw-t">Build your own</span><span class="tw-d">Name your team and each agent</span></button>'
      + '<button type="button" class="tw-card own" data-tw="empty"><span class="tw-gl"></span><span class="tw-t">Empty team</span><span class="tw-d">Just a name. Add agents when you\'re ready</span></button>'
      + '</div>'
      + `<div class="tw-foot"><span class="tw-sp"></span><button type="button" class="btn" data-tw="cancel">${tw.first ? 'Skip for now' : 'Cancel'}</button></div>`;
  }

  function hostLine(tw, host) {
    const live = (tw.hosts ?? []).filter((h) => h.live);
    if (live.length < 2 || !host) return '';
    return `<label class="tw-host">On <select id="tw-host" class="tw-hostsel" aria-label="Computer">${live.map((h) => `<option value="${esc(h.host_id)}"${h.host_id === host.host_id ? ' selected' : ''}>${esc(h.name)}</option>`).join('')}</select></label>`;
  }

  function teamHtml(tw) {
    const host = teamHost(tw.hosts, tw.hostId);
    const chk = teamCheck(tw);
    const own = !tw.template;
    const rows = tw.rows.map((r) => {
      const role = rowRole(r);
      const dup = role && chk.dupes.has(role) && rowCounts(r);
      const bad = chk.empty.has(r.uid);
      const roleCell = r.roleTyped
        ? `<input id="tw-role-${r.uid}" class="input mono tw-role" data-uid="${r.uid}" type="text" maxlength="64" value="${esc(r.role)}" autocomplete="off" spellcheck="false" aria-label="Role">`
        : `<span class="tw-auto-wrap"><input id="tw-role-${r.uid}" class="input mono tw-role auto" data-uid="${r.uid}" type="text" maxlength="64" value="${esc(role)}" placeholder="role" autocomplete="off" spellcheck="false" aria-label="Role, filled in from the name">${role ? '<i class="tw-autotag">auto</i>' : ''}</span>`;
      return `<div class="tw-row" data-uid="${r.uid}">${face(lookFor(tw, r))}`
        + `<input id="tw-name-${r.uid}" class="input tw-name" data-uid="${r.uid}" type="text" maxlength="40" value="${esc(r.name)}" placeholder="Name" autocomplete="off" aria-label="Name">`
        + `<span class="tw-rolecell">${roleCell}${dup ? '<span class="tw-why">Already on this team</span>' : bad ? '<span class="tw-why">Needs a letter or a digit</span>' : ''}</span>`
        + `<button type="button" class="tw-x" data-tw="remove" data-uid="${r.uid}" title="Remove" aria-label="Remove ${esc(r.name || 'this agent')}">×</button></div>`;
    }).join('');
    const chips = (tw.suggested ?? []).map((s, i) => `<button type="button" class="tw-chip" data-tw="suggest" data-i="${i}">+ ${esc(s.name)}</button>`).join('');
    const app = window.orchHost?.get?.() ?? null;
    const wait = hostWait(host, tw.missingSince ?? null, Date.now(), { inApp: IN_APP_TEAM, app });
    const said = wait === 'app' ? appHostLine(app) : null;
    const none = wait === 'none' ? noHostLine({ inApp: IN_APP_TEAM && app?.kind !== 'stood-down' }) : null;
    const why = wait === 'waiting' ? null
      : said ? said.text
      : none ? none.text
      : wait === 'old' ? `${host.name} runs a build from before a team could be made in one go. Update it, or add agents with Take a desk.`
        : tw.error ?? '';
    const lead = own ? '' : `<p class="tw-lead tw-lead-tight">Started from ${esc(tw.template.name)}. Rename anyone, remove anyone, or add more.</p>`;
    return `${steps(2, ['Start', 'Team'])}<div class="dlg-head"><h3>${own ? 'Build your own' : 'Your team'}</h3></div>${lead}`
      + `<label class="field"><span>Team name</span><input id="tw-title" class="input" type="text" maxlength="64" value="${esc(tw.title)}" placeholder="My team" autocomplete="off"></label>`
      + `<p class="tw-why-line" data-why="title">${esc(titleWhy(tw))}</p>`
      + `<div class="tw-rows"><div class="tw-hdr"><span></span><span>Name</span><span>Role</span><span></span></div>${rows}</div>`
      + `<div class="tw-more"><button type="button" class="tw-add" data-tw="add"${tw.rows.length >= TEAM_MAX ? ' disabled' : ''}>+ Add an agent</button><span class="tw-why-line" data-why="rows">${esc(rowsWhy(chk))}</span>${chips ? `<span class="tw-lab">Suggested</span>${chips}` : ''}</div>`
      + `<div class="tw-fline"><span class="tw-fl">Folders</span><span class="tw-fp">${esc(teamFolder(host, tw.title, tw.base, tw.floors))}</span><span class="tw-fd">a new folder for each agent</span><span class="tw-sp"></span><button type="button" class="tw-chg" data-tw="folders">Change</button></div>`
      + `${why ? `<p class="tw-note${said?.action ? ' tw-note-act' : ''}"><span>${esc(why)}${none?.link ? ` <a class="tw-link" href="${esc(none.link.href)}" target="_blank" rel="noopener">${esc(none.link.text)}</a>` : ''}</span>${said?.action ? `<button type="button" class="tw-chg" data-tw="hostact" data-act="${esc(said.action.id)}"${tw.trying === app?.kind ? ' disabled' : ''}>${esc(tw.trying === app?.kind && said.action.busy ? said.action.busy : said.action.label)}</button>` : ''}</p>` : ''}`
      + `<div class="tw-foot"><button type="button" class="btn" data-tw="back">Back</button><span class="tw-sp"></span>${tw.made
        ? `${tw.again ? `<button type="button" class="btn" data-tw="again"${tw.busy ? ' disabled' : ''}>${tw.busy ? 'Starting…' : 'Try again'}</button>` : ''}<button type="button" class="btn tw-go" data-tw="goto"${tw.busy ? ' disabled' : ''}>Go to ${esc(tw.made.title)}</button>`
        : `<button type="button" class="btn tw-go" data-tw="start"${chk.ok && wait === 'ready' && !tw.busy ? '' : ' disabled'}>${tw.busy ? (tw.progress ? `Starting ${tw.progress.seated} of ${tw.progress.n}…` : 'Starting…') : wait === 'waiting' ? 'Getting ready…' : wait === 'none' || wait === 'app' ? 'Waiting for a computer…' : startWords(chk.n)}</button>`}</div>`;
  }

  function foldersHtml(tw) {
    const host = teamHost(tw.hosts, tw.hostId);
    const chk = teamCheck(tw);
    const rows = chk.rows.map((r) => `<div class="tw-frow">${face(lookFor(tw, r))}<div class="tw-who"><b>${esc(String(r.name).trim() || rowRole(r))}</b><span>${esc(rowRole(r))}</span></div>`
      + `<div class="tw-where"><span class="tw-path"><b>${esc(rowRole(r) || 'agent')}</b>/</span><span class="tw-tag new">new</span></div></div>`).join('');
    const canPick = host?.dialog === true && !ui.state?.viewer?.remote;
    return `${steps(2, ['Start', 'Team'])}<div class="dlg-head"><h3>Folders</h3></div>`
      + '<p class="tw-lead">Each agent works in a folder of its own. They are made for you inside the team folder.</p>'
      + '<label class="field"><span>Team folder</span></label>'
      + `<div class="tw-tfold"><input id="tw-base" class="input mono" type="text" value="${esc(tw.base ?? teamFolder(host, tw.title, null, tw.floors))}" autocomplete="off" spellcheck="false" aria-label="Team folder">`
      + `${canPick ? `<button type="button" class="btn" data-tw="choose"${tw.picking ? ' disabled' : ''}>${tw.picking ? 'Choose in the dialog…' : 'Choose…'}</button>` : ''}</div>`
      + hostLine(tw, host)
      + `<div class="tw-flist">${rows}</div>`
      + `${tw.error ? `<p class="tw-note">${esc(tw.error)}</p>` : ''}`
      + '<div class="tw-foot"><span class="tw-sp"></span><button type="button" class="btn tw-go" data-tw="done">Done</button></div>';
  }

  function nameHtml(tw) {
    const ok = !!String(tw.title ?? '').trim() && hasText(tw.title);
    return `${steps(2, ['Start', 'Name'])}<div class="dlg-head"><h3>Empty team</h3></div>`
      + `<label class="field"><span>Team name</span><input id="tw-title" class="input" type="text" maxlength="64" value="${esc(tw.title)}" placeholder="My team" autocomplete="off"></label>`
      + `<p class="tw-why-line" data-why="title">${esc(titleWhy(tw))}</p>`
      + '<p class="tw-namehint">Add agents whenever you like with Take a desk.</p>'
      + `${tw.error ? `<p class="tw-note">${esc(tw.error)}</p>` : ''}`
      + `<div class="tw-foot"><button type="button" class="btn" data-tw="back">Back</button><span class="tw-sp"></span><button type="button" class="btn tw-go" data-tw="create"${ok && !tw.busy ? '' : ' disabled'}>${tw.busy ? 'Creating…' : 'Create team'}</button></div>`;
  }

  function render({ opening = false } = {}) {
    const tw = ui.teamWiz;
    if (!tw || !drawsNow('team', opening)) return;
    el.dlg.classList.add('dlg-team');
    const html = tw.step === 'start' ? startHtml(tw) : tw.step === 'folders' ? foldersHtml(tw) : tw.step === 'name' ? nameHtml(tw) : teamHtml(tw);
    openDialog(html, { as: `${tw.id}:${tw.step}` });
  }

  /** Only the parts of Step 2 that follow typing, without a redraw: a redraw
   *  on every key would be patched (patchBody) but the AUTO role, the
   *  duplicate notes and Start are all this needs. */
  function refreshTeam() {
    const tw = ui.teamWiz;
    if (!tw || tw.step !== 'team') return;
    const fresh = document.createElement('div');
    fresh.innerHTML = teamHtml(tw);
    for (const sel of ['.tw-fp', '.tw-go', '.tw-note', '[data-why="title"]', '[data-why="rows"]']) {
      const to = el.dlgBody.querySelector(sel);
      const from = fresh.querySelector(sel);
      if (to && from) { to.outerHTML = from.outerHTML; } else if (from && !to && sel === '.tw-note') el.dlgBody.querySelector('.tw-foot')?.before(from); else if (to && !from) to.remove();
    }
    for (const r of tw.rows) {
      const cell = el.dlgBody.querySelector(`.tw-row[data-uid="${r.uid}"] .tw-rolecell`);
      const next = fresh.querySelector(`.tw-row[data-uid="${r.uid}"] .tw-rolecell`);
      if (!cell || !next) continue;
      const input = cell.querySelector('.tw-role');
      if (input && document.activeElement === input) {
        // Typing in the role: leave the box alone, redraw only its note.
        cell.querySelector('.tw-why')?.remove();
        const why = next.querySelector('.tw-why');
        if (why) cell.append(why);
      } else cell.innerHTML = next.innerHTML;
    }
  }

  function close() {
    ui.teamWiz = null;
    el.dlg.classList.remove('dlg-team');
    closeDialog();
    forgetDialog();
  }

  async function loadHosts(tw) {
    try {
      const res = await fetch('./api/floor/folders');
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
      if (ui.teamWiz !== tw) return;
      const hosts = (json.hosts ?? []).map((h) => (ui.state?.viewer?.remote ? { ...h, dialog: false } : h));
      // Read again every 2 s while none is here (watchHosts), so only a
      // change is drawn, and on the Team step only the parts it changes:
      // a person may be typing in a row.
      const same = tw.hosts !== null && JSON.stringify(hosts.map((h) => [h.host_id, h.live, h.teams, h.dialog, h.home])) === JSON.stringify((tw.hosts ?? []).map((h) => [h.host_id, h.live, h.teams, h.dialog, h.home]));
      tw.hosts = hosts;
      tw.hostId = teamHost(tw.hosts, tw.hostId)?.host_id ?? null;
      if (same) return;
      if (tw.step === 'team') refreshTeam();
      else if (tw.step !== 'start') render();
    } catch { /* the Folders line says ~/Documents/orchestratinator meanwhile, and Start says why */ }
  }

  async function loadTemplates(tw) {
    try {
      const res = await fetch('./api/floor/team/templates');
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
      if (ui.teamWiz !== tw) return;
      tw.templates = Array.isArray(json.templates) ? json.templates : [];
      tw.floors = Array.isArray(json.floors) ? json.floors.filter((f) => typeof f === 'string') : [];
    } catch {
      if (ui.teamWiz !== tw) return;
      // Read again, as the computers are: an empty first screen would show
      // Build your own and Empty team with no sign the templates are missing.
      // tw.templates stays as it was (null: the cards' loading state).
      if (el.dlg.open) setTimeout(() => { if (ui.teamWiz === tw && el.dlg.open) loadTemplates(tw); }, 2000);
    }
    if (tw.step === 'start') render();
  }

  /** The board's floor ids alone, for the Folders line; a failed read keeps
   *  what the wizard had. */
  async function loadFloors(tw) {
    try {
      const res = await fetch('./api/floor/team/templates');
      const json = await res.json().catch(() => ({}));
      if (res.ok && ui.teamWiz === tw && Array.isArray(json.floors)) tw.floors = json.floors.filter((f) => typeof f === 'string');
    } catch { /* the line stands as it was */ }
  }

  /**
   * Open the wizard. `first`: the first run's words ("Build your team",
   * costmo 2026-12-07; Skip for now), for a board with no floors.
   */
  function open({ first = false } = {}) {
    if (ui.state?.viewer?.role === 'guest') return;
    ui.dlgCtx = { kind: 'team' };
    const tw = {
      id: Date.now().toString(36), step: 'start', first, templates: null, template: null, kind: null,
      title: '', titleTyped: false, rows: [], suggested: [], faces: 0, hosts: null, hostId: null, base: null,
      busy: false, error: null, picking: false, floors: [],
    };
    ui.teamWiz = tw;
    render({ opening: true });
    loadTemplates(tw);
    loadHosts(tw);
    watchHosts(tw);
  }

  /**
   * The computers are read again every 2 s while none that can make a team
   * is here (hostWait has the rule and its reason), and the grace ending
   * redraws the Team step with nothing new from the board.
   */
  function watchHosts(tw) {
    const tick = async () => {
      if (ui.teamWiz !== tw || !el.dlg.open) return;
      // Read again for as long as the wizard is open, ready or not: a host
      // can go away after Step 2 had one (desktop-dev, 8996), and loadHosts
      // draws only what changed.
      await loadHosts(tw);
      if (ui.teamWiz !== tw) return;
      const ready = !!teamHost(tw.hosts, tw.hostId)?.teams;
      if (ready) tw.missingSince = null;
      else tw.missingSince ??= Date.now();
      const said = hostWait(teamHost(tw.hosts, tw.hostId), tw.missingSince, Date.now(), { inApp: IN_APP_TEAM, app: window.orchHost?.get?.() ?? null });
      if (said !== tw.waitSaid) { tw.waitSaid = said; if (tw.step === 'team') refreshTeam(); }
      setTimeout(tick, 2000);
    };
    tw.missingSince = Date.now();
    setTimeout(tick, 2000);
  }

  function choose(kind, id = null) {
    const tw = ui.teamWiz;
    if (!tw) return;
    tw.error = null;
    tw.made = null;
    tw.again = null;
    tw.kind = kind;
    tw.faces = 0;
    if (kind === 'empty') {
      tw.step = 'name';
      tw.template = null;
    } else if (kind === 'own') {
      tw.template = null;
      tw.rows = [teamRow(), teamRow()];
      tw.suggested = [];
      if (!tw.titleTyped) tw.title = '';
      tw.step = 'team';
    } else {
      const t = (tw.templates ?? []).find((x) => x.id === id);
      if (!t) return;
      tw.template = t;
      const { rows, suggested } = templateRows(t);
      tw.rows = rows;
      tw.suggested = suggested;
      if (!tw.titleTyped) tw.title = t.name;
      tw.step = 'team';
    }
    render();
    setTimeout(() => {
      const f = el.dlgBody.querySelector(kind === 'own' ? '.tw-name' : '#tw-title');
      f?.focus();
      if (f && kind !== 'own') f.select?.();
    }, 0);
  }

  async function start() {
    const tw = ui.teamWiz;
    if (!tw || tw.busy) return;
    const body = teamBody(tw, { building: typeof currentBuilding === 'function' ? currentBuilding() : null });
    tw.busy = true;
    tw.error = null;
    render();
    // The floor ids again, at the moment they matter (0.17.15, QA's #84 F6):
    // they were read once, as the wizard opened, so a floor made since (by
    // another window, a phone, Take a desk) left the Folders line naming
    // `…/garden/` for a team the host then made in `…/garden-2/`. Read
    // before the POST, so the line the wizard stands on after it (a refusal
    // keeps it open) names the folder this team was given.
    if (body.agents?.length) await loadFloors(tw);
    try {
      const got = await floorPost('team', body);
      if (got.agents?.length) {
        // Wait for each agent's take to be seated or refused (0.17.11 walk,
        // F4). Every agent refused, and the floor is taken back and the
        // wizard stays with the reason, so Start again makes the same team.
        // Some refused, and the reason stays with Go to <team>. A host that
        // has said nothing in TEAM_WAIT_MS is left to finish: the person
        // lands on the floor, where its desks fill in as they come up.
        // Waited for whether or not the wizard is still open: a team closed
        // mid-start whose every agent is then refused is taken back all the
        // same (0.17.13, QA's #82 Low: the closed path returned before the
        // unmake and left an empty floor under the typed name).
        const out = await waitForTeam(tw, got);
        if (out && out.refused.length && !out.seated.length) {
          await floorPost('team/unmake', { channel: got.channel }).catch(() => null);
          await window.floorPollNow?.();
        }
        if (ui.teamWiz !== tw) return;
        if (out && out.refused.length) {
          const mac = /^\/Users\//.test(teamHost(tw.hosts, tw.hostId)?.home ?? '');
          tw.error = teamFailWords(out, { mac });
          tw.busy = false;
          tw.progress = null;
          if (out.seated.length) {
            tw.made = { channel: got.channel, title: got.title, ids: got.agents.map((a) => a.agent) };
            tw.again = out;
          }
          render();
          return;
        }
      }
      close();
      await window.floorGoTo?.(got.channel);
    } catch (e) {
      if (ui.teamWiz !== tw) return;
      tw.busy = false;
      console.warn('[new team] start failed:', e);
      tw.error = startFailWords(e?.message ?? e);
      render();
    }
  }

  /**
   * Try again (0.19.9, P16): the agents that did not start, on the floor the
   * team was given, in its folder; the ones that started are left alone.
   * Each is sent under the id it was given the first time.
   */
  async function startAgain() {
    const tw = ui.teamWiz;
    if (!tw || tw.busy || !tw.again || !tw.made) return;
    const was = tw.again;
    const body = teamBody(tw);
    body.agents = (body.agents ?? []).map((a, i) => ({ ...a, agent: tw.made.ids?.[i] ?? a.agent }));
    body.again = { channel: tw.made.channel, agents: was.refused.map((r) => r.agent) };
    tw.busy = true;
    tw.error = null;
    render();
    try {
      const got = await floorPost('team', body);
      const out = got.agents?.length ? await waitForTeam(tw, got) : null;
      if (ui.teamWiz !== tw) return;
      tw.busy = false;
      tw.progress = null;
      if (out && out.refused.length) {
        tw.again = { seated: [...was.seated, ...out.seated], refused: out.refused };
        tw.error = teamFailWords(tw.again, { mac: /^\/Users\//.test(teamHost(tw.hosts, tw.hostId)?.home ?? '') });
        render();
        return;
      }
      close();
      await window.floorGoTo?.(tw.made.channel);
    } catch (e) {
      if (ui.teamWiz !== tw) return;
      tw.busy = false;
      tw.error = startFailWords(e?.message ?? e);
      render();
    }
  }

  /** Each agent's take, read off the board until every one is settled. */
  const TEAM_WAIT_MS = 90_000;
  async function waitForTeam(tw, got) {
    const until = Date.now() + TEAM_WAIT_MS;
    const take = (a) => fetch(`./api/floor/take?host_id=${encodeURIComponent(got.host_id)}&channel=${encodeURIComponent(got.channel)}&agent=${encodeURIComponent(a.agent)}`, { headers: { accept: 'application/json' } })
      .then((r) => r.json()).then((j) => j?.take ?? null).catch(() => null);
    for (;;) {
      const out = teamOutcome(got.agents, await Promise.all(got.agents.map(take)));
      if (out.done) return out;
      const p = { seated: out.seated.length, n: got.agents.length };
      if (ui.teamWiz === tw && p.seated !== tw.progress?.seated) { tw.progress = p; refreshTeam(); }
      if (Date.now() > until) return null;
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  /** Choose… on the team folder: the host's own folder dialog, as Take a desk opens it. */
  async function chooseBase() {
    const tw = ui.teamWiz;
    const host = teamHost(tw?.hosts, tw?.hostId);
    if (!tw || !host || tw.picking) return;
    tw.picking = true;
    render();
    const get = async () => (await fetch(`./api/floor/pick?host_id=${encodeURIComponent(host.host_id)}`)).json().catch(() => ({}));
    try {
      let last = (await get()).at ?? null;
      await floorPost('pick', { host_id: host.host_id });
      const asked = Date.now();
      for (;;) {
        await new Promise((r) => setTimeout(r, 500));
        if (ui.teamWiz !== tw) return;
        const got = await get();
        if (got?.at && got.at !== last) {
          last = got.at;
          if (got.state === 'chosen') { tw.base = got.path; break; }
          if (got.state === 'cancelled') break;
          if (got.state === 'failed') { tw.error = got.error ?? 'The folder dialog failed.'; break; }
        }
        if (Date.now() - asked > 10 * 60_000) break;
      }
    } catch (e) {
      tw.error = String(e.message ?? e);
    }
    if (ui.teamWiz !== tw) return;
    tw.picking = false;
    render();
  }

  el.dlgBody.addEventListener('click', (e) => {
    if (ui.dlgCtx?.kind !== 'team' || !ui.teamWiz) return;
    const b = e.target.closest?.('[data-tw]');
    if (!b || b.disabled) return;
    const tw = ui.teamWiz;
    const act = b.dataset.tw;
    if (act === 'cancel') return close();
    if (act === 'tpl') return choose('tpl', b.dataset.id);
    if (act === 'own' || act === 'empty') return choose(act);
    if (act === 'back') { tw.step = 'start'; tw.error = null; return render(); }
    if (act === 'hostact') {
      const go = APP_HOST_ACTS[b.dataset.act];
      if (!go) return undefined;
      // Try again reads "Trying…" until the app says the host's state again.
      if (b.dataset.act === 'retry') { tw.trying = window.orchHost?.get?.()?.kind ?? null; refreshTeam(); }
      window.open(go);
      return undefined;
    }
    if (act === 'goto' && tw.made) {
      const to = tw.made.channel;
      close();
      return window.floorGoTo?.(to);
    }
    if (act === 'add' && tw.rows.length < TEAM_MAX) {
      tw.rows.push(teamRow());
      render();
      el.dlgBody.querySelector(`#tw-name-${tw.rows[tw.rows.length - 1].uid}`)?.focus();
      return undefined;
    }
    if (act === 'suggest') {
      const s = tw.suggested[Number(b.dataset.i)];
      if (!s || tw.rows.length >= TEAM_MAX) return undefined;
      tw.rows.push(teamRow(s.name, { description: s.description }));
      tw.suggested = tw.suggested.filter((x) => x !== s);
      return render();
    }
    if (act === 'remove') {
      tw.rows = tw.rows.filter((r) => r.uid !== b.dataset.uid);
      return render();
    }
    if (act === 'folders') { tw.step = 'folders'; tw.error = null; return render(); }
    if (act === 'done') {
      const v = el.dlgBody.querySelector('#tw-base')?.value.trim() ?? '';
      const host = teamHost(tw.hosts, tw.hostId);
      const def = teamFolder(host, tw.title, null, tw.floors);
      tw.base = !v || v === def ? null : (v.startsWith('~') && host?.home ? host.home + v.slice(1) : v).replace(/[\\/]+$/, '');
      tw.step = 'team';
      return render();
    }
    if (act === 'choose') return chooseBase();
    if (act === 'start') return start();
    if (act === 'again') return startAgain();
    if (act === 'create') return start();
    return undefined;
  });

  el.dlgBody.addEventListener('input', (e) => {
    if (ui.dlgCtx?.kind !== 'team' || !ui.teamWiz) return;
    const tw = ui.teamWiz;
    const t = e.target;
    if (t.id === 'tw-title') {
      tw.title = t.value;
      tw.titleTyped = true;
      if (tw.step === 'name') {
        const go = el.dlgBody.querySelector('[data-tw="create"]');
        if (go) go.disabled = !(t.value.trim() && hasText(t.value)) || tw.busy;
        const why = el.dlgBody.querySelector('[data-why="title"]');
        if (why) why.textContent = titleWhy(tw);
      } else refreshTeam();
      return;
    }
    const r = tw.rows.find((x) => x.uid === t.dataset?.uid);
    if (!r) return;
    if (t.classList.contains('tw-name')) {
      r.name = t.value;
      refreshTeam();
    } else if (t.classList.contains('tw-role')) {
      // Typing in the role takes it off auto; clearing it puts it back.
      r.role = t.value;
      r.roleTyped = t.value.trim() !== '';
      t.classList.toggle('auto', !r.roleTyped);
      t.parentElement?.querySelector('.tw-autotag')?.remove();
      refreshTeam();
    } else if (t.id === 'tw-host') {
      tw.hostId = t.value;
    }
  });

  el.dlgBody.addEventListener('change', (e) => {
    if (ui.dlgCtx?.kind !== 'team' || !ui.teamWiz) return;
    if (e.target.id === 'tw-host') { ui.teamWiz.hostId = e.target.value; render(); }
  });

  // A role shows its converted id when it loses focus ("Ids are never refused").
  el.dlgBody.addEventListener('focusout', (e) => {
    if (ui.dlgCtx?.kind !== 'team' || !ui.teamWiz || ui.teamWiz.step !== 'team') return;
    if (!e.target.classList?.contains('tw-role')) return;
    const r = ui.teamWiz.rows.find((x) => x.uid === e.target.dataset.uid);
    if (!r) return;
    if (r.roleTyped) { r.role = twId(r.role); e.target.value = r.role; if (!r.role) r.roleTyped = false; }
    setTimeout(refreshTeam, 0);
  });

  // Return moves on or starts the team.
  el.dlgBody.addEventListener('keydown', (e) => {
    if (ui.dlgCtx?.kind !== 'team' || !ui.teamWiz || e.key !== 'Enter' || e.isComposing) return;
    const tw = ui.teamWiz;
    const go = el.dlgBody.querySelector(tw.step === 'folders' ? '[data-tw="done"]' : tw.step === 'name' ? '[data-tw="create"]' : '[data-tw="start"]');
    if (tw.step === 'start' || e.target.tagName === 'BUTTON' || e.target.tagName === 'SELECT') return;
    e.preventDefault();
    if (go && !go.disabled) go.click();
  });

  // Esc goes back one step, or closes the wizard from Start.
  el.dlg.addEventListener('cancel', (e) => {
    if (ui.dlgCtx?.kind !== 'team' || !ui.teamWiz) return;
    const tw = ui.teamWiz;
    if (tw.step === 'start') { close(); return; }
    e.preventDefault();
    tw.step = tw.step === 'folders' ? 'team' : 'start';
    tw.error = null;
    render();
  });
  el.dlg.addEventListener('close', () => {
    if (ui.teamWiz && !el.dlg.open) { ui.teamWiz = null; el.dlg.classList.remove('dlg-team'); }
  });

  window.teamWizard = open;
  // The desktop app's File ▸ New team… (desktop-dev's half).
  window.orchNewTeam = () => open();
})();
