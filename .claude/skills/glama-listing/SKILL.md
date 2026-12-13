---
name: glama-listing
description: Keep the Orchestratinator's Glama MCP directory listing passing Glama's build and tool checks — what Glama builds (a form, not a Dockerfile; mcp-proxy in front of a stdio command), the form values that passed on 2026-12-12, why each one is that way, and check-glama.sh, which builds it as Glama does and reads the 11 tools. Use when the listing goes red or drops out of Glama's search, before a release that touches registerTools/makeStore/openDb/createFiles or the MCP SDK, and when asked for another MCP directory's build config.
---

# The Glama listing

https://glama.ai/mcp/servers/appideasDOTcom/appideas-mcp-orchestratinator

The listing went live in Glama's search on 2026-12-12 with all 11 tools
(task #504 on appideas-marketing). Glama builds and runs every server
itself, and lists it in its search only while that build passes. **Nothing
for it is in the repository**: the values are on the listing's admin page,
which the operator edits. This folder holds the copy of what is there.

## The one command

```
.claude/skills/glama-listing/check-glama.sh        # main, as Glama builds it
.claude/skills/glama-listing/check-glama.sh tree   # this working tree, before it ships
.claude/skills/glama-listing/check-glama.sh --form        # the values to paste
.claude/skills/glama-listing/check-glama.sh --dockerfile  # for a Dockerfile box
```

The script builds for linux/amd64 under emulation, which takes about 2
minutes on this Mac. It starts the image as Glama does, speaks MCP to
mcp-proxy, and ends `PASS: 11 tools, whoami answered` or `FAIL: <why>`. It
removes its image and container either way. Run once each way when it was
written: tree PASS, and FAIL on the build with `--ignore-scripts` removed.

## What Glama builds (read before changing anything)

- **A form, not a Dockerfile.** The admin page has Build steps (JSON array),
  CMD arguments (JSON array), an environment JSON schema and placeholder
  parameters. The base is locked: debian:trixie-slim, Node 24 from
  nodesource, Python by uv, and a `git clone` of the repo into the workdir.
  Another maintainer's notes say Glama retired the free-form Dockerfile
  field in mid-2026. Each JSON value goes in as **one compact line**: a
  pretty-printed one fails as "Invalid JSON".
- **Glama runs `mcp-proxy -- <CMD arguments>`** and adds the `mcp-proxy --`
  itself, so the command must be a **stdio** MCP server. The board serves
  Streamable HTTP only.
- **Glama refuses mcp-remote**, verbatim: "Build steps cannot use
  mcp-remote. The Dockerfile must build and run the server locally, not
  proxy to an external endpoint." The first config (the board on 127.0.0.1
  plus mcp-remote with a random key) was refused for that, though the
  endpoint was in the same container. Do not bring a bridge back.

## Why each value is what it is

`build-steps.json`: `npm ci --omit=dev --ignore-scripts`.
better-sqlite3 13 has no install script, but it has a `binding.gyp`, and
for such a package npm runs `node-gyp rebuild` by default. Glama's image
has no `make` or `g++`, so that fails. The package carries
`prebuilds/linux-x64.node` and loads it at runtime, so skipping scripts
loses nothing. The board's own image compiles only because it installs a
toolchain.

`cmd.json`: `node --input-type=module -e '<one line>'`. That line runs the
board's own MCP tools on its own SQLite store over the SDK's stdio
transport, with no HTTP server, no network and so no key:
- `console.log = console.error` first, then **dynamic** imports. db.js and
  floor.js log with console.log, and a log line on stdout would corrupt the
  protocol. Static imports would run before the reassignment.
- `registerTools(server, { store, context, files })` from src/tools.js, on
  `makeStore(openDb('/tmp/orchestratinator.db'))` from src/db.js.
- `context` is `{channel: 'glama', agent: 'glama-check', guest: false,
  resolveAlias}`, the shape server.js builds from a request's headers.
  Without a channel, every tool but the listing refuses.
- `files: createFiles()` from src/files.js, never attached. Without it
  send_file is not registered and the listing shows 10 tools. Unattached,
  it answers "This board cannot move files yet."
- **No `|` anywhere in a value.** A `||` in the first cut split the
  markdown table cell it was handed over in, and a copy from the rendered
  doc came out truncated. Hand values over in a code block or a plain file.

## What breaks it

The command reaches into `src/` by name. A change to any of these breaks
the listing silently, with every suite still green:

- `registerTools`'s name or arguments;
- `makeStore`, `openDb` or `createFiles`;
- the `@modelcontextprotocol/sdk/server/{mcp,stdio}.js` paths;
- a new console write on stdout that bypasses console.log.

A tool added or removed changes the count: update `WANT` in
check-glama.sh. So run `check-glama.sh tree` for such a change. After the
release reaches main, Glama rebuilds from main's HEAD (its pinned SHA is
read-only and Glama's own), and a failing build takes the server out of
its search.

Glama also shows a copy of the README, and it lags a merge: on 2026-12-12
the old text was still there five minutes after main had the new
(brand-qa-reviewer). How long it takes has not been read.

If a stdio entry ever lands in the repo, the CMD becomes `node <file>`.
That is a repo change and needs the operator's say-so.
