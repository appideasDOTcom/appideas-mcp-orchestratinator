-- The database of a 0.17.0 board: made by make.sh v0.17.0, never edited by hand.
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
    , building_id TEXT);
INSERT INTO channel_flags VALUES('docs-team',NULL,NULL,'b_vmxfxn6csa');
CREATE TABLE buildings (
      id          TEXT PRIMARY KEY,
      name        TEXT NOT NULL,
      is_default  INTEGER NOT NULL DEFAULT 0,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO buildings VALUES('b_c6mlui6vhd','Headquarters',1,'2027-01-02 16:08:33');
INSERT INTO buildings VALUES('b_vmxfxn6csa','Side',0,'2027-01-02 16:08:33');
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
CREATE TABLE admin_events (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      channel     TEXT NOT NULL,
      action      TEXT NOT NULL,           -- advance | retire | unretire | task.close | ...
      actor       TEXT NOT NULL DEFAULT 'operator',
      target      TEXT,                    -- agent or task the action applied to
      detail      TEXT,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO admin_events VALUES(1,'(server)','building.create','operator','b_vmxfxn6csa','made building "Side"','2027-01-02 16:08:33');
INSERT INTO admin_events VALUES(2,'web-team','desk.take','operator','frontend','take /private/tmp/old-board/board/repos/web-app','2027-01-02 16:08:33');
INSERT INTO admin_events VALUES(3,'web-team','desk.bound','operator','frontend','/private/tmp/old-board/board/repos/web-app','2027-01-02 16:08:33');
INSERT INTO admin_events VALUES(4,'web-team','desk.take','operator','backend','take /private/tmp/old-board/board/repos/api-server','2027-01-02 16:08:33');
INSERT INTO admin_events VALUES(5,'web-team','desk.bound','operator','backend','/private/tmp/old-board/board/repos/api-server','2027-01-02 16:08:33');
INSERT INTO admin_events VALUES(6,'web-team','desk.take','operator','designer','take /private/tmp/old-board/board/repos/design-system','2027-01-02 16:08:34');
INSERT INTO admin_events VALUES(7,'web-team','desk.bound','operator','designer','/private/tmp/old-board/board/repos/design-system','2027-01-02 16:08:34');
INSERT INTO admin_events VALUES(8,'docs-team','desk.take','operator','writer','take /private/tmp/old-board/board/repos/docs-site','2027-01-02 16:08:34');
INSERT INTO admin_events VALUES(9,'docs-team','desk.bound','operator','writer','/private/tmp/old-board/board/repos/docs-site','2027-01-02 16:08:34');
INSERT INTO admin_events VALUES(10,'docs-team','desk.take','operator','ops','take /private/tmp/old-board/board/repos/infra','2027-01-02 16:08:34');
INSERT INTO admin_events VALUES(11,'docs-team','desk.bound','operator','ops','/private/tmp/old-board/board/repos/infra','2027-01-02 16:08:35');
INSERT INTO admin_events VALUES(12,'docs-team','floor.building','operator','docs-team','moved to building "Side"','2027-01-02 16:08:35');
INSERT INTO admin_events VALUES(13,'web-team','desk.twin','operator','backend-2','another session of backend, at /private/tmp/old-board/board/repos/api-server','2027-01-02 16:08:39');
INSERT INTO admin_events VALUES(14,'web-team','desk.bound','operator','backend-2','/private/tmp/old-board/board/repos/api-server — a desk beside the folder''s own','2027-01-02 16:08:39');
INSERT INTO admin_events VALUES(15,'left-floor','desk.take','the operator','never-seated','/repos/never','2027-01-02 16:08:49');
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
    , runner TEXT, pid INTEGER, parent_session TEXT, effort TEXT, model_requested TEXT, effort_requested TEXT, compacting_since TEXT, compacting_trigger TEXT);
INSERT INTO agent_sessions VALUES('6fa3af66-1ffb-4d92-aebe-170f82a5fd7b','web-team','frontend','/private/tmp/old-board/board/repos/web-app',NULL,'claude-opus-5-5',NULL,NULL,NULL,NULL,NULL,NULL,'2027-01-02 16:08:34','2027-01-02 16:08:40','host',88940,NULL,'medium',NULL,NULL,NULL,NULL);
INSERT INTO agent_sessions VALUES('2d8bf698-2f20-4e58-9d42-3e032939d561','web-team','backend','/private/tmp/old-board/board/repos/api-server',NULL,'claude-opus-5-5',NULL,NULL,'permission_request','Bash: ls','2027-01-02 16:08:39',NULL,'2027-01-02 16:08:34','2027-01-02 16:08:40','host',89022,NULL,'medium',NULL,NULL,NULL,NULL);
INSERT INTO agent_sessions VALUES('230b61d9-6669-4102-9b11-f86d53ec2213','web-team','designer','/private/tmp/old-board/board/repos/design-system',NULL,'claude-opus-5-5',NULL,NULL,NULL,NULL,NULL,NULL,'2027-01-02 16:08:34','2027-01-02 16:08:38','host',89095,NULL,'medium',NULL,NULL,NULL,NULL);
INSERT INTO agent_sessions VALUES('6cbb48d3-b216-4bb1-964a-b000cb92d927','docs-team','writer','/private/tmp/old-board/board/repos/docs-site',NULL,'claude-opus-5-5',NULL,NULL,'permission_request','a question for you','2027-01-02 16:08:39',NULL,'2027-01-02 16:08:34','2027-01-02 16:08:40','host',89153,NULL,'medium',NULL,NULL,NULL,NULL);
INSERT INTO agent_sessions VALUES('dcbe8996-aeb8-4426-a133-688477afa584','docs-team','ops','/private/tmp/old-board/board/repos/infra',NULL,'claude-opus-5-5',NULL,NULL,NULL,NULL,NULL,NULL,'2027-01-02 16:08:35','2027-01-02 16:08:35','host',89231,NULL,'medium',NULL,NULL,NULL,NULL);
INSERT INTO agent_sessions VALUES('6d84c51a-6d47-438b-b13f-12d856d756dc','web-team','backend-2','/private/tmp/old-board/board/repos/api-server',NULL,'claude-opus-5-5',NULL,NULL,NULL,NULL,NULL,NULL,'2027-01-02 16:08:40','2027-01-02 16:08:41','host',89398,NULL,'medium',NULL,NULL,NULL,NULL);
INSERT INTO agent_sessions VALUES('left-1','left-floor','ended-here',NULL,NULL,NULL,NULL,NULL,'error','the desk''s Claude Code ended (code 1). The next message starts it again.','2026-11-30 10:00:00',NULL,'2027-01-02 16:08:49','2027-01-02 16:08:49',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO agent_sessions VALUES('left-2','left-floor','still-failing',NULL,NULL,NULL,NULL,NULL,'error','overloaded_error: Overloaded','2026-11-30 10:00:00',NULL,'2027-01-02 16:08:49','2027-01-02 16:08:49',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO agent_sessions VALUES('left-3','left-floor','went-on',NULL,NULL,NULL,NULL,NULL,'error','overloaded_error: Overloaded','2026-11-30 10:00:00',NULL,'2027-01-02 16:08:49','2027-01-02 16:08:49',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);
CREATE TABLE turns (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      channel     TEXT NOT NULL,
      agent       TEXT NOT NULL,
      session_id  TEXT NOT NULL,
      role        TEXT NOT NULL,            -- user | assistant | tool | error | context | thinking
      text        TEXT,
      tool_name   TEXT,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    , via TEXT);
INSERT INTO turns VALUES(1,'web-team','frontend','6fa3af66-1ffb-4d92-aebe-170f82a5fd7b','context','this desk''s Claude Code runs in default mode, not the acceptEdits it was started for','host','2027-01-02 16:08:35',NULL);
INSERT INTO turns VALUES(2,'docs-team','ops','dcbe8996-aeb8-4426-a133-688477afa584','context','this desk''s Claude Code runs in default mode, not the acceptEdits it was started for','host','2027-01-02 16:08:35',NULL);
INSERT INTO turns VALUES(3,'web-team','frontend','6fa3af66-1ffb-4d92-aebe-170f82a5fd7b','user','hello from the scratch board',NULL,'2027-01-02 16:08:35',NULL);
INSERT INTO turns VALUES(4,'web-team','frontend','6fa3af66-1ffb-4d92-aebe-170f82a5fd7b','assistant','ECHO:hello from the scratch board',NULL,'2027-01-02 16:08:35',NULL);
INSERT INTO turns VALUES(5,'docs-team','ops','dcbe8996-aeb8-4426-a133-688477afa584','user','hello from the scratch board',NULL,'2027-01-02 16:08:35',NULL);
INSERT INTO turns VALUES(6,'docs-team','ops','dcbe8996-aeb8-4426-a133-688477afa584','assistant','ECHO:hello from the scratch board',NULL,'2027-01-02 16:08:35',NULL);
INSERT INTO turns VALUES(7,'web-team','backend','2d8bf698-2f20-4e58-9d42-3e032939d561','context','this desk''s Claude Code runs in default mode, not the acceptEdits it was started for','host','2027-01-02 16:08:36',NULL);
INSERT INTO turns VALUES(8,'web-team','designer','230b61d9-6669-4102-9b11-f86d53ec2213','context','this desk''s Claude Code runs in default mode, not the acceptEdits it was started for','host','2027-01-02 16:08:36',NULL);
INSERT INTO turns VALUES(9,'web-team','frontend','6fa3af66-1ffb-4d92-aebe-170f82a5fd7b','context','<meeting-room>You are now in a meeting room with backend and designer and the operator. Messages the operator sends to the room go to every agent in it, so they are not necessarily addressed to you, and there is no need to relay them to the others. Answer only what is meant for you. Your broadcasts reach only the room. This note needs no reply.</meeting-room>','meeting-room','2027-01-02 16:08:37',NULL);
INSERT INTO turns VALUES(10,'web-team','frontend','6fa3af66-1ffb-4d92-aebe-170f82a5fd7b','assistant','ECHO:<meeting-room>You are now in a meeting room with backend and designer and the operator. Messages the operator sends to the room go to every agent in it, so they are not necessarily addressed to you, and there is no need to relay them to the others. Answer only what is meant for you. Your broadcasts reach only the room. This note needs no reply.</meeting-room>',NULL,'2027-01-02 16:08:37',NULL);
INSERT INTO turns VALUES(11,'web-team','backend','2d8bf698-2f20-4e58-9d42-3e032939d561','context','<meeting-room>You are now in a meeting room with frontend and designer and the operator. Messages the operator sends to the room go to every agent in it, so they are not necessarily addressed to you, and there is no need to relay them to the others. Answer only what is meant for you. Your broadcasts reach only the room. This note needs no reply.</meeting-room>','meeting-room','2027-01-02 16:08:37',NULL);
INSERT INTO turns VALUES(12,'web-team','backend','2d8bf698-2f20-4e58-9d42-3e032939d561','assistant','ECHO:<meeting-room>You are now in a meeting room with frontend and designer and the operator. Messages the operator sends to the room go to every agent in it, so they are not necessarily addressed to you, and there is no need to relay them to the others. Answer only what is meant for you. Your broadcasts reach only the room. This note needs no reply.</meeting-room>',NULL,'2027-01-02 16:08:37',NULL);
INSERT INTO turns VALUES(13,'web-team','designer','230b61d9-6669-4102-9b11-f86d53ec2213','context','<meeting-room>You are now in a meeting room with frontend and backend and the operator. Messages the operator sends to the room go to every agent in it, so they are not necessarily addressed to you, and there is no need to relay them to the others. Answer only what is meant for you. Your broadcasts reach only the room. This note needs no reply.</meeting-room>','meeting-room','2027-01-02 16:08:37',NULL);
INSERT INTO turns VALUES(14,'web-team','designer','230b61d9-6669-4102-9b11-f86d53ec2213','assistant','ECHO:<meeting-room>You are now in a meeting room with frontend and backend and the operator. Messages the operator sends to the room go to every agent in it, so they are not necessarily addressed to you, and there is no need to relay them to the others. Answer only what is meant for you. Your broadcasts reach only the room. This note needs no reply.</meeting-room>',NULL,'2027-01-02 16:08:37',NULL);
INSERT INTO turns VALUES(15,'web-team','frontend','6fa3af66-1ffb-4d92-aebe-170f82a5fd7b','user','Good morning, team: what is everyone on?',NULL,'2027-01-02 16:08:38',NULL);
INSERT INTO turns VALUES(16,'web-team','frontend','6fa3af66-1ffb-4d92-aebe-170f82a5fd7b','assistant','ECHO:Good morning, team: what is everyone on?',NULL,'2027-01-02 16:08:38',NULL);
INSERT INTO turns VALUES(17,'web-team','backend','2d8bf698-2f20-4e58-9d42-3e032939d561','user','Good morning, team: what is everyone on?',NULL,'2027-01-02 16:08:38',NULL);
INSERT INTO turns VALUES(18,'web-team','backend','2d8bf698-2f20-4e58-9d42-3e032939d561','assistant','ECHO:Good morning, team: what is everyone on?',NULL,'2027-01-02 16:08:38',NULL);
INSERT INTO turns VALUES(19,'web-team','designer','230b61d9-6669-4102-9b11-f86d53ec2213','user','Good morning, team: what is everyone on?',NULL,'2027-01-02 16:08:38',NULL);
INSERT INTO turns VALUES(20,'web-team','designer','230b61d9-6669-4102-9b11-f86d53ec2213','assistant','ECHO:Good morning, team: what is everyone on?',NULL,'2027-01-02 16:08:38',NULL);
INSERT INTO turns VALUES(21,'docs-team','writer','6cbb48d3-b216-4bb1-964a-b000cb92d927','context','this desk''s Claude Code runs in default mode, not the acceptEdits it was started for','host','2027-01-02 16:08:39',NULL);
INSERT INTO turns VALUES(22,'web-team','frontend','6fa3af66-1ffb-4d92-aebe-170f82a5fd7b','user','SLOW 600000',NULL,'2027-01-02 16:08:40',NULL);
INSERT INTO turns VALUES(23,'web-team','frontend','6fa3af66-1ffb-4d92-aebe-170f82a5fd7b','tool','Bash: sleep 600','Bash','2027-01-02 16:08:40',NULL);
INSERT INTO turns VALUES(24,'web-team','backend','2d8bf698-2f20-4e58-9d42-3e032939d561','user','PERMIT Bash',NULL,'2027-01-02 16:08:40',NULL);
INSERT INTO turns VALUES(25,'docs-team','writer','6cbb48d3-b216-4bb1-964a-b000cb92d927','user','ASK',NULL,'2027-01-02 16:08:40',NULL);
INSERT INTO turns VALUES(26,'web-team','backend-2','6d84c51a-6d47-438b-b13f-12d856d756dc','context','this desk''s Claude Code runs in default mode, not the acceptEdits it was started for','host','2027-01-02 16:08:41',NULL);
INSERT INTO turns VALUES(27,'web-team','backend-2','6d84c51a-6d47-438b-b13f-12d856d756dc','user','A second meeting: are you there?',NULL,'2027-01-02 16:08:41',NULL);
INSERT INTO turns VALUES(28,'web-team','backend-2','6d84c51a-6d47-438b-b13f-12d856d756dc','assistant','ECHO:A second meeting: are you there?',NULL,'2027-01-02 16:08:41',NULL);
INSERT INTO turns VALUES(29,'web-team','designer','left-1','error','the desk''s Claude Code ended (SIGTERM). The next message starts it again.',NULL,'2027-01-02 16:08:49',NULL);
INSERT INTO turns VALUES(30,'web-team','designer','left-1','error','the desk''s Claude Code ended (code 143). The next message starts it again.',NULL,'2027-01-02 16:08:49',NULL);
INSERT INTO turns VALUES(31,'web-team','designer','left-1','error','the desk''s Claude Code ended (code 1). The next message starts it again.',NULL,'2027-01-02 16:08:49',NULL);
INSERT INTO turns VALUES(32,'web-team','designer','left-1','error','overloaded_error: Overloaded',NULL,'2027-01-02 16:08:49',NULL);
INSERT INTO turns VALUES(33,'web-team','designer','left-1','assistant','the desk''s Claude Code ended (SIGTERM). The next message starts it again.',NULL,'2027-01-02 16:08:49',NULL);
INSERT INTO turns VALUES(34,'left-floor','went-on','left-4','assistant','done',NULL,'2026-11-30 10:05:00',NULL);
CREATE TABLE agent_profile (
      agent      TEXT PRIMARY KEY,
      persona    TEXT,
      gender     TEXT,
      shirt      TEXT,
      hair       TEXT,
      skin       TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO agent_profile VALUES('frontend','Fran',NULL,'#7aa2ff',NULL,NULL,'2027-01-02 16:08:33');
INSERT INTO agent_profile VALUES('backend','Ben',NULL,'#b39bfa',NULL,NULL,'2027-01-02 16:08:33');
INSERT INTO agent_profile VALUES('designer','Dee',NULL,'#6cc48a',NULL,NULL,'2027-01-02 16:08:34');
INSERT INTO agent_profile VALUES('writer','Wren',NULL,'#7aa2ff',NULL,NULL,'2027-01-02 16:08:34');
INSERT INTO agent_profile VALUES('ops','Otto',NULL,'#b39bfa',NULL,NULL,'2027-01-02 16:08:34');
INSERT INTO agent_profile VALUES('backend-2','Ben',NULL,'#b39bfa',NULL,NULL,'2027-01-02 16:08:39');
INSERT INTO agent_profile VALUES('left-named','Old Salt','female','#7a4b94',NULL,NULL,'2027-01-02 16:08:49');
CREATE TABLE personas (
      channel     TEXT NOT NULL,
      agent       TEXT NOT NULL,
      seat        INTEGER,
      assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (channel, agent)
    );
INSERT INTO personas VALUES('web-team','frontend',0,'2027-01-02 16:08:33');
INSERT INTO personas VALUES('web-team','backend',1,'2027-01-02 16:08:33');
INSERT INTO personas VALUES('web-team','designer',2,'2027-01-02 16:08:34');
INSERT INTO personas VALUES('docs-team','writer',0,'2027-01-02 16:08:34');
INSERT INTO personas VALUES('docs-team','ops',1,'2027-01-02 16:08:34');
INSERT INTO personas VALUES('web-team','backend-2',3,'2027-01-02 16:08:39');
INSERT INTO personas VALUES('left-floor','never-seated',0,'2027-01-02 16:08:49');
CREATE TABLE hosts (
      host_id       TEXT PRIMARY KEY,
      name          TEXT NOT NULL,
      registered_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_seen     TEXT NOT NULL DEFAULT (datetime('now'))
    , tmux_session TEXT, seats INTEGER NOT NULL DEFAULT 0, uploads INTEGER NOT NULL DEFAULT 0, reconnects INTEGER NOT NULL DEFAULT 0, signins INTEGER NOT NULL DEFAULT 0, signed_out INTEGER NOT NULL DEFAULT 0, refused TEXT, operator TEXT, files INTEGER NOT NULL DEFAULT 0, operator_name TEXT);
INSERT INTO hosts VALUES('scratch-mac','Scratch Mac','2027-01-02 16:08:33','2027-01-02 16:08:44',NULL,1,1,1,1,0,NULL,NULL,1,NULL);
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
INSERT INTO hosted_desks VALUES('web-team','frontend','scratch-mac','/private/tmp/old-board/board/repos/web-app','6fa3af66-1ffb-4d92-aebe-170f82a5fd7b','idle','2027-01-02 16:08:39','proc:88940',NULL,'proc:88940',1,0,'local');
INSERT INTO hosted_desks VALUES('web-team','backend','scratch-mac','/private/tmp/old-board/board/repos/api-server','2d8bf698-2f20-4e58-9d42-3e032939d561','idle','2027-01-02 16:08:39','proc:89022',NULL,'proc:89022',1,0,'local');
INSERT INTO hosted_desks VALUES('web-team','designer','scratch-mac','/private/tmp/old-board/board/repos/design-system','230b61d9-6669-4102-9b11-f86d53ec2213','idle','2027-01-02 16:08:39','proc:89095',NULL,'proc:89095',1,0,'local');
INSERT INTO hosted_desks VALUES('docs-team','writer','scratch-mac','/private/tmp/old-board/board/repos/docs-site','6cbb48d3-b216-4bb1-964a-b000cb92d927','idle','2027-01-02 16:08:39','proc:89153',NULL,'proc:89153',1,0,'local');
INSERT INTO hosted_desks VALUES('docs-team','ops','scratch-mac','/private/tmp/old-board/board/repos/infra','dcbe8996-aeb8-4426-a133-688477afa584','idle','2027-01-02 16:08:39','proc:89231',NULL,'proc:89231',1,0,'local');
INSERT INTO hosted_desks VALUES('web-team','backend-2','scratch-mac','/private/tmp/old-board/board/repos/api-server','6d84c51a-6d47-438b-b13f-12d856d756dc','idle','2027-01-02 16:08:41','proc:89398',NULL,'proc:89398',1,0,'seat');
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
INSERT INTO host_outbox VALUES(1,'scratch-mac','web-team','frontend','bind','{"path":"/private/tmp/old-board/board/repos/web-app","channel":"web-team","agent":"frontend","import":false,"from":null,"release":null,"open":true,"queued_at":"2027-01-02T16:08:33.630Z"}','2027-01-02 16:08:33','2027-01-02 16:08:33','7cf3a12b-d8c5-4794-8b97-8a990de1ba8b','2027-01-02 16:08:33');
INSERT INTO host_outbox VALUES(2,'scratch-mac','web-team','backend','bind','{"path":"/private/tmp/old-board/board/repos/api-server","channel":"web-team","agent":"backend","import":false,"from":null,"release":null,"open":true,"queued_at":"2027-01-02T16:08:33.837Z"}','2027-01-02 16:08:33','2027-01-02 16:08:33','7cf3a12b-d8c5-4794-8b97-8a990de1ba8b','2027-01-02 16:08:33');
INSERT INTO host_outbox VALUES(3,'scratch-mac','web-team','designer','bind','{"path":"/private/tmp/old-board/board/repos/design-system","channel":"web-team","agent":"designer","import":false,"from":null,"release":null,"open":true,"queued_at":"2027-01-02T16:08:34.045Z"}','2027-01-02 16:08:34','2027-01-02 16:08:34','7cf3a12b-d8c5-4794-8b97-8a990de1ba8b','2027-01-02 16:08:34');
INSERT INTO host_outbox VALUES(4,'scratch-mac','docs-team','writer','bind','{"path":"/private/tmp/old-board/board/repos/docs-site","channel":"docs-team","agent":"writer","import":false,"from":null,"release":null,"open":true,"queued_at":"2027-01-02T16:08:34.458Z"}','2027-01-02 16:08:34','2027-01-02 16:08:34','7cf3a12b-d8c5-4794-8b97-8a990de1ba8b','2027-01-02 16:08:34');
INSERT INTO host_outbox VALUES(5,'scratch-mac','docs-team','ops','bind','{"path":"/private/tmp/old-board/board/repos/infra","channel":"docs-team","agent":"ops","import":false,"from":null,"release":null,"open":true,"queued_at":"2027-01-02T16:08:34.873Z"}','2027-01-02 16:08:34','2027-01-02 16:08:34','7cf3a12b-d8c5-4794-8b97-8a990de1ba8b','2027-01-02 16:08:35');
INSERT INTO host_outbox VALUES(6,'scratch-mac','web-team','frontend','chat','{"text":"hello from the scratch board"}','2027-01-02 16:08:35','2027-01-02 16:08:35','7cf3a12b-d8c5-4794-8b97-8a990de1ba8b','2027-01-02 16:08:35');
INSERT INTO host_outbox VALUES(7,'scratch-mac','docs-team','ops','chat','{"text":"hello from the scratch board"}','2027-01-02 16:08:35','2027-01-02 16:08:35','7cf3a12b-d8c5-4794-8b97-8a990de1ba8b','2027-01-02 16:08:35');
INSERT INTO host_outbox VALUES(8,'scratch-mac','web-team','frontend','chat','{"text":"<meeting-room>You are now in a meeting room with backend and designer and the operator. Messages the operator sends to the room go to every agent in it, so they are not necessarily addressed to you, and there is no need to relay them to the others. Answer only what is meant for you. Your broadcasts reach only the room. This note needs no reply.</meeting-room>","notice":true}','2027-01-02 16:08:36','2027-01-02 16:08:36','7cf3a12b-d8c5-4794-8b97-8a990de1ba8b','2027-01-02 16:08:36');
INSERT INTO host_outbox VALUES(9,'scratch-mac','web-team','backend','chat','{"text":"<meeting-room>You are now in a meeting room with frontend and designer and the operator. Messages the operator sends to the room go to every agent in it, so they are not necessarily addressed to you, and there is no need to relay them to the others. Answer only what is meant for you. Your broadcasts reach only the room. This note needs no reply.</meeting-room>","notice":true}','2027-01-02 16:08:36','2027-01-02 16:08:36','7cf3a12b-d8c5-4794-8b97-8a990de1ba8b','2027-01-02 16:08:36');
INSERT INTO host_outbox VALUES(10,'scratch-mac','web-team','designer','chat','{"text":"<meeting-room>You are now in a meeting room with frontend and backend and the operator. Messages the operator sends to the room go to every agent in it, so they are not necessarily addressed to you, and there is no need to relay them to the others. Answer only what is meant for you. Your broadcasts reach only the room. This note needs no reply.</meeting-room>","notice":true}','2027-01-02 16:08:36','2027-01-02 16:08:36','7cf3a12b-d8c5-4794-8b97-8a990de1ba8b','2027-01-02 16:08:36');
INSERT INTO host_outbox VALUES(11,'scratch-mac','web-team','frontend','chat','{"text":"Good morning, team: what is everyone on?"}','2027-01-02 16:08:38','2027-01-02 16:08:38','7cf3a12b-d8c5-4794-8b97-8a990de1ba8b','2027-01-02 16:08:38');
INSERT INTO host_outbox VALUES(12,'scratch-mac','web-team','backend','chat','{"text":"Good morning, team: what is everyone on?"}','2027-01-02 16:08:38','2027-01-02 16:08:38','7cf3a12b-d8c5-4794-8b97-8a990de1ba8b','2027-01-02 16:08:38');
INSERT INTO host_outbox VALUES(13,'scratch-mac','web-team','designer','chat','{"text":"Good morning, team: what is everyone on?"}','2027-01-02 16:08:38','2027-01-02 16:08:38','7cf3a12b-d8c5-4794-8b97-8a990de1ba8b','2027-01-02 16:08:38');
INSERT INTO host_outbox VALUES(14,'scratch-mac','web-team','frontend','chat','{"text":"SLOW 600000"}','2027-01-02 16:08:39','2027-01-02 16:08:39','7cf3a12b-d8c5-4794-8b97-8a990de1ba8b','2027-01-02 16:08:39');
INSERT INTO host_outbox VALUES(15,'scratch-mac','web-team','backend','chat','{"text":"PERMIT Bash"}','2027-01-02 16:08:39','2027-01-02 16:08:39','7cf3a12b-d8c5-4794-8b97-8a990de1ba8b','2027-01-02 16:08:39');
INSERT INTO host_outbox VALUES(16,'scratch-mac','docs-team','writer','chat','{"text":"ASK"}','2027-01-02 16:08:39','2027-01-02 16:08:39','7cf3a12b-d8c5-4794-8b97-8a990de1ba8b','2027-01-02 16:08:39');
INSERT INTO host_outbox VALUES(17,'scratch-mac','web-team','backend-2','seat','{"path":"/private/tmp/old-board/board/repos/api-server","channel":"web-team","agent":"backend-2","beside":{"channel":"web-team","agent":"backend"},"session_id":null,"known":false,"open":true,"queued_at":"2027-01-02T16:08:39.710Z"}','2027-01-02 16:08:39','2027-01-02 16:08:39','7cf3a12b-d8c5-4794-8b97-8a990de1ba8b','2027-01-02 16:08:39');
INSERT INTO host_outbox VALUES(18,'scratch-mac','web-team','backend-2','chat','{"text":"A second meeting: are you there?"}','2027-01-02 16:08:41','2027-01-02 16:08:41','7cf3a12b-d8c5-4794-8b97-8a990de1ba8b','2027-01-02 16:08:41');
CREATE TABLE saved_prompts (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      title      TEXT NOT NULL,
      content    TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO saved_prompts VALUES(1,'Nightly','Run the suites and say what is red.','2026-11-20 09:00:00','2026-11-21 09:00:00');
CREATE TABLE settings (
      key        TEXT PRIMARY KEY,
      value      TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO settings VALUES('migration.headquarters','kept','2027-01-02 16:08:33');
CREATE TABLE meeting_rooms (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      channel      TEXT NOT NULL,
      participants TEXT NOT NULL,
      started_at   TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
      ended_at     TEXT
    , live_at TEXT, held_at TEXT, rev INTEGER NOT NULL DEFAULT 0, ended_final INTEGER NOT NULL DEFAULT 0, held_op TEXT, held_wid TEXT, standing INTEGER NOT NULL DEFAULT 0);
INSERT INTO meeting_rooms VALUES(1,'web-team','[{"agent":"frontend","session_id":"6fa3af66-1ffb-4d92-aebe-170f82a5fd7b","host":"Scratch Mac","window":"web-app","since":4},{"agent":"backend","session_id":"2d8bf698-2f20-4e58-9d42-3e032939d561","host":"Scratch Mac","window":"api-server","since":0},{"agent":"designer","session_id":"230b61d9-6669-4102-9b11-f86d53ec2213","host":"Scratch Mac","window":"design-system","since":0}]','2027-01-02 16:08:36','2027-01-02 16:08:36',NULL,'2027-01-02 16:08:36','2027-01-02 16:08:36',0,0,NULL,NULL,1);
INSERT INTO meeting_rooms VALUES(2,'web-team','[{"agent":"backend-2","base":"backend","session_id":null,"host":null,"window":null,"since":0}]','2027-01-02 16:08:39','2027-01-02 16:08:39',NULL,'2027-01-02 16:08:39','2027-01-02 16:08:39',0,0,NULL,NULL,1);
CREATE TABLE room_told (
      channel    TEXT NOT NULL,
      agent      TEXT NOT NULL,
      meeting_id INTEGER NOT NULL,
      told_at    TEXT NOT NULL DEFAULT (datetime('now')), session_id TEXT,
      PRIMARY KEY (channel, agent)
    );
INSERT INTO room_told VALUES('web-team','frontend',1,'2027-01-02 16:08:36','6fa3af66-1ffb-4d92-aebe-170f82a5fd7b');
INSERT INTO room_told VALUES('web-team','backend',1,'2027-01-02 16:08:36','2d8bf698-2f20-4e58-9d42-3e032939d561');
INSERT INTO room_told VALUES('web-team','designer',1,'2027-01-02 16:08:36','230b61d9-6669-4102-9b11-f86d53ec2213');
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
INSERT INTO desk_twins VALUES('web-team','backend-2','backend',2,1,'2027-01-02 16:08:39',0,1);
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
INSERT INTO meeting_sends VALUES(1,1,'Good morning, team: what is everyone on?','["frontend","backend","designer"]','[{"agent":"frontend","ok":true},{"agent":"backend","ok":true},{"agent":"designer","ok":true}]',NULL,'2027-01-02 16:08:38');
INSERT INTO meeting_sends VALUES(2,1,'PERMIT Bash','["backend"]','[{"agent":"backend","ok":true}]',NULL,'2027-01-02 16:08:39');
INSERT INTO meeting_sends VALUES(3,2,'A second meeting: are you there?','["backend-2"]','[{"agent":"backend-2","ok":true}]',NULL,'2027-01-02 16:08:41');
CREATE TABLE meeting_notes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    meeting_id INTEGER NOT NULL,
    agent      TEXT NOT NULL,
    base       TEXT,
    code       TEXT NOT NULL,
    text       TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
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
PRAGMA writable_schema=ON;
DELETE FROM sqlite_sequence;
INSERT INTO sqlite_sequence VALUES('admin_events',15);
INSERT INTO sqlite_sequence VALUES('host_outbox',18);
INSERT INTO sqlite_sequence VALUES('turns',34);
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
