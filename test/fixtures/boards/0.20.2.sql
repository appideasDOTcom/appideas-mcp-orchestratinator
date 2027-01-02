-- The database of a 0.20.2 board: made by make.sh v0.20.2, never edited by hand.
PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE messages (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      channel     TEXT NOT NULL,
      from_agent  TEXT NOT NULL,
      to_agent    TEXT,                    -- NULL = broadcast to the whole channel
      body        TEXT NOT NULL,           -- JSON-encoded
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    , audience TEXT);
INSERT INTO messages VALUES(1,'web-team','frontend',NULL,'"The header is in. Café, 日本, ''quotes''."','2026-11-20 09:00:00',NULL);
INSERT INTO messages VALUES(2,'web-team','backend','frontend','{"text":"the route is up","port":8080}','2026-11-20 09:05:00',NULL);
CREATE TABLE contracts (
      channel     TEXT NOT NULL,
      key         TEXT NOT NULL,
      value       TEXT NOT NULL,           -- JSON-encoded
      version     INTEGER NOT NULL DEFAULT 1,
      updated_by  TEXT,
      updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (channel, key)
    );
INSERT INTO contracts VALUES('web-team','api.header','{"sizes":[1,2]}',2,'backend','2026-11-20 10:00:00');
CREATE TABLE contract_history (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      channel     TEXT NOT NULL,
      key         TEXT NOT NULL,
      value       TEXT NOT NULL,
      version     INTEGER NOT NULL,
      updated_by  TEXT,
      updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO contract_history VALUES(1,'web-team','api.header','{"sizes":[1]}',1,'backend','2026-11-20 09:00:00');
INSERT INTO contract_history VALUES(2,'web-team','api.header','{"sizes":[1,2]}',2,'backend','2026-11-20 10:00:00');
CREATE TABLE tasks (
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
INSERT INTO tasks VALUES(1,'web-team','Ship the header','two sizes','done','backend','frontend','frontend','in main','2026-11-20 09:00:00','2026-11-20 10:00:00');
INSERT INTO tasks VALUES(2,'web-team','Write the page',NULL,'open','frontend',NULL,NULL,NULL,'2026-11-20 11:00:00','2026-11-20 11:00:00');
CREATE TABLE agents (
      channel     TEXT NOT NULL,
      agent       TEXT NOT NULL,
      last_seen   TEXT NOT NULL DEFAULT (datetime('now')), status TEXT, status_at TEXT, last_action TEXT, last_action_at TEXT, poll_cursor INTEGER NOT NULL DEFAULT 0, status_detail TEXT, status_expires_at TEXT, retired_at TEXT,
      PRIMARY KEY (channel, agent)
    );
CREATE TABLE channel_flags (
      channel     TEXT PRIMARY KEY,
      archived_at TEXT,
      archived_by TEXT
    , building_id TEXT, title TEXT, made_at TEXT);
INSERT INTO channel_flags VALUES('docs-team',NULL,NULL,'b_uefcwn4rjd',NULL,NULL);
CREATE TABLE buildings (
      id          TEXT PRIMARY KEY,
      name        TEXT NOT NULL,
      is_default  INTEGER NOT NULL DEFAULT 0,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO buildings VALUES('b_cuywa5lxjl','Headquarters',1,'2027-01-02 16:07:12');
INSERT INTO buildings VALUES('b_uefcwn4rjd','Side',0,'2027-01-02 16:07:13');
CREATE TABLE desk_operators (
      channel    TEXT NOT NULL,
      agent      TEXT NOT NULL,
      operator   TEXT NOT NULL,
      name       TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')), start_cursor INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (channel, agent)
    );
CREATE TABLE desk_flags (
      channel     TEXT NOT NULL,
      agent       TEXT NOT NULL,
      hidden_at   TEXT,
      hidden_by   TEXT,
      PRIMARY KEY (channel, agent)
    );
INSERT INTO desk_flags VALUES('docs-team','ops','2026-11-20 09:00:00','the operator');
CREATE TABLE desk_autopilot (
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
INSERT INTO desk_autopilot VALUES('docs-team','ops','2026-12-26 09:00:00','the operator',900,NULL,NULL,NULL,NULL,4,NULL,0,0);
CREATE TABLE admin_events (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      channel     TEXT NOT NULL,
      action      TEXT NOT NULL,           -- advance | retire | unretire | task.close | ...
      actor       TEXT NOT NULL DEFAULT 'operator',
      target      TEXT,                    -- agent or task the action applied to
      detail      TEXT,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO admin_events VALUES(1,'(server)','building.create','operator','b_uefcwn4rjd','made building "Side"','2027-01-02 16:07:13');
INSERT INTO admin_events VALUES(2,'web-team','desk.take','operator','frontend','take /private/tmp/old-board/board/repos/web-app','2027-01-02 16:07:13');
INSERT INTO admin_events VALUES(3,'web-team','desk.bound','operator','frontend','/private/tmp/old-board/board/repos/web-app','2027-01-02 16:07:13');
INSERT INTO admin_events VALUES(4,'web-team','desk.take','operator','backend','take /private/tmp/old-board/board/repos/api-server','2027-01-02 16:07:13');
INSERT INTO admin_events VALUES(5,'web-team','desk.bound','operator','backend','/private/tmp/old-board/board/repos/api-server','2027-01-02 16:07:13');
INSERT INTO admin_events VALUES(6,'web-team','desk.take','operator','designer','take /private/tmp/old-board/board/repos/design-system','2027-01-02 16:07:13');
INSERT INTO admin_events VALUES(7,'web-team','desk.bound','operator','designer','/private/tmp/old-board/board/repos/design-system','2027-01-02 16:07:13');
INSERT INTO admin_events VALUES(8,'docs-team','desk.take','operator','writer','take /private/tmp/old-board/board/repos/docs-site','2027-01-02 16:07:13');
INSERT INTO admin_events VALUES(9,'docs-team','desk.bound','operator','writer','/private/tmp/old-board/board/repos/docs-site','2027-01-02 16:07:13');
INSERT INTO admin_events VALUES(10,'docs-team','desk.take','operator','ops','take /private/tmp/old-board/board/repos/infra','2027-01-02 16:07:13');
INSERT INTO admin_events VALUES(11,'docs-team','desk.bound','operator','ops','/private/tmp/old-board/board/repos/infra','2027-01-02 16:07:13');
INSERT INTO admin_events VALUES(12,'docs-team','floor.building','operator','docs-team','moved to building "Side"','2027-01-02 16:07:14');
INSERT INTO admin_events VALUES(13,'web-team','desk.twin','operator','backend-2','another session of backend, at /private/tmp/old-board/board/repos/api-server','2027-01-02 16:07:18');
INSERT INTO admin_events VALUES(14,'web-team','desk.bound','operator','backend-2','/private/tmp/old-board/board/repos/api-server — a desk beside the folder''s own','2027-01-02 16:07:18');
CREATE TABLE agent_sessions (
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
    , awaiting_code TEXT, awaiting_until TEXT, runner TEXT, pid INTEGER, parent_session TEXT, effort TEXT, model_requested TEXT, effort_requested TEXT, compacting_since TEXT, compacting_trigger TEXT);
INSERT INTO agent_sessions VALUES('1a0ace03-0a55-4c46-b885-07d7b880e3fd','web-team','frontend','/private/tmp/old-board/board/repos/web-app',NULL,'claude-opus-5-5',NULL,NULL,NULL,NULL,NULL,NULL,'2027-01-02 16:07:13','2027-01-02 16:07:18',NULL,NULL,'host',83712,NULL,'medium',NULL,NULL,NULL,NULL);
INSERT INTO agent_sessions VALUES('ae6492aa-64df-4bb8-9119-d8527a797f73','web-team','backend','/private/tmp/old-board/board/repos/api-server',NULL,'claude-opus-5-5',NULL,NULL,'permission_request','Bash: ls','2027-01-02 16:07:18',NULL,'2027-01-02 16:07:13','2027-01-02 16:07:18',NULL,NULL,'host',83818,NULL,'medium',NULL,NULL,NULL,NULL);
INSERT INTO agent_sessions VALUES('3bd2a5c2-d0ed-4e77-8873-f0812401ad99','web-team','designer','/private/tmp/old-board/board/repos/design-system',NULL,'claude-opus-5-5',NULL,NULL,NULL,NULL,NULL,NULL,'2027-01-02 16:07:13','2027-01-02 16:07:16',NULL,NULL,'host',83897,NULL,'medium',NULL,NULL,NULL,NULL);
INSERT INTO agent_sessions VALUES('a9a3a278-8ee1-4bc9-86ea-16d7b5d67205','docs-team','writer','/private/tmp/old-board/board/repos/docs-site',NULL,'claude-opus-5-5',NULL,NULL,'permission_request','a question for you','2027-01-02 16:07:18',NULL,'2027-01-02 16:07:14','2027-01-02 16:07:18',NULL,NULL,'host',83951,NULL,'medium',NULL,NULL,NULL,NULL);
INSERT INTO agent_sessions VALUES('66d878c1-4b45-43ca-8a5b-0406323d1a6a','docs-team','ops','/private/tmp/old-board/board/repos/infra',NULL,'claude-opus-5-5',NULL,NULL,NULL,NULL,NULL,NULL,'2027-01-02 16:07:14','2027-01-02 16:07:14',NULL,NULL,'host',84057,NULL,'medium',NULL,NULL,NULL,NULL);
INSERT INTO agent_sessions VALUES('f4d3d24d-82c8-43fc-abb5-95cfbf97f313','web-team','backend-2','/private/tmp/old-board/board/repos/api-server',NULL,'claude-opus-5-5',NULL,NULL,NULL,NULL,NULL,NULL,'2027-01-02 16:07:18','2027-01-02 16:07:22',NULL,NULL,'host',84374,NULL,'medium',NULL,NULL,NULL,NULL);
CREATE TABLE turns (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      channel     TEXT NOT NULL,
      agent       TEXT NOT NULL,
      session_id  TEXT NOT NULL,
      role        TEXT NOT NULL,            -- user | assistant | tool | error | context | thinking
      text        TEXT,
      tool_name   TEXT,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    , via TEXT, code TEXT);
INSERT INTO turns VALUES(1,'web-team','frontend','1a0ace03-0a55-4c46-b885-07d7b880e3fd','context','this desk''s Claude Code runs in default mode, not the acceptEdits it was started for','host','2027-01-02 16:07:14',NULL,NULL);
INSERT INTO turns VALUES(2,'docs-team','ops','66d878c1-4b45-43ca-8a5b-0406323d1a6a','context','this desk''s Claude Code runs in default mode, not the acceptEdits it was started for','host','2027-01-02 16:07:14',NULL,NULL);
INSERT INTO turns VALUES(3,'web-team','frontend','1a0ace03-0a55-4c46-b885-07d7b880e3fd','user','hello from the scratch board',NULL,'2027-01-02 16:07:14',NULL,NULL);
INSERT INTO turns VALUES(4,'web-team','frontend','1a0ace03-0a55-4c46-b885-07d7b880e3fd','assistant','ECHO:hello from the scratch board',NULL,'2027-01-02 16:07:14',NULL,NULL);
INSERT INTO turns VALUES(5,'docs-team','ops','66d878c1-4b45-43ca-8a5b-0406323d1a6a','user','hello from the scratch board',NULL,'2027-01-02 16:07:14',NULL,NULL);
INSERT INTO turns VALUES(6,'docs-team','ops','66d878c1-4b45-43ca-8a5b-0406323d1a6a','assistant','ECHO:hello from the scratch board',NULL,'2027-01-02 16:07:14',NULL,NULL);
INSERT INTO turns VALUES(7,'web-team','backend','ae6492aa-64df-4bb8-9119-d8527a797f73','context','this desk''s Claude Code runs in default mode, not the acceptEdits it was started for','host','2027-01-02 16:07:15',NULL,NULL);
INSERT INTO turns VALUES(8,'web-team','designer','3bd2a5c2-d0ed-4e77-8873-f0812401ad99','context','this desk''s Claude Code runs in default mode, not the acceptEdits it was started for','host','2027-01-02 16:07:15',NULL,NULL);
INSERT INTO turns VALUES(9,'web-team','frontend','1a0ace03-0a55-4c46-b885-07d7b880e3fd','context','<meeting-room>You are now in a meeting room with backend and designer and the operator. Messages the operator sends to the room go to every agent in it, so they are not necessarily addressed to you, and there is no need to relay them to the others. Answer only what is meant for you. Your broadcasts reach only the room. This note needs no reply.</meeting-room>','meeting-room','2027-01-02 16:07:15',NULL,NULL);
INSERT INTO turns VALUES(10,'web-team','frontend','1a0ace03-0a55-4c46-b885-07d7b880e3fd','assistant','ECHO:<meeting-room>You are now in a meeting room with backend and designer and the operator. Messages the operator sends to the room go to every agent in it, so they are not necessarily addressed to you, and there is no need to relay them to the others. Answer only what is meant for you. Your broadcasts reach only the room. This note needs no reply.</meeting-room>',NULL,'2027-01-02 16:07:15',NULL,NULL);
INSERT INTO turns VALUES(11,'web-team','backend','ae6492aa-64df-4bb8-9119-d8527a797f73','context','<meeting-room>You are now in a meeting room with frontend and designer and the operator. Messages the operator sends to the room go to every agent in it, so they are not necessarily addressed to you, and there is no need to relay them to the others. Answer only what is meant for you. Your broadcasts reach only the room. This note needs no reply.</meeting-room>','meeting-room','2027-01-02 16:07:15',NULL,NULL);
INSERT INTO turns VALUES(12,'web-team','backend','ae6492aa-64df-4bb8-9119-d8527a797f73','assistant','ECHO:<meeting-room>You are now in a meeting room with frontend and designer and the operator. Messages the operator sends to the room go to every agent in it, so they are not necessarily addressed to you, and there is no need to relay them to the others. Answer only what is meant for you. Your broadcasts reach only the room. This note needs no reply.</meeting-room>',NULL,'2027-01-02 16:07:15',NULL,NULL);
INSERT INTO turns VALUES(13,'web-team','designer','3bd2a5c2-d0ed-4e77-8873-f0812401ad99','context','<meeting-room>You are now in a meeting room with frontend and backend and the operator. Messages the operator sends to the room go to every agent in it, so they are not necessarily addressed to you, and there is no need to relay them to the others. Answer only what is meant for you. Your broadcasts reach only the room. This note needs no reply.</meeting-room>','meeting-room','2027-01-02 16:07:15',NULL,NULL);
INSERT INTO turns VALUES(14,'web-team','designer','3bd2a5c2-d0ed-4e77-8873-f0812401ad99','assistant','ECHO:<meeting-room>You are now in a meeting room with frontend and backend and the operator. Messages the operator sends to the room go to every agent in it, so they are not necessarily addressed to you, and there is no need to relay them to the others. Answer only what is meant for you. Your broadcasts reach only the room. This note needs no reply.</meeting-room>',NULL,'2027-01-02 16:07:15',NULL,NULL);
INSERT INTO turns VALUES(15,'web-team','frontend','1a0ace03-0a55-4c46-b885-07d7b880e3fd','user','Good morning, team: what is everyone on?',NULL,'2027-01-02 16:07:16',NULL,NULL);
INSERT INTO turns VALUES(16,'web-team','frontend','1a0ace03-0a55-4c46-b885-07d7b880e3fd','assistant','ECHO:Good morning, team: what is everyone on?',NULL,'2027-01-02 16:07:16',NULL,NULL);
INSERT INTO turns VALUES(17,'web-team','backend','ae6492aa-64df-4bb8-9119-d8527a797f73','user','Good morning, team: what is everyone on?',NULL,'2027-01-02 16:07:16',NULL,NULL);
INSERT INTO turns VALUES(18,'web-team','backend','ae6492aa-64df-4bb8-9119-d8527a797f73','assistant','ECHO:Good morning, team: what is everyone on?',NULL,'2027-01-02 16:07:16',NULL,NULL);
INSERT INTO turns VALUES(19,'web-team','designer','3bd2a5c2-d0ed-4e77-8873-f0812401ad99','user','Good morning, team: what is everyone on?',NULL,'2027-01-02 16:07:16',NULL,NULL);
INSERT INTO turns VALUES(20,'web-team','designer','3bd2a5c2-d0ed-4e77-8873-f0812401ad99','assistant','ECHO:Good morning, team: what is everyone on?',NULL,'2027-01-02 16:07:16',NULL,NULL);
INSERT INTO turns VALUES(21,'docs-team','writer','a9a3a278-8ee1-4bc9-86ea-16d7b5d67205','context','this desk''s Claude Code runs in default mode, not the acceptEdits it was started for','host','2027-01-02 16:07:18',NULL,NULL);
INSERT INTO turns VALUES(22,'web-team','frontend','1a0ace03-0a55-4c46-b885-07d7b880e3fd','user','SLOW 600000',NULL,'2027-01-02 16:07:18',NULL,NULL);
INSERT INTO turns VALUES(23,'web-team','frontend','1a0ace03-0a55-4c46-b885-07d7b880e3fd','tool','Bash: sleep 600','Bash','2027-01-02 16:07:18',NULL,NULL);
INSERT INTO turns VALUES(24,'web-team','backend','ae6492aa-64df-4bb8-9119-d8527a797f73','user','PERMIT Bash',NULL,'2027-01-02 16:07:18',NULL,NULL);
INSERT INTO turns VALUES(25,'docs-team','writer','a9a3a278-8ee1-4bc9-86ea-16d7b5d67205','user','ASK',NULL,'2027-01-02 16:07:18',NULL,NULL);
INSERT INTO turns VALUES(26,'web-team','backend-2','f4d3d24d-82c8-43fc-abb5-95cfbf97f313','context','this desk''s Claude Code runs in default mode, not the acceptEdits it was started for','host','2027-01-02 16:07:19',NULL,NULL);
INSERT INTO turns VALUES(27,'web-team','backend-2','f4d3d24d-82c8-43fc-abb5-95cfbf97f313','user','A second meeting: are you there?',NULL,'2027-01-02 16:07:20',NULL,NULL);
INSERT INTO turns VALUES(28,'web-team','backend-2','f4d3d24d-82c8-43fc-abb5-95cfbf97f313','assistant','ECHO:A second meeting: are you there?',NULL,'2027-01-02 16:07:20',NULL,NULL);
INSERT INTO turns VALUES(29,'web-team','backend-2','f4d3d24d-82c8-43fc-abb5-95cfbf97f313','context','<other-sessions>You are one of 2 sessions of the same agent working in one folder (/private/tmp/old-board/board/repos/api-server) on Scratch Mac, so you share its files and its git working tree. You are backend-2 on web-team. The other is backend on this floor (in a meeting room). Coordinate with it on the board with the orchestratinator board''s send_message tool (mcp__orchestratinator__send_message; not Claude Code''s own SendMessage), to each by name (to: "<name>"); their replies arrive with poll_messages: before you change a file, say which files; read your messages before you start a change and after each step; do not change a file another session says it is changing; do not commit, stash, reset, rebase, switch branches or otherwise move the working tree unless the others agree; and when you finish a change, say what you changed. Everything else stays on your own floor as before. You will be told again when a session starts or ends. Send each of them one short line now saying what you are working on.</other-sessions>','other-sessions','2027-01-02 16:07:22',NULL,NULL);
INSERT INTO turns VALUES(30,'web-team','backend-2','f4d3d24d-82c8-43fc-abb5-95cfbf97f313','assistant','ECHO:<other-sessions>You are one of 2 sessions of the same agent working in one folder (/private/tmp/old-board/board/repos/api-server) on Scratch Mac, so you share its files and its git working tree. You are backend-2 on web-team. The other is backend on this floor (in a meeting room). Coordinate with it on the board with the orchestratinator board''s send_message tool (mcp__orchestratinator__send_message; not Claude Code''s own SendMessage), to each by name (to: "<name>"); their replies arrive with poll_messages: before you change a file, say which files; read your messages before you start a change and after each step; do not change a file another session says it is changing; do not commit, stash, reset, rebase, switch branches or otherwise move the working tree unless the others agree; and when you finish a change, say what you changed. Everything else stays on your own floor as before. You will be told again when a session starts or ends. Send each of them one short line now saying what you are working on.</other-sessions>',NULL,'2027-01-02 16:07:22',NULL,NULL);
CREATE TABLE agent_profile (
      agent      TEXT PRIMARY KEY,
      persona    TEXT,
      gender     TEXT,
      shirt      TEXT,
      hair       TEXT,
      skin       TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO agent_profile VALUES('frontend','Fran','male','#7aa2ff','#9a6a3f','#af7e57','2027-01-02 16:07:13');
INSERT INTO agent_profile VALUES('backend','Ben','female','#b39bfa','#d9a441','#f7dece','2027-01-02 16:07:13');
INSERT INTO agent_profile VALUES('designer','Dee','male','#6cc48a','#e8c99b','#d5ab88','2027-01-02 16:07:13');
INSERT INTO agent_profile VALUES('writer','Wren','male','#7aa2ff','#9a6a3f','#af7e57','2027-01-02 16:07:13');
INSERT INTO agent_profile VALUES('ops','Otto','female','#b39bfa','#d9a441','#f7dece','2027-01-02 16:07:13');
INSERT INTO agent_profile VALUES('backend-2','Ben','female','#b39bfa','#d9a441','#f7dece','2027-01-02 16:07:18');
INSERT INTO agent_profile VALUES('left-named','Old Salt','female','#7a4b94',NULL,NULL,'2027-01-02 16:07:28');
CREATE TABLE personas (
      channel     TEXT NOT NULL,
      agent       TEXT NOT NULL,
      seat        INTEGER,
      assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (channel, agent)
    );
INSERT INTO personas VALUES('web-team','frontend',0,'2027-01-02 16:07:13');
INSERT INTO personas VALUES('web-team','backend',1,'2027-01-02 16:07:13');
INSERT INTO personas VALUES('web-team','designer',2,'2027-01-02 16:07:13');
INSERT INTO personas VALUES('docs-team','writer',0,'2027-01-02 16:07:13');
INSERT INTO personas VALUES('docs-team','ops',1,'2027-01-02 16:07:13');
INSERT INTO personas VALUES('web-team','backend-2',3,'2027-01-02 16:07:18');
CREATE TABLE hosts (
      host_id       TEXT PRIMARY KEY,
      name          TEXT NOT NULL,
      registered_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_seen     TEXT NOT NULL DEFAULT (datetime('now'))
    , tmux_session TEXT, seats INTEGER NOT NULL DEFAULT 0, uploads INTEGER NOT NULL DEFAULT 0, reconnects INTEGER NOT NULL DEFAULT 0, signins INTEGER NOT NULL DEFAULT 0, signed_out INTEGER NOT NULL DEFAULT 0, refused TEXT, teams INTEGER NOT NULL DEFAULT 0, renames INTEGER NOT NULL DEFAULT 0, operator TEXT, files INTEGER NOT NULL DEFAULT 0, operator_name TEXT, turns INTEGER NOT NULL DEFAULT 0, clock_skew_ms INTEGER, addons INTEGER NOT NULL DEFAULT 0);
INSERT INTO hosts VALUES('scratch-mac','Scratch Mac','2027-01-02 16:07:12','2027-01-02 16:07:22',NULL,1,1,1,1,0,NULL,1,1,NULL,1,NULL,1,-2,1);
CREATE TABLE hosted_desks (
      channel        TEXT NOT NULL,
      agent          TEXT NOT NULL,
      host_id        TEXT NOT NULL,
      cwd            TEXT NOT NULL,
      sdk_session_id TEXT,
      state          TEXT NOT NULL DEFAULT 'idle',   -- idle | working | awaiting | offline
      updated_at     TEXT NOT NULL DEFAULT (datetime('now')), window_id TEXT, outside_pid INTEGER, window_open TEXT, holders INTEGER, clients INTEGER, scope TEXT,
      PRIMARY KEY (channel, agent)
    );
INSERT INTO hosted_desks VALUES('web-team','frontend','scratch-mac','/private/tmp/old-board/board/repos/web-app','1a0ace03-0a55-4c46-b885-07d7b880e3fd','working','2027-01-02 16:07:18','proc:83712',NULL,'proc:83712',1,0,'local');
INSERT INTO hosted_desks VALUES('web-team','backend','scratch-mac','/private/tmp/old-board/board/repos/api-server','ae6492aa-64df-4bb8-9119-d8527a797f73','awaiting','2027-01-02 16:07:18','proc:83818',NULL,'proc:83818',1,0,'local');
INSERT INTO hosted_desks VALUES('web-team','designer','scratch-mac','/private/tmp/old-board/board/repos/design-system','3bd2a5c2-d0ed-4e77-8873-f0812401ad99','idle','2027-01-02 16:07:18','proc:83897',NULL,'proc:83897',1,0,'local');
INSERT INTO hosted_desks VALUES('docs-team','writer','scratch-mac','/private/tmp/old-board/board/repos/docs-site','a9a3a278-8ee1-4bc9-86ea-16d7b5d67205','awaiting','2027-01-02 16:07:18','proc:83951',NULL,'proc:83951',1,0,'local');
INSERT INTO hosted_desks VALUES('docs-team','ops','scratch-mac','/private/tmp/old-board/board/repos/infra','66d878c1-4b45-43ca-8a5b-0406323d1a6a','idle','2027-01-02 16:07:18','proc:84057',NULL,'proc:84057',1,0,'local');
INSERT INTO hosted_desks VALUES('web-team','backend-2','scratch-mac','/private/tmp/old-board/board/repos/api-server','f4d3d24d-82c8-43fc-abb5-95cfbf97f313','idle','2027-01-02 16:07:22','proc:84374',NULL,'proc:84374',1,0,'seat');
CREATE TABLE host_outbox (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      host_id     TEXT NOT NULL,
      channel     TEXT NOT NULL,
      agent       TEXT NOT NULL,
      kind        TEXT NOT NULL,              -- chat | permission | interrupt | handback | open
      payload     TEXT NOT NULL,              -- JSON
      created_at  TEXT NOT NULL DEFAULT (datetime('now')),
      taken_at    TEXT
    , boot TEXT, done_at TEXT);
INSERT INTO host_outbox VALUES(1,'scratch-mac','web-team','frontend','bind','{"path":"/private/tmp/old-board/board/repos/web-app","channel":"web-team","agent":"frontend","import":false,"from":null,"release":null,"open":true,"queued_at":"2027-01-02T16:07:13.018Z"}','2027-01-02 16:07:13','2027-01-02 16:07:13','0ab58adc-e0ef-4aa0-9696-ebc9519bacbc','2027-01-02 16:07:13');
INSERT INTO host_outbox VALUES(2,'scratch-mac','web-team','backend','bind','{"path":"/private/tmp/old-board/board/repos/api-server","channel":"web-team","agent":"backend","import":false,"from":null,"release":null,"open":true,"queued_at":"2027-01-02T16:07:13.227Z"}','2027-01-02 16:07:13','2027-01-02 16:07:13','0ab58adc-e0ef-4aa0-9696-ebc9519bacbc','2027-01-02 16:07:13');
INSERT INTO host_outbox VALUES(3,'scratch-mac','web-team','designer','bind','{"path":"/private/tmp/old-board/board/repos/design-system","channel":"web-team","agent":"designer","import":false,"from":null,"release":null,"open":true,"queued_at":"2027-01-02T16:07:13.432Z"}','2027-01-02 16:07:13','2027-01-02 16:07:13','0ab58adc-e0ef-4aa0-9696-ebc9519bacbc','2027-01-02 16:07:13');
INSERT INTO host_outbox VALUES(4,'scratch-mac','docs-team','writer','bind','{"path":"/private/tmp/old-board/board/repos/docs-site","channel":"docs-team","agent":"writer","import":false,"from":null,"release":null,"open":true,"queued_at":"2027-01-02T16:07:13.637Z"}','2027-01-02 16:07:13','2027-01-02 16:07:13','0ab58adc-e0ef-4aa0-9696-ebc9519bacbc','2027-01-02 16:07:13');
INSERT INTO host_outbox VALUES(5,'scratch-mac','docs-team','ops','bind','{"path":"/private/tmp/old-board/board/repos/infra","channel":"docs-team","agent":"ops","import":false,"from":null,"release":null,"open":true,"queued_at":"2027-01-02T16:07:13.841Z"}','2027-01-02 16:07:13','2027-01-02 16:07:13','0ab58adc-e0ef-4aa0-9696-ebc9519bacbc','2027-01-02 16:07:13');
INSERT INTO host_outbox VALUES(6,'scratch-mac','web-team','frontend','chat','{"text":"hello from the scratch board"}','2027-01-02 16:07:14','2027-01-02 16:07:14','0ab58adc-e0ef-4aa0-9696-ebc9519bacbc','2027-01-02 16:07:14');
INSERT INTO host_outbox VALUES(7,'scratch-mac','docs-team','ops','chat','{"text":"hello from the scratch board"}','2027-01-02 16:07:14','2027-01-02 16:07:14','0ab58adc-e0ef-4aa0-9696-ebc9519bacbc','2027-01-02 16:07:14');
INSERT INTO host_outbox VALUES(8,'scratch-mac','web-team','frontend','chat','{"text":"<meeting-room>You are now in a meeting room with backend and designer and the operator. Messages the operator sends to the room go to every agent in it, so they are not necessarily addressed to you, and there is no need to relay them to the others. Answer only what is meant for you. Your broadcasts reach only the room. This note needs no reply.</meeting-room>","notice":true}','2027-01-02 16:07:15','2027-01-02 16:07:15','0ab58adc-e0ef-4aa0-9696-ebc9519bacbc','2027-01-02 16:07:15');
INSERT INTO host_outbox VALUES(9,'scratch-mac','web-team','backend','chat','{"text":"<meeting-room>You are now in a meeting room with frontend and designer and the operator. Messages the operator sends to the room go to every agent in it, so they are not necessarily addressed to you, and there is no need to relay them to the others. Answer only what is meant for you. Your broadcasts reach only the room. This note needs no reply.</meeting-room>","notice":true}','2027-01-02 16:07:15','2027-01-02 16:07:15','0ab58adc-e0ef-4aa0-9696-ebc9519bacbc','2027-01-02 16:07:15');
INSERT INTO host_outbox VALUES(10,'scratch-mac','web-team','designer','chat','{"text":"<meeting-room>You are now in a meeting room with frontend and backend and the operator. Messages the operator sends to the room go to every agent in it, so they are not necessarily addressed to you, and there is no need to relay them to the others. Answer only what is meant for you. Your broadcasts reach only the room. This note needs no reply.</meeting-room>","notice":true}','2027-01-02 16:07:15','2027-01-02 16:07:15','0ab58adc-e0ef-4aa0-9696-ebc9519bacbc','2027-01-02 16:07:15');
INSERT INTO host_outbox VALUES(11,'scratch-mac','web-team','frontend','chat','{"text":"Good morning, team: what is everyone on?"}','2027-01-02 16:07:16','2027-01-02 16:07:16','0ab58adc-e0ef-4aa0-9696-ebc9519bacbc','2027-01-02 16:07:16');
INSERT INTO host_outbox VALUES(12,'scratch-mac','web-team','backend','chat','{"text":"Good morning, team: what is everyone on?"}','2027-01-02 16:07:16','2027-01-02 16:07:16','0ab58adc-e0ef-4aa0-9696-ebc9519bacbc','2027-01-02 16:07:16');
INSERT INTO host_outbox VALUES(13,'scratch-mac','web-team','designer','chat','{"text":"Good morning, team: what is everyone on?"}','2027-01-02 16:07:16','2027-01-02 16:07:16','0ab58adc-e0ef-4aa0-9696-ebc9519bacbc','2027-01-02 16:07:16');
INSERT INTO host_outbox VALUES(14,'scratch-mac','web-team','frontend','chat','{"text":"SLOW 600000"}','2027-01-02 16:07:18','2027-01-02 16:07:18','0ab58adc-e0ef-4aa0-9696-ebc9519bacbc','2027-01-02 16:07:18');
INSERT INTO host_outbox VALUES(15,'scratch-mac','web-team','backend','chat','{"text":"PERMIT Bash"}','2027-01-02 16:07:18','2027-01-02 16:07:18','0ab58adc-e0ef-4aa0-9696-ebc9519bacbc','2027-01-02 16:07:18');
INSERT INTO host_outbox VALUES(16,'scratch-mac','docs-team','writer','chat','{"text":"ASK"}','2027-01-02 16:07:18','2027-01-02 16:07:18','0ab58adc-e0ef-4aa0-9696-ebc9519bacbc','2027-01-02 16:07:18');
INSERT INTO host_outbox VALUES(17,'scratch-mac','web-team','backend-2','seat','{"path":"/private/tmp/old-board/board/repos/api-server","channel":"web-team","agent":"backend-2","beside":{"channel":"web-team","agent":"backend"},"session_id":null,"known":false,"open":true,"queued_at":"2027-01-02T16:07:18.270Z"}','2027-01-02 16:07:18','2027-01-02 16:07:18','0ab58adc-e0ef-4aa0-9696-ebc9519bacbc','2027-01-02 16:07:18');
INSERT INTO host_outbox VALUES(18,'scratch-mac','web-team','backend-2','chat','{"text":"A second meeting: are you there?"}','2027-01-02 16:07:19','2027-01-02 16:07:19','0ab58adc-e0ef-4aa0-9696-ebc9519bacbc','2027-01-02 16:07:19');
INSERT INTO host_outbox VALUES(19,'scratch-mac','web-team','backend-2','chat','{"text":"<other-sessions>You are one of 2 sessions of the same agent working in one folder (/private/tmp/old-board/board/repos/api-server) on Scratch Mac, so you share its files and its git working tree. You are backend-2 on web-team. The other is backend on this floor (in a meeting room). Coordinate with it on the board with the orchestratinator board''s send_message tool (mcp__orchestratinator__send_message; not Claude Code''s own SendMessage), to each by name (to: \"<name>\"); their replies arrive with poll_messages: before you change a file, say which files; read your messages before you start a change and after each step; do not change a file another session says it is changing; do not commit, stash, reset, rebase, switch branches or otherwise move the working tree unless the others agree; and when you finish a change, say what you changed. Everything else stays on your own floor as before. You will be told again when a session starts or ends. Send each of them one short line now saying what you are working on.</other-sessions>","notice":true}','2027-01-02 16:07:22','2027-01-02 16:07:22','0ab58adc-e0ef-4aa0-9696-ebc9519bacbc','2027-01-02 16:07:22');
CREATE TABLE saved_prompts (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      title      TEXT NOT NULL,
      content    TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO saved_prompts VALUES(1,'Nightly','Run the suites and say what is red.','2026-11-20 09:00:00','2026-11-21 09:00:00');
CREATE TABLE addons (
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
INSERT INTO addons VALUES('linear','scratch-mac','{"id":"linear","name":"Linear","version":"1.2.0","view":{"entry":"view.html"}}',NULL,'<p></p>','list:linear',1,0,'["web-team"]','{"team":"WEB"}','["key"]','2026-12-26 09:00:00');
CREATE TABLE settings (
      key        TEXT PRIMARY KEY,
      value      TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO settings VALUES('migration.headquarters','kept','2027-01-02 16:07:12');
CREATE TABLE meeting_rooms (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      channel      TEXT NOT NULL,
      participants TEXT NOT NULL,
      started_at   TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
      ended_at     TEXT
    , live_at TEXT, held_at TEXT, rev INTEGER NOT NULL DEFAULT 0, ended_final INTEGER NOT NULL DEFAULT 0, held_op TEXT, held_wid TEXT, standing INTEGER NOT NULL DEFAULT 0, lead TEXT);
INSERT INTO meeting_rooms VALUES(1,'web-team','[{"agent":"frontend","session_id":"1a0ace03-0a55-4c46-b885-07d7b880e3fd","host":"Scratch Mac","window":"web-app","since":4},{"agent":"backend","session_id":"ae6492aa-64df-4bb8-9119-d8527a797f73","host":"Scratch Mac","window":"api-server","since":0},{"agent":"designer","session_id":"3bd2a5c2-d0ed-4e77-8873-f0812401ad99","host":"Scratch Mac","window":"design-system","since":0}]','2027-01-02 16:07:15','2027-01-02 16:07:15',NULL,'2027-01-02 16:07:15','2027-01-02 16:07:15',0,0,NULL,NULL,1,NULL);
INSERT INTO meeting_rooms VALUES(2,'web-team','[{"agent":"backend-2","base":"backend","session_id":null,"host":null,"window":null,"since":0}]','2027-01-02 16:07:18','2027-01-02 16:07:18',NULL,'2027-01-02 16:07:18','2027-01-02 16:07:18',0,0,NULL,NULL,1,NULL);
CREATE TABLE room_told (
      channel    TEXT NOT NULL,
      agent      TEXT NOT NULL,
      meeting_id INTEGER NOT NULL,
      told_at    TEXT NOT NULL DEFAULT (datetime('now')), session_id TEXT, lead TEXT, waits TEXT,
      PRIMARY KEY (channel, agent)
    );
INSERT INTO room_told VALUES('web-team','frontend',1,'2027-01-02 16:07:15','1a0ace03-0a55-4c46-b885-07d7b880e3fd','',NULL);
INSERT INTO room_told VALUES('web-team','backend',1,'2027-01-02 16:07:15','ae6492aa-64df-4bb8-9119-d8527a797f73','',NULL);
INSERT INTO room_told VALUES('web-team','designer',1,'2027-01-02 16:07:15','3bd2a5c2-d0ed-4e77-8873-f0812401ad99','',NULL);
CREATE TABLE session_told (
      channel    TEXT NOT NULL,
      agent      TEXT NOT NULL,
      others     TEXT NOT NULL,
      session_id TEXT,
      told_at    TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (channel, agent)
    );
INSERT INTO session_told VALUES('web-team','backend-2','web-team|backend','f4d3d24d-82c8-43fc-abb5-95cfbf97f313','2027-01-02 16:07:22');
CREATE TABLE desk_twins (
      channel     TEXT NOT NULL,
      agent       TEXT NOT NULL,
      base        TEXT NOT NULL,
      n           INTEGER NOT NULL,
      for_meeting INTEGER NOT NULL DEFAULT 0,
      created_at  TEXT NOT NULL DEFAULT (datetime('now')),
      start_cursor INTEGER NOT NULL DEFAULT 0, by_board INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (channel, agent)
    );
INSERT INTO desk_twins VALUES('web-team','backend-2','backend',2,1,'2027-01-02 16:07:18',0,1);
CREATE TABLE meeting_windows (
    meeting_id INTEGER NOT NULL,
    wid        TEXT NOT NULL,
    op         TEXT,
    seen_at    TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (meeting_id, wid)
  );
CREATE TABLE meeting_sends (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    meeting_id INTEGER NOT NULL,
    text       TEXT NOT NULL,
    recipients TEXT NOT NULL,
    results    TEXT NOT NULL,
    from_name  TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
INSERT INTO meeting_sends VALUES(1,1,'Good morning, team: what is everyone on?','["frontend","backend","designer"]','[{"agent":"frontend","ok":true},{"agent":"backend","ok":true},{"agent":"designer","ok":true}]',NULL,'2027-01-02 16:07:16');
INSERT INTO meeting_sends VALUES(2,1,'PERMIT Bash','["backend"]','[{"agent":"backend","ok":true}]',NULL,'2027-01-02 16:07:18');
INSERT INTO meeting_sends VALUES(3,2,'A second meeting: are you there?','["backend-2"]','[{"agent":"backend-2","ok":true}]',NULL,'2027-01-02 16:07:19');
CREATE TABLE meeting_notes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    meeting_id INTEGER NOT NULL,
    agent      TEXT NOT NULL,
    base       TEXT,
    code       TEXT NOT NULL,
    text       TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  , to_agent TEXT);
CREATE TABLE lead_rerouted (
    request_id TEXT PRIMARY KEY,
    at         TEXT NOT NULL DEFAULT (datetime('now'))
  );
CREATE TABLE meeting_held (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    send_id    INTEGER NOT NULL,
    meeting_id INTEGER NOT NULL,
    channel    TEXT NOT NULL,
    agent      TEXT NOT NULL,
    text       TEXT NOT NULL,
    sender     TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
CREATE TABLE id_aliases (
    kind    TEXT NOT NULL,              -- 'channel' | 'agent'
    channel TEXT NOT NULL DEFAULT '',   -- the floor an agent alias is on ('' for a floor's)
    old     TEXT NOT NULL,
    new     TEXT NOT NULL,
    at      TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (kind, channel, old)
  );
CREATE TABLE rename_notices (
    channel TEXT NOT NULL,
    agent   TEXT NOT NULL,
    text    TEXT NOT NULL,
    at      TEXT NOT NULL DEFAULT (datetime('now'))
  );
PRAGMA writable_schema=ON;
DELETE FROM sqlite_sequence;
INSERT INTO sqlite_sequence VALUES('admin_events',14);
INSERT INTO sqlite_sequence VALUES('host_outbox',19);
INSERT INTO sqlite_sequence VALUES('turns',30);
INSERT INTO sqlite_sequence VALUES('meeting_rooms',2);
INSERT INTO sqlite_sequence VALUES('meeting_sends',3);
INSERT INTO sqlite_sequence VALUES('messages',2);
INSERT INTO sqlite_sequence VALUES('tasks',2);
INSERT INTO sqlite_sequence VALUES('contract_history',2);
INSERT INTO sqlite_sequence VALUES('saved_prompts',1);
CREATE INDEX idx_messages_channel ON messages(channel, id);
CREATE INDEX idx_tasks_channel ON tasks(channel, status);
CREATE UNIQUE INDEX idx_buildings_name ON buildings(name COLLATE NOCASE);
CREATE INDEX idx_admin_events_channel ON admin_events(channel, id);
CREATE INDEX idx_sessions_agent ON agent_sessions(channel, agent, updated_at);
CREATE INDEX idx_turns_agent ON turns(channel, agent, id);
CREATE INDEX idx_host_outbox_pending ON host_outbox(host_id, taken_at, id);
CREATE UNIQUE INDEX idx_saved_prompts_title ON saved_prompts(title COLLATE NOCASE);
CREATE INDEX idx_meeting_rooms_updated ON meeting_rooms(updated_at);
CREATE INDEX idx_meeting_sends_meeting ON meeting_sends(meeting_id, id);
CREATE INDEX idx_meeting_notes_meeting ON meeting_notes(meeting_id, id);
PRAGMA writable_schema=OFF;
COMMIT;
