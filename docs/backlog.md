# Backlog

Things worth doing that nobody is doing yet. One entry per item; say what was
seen, not what was guessed, and note where it came from so the next person can
find the thread.

The backlog itself is `docs/.private/BACKLOG.md`: new items go there, not here. This file keeps the detail of core's open entries only; finished ones move to `docs/retired/`.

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

## Left from 0.18.6's review (PR #94), next round

- **The known red row in check-relayed** (QA has the reading).

## A re-take on 0.18.4 inside a repository made since can leave an entry at its root

Seen by desktop-dev's 0.18.5 git-root walk (2026-12-11, scratch gr185, real
Claude Code 2.1.341): on 0.18.4, a re-take of a desk whose folder a
repository had appeared above ran `claude mcp add` in the folder, and
Claude Code filed the entry under the repository's root (X-Agent naming
that desk). 0.18.5 no longer writes one, and Leave does not remove one
written before. A Claude Code started at that root, or in an unbound
folder under it, would connect as that desk. costmo's appideas-marketing
root held none (read 2026-12-11). Not built: no machine is known to have one.

## A Linux backend for the folder picker, for a source install's host

`host/dialog.js` has native folder dialogs for macOS and Windows (`host/dialog-win.ps1`, issue #28). The desktop app's host, Linux included since 0.18.2, asks the app for its own dialog (`ORCH_FOLDER_DIALOG=parent`). What is left is a host run from source on Linux with no app around it: it gets the page's in-page list until a backend is built and watched taking focus from the host's own service, or ruled out (issue #4).

