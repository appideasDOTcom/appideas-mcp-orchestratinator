// Every line the board writes carries a UTC time (0.17.6, QA's 0.17.5
// carry-over). The desktop app keeps the board's output as board.log, and
// with no time on any line a relayed 403 that production logged at 21:41:58Z
// on release day could not be placed in it: the file says what was refused,
// never when. The host's lines have had their time since issue #5
// (host/log.js); this is the board's half, in the same shape.
//
// One place, not a time written into each line: the board writes from
// server.js, relay.js, auth.js, db.js's migrations, floor.js's checks and
// whatever its dependencies print, and a line added later would be untimed
// again. So server.js puts timeConsole() in front of the console once, before
// it opens the database, and every line after that is timed whoever wrote it.
import { format } from 'node:util';

// A line that opens with a tag ("[orchestratinator] ", "[db] ", "[floor] ").
const TAGGED = /^(\[[^\]\s]+\]) /;

/**
 * One call's words as the lines it writes, each timed in UTC.
 *
 * The time goes after the tag, as host/log.js puts it and for its reason:
 * what reads these anchors on the tag (`[orchestratinator] refused …`,
 * capture-a-burst's `event loop held`), and with the time in front no line
 * would start with its tag any more. A line with no tag (a dependency's, a
 * stack trace's continuation) is timed at its start. Every line of a message
 * gets one, so a stack trace is not a run of lines that belong to no moment.
 * Joined the way console.log joins its arguments (util.format), so a call
 * that used a format directive still reads as it did.
 */
export function stamp(args, now = new Date()) {
  const at = now.toISOString();
  return format(...args).split('\n').map((line) => {
    const m = TAGGED.exec(line);
    return m ? `${m[1]} ${at} ${line.slice(m[0].length)}` : `${at} ${line}`;
  }).join('\n');
}

const TIMED = Symbol.for('orchestratinator.timedConsole');

/** Time every line written through `con` from now on. Once: a second call changes nothing. */
export function timeConsole(con = console) {
  if (con[TIMED]) return;
  for (const k of ['log', 'info', 'warn', 'error', 'debug']) {
    const write = con[k].bind(con);
    con[k] = (...a) => write(stamp(a));
  }
  con[TIMED] = true;
}
