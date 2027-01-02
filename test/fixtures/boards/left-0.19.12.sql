-- What a 0.19.12 board could hold and its practice board does not.
-- New team wrote the wizard's own m and f until 0.20.0.
INSERT INTO agent_profile (agent, gender, shirt) VALUES ('left-m','m','#3b6ea5'),('left-f','f','#7a4b94'),('left-male','male','#3b6ea5');
INSERT INTO desk_autopilot (channel, agent, on_at, on_by, period_s, paused_at, paused_code, paused_count, sent) VALUES ('docs-team','ops','2026-12-20 09:00:00','the operator',60,'2026-12-20 10:00:00','unattended',20,20);
