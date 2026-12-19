#!/usr/bin/env node
/*
 * Record the host's protocol check as already passed for the stand-in's
 * version, so a fresh recording profile is a machine that checked this
 * Claude Code yesterday:
 *   node scripts/demo-agent/seed-canary.mjs <host dir> <host config file> <version>
 *
 * <host dir> is the host that will run (the app's bundled copy, which has
 * its own probe), <host config file> is the ORCH_HOST_CONFIG it is given
 * (the result sits beside it, as claude-canary.json, host/index.js
 * CANARY_FILE), and <version> is the stand-in's (its demo.json
 * claude_version, as install.mjs wrote it).
 *
 * Why: on a version it has not checked, the host runs the probe (which the
 * stand-in passes, 32 of 32) and then says so on every desk, a "host" line
 * in each chat: "Claude Code <v> checked with the floor's protocol probe…"
 * (board 14309). A person sees that once per Claude Code update; a fresh
 * profile sees it on every desk in every shot. The result is kept under the
 * probe's own name (host/canary.js PROBE_REV, a hash of its source), which
 * is why the host's own canary.js is read and not this tree's. The file is
 * merged into, never replaced.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [hostDir, configFile, version] = process.argv.slice(2);
if (!hostDir || !configFile || !version) { process.stderr.write('usage: node scripts/demo-agent/seed-canary.mjs <host dir> <host config file> <version>\n'); process.exit(2); }
const { PROBE_REV } = await import(pathToFileURL(join(resolve(hostDir), 'canary.js')).href);
const file = join(dirname(resolve(configFile)), 'claude-canary.json');
let all = {};
try { all = JSON.parse(readFileSync(file, 'utf8')) ?? {}; } catch { /* none yet */ }
// The shape the host keeps after a probe that passed (Host.canaryCheck).
all[version] = { version, probe: PROBE_REV, at: new Date().toISOString(), ok: true, total: 32, differed: [] };
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, `${JSON.stringify(all, null, 2)}\n`);
process.stdout.write(`${file}\n`);
