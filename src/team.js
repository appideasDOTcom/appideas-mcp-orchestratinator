/**
 * New team (Team templates, 0.17.11; costmo 2026-12-07, site-designer's
 * PROPOSAL.md in appideas-designer/projects/orchestratinator-team-wizard).
 *
 * A new operator makes a team in one go: a floor with a title, and an agent
 * a row, each in a new folder the host makes under one team folder, each
 * folder carrying a CLAUDE.md that says who the agent is and who it works
 * with. What is pure lives here, so test:floor reads it without a server;
 * the routes are in src/floor.js, the host's half is `team()` in
 * host/index.js.
 *
 * **Templates are data, not code** (costmo: "We are likely to change the
 * default template definitions over time … likely to add a feature that
 * allows users to save their own templates + have a template library").
 * `team-templates.json` beside this file is the design owner's file as she
 * sent it (`format`, `revised`, `templates[]` of `{id, name, summary,
 * roles[{name, brief, start}]}`), and nothing in the board or the page
 * names a template, a role or a count. The board serves the list with a
 * `source` on each template: `builtin` for this file. A saved template will
 * be `saved` (a board table, the same shape) and a library one `library`,
 * each beside the built-in ones in the same list, so the page's Step 2
 * needs nothing new for them. A newer built-in set reaches an operator the
 * way any change to the board does: in the next release (the desktop app
 * carries the board; a Docker board's Update follows main). Fetching a set
 * from outside the release was not asked for and is not built.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HAIRS, SHIRTS, SKINS } from './palette.js';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * An id made from what a person typed: the one rule for a floor's id from a
 * team's name and an agent's id from its name or role (site-designer's
 * spec: "Ids are never refused for their characters"). Diacritics dropped,
 * "&" read as "and", lowercase, spaces and underscores to hyphens, any
 * other character dropped, hyphens collapsed and trimmed, at most 64.
 * "Human Resources" → human-resources, "Research & Decisions" →
 * research-and-decisions. The page has its own copy (idFrom in
 * src/ui/app.js), and test:floor holds the two to the same answers.
 */
export function idFrom(text) {
  return String(text ?? '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '');
}

/** `base`, or `base-2`, `base-3`… — the first one `taken` does not hold. */
export function uniqueId(base, taken) {
  const has = (x) => (typeof taken === 'function' ? taken(x) : taken.has(x));
  if (!has(base)) return base;
  for (let n = 2; n < 1000; n++) {
    const tail = `-${n}`;
    const id = `${base.slice(0, 64 - tail.length)}${tail}`;
    if (!has(id)) return id;
  }
  return null;
}

/** The built-in templates, as the design owner's file has them, each marked
 *  `source: 'builtin'`. Read once; a file that is not there or not JSON is
 *  no templates (the wizard then offers Build your own and Empty team). */
let builtin = null;
export function builtinTemplates() {
  if (builtin) return builtin;
  try {
    const f = JSON.parse(readFileSync(join(HERE, 'team-templates.json'), 'utf8'));
    builtin = {
      format: f.format ?? 1,
      revised: f.revised ?? null,
      templates: (Array.isArray(f.templates) ? f.templates : []).map((t) => ({ ...t, source: 'builtin' })),
    };
  } catch (err) {
    console.error(`[team] the built-in templates could not be read: ${err.message}`);
    builtin = { format: 1, revised: null, templates: [] };
  }
  return builtin;
}

let briefText = null;
const briefTemplate = () => {
  if (briefText == null) {
    try { briefText = readFileSync(join(HERE, 'team-brief.md'), 'utf8'); } catch { briefText = ''; }
  }
  return briefText;
};

/**
 * The CLAUDE.md a new team writes into each NEW folder (costmo, by dialog:
 * "CLAUDE.md only"; the words are site-designer's, `team-brief.md`). With
 * no description (Build your own) the "Your job" section goes, heading and
 * all; with no teammates (a team of one) "Your team" goes, the hand-off
 * sentence with it. Written once, when the folder is made, and never into a
 * folder that was already there.
 */
export function teamBrief({ name, role, team, description = null, teammates = [] }, template = briefTemplate()) {
  const line = (m) => `- **${m.name}** (\`${m.role}\`)${m.description ? `: ${m.description}` : ''}`;
  let text = template;
  const cut = (heading) => {
    // A section is its heading to the next "## " heading.
    const at = text.indexOf(`\n## ${heading}\n`);
    if (at < 0) return;
    const next = text.indexOf('\n## ', at + 1 + heading.length + 4);
    text = text.slice(0, at) + (next < 0 ? '\n' : text.slice(next));
  };
  if (!description) cut('Your job');
  if (!teammates.length) cut('Your team');
  const fill = { name, role, team, description: description ?? '', teammates: teammates.map(line).join('\n') };
  return text.replace(/\{(name|role|team|description|teammates)\}/g, (_, k) => fill[k]);
}

export const TEAM_MAX_AGENTS = 20;
/** A letter or a digit in any script. A name in Japanese, Greek or Russian
 *  has letters, and idFrom keeps none of them (QA's #82 review, 0.17.11): such
 *  a name gets a fallback id (`team`, `agent`, with -2) and is kept as typed
 *  for the title or the display name. Only a name with none at all ("!!!",
 *  "🚀🚀") is refused. The page has the same rule (hasText in src/ui/team.js). */
export const HAS_TEXT = /[\p{L}\p{N}]/u;
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/**
 * A new floor's id and title from the name a person typed: New team's rule,
 * and Take a desk's for a floor typed new. Null for a name with no letter or
 * digit at all; `{ channel: null }` when no id is free.
 *
 * A name that makes an id takes its id's -2 on a clash, and its title the
 * same " 2", as before. A name idFrom keeps nothing of ("Команда", "设计")
 * gets the fallback id `team`, `team-2`…, and its title is numbered only
 * against floors already titled the same (0.17.13, QA's #82 Low: the first
 * "Команда" read "Команда 3" because `team` and `team-2` were there, under
 * other names). `titles` is each floor's title by id.
 */
export function floorFor(title, { channels = [], titles = {} } = {}) {
  const typed = idFrom(title);
  const base = typed || (HAS_TEXT.test(title) ? 'team' : '');
  if (!base) return null;
  // Against the floors there are in any capitals (0.19.8, QA's #90 F6): a
  // team named "Lab" beside a floor `LAB` is `lab-2`, not a second `lab`
  // that reads as the same name. `base` is lower case already (idFrom).
  const channel = uniqueId(base, new Set(channels.map((c) => String(c).toLowerCase())));
  if (!channel) return { channel: null };
  if (typed) {
    const n = channel === base ? null : channel.slice(base.length + 1);
    return { channel, title: n ? `${title} ${n}` : title };
  }
  const same = new Set(Object.values(titles ?? {}).filter((t) => typeof t === 'string'));
  let shown = title;
  for (let n = 2; same.has(shown) && n < 1000; n++) shown = `${title} ${n}`;
  return { channel, title: shown };
}

/**
 * What POST /api/floor/team asks for, read and checked: the floor's id and
 * title, and each agent's id, name and description. Pure: `channels` is the
 * floors the board has (for -2 on a clash), `taken` the agent ids the board
 * keeps a name or a face for (a fallback id never takes one). Returns `{ error, code, … }` for anything a person could have
 * typed wrong, in words.
 *
 * A clash with a floor that is already here takes `-2` (the design owner's
 * default: never reuse), and its title takes " 2" with it, so the two
 * floors do not read alike. Two agents of one id on the team is the one
 * thing refused, naming the id, which is what the wizard's "Already on this
 * team" stops before it is sent.
 */
export function teamPlan(body, { channels = [], taken = [], titles = {} } = {}) {
  const title = typeof body?.title === 'string' ? body.title.trim().replace(/\s+/g, ' ') : '';
  if (!title) return { error: 'Give the team a name.', code: 'no_title' };
  if (title.length > 64) return { error: 'A team name is 64 characters or fewer.', code: 'bad_title' };
  const floor = floorFor(title, { channels, titles });
  if (!floor) return { error: 'A team name needs a letter or a digit in it.', code: 'bad_title' };
  if (!floor.channel) return { error: `No name is free on this board for another "${title}".`, code: 'no_name' };
  const { channel, title: shownTitle } = floor;
  const raw = Array.isArray(body?.agents) ? body.agents : [];
  if (raw.length > TEAM_MAX_AGENTS) return { error: `A team starts with at most ${TEAM_MAX_AGENTS} agents. Add more later with Take a desk.`, code: 'too_many' };
  const agents = [];
  const seen = new Set();
  const fallback = [];
  for (const a of raw) {
    const name = typeof a?.name === 'string' ? a.name.trim().replace(/\s+/g, ' ') : '';
    const typed = typeof a?.agent === 'string' && a.agent.trim() ? a.agent : name;
    let agent = idFrom(typed);
    if (!name && !agent) continue; // a blank row is not counted
    // Letters that make no id ("设计师", "Δέλτα"): an id is given below, once
    // every typed id is known, so the fallback never takes one of them.
    if (!agent && HAS_TEXT.test(name || typed)) { agent = null; }
    else if (!agent || !NAME_RE.test(agent)) return { error: `"${name || typed}" needs a letter or a digit in it.`, code: 'bad_name', agent: name || typed };
    if (name.length > 40) return { error: `"${name.slice(0, 40)}…" is longer than 40 characters.`, code: 'bad_name', agent };
    if (agent !== null && seen.has(agent)) return { error: `${agent} is on this team twice. Give one of them another role.`, code: 'duplicate_role', agent };
    if (agent !== null) seen.add(agent);
    const description = typeof a?.description === 'string' && a.description.trim() ? a.description.trim().slice(0, 500) : null;
    // The face the wizard drew for the row, so the desk that comes up is the
    // one the person saw. Only colours from the board's own lists; anything
    // else is no look, and the desk takes the board's default.
    const l = a?.look && typeof a.look === 'object' ? a.look : null;
    // The wizard says m or f; a profile keeps male or female (GENDERS in
    // src/floor.js), and any other value draws with no hair.
    const gender = { m: 'male', f: 'female' }[l?.gender] ?? null;
    const look = l && SHIRTS.includes(l.shirt) && HAIRS.includes(l.hair) && SKINS.includes(l.skin) && gender
      ? { gender, shirt: l.shirt, hair: l.hair, skin: l.skin } : null;
    const row = { agent, name: name || agent || typed.trim(), description, look };
    if (agent === null) fallback.push(row);
    agents.push(row);
  }
  // A fallback id is also kept clear of every id the board already keeps a
  // name or a face for (`taken`): a name and a look are kept by agent id for
  // the whole board, so a second team's "agent" would wear the first team's
  // (QA's #82 re-measure). A typed id is the person's choice and is not moved.
  const clear = new Set([...seen, ...taken]);
  for (const row of fallback) { row.agent = uniqueId('agent', clear); clear.add(row.agent); seen.add(row.agent); }
  const template = typeof body?.template === 'string' && body.template.trim() ? body.template.trim().slice(0, 64) : null;
  return { channel, title: shownTitle, agents, template };
}

/** Each agent's CLAUDE.md, with every other agent of the team as a teammate. */
export function teamBriefs(plan) {
  return plan.agents.map((a) => ({
    agent: a.agent,
    brief: teamBrief({
      name: a.name, role: a.agent, team: plan.title, description: a.description,
      teammates: plan.agents.filter((m) => m !== a).map((m) => ({ name: m.name, role: m.agent, description: m.description })),
    }),
  }));
}
