#!/bin/sh
# Build the Orchestratinator the way Glama does and read its tools, the
# way Glama's checks read them. Nothing on the operator's screen and nothing
# in the repo changes. The image and container are removed at the end.
#
#   check-glama.sh [main|tree]   main (default): clone the public repo's main,
#                                which is what Glama builds;
#                                tree: this working tree, uncommitted edits
#                                included, to check a change before it ships.
#   check-glama.sh --dockerfile  print the Dockerfile for a Dockerfile box
#   check-glama.sh --form        print the admin form's values, one per line
#
# The form values live in cmd.json and build-steps.json beside this script.
# They are the one source: the Dockerfile is generated from them.
# Ends with "PASS: 11 tools" or "FAIL: <why>". Needs Docker. The amd64 build
# runs under emulation on an arm64 Mac, which takes about 2 minutes.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
CMD=$(cat "$HERE/cmd.json")
STEPS=$(cat "$HERE/build-steps.json")
WANT=11      # every tool registerTools makes, send_file included
MODE=${1:-main}

dockerfile() {  # $1 = the line that puts the source in /app
  # Glama's own preamble, as its generated Dockerfiles show it.
  node -e '
    const [src, cmd, steps] = process.argv.slice(1);
    const run = JSON.parse(steps).map(s => "(" + s + ")").join(" && ");
    const c = JSON.stringify(["mcp-proxy", "--", ...JSON.parse(cmd)]);
    console.log([
      "# Orchestratinator, built as Glama builds it (.claude/skills/glama-listing).",
      "# Glama clones the repo, runs the build steps, then mcp-proxy -- <CMD arguments>.",
      "FROM debian:trixie-slim",
      "ENV DEBIAN_FRONTEND=noninteractive",
      "RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl git \\",
      " && curl -fsSL https://deb.nodesource.com/setup_24.x | bash - \\",
      " && apt-get install -y --no-install-recommends nodejs \\",
      " && npm install -g mcp-proxy@6.11.7 \\",
      " && apt-get clean && rm -rf /var/lib/apt/lists/*",
      "WORKDIR /app",
      src,
      "RUN " + run,
      "CMD " + c,
    ].join("\n"));
  ' "$1" "$CMD" "$STEPS"
}
CLONE='RUN git clone --depth 1 https://github.com/appideasDOTcom/appideas-mcp-orchestratinator.git .'

case "$MODE" in
  --dockerfile) dockerfile "$CLONE"; exit 0 ;;
  --form) printf 'Build steps:\n%s\n\nCMD arguments:\n%s\n' "$STEPS" "$CMD"; exit 0 ;;
  main|tree) ;;
  *) echo "usage: $0 [main|tree|--dockerfile|--form]" >&2; exit 2 ;;
esac

CTX=$(mktemp -d "${TMPDIR:-/tmp}/glama-check.XXXXXX")
TAG="orch-glama-check:$$"; NAME="orch-glama-check-$$"
PORT=${GLAMA_CHECK_PORT:-18080}
cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; docker rmi "$TAG" >/dev/null 2>&1 || true; rm -rf "${CTX:?}"; }
trap cleanup EXIT

if [ "$MODE" = tree ]; then
  # Tracked and untracked-but-not-ignored files: what a clone of this tree
  # after a commit would hold, without node_modules, data/ or .git.
  (cd "$ROOT" && git ls-files -co --exclude-standard | rsync -a --files-from=- . "$CTX/")
  dockerfile 'COPY . .' > "$CTX/Dockerfile"
else
  dockerfile "$CLONE" > "$CTX/Dockerfile"
fi

echo "building ($MODE, linux/amd64)…"
if ! docker build --platform linux/amd64 -t "$TAG" "$CTX" > "$CTX/build.log" 2>&1; then
  tail -25 "$CTX/build.log"; echo "FAIL: the build"; exit 1
fi
docker run -d --platform linux/amd64 --name "$NAME" -p "127.0.0.1:$PORT:8080" "$TAG" >/dev/null

U="http://127.0.0.1:$PORT/mcp"
post() {  # $1 = body, $2 = session id or empty; prints the JSON-RPC answer
  curl -s -D "$CTX/h" -H Content-Type:application/json -H Accept:application/json,text/event-stream \
    ${2:+-H "Mcp-Session-Id: $2"} "$U" -d "$1" | sed -n 's/^data: //p'
}
INIT='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"glama-check","version":"1"}}}'
i=0; ANS=''
while [ $i -lt 60 ]; do
  ANS=$(post "$INIT" '' 2>/dev/null || true)
  [ -n "$ANS" ] && break
  i=$((i+1)); sleep 1
done
if [ -z "$ANS" ]; then docker logs "$NAME" 2>&1 | tail -20; echo "FAIL: initialize never answered"; exit 1; fi
echo "initialize: $ANS" | cut -c1-200
SID=$(awk 'tolower($1)=="mcp-session-id:"{print $2}' "$CTX/h" | tr -d '\r')
post '{"jsonrpc":"2.0","method":"notifications/initialized"}' "$SID" >/dev/null
TOOLS=$(post '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' "$SID")
WHO=$(post '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"whoami","arguments":{}}}' "$SID")

node -e '
  const [tools, who, want] = process.argv.slice(1);
  const t = JSON.parse(tools).result?.tools ?? [];
  console.log("tools/list:", t.length, t.map(x => x.name).join(" "));
  const w = JSON.parse(who).result?.content?.[0]?.text ?? "";
  if (!/"agent": "glama-check"/.test(w)) { console.log("FAIL: whoami did not answer as glama-check:", who.slice(0, 200)); process.exit(1); }
  if (t.length !== Number(want)) { console.log("FAIL: " + t.length + " tools, want " + want); process.exit(1); }
  console.log("PASS: " + t.length + " tools, whoami answered");
' "$TOOLS" "$WHO" "$WANT"
