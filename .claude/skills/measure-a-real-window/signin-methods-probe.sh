#!/bin/sh
# Which sign-in methods get past the app's setup, and which one a desk runs on
# (SKILL.md, item 18). Dummy keys in scratch config folders; about 15 seconds.
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=${REPO:-$(cd "$HERE/../../.." && pwd)}
. "$REPO/scripts/node-floor.sh" >/dev/null || exit 2
# None of the shell's own sign-in settings may answer for a row.
unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN CLAUDE_CODE_USE_BEDROCK CLAUDE_CODE_USE_VERTEX
REPO="$REPO" exec node "$HERE/signin-methods-probe.mjs"
