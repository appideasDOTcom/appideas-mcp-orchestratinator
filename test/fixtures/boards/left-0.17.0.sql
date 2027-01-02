-- What a 0.17.0 board could hold and its practice board does not.
-- An ended Claude Code was an error until 0.17.1: the turns, and the desks standing on them.
INSERT INTO turns (channel, agent, session_id, role, text) VALUES
 ('web-team','designer','left-1','error','the desk''s Claude Code ended (SIGTERM). The next message starts it again.'),
 ('web-team','designer','left-1','error','the desk''s Claude Code ended (code 143). The next message starts it again.'),
 ('web-team','designer','left-1','error','the desk''s Claude Code ended (code 1). The next message starts it again.'),
 ('web-team','designer','left-1','error','overloaded_error: Overloaded'),
 ('web-team','designer','left-1','assistant','the desk''s Claude Code ended (SIGTERM). The next message starts it again.');
INSERT INTO agent_sessions (session_id, channel, agent, awaiting_kind, awaiting_message, awaiting_since) VALUES
 ('left-1','left-floor','ended-here','error','the desk''s Claude Code ended (code 1). The next message starts it again.','2026-11-30 10:00:00'),
 ('left-2','left-floor','still-failing','error','overloaded_error: Overloaded','2026-11-30 10:00:00'),
 ('left-3','left-floor','went-on','error','overloaded_error: Overloaded','2026-11-30 10:00:00');
-- An error its desk went on from, on an older session, came back at every start until 0.19.7.
INSERT INTO turns (channel, agent, session_id, role, text, created_at) VALUES ('left-floor','went-on','left-4','assistant','done','2026-11-30 10:05:00');
-- A take the host refused left its desk on the floor until 0.17.11.
INSERT INTO personas (channel, agent, seat) VALUES ('left-floor','never-seated',0);
INSERT INTO admin_events (channel, action, actor, target, detail) VALUES ('left-floor','desk.take','the operator','never-seated','/repos/never');
