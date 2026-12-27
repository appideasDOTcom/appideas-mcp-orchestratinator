# Core: the last two entries of docs/backlog.md

Moved here on 2026-12-27. costmo dropped both on 2026-12-21, so neither has a
card. Not work.

## Sign-in on a first run (2026-12-12)

Found answering a question for the marketing room. The desktop app's code.

- **Setup does not see a credential that is only exported in the shell**: an
  API key, or a Bedrock or Vertex configuration. It asks `claude auth
  status` with no shell, so somebody whose only key is in `~/.zshenv` stops
  at "Sign in to Claude", though their agents would have had the key
  (measured with an API key; Bedrock and Vertex are from the code). A key or
  provider in Claude Code's settings.json gets through. The button offers
  the default sign-in only, not `--console` or `--sso`. Readings:
  `signin-methods-probe.sh` (measure-a-real-window, 18). **Backlog only, by
  costmo's ruling the same day**: "The gap doesn't concern me any time
  soon." Why it would matter one day is in marketing's task #530.

## A re-take on 0.18.4 inside a repository made since can leave an entry at its root

Seen by desktop-dev's 0.18.5 git-root walk (2026-12-11, scratch gr185, real
Claude Code 2.1.341): on 0.18.4, a re-take of a desk whose folder a
repository had appeared above ran `claude mcp add` in the folder, and
Claude Code filed the entry under the repository's root (X-Agent naming
that desk). 0.18.5 no longer writes one, and Leave does not remove one
written before. A Claude Code started at that root, or in an unbound
folder under it, would connect as that desk. costmo's appideas-marketing
root held none (read 2026-12-11). Not built: no machine is known to have one.
