# The page's own Update, walked on a scratch Docker board

A board built at the last release, with two floors, five desks, a meeting and
MCP data, updated to the new commit by pressing the page's own **Update**, and
compared before and after. QA orders it at a release (its row C3 in 0.19.11,
and again at the pushed head). core-mac-mini wrote it and ran it twice on the
Mac mini, about 10 minutes each. **This copy has not been run** (OR-188): it was
rebuilt from that session's record, its paths became the two variables below,
and each file parses and refuses without them.

**Only on a computer with no Docker board of its own.** The clone's
`docker-compose.yml` fixes both the port (8787) and the container's name, so
beside a person's board it cannot start, and `page.mjs` would press Update on
theirs: it refuses a board that has no host `update-walk`. On costmo's Mac
8787 is the live board, so the walk is the mini's.

```
K=<this folder>
export UPDATE_WALK=<an empty scratch folder>  UPDATE_WALK_CONTAINER=appideas-orchestratinator
mkdir -p "$UPDATE_WALK/fix"
```

1. `git clone` the public repo to `$UPDATE_WALK/clone`, and put its `develop`
   at the last release's tag: Update follows a branch and refuses a clone off
   it. Write a gitignored `.env` there with a key, and the same key in
   `$UPDATE_WALK/fix/key`.
2. `docker compose -p update-walk up -d --build` in the clone.
3. `$K/host-loop.sh &`. It writes the fixture (a scratch HOME, five folders,
   the suites' stand-in Claude Code out of the clone's `test/host.mjs`, with
   `plugin …` logged and answered), runs the clone's host, and starts it again
   when it exits, as launchd would.
4. `node $K/seed.mjs`, then `node $K/mcp.mjs <channel> <agent> <tool> [json]`
   for a message, a task and a contract (`set_contract` takes `key`, `value`).
5. `$K/snap.sh before`: every table's row count and a hash of its rows. Save
   `/api/floor` and the turns routes too.
6. `node $K/page.mjs <short sha>`: Settings, the development channel, Check
   now, Update, Start, then waits for the page to reload itself and `/health`
   to name the commit. Screenshots in `fix/shots`, its log in `fix/page.log`.
7. `$K/snap.sh after`, and compare the tables, the floor, the turns, the served
   scripts against the clone's, an MCP call, a chat and a room send.
8. Stop: `touch $UPDATE_WALK/fix/stop`, end the pid in `fix/host.pid`,
   `docker compose -p update-walk down -v`, remove its image, end the headless
   Chrome on 9391 by its pid if `page.mjs` died, delete the folder.

Both runs in 0.19.11 changed only `admin_events`, `settings`, `host_outbox`,
`hosts` and `hosted_desks`. **It does not show** the real `claude plugin
update`, launchd, or a real Claude Code.

- **The GitHub check has a 60 s gap**, and a new container spends one check at
  its start, so the first Check now answers from what is in hand. `page.mjs`
  presses again until the commit shows.
- On the mini `docker-credential-desktop get` never returns and pulls hang:
  point `DOCKER_CONFIG` at a scratch folder holding a `config.json` of `{}`
  and a link to `~/.docker/cli-plugins`.
