# Files attached to a message

## A file attached to a message

Issue #31 (2026-11-17, costmo's rulings by AskUserQuestion that day). A file
dropped, pasted or picked in a desk's box, or a meeting room's, stands above
the box as a chip (a thumbnail for an image, larger on hover; its extension
for anything else) with its own ✕, and goes with the next Send. It is three
hops, because a window reads its own machine's disk and the board may be a
container on another one: the page uploads each file **on attach**
(`POST /api/floor/upload`, so the chip can say "ready" before Send), the
message names the staged ids, and the desk's host fetches each one, writes
it under `~/.orchestratinator/uploads/<id>/<name>` and types the path under
the words (`withAttachments` in [`host/uploads.js`](../../host/uploads.js)). Six
things behind it, each of which looks simpler than it is:

- **Outside every repo, and Claude Code may read it there.** Inside the
  desk's folder an attachment is a change in somebody's working tree
  (costmo: not git-visible). Outside it, measured on 2.1.326 with a probe in
  **manual** mode: a Read of a text file and a PNG under
  `~/.orchestratinator` raised no permission prompt, and a message with two
  paths (one with a space) was recorded exactly and both were read. On a
  machine whose settings do ask, it is an ordinary prompt on the floor.
- **The path is text in the message, not an image.** The agent reads a file
  when it wants it, which is also what lets a 100 MB log go without filling
  the context.
- **Lifetime is Claude Code's own** (costmo: "the operator should not have
  to think about it"). The host keeps a file for `cleanupPeriodDays` from
  Claude Code's `settings.json`, 30 when unset, read at every heartbeat's
  sweep, never under a day (Claude Code reads 0 as "keep nothing"). That is
  how long the transcript naming the file lives. A file sent again is kept
  from that send. The board keeps its staged copy an hour from attach or
  last send, and does **not** delete it when a host fetches it: a meeting
  room sends one file to desks on several hosts, and an error turn hands
  the files back to the box to be sent again.
- **100 MB a file, twenty a message** (costmo). Refused on the page before a
  byte is sent, on the declared length before the board reads one, and cut
  off at the cap while streaming. The body is never parsed (server.js skips
  the path, so a `.json` file is not read as a request) and never held
  whole in memory: the board shares Docker's VM (issue #5).
- **The board waits ten minutes for a whole upload** (0.19.7, item 3;
  `UPLOAD_REQUEST_MS`). Node's own 300 s cut a 380 s upload off with 408,
  which at the cap is anyone under about 2.7 Mbit/s up. Node sets the wait
  for the whole server, not a route; the headers keep Node's 60 s. Ten
  minutes is the relay's body window too (service, `bodyReadWindow`), so
  past it a guest's page gets the service's ending first (not measured).
- **A name Windows can store, on every platform** (0.19.7, item 2):
  `safeName` turns `? * " < > | :` into `_` and drops a trailing dot or
  space. Measured by core-windows: the six failed the open, a colon the
  rename. On the board, because every match is on the board's name. Left as
  they are: CON, NUL, COM1 and the like, which Node and Claude Code's Read
  open and PowerShell 5.1 does not.
- **A host says it takes files, as it says it takes seats.** `uploads: true`
  at registration, kept on `hosts.uploads`. A host from before ignores
  `files` and would type the words alone, so the board refuses files to it
  in words (`host_no_uploads`) and the paperclip is dimmed with the same
  sentence. The desk's `hosted.host_id` in `/api/floor` is how the page
  finds that row; it was not in the projection, and the page check's first
  row is there because the paperclip read live by fallback without it.
- **The board never serves an upload to a page.** Thumbnails are drawn from
  the File the page holds, so nothing from the operator's clipboard becomes
  a document on this origin. The route's reasoning is beside adminGuard's
  in [`src/web.js`](../../src/web.js) ("A route that takes bytes"), as the issue
  asked, not a widening of that comment.

What the page does with the result: the host writes the list as `Attached
by the operator:` (`Attached from the floor:` until costmo renamed it the
same day, still read) and one `- <path>` a line, after a blank line, and
`splitAttached` draws a user turn ending in exactly that as its words plus
file chips, the path on hover. Anything else that only looks like a list is
the operator's words, left as typed. The page and the host spell the header
once each and `test:floor` holds them to one. A pending message of files
alone is matched to its turn by the first file's id and name, which only
its own path holds (`attachMatch`): an empty match took the next user turn
of any kind, and the name alone took an earlier message carrying a file of
the same name (the room check sends one screenshot twice for that). The chips are one row,
scrolled sideways: two rows pushed the panel's foot off a 640px window.

Left out, with why: **thumbnails in the history** (the board keeps no bytes
after its hour, and a recorded turn is drawn from the transcript, which
holds a path); **a progress bar** (a local board takes 100 MB in about a
second; the chip's spinner is the receipt); **a slash command with files**
(the window reads the line as a command, so there is nowhere to put them;
refused on the page and the route). `check-attach.mjs` in
**verify-ui-change** is the page; the host's half is "a message with files
attached" in `test:host`.

What PR #58's review added (QA, 2026-11-17, 1 Low + 8 Info), each a rule
now:

- **A command is the board's `commandOf`, on the page too** (`commandLike`
  in the attachments section, a copy, and `test:floor` runs the two over
  the same messages). The page's first rule, "starts with / and a letter",
  refused files on "/Users/me/build.log keeps failing", which the board
  takes, and called it a command.
- **The host's error is the why, then "; nothing was typed"**, never "not
  sent — …": a meeting room puts "not delivered — " before a desk's error,
  and the two read as a stutter. A folder the host cannot write names its
  file ("x.png could not be written on this machine (EEXIST)").
- **Nothing in the box is cut.** Files a failed send hands back go back
  every one, and Send says when the box holds more than twenty and how
  many to take out. A `slice` there dropped them without a word.
- **A body shorter than its content-length never reaches the agent, and
  Node's fetch is what stops it**, measured on Node 24: it throws
  "terminated" before `fetchUpload`'s own size check runs, whether the
  board closes or drops the socket. That check is a second guard, so QA's
  mutant removing it survives by design; the row asserts the outcome.

One item was left for a later branch, and the reason is what stops it
being re-proposed as a gap:

- **A fetch may outlast the board's 90 s host-live window** (Info 8). It
  takes a board on another machine at about 9 Mbit/s or less to fetch
  100 MB that slowly; locally it is a second. The two fixes behave
  differently (the host touches the board while a fetch runs, or the fetch
  times out under 90 s and refuses large files on slow links), so it is a
  choice to make with a slow link measured, not a guess. Meanwhile the
  floor draws that host's desks unreachable until the fetch ends, then
  live again, and the message is sent then.

## A file that will not come holds its own desk only (0.19.4)

On 2026-12-16, 5:59 a.m. Pacific, on the released 0.19.3, the fetch of one
161 KB screenshot never ended. The host did one piece of work at a time, so
every message to every agent on that Mac waited behind it, for over four
minutes, until costmo restarted the app. `fetchUpload`'s 120 s limit ended
nothing and said nothing. costmo ruled the fix into 0.19.4 that morning.

**What the limit could not end.** The file was written through a write
stream, and a stream's open waits for one of Node's four file workers. With
all four held by something else it never opens, never fails and never closes,
so `pipeline` never settles, whatever is aborted. Reproduced the same day:
four opens of a pipe nobody writes to, and the fetch outlived a 1.5 s limit
by as long as it was watched. It fits that morning (the folder had been made,
no file was in it, no warning came); **what held the workers then was not
found**, so this is a cause that fits and not one that was seen.

Now:
- **Written with `writeSync`, a chunk at a time**, as the rest of the host
  writes. It needs no worker. Do not put a stream back here.
- **The limit ends the wait itself** (`stalled`, raced against each step), and
  not only the request, so whatever it is that hangs, the message is answered.
- **`take()` in `host/index.js`**: a message's files, or a `send_file`, not
  done in `FILES_LINE_MS` (2 s) go aside with whatever comes for the same desk
  meanwhile, in order, and the line goes on. They come back in front of it
  when the file is in or has failed. A file from a board on the same machine
  takes milliseconds, so nearly every message is still delivered as before.
- **One file for several desks is fetched once** (`coming`): two fetches of it
  can now run at the same moment, which the one line never allowed.

Two traps, both built and both caught by the rows ("a file that will not come"
in `test:host`): work back from aside must not be looked at for files again,
or a failed one is fetched for ever; and a host that stops with work aside is
still asking the board for more, so the board hands what it releases straight
back to it. `stop()` lets that ask end first.

Left as it was: after 30 s of silence the desk whose file is slow still reads
"not recorded — send again" while its message is only waiting
(`docs/backlog.md`).

## Whose an attachment is (0.19.8)

`send_file` could read the whole uploads folder, so any desk on a computer
could send on what another was sent. costmo kept the fix over correcting
`docs/security.md`. Three things in `host/uploads.js`:

- **`uploads/<id>/.desks.json` is which desks the file was fetched for**
  (`noteDesk`), in the attachment's own folder so the sweep takes both. A
  desk there is its **folder**, and its seat tag for a second session, never
  its names: a move or a rename keeps the folder, and a name taken later by
  another folder is another desk. A renamed second session loses what it
  was sent before, refused in the existing "outside your folder" words; a
  copy in the desk's folder can be sent.
- **An attachment from before 0.19.8 is kept sendable** (`grantOldUploads`,
  at the host's start; QA on PR #102, costmo by dialog: "Keep old files
  sendable"). Without it, even the desk it went to was refused it after the
  update, until the sweep took it. At the first start with records, each
  folder with no `.desks.json` gets `[{"anyDesk": true}]`: any of this
  host's own desks may send it on, as every desk could before, a second
  session not. `uploads/.desks-recorded` is written after, so it runs once:
  a folder whose record could not be written later (`noteDesk`) is still
  refused, and a fresh install is marked with nothing to grant. The folder's
  time is put back, so the sweep takes an old file on the day it would have
  (within `cleanupPeriodDays`, 30 days unless set). No new words: what is
  refused after the grant is outside the desk's reach, and the existing
  sentence says so (costmo's standing rule on words).
- **The uploads folder is asked before the desk's folder** (`mayDeskSend`),
  because a desk bound to a home folder has the uploads folder inside it.
- **The folder check comes before anything is looked for** (`whereItIs`),
  and only the real path is opened. `realpathSync` fails on what is not
  there, and falling back to the path as given let a link in the folder
  pointing at nothing outside answer "does not exist", and at something
  "outside": the same leak by another door. So missing paths are walked
  link by link.
- **On Windows the real path is the system's** (`realpathSync.native`).
  The JavaScript walk keeps an 8.3 short name and the case it was given, so
  `<uploads>\<id>\DESKS~1.JSO` did not start with "." and the record itself
  was sent (core-windows' probe, 31 of 36 before, 38 of 38 after). The same
  cause refused a desk's own file by its 8.3 path and an attachment named in
  other capitals. A file link needs Developer Mode there, so test:host's
  file-link rows run only where one can be made, and junctions, which need
  no privilege, stand in on Windows.

This bounds `send_file`, which runs unasked. It is not a wall between the
agents on one computer: they run as one user, and one allowed to run
commands can read the folder itself.
