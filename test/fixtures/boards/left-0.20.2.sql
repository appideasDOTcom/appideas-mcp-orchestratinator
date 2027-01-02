-- What a 0.20.2 board could hold and its practice board does not.
INSERT INTO addons (id, host_id, manifest, view, source, is_on, all_floors, floors, settings, secret_keys, added_at) VALUES
 ('linear','scratch-mac','{"id":"linear","name":"Linear","version":"1.2.0","view":{"entry":"view.html"}}','<p></p>','list:linear',1,0,'["web-team"]','{"team":"WEB"}','["key"]','2026-12-26 09:00:00');
INSERT INTO desk_autopilot (channel, agent, on_at, on_by, period_s, sent) VALUES ('docs-team','ops','2026-12-26 09:00:00','the operator',900,4);
