# The page's own Update, walked on a scratch Docker board

A board built at the last release, with two floors, five desks, a meeting and
MCP data, updated to `develop` by pressing the page's own **Update**, and
compared before and after. QA orders it at a release (its row C3 in 0.19.11,
and again at the pushed head).

```
.claude/skills/verify-ui-change/update-walk/walk.sh v0.20.12
```

Three and a half minutes, 17 rows (v0.20.11 to 4645129 on costmo's Mac,
2027-01-02: PASS). It takes Docker, so it takes the run slot. It clones the
public repo, so the commit to walk to has to be on GitHub's `develop`, and the
ref it starts from behind it.

**It runs beside a person's own board**, on any computer: the container is
`update-walk-board` on 127.0.0.1:7787 (a second argument names another port),
with a network, volume and image of its own, and no restart policy. It won't
start if one of those is there already, or if something listens on the port or
on 9391, its Chrome's. When it ends, halfway or not, it removes all of them, the
clone, and every program it started, by pid. The logs, shots and snapshots stay
in the folder its last line names: delete that when you have read it.

| File | What it does |
|---|---|
| `walk.sh` | the whole walk, and the clean-up |
| `host-loop.sh`, `fixture.mjs` | the clone's host with a scratch HOME, five folders and the suites' stand-in Claude Code (`plugin …` logged and answered), started again when it exits, as launchd would |
| `seed.mjs`, `mcp.mjs` | desks, hellos and a meeting; an agent's MCP calls |
| `page.mjs` | Settings, the development channel, Check now, Update, Start; waits for the page to reload itself and `/health` to name the commit |
| `snap.sh`, `compare.mjs` | every table's rows, the turns, the meeting and the served scripts, before against after; then an MCP read and a chat |

An update changes only `admin_events`, `settings`, `host_outbox`, `hosts` and
`hosted_desks`; any other table is red. **It does not show** the real `claude
plugin update`, launchd, or a real Claude Code.

- **The GitHub check has a 60 s gap**, and a new container spends one check at
  its start, so the first Check now answers from what is in hand. `page.mjs`
  presses again until the commit shows.
- **The project's name is in the clone's `.env`.** The host's own `docker
  compose up` has no `-p`, and would take the folder's name instead: another
  project, with an empty volume.
- On the Mac mini `docker-credential-desktop get` never returns and pulls hang:
  point `DOCKER_CONFIG` at a scratch folder holding a `config.json` of `{}`
  and a link to `~/.docker/cli-plugins`.
