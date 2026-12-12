#!/usr/bin/env node
/**
 * host/claude.js: what the host reads of Claude Code on this machine (the
 * roster, the transcripts, the picker's list, a resume's fallback) and the
 * environment a desk's Claude Code is started in. These rows are the ones of
 * the old window suite (test/window.mjs) whose code survived the window
 * layer's replacement (costmo, 2026-11-22); the rest went with the code.
 */
import { mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, appendFileSync, utimesSync } from 'node:fs';
import { resolve, dirname } from 'node:path';

const FIX = resolve(`./data/claude-fixture-${process.pid}`);
const CLAUDE_HOME = `${FIX}/claude`;
process.env.ORCH_CLAUDE_HOME = CLAUDE_HOME;
let failures = 0;
const assert = (cond, msg) => { console.log(`  ${cond ? '✓' : '✗'} ${msg}`); if (!cond) failures++; };
const eq = (actual, expected, msg) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`  ${ok ? '✓' : '✗'} ${msg}${ok ? '' : `  (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`}`);
  if (!ok) failures++;
};
const until = async (fn, ms = 5000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await fn()) return true; return false; };
mkdirSync(CLAUDE_HOME, { recursive: true });
const W = await import('../host/claude.js');
console.log('claude');
try {
    console.log('\n  what a window inherits from the host');
    {
      const host = { HOME: '/h', PATH: '/p', ORCH_URL: 'http://b', ORCH_AUTH_TOKEN: 'k', ORCH_HOST_SUPERVISOR: 'app', LANG: 'en_GB.UTF-8' };
      const e = W.windowEnv(host, { platform: 'darwin', tempDir: () => '/var/folders/x/T/', user: () => 'pat' });
      eq(Object.keys(e).filter((k) => k.startsWith('ORCH_')), [], 'windowEnv: none of the host\'s ORCH_ variables');
      eq([e.HOME, e.PATH, e.LC_ALL], ['/h', '/p', 'en_GB.UTF-8'], 'and everything else, with the locale');
      eq([e.TMPDIR, e.USER, e.LOGNAME], ['/var/folders/x/T/', 'pat', 'pat'], 'TMPDIR, USER and LOGNAME filled where the host has none (macOS)');
      const own = W.windowEnv({ ...host, TMPDIR: '/mine/', USER: 'me', LOGNAME: 'me' }, { platform: 'darwin', tempDir: () => '/var/folders/x/T/', user: () => 'pat' });
      eq([own.TMPDIR, own.USER, own.LOGNAME], ['/mine/', 'me', 'me'], 'and left as they are where it has them');
      eq(W.windowEnv(host, { platform: 'linux', tempDir: () => '/var/folders/x/T/', user: () => 'pat' }).TMPDIR, undefined, 'TMPDIR is filled on macOS only');
      // A host started from inside a Claude Code window carries that
      // session's markers, and a window that inherits them writes no
      // transcript (pc-developer, Windows, 2026-11-20). Only the markers go.
      const parent = { ...host, CLAUDECODE: '1', CLAUDE_CODE_CHILD_SESSION: '1', CLAUDE_CODE_SESSION_ID: 's', CLAUDE_EFFORT: 'max',
        CLAUDE_CONFIG_DIR: '/cfg', CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_API_KEY: 'sk' };
      const pe = W.windowEnv(parent, { platform: 'darwin', tempDir: () => '/t/', user: () => 'pat' });
      eq(Object.keys(pe).filter((k) => /^(CLAUDE|ANTHROPIC)/.test(k)).sort(), ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CONFIG_DIR'],
        'windowEnv: none of a parent Claude Code session\'s markers, and every setting a person gives Claude Code');
    }

    // What a window runs. On Windows there is no exec, so a shell line leaves
    // the shell as the pane's process and the pane's pid never meets the
    // roster's (pc-developer, psmux 3.4.0, 2026-11-20): an argument list.
    console.log('\n  a desk pinned to a session that never wrote a transcript');
    const stale = `${FIX}/stale-pin`;
    mkdirSync(stale, { recursive: true });
    const pdir = W.projectDir(W.canonical(stale));
    mkdirSync(pdir, { recursive: true });
    const rec = (type, ts) => JSON.stringify({ type, uuid: `${type}-${ts}`, timestamp: ts, message: { content: 'hi' } });
    writeFileSync(`${pdir}/older.jsonl`, [rec('user', '2026-09-08T10:00:00Z'), rec('assistant', '2026-09-08T10:00:05Z'), ''].join('\n'));
    writeFileSync(`${pdir}/newest.jsonl`, [rec('user', '2026-09-09T15:30:00Z'), rec('assistant', '2026-09-09T15:40:29Z'), ''].join('\n'));
    // Opened, /resume typed, closed: a command and its output, which the
    // transcript reader files as context and nobody's words — and the latest
    // timestamps in the folder, so anything counting records picks it.
    const cmd = (content, ts) => JSON.stringify({ type: 'user', uuid: `c-${ts}`, timestamp: ts, message: { role: 'user', content } });
    writeFileSync(`${pdir}/empty.jsonl`, [
      cmd('<command-name>/resume</command-name>\n<command-message>resume</command-message>\n<command-args></command-args>', '2026-09-09T16:41:03Z'),
      cmd('<local-command-stdout>Session newest is running as a background session (bg-1234).</local-command-stdout>', '2026-09-09T16:41:03Z'),
      JSON.stringify({ type: 'bridge-session', sessionId: 'empty' }), '',
    ].join('\n'));
    // mtime disagrees with the turns on purpose: a resume appends metadata
    // without a turn, so the older conversation is the one touched last.
    const now = Date.now() / 1000;
    utimesSync(`${pdir}/newest.jsonl`, now - 600, now - 600);
    utimesSync(`${pdir}/older.jsonl`, now - 1, now - 1);
    eq(await W.resumable(stale, 'newest'), { id: 'newest', note: null }, 'a pin whose transcript exists is resumed as it is');
    const pick = await W.resumable(stale, 'never-written');
    eq(pick.id, 'newest', 'a pin with no transcript falls back to the conversation with the latest turn, not the youngest file');
    eq((await W.resumable(stale, 'empty')).id, 'newest', 'a pin whose transcript holds only a slash command and its output is not a conversation either');
    assert(/never-written/.test(pick.note ?? '') && /newest/.test(pick.note ?? ''), `and the note says what was asked for and what was opened — ${pick.note}`);
    const bare = `${FIX}/bare-pin`;
    mkdirSync(bare, { recursive: true });
    const none = await W.resumable(bare, 'ghost');
    eq(none.id, null, 'with nothing on disk there is nothing to resume');
    assert(/ghost/.test(none.note ?? '') && /new conversation/.test(none.note ?? ''), `and the note says a new one starts — ${none.note}`);
    eq(await W.resumable(bare, null), { id: null, note: null }, 'no pin at all is no fallback: a fresh desk starts fresh, and silently');

    // Which model the window comes up on. A plain `--resume` restores the
    // conversation's last model over the operator's settings (2.1.258's
    // restoreModelFromSession — measured 2026-09-14, see defaultModel()), so
    // open() passes the default as `--model` when the operator has one, and
    // nothing when they have not.
    console.log('\n  the conversations in a folder, for the picker');
    const picker = `${FIX}/picker`;
    mkdirSync(picker, { recursive: true });
    const pkdir = W.projectDir(W.canonical(picker));
    mkdirSync(`${pkdir}/plain/subagents`, { recursive: true });
    const line = (o) => JSON.stringify(o);
    writeFileSync(`${pkdir}/named.jsonl`, [
      line({ type: 'user', uuid: 'n1', timestamp: '2026-09-09T10:00:00Z', gitBranch: 'main', message: { content: [{ type: 'text', text: '<ide_opened_file>x.js</ide_opened_file>' }, { type: 'text', text: 'Rename the widget, please' }] } }),
      line({ type: 'ai-title', aiTitle: 'Widget rename', sessionId: 'named' }),
      line({ type: 'assistant', uuid: 'n1b', timestamp: '2026-09-09T10:00:03Z', gitBranch: 'main', message: { model: 'claude-early-1', content: [{ type: 'text', text: 'looking' }] } }),
      line({ type: 'assistant', uuid: 'n2', timestamp: '2026-09-09T10:00:05Z', gitBranch: 'feature/widgets', message: { model: 'claude-later-2', content: [{ type: 'text', text: 'done' }] } }),
      line({ type: 'assistant', uuid: 'n3', timestamp: '2026-09-09T10:00:06Z', isSidechain: true, gitBranch: 'sidechain-branch', message: { model: 'claude-sidechain-9', content: [{ type: 'text', text: 'a subagent, not this conversation' }] } }),
      line({ type: 'assistant', uuid: 'n4', gitBranch: 'feature/widgets', message: { model: '<synthetic>', content: [{ type: 'text', text: 'API Error' }] } }),
      line({ type: 'custom-title', customTitle: 'Widgets', sessionId: 'named' }),
      '',
    ].join('\n'));
    writeFileSync(`${pkdir}/ai.jsonl`, [
      line({ type: 'user', uuid: 'a1', timestamp: '2026-09-08T10:00:00Z', message: { content: 'first words here' } }),
      line({ type: 'ai-title', aiTitle: 'Machine-named', sessionId: 'ai' }),
      line({ type: 'assistant', uuid: 'a2', timestamp: '2026-09-08T10:00:09Z', message: { content: [{ type: 'text', text: 'ok' }] } }),
      '',
    ].join('\n'));
    writeFileSync(`${pkdir}/plain.jsonl`, [
      line({ type: 'user', uuid: 'p0', isMeta: true, timestamp: '2026-09-07T09:59:00Z', message: { content: 'meta noise' } }),
      line({ type: 'user', uuid: 'p1', timestamp: '2026-09-07T10:00:00Z', message: { content: [{ type: 'text', text: '<ide_opened_file>y.js</ide_opened_file>' }, { type: 'text', text: `A very long first prompt ${'x'.repeat(120)}` }] } }),
      line({ type: 'assistant', uuid: 'p2', timestamp: '2026-09-07T10:00:07Z', message: { content: [{ type: 'text', text: 'ok' }] } }),
      '',
    ].join('\n'));
    writeFileSync(`${pkdir}/plain/subagents/agent-z.jsonl`, `${line({ type: 'user', uuid: 'z', isSidechain: true, timestamp: '2026-09-09T12:00:00Z', message: { content: 'not top level' } })}\n`);
    writeFileSync(`${pkdir}/empty.jsonl`, `${line({ type: 'bridge-session', sessionId: 'empty' })}\n`);
    const t0 = Date.now() / 1000;
    utimesSync(`${pkdir}/plain.jsonl`, t0 - 400, t0 - 400);
    utimesSync(`${pkdir}/ai.jsonl`, t0 - 300, t0 - 300);
    utimesSync(`${pkdir}/named.jsonl`, t0 - 200, t0 - 200);
    utimesSync(`${pkdir}/empty.jsonl`, t0 - 100, t0 - 100);
    mkdirSync(`${CLAUDE_HOME}/sessions`, { recursive: true });
    const liveFile = `${CLAUDE_HOME}/sessions/${process.pid}.json`;
    writeFileSync(liveFile, JSON.stringify({ pid: process.pid, sessionId: 'named', cwd: picker, kind: 'interactive', startedAt: Date.now() }));
    const listed = await W.sessionsIn(picker);
    eq(listed.map((r) => r.id), ['empty', 'named', 'ai', 'plain'], 'newest file first, and a subagent transcript is not a conversation');
    const byId = Object.fromEntries(listed.map((r) => [r.id, r]));
    eq([byId.named.title, byId.named.title_source], ['Widgets', 'custom'], 'a name the person gave wins, from the tail');
    eq([byId.ai.title, byId.ai.title_source], ['Machine-named', 'ai'], 'else the name Claude Code gave');
    eq(byId.plain.title_source, 'prompt', 'else the first prompt');
    assert(byId.plain.title.startsWith('A very long first prompt') && byId.plain.title.length <= 80 && byId.plain.title.endsWith('…'), `clipped — ${byId.plain.title}`);
    eq(byId.named.first_prompt, 'Rename the widget, please', 'and the first prompt is the person\'s words, not the IDE block glued in front of them');
    eq(byId.plain.started_at, '2026-09-07T10:00:00Z', 'a conversation began when the person first spoke, meta records aside');
    eq(byId.named.last_at, '2026-09-09T10:00:05Z', 'and was last spoken in at its last user or assistant turn');
    eq([byId.empty.title, byId.empty.spoken], [null, false], 'a file with no words is listed with no title and says nothing was said');
    // Row detail (issue #8): the branch and the model are the transcript's
    // own, the newest record that says — not the board's agent_sessions,
    // which has no model for three sessions in four.
    eq([byId.named.branch, byId.named.model], ['feature/widgets', 'claude-later-2'],
      'a row carries the branch and the model the conversation last had — the newest record wins, a subagent\'s record and Claude Code\'s own "<synthetic>" message aside');
    eq([byId.ai.branch, byId.ai.model, byId.empty.branch, byId.empty.model], [null, null, null, null], 'and neither, rather than a guess, for a transcript that never says');
    eq([byId.named.live, byId.named.held, byId.ai.live], [true, 'editor', false], 'the roster marks the live one, and one the host does not run is another app\'s (an editor, a terminal)');
    const ours = Object.fromEntries((await W.sessionsIn(picker, { ours: new Set([process.pid]) })).map((r) => [r.id, r]));
    eq(ours.named.held, 'floor', 'and one the host runs for a desk is the floor\'s');
    eq((await W.sessionsIn(picker, { limit: 2 })).map((r) => r.id), ['empty', 'named'], 'the limit takes the newest');
    eq(await W.sessionsIn(`${FIX}/never-opened`), [], 'a folder Claude Code never opened has none');
    rmSync(liveFile);

    // A conversation held by a background session. Claude Code's daemon keeps
    // one running after its tab closes; the roster lists it as kind `bg` with
    // a job id, and a `--resume` of it exits on its first line. Opening the
    // desk is the handoff, so the host stops it and resumes it here — and a
    // desk that said "run `claude stop`" instead stranded a channel (2026-09-09).
    console.log('\n  what a message is: a command, or a paste the window would wrap');
    eq(W.commandOf('/clear'), { name: 'clear', args: '' }, 'a bare slash word is a command');
    eq(W.commandOf('/model sonnet'), { name: 'model', args: 'sonnet' }, 'with its argument');
    eq(W.commandOf('  /btw what is 2+2? '), { name: 'btw', args: 'what is 2+2?' }, 'whitespace around it is not part of it');
    eq(W.commandOf('/btw first\nsecond'), null, 'a message with a newline in it is a message, whatever its first character');
    eq(W.commandOf('look at /tmp/x'), null, 'and so is a slash anywhere but first');
    eq(W.commandOf(''), null, 'nothing is not a command');
    eq(W.unwrapPaste('<pasted_content id="4a60">\nhello there\n</pasted_content id="4a60">'), 'hello there',
      'the wrapper the window puts round a long paste comes off, by its id');
    eq(W.unwrapPaste('look:\n<pasted_content id="1">\nA\n</pasted_content id="1">\nand <pasted_content id="2">B</pasted_content id="2">'), 'look:\nA\nand B',
      'every pair in a block, wherever it stands');
    eq(W.unwrapPaste('<pasted_content id="1">\nA\n</pasted_content id="2">'), '<pasted_content id="1">\nA\n</pasted_content id="2">',
      'and a pair whose ids differ is not a pair');


    // Transcript parsing, on a synthetic file — the shape Claude Code writes.
    const t = `${FIX}/t.jsonl`;
    writeFileSync(t, [
      JSON.stringify({ type: 'user', uuid: 'u1', timestamp: '2026-08-27T00:00:00Z', message: { content: 'first' } }),
      // A thinking block ahead of the words, as Claude Code writes them — and
      // an empty one, which it also writes, often.
      JSON.stringify({ type: 'assistant', uuid: 'a1', message: { content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'thinking', thinking: 'weigh it up first', signature: 'x' }, { type: 'text', text: 'reply' }] } }),
      JSON.stringify({ type: 'assistant', uuid: 'a2', isSidechain: true, message: { content: [{ type: 'text', text: 'subagent noise' }] } }),
      JSON.stringify({ type: 'system', uuid: 's1', message: { content: 'ignored' } }),
      '',
    ].join('\n'));
    const first = await W.readTranscript(t);
    eq(first.turns.map((x) => `${x.role}:${x.text}`), ['user:first', 'thinking:weigh it up first', 'assistant:reply'],
      'transcript yields both sides, the thinking ahead of the reply as its own role, and skips empty thinking and subagent/system noise');

    /* A subagent writes a transcript of its own beside the session's, and its
     * words are read from there — labeled, so they are never mistaken for the
     * desk's own thread. Shape read on a live session, 2.1.258, 2026-09-03. */
    mkdirSync(`${FIX}/t/subagents`, { recursive: true });
    writeFileSync(`${FIX}/t/subagents/agent-abc123.meta.json`, JSON.stringify({ agentType: 'claude-code-guide', description: 'Docs lookup', toolUseId: 'toolu_1', spawnDepth: 1 }));
    writeFileSync(`${FIX}/t/subagents/agent-abc123.jsonl`, [
      JSON.stringify({ type: 'user', uuid: 'su1', isSidechain: true, agentId: 'abc123', timestamp: '2026-09-03T18:38:22Z', message: { content: 'the brief' } }),
      JSON.stringify({ type: 'assistant', uuid: 'sa1', isSidechain: true, agentId: 'abc123', timestamp: '2026-09-03T18:38:26Z', message: { content: [{ type: 'text', text: "I'll search the docs" }] } }),
      JSON.stringify({ type: 'assistant', uuid: 'sa2', isSidechain: true, agentId: 'abc123', timestamp: '2026-09-03T18:38:27Z', message: { content: [{ type: 'tool_use', name: 'WebFetch', input: { url: 'https://example.test/docs' } }] } }),
      JSON.stringify({ type: 'user', uuid: 'su2', isSidechain: true, agentId: 'abc123', timestamp: '2026-09-03T18:38:36Z', message: { content: [{ type: 'tool_result', content: 'fetched' }] } }),
      '',
    ].join('\n'));
    const subs = await W.subagentTranscripts(t);
    eq(subs.map((x) => `${x.id}:${x.label}`), ['abc123:Docs lookup'], "a session's subagent files are found beside it, labeled by the description the caller gave");
    const subRead = await W.readTranscript(subs[0].path, { via: subs[0].label });
    eq(subRead.turns.map((x) => `${x.role}:${x.via}:${x.text || x.tool_name}`),
      ["assistant:Docs lookup:I'll search the docs", 'tool:Docs lookup:WebFetch'],
      "a subagent's words and tool calls are read with its label, and its brief and tool results are not turns");
    eq((await W.readTranscript(subs[0].path)).turns.length, 0, 'and without a label the same file reads as sidechain noise, as before');
    eq(await W.subagentTranscripts(`${FIX}/nothing.jsonl`), [], 'a session with no subagents has none');
    /* A transcript whose meta has not landed yet is left alone, so its turns are
     * never filed under the id and then the description. Measured by QA over 50
     * real pairs: one transcript came 52 s before its meta (PR #3, 2026-09-03).
     * Only past a long grace is it read under its id, in case the meta never
     * comes. */
    writeFileSync(`${FIX}/t/subagents/agent-late.jsonl`, `${JSON.stringify({ type: 'assistant', uuid: 'sl1', isSidechain: true, agentId: 'late', timestamp: '2026-09-03T18:40:00Z', message: { content: [{ type: 'text', text: 'first words' }] } })}\n`);
    eq((await W.subagentTranscripts(t)).map((s) => s.id), ['abc123'], 'a subagent transcript with no meta beside it is not read yet');
    eq((await W.subagentTranscripts(t, { metaGraceMs: 0 })).map((s) => `${s.id}:${s.label}`), ['abc123:Docs lookup', 'late:late'],
      'past the grace it is read under its id, in case the meta never comes');
    writeFileSync(`${FIX}/t/subagents/agent-late.meta.json`, JSON.stringify({ agentType: 'Explore', description: 'Late arrival' }));
    eq((await W.subagentTranscripts(t)).map((s) => `${s.id}:${s.label}`), ['abc123:Docs lookup', 'late:Late arrival'],
      'and once the meta lands it is read from the first word under the description');

    /* A message the agent read mid-turn is a turn, and it has only one record.
     *
     * Claude Code writes a queued message as a `user` record when it drains at
     * the end of a turn, and as this attachment when it is injected mid-turn —
     * one or the other, never both. Skipping the attachment is how the floor
     * came to show an answer to a question nobody could see being asked.
     */
    const queuedT = `${CLAUDE_HOME}/projects/queued-shape/q.jsonl`;
    mkdirSync(dirname(queuedT), { recursive: true });
    writeFileSync(queuedT, [
      JSON.stringify({ type: 'queue-operation', operation: 'enqueue', content: 'steer me' }),
      JSON.stringify({ type: 'attachment', uuid: 'qa1', isSidechain: false, attachment: { type: 'queued_command', prompt: 'steer me', origin: { kind: 'human' } } }),
      JSON.stringify({ type: 'queue-operation', operation: 'remove', content: 'steer me' }),
      // By 2.1.251 the prompt is a content-block list and the enqueue carries
      // no content. Read off a live transcript 2026-09-01, when String() was
      // putting "[object Object]" on the floor as the operator's own words.
      JSON.stringify({ type: 'queue-operation', operation: 'enqueue' }),
      JSON.stringify({ type: 'attachment', uuid: 'qa1b', isSidechain: false, attachment: { type: 'queued_command', prompt: [{ type: 'text', text: 'steer me again' }], origin: { kind: 'human' } } }),
      JSON.stringify({ type: 'queue-operation', operation: 'remove' }),
      JSON.stringify({ type: 'assistant', uuid: 'qa2', message: { content: [{ type: 'text', text: 'steering' }] } }),
      // Any other attachment is not a turn — an image or a file is part of the
      // message it hangs off, not a thing somebody said.
      JSON.stringify({ type: 'attachment', uuid: 'qa3', attachment: { type: 'image', path: '/tmp/shot.png' } }),
    ].join('\n') + '\n');
    const queuedRead = await W.readTranscript(queuedT);
    eq(queuedRead.turns.map((x) => `${x.role}:${x.text}`), ['user:steer me', 'user:steer me again', 'assistant:steering'],
       'a mid-turn message is a user turn in both prompt shapes, and other attachments are not turns at all');

    /* Injected context is the system's words, not the person's. Claude Code
     * glues IDE state and slash-command records onto user records — a separate
     * text block beside the message, or a whole record of wrappers. Read from
     * a live transcript 2026-09-01, when the floor showed "<ide_opened_file>…"
     * glued to the front of what the operator actually typed, as theirs. */
    const ctxT = `${CLAUDE_HOME}/projects/context-shape/c.jsonl`;
    mkdirSync(dirname(ctxT), { recursive: true });
    writeFileSync(ctxT, [
      JSON.stringify({ type: 'user', uuid: 'c1', message: { content: [
        { type: 'text', text: '<ide_opened_file>The user opened the file src/db.js in the IDE.</ide_opened_file>' },
        { type: 'text', text: 'check our service?' },
      ] } }),
      JSON.stringify({ type: 'user', uuid: 'c2', message: { content: '<command-name>/model</command-name>\n<command-message>model</command-message>' } }),
      JSON.stringify({ type: 'assistant', uuid: 'c3', message: { content: [{ type: 'text', text: 'on it' }] } }),
    ].join('\n') + '\n');
    const ctxRead = await W.readTranscript(ctxT);
    eq(ctxRead.turns.map((x) => `${x.role}:${x.text}`), [
      'context:<ide_opened_file>The user opened the file src/db.js in the IDE.</ide_opened_file>',
      'user:check our service?',
      'context:<command-name>/model</command-name>\n<command-message>model</command-message>',
      'assistant:on it',
    ], 'injected context splits into its own turns and the person keeps only their words');
    eq(ctxRead.turns[0].tool_name, 'ide_opened_file', 'a context turn is labeled by its tag');
    eq(ctxRead.turns[2].tool_name, 'command-name', 'and by the first tag when a record is several wrappers');

    // A record Claude Code writes itself (model "<synthetic>"), such as the
    // "No response requested." a resumed, cut-off turn leaves (task 348 F4):
    // never the agent's words. An API error is still an error turn.
    const synT = ctxT.replace(/\.jsonl$/, '-syn.jsonl');
    writeFileSync(synT, [
      JSON.stringify({ type: 'assistant', uuid: 's1', message: { model: '<synthetic>', content: [{ type: 'text', text: 'No response requested.' }] } }),
      JSON.stringify({ type: 'assistant', uuid: 's2', isApiErrorMessage: true, message: { model: '<synthetic>', content: [{ type: 'text', text: 'Not logged in · Please run /login' }] } }),
      JSON.stringify({ type: 'assistant', uuid: 's3', message: { model: 'claude-haiku-5-5', content: [{ type: 'text', text: 'real words' }] } }),
    ].join('\n') + '\n');
    eq((await W.readTranscript(synT)).turns.map((x) => `${x.role}${x.tool_name ? `/${x.tool_name}` : ''}:${x.text}`),
      ['context/synthetic:No response requested.', 'error:Not logged in: Claude Code is signed out on this machine. Press Sign in on this desk to sign in again.', 'assistant:real words'],
      'a record Claude Code wrote itself is a quiet line, not the agent\'s words; an API error is still an error');
    // A Claude Code resuming a conversation, read off a process's command
    // line (task 348 F6): a terminal's, an npm install's, VS Code's; never a
    // desk's own (-p).
    eq([
      W.resumingIdOf('claude --resume 4cbfb241-1111-2222-3333-444444444444'),
      W.resumingIdOf('/Users/a/.local/bin/claude --resume=98a15be9-970b-4f74-ae2c-a6302c36d919 --setting-sources=user'),
      W.resumingIdOf('"C:\\Program Files\\nodejs\\node.exe" C:\\Users\\a\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js --resume 7f75d964-aaaa-bbbb-cccc-dddddddddddd'),
      W.resumingIdOf('claude -p --input-format stream-json --resume 4cbfb241-1111-2222-3333-444444444444'),
      W.resumingIdOf('node /some/other/tool.js --resume 4cbfb241-1111-2222-3333-444444444444'),
    ], ['4cbfb241-1111-2222-3333-444444444444', '98a15be9-970b-4f74-ae2c-a6302c36d919', '7f75d964-aaaa-bbbb-cccc-dddddddddddd', null, null],
    'a Claude Code resuming a conversation is read off its command line, an npm install\'s node cli.js included, and a desk\'s own (-p) and anything else are not');

    // Claude Code's own marks in a user record (QA L2, pc-developer I1): its
    // record of a stop, and a command's output that is only the plugin's hook
    // command echoed back. Neither is the operator speaking.
    const markT = ctxT.replace(/\.jsonl$/, '-mark.jsonl');
    writeFileSync(markT, [
      JSON.stringify({ type: 'user', uuid: 'm1', message: { content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } }),
      JSON.stringify({ type: 'user', uuid: 'm2', message: { content: '<local-command-stdout>Compacted PreCompact [p=$(cat); [ -n "$p" ] && (printf \'%s\' "$p" | node /x/plugin/hooks/report.mjs) ] completed successfully</local-command-stdout>' } }),
      JSON.stringify({ type: 'user', uuid: 'm3', message: { content: 'carry on' } }),
    ].join('\n') + '\n');
    eq((await W.readTranscript(markT)).turns.map((x) => `${x.role}${x.tool_name ? `/${x.tool_name}` : ''}:${x.text}`),
      ['context/interrupted:[Request interrupted by user for tool use]', 'user:carry on'],
      'Claude Code\'s record of a stop is a quiet line, and the hook command echoed after /compact is not shown');

    /* Claude Code's own notices come in by the message queue too — a
     * background command finishing, a subagent's result — as one
     * <task-notification> block in a queued_command. Read from the qa desk's
     * live transcript 2026-09-02, when the floor showed "YOU" over fourteen
     * kilobytes of another agent's report, as plain text. */
    const noteT = `${CLAUDE_HOME}/projects/note-shape/n.jsonl`;
    mkdirSync(dirname(noteT), { recursive: true });
    const notice = '<task-notification>\n<task-id>t1</task-id>\n<status>completed</status>\n<summary>Agent "review" finished</summary>\n<result>## Findings\n\n**1.** none</result>\n</task-notification>';
    writeFileSync(noteT, [
      JSON.stringify({ type: 'attachment', uuid: 'n1', isSidechain: false, attachment: { type: 'queued_command', prompt: [{ type: 'text', text: notice }], origin: { kind: 'system' } } }),
      JSON.stringify({ type: 'attachment', uuid: 'n2', isSidechain: false, attachment: { type: 'queued_command', prompt: 'and a person is still a person', origin: { kind: 'human' } } }),
    ].join('\n') + '\n');
    const noteRead = await W.readTranscript(noteT);
    eq(noteRead.turns.map((x) => `${x.role}:${x.tool_name ?? ''}`), ['context:task-notification', 'user:'],
       'a queued notice from Claude Code itself is context labeled by its tag; a queued message from a person is still the person');
    eq(noteRead.turns[0].text, notice, 'with the whole block kept, result and all, for the panel to draw');

    // Tailing: read from the offset, get only what is new.
    const empty = await W.readTranscript(t, { after: first.offset });
    eq(empty.turns.length, 0, 'nothing new is nothing new');
    writeFileSync(t, `${readFileSync(t, 'utf8')}${JSON.stringify({ type: 'user', uuid: 'u2', message: { content: 'second' } })}\n`);
    const next = await W.readTranscript(t, { after: first.offset });
    eq(next.turns.map((x) => x.text), ['second'], 'a tail returns only the new turn');

    // A half-written line must not be parsed or skipped past.
    writeFileSync(t, `${readFileSync(t, 'utf8')}{"type":"user","message":{"content":"trunc`);
    const torn = await W.readTranscript(t, { after: next.offset });
    eq(torn.turns.length, 0, 'a partially written line is left for the next read');

  console.log('\n  a model or effort change saved as the default (costmo, 2026-11-22)');
  {
    const f = `${FIX}/settings.json`;
    writeFileSync(f, `${JSON.stringify({ model: 'opus', theme: 'dark', modelSettings: { 'claude-opus-5-5': { effortLevel: 'high' } } }, null, 2)}\n`);
    eq(W.saveDefaults({ model: 'haiku' }, f).ok, true, 'a model change is saved');
    let d = JSON.parse(readFileSync(f, 'utf8'));
    eq([d.model, d.theme, d.modelSettings['claude-opus-5-5'].effortLevel], ['haiku', 'dark', 'high'], 'as the name given, and nothing else in the file changes');
    W.saveDefaults({ effort: 'low', modelId: 'claude-haiku-5-5' }, f);
    d = JSON.parse(readFileSync(f, 'utf8'));
    eq([d.modelSettings['claude-haiku-5-5'], d.modelSettings['claude-opus-5-5']], [{ effortLevel: 'low' }, { effortLevel: 'high' }], 'an effort change under its model\'s own key, as Claude Code keeps it, the other models\' left alone');
    eq(W.saveDefaults({ effort: 'low' }, f), { ok: true, wrote: false }, 'and an effort with no model known changes nothing, rather than guess where it goes, and says it wrote nothing');
    eq(JSON.parse(readFileSync(f, 'utf8')), d, 'the file as it was');
    const fresh = `${FIX}/none/settings.json`;
    eq([W.saveDefaults({ model: 'sonnet' }, fresh).ok, JSON.parse(readFileSync(fresh, 'utf8')).model], [true, 'sonnet'], 'a machine with no settings file yet gets one');
    writeFileSync(f, '{ not json');
    eq(W.saveDefaults({ model: 'x' }, f).ok, false, 'and a file it cannot read is refused, never overwritten');
    eq(readFileSync(f, 'utf8'), '{ not json', 'left exactly as it was');
  }
  console.log('\n  the permission mode a conversation was left in, and a new process\'s id');
  {
    const t = `${FIX}/mode.jsonl`;
    eq(await W.conversationMode(t), null, 'a transcript not on disk has none');
    writeFileSync(t, [
      { type: 'permission-mode', permissionMode: 'acceptEdits', sessionId: 's' },
      { type: 'user', permissionMode: 'acceptEdits', message: { role: 'user', content: 'a' } },
      { type: 'permission-mode', permissionMode: 'auto', sessionId: 's' },
      // A -p process's own user records say default, the record beside them
      // the conversation's choice (desktop-dev's transcript, 2026-11-23).
      { type: 'user', permissionMode: 'default', message: { role: 'user', content: 'b' } },
    ].map((r) => JSON.stringify(r)).join('\n') + '\n{ torn');
    eq(await W.conversationMode(t), 'auto', 'its last permission-mode record, never a user record\'s, and a torn last line is skipped');
    writeFileSync(t, `${JSON.stringify({ type: 'user', message: { role: 'user', content: 'permission-mode' } })}\n`);
    eq(await W.conversationMode(t), null, 'and none from words that only mention it');
    writeFileSync(t, [
      { type: 'permission-mode', permissionMode: 'auto', sessionId: 's' },
      // Quoted in a value, as a tool's input can carry it (a user's own
      // words are escaped in JSON and never match the line filter).
      { type: 'user', permissionMode: 'default', toolUseResult: { kind: 'permission-mode' }, message: { role: 'user', content: 'x' } },
    ].map((r) => JSON.stringify(r)).join('\n') + '\n');
    eq(await W.conversationMode(t), 'auto', 'and a user record that mentions it, carrying default, is still not the conversation\'s mode');
    eq([...W.CARRIED_MODES].sort(), ['acceptEdits', 'auto', 'bypassPermissions', 'dontAsk', 'plan'], 'the modes a person can choose for a desk: never default, which is no choice');
    const F = `${FIX}/proj`;
    mkdirSync(`${F}/.claude`, { recursive: true });
    eq(W.settingsMode(F), null, 'no defaultMode anywhere is no choice');
    writeFileSync(`${CLAUDE_HOME}/settings.json`, JSON.stringify({ permissions: { defaultMode: 'acceptEdits' } }));
    eq(W.settingsMode(F), 'acceptEdits', 'the user\'s settings name one');
    writeFileSync(`${F}/.claude/settings.json`, JSON.stringify({ permissions: { defaultMode: 'plan' } }));
    eq(W.settingsMode(F), 'plan', 'the folder\'s settings outrank the user\'s');
    writeFileSync(`${F}/.claude/settings.local.json`, JSON.stringify({ permissions: { defaultMode: 'default', allow: ['x'] } }));
    eq(W.settingsMode(F), 'default', 'and its local settings outrank both: default, when the person asked for it, is their choice');
    writeFileSync(`${F}/.claude/settings.local.json`, '{ not json');
    eq(W.settingsMode(F), 'plan', 'a file that is not JSON is no choice, and the next one is read');
    rmSync(`${CLAUDE_HOME}/settings.json`, { force: true });
    // costmo, 2026-11-23: only the person's own choice gives prompts.
    eq(W.pickMode(null, null), { flag: 'auto', expect: 'auto' }, 'nothing chosen anywhere: auto, for a new conversation and a brand-new user');
    eq(W.pickMode('default', null), { flag: 'auto', expect: 'auto' }, 'a conversation whose interactive record says default chose nothing: auto');
    eq(W.pickMode('acceptEdits', 'default'), { flag: 'acceptEdits', expect: 'acceptEdits' }, 'a mode chosen on the conversation outranks the settings');
    eq(W.pickMode(null, 'default'), { flag: null, expect: 'default' }, 'default in the person\'s settings is their choice, left to Claude Code to apply');
    eq(W.pickMode('default', 'plan'), { flag: null, expect: 'plan' }, 'and any other mode there too');
    eq(W.pickMode('somethingNew', null), { flag: 'auto', expect: 'auto' }, 'a mode it does not know is no choice: auto');
    mkdirSync(`${CLAUDE_HOME}/sessions`, { recursive: true });
    writeFileSync(`${CLAUDE_HOME}/sessions/4242.json`, JSON.stringify({ pid: 4242, sessionId: 'new-1', cwd: '/x' }));
    eq([W.sessionOfPid(4242), W.sessionOfPid(4243), W.sessionOfPid(null)], ['new-1', null, null], 'a process\'s conversation from its own roster file, before any message');
  }
  // The person's Documents folder (0.17.13, QA's #82 Low): on Windows the
  // known folder, which OneDrive's backup moves, read from User Shell Folders.
  console.log('\nthe Documents folder a team is made in');
  {
    // What PowerShell writes: base64 of the raw value's UTF-8 (QA's #84 F1:
    // reg.exe's pipe is the OEM code page, and lost é and 设计师).
    const ps = (raw) => Buffer.from(raw, 'utf8').toString('base64') + '\r\n';
    const out = ps('%USERPROFILE%\\OneDrive\\Documents');
    const env = { UserProfile: 'C:\\Users\\gail' };
    const on = () => true;
    eq(W.shellFolderOf(out, env), 'C:\\Users\\gail\\OneDrive\\Documents', 'a redirected Documents is read off its REG_EXPAND_SZ, its variable expanded whatever its case');
    eq(W.shellFolderOf(ps('D:\\Docs\\'), {}), 'D:\\Docs', 'a plain REG_SZ path is taken as it is, without its trailing separator');
    eq([W.shellFolderOf(out, {}), W.shellFolderOf(ps('Documents'), {}), W.shellFolderOf('', env), W.shellFolderOf('ERROR: no such value', env)], [null, null, null, null],
      'nothing is made up: a variable that is not set, a path that is not absolute, no value, or anything that is not PowerShell\'s answer reads as none');
    eq([W.shellFolderOf(ps('%USERPROFILE%\\Société\\Documents'), { USERPROFILE: 'C:\\Users\\José' }), W.shellFolderOf(ps('C:\\Users\\设计师\\OneDrive\\文档'), {})],
      ['C:\\Users\\José\\Société\\Documents', 'C:\\Users\\设计师\\OneDrive\\文档'], 'an accented or CJK path comes back exactly, in a variable or in the value');
    const asked = [];
    eq(await W.documentsDir({ platform: 'win32', home: 'C:\\Users\\gail', env, exists: on, query: () => { asked.push(1); return out; } }), 'C:\\Users\\gail\\OneDrive\\Documents', 'on Windows the team folder goes in the Documents Explorer shows');
    const seen = [];
    eq([await W.documentsDir({ platform: 'win32', home: '/fake-home', env, exists: (p) => { seen.push(p); return false; }, query: () => out }), seen], [resolve('/fake-home', 'Documents'), ['C:\\Users\\gail\\OneDrive\\Documents']],
      'a path that is not on disk is never used: Documents under the home, as before');
    eq(await W.documentsDir({ platform: 'win32', home: '/fake-home', env, exists: on, query: () => { throw new Error('reg failed'); } }), resolve('/fake-home', 'Documents'), 'and a query that fails falls back to Documents under the home, as before');
    eq(await W.documentsDir({ platform: 'win32', home: '/fake-home', env, exists: on, query: () => { throw Object.assign(new Error('spawnSync powershell.exe ETIMEDOUT'), { code: 'ETIMEDOUT' }); } }), resolve('/fake-home', 'Documents'), 'and so does one that times out');
    {
      let answer; const slow = new Promise((r) => { answer = r; });
      const pending = W.documentsDir({ platform: 'win32', home: 'C:\\Users\\gail', env, exists: on, query: () => slow });
      const first = await Promise.race([pending.then(() => 'answered'), new Promise((r) => setTimeout(() => r('still reading'), 50))]);
      answer(out);
      eq([first, await pending], ['still reading', 'C:\\Users\\gail\\OneDrive\\Documents'], 'the read never holds the caller: a slow PowerShell is awaited, not waited on (QA\'s #84 F1)');
    }
    eq(await W.documentsDir({ platform: 'win32', home: '/fake-home', env, exists: on, query: () => Promise.reject(Object.assign(new Error('Command failed: powershell.exe'), { killed: true, signal: 'SIGTERM' })) }), resolve('/fake-home', 'Documents'), 'and a PowerShell its timeout ended falls back too');
    eq([await W.documentsDir({ platform: 'darwin', home: '/Users/gail', query: () => { asked.push(2); return out; } }), asked], ['/Users/gail/Documents', [1]], 'elsewhere it is Documents under the home, and the registry is never asked');
    {
      // QA's 0.17.13 I7: the default query is bounded, and starts no console window.
      const calls = [];
      const got = await W.documentsDir({ platform: 'win32', home: 'C:\\Users\\gail', env, exists: on, exec: (cmd, args, opts) => { calls.push({ cmd, args, opts }); return Promise.resolve({ stdout: out }); } });
      const o = calls[0]?.opts ?? {};
      eq([got, calls.length, Number.isFinite(o.timeout) && o.timeout > 0 && o.timeout <= 15000, o.windowsHide, /powershell\.exe$/i.test(calls[0]?.cmd ?? '')], ['C:\\Users\\gail\\OneDrive\\Documents', 1, true, true, true],
        'the default read is one PowerShell with a time limit of at most 15 s, hidden', JSON.stringify(o));
    }
  }
  console.log('\n  the handoffs on Linux: a terminal and VS Code');
  {
    eq(W.linuxTerminalOrder({ XDG_CURRENT_DESKTOP: 'KDE' }).slice(0, 2), ['xdg-terminal-exec', 'konsole'], 'KDE: the default terminal, then Konsole');
    eq(W.linuxTerminalOrder({ XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' }).slice(0, 4), ['xdg-terminal-exec', 'ptyxis', 'kgx', 'gnome-terminal'], 'GNOME: the default terminal, then Ptyxis, Console, GNOME Terminal');
    eq(W.linuxTerminalOrder({ ORCH_TERMINAL: 'Konsole' }), ['konsole'], 'ORCH_TERMINAL names one outright');
    eq(W.linuxTerminalArgv({ cwd: "/a b/c'd", sessionId: 's1', shell: '/bin/zsh' }).slice(3), ['/bin/zsh', "/a b/c'd", 's1'], 'the folder and session go in as arguments, never into the script');
    // The real thing, in a host that thinks it is on Linux: a stand-in
    // terminal on PATH records what it was asked to run, and runs it, as a
    // plain shell rather than a login one: this Mac's profile would put the
    // real claude ahead of the stand-in. It runs from / because a real
    // Ptyxis or GNOME Terminal is one process serving every window, whose
    // folder is not ours: the script's own cd is what puts it in the desk's.
    const bin = `${FIX}/linux-bin`, folder = `${FIX}/linux desk`, rec = `${FIX}/linux-rec`;
    mkdirSync(bin, { recursive: true }); mkdirSync(folder, { recursive: true });
    const sh = (name, body) => { writeFileSync(`${bin}/${name}`, `#!/bin/sh\n${body}\n`, { mode: 0o755 }); };
    sh('ptyxis', `printf '%s\\n' "$@" > '${rec}/term.argv'; shift 2; cd /; "$1" -c "$3" "$4" "$5" "$6" > '${rec}/ran.txt' 2>&1 < /dev/null`);
    sh('claude', `echo "claude $* in $(pwd)"; exit 0`);
    sh('xdg-open', `printf '%s' "$1" > '${rec}/url.txt'`);
    // A mutant that sends these probes down the Mac path must meet stand-ins,
    // never the real osascript and open: one did, and opened two iTerm
    // windows on the operator's screen (2026-12-09). They fail, so the row
    // still reads red.
    sh('osascript', 'exit 1');
    sh('open', 'exit 1');
    mkdirSync(rec, { recursive: true });
    const { execFileSync } = await import('node:child_process');
    const probe = (code, env) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], {
      env: { ...process.env, ORCH_HOST_PLATFORM: 'linux', PATH: `${bin}:/usr/bin:/bin`, SHELL: '/bin/sh', ORCH_TERMINAL: '', ORCH_EDITOR_OPEN: '', ...env }, encoding: 'utf8' }));
    const url = new URL('../host/claude.js', import.meta.url).href;
    const t = probe(`const W = await import(${JSON.stringify(url)}); console.log(JSON.stringify(await W.openInTerminal({ cwd: ${JSON.stringify(folder)}, sessionId: 'sess-9' })))`, { XDG_CURRENT_DESKTOP: 'GNOME' });
    eq([t.ok, t.app], [true, 'Ptyxis'], 'Open in Claude on GNOME opens Ptyxis');
    await until(() => existsSync(`${rec}/ran.txt`) && readFileSync(`${rec}/ran.txt`, 'utf8').includes('claude'));
    const ran = existsSync(`${rec}/ran.txt`) ? readFileSync(`${rec}/ran.txt`, 'utf8') : '';
    assert(ran.includes(`claude --resume sess-9 in ${folder}`), 'and the window runs Claude Code on the conversation, in the desk\'s folder', ran);
    const none = probe(`const W = await import(${JSON.stringify(url)}); console.log(JSON.stringify(await W.openInTerminal({ cwd: '/', sessionId: 'x' })))`, { PATH: `${FIX}/nowhere`, XDG_CURRENT_DESKTOP: 'KDE' });
    assert(none.ok === false && /could not open a terminal: none of xdg-terminal-exec, konsole/.test(none.error), 'no terminal at all is said, naming what was looked for', none.error);
    const ed = probe(`const W = await import(${JSON.stringify(url)}); console.log(JSON.stringify(await W.openInEditor({ sessionId: 'sess-9' })))`, {});
    await until(() => existsSync(`${rec}/url.txt`));
    eq([ed.ok, existsSync(`${rec}/url.txt`) ? readFileSync(`${rec}/url.txt`, 'utf8') : ''], [true, 'vscode://anthropic.claude-code/open?session=sess-9'], 'Open in VS Code hands the link to xdg-open');
    // No VS Code: xdg-open exits 4 at once (Ubuntu 26.04, measured), and
    // that is a failure said in words, not a handoff that went nowhere.
    const nob = `${FIX}/linux-novscode`;
    mkdirSync(nob, { recursive: true });
    writeFileSync(`${nob}/xdg-open`, `#!/bin/sh\necho "gio: $1: The specified location is not supported" >&2\nexit 4\n`, { mode: 0o755 });
    const no = probe(`const W = await import(${JSON.stringify(url)}); console.log(JSON.stringify(await W.openInEditor({ sessionId: 'sess-9' })))`, { PATH: `${nob}:${bin}:/usr/bin:/bin` });
    assert(no.ok === false && /nothing on this machine opens VS Code's links/.test(no.error) && /exit 4/.test(no.error), 'with no VS Code, Open in VS Code says so', no.error);
  }
  console.log('\n  Open in VS Code on Windows');
  {
    // What `reg query HKCR\vscode\shell\open\command /ve` printed on a
    // Windows 11 PC with VS Code 1.150.0 (core-windows, 2026-12-12).
    const real = '\r\nHKEY_CLASSES_ROOT\\vscode\\shell\\open\\command\r\n    (Default)    REG_SZ    "C:\\Users\\v\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe" --open-url -- "%1"\r\n\r\n';
    eq(W.parseHandler(real), { exe: 'C:\\Users\\v\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe', args: ['--open-url', '--', '%1'] }, 'the registered handler is read as its exe (spaces kept) and its arguments');
    eq(W.parseHandler('    (Default)    REG_SZ    C:\\VSC\\Code.exe --open-url'), { exe: 'C:\\VSC\\Code.exe', args: ['--open-url', '%1'] }, 'a command with no %1 gets the link last, as Windows does');
    eq([W.parseHandler(''), W.parseHandler('ERROR: The system was unable to find the specified registry key or value.'), W.parseHandler('    (Default)    REG_SZ    "C:\\x\\open.bat" "%1"')], [null, null, null], 'no handler, an error, or a handler that is not an exe reads as none');
    // VS Code's window is found by folder among Code's windows (front-win.ps1
    // -Process); Windows Terminal's by the exact title the host gave it.
    // The script goes as text (-EncodedCommand), never as a path: in the
    // desktop app it is inside app.asar, which powershell.exe cannot open.
    const decoded = (argv) => Buffer.from(argv[argv.length - 1], 'base64').toString('utf16le');
    const script = '<#\n  header\n#>\nparam($Title, $WaitMs, $Process)\n"body"';
    const vs = W.frontArgv('walk2', { proc: 'Code', text: script });
    eq([vs.slice(0, -1), decoded(vs)], [['-NoProfile', '-NonInteractive', '-EncodedCommand'], "$ProgressPreference = 'SilentlyContinue'\n& {\nparam($Title, $WaitMs, $Process)\n\"body\"\n} 'walk2' '5000' -Process 'Code'"], 'VS Code is brought forward by its folder among the handler exe\'s windows, the script passed as text without its header');
    eq(decoded(W.frontArgv("orchestratinator · it's", { text: script })).split('\n').pop(), "} 'orchestratinator · it''s' '5000'", 'Windows Terminal by its title, as before; a quote in an argument is doubled inside single quotes');
    assert(/FindFolder/.test(decoded(W.frontArgv('x', { proc: 'Code' }))) && W.frontArgv('x', { proc: 'Code' }).join(' ').length < 20000, 'the real front-win.ps1 is read and encoded, well under Windows\' 32,767-character command line', W.frontArgv('x', { proc: 'Code' }).join(' ').length);
    // The real path, in a host that thinks it is on Windows: a stand-in
    // reg.exe answers with a stand-in Code.exe, which records each run.
    const bin = `${FIX}/win-bin`, rec = `${FIX}/win-rec`, folder = `${FIX}/win desk`;
    mkdirSync(bin, { recursive: true }); mkdirSync(rec, { recursive: true }); mkdirSync(folder, { recursive: true });
    const code = `${bin}/Code.exe`;
    writeFileSync(code, `#!/bin/sh\nfor a in "$@"; do printf '%s\\t' "$a"; done >> '${rec}/runs.txt'\nprintf '\\n' >> '${rec}/runs.txt'\nexit 0\n`, { mode: 0o755 });
    writeFileSync(`${bin}/reg.exe`, `#!/bin/sh\nprintf '%s\\n' "$*" > '${rec}/reg.argv'\nprintf '\\r\\nHKEY_CLASSES_ROOT\\\\vscode\\\\shell\\\\open\\\\command\\r\\n    (Default)    REG_SZ    "%s" --open-url -- "%%1"\\r\\n' '${code}'\n`, { mode: 0o755 });
    writeFileSync(`${bin}/noreg.exe`, `#!/bin/sh\necho 'ERROR: The system was unable to find the specified registry key or value.' >&2\nexit 1\n`, { mode: 0o755 });
    const { execFileSync } = await import('node:child_process');
    const url = new URL('../host/claude.js', import.meta.url).href;
    const probe = (src, env) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', src], {
      env: { ...process.env, PATH: `${bin}:/usr/bin:/bin`, ORCH_EDITOR_OPEN: '', ...env }, encoding: 'utf8' }));
    // A mutant that drops the Windows branch falls to the Mac's `open -a`:
    // it must meet a stand-in that fails, never the real one on this screen.
    writeFileSync(`${bin}/open`, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    writeFileSync(`${bin}/osascript`, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const win = { ORCH_HOST_PLATFORM: 'win32', ORCH_OPEN_SETTLE_MS: '300', ORCH_HOST_REG: `${bin}/reg.exe` };
    const ed = probe(`const W = await import(${JSON.stringify(url)}); console.log(JSON.stringify(await W.openInEditor({ sessionId: 'sess-9', text: 'a & b', cwd: ${JSON.stringify(folder)} })))`, win);
    const link = 'vscode://anthropic.claude-code/open?session=sess-9&prompt=a+%26+b';
    await until(() => existsSync(`${rec}/runs.txt`) && readFileSync(`${rec}/runs.txt`, 'utf8').split('\n').length > 2);
    const runs = existsSync(`${rec}/runs.txt`) ? readFileSync(`${rec}/runs.txt`, 'utf8').split('\n').filter(Boolean) : [];
    eq([ed.ok, runs], [true, [`${folder}\t`, `--open-url\t--\t${link}\t`]], 'Open in VS Code runs the registered Code.exe on the desk\'s folder, then on the link, with the & kept whole');
    assert(/query\s+HKCR\\vscode\\shell\\open\\command\s+\/ve/.test(existsSync(`${rec}/reg.argv`) ? readFileSync(`${rec}/reg.argv`, 'utf8') : ''), 'the handler is read from HKCR\\vscode', existsSync(`${rec}/reg.argv`) ? readFileSync(`${rec}/reg.argv`, 'utf8') : '(reg not run)');
    rmSync(`${rec}/runs.txt`, { force: true });
    const no = probe(`const W = await import(${JSON.stringify(url)}); console.log(JSON.stringify(await W.openInEditor({ sessionId: 'sess-9', cwd: ${JSON.stringify(folder)} })))`, { ...win, ORCH_HOST_REG: `${bin}/noreg.exe` });
    await new Promise((r) => setTimeout(r, 500));
    assert(no.ok === false && /VS Code \(with the Claude Code extension\) is not installed here/.test(no.error) && !existsSync(`${rec}/runs.txt`), 'with no handler registered, Open in VS Code says VS Code is not installed and runs nothing', JSON.stringify(no));
  }
  console.log('\n  whether VS Code can open a conversation (0.18.6)');
  {
    // The extension's own rule (2.1.346's fwe): the first entrypoint in the
    // file's head, else the tail's last; sdk-cli/ts/py hidden; and a first
    // parentUuid record of a daemon session, or nested at both ends, hidden.
    const rec = (o) => JSON.stringify(o);
    eq(W.editorOpensText(rec({ type: 'user', parentUuid: null, entrypoint: 'sdk-cli' })), false, 'a conversation that began on the floor (claude -p, sdk-cli) is one VS Code will not open');
    eq([W.editorOpensText(rec({ entrypoint: 'sdk-ts' })), W.editorOpensText(rec({ entrypoint: 'sdk-py' }))], [false, false], 'nor one begun by the SDKs');
    eq(W.editorOpensText(`${rec({ type: 'user', parentUuid: null, entrypoint: 'cli' })}\n${rec({ type: 'user', parentUuid: 'a', entrypoint: 'sdk-cli' })}`), true, 'one begun in a terminal opens, though the floor went on with it');
    eq(W.editorOpensText(rec({ type: 'user', parentUuid: null, entrypoint: 'claude-vscode' })), true, 'and one begun in VS Code');
    eq(W.editorOpensText(rec({ type: 'summary' }), `${rec({ entrypoint: 'cli' })}\n${rec({ entrypoint: 'sdk-cli' })}`), false, 'with no entrypoint in the head, the tail\'s last decides');
    eq(W.editorOpensText(rec({ type: 'summary' })), null, 'with none anywhere, nothing is known');
    eq(W.editorOpensText(rec({ parentUuid: null, entrypoint: 'cli', sessionKind: 'daemon' })), false, 'a daemon session is hidden');
    eq(W.editorOpensText(rec({ parentUuid: null, entrypoint: 'cli', nestedSession: true }), rec({ parentUuid: 'z', nestedSession: true })), false, 'and a nested one, at both ends');
    eq(W.editorOpensText(rec({ parentUuid: null, entrypoint: 'cli', nestedSession: true }), rec({ parentUuid: 'z' })), true, 'but not nested at one end only');
    const tx = `${FIX}/eo`; mkdirSync(tx, { recursive: true });
    writeFileSync(`${tx}/floor.jsonl`, `${rec({ type: 'user', parentUuid: null, entrypoint: 'sdk-cli' })}\n`);
    writeFileSync(`${tx}/term.jsonl`, `${rec({ type: 'user', parentUuid: null, entrypoint: 'cli' })}\n${'x'.repeat(70 * 1024)}\n${rec({ entrypoint: 'sdk-cli' })}\n`);
    eq([await W.editorOpens(`${tx}/floor.jsonl`), await W.editorOpens(`${tx}/term.jsonl`), await W.editorOpens(`${tx}/none.jsonl`)], [false, true, null], 'read off the file: the floor\'s no, a long terminal one yes, a missing one unknown');
  }
} catch (err) {
  console.log(`  ✗ the suite stopped: ${err.stack}`);
  failures++;
} finally {
  rmSync(FIX, { recursive: true, force: true });
}
console.log(failures ? `\nclaude: ${failures} failed` : '\nclaude: all passed');
process.exit(failures ? 1 : 0);
