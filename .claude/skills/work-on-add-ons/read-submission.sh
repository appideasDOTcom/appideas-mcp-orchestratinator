#!/bin/bash
# A submission to the public list, read before anything of it runs, then
# judged by the list's OWN tools and never by the ones it came with.
#
#   read-submission.sh <file.tgz | folder>          # HOLDS add-ons/<id>/ (index.json beside it or not)
#   read-submission.sh --pr <number>                # a pull request on the public repository, cloned into scratch
#   read-submission.sh … --run                      # and then the checks, which START ITS CONNECTOR on this computer
#
# Without --run it only prints: what it changes, what it asks for, how long
# the connector is, and the lines a reviewer reads first. All of it is read
# out of the ARCHIVE, which is what people get and what the checks start, and
# the archive is held to the folder beside it first: a clean folder in front of
# another archive goes no further. Read the connector whole, then run it again
# with --run. Confined or not, it is a stranger's program with the network open.
# ADDONS_REPO names the list's clone (default: ../orchestratinator-add-ons).
# Leaves its scratch folder and names it. Changes nothing in the clone.
set -euo pipefail
R="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
. "$R/scripts/node-floor.sh" > /dev/null
REPO="${ADDONS_REPO:-$R/../orchestratinator-add-ons}"; FROM=""; PR=""; RUN=""
while [ $# -gt 0 ]; do case "$1" in --pr) PR="$2"; shift 2;; --run) RUN=1; shift;; *) FROM="$1"; shift;; esac; done
[ -n "$FROM$PR" ] || { sed -n 2,18p "$0"; exit 2; }
S="$(cd "$(mktemp -d "${TMPDIR:-/tmp}/read-submission.XXXXXX")" && pwd -P)"; L="$S/list"; mkdir "$S/in" "$L"
g() { git -C "$L" -c user.name=scratch -c user.email=scratch@localhost -c core.hooksPath=/dev/null "$@"; }
if [ -n "$PR" ]; then
  git clone -q "$(git -C "$REPO" remote get-url origin)" "$L"
  g fetch -q origin "pull/$PR/head:sent"
  g branch -q -f base HEAD; g worktree add -q "$S/sent" sent
  CHANGED="$(g diff --name-only base...sent)"
  mkdir -p "$S/in/add-ons"; cp -R "$S/sent/add-ons/." "$S/in/add-ons/" 2>/dev/null || true
  cp "$S/sent/index.json" "$S/in/" 2>/dev/null || true
else
  # The list's public tools, wherever the clone stands: on develop, a commit
  # behind, they refused four good add-ons (2026-12-26). LIST_REF for another.
  REF="${LIST_REF:-origin/main}"; git -C "$REPO" rev-parse -q --verify "$REF^{commit}" > /dev/null || REF=HEAD
  echo "judged by the list's tools at $REF, $(git -C "$REPO" rev-parse --short "$REF")"
  git -C "$REPO" archive "$REF" | tar -x -C "$L"; g init -q; g add -A; g commit -q -m base; g branch -q -f base HEAD
  if [ -d "$FROM" ]; then cp -R "$FROM/." "$S/in/"; else
    if tar -tzf "$FROM" | grep -E '^/|(^|/)\.\.(/|$)'; then echo "REFUSED: a path that leaves its folder"; exit 1; fi
    tar -xzf "$FROM" -C "$S/in"
  fi
  CHANGED="$(cd "$S/in" && find . -type f | sed 's|^\./||' | sort)"
fi
echo "### what it changes"; echo "$CHANGED"
if [ -n "$(find "$S/in" -type l)" ]; then echo "REFUSED: a link in it"; find "$S/in" -type l; exit 1; fi
bad="$(echo "$CHANGED" | grep -vE '^(add-ons/[a-z0-9-]+/[^/]+|index\.json)$' || true)"
[ -z "$bad" ] || printf 'NOT PART OF A SUBMISSION (an add-on is in add-ons/<id>/):\n%s\n' "$bad"
echo "$CHANGED" | grep -q '^add-ons/' || { echo "REFUSED: no add-ons/<id>/ in it"; exit 1; }
for D in "$S"/in/add-ons/*/; do
  ID="$(basename "$D")"; echo "$CHANGED" | grep -q "^add-ons/$ID/" || continue
  A="$S/read/$ID/"; mkdir -p "$A"
  # The list's own reader writes nothing outside the folder it is given names for.
  node --input-type=module -e '
    import { readdirSync, readFileSync, writeFileSync } from "node:fs"; import { join } from "node:path"; import { pathToFileURL } from "node:url";
    const [tar, dir, out, id] = process.argv.slice(1); const { unpackTgz } = await import(pathToFileURL(tar));
    const no = (why) => { console.log(`REFUSED: ${id}: ${why}`); process.exit(1); };
    const tgz = readdirSync(dir).filter((f) => f.endsWith(".tgz")); if (tgz.length !== 1) no(`${tgz.length} archives beside it, not one`);
    let got; try { got = unpackTgz(readFileSync(join(dir, tgz[0]))); } catch (err) { no(err.message); }
    const files = got.files ?? got; const inside = files instanceof Map ? [...files] : Array.isArray(files) ? files.map((f) => [f.name, f.data]) : Object.entries(files);
    for (const [name, data] of inside) if (!/^[A-Za-z0-9._-]+$/.test(name)) no(`a file named ${JSON.stringify(name)}`); else writeFileSync(join(out, name), data);
    const beside = readdirSync(dir).filter((f) => f !== tgz[0] && f !== "release.json").sort(); const names = inside.map(([n]) => n).sort();
    if (beside.join() !== names.join()) no(`the archive holds ${names.join(" ")}, the folder ${beside.join(" ")}`);
    for (const [name, data] of inside) if (!readFileSync(join(dir, name)).equals(Buffer.from(data))) no(`${name} in the archive is not the ${name} beside it`);
  ' "$L/tools/tar.mjs" "$D" "$A" "$ID" || exit 1
  [ -z "$RUN" ] || continue
  echo; echo "### $ID"
  node -e '
    const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")), s = m.server ?? {};
    const say = (k, v) => console.log(`  ${k.padEnd(10)} ${typeof v === "string" ? v : JSON.stringify(v)}`);
    say("is", `${m.name} ${m.version}, by ${m.author?.name ?? JSON.stringify(m.author)}, ${m.license}`); say("says", m.description);
    say("runs", s.type === "remote" ? `nothing: signs in to ${s.url}` : m.server ? s.entry_point : "no connector"); say("view", m.view?.entry_point ?? "none");
    say("sites", m.sites ?? []); if (s.scopes) say("scopes", s.scopes); say("settings", Object.entries(m.user_config ?? {}).map(([k, v]) => k + (v.sensitive ? " (secret)" : "")));
    say("tools", (s.tools ?? []).map((t) => t.name ?? t)); say("everyday", s.everyday ?? "none: every tool asks");' "$A/addon.json"
  for F in "$A"*.js "$A"*.html; do [ -f "$F" ] || continue
    echo; echo "### $(basename "$F"): $(wc -l < "$F" | tr -d ' ') lines, longest $(awk '{ if (length > m) m = length } END { print m }' "$F") characters. Read it all; these first:"
    grep -nE "https?://|process\.(binding|env|dlopen)|_handle|async_hooks|node:?(vm|worker_threads|child_process|module|dns|inspector)|['\"](vm|worker_threads|child_process|dns|inspector)['\"]|setServers|\.prototype|getOwnPropertySymbols|new Function|eval\(|atob|fromCharCode|\\\\x[0-9a-f]{2}|localStorage|RTCPeerConnection|RTC[A-Z]|prerender|preconnect|dns-prefetch|speculationrules|attachShadow|shadowrootmode|srcdoc|postMessage|innerHTML|blockList|fetch\(|\.connect\(|Buffer\.from|require\(|^import |import\(" "$F" | cut -c1-200 || echo "  none"
  done
  if [ -d "$L/add-ons/$ID" ]; then echo; echo "### against the version listed today"; diff -r "$L/add-ons/$ID" "$D" || true; else echo; echo "New to the list."; fi
  echo; echo "### README.md: every sentence is a claim to hold against the code"; cat "$A/README.md"
done
if [ -n "$RUN" ]; then
  echo; echo "### the list's own checks, on this computer"
  if [ -n "$PR" ]; then g rm -rq --ignore-unmatch add-ons; g checkout -q sent -- add-ons index.json; else mkdir -p "$L/add-ons"; cp -R "$S/in/add-ons/." "$L/add-ons/"; [ ! -f "$S/in/index.json" ] || cp "$S/in/index.json" "$L/"; fi
  g add -A; g commit -q -m sent
  (cd "$L" && node tools/check.mjs --base base) && rc=0 || rc=$?
  echo "check.mjs: exit $rc"; [ -z "$bad" ] || rc=1
  echo "This says the files are well formed. It says nothing about what the add-on does: only reading does."
else echo; echo "Nothing of it has run. Read it, then the same command with --run."; rc=0; fi
echo "scratch, delete it when you are done: $S"; exit "${rc:-0}"
