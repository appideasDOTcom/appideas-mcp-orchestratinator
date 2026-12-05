#!/bin/bash
# state-probe.sh copies this into its scratch folder and fills in REAL_CLAUDE.
# The real Claude Code for every desk, except a seat (a second session,
# started with --mcp-config) while crash.flag stands beside this file: that
# one exits 1 at once, as a Claude Code that cannot start would. Every start
# is logged to starts.log beside it. So the main desk is real and only the
# sibling crash-loops (L4 of #79).
D="$(dirname "$0")"
for a in "$@"; do
  if [ "$a" = "--mcp-config" ] && [ -e "$D/crash.flag" ]; then
    echo "$(date -u +%FT%T) seat start -> exit 1" >> "$D/starts.log"; echo "probe: this seat cannot start" >&2; exit 1
  fi
done
echo "$(date -u +%FT%T) start $*" | cut -c1-200 >> "$D/starts.log"
exec "@REAL_CLAUDE@" "$@"
