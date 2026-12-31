/* The floor — one room per channel, one desk per agent.
 *
 * A second view of the same server, for the people who have to operate this
 * system without having built it. The board answers "what is the state"; this
 * answers "who is stuck, and what do I do about it", which is the question that
 * was previously being answered by holding several chat windows and a dashboard
 * in one head at once.
 *
 * Deliberately its own file with its own poll loop rather than a mode inside
 * app.js: the board's render replaces its whole subtree on every tick, which is
 * fine for cards and fatal for a room you are meant to watch things move across.
 *
 * Two rules the drawing follows, because the metaphor can lie in ways a table
 * cannot:
 *   - Nothing moves to show a message being delivered (costmo, 2026-12-26:
 *     "remove any attempt to animate message delivery"). Envelopes used to fly
 *     between desks from the activity feed; they showed a couple of dozen times
 *     in several months, and cost a request every poll. A desk's mail count and
 *     its state say what arrived.
 *   - A desk never claims to know more than the server does. "Waiting" appears
 *     only where Claude Code said it was waiting; a quiet desk is drawn quiet,
 *     not guessed at.
 */
(() => {
  const $ = (id) => document.getElementById(id);
  const SVG = 'http://www.w3.org/2000/svg';

  const POLL_MS = 2000;
  /* A poll the board has not answered in this long is given up on, and the
     next one runs (task 264). Without a limit one request held open stayed
     pending for as long as the connection did — measured behind a forwarder
     that kept the browser's connection across a board's restart, and the
     live board's own `slow GET /api/state 46764ms` under memory pressure.
     About three periods of app.js's 2.5 s poll, against 7–35 ms normally.
     The same number as app.js's POLL_TIMEOUT_MS: the two scripts share no
     module, and the board's dot is app.js's. */
  const POLL_TIMEOUT_MS = 8000;
  /* How long a question may be "being read" before the panel stops waiting for
     the host and offers the ordinary buttons instead. Reading walks the window's
     tabs, which is a second or two; this is generous against that. */
  const READ_GIVE_UP_MS = 12_000;
  /* The other half of the same wait. Submitting is not a POST that finishes: the
     host has to walk back to the first tab, press a key per choice, type any free
     text, tab to Submit and then press the confirmation until the window takes it
     — measured at twenty-one keystrokes for two questions. For that whole time the
     form sat there looking unpressed, which is what invites a second click.

     Generous against the host's own pace (a step is ~120ms, plus up to three
     confirm presses ~900ms apart). What it bounds is only the spinner: by the
     time this runs the prompt has been deleted server-side, so there is no form
     to put back and nothing to re-answer. A host that genuinely fails says so
     through an error event, which raises its own alert — this deadline is just
     what stops a silent one from turning for ever. */
  const ANSWER_SEND_MS = 25_000;
  /**
   * How long a form somebody has begun stays up when its question is missing
   * just after the board came back (0.19.5, QA's ruling on task 568). A board
   * back from a restart is read as back at its host's first word, and the
   * question is listed a moment later: 0 to 132 ms for the owner's host,
   * mostly 0.4 to 2.7 s and twice 8 and 16 s for a guest's (QA's
   * question-gap.mjs). A poll in between took the form down and drew it again
   * empty. Ending `starting` at the host's registration instead would bring
   * back 0.17.6's long freeze and does nothing for guests.
   */
  const BEGUN_KEEP_MS = 20_000;
  /* A desk's Sign in waits on a person in a browser on the host's machine. The
     host gives the page 15 minutes (SIGNIN_TIMEOUT_MS in host/auth.js); past
     that the box is the button again. A sign-in that failed says so in the
     conversation in the host's words, so after SIGNIN_AGAIN_MS the button
     stands beside the wait, to press again. */
  const SIGNIN_WAIT_MS = 15 * 60_000;
  const SIGNIN_AGAIN_MS = 20_000;
  /* Moving a conversation between apps is the host's work, not the POST's. It
     closes a tmux window and opens the editor, or opens a window and waits for
     Claude Code to come up — up to READY_TIMEOUT_MS (45s) on the host — and the
     board only hears about it when the desk's holder changes, a second or more
     later. Until then the link had nothing to show for having been clicked, so
     it got clicked again. This is the deadline after which the spinner gives up
     and says what it saw, rather than turning forever; comfortably past the
     host's own timeout so a slow open is a slow open and not a lie. */
  const MOVE_MS = 90_000;
  // How long a desk's host must owe it no reopen before a Resume behind one reads where it is (the board's RESUME_SETTLE_MS).
  const MEET_SETTLE_MS = 3000;
  // How long a refused attach keeps its sentence on screen. Longer than a
  // flash, because that sentence usually carries the command the person now has
  // to type somewhere else, and it should not vanish while they read it.
  const TMUX_NOTE_MS = 25_000;
  // How long to wait for a terminal to turn up before saying it did not. Well
  // past a cold iTerm start; the spinner normally ends in about a second, when
  // the host's next watch tick reports the new client.
  const ATTACH_MS = 20_000;
  /* The links' labels, here as well as in the markup, because the spinner takes
     one over and something has to put it back. */
  const LINK_LABEL = { openhere: 'Open on the floor', handback: 'Open in VS Code', attach: 'Open in tmux', claude: 'Open in Claude', sessions: 'Sessions' };
  /* Which seat each link is asking for. That seat arriving is what "done" means
     — the POST returning only means the host has been told. Note this is not
     the same as the link going away: handback stays offered while the editor
     has it, so a spinner keyed to its own visibility would never stop. */
  const LINK_SEAT = { openhere: 'floor', handback: 'editor' };
  /* The "Open in…" menu (0.18.6): what each item reads under the trigger,
     which already says "Open in…". The floor's item names the place a desk's
     own Claude Code runs, the reverse of the other two. */
  const OPEN_IN_ITEM = { openhere: 'The floor', handback: 'VS Code', claude: 'Claude' };
  const OPEN_IN_HTML = 'Open in… <svg class="openinChev" viewBox="0 0 10 6" aria-hidden="true"><path d="M1 1l4 4 4-4"/></svg>';
  const COLS = 3;
  const PAD = 28;
  /* The header band behind the channel name and the stat line under it. HEAD_H,
     which is what actually pushes the desks down, is derived from this further
     down — it has to clear a speech bubble as well as the band. */
  const HEAD_BAND = 60;
  /* The bulk-selection toolbar (issue #23): a band of its own under the
     header while a room is selecting, rather than a takeover of the header's
     second line. That line is the board's channel stats, and an operator
     choosing which desks to act on is the one reading it most. The desks move
     down to clear the band for as long as it is there; floorPlan carries
     the offset. */
  // Three rows since 0.17.15 (site-designer's spec): the desks' mail, the
  // desks' sessions, and the line of what the last action did. Fixed rows,
  // so no chip's place depends on a count or the width.
  const SEL_BAND = 79;
  /* The line a room keeps once selection has closed itself, when an action
     did not reach a desk (missedNote): one row of text under the header.
     Carried the way the toolbar's band is, so the desks clear it. */
  const MISS_BAND = 24;
  const DESK_W = 168;
  const GAP = 30;
  /* One width for every floor: a full row of desks, whatever the room holds.
     ROOM_MAX_W is that same width on screen — the 1.25 was the ceiling a room
     was allowed to stretch to, and pinning it makes every floor render the size
     a full one always did rather than shrinking them all to fit the narrowest. */
  const ROOM_W = PAD * 2 + COLS * DESK_W + (COLS - 1) * GAP;   // 620
  const ROOM_MAX_W = Math.round(ROOM_W * 1.25);                // 775
  /* Bubble sizing. These three numbers are related and have to stay that way:
     a character budget picked independently of the box width is how you get a
     sentence painted straight across the desk next door. Everything is derived
     from BUBBLE_W and the font size the stylesheet uses. */
  const BUBBLE_W = 158;          // hard ceiling, a shade under DESK_W + GAP
  const CHAR_W = 5.4;            // ≈ average advance at the 10.5px bubble font
  const BUBBLE_LINES = 2;
  const BUBBLE_LINE = 13;        // line box, a shade over the 10.5px font
  /* Box edge to the text, and the same figure top and bottom. It was not: the
     height was `lines * 13 + 8` against a first baseline of 17, which works out
     to about 7 above the text and well under 1 below it, so every bubble sat
     high in its own box. Both margins now come from this one number. */
  const BUBBLE_PAD = 8;
  const BUBBLE_LIFT = 4;         // bubble's bottom edge to the desk origin
  /* The text's own box at the bubble font, as the browser reports it: ascent
     above the baseline, descent below, both constant per line whatever the words
     are. Measured, not assumed — the first attempt derived the baseline from
     half the leading plus a guessed ascent and produced 7.2 above the text
     against 9.0 below, which is the same lopsidedness BUBBLE_PAD exists to fix.
     With these, both margins are BUBBLE_PAD by arithmetic rather than by luck. */
  /* What a desk says between hearing something and answering it. Ellipsis
     rather than three dots so it cannot be mistaken for the thought trail. */
  const THINKING = 'Thinking…';
  const BUBBLE_ASCENT = 10.4;
  const BUBBLE_DESCENT = 2.4;
  /** How tall a bubble holding n lines is: the text's box, plus BUBBLE_PAD both sides. */
  function bubbleHeight(n) {
    return BUBBLE_PAD * 2 + BUBBLE_ASCENT + BUBBLE_DESCENT + (n - 1) * BUBBLE_LINE;
  }
  const PER_LINE = Math.floor((BUBBLE_W - 16) / CHAR_W);

  /* The desk front is the sign, and the tray of counts sits under the plate.

     The counter carries one thing: what this agent last said it was doing. It
     turns when that changes and at no other time — a bus blind rolls when the
     route changes, not on a clock.

     That is the whole point, and it was worth rebuilding to get: motion here
     MEANS something. An earlier version cycled through three cards every few
     seconds, which looked alive and told you nothing — every desk was always
     moving, so a desk that had just changed looked exactly like one that had
     not. Now a blind that turns is a status that changed, catchable from
     across the room, and a still floor is a floor where nothing has happened.
     It also leaves the `!` badge as the only other thing that moves, which is
     the one thing that must never be missed.

     Everything else the board shows about an agent — presence, last action,
     the counts, when a status stops being believable — lives in the popover
     off the nameplate, because it is reference material rather than news.

     Putting the sign on the counter rather than in a panel below the nameplate
     costs no height at all: the slab was already drawn there, and it grows
     downward, so it occludes no more of the person than before. */
  const SIGN_LINE = 12;
  const SIGN_LINES = 3;
  // The desk is a frame around the sign, and the frame is the same thickness on
  // all four sides. An even border is most of what makes a panel read as a sign
  // mounted on something rather than as text lying on a slab — uneven margins
  // read as an accident of layout, which is exactly what they were.
  const FRAME = 7;
  const SIGN_PAD = 6;                       // sign edge to the words
  const FACE_W = 150;
  const FACE_X = (DESK_W - FACE_W) / 2;
  const FACE_Y = 62;
  const SIGN_W = FACE_W - FRAME * 2;
  const SIGN_H = SIGN_LINES * SIGN_LINE + SIGN_PAD * 2;
  const FACE_H = SIGN_H + FRAME * 2;
  const SIGN_CHARS = Math.floor((SIGN_W - SIGN_PAD * 2) / CHAR_W);

  // The stitch: the seam between two messages on one blind. Real roller blinds
  // are a loop of fabric joined at a seam, and the seam is what you actually
  // catch out of the corner of your eye — the words are too small to register
  // at that distance, a thick bar sweeping past is not.
  const BAR_H = 6;
  const CARD_STEP = SIGN_H + BAR_H;

  const PLATE_Y = FACE_Y + FACE_H + 14;     // nameplate, below the counter
  const PILL_H = 17;
  const PILL_Y = PLATE_Y + 23;
  // The hidden desks' pills under a storey (#20): air above the row, and
  // between rows when the names wrap.
  const PILL_ROW_GAP = 10;
  // How long a just-changed sign keeps the old card on the strip. Covers the
  // CSS transition with margin, so a room rebuilt mid-turn still shows the
  // roll rather than snapping to the new card.
  const ROLL_SETTLE_MS = 900;

  /** How far a desk draws below its origin: counter, nameplate, pill tray. */
  const DESK_BELOW = PILL_Y + PILL_H + 4;

  // Row pitch has to clear both what a desk draws below its origin and the
  // bubble the next row down hangs above its own, or a second-row desk with two
  // lines of speech lands on the tray of the desk above it.
  //
  // Derived rather than a constant because it stopped being safe as a constant:
  // it was 150 when a desk drew 126 below the origin, and the sign moving onto
  // the counter pushed that past 150 without anything on screen saying so — the
  // second row simply had no bubble on the day. Tie it to the two numbers it
  // actually depends on and it cannot drift again.
  const BUBBLE_ABOVE = bubbleHeight(BUBBLE_LINES) + BUBBLE_LIFT;
  const DESK_H = DESK_BELOW + BUBBLE_ABOVE - GAP + 8;

  /* How far the first row of desks sits below the top of the room.
     Derived for exactly the reason DESK_H above is. It was a hand-picked 52,
     commented "clears a two-line bubble hanging above the first row" — and it
     did, until the header grew a second line for the board's stat line and the
     bubble was back inside the band with nothing on screen saying the constant
     had stopped being true. Tied to the band and the bubble, it cannot drift
     again: whatever the header comes to hold, the desks move to clear it. */
  /* Where the avatar sits in its cell. A constant because the bell is now
     positioned from it: the same 66 written in two places would drift the first
     time the figure moved. */
  const PERSON_X = 66;
  const PERSON_Y = 22;

  const HEAD_AIR = 6;                    // band to bubble, so they never just touch
  const HEAD_H = HEAD_BAND + HEAD_AIR + BUBBLE_ABOVE - PAD;

  /* The desk's monitor.
     ---------------------
     36 x 20 units of glass, which is about 45 x 25 CSS pixels — far too small to
     read, and meant to be. Commands used to be the bubble's job, where they were
     legible and mostly noise: an operator does not need to read `Bash: grep -rn
     ...` off a desk when the chat panel behind it has the whole thing. What they
     do want from across the room is to see that something is happening. So the
     commands moved here, where being illegible is the point.

     Every number below is screen-local — the glass is a nested <svg>, so (0,0)
     is its top-left corner and anything past its edges is clipped away. */
  /** The hourglass's two sides (site-designer, handoff/figure/hourglass.svg). */
  const HOURGLASS_GLASS = 'M1.6 1.6V3.2C1.6 5.2 4.2 6.2 4.2 7C4.2 7.8 1.6 8.8 1.6 10.8V12.4M8.4 1.6V3.2C8.4 5.2 5.8 6.2 5.8 7C5.8 7.8 8.4 8.8 8.4 10.8V12.4';
  /** The same hourglass as a mark in a line of words (a meeting room's
   *  participant row), in the text's own colour. */
  const HOURGLASS_MARK = `<svg class="m-hg" viewBox="0 0 10 14" width="8" height="11" aria-hidden="true"><rect x="0" y="0" width="10" height="1.6" rx="0.5"/><rect x="0" y="12.4" width="10" height="1.6" rx="0.5"/><path d="${HOURGLASS_GLASS}" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/><path d="M2.6 12.4C2.8 11 4.2 10.2 5 10.2C5.8 10.2 7.2 11 7.4 12.4Z"/></svg>`;
  const SCREEN_X = 103;
  // The glass centred in the monitor (36 + 28): 40 to 60. At 39 the hourglass,
  // centred on the glass, sat a unit high on the monitor (costmo, 2026-12-04,
  // "a little too close to the top"; site-designer's fix, the tablet's too).
  const SCREEN_Y = 40;
  const SCREEN_W = 36;
  const SCREEN_H = 20;
  const SCREEN_LINES = 4;
  const SCREEN_PAD = 1.4;
  const SCREEN_LINE = (SCREEN_H - SCREEN_PAD * 2) / SCREEN_LINES;
  const SCREEN_ASCENT = 3.1;     // baseline inside a line box at the screen font
  /* How much of a command gets typed. About 16 characters fit across the glass,
     so the tail of this runs off the right edge and is clipped — which is what a
     terminal actually looks like, and is why the budget is bigger than the glass
     rather than trimmed to it. */
  const SCREEN_CHARS = 22;
  const SCREEN_TICK_MS = 45;     // one character per tick: ~1s to type a line

  /* The service bell.
     -----------------
     Sits on the desk opposite the monitor and nudges the agent when clicked —
     the same word the board's dialog types, sent to the same endpoint, so the
     two ways of nudging cannot come to mean different things.

     Where it goes is not a free choice. The avatar owns x 46–86 at the
     shoulders and the monitor owns x 100–142, so the bell has the strip left of
     x 46 and nothing else. It sits centred in that strip at x 23, spanning
     15.6–30.4, with the widest arc reaching x 33.3 — clear of the shoulders,
     and clear of the desk's own edge, which it looked ready to fall off when it
     was set against it. */
  /* The dome is a third of the avatar's shoulders, and every other part is a
     ratio of the dome, so "in proportion" is arithmetic rather than five
     numbers that have to be kept in step by hand. A real service bell is far
     smaller than this against a person — but scaled honestly it stops being a
     recognisable object at floor zoom, and this is the size at which it still
     reads as a bell. It used to stand as tall as the monitor, which is what
     made it look wrong. */
  const BODY_R = 20;             // half the avatar body path's width at the shoulders
  const DOME_R = BODY_R * 0.33;
  const BASE_W = DOME_R * 2.23;
  const BASE_H = DOME_R * 0.46;
  const POST_W = DOME_R * 0.2;
  const POST_H = DOME_R * 0.54;
  const KNOB_RX = DOME_R * 0.37;
  const KNOB_RY = DOME_R * 0.18;
  const BELL_FOOT = 64;          // base sits on the same line as the monitor's foot
  const DOME_TOP = BELL_FOOT - BASE_H - DOME_R;
  const POST_TOP = DOME_TOP - POST_H;
  /* Centred in the gap between the desk's edge and the avatar's shoulders,
     rather than measured from either one. The person is drawn at PERSON_X and
     is BODY_R wide either side, so the free strip is 0 to PERSON_X - BODY_R and
     the bell sits in the middle of it. */
  const BELL_CX = Math.round((PERSON_X - BODY_R) / 2);
  /* Sound. Three arcs a side, struck from just below the plunger, because that
     is where the noise comes from and an arc centred lower reads as a shadow.
     The angles keep the arcs off the vertical — a bar straight up the middle
     looks like an antenna, not a ring.

     They are shorter and lower than they first were, and the reason is the
     thought-dot trail: it runs from the bubble's bottom-left diagonally down to
     the head, through exactly this corner, and the first cut had the middle dot
     sitting on the outer right arc with no gap at all. A working agent being
     nudged is not a rare case, so the two have to share the corner. These
     numbers put the outer arc's top at y 28.6 against a trail that bottoms out
     at 18.7 with the narrowest bubble — the case that brings the dots lowest
     and furthest right, and so the one to measure against. Change any of them
     and check that gap again. */
  const RING_CY = POST_TOP + 2;
  /* Sound is not part of the object, so it is proportional to the bell rather
     than strictly to scale: at strict scale the arcs are under 5 units across
     and stop registering as anything at floor zoom. */
  const RING_R = DOME_R * 0.85;  // the innermost arc
  const RING_GAP = DOME_R * 0.42;
  const RINGS = 3;
  const RING_A0 = 38;            // degrees from vertical: where each arc starts
  const RING_A1 = 68;            // and ends

  /* The stop sign's octagon, as a points list on a unit circle (0..2 across),
     so whatever draws it decides how big it is.

     It lives in the chat panel rather than on the desk. Stopping is something
     you do while reading what an agent is writing, not something you reach for
     across a room — and a dim octagon on every desk was standing clutter bought
     for a rare action. The shape still carries the whole message, so it is
     drawn the same way: flat top, not vertex up, because the flat edge is most
     of what makes an octagon read as a road sign rather than a gem. */
  /* The saved-prompts glyph: a caret and an underscore in a rounded box, which
     is Bootstrap's `terminal`. Drawn rather than imported — this page loads no
     icon font, and pulling one in for a single mark is a page-weight bill for
     one glyph. */
  const PROMPT_GLYPH =
    '<rect x="0.12" y="0.28" width="1.76" height="1.44" rx="0.28" />' +
    '<polyline points="0.52,0.78 0.84,1.0 0.52,1.22" />' +
    '<line x1="1.02" y1="1.26" x2="1.46" y2="1.26" />';

  /* The octagon circumscribes the unit box rather than being inscribed in it:
     dividing by cos(22.5°) pushes the flat top and bottom out to y=0 and y=2,
     so the shape's edges are the viewBox's edges. That is what lets CSS set the
     mark's height and get the mark, not the mark plus a margin — an inscribed
     octagon in a 2×2 box is 92% of the height it is given, which read on the
     page as a sign two pixels short of the button beside it. */
  const STOP_PTS = Array.from({ length: 8 }, (_, k) => {
    const a = (Math.PI / 8) + (k * Math.PI) / 4;
    const r = 1 / Math.cos(Math.PI / 8);
    return `${(1 + r * Math.cos(a)).toFixed(3)},${(1 + r * Math.sin(a)).toFixed(3)}`;
  }).join(' ');

  /* Each glyph's viewBox is its own ink, so `height` in CSS means the height of
     the shape. They are not the same proportion — a regular octagon is square,
     a terminal box is wider than it is tall — and they used to share a 2×2 box,
     which sized the *boxes* alike and so the marks inside them differently.
     Cropped to the ink, one height in the row governs both and each takes the
     width that height gives it. PROMPT_BOX is the rect above, exactly. */
  const STOP_BOX = '0 0 2 2';
  const PROMPT_BOX = '0.12 0.28 1.76 1.44';

  /**
   * How long a sent message may sit unrecorded before it says so.
   *
   * Only ever applied to a message nothing has vouched for. A desk that is
   * working takes your message and reads it at its next step, and the host says
   * so — see `ui.delivery` — so the clock has nothing to do with those: it used
   * to tell somebody to send again while the window was holding the message,
   * about to answer it. This is now the deadline for silence alone.
   */
  const SENDING_GRACE_MS = 30_000;

  const ui = {
    on: false,
    open: null,          // { channel, agent } whose chat panel is showing
    turns: [],
    sending: [],         // messages accepted but not yet seen in the conversation
    attach: new Map(),   // the box's attachments (issue #31): attachKey() -> chips
    delivery: null,      // { state, text, held } — a message the window has but has not read
    earlier: [],         // the notes that one took the place of, still standing (standingNotes)
    // The chat box's height (issue #13): what fitBox last drew it from, a
    // press on it in progress, and heights for desks with no session.
    boxSig: null,
    boxPress: null,      // { el, before } between a pointerdown on the box and its release
    boxLoose: new Map(), // `${channel}|${agent}` -> px, for a desk with no session to file it under
    // A narrow popout's desk gives way to the box (#43 follow-up): the
    // height the box was last drawn at, which popLayout leaves room for, and
    // how much shorter the desk can still be drawn, which fitBox may take.
    boxDrawn: null,
    popFree: null,       // the box's room without that slack, as fitBox last read it
    popSlack: 0,

    sinceTurn: 0,
    roomsSig: null,      // last drawn room signature, so a tick that changes nothing redraws nothing
    pickSig: null,
    floorFilter: null,   // a channel name, or null for every floor stacked
    floorTab: false,     // this page is a floor tab, not a popout or a meeting room: it keeps its floor in its address
    floorNames: null,    // the floors in the building at the last draw, for the title in the board view
    panelFor: null,      // which desk the panel skeleton was built for
    renderedTurn: 0,     // highest turn id already in the panel
    stick: true,         // auto-scroll follows only while the reader is at the bottom
    stream: null,        // EventSource for the open desk, if the browser has one
    partial: '',         // the reply being streamed to the open desk right now
    filterWas: null,     // the session the panel was last scoped to
    reading: null,       // a past conversation open to read in the panel — see readingShell
    timer: null,
    // What each desk's sign last said, kept outside the DOM because the DOM is
    // rebuilt wholesale and would otherwise forget the previous message — and
    // the previous message is the only thing that makes a turn possible.
    sign: new Map(),
    details: null,       // { channel, agent } whose nameplate popover is open
    // How far each storey is scrolled, in whole desks, keyed by channel.
    // Outside the DOM because rooms are rebuilt wholesale — the scroll
    // position has to outlive the nodes that were showing it.
    scroll: {},
    // What each desk's monitor is part-way through typing, keyed by desk. Kept
    // out of the DOM for the same reason `sign` is: rooms are rebuilt wholesale
    // on every poll that changes anything, and a half-typed line living in a
    // text node would be thrown away several times a second.
    screens: new Map(),
    typer: null,         // the interval driving all of them
    // When each desk's bell was struck, keyed by desk. Out of the DOM for the
    // third time and the same reason: the ring lasts 1.33s and rooms rebuild
    // every 2, so a ring living in a class on a node would be thrown away
    // mid-peal about half the time. It is also what rejects a second click —
    // the timestamp outlives the node, so the guard does too.
    rings: new Map(),
    // Bulk selection (issue #23), keyed by channel. A room is selecting while
    // it has an entry in `select`, and the Set is the desks checked on it.
    // Outside the DOM for the bell's reason: a working floor rebuilds every
    // room most ticks, and a check that lived on the node would be gone at
    // the next one. `bulk` is what the last action of each kind did, desk by
    // desk — kept past the end of selecting, because a nudge still in line
    // is what the chat panel's pending bubble reads (bulkWait), and a desk
    // an action did not reach is said on the room until it is dismissed
    // (missedNote).
    select: new Map(),
    bulk: new Map(),
    // A seat change in flight: { channel, agent, act, since }. Outside the DOM
    // for the usual reason and one more — the panel skeleton is rebuilt when
    // you switch desks, and a spinner has to outlive both the poll that redraws
    // it and a trip to another desk and back.
    moving: null,
    // Why the last attach was refused: { channel, agent, text, since }. Out
    // here rather than written to the node, because renderPanel runs every poll
    // and would wipe a message written straight into the DOM within two seconds.
    tmuxNote: null,
    // An attach in flight: { channel, agent, since, from }. `from` is the
    // attached-terminal count at click time — the number a new terminal has to
    // beat — because "a client is attached" is already true whenever you are
    // watching, and only a *rise* means this click did something.
    attaching: null,
    // The saved-prompt picker: { rect } while its menu is open, anchored to
    // where the button was at click time — the same trick the nameplate popover
    // uses, and for the same reason.
    prompts: null,
    openIn: null,        // { channel, agent } whose "Open in…" menu is open (0.18.6)
    // The library itself, kept between openings so the menu draws immediately
    // rather than after a round trip. Re-read every time it is opened, because
    // the manager may have changed it since.
    promptList: [],
    // Popouts (issue #19). In a popout, `popout` is the desk it shows, and
    // follows that desk to another floor; on the floor it is null. `outs` is
    // the floor's record of which desks are out, by desk key, from what the
    // popouts themselves say (see "popouts: the windows"); `popWins` the
    // windows this page opened or was handed, for bringing one to the front.
    // `fate` is what a popout last read of its desk (deskFate), and `mem`
    // which folder on which host it last saw the desk bound to — what a move
    // is followed by.
    popout: null,
    outs: new Map(),
    popWins: new Map(),
    // Meetings the floor's End meeting was pressed for, by room id, with
    // when: the placard reads "Ending…" until the desks are back.
    meetEnding: new Map(),
    // Kept meetings this page has opened a room for already (keepHeld): once each.
    heldTried: new Set(),
    // Desks a room window in this browser let go of a moment ago, by
    // `channel|agent` → { meeting, at } (0.16.3; keepHeld).
    leftHere: new Map(),
    fate: null,
    mem: null,
    lastDesk: null,      // the popout's desk as last read, for a header after it is gone
    ended: null,         // a popout re-attached: { open }, and saying where the chat went
    // A meeting room's window (issue #44): its id, floor, participants,
    // messages and notes — see "meeting rooms: the window". Null everywhere
    // else, the floor and a popout included.
    meeting: null,
    // Answers on their way to a window, by desk (`channel|agent`): what the
    // prompt box shows a spinner for until the desk gains a turn.
    answering: new Map(),
    // Requests this page answered (0.17.5), so its own answer is never said
    // back to it as "Answered by", and the name of whoever beat it to one.
    answeredHere: new Set(),
    answeredFirst: new Map(),
    // A desk's Sign in pressed, by `channel|agent`: when, so the box shows
    // the browser waiting instead of the button (drawAlert).
    signingIn: new Map(),
  };

  let floor = { channels: [], queue: [], totals: {}, cast: [] };
  let floorRead = false;   // an /api/floor has answered at least once (loadTurns)
  // What this window reports to the desktop app (window attention, below):
  // the report, its version and the next() calls waiting on a change.
  const attn = { version: 0, sig: null, report: null, waiters: [], nudging: null };

  /* ---------- small helpers ---------- */

  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const clip = (s, n) => {
    const t = String(s ?? '').replace(/\s+/g, ' ').trim();
    return t.length > n ? `${t.slice(0, n)}…` : t;
  };

  function ago(iso) {
    if (!iso) return '';
    const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.round(s / 60)}m`;
    return `${Math.round(s / 3600)}h`;
  }

  /**
   * Break a line into at most `max` lines of `per` characters, on word breaks
   * where one exists. Returns the lines, with an ellipsis on the last if there
   * was more — a bubble that silently drops the rest of a sentence reads as if
   * that was all the agent said.
   */
  function wrap(text, per, max) {
    const words = String(text ?? '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    const lines = [];
    let line = '';
    // Count what actually landed rather than measure the result. Measuring it
    // meant stripping a trailing ellipsis to see how much was real text — which
    // is right for one this function added and wrong for one the agent typed,
    // so any message ending in … was read as truncated and got a second one.
    let placed = 0;
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (next.length <= per) { line = next; continue; }
      if (line) { lines.push(line); placed += line.split(' ').length; }
      // A single word longer than the line gets cut rather than widening the box.
      line = w.length > per ? `${w.slice(0, per - 1)}…` : w;
      if (lines.length === max) break;
    }
    if (line && lines.length < max) { lines.push(line); placed += line.split(' ').length; }
    if (placed < words.length && lines.length) {
      const last = lines[lines.length - 1];
      lines[lines.length - 1] = last.length >= per ? `${last.slice(0, per - 1)}…` : `${last}…`;
    }
    return lines;
  }

  function el(tag, attrs = {}, children = []) {
    const n = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== null && v !== undefined) n.setAttribute(k, String(v));
    }
    for (const c of [].concat(children)) if (c) n.appendChild(c);
    return n;
  }

  /**
   * What one desk's sign currently says.
   *
   * The detail line if the agent gave one, because that is the whole point of
   * it bothering to call `set_status`; the label it filed that under
   * otherwise. Deliberately carries no age: an age ticks, and a sign that
   * turned every minute because a number moved would destroy the only thing
   * that makes this sign readable — that it turns when something happened.
   * The age lives in the popover, where it can tick harmlessly.
   */
  function signCard(d) {
    const b = d.board;
    if (!b?.state) return null;
    let text = b.state.detail || b.state.label;
    // A derived "idle" over a desk running a job it waits on (0.17.6,
    // site-designer on the first shots: "idle" over a turning hourglass is
    // the "is this room done?" confusion costmo described). Only a derived
    // one: what an agent reported about itself is its own word. "running",
    // not "waiting": on this sign "waiting" is mail. No age, the sign's rule.
    const w = b.state.source !== 'reported' && /^idle\b/.test(String(text ?? '')) ? deskWaiting(d) : null;
    if (w) text = `running \u2014 ${w.label ?? (w.kind === 'background' ? 'a background job' : 'a command')}`;
    if (!text) return null;
    const lines = wrap(text, SIGN_CHARS, SIGN_LINES);
    if (!lines.length) return null;
    return { kind: b.state.source === 'reported' ? 'state' : 'derived', text, lines };
  }

  const rollKey = (channel, agent) => `${channel}|${agent}`;

  const clock = (t) => {
    if (!t) return '';
    const d = new Date(t);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  /**
   * The nameplate popover: everything the board says about this agent that the
   * counter deliberately does not.
   *
   * The split is news versus reference. The sign carries the one fact that
   * changes and is worth catching from across the room; this carries the rest —
   * how we are hearing from the agent, when its claim about itself stops being
   * believable, what it is holding. None of it is worth a desk turning for, and
   * all of it is worth being one click away.
   */
  function detailsHtml(d, channel) {
    const b = d.board;
    const bits = [];
    // In a meeting room, nothing from Open conversation down can be pressed
    // (costmo, 2026-11-16): the desk's chat and its controls are the room's
    // window's while it is there, and each of these would act on the desk
    // from behind the room's back. One reason, said once under the buttons.
    // Hide desk's own reason in a meeting (a desk in a meeting stands in its
    // box, hideRefusal) is part of that one reason now, with what becomes
    // of a desk that was hidden before it joined: two paragraphs that both
    // begin "In a meeting" under four dimmed buttons said the same thing
    // twice. hideRefusal is still what a bulk Hide is refused with.
    const meetWhy = cardRefusal(!!meetBoxOf(channel, d.agent), !!d.hidden);
    const theirs = d.mine === false;
    const hideWhy = null;
    const moveWhy = meetWhy ? null : moveBlockedWords(d, floor.hosts ?? []);
    const leaveWhy = meetWhy ? null : leaveBlockedWords(d, floor.hosts ?? []);
    const off = meetWhy ? ' disabled' : '';
    const row = (k, v, cls = '') =>
      bits.push(`<div class="dp-row"><span class="dp-k">${esc(k)}</span><span class="dp-v ${cls}">${v}</span></div>`);

    if (!b) {
      row('board', '<span class="dp-none">this desk has never called an MCP tool</span>');
    } else {
      // Two different presences, named so nobody has to guess which is which.
      row('mcp', `${esc(b.presence)}${b.sessions > 1 ? ` ×${b.sessions}` : ''}` +
        (b.last_seen ? ` <span class="dp-dim">· seen ${esc(ago(b.last_seen))}</span>` : ''));

      if (b.state.source === 'reported') {
        row('status', `${esc(b.state.label)} <span class="dp-dim">· said ${esc(ago(b.reported_at))} ago</span>`);
        // The one fact the sign cannot show: when to stop believing it.
        if (b.reported_expires_at) {
          row('believed until', `<span class="dp-dim">${esc(clock(b.reported_expires_at))}</span>`);
        }
      } else {
        row('status', `${esc(b.state.label)} <span class="dp-dim">· derived</span>`);
        row('', '<span class="dp-none">nothing self-reported — read off the task board</span>');
      }
      if (b.state.detail) row('detail', `<span class="dp-detail">${esc(b.state.detail)}</span>`);
      if (b.last_action) row('last call', `${esc(b.last_action)} <span class="dp-dim">· ${esc(ago(b.last_action_at))} ago</span>`);

      const counts = [];
      if (b.unread) counts.push(`✉ ${b.unread} unread`);
      if (b.assigned_open) counts.push(`☰ ${b.assigned_open} assigned`);
      if (b.claimed_tasks?.length) counts.push(`☑ ${b.claimed_tasks.length} claimed`);
      row('holding', counts.length ? esc(counts.join('  ·  ')) : '<span class="dp-none">nothing</span>');
    }

    const s = d.session ?? {};
    const where = d.hosted
      ? (d.hosted.live ? `hosted on ${d.hosted.host}` : d.hosted.refused ? `host ${d.hosted.host} refused` : `host ${d.hosted.host} offline`)
      : d.live ? 'reporting' : d.reporting ? 'away' : 'never reported';
    row('window', `${esc(s.window ?? d.hosted?.window ?? '—')} <span class="dp-dim">· ${esc(where)}</span>`);
    if (s.git_branch) row('branch', `<span class="dp-dim">${esc(s.git_branch)}</span>`);

    // A button, not a sentence. The sentence said "click the desk", which became
    // the wrong instruction the moment the desk started opening this card — and
    // was ambiguous even before that, because "the desk" means the counter to a
    // reader and the whole cell to this file.
    // Name, then the id under it, then the way in. Stacked rather than laid out
    // across one line: a hover-only pencil beside the name was discoverable
    // only by people who already knew it was there, and this card is the first
    // thing an operator opens when they want to know who a desk is.
    return `<div class="dp-head">` +
      `<strong>${esc(plateName(d))}</strong>` +
      `<span class="dp-dim mono">${esc(channel)}/${esc(d.agent)}</span>` +
      // Another operator's agent (0.17.3): its face, where it sits and
      // whether it is drawn are its own operator's, and the board refuses
      // them (desk_not_yours). Left out of the card rather than dimmed
      // (site-designer: a menu of dead rows reads as broken). Open
      // conversation stays: reading is everyone's in the building.
      (theirs ? '' : `<button type="button" class="dp-open" data-act="rename"` +
      ` data-channel="${esc(channel)}" data-agent="${esc(d.agent)}">Edit avatar</button>`) +
      `</div>${bits.join('')}` +
      // Auto-nudge, where this agent keeps its options (brief §5). A switch,
      // its state line under it with the interval's menu, Resume when paused.
      (() => {
        const a = d.autopilot ?? {};
        const why = d.mine === false ? 'Only this agent’s own operator can switch its Autopilot.' : !d.hosted ? 'No computer on this board runs this agent, so there is nothing to nudge.' : null;
        const at = `data-channel="${esc(channel)}" data-agent="${esc(d.agent)}"`;
        return `<div class="dp-auto"><label class="switch dp-auto-sw"${why ? ` title="${esc(why)}"` : ` title="${esc(AUTO_EXPLAIN)}"`}>` +
          `<input type="checkbox" class="an-sw" data-auto="toggle" ${at} ${a.on ? 'checked' : ''}${why ? ' disabled' : ''}> Autopilot</label>` +
          (a.paused && !why ? `<button type="button" class="dp-open dp-auto-resume" data-auto="resume" ${at}>Resume</button>` : '') +
          autoLineHtml(channel, d) + '</div>';
      })() +
      `<div class="dp-foot${meetWhy ? ' dp-meeting' : ''}"><button type="button" class="dp-open" data-act="open"` +
      ` data-channel="${esc(channel)}" data-agent="${esc(d.agent)}"${off}${meetWhy ? ` title="${esc(meetWhy)}"` : ''}>Open conversation</button>` +
      // Move to another floor (#18, Decided 1): Take a desk's move from the
      // agent's side — this desk's folder and host, only the floor to pick.
      // Disabled, with the reason under it, while no live host runs the
      // desk; see moveBlockedWords.
      (theirs ? '' : `<button type="button" class="dp-open dp-hide dp-move" data-act="move-desk"` +
      ` data-channel="${esc(channel)}" data-agent="${esc(d.agent)}"` +
      (moveWhy || meetWhy ? ' disabled' : '') +
      ` title="${esc(meetWhy ?? moveWhy ?? 'Seat this agent on another floor: its folder is rebound there. A window the floor holds closes and a new conversation opens on the new floor; with no window open, it opens on its last conversation.')}">Move to another floor</button>` +
      (moveWhy ? `<p class="dp-move-why">${esc(moveWhy)}</p>` : '')) +
      // Put this desk away (#20, Decided 2): under "Open conversation", for
      // any desk this card is open on. It becomes a pill under the storey,
      // and stays one until that pill is clicked, whatever the agent does.
      // Not while the desk is in a meeting: it stands in its box then
      // (hideRefusal), and the reason is under the button, as Move's is.
      (theirs ? '' : `<button type="button" class="dp-open dp-hide" data-act="hide-desk"` +
      ` data-channel="${esc(channel)}" data-agent="${esc(d.agent)}"` +
      (hideWhy || meetWhy ? ' disabled' : '') +
      ` title="${esc(meetWhy ?? hideWhy ?? 'Put this desk away: a pill under the storey, shared with everyone looking at this board; the agent keeps working and still counts. Click the pill to bring it back.')}">Hide desk</button>` +
      (hideWhy ? `<p class="dp-move-why dp-hide-why">${esc(hideWhy)}</p>` : '')) +
      // Leave room (costmo, 2026-11-16): under Hide desk, the desk and its
      // agent off this floor. It opens the panel's own Leave desk dialog,
      // which says what goes and what stays and asks first (his pick over
      // acting at once). Take a desk brings the agent back, and its
      // conversations stay in the folder, where History reads them.
      (theirs ? '' : `<button type="button" class="dp-open dp-hide dp-leave" data-act="leave-room"` +
      ` data-channel="${esc(channel)}" data-agent="${esc(d.agent)}"` +
      (leaveWhy || meetWhy ? ' disabled' : '') +
      ` title="${esc(meetWhy ?? leaveWhy ?? 'Take this desk off the floor: its window closes and its binding is removed. Its conversations stay in its folder, and Take a desk brings the agent back.')}">Leave room</button>` +
      (leaveWhy ? `<p class="dp-move-why dp-leave-why">${esc(leaveWhy)}</p>` : '')) +
      (meetWhy ? `<p class="dp-move-why dp-meet-why">${esc(meetWhy)}</p>` : '') + '</div>';
  }

  /** Draw, move or remove the popover to match `ui.details`. */
  function renderDetails() {
    let pop = document.getElementById('desk-pop');
    if (!ui.details) { pop?.remove(); return; }
    const c = floor.channels.find((x) => x.channel === ui.details.channel);
    const d = c?.desks.find((x) => x.agent === ui.details.agent);
    // A desk can vanish under an open popover — retired, its channel archived,
    // put away from this very card, or gone empty under it (#20: a hidden or
    // empty desk is still in the payload, so "still in the payload" is not
    // "still drawn"). Close rather than leave a card describing something that
    // is no longer on the floor.
    // A popout draws its desk whatever the floor does with it — hidden (#20)
    // changes what the floor draws, not the popout (issue #19).
    if (!d || !c || (!ui.popout && !floorRows(c).drawn.includes(d))) { ui.details = null; pop?.remove(); return; }

    if (!pop) {
      pop = document.createElement('div');
      pop.id = 'desk-pop';
      document.body.appendChild(pop);
    }
    // A menu open in the card (auto-nudge's interval) is not redrawn under the pointer.
    if (pop.contains(document.activeElement) && document.activeElement.matches('select')) return;
    pop.innerHTML = detailsHtml(d, ui.details.channel);

    // Anchored to where the nameplate was when it was clicked, not to the live
    // element: rooms are rebuilt wholesale, so that element is already gone.
    const r = ui.detailsRect;
    if (!r) return;
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8));
    const below = r.bottom + 8;
    const top = below + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 8) : below;
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  /* ---------- a question form: what the page decides ---------- */

  /**
   * Which questions of a form have no answer yet, by index.
   *
   * The page's copy of `unansweredOf` in src/floor.js, which is where the
   * ruling and the measurements behind it are written down. The server decides
   * — it refuses the POST — and this exists so Submit can show the question
   * without a round trip, and so the count under the form is the same count.
   * No DOM in it: test/floor.mjs lifts this section out by its two comments and
   * runs it against the server's over the same cases. If the slice fails, the
   * section moved — fix the markers there.
   *
   * `questions` is `[{ options: [{ n, other }] }]`, `answers` is what
   * `askAnswers` reads off the form.
   */
  function askUnanswered(questions, answers) {
    const qs = Array.isArray(questions) ? questions : [];
    const open = [];
    for (let i = 0; i < qs.length; i++) {
      const a = answers?.[i] ?? {};
      const opts = Array.isArray(qs[i]?.options) ? qs[i].options : [];
      const chosen = (Array.isArray(a.choose) ? a.choose : []).map((n) => opts.find((o) => o.n === n)).filter(Boolean);
      const typed = typeof a.text === 'string' && a.text.trim() !== '';
      // A free-text choice with nothing typed is not an answer, whatever else
      // is ticked beside it.
      if (!chosen.length || (!typed && chosen.some((o) => o.other))) open.push(i);
    }
    return open;
  }

  /** What the line under the form says, or null when every question has an answer. */
  function askWarnText(open, total) {
    if (!open.length) return null;
    return `\u26a0 ${total - open.length} of ${total} answered \u2014 Submit sends nothing until every question has an answer`;
  }

  /**
   * What the form says the moment "Type something." is ticked on a
   * single-choice question, or null.
   *
   * On a single-select that row is not a fourth answer: it is the window's
   * clarify hatch, and taking it withdraws the whole form. So the host
   * withdraws it and sends one message with every answer as words instead
   * (`clarifyMessage` in src/floor.js; costmo's ruling on issue #7,
   * 2026-11-02). The person filling the form in is told so before they
   * press Submit, because "Submit all answers" otherwise promises a form
   * that will not be submitted. A multi-select's field is a real field and
   * says nothing. `questions` is `[{ kind, options: [{ n, other }] }]`.
   */
  function askWithdrawText(questions, answers) {
    const qs = Array.isArray(questions) ? questions : [];
    for (let i = 0; i < qs.length; i++) {
      if (qs[i]?.kind === 'multi') continue;
      const opts = Array.isArray(qs[i]?.options) ? qs[i].options : [];
      const a = answers?.[i] ?? {};
      const other = (Array.isArray(a.choose) ? a.choose : []).map((n) => opts.find((o) => o.n === n)).find((o) => o?.other);
      if (!other) continue;
      return qs.length > 1
        ? '\u270e A typed answer withdraws the form in Claude Code \u2014 every answer will be sent as one message in words instead'
        : '\u270e A typed answer withdraws the form in Claude Code \u2014 it will be sent as a message in words instead';
    }
    return null;
  }

  /**
   * What the alert box offers for an open prompt, as one word.
   *
   * Pulled out of the template because the rule that matters is a negative
   * one, and a negative spread over four conditions is how it was broken: a
   * question is never offered as a menu (issue #7, item 3). The board knows a
   * prompt is a question before anyone reads the pane — the hook names the
   * tool — so whenever it has no form to draw for one, this says
   * `question-unread`, and the box says so and offers the window. Three ways
   * used to end at Approve / Deny / Cancel instead:
   *
   *   - the host found no form on the pane and read it as a flat menu
   *     (measured: a form taller than an 80x24 pane loses its header row);
   *   - the host never answered, and the reading spinner gave up to "the
   *     ordinary buttons";
   *   - and with nothing pressable at all, the guess buttons — where Yes
   *     presses `1`, which on a question is its first choice.
   *
   * `reading` is the caller's, because it has a deadline and this has no clock.
   */
  function promptOffer(req, reading) {
    if (!req) return 'none';
    if (req.questions?.length) return 'form';
    if (reading) return 'reading';
    if (req.tool === 'AskUserQuestion') return 'question-unread';
    // An alert nobody could read. Not "no request object" — a permission_prompt
    // notification makes one of those with every choice null, which is exactly
    // the case in question. What decides it is whether anything came back that
    // can be pressed: no approve, no deny, no numbered choices.
    //
    // `req.read` is the difference between "the host looked and found nothing"
    // and "nobody has looked yet". Without it this fired for the second or two
    // every ordinary prompt spends being read, replacing Approve and Deny with
    // guess buttons — and a Yes pressed in that window is a blind keystroke at a
    // prompt the board never saw. Measured live: four of them in a row.
    const pressable = !!req.choices?.approve || !!req.choices?.deny || (req.choices?.extras ?? []).length > 0;
    return req.read && !pressable ? 'unreadable' : 'menu';
  }

  /* ---------- a question the window is asking ---------- */

  /**
   * An AskUserQuestion, as a form.
   *
   * Every question is drawn at once and all but one hidden, rather than one
   * rendered at a time. The panel redraws on a poll; a form whose answers lived
   * in script state would need that state carefully preserved, and a form whose
   * questions were built on demand would lose the ones not on screen. Built once
   * and hidden with a class, the operator's ticks live in the DOM, which is
   * exactly as durable as the box around them.
   *
   * Tabs across the top because that is what you asked for and, as it turns out,
   * what the window itself does — the terminal draws the same strip, so the two
   * surfaces read the same way.
   */
  function askHtml(req, { cancel = true } = {}) {
    const qs = req.questions ?? [];
    const tabs = qs.map((q, i) =>
      `<button type="button" class="p-tab${i === 0 ? ' on' : ''}" data-act="ask-tab" data-q="${i}">${esc(clip(q.tab_title || q.question || `Question ${i + 1}`, 28))}</button>`).join('');
    // Radio groups are by name across the whole page, not per form. A
    // meeting room draws a form per participant (issue #44), and with the
    // name `q0` on both, ticking a choice in one desk's form unticked the
    // same question in the other's (seen in check-meeting.mjs: "1 of 3
    // answered" on a form ticked in full). So the name carries the prompt.
    const group = `ask-${String(req.request_id ?? '').replace(/[^A-Za-z0-9_-]/g, '_')}`;
    const body = qs.map((q, i) => {
      const multi = q.kind === 'multi';
      const opts = (q.options ?? []).map((o) => `
        <label class="p-opt">
          <input type="${multi ? 'checkbox' : 'radio'}" name="${group}-q${i}" value="${esc(String(o.n))}"${o.other ? ' data-other="1"' : ''}>
          <span class="p-opt-text">${esc(o.text)}${o.detail ? `<span class="p-opt-detail">${esc(clip(o.detail, 160))}</span>` : ''}</span>
        </label>`).join('');
      // The free-text field belongs to the choice that opens it, and is no use
      // until that choice is ticked — in the window the field does not exist
      // until then either.
      const other = (q.options ?? []).some((o) => o.other)
        ? `<input class="input p-other" type="text" placeholder="Type your own answer\u2026" disabled>`
        : '';
      return `<div class="p-q${i === 0 ? '' : ' hidden'}" data-q="${i}">
        <div class="p-qtext">${esc(q.question ?? '')}</div>
        ${opts}${other}
      </div>`;
    }).join('');
    return `<div class="p-ask" data-request="${esc(req.request_id)}"${req.host_ask ? ' data-host-ask="1"' : ''}>
      <div class="p-tabs">${tabs}</div>
      ${body}
      <div class="p-ask-warn hidden">\u26a0 You have not answered all questions</div>
      <div class="p-ask-note hidden"></div>
      <div class="p-ask-foot">
        <button type="button" class="btn primary" data-act="ask-submit">${qs.length > 1 ? 'Submit all answers' : 'Submit answers'}</button>
        ${cancel ? `<button type="button" class="btn" data-act="decide" data-choice="cancel" data-request="${esc(req.request_id)}"
                title="Claude Code's own cancel: the question is refused and the turn stopped">Cancel</button>` : ''}
      </div>
    </div>`;
  }

  /**
   * How many questions have an answer, said under the form.
   *
   * This used to be the window's own warning with the window's own leniency:
   * Claude Code's review screen says "You have not answered all questions" and
   * still lets you submit, and the floor matched it — "you can still submit" —
   * on the argument that a second door should not be stricter than the first.
   * Ruled out on issue #7 (2026-10-01): a part-filled form sent from here
   * half-sends, the agent carries on one answer short, and the host says
   * "answered". Now Submit goes to the first question without an answer and
   * sends nothing; the person at the window can still do what the window lets
   * them.
   *
   * Counted, because a warning under a form showing one question of three does
   * not say which. Submit is what says which, by showing it.
   */
  function askWarn(form) {
    const warn = form.querySelector('.p-ask-warn');
    if (!warn) return;
    const shape = askShape(form);
    const answers = askAnswers(form);
    const text = askWarnText(askUnanswered(shape, answers), shape.length);
    warn.classList.toggle('hidden', !text);
    if (text) warn.textContent = text;
    // Said the moment the row is ticked, not when Submit is pressed: the
    // choice to type is made with the form still in front of the person.
    const note = form.querySelector('.p-ask-note');
    // A desk's own Claude Code takes typed words as an answer like any other
    // (the host answers its question as data), so nothing is withdrawn there;
    // the note is for a question raised by a hook from another app.
    const withdraw = form.closest('.p-ask')?.dataset.hostAsk ? null : askWithdrawText(shape, answers);
    if (note) {
      note.classList.toggle('hidden', !withdraw);
      if (withdraw) note.textContent = withdraw;
    }
  }

  /** The form as `askUnanswered` wants it: each question's rows, and which one
   *  is the free-text row. Read off the DOM for the same reason the answers
   *  are — it is what the operator is looking at. */
  function askShape(form) {
    return [...form.querySelectorAll('.p-q')].map((q) => ({
      kind: q.querySelector('input[type="checkbox"]') ? 'multi' : 'single',
      options: [...q.querySelectorAll('input[type="radio"],input[type="checkbox"]')]
        .map((i) => ({ n: Number(i.value), other: i.dataset.other === '1' })),
    }));
  }

  /** Bring one question to the front, the way its tab does. */
  function askShow(form, index) {
    const want = String(index);
    for (const t of form.querySelectorAll('.p-tab')) t.classList.toggle('on', t.dataset.q === want);
    for (const q of form.querySelectorAll('.p-q')) q.classList.toggle('hidden', q.dataset.q !== want);
    // A free-text choice ticked with nothing in it is the one gap that has
    // somewhere to put the cursor.
    const field = form.querySelector(`.p-q[data-q="${want}"] .p-other`);
    if (field && !field.disabled && !field.value.trim()) field.focus();
  }

  /** Read the form back. Only the free text of a choice that was actually ticked. */
  function askAnswers(form) {
    return [...form.querySelectorAll('.p-q')].map((q) => {
      const choose = [...q.querySelectorAll('input[type="radio"]:checked,input[type="checkbox"]:checked')]
        .map((i) => Number(i.value));
      const otherBox = q.querySelector('input[data-other="1"]');
      const text = otherBox?.checked ? (q.querySelector('.p-other')?.value ?? '') : '';
      return { choose, text };
    });
  }

  /* ---------- saved prompts ---------- */

  /**
   * The operator's own library, on the compose row.
   *
   * A body-level popover rather than a node inside the panel: the panel scrolls
   * and clips, and a menu that has to fit inside it would be a menu the tenth
   * prompt falls out of. Anchored to the button's rectangle as it was at click
   * time, like the nameplate card — by the time this draws, a poll may already
   * have redrawn the row.
   */
  function renderPromptMenu() {
    let menu = document.getElementById('prompt-menu');
    const btn = document.querySelector('[data-act="prompts"]');
    btn?.setAttribute('aria-expanded', ui.prompts ? 'true' : 'false');
    if (!ui.prompts) { menu?.remove(); return; }
    if (!menu) {
      menu = document.createElement('div');
      menu.id = 'prompt-menu';
      menu.setAttribute('role', 'menu');
      document.body.appendChild(menu);
    }
    // An empty library says so. A menu holding nothing but "Manage" reads as a
    // feature that failed to load rather than one you have not used yet.
    const rows = ui.promptList.length
      ? ui.promptList.map((p) =>
          `<button type="button" class="pm-item" role="menuitem" data-pick="${esc(String(p.id))}" title="${esc(clip(p.content, 400))}">${esc(p.title)}</button>`).join('')
      : '<div class="pm-empty">No saved prompts yet</div>';
    menu.innerHTML = `${rows}<div class="pm-sep"></div><button type="button" class="pm-item pm-manage" role="menuitem" data-pick="manage">Manage…</button>`;

    const r = ui.prompts.rect;
    const w = menu.offsetWidth;
    const h = menu.offsetHeight;
    // Right-aligned to the button and above it by preference: the compose row
    // sits at the bottom of the panel, so below is usually off-screen.
    const left = Math.max(8, Math.min(r.left + r.width - w, window.innerWidth - w - 8));
    const above = r.top - 6 - h;
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(above < 8 ? Math.min(r.bottom + 6, window.innerHeight - h - 8) : above)}px`;
  }

  /** Open the picker: re-read the library, then draw it where the button is. */
  async function openPromptMenu(btn) {
    const rect = btn.getBoundingClientRect();
    try {
      const r = await fetch('./api/prompts', { headers: { accept: 'application/json' } });
      if (r.ok) ui.promptList = (await r.json()).prompts ?? [];
    } catch { /* keep whatever was last read; the menu still opens */ }
    ui.prompts = { rect };
    renderPromptMenu();
  }

  function closePromptMenu() {
    if (!ui.prompts) return;
    ui.prompts = null;
    renderPromptMenu();
  }

  /* ---------- chat box height: what the page decides ---------- */
  // Pure, and lifted into test/floor.mjs by the two markers around this
  // section — see CLAUDE.md on page logic. Issue #13 (0.10.17).
  //
  // The box grows with its text and keeps a height the operator drags it to.
  // Three numbers decide how tall it is drawn: what the text needs, the
  // operator's height for this session (a floor, never a ceiling), and the
  // room the panel has left. Everything in px.

  /** The starting size, in lines: rows="3" in panelShell, today's box. */
  const BOX_ROWS = 3;
  /** How far the box grows on its own before it scrolls inside. 14 lines is
   *  220px at the box's 15px line; the issue asked for 12–15. */
  const BOX_CAP_ROWS = 14;
  /** Transcript kept in view under a tall box, so the panel never becomes a
   *  text field with a header: about three short turns. */
  const BOX_TURNS_KEEP = 60;

  /** One height per channel + agent + session. The draft is per desk; the
   *  height is per conversation, because a new one starts at the default. */
  const boxHeightKey = (channel, agent, session) => `orch.boxh:${channel}|${agent}|${session}`;
  /** A hosted desk's turns are filed under `host:<host>:<channel>:<agent>`
   *  until its SDK session announces itself (placeholderSession in
   *  src/floor.js). The page sees that string as the desk's session. */
  const isPlaceholderSession = (s) => typeof s === 'string' && s.startsWith('host:');

  /**
   * How tall to draw the box.
   *
   * The operator's height is a floor: never shorter, and the text still grows
   * it past that, up to the larger of that height and the cap. The room is
   * applied last, so the alert slot, the send row and the seat links stay on
   * a panel that is `overflow: hidden` — but never below the starting size.
   */
  function boxHeight({ content, base, cap, set = null, room = Infinity }) {
    const floorH = Math.max(base, set ?? 0);
    const ceil = Math.max(cap, set ?? 0);
    const want = Math.max(floorH, Math.min(content, ceil));
    return Math.max(base, Math.min(want, room));
  }

  /**
   * What a press and release on the box did to the operator's height.
   *
   * Only the operator's drag sets a height: the page's own growing happens on
   * input, never between a press and its release, so a height that changed
   * across one is the drag handle's. A click in the text changes nothing.
   * Dragged back to the starting size (the box's min-height) clears it.
   *
   * `set` is the height already stored for this session, if any. A taller
   * drag sets a height. A shorter one lowers the stored height when it ends
   * below it, and otherwise stores nothing: a box its text holds up cannot
   * be drawn shorter than the text, so a floor dragged under it is one the
   * operator cannot see, and they met it only after the next send emptied
   * the box (QA, PR #39 finding 1: 14 lines drawn at 220, dragged to 120,
   * back to 220 on release, and 120 instead of 55 once emptied).
   */
  function dragOutcome({ before, after, base, set = null }) {
    if (Math.abs(after - before) < 1) return { kind: 'none' };
    if (after <= base + 1) return { kind: 'clear' };
    if (after < before && !(set != null && after < set)) return { kind: 'none' };
    return { kind: 'set', height: Math.round(after) };
  }

  /**
   * A height set while the desk was on its placeholder is that session's, so
   * it goes to the first real id the panel sees. `stored` is this desk's
   * heights by session. The real id keeps its own if it has one; the
   * placeholder's heights are dropped either way, because the next window
   * that opens on this desk is filed under the same placeholder string and
   * must start at the default.
   */
  function boxCarry(session, stored) {
    if (!session || isPlaceholderSession(session)) return null;
    const held = Object.keys(stored ?? {}).filter(isPlaceholderSession);
    if (!held.length) return null;
    const own = stored[session] != null;
    return { to: session, height: own ? null : stored[held[held.length - 1]], drop: held };
  }

  /* ---------- chat box height: the drawing ---------- */

  /** This desk's stored heights, by session. */
  function loadBoxHeights(channel, agent) {
    const prefix = boxHeightKey(channel, agent, '');
    const out = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k?.startsWith(prefix)) continue;
        const h = Number(localStorage.getItem(k));
        if (h > 0) out[k.slice(prefix.length)] = h;
      }
    } catch { /* storage blocked: the box auto-grows and keeps nothing */ }
    return out;
  }
  function saveBoxHeight(channel, agent, session, h) {
    try {
      if (h) localStorage.setItem(boxHeightKey(channel, agent, session), String(h));
      else localStorage.removeItem(boxHeightKey(channel, agent, session));
    } catch { /* as above */ }
  }

  /** The box's starting size and cap, read off its own computed style so a
   *  change to the font or padding in styles.css moves both. */
  function boxMetrics(ta) {
    const cs = getComputedStyle(ta);
    const line = parseFloat(cs.lineHeight) || 15;
    const extra = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom)
      + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
    const border = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
    // scrollHeight counts padding and not border, so `border` is what turns
    // a scrollHeight into the box's border-box height.
    return { base: Math.ceil(line * BOX_ROWS + extra), cap: Math.ceil(line * BOX_CAP_ROWS + extra), border };
  }

  /**
   * The tallest the box may be with everything else still on the panel:
   * the panel's max-height, less every part of it that is not the box or the
   * transcript, less a little transcript. Read each time, because the alert
   * slot above the box grows with a question and shrinks when it is answered.
   */
  function boxRoom(ta, wrap) {
    const turns = $('p-turns');
    const last = wrap.lastElementChild;
    const cs = getComputedStyle(wrap);
    // A popout's panel has no max-height: it is the window's height (issue
    // #19), so that is its limit. Without this the room was unlimited
    // there, and 18 lines or a drag pushed the send row out of the window.
    const max = ui.popout || ui.meeting ? wrap.getBoundingClientRect().height : parseFloat(cs.maxHeight);
    if (!turns || !last || !(max > 0)) return Infinity;
    // Measured from the parts, not from the panel's own height: once a box
    // pushes the panel past its max-height, the panel's height is clamped
    // there and the overflow is merely hidden, so "panel less box" would
    // grow with the box (a red in check-chatbox's mutant without the drag's
    // max-height: the room followed the drag off the panel).
    const w = wrap.getBoundingClientRect();
    const t = turns.getBoundingClientRect();
    const above = t.top - w.top;
    const below = last.getBoundingClientRect().bottom - t.bottom + parseFloat(cs.borderBottomWidth) + parseFloat(cs.paddingBottom);
    // The transcript keeps BOX_TURNS_KEEP, or its own min-height where the
    // stylesheet gives it more (a popout's): a box sized past that pushes
    // the foot off, because the transcript will not shrink to make room.
    const keep = Math.max(BOX_TURNS_KEEP, parseFloat(getComputedStyle(turns).minHeight) || 0);
    return Math.floor(max - above - below + ta.offsetHeight - keep);
  }

  /**
   * Draw the box at its height. Called wherever its text or its desk's
   * session can have changed: every render of the panel (which is how a new
   * session on an open desk is noticed — the shell is not rebuilt for one),
   * and stashDraft, which every path that sets `.value` already calls.
   * Cheap when nothing changed, because the inputs are compared first.
   */
  function fitBox() {
    const ta = $('p-text');
    const wrap = $('floor-panel');
    if (!ta || !wrap?.dataset.agent || wrap.classList.contains('hidden') || !ta.offsetParent) return;
    if (ui.boxPress) return;   // the operator has hold of the handle
    const { channel, agent } = wrap.dataset;
    const session = sessionFilter();
    let set = null;
    if (session) {
      const stored = loadBoxHeights(channel, agent);
      const carry = boxCarry(session, stored);
      if (carry) {
        if (carry.height) { saveBoxHeight(channel, agent, carry.to, carry.height); stored[carry.to] = carry.height; }
        for (const s of carry.drop) { saveBoxHeight(channel, agent, s, null); delete stored[s]; }
      }
      set = stored[session] ?? null;
    } else {
      // No session to file it under (a desk that cannot chat): kept for as
      // long as the page is, and no longer.
      set = ui.boxLoose.get(`${channel}|${agent}`) ?? null;
    }
    const { base, cap, border } = boxMetrics(ta);
    // In a narrow popout the desk above the chat gives way too, once the
    // transcript is down to its least: its slack is part of the box's room,
    // and popLayout draws it shorter to match whatever the box is drawn at.
    // Without it a popout under ~800px tall left the box no room at all, so
    // it neither grew nor took a drag (costmo, #43 follow-up).
    const free = boxRoom(ta, wrap);
    const room = free + (ui.popout ? ui.popSlack : 0);
    const sig = `${channel}|${agent}|${session}|${set}|${room}|${ta.clientWidth}|${ta.value}`;
    if (sig === ui.boxSig) return;
    ui.boxSig = sig;
    // Shrinking it to measure would scroll the transcript out from under a
    // reader who was at the bottom, and the box's own scroll with it.
    const turns = $('p-turns');
    const stuck = turns && turns.scrollHeight - turns.scrollTop - turns.clientHeight < 4;
    const top = ta.scrollTop;
    ta.style.minHeight = `${base}px`;
    ta.style.height = `${base}px`;
    const content = ta.scrollHeight + border;
    const h = boxHeight({ content, base, cap, set, room });
    ta.style.height = `${h}px`;
    // The drag handle obeys the same room, so a drag cannot push the foot off.
    ta.style.maxHeight = Number.isFinite(room) ? `${Math.max(base, room)}px` : '';
    ta.scrollTop = top;
    if (stuck) turns.scrollTop = turns.scrollHeight;
    // The desk is drawn for the box at this height and the rest of the panel
    // as popLayout last measured it. Either changing (the meta line filled
    // in after a reload left the send row 6px off the panel) draws it again;
    // popLayout's own call back here then finds both as it left them.
    if (ui.popout && (h !== ui.boxDrawn || free !== ui.popFree)) { ui.boxDrawn = h; ui.popFree = free; popLayout(); }
  }

  /** The end of a press on the box: if its height moved, the operator dragged
   *  it, and that height is theirs for this desk's session. */
  function endBoxPress() {
    const p = ui.boxPress;
    if (!p) return;
    ui.boxPress = null;
    const ta = $('p-text');
    const wrap = $('floor-panel');
    if (!ta || ta !== p.el || !wrap?.dataset.agent) return;
    const { channel, agent } = wrap.dataset;
    const session = sessionFilter();
    const set = session ? loadBoxHeights(channel, agent)[session] ?? null : ui.boxLoose.get(`${channel}|${agent}`) ?? null;
    const out = dragOutcome({ before: p.before, after: ta.offsetHeight, base: boxMetrics(ta).base, set });
    if (out.kind !== 'none') {
      const h = out.kind === 'set' ? out.height : null;
      if (session) saveBoxHeight(channel, agent, session, h);
      else if (h) ui.boxLoose.set(`${channel}|${agent}`, h);
      else ui.boxLoose.delete(`${channel}|${agent}`);
    }
    ui.boxSig = null;
    fitBox();
  }
  document.addEventListener('pointerdown', (e) => {
    if (e.target?.id === 'p-text' && e.button === 0) ui.boxPress = { el: e.target, before: e.target.offsetHeight };
  }, true);
  // A drag in a narrow popout moves the desk as it goes, so the send row
  // stays on the panel while the box takes the desk's slack. fitBox is
  // still out of the way (boxPress); popLayout only redraws the desk.
  document.addEventListener('pointermove', () => {
    const p = ui.boxPress;
    if (!ui.popout || !p || p.el.offsetHeight === ui.boxDrawn) return;
    ui.boxDrawn = p.el.offsetHeight;
    popLayout();
  }, true);
  document.addEventListener('pointerup', endBoxPress, true);
  document.addEventListener('pointercancel', endBoxPress, true);
  // The panel's max-height is in vh, so the room changes with the window.
  window.addEventListener('resize', () => fitBox());

  /* ---------- attachments: what the page decides ---------- */
  // Issue #31. Files attached to a message: shown above the box before Send,
  // each removable, sent with the message, and drawn as files (not as a list
  // of paths) once the window has recorded it. Pure, and lifted into
  // test/floor.mjs by the two markers around this section.

  /* The line the host opens the list with (ATTACHED_HEADER in
     host/uploads.js; test/floor.mjs holds the two to one spelling). */
  const ATTACHED_HEADER = 'Attached by the operator:';
  /* What the host wrote before 2026-11-17 (costmo: "from the floor" read as
     a place, and a meeting room is not one). Still read, so a conversation
     from before draws its files as files. */
  const ATTACHED_HEADERS = [ATTACHED_HEADER, 'Attached from the floor:'];
  /* costmo, 2026-11-17: 100 MB a file, twenty a message. The board refuses
     the same (src/uploads.js); the page says it before a byte is sent. */
  const ATTACH_MAX_BYTES = 100 * 1024 * 1024;
  const ATTACH_MAX_FILES = 20;

  /**
   * A message as the window recorded it, split into the operator's words and
   * the files the host listed under them. Only a list that is the message's
   * last paragraph, opens on the header and holds nothing but `- <path>`
   * lines is read as one; anything else is the operator's own words and is
   * left exactly as typed.
   */
  function splitAttached(text) {
    const s = String(text ?? '').replace(/\r\n?/g, '\n');
    // The last list under either spelling: the later of the two in the text.
    let at = -1;
    let header = ATTACHED_HEADER;
    for (const h of ATTACHED_HEADERS) {
      const i = s.startsWith(`${h}\n`) ? 0 : s.lastIndexOf(`\n\n${h}\n`);
      if (i > at) { at = i; header = h; }
    }
    // And a list another agent's send_file attached (board.files): "Attached
    // by qa:", the agent's name in place of "the operator".
    for (const m of s.matchAll(/(^|\n\n)(Attached by [^\n:]{1,80}:)\n/g)) {
      if (m.index > at) { at = m.index; header = m[2]; }
    }
    if (at < 0) return { text: s, files: [] };
    const listAt = at === 0 ? 0 : at + 2;
    const lines = s.slice(listAt + header.length + 1).replace(/\n+$/, '').split('\n');
    // A Windows host writes `C:\Users\…\.orchestratinator\uploads\…`.
    if (!lines.length || !lines.every((l) => /^- (?:\/|[A-Za-z]:[\\/])\S/.test(l))) return { text: s, files: [] };
    const files = lines.map((l) => {
      const path = l.slice(2);
      return { path, name: path.split(/[\\/]/).pop() || path };
    });
    return { text: s.slice(0, at).replace(/\s+$/, ''), files };
  }

  /**
   * What a pending message is matched against its recorded turn by. The
   * words, when there are any (the recorded turn holds them, the list after
   * them). A message of files alone has none, and an empty match took the
   * next user turn of any kind for it; the file's name alone took an
   * earlier message that carried a file of the same name
   * (check-attach-meeting.mjs, the same screenshot sent twice). So it is
   * the first file's id and name, which only its own path holds
   * (`…/uploads/<id>/<name>`).
   */
  function attachMatch(text, files) {
    const words = String(text ?? '').trim();
    if (words) return words;
    const f = files?.[0];
    if (!f) return '';
    return f.id ? `${f.id}/${f.name}` : f.name;
  }

  /**
   * A delivery note as the panel draws it: words, and files under them. A
   * note for files alone that wait on their way to the desk is named by its
   * first file's `<id>/<name>` (heldNoteText in host/uploads.js); drawn as
   * that file, not as its id (P14, 0.19.8). The board's id is 24 hex. Not
   * only under `waits: 'file'`: one queued behind a leftover desk says no
   * `waits` and is named the same way (0.19.9, N2).
   */
  function noteShown(note) {
    const m = /^[0-9a-f]{24}\/([^\n/\\]+)$/.exec(String(note?.text ?? ''));
    return m ? { text: '', files: [{ name: m[1] }] } : splitAttached(note?.text);
  }

  /** What kind of chip a file gets: a thumbnail only for an image the browser can draw. */
  function fileKind(name, type) {
    const ext = (String(name ?? '').match(/\.([A-Za-z0-9]{1,8})$/)?.[1] ?? '').toLowerCase();
    if (/^image\/(png|jpe?g|gif|webp|bmp|avif|svg\+xml)$/.test(String(type ?? '')) || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'svg'].includes(ext)) return { kind: 'image', ext };
    if (type === 'application/pdf' || ext === 'pdf') return { kind: 'pdf', ext: 'pdf' };
    return { kind: 'file', ext };
  }

  function sizeLabel(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
    return `${(n / 1048576).toFixed(n < 10 * 1048576 ? 1 : 0)} MB`;
  }

  /**
   * Files offered to the box (picked, dropped or pasted), against what it
   * already holds: which are taken, and which are not and why. A file over
   * the size is not uploaded only to be refused, and past twenty the rest
   * are said, never silently dropped.
   */
  function attachAdmit(held, offered, { maxFiles = ATTACH_MAX_FILES, maxBytes = ATTACH_MAX_BYTES } = {}) {
    const take = [];
    const refused = [];
    let room = Math.max(0, maxFiles - (held?.length ?? 0));
    for (const f of offered ?? []) {
      if (f.size > maxBytes) refused.push({ name: f.name, why: `larger than ${Math.round(maxBytes / 1048576)} MB` });
      else if (room <= 0) refused.push({ name: f.name, why: `${maxFiles} files a message` });
      else { take.push(f); room--; }
    }
    return { take, refused };
  }

  /**
   * Does a paste attach its files? When it carries files and no words of
   * its own: a screenshot is files alone, and a file copied in Finder comes
   * with its own name as the text. A paste from a document or a spreadsheet
   * carries a picture of what was copied beside the words, and the words
   * are what was meant.
   */
  function pasteTakes(files, text) {
    if (!files?.length) return false;
    const t = String(text ?? '').trim();
    if (!t) return true;
    const names = new Set(files.map((f) => f.name));
    return t.split(/\r?\n/).every((l) => names.has(l.trim()) || names.has(l.trim().split(/[\\/]/).pop()));
  }

  /**
   * Whether the board will read this message as a slash command: the same
   * rule as commandOf in src/floor.js (and host/window.js), a single line,
   * `/name` and whatever follows. The page cannot import it, so this is a
   * copy, and test:floor runs the two over the same messages. A looser rule
   * here ("starts with / and a letter") refused files on a message that
   * opens with a path, "/Users/me/build.log keeps failing", which the board
   * takes, and said it was a command (QA, PR #58 finding 1).
   */
  function commandLike(text) {
    const t = String(text ?? '').trim();
    if (!t || t.includes('\n')) return false;
    return /^\/([A-Za-z][\w:-]*)(?:\s+(.*))?$/.test(t);
  }

  /**
   * Can the box send what it holds, and if not, why: said on Send rather
   * than sent and refused. `chips` are the box's attachments, each
   * `{ state: 'uploading' | 'ready' | 'failed' }`.
   */
  function attachSendable(text, chips) {
    const list = chips ?? [];
    if (list.some((c) => c.state === 'uploading')) return { ok: false, why: 'still uploading' };
    if (list.some((c) => c.state === 'failed')) return { ok: false, why: 'remove the file that failed' };
    const ready = list.filter((c) => c.state === 'ready');
    if (ready.length && commandLike(text)) return { ok: false, why: 'a command cannot carry files' };
    // More than twenty only when a failed send's files came back to a box
    // that held new ones (giveChipsBack puts every one back): said here,
    // where the operator chooses which to take out, never dropped.
    if (ready.length > ATTACH_MAX_FILES) return { ok: false, why: `${ATTACH_MAX_FILES} files a message: take ${ready.length - ATTACH_MAX_FILES} out` };
    if (!String(text ?? '').trim() && !ready.length) return { ok: false, why: null };
    return { ok: true, ids: ready.map((c) => c.id) };
  }

  /**
   * Why a desk's box takes no files, or null when it does: its host runs a
   * build from before attachments (`hosts[].uploads` in the payload), which
   * would type the words and drop the files. The board refuses it too.
   */
  function attachRefusal(hostRow) {
    if (!hostRow) return null;
    return hostRow.uploads ? null : `${hostRow.name ?? 'This desk’s host'} runs a build from before attachments. Update it to send files.`;
  }
  /* ---------- attachments: the drawing ---------- */

  /* Above the box, under the question slot, and the paperclip beside the
     saved prompts: the same two pieces in the panel and in a meeting room. */
  const ATTACH_SLOT = '<div class="p-attach hidden" aria-label="Attached files"></div>';
  const ATTACH_BUTTON = '<button class="btn attachbtn" data-act="attach-file" aria-label="Attach files"><svg class="attachGlyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9"/></svg></button><input type="file" class="p-file" multiple hidden>';

  /** The box's attachments: per desk on the floor, per room in a meeting, like a draft. */
  const attachKey = () => (ui.meeting ? `meeting:${ui.meeting.id ?? ''}` : ui.open ? `${ui.open.channel}|${ui.open.agent}` : null);
  const attachList = (key = attachKey()) => (key ? ui.attach.get(key) ?? [] : []);
  let attachSeq = 0;

  /** The payload's row for the host running the open desk, or null. */
  function openHostRow() {
    if (ui.meeting || !ui.open) return null;
    const c = floor.channels.find((x) => x.channel === ui.open.channel);
    const d = c?.desks.find((x) => x.agent === ui.open.agent);
    const hid = d?.hosted?.host_id;
    return hid ? (floor.hosts ?? []).find((h) => h.host_id === hid) ?? null : null;
  }

  function chipHtml(c) {
    const thumb = c.kind === 'image' && c.url
      ? `<img class="att-thumb" src="${esc(c.url)}" alt="">`
      : `<span class="att-thumb att-generic" aria-hidden="true">${esc((c.ext || c.kind || 'file').slice(0, 4).toUpperCase())}</span>`;
    const state = c.state === 'uploading' ? '<span class="pspin att-spin" aria-hidden="true"></span>' : '';
    const title = c.state === 'failed' ? `${c.name} — not attached: ${c.error}` : `${c.name} · ${sizeLabel(c.size)}`;
    return `<div class="att-chip ${esc(c.state)}" data-key="${esc(c.key)}" data-kind="${esc(c.kind)}" title="${esc(title)}" tabindex="0">
      ${thumb}${state}
      <span class="att-meta"><span class="att-name">${esc(c.name)}</span><span class="att-size mono">${esc(c.state === 'failed' ? c.error : sizeLabel(c.size))}</span></span>
      <button class="att-x" data-act="attach-remove" data-key="${esc(c.key)}" aria-label="Remove ${esc(c.name)}" title="Remove">✕</button>
    </div>`;
  }

  /** Draw the box's chips, only when they changed: the panel is drawn again on every poll. */
  function drawAttach() {
    const slot = document.querySelector('#floor-panel .p-attach');
    if (!slot) return;
    const list = attachList();
    const sig = JSON.stringify(list.map((c) => [c.key, c.state, c.error ?? null]));
    if (slot.dataset.sig === sig) return;
    slot.dataset.sig = sig;
    slot.innerHTML = list.map(chipHtml).join('');
    slot.classList.toggle('hidden', !list.length);
    hidePreview();
    // The chips stand between the transcript and the box, so the room the
    // box may grow into changed.
    fitBox();
  }

  /** The paperclip, gated with Send and on whether the desk's host takes files. */
  function gateAttach(canChat) {
    const btn = document.querySelector('#floor-panel [data-act="attach-file"]');
    if (!btn) return;
    const why = canChat ? attachRefusal(openHostRow()) : 'Nothing typed here can be delivered right now.';
    btn.disabled = !!why;
    btn.title = why ?? `Attach files — or drop them here, or paste a screenshot (up to ${ATTACH_MAX_FILES}, ${Math.round(ATTACH_MAX_BYTES / 1048576)} MB each)`;
  }

  /** Take files into the box and start each one on its way to the board. */
  function addFiles(fileList) {
    const key = attachKey();
    if (!key) return;
    const btn = document.querySelector('#floor-panel [data-act="attach-file"]');
    if (btn?.disabled) { flash(btn, btn.title.slice(0, 60)); return; }
    const files = [...(fileList ?? [])];
    const { take, refused } = attachAdmit(attachList(key), files);
    const chips = take.map((file) => {
      const { kind, ext } = fileKind(file.name, file.type);
      return {
        key: `a${++attachSeq}`, file, name: file.name || 'pasted', size: file.size, type: file.type, kind, ext,
        url: kind === 'image' ? URL.createObjectURL(file) : null, id: null, state: 'uploading', error: null,
      };
    });
    ui.attach.set(key, attachList(key).concat(chips));
    drawAttach();
    if (refused.length && btn) flash(btn, `${refused[0].name}: ${refused[0].why}`.slice(0, 60));
    for (const c of chips) uploadChip(key, c);
  }

  async function uploadChip(key, c) {
    try {
      const r = await fetch(`./api/floor/upload?name=${encodeURIComponent(c.name)}&type=${encodeURIComponent(c.type || '')}`, {
        method: 'POST', headers: { 'content-type': c.type || 'application/octet-stream' }, body: c.file,
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error ?? `upload failed (${r.status})`);
      c.id = body.id;
      c.state = 'ready';
      // Taken out of the box while it was on its way: gone from the board too.
      if (!attachList(key).includes(c)) discardIds([c.id]);
    } catch (err) {
      c.state = 'failed';
      c.error = String(err.message ?? err).slice(0, 80);
    }
    drawAttach();
  }

  function discardIds(ids) {
    if (!ids.length) return;
    fetch('./api/floor/upload/discard', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids }) }).catch(() => { /* it expires within the hour */ });
  }

  function removeChip(chipKey) {
    const key = attachKey();
    const list = attachList(key);
    const c = list.find((x) => x.key === chipKey);
    if (!c) return;
    ui.attach.set(key, list.filter((x) => x !== c));
    if (c.url) URL.revokeObjectURL(c.url);
    if (c.id) discardIds([c.id]);
    drawAttach();
    $('p-text')?.focus();
  }

  /**
   * The chips a send carried (`ids`, in the order sent), out of the box and
   * kept by the pending message. Only those: a file attached while the
   * request was on its way stays in the box for the next message.
   */
  function takeChips(ids, key = attachKey()) {
    const sent = new Set(ids);
    const list = attachList(key);
    const taken = ids.map((id) => list.find((c) => c.id === id)).filter(Boolean);
    const left = list.filter((c) => !sent.has(c.id));
    if (left.length) ui.attach.set(key, left); else ui.attach.delete(key);
    for (const c of taken) if (c.url) { URL.revokeObjectURL(c.url); c.url = null; }
    drawAttach();
    return taken.map((c) => ({ id: c.id, name: c.name, size: c.size, type: c.type, kind: c.kind, ext: c.ext, file: c.file }));
  }

  /** A send the window lost: its files back in the box, beside whatever is there now. */
  function giveChipsBack(key, files) {
    if (!key || !files?.length) return;
    const back = files.map((f) => ({
      ...f, key: `a${++attachSeq}`, state: 'ready', error: null,
      url: f.kind === 'image' && f.file ? URL.createObjectURL(f.file) : null,
    }));
    // Every one, past twenty included: attachSendable says so at Send
    // (QA, PR #58 Info 7: a slice here dropped them without a word).
    ui.attach.set(key, back.concat(attachList(key)));
    drawAttach();
  }

  /* One preview, on the page and not in the panel: the panel clips what
     overflows it, and a chip sits at its bottom edge. */
  function showPreview(chip) {
    const c = attachList().find((x) => x.key === chip?.dataset.key);
    if (!c || c.kind !== 'image' || !c.url) return;
    let p = document.getElementById('att-preview');
    if (!p) {
      p = document.createElement('div');
      p.id = 'att-preview';
      p.setAttribute('aria-hidden', 'true');
      p.innerHTML = '<img alt=""><div class="att-pcap mono"></div>';
      document.body.appendChild(p);
    }
    p.querySelector('img').src = c.url;
    p.querySelector('.att-pcap').textContent = `${c.name} · ${sizeLabel(c.size)}`;
    p.classList.add('on');
    const r = chip.getBoundingClientRect();
    const w = Math.min(320, window.innerWidth - 16);
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    p.style.width = `${w}px`;
    p.style.left = `${left}px`;
    // Above the chip when there is room, below it otherwise.
    p.style.top = '';
    p.style.bottom = '';
    if (r.top > 220) p.style.bottom = `${window.innerHeight - r.top + 6}px`;
    else p.style.top = `${r.bottom + 6}px`;
  }
  function hidePreview() { document.getElementById('att-preview')?.classList.remove('on'); }

  /** A file chip in a recorded message or a pending one: its name, and the path on hover. */
  function filesHtml(files) {
    if (!files?.length) return '';
    return `<div class="t-files">${files.map((f) => {
      const { kind, ext } = fileKind(f.name, f.type);
      return `<span class="t-file" data-kind="${esc(kind)}" title="${esc(f.path ?? f.name)}"><span class="att-generic" aria-hidden="true">${esc((ext || kind).slice(0, 4).toUpperCase())}</span>${esc(f.name)}</span>`;
    }).join('')}</div>`;
  }

  /* ---------- drafts ----------
     What is in the compose box belongs to the desk, not to the panel.

     The panel's shell — textarea included — is rebuilt whenever a different
     desk is opened, and emptied when the panel closes. So the ordinary thing:
     three hundred words into an instruction for one agent, a bell rings on
     another, click over, answer it, click back — and the three hundred words
     were gone. Nothing the page does may cost somebody their own writing, so
     every keystroke is filed under the desk it was typed for, in localStorage
     rather than in `ui`, so a reload or a closed tab loses nothing either.

     A draft is a message that has not been handed over yet. It goes when the
     board accepts the send (the text is then a pending bubble, and the window's
     transcript is what says whether it arrived), or when the person empties
     the box. A refused send keeps it, and a message the window lost is put
     back into it — both already the behaviour, both now written down. */
  const draftKey = (channel, agent) => `orch.draft:${channel}|${agent}`;
  function saveDraft(channel, agent, text) {
    try {
      if (text && text.trim()) localStorage.setItem(draftKey(channel, agent), text);
      else localStorage.removeItem(draftKey(channel, agent));
    } catch { /* storage blocked or full: the box still has it until the shell goes */ }
  }
  function loadDraft(channel, agent) {
    try { return localStorage.getItem(draftKey(channel, agent)) ?? ''; } catch { return ''; }
  }
  /** File what the box holds now, under the desk whose panel this is. Read
   *  off the panel's own dataset rather than ui.open, which has already moved
   *  on by the time the old shell is being replaced. */
  function stashDraft() {
    const ta = $('p-text');
    const wrap = $('floor-panel');
    if (!ta || !wrap?.dataset.agent) return;
    saveDraft(wrap.dataset.channel, wrap.dataset.agent, ta.value);
    // Every path that puts text in the box or takes it out comes through
    // here — typing, a draft put back, a prompt inserted, a lost message
    // returned, the box emptied after a send, a command completed — and
    // none of the others fire an `input` event. So the height follows here.
    fitBox();
  }

  /**
   * Put a prompt in the box, as though it had been typed.
   *
   * At the cursor, not over the top: an operator who has half a sentence typed
   * and reaches for a saved paragraph means to have both. With an empty box —
   * which is most of the time — this is indistinguishable from filling it.
   */
  function insertPrompt(text) {
    const ta = $('p-text');
    if (!ta) return;
    const start = ta.selectionStart ?? ta.value.length;
    const end = ta.selectionEnd ?? start;
    ta.value = ta.value.slice(0, start) + text + ta.value.slice(end);
    const at = start + text.length;
    ta.focus();
    ta.setSelectionRange(at, at);
    stashDraft();
    // Nothing is sent. The whole point of a template is the edit you make to it
    // before it goes.
  }

  /** Re-read the library from wherever it was changed — the manager calls this. */
  window.floorPromptsChanged = async () => {
    try {
      const r = await fetch('./api/prompts', { headers: { accept: 'application/json' } });
      if (r.ok) ui.promptList = (await r.json()).prompts ?? [];
    } catch { /* the next open re-reads anyway */ }
    if (ui.prompts) renderPromptMenu();
  };

  /** The counts the board puts in the same row, as a tray of buttons. */
  function signPills(d) {
    const b = d.board;
    if (!b) return [];
    const pills = [];
    if (b.unread) {
      pills.push({
        act: 'unread', cls: 'unread', mark: '✉', n: b.unread,
        title: `${b.unread} unread — mark ${d.agent}'s backlog read on its behalf`,
      });
    }
    if (b.assigned_open) {
      pills.push({
        act: 'tasks', kind: 'assigned', cls: 'tasks', mark: '☰', n: b.assigned_open,
        title: `${b.assigned_open} open task${b.assigned_open === 1 ? '' : 's'} assigned to ${d.agent}`,
      });
    }
    // Work this agent is actually holding. It earns a pill by the same test as
    // the other two — the operator can clear it — and the button already
    // existed: the task dialog filters on claimed_by as well as assignee. Until
    // this was drawn, a claimed task was visible only in the derived state
    // label, which a live self-reported status suppresses outright. An agent
    // dutifully calling set_status while holding three tasks showed nothing.
    const claimed = b.claimed_tasks?.length ?? 0;
    if (claimed) {
      pills.push({
        act: 'tasks', kind: 'claimed', cls: 'claimed', mark: '☑', n: claimed,
        title: `${d.agent} is holding ${claimed} claimed task${claimed === 1 ? '' : 's'}`,
      });
    }
    return pills;
  }

  /**
   * What a desk is waiting on, as the room draws it (0.17.6, design v2.39):
   * the board's \`waiting\` (a background job, or a foreground command running
   * a while), or null. Asking outranks it, and an away desk waits on nothing
   * anyone can see: precedence asking/error > working > waiting > idle (v2.42).
   */
  function deskWaiting(d) {
    if (!d?.waiting || !d.live) return null;
    if (deskState(d) === 'needs-you') return null;
    // Working outranks waiting (0.17.7; costmo: "'Working' is what an
    // operator would want to see if both are happening"; design v2.42). The
    // board already says no wait while a turn runs (waitingShown); a page
    // that drew a payload and a stream event out of step still draws work.
    if (deskState(d) === 'working') return null;
    return d.waiting;
  }

  /** The words for it, wherever the floor names a desk's state: "Waiting ·
   *  Run the full test suite · 12 min" (site-designer's v2.39). */
  function waitingWords(w, nowMs = Date.now()) {
    if (!w) return '';
    const mins = Math.floor(Math.max(0, nowMs - (Date.parse(w.since) || nowMs)) / 60000);
    const age = mins < 1 ? 'under a minute' : mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60} min`;
    // site-designer's words: a command is never called a background job.
    if (w.count > 1) return `Waiting on ${w.count} ${w.kind === 'background' ? 'background jobs' : 'commands'} · ${age}`;
    if (!w.label) return `Waiting on ${w.kind === 'background' ? 'a background job' : 'a command'} · ${age}`;
    return `Waiting · ${w.label} · ${age}`;
  }
  window.waitingWords = waitingWords;

  /** A desk's state, in the one word the room is drawn from. */
  function deskState(d) {
    if (!d.live) return 'away';
    // Another operator's desk asking is waiting on them, not on this viewer
    // (`mine`, board.relay v6): drawn as busy, never as needs-you. Unless it
    // is a question, which anyone on the floor answers (0.17.5): the board
    // says which with `answerable` (promptAnswerable).
    if (d.session?.awaiting_kind) return askIsMine(d) ? 'needs-you' : 'working';
    // The server's answer, not a second reading of the same two columns. It
    // used to be `hosted.state === 'working' || last_turn.role === 'tool'` right
    // here, which was fine until the stop sign needed the same fact: a desk
    // drawn as working with a sign that would not light is the drift this file
    // keeps warning about.
    if (d.working) return 'working';
    return 'here';
  }

  /* ---------- drawing ---------- */

  /* Where a storey's desks stand, and how large the room is, is floorPlan's
     ("a meeting on the floor: what the page decides"): a desk's place stopped
     being a function of its index the day a meeting got a box of its own. */

  /* ---------- the service bell ---------- */

  const ringKey = (channel, agent) => `${channel}|${agent}`;

  /**
   * Why this desk cannot be nudged, or null if it can.
   *
   * The server decides; this only reads the answer. It was derived here at
   * first, from `hosted`, and that lasted a day: reading `held` treated "no
   * window open at all" as no different from "our own window has it", so a desk
   * whose session had ended the previous evening showed a live bell offering to
   * nudge nobody. The board's button had always asked the server. Now both do,
   * and there is one place left where the answer can be wrong. (That bell is
   * live again today, on purpose and labelled — ringing it opens the window
   * first. See nudgeable() for why, and `wake` in bell() for how it shows.)
   */
  const nudgeBlock = (d) => (d?.nudge?.ok ? null : d?.nudge?.reason ?? 'Nothing is known about this desk yet.');
  /* And whether its turn can be stopped. Same shape, and used the same way: the
     control stays where it is and dims, with the server's reason on hover. A
     control that vanishes tells you nothing. */
  const stopBlock = (d) => (d?.stop?.ok ? null : d?.stop?.reason ?? 'Nothing is known about this desk yet.');

  /* How long one peal lasts, read from the stylesheet rather than repeated
     here. CSS owns the timing — the same arrangement --thought-ms has, and for
     the same reason: two numbers that must agree should be one number. */
  let ringMs = null;
  function ringPeriod() {
    if (ringMs === null) {
      const cs = getComputedStyle(document.documentElement);
      const num = (name, fallback) => {
        const v = parseFloat(cs.getPropertyValue(name));
        return Number.isFinite(v) && v > 0 ? v : fallback;
      };
      // The last arc starts (RINGS - 1) steps in and runs a full duration, so
      // that is when the peal is over.
      ringMs = num('--ring-step', 180) * (RINGS - 1) + num('--ring-dur', 970);
    }
    return ringMs;
  }

  /** How long a refused bell stays marked before it goes back to normal. */
  const REFUSED_MS = 2500;
  /** The word a bell types. One literal, because the bubble is matched on it. */
  const NUDGE_WORD = 'nudge';
  /** How long after the boxes of a meeting moved up a ✕ takes no press: as app.js's AO_CONFIRM_MS, for the second press of a double one. */
  const MEET_MOVED_MS = 600;

  const deskBell = (channel, agent) =>
    document.querySelector(`.desk[data-channel="${CSS.escape(channel)}"][data-agent="${CSS.escape(agent)}"] .bell`);

  /**
   * Put a bell into (or out of) its peal.
   *
   * Called from two places for one reason: a room is only rebuilt when its
   * signature changes, and striking a bell changes nothing the signature is
   * made of — so waiting for the rebuild meant the first ring after a quiet
   * spell never appeared at all. bell() calls this at build time so a peal
   * survives a rebuild; ring() calls it on the live node so a peal starts
   * without one.
   */
  function paintRing(node, since) {
    if (!node) return;
    node.classList.toggle('ringing', !!since);
    node.classList.remove('refused');
    if (since) node.style.setProperty('--ring-phase', `${-(Date.now() - since)}ms`);
    else node.style.removeProperty('--ring-phase');
  }

  const ringingSince = (k) => {
    const at = ui.rings.get(k);
    if (at === undefined) return null;
    if (Date.now() - at < ringPeriod()) return at;
    ui.rings.delete(k);
    return null;
  };

  /**
   * Strike a desk's bell: deliver the nudge, then ring — and show it as
   * sending in the panel, if that desk's is open, exactly as the board's
   * Nudge button does through floorNudged().
   *
   * In that order, and it matters. The ring is the operator's evidence that
   * something was sent, so it must not play for a nudge the board refused —
   * a bell that rings whatever happened is a bell that means nothing. The wait
   * is one round trip to localhost, and the plunger is what covers it.
   *
   * The bubble used to be missing here. The bell rang and that was all, so on
   * a desk mid-turn — where the word sits queued until the next step — nothing
   * on screen said the nudge was in line, and the operator was left trusting
   * the ring against a chat panel that showed nothing. The ring says "sent";
   * the amber bubble is what says "the desk has it".
   */
  // Returns the board's words when it refused, so a caller with no drawn
  // bell to put them on (a meeting room's participant, issue #44) can say
  // them; null when the nudge went.
  async function strike(channel, agent) {
    const k = ringKey(channel, agent);
    if (ringingSince(k)) return null;         // already pealing; the click is rejected
    try {
      const r = await fetch('./api/floor/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ channel, agent, text: NUDGE_WORD }),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error ?? `nudge failed (${r.status})`);
    } catch (err) {
      // Quote what came back rather than guessing at a cause: a bell that
      // refuses for its own reasons and a bell repeating the board's are
      // different things, and only one of them tells you where to look.
      const node = deskBell(channel, agent);
      if (node) {
        const tip = node.querySelector('title');
        const was = tip?.textContent;
        node.classList.add('refused');
        if (tip) tip.textContent = String(err.message).slice(0, 140);
        setTimeout(() => {
          node.classList.remove('refused');
          if (tip && was != null) tip.textContent = was;
        }, REFUSED_MS);
      }
      return String(err.message ?? err);
    }
    window.floorNudged(channel, agent, NUDGE_WORD);
    return null;
  }

  /** Start a peal on a desk, whoever asked for it. */
  function ring(channel, agent) {
    const k = ringKey(channel, agent);
    const at = Date.now();
    ui.rings.set(k, at);
    paintRing(deskBell(channel, agent), at);
    tick();
    // A ring that ends between two rebuilds would otherwise keep its class
    // until the next one. That is not cosmetic: under `prefers-reduced-motion`
    // the arcs are held up by the class rather than by an animation, so a bell
    // left marked is a bell left ringing on screen forever. Clear it on the
    // peal's own clock, off the node as well as out of the map.
    setTimeout(() => {
      if (ui.rings.get(k) !== at) return;      // struck again since; that peal owns it now
      ui.rings.delete(k);
      paintRing(deskBell(channel, agent), null);
    }, ringPeriod() + 60);
  }

  /** One sound arc: `i` counts outward from the bell, `side` is -1 left, +1 right. */
  function ringArc(side, i) {
    const r = RING_R + i * RING_GAP;
    const at = (deg) => {
      const a = (deg * Math.PI) / 180;
      return `${(BELL_CX + side * r * Math.sin(a)).toFixed(2)} ${(RING_CY - r * Math.cos(a)).toFixed(2)}`;
    };
    return `M ${at(RING_A0)} A ${r} ${r} 0 0 ${side > 0 ? 1 : 0} ${at(RING_A1)}`;
  }

  /**
   * The bell itself: base, dome, plunger, and six arcs of sound.
   *
   * The three parts are three shades of the desk's own furniture colour rather
   * than three colours, so the bell reads as one object made of one material —
   * and each part is a clear step from the one it touches, which is the only
   * way a solid shape this small stays legible at floor zoom.
   */
  function bell(d, channel) {
    const blocked = nudgeBlock(d);
    // A desk with no window keeps a working bell: ringing it opens the window
    // first — the conversation resumes — and then nudges. It is drawn half-lit
    // and says so on hover, so nobody opens a session by surprise. The server
    // decides this too (`opens`), for the reason nudgeBlock() gives.
    const wakes = !blocked && !!d?.nudge?.opens;
    const label = blocked ? `Cannot nudge ${d.persona}`
      : wakes ? `Nudge ${d.persona} — opens their window first`
      : `Nudge ${d.persona}`;
    const k = ringKey(channel, d.agent);
    const since = ringingSince(k);
    // Auto-nudge: the bell in a ring while the board nudges this agent, the
    // ring in four caution dashes while that is paused (brief §3).
    const auto = d?.autopilot?.on ? (d.autopilot.paused ? 'paused' : 'on') : null;
    const autoSays = auto ? autoTitle(d.autopilot, clock) : '';
    const g = el('g', {
      class: `bell${blocked ? ' blocked' : ''}${wakes ? ' wake' : ''}${auto ? ` auto auto-${auto}` : ''}`,
      'data-act': 'nudge',
      'data-channel': channel,
      'data-agent': d.agent,
      role: 'button',
      tabindex: blocked ? null : '0',
      'aria-disabled': blocked ? 'true' : null,
      'aria-label': label,
    });
    // SVG has no title attribute — the tooltip is a child element. The reason
    // comes from the same three cases the server refuses with, so hovering a
    // dead bell says what the dialog's disabled button would have said.
    const tip = el('title');
    tip.textContent = [blocked ?? label, autoSays].filter(Boolean).join('\n');
    g.appendChild(tip);
    if (auto) {
      const r = BASE_W * 0.79;
      // On: 1 px at any zoom, in the accent at a lower opacity (costmo,
      // 2026-12-02: "a little more subtle"; site-designer's numbers, which
      // still clear 3:1 on the floor). Paused keeps its weight: it asks.
      const ring = el('circle', { cx: BELL_CX, cy: BELL_FOOT - BASE_H - DOME_R * 0.45, r, class: 'bellAuto' });
      if (auto === 'paused') {
        ring.setAttribute('stroke-width', (BASE_W * 0.11).toFixed(2));
        const q = (2 * Math.PI * r) / 4;
        ring.setAttribute('stroke-dasharray', `${(q * 0.7).toFixed(2)} ${(q * 0.3).toFixed(2)}`);
      }
      g.appendChild(ring);
    }
    // How far the plunger travels. Geometry, so it is set here and not in the
    // stylesheet, and it is half the post rather than a fixed distance: at the
    // bell's true proportions a fixed 3 units was most of the post's visible
    // height, and the knob drove itself into the dome.
    g.style.setProperty('--press-depth', `${(POST_H / 2).toFixed(2)}px`);

    // A rebuilt node restarts its animation at 0%, which for a one-shot peal
    // means starting over — the same fault the thought dots had, fixed the same
    // way: the animation is anchored to the wall clock, so a bell rebuilt
    // two-thirds of the way through a ring picks up two-thirds of the way in.
    paintRing(g, since);

    // Sound first, so the bell is drawn over it: arcs struck from behind the
    // plunger read as leaving it, arcs on top read as lying across it.
    const sound = el('g', { class: 'bellSound' });
    for (let i = 0; i < RINGS; i += 1) {
      for (const side of [-1, 1]) {
        const arc = el('path', { d: ringArc(side, i), class: 'bellRing' });
        arc.style.setProperty('--ring-i', String(i));
        sound.appendChild(arc);
      }
    }
    g.appendChild(sound);

    // The plunger is one group so the press moves post and knob together.
    const plunger = el('g', { class: 'bellPlunger' });
    plunger.appendChild(el('rect', {
      // Two units longer than it looks: the tail runs into the dome, so the
      // press has somewhere to go without opening a gap under the knob.
      x: BELL_CX - POST_W / 2, y: POST_TOP, width: POST_W, height: POST_H + 2, class: 'bellPost',
    }));
    plunger.appendChild(el('ellipse', { cx: BELL_CX, cy: POST_TOP, rx: KNOB_RX, ry: KNOB_RY, class: 'bellKnob' }));
    g.appendChild(plunger);

    const domeY = BELL_FOOT - BASE_H;
    g.appendChild(el('path', {
      d: `M ${BELL_CX - DOME_R} ${domeY} A ${DOME_R} ${DOME_R} 0 0 1 ${BELL_CX + DOME_R} ${domeY} Z`,
      class: 'bellDome',
    }));
    g.appendChild(el('rect', {
      x: BELL_CX - BASE_W / 2, y: domeY, width: BASE_W, height: BASE_H, rx: BASE_H / 2, class: 'bellBase',
    }));

    // The pad goes last, over the painted parts, for the reason the nameplate's
    // does: a click that lands on a glyph or a stroke reports that shape, and
    // routing up from whatever was hit is what sent clicks to the wrong desk
    // before. One target, no walk.
    //
    // Deliberately larger than the bell, and it does not shrink with it. At the
    // proportions a bell actually has against a person, the object is a few
    // units across — accurate, and much too small to aim at. The pad is sized
    // for the pointer instead, filling the strip the bell sits in without
    // reaching the avatar's shoulders at PERSON_X - BODY_R.
    const padW = Math.max(BASE_W + 16, 30);
    const padTop = POST_TOP - KNOB_RY - 8;
    g.appendChild(el('rect', {
      x: BELL_CX - padW / 2, y: padTop, width: padW, height: BELL_FOOT + 2 - padTop, class: 'bellHit',
    }));
    return g;
  }

  /* ---------- the monitor ---------- */

  const screenKey = (channel, agent) => `${channel}|${agent}`;

  /** A command as one line of terminal: whitespace collapsed, tail trimmed. */
  const oneLine = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, SCREEN_CHARS);

  /**
   * Hand a desk's monitor whatever it has not typed yet.
   *
   * Called from desk() on every rebuild, which is also every poll that changed
   * anything — so a command that has just landed is queued the moment the room
   * redraws. Ids are monotonic, so `since` is all the bookkeeping needed to tell
   * a new command from one already on the glass; a Set of seen ids would grow
   * for as long as the page is open.
   *
   * A desk that has stopped working loses its state entirely, which blanks the
   * screen and means the next spell of work starts from a clear one.
   */
  function feedScreen(k, commands, working) {
    if (!working) { ui.screens.delete(k); return null; }
    let st = ui.screens.get(k);
    if (!st) { st = { since: 0, queue: [], done: [], typing: '', full: '' }; ui.screens.set(k, st); }
    for (const c of commands ?? []) {
      if (c.id <= st.since) continue;
      st.since = c.id;
      const line = oneLine(c.text);
      if (line) st.queue.push(line);
    }
    return st;
  }

  /* Somebody who has asked their system for less motion. Read fresh on every
     tick rather than captured once: the setting can be turned on mid-session,
     and a floor left running overnight should notice.

     The guard has to be here rather than in the stylesheet with the other four,
     because this animation is a string growing by a character rather than a CSS
     property changing — @media cannot reach it. There is a pointer beside
     .screenLine in styles.css so that reading the guards there does not leave
     someone concluding this one was forgotten. */
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;

  /** One character on every monitor that still has something to say. */
  function typeTick() {
    const instant = still?.matches ?? false;
    let moved = false;
    for (const st of ui.screens.values()) {
      if (instant) {
        // No typewriter: land on the finished screen in one step. The commands
        // are still there, and the screen still says work is running by having
        // text on it at all — the same trade the thought dots make, where the
        // trail stays put and only the cycling stops.
        while (st.queue.length) {
          if (st.full) st.done.push(st.full);
          st.full = st.queue.shift();
        }
        while (st.done.length > SCREEN_LINES - 1) st.done.shift();
        if (st.typing !== st.full) { st.typing = st.full; moved = true; }
        continue;
      }
      if (st.typing.length < st.full.length) {
        st.typing = st.full.slice(0, st.typing.length + 1);
        moved = true;
      } else if (st.queue.length) {
        // The finished line scrolls up and the oldest falls off the top.
        if (st.full) st.done.push(st.full);
        while (st.done.length > SCREEN_LINES - 1) st.done.shift();
        st.full = st.queue.shift();
        st.typing = '';
        moved = true;
      }
    }
    typeTeams(instant);
    if (!moved) return;
    for (const el_ of document.querySelectorAll('svg.room .desk, svg.tm-scene')) {
      paintScreen(el_, ui.screens.get(screenKey(el_.dataset.channel, el_.dataset.agent)));
    }
  }

  /** Write a monitor's state onto its glass. No state means a blank screen. */
  function paintScreen(deskEl, st) {
    const rows = deskEl.querySelectorAll('.screenLine');
    const lines = st ? [...st.done, st.typing] : [];
    rows.forEach((row, i) => { row.textContent = lines[i] ?? ''; });
  }

  /** How many desks are scrolled off the left of a collapsed storey. */
  function maxScroll(n) { return Math.max(0, n - COLS); }

  /**
   * Point a storey at its remembered scroll offset and show only the arrows
   * that can still go somewhere.
   *
   * Applied rather than baked into the markup so an arrow click costs one
   * transform instead of a rebuild — rebuilding to scroll would drop :hover,
   * and cancel the sign's roll animation.
   */
  function applyScroll(svg, n) {
    if (!svg?.classList.contains('collapsed')) return;
    const ch = svg.dataset.channel;
    const max = maxScroll(n);
    const off = Math.min(Math.max(0, ui.scroll[ch] ?? 0), max);
    ui.scroll[ch] = off;
    svg.querySelector('.deskTrack')?.setAttribute('transform', `translate(${-off * (DESK_W + GAP)} 0)`);
    const arrow = (dir) => svg.querySelector(`.deskArrow.${dir}`);
    arrow('left')?.classList.toggle('spent', off <= 0);
    arrow('right')?.classList.toggle('spent', off >= max);
  }

  /**
   * The three dots that make a speech bubble a *thought* bubble.
   *
   * They replace the tail triangle. A tail says the words were spoken; dots
   * trailing toward the head say they are being thought, which is what a desk's
   * counter actually reports — the last thing this agent was doing, not
   * something it said to anybody.
   *
   * They run down the bubble's *left* and curve in to the head, on the side away
   * from the monitor. The first attempt dropped them straight down from the
   * middle, and there is only 18 units of clear air between the bubble's
   * underside and the top of the head — three dots in that gap have to be tiny
   * to fit, which is exactly how they read. The person's left is empty desk all
   * the way down, so going that way buys the length that lets them be seen.
   *
   * Laid out in desk space, where the fixed landmarks are, then converted: the
   * person sits at translate(66 22) with the head a circle at (0 4) r 12, so the
   * head occupies desk x 54..78 centred on (66, 26), and the monitor is
   * everything to the right of it. The bubble is centred at x 84 with its
   * underside at y -BUBBLE_LIFT whatever it holds.
   */
  const DOT_R = [6.8, 4.8, 3.2];  // biggest at the bubble, smallest at the head
  const DOT_INSET = 9;            // bubble's left edge to the first dot's centre
  const DOT_GAP = 1;              // clear air under the bubble, so they do not touch
  /* The furthest right the first dot may start, and with it the narrowest a
     bubble is allowed to be — because the trail's room comes from the box's left
     edge, not from the text. A box that shrink-wrapped a two-word status put its
     left edge almost over the head, and the three dots piled up on each other
     with 13 units of run between them where they need about 26. The minimum is
     derived from the trail rather than chosen, so raising a dot's radius cannot
     quietly reintroduce the overlap. */
  const DOT_FIRST_X = 28;
  const BUBBLE_MIN_W = (84 - (DOT_FIRST_X - DOT_INSET)) * 2;   // 130
  // Beside the head's upper-left rather than above it, and standing off it: the
  // last dot used to land 0.3 units from the head, which at a glance is touching.
  const DOT_HEAD = { x: 51, y: 16 };
  /* How far the trail sags off the straight line between bubble and head. The
     middle dot lands half of this off the chord, so 9 buys about 4.5 units of
     arc — the previous version interpolated the middle dot at fixed fractions
     (0.55 across, 0.62 down) which put it 0.9 units off the line, and 0.9 units
     over a 38-unit run is a straight line as far as the eye is concerned. */
  const DOT_BOW = 9;

  /**
   * One cycle of the dot animation, in ms — read from the stylesheet, which owns
   * it, and cached because it cannot change for the life of the page.
   */
  let thoughtMs = null;
  function thoughtPeriod() {
    if (thoughtMs === null) {
      const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--thought-ms'));
      thoughtMs = Number.isFinite(v) && v > 0 ? v : 1600;
    }
    return thoughtMs;
  }

  function thoughtDots(w, h) {
    // The group is translated to (84, -h - BUBBLE_LIFT), so this is the inverse.
    const toBubble = (p) => ({ x: p.x - 84, y: p.y + h + BUBBLE_LIFT });
    const first = {
      // Never right of DOT_FIRST_X. BUBBLE_MIN_W guarantees the box reaches at
      // least that far left, so the dot is always under it, never floating.
      x: Math.min(84 - w / 2 + DOT_INSET, DOT_FIRST_X),
      y: -BUBBLE_LIFT + DOT_R[0] + DOT_GAP,
    };
    const last = DOT_HEAD;
    // A real quadratic rather than a nudged straight line: the control point is
    // the chord's midpoint pushed out along the chord's normal, so the trail
    // bows consistently whatever the bubble's width does to the chord.
    const dx = last.x - first.x;
    const dy = last.y - first.y;
    const len = Math.hypot(dx, dy) || 1;
    const ctrl = {
      x: (first.x + last.x) / 2 - (dy / len) * DOT_BOW,
      y: (first.y + last.y) / 2 + (dx / len) * DOT_BOW,
    };
    const at = (t) => ({
      x: (1 - t) ** 2 * first.x + 2 * (1 - t) * t * ctrl.x + t ** 2 * last.x,
      y: (1 - t) ** 2 * first.y + 2 * (1 - t) * t * ctrl.y + t ** 2 * last.y,
    });
    const g = el('g', { class: 'thought' });
    // Where the shared cycle is right now, as a negative delay. Set on the group
    // so it inherits to all three circles, and so a room rebuilt mid-cycle
    // resumes rather than restarting — see the note in styles.css.
    const period = thoughtPeriod();
    g.style.setProperty('--thought-phase', `${-(Date.now() % period)}ms`);
    [at(0), at(0.5), at(1)].forEach((p, i) => {
      const q = toBubble(p);
      g.appendChild(el('circle', {
        cx: +q.x.toFixed(2), cy: +q.y.toFixed(2), r: DOT_R[i], class: 'thoughtDot',
      }));
    });
    return g;
  }

  /**
   * "2 open · 2 claimed · 1 done · 0 contracts · 5 msgs" — the board's line.
   *
   * One <text> of tspans rather than five positioned elements: the numbers vary
   * in width, and anything laid out by hand goes ragged the moment a count
   * reaches double digits.
   */
  function statLine(stats, x, y) {
    const s = stats ?? {};
    const parts = [
      [s.open ?? 0, 'open'], [s.claimed ?? 0, 'claimed'], [s.done ?? 0, 'done'],
      [s.contracts ?? 0, 'contracts'], [s.messages ?? 0, 'msgs'],
    ];
    const t = el('text', { x, y, class: 'roomStat' });
    parts.forEach(([n, word], i) => {
      if (i) t.appendChild(el('tspan')).textContent = ' · ';
      t.appendChild(el('tspan', { class: 'roomStatN' })).textContent = String(n);
      t.appendChild(el('tspan')).textContent = ` ${word}`;
    });
    return t;
  }

  /** One scroll arrow, sitting in the floor's own left or right margin. */
  function scrollArrow(dir, geo) {
    const cx = dir === 'left' ? 15 : geo.w - 15;
    const cy = geo.rowY + DESK_BELOW / 2;
    const g = el('g', { class: `deskArrow ${dir}`, 'data-scroll': dir, role: 'button', tabindex: '0' });
    g.appendChild(el('title')).textContent = dir === 'left' ? 'Earlier desks' : 'More desks';
    g.appendChild(el('circle', { cx, cy, r: 13, class: 'arrowChip' }));
    const tip = dir === 'left' ? cx - 3.5 : cx + 3.5;
    const tail = dir === 'left' ? cx + 3 : cx - 3;
    g.appendChild(el('path', { d: `M ${tail} ${cy - 5} L ${tip} ${cy} L ${tail} ${cy + 5}`, class: 'arrowGlyph' }));
    return g;
  }

  /**
   * Hair, which is the whole of the difference between one avatar and another.
   *
   * Two layers, because the head circle sits between them: `back` is drawn
   * before the head and `front` after it. That ordering is what makes this
   * cheap — the head covers the middle of the back shape, so the silhouette
   * needs no face cut out of it and there is not a clip path or a mask
   * anywhere. Long hair also has to fall *over* the shoulders, and the body is
   * already drawn by then, so back-hair lands in the right place for free.
   *
   * Head is a circle at (0, 4) with r 12; the body starts at y 18. Every number
   * below is in that space.
   */
  const HAIR = {
    neutral: null,
    // A short cut: a cap over the crown, its lower edge swept across to one
    // side. Asymmetry is the only thing that reads as a *style* at this size —
    // a symmetric cap just looks like a darker head.
    male: {
      back: null,
      // Both ends of the arc sit *on* the head circle (r 12 about 0,4), which is
      // what keeps the hairline flush. Ending short of it leaves a sliver of
      // head above the hair that reads as a rendering fault, and closing the
      // path back past the edge leaves a spur — two shapes tried before this.
      front: 'M -11.8 6 A 12 12 0 0 1 11.3 0 C 4 4 -3 2 -11.8 6 Z',
    },
    // Long hair, as two pieces around the figure rather than one on top of it.
    //
    // The back is a plain dome and carries no face cut-out at all: the head is
    // drawn over its middle, so carving one only opened a hole that showed the
    // room through the neck. It also sits *behind* the body, which is what
    // stops it covering the torso — the torso is the seat colour, and the seat
    // colour is how a desk stays recognisable, so hair must never paint over
    // it. What is left is hair spilling past the shoulders on both sides.
    female: {
      // No split in the silhouette. A gap between the locks would be the neck
      // on a real figure, but these have no neck — the head sits straight on
      // the shoulders — so the gap read as two pigtails instead. Splitting it
      // lower was tried and is invisible: the body covers that band anyway.
      back: 'M -14 24 C -16 6 -14 -6 0 -6 C 14 -6 16 6 14 24 Z',
      front: 'M -12 4 A 12 12 0 0 1 12 4 C 7 -5 -7 -5 -12 4 Z',
    },
  };

  /** A person: head, shoulders, and a chair back. Drawn rather than sprited so
   *  there is no asset licence anywhere in this repo and no build step to add. */
  function person(state, seat, d) {
    const g = el('g', { class: `person ${state}`, 'data-seat': seat });
    // Colours arrive already resolved and are handed to CSS as variables, so
    // the stylesheet still owns *how* the figure is painted (including what
    // happens when the desk is away) while the server owns *which* colours.
    g.style.setProperty('--shirt', d.shirt);
    g.style.setProperty('--hair', d.hair);
    g.style.setProperty('--skin', d.skin);
    const hair = HAIR[d.gender] ?? null;
    g.appendChild(el('ellipse', { cx: 0, cy: 46, rx: 26, ry: 6, class: 'shadow' }));
    // Behind the body on purpose — see the note on `female.back` above.
    if (hair?.back) g.appendChild(el('path', { d: hair.back, class: 'hair' }));
    g.appendChild(el('path', { d: 'M -20 44 q 0 -26 20 -26 q 20 0 20 26 z', class: 'body' }));
    g.appendChild(el('circle', { cx: 0, cy: 4, r: 12, class: 'head' }));
    if (hair?.front) g.appendChild(el('path', { d: hair.front, class: 'hair' }));
    return g;
  }

  /** The desk's monitor and its glass, onto `g` (the floor's desk, and the Teams view's). */
  function monitorOn(g, waits) {
    // The monitor sits on the desk beside them and lights up only when something
    // is really running — it is the one piece of furniture carrying state.
    g.appendChild(el('rect', { x: 100, y: 36, width: 42, height: 28, rx: 3, class: 'monitor' }));
    // A nested <svg> so anything drawn on the screen is clipped by the screen's
    // own bounds — the same trick the counter's blind uses, and for the same
    // reason: a line of text longer than the glass has to run off the edge, not
    // across the desk. Its contents are in screen-local coordinates.
    const glass = el('svg', { x: SCREEN_X, y: SCREEN_Y, width: SCREEN_W, height: SCREEN_H, class: 'glass' });
    glass.appendChild(el('rect', { x: 0, y: 0, width: SCREEN_W, height: SCREEN_H, rx: 2, class: 'screen' }));
    const feed = el('g', { class: 'screenText' });
    for (let i = 0; i < SCREEN_LINES; i += 1) {
      feed.appendChild(el('text', { x: SCREEN_PAD, y: SCREEN_PAD + SCREEN_ASCENT + i * SCREEN_LINE, class: 'screenLine' }));
    }
    glass.appendChild(feed);
    // Waiting on a job it started (deskWaiting): no typed lines, the glass lit
    // as for work, and an hourglass that turns, holds, turns (v2.39; the
    // motion is the stylesheet's, .hourglass). A test run that typed one line
    // and then ran for an hour used to leave that line frozen on the glass,
    // which read as nothing happening.
    if (waits) {
      const hg = el('g', { class: 'hourglass', transform: 'translate(13 3)' });
      const inner = el('g', { class: 'hourglassTurn' });
      inner.appendChild(el('rect', { x: 0, y: 0, width: 10, height: 1.6, rx: 0.5 }));
      inner.appendChild(el('rect', { x: 0, y: 12.4, width: 10, height: 1.6, rx: 0.5 }));
      inner.appendChild(el('path', { d: HOURGLASS_GLASS, class: 'hourglassGlass' }));
      inner.appendChild(el('path', { d: 'M2.6 12.4C2.8 11 4.2 10.2 5 10.2C5.8 10.2 7.2 11 7.4 12.4Z' }));
      hg.appendChild(inner);
      const tip = el('title', {});
      tip.textContent = waitingWords(waits);
      hg.appendChild(tip);
      glass.appendChild(hg);
    }
    g.appendChild(glass);
  }

  function desk(d, { x, y }, channel) {
    const state = deskState(d);
    const waits = deskWaiting(d);
    const g = el('g', {
      class: `desk ${state}${waits ? ' waiting' : ''}${d.reporting || d.hosted ? '' : ' not-reporting'}${d.hosted ? ' hosted' : ''}`,
      transform: `translate(${x} ${y})`,
      'data-channel': channel,
      'data-agent': d.agent,
      tabindex: '0',
      role: 'button',
      'aria-label': `${d.persona} (${d.agent}) — ${waits ? waitingWords(waits) : state.replace('-', ' ')}`,
    });

    // An invisible pad covering the whole cell, first so everything else draws
    // over it. Without this only the painted shapes are clickable and the gaps
    // between the person, the desk and the nameplate fall through to the floor
    // behind — so a click aimed squarely at somebody's desk does nothing, which
    // is the kind of failure people quietly decide is their own fault.
    g.appendChild(el('rect', {
      // Everything the desk draws, not a fixed box: the pad exists so gaps
      // between the painted parts do not fall through to the floor behind, and
      // it can only do that if it actually reaches the bottom of the cell.
      x: 0, y: -46, width: DESK_W, height: DESK_BELOW + 46, class: 'deskHit',
    }));

    // Order matters and is the whole illusion: the person is drawn first so the
    // desk occludes them from the chest down, which is what "sitting at a desk"
    // looks like. Drawn the other way round they float in front of the monitor.
    const p = person(state, d.seat, d);
    p.setAttribute('transform', `translate(${PERSON_X} ${PERSON_Y})`);
    g.appendChild(p);

    // The counter. A nested <svg> so the blind is clipped by the counter's own
    // edges — no clipPath, and so no page-unique id to collide with, which
    // matters because rooms here are rebuilt wholesale.
    const card = signCard(d);
    const face = el('svg', {
      x: FACE_X, y: FACE_Y, width: FACE_W, height: FACE_H, class: 'face',
    });
    face.appendChild(el('rect', { x: 0, y: 0, width: FACE_W, height: FACE_H, rx: 5, class: 'deskTop' }));

    // The sign gets a viewport of its own, inset by the frame. That is what
    // makes the stitch vanish at the top of the message area rather than
    // sliding out under the desk's own border — the blind is clipped by the
    // sign it runs behind, exactly as the fabric is.
    const sign = el('svg', { x: FRAME, y: FRAME, width: SIGN_W, height: SIGN_H, class: 'sign' });
    sign.appendChild(el('rect', { x: 0, y: 0, width: SIGN_W, height: SIGN_H, rx: 2, class: 'signFace' }));
    if (card) {
      // Compare against what this sign last said. A change puts the old message
      // back on the strip above the new one so there is something to roll away
      // from — a blind with one panel cannot turn.
      const k = rollKey(channel, d.agent);
      const was = ui.sign.get(k);
      if (!was) ui.sign.set(k, { text: card.text, kind: card.kind, from: null, at: 0 });
      else if (was.text !== card.text) {
        ui.sign.set(k, { text: card.text, kind: card.kind, from: was.text, fromKind: was.kind, at: Date.now() });
      }
      const now = ui.sign.get(k);
      const turning = now.from != null && Date.now() - now.at < ROLL_SETTLE_MS;

      const strip = turning
        ? [{ kind: now.fromKind, lines: wrap(now.from, SIGN_CHARS, SIGN_LINES) }, card]
        : [card];
      const blind = el('g', { class: 'blind' });
      blind.style.transform = 'translateY(0px)';
      strip.forEach((c, ci) => {
        const cg = el('g', { class: `card ${c.kind}`, transform: `translate(0 ${ci * CARD_STEP})` });
        const top = (SIGN_H - c.lines.length * SIGN_LINE) / 2 + SIGN_LINE - 3;
        c.lines.forEach((line, li) => {
          const t = el('text', {
            x: SIGN_W / 2, y: top + li * SIGN_LINE, 'text-anchor': 'middle', class: 'signText',
          });
          t.textContent = line;
          cg.appendChild(t);
        });
        blind.appendChild(cg);
        // The seam sits in the gap after every card but the last, so it is
        // genuinely between two messages rather than painted over either. It
        // starts just below the viewport and ends just above it: by the time
        // the new message has settled the stitch has gone out of the top.
        if (ci < strip.length - 1) {
          blind.appendChild(el('rect', {
            x: 0, y: ci * CARD_STEP + SIGN_H, width: SIGN_W, height: BAR_H, class: 'stitch',
          }));
        }
      });
      sign.appendChild(blind);
      if (turning && now.played) {
        // The sweep already happened and the settle window has not closed yet.
        // Land on the new message without replaying it: a room rebuilt in that
        // gap would otherwise run the seam past a second time, for a change
        // that happened once.
        blind.style.transform = `translateY(${-CARD_STEP}px)`;
      } else if (turning) {
        now.played = true;
        // Two frames, not one: the strip has to be in the document and painted
        // at its old offset before the new offset can be a transition rather
        // than a starting value.
        requestAnimationFrame(() => requestAnimationFrame(() => {
          blind.style.transform = `translateY(${-CARD_STEP}px)`;
        }));
      }
    }
    face.appendChild(sign);
    // On top of the words, exactly as on the nameplate: the sign's own text
    // would otherwise be what a click reports, and routing up from a glyph is
    // what sent clicks to the wrong place last time. One pad, one target.
    face.appendChild(el('rect', { x: 0, y: 0, width: FACE_W, height: FACE_H, class: 'faceHit' }));
    g.appendChild(face);

    monitorOn(g, waits);
    // Paint straight away rather than waiting for the next tick: this node was
    // created a moment ago by a rebuild, and a blank frame between rebuilds is
    // the flicker the state exists to avoid.
    paintScreen(g, feedScreen(screenKey(channel, d.agent), d.commands, state === 'working' && !waits));

    // The bell, on the far side of the desk from the monitor. Drawn after the
    // counter so its foot sits on the counter's top edge exactly as the
    // monitor's does — both are objects standing on the desk, not beside it.
    g.appendChild(bell(d, channel));

    // Nameplate. The persona leads because that is what people will say out
    // loud; the real agent name follows because that is what the .mcp.json says
    // and someone will eventually need to match the two up.
    const plate = el('g', {
      class: 'plate',
      transform: `translate(84 ${PLATE_Y})`,
      'data-act': 'details',
      'data-channel': channel,
      'data-agent': d.agent,
      role: 'button',
      tabindex: '0',
    });
    // Each line is one line, cut to fit with "…" (plateLine), and a cut
    // plate carries both lines whole as its hover: the browser's own
    // tooltip, which is all costmo asked for to read the rest.
    // The meeting's lead (0.17.14, site-designer's v1.1): the flag before its
    // name, in the meeting's box. The floor shows the lead and never sets it.
    // Flag and name are centred together, and the name is cut that much
    // shorter, so neither runs out of the box.
    const leads = leadsMeeting(d, channel);
    const name = plateLine('plateName', plateName(d), 0, '', leads ? { maxW: PLATE_MAX_W - PLATE_FLAG_W, x: PLATE_FLAG_W / 2 } : {});
    plate.appendChild(name.node);
    if (leads) {
      const w = textWidth('plateName', name.node.textContent);
      // The pole spans the name's cap height, the cap line to the baseline
      // (costmo, 0.17.15: "They should match size"; site-designer's rule):
      // the glyph's 12.8-unit pole at 0.67 is the 12px name's 8.6.
      const flag = el('g', { class: 'plateLead', transform: `translate(${PLATE_FLAG_W / 2 - w / 2 - PLATE_FLAG_W} -9.7) scale(0.67)` });
      flag.innerHTML = LEAD_FLAG;
      const tip = el('title');
      tip.textContent = `${plateName(d)} leads this meeting`;
      flag.appendChild(tip);
      plate.appendChild(flag);
    }
    const role = plateLine('plateRole', String(d.agent), 15, plateState(d));
    plate.appendChild(role.node);
    if (name.cut || role.cut) {
      const tip = el('title');
      tip.textContent = `${plateName(d)}\n${plateRole(d)}`;
      plate.appendChild(tip);
    }
    // The pad goes LAST, so it lies over the words rather than behind them.
    //
    // Behind them, every click had to be routed by walking up from whatever it
    // landed on, and a click on a glyph reported the glyph. That worked here
    // and did not on the machine that matters, where hitting the words opened
    // the conversation and only the margin around them opened this card. On
    // top, the pad is the only thing in the plate that can be hit at all, so
    // there is no walk to get wrong — the whole nameplate is one target.
    // Transparent fill is still painted, so it takes the click; the words are
    // still readable through it, and `.plate:hover` still lights them.
    plate.appendChild(el('rect', { x: -74, y: -13, width: 148, height: 34, class: 'plateHit' }));
    g.appendChild(plate);

    // The tray. These are buttons, not labels — they open the board's own
    // dialogs, which is the whole reason a count here and a count there can
    // never come to mean different things.
    const pills = signPills(d);
    if (pills.length) {
      const width = (q) => `${q.mark} ${q.n}`.length * 6 + 12;
      const total = pills.reduce((sum, q) => sum + width(q), 0) + (pills.length - 1) * 6;
      let px = (DESK_W - total) / 2;
      for (const q of pills) {
        const w = width(q);
        const pg = el('g', {
          class: `pill ${q.cls}`,
          transform: `translate(${px} ${PILL_Y})`,
          'data-act': q.act,
          'data-kind': q.kind ?? null,
          'data-channel': channel,
          'data-agent': d.agent,
          role: 'button',
          tabindex: '0',
        });
        pg.appendChild(el('rect', { x: 0, y: 0, width: w, height: PILL_H, rx: PILL_H / 2, class: 'pillBox' }));
        const pt = el('text', { x: w / 2, y: PILL_H / 2 + 4, 'text-anchor': 'middle', class: 'pillText' });
        pt.textContent = `${q.mark} ${q.n}`;
        pg.appendChild(pt);
        const tip = el('title');
        tip.textContent = q.title;
        pg.appendChild(tip);
        g.appendChild(pg);
        px += w + 6;
      }
    }

    // What this agent last SAID, wrapped to a box that cannot reach the desk next
    // door. Deliberately not the last *turn*: that is usually a tool call, so
    // the bubble spent most of its life reading "Bash: grep -rn ..." — the one
    // thing the chat panel behind it already shows in full, and the thing an
    // operator is least likely to need at a glance. It also meant the bubble
    // changed on every tool call, which is many times a minute. Commands have
    // their own home now: the monitor types them out (see screenLines).
    //
    // A desk that has just been spoken to says so, whatever it said last. An
    // agent can take minutes to get its first words out, and for all of those
    // minutes the bubble was still showing its answer to the previous
    // question — so a desk given new work looked exactly like one that had not
    // heard you. This is the one case where the bubble is not a quotation.
    // A compacting desk says so in its bubble: it is doing nothing else, and
    // for 10–150 s a quotation of its last reply would read as idle.
    const said = bubbleSays(d, state === 'needs-you', THINKING);
    if (said) {
      const lines = wrap(said, PER_LINE, BUBBLE_LINES);
      if (lines.length) {
        const w = Math.min(BUBBLE_W, Math.max(BUBBLE_MIN_W, Math.max(...lines.map((l) => l.length)) * CHAR_W + 16));
        const h = bubbleHeight(lines.length);
        const b = el('g', { class: 'bubble', transform: `translate(84 ${-h - BUBBLE_LIFT})` });
        b.appendChild(el('rect', { x: -w / 2, y: 0, width: w, height: h, rx: 8, class: 'bubbleBox' }));
        lines.forEach((line, li) => {
          const t = el('text', {
            x: 0, y: BUBBLE_PAD + BUBBLE_ASCENT + li * BUBBLE_LINE,
            class: 'bubbleText', 'text-anchor': 'middle',
          });
          t.textContent = line;
          b.appendChild(t);
        });
        b.appendChild(thoughtDots(w, h));
        g.appendChild(b);
      }
    }

    // The one thing that must never be missed.
    if (state === 'needs-you') {
      const badge = el('g', { class: 'needs', transform: 'translate(126 12)' });
      badge.appendChild(el('circle', { cx: 0, cy: 0, r: 11, class: 'needsDot' }));
      const t = el('text', { x: 0, y: 4, 'text-anchor': 'middle', class: 'needsMark' });
      t.textContent = '!';
      badge.appendChild(t);
      g.appendChild(badge);
    }

    // Bulk selection's checkbox, when the room is selecting (issue #23).
    // Last, so it lies over the bubble's thought trail, which runs through
    // the same corner.
    if (ui.select.has(channel)) {
      g.classList.toggle('checked', !!ui.select.get(channel)?.has(d.agent));
      g.appendChild(selBox(d, channel));
    }

    return g;
  }

  /*
   * A desk on the Teams view (0.18.4): the floor's own person, monitor and
   * bell, the same functions the floor draws with, set on a bar of desk the
   * way the tablet's desk is (its desk.json: the bell, the person, the
   * computer, one group). No counter sign, nameplate, bubble or tray: the
   * Teams view says no words a desk said (site-designer's spec, A8), and
   * draws the nameplate and the state line itself, in HTML, so they clamp.
   *
   * In the floor desk's own units, cut to the box the three stand in: x 4 to
   * 164, y 0 to 74 (the "!" at 126,12 is the top; Autopilot's ring round the
   * bell, the bottom). The bell is drawn but not pressed here: the Teams
   * view lays a button of its own over it, a 32 px target the drawn bell's
   * pad is not at this size (TEAM_BELL_AT is where its middle is). The svg
   * is not `.desk[data-channel]`, so the floor's deskBell() never finds it
   * and the floor's click handlers (svg.room only) never see it. The "!" is
   * always drawn and shown by visibility, so it moves nothing (Rule 0).
   */
  const TEAM_SCENE = { x: 4, y: 0, w: 160, h: 74 };
  const TEAM_BELL_AT = {
    x: (BELL_CX - TEAM_SCENE.x) / TEAM_SCENE.w,
    y: (BELL_FOOT - BASE_H - DOME_R * 0.45 - TEAM_SCENE.y) / TEAM_SCENE.h,
  };
  /*
   * The Teams view's glass is the tablet's, not the floor's (costmo,
   * 2026-12-11: "when agent is working, the screen is green and the lines are
   * arbitrary and animated (not repeating the actual commands like they do on
   * the floor view). The purpose of this view is to be able to see everything
   * at once, and the green that was chosen for the iPad/tablet Team view
   * makes the activity stand out in a field of agent desks."). The marks are
   * the phone's desk.json monitor.lines, in glass-local units: four rows,
   * each typing out 1.4 a tick; when the fourth is full they move up a row
   * and a new fourth starts at a width between 10 and 32. They say nothing
   * the agent did. Under reduced motion, the first three, still.
   *
   * Two faults this replaced, both on try184 (costmo's 5:48 shot): an idle
   * desk's tile showed the floor's last commands, because the typewriter
   * painted every svg.tm-scene from the floor's own screens, which nothing
   * clears while the floor is not drawn; and that tile's figure read smaller.
   */
  const TM_ROWS = [[1.9, 21], [6.2, 30], [10.5, 13], [14.8, 25]];
  const TM_STEP = 1.4;
  const tmTyping = new Map();   // screenKey -> { widths, count, width }

  function typeTeams(instant) {
    const seen = new Set();
    for (const row of document.querySelectorAll('svg.tm-scene .tm-typing')) {
      const svg = row.closest('svg.tm-scene');
      const k = screenKey(svg.dataset.channel, svg.dataset.agent);
      let st = tmTyping.get(k);
      if (!st) { st = { widths: TM_ROWS.map((r) => r[1]), count: 1, width: 0 }; tmTyping.set(k, st); }
      // Under reduced motion the paint draws three still marks whatever this says.
      if (!seen.has(k)) {
        const full = st.widths[st.count - 1];
        if (st.width + TM_STEP < full) st.width += TM_STEP;
        else if (st.count < TM_ROWS.length) { st.count += 1; st.width = 0; }
        else { st.widths = [...st.widths.slice(1), 10 + Math.random() * 22]; st.width = 0; }
      }
      seen.add(k);
      paintTyping(row, st, instant);
    }
    for (const k of tmTyping.keys()) if (!seen.has(k)) tmTyping.delete(k);
  }

  function paintTyping(row, st, instant) {
    const shown = instant
      ? TM_ROWS.slice(0, 3).map((r) => r[1])
      : st.widths.slice(0, st.count).map((w, i) => (i === st.count - 1 ? st.width : w));
    row.querySelectorAll('rect').forEach((r, i) => {
      const w = shown[i];
      r.setAttribute('width', w === undefined ? 0 : Math.round(w * 100) / 100);
    });
  }

  function teamScene(d, channel, { faded = false, glass = null } = {}) {
    // A desk the Teams view reads as asleep or offline keeps its own colours
    // and fades (the tablet's figureOpacity, task 497), where the floor greys
    // an away desk out: drawn as here, under the view's own fade.
    const state = faded && deskState(d) === 'away' ? 'here' : deskState(d);
    const waits = deskWaiting(d);
    const svg = el('svg', {
      class: 'tm-scene', viewBox: `${TEAM_SCENE.x} ${TEAM_SCENE.y} ${TEAM_SCENE.w} ${TEAM_SCENE.h}`,
      'data-channel': channel, 'data-agent': d.agent, 'aria-hidden': 'true', focusable: 'false',
    });
    const g = el('g', { class: `desk ${state}${waits ? ' waiting' : ''}${faded ? ' tm-fade' : ''}` });
    const p = person(state, d.seat, d);
    p.setAttribute('transform', `translate(${PERSON_X} ${PERSON_Y})`);
    g.appendChild(p);
    // The desk's top, where the floor's counter is: it hides the person from
    // the chest down, which is what sitting at a desk looks like.
    g.appendChild(el('rect', { x: TEAM_SCENE.x, y: FACE_Y, width: TEAM_SCENE.w, height: 10, rx: 3, class: 'deskTop' }));
    monitorOn(g, waits);
    const gl = g.querySelector('svg.glass');
    // No text rows on this glass at all, so the typewriter (which paints every
    // svg.tm-scene's rows from the floor's own screens) has nothing to type on.
    gl.querySelector('.screenText')?.remove();
    if (glass) gl.classList.add(glass === 'on' ? 'tm-on' : 'tm-needs');
    if (glass === 'on' && !waits) {
      const row = el('g', { class: 'tm-typing' });
      for (const [y] of TM_ROWS) row.appendChild(el('rect', { x: 1.4, y, width: 0, height: 1.7, rx: 0.6 }));
      gl.appendChild(row);
      const st = tmTyping.get(screenKey(channel, d.agent));
      if (st) paintTyping(row, st, still?.matches ?? false);
    }
    const b = bell(d, channel);
    // Not a control here: the Teams view's own button lies over it.
    for (const a of ['data-act', 'data-channel', 'data-agent', 'role', 'tabindex', 'aria-label', 'aria-disabled']) b.removeAttribute(a);
    b.querySelector('title')?.remove();
    b.classList.add('tm-bellArt');
    // What the bell's fill says (spec A6): due, just nudged, or nothing.
    const n = d.nudge ?? null;
    if (n?.due) b.classList.add('tm-due');
    else if (n?.nudged_at) b.classList.add('tm-quiet');
    g.appendChild(b);
    const mark = el('g', { class: 'needs tm-mark', transform: 'translate(126 12)', visibility: state === 'needs-you' ? 'visible' : 'hidden' });
    mark.appendChild(el('circle', { cx: 0, cy: 0, r: 11, class: 'needsDot' }));
    const t = el('text', { x: 0, y: 4, 'text-anchor': 'middle', class: 'needsMark' });
    t.textContent = '!';
    mark.appendChild(t);
    g.appendChild(mark);
    svg.appendChild(g);
    return svg;
  }

  /*
   * What src/ui/teams.js reads off the floor, so it draws from the same
   * payload with the same functions and derives nothing twice (0.18.4).
   */
  window.floorTeams = {
    payload: () => floor,
    read: () => floorRead,
    floors: () => (floor ? onFloor() : []),
    drawn: (c) => floorRows(c).drawn,
    scene: teamScene,
    bellAt: TEAM_BELL_AT,
    sceneBox: TEAM_SCENE,
    state: (d) => deskState(d),
    waiting: (d) => deskWaiting(d),
    waitingWords: (w) => waitingWords(w),
    plateName: (d) => plateName(d),
    peopleSaid: (names) => peopleSaid(names),
    face: (d) => autoFace(d ?? {}),
    title: (ch) => floorTitle(ch),
    blocked: (d) => nudgeBlock(d),
    nudged: (channel, agent) => window.floorNudged(channel, agent, NUDGE_WORD),
    ringing: (channel, agent) => ringingSince(ringKey(channel, agent)),
    paintRing: (node, since) => paintRing(node, since),
    ringMs: () => ringPeriod(),
    openMeetingAt: (id, at) => openMeetingAt(id, at),
    pointerOf: (e, node) => pointerOf(e, node),
    // The Teams view's Start a meeting (task 497, the tablet's): the floor's
    // own way to start one, on that team's floor, select desks already on,
    // so the next press is the desks and then Meeting room.
    startMeeting: (channel) => {
      setView('floor');
      setFloor(channel);
      if (!ui.select.has(channel)) toggleSelecting(channel);
    },
    // A desk opened from Teams is the floor's one chosen desk: a desk that
    // still holds focus from before would wear the focus ring beside it
    // (desktop-dev's walk184 t5, site-designer: "clear it").
    openDesk: async (channel, agent) => {
      await window.floorOpenDesk(channel, agent, { follow: true });
      const a = document.activeElement;
      if (a?.closest?.('#floor-rooms .desk') && !(a.dataset.channel === channel && a.dataset.agent === agent)) a.blur();
    },
    view: () => ui.view ?? null,
    floorTab: () => !!ui.floorTab,
    setView: (v) => setView(v),
    tick: () => tick(),
  };

  let clipSeq = 0;

  /**
   * Is the floor being drawn as a building?
   *
   * Only with two or more channels, and for the same reason the floor picker
   * appears only then: one storey is not a building, and collapsing it would
   * hide desks behind a scroll arrow with no chip anywhere offering the way
   * back out.
   */
  function inBuilding() { return !ui.floorFilter && onFloor().length > 1; }

  /* The channels the building is made of, and the ones put away.

     One way to put a floor away: archive, the server's flag, shared and
     audited. A put-away floor is not a storey, is not in the picker, and is
     drawn in one place on this view — the pill list under "all floors",
     where clicking it restores. The floor can put one away too (the control
     on each storey opens the board's own channel dialog), so the list of
     rooms is a place you can put a room away from without walking into it.

     There used to be a second way, a browser-local "minimize" that this view
     read off the board and kept out of the building alongside archived
     rooms, with both kinds behind a separator at the end of the picker. The
     two were undone in different places and looked alike; see the section
     comment above `onBoard` in app.js for why it went and must not return.

     The totals stay the server's: archived is out of them there, because the
     count of floors in this building is the same number for everyone looking
     at it, and nothing here re-derives them from the same rows.

     Both lists come from app.js — `onBoard`, `putAway`, `pillBar` — so the two
     views cannot disagree about which floors are on them. The `?.` and the
     fallback are the cross-script contract: loading this file alone must not
     crash, but it is not a second definition of "put away". */
  const onFloor = () => window.onBoard?.(floor.channels) ?? (floor.channels ?? []).filter((c) => !c.archived);
  const shelved = () => window.putAway?.(floor.channels) ?? [];

  /* ---------- a meeting on the floor: what the page decides ---------- */

  /*
   * Desks in a meeting room are drawn apart from the rest of their floor
   * (costmo, 2026-11-16): in a box of their own, with "In a meeting" on its
   * upper left corner and End meeting, a button, on its upper right.
   *
   *   one floor     the boxes stand at the top of the floor, one per
   *                 meeting, stacked, each three desks to a row like the
   *                 floor itself; the desks in no meeting follow under them.
   *   the building  a storey stays one row (costmo's pick of three): a
   *                 meeting's desks come first in the row with the box
   *                 around them, and scroll with it. A meeting of four is
   *                 four wide there, and two meetings stand side by side.
   *
   * Who is in which meeting is what the rooms' windows say (`ui.outs`, see
   * "popouts: the windows"), the same record that takes a desk's composer
   * off the floor's panel, so a desk is in a box exactly while its chat is
   * in a room's window. The board's own record of a room is for Resume and
   * for containing broadcasts, and lags the window by design.
   *
   * Everything here is plain arithmetic over the desks and the constants at
   * the top of this file, lifted into test/floor.mjs by the two markers.
   * roomGeometry and deskXY used to answer "where is desk i"; with a box
   * that is no longer a function of i alone, so the plan answers it by
   * agent (`at`), and a floor with no meeting on it is laid out to the
   * same numbers as before, in the same order of arithmetic.
   */

  /* The box's edge to its desks' cells, left and right. Small enough that a
     collapsed storey's first box stays inside the margin its arrows use. */
  const MEET_PAD_X = 9;
  /* A placard's height. It straddles the box's top edge, half above. */
  const MEET_TAB_H = 18;
  /* Clear air above a box's placards, and between a box and what follows. */
  const MEET_AIR = 7;
  /* The box's top edge to its first row's origin: the lower half of a
     placard, a little air, then a two-line bubble, so a bubble never
     touches a placard. */
  const MEET_TOP = MEET_TAB_H / 2 + 5 + BUBBLE_ABOVE;
  /* Below what a desk draws to the box's bottom edge. */
  const MEET_BOTTOM = 8;
  /* The last box's bottom edge to the bubbles of the desks under it. */
  const MEET_UNDER = 11;
  /* A placard's inset from the box's corner, and the least air between two. */
  const MEET_TAB_INSET = 12;
  const MEET_TAB_GAP = 8;
  /* 10.5px mono advances about 6.3 units: what a placard is sized by, the
     way MONO_W sizes the toolbar's chips. */
  const MEET_CHAR_W = 6.3;
  const meetTabW = (text) => text.length * MEET_CHAR_W + 16;
  const MEET_LABEL = 'In a meeting';
  const MEET_END = 'End meeting';
  const MEET_END_SHORT = 'End';
  /* After End meeting is pressed: how long the placard reads "Ending…"
     before it gives up and is a button again, and how long the room's
     window has to end itself before the floor closes it by its handle. */
  const MEET_END_MS = 6000;
  const MEET_END_CLOSE_MS = 1500;

  /**
   * The box a desk out in a window belongs to, from that window's word
   * (`ui.outs`' entry), or null when it is in no meeting: a popout is a
   * desk's own chat, not a meeting. A room is known by its number once its
   * window has one. Before that (the moment between the click that opens
   * the window and the window's first word) it is known by the click, so
   * two rooms opened in one breath are two boxes.
   */
  function meetBoxKey(o) {
    if (!o?.meeting) return null;
    return o.meeting === 'new' ? `new:${o.batch ?? ''}` : String(o.meeting);
  }

  /**
   * A storey's drawn desks, seated: one group per meeting, then the rest,
   * every group in the floor's own order. Numbered rooms come first, oldest
   * first, so a second meeting opens under the first and moves nothing
   * above it; a room with no number yet follows them.
   */
  function meetingSeating(drawn, keyOf) {
    const by = new Map();
    const rest = [];
    for (const d of drawn) {
      const k = keyOf(d);
      if (!k) { rest.push(d); continue; }
      if (!by.has(k)) by.set(k, []);
      by.get(k).push(d);
    }
    const boxes = [...by].map(([key, desks]) => ({ key, id: /^\d+$/.test(key) ? Number(key) : null, desks }));
    boxes.sort((a, b) => (a.id == null) - (b.id == null) || (a.id ?? 0) - (b.id ?? 0));
    return { boxes, rest };
  }

  /**
   * Where everything on a storey stands: each drawn desk by agent (`at`),
   * each meeting's box, and the room's own size.
   *
   * A floor is always the width of a *full* floor, whatever it happens to
   * hold, and a short row is left-aligned inside it. It used to size itself
   * to its own occupancy, which made the same desk a different size from
   * one channel to the next — the floor trades on recognising a person
   * across the room, and that is spent the moment the person changes size
   * when you look at a different channel. In the building view it also made
   * the storeys ragged, and a building whose floors are different widths is
   * not a building. A meeting's box on one floor is that full width too,
   * for the same reason, whatever it holds.
   *
   * `collapsed` is the building view: one row, and the rest of the floor
   * scrolls past it. `band` is the band under the header, when the room has
   * one: the selection toolbar's, or the line a finished action left
   * (roomBand). `order` is the desks as they are drawn, left to right and
   * top to bottom, which is what a collapsed storey scrolls through.
   */
  function floorPlan(drawn, keyOf, { collapsed = false, pillLines = 0, band = 0 } = {}) {
    const { boxes: groups, rest } = meetingSeating(drawn, keyOf);
    const order = [...groups.flatMap((g) => g.desks), ...rest];
    const pitchX = DESK_W + GAP;
    const pitchY = DESK_H + GAP;
    const at = new Map();
    const boxes = [];
    const box = (g, x, y, w, h) => boxes.push({ key: g.key, id: g.id, agents: g.desks.map((d) => d.agent), x, y, w, h });
    // The first box's top edge: under the header and its band, clear of the
    // upper half of its own placards.
    const boxTop = HEAD_BAND + band + MEET_TAB_H / 2 + MEET_AIR;
    let bottom;
    let rowY = null;
    if (collapsed) {
      // A collapsed storey never wraps: the fourth desk runs off to the
      // right and is reached with an arrow, which is the whole point of
      // collapsing it. With a meeting on it the row stands a little lower,
      // to clear the box's top edge and placards.
      rowY = groups.length ? boxTop + MEET_TOP : PAD + HEAD_H + band;
      order.forEach((d, i) => at.set(d.agent, { x: PAD + i * pitchX, y: rowY }));
      let i = 0;
      for (const g of groups) {
        box(g, PAD + i * pitchX - MEET_PAD_X, rowY - MEET_TOP, (g.desks.length - 1) * pitchX + DESK_W + MEET_PAD_X * 2, MEET_TOP + DESK_BELOW + MEET_BOTTOM);
        i += g.desks.length;
      }
      // A storey with nothing drawn on it (every desk empty or put away,
      // #20) ends at its header band: the row's height is mostly the bubble
      // above it, and there is nobody to speak.
      bottom = !order.length ? HEAD_BAND + band
        : groups.length ? rowY + DESK_BELOW + MEET_BOTTOM
          : PAD + HEAD_H + DESK_BELOW + band;
    } else {
      let y = HEAD_BAND + band;
      for (const g of groups) {
        const top = y + MEET_TAB_H / 2 + MEET_AIR;
        const y0 = top + MEET_TOP;
        g.desks.forEach((d, i) => at.set(d.agent, { x: PAD + (i % COLS) * pitchX, y: y0 + Math.floor(i / COLS) * pitchY }));
        const rows = Math.ceil(g.desks.length / COLS);
        y = y0 + (rows - 1) * pitchY + DESK_BELOW + MEET_BOTTOM;
        box(g, PAD - MEET_PAD_X, top, ROOM_W - (PAD - MEET_PAD_X) * 2, y - top);
      }
      // The desks in no meeting: under the header as they always were, or
      // under the last box, clear of it by a bubble.
      const y0 = groups.length ? y + MEET_UNDER + BUBBLE_ABOVE : PAD + HEAD_H + band;
      rest.forEach((d, i) => at.set(d.agent, { x: PAD + (i % COLS) * pitchX, y: y0 + Math.floor(i / COLS) * pitchY }));
      const rows = Math.ceil(rest.length / COLS);
      // The last row contributes only what it draws below the desk origin
      // (the nameplate), not a whole cell — a full DESK_H there leaves every
      // room ending in a band of empty carpet that reads as "somebody is
      // missing". A floor whose every desk is in a meeting ends under its
      // last box, and one with nothing drawn at its header band.
      bottom = groups.length ? (rest.length ? y0 + (rows - 1) * pitchY + DESK_BELOW : y)
        : (rest.length ? PAD + HEAD_H + (rows - 1) * pitchY + DESK_BELOW : HEAD_BAND) + band;
    }
    // The hidden desks' pills, as a tray under the last desk; absent, no height.
    const pillY = bottom + PILL_ROW_GAP;
    return {
      cols: COLS,
      collapsed: !!collapsed,
      w: ROOM_W,
      top: band,
      rowY,
      order,
      at,
      boxes,
      pillY,
      h: (pillLines ? pillY + pillLines * (PILL_H + PILL_ROW_GAP) - PILL_ROW_GAP : bottom) + PAD,
    };
  }

  /** "Bo", "Bo and Cy", "Bo, Cy and Dee". */
  function meetNames(names) {
    return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  }

  /**
   * A box's two placards: the label on its upper left corner and the End
   * meeting button on its upper right, each with where it stands along the
   * box's top edge and what it says on hover.
   *
   * The button reads "End" where the box is too narrow for both in full,
   * which is a box around one desk in the building; its hover says the
   * rest. It cannot be pressed for a room with no number yet: that window
   * has not said it is open, so there is nothing to tell to end. And once
   * pressed it reads "Ending…" until the desks are back on the floor,
   * which is what takes the box away.
   */
  function meetTabs(box, names, ending) {
    const who = meetNames(names);
    const labelW = meetTabW(MEET_LABEL);
    const fits = box.w >= labelW + meetTabW(MEET_END) + MEET_TAB_INSET * 2 + MEET_TAB_GAP;
    const text = ending ? 'Ending…' : fits ? MEET_END : MEET_END_SHORT;
    const endW = meetTabW(text);
    const opening = box.id == null;
    return {
      label: {
        text: MEET_LABEL, x: MEET_TAB_INSET, w: labelW,
        title: `${who} ${names.length === 1 ? 'is' : 'are'} in a meeting room. ${names.length === 1 ? 'Its' : 'Their'} chat is in the room's window; ${names.length === 1 ? 'the desk works' : 'the desks work'} as ${names.length === 1 ? 'it always does' : 'they always do'}. Click to bring that window here, to the front.`,
      },
      end: {
        text, x: box.w - MEET_TAB_INSET - endW, w: endW,
        disabled: opening || !!ending,
        title: ending ? 'Ending this meeting…'
          : opening ? 'This meeting room’s window is still opening.'
            : `End this meeting: ${who} ${names.length === 1 ? 'goes' : 'go'} back to the floor and the room's window closes. The room stays in Recent meeting rooms for Resume.`,
      },
    };
  }

  /**
   * Where a meeting room's window goes when its "In a meeting" placard is
   * clicked (costmo, 2026-11-16: three monitors, a dozen windows, several
   * rooms that look alike, some minimized, some covered): centred on the
   * pointer, and wholly on the screen the pointer is on. `at` is the
   * pointer in screen coordinates, `win` the window's outer size, `area`
   * the usable part of the screen the click was made on. A window larger
   * than that screen is made to fit it: one opened full height on a tall
   * monitor would otherwise hang off the bottom of a short one. A size
   * that is not a size (a minimized window has reported none) is the
   * screen's.
   */
  function meetingRaisePlace(at, win, area) {
    const fit = (size, room) => Math.round(Math.min(size > 0 ? size : room, room));
    const width = fit(win?.width, area.width);
    const height = fit(win?.height, area.height);
    const clamp = (v, lo, hi) => Math.round(Math.max(lo, Math.min(v, hi)));
    return {
      left: clamp(at.x - width / 2, area.left, area.left + area.width - width),
      top: clamp(at.y - height / 2, area.top, area.top + area.height - height),
      width,
      height,
    };
  }

  /**
   * Whether a window stands on another screen than the one a click was made
   * on: its centre is outside `area`. A window with no place to read (the
   * floor holds no handle to it) counts as elsewhere, so the question is
   * asked rather than assumed away.
   *
   * It decides one thing: whether to ask the browser for leave to place
   * windows on any screen. Without that leave Chrome keeps a moved window
   * on the screen it is on: costmo, on two 4K monitors and a laptop
   * (2026-11-16), saw a room on another monitor come to the front and stop
   * in the corner of its own screen nearest the pointer. The browser asks
   * the operator once, so it is asked only when a move has to cross.
   */
  function meetingElsewhere(win, area) {
    const cx = win.left + win.width / 2;
    const cy = win.top + win.height / 2;
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return true;
    return cx < area.left || cx >= area.left + area.width || cy < area.top || cy >= area.top + area.height;
  }

  /**
   * The usable area of the screen a press was made on. `own` is the screen
   * the browser reports for this window, which is the one holding most of
   * it: with the floor's window lying across two screens and the press on
   * the part on the other one, a window placed by `own` was kept whole on
   * the wrong screen, against its edge and some 640 px from the pointer
   * (OR-198; desktop-dev's reading of 0.20.6 on two screens, 2026-12-29).
   * `screens` is every screen, where the browser has said them (the window
   * management permission, which the app grants); with none known, or a
   * press on no known screen, it is `own`, as before.
   */
  function pressedArea(at, own, screens) {
    const x = at?.x, y = at?.y;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return own;
    if (x >= own.left && x < own.left + own.width && y >= own.top && y < own.top + own.height) return own;
    for (const s of screens ?? []) {
      // The whole screen for the test of where the press was (a press on a
      // menu bar or a dock is still on that screen), its usable part to place in.
      const left = s.left ?? s.availLeft, top = s.top ?? s.availTop, width = s.width ?? s.availWidth, height = s.height ?? s.availHeight;
      if (![left, top, width, height].every(Number.isFinite)) continue;
      if (x >= left && x < left + width && y >= top && y < top + height) {
        return { left: s.availLeft ?? left, top: s.availTop ?? top, width: s.availWidth ?? width, height: s.availHeight ?? height };
      }
    }
    return own;
  }

  /**
   * A meeting kept with no window showing it (0.14.4): the desktop app quit
   * with its room open, and the board kept it (`meetings_held` on
   * /api/floor). costmo's rulings, 2026-11-20: a meeting does not disappear
   * from its floor until it is ended; its desks stay in it while no window
   * shows it; and in the app the floor opens its room again.
   *
   * So the floor writes such a desk into `ui.outs` as a room's window would,
   * marked `kept` and with no window id, and it is boxed, its composer kept
   * off the floor and its broadcasts in the room, as any desk out in a room.
   * `held: true` keeps it there however long polls take; the payload is
   * what takes it away. A desk a real window has (one that is not kept, and
   * live within `ttl`) is that window's, and is left alone.
   *
   * Returns what to write (`set`), what to take out (`drop`: kept entries
   * for a meeting no longer held, or for a desk no longer in it), and which
   * held meetings no window shows at all (`open`), which the app's floor
   * opens again.
   *
   * Since 0.16.3 `held` is every open meeting the board holds (`meetings`
   * on /api/floor; `meetings_held` from a board before it), each with
   * `held` when the app quit with its room open. A meeting on a shared floor
   * has its room window on one side only, and the other side's floor drew
   * its desks at their desks (costmo, 2026-11-29: "Both side should see the
   * same meeting participants"). So any open meeting's desks that no window
   * in this browser has are boxed as kept, and a click on the box opens a
   * room window here (his ruling, the same day). Only a held one is opened
   * by itself: a meeting somebody else has open in their window is never
   * put on this screen unasked.
   */
  function heldPlan(held, outs, now, ttl) {
    const windowHas = (o) => !!o && !o.kept && (o.held || now - o.at < ttl);
    const want = new Map();
    const open = [];
    for (const m of Array.isArray(held) ? held : []) {
      const keys = (m.agents ?? []).map((a) => `${m.channel}|${a}`);
      const free = keys.filter((k) => !windowHas(outs.get(k)));
      for (const k of free) want.set(k, m.id);
      if (keys.length && free.length === keys.length && m.held !== false) open.push(m.id);
    }
    const set = [...want].map(([k, id]) => [k, { at: now, id: null, held: true, kept: true, meeting: id }]);
    const drop = [...outs].filter(([k, o]) => o?.kept && want.get(k) !== o.meeting).map(([k]) => k);
    return { set, drop, open };
  }

  /* ---------- a meeting on the floor: the drawing ---------- */

  /** One meeting's box: the frame behind its desks, and the two placards on its top edge. */
  function meetBox(b, c, ending) {
    const names = b.agents.map((a) => c.desks.find((d) => d.agent === a)?.persona ?? a);
    const tabs = meetTabs(b, names, ending);
    const g = el('g', { class: 'meetBox', transform: `translate(${b.x} ${b.y})`, 'data-meeting': b.key });
    g.appendChild(el('rect', { x: 0, y: 0, width: b.w, height: b.h, rx: 10, class: 'meetFrame' }));
    const tab = (t, attrs) => {
      const tg = el('g', { transform: `translate(${t.x} ${-MEET_TAB_H / 2})`, ...attrs });
      tg.appendChild(el('rect', { x: 0, y: 0, width: t.w, height: MEET_TAB_H, rx: 4, class: 'meetTabBox' }));
      tg.appendChild(el('text', { x: t.w / 2, y: MEET_TAB_H / 2 + 3.6, 'text-anchor': 'middle', class: 'meetTabText' })).textContent = t.text;
      tg.appendChild(el('title')).textContent = t.title;
      return tg;
    };
    // The label is a control too (costmo, 2026-11-16): a click brings the
    // room's window to the front, where the pointer is (raiseMeeting).
    g.appendChild(tab(tabs.label, {
      class: 'meetTab meetLabel',
      'data-act': 'meet-raise', 'data-channel': c.channel, 'data-meeting': b.key, 'data-fk': `${c.channel}|meet-raise|${b.key}`,
      role: 'button', tabindex: '0', 'aria-label': tabs.label.title,
    }));
    g.appendChild(tab(tabs.end, {
      class: `meetTab meetEnd${tabs.end.disabled ? ' disabled' : ''}${ending ? ' ending' : ''}`,
      'data-act': 'meet-end', 'data-channel': c.channel, 'data-meeting': b.id ?? '', 'data-fk': `${c.channel}|meet-end|${b.key}`,
      role: 'button', tabindex: '0', 'aria-disabled': tabs.end.disabled ? 'true' : 'false',
      'aria-label': tabs.end.title,
    }));
    return g;
  }

  /* ---------- a desk's place on the floor: what the page decides ---------- */

  /**
   * Empty: nothing live behind the desk (issue #20). Exactly the three
   * nameplate readings — `host offline`, `not reporting`, and the name alone,
   * which the card calls `away` — and nothing else: a hosted desk is live
   * while its host says so, an unhosted one while its hooks are heard or it
   * is waiting on a person, and both of those are the server's `live` and
   * `hosted.live`. Nothing here re-derives them.
   *
   * An empty desk is not drawn, and is back by itself the moment either turns
   * true; nothing is clicked and nothing is recorded (Decided 1). It is not a
   * pill either — a pill is the way back from a decision, and nobody made one.
   * The payload keeps the desk, so every count the storey prints still counts
   * it; `2/5 here` over two desks is the truth about that floor.
   *
   * This reverses, for the drawing only, the server's rule that every agent
   * the board knows gets a desk (buildFloor's comment on it still holds for
   * the payload): the reminder of who still needs the plugin was fifteen
   * nameplates on the live board that nobody could type into.
   */
  // A desk whose host was refused for its protocol is not empty: its host
  // is running, and the desk says why it takes nothing (hostAway on the
  // board, F4 of the 0.14.5 review). Hidden, the operator would see the
  // desk vanish after a deploy with no word anywhere on the page.
  const deskEmpty = (d) => !d.live && !d.hosted?.live && !d.hosted?.refused;

  /**
   * How a storey draws its desks: the ones on it, and the ones the operator
   * put away by hand as a row of pills beneath them (Decided 3). A hidden
   * desk is a pill whatever its agent does meanwhile — live or empty — until
   * the pill is clicked (Decided 5); an empty desk that nobody hid is neither
   * drawn nor a pill. Archive wins: a put-away floor is not a storey, so it
   * has no desk pills either. The page never asks for one (`onFloor` keeps
   * archived channels out of `room`), and this says so too rather than
   * leaving the rule to the caller.
   *
   * A desk in a meeting stands in its box, hidden or empty (`boxed`, which
   * the page answers from the rooms' windows: floorRows). The box says who
   * is in the room's window, so it holds every desk the window holds; with
   * hide applied inside it, a hidden participant left the box's sentences,
   * and a meeting whose every desk was hidden had no box, no In a meeting
   * and no End on the floor while its window held them all (QA, PR #56
   * finding 1). The flag is kept: a hidden desk is a pill again when the
   * meeting ends. Hide is refused on a boxed desk, on its card and in
   * bulk, for the same reason (hideRefusal).
   */
  function deskRows(c, boxed = () => false) {
    if (c.archived) return { drawn: [], pills: [] };
    const desks = c.desks ?? [];
    return {
      drawn: desks.filter((d) => boxed(d) || (!d.hidden && !deskEmpty(d))),
      pills: desks.filter((d) => d.hidden && !boxed(d)),
    };
  }

  /**
   * Why a desk cannot be hidden right now, or null when it can: it is in a
   * meeting, and a desk in a meeting stands in its box (deskRows). Pressed
   * anyway, the flag would be written and nothing would change on the
   * floor until the meeting ended, which reads as a button that did
   * nothing. A desk hidden before it joined (Add, Resume) says so too.
   */
  function hideRefusal(d, inMeeting) {
    if (!inMeeting) return null;
    return d?.hidden
      ? 'In a meeting: it stands in the meeting’s box while the meeting lasts, and is its pill again when the meeting ends.'
      : 'In a meeting: it stands in the meeting’s box while the meeting lasts. Hide it once the meeting has ended.';
  }

  /**
   * Why the nameplate card's Move to another floor cannot be pressed (#18),
   * or null when it can. A move is a host rebinding the desk's folder, so it
   * needs the desk's host here and running it — `hosted.live`, exactly when
   * POST /api/floor/desk/move accepts it. The words are Take a desk's
   * `no_host` (noHostWords in src/floor.js), the same sentence either way;
   * test/floor.mjs holds the two copies to it.
   *
   * Drawn disabled with this under it, not left off (the issue's Not
   * established line, the developer's call): a desk drawn without a live
   * host is one that is reporting through an editor or a hook, its host may
   * be a restart away, and a button that is simply absent reads as "this
   * desk can never be moved" — the reason is the useful part.
   */
  function moveBlockedWords(d, hosts = []) {
    // One of several desks of an agent in one folder: a move rebinds a
    // folder, and this desk is not its folder's (SEAT_NO_MOVE in
    // src/floor.js, the route's words; test/floor.mjs holds the two copies).
    if (d?.hosted?.live && d.hosted.seat) return SEAT_NO_MOVE;
    if (d?.hosted?.live) return null;
    // A desk its host has dropped while the host is here names no host, as
    // the route does (awayHostName in src/floor.js): the payload's
    // `hosts[].live` is the board's word on whether the host is here.
    const here = hosts.some((x) => x.host_id === d?.hosted?.host_id && x.live);
    const host = here ? null : d?.hosted?.host ?? null;
    return host
      ? `The host ${host} is not on this board right now, so there is nobody to bind it.`
      : 'No host on this board is running this folder, so there is nobody to bind it.';
  }

  const SEAT_NO_MOVE = 'This is one of several desks of this agent in one folder, so there is no folder to rebind for it. For a session of it on another floor, use Take a desk there and choose New desk here; Leave room takes this one away.';

  /**
   * Why the card's Leave room cannot be pressed, or null when it can. Leaving
   * is the host closing the desk's window and removing its binding, so it
   * needs the desk's host here and running it — the same test as a move,
   * and the same sentence when it fails. A desk with no host is on the floor
   * only because its window reports or its agent is connected; there is no
   * binding of the floor's to take away.
   */
  function leaveBlockedWords(d, hosts = []) {
    if (d?.hosted?.live) return null;
    // Its host here and the desk dropped (the host's registration no longer
    // lists it, so it finds no binding there): the nameless sentence is the
    // true one, as for a move.
    const here = hosts.some((x) => x.host_id === d?.hosted?.host_id && x.live);
    const host = here ? null : d?.hosted?.host ?? null;
    return host
      ? `The host ${host} is not on this board right now, so there is nobody to close its window.`
      : 'No host on this board is running this folder, so the floor has no binding here to remove.';
  }

  /**
   * Why nothing on the card from Open conversation down can be pressed, or
   * null when it can: the desk is in a meeting room (costmo, 2026-11-16:
   * "They are not all the way relevant while the agent is in a room, so
   * let's make them unusable"). The way back is on the floor: a click on
   * the desk opens its panel, which holds Bring back from the meeting room,
   * and the meeting's box has End meeting.
   */
  function cardRefusal(inMeeting, hidden = false) {
    if (!inMeeting) return null;
    return 'In a meeting room: its conversation and controls are in the room’s window. Bring it back from the meeting room, or end the meeting, to use these.'
      + (hidden ? ' It was hidden before it joined: it stands in the meeting’s box while the meeting lasts, and is its pill again when the meeting ends.' : '');
  }

  /** Whether desk `d` on `channel` leads the meeting it stands in (the payload's meetings[].lead). */
  function leadsMeeting(d, channel) {
    if (d?.meeting == null) return false;
    return (floor?.meetings ?? []).some((m) => m.channel === channel && String(m.id) === String(d.meeting) && m.lead?.agent === d.agent);
  }

  /**
   * The name on a nameplate. A second session of an agent on its floor
   * (`twin`: qa-2 beside qa) carries the agent's own name and face, so the
   * two are told apart by the number after the name: "Quinn · 2".
   */
  function plateName(d) {
    return d?.twin ? `${d.persona} · ${d.twin.n}` : (d?.persona ?? '');
  }

  /**
   * The line under the name: the agent id, and what the desk's window is.
   * A desk the board knows but no window has ever reported from says so —
   * it is the difference between "stepped away" and "never installed the
   * plugin", and only one of those is something to go fix.
   */
  function plateRole(d) {
    return `${d?.agent}${plateState(d)}`;
  }
  /** The part of that line after the id, which a cut never takes. */
  function plateState(d) {
    return d?.hosted
      ? ` · ${d.hosted.live ? 'ready' : d.hosted.refused ? 'host refused' : 'host offline'}`
      : d?.reporting ? '' : ' · not reporting';
  }

  /**
   * One line of a nameplate, cut to fit (costmo, 2026-11-22: a long agent id
   * ran past the desk and out of a meeting's box). SVG text has no
   * `text-overflow`, so the page measures and cuts: the longest start of the
   * line that, with "…" after it, is no wider than `maxW`. `widthOf` is the
   * measure (the drawing's is the browser's own, in the line's font); a pure
   * function of it, so test:floor can hold the cut with a measure of its own.
   * Cut by character, never inside a surrogate pair, and with the space
   * before the "…" dropped so it does not read as a word left off. `keep`
   * goes after the cut whole: the role line keeps its " · ready" and cuts
   * the id, the way a room's Nudge keeps its count, because the state is
   * the part of that line that changes and the id is the part already on
   * the name above it.
   */
  function clampLine(text, maxW, widthOf, keep = '') {
    const s = String(text ?? '');
    const k = String(keep ?? '');
    if (widthOf(s + k) <= maxW) return { text: s + k, cut: false };
    const chars = Array.from(s);
    const at = (n) => `${chars.slice(0, n).join('').trimEnd()}…${k}`;
    let lo = 0;
    let hi = chars.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (widthOf(at(mid)) <= maxW) lo = mid; else hi = mid - 1;
    }
    return { text: at(lo), cut: true };
  }

  /**
   * What a desk's thought bubble says (see desk(), where it is drawn). A
   * desk that has just been spoken to says "Thinking…", unless it is asking
   * the operator something (`asking`: the red "!" is up): then it is not
   * thinking, it is waiting on him, and "Thinking…" beside a standing prompt
   * read as a desk still at work (0.18.5). It quotes its last words instead.
   */
  function bubbleSays(d, asking, thinking) {
    if (d.session?.compacting) return `Compacting the conversation (${d.session.compacting.trigger ?? 'auto'})…`;
    if (d.heard && !asking) return thinking;
    // Its words as Needs you draws them, without the markdown (P10, 0.19.8);
    // underscores stay, or poll_messages would read pollmessages.
    return plainWords(d.last_message?.text, true);
  }

  /* ---------- a desk's place on the floor: the drawing ---------- */

  /* How wide a nameplate's line may be, in room units. Centred on the desk,
     so this is DESK_W with MEET_PAD_X - 3 on each side: inside a meeting's
     box by three units, and clear of the next desk's line by more than its
     GAP's worth of air. "Orchestratinator Desktop Dev", the longest name on
     the live board, fits uncut. */
  const PLATE_MAX_W = DESK_W + (MEET_PAD_X - 3) * 2;
  /* The lead's flag before its name (13 units of flag, 3 of air). */
  const PLATE_FLAG_W = 12;

  /* What a line of text measures in a class's font. One hidden <svg> in the
     page, so the class's own CSS applies exactly as it does on the floor; a
     room's units are CSS pixels before its viewBox scales them, so the
     length is in room units. Kept by class and text: the floor is redrawn
     every poll, and a nameplate's words rarely change. */
  const measured = new Map();
  let measureSvg = null;
  function textWidth(cls, text) {
    const key = `${cls}\n${text}`;
    if (measured.has(key)) return measured.get(key);
    if (!measureSvg?.isConnected) {
      measureSvg = el('svg', { class: 'measure', 'aria-hidden': 'true', width: 0, height: 0 });
      measureSvg.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;overflow:hidden';
      measureSvg.appendChild(el('text', { x: 0, y: 0 }));
      document.body.appendChild(measureSvg);
    }
    const t = measureSvg.firstChild;
    t.setAttribute('class', cls);
    t.textContent = text;
    const w = t.getComputedTextLength();
    // Nothing measured is a page with no layout yet (a hidden tab's first
    // draw can be): not kept, so the next draw measures again.
    if (w > 0 || !text) measured.set(key, w);
    return w;
  }

  /** A nameplate's line: cut to PLATE_MAX_W in its own font, `keep` kept whole after the cut. */
  function plateLine(cls, text, y, keep = '', { maxW = PLATE_MAX_W, x = 0 } = {}) {
    const t = el('text', { x, y, class: cls, 'text-anchor': 'middle' });
    const fit = clampLine(text, maxW, (s) => textWidth(cls, s), keep);
    t.textContent = fit.text;
    return { node: t, cut: fit.cut };
  }

  /** A desk pill's width, by the same estimate the sign's pills use. */
  const deskPillWidth = (d) => d.agent.length * 6 + 16 + (d.board?.unread ? String(d.board.unread).length * 6 + 14 : 0);

  /**
   * Lay the hidden desks out as a row of pills under the storey's last desk,
   * wrapping when the row is wider than the room — a floor can hide more
   * names than one line holds. Positions are room-local; the row's own top is
   * added by the caller, since it depends on how many desk rows sit above.
   */
  function deskPillTray(pills) {
    const items = [];
    let x = PAD, line = 0;
    for (const d of pills) {
      const w = deskPillWidth(d);
      if (x > PAD && x + w > ROOM_W - PAD) { x = PAD; line++; }
      items.push({ d, x, y: line * (PILL_H + PILL_ROW_GAP), w });
      x += w + 6;
    }
    return { items, lines: pills.length ? line + 1 : 0 };
  }

  /**
   * One pill: the agent's name, its unread count if it has one, and the way
   * back. The name is the id rather than the persona, the way the board's
   * pills name a channel by its id: it is what the .mcp.json says, and the
   * persona is one hover away. The unread count rides on it for the reason
   * the floor's pills carry one — a pill that hid news would make the page
   * lie by omission. Dashed, like those, so it reads as something put away
   * and not as one more control.
   */
  function deskPill(it, channel) {
    const { d, x, y, w } = it;
    const unread = d.board?.unread ?? 0;
    const g = el('g', {
      class: 'deskPill',
      transform: `translate(${x} ${y})`,
      'data-act': 'show-desk',
      'data-channel': channel,
      'data-agent': d.agent,
      role: 'button',
      tabindex: '0',
    });
    g.appendChild(el('rect', { x: 0, y: 0, width: w, height: PILL_H, rx: PILL_H / 2, class: 'deskPillBox' }));
    const name = el('text', { x: 8, y: PILL_H / 2 + 3.5, class: 'deskPillText' });
    name.textContent = d.agent;
    g.appendChild(name);
    if (unread) {
      const cw = String(unread).length * 6 + 8;
      g.appendChild(el('rect', { x: w - cw - 4, y: 2, width: cw, height: PILL_H - 4, rx: (PILL_H - 4) / 2, class: 'deskPillCount' }));
      const n = el('text', { x: w - 4 - cw / 2, y: PILL_H / 2 + 3, 'text-anchor': 'middle', class: 'deskPillCountText' });
      n.textContent = String(unread);
      g.appendChild(n);
    }
    const tip = el('title');
    tip.textContent = `${d.persona} (${d.agent}) — hidden; click to restore the desk` +
      `${unread ? ` · ${unread} unread` : ''}${deskEmpty(d) ? '' : ' · live'}`;
    g.appendChild(tip);
    return g;
  }

  /* ---------- bulk selection: what the page decides ---------- */

  /*
   * Bulk selection on a room (issue #23): the bell, Mark all read (operator)
   * and Hide desk, applied to the desks checked on one storey. Every decision
   * is in here as a plain function over the floor payload, so test/floor.mjs
   * can lift the section and hold each rule to desks the server really
   * built. The drawing and the requests are the callers.
   */

  const bulkSquash = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  /** Every kind of bulk action a room keeps a record of, in the order they were added. */
  const BULK_KINDS = ['nudge', 'read', 'hide', 'session', 'model'];

  /**
   * The desks a room's actions reach: drawn and checked, in drawn order.
   * Only a drawn desk has a checkbox (Decided 2). The Set may still name a
   * desk that has stopped being drawn since it was checked — empty for a
   * poll, or hidden — and such a desk is simply not acted on. It is not
   * forgotten either, so a desk that blinks out and back is still checked.
   */
  const checkedDesks = (drawn, checked) => drawn.filter((d) => checked?.has(d.agent));

  /**
   * Who a bulk nudge types into, in what order, and who it cannot reach.
   *
   * The order was measured, not chosen (task 267 step 1). The host types
   * its work one item at a time (host/index.js `run`), each delivery taking
   * about 3 s for the screen to settle, and a desk with no window holds every
   * desk queued behind it while its window comes up. That is about 1.5 s
   * when the window starts, and READY_TIMEOUT_MS (45 s) when it does not:
   * the three windowed desks behind such a desk landed at 48, 52 and 55 s.
   * Sent last, the windowed desks land at 3, 7 and 10 s whatever the
   * windowless one does, and a window that never comes up keeps only itself
   * waiting. So: windowed desks first, then windowless, each in drawn order.
   *
   * A desk the server says cannot be nudged is not sent anything. The bell
   * does not ring for it either, and the reason is the server's own words
   * (`nudge.reason`, from the deliverable() the chat route refuses with).
   * `base` is the desk's newest turn as drawn. The nudge's own turn, or the
   * error that says it failed, is the first one after it (nudgeOutcome).
   */
  function nudgePlan(desks) {
    const windowed = [];
    const opens = [];
    const blocked = [];
    for (const d of desks) {
      if (!d.nudge?.ok) {
        blocked.push({ agent: d.agent, persona: d.persona, reason: d.nudge?.reason ?? 'Nothing is known about this desk yet.' });
        continue;
      }
      const e = { agent: d.agent, persona: d.persona, host: d.nudge.host ?? null, opens: !!d.nudge.opens, base: d.last_turn?.id ?? 0 };
      (e.opens ? opens : windowed).push(e);
    }
    return { send: [...windowed, ...opens], opens, blocked };
  }

  /**
   * Who a typed room message goes to (issue #74): nudgePlan's order and
   * refusals, except that a desk whose own Claude Code is asking (the host's
   * ask, `permission.host_ask`) is sent the message. The host holds it behind
   * the prompt and Claude Code takes it once the prompt is answered (F17;
   * chatTo in src/floor.js takes it), and the room draws the host's "held"
   * on that desk's line, as single-desk chat does. The room used to refuse
   * it with the nudge verdict's `asking` words, while the chat route it
   * would have posted to accepted it, so the operator sent the same message
   * twice. A nudge still waits for the answer (the board's own word, not
   * his), so the bell, Nudge and bulk Nudge keep nudgePlan. A prompt a hook
   * raised has nothing to hold the message and stays refused, as do the
   * verdict's other refusals (offline, signed out, not hosted).
   */
  function messagePlan(desks) {
    const holds = (d) => !d.nudge?.ok && d.nudge?.code === 'asking' && !!d.permission?.host_ask;
    // `host` as the board's own verdict names it (deliverable: the host's
    // name, else its id), so a held desk lines up behind the others on its
    // host and its line says the host's name (0.17.4, QA's carry-over).
    return nudgePlan(desks.map((d) => (holds(d) ? { ...d, nudge: { ok: true, host: d.hosted?.host ?? d.hosted?.host_id ?? null, opens: false } } : d)));
  }

  /**
   * The Nudge control: how many it types into, and how many of those open a
   * window first. Said on the control before it is pressed, because a nudge
   * never opens a window by surprise (nudgeable(), src/floor.js). The bell
   * says it on hover, half-lit. This says it in the label, and names the
   * desks on hover.
   */
  function nudgeChip(plan, busy = false) {
    const n = plan.send.length;
    const o = plan.opens.length;
    const names = (xs) => xs.map((x) => `${x.persona} (${x.agent})`).join(', ');
    const title = [
      n ? `Types “nudge” into ${plural(n, 'desk')}, the open windows first.` : 'Nothing checked can be nudged.',
      o ? `Opens a window first on ${names(plan.opens)}, resuming each one's conversation.` : '',
      ...plan.blocked.map((b) => `Can't nudge ${b.persona} (${b.agent}): ${b.reason}`),
      busy ? 'The last nudge from this room is still in line.' : '',
    ].filter(Boolean).join('\n');
    return { text: `Nudge ${n}${o ? ` · ${o} open${o === 1 ? 's' : ''} a window` : ''}`, title, disabled: !n || busy };
  }

  /**
   * What Mark read does: each checked desk with something unread, marked up
   * to the newest message the page drew for it (`board.unread_max_id`) and
   * no further. A message that arrives after the click stays unread, as it
   * does from the backlog dialog, which sends the id it drew too. The cursor
   * only moves forward, so this is the one action here with no undo, and
   * its count is on the control before it is pressed.
   */
  function readPlan(desks, viewer = null, needKey = () => null) {
    const rows = [];
    for (const d of desks) {
      if (!((d.board?.unread ?? 0) > 0 && Number.isInteger(d.board?.unread_max_id))) continue;
      const how = readDoor(d, viewer, needKey);
      if (!how) continue;
      rows.push({ agent: d.agent, persona: d.persona, upTo: d.board.unread_max_id, count: d.board.unread, ...how });
    }
    return { rows, total: rows.reduce((s, r) => s + r.count, 0) };
  }

  /**
   * Which door marks a desk's mail read for this viewer, or null for none
   * (0.17.8's first item; costmo by dialog, QA 7587). The owner uses the
   * backlog dialog's advance. A guest reaches no /api/admin route at all
   * (GUEST_DENY), so its own agents go through Needs you's mark read, by the
   * desk's nudge row (the board's readRefusal is the same rule), and
   * another operator's agents are offered nothing: Mark read there is the
   * owner's. A guest's own desk with no nudge row (the board would not
   * nudge it) has no door either, rather than a button the board refuses.
   */
  function readDoor(d, viewer, needKey = () => null) {
    if (viewer?.role !== 'guest') return { door: 'admin' };
    if (d?.mine === false) return null;
    const key = needKey(d);
    return key ? { door: 'needs', key } : null;
  }

  function readChip(plan) {
    const { rows, total } = plan;
    return {
      text: `Mark read${total ? ` · ${total}` : ''}`,
      title: total
        ? `Marks ${plural(total, 'message')} read on ${plural(rows.length, 'desk')}, as the operator: ${rows.map((r) => `${r.agent} ${r.count}`).join(', ')}. Read is a cursor and only moves forward, so this cannot be undone. Anything that arrives after this click stays unread.`
        : 'Nothing checked has anything unread.',
      disabled: !total,
    };
  }

  /** Hide: each checked desk becomes a pill under the storey, as Hide desk does (#20). No bulk unhide (Decided 3). */
  function hideChip(desks) {
    return {
      text: `Hide ${desks.length}`,
      title: desks.length
        ? `Puts ${plural(desks.length, 'desk')} away as pills under this storey. Each comes back from its own pill. The desks keep working and are still counted.`
        : 'Nothing checked.',
      disabled: !desks.length,
    };
  }

  /**
   * New session (0.17.15; costmo, 2026-12-08): a new conversation on each
   * checked desk, as Sessions ▸ Start new does on one. Which of them the
   * board will take, said before the press: another operator's desk, one no
   * reachable host runs, one an editor holds, and one mid-turn are not
   * (/api/floor/desks/new refuses each by the single desk's rule, and his
   * ruling by dialog: a working desk is skipped and said, never cut off).
   * The board answers per desk too, so a desk that started working after
   * this was drawn is refused there and said on its tag. Nothing asks first
   * (his second answer): the count is on the control.
   */
  /** A refusal's code, as a desk's tag says it under its checkbox. */
  /** The kinds whose result is said on the room even when every desk took it. */
  const SAYS_DONE = ['session', 'model'];
  const SESSION_SHORT = { working: 'working', waiting: 'job running', asking: 'waiting for you', held_by_editor: 'in another app', desk_not_yours: 'not yours', not_hosted: 'not reachable', host_offline: 'not reachable' };
  // Skipped for what the desk is doing, never a failure: said in the agent's
  // name on the room's line, quietly (QA's #86 Medium 2; site-designer 9530).
  const SESSION_BUSY = { working: 'is working', waiting: 'has a job running', asking: 'is waiting for you' };
  function sessionWhyNot(d) {
    if (d?.mine === false) return 'not yours';
    if (!d?.hosted?.live) return 'not reachable';
    if (d.hosted.held === 'editor') return 'open in another app';
    // A prompt standing (a background subagent's included) or a background
    // job the turn left running: a new session would drop either (QA's #86
    // Medium 2). The board refuses the same desks by the same rule. A prompt
    // is a tool call mid-turn, so it is said ahead of working (9578).
    if (d.permission || (d.session?.awaiting_kind && d.session.awaiting_kind !== 'error')) return 'waiting for you';
    if (d.working) return 'working';
    if (d.waiting) return 'job running';
    return null;
  }
  /**
   * What became of a desk whose host was asked for a new session, at one
   * poll: `{state: 'done'}` once its conversation is another; failed once
   * the board says its host is not live (a host that went away after the
   * board took the press never acts on it: QA's #86 Low 1, "Starting on 2"
   * for 100 s and a turns read per desk on every poll) or after
   * BULK_FOLLOW_MS; 'look' when its turns are due a read (at most every
   * BULK_FOLLOW_EVERY_MS); null to wait.
   */
  const BULK_FOLLOW_MS = 120_000;
  const BULK_FOLLOW_EVERY_MS = 5_000;
  function sessionFollow(e, d, at, now) {
    const sid = d?.hosted?.session_id ?? null;
    if (sid && sid !== e.from) return { state: 'done' };
    if (d && !d.hosted?.live) return { state: 'failed', code: 'host_offline', words: SESSION_SHORT.host_offline };
    if (now - (at ?? 0) > BULK_FOLLOW_MS) return { state: 'failed', code: null, words: 'its host did not start it' };
    if (e.lookedAt && now - e.lookedAt < BULK_FOLLOW_EVERY_MS) return null;
    return 'look';
  }
  /**
   * A reopen asked of one desk (New session, or a pick in Sessions), at one
   * look: 'landed' once the desk is on it; `{why}` when it did not happen,
   * with what its computer said or null when it said nothing in `limitMs`;
   * null to wait. Any error on the desk newer than `rp.base` is the answer,
   * as it is for several desks at once: the host says one for every reopen
   * it could not make. So is a Claude Code that ended as it started, which
   * the board files as a quiet line and not an error (agent_exited): read as
   * nothing, it was said only at the limit, 90 s late (desktop-dev's staging,
   * 2026-12-13). The host sends it only for an end it did not ask for, so the
   * old one closing for the new is never it.
   */
  const startRefusal = (turns, base) => turns.find((t) => t.id > (base ?? 0) && (t.role === 'error' || t.code === 'agent_exited'));
  function reopenOutcome(rp, { sid = null, turns = [], now, limitMs }) {
    const real = !!sid && !String(sid).startsWith('host:');
    if (rp.sessionId ? sid === rp.sessionId : real && sid !== rp.from) return 'landed';
    const err = startRefusal(turns, rp.base);
    if (err) {
      const why = String(err.text ?? '').replace(/^not reopened\s*[—-]\s*/, '').replace(/\s*The next message starts it again\.\s*$/, '').trim();
      return { why: why ? `${why[0].toUpperCase()}${why.slice(1).replace(/[.\s]+$/, '')}.` : null };
    }
    return now - rp.since > limitMs ? { why: null } : null;
  }
  /** What stands in the panel after one that did not happen, until it is dismissed. */
  function reopenFailedWords(sessionId, persona) {
    return sessionId
      ? `${persona} didn't open that conversation. The one it had is still here.`
      : `${persona}'s new session didn't start. Its last conversation is still here.`;
  }
  function sessionPlan(desks) {
    const send = [];
    const blocked = [];
    for (const d of desks) {
      const why = sessionWhyNot(d);
      if (why) blocked.push({ agent: d.agent, persona: d.persona, reason: why });
      else send.push({ agent: d.agent, persona: d.persona });
    }
    return { send, blocked };
  }
  function sessionChip(plan) {
    const n = plan.send.length;
    return {
      text: `New session${n ? ` · ${n}` : ''}`,
      title: [
        n ? `Starts a new conversation on ${plural(n, 'desk')}, as Sessions → Start new does on one. The old conversations are kept and can be resumed from Sessions.` : 'Nothing checked can start a new session.',
        ...plan.blocked.map((b) => `${b.persona ?? b.agent}: ${b.reason}`),
      ].join('\n'),
      disabled: !n,
    };
  }

  /**
   * Model… (0.17.15): a model, an effort level or both for every checked
   * desk, chosen in a small dialog (site-designer's spec, "fewer words":
   * each select shows the value every checked desk agrees on, or "—" when
   * they differ, and "—" is no change). Disabled only with nothing checked;
   * a desk the board will not send to is said on its tag after Apply.
   */
  function modelChip(desks) {
    return {
      text: 'Model…',
      title: desks.length ? `Set the model and effort for ${plural(desks.length, 'desk')}.` : 'Nothing checked.',
      disabled: !desks.length,
    };
  }
  /**
   * What the dialog's two selects open on: the value all the desks share,
   * else '' ("—"). Each desk's value is read the way its own selects read
   * it (`modelOf`, `effortOf`: modelSelectValue and effortSelectValue, passed
   * in so this section stays one the suite can lift alone).
   */
  function modelPickStart(desks, modelOf, effortOf) {
    const agree = (f) => {
      const vals = desks.map((d) => f(d.session ?? null) || '');
      return vals.length && vals.every((v) => v && v === vals[0]) ? vals[0] : '';
    };
    return { model: agree(modelOf), effort: agree(effortOf) };
  }
  /** What Apply sends: only what differs from what the dialog opened on, and never "—". */
  function modelPickSend(start, now) {
    const out = {};
    if (now.model && now.model !== start.model) out.model = now.model;
    if (now.effort && now.effort !== start.effort) out.effort = now.effort;
    return Object.keys(out).length ? out : null;
  }

  /**
   * What a desk's turns since the bulk nudge say happened to it, or null
   * while they say nothing yet.
   *
   * The receipt is the one the chat panel settles on (settle()): the word
   * as a user turn means the window took it, and an error turn means the
   * host could not deliver it. An error turn carries no tag saying which
   * message it was about, so an unrelated error landing first reads as this
   * nudge failing. The panel reads it the same way and hands the words back
   * to the composer, and that is the closer of two wrong readings: "not
   * nudged, here is why" sends the operator to look, while calling it
   * delivered would be a claim with nothing behind it.
   */
  function nudgeOutcome(rows, word = 'nudge') {
    for (const r of [...(rows ?? [])].sort((a, b) => a.id - b.id)) {
      if (r.role === 'user' && bulkSquash(r.text).includes(word)) return { state: 'sent' };
      if (r.role === 'error') return { state: 'failed', words: r.text || 'the host could not deliver it' };
    }
    return null;
  }

  /**
   * How many of this bulk nudge's own desks are ahead of `agent` in its host's
   * line, still unresolved. Same host only: each host has its own line.
   */
  function aheadOf(entries, agent) {
    const at = entries.findIndex((e) => e.agent === agent);
    if (at < 0) return 0;
    const host = entries[at].host;
    return entries.slice(0, at).filter((e) => e.host === host && e.state === 'line').length;
  }

  /**
   * What the chat panel's pending bubble says about a nudge this room sent
   * in bulk, and whether its silence clock may run.
   *
   * The clock is SENDING_GRACE_MS of silence before "not recorded — send
   * again", and the step-1 measurement is why it cannot simply start at
   * the click. A desk queued behind others on its host waits about 3 s for
   * each of them, and 45 s behind a window that never comes up. Either can
   * pass 30 s with nothing wrong: two windowless desks, or ten windowed ones.
   * So the clock waits on facts. While a desk of this bulk is ahead of it on
   * the host, it does not run and the bubble says so. While its own window
   * is still being opened, it does not run either, because the host is the
   * one waiting, and it gives up with an error turn of its own at 45 s. It
   * starts once the line in front is clear and the window is up, and then
   * it means what it always meant.
   *
   * `opening` is the desk's own payload saying it still has no window.
   */
  function bulkWait(entries, agent, opening = false) {
    const e = entries?.find((x) => x.agent === agent);
    if (!e || e.state !== 'line') return null;
    const ahead = aheadOf(entries, agent);
    if (ahead) return { hold: true, note: `in line — ${plural(ahead, 'desk')} ahead on ${e.host ?? 'its host'}` };
    if (e.opens && opening) return { hold: true, note: 'opening its window — the host waits up to 45 s for it' };
    // From whichever came last: the front of the line, or its window coming up.
    return { hold: false, since: Math.max(e.front ?? 0, e.opens ? e.readyAt ?? 0 : 0) };
  }

  /** A checked desk's word under its checkbox: what the last action did to it, or what is true of it before one. */
  function bulkTag(rec, agent, desk) {
    const e = rec?.entries?.find((x) => x.agent === agent);
    if (e) {
      if (rec.kind === 'nudge') {
        if (e.state === 'line') {
          // "opening" only at the front: behind others, its window has not
          // been asked for yet, and saying so would be a guess.
          const ahead = aheadOf(rec.entries, agent);
          if (ahead) return { text: 'in line', kind: 'wait', title: `Sent; ${plural(ahead, 'desk')} ahead of it on ${e.host ?? 'its host'}` };
          return e.opens && desk?.nudge?.opens
            ? { text: 'opening', kind: 'wait', title: 'Sent; the host is opening its window, and waits up to 45 s for it' }
            : { text: 'in line', kind: 'wait', title: 'Sent; the host has not typed it in yet' };
        }
        if (e.state === 'sent') return { text: 'nudged', kind: 'ok', title: 'The window took the nudge' };
        return { text: 'not nudged', kind: 'bad', title: e.words ?? '' };
      }
      // `sending` is a request still on its way: nothing to report yet, and
      // "not marked" would be a verdict before the answer.
      if (rec.kind === 'read') {
        if (e.state === 'sending') return { text: 'marking', kind: 'wait', title: '' };
        return e.state === 'done'
          ? { text: `read ${e.cleared ?? e.count}`, kind: 'ok', title: `Marked read up to message ${e.upTo}` }
          : { text: 'not marked', kind: 'bad', title: e.words ?? '' };
      }
      // A desk that was hidden is a pill; if it is drawn again, its pill
      // brought it back, and there is nothing left to say about the hide.
      if (rec.kind === 'hide') return e.state === 'failed' ? { text: 'not hidden', kind: 'bad', title: e.words ?? '' } : null;
      if (rec.kind === 'session') {
        if (e.state === 'sending' || e.state === 'asked') return { text: 'starting', kind: 'wait', title: e.state === 'asked' ? 'Its host was asked for a new conversation' : '' };
        return e.state === 'done'
          ? { text: 'new session', kind: 'ok', title: 'On a new conversation' }
          : { text: SESSION_SHORT[e.code] ?? 'not started', kind: 'bad', title: e.words ?? '' };
      }
      if (rec.kind === 'model') {
        if (e.state === 'sending') return { text: 'setting', kind: 'wait', title: '' };
        return e.state === 'done'
          ? { text: [e.model, e.effort].filter(Boolean).join(' · '), kind: 'ok', title: 'Sent to its Claude Code, and saved as your default for new sessions' }
          : { text: 'not set', kind: 'bad', title: e.words ?? '' };
      }
    }
    if (desk && !desk.nudge?.ok) return { text: "can't nudge", kind: 'note', title: desk.nudge?.reason ?? '' };
    if (desk?.nudge?.opens) return { text: 'no window', kind: 'note', title: 'Nudging this desk opens its window first, resuming its conversation' };
    return null;
  }

  /** One action's result, for the toolbar's second line. Every desk is counted, and the ones it did not reach are named. */
  function bulkSummary(rec) {
    if (!rec?.entries?.length) return '';
    const n = (s) => rec.entries.filter((e) => e.state === s).length;
    const missed = rec.entries.filter((e) => e.state === 'refused' || e.state === 'failed');
    const named = missed.length ? ` — ${missed.map((e) => e.agent).join(', ')}` : '';
    if (rec.kind === 'nudge') {
      const parts = [n('sent') && `${n('sent')} nudged`, n('line') && `${n('line')} in line`, missed.length && `${missed.length} not nudged${named}`];
      return `nudge: ${parts.filter(Boolean).join(' · ')}`;
    }
    if (rec.kind === 'read') {
      const done = rec.entries.filter((e) => e.state === 'done');
      const cleared = done.reduce((s, e) => s + (e.cleared ?? e.count ?? 0), 0);
      const parts = [done.length && `${plural(cleared, 'message')} read on ${plural(done.length, 'desk')}`, missed.length && `${missed.length} not marked${named}`];
      return `mark read: ${parts.filter(Boolean).join(' · ')}`;
    }
    // New session and Model… (0.17.15) speak in the agents' names and in
    // sentence case, site-designer's words after the walk: "New session on 2
    // · Bo is working", "Opus · high on 3". A desk skipped for what it is
    // doing (working) is said as that, not as a failure.
    const who = (e) => e.persona ?? e.agent;
    if (rec.kind === 'session') {
      const parts = [
        n('done') && `New session on ${n('done')}`,
        n('asked') && `starting on ${n('asked')}`,
        ...missed.map((e) => {
          const busy = SESSION_BUSY[e.code] ?? SESSION_BUSY[Object.keys(SESSION_SHORT).find((c) => SESSION_SHORT[c] === e.words && SESSION_BUSY[c])] ?? (e.words === 'working' ? SESSION_BUSY.working : null);
          return busy ? `${who(e)} ${busy}` : e.state === 'failed' ? `${who(e)}: not started` : `${who(e)}: ${e.words}`;
        }),
      ];
      const line = parts.filter(Boolean).join(' · ');
      return line && line[0].toUpperCase() + line.slice(1);
    }
    if (rec.kind === 'model') {
      const cap = (v) => (/^[a-z]+$/.test(v) ? v[0].toUpperCase() + v.slice(1) : v);
      const what = [rec.model && cap(rec.model), rec.effort].filter(Boolean).join(' · ');
      const parts = [n('done') && `${what} on ${n('done')}`, ...missed.map((e) => `${who(e)}: not set`)];
      return parts.filter(Boolean).join(' · ');
    }
    const parts = [n('done') && `${n('done')} hidden`, missed.length && `${missed.length} not hidden${named}`];
    return `hide: ${parts.filter(Boolean).join(' · ')}`;
  }

  /**
   * What a room says after selection has closed itself, or null when every
   * checked desk was reached.
   *
   * Selection closes once an action is sent (costmo, 2026-11-14), and the
   * tags and the toolbar's line that used to report it go with the mode. A
   * clean run leaves nothing on the room. A desk that was not reached is
   * the one thing that must still be said, so the room keeps one line under
   * its header: the action's own summary, every desk counted and the missed
   * ones named, with each desk's reason on hover in the words it was
   * refused with. A desk the Nudge control already said it could not reach
   * is on the line too: it was checked, and it was not nudged.
   */
  function missedNote(b) {
    const missed = (e) => e.state === 'refused' || e.state === 'failed';
    // New session and Model… leave their line whatever happened (0.17.15,
    // site-designer after the walk: selection closes, and with nothing said
    // nothing on screen says it worked). Quiet unless a desk failed: a desk
    // skipped because it is working is not an error, and pressing again
    // later is the remedy.
    const recs = BULK_KINDS.map((k) => b?.[k])
      .filter((r) => r?.entries?.length && (SAYS_DONE.includes(r.kind) || r.entries.some(missed)))
      .sort((x, y) => (y.at ?? 0) - (x.at ?? 0));
    if (!recs.length) return null;
    const why = recs.flatMap((r) => r.entries
      .filter(missed)
      .map((e) => `${e.agent}: ${e.words || 'no reason was given'}`));
    const quiet = recs.every((r) => SAYS_DONE.includes(r.kind) && !r.entries.some((e) => e.state === 'failed' && !SESSION_BUSY[e.code]));
    return { text: recs.map(bulkSummary).join('   ·   '), title: why.join('\n'), quiet };
  }

  /**
   * What is left of a room's results once the operator has seen them: the
   * line dismissed, or selection started or ended by hand. Only a nudge
   * still in line, because the chat panel's pending bubble waits on it
   * (bulkWait) and it may yet fail. One that does is new, and is said on the
   * room when it happens. aheadOf counts line entries only, so dropping the
   * settled ones moves nobody in the line.
   */
  function bulkKept(b) {
    const line = b?.nudge?.entries.filter((e) => e.state === 'line') ?? [];
    return line.length ? { nudge: { ...b.nudge, entries: line } } : null;
  }

  /* ---------- bulk selection: the drawing ---------- */

  /* 11px mono advances about 6.6 units at the room's scale: what the header's
     right-hand controls are laid out by, the way deskPillWidth estimates. */
  const MONO_W = 6.6;

  /** What every action of this room last did, newest first, as one line. */
  function bulkLine(channel) {
    const b = ui.bulk.get(channel);
    if (!b) return '';
    return BULK_KINDS.map((k) => b[k]).filter(Boolean)
      .sort((x, y) => y.at - x.at).map(bulkSummary).filter(Boolean).join('   ·   ');
  }

  /** The newest action of this room that touched `agent`: what its tag reports. */
  function bulkRecFor(channel, agent) {
    const b = ui.bulk.get(channel);
    if (!b) return null;
    // A nudge still in line outranks anything newer: it is the one thing
    // still happening, and the tag is how the operator sees it finish.
    const live = b.nudge?.entries.some((e) => e.agent === agent && e.state === 'line') ? b.nudge : null;
    return live ?? BULK_KINDS.map((k) => b[k])
      .filter((r) => r?.entries.some((e) => e.agent === agent))
      .sort((x, y) => y.at - x.at)[0] ?? null;
  }

  /** The band under a room's header: the toolbar while it selects, else the line a finished action left, else none. */
  function roomBand(channel) {
    if (ui.select.has(channel)) return SEL_BAND;
    return missedNote(ui.bulk.get(channel)) ? MISS_BAND : 0;
  }

  /**
   * The line a finished action left on a room (missedNote), in its own
   * band under the header. The whole line is the control: a click takes it
   * away, and so does starting a selection.
   */
  function missBar(c, note, geo) {
    const g = el('g', {
      class: `missBar${note.quiet ? ' quiet' : ''}`, transform: `translate(0 ${HEAD_BAND})`,
      'data-act': 'bulk-seen', 'data-channel': c.channel, 'data-fk': `${c.channel}|bulk-seen`,
      role: 'button', tabindex: '0', 'aria-label': `${note.text}. Dismiss.`,
    });
    g.appendChild(el('rect', { x: 0, y: 0, width: geo.w, height: MISS_BAND, class: 'missBand' }));
    const room_ = Math.floor((geo.w - (PAD - 6) * 2 - 22) / 5.9);
    const t = el('text', { x: PAD - 6, y: 16, class: 'missText' });
    t.textContent = note.text.length > room_ ? `${note.text.slice(0, room_ - 1)}…` : note.text;
    g.appendChild(t);
    g.appendChild(el('text', { x: geo.w - PAD + 6, y: 16, 'text-anchor': 'end', class: 'missX' })).textContent = '✕';
    g.appendChild(el('title')).textContent = `${note.title}\nClick to dismiss.`;
    return g;
  }

  /** A control in the toolbar: a chip the size of a word, disabled with its reason. */
  function selChip(x, act, chip, channel, y = 6) {
    const w = chip.text.length * MONO_W + 16;
    const g = el('g', {
      class: `selChip${chip.disabled ? ' disabled' : ''}`, transform: `translate(${x} ${y})`,
      'data-act': act, 'data-channel': channel, 'data-fk': `${channel}|${act}`,
      role: 'button', tabindex: '0', 'aria-disabled': chip.disabled ? 'true' : 'false',
    });
    g.appendChild(el('rect', { x: 0, y: 0, width: w, height: 21, rx: 10.5, class: 'selChipBox' }));
    g.appendChild(el('text', { x: 8, y: 14.5, class: 'selChipText' })).textContent = chip.text;
    g.appendChild(el('title')).textContent = chip.title;
    return { g, w };
  }

  /**
   * The toolbar, in its own band under the header: check all, the count,
   * the three actions, and on the line under them what the last of each
   * did. On the room and not on the desk track, so a collapsed storey
   * scrolling its desks does not scroll its controls away.
   */
  function selToolbar(c, drawn, geo) {
    const ch = c.channel;
    const checked = ui.select.get(ch) ?? new Set();
    const desks = checkedDesks(drawn, checked);
    const g = el('g', { class: 'selBar', transform: `translate(0 ${HEAD_BAND})` });
    g.appendChild(el('rect', { x: 0, y: 0, width: geo.w, height: SEL_BAND, class: 'selBand' }));

    // Check all / uncheck all, one control: all checked reads as checked,
    // some as mixed, and pressing it from either state goes to the other end.
    const all = desks.length > 0 && desks.length === drawn.length;
    const some = desks.length > 0 && !all;
    const box = el('g', {
      class: `selAll${all ? ' on' : ''}${some ? ' some' : ''}`, transform: `translate(${PAD - 6} 9)`,
      'data-act': 'sel-all', 'data-channel': ch, 'data-fk': `${ch}|sel-all`,
      role: 'checkbox', tabindex: '0', 'aria-checked': all ? 'true' : some ? 'mixed' : 'false',
      'aria-label': all ? 'Uncheck all desks on this floor' : 'Check all desks on this floor',
    });
    box.appendChild(el('rect', { x: 0, y: 0, width: 15, height: 15, rx: 3, class: 'selAllBox' }));
    if (all) box.appendChild(el('path', { d: 'M 3.5 7.8 L 6.4 10.6 L 11.6 4.6', class: 'selMark' }));
    else if (some) box.appendChild(el('path', { d: 'M 4 7.5 L 11 7.5', class: 'selMark' }));
    box.appendChild(el('text', { x: 21, y: 11.5, class: 'selText' })).textContent = all ? 'uncheck all' : 'check all';
    box.appendChild(el('title')).textContent = all ? 'Uncheck every desk on this floor' : `Check every desk drawn on this floor (${drawn.length})`;
    g.appendChild(box);

    let x = PAD - 6 + 21 + (all ? 11 : 9) * MONO_W + 14;
    const count = el('text', { x, y: 20.5, class: 'selText' });
    count.textContent = `${desks.length} of ${drawn.length}`;
    g.appendChild(count);
    x += `${desks.length} of ${drawn.length}`.length * MONO_W + 16;

    const busy = !!ui.bulk.get(ch)?.nudge?.entries.some((e) => e.state === 'line');
    const row = (x0, y, chips) => {
      let at = x0;
      for (const [act, chip] of chips) {
        const { g: cg, w } = selChip(at, act, chip, ch, y);
        g.appendChild(cg);
        at += w + 8;
      }
    };
    // Row 1, the desks' mail: as it always was.
    row(x, 6, [
      ['sel-nudge', nudgeChip(nudgePlan(desks), busy)],
      ['sel-read', readChip(readPlan(desks, floor?.viewer, nudgeKeyOf(ch)))],
      ['sel-hide', hideChip(desks)],
    ]);
    // Row 2, the desks' sessions (0.17.15): Meeting room (issue #44), then
    // New session and Model…, from the check-all box's x. Meeting room used
    // to stand after the three and jump to a second line when the counts
    // were long; with two more beside it the row is its own.
    row(PAD - 6, 33, [
      ['sel-meeting', meetingChip(desks, outsNow(ui.outs, Date.now()), ch, (d) => (meetBoxOf(ch, d.agent) ? seatAgain(d, floor.hosts) : null))],
      ['sel-session', sessionChip(sessionPlan(desks))],
      ['sel-model', modelChip(desks)],
    ]);

    const said = [meetSelNote.get(ch), bulkLine(ch)].filter(Boolean).join('   ·   ');
    const sum = el('text', { x: PAD - 6, y: 70, class: 'selSum' });
    const room_ = Math.floor((geo.w - (PAD - 6) * 2) / 5.9);
    sum.textContent = said.length > room_ ? `${said.slice(0, room_ - 1)}…` : said || 'Click a desk to check it.';
    if (said) sum.appendChild(el('title')).textContent = said;
    g.appendChild(sum);
    return g;
  }

  /**
   * A desk's checkbox, over the space above the desk where the bell stands
   * (the issue's "roughly above the service bell"), large enough to hit at
   * floor zoom. Under it, what the last action did to this desk, or what is
   * true of it before one: no window, or can't be nudged.
   */
  function selBox(d, channel) {
    const on = !!ui.select.get(channel)?.has(d.agent);
    const g = el('g', {
      class: `selBox${on ? ' on' : ''}`,
      'data-act': 'sel-desk', 'data-channel': channel, 'data-agent': d.agent, 'data-fk': `${channel}|sel|${d.agent}`,
      role: 'checkbox', tabindex: '0', 'aria-checked': on ? 'true' : 'false',
      'aria-label': `${on ? 'Uncheck' : 'Check'} ${d.persona} (${d.agent})`,
    });
    g.appendChild(el('rect', { x: BELL_CX - 13, y: 2, width: 26, height: 26, rx: 5, class: 'selBoxRect' }));
    if (on) g.appendChild(el('path', { d: `M ${BELL_CX - 7} 15 L ${BELL_CX - 2} 20.5 L ${BELL_CX + 7.5} 9`, class: 'selMark' }));
    // A result stays on a desk that was acted on, checked or not. The
    // notes that come before an action are about what a click would do, so
    // they are for checked desks only.
    const rec = bulkRecFor(channel, d.agent);
    const tag = (rec ? bulkTag(rec, d.agent, d) : null) ?? (on ? bulkTag(null, d.agent, d) : null);
    if (tag) {
      const t = el('text', { x: BELL_CX, y: 40, 'text-anchor': 'middle', class: `selTag ${tag.kind}` });
      t.textContent = tag.text;
      if (tag.title) t.appendChild(el('title')).textContent = tag.title;
      g.appendChild(t);
    }
    return g;
  }

  /** The meeting a desk is boxed under on the floor, or null: read off what its room's window said. */
  const meetBoxOf = (channel, agent) => (isOut(channel, agent) ? meetBoxKey(ui.outs.get(outKey(channel, agent))) : null);

  /** A storey's desks as the page draws them: deskRows, with a desk in a meeting standing in its box. */
  const floorRows = (c) => deskRows(c, (d) => !!meetBoxOf(c.channel, d.agent));

  /** How a storey is laid out right now: its drawn desks, its hidden desks' tray, and the plan for both. */
  function planFor(c, collapsed) {
    const { drawn, pills } = floorRows(c);
    const tray = deskPillTray(pills);
    const plan = floorPlan(drawn, (d) => meetBoxOf(c.channel, d.agent), { collapsed, pillLines: tray.lines, band: roomBand(c.channel) });
    return { drawn, tray, plan };
  }

  /** Whether End meeting was pressed on the floor for this room a moment ago, and it has not ended yet. */
  const meetEndingNow = (id) => id != null && Date.now() - (ui.meetEnding.get(String(id)) ?? -Infinity) < MEET_END_MS;

  function room(c) {
    const collapsed = inBuilding();
    const { drawn, tray, plan: geo } = planFor(c, collapsed);
    const selecting = ui.select.has(c.channel);
    const svg = el('svg', {
      class: `room${collapsed ? ' collapsed' : ''}${selecting ? ' selecting' : ''}`,
      viewBox: `0 0 ${geo.w} ${geo.h}`,
      preserveAspectRatio: 'xMidYMin meet',
      'data-channel': c.channel,
      // Rooms fill the width they are given, but only up to a point. A two-desk
      // channel stretched across a wide monitor turns furniture into billboards
      // and makes the same desk look different from room to room, which is
      // exactly the recognisability the floor is trading on.
      style: `max-width:${ROOM_MAX_W}px`,
    });

    svg.appendChild(el('rect', { x: 0, y: 0, width: geo.w, height: geo.h, rx: 12, class: 'roomFloor' }));
    svg.appendChild(el('rect', { x: 0, y: 0, width: geo.w, height: HEAD_BAND, rx: 12, class: 'roomWall' }));

    const label = el('text', { x: PAD - 6, y: 23, class: 'roomName' });
    label.textContent = c.title || c.channel;
    svg.appendChild(label);

    // A floor nobody is on yet (an empty team, 0.17.11) says so, in the
    // room's own height: an empty room read as broken (site-designer). The
    // link is Take a desk on this floor. Not in the building, where a storey
    // is navigation.
    if (!c.desks.length && !collapsed) {
      const empty = el('text', { x: geo.w / 2, y: HEAD_BAND + (geo.h - HEAD_BAND) / 2 + 4, class: 'roomEmpty', 'text-anchor': 'middle' });
      empty.appendChild(el('tspan', {})).textContent = 'No agents yet.';
      empty.appendChild(el('tspan', {})).textContent = ' ';
      const go = empty.appendChild(el('tspan', { class: 'roomEmptyGo', 'data-act': 'take-desk', 'data-channel': c.channel, role: 'button', tabindex: '0' }));
      go.textContent = 'Take a desk';
      empty.appendChild(el('tspan', {})).textContent = ' to add one.';
      svg.appendChild(empty);
    }

    // The board's channel-header line, verbatim, under the name and on the same
    // left edge. Same numbers from the same helper (agent-state's
    // channelCounts) — the point of showing it here is that an operator who
    // knows the board's line can read a storey without relearning anything.
    const statEl = statLine(c.stats, PAD - 6, 41);
    svg.appendChild(statEl);

    const meta = el('text', { x: geo.w - PAD + 6, y: 23, class: 'roomMeta', 'text-anchor': 'end' });
    meta.textContent = `${c.live}/${c.desks.length} here${c.awaiting ? ` · ${c.awaiting} need you` : ''}`;
    svg.appendChild(meta);

    // The way to put this floor away, from the list of floors: it opens the
    // board's channel dialog — the same Archive, with the same audit row —
    // so there is one archive, reached from two views. Only under "all
    // floors", which is the list; a floor you are standing on is reached by
    // its chip, and the list is where you put rooms away from. Under the
    // stats line rather than the name so it reads as a control, not a title.
    if (!ui.floorFilter) {
      const put = el('text', { x: geo.w - PAD + 6, y: 41, class: 'roomPut', 'text-anchor': 'end', 'data-act': 'archive-floor', 'data-channel': c.channel, role: 'button', tabindex: '0' });
      put.textContent = 'put away';
      put.appendChild(el('title')).textContent = `Archive ${c.title || c.channel} — off the board and the floor, kept as a pill below; agents on it keep working`;
      svg.appendChild(put);
    }

    // Bulk selection's own control (issue #23), on every room in both views
    // (Decided 1), left of put away when that is drawn. A room with nothing
    // drawn has nothing to check, so it has no control either. A room
    // already selecting keeps its control, so the way out is always there.
    if (drawn.length || selecting) {
      const putW = ui.floorFilter ? 0 : 'put away'.length * MONO_W + 16;
      const sel = el('text', {
        x: geo.w - PAD + 6 - putW, y: 41, class: `roomSel${selecting ? ' on' : ''}`, 'text-anchor': 'end',
        'data-act': 'select-room', 'data-channel': c.channel, 'data-fk': `${c.channel}|select-room`,
        role: 'button', tabindex: '0', 'aria-pressed': selecting ? 'true' : 'false',
      });
      sel.textContent = selecting ? 'done selecting' : 'select desks';
      sel.appendChild(el('title')).textContent = selecting
        ? 'Leave bulk selection. The checks are forgotten, and anything still on its way carries on.'
        : `Check desks on ${c.channel} to nudge, mark read or hide several at once`;
      svg.appendChild(sel);
    }
    // Auto-nudge for the team (brief §5): words left of "select desks",
    // which open the list. "auto-nudge · 3 of 6" when any are on, in the
    // caution colour when any are paused.
    if (drawn.length && !selecting && (c.autopilot?.of ?? 0) > 0) {
      const putW = ui.floorFilter ? 0 : 'put away'.length * MONO_W + 16;
      const selW = 'select desks'.length * MONO_W + 16;
      const n = autoCount(c.autopilot.on, c.autopilot.paused, c.autopilot.of);
      const au = el('text', {
        x: geo.w - PAD + 6 - putW - selW, y: 41, class: `roomSel roomAuto${c.autopilot.paused ? ' paused' : ''}${c.autopilot.on ? ' some' : ''}`, 'text-anchor': 'end',
        'data-auto': 'list', 'data-channel': c.channel, 'data-fk': `${c.channel}|auto-list`, role: 'button', tabindex: '0',
      });
      // Never over the storey's own line on its left: the bare word when
      // even the short form would not clear it (a one-desk storey).
      const full = n ? `autopilot · ${n}` : 'autopilot';
      const room = (geo.w - PAD + 6 - putW - selW) - (PAD - 6 + statEl.textContent.length * MONO_W + 10);
      au.textContent = full.length * MONO_W <= room ? full : 'autopilot';
      au.appendChild(el('title')).textContent = `Autopilot on ${c.title || c.channel}: ${c.autopilot.on} of ${c.autopilot.of} on${c.autopilot.paused ? `, ${c.autopilot.paused} paused` : ''}\n${AUTO_EXPLAIN}`;
      svg.appendChild(au);
    }
    if (selecting) svg.appendChild(selToolbar(c, drawn, geo));
    else {
      const note = missedNote(ui.bulk.get(c.channel));
      if (note) svg.appendChild(missBar(c, note, geo));
    }

    // The plan's coordinates are track-local; in the full-floor view the track
    // simply never moves. A meeting's box rides it too, under its desks: in
    // the building it is part of the row, and scrolls with the desks it is
    // around.
    const track = el('g', { class: 'deskTrack' });
    for (const b of geo.boxes) track.appendChild(meetBox(b, c, meetEndingNow(b.id)));
    for (const d of geo.order) track.appendChild(desk(d, geo.at.get(d.agent), c.channel));

    // The desks put away by hand, as pills under the last desk. On the room
    // and not on the track: a collapsed storey scrolls its desks, and the
    // pills are the way back, which must not scroll out of reach.
    const trayG = el('g', { class: 'deskPills', transform: `translate(0 ${geo.pillY})` });
    for (const it of tray.items) trayG.appendChild(deskPill(it, c.channel));

    if (!collapsed) {
      svg.appendChild(track);
      if (tray.items.length) svg.appendChild(trayG);
      return svg;
    }

    // Clipped to the carpet between the margins, so a desk scrolling out goes
    // under the wall rather than sliding over the room's own edge. The SVG's
    // own overflow would hide everything past x=0, which leaves a desk drawn
    // across the left margin on its way out.
    const clipId = `deskclip-${++clipSeq}`;
    const defs = el('defs');
    const clip = el('clipPath', { id: clipId });
    // A meeting's box stands MEET_PAD_X outside its first desk's cell, so a
    // storey with one is clipped that much further out, or the box at the
    // start of the row would lose its left edge to the wall.
    const edge = PAD - 2 - (geo.boxes.length ? MEET_PAD_X : 0);
    clip.appendChild(el('rect', { x: edge, y: 0, width: geo.w - edge * 2, height: geo.h }));
    defs.appendChild(clip);
    svg.appendChild(defs);

    const win = el('g', { 'clip-path': `url(#${clipId})` });
    win.appendChild(track);
    svg.appendChild(win);

    // Both are drawn and applyScroll hides whichever has nowhere to go. Drawn
    // rather than conditional so scrolling never rebuilds the storey — see
    // applyScroll — and each is pinned to its own margin, so the one that stays
    // does not move when the other goes.
    svg.appendChild(scrollArrow('left', geo));
    svg.appendChild(scrollArrow('right', geo));
    if (tray.items.length) svg.appendChild(trayG);
    applyScroll(svg, drawn.length);
    return svg;
  }

  /* The operator queue used to be drawn here, as a red full-width strip above
     the floor. It is gone: it sat at the top of the page while the operator's
     attention is at the bottom, in the conversation, and it repeated an alarm
     the desk was already raising. `floor.queue` is still on the payload — it is
     the derived answer to "who is blocking on a human", it is what the header
     count is counting, and the next thing to surface a prompt will want it. */

  /* ---------- markdown ---------- */

  /**
   * Turn an agent's message into HTML. Half the assistant turns on this board
   * carry markdown — inline code in nearly half of them — and a panel that
   * shows the asterisks is showing the source of a message rather than the
   * message.
   *
   * The string is escaped ONCE, here, before any pattern below runs. Every
   * pattern after this point matches text that is already inert and emits only
   * tags we wrote, so there is no path by which turn text becomes markup and
   * nothing left to sanitise afterwards. Turn text is arbitrary — an agent
   * pasting a file is pasting whatever is in it — so that ordering is the
   * whole safety argument, not a detail. Its one visible cost is that the
   * blockquote matcher below looks for `&gt;`: by the time it runs, escaping
   * has already happened.
   */
  function md(text) {
    return mdBlocks(esc(String(text ?? '').replace(/\r\n?/g, '\n')).split('\n'));
  }

  const RE_FENCE = /^ {0,3}(`{3,}|~{3,})/;
  const RE_HEAD = /^ {0,3}(#{1,6}) +(.*?)\s*#*\s*$/;
  const RE_HR = /^ {0,3}([-*_])[ \t]*(?:\1[ \t]*){2,}$/;
  const RE_QUOTE = /^ {0,3}&gt; ?/;
  const RE_ITEM = /^(\s*)(?:([-*+])|(\d{1,9})[.)]) +(.*)$/;
  const RE_ROW = /^ {0,3}\|(.*)\|\s*$/;
  const RE_SEP = /^ {0,3}\|[-\s|:]*-[-\s|:]*\|\s*$/;
  const isTable = (a, b) => RE_ROW.test(a ?? '') && RE_SEP.test(b ?? '');

  /**
   * Blocks, in the order they have to be tried. Recursive, because a
   * blockquote or a list item holds blocks of its own; every leaf that becomes
   * text leaves through mdInline().
   *
   * Indented code blocks are deliberately absent. Four leading spaces meaning
   * "code" is the largest source of false positives in real chat text — a
   * wrapped line under a list item hits it constantly — and every code block
   * in the turns on this board is fenced.
   */
  function mdBlocks(lines) {
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }

      const fence = line.match(RE_FENCE);
      if (fence) {
        // Closed by the same character, at least as long. An unterminated
        // fence runs to the end rather than falling back to paragraphs.
        const close = new RegExp(`^ {0,3}${fence[1][0]}{${fence[1].length},}\\s*$`);
        const body = [];
        i++;
        while (i < lines.length && !close.test(lines[i])) body.push(lines[i++]);
        i++;
        out.push(`<pre><code>${body.join('\n')}</code></pre>`);
        continue;
      }

      const head = line.match(RE_HEAD);
      if (head) {
        const n = head[1].length;
        out.push(`<h${n}>${mdInline(head[2])}</h${n}>`);
        i++;
        continue;
      }

      if (RE_HR.test(line)) { out.push('<hr>'); i++; continue; }

      if (isTable(line, lines[i + 1])) {
        const cells = (l) => l.replace(/^ {0,3}\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim());
        const heads = cells(line);
        const align = cells(lines[i + 1]).map((c) =>
          /^:-+:$/.test(c) ? ' class="md-c"' : /^-+:$/.test(c) ? ' class="md-r"' : '');
        i += 2;
        const rows = [];
        while (i < lines.length && RE_ROW.test(lines[i])) rows.push(cells(lines[i++]));
        const cell = (tag) => (c, n) => `<${tag}${align[n] ?? ''}>${mdInline(c)}</${tag}>`;
        out.push(
          `<table><thead><tr>${heads.map(cell('th')).join('')}</tr></thead>` +
          `<tbody>${rows.map((r) => `<tr>${r.map(cell('td')).join('')}</tr>`).join('')}</tbody></table>`
        );
        continue;
      }

      if (RE_QUOTE.test(line)) {
        const body = [];
        // A quote takes the plain lines that follow it too — agents wrap a long
        // quoted line without repeating the marker.
        while (i < lines.length && (RE_QUOTE.test(lines[i]) || (body.length && lines[i].trim()))) {
          body.push(lines[i++].replace(RE_QUOTE, ''));
        }
        out.push(`<blockquote>${mdBlocks(body)}</blockquote>`);
        continue;
      }

      if (RE_ITEM.test(line)) {
        const items = [];
        while (i < lines.length) {
          if (RE_ITEM.test(lines[i]) || (items.length && lines[i].trim())) { items.push(lines[i++]); continue; }
          // A blank line stays inside the list when what follows still belongs
          // to it. That is the difference between a list with a paragraph in
          // it and two lists that happen to touch.
          const next = lines[i + 1] ?? '';
          if (items.length && (RE_ITEM.test(next) || /^\s{2,}\S/.test(next))) { items.push(lines[i++]); continue; }
          break;
        }
        out.push(mdList(items));
        continue;
      }

      const para = [];
      while (i < lines.length && lines[i].trim() &&
             !RE_FENCE.test(lines[i]) && !RE_HEAD.test(lines[i]) && !RE_HR.test(lines[i]) &&
             !RE_QUOTE.test(lines[i]) && !RE_ITEM.test(lines[i]) && !isTable(lines[i], lines[i + 1])) {
        para.push(lines[i++]);
      }
      if (!para.length) { i++; continue; }   // consuming nothing here would spin
      out.push(`<p>${mdInline(para.join('\n'))}</p>`);
    }
    return out.join('');
  }

  /**
   * One list, however deep. Continuation lines lose this level's indent, so
   * the recursive pass sees a nested list starting at column zero and does not
   * have to know it is nested.
   */
  function mdList(lines) {
    const first = lines[0].match(RE_ITEM);
    const ordered = !!first[3];
    const indent = first[1].length;
    const items = [];
    let buf = null;
    for (const l of lines) {
      const m = l.match(RE_ITEM);
      if (m && m[1].length <= indent + 1) { buf = [m[4]]; items.push(buf); continue; }
      if (buf) buf.push(l.slice(Math.min(l.length - l.trimStart().length, indent + 2)));
    }
    const tag = ordered ? 'ol' : 'ul';
    const start = ordered && first[3] !== '1' ? ` start="${Number(first[3])}"` : '';
    const body = items.map((b) => {
      // A one-paragraph item stays a bare <li>; anything holding a blank line,
      // a nested list or a code block gets the full block treatment.
      const simple = !b.some((l) => !l.trim() || RE_ITEM.test(l) || RE_FENCE.test(l));
      return `<li>${simple ? mdInline(b.join('\n')) : mdBlocks(b)}</li>`;
    }).join('');
    return `<${tag}${start}>${body}</${tag}>`;
  }

  /**
   * Inline markup. Code spans and links are lifted out into slots before the
   * emphasis pass, so a `*` inside either is left alone — the ordering a
   * hand-written renderer gets wrong first. Restoring is recursive because a
   * link's label can hold a slot of its own.
   *
   * A slot reads `<7>`, which is safe for the same reason the rest of this is:
   * the text arrived escaped, so it contains no `<` of its own and cannot
   * counterfeit one.
   */
  function mdInline(text) {
    const slots = [];
    const hold = (html) => `<${slots.push(html) - 1}>`;
    let s = String(text);
    s = s.replace(/(`+)([^`]+?)\1/g, (m, ticks, body) => hold(`<code>${body}</code>`));
    s = s.replace(/\[([^\]\n]+)\]\(([^\s)]+)\)/g, (m, label, href) => hold(mdLink(label, href)));
    s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]*[^\s<).,;:!?'"])/g, (m, pre, url) => pre + hold(mdLink(url, url)));
    s = mdEmph(s);
    // Inside a paragraph a newline stays a newline. CommonMark folds it into a
    // space, but half these turns are not markdown at all and their line breaks
    // are the only structure they have — losing those to make *emphasis* work
    // would be a bad trade.
    s = s.replace(/\n/g, '<br>');
    const back = (t) => t.replace(/<(\d+)>/g, (m, n) => back(slots[n]));
    return back(s);
  }

  // Emphasis never opens or closes on a space, and `*` will not italicise
  // across a word boundary: `2 * 3 * 4` is arithmetic, not emphasis. `_` is not
  // an emphasis marker here at all, because snake_case is far commoner in these
  // messages than underscore italics.
  const mdEmph = (s) => s
    .replace(/\*\*(?![\s*])([^]*?[^\s*])\*\*/g, '<strong>$1</strong>')
    .replace(/~~(?![\s~])([^]*?[^\s~])~~/g, '<del>$1</del>')
    .replace(/(^|[^\w*])\*(?![\s*])([^*\n]*[^\s*])\*(?!\w)/g, '$1<em>$2</em>');

  /**
   * Only http(s) and mailto become anchors, which is also what keeps
   * `javascript:` out. Everything else is nearly always a repo-relative path —
   * [host/window.js](host/window.js), a clickable file reference in an editor
   * and a 404 on this board — so it keeps its label as code: still readable,
   * still copyable, and not a link that goes nowhere.
   */
  function mdLink(label, href) {
    return /^(https?:\/\/|mailto:)/i.test(href)
      ? `<a href="${href}" target="_blank" rel="noopener noreferrer">${mdEmph(label)}</a>`
      : `<code>${label}</code>`;
  }

  /* ---------- the chat panel ---------- */

  /**
   * A task notification: Claude Code telling the agent that something it
   * started in the background — a command, a subagent — has finished. It
   * arrives through the message queue, so the relay used to file it as the
   * operator's words, and this panel drew "YOU" over another agent's whole
   * report, as plain text, because plain text is what the operator's own
   * typing is drawn as. It is the system talking, like every other context
   * turn — but unlike IDE state it carries something worth reading: a status,
   * a one-line summary, and often the entire result. So it gets a note of its
   * own. Amber-outlined like the alert box, for the same reason: something
   * happened, and nothing went wrong. The result is drawn as markdown because
   * it is an agent's writing, not the person's. The fields are read off the
   * block's own child elements, so a shape this does not recognise falls
   * through to the plain context line rather than to nothing.
   */
  // The fields read off a live notice (qa desk, 2026-09-02): task-id,
  // tool-use-id, output-file, status, summary, then for an agent's result a
  // `note` (Claude Code's aside about when these fire), the `result` itself,
  // and a `usage` line of nested counters. Everything not named here is
  // treated as the result and drawn as markdown, so a field this list has
  // never seen is shown rather than dropped.
  const NOTE_META = new Set(['task-id', 'tool-use-id', 'output-file', 'status', 'summary', 'note', 'usage']);
  function noteFields(text) {
    const inner = String(text ?? '').replace(/^\s*<[A-Za-z][\w-]*>/, '').replace(/<\/[A-Za-z][\w-]*>\s*$/, '');
    const fields = [];
    const re = /<([A-Za-z][\w-]*)>([\s\S]*?)<\/\1>/g;
    let m;
    while ((m = re.exec(inner))) fields.push([m[1], m[2].trim()]);
    return fields;
  }
  /** `<subagent_tokens>335433</subagent_tokens><tool_uses>50</tool_uses>` →
   *  "subagent tokens 335433 · tool uses 50". Counters, not prose. */
  function noteUsage(s) {
    return noteFields(`<u>${s}</u>`).map(([n, v]) => `${n.replace(/_/g, ' ')} ${v}`).join(' · ');
  }
  function noteNode(t) {
    const f = noteFields(t.text);
    if (!f.length) return null;
    const get = (k) => f.find(([n]) => n === k)?.[1] ?? '';
    const status = get('status');
    const summary = get('summary');
    const file = get('output-file');
    const aside = get('note');
    const usage = get('usage') ? noteUsage(get('usage')) : '';
    const body = f.filter(([n]) => !NOTE_META.has(n)).map(([, v]) => v).filter(Boolean).join('\n\n');
    const div = document.createElement('div');
    div.dataset.id = t.id;
    div.className = 't t-note';
    div.innerHTML = `
      <div class="t-who">task${status ? ` · ${esc(status)}` : ''}<span class="t-when mono" data-at="${esc(t.created_at)}">${esc(ago(t.created_at))}</span></div>
      ${summary ? `<div class="t-note-summary">${esc(summary)}</div>` : ''}
      ${body ? `<div class="t-body t-md">${md(body)}</div>` : ''}
      ${aside ? `<div class="t-note-aside muted" title="${esc(aside)}">${esc(aside)}</div>` : ''}
      ${file || usage ? `<div class="t-note-file mono muted"${file ? ` title="${esc(file)}"` : ''}>${esc([file ? file.split('/').filter(Boolean).slice(-2).join('/') : '', usage].filter(Boolean).join(' · '))}</div>` : ''}`;
    return div;
  }

  // `desk` names whose turn this is, for a transcript holding several desks'
  // (a meeting room, issue #44): it stands where "agent" would, and ahead of
  // every quiet line. The panel and a popout hold one desk and pass none.
  /**
   * Who a user turn is from (board.relay v4, attribution). A message from
   * anyone but the desk's own operator carries its sender (`from`, split off
   * by the board); one without is the desk's own operator's. "you" is the
   * viewer: its own name, or, for an unattributed turn, a desk that is the
   * viewer's own.
   *
   * `d` is the turn's own desk, never the open panel's: a room holds several
   * desks, and the owner is not the operator of a guest's agent. Up to 0.20
   * the owner read a guest's message to her own agent as "you", and a guest
   * in a room had each unattributed turn named from whichever panel was open.
   */
  function userSpeaker(t, d = null) {
    const v = floor.viewer ?? { remote: false };
    if (t.from) return v.name && t.from === v.name ? 'you' : t.from;
    const op = d?.hosted?.operator ?? null;
    const guest = !!(v.remote && v.role === 'guest');
    if (op ? guest && op.op === v.op : !guest) return 'you';
    return op?.name ?? floor.owner ?? 'the owner';
  }

  /**
   * The panel's name is the way to Edit avatar, for the desk's own operator
   * only (0.17.3, the board refuses the rest: desk_not_yours). On another
   * operator's desk it is the name and nothing to press.
   */
  function personaEditable(wrap, d) {
    const b = wrap.querySelector('.p-persona');
    if (!b) return;
    const theirs = d?.mine === false;
    b.disabled = theirs;
    b.title = theirs ? `${d.hosted?.operator?.name ?? floor.owner ?? 'Its operator'}’s agent: only they change its name and avatar` : 'Rename — everyone sees the same name';
  }

  /**
   * The line in a permission's buttons' place when this viewer cannot answer
   * it (site-designer, 0.17.5): whose it is, and, for the same person on
   * another computer, which one. `by` is the board's `answer_by`.
   */
  function theirsWords(by) {
    const on = by?.host ? ` on ${by.host}` : '';
    // The same person on another computer: where to go, not who (6725).
    if (by?.you) return on ? `Allow or deny this${on}.` : 'Allow or deny this on the computer this agent runs on.';
    return `Waiting for ${by?.name ?? floor.owner ?? 'its operator'} to allow or deny this${on}.`;
  }

  /**
   * Whether what a desk is asking is this viewer's to answer (0.17.5): the
   * board's `answerable` on its prompt (a question is anyone's, a permission
   * its own operator's), else, from a board before it, whose desk it is.
   */
  function askIsMine(d) {
    return typeof d?.permission?.answerable === 'boolean' ? d.permission.answerable : d?.mine !== false;
  }

  /** Whether the desk's own controls are the viewer's (board.relay v4, desk ownership). */
  function deskMine(d) {
    const v = floor.viewer ?? { remote: false };
    const op = d?.hosted?.operator?.op ?? null;
    return op === (v.role === 'guest' ? v.op : null);
  }

  /** A guest looking at a desk its own computer hosts (the board's rule, GUEST_OWN_LOCAL in src/relay.js). */
  function guestOwnHost(d) {
    const v = floor.viewer;
    return !!(v?.role === 'guest' && v.op && d?.hosted?.operator?.op === v.op);
  }

  function turnNode(t, desk = null, at = ui.open ? deskIn(ui.open.channel, ui.open.agent) : null) {
    const div = document.createElement('div');
    div.dataset.id = t.id;
    const by = desk ? `${desk} · ` : '';
    if (t.role === 'tool') {
      div.className = 't t-tool';
      // A subagent's tool call carries the subagent's description — the same
      // label the chat puts over its words, so the two read as one thread.
      div.innerHTML = `<span class="t-dot"></span><span class="t-text mono">${esc(by)}${esc(t.via ? `${t.via} · ` : '')}${esc(t.text ?? t.tool_name)}</span>`;
      return div;
    }
    if (t.role === 'user' && t.nudge === 'autopilot') {
      // The board's own nudge (auto-nudge): one quiet line, never the text
      // that was typed, and never the operator's bubble (brief S5).
      div.className = 't t-tool t-context t-auto';
      div.title = t.text ?? '';
      div.innerHTML = `<span class="t-dot"></span><span class="t-text mono">Auto-nudged ${esc(desk ?? (ui.open ? deskIn(ui.open.channel, ui.open.agent)?.persona : null) ?? 'this agent')} · <span class="t-when" data-at="${esc(t.created_at)}">${esc(ago(t.created_at))}</span></span>`;
      return div;
    }
    if (t.role === 'context' && t.tool_name === 'task-notification') {
      const note = noteNode(t);
      if (note && desk) note.querySelector('.t-who')?.prepend(document.createTextNode(by));
      if (note) return note;
    }
    if (t.role === 'context' && t.tool_name === 'compact-summary') {
      // The summary a compaction leaves behind: a system record, 5–19k
      // characters, drawn closed — it is what the agent was handed, not
      // anything anyone said, and it used to arrive as "you:" (issue #15).
      const text = t.text ?? '';
      div.className = 't t-tool t-context t-compact';
      div.innerHTML = `<details><summary><span class="t-dot"></span><span class="t-text mono">${esc(by)}compaction summary · ${text.length.toLocaleString('en-US')} characters</span></summary><pre class="t-compact-body"></pre></details>`;
      div.querySelector('pre').textContent = text;
      return div;
    }
    if (t.role === 'context') {
      // The system talking, not the person: IDE state, slash-command records.
      // Same quiet line as a tool call, labeled by its tag. Every wrapper
      // token is stripped for display — a context row only exists because its
      // whole text was wrappers, so none of them is anyone's prose — and the
      // full stored text stays reachable on hover.
      const inner = (t.text ?? '').replace(/<\/?[A-Za-z][\w-]*>/g, ' ').replace(/\s+/g, ' ').trim();
      div.className = 't t-tool t-context';
      div.title = t.text ?? '';
      div.innerHTML = `<span class="t-dot"></span><span class="t-text mono">${esc(by)}${esc(t.tool_name ? `${t.tool_name} · ` : '')}${esc(inner)}</span>`;
      return div;
    }
    if (t.role === 'thinking') {
      // What the agent is thinking, drawn as a thought: the desk's own idiom —
      // a bubble whose tail is a trail of dots rather than a point — brought
      // into the chat. No speaker header, deliberately: with one, these read
      // as a message from somebody called "thinking" (the operator said so,
      // 2026-09-03). Plain text, never markdown, and never the agent's words.
      div.className = 't t-thinking';
      div.innerHTML = `
      <span class="t-thought-dots" aria-hidden="true"><i></i><i></i><i></i></span>
      <div class="t-thought" role="note" aria-label="${esc(t.via ? `Thought from ${t.via}` : desk ? `Thought from ${desk}` : 'Thought')}">
        <div class="t-body">${esc(t.text ?? '')}</div>
        <div class="t-thought-meta mono">${esc(by)}${esc(t.via ? `${t.via} · ` : '')}<span class="t-when" data-at="${esc(t.created_at)}">${esc(ago(t.created_at))}</span></div>
      </div>`;
      return div;
    }
    // A subagent speaking is labeled as such. Its words are still the desk's —
    // the editor shows them under the Agent call for the same reason — but
    // "agent" alone would have the desk appear to change subject mid-thought.
    const speaker = desk ?? 'agent';
    const who = t.role === 'user' ? userSpeaker(t, at) : t.role === 'assistant' ? (t.via ? `${speaker} · ${t.via}` : speaker) : `${by}${t.role}`;
    // The viewer's own words stand on the right, on a fill of their own
    // (t-mine, OR-214); another person's, in a shared team, stay on the left
    // with the agent's. userSpeaker is who says whose it is.
    div.className = `t t-${esc(t.role)}${t.role === 'user' && who === 'you' ? ' t-mine' : ''}`;
    // Only the agent's own messages are read as markdown. What the operator
    // typed comes back exactly as typed — the compose box is a plain textarea,
    // and a line that starts with a dash should not become a bullet on its way
    // back to the person who wrote it.
    // A user turn's attachments, listed by the host under the words (issue
    // #31), are drawn as files: the paths are the agent's to read, not the
    // operator's words.
    const att = t.role === 'user' ? splitAttached(spokenText(t)) : null;
    const body = t.role === 'assistant'
      ? `<div class="t-body t-md">${md(t.text)}</div>`
      : att?.files.length
        ? `${att.text ? `<div class="t-body">${esc(att.text)}</div>` : ''}${filesHtml(att.files)}`
        : `<div class="t-body">${esc((t.role === 'user' ? spokenText(t) : t.text) ?? '')}</div>`;
    div.innerHTML = `
      <div class="t-who">${esc(who)}<span class="t-when mono" data-at="${esc(t.created_at)}">${esc(ago(t.created_at))}</span></div>
      ${body}`;
    if (t.role === 'assistant') codeCopies(div);
    return div;
  }

  /*
   * Copy on a code block in an agent's turn (0.17.5; costmo, 2026-12-03:
   * the phone's tap-to-copy, on the Docker and desktop pages too). As the
   * phone draws it (site-designer, LAYOUTS v2.33): an icon at the block's
   * top right, always shown, outside what scrolls, so a long line never
   * carries it away; "Copied" in its place for 2 s. It copies the block's
   * raw text, without the fence or the language. Added to the drawn node,
   * not to md(), whose output test:markdown holds and which also draws the
   * task notes. The glyph is Lucide's "copy" (ISC; the notice is the one
   * beside AUTO_PLANE_PATH).
   */
  const COPY_GLYPH = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';
  const COPIED_MS = 2000;
  function codeCopies(node) {
    for (const pre of node.querySelectorAll('.t-md pre')) {
      const wrap = document.createElement('div');
      wrap.className = 't-code';
      pre.replaceWith(wrap);
      wrap.append(pre);
      wrap.insertAdjacentHTML('beforeend', `<button type="button" class="t-copy" aria-label="Copy" title="Copy">${COPY_GLYPH}</button>`);
    }
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* below */ }
    // A page without the async clipboard (an insecure origin): the old way.
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest?.('.t-copy');
    if (!btn) return;
    e.preventDefault();
    const code = btn.closest('.t-code')?.querySelector('pre code') ?? btn.closest('.t-code')?.querySelector('pre');
    if (!code) return;
    const ok = await copyText(code.textContent);
    clearTimeout(Number(btn.dataset.timer));
    btn.classList.toggle('copied', ok);
    btn.innerHTML = ok ? '<span class="t-copied">Copied</span>' : COPY_GLYPH;
    btn.setAttribute('aria-label', ok ? 'Copied' : 'Copy');
    if (!ok) { btn.title = 'Copying was refused by this browser'; return; }
    btn.dataset.timer = String(setTimeout(() => {
      btn.classList.remove('copied');
      btn.innerHTML = COPY_GLYPH;
      btn.setAttribute('aria-label', 'Copy');
      btn.title = 'Copy';
    }, COPIED_MS));
  });

  /**
   * Build the panel's skeleton once per desk. Everything a tick touches after
   * this is a slot inside it, which is the whole fix for two bugs that looked
   * unrelated: a textarea rebuilt every two seconds loses what you were typing,
   * and a scroll box rebuilt every two seconds forgets where you had scrolled.
   * Neither node is ever created twice for the same desk.
   */
  /**
   * The buttons at the right of the panel's header. On the floor: detach,
   * then close. In a popout: Re-attach in place of close (issue #19) — the
   * popout's own window close does the same, and a ✕ there would read as
   * closing the conversation rather than sending it back.
   */
  function panelEnds(channel, agent) {
    if (ui.popout) return '<button class="btn" data-act="reattach" title="Close this window and put the chat back in the floor\u2019s panel">Re-attach</button>';
    return `<button class="btn p-detach" data-act="detach" data-channel="${esc(channel)}" data-agent="${esc(agent)}" title="Open this chat in a window of its own, beside the floor" aria-label="Detach into its own window">\u29c9</button>
        <button class="btn" data-act="close-panel" title="Close">\u2715</button>`;
  }

  /**
   * The floor's panel for a desk whose chat is in a popout: the header as it
   * always is, and in place of the chat one way to bring it back. No
   * composer and no stream — one place types into a desk, and it is the
   * popout (issue #19). The detach button in the header brings the popout to
   * the front.
   */
  function outShell(wrap, channel, agent, meeting = false, keptId = null) {
    stashDraft();
    wrap.dataset.channel = channel;
    wrap.dataset.agent = agent;
    wrap.innerHTML = `
      <div class="p-head">
        <div class="p-id">
          <button class="p-persona" data-act="rename" data-channel="${esc(channel)}" data-agent="${esc(agent)}"
                  title="Rename — everyone sees the same name"></button>
          <span class="mono muted">${esc(channel)}/${esc(agent)}</span>
        </div>
        ${panelEnds(channel, agent)}
      </div>
      <div class="p-meta mono muted"></div>
      <div class="p-out">
        <p class="muted p-out-why"></p>
        ${keptId ? `<button class="btn primary" data-act="open-held" data-meeting="${esc(String(keptId))}" title="Open this meeting's room in a window of its own; its desks join it again">Open the meeting room</button>` : `<button class="btn primary" data-act="bring-back" data-channel="${esc(channel)}" data-agent="${esc(agent)}"${meeting ? ' title="Take this desk out of the meeting room; the room carries on with the others"' : ''}>${meeting ? 'Bring back from the meeting room' : 'Bring chat back here'}</button>`}
      </div>`;
  }

  /**
   * A popout whose chat has gone: re-attached to the floor (and the browser
   * would not let the page close its own window), or its desk left or gone
   * from the board. The header stays, so it is plain whose this was; the
   * window never goes blank and never shows another desk.
   */
  function endShell(wrap, channel, agent, why) {
    stashDraft();
    closePromptMenu();
    closeStream();
    wrap.dataset.channel = channel;
    wrap.dataset.agent = agent;
    wrap.dataset.ended = why;
    wrap.innerHTML = `
      <div class="p-head">
        <div class="p-id">
          <span class="p-persona-read"></span>
          <span class="mono muted">${esc(channel)}/${esc(agent)}</span>
        </div>
      </div>
      <div class="p-meta mono muted"></div>
      <div class="p-out">
        <p class="p-out-why"></p>
        <button class="btn primary" data-act="close-window">Close this window</button>
      </div>`;
  }

  /**
   * The desk itself, in a popout (issue #19): the floor's own desk(), from
   * the thought bubble down to the pill tray, in an SVG of its own. `room`
   * on it is what lets the one click handler reach its bell, pills, sign
   * and nameplate, so each does here exactly what it does on the floor. It
   * is not in a room, so no room's selection reaches it (#23: selection is
   * the floor's). Redrawn only when the desk changes, for the reason the
   * rooms are.
   */
  function drawPopDesk(wrap, d, channel) {
    const slot = wrap.querySelector('.p-deskslot');
    if (!slot) return;
    const sig = JSON.stringify([channel, d]);
    if (slot.dataset.sig === sig) return;
    slot.dataset.sig = sig;
    const x0 = PAD - 8;
    const y0 = -BUBBLE_ABOVE - 6;
    const w = DESK_W + 16;
    const h = DESK_BELOW + BUBBLE_ABOVE + 12;
    const svg = el('svg', { class: 'room popdesk', viewBox: `${x0} ${y0} ${w} ${h}`, 'data-channel': channel, preserveAspectRatio: 'xMidYMin meet' });
    svg.appendChild(el('rect', { x: x0, y: y0, width: w, height: h, rx: 10, class: 'roomFloor' }));
    svg.appendChild(desk(d, { x: PAD, y: 0 }, channel));
    // The desk only: in a wide popout the panel's foot lives in this slot
    // too (popLayout, #43), and replacing the slot's children would take it.
    const old = slot.querySelector('svg.popdesk');
    if (old) old.replaceWith(svg); else slot.prepend(svg);
    popLayout();
  }

  function panelShell(wrap, channel, agent) {
    // Whose panel this is, as a DOM fact. The shell is rebuilt in the same
    // synchronous pass that gates the links beneath it, so anything reading
    // the strip can wait on this instead of racing openDesk's async render —
    // which is exactly how a headless check read one desk's buttons against
    // the next desk's name.
    // The old shell's box goes with the old shell. File it first — under the
    // desk it was typed for, which is still what the dataset says.
    stashDraft();
    // A new box, drawn at no height yet: whatever fitBox last compared is
    // about the element going away.
    ui.boxSig = null;
    ui.boxPress = null;
    ui.boxDrawn = null;
    ui.popFree = null;
    ui.popSlack = 0;
    wrap.dataset.channel = channel;
    wrap.dataset.agent = agent;
    delete wrap.dataset.ended;
    wrap.innerHTML = `
      <div class="p-head">
        <div class="p-id">
          <button class="p-persona" data-act="rename" data-channel="${esc(channel)}" data-agent="${esc(agent)}"
                  title="Rename — everyone sees the same name"></button>
          <span class="mono muted">${esc(channel)}/${esc(agent)}</span>
        </div>
        ${panelEnds(channel, agent)}
      </div>
      <div class="p-meta mono muted"></div>
      ${ui.popout ? '<div class="p-deskslot"></div>' : ''}
      <div class="p-turns" id="p-turns"></div>
      <div class="p-compose">
        <!-- Where the question is, not where the panel begins. It used to sit up
             here under the meta line, above a scrolling transcript — so on any
             conversation longer than a screen the thing waiting on you was off
             the top while your eyes were at the bottom, in the box you type in.
             It belongs against the box. -->
        <div class="p-alert-slot"></div>
        <div class="p-failed" role="status" hidden></div>
        ${ATTACH_SLOT}
        <textarea id="p-text" class="input" rows="3"></textarea>
        <!-- The commands the floor offers, drawn while the box holds the
             start of one. Tab or a click completes; Enter sends what is
             typed, as it always has. -->
        <div class="p-slash hidden" role="listbox"></div>
        <div class="p-actions">
          <span class="muted p-hint"></span>
          <button class="btn stopbtn" data-act="stop" aria-label="Stop this turn"><svg class="stopGlyph" viewBox="${STOP_BOX}" aria-hidden="true"><polygon points="${STOP_PTS}" /></svg></button>
          ${ATTACH_BUTTON}
          <button class="btn promptbtn" data-act="prompts" aria-label="Saved prompts" aria-haspopup="menu" aria-expanded="false"><svg class="promptGlyph" viewBox="${PROMPT_BOX}" aria-hidden="true">${PROMPT_GLYPH}</svg></button>
          <button class="btn primary" data-act="send">Send</button>
        </div>
        <!-- The panel's foot, in two columns: the seat links down the left,
             the desk's own controls down the right. One row for both, so
             neither leaves a blank where the other's column starts — the
             links used to sit under a right-aligned button row, with an
             empty corner on each side of the fold. -->
        <div class="p-foot">
        <div class="p-links">
          <!-- One control for every place the conversation can go (costmo,
               0.18.6): "Open in…" and a chevron, with the places that are
               open to this desk right now in its menu. The separate links
               came and went as the desk's state changed, so the foot changed
               shape under the operator; the trigger stays put. Each item is
               the button the link was, with its data-act, so the show/hide
               rules below and moveSeat/attachTmux are unchanged. The busy
               spinner and a refusal's flash are shown on the trigger
               (openInDraw, flash), since the menu is shut while either
               runs. -->
          <button class="p-link p-openin" data-act="open-in" aria-haspopup="menu" aria-expanded="false" title="Open this conversation somewhere else">${OPEN_IN_HTML}</button>
          <div class="p-openmenu hidden" role="menu" aria-label="Open in">
            <button type="button" class="pm-item" role="menuitem" data-act="openhere" title="Start this desk's Claude Code on its conversation, on this machine">${OPEN_IN_ITEM.openhere}</button>
            <button type="button" class="pm-item" role="menuitem" data-act="handback" title="Open this conversation in VS Code">${OPEN_IN_ITEM.handback}</button>
            <button type="button" class="pm-item" role="menuitem" data-act="claude" title="Hand this conversation to claude CLI in a terminal of your own. The floor follows what is said there; Open on the floor brings it back once you exit there.">${OPEN_IN_ITEM.claude}</button>
          </div>
          <!-- Never drawn since 2026-11-22 (no tmux); kept so the hatch's
               toggles below have their element. -->
          <button class="p-link hidden" data-act="attach">${LINK_LABEL.attach}</button>
          <!-- Shown only when the button cannot fire. Text, not a second
               mechanism — the one thing still useful when the host that would
               have opened the terminal is itself what is down. -->
          <div class="p-tmux mono hidden"></div>
        </div>
        <!-- Which of the folder's conversations the window is on, and whether
             the folder stays a desk at all. Buttons, not links: they act on
             the desk rather than move the seat, and six links in a column
             read as a menu nobody asked for. Two rows of two (#10 Decided 5):
             model and effort above, Sessions and Leave desk below; the grid
             is in styles.css and the order here is the reading order. -->
        <div class="p-desk">
          <!-- The model and the effort level: the window's own /model and
               /effort, so a choice is also the default for new sessions on
               that machine. What the window confirmed is selected; what was
               asked for shows beside it until the window says so. Rows,
               value and title are fillSelect's, in renderPanel. -->
          <span class="p-asked mono muted hidden"></span>
          <select class="input p-sel" data-act="set-model" aria-label="Model, saved as the default for new sessions"></select>
          <select class="input p-sel" data-act="set-effort" aria-label="Effort level, saved as the default for new sessions"></select>
          <button class="btn" data-act="sessions" title="Pick another of this folder's conversations for the desk, or start a new one">${LINK_LABEL.sessions}</button>
          <!-- The reverse of taking a desk: the binding goes, the window
               closes, the seat stays. Always confirmed in a dialog first.
               Dims rather than vanishes, with the server's reason as its
               title. -->
          <button class="btn" data-act="leave-desk" title="Remove this desk's binding and close its window">Leave desk</button>
        </div>
        </div>
      </div>`;
    ui.stick = true;
    ui.renderedTurn = 0;
    const box = $('p-turns');
    // Auto-scroll follows the conversation only while you are at the bottom.
    // Scroll up to read and it lets go; scroll back down to the bottom and it
    // takes over again. The threshold is a few pixels rather than zero so a
    // box one subpixel short of the bottom after a font loads still counts.
    box.addEventListener('scroll', () => {
      ui.stick = box.scrollHeight - box.scrollTop - box.clientHeight < 12;
    });
  }

  /* ---------- a conversation opened to read ---------- */

  /**
   * A past conversation, opened to read, in its own desk's panel.
   *
   * Reading is not resuming, and the panel has to say so before anybody
   * types: this is not the conversation the desk is on, nothing here is live,
   * and a message written under it would go to a different conversation. So
   * the shell is a different shell — a banner naming what is being read with
   * the way back to live in it, a different ground, and no message box, no
   * send, no stop, no seat links, no Sessions, no Leave: nothing that acts.
   * Not disabled controls, which invite the question of why; absent ones.
   *
   * The turns are the whole transcript, read by the host (`/api/floor/read`)
   * rather than the board's copy, which is a tail. They are drawn by the
   * same turnNode the live panel uses, so a tool call, a thought and a
   * subagent's words look here exactly as they did when they happened. The
   * live conversation keeps arriving underneath, into ui.turns, and is drawn
   * again the moment the person goes back — nothing is lost by reading.
   */
  function readingShell(wrap, channel, agent, r) {
    stashDraft();          // the live shell's box is about to go; what was typed in it is kept
    wrap.dataset.channel = channel;
    wrap.dataset.agent = agent;
    wrap.dataset.reading = r.sessionId;
    wrap.classList.add('reading');
    wrap.innerHTML = `
      <div class="p-head">
        <div class="p-id">
          <span class="p-persona-read"></span>
          <span class="mono muted">${esc(channel)}/${esc(agent)}</span>
        </div>
        <button class="btn" data-act="close-panel" title="Close">✕</button>
      </div>
      <div class="p-reading" role="status">
        <div class="p-reading-what"><span class="p-reading-tag">Reading</span> <b class="p-reading-title"></b></div>
        <div class="p-reading-state muted"></div>
        <div class="p-reading-acts">
          <button class="btn hidden" data-act="read-again" id="p-read-again" title="Ask for this conversation again, from its start">Try again</button>
          <button class="btn" data-act="read-back" title="Leave this conversation and show the one the desk is on now">Back to live</button>
        </div>
      </div>
      <div class="p-turns" id="p-turns"></div>`;
    wrap.querySelector('.p-reading-title').textContent = r.title || '(untitled)';
  }

  function renderReading(wrap, d) {
    const r = ui.reading;
    const forKey = `${r.channel}|${r.agent}|read|${r.sessionId}`;
    if (ui.panelFor !== forKey) {
      readingShell(wrap, r.channel, r.agent, r);
      ui.panelFor = forKey;
      r.drawn = 0;
      closePromptMenu();
    }
    wrap.classList.remove('hidden');
    wrap.querySelector('.p-persona-read').textContent = d.persona;
    const n = r.rows.length;
    const turnsText = `${n} turn${n === 1 ? '' : 's'}`;
    wrap.querySelector('.p-reading-state').textContent = r.error ? r.error
      : r.done ? `A past conversation, as it was — the whole of it, ${turnsText}. Nothing here is live.`
        : n ? `Reading it off ${d.hosted?.host ?? 'the host'}… ${turnsText} so far.`
          : `Asking ${d.hosted?.host ?? 'the host'} to read it…`;
    wrap.querySelector('.p-reading').classList.toggle('failed', !!r.error);
    $('p-read-again').classList.toggle('hidden', !r.error);
    const box = $('p-turns');
    for (const t of r.rows.slice(r.drawn)) {
      if (agentsOnly(t)) continue;
      const node = turnNode(t, null, d);
      // What a search found, marked — so a conversation of two thousand turns
      // opens on the turn that was looked for rather than at its first word.
      if (r.find && String(t.text ?? '').toLowerCase().includes(r.find)) node.classList.add('t-found');
      box.appendChild(node);
    }
    r.drawn = n;
    if (r.done && !r.settled) {
      r.settled = true;
      const hit = box.querySelector('.t-found');
      if (hit) hit.scrollIntoView({ block: 'center' });
      else box.scrollTop = 0;
    }
    for (const w of wrap.querySelectorAll('.t-when[data-at]')) w.textContent = ago(w.dataset.at);
  }

  /**
   * How long a conversation being read may go with nothing new before the
   * panel says so (0.19.3). Only the first page had a limit, so a computer
   * that went offline after it, or a board restarted in the middle (the
   * pages are in its memory), left "turns so far" standing for ever. The
   * host has read the whole file before it sends the first page and sends
   * the rest one behind the other, so a wait this long is not a slow read.
   */
  const READ_QUIET_MS = 15_000;

  /**
   * Fetch one conversation whole: ask, then read pages until the host says
   * that is all. A poll that fails is not the end of it, as anywhere else on
   * this page: it is asked again until READ_QUIET_MS has passed with nothing
   * new. What was read stays on screen under the words, with Try again.
   */
  async function readWhole(r) {
    const mine = () => ui.reading === r;
    const q = `channel=${encodeURIComponent(r.channel)}&agent=${encodeURIComponent(r.agent)}&session=${encodeURIComponent(r.sessionId)}`;
    try {
      const asked = await fetch('./api/floor/read', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ channel: r.channel, agent: r.agent, session_id: r.sessionId }),
        signal: AbortSignal.timeout(POLL_TIMEOUT_MS),
      }).catch(() => { throw new Error('The board isn\'t answering.'); });
      const said = await asked.json().catch(() => ({}));
      if (!asked.ok) throw new Error(said.error ?? `HTTP ${asked.status}`);
      const started = Date.now();
      let newAt = started;
      let heardAt = null;
      while (mine()) {
        let got = {};
        try {
          const res = await fetch(`./api/floor/read?${q}&from=${r.rows.length}`, { signal: AbortSignal.timeout(POLL_TIMEOUT_MS) });
          got = await res.json();
        } catch { got = {}; }
        if (!mine()) return;
        // `at` is when the board last heard a page: one whose turns were all
        // empty adds no row and is still the host answering.
        if (got.request_id === said.request_id && (got.rows?.length || got.at !== heardAt)) { newAt = Date.now(); heardAt = got.at; }
        if (got.request_id === said.request_id) {
          if (got.error) throw new Error(got.error);
          if (got.rows?.length) r.rows = r.rows.concat(got.rows);
          // Done only once every row the board holds has been fetched.
          if (got.done && r.rows.length >= got.total) { r.done = true; renderPanel(); return; }
          if (got.at) r.heard = true;
          renderPanel();
        }
        if (!r.heard && Date.now() - started > 8000) throw new Error('The host did not answer in 8 s.');
        if (r.heard && Date.now() - newAt > READ_QUIET_MS) {
          const n = r.rows.length;
          throw new Error(`Only part of it arrived: ${n} turn${n === 1 ? '' : 's'}, then nothing for ${READ_QUIET_MS / 1000} s.`);
        }
        await new Promise((ok) => setTimeout(ok, got.rows?.length ? 0 : 400));
      }
    } catch (e) {
      if (!mine()) return;
      r.error = String(e.message ?? e);
      renderPanel();
    }
  }

  /** Try again, from the start: a new request, whose pages are numbered from 0. */
  function readAgain() {
    const r = ui.reading;
    if (!r?.error) return;
    ui.reading = { ...r, rows: [], done: false, error: null, heard: false, drawn: 0, settled: false };
    $('p-turns').replaceChildren();
    renderPanel();
    readWhole(ui.reading);
  }

  /** Leave the reading view: the live shell is rebuilt and every live turn drawn again. */
  function stopReading() {
    if (!ui.reading) return;
    ui.reading = null;
    ui.panelFor = null;
    ui.renderedTurn = 0;
    const wrap = $('floor-panel');
    wrap.classList.remove('reading');
    delete wrap.dataset.reading;
  }

  /** The panel's meta line: the window, the branch, the model, where it is, how many turns. One line for every shell that shows it. */
  function panelMeta(d) {
    const s = d.session ?? {};
    const h = d.hosted;
    const compacting = compactingLine(s.compacting);
    const presence = h
      ? (h.live ? `on ${h.host}${compacting ? ` · ${compacting}` : h.state === 'working' ? ' · working' : ''}` : h.refused ? `host ${h.host} refused` : `host ${h.host} offline`)
      : d.live ? 'live' : d.reporting ? 'away' : 'not reporting';
    const models = modelLine(s);
    return `${s.window ?? h?.window ?? 'no window seen'}${s.git_branch ? ` · ${s.git_branch}` : ''}${models ? ` · ${models}` : ''}` +
      ` · ${presence} · ${d.turns} turn${d.turns === 1 ? '' : 's'}`;
  }

  /**
   * Draw a `<select>`: its rows, its value, whether it can be used, its
   * title — writing each only when it differs from what is there.
   *
   * The panel is drawn again on every poll and every event of the desk's
   * stream, and both selects used to be emptied and refilled each time,
   * changed or not. Measured 2026-11-14 with a MutationObserver on a seeded
   * desk: two rewrites in the two seconds after a panel opens (the turns
   * landing, then the first poll) and one every two seconds for as long as
   * it stayed open. costmo's report was a pick in a panel's first seconds
   * not taking, with the drop-down still open. The rewrites are what was
   * measured; that they are the cause is read from how Chrome treats an
   * open select whose rows change (it takes the menu down and puts a new
   * one up), and was not watched: a headless browser draws no menu, so no
   * check here can click one. So the rows are compared as they were written
   * (`drawnRows`, not `innerHTML`, which the browser re-serialises), and an
   * unchanged select is not touched at all. Rows that really did change —
   * the "model…" placeholder leaving when the window first names its model
   * — are written once, as they must be.
   */
  const drawnRows = new WeakMap();
  function fillSelect(sel, rows, value, disabled, title) {
    const html = rows.map((r) => `<option value="${esc(r.value)}">${esc(r.label)}</option>`).join('');
    if (drawnRows.get(sel) !== html) { sel.innerHTML = html; drawnRows.set(sel, html); }
    if (sel.value !== value) sel.value = value;
    if (sel.disabled !== disabled) sel.disabled = disabled;
    if (sel.title !== title) sel.title = title;
  }

  function renderPanel() {
    const wrap = $('floor-panel');
    if (!ui.open) {
      wrap.classList.add('hidden');
      stashDraft();
      wrap.innerHTML = '';
      // Nobody's panel now, and said so: the dataset is the DOM's word on
      // whose panel this is, and a closed panel that still named its last
      // desk let a probe read "alpha's panel is up" off an empty box.
      delete wrap.dataset.channel;
      delete wrap.dataset.agent;
      delete wrap.dataset.reading;
      wrap.classList.remove('reading');
      ui.reading = null;
      ui.panelFor = null;
      // The menu lives on the body, not in the panel, so emptying the panel does
      // not take it with it — it would be left floating over the floor, pointing
      // at a compose box that is no longer there.
      closePromptMenu();
      closeStream();
      return;
    }
    const { channel, agent } = ui.open;
    const c = floor.channels.find((x) => x.channel === channel);
    const d = c?.desks.find((x) => x.agent === agent);
    // A popout that has ended, or whose desk left or went (issue #19), says
    // so where the chat was, under the header it had.
    const ended = ui.popout ? (ui.ended ? 'reattached' : fateShown()) : null;
    if (ended) {
      const last = d ?? ui.lastDesk;
      const forEnd = `${channel}|${agent}|end|${ended}`;
      if (ui.panelFor !== forEnd) {
        endShell(wrap, channel, agent, ended);
        ui.panelFor = forEnd;
      }
      wrap.classList.remove('hidden');
      wrap.querySelector('.p-persona-read').textContent = last?.persona ?? agent;
      wrap.querySelector('.p-meta').textContent = last ? panelMeta(last) : '';
      const who = last?.persona ?? agent;
      wrap.querySelector('.p-out-why').textContent = ended === 'reattached'
        ? `${who}\u2019s chat is back on the floor. This window has nothing more to show.`
        : ended === 'left'
          ? `${who} left this desk: its binding is gone, and its window with it. Nothing more will arrive here.`
          : `${channel}/${agent} is no longer on the board. Nothing more will arrive here.`;
      return;
    }
    if (!d) {
      wrap.classList.add('hidden');
      return;
    }
    // A desk in a meeting room can still be read from History here: reading
    // types into nothing, so it does not need the desk's composer, and the
    // room has no reading view of its own (issue #44).
    const inMeeting = outMeeting(channel, agent);
    if (inMeeting && ui.reading && ui.reading.channel === channel && ui.reading.agent === agent) {
      renderReading(wrap, d);
      return;
    }
    // The desk's chat is in a popout or a meeting room: the header, and the
    // way back. The floor holds no stream for it and draws no composer
    // (issue #19; #44 Decided 3).
    if (isOut(channel, agent)) {
      // A meeting kept with no window (0.14.4): the desk is still in it, and
      // the way to it is its room, opened again (costmo: "Open the meeting
      // room" in place of a message box). Bring back asks a window, and
      // there is none to ask.
      const kept = !!inMeeting && !!ui.outs.get(outKey(channel, agent))?.kept;
      const forOut = `${channel}|${agent}|out|${inMeeting ? (kept ? `kept:${inMeeting}` : 'meeting') : 'popout'}`;
      if (ui.panelFor !== forOut) {
        stopReading();
        closeStream();
        closePromptMenu();
        outShell(wrap, channel, agent, !!inMeeting, kept ? inMeeting : null);
        ui.panelFor = forOut;
      }
      wrap.classList.remove('hidden');
      wrap.querySelector('.p-persona').textContent = d.persona;
      personaEditable(wrap, d);
      wrap.querySelector('.p-meta').textContent = panelMeta(d);
      // A kept meeting is either held (the app quit with its room open) or
      // open in a window this browser does not have: the other side's, on a
      // shared floor (0.16.3). The words say which.
      // One the other side's app held (`held_other`, QA's PR #70 Low 1) has
      // no window either, and reads as held.
      const elsewhere = kept && (floor?.meetings ?? []).some((x) => String(x.id) === String(inMeeting) && !x.held && !x.held_other);
      wrap.querySelector('.p-out-why').textContent = elsewhere
        ? `${d.persona} is in a meeting that is open in another window, on this computer or another. Open the meeting room to join it here, or end the meeting for everyone from its box on the floor.`
        : kept
        ? `${d.persona} is in a meeting that is still on, with no window open for it. Open the meeting room to talk to it there, or end the meeting from its box on the floor.`
        : inMeeting
        ? `${d.persona} is in a meeting room. Its chat is there, in one transcript with the room\u2019s other desks; the desk on the floor works as it always does.`
        : `${d.persona}\u2019s chat is in a window of its own. Everything in the chat works there; the desk on the floor works as it always does.`;
      if (kept) return;
      // One agent can be in several rooms at once, each a session of its
      // own, and Bring back takes it out of all of them.
      const back = wrap.querySelector('[data-act="bring-back"]');
      const rooms = inMeeting ? roomsOfAgent(channel, agent) : 0;
      if (back && inMeeting) {
        back.textContent = rooms > 1 ? `Bring back from all ${rooms} meeting rooms` : 'Bring back from the meeting room';
        back.title = rooms > 1
          ? 'Take this agent out of every meeting room it is in; each room carries on with the others, and a session made for a room closes'
          : `Take this desk out of the meeting room; the room carries on with the others${d.twin?.meeting ? ', and this session, made for the room, closes' : ''}`;
      }
      return;
    }
    // Back from a popout or a meeting room with this desk open: started the
    // way any desk is opened, its turns read and its stream asked for.
    if (ui.panelFor?.startsWith(`${channel}|${agent}|out|`)) {
      ui.panelFor = null;
      openDesk(channel, agent);
      return;
    }
    // A past conversation is open to read on this desk: its own shell, and
    // none of what follows — no composer to gate, no alert, no live turns.
    if (ui.reading && ui.reading.channel === channel && ui.reading.agent === agent) {
      if (!ui.stream) { ui.delivery = d.delivery ?? null; ui.earlier = d.delivery_earlier ?? []; }
      renderReading(wrap, d);
      return;
    }
    // A message the window is holding, from the poll rather than the stream.
    // Gated on there being no stream for the same reason `partial` is: the
    // stream is two seconds fresher and says the same thing, and letting a
    // stale poll write over it would put a delivery note back seconds after
    // the turn that ended it.
    if (!ui.stream) { ui.delivery = d.delivery ?? null; ui.earlier = d.delivery_earlier ?? []; }
    const forKey = `${channel}|${agent}`;
    if (ui.panelFor !== forKey) {
      panelShell(wrap, channel, agent);
      // A new shell, an empty box — unless this desk has something unsent.
      $('p-text').value = loadDraft(channel, agent);
      ui.panelFor = forKey;
      // Same reason, one desk over: the menu was anchored to the button in the
      // row that has just been replaced.
      closePromptMenu();
    }
    wrap.classList.remove('hidden');

    if (ui.popout) drawPopDesk(wrap, d, channel);
    const s = d.session ?? {};
    const h = d.hosted;
    // Whether this desk can be typed into at all. There is no longer a case
    // for "somebody else has it": a message goes to the repo's Claude Code
    // window, and if there isn't one open the host opens one. The only thing
    // that can stop it is the host on that machine not running.
    // A conversation is one process. When an editor has it, the floor can show
    // it and can move it, but cannot type into it — a different thing from a
    // desk that is offline, and it needs to read that way.
    const held = h?.held === 'editor';
    // Deliberately looser than the bell: a message may open a window, so a desk
    // with none is still worth typing into. See nudgeable() on the server.
    const canChat = !!h?.live && !held && !ui.boardDown;
    wrap.querySelector('.p-persona').textContent = d.persona;
    personaEditable(wrap, d);
    wrap.querySelector('.p-meta').textContent = panelMeta(d);
    // The model and effort controls: the window's confirmed value selected,
    // what was asked for beside it until the window confirms. A change is
    // the window's own /model or /effort, so it is saved as the default for
    // new sessions on that desk's machine (costmo, 2026-11-14, reversing #10
    // Decided 4's "this session only").
    const modelSel = wrap.querySelector('[data-act="set-model"]');
    const effortSel = wrap.querySelector('[data-act="set-effort"]');
    if (modelSel && effortSel) {
      const fam = modelFamily(s.model);
      // Dimmed exactly when Send is: a choice goes out through the same
      // door (sendChat), which sends nothing while the window is asking
      // something, and a control that takes a pick and drops it is worse
      // than one that says it cannot take one.
      const why = !deskMine(d)
        ? `${d.persona}'s model and effort are ${d.hosted?.operator?.name ?? floor.owner ?? 'the board owner'}'s to change`
        : selectBlock(canChat, held, d.nudge?.code === 'asking', d.persona);
      // While a change is asked for, the select shows it rather than snapping
      // back to the old value until the window confirms; the asked-for note
      // beside it says which it is.
      fillSelect(modelSel, modelOptions(s), modelSelectValue(s), !!why,
        why ?? 'Change the model — saved as the default for new sessions on this desk’s machine, as /model is');
      fillSelect(effortSel, effortOptions(s), effortSelectValue(s), !!why,
        why ?? 'Change the effort level — saved as the default for new sessions on this desk’s machine, as /effort is');
      const asked = wrap.querySelector('.p-asked');
      const askedText = [
        s.model_requested && modelFamily(s.model_requested) !== fam ? `${s.model_requested} asked` : '',
        s.effort_requested && s.effort_requested !== s.effort ? `${s.effort_requested} effort asked` : '',
      ].filter(Boolean).join(' · ');
      asked.textContent = askedText;
      asked.classList.toggle('hidden', !askedText);
    }

    // Without canChat's `boardDown`, as a meeting room's boxes are drawn: one
    // poll that fails says nothing about the prompt, and the box taken down
    // for it came back with every answer empty (QA, 0.19.3 task 568: 6 of 8
    // board restarts seen through the hop; the same in 0.19.2). A press
    // meanwhile is refused on its button and what was filled in stays. The
    // sign-in box stays too: the desk is as signed out as it was, and its
    // "finish signing in" was lost with it.
    drawAlert(wrap.querySelector('.p-alert-slot'), d, channel, agent, !!h?.live && !held);

    // The window is asking something: a message is taken all the same and
    // held behind the prompt until it is answered (F17, costmo 2026-11-23),
    // and the box says so before Send is pressed. The answer is the box above.
    const asking = canChat && d.nudge?.code === 'asking';
    // Only the host's own ask can hold a message (the board refuses the rest).
    const holds = asking && !!d.permission?.host_ask;
    // Claude Code signed out on the desk's host: refused by the board in the
    // same words (signedOutWhy), and the Sign in box is above.
    const signedOut = canChat && d.nudge?.code === 'signed_out';
    $('p-text').placeholder = ui.boardDown
      ? ui.boardDown
      : asking
      ? (!deskMine(d)
        ? `${d.persona} is asking ${d.hosted?.operator?.name ?? floor.owner ?? 'the board owner'} something — a message sent now reaches it once they answer…`
        : holds ? `${d.persona} is asking something above — a message sent now reaches it once you answer…` : `${d.persona} is asking something — answer it above, then type here…`)
      : signedOut
      ? `Claude Code is signed out on ${d.signin?.host ?? 'this desk\u2019s machine'} — sign in above, then type here…`
      : canChat
      ? `Message ${d.persona}…`
      : held
      ? `${d.persona}’s conversation is open in another app…`
      : h?.refused
      ? `${d.persona}’s host was refused by this board, so nothing can be sent…`
      : `${d.persona}’s machine isn’t reachable right now…`;
    wrap.querySelector('[data-act="send"]').disabled = !canChat || (asking && !holds) || signedOut;
    gateAttach(canChat && !(asking && !holds) && !signedOut);
    drawAttach();
    // Gated with Send, not with the stop sign: a prompt is something to send, so
    // offering the library for a box that cannot deliver is the same drift the
    // composer's own gating exists to prevent.
    const promptBtn = wrap.querySelector('[data-act="prompts"]');
    promptBtn.disabled = !canChat;
    promptBtn.title = canChat ? 'Saved prompts' : 'Nothing typed here can be delivered right now.';
    if (!canChat) closePromptMenu();
    // The stop sign. It used to hide itself when there was nothing to stop,
    // which is most of the time — so the row it sits in changed width whenever
    // an agent started or finished, and the control you wanted was the one that
    // had just moved. Dimmed in place instead, exactly like the bell, with the
    // server's own reason on hover.
    //
    // The verdict comes from the server rather than from `h.state` here: the
    // endpoint refuses on exactly this, so a live-looking button over a 409 is
    // the drift the payload's `stop` exists to prevent.
    const stopBtn = wrap.querySelector('[data-act="stop"]');
    const cannotStop = stopBlock(d);
    stopBtn.disabled = !!cannotStop;
    stopBtn.title = cannotStop ?? `Stop ${d.persona}`;
    stopBtn.setAttribute('aria-label', cannotStop ? `Cannot stop ${d.persona}` : `Stop ${d.persona}`);
    const toVsc = wrap.querySelector('[data-act="handback"]');
    const toFloor = wrap.querySelector('[data-act="openhere"]');
    const toTmux = wrap.querySelector('[data-act="attach"]');
    const toClaude = wrap.querySelector('[data-act="claude"]');
    const tmuxCmd = wrap.querySelector('.p-tmux');
    const toLeave = wrap.querySelector('[data-act="leave-desk"]');
    if (toLeave) {
      const cannotLeave = !h ? 'No host on this board is running that repo, so there is no binding here to remove.'
        : !h.live ? `The host for this desk (${h.host}) is offline.`
        : null;
      toLeave.disabled = !!cannotLeave;
      toLeave.title = cannotLeave ?? 'Remove this desk\'s binding and close its window';
    }
    const toSessions = wrap.querySelector('[data-act="sessions"]');
    // A reopen in flight is settled like a move, against the payload: the POST
    // is answered when the work is queued, and the conversation changes when
    // the host has closed one window and the next has registered. The desk's
    // `session_id` becoming the chosen id is that fact; for a new conversation
    // it is any real id that is not the one it left. Failing that, the
    // deadline — and what is said is what was seen, not why.
    const rp = ui.reopening && ui.reopening.channel === channel && ui.reopening.agent === agent ? ui.reopening : null;
    if (rp) {
      const got = reopenOutcome(rp, { sid: h?.session_id ?? null, turns: ui.turns, now: Date.now(), limitMs: MOVE_MS });
      if (got) ui.reopening = null;
      // Said in the panel and left there: it was a flash of red on the
      // Sessions link for 2.6 s, up to ninety seconds after the click, and
      // a panel that then looked as if nothing had been asked (0.19.2).
      if (got?.why !== undefined) ui.reopenFailed = { channel, agent, sessionId: rp.sessionId, why: got.why };
    }
    const reopening = ui.reopening === rp ? rp : null;
    // A move in flight is settled here, against the payload, because the
    // payload is the only thing that knows. The POST is answered the moment the
    // work is queued; the seat changes when the host has actually done it, and
    // the desk's `held` says so. Failing that, the deadline.
    let failed = null;
    const pending = ui.moving && ui.moving.channel === channel && ui.moving.agent === agent ? ui.moving : null;
    if (pending) {
      // Or, for VS Code, the desk handed over with no conversation on disk
      // (nobody had spoken to it) once its Claude Code has ended: no editor
      // will ever hold it, and this spun for the whole MOVE_MS (0.19.9).
      if (h?.held === LINK_SEAT[pending.act] || (pending.act === 'handback' && h?.handed_empty === true)) ui.moving = null;
      else if (Date.now() - pending.since > MOVE_MS) {
        // What was seen, not why it happened. If the host failed it has already
        // said so in its own error turn, right above this; all this line knows
        // is that the seat never changed.
        failed = pending.act === 'handback'
          ? `no editor has it after ${MOVE_MS / 1000}s`
          : `still no window after ${MOVE_MS / 1000}s`;
        ui.moving = null;
      }
    }
    // An attach in flight, settled against the payload for the same reason a
    // move is: the POST is answered when the work is queued, and the thing
    // actually being waited for happens later, on another machine. `clients`
    // rising is that thing. Ending the spinner on a timer instead would be a
    // spinner that stops meaning anything the moment it is wrong.
    let attachFailed = null;
    let attachDone = false;
    // Two buttons share this flow — "Open in tmux" and "Open in Claude" both
    // end in a terminal attaching — so the act rides along, and the flash
    // lands on the button that was clicked.
    let attachAct = 'attach';
    const attachPending = ui.attaching && ui.attaching.channel === channel && ui.attaching.agent === agent ? ui.attaching : null;
    if (attachPending) {
      attachAct = attachPending.act ?? 'attach';
      // Settled when the terminal's Claude Code has taken the conversation
      // (the desk reads as held by another app): the handoff is done.
      if (h?.held === 'editor') { ui.attaching = null; attachDone = true; }
      else if (Date.now() - attachPending.since > ATTACH_MS) {
        // What was seen, not why. If the host failed to open anything it has
        // already said so in its own error turn, right above this.
        attachFailed = `no terminal took the conversation after ${ATTACH_MS / 1000}s`;
        ui.attaching = null;
      }
    }
    const attaching = ui.attaching === attachPending ? attachPending : null;
    const move = ui.moving === pending ? pending : null;
    // Not for a seat (one of several desks of an agent in one folder): an
    // editor opened in the folder connects as the folder's own desk, so the
    // conversation would carry on there as another desk. Absent, not dimmed:
    // there is no state of this desk in which it could be pressed.
    // Nor for a conversation VS Code's Claude Code will not open: one that
    // began on the floor (`claude -p`), which the extension hides, so its link
    // starts a blank chat. costmo's ruling (0.18.6): offered only when it can
    // open it. `editor_opens` is the host's reading; null (unknown, or an
    // older host) offers it as before, and the board refuses in words.
    toVsc.classList.toggle('hidden', !h?.live || !!h.seat || h.editor_opens === false);
    // Offered only when the desk has no window and no editor on it. With an
    // editor holding it this would open a second process on one transcript,
    // which is the thing handback closes its own window to avoid; with a floor
    // window already up there is nothing to do.
    // ...and not when a window is already sitting in that repo. `held` alone
    // was the test, and `held` is null for the whole of Claude Code's startup:
    // a window stopped on the folder-trust or MCP question has registered no
    // session, so nothing holds it, so the floor offered to open one — with the
    // window already on screen, waiting for a keypress. Reproduced on the qa
    // desk: pane alive, held null, "New MCP server found in this project" on
    // the pane. `window_open` is the fact that separates starting from absent.
    toFloor.classList.toggle('hidden', !(h?.live && !h.held && !h.window_open));
    // Mid-move the strip shows the clicked link, spinning, and nothing else.
    // Leaving the other one up offers the opposite seat while the host is on
    // its way to this one, and it makes the strip change height twice — once
    // for the spinner and again when the move lands. Hiding it puts the strip
    // straight into the shape it will finish in.
    // The escape hatch, offered whenever this conversation is in a tmux window
    // — including while the host is offline. The host is a separate process
    // from the windows it opened and killing it leaves them running, so the
    // session normally outlives it, and a dead host is precisely the state
    // somebody needs a way in from. Hiding this there would remove the hatch at
    // the only moment it is the last one.
    //
    // What an offline host takes away is the ability to open the terminal for
    // you, not the ability to say how. So the row stays, the button goes flat,
    // and the command appears under it.
    // No tmux any more (2026-11-22): a desk's Claude Code is a process of
    // its host's, and "Open in Claude" is the one way to a terminal, a
    // handoff. The old link is never drawn.
    const inTmux = false;
    const canSpawn = false;
    toTmux.classList.add('hidden');
    toTmux.disabled = true;
    // "Open in Claude" wants a live host (it may have to open the window, and
    // only the host can) and a conversation not held elsewhere. No window is
    // fine — opening one is half of what the button does. When the host is
    // dead the tmux hatch above stays, so hiding this removes no last exit.
    toClaude.classList.toggle('hidden', !(h?.live && h?.held !== 'editor'));
    // Only the reason that is actually true. The offline sentence used to be
    // the whole else-branch, which put "livebox is offline" on a button whose
    // host was perfectly alive and which was hidden for a different reason
    // entirely. Nobody could see it — and a false sentence in the DOM is still
    // a false sentence, waiting for the change that reveals this element.
    toTmux.title = canSpawn
      ? `Open a terminal on ${h.host}, attached to tmux`
      : inTmux
        ? `${h?.host ?? 'That host'} is offline and cannot open a terminal — run the command below on it yourself`
        : '';
    // Named by the host, not assumed: ORCH_TMUX_SESSION moves it, and sending
    // someone to `tmux attach -t orch` on a host that calls it something else
    // is a "no such session" at the worst possible moment.
    // A refusal from the last click outranks the command, and ages out on its
    // own. Settled here, against state, for the same reason a move is: this is
    // the function that runs on every poll, so it is the only one that can.
    const note = ui.tmuxNote
      && ui.tmuxNote.channel === channel && ui.tmuxNote.agent === agent
      && Date.now() - ui.tmuxNote.since < TMUX_NOTE_MS
      ? ui.tmuxNote : null;
    if (ui.tmuxNote && !note) ui.tmuxNote = null;
    tmuxCmd.textContent = note ? note.text : '';
    tmuxCmd.classList.toggle('tmux-why', !!note);
    // A refusal note shows wherever it was earned — a click on "Open in
    // Claude" with no window can be refused too, and hiding its sentence
    // because the desk is not in tmux would leave that click answered by
    // nothing but a flash.
    tmuxCmd.classList.toggle('hidden', !note);
    if (move) {
      (move.act === 'handback' ? toVsc : toFloor).classList.remove('hidden');
      (move.act === 'handback' ? toFloor : toVsc).classList.add('hidden');
      // A seat move decides whether there is a tmux window at all, so the hatch
      // is not offered while one is in flight — same reason the opposite seat's
      // link goes away, and the same rule: the strip finishes in one shape.
      toTmux.classList.add('hidden');
      toClaude.classList.add('hidden');
      tmuxCmd.classList.add('hidden');
    }
    // Seen through the service (contract board.relay), the editor and a
    // terminal would open on the board machine's own screen, where the person
    // looking is not, and the board refuses both (relay_local_only). Absent,
    // not dimmed: nothing about this desk makes them pressable from here.
    // Except a guest's own desk (0.19.7, item 5): its host is the guest's
    // own computer, where the guest is, and the board lets both through
    // for it (GUEST_OWN_LOCAL in src/relay.js).
    if (floor.viewer?.remote && !guestOwnHost(d)) {
      toVsc.classList.add('hidden');
      toClaude.classList.add('hidden');
    }
    // Another operator's desk (board.relay v4): its seat, its conversations
    // and its stop sign are that operator's, and the board refuses them
    // (desk_not_yours). Absent, or dimmed with whose they are; the message
    // box stays, since talk runs both ways.
    const notMine = !deskMine(d);
    if (notMine) {
      const whose = d.hosted?.operator?.name ?? floor.owner ?? 'the board owner';
      stopBtn.disabled = true;
      stopBtn.title = `Only ${whose} can stop ${d.persona}`;
      stopBtn.setAttribute('aria-label', stopBtn.title);
    }
    // The picker wants a live host — the list and the reopen are its work —
    // and nothing else: an editor holding the conversation is a fact the
    // dialog shows on the rows, not a reason to hide the door. Held flat
    // while a move or another reopen is on its way.
    toSessions.classList.toggle('hidden', !h?.live || !!move);
    toSessions.disabled = !!reopening;
    // Last, so no toggle above puts one back: another operator's desk has no
    // seat links, Sessions or Leave here (board.relay v5).
    if (notMine) for (const el of [toVsc, toClaude, toFloor, toSessions, toLeave]) el?.classList.add('hidden');
    setLinkBusy(toTmux, !!attaching && attachAct === 'attach');
    setLinkBusy(toSessions, !!reopening);
    // The "Open in…" trigger stands while any place is open to this desk, and
    // spins for the one on its way (the items are in a shut menu then).
    const toOpenIn = wrap.querySelector('[data-act="open-in"]');
    const openItems = [toFloor, toVsc, toClaude];
    const anyOpen = openItems.some((el) => !el.classList.contains('hidden'));
    toOpenIn.classList.toggle('hidden', !anyOpen);
    const openBusy = move ? move.act : (attaching && attachAct === 'claude') ? 'claude' : null;
    openInDraw(toOpenIn, openBusy);
    // Shut while a place is on its way, or once nothing is left to offer;
    // otherwise as the operator left it, on this desk.
    if (ui.openIn && (ui.openIn.channel !== channel || ui.openIn.agent !== agent || openBusy || !anyOpen)) ui.openIn = null;
    renderOpenIn(wrap);
    // Hiding every link is not the same as hiding the strip: an empty flex
    // column is zero-height but still counts as a row, so .p-compose's gap
    // leaves a blank line where the links were.
    wrap.querySelector('.p-links').classList
      .toggle('hidden', !anyOpen && toTmux.classList.contains('hidden'));
    // After setLinkBusy, so the label is back before flash() borrows it.
    if (failed) flash(wrap.querySelector(`[data-act="${pending.act}"]`), failed);
    const failedEl = wrap.querySelector('.p-failed');
    const rf = ui.reopenFailed && ui.reopenFailed.channel === channel && ui.reopenFailed.agent === agent ? ui.reopenFailed : null;
    const rfSig = rf ? JSON.stringify([rf.sessionId, rf.why, d.persona]) : '';
    if (failedEl.dataset.sig !== rfSig) {
      failedEl.dataset.sig = rfSig;
      failedEl.hidden = !rf;
      failedEl.innerHTML = rf ? `<span>${esc(reopenFailedWords(rf.sessionId, d.persona))}${rf.why ? ` <span class="muted">${esc(rf.why)}</span>` : ''}</span>
        <button type="button" class="p-link" data-act="reopen-again">Try again</button>
        <button type="button" class="p-failed-x" data-act="reopen-dismiss" aria-label="Dismiss" title="Dismiss">×</button>` : '';
    }
    // "attached", not "asked" — this one has been observed now.
    if (attachDone) flash(attachAct === 'claude' ? toClaude : toTmux, 'handed to the terminal');
    if (attachFailed) flash(attachAct === 'claude' ? toClaude : toTmux, attachFailed);
    const askForm = wrap.querySelector('.p-ask');
    if (askForm) askWarn(askForm);
    wrap.querySelector('.p-compose').classList.toggle('held', held);
    // The hint says exactly what will happen, because a Send button that
    // sometimes can't is worse than one that says why.
    // Two copies is the first thing worth saying, because everything else the
    // hint could say is about a conversation the words assume is in one place.
    // Nothing prevents this — two processes may resume one session id, and they
    // append to one transcript while keeping separate context — so the honest
    // report is the count, not a guess at which one you are looking at.
    const holders = h?.holders ?? 0;
    // While the board does not answer, nothing about the desk is known: the
    // line over the page and the box say so, and the hint does not guess at
    // its host (it read "offline" for a host nobody had heard from).
    wrap.querySelector('.p-hint').innerHTML = ui.boardDown
      ? ''
      : holders > 1
      ? `<b>${holders} processes hold this conversation.</b> They share its transcript but not their context, and the floor types into whichever it found first. Close all but one.`
      : held
      ? `Open in your editor${h.held_pid ? ` (pid ${h.held_pid})` : ''}. Close it there, then bring it back with Open in… — one app holds a conversation at a time.`
      : canChat
      ? `A turn in <b class="mono">${esc(h.window ?? agent)}</b> on ${esc(h.host)}. Enter sends, Shift+Enter for a new line.`
      // A host refused for its protocol is running, so "start it" is the
      // wrong remedy: the board's own words say what is wrong and what to do
      // (hostAway; F4 of the 0.14.5 review, seen on the rig at C, task 336).
      : h?.refused
        ? esc(h.refused)
      : h
        ? `The host for this desk (${esc(h.host)}) is offline, so nothing sent here can reach it. Start it on that machine and this works again.`
        // Hosts look for a newly bound repo on their own — before each
        // heartbeat, and the moment a session starts in it — so this says so,
        // and offers the look now for anyone who would rather not wait a
        // minute to find out. What the button heard back is kept in ui rather
        // than flashed onto it, because this hint is rewritten every poll.
        : `No host on this board is running that repo yet. Hosts look for it again every minute, and the moment a session starts in it. `
          + `<button class="btn" data-act="rescan">Look now</button>`
          + (ui.rescanSaid && Date.now() - ui.rescanSaid.at < 8000 ? ` <span class="muted">${esc(ui.rescanSaid.text)}</span>` : '');

    // Turns are appended, never re-rendered. A row already on screen stays
    // exactly where it is, which is what makes reading upward possible. The
    // reply-in-progress is one extra node at the bottom, updated in place.
    const box = $('p-turns');
    let partialNode = box.querySelector('.t-partial');
    if (!ui.turns.length && !ui.partial) {
      if (!box.querySelector('.q-empty')) {
        box.innerHTML = `<div class="q-empty">${canChat
          ? `Say something to ${esc(d.persona)}.`
          : d.reporting
            ? 'No conversation captured yet.'
            : 'This window isn’t reporting. Install the <b>orchestratinator-floor</b> plugin on its machine and restart the session — its conversation appears here as it runs.'}</div>`;
      }
    } else {
      box.querySelector('.q-empty')?.remove();
      const fresh = ui.turns.filter((t) => t.id > ui.renderedTurn);
      for (const t of fresh) if (!agentsOnly(t)) box.insertBefore(turnNode(t), partialNode);
      if (fresh.length) ui.renderedTurn = Math.max(...fresh.map((t) => t.id));
    }
    // Anything sent but not yet in the conversation, shown as itself rather
    // than as a turn: it is not one until the window says so.
    for (const stale of box.querySelectorAll('.t-pending')) stale.remove();
    for (const p of ui.sending) {
      const queued = deliveredNow(p.match ?? p.text);
      // A nudge sent in bulk waits on the line in front of it before its
      // clock may run, and says what it is waiting on (bulkWait).
      const wait = !queued && p.bulk ? bulkWaitFor(ui.open.channel, ui.open.agent) : null;
      const held = wait?.hold ? { state: 'line', note: wait.note } : null;
      // Behind another message whose file is still coming (fileWaitAt).
      if (!queued) p.fileAt = fileWaitAt(ui.delivery, p.fileAt, Date.now());
      const stale = !queued && !held && Date.now() - Math.max(p.at ?? 0, wait?.since ?? 0, p.fileAt ?? 0) > SENDING_GRACE_MS;
      box.insertBefore(pendingNode(p.text, queued ?? held, stale, p.files), partialNode);
    }
    // A queued message this browser did not send — the bell struck with the
    // panel shut, the board's Nudge button, another tab, a reload — is still
    // the operator's, and the desk has said it holds it. Nothing in
    // `ui.sending` stands for it, so it is drawn from the server's note
    // instead: the same bubble, already queued, and gone the moment the note
    // is — a turn retires it there, exactly as a turn retires the others here.
    // Not for a command that is done: its bubble would read as a message
    // still waiting to go, with the receipt as its caption and "you" over it
    // (costmo, 2026-11-03: "an artifact outlined in white saying /model
    // opus"). What was typed and what happened are one line labeled `host`
    // in the conversation already; the bubble has nothing left to say.
    // One for each note standing, oldest first (standingNotes), but for a
    // note this browser's own send above already stands for.
    for (const note of standingNotes()) {
      if (note.state === 'done' || ui.sending.some((p) => deliveredNow(p.match ?? p.text) === note)) continue;
      const split = noteShown(note);
      box.insertBefore(pendingNode(split.text, note, false, split.files), partialNode);
    }

    if (ui.partial) {
      if (!partialNode) {
        partialNode = document.createElement('div');
        partialNode.className = 't t-assistant t-partial';
        partialNode.innerHTML = '<div class="t-who">agent<span class="t-when mono">typing…</span></div><div class="t-body"></div>';
        box.appendChild(partialNode);
      }
      partialNode.querySelector('.t-body').textContent = ui.partial;
    } else if (partialNode) {
      partialNode.remove();
    }
    for (const w of wrap.querySelectorAll('.t-when[data-at]')) w.textContent = ago(w.dataset.at);
    // The box last: its room depends on the alert slot drawn above, and a
    // session that changed under an open desk is noticed here (issue #13).
    fitBox();
    if (ui.stick) box.scrollTop = box.scrollHeight;
  }

  /**
   * A desk's prompt box: what the window is asking, and the buttons that
   * answer it — a question form (#7), a permission menu, a startup question,
   * the two ways of saying the board could not read it, and the spinner while
   * answers are on their way. Drawn into `alertSlot` for the desk named, so
   * the floor's panel, a popout and a meeting room (issue #44, one box per
   * participant) all draw it with this one function, and every button in it
   * is answered by the one click handler, which reads the desk off the box
   * (targetOf). Rebuilt only when what it says changes.
   */
  /* Whose prompt this is, and how many wait behind it (task 352): Claude Code
     asks several at once, and the floor shows them one at a time, the oldest
     first. Nothing when it is the conversation's own and the only one. */
  function askQueueLine(req) {
    if (!req?.via && !req?.more) return '';
    const whose = req.via ? `asked by the subagent \u201c${esc(clip(req.via, 120))}\u201d` : '';
    const more = req.more ? `${req.more} more waiting after this one` : '';
    return `<div class="p-ask-queue muted">${[whose, more].filter(Boolean).join(' \u00b7 ')}</div>`;
  }

  /**
   * An add-on's tool on a permission (0.20; contract board.addons, SPEC 4):
   * the prompt names the add-on, not the machinery. Claude Code sends
   * `mcp__addon-jira__search_issues`; the board names it beside the
   * unchanged `tool` (`permission.addon`, for the owner only), and this
   * page reads "Jira · search_issues" with the full name as its title. Any
   * other tool has no `addon` and reads exactly as it did. The phone and a
   * guest are not this page's: neither is given the field.
   */
  const addonOf = (perm) => (perm?.addon && typeof perm.addon.name === 'string' && typeof perm.addon.tool === 'string' && typeof perm.tool === 'string' ? perm.addon : null);
  const addonWords = (a) => `${a.name} · ${a.tool}`;
  /**
   * A permission's summary with the add-on's tool named. The host writes it
   * as "<Claude Code's name for the tool>: <what it wants>" (askSummary).
   * Where that name is the mcp__ one the words stand in its place; where
   * Claude Code gave the tool another name, the words are said and what
   * follows the first ": " is kept. `html` wraps the words with the title.
   */
  function addonSummary(text, perm, html = false) {
    const a = addonOf(perm);
    const e = html ? esc : (x) => x;
    if (!a) return e(text);
    const words = html ? `<span class="p-addon" title="${esc(perm.tool)}">${esc(addonWords(a))}</span>` : addonWords(a);
    const at = text.indexOf(perm.tool);
    if (at >= 0) return `${e(text.slice(0, at))}${words}${e(text.slice(at + perm.tool.length))}`;
    const tail = text.indexOf(': ');
    return `${words}${tail >= 0 ? e(text.slice(tail)) : ''}`;
  }
  /**
   * One of a permission's options, as Claude Code words it, with the
   * add-on's tool named: "Yes, and don't ask again for
   * mcp__addon-sample__echo" reads "… for Sample · echo", the full name as
   * the words' title. Only where the mcp__ name stands in it; an option
   * that does not name the tool reads as it is, and so does any other
   * tool's. What a press sends is the option's number, not its words.
   */
  function addonOption(text, perm) {
    const a = addonOf(perm);
    const t = String(text ?? '');
    if (!a || !t.includes(perm.tool)) return esc(t);
    return t.split(perm.tool).map(esc).join(`<span class="p-addon" title="${esc(perm.tool)}">${esc(addonWords(a))}</span>`);
  }

  function drawAlert(alertSlot, d, channel, agent, canChat) {
    const s = d.session ?? {};
    // The alert is rebuilt only when what it says changes; its age ticks in
    // place. On a hosted desk a permission prompt carries its answer buttons:
    // this is the human-in-the-middle, the same decision the window would have
    // asked for, answered from here.
    const req = canChat ? d.permission : null;
    // The choices are part of what this box says, so they belong in the
    // signature: they arrive a moment after the prompt itself — the host has to
    // go and read them off the window — and without them here the slot is
    // already built and never rebuilt, so the extra buttons never appear.
    // What the box is *for*, not everything currently true about it.
    //
    // One prompt announces itself twice, six seconds apart, and the second
    // announcement changes both the kind and the message. With those in the key,
    // the box was rebuilt underneath whoever was filling it in and every tick
    // went with it — once, a few seconds in, which is why a second attempt
    // always worked. A form is identified by the question it is asking and
    // nothing else.
    // Reading is a state with a deadline. A host that never comes back would
    // otherwise leave a spinner where the answer should be, and no way to say
    // no. Past it the box used to fall through to Approve / Deny / Cancel —
    // "at least something to press" — and only a question is ever `reading`,
    // so that was a question drawn as a menu. Now it says the question could
    // not be read and offers the window and Cancel: see promptOffer.
    const reading = !!req?.reading && Date.now() - Date.parse(req.at ?? 0) < READ_GIVE_UP_MS;
    // What this waits on is not the prompt closing. /api/floor/answer clears the
    // desk's awaiting state as soon as it queues the work, so by the time the
    // POST returns the alert is already gone and the panel is back to normal —
    // which is the whole problem, because the host has not pressed anything yet.
    // Keying the spinner on awaiting_kind would settle it instantly and show
    // nothing at all. Measured on the real page before this read the turn count.
    //
    // A new turn is the honest signal: the window took the answers and the
    // conversation moved on. The deadline is the other way out, for a host that
    // never gets there.
    // One per desk: a meeting room draws a box for each participant, and two
    // forms answered back to back each keep their own spinner (issue #44).
    const answerKey = `${channel}|${agent}`;
    const answering = ui.answering.get(answerKey) ?? null;
    if (answering && ((d.turns ?? 0) > answering.turns || Date.now() - answering.since > ANSWER_SEND_MS)) {
      ui.answering.delete(answerKey);
    }
    const sendingAnswers = !!answering && ui.answering.get(answerKey) === answering;
    // Which of the box's bodies is drawn — a form, the reading spinner, a
    // startup question's rows, the menu, or one of the two ways of saying the
    // board could not read what the window is asking. Decided in one place:
    // see promptOffer, and why a question is never the menu.
    const offer = promptOffer(req, reading);
    const unreadable = offer === 'unreadable';
    const kindKey = /^permission_(request|prompt)$/.test(s.awaiting_kind ?? '') ? 'permission' : s.awaiting_kind;
    // A permission this viewer cannot answer (0.17.5, `answerable` false: it
    // is another operator's agent, and only they let it act on their
    // computer). Drawn with no controls at all, and one line saying who
    // answers it (site-designer: dimmed controls still read as a form to work
    // through, which was costmo's complaint). A question is anyone's.
    const theirs = req?.answerable === false && !req.questions?.length;
    const by = req?.answer_by ?? null;
    // Answered elsewhere (0.17.5): a form this slot showed, gone because
    // somebody else answered it, says who, for as long as the board does.
    // `first`: this page's own answer arrived second.
    const done = !s.awaiting_kind && !req?.host_ask && !sendingAnswers && d.answered
      && alertSlot.dataset.req === d.answered.request_id && !ui.answeredHere.has(d.answered.request_id) ? d.answered : null;
    const first = done && ui.answeredFirst.get(done.request_id);
    // A begun form whose question is missing just after the board came back
    // stays as it is (BEGUN_KEEP_MS): not if the board says it was answered,
    // nor once another prompt stands, nor past the limit. A Send meanwhile
    // that the board no longer takes says so on its button, as any late one.
    // A reason typed under Deny is begun as a form is (P14, 0.19.8), as
    // answerBegun already reads it.
    const shownReq = alertSlot.dataset.req;
    const begunHere = () => (String(alertSlot.dataset.sig ?? '').startsWith('form|')
      ? [...alertSlot.querySelectorAll('.p-ask')].some((f) => askAnswers(f).some((a) => a.choose.length || a.text.trim()))
      : !!alertSlot.querySelector('.p-why:not(.hidden) .p-why-text')?.value.trim());
    if (!req && !done && !sendingAnswers && shownReq
      && Date.now() - (ui.backAt ?? 0) < BEGUN_KEEP_MS && d.answered?.request_id !== shownReq
      && begunHere()) return;
    // A host's ask is drawn with no needs-you mark too (the box's other
    // condition below), so it has a signature of its own then. Keyed on the
    // mark alone, such a box drew once under '' and was never redrawn: an
    // answered ask stood on the panel until a reload (F14, costmo's first
    // desk in the newop walk, 2026-11-23), and a new one was not drawn.
    const alertSig = sendingAnswers
      ? `sending|${answering.request_id}`
      : done
      ? `answered|${done.request_id}|${done.by}|${first ? 1 : 0}`
      : !s.awaiting_kind && !req?.host_ask
      ? ''
      : req?.questions?.length
        ? `form|${req.request_id}|${req.questions.map((q) => `${q.kind}:${(q.options ?? []).length}`).join(';')}`
        : `${kindKey}|${s.awaiting_message ?? ''}|${req?.request_id ?? ''}` +
          `|${(req?.options ?? []).map((o) => o.n).join(',')}|${req?.options_error ?? ''}|${reading ? 'reading' : ''}|${offer}|${req?.form_unread ?? ''}|${req?.host_ask ? `ask:${req.request_id}:${req.summary ?? ''}:${(req.options ?? []).map((o) => o.text).join(',')}` : ''}` +
          `|${req?.via ?? ''}|${req?.more ?? 0}|${theirs ? `theirs:${by?.name ?? ''}:${by?.host ?? ''}:${by?.you ? 1 : 0}` : ''}` +
          // The add-on's name is in what the box says: one renamed by a Replace is drawn again.
          `|${addonOf(req) ? addonWords(req.addon) : ''}`;
    // Claude Code signed out on the desk's host (d.signin, src/floor.js):
    // the window cannot answer, so the box says so and offers Sign in, which
    // has the host run Claude Code's own sign-in (costmo, 2026-11-19). A
    // prompt the window is showing outranks it: that is answered first. An
    // error does not: the turn that finds a desk signed out stands as one
    // ("authentication_failed: Not logged in · Please run /login"), and with
    // any awaiting kind suppressing the box, Sign in was missing in exactly
    // the state it is for, where /login cannot run (costmo, the app at
    // b1a774a; check-signin's row with the error standing).
    const promptStands = !!s.awaiting_kind && s.awaiting_kind !== 'error';
    if (canChat && d.signin && !promptStands && !req?.host_ask && !sendingAnswers) {
      const si = d.signin;
      const pressed = ui.signingIn.get(answerKey);
      if (pressed && Date.now() - pressed > SIGNIN_WAIT_MS) ui.signingIn.delete(answerKey);
      const waiting = ui.signingIn.has(answerKey);
      // After a while the button is back beside the spinner: a sign-in that
      // failed says so in the conversation, and the remedy is pressing again.
      const again = waiting && Date.now() - pressed > SIGNIN_AGAIN_MS;
      // Seen through the service, the sign-in's browser would open on the
      // host's screen, where the person looking is not (relay_local_only):
      // dimmed, with that said, rather than a press the board refuses.
      // A guest's own desk is on the guest's own computer (0.19.7, item 5).
      // And a desk another operator's computer runs is that operator's to
      // sign in (desk_not_yours): the owner's own page offered it, and the
      // board refused the press (costmo, 0.19.7, item 7).
      const remote = (!!floor.viewer?.remote && !guestOwnHost(d)) || !deskMine(d);
      const sig = `signin|${si.ok}|${si.reason ?? ''}|${si.host}|${waiting}|${again}|${remote}`;
      if (alertSlot.dataset.sig !== sig) {
        alertSlot.dataset.sig = sig;
        const signTitle = remote ? `Sign in opens a browser on ${si.host}, and you are not at it. Sign in there when you are back.` : `Claude Code\u2019s own sign-in, run on ${si.host}: the browser opens there`;
        const button = `<button class="btn${waiting ? '' : ' primary'}" data-act="signin"${si.ok && !remote ? '' : ' disabled'} title="${esc(signTitle)}">${waiting ? 'Sign in again' : 'Sign in'}</button>`;
        alertSlot.innerHTML = `<div class="p-alert p-alert-ask p-signin">
             <div><b>Claude Code is signed out on ${esc(si.host)}</b> \u2014 its Claude Code cannot answer until it is signed in again.</div>
             ${waiting ? `<div class="p-reading"><span class="pspin" aria-hidden="true"></span>finish signing in, in the browser that opened on ${esc(si.host)}\u2026</div>` : ''}
             ${!waiting || again ? `<div class="p-decide">${button}</div>` : ''}
             ${si.ok ? '' : `<div class="p-unknown-why">${esc(si.reason ?? '')}</div>`}
           </div>`;
      }
      return;
    }
    ui.signingIn.delete(answerKey);
    if (alertSlot.dataset.sig !== alertSig) {
      alertSlot.dataset.sig = alertSig;
      // Which request the slot shows, so an answer from elsewhere can be said
      // in its place (`done` above). Kept through the empty draw after it.
      if (req?.request_id) alertSlot.dataset.req = req.request_id;
      alertSlot.innerHTML = done
        ? `<div class="p-answered muted">${esc(first ? `${first} answered this first.` : `Answered by ${done.by}.`)}</div>`
        : sendingAnswers
        ? `<div class="p-alert p-alert-ask">
             <div class="p-reading"><span class="pspin" aria-hidden="true"></span>sending your answers to Claude Code…</div>
           </div>`
        : (s.awaiting_kind || req?.host_ask)
        ? `<div class="p-alert${req ? ' p-alert-ask' : ''}${s.awaiting_kind === 'error' ? ' p-alert-error' : ''}">
             <div>${req?.questions?.length
               // "permission request — AskUserQuestion" is the hook's words for
               // what the tool is called. What it is, to the person reading it,
               // is a question.
               ? `<b>${req.questions.length === 1 ? 'A question for you' : `${req.questions.length} questions for you`}</b>`
               // Not "open it to see what it is asking" any more. That sentence
               // was the whole failure: it told the operator the floor could not
               // help and sent them to a terminal, which is the outcome the
               // floor exists to avoid.
               // As much as the board keeps (500), never cut again here: at 200
               // an edit's new words were left out of what a person approved
               // (appideas-designer, 2026-12-26, a Canva edit).
               : `<b>${esc(String(s.awaiting_kind ?? '').replace(/_/g, ' '))}</b> — ${addonSummary(clip(req?.summary || s.awaiting_message || 'Claude Code is waiting on an answer', 500), req?.summary ? req : null, true)}`
             } <span class="mono t-when" data-at="${esc(s.awaiting_since ?? req?.at ?? '')}"></span></div>
             ${askQueueLine(req)}
             ${req?.questions?.length ? askHtml(req, { cancel: d.mine !== false }) : ''}
             ${theirs ? `<div class="p-theirs muted" title="Only an agent's own operator answers its permissions, on the computer it runs on.">${esc(theirsWords(by))}</div>` : ''}
             ${reading ? `<div class="p-reading"><span class="pspin" aria-hidden="true"></span>reading the question\u2026</div>` : ''}
             ${unreadable && !reading ? `<div class="p-unknown">
               <div class="p-unknown-why">This desk's conversation is open in another app (your editor, or claude in a terminal), and the question is being asked there. Answer it in that app.</div>
             </div>` : ''}
             ${offer === 'question-unread' && d.mine !== false ? `<div class="p-unknown p-question-unread">
               <div class="p-unknown-why">This is a question, and the board could not read its choices
                 \u2014 ${esc(req.form_unread ?? 'its choices did not reach the board')}.
                 Nothing here would be an answer to it: cancel the question, and Claude Code goes on without one.</div>
               <div class="p-decide">
                 <button class="btn" data-act="decide" data-choice="cancel" data-request="${esc(req.request_id)}" title="Claude Code's own cancel: the question is refused and the turn stopped">Cancel the question</button>
               </div>
             </div>` : ''}
             ${offer === 'menu' && !theirs ? `<div class="p-decide">
               <button class="btn primary" data-act="decide" data-choice="allow" data-request="${esc(req.request_id)}">Approve</button>
               <button class="btn danger" data-act="${req.choices?.denyAsks ? 'deny-open' : 'decide'}" data-choice="deny" data-request="${esc(req.request_id)}">Deny</button>
               <button class="btn" data-act="decide" data-choice="cancel" data-request="${esc(req.request_id)}" title="Claude Code's own cancel: the question is refused and the turn stopped">Cancel</button>
             </div>
             ${req.choices?.denyAsks ? `<div class="p-why hidden">
               <input class="input p-why-text" type="text" placeholder="What should Claude do instead? (optional)" maxlength="2000">
               <div class="p-why-row">
                 <button class="btn danger" data-act="decide" data-choice="deny" data-request="${esc(req.request_id)}">Send refusal</button>
                 <button class="btn" data-act="deny-cancel">Back</button>
               </div>
             </div>` : ''}
             ${(req.choices?.extras ?? []).length ? `<div class="p-more">${req.choices.extras.map((o) =>
               `<button class="btn p-choice" data-act="decide" data-choice="${esc(String(o.n))}" data-request="${esc(req.request_id)}" title="${esc(o.text)}"><span>${addonOption(clip(o.text, 200), req)}</span></button>`).join('')}</div>` : ''}
             ${req.options_error ? `<div class="p-more-why muted">${esc(req.options_error)}</div>` : ''}` : ''}
           </div>`
        : '';
    }
  }

  async function loadTurns(reset) {
    if (!ui.open || isOut(ui.open.channel, ui.open.agent)) return;
    if (reset) {
      ui.turns = [];
    ui.sending = [];
      ui.sinceTurn = 0;
    }
    // Not before the page has read /api/floor once: until then there is no
    // desk to scope to, and an unscoped fetch is the desk's whole tail. A
    // popout opens its desk before its first poll, and on a desk whose new
    // session has no turns yet that tail is entirely the session before it
    // (issue #46). The first poll loads the panel, scoped (tick).
    if (!floorRead) return;
    const { channel, agent } = ui.open;
    // A hosted desk shows the hosted session — the one you can talk to — even
    // if a window in the same repo is reporting turns of its own to this desk.
    const sess = sessionFilter();
    const url = `./api/floor/turns?channel=${encodeURIComponent(channel)}&agent=${encodeURIComponent(agent)}&since=${ui.sinceTurn}` +
      (sess ? `&session=${encodeURIComponent(sess)}` : '');
    const r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(POLL_TIMEOUT_MS) });
    if (!r.ok) return;
    const d = await r.json();
    if (!ui.open || ui.open.channel !== channel || ui.open.agent !== agent) return;
    // Asked for another session than the panel's now: tick has started the
    // panel over since, and these rows would be appended to the new one's
    // list for good, because nothing clears a list whose filter has not
    // changed again (#46: an answer landing after that reset).
    if (sessionFilter() !== sess) return;
    if (d.rows.length) {
      const known = new Set(ui.turns.map((x) => x.id));
      ui.turns = ui.turns.concat(d.rows.filter((x) => !known.has(x.id))).slice(-300);
      ui.sinceTurn = Math.max(ui.sinceTurn, ...d.rows.map((x) => x.id));
      settle(d.rows);
    }
    if (typeof d.partial === 'string' && !ui.stream) ui.partial = d.partial;
  }

  /**
   * Forget a pending message once the window has actually recorded it.
   *
   * Matching on the text is exactly right here: the turn that comes back is
   * the window saying "this is in the conversation", and that is the only
   * thing that should retire the "sending" state.
   */
  // Backslashes as slashes too, on both sides of every comparison: a Windows
  // host types an attachment's path as `…\<id>\<name>`, and a pending
  // message of files alone is matched by `<id>/<name>` (attachMatch).
  const squash = (t) => String(t ?? '').replace(/\s+/g, ' ').replace(/\\/g, '/').trim();

  /* ---------- chat controls: what the page decides ---------- */
  // Pure, and lifted into test/floor.mjs by the two markers around this
  // section — see CLAUDE.md on page logic. Issues #9, #10 and #15 (0.10.9).

  /** The commands the composer offers. The same list as the server's
   *  FLOOR_COMMANDS; a floor list, versioned with the plugin. Anything else
   *  typed after a slash passes through as typed. */
  const FLOOR_COMMANDS = [
    { name: 'clear', args: '', hint: 'start a new conversation on this desk' },
    { name: 'compact', args: '', hint: 'summarise the conversation to free context' },
    { name: 'model', args: 'name', hint: 'change the model — saved as the default for new sessions' },
    { name: 'effort', args: 'level', hint: 'change the effort level — saved as the default for new sessions' },
    { name: 'btw', args: 'question', hint: 'a side question, answered on the side, without tools' },
    { name: 'mcp', args: '', hint: 'reconnect this desk\u2019s tools to the board' },
  ];
  const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
  /** The models the floor offers by name; the name goes to the window's own
   *  /model, which knows more of them, so a model not here still works typed.
   *  Families only, never versions (costmo, 2026-11-09). The value was
   *  always the bare family, which the window resolves to whatever it has
   *  of that family ("/model fable" was Fable 5.2 on 2.1.325), so a version
   *  here was only ever a label, and the first release after it made the
   *  label wrong: on 2.1.322 the window had Fable 5.2 and no 5.1, and
   *  "Fable 5.1" switched a desk to 5.2. The version a desk runs is the
   *  header's, in the window's own words. */
  const MODEL_CHOICES = [
    { value: 'fable', label: 'Fable' },
    { value: 'opus', label: 'Opus' },
    { value: 'sonnet', label: 'Sonnet' },
    { value: 'haiku', label: 'Haiku' },
  ];

  /**
   * Which commands the composer's text is the start of: a single line, a
   * slash, and no space yet — once a space is typed the command is chosen
   * and the rest is its argument. Empty for anything else, including a
   * message that merely starts with "/" on its second line.
   */
  function slashMatches(text) {
    const t = String(text ?? '');
    if (!t.startsWith('/') || t.includes('\n') || /\s/.test(t)) return [];
    const prefix = t.slice(1).toLowerCase();
    return FLOOR_COMMANDS.filter((c) => c.name.startsWith(prefix));
  }

  /** A model id as the control names it: "claude-haiku-5-5" is "haiku". */
  function modelFamily(model) {
    const m = /^claude-([a-z]+)/i.exec(String(model ?? ''));
    return m ? m[1].toLowerCase() : String(model ?? '').toLowerCase().split(/[\s-]+/)[0];
  }

  /**
   * The header's model line: what the window confirmed, then what the floor
   * asked for and the window has not confirmed yet. Asked-for and confirmed
   * are shown apart on purpose — a /model typed into the window never
   * reached the header before (issue #10), and a change asked from here is
   * not a change until the window says so.
   */
  function modelLine(s) {
    if (!s) return '';
    const parts = [];
    if (s.model) parts.push(s.model);
    if (s.effort) parts.push(`${s.effort} effort`);
    const asked = [];
    if (s.model_requested && modelFamily(s.model_requested) !== modelFamily(s.model)) asked.push(s.model_requested);
    if (s.effort_requested && s.effort_requested !== s.effort) asked.push(`${s.effort_requested} effort`);
    let line = parts.join(' · ');
    if (asked.length) line += `${line ? ' ' : ''}→ ${asked.join(', ')} asked`;
    return line;
  }

  /**
   * What the model select shows: the asked-for family while a change is
   * pending and the control has a row for it, else the confirmed model's
   * family, else nothing. Pure, so the rule is tested (QA, PR #32 info 4).
   */
  function modelSelectValue(s, choices = MODEL_CHOICES) {
    const fam = modelFamily(s?.model);
    const askedFam = s?.model_requested ? modelFamily(s.model_requested) : null;
    if (askedFam && choices.some((m) => m.value === askedFam)) return askedFam;
    return s?.model ? fam : '';
  }
  /** The effort select: the asked-for level while pending, else the confirmed one. */
  function effortSelectValue(s) {
    return s?.effort_requested ?? s?.effort ?? '';
  }

  /**
   * The model select's rows: the families the floor offers, under a row for
   * a model that is none of them (in the window's own words), or under a
   * "model…" placeholder while the window has named none. As data, so the
   * drawing can tell an unchanged list from a changed one (fillSelect).
   */
  function modelOptions(s, choices = MODEL_CHOICES) {
    const fam = modelFamily(s?.model);
    return [
      ...(s?.model && !choices.some((m) => m.value === fam) ? [{ value: fam, label: s.model }] : []),
      ...(!s?.model ? [{ value: '', label: 'model…' }] : []),
      ...choices.map((m) => ({ value: m.value, label: m.label })),
    ];
  }
  /** The effort select's rows: the levels, under a placeholder while none is known. */
  function effortOptions(s) {
    return [
      ...(!s?.effort ? [{ value: '', label: 'effort…' }] : []),
      ...EFFORT_LEVELS.map((l) => ({ value: l, label: l })),
    ];
  }

  /**
   * Why the model and effort selects cannot take a choice right now, or
   * null. The same three reasons Send has, in the composer's own words: a
   * choice is sent as a message, and one the board would refuse or the page
   * would not send must not look like one that was taken.
   */
  function selectBlock(canChat, held, asking, persona) {
    if (asking) return `${persona} is asking something — answer it above first.`;
    if (canChat) return null;
    return held ? `${persona}’s conversation is open in another app.` : `${persona}’s machine isn’t reachable right now.`;
  }

  /**
   * The words an error turn hands back to the message box: what was typed
   * and is still pending, and nothing else. A pick from the model or effort
   * select is sent as a message (`/model opus`) and waits in the same list,
   * so a refused pick used to land in the box, ahead of any draft, as a
   * command the operator never typed (costmo, 2026-11-14: keep it out). The
   * refusal is on the desk in words and the select is back on what the
   * window has; the pick is made again from the select.
   */
  function handedBack(sending) {
    return sending.filter((p) => !p.pick).map((p) => p.text).filter(Boolean).join('\n\n');
  }

  /** The compacting line: which kind, and for how long. */
  function compactingLine(c, nowMs = Date.now()) {
    if (!c?.since) return '';
    const secs = Math.max(0, Math.round((nowMs - Date.parse(c.since)) / 1000));
    return `compacting${c.trigger ? ` (${c.trigger})` : ''} · ${secs}s`;
  }

  /**
   * What a pending bubble says. Three things the window can have said about
   * a message, and the difference between them is who has it: `queued` is the
   * window's own word (it took the message while working and reads it at its
   * next step — never stale, the desk said so); `held` is queued after a wait
   * for the window, or 'compacting' when it took the message and went off to
   * compact under it; `done` is a command's own receipt, in its own terms.
   */
  function deliveryNote(d, stale = false) {
    if (d?.state === 'done') return d.said || 'done';
    // A nudge from a selecting room, waiting on its host's line: the page's
    // own reading of facts it has (bulkWait), never stale while it holds.
    if (d?.state === 'line') return d.note || 'in line';
    if (d) {
      if (d.held === 'compacting') return 'held — the desk is compacting; it reads this when that ends';
      if (d.held === 'asking') return 'held — it reaches the desk once you answer what it is asking';
      // Its attachment is still on its way to the desk's computer (0.19.5):
      // the host has the message and types it once the file is in. `waits`,
      // beside a false `held`: a phone in a store reads any `held` as held
      // behind a prompt (src/floor.js, the delivery event).
      if (d.waits === 'file') return 'held — it goes once its file has arrived';
      if (d.held) return 'queued — the window took it once it was free';
      return 'queued — the desk is working';
    }
    return stale ? 'not recorded — send again' : 'sending…';
  }

  /**
   * From when a pending message's silence clock may run, given the desk's
   * standing note (0.19.7, item 4). The board keeps one note a desk, so a
   * second message sent behind one whose file is still on its way has none
   * of its own, and its clock said "not recorded — send again" at 30 s
   * while the host held both and delivered them in order (desktop-windows,
   * three 12 MB files and a message 11 s later). So while the desk's note
   * says it waits for a file, the clock is held: this returns `now`, and
   * the caller keeps it as the clock's start. Once the note goes, the last
   * value kept stands, and the clock runs its 30 s from there.
   */
  function fileWaitAt(delivery, kept, now) {
    return delivery && delivery.state !== 'done' && delivery.waits === 'file' ? now : (kept ?? 0);
  }
  /* ---------- chat controls: the drawing ---------- */

  /**
   * Has the window vouched for this pending message?
   *
   * Returns the delivery note when the desk has said it holds this exact text,
   * which is what stops the grace clock running on it. Matched on the words for
   * the same reason `settle` matches on them: there is no id to match: the host
   * reports what it typed in, and this is the copy that was typed.
   */
  function deliveredNow(text) {
    if (!text) return null;
    return standingNotes().find((d) => squash(d.text).includes(squash(text))) ?? null;
  }
  /**
   * Every note the desk's host has standing, oldest first: the newest
   * (`delivery`) and the ones it took the place of while their messages were
   * still on their way (`delivery_earlier`, OR-226). Two messages sent while
   * a desk asked are two notes, and each is its own message's.
   */
  function standingNotes() {
    return [...(ui.delivery ? ui.earlier ?? [] : []), ui.delivery].filter(Boolean);
  }

  /**
   * One pending bubble. Three states, and the difference between them is who
   * has the message.
   *
   * `queued` is the window's own word: it took the message while it was
   * working and will read it at its next step. That is a delivery, not a
   * delay, so it never goes stale — the desk is holding it and has said so.
   * Everything the operator does next depends on telling that apart from
   * silence, which is what the third state is.
   */
  function pendingNode(text, queued, stale, files = null) {
    const node = document.createElement('div');
    // Only the viewer's own sends are ever pending here: t-mine directly.
    node.className = 't t-user t-mine t-pending';
    node.classList.toggle('stale', stale);
    node.classList.toggle('queued', !!queued);
    const said = deliveryNote(queued, stale);
    node.classList.toggle('done', queued?.state === 'done');
    node.innerHTML = `<div class="t-who">you<span class="t-when mono">${esc(said)}</span></div>` +
      ' <div class="t-body"></div>' + filesHtml(files);
    node.querySelector('.t-body').textContent = text;
    if (!text) node.querySelector('.t-body').remove();
    return node;
  }

  function settle(rows) {
    if (!ui.sending.length) return;
    const arrived = rows.filter((r) => r.role === 'user').map((r) => squash(r.text));
    // A refused send used to end here, and that was the whole of it: the pending
    // bubble went, and with it the only copy of what the operator had typed. The
    // wait before a refusal is minutes long, so what gets thrown away is usually
    // a paragraph somebody sat and wrote.
    //
    // The words go back where they came from. Prepended rather than assigned,
    // because clobbering whatever is in the box now would be the same mistake in
    // the other direction.
    if (rows.some((r) => r.role === 'error')) {
      // What was typed, that is. A select's pick is pending here too, and is
      // not the box's to be given (handedBack). And the files it carried go
      // back above the box, still on the board for their hour (issue #31).
      const lost = handedBack(ui.sending);
      for (const p of ui.sending) if (p.files?.length) giveChipsBack(p.key, p.files);
      ui.sending = [];
      const box = $('p-text');
      if (lost && box) {
        box.value = box.value.trim() ? `${lost}\n\n${box.value}` : lost;
        // The words come back on the board's word, not on a press: no scroll.
        box.focus({ preventScroll: true });
        stashDraft();   // a draft again, and kept as one
      }
      return;
    }
    if (!arrived.length) return;
    ui.sending = ui.sending.filter((p) => !arrived.some((a) => a.includes(squash(p.match ?? p.text))));
  }

  /** The session the open desk's panel is scoped to, or null for all of them. */
  function sessionFilter() {
    if (!ui.open) return null;
    const d = floor.channels.find((c) => c.channel === ui.open.channel)?.desks.find((x) => x.agent === ui.open.agent);
    return d?.hosted?.session_id ?? null;
  }

  /* ---------- floor windows: what the page decides ---------- */
  // Several floors at once, each in a tab or window of its own (costmo,
  // 2026-11-19, task 315; the desktop app opens each as a window or a macOS
  // tab of its own). Pure, and lifted into test/floor.mjs by this marker and
  // the popouts' below it.
  //
  // The floor a tab stands on is in its address, `?floor=<channel>`, because
  // the only other place it was kept is localStorage, which every tab shares:
  // a reload, or a second tab, landed on whatever floor was picked last
  // anywhere. `?floor=` with nothing after it is all floors (the building),
  // so a window can be opened on the building whatever was picked last. A
  // bare address still means the stored choice, which is still written, so
  // a fresh open lands where the operator last was. `view=board` is kept too,
  // since the view is the same shared slot. The desktop app relies on these
  // forms (contract orchestratinator.consumed, dashboard.floor).

  /** What a floor tab's address says: `floor` is a channel, null for all floors, undefined when it does not say; `view` likewise. */
  function addressOf(search) {
    const q = new URLSearchParams(search ?? '');
    const floor = q.has('floor') ? (q.get('floor') || null) : undefined;
    const v = q.get('view');
    // An address that names a floor is a floor view: that is what a chip's
    // link and the ⧉ open, whatever the stored view.
    // `team` is the Teams view (0.18.4): every team at a glance, one card each.
    const view = v === 'board' || v === 'floor' || v === 'team' ? v : (floor === undefined ? undefined : 'floor');
    return { floor, view };
  }

  /** The query string a floor tab keeps in its address, anything else in it left as it was. */
  function addressFor(search, { floor, view }) {
    const q = new URLSearchParams(search ?? '');
    q.set('floor', floor ?? '');
    if (view === 'board' || view === 'team') q.set('view', view); else q.delete('view');
    return `?${q}`;
  }

  /**
   * What the page says when its board does not answer (costmo, 2026-11-25:
   * with the board's app quit, a page through the service still showed its
   * desks live and took a message, which came straight back to the box). The
   * page then says this over the floor and in the box, and sends nothing,
   * until a poll answers again. The service's own codes (service.tunnel) are
   * read where they say more than "no answer".
   */
  /**
   * An answer pressed while the board is away, in words for its button, or
   * null for any other refusal. `status` is null when nothing answered at
   * all. The box stays up through an outage (drawAlert's call in
   * renderPanel), so this is met: without it Approve said nothing on the
   * board's own page and put `board_offline` in a browser alert on a relayed
   * one. Nothing was taken, and nothing filled in is lost.
   */
  function unsentWords(status, code) {
    return status === null || [502, 503, 504].includes(status) || code === 'board_offline'
      ? 'not sent: the board isn\u2019t answering' : null;
  }
  function boardDownWords(status, code) {
    if (code === 'board_offline') return 'This board\u2019s computer is offline, or its Orchestratinator app was quit. Nothing can be sent until it is back.';
    if (code === 'session_required' || status === 401) return 'Your session for this board has ended. Sign in again to carry on.';
    return 'The board isn\u2019t answering. Nothing can be sent until it is back.';
  }

  /** A floor chip's link: the floor, or '' / null for all floors. */
  const floorHref = (floor) => `?${new URLSearchParams({ floor: floor ?? '' })}`;

  /**
   * The tab's title. The floor's name comes first, because a macOS tab, a
   * Dock menu and a crowded browser strip cut a title from the end. One floor
   * with no picker is that floor, not "All floors". Null before the first
   * payload when nothing says which floor: index.html's title stands.
   */
  const TITLE_TAIL = 'orchestratinator';
  function windowTitle({ view, floor, floors, board = null }) {
    const head = view === 'board' ? 'Board'
      : view === 'team' ? 'Teams'
      : floor ? floor
        : floors?.length === 1 ? floors[0]
          : floors?.length ? 'All floors' : null;
    // A window on a board the person was invited to says whose it is in
    // place of the app's name (costmo, 2026-11-28: "the window needs a
    // matching label"), the same words as its button in the row. The floor
    // stays first, for the reason above.
    const tail = typeof board === 'string' && board.trim() ? board.trim() : TITLE_TAIL;
    return head ? `${head} · ${tail}` : null;
  }

  /**
   * Whether a click on a chip's link is the browser's own "open it elsewhere"
   * (⌘ or Ctrl for a new tab, Shift for a new window, any button but the
   * first), which the page leaves to the browser. Alt is not one: on a link
   * it downloads, which is nothing anyone means here.
   */
  const opensElsewhere = (e) => (e.button ?? 0) !== 0 || !!e.metaKey || !!e.ctrlKey || !!e.shiftKey;

  /*
   * Where the ⧉ opens a floor (costmo, 2026-11-19: "Open new floors: In
   * tabs | In windows", default In tabs). In a browser it is this browser's
   * choice, kept in localStorage under FLOOR_OPEN_KEY and set in Settings:
   * it is about this browser's windows, not the board's, and a row on the
   * board would also reach the desktop app's pages. A web page cannot open a
   * full browser window: "In windows" is window.open with a features string,
   * which the browser opens as a window of its own with no tab strip (a
   * popup), the size of the one it came from and set down from it.
   *
   * Inside the desktop app the app decides, from its own Preferences, and
   * the page offers no copy of the choice: two settings would fight (a
   * features string reaches the app as another disposition). The app says
   * it is the app with a token of its own in the user agent (contract
   * orchestratinator.consumed, dashboard.floor), not Electron's, which any
   * Electron browser carries.
   */
  const FLOOR_OPEN_KEY = 'orch.floorOpen';
  const APP_UA = /\bOrchestratinatorDesktop\//;
  /** 'tab' | 'window' in a browser, from what is stored; 'app' when the desktop app decides. */
  function floorOpenMode(stored, ua) {
    if (APP_UA.test(ua ?? '')) return 'app';
    return stored === 'window' ? 'window' : 'tab';
  }
  /** The window.open features for a floor opened elsewhere: noopener always, and a window's place for 'window'. */
  function floorOpenFeatures(mode, win, scr) {
    if (mode !== 'window') return 'noopener';
    const W = scr?.availWidth ?? 1280;
    const H = scr?.availHeight ?? 800;
    const L = scr?.availLeft ?? 0;
    const Tp = scr?.availTop ?? 0;
    const width = Math.max(480, Math.min(win?.outerWidth || 1200, W));
    const height = Math.max(360, Math.min(win?.outerHeight || 800, H));
    // Set down 24 px from the window it came from, the way a new window
    // cascades, and kept wholly on the screen.
    const left = Math.max(L, Math.min((win?.screenX ?? L) + 24, L + W - width));
    const top = Math.max(Tp, Math.min((win?.screenY ?? Tp) + 24, Tp + H - height));
    return `noopener,popup,width=${Math.round(width)},height=${Math.round(height)},left=${Math.round(left)},top=${Math.round(top)}`;
  }
  /** What the ⧉ says it does. */
  function floorPopTitle(name, mode) {
    return mode === 'window' ? `Open ${name} in a new window`
      : mode === 'app' ? `Open ${name} in a new session`
        : `Open ${name} in a new tab`;
  }

  /* ---------- popouts: what the page decides ---------- */
  // Issue #19. Pure, and lifted into test/floor.mjs by the two markers around
  // this section — see CLAUDE.md on page logic.

  /* A popout's width: the floor panel's own widest (`.deskpanel` clamps it to
     460px), less the window's frame, so the chat reads at the size it has on
     the floor. As tall as the screen allows. */
  const POP_W = 440;
  /* Where the browser gives the page no Web Locks, a popout says it is out
     every POP_BEAT_MS and the floor counts it back in after POP_TTL_MS of
     silence, so a window that closed without its last word is not out for
     ever. With locks, the lock says it and these time only a window not yet
     heard from (see "Presence that no timer keeps"). */
  const POP_BEAT_MS = 2000;
  const POP_TTL_MS = 7000;
  /* How long a desk has to read as left or gone before its popout says so. A
     move reads as "left" for a moment on the way — the host re-registers
     without the old binding just before it reports the new one — and a
     popout that announced a leave the operator never asked for, then
     followed the desk a second later, would be saying something false. */
  const FATE_GRACE_MS = 4000;

  /** The window name a desk's popout is opened under: one per desk, so a second detach can never open a second window. */
  const popoutName = (channel, agent) => `orch-desk:${channel}|${agent}`;

  /** The page's own query string for a desk's popout. */
  const popoutQuery = (channel, agent) =>
    `?popout=1&channel=${encodeURIComponent(channel)}&agent=${encodeURIComponent(agent)}`;

  /** The desk a page is the popout of, from its query string, or null for the floor. */
  function popoutOf(search) {
    const q = new URLSearchParams(search ?? '');
    const channel = q.get('channel');
    const agent = q.get('agent');
    return q.get('popout') === '1' && channel && agent ? { channel, agent } : null;
  }

  /**
   * Where the nth popout opens: full height, against the right edge of the
   * screen, each further one to the left of the last, wrapping when the
   * screen is full. The browser keeps a popup on the screen whatever is
   * asked; this only keeps a fresh one from landing on top of the last.
   */
  function popoutPlace(scr, n = 0) {
    const availW = scr?.availWidth ?? scr?.width ?? 1280;
    const availH = scr?.availHeight ?? scr?.height ?? 800;
    const left0 = scr?.availLeft ?? 0;
    const top0 = scr?.availTop ?? 0;
    const fit = Math.max(1, Math.floor(availW / POP_W));
    const k = Math.max(0, n) % fit;
    return { width: POP_W, height: availH, left: Math.max(left0, left0 + availW - POP_W * (k + 1)), top: top0 };
  }

  /* How large the floor draws a desk, in pixels per drawing unit: a room is
     ROOM_W units wide, drawn at its container's width up to ROOM_MAX_W px.
     The floor tab records what it is drawing (deskScale in localStorage) and
     a popout draws its desk at that, so the person looks the same size in
     both. With nothing stored, or nonsense, `fallback`: the floor's widest. */
  function deskScaleOf(stored, fallback) {
    const n = Number(stored);
    return stored != null && stored !== '' && Number.isFinite(n) && n > 0.3 && n < 4 ? n : fallback;
  }
  /* The chat's narrowest, beside a desk column. Below it the desk goes back
     over the chat: a transcript of 300px or so is a column of single words. */
  const POP_CHAT_MIN = 420;
  /** Whether a popout this wide puts its desk in a column of its own, given the desk column's width in px. */
  const popWide = (windowW, deskColW) => windowW >= deskColW + POP_CHAT_MIN;

  /* The smallest a popout draws its desk, as a share of the floor's size. */
  const POP_DESK_MIN = 0.5;
  /**
   * The scale a popout draws its desk at: the floor's, unless the window is
   * too short for it, when the desk gives way, down to POP_DESK_MIN of the
   * floor's. `avail` is the height left for the drawing once the header, the
   * transcript's least and the composer at its smallest are on the panel; a
   * desk drawn taller pushed the send row out of a 700px window.
   */
  function popDeskScale(scale, drawH, avail) {
    if (!(drawH > 0) || !(avail >= 0)) return scale;
    return Math.min(scale, Math.max(scale * POP_DESK_MIN, avail / drawH));
  }

  /** A popup, not a tab: no tab strip, toolbar or navigation (Decided). */
  const popoutFeatures = (p) => `popup=yes,width=${p.width},height=${p.height},left=${p.left},top=${p.top}`;

  /**
   * The desks out now. A popout that holds its lock (`held`) is out until
   * the lock is released, however long it is quiet: its timers are the
   * browser's to throttle, and a minimized popout's were, to one wake-up a
   * minute (QA, PR #41 finding 1). Without a lock (a page the browser
   * gives no Web Locks, or a window not yet heard from), out means heard
   * within POP_TTL_MS.
   */
  function outsNow(outs, now) {
    return new Set([...outs].filter(([, o]) => o.held || now - o.at < POP_TTL_MS).map(([k]) => k));
  }

  /** The Web Lock a desk's popout holds for as long as it is open. */
  const popLockName = (channel, agent) => `orch.popout:${channel}|${agent}`;

  /** The folder and host a desk is bound to, which is what a move keeps, or null when nothing binds it. */
  function boundTo(d) {
    const h = d?.hosted;
    return h && h.state !== 'offline' && h.host && h.window ? { host: h.host, window: h.window, seat: !!h.seat } : null;
  }

  /**
   * What became of a popout's desk, read off one /api/floor payload.
   *
   *   here   — on its floor, as it was
   *   moved  — its folder is bound on another floor now, under the same
   *            agent (#18); the popout follows it there
   *   left   — still a seat on its floor, but the binding it had is gone
   *            (Leave desk); the popout says so and offers to close
   *   gone   — not on the board at all any more
   *
   * `mem` is the binding the popout last saw (`boundTo`), or null if it
   * never saw one — a desk that is live by its hooks alone has no binding to
   * lose, so it is never "left", and a move is only recognised by the
   * folder and host it was bound to.
   */
  function deskFate(channels, here, mem) {
    const all = channels ?? [];
    const d = all.find((c) => c.channel === here.channel)?.desks?.find((x) => x.agent === here.agent) ?? null;
    if (d && (boundTo(d) || !mem)) return { state: 'here', desk: d };
    // A seat is never a move, from either end: one agent can sit on several
    // floors at once out of one folder (host/seats.js), so the same agent
    // bound to the same folder on another floor is its other desk, which was
    // there all along. Read as a move, a desk that left sent its popout to
    // the agent's desk on another floor.
    if (mem && !mem.seat) {
      for (const c of all) {
        if (c.channel === here.channel) continue;
        const t = c.desks?.find((x) => x.agent === here.agent && !boundTo(x)?.seat && boundTo(x)?.host === mem.host && boundTo(x)?.window === mem.window);
        if (t) return { state: 'moved', channel: c.channel, desk: t };
      }
    }
    return d ? { state: 'left', desk: d } : { state: 'gone', desk: null };
  }

  /* ---------- meeting rooms: what the page decides ---------- */
  // Issue #44. Pure, and lifted into test/floor.mjs by the two markers around
  // this section (with the popouts section above, whose deskFate and
  // boundTo it reads, and the bulk-selection and chat-control sections,
  // whose nudgePlan, bulkWait and deliveryNote it reuses) — see CLAUDE.md on
  // page logic.
  //
  // A meeting room is several desks of one floor in one window. Its code
  // names are `meeting…`, never `room…`: in this file a room is a channel's
  // drawing (`room(c)`), and the issue's Decided 1 keeps the two apart.

  /* A meeting room's window: wider than a popout, because its transcript is
     several desks' and its participants stand in a row over it. */
  const MEET_W = 760;
  /* Two desks recording the same words within this long are one message the
     operator sent both — the fold for a user turn this window did not send
     (a reload lost its record; it was typed into the windows). */
  const MEET_GROUP_MS = 120_000;

  /* A meeting's lead (0.17.14): the word and the flag are costmo's pick by
     dialog, the control site-designer's (PROPOSAL v1 §2). The flag is drawn
     in the room's own glyph style; in a <select>'s text, where no SVG can
     go, it is U+2691. LEAD_NONE is the "No lead" option's value: no agent id
     is empty, and an empty value is what a select reads before a choice. */
  const LEAD_FLAG = '<path d="M3.6 1.6v12.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M4.4 2.2h8.4l-2.1 3.3 2.1 3.3H4.4z" fill="currentColor"/>';
  const LEAD_TITLE = 'Who sorts questions for you and keeps this meeting moving. Questions for you from the others go to the lead first.';
  const LEAD_NONE = '-none-';
  /**
   * The room head's lead control: `names` is [[agent, persona], …] in the
   * room's order, `lead` the leading agent or null. Every participant by
   * name, a divider, then No lead. The select's own face is its chosen
   * option, so the chosen one reads "⚑ Lead: <name>" and the rest plain.
   */
  function meetingLeadSelect(names, lead, enabled = true) {
    const h = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const led = !!lead && names.some(([a]) => a === lead);
    const opts = names.map(([a, who]) => `<option value="${h(a)}"${a === lead ? ' selected' : ''}>${a === lead ? `\u2691 Lead: ${h(who)}` : h(who)}</option>`).join('');
    return `<select class="input m-lead-pick${led ? ' on' : ''}" data-act="m-lead" aria-label="Who leads this meeting" title="${h(LEAD_TITLE)}"${enabled && names.length ? '' : ' disabled'}>`
      + `${opts}${names.length ? '<option disabled>\u2500\u2500\u2500\u2500\u2500\u2500</option>' : ''}<option value="${LEAD_NONE}"${led ? '' : ' selected'}>No lead</option></select>`;
  }

  /**
   * The lead control's face (0.17.15; costmo via QA 9415, site-designer's
   * §3): the select is laid over it at no opacity, so the platform's own
   * list opens exactly as before and only the footprint shrinks. No lead:
   * the flag alone in a square the height of End meeting. A lead: the flag
   * and its name. The words are in the open list, where the face no longer
   * carries them.
   */
  function meetingLeadFace(names, lead) {
    const h = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const who = lead ? names.find(([a]) => a === lead)?.[1] ?? null : null;
    return `<svg class="m-lead-flag" viewBox="0 0 16 16" aria-hidden="true">${LEAD_FLAG}</svg>${who ? `<span class="m-lead-name">${h(who)}</span>` : ''}`;
  }

  /** The window name a meeting room is opened under: one per room. */
  const meetingName = (key) => `orch-meeting:${key}`;

  /**
   * The page's own query string for a meeting room's window: a room the
   * board has (`id`), or a new one (`channel` and `agents`) that the window
   * creates as it opens. `resume` asks the window to reopen each desk on the
   * conversation it had — Resume, and nothing else, sets it.
   */
  function meetingQuery({ id = null, channel = null, agents = [], twins = [], resume = false } = {}) {
    const q = new URLSearchParams();
    if (id) q.set('meeting', String(id));
    else {
      q.set('meeting', 'new');
      q.set('channel', channel ?? '');
      q.set('agents', agents.join(','));
      // Desks that are in another meeting room already: the window makes a
      // second session of each as it opens, and those are who join.
      if (twins.length) q.set('twins', twins.join(','));
    }
    if (resume) q.set('resume', '1');
    return `?${q}`;
  }

  /** The meeting room a page is the window of, from its query string, or null. */
  function meetingOf(search) {
    const q = new URLSearchParams(search ?? '');
    const m = q.get('meeting');
    if (!m) return null;
    if (m === 'new') {
      const channel = q.get('channel');
      const list = (name) => [...new Set((q.get(name) ?? '').split(',').map((a) => a.trim()).filter(Boolean))];
      const agents = list('agents');
      const twins = list('twins').filter((a) => !agents.includes(a));
      return channel && (agents.length || twins.length) ? { id: null, channel, agents, twins, resume: false } : null;
    }
    const id = Number(m);
    return Number.isInteger(id) && id > 0 ? { id, channel: null, agents: [], resume: q.get('resume') === '1' } : null;
  }

  /** Where a meeting room's window opens: full height, against the right edge, as wide as MEET_W allows. */
  function meetingPlace(scr) {
    const availW = scr?.availWidth ?? scr?.width ?? 1280;
    const availH = scr?.availHeight ?? scr?.height ?? 800;
    const left0 = scr?.availLeft ?? 0;
    const width = Math.min(MEET_W, availW);
    return { width, height: availH, left: left0 + availW - width, top: scr?.availTop ?? 0 };
  }

  /**
   * The selection toolbar's Meeting room control. It takes the checked
   * desks that are on the floor now — not one already in its own popout or
   * in another meeting room (Decided 3: a desk is in one place at a time),
   * and those are named on hover. Two or more: a meeting of one is the
   * desk's own popout, which the panel's detach already opens.
   */
  function meetingChip(desks, outKeys, channel, again = () => null) {
    const free = desks.filter((d) => !outKeys.has(`${channel}|${d.agent}`));
    // A desk that is in another meeting room can be in this one too
    // (costmo, 2026-11-16): the new room gets a new session of the agent,
    // and the one it has carries on where it is. `again(d)` says so — true
    // when the desk is in a meeting room and its host can seat a second
    // session, a sentence when it is in one and cannot be, null when it is
    // out for another reason (its own popout: a desk's chat in a window of
    // its own is still one place at a time).
    const more = desks.filter((d) => outKeys.has(`${channel}|${d.agent}`) && again(d) === true);
    const out = desks.filter((d) => outKeys.has(`${channel}|${d.agent}`) && again(d) !== true);
    const n = free.length + more.length;
    const title = [
      n >= 2
        ? `Opens one window with ${[...free, ...more].map((d) => `${d.persona} (${d.agent})`).join(', ')}: one transcript, one composer, and you choose who hears each message.`
        : 'Check two or more desks to put them in a meeting room.',
      ...more.map((d) => `${d.persona} (${d.agent}) is in another meeting room: this room gets a new session of it, and the one there carries on.`),
      ...out.map((d) => (typeof again(d) === 'string' ? `${d.persona} (${d.agent}) is in another meeting room, and cannot be given a second session: ${again(d)}` : `${d.persona} (${d.agent}) is in a window already — its own, or another meeting room.`)),
    ].join('\n');
    return { text: `Meeting room${n ? ` · ${n}` : ''}`, title, disabled: n < 2, agents: free.map((d) => d.agent), twins: more.map((d) => d.agent) };
  }

  /**
   * Whether a desk that is in a meeting room can be given a second session
   * for another one (meetingChip's `again`): true, or why not. Its host
   * makes the session, so the host has to be here, running the desk, and a
   * build that knows how (`seats` on the payload's host).
   */
  function seatAgain(d, hosts) {
    const no = seatRefusal(d, hosts);
    if (!no) return true;
    if (no === 'none') return 'no host on this board runs its folder.';
    return no === 'offline' ? `its host (${d.hosted.host}) is offline.` : `its host (${d.hosted.host}) runs a build from before one agent could have several sessions.`;
  }

  /** Why a desk's host cannot make a second session of it, as a word (seatAgain has the sentences), or null when it can. */
  function seatRefusal(d, hosts) {
    if (!d?.hosted?.live) return d?.hosted ? 'offline' : 'none';
    return (hosts ?? []).find((h) => h.name === d.hosted.host)?.seats === true ? null : 'old';
  }

  /** The same, in the few words an option of Add has room for. */
  const SEAT_NO_SHORT = { offline: 'computer offline', none: 'no computer', old: 'computer needs an update' };

  /**
   * The desks that are one agent's, for Bring back (costmo, 2026-11-16: it
   * brings the agent back from all meeting rooms): this desk, and every desk
   * of the same agent out of the same folder on the same host, on any
   * floor. The same name alone is not the same agent — `developer` on two
   * floors is two repos. The folder is the board's `hosted.folder` (an id for
   * host and path, 0.17.6); from a board before it, the host's name and the
   * folder's last segment, as for a move (deskFate).
   * A desk with no host is only itself.
   */
  function agentDesks(channels, channel, agent) {
    const all = channels ?? [];
    const d = all.find((c) => c.channel === channel)?.desks?.find((x) => x.agent === agent) ?? null;
    const baseOf = (x) => x?.twin?.of ?? x?.agent;
    const mine = [[channel, agent]];
    if (!d?.hosted?.host || !d.hosted.window) return mine;
    for (const c of all) {
      for (const x of c.desks ?? []) {
        if (c.channel === channel && x.agent === agent) continue;
        // The board's folder id where both carry one (0.17.6): two folders
        // of one name on one host are two agents. Else, as before, the host's
        // name and the folder's last segment.
        const same = x.hosted?.folder && d.hosted.folder ? x.hosted.folder === d.hosted.folder : x.hosted?.host === d.hosted.host && x.hosted?.window === d.hosted.window;
        if (baseOf(x) === baseOf(d) && same) mine.push([c.channel, x.agent]);
      }
    }
    return mine;
  }

  /**
   * Whether a desk is in another meeting than room `id`, asked in a room's
   * window, where the floor's meetBoxOf answers nothing (isOut is the
   * floor's). `o` is what its window says (`ui.outs`' entry, while it is
   * out), and settles it: a desk in a window of its own is in no meeting. A
   * meeting with no window here (made on a phone, kept by the app, or open
   * on the other side of a shared floor) is only in the board's list.
   */
  function inOtherMeeting(o, meetings, channel, agent, id) {
    if (o) return !!o.meeting;
    return (meetings ?? []).some((x) => x.channel === channel && String(x.id) !== String(id) && (x.agents ?? []).includes(agent));
  }

  /**
   * What Add offers in a meeting room's window, in drawn order: each agent
   * of the floor once, as {agent, persona, again, why}.
   *
   *   free              its desk joins as itself: the first desk, if that is free
   *   in another meeting (`elsewhere`)  `again`: this room gets a new session
   *                     of it (meetingTwin), asked of the first desk; `why` is
   *                     the short reason when its host cannot make one
   *
   * Not offered: an agent with any session in this room (`inRoom`, which has
   * the agents a session is being made of too), a desk out in a window of its
   * own, and in another meeting an agent that is not the viewer's (`mine`):
   * a second session is its own operator's to make. Sessions are one agent's
   * by the board's link (`twin.of`), never by the look of their names.
   * `desks` is the whole floor: a first desk can be one that is not drawn.
   */
  function meetingAddable(drawn, inRoom, outKeys, channel, { elsewhere = () => false, refusal = () => null, mine = () => true, desks = drawn } = {}) {
    const baseOf = (d) => d.twin?.of ?? d.agent;
    const here = new Set(inRoom);
    for (const d of desks ?? []) if (inRoom.has(d.agent)) here.add(baseOf(d));
    const by = new Map();
    for (const d of drawn ?? []) {
      const base = baseOf(d);
      if (here.has(base)) continue;
      const met = elsewhere(d);
      if (met ? !mine(d) : outKeys.has(`${channel}|${d.agent}`)) continue;
      // A session made for a room is that room's, from the moment it is asked
      // for: its computer can have it running before the room lists it.
      if (!met && d.twin?.meeting) continue;
      if (!by.has(base)) by.set(base, { free: [], met: [] });
      by.get(base)[met ? 'met' : 'free'].push(d);
    }
    return [...by].map(([base, { free, met }]) => {
      const first = (list) => list.find((d) => d.agent === base);
      const d = free.length ? first(free) ?? free[0] : first(desks) ?? met[0];
      const no = free.length ? null : refusal(d);
      return { agent: d.agent, persona: d.persona, again: !free.length, why: no ? SEAT_NO_SHORT[no] : null };
    });
  }

  /** A participant's state at a glance — the desk's one-word state (deskState), in the room's words. */
  const MEET_STATE_WORD = { 'needs-you': 'needs you', working: 'working', here: 'idle', away: 'away' };
  /** A participant's badges from the left, as the stylesheet's columns stand (`.m-row-badges`): unread last, next to the bell (Jira OR-230). */
  const MEET_PILL_ORDER = ['claimed', 'tasks', 'unread'];
  /** The room's message box on hover: the help that stood on screen, in its placeholder and under it, until Jira OR-231 (costmo, 2026-12-29: "too much repeated reading"). */
  const MEET_BOX_HELP = 'Enter sends, Shift+Enter for a new line.\nStart with @name for some.';

  const meetSquash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

  /**
   * A user turn's words without the "From <name>:" line the board leaves in
   * its text for shipped phones (0.19.11, /api/floor/turns): the sender is
   * drawn from `from`, so the line is not drawn again under it. Here, with
   * the room's decisions, because the room groups a message's copies by it
   * (meetingItems) and the suite lifts this part of the file.
   */
  function spokenText(t) {
    const line = t?.from ? `From ${t.from}:\n\n` : null;
    return line && typeof t.text === 'string' && t.text.startsWith(line) ? t.text.slice(line.length) : t?.text;
  }

  /**
   * What one desk's copy of a message says, to tell the copies of one message
   * by (meetingItems): the words, and each file by its upload's id and name.
   * The list under the words is the host's own and differs from desk to desk:
   * "Attached by the operator:" at the sender's own, "Attached by <name>:" at
   * another operator's, each with its own computer's folder in the path. By
   * the text whole, a room message with a file was drawn twice (0.19.12).
   */
  function meetSaid(t) {
    const { text, files } = splitAttached(spokenText(t));
    return [meetSquash(text), ...files.map((f) => f.path.split(/[\\/]/).slice(-2).join('/'))].join('\n');
  }

  /**
   * Where a message from the room stands on one desk, read off what that
   * desk wrote — never off the room's own send (CLAUDE.md: a delivery is what
   * the window recorded). `e` is the desk's entry, the shape nudgePlan makes
   * (its `base` is the desk's newest turn when it was sent); `turns` the
   * desk's turns as the room holds them; `delivery` the desk's note.
   *
   *   line     — the board took it; the host has not typed it yet
   *   queued   — the window has it and reads it at its next step (sticky
   *              until the turn arrives: the note goes before the turn does)
   *   recorded — the desk's own user turn for it (`turn`)
   *   done     — a command's receipt, in the window's words
   *   refused  — the board would not take it, in the board's words
   *   failed   — an error turn came first (the panel's settle() rule, with
   *              its known limit: an error turn names no message)
   */
  function meetingEntry(e, text, turns, delivery) {
    const words = meetSquash(text);
    // A command's receipt can come in two parts: /compact says "compacting"
    // as it starts and "Compacted" when it ends (host/desk.js). The room
    // keeps following the desk's receipt for it, or it read "compacting"
    // two days on (costmo, 2026-11-27).
    if (e.state === 'done') {
      return delivery?.state === 'done' && delivery.said && delivery.said !== e.words && meetSquash(delivery.text).includes(words)
        ? { ...e, words: delivery.said } : e;
    }
    if (!['line', 'queued'].includes(e.state)) return e;
    const sorted = [...(turns ?? [])].sort((a, b) => a.id - b.id);
    const cmd = meetingCommandOf(words);
    for (const t of sorted) {
      if (t.id <= (e.base ?? 0)) continue;
      if (t.role === 'user' && meetSquash(t.text).includes(words)) return { ...e, state: 'recorded', turn: t.id };
      // A slash command Claude Code runs itself writes no user turn, only
      // its own record of the command, which the relay files as a `context`
      // turn labelled `command-name` (desktop-dev's walk of 0.16.2: /clear's
      // is on the new conversation, `<command-name>/clear</command-name>…`).
      // That record is the desk's receipt: the message settles on it, and it
      // is folded under the message (`turn`) rather than drawn as a raw line.
      // Without it the room read "not recorded — send again" on the first
      // desk and "in line" for ever on the rest.
      if (cmd && t.role === 'context' && t.tool_name === 'command-name' && meetingCommandOf(meetCommandRecord(t.text)) === cmd) {
        return { ...e, state: 'done', words: MEET_COMMAND_DONE[cmd] ?? `${cmd} — done`, turn: t.id, at: t.id };
      }
      if (t.role === 'error') return { ...e, state: 'failed', words: t.text || 'the host could not deliver it', at: t.id };
    }
    if (delivery && meetSquash(delivery.text).includes(words)) {
      // A command's receipt is no turn of the desk's, so `at` is where the
      // desk's conversation stood when it came: the room's place for it
      // (meetingItems), or it would stand last for ever.
      if (delivery.state === 'done') return { ...e, state: 'done', words: delivery.said || 'done', at: Math.max(e.base ?? 0, sorted.at(-1)?.id ?? 0) };
      return { ...e, state: 'queued', note: delivery };
    }
    return e;
  }

  /** The slash command a message is, lowercased (`/clear`), or null for words. */
  function meetingCommandOf(words) {
    const m = /^\/([A-Za-z][\w:-]*)(?:\s|$)/.exec(String(words ?? '').trim());
    return m ? `/${m[1].toLowerCase()}` : null;
  }

  /** The command a `command-name` record names: `<command-name>/clear</command-name>…` → "/clear". */
  function meetCommandRecord(text) {
    const m = /<command-name>\s*([^<]*?)\s*<\/command-name>/.exec(String(text ?? ''));
    return m ? m[1] : '';
  }

  /** What the room says under a command a desk ran, where saying "done" alone would hide what happened. */
  const MEET_COMMAND_DONE = { '/clear': 'cleared — a new conversation' };

  /**
   * One desk's word under a room message. While it is in its host's line it
   * waits on facts (bulkWait, the bulk nudge's rule: a desk behind others
   * can wait well past 30 s with nothing wrong), and only once nothing holds
   * it does the silence clock run.
   */
  function meetingEntryWord(e, entries, opening, sentAt, now, grace) {
    if (e.state === 'refused') return { text: `not sent — ${e.words}`, kind: 'bad' };
    if (e.state === 'failed') return { text: `not delivered — ${e.words}`, kind: 'bad' };
    if (e.state === 'recorded') return { text: 'delivered', kind: 'ok' };
    if (e.state === 'done') return { text: e.words || 'done', kind: 'ok' };
    if (e.state === 'queued') return { text: deliveryNote(e.note), kind: 'wait' };
    const wait = bulkWait(entries, e.agent, opening);
    if (wait?.hold) return { text: wait.note, kind: 'wait' };
    // `fileAt`: held while its desk's note says a file is still coming (fileWaitAt).
    const since = Math.max(sentAt ?? 0, wait?.since ?? 0, e.fileAt ?? 0);
    return now - since > grace ? { text: 'not recorded — send again', kind: 'bad' } : { text: 'sending…', kind: 'wait' };
  }

  /**
   * How a room message still on its way is drawn, from its desks' words
   * (the designer's rule, OR-214; the first that fits): a desk holds it,
   * solid (` queued`); a desk is still being sent it or waits in line, the
   * plain dashed look (``); every desk's word is bad and one was not
   * recorded, dashed red (` stale`); every desk refused or failed, solid red
   * (` failed`). Once one desk has it the message is delivered and this is
   * not asked.
   */
  function meetingSendLook(entries, words) {
    if (entries.some((e) => e.state === 'queued')) return ' queued';
    if (words.some((w) => w.kind !== 'bad')) return '';
    return entries.some((e) => e.state !== 'refused' && e.state !== 'failed') ? ' stale' : ' failed';
  }

  /**
   * The room's transcript, in order: every participant's turns from when it
   * joined, the room's own messages, and its notes (who joined, who left,
   * who could not be reopened, and why).
   *
   * A message the room sent is one item, however many desks recorded it:
   * each recipient's user turn for it is folded into it (an entry's `turn`)
   * and never drawn again, so three desks do not show the operator's words
   * three times. Its place is its first recorded turn. One that settled
   * with no user turn on any desk (a command's receipt, `/compact`, `/btw`;
   * a failure; a refusal) stands where it settled (each entry's `at`, else
   * the turn it was sent after): it used to stand at the end for good, under
   * everything said after it (costmo, 2026-11-27). Until it is recorded or
   * settled it stands at the end, the way the panel's pending bubbles do.
   * A user turn the room did not send — typed into a window, a nudge struck
   * on the floor, a send whose record a reload lost — is folded with the
   * same words on other desks within `groupMs`, and drawn once.
   *
   * `parts` are { agent, turns } for everyone who has been in the room,
   * removed participants included: what they said while here stays.
   */
  // The board's meeting-room and lead notices are the agents' copies of what
  // the room says to the person once: ids, tool names and "This note needs
  // no reply" (0.19.11, #14333, the probe line's family). They stay the
  // agent's turns, filed and served (/api/floor/turns), and are drawn in
  // neither a desk's chat nor a room.
  function agentsOnly(t) {
    return t?.role === 'context' && (t.tool_name === 'meeting-room' || t.tool_name === 'meeting-lead' || t.tool_name === 'other-sessions');
  }
  function meetingItems(parts, sends, notes, groupMs = MEET_GROUP_MS) {
    const items = [];
    const used = new Set();
    for (const s of sends ?? []) {
      const hits = s.entries.filter((e) => e.turn).map((e) => e.turn);
      for (const e of s.entries) if (e.turn) used.add(`${e.agent}|${e.turn}`);
      const settled = s.entries.length && s.entries.every((e) => ['done', 'failed', 'refused'].includes(e.state));
      const order = hits.length ? Math.min(...hits)
        // An entry refused, before it was sent or by the board at the send,
        // has no place of its own, and a desk with no turn served has 0:
        // each then takes the send's (`after`, meetingAfter), everything in
        // the room when it was sent. One such entry used to pull the whole
        // message to the top of the room, or to the last thing its desk had
        // said, above all that was said since (OR-240, 0.20.6 too).
        : settled ? Math.min(...s.entries.map((e) => e.at ?? (e.state === 'refused' ? s.after ?? e.base : e.base || s.after) ?? 0)) + 0.25
          : Infinity;
      items.push({ key: `send:${s.seq}`, kind: 'send', send: s, order, tie: s.seq });
    }
    const loose = [];
    for (const p of parts ?? []) {
      for (const t of p.turns ?? []) {
        if (used.has(`${p.agent}|${t.id}`)) continue;
        // The board's notices to each desk (0.17.14, and the room's own since
        // 0.19.11) are the agents' copies of what the room's own note says
        // once: drawn here they put ids and a tool name in front of the
        // operator three times a change (site-designer's review of PATCH A).
        if (agentsOnly(t)) continue;
        if (t.role === 'user' && t.nudge !== 'autopilot') loose.push({ agent: p.agent, t });
        else items.push({ key: `t:${t.id}`, kind: 'turn', agent: p.agent, turn: t, order: t.id, tie: 0 });
      }
    }
    const groups = [];
    for (const u of loose.sort((a, b) => a.t.id - b.t.id)) {
      // By what was said, without the "From <name>:" line: a copy on another
      // operator's desk has that line in its text since 0.19.11 and the
      // sender's own desk's copy has none, so by the text one room message
      // was drawn twice wherever a room held desks of two operators (QA's
      // 0.19.11 round, fix 2).
      const words = meetSaid(u.t);
      const at = Date.parse(u.t.created_at ?? '') || 0;
      const g = groups.find((x) => x.words === words && !x.agents.includes(u.agent) && Math.abs(at - x.at) <= groupMs);
      if (g) { g.agents.push(u.agent); g.turns.push(u.t); } else groups.push({ words, at, agents: [u.agent], turns: [u.t] });
    }
    for (const g of groups) {
      items.push({ key: `u:${g.turns[0].id}`, kind: 'user', agents: g.agents, turn: g.turns[0], turns: g.turns, order: g.turns[0].id, tie: 0 });
    }
    for (const n of notes ?? []) items.push({ key: `n:${n.seq}`, kind: 'note', note: n, order: n.after + 0.5, tie: n.seq });
    return items.sort((a, b) => a.order - b.order || a.tie - b.tie);
  }

  /**
   * The transcript with some desks' conversations put away (costmo,
   * 2026-11-14: a click on a participant's box, outside its buttons, hides
   * or shows that desk's part). `hidden` is a Set of agents. A desk's
   * conversation is what it said and what was said to it:
   *
   *   its own turns      — gone while it is hidden
   *   a message to desks — gone only when every desk it went to is hidden;
   *                        one still shown keeps it, drawn whole, with each
   *                        desk's delivery under it as before
   *   the room's notes   — always here: who joined, who left and what could
   *                        not be done are about the room, not one desk
   *
   * It filters the list meetingItems made and reorders nothing, so a desk
   * shown again has every turn back where it was said.
   */
  function meetingShown(items, hidden) {
    if (!hidden?.size) return items;
    const shown = (agent) => !hidden.has(agent);
    return items.filter((it) => {
      if (it.kind === 'turn') return shown(it.agent);
      if (it.kind === 'user') return it.agents.some(shown);
      if (it.kind === 'send') return !it.send.entries.length || it.send.entries.some((e) => shown(e.agent));
      return true;
    });
  }

  /**
   * A click on a participant's box: whose conversations are hidden after it
   * (costmo, 2026-11-29, 0.16.3). It was a plain toggle, so with everyone
   * shown a click on Bo hid Bo, and "only Bo" in a room of four was three
   * clicks on the others: the To chips' first behaviour, which he had
   * already called backwards. So the boxes take the To chips' rule exactly,
   * on who is *shown*, by calling meetingToClick on it:
   *
   *   everyone shown      → only the one clicked (solo)
   *   one shown, clicked  → everyone again
   *   one shown, another  → that one is shown too
   *   some shown, not all → the one clicked is toggled
   *
   * `inRoom` is who is in the room now, `hidden` the Set the page keeps
   * (m.hide), and the answer is a new Set. Nothing here reaches "every
   * conversation hidden": the last shown box gives everyone back.
   */
  function meetingShowClick(inRoom, hidden, agent) {
    const live = inRoom.filter((a) => !hidden?.has(a));
    const shown = live.length === inRoom.length ? null : new Set(live);
    const next = meetingToClick(inRoom, shown, agent);
    return new Set(next ? inRoom.filter((a) => !next.has(a)) : []);
  }

  /**
   * Whose conversations are hidden once `agent` has left the room; `inRoom`
   * is who is still in it. The desk that left is shown again (what it said
   * stays, and it has no box left to click), and a room whose every box
   * would now be off shows everyone: the solo desk leaving is not a choice
   * to hide the rest.
   */
  function meetingShowLeft(inRoom, hidden, agent) {
    const now = new Set([...(hidden ?? [])].filter((a) => a !== agent));
    return inRoom.length && inRoom.every((a) => now.has(a)) ? new Set() : now;
  }

  /** What a click on that box will do, for its tooltip: read off meetingShowClick, so the two cannot disagree. */
  function meetingShowTitle(inRoom, hidden, agent, name) {
    const next = meetingShowClick(inRoom, hidden, agent);
    const before = inRoom.filter((a) => !hidden?.has(a)).length;
    if (!next.size && hidden?.has(agent)) return `Click to show ${name}'s part of the conversation too, where it was said.`;
    if (!next.size) return before === inRoom.length ? `Everyone's part of the conversation is shown.` : `Click to show everyone's part of the conversation again.`;
    if (before === inRoom.length) return `Click to show only ${name}'s part of the conversation. The others' messages still arrive; click ${name} again to show everyone.`;
    return next.has(agent) ? `Click to hide ${name}'s part of the conversation. Its messages still arrive.` : `Click to show ${name}'s part of the conversation too, where it was said.`;
  }

  /**
   * The line under the box when somebody who will hear the message is hidden:
   * its reply would arrive unseen. One agent is named and two or more are a
   * number (Jira OR-231; costmo, 2026-12-29): the names are on the boxes
   * above, each with its HIDDEN tag.
   */
  function meetingHiddenNote(to, hidden, nameOf) {
    const out = (to ?? []).filter((a) => hidden?.has(a));
    return !out.length ? '' : out.length === 1 ? `${nameOf(out[0])}'s replies hidden` : `${out.length} replies hidden`;
  }

  /**
   * The line under a room's message box. It speaks only when it says
   * something the window does not already show (costmo, 2026-12-29, by
   * dialog; Jira OR-231): who the chips choose is lit on the chips, so that
   * is not said. What is said: names at the start of the box, which outrank
   * the chips for that one message; a name that is nobody here; and a reply
   * that will arrive hidden. One agent is named, two or more are a number.
   * `named` is meetingMentions' answer, `to` who the chips choose. Names
   * that come to the whole room (`room` desks: "@everyone", or each one
   * written out) are not "only" anybody: "Only 3 hear this" in a room of
   * three read as a narrowing that was not one.
   */
  function meetingHint(named, to, hidden, nameOf, room = Infinity) {
    if (named.unknown.length) return `Nobody here is called @${named.unknown.join(', @')}`;
    const note = meetingHiddenNote(named.to ?? to, hidden, nameOf);
    if (!named.to || named.to.length >= room) return note;
    const only = named.to.length === 1 ? `Only ${nameOf(named.to[0])} hears this` : `Only ${named.to.length} hear this`;
    return note ? `${only}. ${note}` : only;
  }

  /** A room's message box says who the message goes to: one by name, more as a number, as the line under it does. */
  function meetingPlaceholder(to, everyone, nameOf) {
    return !to.length ? 'Choose who hears this…' : everyone ? 'Message everyone…' : to.length === 1 ? `Message ${nameOf(to[0])}…` : `Message ${to.length} agents…`;
  }

  /**
   * What a room says when the reopen route refuses a participant's Resume.
   * A job running and a question standing are each said as what to do next
   * (site-designer, 9639): the press that works is Resume again, once the job
   * is done or the question answered, and "was not reopened:" in front of
   * that read as a failure. Every other refusal keeps the route's words.
   */
  function meetingReopenRefusal(persona, err) {
    if (err?.code === 'waiting') return `${persona} has a job running. Press Resume when it's done.`;
    if (err?.code === 'asking') return `${persona} is waiting for you. Answer its question, then press Resume.`;
    // P11 (0.19.8): the route's own sentence names the agent again and says
    // "resume this conversation"; the room's button is Resume.
    if (err?.code === 'working') return `${persona} is working. Press Resume when it finishes.`;
    return `${persona} was not reopened: ${err?.message ?? err}`;
  }

  /**
   * What Resume does with each participant of a room as it ended
   * (`room.participants`, as the board recorded them), against the floor
   * now. `act`:
   *
   *   join   — on that conversation already, or none was recorded for it
   *   reopen — reopened on `session_id`, the way the Sessions picker does it
   *   skip   — not opened, and `why` says so; the rest open anyway
   *
   * The issue's four cases are here: a desk that has left (its binding
   * gone), that has moved floors (its folder on its host, bound under the
   * same agent on another floor — deskFate's test), whose window is busy
   * (refused by the reopen route itself, in its words: see reopenPart),
   * and whose conversation is gone (the host's list of them, asked first).
   * Two more fall out of the floor as it is: a desk out in another window,
   * and a desk nothing can reach — no host, a host offline, an editor
   * holding it. A skip whose reason may pass carries `keep`, and the desk
   * stays in the room's record, absent, for the next Resume.
   */
  function meetingResumePlan(room, channels, outKeys) {
    const all = channels ?? [];
    return (room?.participants ?? []).map((p) => {
      const c = all.find((x) => x.channel === room.channel);
      const d = c?.desks?.find((x) => x.agent === p.agent) ?? null;
      const who = d?.persona ?? p.persona ?? p.agent;
      // `keep`: a reason that may pass, so the desk stays in the room's
      // record for the next Resume (see absentKept in src/floor.js).
      const skip = (why, keep = false) => ({ agent: p.agent, persona: who, act: 'skip', why, keep });
      // A second session of an agent (`base`), closed when the room ended
      // (costmo: "Close it"): Resume makes it again beside the agent's desk,
      // under the name it had, on the conversation it was on.
      if (p.base && (!d || !d.hosted)) {
        const b = c?.desks?.find((x) => x.agent === p.base) ?? null;
        if (!b?.hosted) return skip(`${who} was a second session of ${p.base}, which has no desk on ${room.channel} now.`);
        if (!b.hosted.live) return skip(`${who} is a second session of ${p.base}, whose host (${b.hosted.host}) is offline.`, true);
        return { agent: p.agent, persona: b.persona ?? who, act: 'twin', base: p.base, session_id: p.session_id ?? null };
      }
      if (!d || !d.hosted) {
        const mem = p.host && p.window ? p : null;
        for (const o of mem ? all : []) {
          if (o.channel === room.channel) continue;
          const t = o.desks?.find((x) => x.agent === p.agent && x.hosted?.host === mem.host && x.hosted?.window === mem.window);
          if (t) return { ...skip(`${t.persona ?? who} has moved to ${o.channel}. A meeting room is one floor's desks.`), persona: t.persona ?? who };
        }
        if (!d) return skip(`${who} is no longer on ${room.channel}.`);
        return skip(mem ? `${who} has left its desk: nothing binds it to a folder now.` : `No host on this board runs ${who}'s folder, so its conversation cannot be reopened.`);
      }
      if (outKeys?.has(`${room.channel}|${p.agent}`)) return skip(`${who} is in a window already — its own, or another meeting room.`, true);
      if (!d.hosted.live) return skip(`${who}'s host (${d.hosted.host}) is offline.`, true);
      if (d.hosted.held === 'editor') return skip(`${who}'s conversation is open in another app. One app holds a conversation at a time.`, true);
      const now = d.hosted.session_id ?? null;
      // On it, and staying: a reopen still on its way (the wrong meeting
      // reopened and ended a moment ago) is about to take it off again, so
      // it is asked for like any other, behind that one (0.19.9, P6; the
      // board's resumePlan does the same for a phone).
      const behind = !!d.hosted.reopening;
      if (!p.session_id || (now === p.session_id && !behind)) return { agent: p.agent, persona: who, act: 'join', session_id: now };
      return { agent: p.agent, persona: who, act: 'reopen', session_id: p.session_id, from: now, ...(behind ? { behind } : {}) };
    });
  }

  /**
   * Where a Resume's reopen stands (0.19.9, P6). `settled` once the desk's
   * host has owed it no reopen for `settleMs`, or at once when it was not
   * behind another; `back` when it is then on the conversation asked for.
   * Before that, where it is may be the earlier reopen's doing. Moves
   * `r.quietAt`.
   */
  function reopenStands(r, hosted, now, settleMs) {
    if (hosted?.reopening) r.quietAt = null; else r.quietAt ??= now;
    const settled = !r.behind || now - r.quietAt >= settleMs;
    return { settled, back: settled && (hosted?.session_id ?? null) === r.sessionId };
  }

  /* ---------- auto-nudge: what the page decides ---------- */
  /**
   * Auto-nudge on the page (issue #71; site-designer's brief v0.2; contract
   * board.autopilot). The rule every surface follows: the bell is the
   * nudge, and auto-nudge is the bell ringing itself. So nothing new stands
   * on a desk: its bell is drawn in a ring while the board nudges it, the
   * ring is four caution dashes while that is paused, and the switch is
   * where an agent, a team or a meeting keeps its options (the nameplate
   * card, the room's header, the meeting's bar), the last two opening one
   * list. The name an operator reads is "Autopilot" (costmo, 2026-12-02,
   * over the brief's "Auto-nudge": the control, everywhere it is named); a
   * nudge it sent is still "Auto-nudged <name>" in a conversation. Never
   * "loop".
   *
   * Autopilot changes nobody's "needs a nudge" (0.17.3, costmo: "The
   * autopilot status should also not change the 'Needs you' status. If an
   * agent is nudgeable, the operator should have a path to nudge ahead of
   * 'schedule'"). 0.17.2 left an agent the board was nudging out of every
   * count (deskNudgeable, the app's orchAttention, a meeting's Nudge all);
   * it is counted and pressed like any other now.
   */
  const autoActive = (d) => !!d?.autopilot?.on && !d.autopilot.paused;
  const autoPeriodWords = (s) => (s >= 3600 ? (s === 3600 ? '1 hour' : `${s / 3600} hours`) : `${Math.round(s / 60)} min`);
  /** A pause in words, composed from its code and count; the board's sentence for a code this page does not know. */
  function autoPausedWords(p) {
    if (p?.code === 'stale') return `Paused. Nudged ${p.count} times about the same work and nothing changed.`;
    if (p?.code === 'runaway') return `Paused after ${p.count} nudges without you.`;
    if (p?.code === 'away') return `Paused. You were away for ${p.count} hour${p.count === 1 ? '' : 's'}.`;
    return p?.reason ?? 'Paused.';
  }
  /** An agent's state line: null when off, {paused} or {period, rest}. `at`: how a time is said. */
  function autoLine(a, at = (t) => t) {
    if (!a?.on) return null;
    if (a.paused) return { paused: autoPausedWords(a.paused) };
    return { period: autoPeriodWords(a.period), rest: a.last_at ? `nudged ${at(a.last_at)}` : 'nothing sent yet' };
  }
  /** The same, as one sentence for a hover. */
  function autoTitle(a, at = (t) => t) {
    const l = autoLine(a, at);
    if (!l) return '';
    return l.paused ? `Autopilot: ${l.paused}` : `Autopilot on · at most every ${l.period} · ${a.last_at ? `last ${l.rest}` : l.rest}`;
  }
  /**
   * A team's or a meeting's control: "" when none is on, "3 of 6" when some
   * are, and "1 paused" while any is paused. The paused form is the short
   * one on purpose (site-designer, on the first shots): the whole of "5 of
   * 5 · 1 paused" ran into a three-desk storey's stats, and a pause said by
   * colour and hover alone is a pause unsaid. The count is in the list.
   */
  function autoCount(on, paused, of) {
    if (paused) return `${paused} paused`;
    return on ? `${on} of ${of}` : '';
  }
  /**
   * The list's rows, from the desks in scope: this viewer's own hosted
   * agents first, as drawn, then the ones it cannot switch, each with why
   * (brief L5). And what the Everyone switch reads.
   */
  function autoRows(desks) {
    const rows = (desks ?? []).map((d) => ({
      d,
      why: d.mine === false ? 'Only this agent’s own operator can switch its Autopilot' : !d.hosted ? 'No computer on this board runs this agent' : null,
    }));
    const can = rows.filter((r) => !r.why);
    const on = can.filter((r) => r.d.autopilot?.on).length;
    return {
      rows: [...can, ...rows.filter((r) => r.why)],
      can: can.length,
      everyone: !can.length || !on ? 'off' : on === can.length ? 'on' : 'mixed',
      paused: can.filter((r) => r.d.autopilot?.paused).length,
    };
  }
  /**
   * What a press on Everyone asks for, from what the switch read before it
   * (autoRows' `everyone`). Only all-off turns everyone on; mixed and all-on
   * turn everyone off (costmo, 2026-12-02, by dialog, QA's review of #75 F1).
   * A checkbox's own toggle took mixed to on, so with "2 of 6" showing, the
   * one control in reach for "stop it" switched four more agents on. The
   * switch is the one-click stop-all of issue #71.
   */
  const autoEveryonePress = (everyone) => everyone === 'off';
  /* ---------- /auto-nudge: what the page decides ---------- */

  /**
   * What is waiting on the board for a desk, which is what a nudge is for:
   * its unread messages and the open tasks assigned to it that nobody has
   * claimed (`board.unread` and `board.assigned_open`, the floor's ✉ and ☰
   * pills). A task it has claimed is work it already knows about.
   */
  const nudgeWaiting = (d) => (d?.board?.unread ?? 0) + (d?.board?.assigned_open ?? 0);

  /**
   * The room's Nudge button: the word typed into the desks the To chips
   * choose **that have something waiting**, in nudgePlan's order, the way a
   * selecting room's Nudge does it (costmo, 2026-11-16). It used to nudge
   * every desk chosen, so a room where one agent had mail sent all of them
   * off to check in. The desks it will nudge are `agents`, which is what
   * the click sends to.
   *
   * Its label is "Nudge all (x)", or the name when the chips narrow it to
   * one, where x is everything waiting for those desks: unread messages plus
   * unclaimed tasks (his pick, over unread alone: the number is then never
   * missing while a nudge is needed). No count when nothing is waiting, and
   * the button is then dimmed and says why (his pick, over nudging everyone
   * anyway). The bell on a desk's box still nudges that one desk on
   * purpose, waiting or not. Desks with something waiting that cannot be
   * nudged are named on hover with the board's reason.
   *
   * Narrowed to several it is "Nudge 2": one number, the agents the press
   * will nudge (`plan.send.length`), in place of their names and of that
   * count (costmo, 2026-12-29, by dialog; Jira OR-231: the names were under
   * chips that already show them). "Nudge", dimmed, when it would nudge
   * none. The hover still names each agent, what waits for it, and why one
   * cannot be nudged. Who is nudged is as it was.
   */
  function meetingNudgeChip(desks, everyone) {
    // An agent on Autopilot is still Nudge all's (costmo, 2026-12-02, the
    // 0.17.3 list: "When autopilot is on, I want for the nudge all button to
    // still function so that the operator can nudge without waiting"). The
    // board nudges it at most every interval; a press is the operator asking
    // for it now. It is left out of what *needs* a nudge (deskNudgeable, the
    // app's bell and badges, Needs you), not out of what a press sends.
    const waiting = desks.filter((d) => nudgeWaiting(d) > 0);
    const plan = nudgePlan(waiting);
    const n = waiting.reduce((sum, d) => sum + nudgeWaiting(d), 0);
    const several = !everyone && desks.length > 1;
    const who = everyone && desks.length > 1 ? 'all' : desks.map((d) => d.persona).join(', ');
    const what = (d) => [
      d.board?.unread ? plural(d.board.unread, 'unread message') : null,
      d.board?.assigned_open ? plural(d.board.assigned_open, 'unclaimed task') : null,
    ].filter(Boolean).join(', ');
    // The label is two parts so the page can cut the name and keep the
    // count (costmo, 2026-11-22: "Nudge Coordinator, Orchestratinator
    // Desktop Dev (4)" wrapped onto a second line). `text` is both, whole.
    const label = several ? 'Nudge' : `Nudge ${who || 'nobody'}`;
    const count = several ? (plan.send.length ? ` ${plan.send.length}` : '') : n ? ` (${n})` : '';
    return {
      text: `${label}${count}`,
      label,
      count,
      title: [
        !waiting.length
          ? 'Nobody chosen has anything waiting on the board: no unread messages and no unclaimed tasks. The bell on a desk’s box nudges that one desk anyway.'
          : plan.send.length
            ? `Types “nudge” into ${plural(plan.send.length, 'desk')} with something waiting: each goes and reads it on the board.${waiting.length < desks.length ? ' The others have nothing waiting and are left alone.' : ''}`
            : 'Nobody with something waiting can be nudged.',
        ...waiting.map((d) => `${d.persona}: ${what(d)}`),
        ...plan.blocked.map((b) => `Can't nudge ${b.persona}: ${b.reason}`),
      ].join('\n'),
      disabled: !plan.send.length,
      waiting: n > 0,
      agents: waiting.map((d) => d.agent),
    };
  }

  /**
   * Narrowing by name (costmo: chips plus @name, the mentions stripped). A
   * message that starts with `@bo @cy` (spaces or commas between) goes to
   * those desks, and they receive the words after the names. A name is the
   * agent id or the persona, any case; `@everyone` and `@all` are the whole
   * room. Only the names at the start count, so an `@` later in a sentence
   * is the operator's words. `to` is null when the message names nobody (the
   * chips decide), and `unknown` lists names that are nobody in the room —
   * the page refuses those rather than guess.
   */
  function meetingMentions(text, parts) {
    const all = String(text ?? '');
    const names = [];
    let rest = all;
    for (let m = /^\s*@([^\s,@]+)[\s,]*/.exec(rest); m; m = /^\s*@([^\s,@]+)[\s,]*/.exec(rest)) {
      names.push(m[1]);
      rest = rest.slice(m[0].length);
    }
    if (!names.length) return { to: null, text: all, unknown: [] };
    const whole = names.some((n) => /^(everyone|all)$/i.test(n));
    const find = (n) => parts.find((p) => p.agent.toLowerCase() === n.toLowerCase() || String(p.persona ?? '').toLowerCase() === n.toLowerCase())?.agent ?? null;
    const unknown = names.filter((n) => !/^(everyone|all)$/i.test(n) && !find(n));
    const to = whole ? parts.map((p) => p.agent) : [...new Set(names.map(find).filter(Boolean))];
    return { to, text: rest, unknown };
  }

  /**
   * Who a room message goes to: everyone in the room, or the ones the chips
   * choose. A choice stays until the operator changes it or the window is
   * reloaded (costmo, 2026-11-14); it used to go back to everyone after
   * each send (#44 Decided 2), and a run of messages to one desk was a
   * click before every one. It lives on the page only: a reload, or the
   * room opened again, starts at everyone.
   */
  const meetingTo = (inRoom, chosen) => (chosen ? inRoom.filter((a) => chosen.has(a)) : [...inRoom]);

  /**
   * The room's choices kept across a reload nobody asked for (0.19.3): the
   * page reloads itself when its board comes back as another build (app.js,
   * reloadsForBuild), and a room somebody had set to one desk would have
   * come back sending to everyone with nobody having touched it. Their own
   * reload still starts at everyone, as above: only floorCarry writes this,
   * in this window's own storage, and it is read once.
   */
  const CARRY_KEY = 'orch.meeting.carry';
  function takeCarried(id, inRoom) {
    let c = null;
    try { c = JSON.parse(sessionStorage.getItem(CARRY_KEY)); sessionStorage.removeItem(CARRY_KEY); } catch { return null; }
    if (!c || c.id !== id || Date.now() - c.at > 120_000) return null;
    const here = (list) => (Array.isArray(list) ? list.filter((a) => inRoom.includes(a)) : []);
    const to = here(c.to);
    const hide = here(c.hide);
    return { to: to.length && to.length < inRoom.length ? new Set(to) : null, hide: new Set(hide.length < inRoom.length ? hide : []) };
  }

  /**
   * A click on a participant's To chip: who hears the room's messages after it
   * (costmo, 2026-11-14). Null is everyone. The chips were plain toggles, so
   * the first click on a name, with everyone lit, took that one desk *out*,
   * and reaching "only Bo" in a room of four was three clicks on the others.
   * He read that as backwards: a click on a name means that desk. So:
   *
   *   everyone lit        → only the one clicked (solo)
   *   one lit, clicked    → everyone again
   *   one lit, another    → that one is added
   *   some lit, not all   → the one clicked is toggled
   *
   * Nothing here reaches "nobody": the last lit chip gives everyone back
   * rather than going dark. A room can still stand at nobody when the one
   * desk chosen leaves it, and a click then adds the desk clicked.
   */
  function meetingToClick(inRoom, chosen, agent) {
    if (!inRoom.includes(agent)) return chosen ?? null;
    const now = new Set(meetingTo(inRoom, chosen));
    if (now.size === inRoom.length) { now.clear(); now.add(agent); }
    else if (now.size === 1 && now.has(agent)) return null;
    else if (now.has(agent)) now.delete(agent);
    else now.add(agent);
    return now.size === inRoom.length ? null : now;
  }

  /**
   * The To choice once a desk has left the room; `inRoom` is who is still
   * in it (QA, PR #55 finding 2). The desk is taken out of the choice, and a
   * choice that now names every desk left is everyone, stored as everyone.
   *
   * It used to be kept as the list. Narrowed to Bo with the others then
   * removed, Bo was the whole room: the chips lit "everyone" and the hint
   * said everyone hears, because both are drawn from who is lit, while the
   * stored choice was still "Bo". So a desk added next was not lit and the
   * next message skipped it, in a room that had just said everyone hears.
   * The rule that a desk added to a narrowed room is not lit stands: this
   * room no longer reads as narrowed, so it is not. meetingToClick already
   * reads a list naming the whole room as everyone; this is the same rule
   * at the other place the room changes under a choice.
   *
   * A choice left naming nobody (the one desk chosen left, others remain)
   * stays at nobody, as before: the room then says "Choose who hears this".
   */
  function meetingToLeft(inRoom, chosen) {
    if (!chosen) return null;
    const now = new Set(inRoom.filter((a) => chosen.has(a)));
    return now.size === inRoom.length ? null : now;
  }

  /** What a click on that chip will do, for its tooltip: read off meetingToClick, so the two cannot disagree. */
  function meetingToTitle(inRoom, chosen, agent, name) {
    const lit = meetingTo(inRoom, chosen);
    const next = meetingToClick(inRoom, chosen, agent);
    if (!next) return lit.length === inRoom.length ? `${name} hears your messages` : 'Everyone hears your messages';
    if (lit.length === inRoom.length) return `Only ${name} hears your messages`;
    return next.has(agent) ? `${name} hears your messages too` : `Leave ${name} out of your messages`;
  }

  /** The line over a room message: who it went to, by name. Everyone, while it was everyone in the room. */
  function meetingToLine(to, everyone, nameOf) {
    if (!to.length) return 'nobody';
    if (everyone && to.length > 1) return `everyone (${to.map(nameOf).join(', ')})`;
    return to.map(nameOf).join(', ');
  }

  /* ---------- meeting rooms: the decisions end ---------- */

  /* ---------- window attention: what the page decides ---------- */
  // costmo, 2026-11-19: the desktop app pulses a tab or window blue when it
  // has desks waiting for a nudge, amber when one is asking the operator
  // something (amber wins), badges the count, colours its tray bell and
  // badges the Dock from the whole board, and offers "nudge all" per window.
  // The app draws all of that; what a window *has* is the page's, because
  // only the page knows which desks it shows. Read by the app's main process
  // through window.orchAttention (contract orchestratinator.consumed,
  // dashboard.attention): the board's pages have no preload, on purpose, so
  // main asks with executeJavaScript and long-polls on next().
  //
  // Pure, and lifted into test/floor.mjs with the meeting rooms' section
  // (it uses nudgeWaiting from there) by this marker and its end twin.

  /**
   * A desk asking the operator something the floor shows as a prompt: a
   * permission menu, a question form (also a permission_request, as the hook
   * files it), or a startup question before a session exists. An error turn
   * raises `awaiting_kind: 'error'` too, and is not a prompt: nothing waits
   * on an answer. `live` as the board counts "need you" (buildFloor). And
   * a desk whose host's Claude Code is signed out (`signin`, src/floor.js):
   * nothing it is asked can be answered until the operator presses its Sign
   * in, so the tab pulses for it as for a question (costmo, 2026-11-19: the
   * pulse is for anything waiting on him).
   */
  // Only what this viewer can answer (0.17.5; site-designer: "Something
  // they can't act on mustn't call them"): the board's `answerable`, else,
  // from a board before it, whose desk it is.
  const deskAsking = (d) => !!d?.live && (typeof d.permission?.answerable === 'boolean' ? d.permission.answerable : d.mine !== false)
    && (/^permission_/.test(d.session?.awaiting_kind ?? '') || !!d.signin);

  /**
   * A desk a "nudge all" sends to, which is what a pending nudge is: something
   * waiting for it on the board (unread messages plus unclaimed tasks, the
   * meeting room's rule, nudgeWaiting) and the board's verdict that it can be
   * nudged (`nudge.ok`, the bell's). A desk with mail whose host is offline is
   * not counted: the badge is the number a click would send, nothing more.
   * The board's own `due` (markNudges) is the rule when it is there (0.17.4,
   * QA's C5): it also keeps a just-nudged agent quiet for NUDGE_QUIET_MS,
   * which this page used to count as needing a nudge while the phone and
   * the board's Nudge all did not. A payload without it reads as before.
   */
  const deskNudgeable = (d) => (typeof d?.nudge?.due === 'boolean' ? d.nudge.due : nudgeWaiting(d) > 0 && !!d?.nudge?.ok);

  /**
   * The desks a window shows, as { channel, d }. `scope` is the window's:
   *   { kind: 'floor', floor }        a floor tab (floor null: all floors),
   *                                   over `here`, the floors not put away,
   *                                   every desk on them, a desk out in a
   *                                   popout or a meeting room included;
   *   { kind: 'popout', channel, agent }  its desk;
   *   { kind: 'meeting', channel, agents } its participants.
   * A popout and a room look their desks up in `all`, so one whose floor was
   * put away while it was out still reports.
   *
   * A desk out in a popout or a room is counted by that window *and* by its
   * floor's tab (costmo, 2026-11-19: "If there's a nudge or pending
   * permission/decision prompt, I want for the tab background to have the
   * animated background color effect ... even if the agent is in a room on
   * the floor"). The first cut left such a desk out of the floor tab so a
   * tray list of windows counted it once, and the floor tab then stopped
   * pulsing for exactly the desks he was talking to in a room. A count
   * summed over windows can now hold a desk twice; the board's own count
   * (the bell, the Dock) is unchanged and counts each desk once.
   */
  function attentionDesks({ here, all, scope }) {
    const pick = (chs, keep) => chs.flatMap((c) => (c.desks ?? []).filter((d) => keep(c.channel, d)).map((d) => ({ channel: c.channel, d })));
    if (scope?.kind === 'popout') return pick(all ?? [], (ch, d) => ch === scope.channel && d.agent === scope.agent);
    if (scope?.kind === 'meetings') {
      const set = new Set((scope.meetings ?? []).flatMap((m) => (m.agents ?? []).map((a) => `${m.channel}|${a}`)));
      return pick(all ?? [], (ch, d) => set.has(`${ch}|${d.agent}`));
    }
    if (scope?.kind === 'meeting') {
      const set = new Set(scope.agents ?? []);
      return pick(all ?? [], (ch, d) => ch === scope.channel && set.has(d.agent));
    }
    const floors = (here ?? []).filter((c) => !scope?.floor || c.channel === scope.floor);
    return pick(floors, () => true);
  }

  /** What a list of desks adds up to: how many a nudge all would send to, and whether any is asking. */
  const attentionOf = (list) => ({ nudges: list.filter((x) => deskNudgeable(x.d)).length, asking: list.some((x) => deskAsking(x.d)) });

  /**
   * The report the app reads: this window's, and the whole board's for the
   * tray bell and the Dock (every floor not put away, desks out included,
   * because the bell is about the board, not about windows). Before the
   * first /api/floor answers nothing is known, and it says nothing is
   * pending rather than guess from an empty payload (`read` false).
   */
  function attentionReport({ read, here, all, scope }) {
    if (!read) return { nudges: 0, asking: false, board: { nudges: 0, asking: false } };
    return {
      ...attentionOf(attentionDesks({ here, all, scope })),
      board: attentionOf(attentionDesks({ here, all, scope: { kind: 'floor', floor: null } })),
    };
  }

  /**
   * Who a window's "nudge all" types into, in the order the floor's own bulk
   * Nudge uses (nudgePlan): desks with a window first, then the ones a nudge
   * opens a window for, so a window still coming up keeps only itself
   * waiting. Order within each kept as drawn.
   */
  function attentionNudges(list) {
    const go = list.filter((x) => deskNudgeable(x.d)).map((x) => ({ channel: x.channel, agent: x.d.agent, persona: x.d.persona, opens: !!x.d.nudge?.opens }));
    return [...go.filter((x) => !x.opens), ...go.filter((x) => x.opens)];
  }

  /* ---------- window attention: the decisions end ---------- */

  /* ---------- auto-nudge: the drawing ---------- */

  /** The desks an open list is about: a team's drawn desks, or a meeting's. */
  function autoScopeDesks(scope) {
    const c = floor.channels.find((x) => x.channel === scope.channel);
    if (!c) return [];
    if (scope.agents) return scope.agents.map((a) => c.desks.find((d) => d.agent === a)).filter(Boolean);
    return floorRows(c).drawn;
  }
  // costmo's words (2026-12-02), replacing "…when work is waiting and
  // they're idle. Nothing waiting, nothing sent.": a working agent is nudged
  // too, once, so a correction reaches it before it finishes the wrong thing.
  /*
   * The meeting room's Autopilot button: an airplane (costmo, 2026-12-02, by
   * dialog, from a mock-up of a bell, a rocket and an airplane, each with and
   * without a ring). The bare plane for none, some and all; paused is the
   * plane at two thirds inside the four-dash ring a paused desk wears on the
   * floor, since a plane alone cannot be drawn dashed and still read.
   * Colour is the state (styles.css, .m-auto).
   *
   * The plane's path is Lucide's "plane" icon (https://lucide.dev), under
   * the ISC License:
   *   Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022
   *   as part of Feather (MIT). All other copyright (c) for Lucide are held
   *   by Lucide Contributors 2022.
   *   Permission to use, copy, modify, and/or distribute this software for
   *   any purpose with or without fee is hereby granted, provided that the
   *   above copyright notice and this permission notice appear in all
   *   copies.
   *   THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL
   *   WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED
   *   WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR
   *   BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES
   *   OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,
   *   WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
   *   ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS
   *   SOFTWARE.
   */
  const AUTO_PLANE_PATH = 'M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z';
  const AUTO_PLANE_GLYPH = `<path class="m-autoPlane" d="${AUTO_PLANE_PATH}"/>`
    + `<g class="m-autoPaused"><circle class="m-autoRing" cx="12" cy="12" r="10.6"/><path class="m-autoPlane" transform="translate(12 12) scale(.62) translate(-12 -12)" d="${AUTO_PLANE_PATH}"/></g>`;
  const AUTO_EXPLAIN = 'Keeps your work moving forward by nudging agents when something is waiting for them.';
  const autoFace = (d) => `<svg class="an-face" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="19" fill="var(--surface-2)"/><path d="M8 40a12 13 0 0 1 24 0z" fill="${esc(d.shirt ?? '#888')}"/><circle cx="20" cy="17" r="8" fill="${esc(d.skin ?? '#e8c7a8')}"/><path d="M12 16a8 8 0 0 1 16 0q-8-5-16 0z" fill="${esc(d.hair ?? '#555')}"/></svg>`;
  /** The interval, as the control for it: the platform's own menu (brief L2). */
  function autoPeriodSelect(channel, agent, a) {
    const periods = floor.autopilot?.periods ?? [60, 300, 900, 1800, 3600];
    return `<select class="an-period" data-auto="period" data-channel="${esc(channel)}" data-agent="${esc(agent)}" aria-label="Nudge at most every" title="Nudge at most every">` +
      periods.map((s) => `<option value="${s}"${s === a.period ? ' selected' : ''}>${esc(autoPeriodWords(s))}</option>`).join('') + '</select>';
  }
  function autoLineHtml(channel, d) {
    const l = autoLine(d.autopilot, clock);
    if (!l) return '';
    if (l.paused) return `<span class="an-line an-paused">${esc(l.paused)}</span>`;
    return `<span class="an-line">${autoPeriodSelect(channel, d.agent, d.autopilot)}<span class="an-rest"> · ${esc(l.rest)}</span></span>`;
  }
  function autoListHtml(scope) {
    const desks = autoScopeDesks(scope);
    const { rows, can, everyone, paused } = autoRows(desks);
    const at = `data-channel="${esc(scope.channel)}"`;
    const row = ({ d, why }) => {
      const a = d.autopilot ?? {};
      const ctl = why ? `<input type="checkbox" class="an-sw" disabled ${a.on ? 'checked' : ''} aria-label="Autopilot ${esc(plateName(d))}">`
        : a.paused ? `<button type="button" class="btn an-resume" data-auto="resume" ${at} data-agent="${esc(d.agent)}" data-id="res-${esc(d.agent)}">Resume</button>`
          : `<input type="checkbox" class="an-sw" data-auto="toggle" ${at} data-agent="${esc(d.agent)}" id="an-sw-${esc(d.agent)}" ${a.on ? 'checked' : ''} aria-label="Autopilot ${esc(plateName(d))}">`;
      return `<div class="an-row${why ? ' an-off' : ''}" data-id="row-${esc(d.agent)}">${autoFace(d)}<div class="an-who"><strong>${esc(plateName(d))}</strong>` +
        `${why ? `<span class="an-line">${esc(why)}</span>` : autoLineHtml(scope.channel, d)}</div>${ctl}</div>`;
    };
    return `<div class="an-list" data-scope="${esc(JSON.stringify(scope))}"><h3>Autopilot</h3><p class="muted an-explain">${esc(AUTO_EXPLAIN)}</p>` +
      `<div class="an-row an-everyone"><div class="an-who"><strong>${esc(scope.id != null ? 'Everyone in this meeting' : `Everyone on ${scope.channel}`)}</strong>` +
      (paused ? `<button type="button" class="an-resume-all" data-auto="resume-all" data-id="res-all">Resume ${paused} paused</button>` : '') + '</div>' +
      `<input type="checkbox" class="an-sw" data-auto="everyone" id="an-sw-everyone" data-mixed="${everyone === 'mixed' ? 1 : 0}" data-state="${everyone}" ${everyone === 'on' ? 'checked' : ''}${can ? '' : ' disabled'} aria-label="Autopilot everyone"></div>` +
      `<div class="an-rows">${rows.map(row).join('')}</div>` +
      '<div class="dlg-foot"><button type="button" class="btn primary" data-do="cancel">Done</button></div></div>';
  }
  function drawAutoList() {
    const scope = ui.autoList;
    if (!scope || typeof window.openDialog !== 'function') return;
    const body = document.getElementById('dlg-body');
    const open = document.getElementById('dlg')?.open && body?.querySelector('.an-list');
    if (scope.drawn && !open) { ui.autoList = null; return; }
    // A menu that is open is not redrawn under the pointer.
    if (open && document.activeElement?.matches?.('.an-list select')) return;
    scope.drawn = true;
    const { drawn: _d, ...plain } = scope;
    window.openDialog(autoListHtml(plain), { as: 'auto-nudge' });
    const ev = body?.querySelector('#an-sw-everyone');
    if (ev) ev.indeterminate = ev.dataset.mixed === '1';
  }
  function openAutoList(scope) { ui.autoList = { ...scope }; drawAutoList(); }
  /** One call to the board, then the floor read again so every drawing follows it. */
  async function autoSend(body, sayIn = null) {
    try {
      const r = await post('./api/floor/autopilot', body);
      const bad = (r.results ?? []).find((x) => !x.ok);
      if (bad && sayIn) { sayIn.textContent = bad.error ?? 'Not changed.'; sayIn.hidden = false; }
    } catch (err) {
      if (sayIn) { sayIn.textContent = err.message; sayIn.hidden = false; }
    }
    await tick();
    drawAutoList();
    renderDetails();
  }
  function autoAct(t) {
    const act = t.dataset.auto;
    const list = t.closest('.an-list');
    const err = list?.parentElement?.querySelector('.dlg-err') ?? null;
    if (err) err.hidden = true;
    const scope = list ? JSON.parse(list.dataset.scope) : null;
    const where = scope ? (scope.id != null ? { id: scope.id } : { channel: scope.channel }) : null;
    if (act === 'list') return openAutoList({ channel: t.dataset.channel });
    if (act === 'meeting-list') { const m = ui.meeting; return m ? openAutoList({ channel: m.channel, id: m.id, agents: m.parts.map((x) => x.agent) }) : null; }
    if (act === 'toggle') return autoSend({ channel: t.dataset.channel, agent: t.dataset.agent, on: !!t.checked }, err);
    if (act === 'resume') return autoSend({ channel: t.dataset.channel, agent: t.dataset.agent, on: true }, err);
    if (act === 'period') return autoSend({ channel: t.dataset.channel, agent: t.dataset.agent, period: Number(t.value) }, err);
    if (act === 'everyone' && where) {
      // What the switch read as drawn (data-state), not its box after the
      // click's own toggle, which takes a mixed switch to checked.
      const on = autoEveryonePress(t.dataset.state);
      t.checked = on;
      t.indeterminate = false;
      // And what it reads now, at once: the list is redrawn only after the
      // board answers, and a second press before that read the old state
      // and sent the same thing again (QA, R1 on f735c69).
      t.dataset.state = on ? 'on' : 'off';
      t.dataset.mixed = '0';
      return autoSend({ ...where, on }, err);
    }
    if (act === 'resume-all' && where) return autoSend({ ...where, on: true, paused_only: true }, err);
    return null;
  }
  // Its own listeners, ahead of every other: a control of auto-nudge's is
  // never also a click on the desk, the storey or the card under it.
  document.addEventListener('click', (e) => {
    const t = e.target.closest?.('[data-auto]');
    if (!t || t.dataset.auto === 'period') return;
    e.stopPropagation();
    if (t.disabled) return;
    autoAct(t);
  }, true);
  document.addEventListener('change', (e) => { const t = e.target.closest?.('[data-auto="period"]'); if (t) { t.blur(); autoAct(t); } }, true);
  document.addEventListener('keydown', (e) => {
    const t = e.target.closest?.('svg [data-auto]');
    if (t && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); autoAct(t); }
  }, true);

  /* ---------- popouts: the windows ---------- */

  /*
   * How the windows agree on which desks are out (issue #19). A popout says
   * so on a BroadcastChannel — once it holds its lock, and when a
   * floor asks — and says when it goes. A floor keeps what it hears in
   * `ui.outs` and nowhere else, so nothing holds a list that can go stale
   * against the windows themselves, and a reloaded floor asks once and is
   * answered within milliseconds. Same origin only, which is the board.
   *
   *   popout → all : here   { channel, agent, id }       it is out
   *                  gone   { channel, agent, id, open }  it is going; `open`
   *                         when the chat should come back to the floor
   *                  rang   { channel, agent }            its bell rang
   *   floor → all  : who                                  say if you are out
   *                  back   { channel, agent }            close; the floor has it
   *                  read   { channel, agent, sessionId, title, find }  History
   *                  nudged { channel, agent, text, bulk, rec }  a nudge sent here
   *                  focus  { channel, agent }            come to the front
   */
  // A room window's id survives a reload by hand (0.19.9, N3): the desktop
  // app's page cannot tell that from a close as it goes, and says `stand`
  // (standHere); speaking again under the same id is what takes it back.
  const RELOADED_KEY = 'orch.meeting.window';
  const POP_ID = (() => {
    try {
      const was = sessionStorage.getItem(RELOADED_KEY);
      sessionStorage.removeItem(RELOADED_KEY);
      if (was && performance.getEntriesByType('navigation')[0]?.type === 'reload') return was;
    } catch { /* storage blocked: a new id */ }
    return Math.random().toString(36).slice(2);
  })();
  const outKey = (channel, agent) => `${channel}|${agent}`;
  const bc = (() => { try { return new BroadcastChannel('orch.popouts'); } catch { return null; } })();
  const say = (msg) => { try { bc?.postMessage(msg); } catch { /* the channel is gone with the page */ } };
  /** Is this desk's chat in a popout? Only ever asked on the floor: a popout is never "out" to itself. */
  const isOut = (channel, agent) => !ui.popout && !ui.meeting && outsNow(ui.outs, Date.now()).has(outKey(channel, agent));
  /** The meeting room a desk is out in, if that is where it is (issue #44). */
  const outMeeting = (channel, agent) => (isOut(channel, agent) ? ui.outs.get(outKey(channel, agent))?.meeting ?? null : null);
  const mine = (msg) => !!ui.popout && msg.channel === ui.popout.channel && msg.agent === ui.popout.agent;

  /* After a popout goes, how long the floor waits before taking the chat
     back: a popout being reloaded says `gone` and then `here` again a moment
     later, and must not bounce the floor's panel in between. */
  const REJOIN_MS = 1500;

  /*
   * Presence that no timer keeps (QA, PR #41 finding 1). A popout holds a
   * Web Lock named for its desk for as long as it is open, and the browser
   * releases it when the window goes: closed, crashed or reloaded. The
   * floor asks for the same lock once it hears the popout holds it, and is
   * granted it exactly when the popout is gone, so "out" never expires on a
   * clock. It used to be a 2 s beat heard within 7 s, and Chrome gives a
   * minimized window one timer wake-up a minute: measured by QA, the floor
   * drew bo's composer beside the popout's in 9 samples of 25. Web Locks
   * need a secure context (localhost is one). Elsewhere it is the beat, as
   * before, with the same throttling.
   */
  const LOCKS = (() => { try { return typeof navigator.locks?.request === 'function'; } catch { return false; } })();
  const watching = new Set();
  function watchOut(channel, agent, id) {
    const k = outKey(channel, agent);
    if (!LOCKS || watching.has(k)) return;
    watching.add(k);
    // Granted when the popout's lock is released, and given straight back.
    navigator.locks.request(popLockName(channel, agent), () => {
      watching.delete(k);
      const o = ui.outs.get(k);
      // A meeting room's window going takes no panel: which of its desks
      // would it be? Each is simply back on the floor.
      if (o?.held && o.id === id) takeGone({ channel, agent, id, open: !o.meeting });
    }).catch(() => watching.delete(k));
  }

  if (bc) bc.onmessage = (m) => {
    const msg = m.data ?? {};
    if (ui.meeting) { meetingHears(msg); return; }
    if (ui.popout) {
      if (ui.ended) return;
      if (msg.t === 'who') announce();
      else if (msg.t === 'back' && mine(msg)) endPopout(false);
      else if (msg.t === 'focus' && mine(msg)) window.focus();
      else if (msg.t === 'read' && mine(msg)) {
        window.floorRead(msg.channel, msg.agent, msg.sessionId, msg.title, { find: msg.find ?? null });
        window.focus();
      } else if (msg.t === 'nudged' && mine(msg)) {
        // A nudge struck on the floor for this desk: its pending bubble is
        // here, where the chat is. A bulk one brings the floor's record of
        // its line with it, which this page then follows the way the floor
        // does (followBulk), so the bubble waits on the same facts.
        if (msg.rec) ui.bulk.set(msg.channel, { ...(ui.bulk.get(msg.channel) ?? {}), nudge: msg.rec });
        nudged(msg.channel, msg.agent, msg.text, !!msg.bulk, false);
      }
      return;
    }
    if (msg.t === 'list-raise') { if (ui.listwin?.kind === msg.kind) listRaiseSelf(msg); return; }
    const k = outKey(msg.channel, msg.agent);
    if (msg.t === 'here') {
      const was = isOut(msg.channel, msg.agent);
      // The same window under a new key is a popout that followed its desk
      // to another floor: the old key is not out any more. Not a meeting
      // room's window, which is out under one key per participant.
      if (!msg.meeting) for (const [ok, o] of ui.outs) if (o.id === msg.id && ok !== k) ui.outs.delete(ok);
      const held = LOCKS && msg.held === true;
      // The desks checked in one Meeting room click are out from that click
      // under no room number (openMeetingRoom), and the window says `here`
      // for them one at a time. The first word names the room for all of
      // them, so the box on the floor is one box throughout and not two
      // for the moment the window is half-way through its desks.
      const boxed = meetBoxOf(msg.channel, msg.agent);
      const batch = ui.outs.get(k)?.batch ?? null;
      if (batch && msg.meeting) for (const o of ui.outs.values()) if (o.batch === batch && o.meeting === 'new') o.meeting = msg.meeting;
      ui.outs.set(k, { at: Date.now(), id: msg.id, held, meeting: msg.meeting ?? null });
      if (held) watchOut(msg.channel, msg.agent, msg.id);
      // A desk going into a meeting, or from one to another, moves on the
      // floor (its box), so the rooms are drawn now and not at the next poll.
      if (boxed !== meetBoxOf(msg.channel, msg.agent)) render();
      else if (!was && ui.open && outKey(ui.open.channel, ui.open.agent) === k) renderPanel();
    } else if (msg.t === 'gone') {
      takeGone(msg);
    } else if (msg.t === 'rang') {
      ring(msg.channel, msg.agent);
    }
  };

  /* The size a desk is drawn on the floor, shared with the popouts through
     localStorage: the floor writes it when it changes, and a popout reads it
     when it draws and again on the `storage` event, so dragging the floor
     window wider grows the desk in every popout with it. */
  const SCALE_KEY = 'orch.deskScale';
  const DESK_SCALE_DEFAULT = ROOM_MAX_W / ROOM_W;
  /* What this window last measured. A floor window writes only when its own
     measure changes (it opened, it was resized, its layout moved), never
     because the stored value is another window's. It used to write whenever
     the stored value was not its own, at every draw, so two floor windows of
     different widths rewrote each other's at each 2 s poll, and every write
     is a `storage` event that redraws each popout's desk: the desk flipped
     between the two sizes (costmo, 2026-11-29, "flashing slightly larger,
     then smaller"; check-pop-scale.mjs, 12 flips in 12 s). Now the floor
     window last opened or resized sets the size, and it holds. A resize
     writes even when the room keeps its width (it is capped at ROOM_MAX_W):
     the operator acted on this window, so its size is the one meant. */
  let scaleMeasured = null;
  function recordDeskScale({ resized = false } = {}) {
    if (resized) scaleMeasured = null;
    const r = document.querySelector('#floor-rooms svg.room');
    const w = r?.getBoundingClientRect().width;
    if (!w) return;
    const s = (w / ROOM_W).toFixed(3);
    if (s === scaleMeasured) return;
    scaleMeasured = s;
    try { if (localStorage.getItem(SCALE_KEY) !== s) localStorage.setItem(SCALE_KEY, s); } catch { /* a popout then draws at the default */ }
  }
  function deskScale() {
    let stored = null;
    try { stored = localStorage.getItem(SCALE_KEY); } catch { /* the default */ }
    return deskScaleOf(stored, DESK_SCALE_DEFAULT);
  }
  /**
   * Size a popout's desk to the floor's, and put it beside the chat when the
   * window is wide enough for both. In a window too short for it the desk
   * gives way (popDeskScale), never the send row.
   */
  function popLayout() {
    if (!ui.popout) return;
    const wrap = $('floor-panel');
    const slot = wrap?.querySelector('.p-deskslot');
    const svg = slot?.querySelector('svg.popdesk');
    const scale = deskScale();
    if (svg) {
      const vb = svg.viewBox.baseVal;
      // The column is the desk plus the slot's own padding in its wide form,
      // and the panel shares the window less main's padding.
      wrap.classList.toggle('pop-wide', popWide(window.innerWidth - 24, vb.width * scale + 2 * 18 + 1));
      const wide = wrap.classList.contains('pop-wide');
      const height = (el) => el?.getBoundingClientRect().height ?? 0;
      const ta = $('p-text');
      const compose = wrap.querySelector('.p-compose');
      const turns = $('p-turns');
      // Beside the chat, the desk's controls and the seat links stand under
      // the desk, and the composer is the box and the Send row alone, so the
      // transcript gets the rows they took (costmo, #43). The same element
      // moves, not a copy: every reader finds it through the panel, and the
      // change handlers are the document's. Over the chat it goes back to
      // the composer's foot.
      const foot = wrap.querySelector('.p-foot');
      const home = wide ? slot : compose;
      if (foot && home && foot.parentElement !== home) home.appendChild(foot);
      const slotPad = parseFloat(getComputedStyle(slot).paddingTop) + parseFloat(getComputedStyle(slot).paddingBottom) + 1;
      const head = height(wrap.querySelector('.p-head')) + height(wrap.querySelector('.p-meta')) + 2;
      // Beside the chat the desk has the panel's height under the header,
      // less the foot that now stands under it; over it, what the
      // transcript's least and the composer leave, with the box at the
      // height fitBox last drew it (its starting size before that). So the
      // box grows into the transcript first, down to its least, and then
      // into the desk, down to POP_DESK_MIN.
      const boxH = ta ? Math.max(boxMetrics(ta).base, ui.boxDrawn ?? 0) : 0;
      const avail = wide
        ? height(wrap) - head - slotPad - (foot ? height(foot) + (parseFloat(getComputedStyle(slot).rowGap) || 0) : 0)
        : height(wrap) - head - slotPad - (parseFloat(getComputedStyle(turns ?? wrap).minHeight) || 0)
          - (height(compose) - (ta?.offsetHeight ?? 0) + boxH);
      svg.style.width = `${Math.round(vb.width * popDeskScale(scale, vb.height, avail))}px`;
      // How much shorter the desk can still be drawn: fitBox's room for the
      // box over the chat. Beside it the desk is in a column of its own and
      // gives the box nothing.
      const drawn = height(svg);
      ui.popSlack = wide ? 0 : Math.max(0, Math.floor(drawn - Math.min(drawn, vb.height * scale * POP_DESK_MIN)));
    } else {
      wrap?.classList.remove('pop-wide');
      ui.popSlack = 0;
    }
    // The chat box's room changes with the layout (the desk above the chat
    // or beside it, and its size), and the box is fitted to its room (#13).
    fitBox();
  }
  if (popoutOf(location.search)) {
    window.addEventListener('resize', popLayout);
    window.addEventListener('storage', (e) => { if (e.key === SCALE_KEY) popLayout(); });
  } else {
    window.addEventListener('resize', () => recordDeskScale({ resized: true }));
  }

  /** A popout going, by its own word (`gone`) or by its lock coming free. */
  function takeGone(msg) {
    const k = outKey(msg.channel, msg.agent);
    const o = ui.outs.get(k);
    if (o && o.id && o.id !== msg.id) return;    // another window's word, about one it does not hold
    if (!o) return;                              // already back: "Bring chat back here" took it
    ui.popWins.delete(k);
    // A standing meeting (made on a phone; `standing` on /api/floor) is not
    // ended by its window closing, so there is no End for an older poll to
    // have missed, which is what LEFT_HERE_MS waits out: its desks are kept
    // for it at once. Without this its box left the floor for some seconds
    // after the window closed and then came back (check-meeting-phone's
    // samples, 2026-11-30). End meeting (`now`, not `rejoin`) is as before.
    const stands = !!msg.rejoin && (floor?.meetings ?? []).some((x) => String(x.id) === String(o.meeting) && x.standing);
    // A room window closing in the desktop app has just made its meeting
    // standing (standHere, 0.17.8), which no payload in hand says yet: its
    // desks are kept for it now, as heldPlan keeps them from the next poll's
    // held_other. Without this the desks went into leftHere and the box left
    // the floor for LEFT_HERE_MS (desktop-dev's floor-windows row, 250 ms
    // samples: off from 1.5 s to 7.2 s after the close).
    if (msg.stand && o.meeting && o.meeting !== 'new') {
      ui.outs.set(k, { at: Date.now(), id: null, held: true, kept: true, meeting: o.meeting });
      render();
      return;
    }
    if (o.meeting && o.meeting !== 'new' && !o.kept && !stands) ui.leftHere.set(k, { meeting: String(o.meeting), at: Date.now() });
    // A meeting room's window closing for a reload (issue #44) says `here`
    // again in a moment, like a popout's; held out for REJOIN_MS so the
    // floor's panel does not flash a composer in between, and then simply
    // back — a room going takes no panel.
    if (msg.rejoin) {
      ui.outs.set(k, { at: Date.now() - POP_TTL_MS + REJOIN_MS, id: o.id, held: false, meeting: o.meeting ?? null });
      // The rooms too: the desk leaves its meeting's box as it comes back.
      // A standing meeting's desk does not come back: it is kept for its
      // meeting from the payload in hand, before the rooms are drawn.
      setTimeout(() => { if (!isOut(msg.channel, msg.agent)) { if (stands) keepHeld(); render(); } }, REJOIN_MS + 50);
      return;
    }
    // Its own Re-attach is the operator asking for it here now, and so is
    // a desk the popout let go of (it followed a move, or the desk left).
    if (msg.now || !msg.open) {
      ui.outs.delete(k);
      if (msg.open) openDesk(msg.channel, msg.agent);
      // A desk out of a meeting leaves its box on the floor, so the rooms
      // are drawn as well as the panel.
      else if (o.meeting) render();
      else renderPanel();
      return;
    }
    // A window that just closed may be a reload, which says `here` again
    // in a moment. Until REJOIN_MS has passed it is still out, so the
    // floor's panel does not open the chat and then put it away again.
    ui.outs.set(k, { at: Date.now() - POP_TTL_MS + REJOIN_MS, id: o.id, held: false });
    // Then the chat opens here only if the floor's panel is shut, or is
    // this desk's already (renderPanel takes it back there). A panel on
    // another desk is left as it is: closing a window is not asking for
    // this chat, and taking the panel would throw the operator out of
    // whatever they were typing to someone else (costmo, task 273). The
    // desk is simply no longer out, and opens normally when clicked.
    // Re-attach and "Bring chat back here" are the explicit asks, above
    // and in bringBack(), and always open it.
    setTimeout(() => {
      if (isOut(msg.channel, msg.agent)) return; // reloaded, and out again
      if (!ui.open) openDesk(msg.channel, msg.agent);
      else renderPanel();
    }, REJOIN_MS);
  }

  /** A popout handing the floor that opened it its window, so the floor can bring it to the front — again after the floor reloads. */
  window.floorAdopt = (channel, agent, w) => {
    if (ui.popout || !w) return;
    ui.popWins.set(outKey(channel, agent), w);
    // A list window (0.17.7) passes it on to the floor that opened it: a
    // room resumed from Meetings then is that floor's to raise and to End.
    if (ui.listwin) handHandle(channel, agent, w);
  };

  /* The popout's half of the lock: taken for its desk, and `here` said
     only once it is held, so a floor that then asks for it waits for this
     window to go rather than being granted it on the spot. */
  let heldFor = null;            // the desk key whose lock this window holds
  let letGo = null;              // releases it
  function holdPresence() {
    if (!ui.popout) return;
    if (!LOCKS) { announce(); return; }
    const { channel, agent } = ui.popout;
    const k = outKey(channel, agent);
    navigator.locks.request(popLockName(channel, agent), () => new Promise((release) => {
      heldFor = k;
      letGo = () => { if (heldFor === k) { heldFor = null; letGo = null; } release(); };
      announce();
    })).catch(() => announce());
  }

  function announce() {
    if (!ui.popout || ui.ended) return;
    const held = heldFor === outKey(ui.popout.channel, ui.popout.agent);
    say({ t: 'here', channel: ui.popout.channel, agent: ui.popout.agent, id: POP_ID, held });
    try { window.opener?.floorAdopt?.(ui.popout.channel, ui.popout.agent, window); } catch { /* another origin, or gone */ }
  }

  /**
   * Detach: the desk's chat into a popup window of its own. A desk already
   * out is brought to the front instead — there is never a second window for
   * one desk. The draft is filed first, so the popout opens on it.
   */
  function detach(channel, agent, btn = null) {
    if (isOut(channel, agent)) { focusPopout(channel, agent); return; }
    if (ui.open?.channel === channel && ui.open?.agent === agent) stashDraft();
    const at = popoutPlace(window.screen, outsNow(ui.outs, Date.now()).size);
    let w = null;
    try { w = window.open(`${location.pathname}${popoutQuery(channel, agent)}`, popoutName(channel, agent), popoutFeatures(at)); } catch { w = null; }
    if (!w) { flash(btn, 'the browser blocked the window'); return; }
    ui.popWins.set(outKey(channel, agent), w);
    // Out from this click, not from the popout's first word: the floor's
    // composer for this desk goes now, so nothing can be typed in two places.
    // If the window never speaks, the desk is counted back in at POP_TTL_MS.
    ui.outs.set(outKey(channel, agent), { at: Date.now(), id: null });
    renderPanel();
  }

  function focusPopout(channel, agent) {
    const w = ui.popWins.get(outKey(channel, agent));
    if (w && !w.closed) { try { w.focus(); return; } catch { /* fall through */ } }
    say({ t: 'focus', channel, agent });
  }

  /** "Bring chat back here", on the floor: the popout closes and the floor's panel is the chat again. */
  function bringBack(channel, agent) {
    const k = outKey(channel, agent);
    const inMeeting = !!meetBoxOf(channel, agent);
    // Out of its meeting from this press, as a desk a room's window let go
    // of is (takeGone): the room's `gone` finds it already back and notes
    // nothing, and a poll read before the board heard the room still lists
    // the desk in the meeting. Kept from that, it was back in the box the
    // moment it left, for the poll's 2 s and POP_TTL_MS more (QA's 0.20.2
    // round, check-meeting-box red about once in twenty).
    const left = (key) => {
      const o = ui.outs.get(key);
      if (o?.meeting && o.meeting !== 'new' && !o.kept) ui.leftHere.set(key, { meeting: String(o.meeting), at: Date.now() });
    };
    left(k);
    say({ t: 'back', channel, agent });
    ui.outs.delete(k);
    ui.popWins.delete(k);
    // From a meeting room, the agent comes back from every room it is in
    // (costmo, 2026-11-16): each of its other desks that is in one is asked
    // back too, on this floor and any other (agentDesks). A session made
    // for a room closes once it is in none, which is the board's doing.
    if (inMeeting) {
      for (const [ch, a] of agentDesks(floor.channels, channel, agent)) {
        if (ch === channel && a === agent) continue;
        if (!meetBoxOf(ch, a)) continue;
        left(outKey(ch, a));
        say({ t: 'back', channel: ch, agent: a });
        ui.outs.delete(outKey(ch, a));
        ui.popWins.delete(outKey(ch, a));
      }
    }
    // A second session made for a meeting room is about to close: the panel
    // goes to the agent's own desk on this floor, when it has one.
    const d = deskIn(channel, agent);
    if (inMeeting && d?.twin?.meeting) {
      if (deskIn(channel, d.twin.of)) openDesk(channel, d.twin.of);
      else { ui.open = null; render(); }
      return;
    }
    openDesk(channel, agent);
  }

  /** How many meeting rooms Bring back would take this desk's agent out of. */
  const roomsOfAgent = (channel, agent) => agentDesks(floor.channels, channel, agent).filter(([ch, a]) => !!meetBoxOf(ch, a)).length;

  /**
   * A popout ending: by its own Re-attach (`open` — the floor takes the chat
   * back), or because the floor asked (it has already). The draft is filed
   * under the desk, which is how it comes back on the floor. A window the
   * browser will not let the page close says where the chat went instead,
   * and stops saying it is out.
   */
  function endPopout(open) {
    if (!ui.popout || ui.ended) return;
    stashDraft();
    ui.ended = { open };
    say({ t: 'gone', channel: ui.popout.channel, agent: ui.popout.agent, id: POP_ID, open, now: true });
    letGo?.();
    closeStream();
    window.close();
    renderPanel();
  }

  /**
   * A popout's desk went to another floor: follow it. Its draft goes with
   * it, under the new key; the window's name and address follow too, so a
   * detach of the desk from its new floor finds this window and a reload
   * reopens it here.
   */
  function followTo(channel, agent = ui.popout.agent) {
    const ta = $('p-text');
    if (ta?.value) saveDraft(channel, agent, ta.value);
    say({ t: 'gone', channel: ui.popout.channel, agent: ui.popout.agent, id: POP_ID, open: false });
    letGo?.();
    ui.popout = { channel, agent };
    try { history.replaceState(null, '', `${location.pathname}${popoutQuery(channel, agent)}`); } catch { /* the address is only for a reload */ }
    try { window.name = popoutName(channel, agent); } catch { /* not ours to name */ }
    ui.fate = null;
    ui.panelFor = null;
    openDesk(channel, agent);
    holdPresence();
  }

  /** What became of this popout's desk, each poll: follow a move; hold a leave or a disappearance for FATE_GRACE_MS, then say it. */
  function readFate() {
    const now = Date.now();
    const f = deskFate(floor.channels, ui.popout, ui.mem);
    if (f.state === 'moved') { followTo(f.channel); return; }
    if (f.state === 'here') {
      ui.fate = null;
      ui.mem = boundTo(f.desk) ?? ui.mem;
      ui.lastDesk = f.desk;
      document.title = `${f.desk.persona} · ${ui.popout.channel}`;
      return;
    }
    if (ui.fate?.state !== f.state) ui.fate = { state: f.state, since: now };
    if (f.desk) ui.lastDesk = f.desk;
  }
  /** A desk left or gone for long enough to say so. */
  const fateShown = () => (ui.fate && Date.now() - ui.fate.since >= FATE_GRACE_MS ? ui.fate.state : null);

  /* ---------- meeting rooms: the window ---------- */

  /*
   * A meeting room (issue #44) is this page with ?meeting=, the popout's
   * sibling. It is out in exactly the popout's way — a Web Lock per
   * participant, under the same name a desk's popout takes (popLockName),
   * and `here` on the same BroadcastChannel, carrying `meeting` — so
   * everything that already steps aside for a popout steps aside for it:
   * the floor's panel draws no composer for the desk, the detach button
   * brings this window to the front, a nudge struck on the floor is drawn
   * here. The lock is taken `ifAvailable`, which is the whole of Decided 3's
   * "one place at a time": a desk whose popout or other meeting room holds
   * its lock is not taken, and says so.
   *
   *   meeting → all : here  { channel, agent, id, held, meeting }  per participant
   *                   gone  { channel, agent, id, open: false, now: true }
   *   floor → meeting: back { channel, agent }   "Bring back" on the floor: remove it
   *                   end  { channel, meeting } End meeting on the floor's box: end it
   *                   focus { channel, agent, at?, area? }  come to the front; with `at`, there
   *                   nudged, who               as for a popout
   *
   * Each desk's turns are its own, read under its own conversation from the
   * turn it joined after, and every message the room sends is one
   * /api/floor/chat per recipient: the room adds no route that types into a
   * window. What the board keeps is the record Resume reads (src/floor.js,
   * "meeting rooms").
   */
  const deskIn = (channel, agent) => floor.channels.find((c) => c.channel === channel)?.desks.find((x) => x.agent === agent) ?? null;
  const meetPersona = (agent) => deskIn(ui.meeting?.channel, agent)?.persona ?? agent;
  const meetEveryone = () => [...(ui.meeting?.parts ?? []), ...(ui.meeting?.left ?? [])];

  /** This desk's lock, if nobody holds it: a release function, or null when a popout or another room has the desk. */
  function takeDeskLock(channel, agent) {
    if (!LOCKS) return Promise.resolve(() => {});
    return new Promise((resolve) => {
      navigator.locks.request(popLockName(channel, agent), { ifAvailable: true }, (lock) => {
        if (!lock) { resolve(null); return undefined; }
        return new Promise((release) => resolve(release));
      }).catch(() => resolve(() => {}));
    });
  }

  function meetingAnnounce(part = null) {
    const m = ui.meeting;
    if (!m || m.phase === 'ended') return;
    for (const p of part ? [part] : m.parts) {
      say({ t: 'here', channel: m.channel, agent: p.agent, id: POP_ID, held: LOCKS, meeting: m.id ?? 'new' });
      try { window.opener?.floorAdopt?.(m.channel, p.agent, window); } catch { /* another origin, or gone */ }
    }
  }

  /** A line in the room's own voice, placed after every turn on its floor so far — loaded into the room yet or not, so a resumed room's notes stand under the conversation it picks up. */
  function meetingNote(text, kind = 'info') {
    const m = ui.meeting;
    m.notes.push({ seq: ++m.seq, after: meetingAfter(), text, kind });
  }
  /** The newest turn on the room's floor now: where a note, or a send no desk has a place for, stands. */
  function meetingAfter() {
    const m = ui.meeting;
    const desks = floor.channels.find((c) => c.channel === m.channel)?.desks ?? [];
    return Math.max(0, ...meetEveryone().flatMap((p) => p.turns.map((t) => t.id)), ...desks.map((d) => d.last_turn?.id ?? 0));
  }

  /* How often the room's window tells the board it is open. The board
     contains a room's broadcasts only while it has heard this within
     MEETING_LIVE_SECONDS (150 s, src/db.js), so a window that crashed stops
     containing anything within minutes; a minimized one is throttled to a
     wake-up a minute and still says it in time. */
  const MEETING_TOUCH_MS = 30_000;
  /**
   * Still open. If the board has the room ended by a reload's end that
   * landed after its open, open it again. If it was ended by End meeting
   * (`final`), in this window's own floor or the other side's window on a
   * shared floor (0.16.3), the meeting is over here too: costmo's ruling,
   * End meeting ends it for both.
   */
  function meetingTouch() {
    const m = ui.meeting;
    // A window that has held its meeting (the app quitting) says nothing
    // more: a touch in the moment before it closes cleared the hold
    // (desktop-dev's two-app walk; the board ignores one too, held_wid).
    if (!m?.id || m.phase !== 'live' || m.held) return Promise.resolve();
    m.touchedAt = Date.now();
    return post('./api/floor/meeting/touch', { id: m.id, window: POP_ID })
      .then((got) => {
        if (got.live !== false || ui.meeting?.phase !== 'live') return null;
        if (got.final) { meetingEndedElsewhere(); return null; }
        return post('./api/floor/meeting/open', { id: m.id, window: POP_ID });
      })
      .catch(() => {});
  }

  /**
   * The meeting was ended by End meeting somewhere else: the other side's
   * window, or a box's End on a floor. This window lets its desks go, as an
   * End does, and says the meeting has ended rather than closing under the
   * operator's eyes. Nothing is sent: the record has ended already.
   */
  function meetingEndedElsewhere() {
    const m = ui.meeting;
    if (!m || m.phase === 'ended') return;
    stashDraft();
    m.phase = 'ended';
    for (const p of m.parts) {
      say({ t: 'gone', channel: m.channel, agent: p.agent, id: POP_ID, open: false, now: true });
      p.release?.();
      p.release = null;
    }
    closeStream();
    closePromptMenu();
    render();
  }

  /** A desk Resume could not bring back: said, and kept for the next Resume when the reason may pass. */
  function meetingMissed(agent, words, keep) {
    const m = ui.meeting;
    if (keep) m.absent.add(agent);
    meetingNote(`${words}${keep ? ' It stays in this room for the next Resume.' : ''}`, 'bad');
  }

  /**
   * The record Resume reads, and the other side's window follows: who is in
   * the room now. Best effort.
   *
   * Sent as this window's own changes (0.16.3), never the whole list: a
   * meeting on a shared floor has a window on each side, and either adds
   * and removes desks (costmo, 2026-11-29), so a whole list from one undid
   * what the other had just done. `add` is every desk here that the record
   * did not have when this window last read it, `remove` every desk this
   * window took out since its last save (meetingRemove). A desk the other
   * window added that this one has not joined yet is in neither, so it is
   * left alone. The answer is the record as it now stands, which this
   * window then follows (meetingFollowRecord).
   *
   * One at a time (0.20.5): a desk taken out and added back before the first
   * save was answered was still in `recorded`, so no save said it was here,
   * and it stood in the window and not in the record that Resume reads.
   */
  function meetingSave() {
    const m = ui.meeting;
    if (!m?.id || m.phase === 'ended' || m.held) return;
    if (m.saving > 0) { m.saveAgain = true; return; }
    // A desk still being reopened is saved as the record had it (absent):
    // what its desk is on until the reopen lands is not this room's
    // conversation, and if the reopen fails the record would keep that.
    const agents = m.parts.filter((p) => !p.reopen).map((p) => p.agent);
    const absent = [...m.absent, ...m.parts.filter((p) => p.reopen).map((p) => p.agent)].filter((a) => !agents.includes(a));
    const add = agents.filter((a) => !m.recorded.has(a));
    for (const a of agents) m.removed.delete(a);
    const remove = [...m.removed];
    const body = { id: m.id, window: POP_ID, add, remove, ...(absent.length ? { absent } : {}) };
    m.saving = (m.saving ?? 0) + 1;
    // The next save waits for this one, so this one does not wait for good.
    post('./api/floor/meeting/participants', body, { within: 15_000 })
      .then((got) => {
        m.saidAgain = false;
        for (const a of remove) m.removed.delete(a);
        if (got?.room) meetingFollowRecord(got.room.participants.filter((p) => !p.absent).map((p) => p.agent), got.room.rev ?? 0, true);
      })
      // No answer: the board may have taken them out all the same, so one that
      // is back here by now is said again (a second time does no harm).
      // And one taken in is said once more: nothing else would say it before
      // the next change, and Resume before that lost it.
      .catch(() => {
        for (const a of remove) m.recorded.delete(a);
        if (add.length && !m.saidAgain) { m.saidAgain = true; m.saveAgain = true; }
      })
      .finally(() => {
        m.saving -= 1;
        if (!m.saveAgain) return;
        m.saveAgain = false;
        if (ui.meeting === m) meetingSave();
      });
  }

  /**
   * Follow the board's record of who is in the room (0.16.3): `agents` as
   * it stands at `rev`. A desk the record has and this window does not was
   * added in another window (the other side of a shared floor): joined
   * here. A desk this window has that the record had and no longer has was
   * taken out there: taken out here, as a Remove. A desk joined here and
   * not yet saved is not one the record "no longer has", so a poll from
   * before the save cannot take it out again (`inRecord`).
   *
   * `own`: the answer to this window's own save, which is the record after
   * it. A payload is used only while nothing of this window's is in flight,
   * and only when it is newer than what this window last read.
   */
  /**
   * A desk the record no longer has, taken out here with why. "From another
   * window or a phone": a phone changes a meeting's people too (task 385),
   * and "in another meeting-room window" was said of it (seen in
   * check-meeting-second's first run). And a second session the board made
   * for a phone that never started is taken out by the board, with its
   * reason kept as a note on the meeting (`notes` on /meeting/turns): the
   * window says that reason, where it used to say only that "ops-2 was
   * taken out", by an id nobody had seen. Asked once a desk (`m.leaving`):
   * the answer is a request away, and the record is followed at every poll.
   */
  function meetingFollowOut(agent) {
    const m = ui.meeting;
    if (!m) return;
    m.leaving = m.leaving ?? new Set();
    if (m.leaving.has(agent)) return;
    m.leaving.add(agent);
    const plain = () => `${meetPersona(agent)} was taken out of the room from another window or a phone.`;
    fetch(`./api/floor/meeting/turns?id=${encodeURIComponent(m.id)}&limit=1`).then((x) => x.json())
      .then((got) => {
        const n = (got?.notes ?? []).filter((x) => x.agent === agent && x.code === 'second_not_started').pop();
        return n ? `A second session of ${meetPersona(n.of ?? agent)} did not start, so it is not in this room: ${n.text}` : plain();
      })
      .catch(plain)
      .then((words) => { if (ui.meeting === m && m.parts.some((p) => p.agent === agent)) meetingRemove(agent, words, { follow: true }); })
      .finally(() => m.leaving.delete(agent));
  }

  /**
   * The lead as the board has it (0.17.14), and what the board says in the
   * room about it: who leads now, no lead, the lead gone, a member's
   * question passed to the lead. The board keeps those as notes on the
   * meeting (`notes` on /meeting/turns, codes lead_*), written whichever
   * window or phone made the change, so every window says each one once.
   * `note_id` on the meeting is the newest note's id: the notes are read
   * only when it moves. Notes from before this window opened are not said.
   */
  function meetingFollowLead(r) {
    const m = ui.meeting;
    if (!m) return;
    // Not while a change is in flight, and not from a poll asked before the
    // last change was answered: that poll can land after the POST and carry
    // the lead from before it (QA's L4 at 72be6cd: No lead, then Cy again for
    // 1.8 s). A payload with no askedAt (none was stamped) is taken.
    const asked = floor?.askedAt;
    if (!m.leadBusy && !(asked != null && asked < (m.leadAt ?? 0))) m.lead = r.lead?.agent ?? null;
    const top = Number(r.note_id) || 0;
    if (m.noteSeen == null) { m.noteSeen = top; return; }
    if (top <= m.noteSeen || m.noteReading) return;
    m.noteReading = true;
    fetch(`./api/floor/meeting/turns?id=${encodeURIComponent(m.id)}&limit=1`).then((x) => x.json())
      .then((got) => {
        if (ui.meeting !== m) return;
        for (const n of got?.notes ?? []) {
          if (n.id <= m.noteSeen) continue;
          if (String(n.code ?? '').startsWith('lead_')) meetingNote(n.text);
        }
        m.noteSeen = Math.max(m.noteSeen, ...(got?.notes ?? []).map((n) => n.id));
        render();
      })
      .catch(() => {})
      .finally(() => { m.noteReading = false; });
  }

  /** Make `agent` the meeting's lead, or none (null). The board answers with the lead as it stands. */
  function meetingSetLead(agent) {
    const m = ui.meeting;
    if (!m?.id || m.phase !== 'live') return;
    m.lead = agent;
    m.leadBusy = true;
    // The select stays usable while a change is in flight (L3), so a second
    // choice can follow the first: only the newest one's answer counts.
    const seq = (m.leadSeq = (m.leadSeq ?? 0) + 1);
    render();
    post('./api/floor/meeting/lead', { id: m.id, agent })
      .then((got) => { if (ui.meeting === m && got && seq === m.leadSeq) m.lead = got.lead?.agent ?? null; })
      .catch((err) => { if (ui.meeting === m) meetingNote(`The lead was not changed: ${err?.message ?? 'the board did not answer'}`, 'bad'); })
      .finally(() => { if (seq === m.leadSeq) m.leadBusy = false; m.leadAt = Date.now(); render(); tick(); });
  }

  function meetingFollowRecord(agents, rev, own = false) {
    const m = ui.meeting;
    if (!m || m.phase !== 'live') return;
    if (!own && (m.saving > 0 || m.removed.size || rev <= m.rev)) return;
    if (rev < m.rev) return;
    m.rev = rev;
    const want = new Set(agents);
    m.recorded = want;
    for (const p of [...m.parts]) {
      if (want.has(p.agent)) { p.inRecord = true; continue; }
      if (own || !p.inRecord || p.arriving || p.reopen) continue;
      meetingFollowOut(p.agent);
    }
    // A desk this window could not take (out in a window of its own here)
    // is said once, and tried again only once the record has let it go.
    for (const a of [...m.declined]) if (!want.has(a)) m.declined.delete(a);
    if (own) return;
    for (const a of want) {
      if (m.parts.some((p) => p.agent === a) || m.joining.has(a) || m.declined.has(a)) continue;
      m.joining.add(a);
      meetingJoin(a, { quiet: true })
        .then((ok) => {
          if (ok) { const p = m.parts.find((x) => x.agent === a); if (p) p.inRecord = true; meetingNote(`${meetPersona(a)} was added to the room from another window or a phone.`); openMeetingStream(); }
          else m.declined.add(a);
          render();
        })
        .finally(() => m.joining.delete(a));
    }
  }

  /** Put a desk in the room. `since` is where its part of the transcript starts; a new participant starts from now. */
  // `keep`: a desk from the room's record (a reload, a Resume) that is out
  // in another window stays in the record for the next Resume.
  async function meetingJoin(agent, { since = null, reopen = null, quiet = false, keep = false, arriving = null } = {}) {
    const m = ui.meeting;
    if (!m || m.parts.some((p) => p.agent === agent)) return true;
    const release = await takeDeskLock(m.channel, agent);
    if (!release) {
      meetingMissed(agent, `${meetPersona(agent)} is in a window already — its own, or another meeting room — so it is not in this one.`, keep);
      // Said once: following the record (meetingFollowRecord) does not try
      // it again until the record has let it go.
      if (!keep) m.declined.add(agent);
      return false;
    }
    const d = deskIn(m.channel, agent);
    // Back after a Remove: what it said in the room the first time stays.
    const before = m.left.find((p) => p.agent === agent);
    const part = {
      agent,
      since: since ?? d?.last_turn?.id ?? 0,
      session: d?.hosted?.session_id ?? null,
      turns: before?.turns ?? [], partial: '', delivery: d?.delivery ?? null, earlier: d?.delivery_earlier ?? [],
      release, mem: boundTo(d), fate: null, reopen,
      // A second session the room asked for a moment ago (meetingTwin): its
      // desk has no host yet. Until it does, or MOVE_MS has gone, it is
      // neither "left" nor "gone" (meetingSettleArrival).
      arriving,
    };
    part.cursor = part.since;
    m.left = m.left.filter((p) => p.agent !== agent);
    m.absent.delete(agent);
    m.parts.push(part);
    meetingAnnounce(part);
    if (!quiet) meetingNote(`${meetPersona(agent)} joined the meeting room.`);
    return true;
  }

  /**
   * Take a desk out of the room: back on the floor, its own chat working
   * there again. What it said here stays. `follow`: the record has it out
   * already (another window took it out, meetingFollowRecord), so nothing is
   * saved; otherwise the Remove is this window's, and saved as one.
   */
  function meetingRemove(agent, words, { follow = false } = {}) {
    const m = ui.meeting;
    const at = m?.parts.findIndex((p) => p.agent === agent) ?? -1;
    if (at < 0) return;
    const [p] = m.parts.splice(at, 1);
    say({ t: 'gone', channel: m.channel, agent, id: POP_ID, open: false, now: true });
    p.release?.();
    p.release = null;
    p.partial = '';
    m.left.push(p);
    m.to = meetingToLeft(m.parts.map((x) => x.agent), m.to);
    // What it said while here stays in the transcript, and it has no box
    // left to click, so a hidden desk is shown again as it goes. And the one
    // desk shown leaving would leave every box off with nothing clicked, so
    // that is everyone shown again (meetingShowLeft, meetingToLeft's twin).
    m.hide = meetingShowLeft(m.parts.map((x) => x.agent), m.hide, agent);
    if (words) meetingNote(words);
    if (!follow) { m.removed.add(agent); meetingSave(); }
    openMeetingStream();
    render();
  }

  /**
   * Reopen a participant on the conversation it had, the way the Sessions
   * picker does it — the same route, refused for the same reasons in its
   * words. The host's list of the folder's conversations is asked first,
   * so a conversation gone from disk is said rather than handed to the host,
   * which would open the folder's newest instead (resumable(),
   * host/window.js) and move the desk off whatever it was on for nothing.
   */
  async function meetingReopen(step, since) {
    const m = ui.meeting;
    const q = `channel=${encodeURIComponent(m.channel)}&agent=${encodeURIComponent(step.agent)}`;
    try {
      const asked = await post('./api/floor/sessions', { channel: m.channel, agent: step.agent });
      const before = asked.at ?? null;
      for (let i = 0; i < 16; i++) {
        const got = await fetch(`./api/floor/sessions?${q}`).then((r) => r.json());
        if (got.rows?.length && (got.at !== before || !asked.asked)) {
          if (!got.rows.some((r) => r.id === step.session_id)) {
            meetingMissed(step.agent, `${step.persona} was not reopened: its conversation is gone from its folder.`, false);
            return;
          }
          break;
        }
        await new Promise((ok) => setTimeout(ok, 400));
      }
    } catch { /* no list: the reopen goes ahead, and the host says what it found */ }
    const d = deskIn(m.channel, step.agent);
    try {
      await post('./api/floor/reopen', { channel: m.channel, agent: step.agent, session_id: step.session_id });
    } catch (err) {
      // The reopen route's own refusal: busy, an editor, a host offline —
      // each may pass, so the desk is kept for the next Resume.
      meetingMissed(step.agent, meetingReopenRefusal(step.persona, err), true);
      return;
    }
    await meetingJoin(step.agent, {
      since, quiet: true, keep: true,
      reopen: { sessionId: step.session_id, from: step.from ?? null, since: Date.now(), base: d?.last_turn?.id ?? 0, behind: !!step.behind, quietAt: null },
    });
  }

  /**
   * A second session of an agent, for this room: the agent is in another
   * meeting room, or was a second session here when the room ended and is
   * being resumed (`as` its name then, `session_id` its conversation). The
   * board names it and asks the agent's host for it; it joins at once and
   * is waited for (meetingSettleArrival). Returns the name it joined under,
   * or null when the board refused, said in the room in the board's words.
   */
  async function meetingTwin(base, { as = null, sessionId = null, since = null, keep = false } = {}) {
    const m = ui.meeting;
    const who = meetPersona(base);
    const before = deskIn(m.channel, base)?.last_turn?.id ?? 0;
    let got;
    try {
      got = await post('./api/floor/desk/twin', { channel: m.channel, agent: base, meeting: true, ...(as ? { as } : {}), ...(sessionId ? { session_id: sessionId } : {}) });
    } catch (err) {
      const words = `${who} was not given a second session for this room: ${err.message ?? err}`;
      if (as) meetingMissed(as, words, keep); else meetingNote(words, 'bad');
      return null;
    }
    // The floor as it stands with the new desk on it, so the join finds it.
    await tick();
    const joined = await meetingJoin(got.agent, {
      since, quiet: true, keep,
      arriving: got.existing ? null : { since: Date.now(), of: base, base: before, sessionId },
    });
    if (joined && !sessionId) meetingNote(`${who} is in another meeting room, so this room has a new session of it (${got.agent}). The one there carries on.`);
    return joined ? got.agent : null;
  }

  /** A second session on its way, against the payload: seated, refused by the host (said on the agent's own desk), or out of time. */
  async function meetingSettleArrival(p, d) {
    const a = p.arriving;
    const who = d?.persona ?? meetPersona(a.of);
    if (d?.hosted?.live) {
      p.arriving = null;
      p.mem = boundTo(d) ?? p.mem;
      if (a.sessionId) meetingNote(`${who} is back, as ${p.agent}${d.hosted.session_id === a.sessionId ? ', on its conversation' : ''}.`);
      return;
    }
    // The host's refusal is an error turn on the desk the session was made
    // beside: the new desk has no row to say it on (sit(), host/index.js).
    try {
      const got = await fetch(`./api/floor/turns?channel=${encodeURIComponent(ui.meeting.channel)}&agent=${encodeURIComponent(a.of)}&since=${a.base}&limit=100`).then((x) => x.json());
      const err = (got.rows ?? []).find((t) => t.role === 'error' && /no new desk/i.test(t.text ?? ''));
      if (err) { meetingRemove(p.agent, `${who}'s second session did not start: ${err.text}`); return; }
    } catch { /* asked again next poll */ }
    if (Date.now() - a.since > MOVE_MS) {
      meetingRemove(p.agent, `${who}'s second session (${p.agent}) had not started after ${MOVE_MS / 1000}s, so it is not in this meeting room.`);
    }
  }

  /**
   * A reopen in flight, against the payload: landed, refused by the host,
   * the host opening another, or out of time. `behind` another reopen of the
   * desk (P6): until its host owes none for MEET_SETTLE_MS, being on the
   * conversation is no answer, an error may be the earlier one's, and the
   * conversation it is on may be the earlier one's (settleResumes' rule).
   */
  async function meetingSettleReopen(p, d) {
    const r = p.reopen;
    const who = d?.persona ?? p.agent;
    const sid = d?.hosted?.session_id ?? null;
    const { settled, back } = reopenStands(r, d?.hosted, Date.now(), MEET_SETTLE_MS);
    if (back) {
      p.reopen = null;
      meetingNote(`${who} is back on its conversation.`);
      return;
    }
    // The host's refusal is an error turn, filed under whatever conversation
    // the desk had, so it is read unscoped rather than through the room's view.
    if (settled) try {
      const got = await fetch(`./api/floor/turns?channel=${encodeURIComponent(ui.meeting.channel)}&agent=${encodeURIComponent(p.agent)}&since=${r.base}&limit=100`).then((x) => x.json());
      const errs = (got.rows ?? []).filter((t) => t.role === 'error');
      const err = r.behind ? errs.at(-1) : errs[0];
      // Marked absent before it is removed: the remove saves the record,
      // and the board keeps an absent desk only from the record it had.
      if (err) { meetingMissed(p.agent, `${who} was not reopened: ${err.text}`, true); meetingRemove(p.agent, null); return; }
    } catch { /* asked again next poll */ }
    const real = !!sid && !String(sid).startsWith('host:');
    if (settled && real && sid !== r.from) {
      meetingRemove(p.agent, `${who}'s conversation could not be opened, and its host opened another one instead, so it is not in this meeting room.`);
      return;
    }
    if (Date.now() - r.since > MOVE_MS) {
      meetingMissed(p.agent, `${who} was not back on its conversation after ${MOVE_MS / 1000}s, so it is not in this meeting room.`, true);
      meetingRemove(p.agent, null);
    }
  }

  /** One participant's turns since the room last asked, under the conversation its desk is on. */
  async function meetingLoadTurns(p) {
    const m = ui.meeting;
    const url = `./api/floor/turns?channel=${encodeURIComponent(m.channel)}&agent=${encodeURIComponent(p.agent)}&since=${p.cursor}&limit=500` +
      (p.session ? `&session=${encodeURIComponent(p.session)}` : '');
    try {
      const r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(POLL_TIMEOUT_MS) });
      if (!r.ok) return;
      const got = await r.json();
      if (got.session !== (p.session ?? null) && (got.session || p.session)) return;   // asked under a conversation it has left since
      const known = new Set(p.turns.map((t) => t.id));
      const fresh = (got.rows ?? []).filter((t) => !known.has(t.id));
      if (fresh.length) p.turns = p.turns.concat(fresh).sort((a, b) => a.id - b.id).slice(-600);
      p.cursor = Math.max(p.cursor, ...(got.rows ?? []).map((t) => t.id));
      if (typeof got.partial === 'string' && !ui.stream) p.partial = got.partial;
    } catch { /* the next poll asks again */ }
  }

  /** Each room message, desk by desk, against what each desk wrote. */
  function meetingFollow() {
    const m = ui.meeting;
    for (const s of m.sends) {
      for (const e of s.entries) {
        const p = meetEveryone().find((x) => x.agent === e.agent);
        const d = deskIn(m.channel, e.agent);
        if (e.opens && e.readyAt == null && d?.nudge?.ok && !d.nudge.opens) e.readyAt = Date.now();
        // The desk's note for THIS message when it has several standing
        // (two sent while it asked, OR-226), else its newest as before.
        const words = meetSquash(s.match ?? s.text);
        const note = (p?.delivery ? p.earlier ?? [] : []).find((n) => meetSquash(n.text).includes(words)) ?? p?.delivery;
        Object.assign(e, meetingEntry(e, s.match ?? s.text, p?.turns, note));
        // Behind another message whose file is still coming (fileWaitAt).
        if (e.state === 'line') e.fileAt = fileWaitAt(p?.delivery, e.fileAt, Date.now());
      }
      stampFronts(s);
      // Nothing the page does may cost somebody their own writing: a message
      // no desk took goes back into the box, as the panel's settle() does.
      if (!s.returned && s.entries.length && s.entries.every((e) => e.state === 'refused' || e.state === 'failed')) {
        s.returned = true;
        const box = $('p-text');
        if (box && s.fromBox) {
          box.value = box.value.trim() ? `${s.typed ?? s.text}\n\n${box.value}` : (s.typed ?? s.text);
          stashDraft();
        }
      }
    }
  }

  /** Each poll, in the room's window: what became of each desk, then its turns and the room's messages. */
  async function meetingTick() {
    const m = ui.meeting;
    if (m?.phase !== 'live') return;
    const now = Date.now();
    for (const p of [...m.parts]) {
      // A second session still on its way has no host yet, and is waited for
      // on its own terms rather than read as a desk that left.
      if (p.arriving) { await meetingSettleArrival(p, deskIn(m.channel, p.agent)); continue; }
      const f = deskFate(floor.channels, { channel: m.channel, agent: p.agent }, p.mem);
      const who = f.desk?.persona ?? p.agent;
      // A host gone offline reads as "left" to deskFate (its binding is not
      // live), and a host restart is exactly that for a few seconds. The
      // room keeps such a desk: it reads "away" in the row, and a message to
      // it is refused in the board's words. Only a binding that is gone —
      // Leave desk — takes a desk out.
      if (f.state === 'here' || (f.state === 'left' && f.desk?.hosted)) { p.fate = null; p.mem = boundTo(f.desk) ?? p.mem; continue; }
      if (f.state === 'moved') { meetingRemove(p.agent, `${who} moved to ${f.channel}, so it has left the meeting room: a meeting room is one floor's desks.`); continue; }
      if (p.fate?.state !== f.state) p.fate = { state: f.state, since: now };
      else if (now - p.fate.since >= FATE_GRACE_MS) {
        meetingRemove(p.agent, f.state === 'left'
          ? `${who} left its desk — the binding is gone, and its window with it — so it has left the meeting room.`
          : `${p.agent} is no longer on the board, so it has left the meeting room.`);
      }
    }
    let moved = false;
    for (const p of m.parts) {
      const d = deskIn(m.channel, p.agent);
      const sid = d?.hosted?.session_id ?? null;
      // A conversation that changed under a participant (a /clear, a
      // reopen): its turns from here are the new one's, read from the turn
      // it joined after. What is on screen stays — it was said in the room.
      if (sid !== p.session) {
        p.session = sid;
        p.cursor = p.since;
        if (sid && !String(sid).startsWith('host:')) moved = true;
      }
      if (!ui.stream) { p.delivery = d?.delivery ?? null; p.earlier = d?.delivery_earlier ?? []; }
      if (p.reopen) await meetingSettleReopen(p, d);
    }
    // A Remove whose save did not land is saved again: until it does, this
    // window does not follow the record (meetingFollowRecord), or the record
    // would put the desk back.
    if (moved || (m.removed.size && !m.saving)) meetingSave();
    // Who is in it, by the board's record, which the other side's window
    // changes too (0.16.3). A board from before sends no `meetings`, and the
    // window is then the one truth it always was. A room missing from the
    // open ones has ended, by an End somewhere else or a reload's end that
    // landed late: the touch says which, now rather than at the next 30 s.
    if (Array.isArray(floor?.meetings) && m.phase === 'live') {
      const r = floor.meetings.find((x) => x.id === m.id);
      if (r) meetingFollowRecord(r.agents ?? [], r.rev ?? 0);
      if (r) meetingFollowLead(r);
      else if (Date.now() - (m.touchedAt ?? 0) > 3000) await meetingTouch();
    }
    if (m.phase !== 'live') return;
    await Promise.all(m.parts.map(meetingLoadTurns));
    meetingFollow();
  }

  /**
   * Open the room's window: create its record, or open the one named — a
   * reload, or a Resume, which then reopens each desk on its conversation.
   * The address becomes the room's own, so a reload opens this room again
   * and neither creates another nor reopens anything a second time.
   */
  async function startMeeting(spec) {
    const m = ui.meeting = {
      id: spec.id, channel: spec.channel, phase: 'starting', error: null,
      parts: [], left: [], sends: [], notes: [], seq: 0, to: null, hide: new Set(), nodes: new Map(), room: null, sig: null,
      absent: new Set(),   // kept in the record for the next Resume, though not in the room now
      // The board's record, as this window last read it (0.16.3: a meeting
      // on a shared floor has a window on each side; meetingFollowRecord).
      recorded: new Set(), rev: -1, saving: 0, removed: new Set(), joining: new Set(), declined: new Set(),
      twinning: new Set(),   // agents a second session is being made of, chosen in Add
    };
    render();
    try {
      // A new room of nothing but desks that are in other rooms has nobody
      // to be made with: the board makes it empty, and each second session
      // joins as it is made (below).
      const got = spec.id
        ? await post('./api/floor/meeting/open', { id: spec.id, window: POP_ID })
        : await post('./api/floor/meeting', { channel: spec.channel, agents: spec.agents?.length ? spec.agents : [], empty: !spec.agents?.length, window: POP_ID });
      m.room = got.room;
      m.recorded = new Set(got.room.participants.filter((p) => !p.absent).map((p) => p.agent));
      m.others = Number(got.others) || 0;
      m.rev = got.room.rev ?? 0;
      m.id = got.room.id;
      m.channel = got.room.channel;
    } catch (err) {
      m.phase = 'failed';
      m.error = String(err.message ?? err);
      render();
      return;
    }
    try { history.replaceState(null, '', `${location.pathname}${meetingQuery({ id: m.id })}`); } catch { /* only for a reload */ }
    // A reload sends its end with keepalive as the page goes, and that can
    // land after this window's open. The touch finds the room ended and opens
    // it again — soon, rather than at the first 30 s touch, so containment
    // is off for two seconds at most.
    setTimeout(meetingTouch, 2000);
    try { window.name = meetingName(m.id); } catch { /* not ours to name */ }
    document.title = `Meeting room · ${m.channel}`;
    // What is out in other windows, before any desk is taken: the popouts
    // and other rooms answer `who` within a moment.
    say({ t: 'who' });
    await new Promise((ok) => setTimeout(ok, 300));
    await tick();
    m.phase = 'joining';
    render();
    const outs = outsNow(ui.outs, Date.now());
    // A reload brings back who was in the room, and leaves a desk the
    // record holds as absent where it was: absent, for the next Resume.
    // Resume tries every one.
    if (!spec.resume) for (const p of m.room.participants) if (p.absent) m.absent.add(p.agent);
    const steps = spec.resume
      ? meetingResumePlan(m.room, floor.channels, outs)
      : m.room.participants.filter((p) => !p.absent).map((p) => ({ agent: p.agent, persona: meetPersona(p.agent), act: 'join' }));
    const since = new Map(m.room.participants.map((p) => [p.agent, Number.isInteger(p.since) ? p.since : null]));
    for (const step of steps) {
      if (step.act === 'skip') meetingMissed(step.agent, `${step.persona} was not reopened: ${step.why}`, !!step.keep);
      else if (step.act === 'reopen') await meetingReopen(step, since.get(step.agent));
      // A second session the room had, closed when it ended: made again.
      else if (step.act === 'twin') await meetingTwin(step.base, { as: step.agent, sessionId: step.session_id, since: since.get(step.agent), keep: true });
      // Kept absent when out elsewhere only for a room that existed before
      // this window (a reload); a new room has no record to keep it in.
      // Not when another window is open on it (the other side of a shared
      // floor, 0.16.3): there, a desk this browser cannot take is in the
      // meeting all the same, and marked absent here it would leave it there.
      else await meetingJoin(step.agent, { since: since.get(step.agent), quiet: true, keep: !!spec.id && !m.others });
    }
    // The checked desks that were in another meeting room: a second session
    // of each, made now and joined as it is made (meetingTwin).
    for (const base of spec.id ? [] : spec.twins ?? []) await meetingTwin(base);
    if (spec.resume) meetingNote(`Resumed. ${m.parts.length ? `${m.parts.map((p) => meetPersona(p.agent)).join(', ')} ${m.parts.length === 1 ? 'is' : 'are'} here.` : 'Nobody could be reopened.'}`);
    const carried = takeCarried(m.id, m.parts.map((p) => p.agent));
    if (carried) { m.to = carried.to; m.hide = carried.hide; }
    m.phase = 'live';
    meetingSave();
    openMeetingStream();
    await tick();
    $('p-text')?.focus();
  }

  /**
   * The window going while its meeting is held (orchMeeting.hold): the
   * desks are let go here, as a closing window lets them go, and nothing
   * ends the record. The floor boxes them again from `meetings_held`.
   */
  function leaveHeld({ stand = false } = {}) {
    const m = ui.meeting;
    if (!m) return;
    stashDraft();
    for (const p of m.parts) {
      say({ t: 'gone', channel: m.channel, agent: p.agent, id: POP_ID, open: false, rejoin: true, ...(stand ? { stand: true } : {}) });
      p.release?.();
      p.release = null;
    }
    closeStream();
  }

  /**
   * The room's window closing in the desktop app (0.17.8): the meeting goes
   * on, standing (`stand` on /meeting/end; the board's standMeeting), with
   * its desks let go here as a held window lets them go. A person's reload is
   * the same close followed by the reloaded window's /open, which takes it
   * back. The page's own reload (floorCarry) is not a close: it says `reload`
   * and the meeting is left as it was. Said as a close it made every open
   * room standing, and the app does not reopen a standing room after a quit
   * (0.19.3, desktop-dev 11871).
   */
  function standHere({ reload = false } = {}) {
    const m = ui.meeting;
    if (!m || m.phase === 'ended' || m.phase === 'failed') return;
    if (m.id) {
      if (!reload) try { sessionStorage.setItem(RELOADED_KEY, POP_ID); } catch { /* storage blocked: a reload by hand leaves it standing */ }
      try {
        fetch('./api/floor/meeting/end', {
          method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: m.id, final: false, ...(reload ? { reload: true } : { stand: true }), window: POP_ID }),
        }).catch(() => {});
      } catch { /* the page is going */ }
    }
    leaveHeld({ stand: !reload });
  }

  /** End the meeting: every desk back on the floor, the record kept for Resume, and the window closed. */
  function endMeeting({ closing = false } = {}) {
    // `closing` is pagehide: the window may be reloading, and then says
    // `here` again in a moment (`rejoin`); End meeting and a closed window
    // both end the record, and the reload's `/open` takes it back.
    const m = ui.meeting;
    if (!m || m.phase === 'ended' || m.phase === 'failed') return;
    stashDraft();
    m.phase = 'ended';
    if (m.id) {
      try {
        // `final`: End meeting, not a window going away. A window that is
        // closing may be reloading, and the board waits a moment before it
        // closes a second session made for the room; an End is an End.
        fetch('./api/floor/meeting/end', {
          method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: m.id, final: !closing, window: POP_ID }),
        }).catch(() => {});
      } catch { /* the page is going */ }
    }
    for (const p of m.parts) {
      say({ t: 'gone', channel: m.channel, agent: p.agent, id: POP_ID, open: false, ...(closing ? { rejoin: true } : { now: true }) });
      p.release?.();
      p.release = null;
    }
    closeStream();
    closePromptMenu();
    if (closing) return;
    window.close();
    render();
  }

  /**
   * A send's key (board.mobile, "A send's key"; 0.19.11), made as the phone
   * makes it: one for each box and what is in it, the trimmed words, the
   * files and who hears. So a press after a send whose answer was lost on
   * the way back (a guest's window, through the relay) is answered as the
   * first was, and the desk has the message once. Kept through a refusal,
   * made again when anything in the box changes, and dropped once the board
   * has taken the send or the box is emptied by hand. A pick and a nudge carry none, as on the phone.
   * getRandomValues, not randomUUID: a board read over plain http on the
   * network is not a secure context, and randomUUID is missing there.
   */
  const sendKeys = new Map();
  /** The open box's name for its key: the open room's, else the open desk's. */
  const sendBox = () => (ui.meeting ? `room:${ui.meeting.channel}:${ui.meeting.id ?? 'new'}` : ui.open ? `desk:${ui.open.channel}:${ui.open.agent}` : null);
  function sendKey(box, content) {
    const sig = JSON.stringify(content);
    const was = sendKeys.get(box);
    if (was?.sig === sig) return was.key;
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    const key = `${Date.now().toString(36)}-${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
    sendKeys.set(box, { sig, key });
    return key;
  }

  /**
   * Send from the room: one /api/floor/chat per recipient, in the bulk
   * nudge's order (nudgePlan — the open windows first, so a window still
   * coming up keeps only itself waiting), each desk refused in the board's
   * own words and the rest sent anyway. The words leave the box once any
   * desk has them. Who hears is left as the chips have it: a send does not
   * put it back to everyone (meetingTo).
   */
  // `all` (the desktop app's nudge all, window attention) is every
  // participant with something waiting, whatever the chips choose. Returns
  // the send's record, or nothing when nothing was sent.
  async function sendMeeting(given = null, { nudge = false, all = false } = {}) {
    const m = ui.meeting;
    const box = $('p-text');
    const btn = document.querySelector('#floor-panel [data-act="send"]');
    const text = typeof given === 'string' ? given : (box?.value ?? '');
    const fromBox = typeof given !== 'string';
    // The box's files (issue #31) go with what is typed in it, never with a nudge.
    const att = fromBox && !nudge ? attachSendable(text, attachList()) : { ok: !!text.trim(), ids: [] };
    if (!att.ok && att.why && btn) { flash(btn, att.why); return; }
    if (m?.phase !== 'live' || !att.ok || !btn || btn.disabled) return;
    const inRoom = m.parts.map((p) => p.agent);
    // Names at the start of the box narrow this one message, and are not
    // part of it (meetingMentions); the chips decide otherwise.
    const named = typeof given === 'string' ? { to: null, text, unknown: [] }
      : meetingMentions(text, m.parts.map((p) => ({ agent: p.agent, persona: meetPersona(p.agent) })));
    if (named.unknown.length) { flash(btn, `nobody here is @${named.unknown[0]}`); return; }
    if (named.to && !named.text.trim() && !att.ids.length) { flash(btn, 'nothing to send after the names'); return; }
    const chosen = all ? inRoom : named.to ?? meetingTo(inRoom, m.to);
    if (!chosen.length) { flash(btn, 'nobody is chosen to hear it'); return; }
    // The room's Nudge goes only to the chosen desks with something waiting
    // on the board (meetingNudgeChip), so the others are not sent to check
    // in for nothing. A message goes to everyone chosen, as it always did.
    const to = nudge ? meetingNudgeChip(chosen.map((a) => deskIn(m.channel, a)).filter(Boolean), false).agents : chosen;
    if (!to.length) { flash(btn, 'nobody chosen has anything waiting'); return; }
    const desks = to.map((a) => deskIn(m.channel, a)).filter(Boolean);
    // A typed message reaches a desk whose own Claude Code is asking, held
    // until the answer (messagePlan, issue #74); a nudge waits for it.
    const plan = nudge ? nudgePlan(desks) : messagePlan(desks);
    const s = {
      seq: ++m.seq, text: named.text, typed: text, at: Date.now(), after: meetingAfter(), to, everyone: to.length === inRoom.length, fromBox,
      entries: [
        ...plan.send.map((e) => ({ ...e, state: 'line' })),
        ...plan.blocked.map((e) => ({ agent: e.agent, persona: e.persona, host: null, state: 'refused', words: e.reason })),
      ],
    };
    // Out of the box as the send starts: one set of files, every desk it goes to.
    if (att.ids.length) {
      s.files = takeChips(att.ids);
      s.match = attachMatch(s.text, s.files);
    }
    // One key for the box's message: the board keys it by desk too, so each
    // recipient has it once.
    const roomBox = `room:${m.channel}:${m.id ?? 'new'}`;
    const key = fromBox && !nudge ? sendKey(roomBox, [named.text.trim(), att.ids, to]) : null;
    m.sends.push(s);
    btn.disabled = true;
    ui.stick = true;
    render();
    let taken = 0;
    for (const e of s.entries.filter((x) => x.state === 'line')) {
      try {
        await post('./api/floor/chat', { channel: m.channel, agent: e.agent, text: s.text, ...(att.ids.length ? { files: att.ids } : {}), ...(key ? { key } : {}) });
        taken++;
        // A nudge rings the desk, here and on the floor, as the bell does.
        if (nudge) { ring(m.channel, e.agent); say({ t: 'rang', channel: m.channel, agent: e.agent }); }
      } catch (err) {
        e.state = 'refused';
        e.words = String(err.message ?? err);
      }
    }
    stampFronts(s);
    // No desk took it: the files go back above the box, as the words stay in it.
    if (!taken && s.files?.length) giveChipsBack(attachKey(), s.files);
    // And its words never left the box, so meetingFollow must not give them
    // back: it did, and the box read the message twice (0.19.11, found by
    // check-send-key-meeting), which also made it a new message for its key.
    if (!taken) s.returned = true;
    if (taken) sendKeys.delete(roomBox);
    if (taken && s.fromBox) {
      box.value = '';
      stashDraft();
      drawSlash();
    }
    btn.disabled = false;
    render();
    box?.focus();
    tick();
    return s;
  }

  /** A nudge struck on the floor for a participant: its pending line is drawn here, where its chat is. */
  function meetingNudged(agent, text) {
    const m = ui.meeting;
    const d = deskIn(m.channel, agent);
    if (!d || m.phase !== 'live') return;
    const plan = nudgePlan([d]);
    const e = plan.send[0] ? { ...plan.send[0], state: 'line' } : { agent, persona: d.persona, host: null, state: 'refused', words: plan.blocked[0]?.reason ?? '' };
    m.sends.push({ seq: ++m.seq, text, at: Date.now(), after: meetingAfter(), to: [agent], everyone: false, fromBox: false, entries: [e] });
    stampFronts(m.sends.at(-1));
    render();
  }

  /** What the room's window hears from the others. */
  function meetingHears(msg) {
    const m = ui.meeting;
    const part = msg.channel === m.channel ? m.parts.find((p) => p.agent === msg.agent) : null;
    if (msg.t === 'who') meetingAnnounce();
    else if (msg.t === 'back' && part) meetingRemove(part.agent, `${meetPersona(part.agent)} was brought back to the floor.`);
    // End meeting on the floor's box for this room: the room's own End.
    else if (msg.t === 'end' && m.id != null && String(msg.meeting) === String(m.id)) endMeeting();
    else if (msg.t === 'focus' && part) {
      // From a floor tab that holds no handle to this window
      // (raiseMeeting): the place to come to, which a window may take
      // itself to. In the desktop app the move is what raises it, since
      // Electron ignores `focus()` (raiseMeeting says why), so the move is
      // made even when the window already stands there.
      if (msg.at && msg.area) {
        try {
          const place = meetingRaisePlace(msg.at, { width: window.outerWidth, height: window.outerHeight }, msg.area);
          if (place.width !== window.outerWidth || place.height !== window.outerHeight) window.resizeTo(place.width, place.height);
          window.moveTo(place.left, place.top);
        } catch { /* not a window the page may move */ }
      }
      window.focus();
    }
    else if (msg.t === 'nudged' && part) meetingNudged(part.agent, msg.text);
    else if (msg.t === 'here' && msg.id !== POP_ID) {
      ui.outs.set(outKey(msg.channel, msg.agent), { at: Date.now(), id: msg.id, held: LOCKS && msg.held === true, meeting: msg.meeting ?? null });
    } else if (msg.t === 'gone' && msg.id !== POP_ID) {
      const o = ui.outs.get(outKey(msg.channel, msg.agent));
      if (o && (!o.id || o.id === msg.id)) ui.outs.delete(outKey(msg.channel, msg.agent));
    }
  }

  /** One stream event for one participant. */
  function meetingEvent(p, ev) {
    if (ev.type === 'turn' && ev.turn) {
      if (p.session && ev.turn.session_id && ev.turn.session_id !== p.session) return;
      if (ev.turn.id <= p.since || p.turns.some((t) => t.id === ev.turn.id)) return;
      p.turns = p.turns.concat([ev.turn]).slice(-600);
      if (ev.turn.role === 'assistant') p.partial = '';
      meetingFollow();
      render();
    } else if (ev.type === 'partial') {
      p.partial = ev.text ?? '';
      render();
    } else if (ev.type === 'delivery') {
      p.delivery = ev.delivery ?? null;
      p.earlier = ev.earlier ?? [];
      meetingFollow();
      render();
    } else if (ev.type === 'permission' || ev.type === 'state' || ev.type === 'session' || ev.type === 'compacting') {
      tick();
    }
  }

  /** One stream for every participant: through the hub (one connection for every window), or one of its own. */
  function openMeetingStream() {
    closeStream();
    const m = ui.meeting;
    if (!m?.parts.length || m.phase === 'ended') return;
    const desks = m.parts.map((p) => [m.channel, p.agent]);
    const onEvent = (c, a, ev) => {
      const p = c === ui.meeting?.channel ? ui.meeting.parts.find((x) => x.agent === a) : null;
      if (p) meetingEvent(p, ev);
    };
    if (hub && !hubFailed) {
      ui.stream = { hub: true, desks, onEvent, close() { ui.stream = null; wantHub(); } };
      wantHub();
      return;
    }
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource(`./api/floor/stream?desks=${encodeURIComponent(JSON.stringify(desks))}`);
    es.onmessage = (msg) => {
      let ev;
      try { ev = JSON.parse(msg.data); } catch { return; }
      onEvent(ev.channel, ev.agent, ev);
    };
    ui.stream = es;
  }

  /* The room's window, drawn. The shell is built once; every part of it
     after that is a slot redrawn only when what it shows changed, for the
     panel's reasons: a box rebuilt under the operator loses their typing,
     and a list rebuilt under a click loses the click. */
  function meetingShell(wrap) {
    const m = ui.meeting;
    wrap.dataset.channel = m.channel;
    // Drafts and the box's height are filed under the panel's desk; the
    // room's are its own.
    wrap.dataset.agent = `meeting-${m.id}`;
    wrap.dataset.meeting = String(m.id);
    wrap.innerHTML = `
      <div class="p-head m-head">
        <div class="p-id">
          <span class="p-persona-read">Meeting room</span>
          <span class="mono muted m-team" title="${esc(floorTitle(m.channel))}">${esc(floorTitle(m.channel))}</span>
        </div>
        <span class="m-leadslot"></span>
        <span class="m-addslot"></span>
        <button class="btn" data-act="m-end" title="Every desk goes back to the floor. The room stays in Recent meeting rooms for Resume.">End meeting</button>
      </div>
      <div class="m-parts" role="list" aria-label="In this meeting room"></div>
      <div class="p-turns" id="p-turns"></div>
      <div class="p-compose">
        <div class="m-alerts"></div>
        <div class="m-to" role="group" aria-label="Who hears this message"></div>
        ${ATTACH_SLOT}
        <textarea id="p-text" class="input" rows="3" title="${esc(MEET_BOX_HELP)}"></textarea>
        <div class="p-slash hidden" role="listbox"></div>
        <div class="p-actions">
          <span class="muted p-hint"></span>
          <button class="btn m-nudge-all" data-act="m-nudge-all"></button>
          <button class="btn m-auto none" data-auto="meeting-list" aria-label="Autopilot"><svg class="m-autoGlyph" viewBox="0 0 24 24" aria-hidden="true">${AUTO_PLANE_GLYPH}</svg></button>
          ${ATTACH_BUTTON}
          <button class="btn promptbtn" data-act="prompts" aria-label="Saved prompts" aria-haspopup="menu" aria-expanded="false"><svg class="promptGlyph" viewBox="${PROMPT_BOX}" aria-hidden="true">${PROMPT_GLYPH}</svg></button>
          <button class="btn primary" data-act="send">Send</button>
        </div>
      </div>`;
    const box = $('p-turns');
    ui.stick = true;
    box.addEventListener('scroll', () => { ui.stick = box.scrollHeight - box.scrollTop - box.clientHeight < 12; });
    $('p-text').value = loadDraft(m.channel, `meeting-${m.id}`);
    m.nodes = new Map();
  }

  /** A participant's colour: its shirt, the one thing that tells two desks apart on the floor. */
  const meetColour = (agent) => deskIn(ui.meeting.channel, agent)?.shirt ?? 'var(--muted)';
  /* And its hair, along the top of its box and its To chip (costmo, on the
     preview: "if slightly" more to recognise it by; may be undone). The
     payload's hair already falls back to DEFAULT_HAIR (src/palette.js), so
     only a desk gone from the floor has none. */
  const meetHair = (agent) => deskIn(ui.meeting.channel, agent)?.hair ?? 'var(--muted)';

  function meetingItemNode(it) {
    const m = ui.meeting;
    if (it.kind === 'turn') {
      const node = turnNode(it.turn, meetPersona(it.agent), deskIn(m.channel, it.agent));
      node.classList.add('m-said');
      node.dataset.saidBy = it.agent;
      node.style.setProperty('--m-c', meetColour(it.agent));
      return node;
    }
    if (it.kind === 'note') {
      const div = document.createElement('div');
      div.className = `t t-tool t-context m-note${it.note.kind === 'bad' ? ' m-note-bad' : ''}`;
      div.innerHTML = '<span class="t-dot"></span><span class="t-text"></span>';
      div.querySelector('.t-text').textContent = it.note.text;
      return div;
    }
    const div = document.createElement('div');
    if (it.kind === 'user') {
      const att = splitAttached(spokenText(it.turn));
      // Who typed it, read off the sender's own desk's copy, the one with no
      // "From" line, as the panel reads it: a line Gail typed in her own
      // agent's window was "you" to the owner, as every person's line was here.
      const own = Math.max(0, (it.turns ?? []).findIndex((t) => !t.from));
      const typedBy = userSpeaker(it.turns?.[own] ?? it.turn, deskIn(m.channel, it.agents[own]));
      div.className = `t t-user m-msg${typedBy === 'you' ? ' t-mine' : ''}`;
      div.innerHTML = `<div class="t-who">${esc(typedBy)} → ${esc(meetingToLine(it.agents, false, meetPersona))}<span class="t-when mono" data-at="${esc(it.turn.created_at)}">${esc(ago(it.turn.created_at))}</span></div><div class="t-body"></div>${filesHtml(att.files)}`;
      div.querySelector('.t-body').textContent = att.text;
      if (!att.text) div.querySelector('.t-body').remove();
      return div;
    }
    // A message this room sent: who it went to, its words, and under them
    // where it stands on each desk — refusals and failures named, never
    // dropped (the issue's "said, never silently skipped").
    const s = it.send;
    const settled = s.entries.some((e) => e.state === 'recorded' || e.state === 'done');
    const now = Date.now();
    const words = s.entries.map((e) => meetingEntryWord(e, s.entries, !!deskIn(m.channel, e.agent)?.nudge?.opens, s.at, now, SENDING_GRACE_MS));
    // Only this window's own sends are items of this kind: t-mine directly.
    div.className = `t t-user t-mine m-msg${settled ? '' : ` t-pending${meetingSendLook(s.entries, words)}`}`;
    const rows = s.entries.map((e, i) => {
      const w = words[i];
      return `<span class="m-deliv ${w.kind}" style="--m-c:${esc(meetColour(e.agent))}" title="${esc(w.text)}"><b>${esc(meetPersona(e.agent))}</b> ${esc(w.text)}</span>`;
    }).join('');
    div.innerHTML = `<div class="t-who">you → ${esc(meetingToLine(s.to, s.everyone, meetPersona))}</div><div class="t-body"></div>${filesHtml(s.files)}<div class="m-delivs">${rows}</div>`;
    div.querySelector('.t-body').textContent = s.text;
    if (!s.text && s.files?.length) div.querySelector('.t-body').remove();
    return div;
  }

  function meetingItemSig(it) {
    if (it.kind === 'send') {
      const now = Date.now();
      return JSON.stringify([it.send.entries.map((e) => [e.agent, meetingEntryWord(e, it.send.entries, !!deskIn(ui.meeting.channel, e.agent)?.nudge?.opens, it.send.at, now, SENDING_GRACE_MS).text]), it.send.to]);
    }
    if (it.kind === 'user') return JSON.stringify(it.agents);
    if (it.kind === 'turn') return meetPersona(it.agent);
    return '';
  }

  function renderMeeting() {
    const wrap = $('floor-panel');
    const m = ui.meeting;
    wrap.classList.remove('hidden');
    if (m.phase === 'starting' || m.phase === 'failed' || m.phase === 'ended') {
      const forKey = `meeting|${m.phase}`;
      if (ui.panelFor !== forKey) {
        ui.panelFor = forKey;
        const names = meetEveryone().filter((p) => m.parts.includes(p) || m.phase !== 'ended').map((p) => meetPersona(p.agent));
        wrap.innerHTML = `
          <div class="p-head"><div class="p-id"><span class="p-persona-read">Meeting room</span><span class="mono muted">${esc(m.channel ?? '')}</span></div></div>
          <div class="p-out">
            <p class="p-out-why"></p>
            ${m.phase === 'starting' ? '' : '<button class="btn primary" data-act="close-window">Close this window</button>'}
          </div>`;
        wrap.querySelector('.p-out-why').textContent = m.phase === 'starting'
          ? 'Opening the meeting room…'
          : m.phase === 'failed'
            ? `This meeting room could not be opened: ${m.error}`
            : `This meeting has ended.${names.length ? ` ${names.join(', ')} ${names.length === 1 ? 'is' : 'are'} back on the floor.` : ''} It is in Recent meeting rooms on the floor, if you want it again.`;
      }
      return;
    }
    if (ui.panelFor !== 'meeting|live') {
      meetingShell(wrap);
      ui.panelFor = 'meeting|live';
    }
    const outs = outsNow(ui.outs, Date.now());
    const c = floor.channels.find((x) => x.channel === m.channel);
    const inRoom = new Set(m.parts.map((p) => p.agent));

    // Add: the floor's free desks, and a new session of an agent that is in
    // another meeting (meetingAddable). A hidden desk in a meeting is drawn.
    const elsewhere = (d) => inOtherMeeting(outs.has(outKey(m.channel, d.agent)) ? ui.outs.get(outKey(m.channel, d.agent)) : null, floor.meetings, m.channel, d.agent, m.id);
    const addable = c ? meetingAddable(deskRows(c, elsewhere).drawn, new Set([...inRoom, ...m.twinning]), outs, m.channel,
      { elsewhere, refusal: (d) => seatRefusal(d, floor.hosts), mine: deskMine, desks: c.desks }) : [];
    const addSig = JSON.stringify([m.phase, addable]);
    const addSlot = wrap.querySelector('.m-addslot');
    if (addSlot.dataset.sig !== addSig) {
      addSlot.dataset.sig = addSig;
      addSlot.innerHTML = `<select class="input m-add" data-act="m-add" aria-label="Add a desk from this floor"${addable.length && m.phase === 'live' ? '' : ' disabled'}
          title="${addable.length ? 'Add an agent from this floor. One in another meeting stays there, and joins here with a new session' : 'Every other agent on this floor is in this room, in a window of its own, or another operator’s in another meeting'}">
        <option value="">${addable.length ? 'Add a desk…' : 'No desk to add'}</option>
        ${addable.map((d) => `<option value="${esc(d.agent)}"${d.again ? ' data-again="1"' : ''}${d.why ? ' disabled' : ''}>${esc(d.persona)} (${esc(d.agent)})${d.again ? ` · ${esc(d.why ?? 'new session')}` : ''}</option>`).join('')}
      </select>`;
    }

    // Who leads the meeting (0.17.14; site-designer's PROPOSAL v1 §2): one
    // select in the head, left of Add a desk. Muted "No lead" with none; the
    // flag, "Lead:" and the name in the accent with one. Any operator may set
    // it, whoever's agents they are (costmo).
    const leadSlot = wrap.querySelector('.m-leadslot');
    const leadNames = m.parts.map((p) => [p.agent, meetPersona(p.agent)]);
    // Kept, not rebuilt, while the same names stand: rebuilt on a choice (and
    // disabled while it was in flight), the select dropped keyboard focus to
    // the body (QA's L3 at 72be6cd). So it stays enabled while the change is
    // in flight (aria-busy says so; a second choice is a later change), its
    // options are written in place, and a rebuild puts focus back.
    const leadSig = JSON.stringify([m.phase, m.lead ?? null, leadNames]);
    if (leadSlot.dataset.sig !== leadSig) {
      let face = leadSlot.querySelector('.m-lead-face');
      if (!face) { face = document.createElement('span'); face.setAttribute('aria-hidden', 'true'); leadSlot.prepend(face); }
      const led = !!m.lead && leadNames.some(([a]) => a === m.lead);
      face.className = `m-lead-face${led ? ' on' : ''}${m.phase === 'live' && leadNames.length ? '' : ' off'}`;
      face.innerHTML = meetingLeadFace(leadNames, led ? m.lead : null);
      leadSlot.title = led ? `${meetPersona(m.lead)} leads this meeting` : LEAD_TITLE;
      const old = leadSlot.querySelector('.m-lead-pick');
      const had = !!old && document.activeElement === old;
      const tmp = document.createElement('div');
      tmp.innerHTML = meetingLeadSelect(leadNames, m.lead ?? null, m.phase === 'live');
      const fresh = tmp.firstElementChild;
      if (old && old.options.length === fresh.options.length && [...old.options].every((o, i) => o.value === fresh.options[i].value)) {
        [...fresh.options].forEach((o, i) => { old.options[i].textContent = o.textContent; old.options[i].selected = o.selected; });
        old.className = fresh.className;
        old.disabled = fresh.disabled;
      } else {
        if (old) old.replaceWith(fresh); else leadSlot.appendChild(fresh);
        if (had && !fresh.disabled) fresh.focus();
      }
      leadSlot.dataset.sig = leadSig;
    }
    const pick = leadSlot.querySelector('.m-lead-pick');
    if (pick) pick.setAttribute('aria-busy', m.leadBusy ? 'true' : 'false');

    // Who is in it, each with its state at a glance, its stop sign and a way
    // back to the floor.
    const partsEl = wrap.querySelector('.m-parts');
    const parts = m.parts.map((p) => {
      const d = deskIn(m.channel, p.agent);
      const st = d ? deskState(d) : 'away';
      return {
        p, d, st, word: p.reopen ? 'reopening…' : deskWaiting(d) ? 'waiting' : MEET_STATE_WORD[st] ?? st, stop: stopBlock(d),
        waits: d ? waitingWords(deskWaiting(d)) : '',
        pills: d ? signPills(d) : [], nudge: d?.nudge ?? null, off: m.hide.has(p.agent),
      };
    });
    const partsSig = JSON.stringify(parts.map((x) => [x.p.agent, m.lead === x.p.agent, x.d?.persona, x.d?.shirt, x.d?.hair, x.st, x.word, x.waits, x.stop, x.pills, x.nudge, x.off, x.d?.autopilot?.on ? (x.d.autopilot.paused ? 2 : 1) : 0]));
    if (partsEl.dataset.sig !== partsSig) {
      partsEl.dataset.sig = partsSig;
      // Boxes that moved up into a gap: the second press of a double one on a
      // ✕ is not for the box that has just arrived under it (m-remove).
      // One that joins stands last and moves nobody, and so does the last
      // one leaving: the next press after that is meant.
      const who = m.parts.map((x) => x.agent);
      if (m.drawnWho?.some((a, i) => a !== who[i] && who.includes(a))) m.movedAt = performance.now();
      m.drawnWho = who;
      // The row is drawn whole, and a poll redraws it whenever a desk's
      // state changes, so focus inside it is put back on the same control
      // of the same desk afterwards. Without that, Enter on a box worked
      // once: the next state change left focus on the body (seen in
      // check-meeting.mjs, one run in two).
      const held = partsEl.contains(document.activeElement) ? document.activeElement : null;
      const heldAt = held && {
        agent: held.closest('[data-for-agent]')?.dataset.forAgent, act: held.dataset.act,
        which: held.dataset.which ?? null, kind: held.dataset.kind ?? null,
      };
      // Two rows (costmo): the name, its state and the way out, then the
      // desk's badges. The badges are the desk's own pills — unread,
      // assigned, claimed — its bell and its stop sign:
      // what the floor draws on the desk, so a participant's waiting
      // messages and the way to nudge it are on the room's row too. A pill
      // opens the floor's own dialog (openPill), the bell is the floor's
      // own strike(). They are drawn in the order they stand in, from the
      // left: claimed, assigned, unread, bell, stop (MEET_PILL_ORDER; the
      // stylesheet's columns), so Tab follows what is seen (Jira OR-230).
      const bellTitle = (who, n) => (!n?.ok ? `Can't nudge ${who}: ${n?.reason ?? 'nothing is known about this desk yet'}`
        : n.opens ? `Nudge ${who} — opens its window first, resuming its conversation` : `Nudge ${who}: type “nudge” into its window`);
      // The box itself is a control (costmo, 2026-11-14): a click on it that
      // is not on one of its buttons chooses whose parts of the transcript
      // are shown (meetingShowClick, the To chips' rule since 0.16.3;
      // meetingShown). Every button in it carries a data-act of
      // its own, and the click handler takes the nearest, so the box only
      // ever gets the clicks that landed on none of them.
      const showTitle = (agent, who) => meetingShowTitle(m.parts.map((x) => x.agent), m.hide, agent, who);
      partsEl.innerHTML = parts.length ? parts.map(({ p, d, st, word, stop, pills, nudge, off }) => `
        <span class="m-part s-${esc(st)}${pills.some((x) => x.act === 'unread') ? ' has-unread' : ''}${off ? ' m-off' : ''}" role="listitem" tabindex="0" data-act="m-show" data-shown="${off ? 'no' : 'yes'}" title="${esc(showTitle(p.agent, d?.persona ?? p.agent))}" data-for-channel="${esc(m.channel)}" data-for-agent="${esc(p.agent)}" style="--m-c:${esc(d?.shirt ?? 'var(--muted)')};--m-h:${esc(d?.hair ?? 'var(--muted)')}">
          <span class="m-row m-row-name">
          ${m.lead === p.agent ? `<span class="m-lead" title="${esc(LEAD_TITLE)}"><svg class="m-leadGlyph" viewBox="0 0 16 16" role="img" aria-label="Lead">${LEAD_FLAG}</svg></span>` : ''}<b>${esc(d?.persona ?? p.agent)}</b>
          <span class="m-state">${esc(word)}</span>${off ? '<span class="m-off-word">hidden</span>' : ''}
          <button class="btn m-remove" data-act="m-remove" title="Take ${esc(d?.persona ?? p.agent)} out of the meeting room: back on the floor, its own chat working there again" aria-label="Remove ${esc(d?.persona ?? p.agent)} from the meeting room">✕</button>
          </span>
          <span class="m-row m-row-badges">
          ${MEET_PILL_ORDER.flatMap((cls) => pills.filter((x) => x.cls === cls)).map((x) => `<button type="button" class="m-pill m-pill-${esc(x.cls)}" data-act="m-pill" data-which="${esc(x.act)}" data-kind="${esc(x.kind ?? '')}" title="${esc(x.title)}">${esc(x.mark)} ${x.n}</button>`).join('')}
          <button class="btn m-bell${d?.autopilot?.on ? (d.autopilot.paused ? ' auto-paused' : ' auto-on') : ''}" data-act="m-nudge" ${nudge?.ok ? '' : 'disabled'} title="${esc(bellTitle(d?.persona ?? p.agent, nudge))}" aria-label="${esc(bellTitle(d?.persona ?? p.agent, nudge))}">${BELL_GLYPH}</button>
          <button class="btn stopbtn m-stop" data-act="stop" ${stop ? 'disabled' : ''} title="${esc(stop ?? `Stop ${d?.persona ?? p.agent}`)}" aria-label="${esc(stop ? `Cannot stop ${d?.persona ?? p.agent}` : `Stop ${d?.persona ?? p.agent}`)}"><svg class="stopGlyph" viewBox="${STOP_BOX}" aria-hidden="true"><polygon points="${STOP_PTS}" /></svg></button>
          </span>
        </span>`).join('') : '<span class="muted m-empty">Nobody is in this meeting room. Add a desk from the floor, or end it.</span>';
      if (heldAt?.agent && heldAt.act) {
        const part = [...partsEl.querySelectorAll('.m-part')].find((n) => n.dataset.forAgent === heldAt.agent);
        const again = heldAt.act === 'm-show' ? part
          : [...(part?.querySelectorAll(`[data-act="${heldAt.act}"]`) ?? [])].find((n) => (n.dataset.which ?? null) === heldAt.which && (n.dataset.kind ?? null) === heldAt.kind);
        again?.focus();
      }
    }

    // Each participant's prompt, labelled with its desk: one box each, drawn
    // by the panel's own drawAlert and answered by the panel's own handlers.
    const alerts = wrap.querySelector('.m-alerts');
    for (const node of [...alerts.children]) if (!inRoom.has(node.dataset.forAgent)) node.remove();
    for (const { p, d } of parts) {
      if (!d) continue;
      let node = [...alerts.children].find((n) => n.dataset.forAgent === p.agent);
      if (!node) {
        node = document.createElement('div');
        node.className = 'm-alert';
        node.dataset.forChannel = m.channel;
        node.dataset.forAgent = p.agent;
        node.innerHTML = '<div class="m-alert-who"></div><div class="p-alert-slot"></div>';
        alerts.appendChild(node);
      }
      node.style.setProperty('--m-c', d.shirt ?? 'var(--muted)');
      node.querySelector('.m-alert-who').textContent = d.persona;
      const h = d.hosted;
      drawAlert(node.querySelector('.p-alert-slot'), d, m.channel, p.agent, !!h?.live && h?.held !== 'editor');
      const form = node.querySelector('.p-ask');
      if (form) askWarn(form);
    }

    // Who hears the room's messages: everyone, unless the chips narrow it.
    const inRoomNow = m.parts.map((p) => p.agent);
    const to = meetingTo(inRoomNow, m.to);
    const everyone = to.length === m.parts.length;
    const toEl = wrap.querySelector('.m-to');
    const toSig = JSON.stringify([m.parts.map((p) => [p.agent, meetPersona(p.agent), meetColour(p.agent), meetHair(p.agent)]), to, m.lead ?? null]);
    if (toEl.dataset.sig !== toSig) {
      toEl.dataset.sig = toSig;
      toEl.innerHTML = m.parts.length ? `<span class="muted m-to-label">To</span>
        <button type="button" class="chip${everyone ? ' on' : ''}" data-act="m-to-all" aria-pressed="${everyone}">everyone</button>
        ${m.parts.map((p) => `<button type="button" class="chip m-to-one${to.includes(p.agent) ? ' on' : ''}" data-act="m-to" data-agent="${esc(p.agent)}" aria-pressed="${to.includes(p.agent)}" title="${esc(meetingToTitle(inRoomNow, m.to, p.agent, meetPersona(p.agent)))}" style="--m-c:${esc(meetColour(p.agent))};--m-h:${esc(meetHair(p.agent))}">${m.lead === p.agent ? `<svg class="m-leadGlyph" viewBox="0 0 16 16" aria-label="Lead">${LEAD_FLAG}</svg>` : ''}${esc(meetPersona(p.agent))}</button>`).join('')}` : '';
    }
    const ta = $('p-text');
    ta.placeholder = ui.boardDown ? ui.boardDown : meetingPlaceholder(to, everyone, meetPersona);
    const named = meetingMentions(ta.value, m.parts.map((p) => ({ agent: p.agent, persona: meetPersona(p.agent) })));
    wrap.querySelector('[data-act="send"]').disabled = !(named.to?.length || to.length) || m.phase !== 'live' || !!ui.boardDown;
    // Files go to every desk the message does (costmo, 2026-11-17); a desk
    // whose host takes none is refused by the board, said under the message.
    gateAttach(m.phase === 'live');
    drawAttach();
    // Auto-nudge for the room (brief §5): opens the list for who is in it.
    {
      const autoBtn = wrap.querySelector('[data-auto="meeting-list"]');
      const st = autoRows(m.parts.map((x) => deskIn(m.channel, x.agent)).filter(Boolean));
      const onN = st.rows.filter((r) => !r.why && r.d.autopilot?.on).length;
      const n = autoCount(onN, st.paused, st.can);
      // An icon, its colour the state (costmo, 2026-12-02, by dialog: fewer
      // words on the bar; site-designer's drawing): the bell in its ring, a
      // desk's Autopilot mark. The paperclip's ink when none is on, amber for
      // some, blue for all; any paused is amber with the ring in four dashes,
      // as a desk's ring is. The words are the button's name and its hover.
      const level = st.paused ? 'paused' : !onN ? 'none' : onN >= st.can ? 'all' : 'some';
      const text = !n ? 'Autopilot off' : st.paused ? `Autopilot · ${n}` : `Autopilot · ${n} on`;
      for (const c of ['none', 'some', 'all', 'paused']) autoBtn.classList.toggle(c, c === level);
      autoBtn.setAttribute('aria-label', text);
      autoBtn.title = `${text}\n${AUTO_EXPLAIN}`;
      autoBtn.disabled = !st.can || m.phase !== 'live';
    }
    const nudgeBtn = wrap.querySelector('[data-act="m-nudge-all"]');
    const nudgeChip = meetingNudgeChip(to.map((a) => deskIn(m.channel, a)).filter(Boolean), everyone);
    // One line, at most the button's max-width: the name cut with "…" in
    // a span of its own, the count after it in another, so "(4)" is
    // never what is lost. When the name is cut, the whole label leads the
    // hover, which is where it is read; uncut, the hover is as it was.
    // (One name at most since Jira OR-231: several chosen are a number.)
    if (nudgeBtn.textContent !== nudgeChip.text) {
      const names = document.createElement('span');
      names.className = 'm-nudge-who';
      names.textContent = nudgeChip.label;
      const count = document.createElement('span');
      count.className = 'm-nudge-n';
      count.textContent = nudgeChip.count;
      nudgeBtn.replaceChildren(names, count);
    }
    nudgeBtn.disabled = nudgeChip.disabled || m.phase !== 'live';
    nudgeBtn.classList.toggle('waiting', nudgeChip.waiting);
    // Hiding a desk's conversation does not stop it hearing: say so while
    // one that will hear this is hidden, or its reply arrives unseen. That,
    // and names at the start of the box, are all the line says
    // (meetingHint): who the chips choose is on the chips. It takes only the
    // room the buttons leave, two lines of it (the stylesheet), so it comes
    // and goes without moving one; cut, it is whole on its hover.
    const hintEl = wrap.querySelector('.p-hint');
    const hint = m.parts.length ? meetingHint(named, to, m.hide, meetPersona, m.parts.length) : '';
    if (hintEl.textContent !== hint) hintEl.textContent = hint;
    const hintTitle = hint && hintEl.scrollHeight > hintEl.clientHeight + 1 ? hint : '';
    if (hintEl.title !== hintTitle) hintEl.title = hintTitle;
    // Whether the name is cut is read off the button as drawn. (It was once
    // read before the hint was written, when the hint took its own width out
    // of this row: the long hint of the choice being left squeezed "Nudge
    // all" into a cut, and its hover kept the label. QA, R2 on f735c69.)
    const nudgeWho = nudgeBtn.querySelector('.m-nudge-who');
    const namesCut = !!nudgeWho && nudgeWho.scrollWidth > nudgeWho.clientWidth + 1;
    nudgeBtn.title = namesCut ? `${nudgeChip.text}\n${nudgeChip.title}` : nudgeChip.title;

    // The transcript: keyed, so a turn on screen stays exactly where it is,
    // and a message's line of deliveries is redrawn in place as each lands.
    const box = $('p-turns');
    const every = meetingItems(meetEveryone(), m.sends, m.notes);
    const items = meetingShown(every, m.hide);
    const want = new Set(items.map((it) => it.key));
    for (const [k, node] of m.nodes) if (!want.has(k)) { node.remove(); m.nodes.delete(k); }
    box.querySelector('.q-empty')?.remove();
    for (const node of box.querySelectorAll('.t-partial')) node.remove();
    let prev = null;
    for (const it of items) {
      let node = m.nodes.get(it.key);
      const sig = meetingItemSig(it);
      if (!node || node.dataset.sig !== sig) {
        const fresh = meetingItemNode(it);
        fresh.dataset.sig = sig;
        fresh.dataset.key = it.key;
        if (node) node.replaceWith(fresh);
        m.nodes.set(it.key, fresh);
        node = fresh;
      }
      const at = prev ? prev.nextSibling : box.firstChild;
      if (node !== at) box.insertBefore(node, at);
      prev = node;
    }
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'q-empty';
      empty.textContent = every.length ? 'Every conversation here is hidden. Click a name above to show it again.'
        : m.parts.length ? 'Say something to the room. Each desk’s replies come back here, labelled with its name.' : '';
      box.appendChild(empty);
    }
    // Replies being written right now, one per desk, at the bottom.
    for (const p of m.parts) {
      if (!p.partial || m.hide.has(p.agent)) continue;
      const node = document.createElement('div');
      node.className = 't t-assistant t-partial m-said';
      node.style.setProperty('--m-c', meetColour(p.agent));
      node.innerHTML = `<div class="t-who">${esc(meetPersona(p.agent))}<span class="t-when mono">typing…</span></div><div class="t-body"></div>`;
      node.querySelector('.t-body').textContent = p.partial;
      box.appendChild(node);
    }
    for (const w of wrap.querySelectorAll('.t-when[data-at]')) w.textContent = ago(w.dataset.at);
    fitBox();
    if (ui.stick) box.scrollTop = box.scrollHeight;
  }

  /* The floor's half: open a room from the selection toolbar, resume one
     from the Recent list. Both are clicks, so window.open runs inside them:
     the browser blocks a popup the page opens on its own. */
  const meetSelNote = new Map();   // channel -> what the last Meeting room click came to, for the toolbar's line
  function openMeetingRoom(channel) {
    const outs = outsNow(ui.outs, Date.now());
    const chip = meetingChip(checkedHere(channel), outs, channel, (d) => (meetBoxOf(channel, d.agent) ? seatAgain(d, floor.hosts) : null));
    if (chip.disabled) return;
    const key = `new-${Math.random().toString(36).slice(2, 8)}`;
    let w = null;
    // `twins`: the checked desks that are in another meeting room. They are
    // not taken out of it, and nothing here marks them: the window makes a
    // second session of each, and that desk says `here` when it joins.
    try { w = window.open(`${location.pathname}${meetingQuery({ channel, agents: chip.agents, twins: chip.twins })}`, meetingName(key), popoutFeatures(meetingPlace(window.screen))); } catch { w = null; }
    // A blocked window is an action that did nothing, so the room stays
    // selecting with its checks: the remedy is the same click again, and
    // closing would have the operator check every desk a second time.
    if (!w) { meetSelNote.set(channel, 'meeting room: the browser blocked the window'); render(); return; }
    meetSelNote.delete(channel);
    // Out from this click, as a detach is: the floor's composer for each
    // desk goes now. The window's own `here` replaces these within a moment.
    // `batch` is this click: the desks stand in one box on the floor from
    // now, and the window's first word gives that box its room (the floor's
    // `here` handler).
    for (const a of chip.agents) {
      ui.outs.set(outKey(channel, a), { at: Date.now(), id: null, meeting: 'new', batch: key });
      ui.popWins.set(outKey(channel, a), w);
    }
    // The window is open, so the selection is done with (doneActing).
    doneActing(channel, ui.select.get(channel));
  }

  /**
   * "In a meeting", clicked: the room's window comes to the front, centred
   * on the pointer and on the pointer's screen (meetingRaisePlace). `at` is
   * the pointer in screen coordinates.
   *
   * The floor does it through the window's handle when it has one (it
   * opened the room, or was handed it by `floorAdopt`): only the page that
   * opened a window, acting on a click, is let to raise it. Focus first,
   * because a minimized window has no place to be moved to until it is
   * back; then the size, if the window is larger than this screen; then
   * the place; then focus again, for a browser that orders by the last
   * call. A window on another screen needs the browser's leave to cross
   * (`across`, below), asked once. A floor tab with no handle asks the room's window to do the same
   * to itself (`focus`, carrying the place). A window may move itself, and
   * whether it may raise itself is the browser's to decide, so that path is
   * the best this tab can do and not a promise.
   *
   * In the desktop app the move is the raise. Electron ignores a page's
   * `focus()` on a window entirely: no restore, no focus, no event in the
   * app's main (measured on Electron 45.2.3, 2026-11-19; a minimized room
   * was moved while minimized and nothing showed). A page's `moveTo` does
   * reach main, as `content-bounds-updated`, and the app restores, shows and
   * focuses the window there. So this and the room's `focus` handler are the
   * only places the page moves a window, and a page-driven move added for
   * anything else would raise that window in the app.
   */
  function raiseMeeting(channel, key, at) {
    // A meeting kept with no window: there is nothing to raise, so its room
    // is opened (0.14.4). The click is the gesture a browser asks for.
    if (meetingKept(channel, key)) { openHeldRoom(Number(key)); return; }
    const keys = [...ui.outs].filter(([k, o]) => k.startsWith(`${channel}|`) && meetBoxKey(o) === key && outsNow(new Map([[k, o]]), Date.now()).size).map(([k]) => k);
    if (!keys.length) return;
    const area = screenArea(at);
    const w = keys.map((k) => ui.popWins.get(k)).find((x) => x && !x.closed) ?? null;
    if (w) {
      try {
        w.focus();
        const was = { left: w.screenX, top: w.screenY, width: w.outerWidth, height: w.outerHeight };
        const place = meetingRaisePlace(at, { width: w.outerWidth || MEET_W, height: w.outerHeight }, area);
        const put = () => {
          if (place.width !== w.outerWidth || place.height !== w.outerHeight) w.resizeTo(place.width, place.height);
          w.moveTo(place.left, place.top);
          w.focus();
        };
        put();
        // On another screen, the move above stopped at that screen's edge
        // unless the leave was already given; with it, the same move lands.
        if (meetingElsewhere(was, area)) across().then((ok) => { try { if (ok && !w.closed) put(); } catch { /* closed meanwhile */ } });
        return;
      } catch { /* closed under the click, or no longer ours to move: ask it instead */ }
    }
    const ask = () => say({ t: 'focus', channel, agent: keys[0].slice(channel.length + 1), at, area });
    ask();
    // Where that window stands is not this tab's to read, so on a desktop
    // of several screens the leave is asked for, and the window asked again.
    across().then((ok) => { if (ok) ask(); });
  }

  /** The pointer of a click, in screen coordinates; for a key press or a click with no pointer behind it, the middle of the control it was made on. */
  function pointerOf(e, node) {
    if (e.isTrusted && (e.screenX || e.screenY)) return { x: e.screenX, y: e.screenY };
    const r = node.getBoundingClientRect();
    return {
      x: window.screenX + (window.outerWidth - window.innerWidth) / 2 + r.left + r.width / 2,
      y: window.screenY + (window.outerHeight - window.innerHeight) + r.top + r.height / 2,
    };
  }

  /**
   * End meeting, on a box's placard on the floor (costmo, 2026-11-16): at
   * once, as the room's own End meeting button does it, and by the same
   * code. The floor tells the room's window to end (`end`), and the window
   * ends the record, says `gone` for each desk and closes: the desks
   * leaving is what takes the box away, so nothing here calls the meeting
   * over. The floor does not end the board's record itself: while the
   * window stood, its next touch would open the record again.
   *
   * A window that has not ended MEET_END_CLOSE_MS later did not hear it. One
   * loaded before this build knows no `end`. The floor then closes it by
   * its handle, when it has one (it opened the window, or was handed it by
   * `floorAdopt`), and a closed window ends its meeting as it always has.
   * With neither, the placard is a button again after MEET_END_MS and the
   * box still stands, which is the truth: the meeting is still on.
   *
   * Only a window that was asked is closed: the handles held at the press,
   * and only while one still holds a desk of this room. A room is known by
   * its number, and Resume reuses the number, so a room ended from the
   * floor and resumed inside MEET_END_CLOSE_MS stood under the same key
   * when the timer read it, and the floor closed the resumed room's new
   * window. Seen on check-meeting-box's own fixture, where Resume landed
   * 0.6 s after the End (PR #56, found writing finding 1's rows).
   */
  function endMeetingHere(channel, id) {
    const key = String(id);
    if (!key || meetEndingNow(key)) return;
    // A meeting kept with no window (0.14.4) has no window to tell: the
    // board ends it, as the room's End would, and the next payload no longer
    // holds it, which is what takes the box away.
    if (meetingKept(channel, key)) {
      ui.meetEnding.set(key, Date.now());
      render();
      post('./api/floor/meeting/end', { id: Number(key), final: true })
        .then(() => { for (const [k, o] of [...ui.outs]) if (o.kept && String(o.meeting) === key) ui.outs.delete(k); })
        .catch(() => {})
        .finally(() => { tick().then(() => { ui.meetEnding.delete(key); render(); }); });
      return;
    }
    ui.meetEnding.set(key, Date.now());
    say({ t: 'end', channel, meeting: id });
    render();
    const still = () => [...ui.outs].filter(([k, o]) => String(o.meeting) === key && k.startsWith(`${channel}|`) && outsNow(new Map([[k, o]]), Date.now()).size).map(([k]) => k);
    const asked = new Set(still().map((k) => ui.popWins.get(k)).filter((w) => w && !w.closed));
    setTimeout(() => {
      const holding = new Set(still().map((k) => ui.popWins.get(k)));
      for (const w of asked) if (!w.closed && holding.has(w)) { try { w.close(); } catch { /* not ours to close */ } }
    }, MEET_END_CLOSE_MS);
    setTimeout(() => {
      if (!meetEndingNow(key)) ui.meetEnding.delete(key);
      render();
    }, MEET_END_MS + 50);
  }

  /**
   * Meetings the board kept while no window showed them (heldPlan, in "a
   * meeting on the floor: what the page decides"). Their desks are written
   * into `ui.outs` as kept, and in the desktop app each meeting no window
   * shows is opened again, once per page. The app keeps no list of rooms:
   * this is how a room comes back after the app was quit with it open.
   *
   * Several floor windows load together at the app's launch, so the open is
   * behind a Web Lock per meeting, held long enough for the room's own
   * `/open` to clear `held_at`, after which no floor is told of it. And it
   * waits until the page has been up HELD_OPEN_AFTER_MS, so a room window
   * that is already open has answered `who` first.
   */
  const HELD_OPEN_AFTER_MS = 1500;
  const HELD_LOCK_MS = 20_000;
  const pageAt = Date.now();
  // How long a desk a room window here let go of is not kept for its
  // meeting: a poll answered just before the board heard the End (or the
  // Remove) still lists it, and kept, it was boxed again for a moment and
  // read as open in a window, so Recent meeting rooms left the room out
  // (check-meeting, 0.16.3).
  const LEFT_HERE_MS = 6000;
  function keepHeld() {
    const now = Date.now();
    for (const [k, l] of ui.leftHere) if (now - l.at > LEFT_HERE_MS) ui.leftHere.delete(k);
    const list = (floor?.meetings ?? floor?.meetings_held ?? []).map((x) => ({
      // A held meeting is not: its window let its desks go on purpose (the
      // app quitting, orchMeeting.hold), and the board said held first, so
      // no poll from before can read it ended (check-meeting-held).
      ...x, agents: (x.agents ?? []).filter((a) => x.held !== false || ui.leftHere.get(`${x.channel}|${a}`)?.meeting !== String(x.id)),
    }));
    const listed = new Set(list.map((x) => String(x.id)));
    const plan = heldPlan(list, ui.outs, now, POP_TTL_MS);
    let changed = plan.drop.length > 0;
    // Dropped as an ordinary entry that lapses in POP_TTL_MS, not at once:
    // a meeting stops being held the moment its room's window opens it, and
    // that window says `here` for its desks a moment later. Deleted at once,
    // the desks stood on the floor in between.
    for (const k of plan.drop) {
      const o = ui.outs.get(k);
      // One ended from this floor goes at once: there is no window coming.
      // So does one the board no longer has open at all (ended anywhere).
      if (ui.meetEnding.has(String(o?.meeting)) || !listed.has(String(o?.meeting))) ui.outs.delete(k);
      else ui.outs.set(k, { at: Date.now(), id: null, held: false, meeting: o?.meeting ?? null });
    }
    for (const [k, o] of plan.set) {
      const was = ui.outs.get(k);
      if (!was?.kept || was.meeting !== o.meeting) changed = true;
      ui.outs.set(k, o);
    }
    if (changed) { render(); if (ui.open) renderPanel(); }
    if (!APP_UA.test(navigator.userAgent ?? '') || Date.now() - pageAt < HELD_OPEN_AFTER_MS) return;
    for (const id of plan.open) {
      if (ui.heldTried.has(id)) continue;
      ui.heldTried.add(id);
      if (LOCKS) {
        navigator.locks.request(`orch.meeting-held:${id}`, { ifAvailable: true }, async (lock) => {
          if (!lock) return;
          openHeldRoom(id);
          await new Promise((ok) => setTimeout(ok, HELD_LOCK_MS));
        }).catch(() => {});
      } else openHeldRoom(id);
    }
  }

  /** A kept meeting's room, opened: its window opens the record and takes its desks back, as a reload does. */
  function openHeldRoom(id) {
    let w = null;
    try { w = window.open(`${location.pathname}${meetingQuery({ id })}`, meetingName(id), popoutFeatures(meetingPlace(window.screen))); } catch { w = null; }
    return !!w;
  }

  /**
   * Is this meeting kept with no window showing it? The board says so
   * (`meetings_held`), or every desk the floor has in it is a kept entry.
   * The board first: a room's window closing on a hold says `gone` with
   * `rejoin`, so for a moment its desks read as a window's that may come
   * back, and End pressed then was sent to a window that was not there.
   */
  function meetingKept(channel, key) {
    if ((floor?.meetings_held ?? []).some((m) => m.channel === channel && String(m.id) === String(key))) return true;
    // No window on this side shows it (`held_other`: a standing meeting, a
    // phone's or one whose app window was closed, 0.17.8; or the other side's
    // on a shared floor): a click opens a room here, by 0.16.3's rule. Read
    // off the board, because a desk's entry here can still be the closed
    // window's for POP_TTL_MS (keepHeld's drop), and the click then asked a
    // window that was gone to come forward (check-meeting-held, 0.17.8).
    const board = (floor?.meetings ?? []).find((m) => m.channel === channel && String(m.id) === String(key));
    if (board?.held_other && !(board.agents ?? []).some((a) => { const w = ui.popWins.get(`${channel}|${a}`); return !!w && !w.closed; })) return true;
    const mine = [...ui.outs].filter(([k, o]) => k.startsWith(`${channel}|`) && meetBoxKey(o) === key);
    return mine.length > 0 && mine.every(([, o]) => o.kept);
  }

  /** The rooms open in a window now, by id: the Recent list leaves them out, and Resume of one brings it to the front. */
  window.floorOpenMeetings = () => {
    const open = new Map();
    for (const [k, o] of ui.outs) if (o.meeting && o.meeting !== 'new' && outsNow(new Map([[k, o]]), Date.now()).size) open.set(String(o.meeting), k);
    return open;
  };

  /* ---------- detached lists: what the page decides ---------- */
  // 0.17.7 (costmo, 2026-12-04): the phone's Needs you and Meetings, as
  // windows of their own on the desktop. "Needs you" is the left-hand
  // button of the floor's head (it replaced "The floor"), "Meetings" the
  // right-hand one beside Take a desk and History. Each opens one window
  // per browser (a second press brings it to the pointer), and each draws
  // what the board already says on /api/floor: `needs[]` and `meetings[]`,
  // the lists a phone reads, so a phone and a desktop never disagree about
  // what waits. Pure, and lifted into test/floor.mjs between this comment
  // and "detached lists: the drawing".

  /** Which list a page is the window of: `?needs=1` or `?meetings=1`, else null. */
  function listWinOf(search) {
    const q = new URLSearchParams(search ?? '');
    if (q.get('needs') === '1') return 'needs';
    if (q.get('meetings') === '1') return 'meetings';
    return null;
  }
  /* Where each opens: centred on the press, this size. Needs you is wide
     enough for two columns, as the iPad first shows it (costmo: "I prefer
     the iPad layout as a default -- multicolumn"); Meetings is the tablet's
     side panel. */
  const LIST_WIN_SIZE = { needs: { width: 1100, height: 720 }, meetings: { width: 440, height: 640 } };
  const listWinName = (kind) => `orch-list:${kind}`;
  const listLockName = (kind) => `orch.list:${kind}`;
  const LIST_TITLE = { needs: 'Needs you', meetings: 'Meetings' };

  /* What kind of thing a Needs you row is. The board types it (permission,
     question, error, nudge); an error that is Claude Code's own (`api_error`:
     a usage limit, an overload) is "Paused", as the phone has it, because
     it passes by itself. */
  const NEED_KINDS = ['question', 'permission', 'paused', 'error', 'nudge'];
  function needKind(n) {
    if (n?.type === 'nudge' || n?.type === 'question' || n?.type === 'permission') return n.type;
    return n?.code === 'api_error' ? 'paused' : 'error';
  }
  const NEED_KIND_HEAD = { question: 'Questions', permission: 'Permissions', paused: 'Paused', error: 'Stopped', nudge: 'Messages waiting' };

  /**
   * The Needs you button (costmo, 2026-12-04): grey when nothing needs the
   * operator, amber when a decision or a permission waits ("orange/amber
   * when there's a pending decision or permission"), blue for the rest:
   * nudges, and paused and stopped agents (site-designer's spec v1, (b));
   * amber over blue. A nudge row the operator just rang (`due` false) is not
   * counted, as the phone's tab does not count it. Another operator's
   * permission is never on `needs[]` for this viewer, so it is not counted.
   */
  function needsTone(needs) {
    const due = (needs ?? []).filter((n) => n.type !== 'nudge' || n.due);
    const asks = due.filter((n) => n.type === 'question' || n.type === 'permission').length;
    return { tone: asks ? 'amber' : due.length ? 'blue' : 'grey', count: due.length, asks, nudges: due.length - asks };
  }

  /** The Meetings button: blue with a count while any meeting is open on the board, grey when none is. */
  function meetingsTone(meetings) {
    const n = (meetings ?? []).length;
    return { tone: n ? 'blue' : 'grey', count: n };
  }

  /* How the list is grouped: the operator's choice, kept in this browser.
     Teams by default (costmo, 2026-12-04; the phone's first is None). */
  const NEEDS_GROUPINGS = [
    { id: 'none', label: 'None', detail: 'Every item, oldest first' },
    { id: 'teams', label: 'Teams', detail: 'By team, then by meeting' },
    { id: 'types', label: 'Types', detail: 'Questions, permissions, paused, stopped, messages' },
  ];
  const NEEDS_GROUPING_KEY = 'orch.needsGrouping';
  const readNeedsGrouping = (v) => (NEEDS_GROUPINGS.some((g) => g.id === v) ? v : 'teams');

  const sinceMs = (s) => { const v = Date.parse(s ?? ''); return Number.isFinite(v) ? v : Infinity; };

  /**
   * The list's sections under a grouping, the phone's rule (its needs.ts,
   * design v2.26, N3), over the board's `needs[]`, which is oldest first:
   *   none   every item a row, oldest first, no heading
   *   teams  a section per team (floor), the team with the oldest item
   *          first: its agents at their desks, then each of its meetings
   *          under a heading of its own; in each block two or more nudges
   *          are ONE row ("all nudges from a meeting room should collapse
   *          into one line item")
   *   types  a section per kind, in NEED_KINDS order
   */
  function needSections(needs, grouping) {
    const items = (needs ?? []).map((n) => ({ ...n, kind: needKind(n) }));
    if (!items.length) return [];
    const single = (list) => list.map((n) => ({ row: 'item', key: n.key, item: n }));
    const collapsed = (key, block) => {
      const nudges = block.filter((n) => n.kind === 'nudge');
      const rows = single(block.filter((n) => n.kind !== 'nudge'));
      if (nudges.length > 1) rows.push({ row: 'nudges', key: `${key}/nudges`, items: nudges, since: nudges[0].since ?? null });
      else rows.push(...single(nudges));
      const at = (r) => sinceMs(r.row === 'item' ? r.item.since : r.since);
      return rows.map((r, i) => [r, i]).sort((a, b) => at(a[0]) - at(b[0]) || a[1] - b[1]).map(([r]) => r);
    };
    if (grouping === 'none') return [{ key: 'all', heading: null, rows: single(items), items }];
    if (grouping === 'types') {
      return NEED_KINDS.flatMap((kind) => {
        const g = items.filter((n) => n.kind === kind);
        return g.length ? [{ key: `type/${kind}`, heading: { by: 'type', kind }, rows: single(g), items: g }] : [];
      });
    }
    return [...new Set(items.map((n) => n.channel))].flatMap((channel) => {
      const team = items.filter((n) => n.channel === channel);
      const atDesks = team.filter((n) => n.meeting == null);
      const ids = [...new Set(team.flatMap((n) => (n.meeting == null ? [] : [n.meeting])))];
      const key = `team/${channel}`;
      return [
        { key, heading: { by: 'team', channel, count: team.length }, channel, rows: collapsed(key, atDesks), items: atDesks },
        ...ids.map((id) => {
          const block = team.filter((n) => n.meeting === id);
          return { key: `${key}/${id}`, heading: { by: 'meeting', id, channel }, channel, rows: collapsed(`${key}/${id}`, block), items: block };
        }),
      ];
    });
  }

  /** The sections that stay together in a column: a team with its meetings is one block. */
  function needBlocks(sections) {
    const blocks = [];
    for (const s of sections) {
      if (blocks.length && s.heading?.by === 'meeting') blocks[blocks.length - 1].push(s);
      else blocks.push([s]);
    }
    return blocks;
  }

  /* Columns (costmo: the iPad's multicolumn, and "if the user makes the
     screen narrow or very wide, we need to be able to adjust reasonably and
     rationally"; site-designer's spec v1, §3). By the window's width only:
     as many as fit at NEEDS_COL_MIN, NEEDS_COL_GAP apart (one below 724 px
     with the 16 px insets, two from 724, three from 1076, four from 1428),
     never more than there are sections (or rows, ungrouped) to put in them,
     and never wider than NEEDS_COL_MAX each: a very wide window with little
     in it stays readable, left-aligned under the title, not stretched. */
  const NEEDS_COL_MIN = 340;
  const NEEDS_COL_MAX = 480;
  const NEEDS_COL_GAP = 12;
  function listColumns(width, count) {
    const fit = Math.floor((Math.max(0, width) + NEEDS_COL_GAP) / (NEEDS_COL_MIN + NEEDS_COL_GAP));
    const cols = Math.max(1, Math.min(fit, Math.max(1, count)));
    return { cols, max: cols * NEEDS_COL_MAX + (cols - 1) * NEEDS_COL_GAP };
  }

  /** Each block into the column that is shortest so far, in order: grouped lists, as the phone's Teams. */
  function intoShortest(blocks, count, weight) {
    const cols = Array.from({ length: Math.max(1, count) }, () => []);
    const h = cols.map(() => 0);
    for (const b of blocks) {
      const i = h.indexOf(Math.min(...h));
      cols[i].push(b);
      h[i] += weight(b);
    }
    return cols;
  }

  /** "Ingest, Warehouse and Bo": a meeting's people as its title. */
  function peopleTitle(names) {
    const n = (names ?? []).filter(Boolean);
    if (n.length <= 1) return n[0] ?? '';
    return `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
  }
  /** A meeting's people in Needs you's words: two named, then "and N more"; the Teams view says them too. */
  function peopleSaid(names) {
    return names.length > 2 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : peopleTitle(names);
  }

  /** What waits on a nudge row's agent, in words: "2 messages and a task". */
  function needWaitingWords(unread, tasks) {
    const messages = unread === 1 ? '1 message' : unread > 1 ? `${unread} messages` : null;
    const work = tasks === 1 ? 'a task' : tasks > 1 ? `${tasks} tasks` : null;
    if (messages && work) return `${messages} and ${work}`;
    if (messages) return messages;
    if (tasks === 1) return 'A task';
    return work ?? 'Needs a nudge';
  }

  /** How long ago, in the phone's words: "now", "43 min", "5 h", "2 d". */
  function listAge(iso, nowMs = Date.now()) {
    const t = Date.parse(iso ?? '');
    if (!Number.isFinite(t)) return '';
    const m = Math.floor(Math.max(0, nowMs - t) / 60000);
    if (m < 1) return 'now';
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60);
    return h < 48 ? `${h} h` : `${Math.floor(h / 24)} d`;
  }

  /** A row's detail as plain words: a message's markdown is not drawn on a list row. */
  function plainWords(t, keepUnderscores = false) {
    return String(t ?? '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(keepUnderscores ? /[*`~]+/g : /[*_`~]+/g, '')
      .replace(/^\s*(#+|>|[-+] )\s*/gm, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * A permission's words on a list row: as they are, on one line. They are a
   * command, a path or a tool's arguments, not a message, so none of it is
   * markdown: with the marks taken out `rm *.tmp` read `rm .tmp` and
   * `npm run test_all` read `npm run testall`, which is another command.
   */
  const asAsked = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();

  /** A row's second line: what kind of thing waits, in the phone's words. */
  function needTypeWords(n, addon = null) {
    const kind = needKind(n);
    if (kind === 'question') return 'Question';
    if (kind === 'permission') return `Permission${n.tool ? `: ${addon ? addonWords(addon) : n.tool}` : ''}${n.more ? ` · ${n.more} more` : ''}`;
    if (kind === 'paused') return 'Paused';
    if (kind === 'error') return n.code === 'signed_out' ? 'Signed out' : 'Stopped';
    return n.due === false ? 'Nudged' : needWaitingWords(n.unread ?? 0, n.tasks ?? 0);
  }

  /**
   * A meeting's prompts and errors, counted by kind, worst first, as its row
   * shows them (the tablet's chips; never a nudge, which is the bell).
   * `deskOf(agent)` is the member's desk on the payload.
   */
  function meetingAsks(m, deskOf) {
    const kinds = [];
    for (const a of m?.agents ?? []) {
      const d = deskOf(a);
      if (!d) continue;
      if (d.permission && (m.asking ?? []).includes(a)) kinds.push(d.permission.tool === 'AskUserQuestion' ? 'question' : 'permission');
      else if (d.session?.awaiting_kind === 'error' && d.mine !== false) kinds.push(d.session.awaiting_code === 'api_error' ? 'paused' : 'error');
    }
    return ['error', 'paused', 'permission', 'question'].map((kind) => ({ kind, count: kinds.filter((k) => k === kind).length })).filter((x) => x.count);
  }

  /* ---------- detached lists: the drawing ---------- */
  // site-designer's spec v1 for 0.17.7 (its §1–§4): the four outlined
  // buttons in the floor's head, the Meetings window, the Needs you window.

  /* The head's buttons, drawn only where they changed, so a press is never
     under a rebuilt node. */
  function paintObtn(b, tone, count, title) {
    if (!b) return;
    const sig = `${tone}|${count}|${title}`;
    if (b.dataset.sig === sig) return;
    b.dataset.sig = sig;
    b.classList.remove('grey', 'blue', 'amber');
    b.classList.add(tone);
    const n = b.querySelector('.obtn-n');
    if (n) { n.textContent = count ? String(count) : ''; n.hidden = !count; }
    b.title = title;
  }
  function drawHeadButtons() {
    if (!floorRead) return;
    // The desktop app's keys for the two windows (Window ▸ Needs you ⇧⌘N,
    // Window ▸ Meetings ⇧⌘M; costmo, 2026-12-04: the menu is "mostly for the
    // hotkeys", and the buttons teach them). The app says the strings
    // (orchKeys), so a key changed there is never named wrong here; a
    // browser has no menu and names none (site-designer, 7434).
    const key = (k) => (ui.keys?.[k] ? ` (${ui.keys[k]})` : '');
    const n = needsTone(floor.needs);
    // The count is the whole board's, every building's (QA, 7494): said so
    // when there is more than one (site-designer's words, 7495).
    const everywhere = (floor.buildings?.length ?? 0) > 1;
    paintObtn($('needs-btn'), n.tone, n.count, `${everywhere ? 'What’s waiting on you in every building, in its own window' : 'What’s waiting on you, in its own window'}${key('needs')}`);
    const m = meetingsTone(floor.meetings);
    paintObtn($('meetings'), m.tone, m.count, `Meetings running now, and earlier ones to resume${key('meetings')}`);
  }
  /* The app hands the page its keys at each load (desktop-dev, 7436; contract
     orchestratinator.consumed, dashboard.floor): { needs, meetings }, each a
     short string as the menu shows it, or absent. */
  window.orchKeys = {
    set(keys) {
      const s = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 24) : null);
      ui.keys = { needs: s(keys?.needs), meetings: s(keys?.meetings) };
      drawHeadButtons();
      return true;
    },
  };

  /**
   * Every screen, once the browser has said them (learnScreens): a live
   * object, so a screen plugged in later is in it.
   */
  let screensKnown = null;
  const learnScreens = () => {
    try { return window.getScreenDetails().then((d) => { screensKnown = d; return true; }, () => false); } catch { return Promise.resolve(false); }
  };
  // Where leave was given before (the app gives it; a browser that was asked
  // once), the screens are read as the page loads, with no question put: a
  // press is placed before anything can be awaited.
  try {
    if (typeof window.getScreenDetails === 'function') {
      navigator.permissions?.query({ name: 'window-management' }).then((p) => { if (p.state === 'granted') learnScreens(); }, () => { /* a browser that does not know the name */ });
    }
  } catch { /* no permissions to ask about */ }

  /**
   * The usable part of the screen a press at `at` was made on (pressedArea),
   * or, with no press, of the screen this page is on.
   */
  const screenArea = (at) => {
    const s = window.screen;
    const own = { left: s.availLeft ?? 0, top: s.availTop ?? 0, width: s.availWidth, height: s.availHeight };
    let screens = null;
    try { screens = screensKnown?.screens ?? null; } catch { /* gone */ }
    return pressedArea(at, own, screens);
  };

  /**
   * The browser's leave to place a window on any screen (its "window
   * management" permission), asked from inside the click, which is the
   * only time the browser will put the question. On a desktop of one
   * screen there is nothing to cross and nothing is asked. Granted once,
   * it is not asked again; refused, the window still comes to the front
   * and as near as its own screen lets it, which is where this started.
   */
  const across = () => {
    if (!window.screen.isExtended || typeof window.getScreenDetails !== 'function') return Promise.resolve(false);
    return learnScreens();
  };

  /**
   * A window this page holds a handle to, brought to the pointer: focus
   * (a minimized one is restored first), then the size if it is larger than
   * this screen, then the place, then focus again. In the desktop app the
   * move is the raise (raiseMeeting says why; contract window_moves).
   */
  function raiseWinAt(w, at, size) {
    w.focus();
    const place = meetingRaisePlace(at, { width: w.outerWidth || size.width, height: w.outerHeight || size.height }, screenArea(at));
    if (place.width !== w.outerWidth || place.height !== w.outerHeight) w.resizeTo(place.width, place.height);
    w.moveTo(place.left, place.top);
    w.focus();
  }

  /**
   * Where a window opens and is brought to, for app.js: an add-on's window
   * is opened from the header, which is that file's (aoOpenWindow). The
   * same place Needs you and Meetings take: centred on the press, wholly
   * on the screen it was made on.
   */
  window.orchPlace = {
    pointerOf,
    features: (at, size) => popoutFeatures(meetingRaisePlace(at, size, screenArea(at))),
    /** Brought to the press, from another screen too: that takes the browser's leave, as a meeting's room does (raiseMeeting). */
    raise(w, at, size) {
      const far = meetingElsewhere({ left: w.screenX, top: w.screenY, width: w.outerWidth, height: w.outerHeight }, screenArea(at));
      raiseWinAt(w, at, size);
      if (far) across().then((ok) => { try { if (ok && !w.closed) raiseWinAt(w, at, size); } catch { /* closed meanwhile */ } });
    },
  };

  /**
   * Needs you or Meetings, pressed: the window, at the press. One a browser:
   * a window this page opened is raised through its handle; one another tab
   * opened holds a Web Lock by the list's name and is asked to come here
   * (`list-raise`, which it does itself); with neither, a new window centred
   * on the press.
   *
   * In a browser window.open comes first, before anything is awaited
   * (costmo's ruling on QA's #80 review): Safari counts a click as spent
   * once its handler has awaited, and the lock is read with an await, so a
   * window opened after it read as "the browser blocked the window". So the
   * window opens blank under the list's name at once, the lock is read, and
   * then it is sent to the list or, when another tab's list already holds
   * the lock, closed and that one asked over. Blank, because a list page
   * takes the lock as it loads, and the read must not find its own. In the
   * desktop app the order is as it was: it has no popup blocker, and it
   * maps every window.open by its address, which a blank one has none of.
   */
  function openListWin(kind, at) {
    ui.listWins ??= new Map();
    const size = LIST_WIN_SIZE[kind];
    const had = ui.listWins.get(kind);
    if (had && !had.closed) { try { raiseWinAt(had, at, size); return true; } catch { /* closed under the click */ } }
    const url = `${location.pathname}?${kind}=1`;
    const features = popoutFeatures(meetingRaisePlace(at, size, screenArea(at)));
    // The blank one unnamed: under the list's name it would be a list
    // window this tab opened before a reload, sent to blank and reloaded.
    // The list page names itself as it loads (listWinOf's branch below).
    const open = (href, name = listWinName(kind)) => { try { return window.open(href, name, features); } catch { return null; } };
    const heldElsewhere = async () => {
      try { return ((await navigator.locks.query()).held ?? []).some((l) => l.name === listLockName(kind)); } catch { return false; /* ask nobody */ }
    };
    if (IN_APP_UA) {
      return (async () => {
        if (LOCKS && (await heldElsewhere())) { say({ t: 'list-raise', kind, at, area: screenArea(at) }); return true; }
        const w = open(url);
        if (w) ui.listWins.set(kind, w);
        return true;
      })();
    }
    const w = LOCKS ? open('about:blank', '_blank') : open(url);
    if (!w) return false;
    if (!LOCKS) { ui.listWins.set(kind, w); return true; }
    heldElsewhere().then((held) => {
      if (held) { try { w.close(); } catch { /* gone */ } say({ t: 'list-raise', kind, at, area: screenArea(at) }); return; }
      try { w.location.href = url; ui.listWins.set(kind, w); } catch { /* closed meanwhile */ }
    });
    return true;
  }
  /* In the desktop app a window.open of a list, a desk or a room that is
     already open somewhere is answered null, and the app brings the open
     one to the pointer itself (desktop-dev, 0.17.7): there, null is done,
     never "blocked". */
  const IN_APP_UA = APP_UA.test(navigator.userAgent ?? '');

  /** A list window asked to come to a press made in another window: the move is the raise in the app, and a browser may let a popup raise itself. */
  function listRaiseSelf(msg) {
    try {
      if (msg.at && msg.area) {
        const place = meetingRaisePlace(msg.at, { width: window.outerWidth, height: window.outerHeight }, msg.area);
        if (place.width !== window.outerWidth || place.height !== window.outerHeight) window.resizeTo(place.width, place.height);
        window.moveTo(place.left, place.top);
      }
    } catch { /* not a window the page may move */ }
    window.focus();
  }

  /** A desk's chat in a window of its own at the press, or its window brought there. */
  function openDeskAt(channel, agent, at) {
    const k = outKey(channel, agent);
    const size = { width: POP_W, height: Math.min(860, screenArea(at).height) };
    const had = ui.popWins.get(k);
    if (had && !had.closed) { try { raiseWinAt(had, at, size); return true; } catch { /* closed */ } }
    if (outsNow(ui.outs, Date.now()).has(k)) { say({ t: 'focus', channel, agent }); return true; }
    let w = null;
    try { w = window.open(`${location.pathname}${popoutQuery(channel, agent)}`, popoutName(channel, agent), popoutFeatures(meetingRaisePlace(at, size, screenArea(at)))); } catch { w = null; }
    if (w) { ui.popWins.set(k, w); ui.outs.set(k, { at: Date.now(), id: null }); handHandle(channel, agent, w); }
    return !!w || IN_APP_UA;
  }

  /* A window a list window opened is handed to the floor tab that opened the
     list (floorAdopt), so that floor can raise it, and End a room through
     it, as if it had opened the window itself (check-meeting-box: End on a
     room resumed from the Meetings window closes a window that never heard
     `end` by this handle). */
  function handHandle(channel, agent, w) {
    try { window.opener?.floorAdopt?.(channel, agent, w); } catch { /* another origin, or gone */ }
  }

  /** A meeting's room at the press: its window here brought over (raiseMeeting), or one opened on it there. */
  function openMeetingAt(id, at, { resume = false } = {}) {
    const m = (floor.meetings ?? []).find((x) => String(x.id) === String(id));
    if (m && window.floorOpenMeetings?.().has(String(id))) { raiseMeeting(m.channel, String(id), at); return true; }
    const size = { width: MEET_W, height: Math.min(900, screenArea(at).height) };
    let w = null;
    try { w = window.open(`${location.pathname}${meetingQuery({ id, resume })}`, meetingName(id), popoutFeatures(meetingRaisePlace(at, size, screenArea(at)))); } catch { w = null; }
    if (w && m) for (const a of m.agents ?? []) { ui.popWins.set(outKey(m.channel, a), w); ui.outs.set(outKey(m.channel, a), { at: Date.now(), id: null, meeting: String(id) }); handHandle(m.channel, a, w); }
    return !!w || IN_APP_UA;
  }

  /**
   * Resume, pressed on an Earlier row. The row was drawn from the last poll,
   * and a meeting resumed or reopened since is running: `resume=1` on a room
   * that runs reloads it (the desktop app loads it into the open room
   * window), and what was typed there is lost (QA on #80). So the board is
   * read again at the press, and a running meeting is raised, or opened
   * without resume. In a browser the window opens blank first and is sent
   * on after the read: Safari counts the click as spent once the handler
   * has awaited (openListWin says why). Blank and unnamed: the room page
   * names itself as it loads, and under the room's name it would be the
   * open room itself. In the desktop app the read comes first, as there.
   */
  function resumeMeetingAt(id, at) {
    const fresh = async () => {
      try {
        const r = await fetch('./api/floor', { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(POLL_TIMEOUT_MS) });
        if (r.ok) return (await r.json()).meetings ?? [];
      } catch { /* the last poll's, below */ }
      return null;
    };
    const runningIn = (meetings) => (meetings ?? floor.meetings ?? []).find((x) => String(x.id) === String(id)) ?? null;
    if (IN_APP_UA) return fresh().then((ms) => openMeetingAt(id, at, { resume: !runningIn(ms) }));
    const size = { width: MEET_W, height: Math.min(900, screenArea(at).height) };
    let w = null;
    try { w = window.open('about:blank', '_blank', popoutFeatures(meetingRaisePlace(at, size, screenArea(at)))); } catch { w = null; }
    if (!w) return false;
    fresh().then((ms) => {
      const m = runningIn(ms);
      if (m && window.floorOpenMeetings?.().has(String(id))) {
        try { w.close(); } catch { /* gone */ }
        raiseMeeting(m.channel, String(id), at);
        return;
      }
      try { w.location.href = `${location.pathname}${meetingQuery({ id, resume: !m })}`; } catch { return; }
      if (m) for (const a of m.agents ?? []) { ui.popWins.set(outKey(m.channel, a), w); ui.outs.set(outKey(m.channel, a), { at: Date.now(), id: null, meeting: String(id) }); handHandle(m.channel, a, w); }
    });
    return true;
  }

  /* A list window: the page with no header, floor or board, its list in
     #listwin, polling /api/floor as a floor does. */
  function startListWin(kind) {
    let grouping = 'teams';
    try { grouping = readNeedsGrouping(localStorage.getItem(NEEDS_GROUPING_KEY)); } catch { /* the first */ }
    ui.listwin = { kind, grouping, recent: null, keep: null, recentErr: null, recentAt: 0, note: null, noteAt: 0, sig: null, menu: null, rung: new Map() };
    document.body.classList.add('listwin', `listwin-${kind}`);
    document.title = LIST_TITLE[kind];
    const page = document.createElement('div');
    page.id = 'listwin';
    page.className = 'lw';
    document.body.append(page);
    page.addEventListener('click', (e) => {
      const b = e.target.closest?.('[data-lw]');
      if (!b) { closeListMenu(); return; }
      if (!b.disabled) listWinClick(e, b);
    });
    // Right-click on a Needs you row: its menu (spec §3, "no swipe on a computer").
    page.addEventListener('contextmenu', (e) => {
      const row = e.target.closest?.('.lw-row[data-key], .lw-row[data-keys]');
      if (!row) return;
      e.preventDefault();
      openListMenu(row, { x: e.clientX, y: e.clientY });
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeListMenu(); });
    // Held for as long as this window is open: a press in another tab finds
    // it by this name and asks it over, rather than opening a second one.
    if (LOCKS) navigator.locks.request(listLockName(kind), () => new Promise(() => {})).catch(() => {});
    window.addEventListener('resize', () => renderListWin());
    window.addEventListener('storage', (e) => {
      if (e.key !== NEEDS_GROUPING_KEY) return;
      ui.listwin.grouping = readNeedsGrouping(e.newValue);
      renderListWin();
    });
    // Which rooms and desks have a window open, from the windows themselves.
    say({ t: 'who' });
    ui.on = true;
    start();
    if (kind === 'meetings') {
      loadRecentMeetings();
      window.addEventListener('focus', () => loadRecentMeetings());
    }
  }

  /* The earlier meetings: the board's Recent list, read on open, every
     RECENT_EVERY_MS, and soon after a Resume. */
  const RECENT_EVERY_MS = 15_000;
  async function loadRecentMeetings() {
    const lw = ui.listwin;
    if (!lw) return;
    lw.recentAt = Date.now();
    try {
      const r = await fetch('./api/floor/meetings', { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(POLL_TIMEOUT_MS) });
      const got = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(got.error ?? `HTTP ${r.status}`);
      lw.recent = got.rows ?? [];
      lw.keep = got.keep ?? null;
      lw.recentErr = null;
    } catch (e) { lw.recentErr = String(e.message ?? e); }
    renderListWin();
  }

  const deskOn = (channel, agent) => floor.channels?.find((c) => c.channel === channel)?.desks?.find((d) => d.agent === agent) ?? null;
  const nameOn = (channel, agent) => { const d = deskOn(channel, agent); return d ? plateName(d) : agent; };
  const faceOf = (channel, agent) => autoFace(deskOn(channel, agent) ?? {});
  const faceStack = (channel, agents, max = 4) => `<span class="lw-faces">${agents.slice(0, max).map((a) => `<span class="lw-stack">${faceOf(channel, a)}</span>`).join('')}</span>`;

  /* The glyphs: the floor's nudge bell, the phone's key, pause and people. */
  const BELL_GLYPH = '<svg class="lw-g lw-bellg" viewBox="0 0 24 24" aria-hidden="true"><path class="f" d="M4.5 17a7.5 7.5 0 0 1 15 0z"/><path d="M3 19.5h18M12 9.5V7M10 6.5h4"/></svg>';
  // The board view's bells draw this same glyph (0.18.4, site-designer: the
  // service bell everywhere a nudge is, never a second drawing of it).
  window.orchBellGlyph = BELL_GLYPH;
  const PEOPLE_GLYPH = '<svg class="lw-ppl" viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18.5 14a6 6 0 0 1 3 6"/></svg>';
  const LAYERS_GLYPH = '<svg class="lw-g" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 2.5 8 12 13l9.5-5z"/><path d="m2.5 12.5 9.5 5 9.5-5"/><path d="m2.5 17 9.5 5 9.5-5"/></svg>';
  const KIND_GLYPH = {
    question: '<b>?</b>', error: '<b>!</b>',
    permission: '<svg class="lw-g" viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l3 3"/></svg>',
    paused: '<svg class="lw-g" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6v12M15 6v12"/></svg>',
    nudge: BELL_GLYPH,
  };
  const kindMark = (kind) => `<span class="lw-mark k-${kind}">${KIND_GLYPH[kind]}</span>`;

  /** A bell disc: nudge from where it stands, with its count when it is for several. */
  function bellHtml({ attrs, title, count = 0, rung = false, off = false }) {
    return `<button type="button" class="lw-bell${rung ? ' rung' : ''}${off ? ' off' : ''}" ${attrs} title="${esc(title)}" aria-label="${esc(title)}">${BELL_GLYPH}${count > 1 ? `<span class="lw-bn">${count}</span>` : ''}</button>`;
  }

  /** Where a row's agent is: its team, and its building when the board has more than one. */
  function needWhere(n) {
    const b = (floor.buildings?.length ?? 0) > 1 && n.building ? floor.buildings.find((x) => x.id === n.building)?.name : null;
    return b ? `${floorTitle(n.channel)} · ${b}` : floorTitle(n.channel);
  }

  /** May this viewer mark this row read? The board's rule (readRefusal): an error, or a nudge row with messages, and a guest only on its own agents. */
  const needReadable = (n) => (floor.capabilities ?? []).includes('needs_read')
    && (n.type === 'error' || (n.type === 'nudge' && (n.unread ?? 0) > 0 && (n.mine !== false || floor.viewer?.role !== 'guest')));

  /** One Needs you row (spec §3, the phone's N1): a press opens its agent's chat, or its meeting, at the press. */
  function needRowHtml(n, underMeeting) {
    const kind = needKind(n);
    const d = deskOn(n.channel, n.agent);
    const name = d ? plateName(d) : (n.persona ?? n.agent);
    const lead = kind === 'nudge' ? (n.what === 'task' ? 'Task' : n.from ? nameOn(n.channel, n.from) : null) : null;
    const refused = kind === 'nudge' && d?.nudge && !d.nudge.ok;
    const rung = kind === 'nudge' && (n.due === false || ui.listwin.rung.has(n.key));
    // An add-on's tool, named as the desk's own prompt names it (addonOf): the
    // row is about the permission standing on that desk.
    const perm = kind === 'permission' && d?.permission?.tool === n.tool ? d.permission : null;
    const addon = addonOf(perm);
    return `<div class="lw-row k-${kind}" role="listitem" data-key="${esc(n.key)}">
      <button type="button" class="lw-press" data-lw="open" data-channel="${esc(n.channel)}" data-agent="${esc(n.agent)}"${n.meeting != null ? ` data-meeting="${esc(n.meeting)}"` : ''}
        title="${esc(n.meeting != null ? 'Open its meeting room, here' : 'Open its conversation, here')}">
        <span class="lw-face${d && !d.live && !d.hosted?.live ? ' away' : ''}">${faceOf(n.channel, n.agent)}${kindMark(kind)}</span>
        <span class="lw-words">
          <span class="lw-l1"><span class="lw-name">${esc(name)}</span><span class="lw-age">${esc(listAge(n.since))}</span></span>
          <span class="lw-l2"><b${addon ? ` title="${esc(n.tool)}"` : ''}>${esc(needTypeWords(n, addon))}</b>${underMeeting ? '' : ` · ${n.meeting != null ? PEOPLE_GLYPH : ''}${esc(needWhere(n))}`}</span>
          <span class="lw-l3">${lead ? `<b>${esc(lead)}:</b> ` : ''}${esc(kind === 'permission' ? asAsked(addon ? addonSummary(String(n.text ?? ''), perm) : n.text) : plainWords(n.text))}</span>
        </span>
      </button>
      <button type="button" class="lw-more" data-lw="menu" data-key="${esc(n.key)}" title="More" aria-label="More for ${esc(name)}">⋯</button>
      ${kind === 'nudge' ? bellHtml({ attrs: `data-lw="nudge" data-keys="${esc(n.key)}"`, rung, off: refused,
    title: refused ? (d.nudge.reason ?? 'The board would not nudge this agent now.') : rung ? `Nudged${n.nudged_at ? ` ${listAge(n.nudged_at)} ago` : ''}. Press to nudge ${name} again.` : `Nudge ${name}` }) : ''}
    </div>`;
  }

  /** Two or more nudges in one block, as one row (N3): faces, how many, the names, and one bell for all of them. */
  function nudgesRowHtml(r, underMeeting) {
    const names = r.items.map((n) => nameOn(n.channel, n.agent));
    const due = r.items.filter((n) => n.due !== false && !ui.listwin.rung.has(n.key));
    const first = r.items[0];
    const msgs = r.items.reduce((s, n) => s + (n.unread ?? 0), 0);
    return `<div class="lw-row k-nudge lw-many" role="listitem" data-keys="${esc(r.items.map((n) => n.key).join('\n'))}">
      <button type="button" class="lw-press" data-lw="open" data-channel="${esc(first.channel)}" data-agent="${esc(first.agent)}"${first.meeting != null ? ` data-meeting="${esc(first.meeting)}"` : ''}
        title="${esc(first.meeting != null ? 'Open their meeting room, here' : `Open ${names[0]}’s conversation, here`)}">
        <span class="lw-face lw-faces2">${faceStack(first.channel, r.items.map((n) => n.agent), 2)}</span>
        <span class="lw-words">
          <span class="lw-l1"><span class="lw-name">${r.items.length} agents</span><span class="lw-age">${esc(listAge(r.since))}</span></span>
          <span class="lw-l2"><b>${msgs ? `${msgs} ${msgs === 1 ? 'message' : 'messages'}` : 'Messages waiting'}</b>${underMeeting ? '' : ` · ${first.meeting != null ? PEOPLE_GLYPH : ''}${esc(needWhere(first))}`}</span>
          <span class="lw-l3">${esc(peopleTitle(names))}</span>
        </span>
      </button>
      <button type="button" class="lw-more" data-lw="menu" data-keys="${esc(r.items.map((n) => n.key).join('\n'))}" title="More" aria-label="More for ${r.items.length} agents">⋯</button>
      ${bellHtml({ attrs: `data-lw="nudge" data-keys="${esc((due.length ? due : r.items).map((n) => n.key).join('\n'))}"`, count: due.length || r.items.length, rung: !due.length,
    title: `Nudge ${due.length || r.items.length}: ${peopleTitle(names)}` })}
    </div>`;
  }

  function sectionHtml(s, pin) {
    const under = s.heading?.by === 'meeting';
    const rows = s.rows.map((r) => (r.row === 'item' ? needRowHtml(r.item, under) : nudgesRowHtml(r, under))).join('');
    let head = '';
    if (s.heading?.by === 'team') {
      head = `<div class="lw-head${pin ? ' pin' : ''}"><span class="lw-cap">${esc(floorTitle(s.heading.channel))}</span><span class="lw-count">${s.heading.count}</span></div>`;
    } else if (s.heading?.by === 'meeting') {
      const m = (floor.meetings ?? []).find((x) => String(x.id) === String(s.heading.id));
      const names = (m?.agents ?? s.items.map((n) => n.agent)).map((a) => nameOn(s.channel, a));
      const said = peopleSaid(names);
      head = `<div class="lw-head sub">${PEOPLE_GLYPH}<span>In a meeting: ${esc(said)}</span></div>`;
    } else if (s.heading?.by === 'type') {
      const bulk = s.items.filter(needReadable).length > 1 || (s.heading.kind === 'nudge' && s.items.length > 1);
      head = `<div class="lw-head${pin ? ' pin' : ''}"><span class="lw-cap">${esc(NEED_KIND_HEAD[s.heading.kind])}</span><span class="lw-count">${s.items.length}</span>${bulk
        ? `<button type="button" class="lw-more on" data-lw="menu" data-keys="${esc(s.items.map((n) => n.key).join('\n'))}" title="More for ${esc(NEED_KIND_HEAD[s.heading.kind])}" aria-label="More for ${esc(NEED_KIND_HEAD[s.heading.kind])}">⋯</button>` : ''}</div>`;
    }
    return `<section class="lw-sec${under ? ' in-meeting' : ''}">${head}${rows ? `<div class="lw-rows" role="list">${rows}</div>` : ''}</section>`;
  }

  /**
   * The empty Needs you window, as the phone draws it (costmo, 0.17.8: "like
   * that of the mobile app … a large service bell icon"; site-designer's
   * E1–E5). The phone's glyph, Lucide's ConciergeBell (ISC, as the plane's
   * notice beside AUTO_PLANE_PATH), never BELL_GLYPH: that is the nudge mark,
   * and an empty list must not look like a nudge. Not a button, no motion.
   */
  const EMPTY_NEEDS_HTML = `<div class="lw-empty"><svg class="lw-empty-bell" viewBox="0 0 24 24" width="64" height="64" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 20a1 1 0 0 1-1-1v-1a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v1a1 1 0 0 1-1 1Z"/><path d="M20 16a8 8 0 1 0-16 0"/><path d="M12 4v4"/><path d="M10 4h4"/></svg><div class="lw-empty-title">Nobody needs you</div><div class="lw-empty-detail">Anyone who needs you will show up here.</div></div>`;
  /**
   * The empty Meetings window: nothing open and no earlier meeting (0.17.13,
   * costmo: "make sure that an empty Meetings panel looks correct in the core
   * and Desktop apps"; he had never seen one, since Earlier usually fills it).
   * It was two bare lines under two headings. Now the Needs you block, as the
   * phone's empty Meetings screen is (site-designer 9191/9193): the list's own
   * people glyph (PEOPLE_GLYPH's paths) at 64, the phone's title, and a detail
   * line that says how a meeting starts here, since this window has no Start.
   * Drawn only once the Earlier list has been read with no error, so a window
   * still reading never flashes it. With history, the sections stay.
   */
  const EMPTY_MEETINGS_HTML = `<div class="lw-empty"><svg class="lw-empty-bell" viewBox="0 0 24 24" width="64" height="64" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18.5 14a6 6 0 0 1 3 6"/></svg><div class="lw-empty-title">No meetings are open.</div><div class="lw-empty-detail">Select two or more agents on a team, then choose Meeting room.</div></div>`;
  function needsBody() {
    const lw = ui.listwin;
    const needs = floor.needs ?? [];
    const g = NEEDS_GROUPINGS.find((x) => x.id === lw.grouping);
    const top = `<div class="lw-top"><h1>Needs you</h1><button type="button" class="lw-group${lw.grouping === 'none' ? '' : ' on'}" data-lw="groups" title="Group by: ${esc(g.label)}" aria-label="Group by: ${esc(g.label)}">${LAYERS_GLYPH}</button></div>`;
    if (!needs.length) return `${top}${EMPTY_NEEDS_HTML}`;
    const sections = needSections(needs, lw.grouping);
    const blocks = lw.grouping === 'none' ? [sections] : needBlocks(sections);
    const width = (window.innerWidth || 1100) - 32;
    const { cols } = listColumns(width, lw.grouping === 'none' ? needs.length : blocks.length);
    const style = `--cols:${cols}`;
    if (lw.grouping === 'none') {
      // Ungrouped, the rows fill across, the oldest at the top left.
      return `${top}<div class="lw-grid" style="${style}" role="list">${sections[0].rows.map((r) => needRowHtml(r.item, false)).join('')}</div>`;
    }
    const columns = intoShortest(blocks, cols, (b) => b.reduce((sum, s) => sum + s.rows.length + 0.4, 0));
    return `${top}<div class="lw-cols" style="${style}">${columns.map((c) => `<div class="lw-col">${c.flat().map((s) => sectionHtml(s, cols === 1)).join('')}</div>`).join('')}</div>`;
  }

  /** One running meeting (spec §2; the tablet's side-panel row, v2.36). */
  function meetingRowHtml(m) {
    const agents = m.agents ?? [];
    const names = agents.map((a) => nameOn(m.channel, a));
    const here = window.floorOpenMeetings?.().has(String(m.id));
    const asks = meetingAsks(m, (a) => deskOn(m.channel, a));
    const due = m.nudges ?? [];
    const chips = asks.map((x) => `<span class="lw-chip k-${x.kind}">${KIND_GLYPH[x.kind]}${x.count}</span>`).join('');
    const rung = ui.listwin.rung.has(`m:${m.id}`);
    return `<div class="lw-mrow" role="listitem">
      <button type="button" class="lw-press" data-lw="meeting" data-id="${esc(m.id)}" title="${esc(here ? 'Bring this meeting’s window here' : 'Open this meeting in a window, here')}">
        ${faceStack(m.channel, agents)}
        <span class="lw-words">
          <span class="lw-t">${esc(peopleTitle(names) || 'Nobody yet')}</span>
          <span class="lw-m">${m.lead?.agent ? `<span class="lw-lead" title="${esc(LEAD_TITLE)}"><svg class="m-leadGlyph" viewBox="0 0 16 16" aria-hidden="true">${LEAD_FLAG}</svg>${esc(nameOn(m.channel, m.lead.agent))} leads</span> · ` : ''}Meeting ${esc(m.id)} · ${esc(floorTitle(m.channel))}</span>
          <span class="lw-m">${here ? 'Open in a window' : 'No window open'}</span>
          ${chips ? `<span class="lw-chips">${chips}</span>` : ''}
        </span>
      </button>
      ${due.length || rung ? bellHtml({ attrs: `data-lw="mnudge" data-id="${esc(m.id)}"`, count: due.length, rung: rung && !due.length, title: 'Nudge everyone waiting in this meeting' }) : ''}
    </div>`;
  }

  function meetingsBody() {
    const lw = ui.listwin;
    const open = floor.meetings ?? [];
    const ids = new Set(open.map((m) => String(m.id)));
    const top = '<div class="lw-top"><h1>Meetings</h1></div>';
    const active = open.length
      ? `<div class="lw-label">Open now</div><div class="lw-card" role="list">${open.map(meetingRowHtml).join('')}</div>`
      : '<div class="lw-label">Open now</div><p class="lw-quiet">No meetings are open.</p>';
    const rows = (lw.recent ?? []).filter((r) => !ids.has(String(r.id)) && !window.floorOpenMeetings?.().has(String(r.id)));
    if (!open.length && Array.isArray(lw.recent) && !lw.recentErr && !rows.length) return `${top}${EMPTY_MEETINGS_HTML}`;
    const shortId = (id) => (id ? String(id).slice(0, 8) : 'no conversation recorded');
    const earlier = lw.recentErr ? `<p class="lw-quiet"><b>${esc(lw.recentErr)}</b></p>`
      : lw.recent === null ? '<p class="lw-quiet">Reading the list…</p>'
        : !rows.length ? '<p class="lw-quiet">No earlier meetings.</p>'
          : `<div class="lw-card" role="list">${rows.map((r) => {
            const who = r.participants.map((p) => p.persona ?? p.agent);
            const age = listAge(r.ended_at ?? r.updated_at);
            const when = `${r.ended_at ? 'ended' : 'closed'} ${age === 'now' ? 'just now' : `${age} ago`}`;
            const tip = r.participants.map((p) => `${p.persona ?? p.agent} · ${shortId(p.session_id)}${p.absent ? ' · not back last time' : ''}`).join('\n');
            return `<div class="lw-mrow past" role="listitem" title="${esc(tip)}">
              ${faceStack(r.channel, r.participants.map((p) => p.agent))}
              <span class="lw-words"><span class="lw-t">${esc(who.length ? peopleTitle(who) : 'nobody')}</span><span class="lw-m">${esc(`${when} · ${r.channel}`)}</span></span>
              <button type="button" class="btn obtn blue lw-resume" data-lw="resume" data-id="${esc(r.id)}"${who.length ? '' : ' disabled'} title="Open this meeting again, each desk back on the conversation it had">Resume</button>
            </div>`;
          }).join('')}</div>${lw.keep ? `<p class="lw-keep">The last ${esc(lw.keep)} are kept.</p>` : ''}`;
    return `${top}${active}<hr class="lw-sep"><div class="lw-label">Earlier</div>${earlier}`;
  }

  /** Draws the list window from the payload, only where what it shows changed. */
  function renderListWin() {
    const lw = ui.listwin;
    const page = $('listwin');
    if (!lw || !page) return;
    // The earlier list changes when a meeting ends (or is resumed): read it
    // again as soon as the open ones change, and on a slow clock besides.
    const openSig = floorRead ? (floor.meetings ?? []).map((m) => m.id).join(',') : null;
    if (lw.kind === 'meetings' && openSig !== null && openSig !== lw.openSig) { lw.openSig = openSig; loadRecentMeetings(); }
    else if (lw.kind === 'meetings' && Date.now() - lw.recentAt > RECENT_EVERY_MS) loadRecentMeetings();
    if (!floorRead) { if (!page.innerHTML) page.innerHTML = '<p class="lw-quiet">Reading the board…</p>'; return; }
    for (const [k, at] of lw.rung) if (Date.now() - at > 8000) lw.rung.delete(k);
    const note = lw.note && Date.now() - lw.noteAt < 6000 ? `<div class="lw-note" role="status">${esc(lw.note)}</div>` : '';
    const html = `<div class="lw-in-${lw.kind}">${lw.kind === 'needs' ? needsBody() : meetingsBody()}</div>${note}`;
    if (html === lw.sig) return;
    lw.sig = html;
    // Focus is kept on the same control across a redraw (renderMeeting's rule).
    const keyOf = (b) => `${b.dataset.lw}|${b.dataset.key ?? b.dataset.keys ?? b.dataset.id ?? b.dataset.agent ?? ''}`;
    const f = document.activeElement?.closest?.('#listwin [data-lw]');
    const fk = f ? keyOf(f) : null;
    const y = document.scrollingElement?.scrollTop ?? 0;
    page.innerHTML = html;
    if (document.scrollingElement) document.scrollingElement.scrollTop = y;
    if (fk) for (const b of page.querySelectorAll('[data-lw]')) if (keyOf(b) === fk) { b.focus({ preventScroll: true }); break; }
  }

  function listSay(text) {
    if (!ui.listwin || !text) return;
    ui.listwin.note = text;
    ui.listwin.noteAt = Date.now();
    renderListWin();
    setTimeout(renderListWin, 6100);
  }

  /* The menus: Group by (the title's button), and a row's or a heading's
     "⋯" and right-click (spec §3, the phone's long-press rows, N5). One at a
     time, under its button or at the pointer. */
  function closeListMenu() {
    document.getElementById('lw-menu')?.remove();
    if (ui.listwin) ui.listwin.menu = null;
  }
  function placeMenu(menu, at) {
    document.body.append(menu);
    const r = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(at.x, window.innerWidth - r.width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(at.y, window.innerHeight - r.height - 8))}px`;
    menu.querySelector('button')?.focus();
  }
  function openGroupMenu(btn) {
    closeListMenu();
    const lw = ui.listwin;
    const menu = document.createElement('div');
    menu.id = 'lw-menu';
    menu.className = 'lw-menu hpop';
    menu.setAttribute('role', 'menu');
    menu.innerHTML = `<div class="lw-menu-h">Group by</div>${NEEDS_GROUPINGS.map((g) => `<button type="button" role="menuitemradio" aria-checked="${g.id === lw.grouping}" data-lw="group" data-id="${g.id}"><span class="lw-tick">${g.id === lw.grouping ? '✓' : ''}</span><span><b>${esc(g.label)}</b><small>${esc(g.detail)}</small></span></button>`).join('')}`;
    menu.addEventListener('click', (e) => { const b = e.target.closest('[data-lw]'); if (b) listWinClick(e, b); });
    const r = btn.getBoundingClientRect();
    placeMenu(menu, { x: r.right - 260, y: r.bottom + 6 });
  }
  /** What a row's, a block's or a heading's menu offers, from the board's rows it names. */
  function openListMenu(src, at) {
    closeListMenu();
    const keys = (src.dataset.keys ?? src.dataset.key ?? '').split('\n').filter(Boolean);
    const rows = keys.map((k) => (floor.needs ?? []).find((n) => n.key === k)).filter(Boolean);
    if (!rows.length) return;
    const items = [];
    const nudges = rows.filter((n) => n.type === 'nudge');
    const readable = rows.filter(needReadable);
    const one = rows.length === 1 ? rows[0] : null;
    const name = one ? nameOn(one.channel, one.agent) : null;
    if (nudges.length) items.push({ lw: 'nudge', keys: nudges.map((n) => n.key), label: nudges.length > 1 ? `Nudge all ${nudges.length}` : 'Nudge' });
    const msgs = readable.filter((n) => n.type === 'nudge').reduce((s, n) => s + (n.unread ?? 0), 0);
    const errs = readable.filter((n) => n.type === 'error').length;
    if (one && readable.length) {
      items.push(one.type === 'nudge'
        ? { lw: 'read', keys: [one.key], label: msgs === 1 ? 'Mark 1 message as read' : `Mark ${msgs} messages as read`, sub: `${name} won’t read ${msgs === 1 ? 'it' : 'them'}. This can’t be undone.${one.tasks ? ` ${one.tasks === 1 ? 'The task still waits.' : `${one.tasks} tasks still wait.`}` : ''}` }
        : { lw: 'read', keys: [one.key], label: 'Mark as read', sub: `Takes this off Needs you. It stays in ${name}’s conversation.` });
    } else if (readable.length > 1) {
      items.push({ lw: 'read', keys: readable.map((n) => n.key), confirm: true, label: `Mark all ${readable.length} as read`,
        ask: msgs && !errs ? `Mark ${msgs} ${msgs === 1 ? 'message' : 'messages'} as read?` : `Clear ${readable.length} agents?`,
        askBody: msgs && !errs ? `${readable.length} agents won’t read them. This can’t be undone.` : 'They come off Needs you. This can’t be undone.' });
    }
    if (one || new Set(rows.map((n) => n.meeting)).size === 1) {
      const n = rows[0];
      items.push({ lw: 'open', channel: n.channel, agent: n.agent, meeting: n.meeting, label: n.meeting != null ? 'Open meeting' : 'Open conversation' });
    }
    const menu = document.createElement('div');
    menu.id = 'lw-menu';
    menu.className = 'lw-menu hpop';
    menu.setAttribute('role', 'menu');
    menu.innerHTML = items.map((it, i) => `<button type="button" role="menuitem" data-i="${i}"><span><b>${esc(it.label)}</b>${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span></button>`).join('');
    menu.addEventListener('click', async (e) => {
      const b = e.target.closest('button[data-i]');
      if (!b) return;
      const it = items[Number(b.dataset.i)];
      const point = pointerOf(e, b);
      closeListMenu();
      if (it.lw === 'open') { if (it.meeting != null) openMeetingAt(it.meeting, point); else openDeskAt(it.channel, it.agent, point); return; }
      if (it.confirm && !window.confirm(`${it.ask}\n\n${it.askBody}`)) return;
      await (it.lw === 'nudge' ? nudgeKeys(it.keys) : readKeys(it.keys));
    });
    placeMenu(menu, at);
  }

  async function nudgeKeys(keys) {
    for (const k of keys) ui.listwin.rung.set(k, Date.now());
    renderListWin();
    try {
      const got = await post('./api/floor/nudge', { keys });
      const missed = (got.results ?? []).filter((r) => !r.ok);
      if (missed.length) listSay(missed.map((r) => `${nameOn(r.channel ?? '', r.agent)}: ${r.error ?? 'not sent'}`).join(' '));
    } catch (err) { for (const k of keys) ui.listwin.rung.delete(k); listSay(String(err.message ?? err)); }
    tick();
  }
  async function readKeys(keys) {
    try {
      const got = await post('./api/floor/needs/read', { keys });
      const gone = (got.skipped ?? []).filter((s) => s.code === 'gone').length;
      const other = (got.skipped ?? []).filter((s) => s.code !== 'gone');
      if (gone) listSay('Something new arrived first, so that was not marked. It is still here.');
      else if (other.length) listSay(`Not marked: ${other.map((s) => s.code).join(', ')}`);
    } catch (err) { listSay(String(err.message ?? err)); }
    tick();
  }

  /** A press in a list window. */
  async function listWinClick(e, b) {
    const lw = ui.listwin;
    const at = pointerOf(e, b);
    const act = b.dataset.lw;
    if (act === 'groups') {
      if (document.getElementById('lw-menu')) closeListMenu(); else openGroupMenu(b);
      return;
    }
    if (act === 'menu') {
      const r = b.getBoundingClientRect();
      openListMenu(b, { x: r.left, y: r.bottom + 4 });
      return;
    }
    closeListMenu();
    if (act === 'group') {
      lw.grouping = readNeedsGrouping(b.dataset.id);
      try { localStorage.setItem(NEEDS_GROUPING_KEY, lw.grouping); } catch { /* this window only */ }
      renderListWin();
    } else if (act === 'open') {
      const ok = b.dataset.meeting ? openMeetingAt(b.dataset.meeting, at) : openDeskAt(b.dataset.channel, b.dataset.agent, at);
      if (!ok) listSay('The browser blocked the window.');
    } else if (act === 'meeting') {
      if (!openMeetingAt(b.dataset.id, at)) listSay('The browser blocked the window.');
    } else if (act === 'resume') {
      if (!(await resumeMeetingAt(b.dataset.id, at))) listSay('The browser blocked the window.');
      else setTimeout(loadRecentMeetings, 1500);
    } else if (act === 'nudge') {
      await nudgeKeys(b.dataset.keys.split('\n'));
    } else if (act === 'mnudge') {
      lw.rung.set(`m:${b.dataset.id}`, Date.now());
      renderListWin();
      try {
        const got = await post('./api/floor/nudge', { id: Number(b.dataset.id) });
        const missed = (got.results ?? []).filter((r) => !r.ok);
        if (missed.length) listSay(missed.map((r) => `${r.agent}: ${r.error ?? 'not sent'}`).join(' '));
      } catch (err) { listSay(String(err.message ?? err)); }
      tick();
    }
  }

  /* ---------- live updates for the open desk ---------- */

  /*
   * One stream for every window of this board (issue #19). A browser holds at
   * most six connections to the board, shared by all its windows, and an event
   * stream keeps one for as long as it is open — so the floor plus five
   * popouts, each streaming its own desk, would leave no connection for any
   * poll in any of them. Each window tells the SharedWorker in hub.js which
   * desk it shows, and the worker holds one stream for all of them. `HUB_P`
   * names the protocol: a worker outlives a deploy while any window is open,
   * and a page must not talk to one that speaks an older one.
   *
   * A browser with no SharedWorker gets the stream it always had, one per
   * window. It is the same handler either way.
   */
  const HUB_P = 2;     // 2: `hello`, a window's lock (PR #41)
  /* A window's want doubles as its heartbeat; the worker drops one silent for
     30 s. */
  const WANT_EVERY_MS = 5000;
  let hubFailed = false;
  const hub = (() => {
    try {
      if (typeof SharedWorker !== 'function') return null;
      const w = new SharedWorker(`./hub.js?p=${HUB_P}`, { name: `orch-hub-${HUB_P}` });
      w.port.onmessage = (m) => {
        const msg = m.data ?? {};
        if (msg.t === 'ev' && ui.stream?.hub) ui.stream.onEvent(msg.channel, msg.agent, msg.ev);
      };
      // A worker that could not start would leave the panel holding a
      // stream that never speaks — and a panel with a stream does not take
      // the delivery note from the poll. So it falls back to its own.
      w.onerror = () => {
        hubFailed = true;
        if (ui.stream?.hub) { if (ui.meeting) openMeetingStream(); else openStream(ui.stream.channel, ui.stream.agent); }
      };
      w.port.start();
      // This window's lock, held for as long as it is open. The worker asks
      // for it once told its name, and is granted it when this window goes:
      // that, and not a silence, is how it learns a window has closed (QA,
      // PR #41 finding 1 — a minimized window's want is throttled to once a
      // minute, and the 30 s silence dropped it from the stream every time).
      if (navigator.locks?.request) {
        const name = `orch.win:${Math.random().toString(36).slice(2)}`;
        navigator.locks.request(name, () => new Promise(() => { w.port.postMessage({ t: 'hello', lock: name }); })).catch(() => {});
      }
      return w;
    } catch { return null; }
  })();
  function wantHub() {
    const s = ui.stream;
    try { hub?.port.postMessage({ t: 'want', desks: s?.hub ? (s.desks ?? [[s.channel, s.agent]]) : [] }); } catch { /* the worker is gone; the poll carries on */ }
  }
  if (hub) {
    setInterval(wantHub, WANT_EVERY_MS);
    window.addEventListener('pagehide', () => { try { hub.port.postMessage({ t: 'bye' }); } catch { /* gone */ } });
  }

  /**
   * Server-sent events for the desk whose panel is open: turns as they land,
   * the reply as it streams, prompts as they open and close. The two-second
   * poll keeps running underneath, so if a proxy chokes on the stream the
   * panel is merely slower, never wrong.
   */
  function openStream(channel, agent) {
    closeStream();
    const onEvent = (c, a, ev) => {
      if (c !== channel || a !== agent) return;
      if (!ui.open || ui.open.channel !== channel || ui.open.agent !== agent) return;
      streamEvent(channel, agent, ev);
    };
    if (hub && !hubFailed) {
      ui.stream = { hub: true, channel, agent, onEvent, close() { ui.stream = null; wantHub(); } };
      wantHub();
      return;
    }
    if (typeof EventSource === 'undefined') return;
    const desks = encodeURIComponent(JSON.stringify([[channel, agent]]));
    const es = new EventSource(`./api/floor/stream?desks=${desks}`);
    es.onmessage = (m) => {
      let ev;
      try { ev = JSON.parse(m.data); } catch { return; }
      onEvent(ev.channel, ev.agent, ev);
    };
    ui.stream = es;
  }

  function streamEvent(channel, agent, ev) {
    if (ev.type === 'turn' && ev.turn && ev.turn.id > ui.sinceTurn) {
      const sess = sessionFilter();
      // Another session on this desk is not this conversation. A hosted
      // session's id is only known once it has announced itself, so a turn
      // with no session on either side is let through rather than lost.
      // Settle first. A turn filtered out of this panel still proves the
      // message was recorded, and a "sending" bubble that never clears is a
      // worse lie than one shown a moment early.
      settle([ev.turn]);
      if (sess && ev.turn.session_id && ev.turn.session_id !== sess) { renderPanel(); return; }
      ui.turns = ui.turns.concat([ev.turn]).slice(-300);
      ui.sinceTurn = ev.turn.id;
      if (ev.turn.role === 'assistant') ui.partial = '';
      renderPanel();
    } else if (ev.type === 'partial') {
      ui.partial = ev.text ?? '';
      renderPanel();
    } else if (ev.type === 'delivery') {
      // The window has the message, or has just stopped having it. Straight
      // to the panel rather than through tick(): this is what the pending
      // bubble is waiting to hear, and two seconds of "sending…" over a
      // message already delivered is the whole complaint this answers.
      ui.delivery = ev.delivery ?? null;
      ui.earlier = ev.earlier ?? [];
      // A command's receipt ends its send outright: there is no user turn
      // coming to retire the bubble, and the bubble is not kept — the
      // host's line in the conversation says what was typed and what
      // happened — so the grace clock never runs on it.
      if (ui.delivery?.state === 'done') ui.sending = ui.sending.filter((p) => !squash(ui.delivery.text).includes(squash(p.match ?? p.text)));
      renderPanel();
    } else if (ev.type === 'sessions') {
      // A host listed this desk's conversations: the picker, if open, reads
      // them now rather than at its next second.
      window.sessionsArrived?.();
    } else if (ev.type === 'permission' || ev.type === 'state' || ev.type === 'session' || ev.type === 'compacting') {
      // All change what the desk and the queue say; the cheapest correct
      // thing is to fetch the floor again rather than mirror the logic here.
      tick();
    }
  }

  function closeStream() {
    if (ui.stream) { try { ui.stream.close(); } catch { /* already closed */ } }
    ui.stream = null;
    ui.partial = '';
  }

  /* ---------- render ---------- */

  /**
   * The protocol probe's banner (task 351, host/canary.js): every host whose
   * Claude Code answered the floor's checks differently, naming the version
   * and each row in the probe's own words, or that could not be checked, and
   * why. Desks are not held by it (costmo's rule: nothing that works stops
   * working). Drawn only when it changed, as the rooms are.
   *
   * One quiet line a host, with the rows folded under details, and a ×
   * (costmo, 2026-12-02, 0.17.3: "I would love to make it not so obnoxious
   * and dismissable. I was giving a demo, and it showed up on the other
   * user's computer when I connected and looked very bad"). It used to be a
   * box with every row spelled out, on every floor tab, with no way to put
   * it away. The × puts away that result: the host, its Claude Code's
   * version and what differed, kept in this browser (`orch.canaryDismissed`),
   * so the next version, or a different difference, is said again. Another
   * operator's host is never here: the board sends its result to the
   * host's own operator only (floorFor in src/floor.js).
   */
  const CANARY_KEY = 'orch.canaryDismissed';
  const canaryId = (h) => `${h.host_id}|${JSON.stringify(h.canary)}`;
  const canaryDismissed = () => { try { const v = JSON.parse(localStorage.getItem(CANARY_KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
  function dismissCanary(id) {
    // The newest twenty: a key is a host and a result, and a machine sees
    // a handful of Claude Code versions a month.
    const kept = [...canaryDismissed().filter((k) => k !== id), id].slice(-20);
    try { localStorage.setItem(CANARY_KEY, JSON.stringify(kept)); } catch { /* private mode: it goes for this draw only */ }
    ui.canaryGone = new Set([...(ui.canaryGone ?? []), id]);
    drawCanary();
  }
  function drawCanary() {
    const el = $('floor-canary');
    if (!el) return;
    const gone = new Set([...canaryDismissed(), ...(ui.canaryGone ?? [])]);
    const items = (floor.hosts ?? []).filter((h) => h.canary && !h.canary.ok && !gone.has(canaryId(h)));
    const open = ui.canaryOpen ?? (ui.canaryOpen = new Set());
    const sig = JSON.stringify([items.map((h) => [h.host_id, h.name, h.canary]), [...open]]);
    if (sig === ui.canarySig) return;
    ui.canarySig = sig;
    if (!el.dataset.wired) {
      el.dataset.wired = '1';
      el.addEventListener('click', (e) => {
        const x = e.target.closest?.('[data-canary-dismiss]');
        if (x) { dismissCanary(x.getAttribute('data-canary-dismiss')); return; }
        const d = e.target.closest?.('[data-canary-more]');
        if (!d) return;
        // Open or closed is this page's only: a reload starts closed.
        const id = d.getAttribute('data-canary-more');
        if (open.has(id)) open.delete(id); else open.add(id);
        drawCanary();
        el.querySelector(`[data-canary-more="${CSS.escape(id)}"]`)?.focus();
      });
    }
    if (!items.length) { el.innerHTML = ''; el.classList.add('hidden'); return; }
    el.innerHTML = items.map((h) => {
      const c = h.canary;
      const who = `Claude Code ${esc(c.version)} on ${esc(h.name ?? h.host_id)}`;
      const n = c.differed?.length ?? 0;
      const said = c.error ? `${who} couldn't be checked` : `${who}: ${n} of ${c.total} checks ${n === 1 ? 'differs' : 'differ'}`;
      const isOpen = open.has(h.host_id);
      const more = c.error
        ? `<div class="canary-more">Desks keep running. The floor's protocol probe could not run: ${esc(c.error)}</div>`
        : `<div class="canary-more">Desks keep running. If one misbehaves, these are the differences:<ul>${c.differed.map((r) => `<li>${esc(r.what)}${r.saw ? ` <span class="mono">— ${esc(r.saw)}</span>` : ''}</li>`).join('')}</ul></div>`;
      return `<div class="canary-item" data-canary="${esc(h.host_id)}">`
        + `<div class="canary-line"><span class="canary-dot" aria-hidden="true"></span><span class="canary-said">${said}</span>`
        + `<span aria-hidden="true">·</span><button type="button" class="canary-btn" data-canary-more="${esc(h.host_id)}" aria-expanded="${isOpen}">${isOpen ? 'hide' : 'details'}</button>`
        + `<span aria-hidden="true">·</span><button type="button" class="canary-btn canary-x" data-canary-dismiss="${esc(canaryId(h))}" aria-label="Dismiss" title="Dismiss — said again for a new Claude Code version or a different result">×</button></div>`
        + (isOpen ? more : '')
        + `</div>`;
    }).join('');
    el.classList.remove('hidden');
  }

  /** The line over the floor, a popout or a room while the board does not answer. */
  function drawBoardDown() {
    const el = $('board-down');
    if (!el) return;
    // Only once a short outage's freeze has given up (app.js, freezePlan):
    // before that the page is frozen under "Reconnecting…", and a blip that
    // ends in seconds says nothing at all (0.17.6, item 4).
    // A refusal (the license is on another computer) is said at once: it is
    // an answer, and no freeze stands over it.
    // On the board view the floor does not poll, so app.js's own refusal
    // is the one said there (QA's L2 on b487843).
    const refused = ui.on ? (ui.boardRefused ? ui.boardDown : null) : (window.appRefusal?.() ?? null);
    const text = refused ?? ((window.orchOutage?.() ?? 'down') === 'down' ? ui.boardDown ?? '' : '');
    if (el.textContent !== text) el.textContent = text;
    el.classList.toggle('hidden', !text);
    document.body.classList.toggle('board-down', !!text);
  }

  window.drawBoardDown = () => drawBoardDown();
  // Whether the floor's last poll found a board just started (`starting`),
  // for app.js's freeze: the board answering is not yet the board back.
  // And, after a failed floor poll, until the floor's own poll has answered
  // (0.17.6 QA round, check-freeze red at 55c485e and alone at load 12): a
  // board back from a restart answered app.js's /api/state first, which
  // lifted the freeze before the floor had read `starting`, and the hold
  // that came a moment later waited FREEZE_AFTER_MS to draw again, so the
  // page went live over a board still starting. Only while the floor polls
  // (ui.on): on the rows view nothing would end the wait.
  /**
   * A prompt somebody has begun to answer and not sent: a choice ticked or
   * words typed in a question's form, or a reason written under Deny. Read
   * off the fields, as askAnswers is, and not off the cursor, which a click
   * on the question's own text takes away (QA, 0.19.3 task 568). An answer
   * sent takes its form down (`answering`), so it holds nothing. Only while
   * the board still has the prompt: behind the board or the Teams view the
   * panel is not redrawn, and a form answered elsewhere would stand there
   * half filled and hold the page for good.
   */
  function answerBegun() {
    const asked = (id) => !!floor?.starting || Date.now() - (ui.backAt ?? 0) < BEGUN_KEEP_MS
      || (floor?.channels ?? []).some((c) => c.desks.some((d) => d.permission && String(d.permission.request_id) === id));
    const begun = [...document.querySelectorAll('.p-ask')]
      .filter((f) => askAnswers(f).some((a) => a.choose.length || a.text.trim())).map((f) => f.dataset.request);
    for (const why of document.querySelectorAll('.p-why:not(.hidden) .p-why-text')) {
      if (why.value.trim()) begun.push(why.closest('.p-why').querySelector('[data-request]')?.dataset.request);
    }
    return begun.some(asked);
  }
  /** What a reload would lose or cut into here, for app.js's pageQuiet. */
  window.floorInHand = () => ({
    files: [...ui.attach.values()].some((list) => list.length),
    begun: answerBegun(),
    inHand: !!ui.reading || !!document.querySelector('svg.room.selecting'),
  });
  /** This window is about to reload by itself: keep what a room was set to (takeCarried). */
  window.floorCarry = () => {
    ui.reloading = true;   // and its room is not closing (standHere)
    const m = ui.meeting;
    if (!m?.id || (!m.to && !m.hide.size)) return;
    try { sessionStorage.setItem(CARRY_KEY, JSON.stringify({ id: m.id, to: m.to ? [...m.to] : [], hide: [...m.hide], at: Date.now() })); } catch { /* storage blocked: it starts at everyone */ }
  };
  window.floorHolding = () => !!ui.on && (!!ui.starting || !!ui.floorUnheard);

  /**
   * A floor or an agent renamed (0.18.4): every window whose address or
   * state names the old id follows it to the new one, so a reload, a restored
   * tab and the desktop app's one-window-per-desk key all read the new name
   * (desktop-dev 10350: the app keys popouts and saved tabs by the address).
   * The board reads old ids as new ones anyway; this is what the page shows
   * and keeps. Only renames this page has not seen yet move anything, so a
   * name taken again later is not followed back.
   *
   * A page loaded after the rename on the old ids (a saved address, a link,
   * the app's key from before) follows too, on its first payload
   * (desktop-dev's walk184 LOW: ?popout=1&channel=shop&agent=bo read "no
   * longer on the board", ?floor=shop fell to all floors). There every
   * alias counts whose old id is not on the board and whose new one is, so
   * a name taken again is still not followed away from.
   */
  function followRenames() {
    const list = floor?.renamed;
    if (!Array.isArray(list)) return;
    const seen = ui.renamesSeen;
    let fresh;
    if (seen) fresh = list.filter((r) => !seen.has(`${r.kind}|${r.channel ?? ''}|${r.from}|${r.to}|${r.at}`));
    else {
      const on = new Map((floor.channels ?? []).map((c) => [c.channel, new Set((c.desks ?? []).map((d) => d.agent))]));
      fresh = list.filter((r) => (r.kind === 'channel'
        ? !on.has(r.from) && on.has(r.to)
        : !!on.get(r.channel) && !on.get(r.channel).has(r.from) && on.get(r.channel).has(r.to)));
    }
    ui.renamesSeen = new Set(list.map((r) => `${r.kind}|${r.channel ?? ''}|${r.from}|${r.to}|${r.at}`));
    if (!fresh.length) return;
    const fl = new Map(fresh.filter((r) => r.kind === 'channel').map((r) => [r.from, r.to]));
    const ag = new Map(fresh.filter((r) => r.kind === 'agent').map((r) => [`${r.channel}|${r.from}`, r.to]));
    const moved = (c, a) => { const c2 = fl.get(c) ?? c; return { channel: c2, agent: a == null ? a : (ag.get(`${c2}|${a}`) ?? a) }; };
    if (ui.meeting) {
      // A room holds locks and a record under its desks' names: the plain way
      // to follow is to open it again, which a room does on every reload.
      const m = ui.meeting;
      const hit = fl.has(m.channel) || (m.parts ?? []).some((p) => ag.has(`${m.channel}|${p.agent ?? p}`) || ag.has(`${fl.get(m.channel) ?? ''}|${p.agent ?? p}`));
      // A room loaded on old names was opened from the board's record,
      // which the rename rewrote: nothing to follow, and a reload here
      // would only come back to this line.
      if (hit && seen) { try { location.reload(); } catch { /* the board resolves the old names meanwhile */ } }
      return;
    }
    if (ui.popout) {
      // As a move is followed: the lock, the address, the window's name and
      // the floor's record of which desk is out all go to the new names.
      const r = moved(ui.popout.channel, ui.popout.agent);
      if (r.channel !== ui.popout.channel || r.agent !== ui.popout.agent) followTo(r.channel, r.agent);
    }
    if (ui.open) {
      const r = moved(ui.open.channel, ui.open.agent);
      if (r.channel !== ui.open.channel || r.agent !== ui.open.agent) ui.open = { ...ui.open, ...r };
    }
    if (ui.floorFilter && fl.has(ui.floorFilter)) {
      const was = ui.floorFilter;
      ui.floorFilter = fl.get(was);
      try { if (localStorage.getItem('orch.floor') === was) localStorage.setItem('orch.floor', ui.floorFilter); } catch { /* the address carries it */ }
      syncAddress();
    }
  }

  function render() {
    followRenames();
    // Every draw is where what a window shows can change: a poll, a desk
    // going out or coming back, a room's desks, a floor picked.
    publishAttention();
    drawBoardDown();
    // Needs you or Meetings, a window of its own (0.17.7): the list alone.
    if (ui.listwin) {
      renderListWin();
      return;
    }
    // A meeting room is its desks' chat: no rooms either (issue #44).
    if (ui.meeting) {
      renderDetails();
      renderMeeting();
      return;
    }
    // A popout is one desk and its chat: no rooms, no picker, no totals.
    if (ui.popout) {
      renderDetails();
      renderPanel();
      return;
    }
    // The Teams view (0.18.4): src/ui/teams.js draws it from this payload,
    // and nothing of the floor is drawn behind it.
    if (ui.view === 'team') {
      if (floorRead && ui.floorFilter && !onFloor().some((c) => c.channel === ui.floorFilter)) ui.floorFilter = null;
      syncAddress();
      window.teamsDraw?.();
      return;
    }
    drawCanary();
    drawHeadButtons();
    const rooms = $('floor-rooms');
    // Rooms are rebuilt only when something they depict actually changed. The
    // board does the same thing for the same reason, and here it matters more:
    // this subtree is redrawn every two seconds, and replacing it unconditionally
    // drops keyboard focus, cancels :hover, and detaches the very node somebody
    // is in the middle of clicking.
    // The floor picker. A floor is a channel, so this is how you walk from one
    // room to another; "all floors" is the stacked view. Only offered once there
    // are two, because a picker with one choice is furniture.
    const here = onFloor();
    const away = shelved();
    // A floor this browser remembers standing on that has since been put away
    // lands the page on all floors — a put-away floor is not somewhere to stand.
    const names = here.map((c) => c.channel);
    // Only once a payload has said which floors there are (costmo,
    // 2026-11-19: the ⧉ opened all floors). Before the first /api/floor
    // answers there are none, and a draw then (a meeting room's `here`, a
    // failed first poll) took ?floor=lab to ?floor= for good.
    if (floorRead && ui.floorFilter && !names.includes(ui.floorFilter)) ui.floorFilter = null;
    ui.floorNames = names;
    syncAddress();
    const openMode = floorOpenNow();
    // New team is a circle-plus at the end of the list (costmo, 2026-12-07:
    // "I do not want the 'New team' button where it is"; site-designer's
    // spec, 8988). It is a reason to draw the picker with one floor: right
    // after the wizard a new person has one team, and the second has to be
    // one click away. A guest starts nothing on the owner's board, so a
    // guest gets no + and its picker keeps the two-floor rule.
    const canStart = floor?.viewer?.role !== 'guest';
    const pickSig = JSON.stringify([names, names.map(floorTitle), ui.floorFilter, openMode, canStart]);
    if (pickSig !== ui.pickSig) {
      ui.pickSig = pickSig;
      // Each chip is a link to its floor, so ⌘-click, middle-click and the
      // browser's own "Open Link in New Tab" open it elsewhere; a plain click
      // stays in the page (the click handler). The ⧉ beside it opens the
      // floor in a new tab, or a window of its own in the desktop app (task
      // 315). A popout's page has no picker, so none of this is drawn there.
      const chip = (n, lit = false) => {
        const on = lit || ui.floorFilter === n ? ' on' : '';
        const tip = floorPopTitle(n, openMode);
        return `<span class="fchip${on}"><a class="chip${on}" href="${esc(floorHref(n))}" data-floor="${esc(n)}">${esc(floorTitle(n))}</a>`
          + `<button type="button" class="fchip-pop" data-floor-pop="${esc(n)}" title="${esc(tip)}" aria-label="${esc(tip)}">⧉</button></span>`;
      };
      // A picker with one choice is furniture; with the + beside it, one
      // floor is drawn as that floor, lit, and no "all floors" (which would
      // be the same floor twice). A put-away floor is not a choice here at
      // all: it is a pill under the building, and only there. With no floor
      // the wizard opens itself and the empty board says Start a team.
      const plus = `<button type="button" class="fplus" data-act="new-team" title="New team" aria-label="New team">`
        + `<svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true"><circle cx="9" cy="9" r="7.75"/><path d="M9 5.25v7.5M5.25 9h7.5"/></svg></button>`;
      const one = names.length === 1;
      $('floor-pick').innerHTML = names.length < (canStart ? 1 : 2) ? '' : [
        one ? '' : `<a class="chip${ui.floorFilter ? '' : ' on'}" href="${esc(floorHref(null))}" data-floor="">all floors</a>`,
        ...here.map((c) => chip(c.channel, one)),
        canStart ? plus : '',
      ].join('');
    }
    // "all floors" means the floors in the building. Named, it is that one.
    const shown = ui.floorFilter ? here.filter((c) => c.channel === ui.floorFilter) : here;

    // Stacked floors are drawn inside a building; one floor on its own is just
    // that floor. The class carries the whole difference in the stylesheet.
    rooms.classList.toggle('building', inBuilding());

    // Selection is drawn from `ui`, so it is part of what the rooms depict:
    // a check, or a nudge moving from in line to nudged, rebuilds them like
    // any other change, and the focused control comes back focused (below).
    // Selecting with nothing checked is `[]`, not selecting is null. Both used
    // to be `[]` beside a kept result, so the toggle drew nothing either way.
    // The Meeting room control (issue #44) also reads which desks are out
    // in a window, and what its last click came to.
    const outNow = [...outsNow(ui.outs, Date.now())];
    const sel = shown.filter((c) => ui.select.has(c.channel) || ui.bulk.has(c.channel))
      .map((c) => [c.channel, ui.select.has(c.channel) ? [...ui.select.get(c.channel)] : null, ui.bulk.get(c.channel) ?? null,
        meetSelNote.get(c.channel) ?? null, outNow.filter((k) => k.startsWith(`${c.channel}|`))]);
    // And who is in which meeting, on every room: a meeting's desks stand
    // in a box of their own, with a placard that says when it is ending.
    // A room that has ended is not ending any more: its number is the same
    // when it is resumed, and a box that came back reading "Ending…" from
    // the press that closed it last time could not be pressed (seen in
    // check-meeting-box.mjs, a Resume four seconds after an End).
    const boxed = new Set([...outNow].map((k) => meetBoxKey(ui.outs.get(k))).filter(Boolean));
    for (const k of [...ui.meetEnding.keys()]) if (!boxed.has(k)) ui.meetEnding.delete(k);
    const meets = shown.map((c) => floorRows(c).drawn.map((d) => meetBoxOf(c.channel, d.agent)).filter(Boolean)
      .map((k) => [k, meetEndingNow(/^\d+$/.test(k) ? k : null)]));
    // And who leads each meeting: the flag on its desk's nameplate (0.17.14).
    const leads = (floor?.meetings ?? []).map((m) => [m.id, m.lead?.agent ?? null]);
    const sig = JSON.stringify([ui.floorFilter, shown, sel, meets, leads]);
    if (sig !== ui.roomsSig) {
      ui.roomsSig = sig;
      // Keyboard focus on a bulk control survives the rebuild. Space on a
      // checkbox changes what the room draws, so without this the next Space
      // landed on nothing.
      const fk = document.activeElement?.closest?.('#floor-rooms [data-fk]')?.dataset.fk ?? null;
      if (!shown.length) {
        // Two different empties. "Nothing here yet" is wrong when there are
        // rooms and every one of them has been put away — that sends someone
        // looking for a bug in the hook plugin over a decision they made
        // themselves. It says where the rooms went and how they come back.
        rooms.innerHTML = away.length
          ? `<div class="q-empty">Every floor is put away — ${away.length} archived, in the pills below. Nothing is deleted: click a pill to bring one back.</div>`
          // A new person's first screen, behind the first-run wizard and after
          // its Skip: the two ways in, in the words the empty floor uses
          // (0.17.11 walk, F3; it used to explain hook events). A guest
          // starts nothing on the owner's board, so it gets the fact alone.
          : floor?.viewer?.role === 'guest'
            ? '<div class="q-empty">No agents yet.</div>'
            : '<div class="q-empty">No agents yet. <button type="button" class="q-go" data-act="new-team">Start a team</button>, or <button type="button" class="q-go" data-act="take-desk">take a desk</button> to add one.</div>';
      } else {
        rooms.replaceChildren(...shown.map(room));
        // Focus alone, never a scroll: a person who pressed a control at the
        // top and scrolled down was thrown back to it by every turn (0.20.0).
        if (fk) [...rooms.querySelectorAll('[data-fk]')].find((n) => n.dataset.fk === fk)?.focus({ preventScroll: true });
        // A desk whose card is open may have just moved, into a meeting's
        // box or out of one, with nothing clicked: the card goes with it.
        // It is anchored to where the desk was when it was clicked, which
        // was the same thing for as long as desks only moved on a click.
        if (ui.details) {
          const cell = [...rooms.querySelectorAll('.desk')].find((n) => n.dataset.channel === ui.details.channel && n.dataset.agent === ui.details.agent);
          if (cell) ui.detailsRect = cell.getBoundingClientRect();
        }
      }
    }
    // The floors put away, under "all floors" and only there: a pill each, the
    // same pill the board draws, and clicking it restores. Redrawn only when
    // the list changes, for the same reason the rooms are.
    const awaySig = ui.floorFilter ? '' : JSON.stringify(away.map((c) => [c.channel, window.pillFacts?.(c) ?? null]));
    if (awaySig !== ui.awaySig) {
      ui.awaySig = awaySig;
      $('floor-away').innerHTML = ui.floorFilter ? '' : (window.pillBar?.(floor.channels) ?? '');
    }
    // How large a desk is drawn here, for the popouts to match.
    recordDeskScale();
    // Ages and counts in the open card tick with everything else.
    renderDetails();
    if (ui.autoList) drawAutoList();
    // With several buildings the line is about the one shown, counted from
    // its floors here; the payload's totals are the whole board's.
    const t = (floor.buildings?.length ?? 0) > 1 ? buildingTotals(here, floor.queue) : (floor.totals ?? {});
    // No "· N need you" since 0.17.7: the Needs you button says it (spec v1, (a)).
    $('floor-totals').textContent =
      `${t.channels ?? 0} floor${t.channels === 1 ? '' : 's'} · ${t.desks ?? 0} desk${t.desks === 1 ? '' : 's'} · ${t.live ?? 0} here`;
    // History reads every desk's conversations, which are the owner's: relay.js
    // refuses a guest each route behind it, so a guest is offered no button (0.20.5).
    // Until the first answer nobody knows who is asking.
    $('history').hidden = !floorRead || floor.viewer?.role === 'guest';
    renderPanel();
  }

  /**
   * Keep a floor tab's address and title on what it shows (task 315): the
   * address so a reload, or the desktop app reopening its windows at launch,
   * lands each on its own floor; the title so a window, a tab or a Dock menu
   * can be told apart by its floor. Called on every draw, and by setView,
   * because a floor that is put away drops the tab to all floors with
   * nothing clicked. replaceState only when it changed: the page draws every
   * two seconds.
   */
  /**
   * The name a floor is shown by: the team name as it was typed, which the
   * board keeps beside the floor's id (costmo, 2026-12-07, by dialog: "Typed
   * name"), else the id. The id stays in the address, the links and every
   * request; only what a person reads changes.
   */
  function floorTitle(channel) {
    return (floor?.channels ?? []).find((c) => c.channel === channel)?.title || channel;
  }
  window.floorTitle = floorTitle;

  function syncAddress() {
    if (!ui.floorTab) return;
    const view = ui.view ?? (ui.on ? 'floor' : 'board');
    const next = addressFor(location.search, { floor: ui.floorFilter, view });
    if (next !== location.search) {
      try { history.replaceState(history.state, '', `${location.pathname}${next}${location.hash}`); } catch { /* the address is only for a reload */ }
    }
    const title = windowTitle({ view, floor: ui.floorFilter && floorTitle(ui.floorFilter), floors: ui.floorNames?.map(floorTitle), board: window.orchBoards?.here?.()?.label ?? null });
    if (title && document.title !== title) document.title = title;
  }

  /** Where the ⧉ opens a floor here and now: this browser's choice, or the desktop app's. */
  function floorOpenNow() {
    let stored = null;
    try { stored = localStorage.getItem(FLOOR_OPEN_KEY); } catch { /* the default */ }
    return floorOpenMode(stored, navigator.userAgent);
  }

  /** Open a floor in a tab or window of its own (task 315; the choice, costmo 2026-11-19). */
  function openFloorElsewhere(name) {
    // No target name, so each press opens one more; noopener, because a floor
    // is a peer of the one it was opened from, not its child. With no
    // features the browser makes it a tab and the desktop app decides; with
    // them the browser makes it a window (floorOpenFeatures).
    const features = floorOpenFeatures(floorOpenNow(), window, window.screen);
    try { window.open(`${location.pathname}${floorHref(name)}`, '_blank', features); } catch { /* blocked: nothing to undo */ }
  }

  // Settings (app.js) reads and writes the choice through this, so the rule
  // and the key live here once. In the desktop app `inApp` is true and
  // Settings leaves the choice out: the app's Preferences own it.
  window.floorOpen = {
    get: () => floorOpenNow(),
    inApp: () => floorOpenNow() === 'app',
    set: (v) => {
      try { localStorage.setItem(FLOOR_OPEN_KEY, v === 'window' ? 'window' : 'tab'); } catch { /* not worth failing over */ }
      if (ui.on) render();
    },
  };

  /** The totals line for one building's floors: the payload's own numbers, summed over them. */
  function buildingTotals(here, queue) {
    const names = new Set(here.map((c) => c.channel));
    return {
      channels: here.length,
      desks: here.reduce((n, c) => n + c.desks.length, 0),
      live: here.reduce((n, c) => n + c.live, 0),
      awaiting: (queue ?? []).filter((q) => names.has(q.channel)).length,
    };
  }

  // The building picker (app.js) puts a tab back on all floors when it
  // changes building: a floor of the last building is not one of this one's.
  window.floorSetFloor = (name) => { if (ui.floorTab) setFloor(name); };
  // New team (src/ui/team.js) lands the person on the floor it made. The
  // floor is read first: render() drops a filter naming a floor the payload
  // does not have yet (the same reason floorOpenDesk fetches first).
  window.floorGoTo = async (name) => {
    if (!ui.floorTab) return;
    // From the Teams view, New team leaves the person on the Teams view: the
    // + was pressed there, and the new team's card is dealt into the
    // shortest column, where it is seen (0.18.4).
    if (ui.view === 'team') { await tick(); return; }
    if (!ui.on) setView('floor');
    await tick();
    setFloor(name);
  };
  // And a floor New team took back (every agent refused) leaves now, not at
  // the next poll: drawn behind the open wizard, it read "3 desks · 0 here"
  // for a moment after the board had none (0.17.11 walk, desktop-dev).
  window.floorPollNow = async () => { if (ui.floorTab) await tick(); };
  // Who is looking, for the building picker (app.js) on a page that polls
  // only the floor.
  window.floorViewer = () => floor?.viewer ?? null;
  /** A desk's nudge row on this viewer's Needs you, by its key, or null. */
  function nudgeKeyOf(channel) {
    return (d) => (floor?.needs ?? []).find((n) => n.type === 'nudge' && n.channel === channel && n.agent === d?.agent)?.key ?? null;
  }
  /** The backlog dialog's door for marking a desk's mail read (readDoor): {door: 'admin'}, {door: 'needs', key}, or null. */
  window.floorReadDoor = (channel, agent) => readDoor(deskOn(channel, agent) ?? { agent }, floor?.viewer, nudgeKeyOf(channel));

  /** Ride to a floor, or back out to the building. */
  function setFloor(name) {
    ui.floorFilter = name || null;
    // The card is anchored to a desk that is about to be redrawn somewhere else.
    ui.details = null;
    try { localStorage.setItem('orch.floor', ui.floorFilter ?? ''); } catch { /* not worth failing over */ }
    render();
  }

  /* ---------- polling ---------- */

  /* One poll at a time (task 264). The interval used to start a new one every
     2 s whatever the last was doing, so a board that answered late collected
     a stack of them, each waiting behind the first — measured: with one
     /api/floor held, the next went out 22 s later (Chrome's lock on a second
     identical GET fits that; the gap is what was measured, not the lock). A
     tick asked for while one runs is not dropped: it runs once more straight
     after, and a caller that awaits it gets that later poll — two do. */
  let pollRun = null;
  function tick() {
    if (!ui.on) return Promise.resolve();
    if (pollRun) { ui.pollAgain = true; return pollRun; }
    pollRun = (async () => {
      try {
        do { ui.pollAgain = false; await pollOnce(); } while (ui.pollAgain && ui.on);
      } finally { pollRun = null; }
    })();
    return pollRun;
  }

  /**
   * A board with no floors at all opens New team, in its first-run words
   * (Team templates, 0.17.11; costmo: the wizard opens "for first-time
   * operators", on the first open and on any open with no floors). Once a
   * page: Skip for now closes it until the next load. Only a floor tab, only
   * the board's owner (a guest makes no floors), and only when no other
   * dialog is open, so it never takes the place of something being read.
   */
  function offerFirstTeam() {
    if (ui.teamOffered || !ui.floorTab || !floor) return;
    ui.teamOffered = true;
    if ((floor.channels ?? []).length || floor.viewer?.role === 'guest' || document.querySelector('dialog[open]')) return;
    window.teamWizard?.({ first: true });
  }

  /**
   * /api/floor for the two polls, the floor's and the board tab's: only what
   * changed travels (changes.js, 0.19.2), and `next` is a whole payload as it
   * always was. `r` is the answer itself, for a refusal's status and body.
   * The reads a press makes (resumeMeetingAt, app.js floorNow) ask for
   * everything: they are one at a time, and this copy is the polls'.
   */
  const floorReader = window.boardChanges.boardReader('./api/floor', { check: () => !!window.changesChecked?.() });
  window.floorReader = floorReader;
  async function readFloor() {
    let r = null;
    try {
      const next = await floorReader.read(async (url) => {
        r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(POLL_TIMEOUT_MS) });
        if (!r.ok) throw r;
        return r.json();
      });
      return { r, next };
    } catch (err) {
      if (err !== r || !r) throw err;
      return { r, next: null };
    }
  }

  async function pollOnce() {
    // When this poll was asked: a meeting's lead read from an answer asked
    // before the last lead change landed is older than it (meetingFollowLead).
    const asked = Date.now();
    try {
      const { r, next } = await readFloor();
      // A board that has just started, its own host not back yet (0.17.6,
      // `starting`): every desk would read host-offline for a few seconds
      // and the floor empty out. A page that has a floor keeps it, and the
      // poll counts as not reached, so the freeze covers a long one.
      ui.boardRefused = false;
      if (r.ok) {
        // Back from an outage or a start (BEGUN_KEEP_MS): a begun form is
        // kept a moment if its question is not listed yet.
        const away = !!ui.boardDown || !!ui.starting;
        ui.floorUnheard = false;
        ui.starting = !!next.starting && floorRead && !!floor;
        if (!ui.starting) { if (away) ui.backAt = Date.now(); floor = next; floor.askedAt = asked; floorRead = true; ui.boardDown = null; window.buildings?.note(floor.buildings); window.orchHeader?.floor(floor); offerFirstTeam(); }
      } else {
        const body = await r.json().catch(() => null);
        // Refused until somebody acts (the license is on another computer,
        // app.js refusalOf): said at once, never frozen over as an outage.
        const ref = window.refusalOf?.(r.status, body) ?? null;
        ui.boardRefused = !!ref;
        ui.boardDown = ref ? window.refusalWords(ref, floor?.viewer?.machine ?? null) : boardDownWords(r.status, body?.error ?? null);
      }
    } catch { ui.boardRefused = false; ui.boardDown = boardDownWords(0, null); }
    // A relayed page whose board has stopped answering polls it less (task
    // 397; pollHold in app.js has the measurement and the steps). Counted on
    // /api/floor alone, and only the timer waits: a poll an action asks for
    // still goes.
    if (ui.boardDown) ui.floorUnheard = !!floor && !ui.boardRefused;
    // A refusal goes straight to the longest hold: nothing changes it but a
    // person on another computer, and the first three quick tries are for a blip.
    if (ui.boardDown) { ui.pollFails = ui.boardRefused ? 8 : (ui.pollFails ?? 0) + 1; ui.pollHeldUntil = Date.now() + (window.pollHold?.(ui.pollFails, !!floor?.viewer?.remote || ui.boardRefused) ?? 0); }
    else { ui.pollFails = 0; ui.pollHeldUntil = 0; }
    // A short outage freezes the page rather than emptying it (app.js, freezePlan).
    window.orchReach?.((!ui.boardDown || ui.boardRefused) && !ui.starting);
    // Meetings kept with no window (0.14.4): boxed as if a room had them.
    if (ui.floorTab) keepHeld();
    // What happened to bulk nudges still in line, against the payload just read.
    if (ui.bulk.size) await followBulk();

    // What became of a popout's desk: followed to another floor, or held
    // and then said to have left or gone (issue #19).
    if (ui.popout && !ui.ended) readFate();
    // A meeting room's desks: what became of each, their turns, the room's messages.
    if (ui.meeting) await meetingTick();

    if (ui.open) {
      // The conversation the panel is scoped to can change under it — a hosted
      // session announces its real id on its first turn — and when it does the
      // turns on screen are the wrong set. Start the panel over from that
      // session rather than appending to a list filed under the old key.
      const filter = sessionFilter();
      if (filter !== ui.filterWas) {
        ui.filterWas = filter;
        ui.turns = [];
        ui.sending = [];
        ui.delivery = null;
        ui.sinceTurn = 0;
        ui.renderedTurn = 0;
        // Not while a past conversation is being read: the box on screen is
        // the reading view's then, and the live turns are redrawn from zero
        // when the person goes back to them.
        if (!ui.reading) $('p-turns')?.replaceChildren();
        await loadTurns(true);
      } else {
        await loadTurns(false);
      }
    }
    render();
  }

  function start() {
    if (ui.timer) return;
    tick();
    ui.timer = setInterval(() => { if (Date.now() >= (ui.pollHeldUntil ?? 0)) tick(); }, POLL_MS);
    // One typewriter for every monitor on the floor, rather than one each: the
    // work per tick is a string slice per working desk, and a timer per desk
    // would have to be torn down and rebuilt with the rooms.
    ui.typer = setInterval(typeTick, SCREEN_TICK_MS);
  }

  function stop() {
    clearInterval(ui.timer);
    ui.timer = null;
    clearInterval(ui.typer);
    ui.typer = null;
    ui.screens.clear();
    ui.rings.clear();
  }

  /* ---------- events ---------- */

  function openDesk(channel, agent) {
    // Opening a desk is opening its live conversation: a past one being read
    // here, or on the desk before, is put away.
    stopReading();
    ui.open = { channel, agent };
    ui.turns = [];
    ui.sending = [];
    // Per desk, like everything else here. A note about a message one desk is
    // holding would otherwise be read against the pending message of the next
    // desk opened, and label it queued on the strength of somebody else's.
    ui.delivery = null;
    ui.sinceTurn = 0;
    ui.partial = '';
    ui.filterWas = sessionFilter();
    // A desk whose chat is in a popout opens on the floor as its header and
    // a way back: nothing to read and nothing to stream (issue #19).
    if (isOut(channel, agent)) { closeStream(); render(); return; }
    loadTurns(true).then(() => {
      render();
      if (ui.open?.channel === channel && ui.open?.agent === agent && !isOut(channel, agent)) openStream(channel, agent);
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && ui.details) { ui.details = null; renderDetails(); }
  });

  // The card is positioned against a rectangle captured at click time, so any
  // scroll leaves it pointing at nothing. Closing beats chasing.
  //
  // Not a scroll inside the chat panel: its transcript follows each new turn
  // down, and that moves no desk. In a popout the card sits over that very
  // transcript, and the first turn to arrive closed it under the reader's
  // pointer (issue #19, seen in check-popout.mjs). On the floor the same
  // scroll closed a card on a desk across the room.
  window.addEventListener('scroll', (e) => {
    if (e.target instanceof Element && e.target.closest('#floor-panel')) return;
    if (ui.details) { ui.details = null; renderDetails(); }
    // Same reason: it is placed against a rectangle captured at click time.
    closePromptMenu();
  }, true);

  /**
   * The desk a control acts on: the one named by the box it sits in, or the
   * open desk. A meeting room draws a box per participant (issue #44), each
   * carrying `data-for-channel` / `data-for-agent`; the panel and a popout
   * have one desk, which is ui.open. One handler answers both, so a form,
   * a permission menu or a stop sign is the same code wherever it is drawn.
   */
  function targetOf(node) {
    const box = node?.closest?.('[data-for-agent]');
    return box ? { channel: box.dataset.forChannel, agent: box.dataset.forAgent } : ui.open;
  }

  /* A press on "In a meeting" that the rooms were rebuilt under (OR-21). The
     rooms are replaced whenever what they depict changes, so the label the
     button went down on can be out of the document when it comes up, and a
     browser makes no click from a press whose first element is gone: the
     press did nothing (measured 2026-12-29: down, one rebuild, up, on the new
     label in the same place: no click, 5 of 5). So the press is finished
     here: down on the label, that node gone at the release, the release on
     the same meeting's label. A node still there gets the browser's own
     click, below, and nothing is done twice.

     Every other control of a room is replaced with it, and lost its press
     the same way (OR-224; forced, 2026-12-29: the room's Select, a desk in a
     meeting's box and End meeting, each lost). So the rule is one for all of
     them: down on a control of a room, that node gone at the release, the
     release on the same control as it is drawn now (pressedOn: its data-fk,
     or its desk and which part of it). "In a meeting" is finished as it
     was, with the release's own place on the screen; any other gets the
     click the browser did not make, on the node under the release, and the
     click handler below does what it would have. */
  const PRESSED_PARTS = ['.deskArrow', '.roomPut', '.deskPill', '.plate[data-act="details"]', 'svg.face', '.bell', '.pill[data-act]', '.desk'];
  const pressedOn = (t) => {
    const room = t?.closest?.('svg.room');
    if (!room) return null;
    const keyed = t.closest('[data-fk]');
    if (keyed && room.contains(keyed)) return { node: keyed, key: `fk ${keyed.dataset.fk}` };
    for (const part of PRESSED_PARTS) {
      const n = t.closest(part);
      if (n && room.contains(n)) return { node: n, key: [room.dataset.channel, part, n.dataset.agent ?? n.closest('.desk')?.dataset.agent, n.dataset.act, n.dataset.kind, part === '.deskArrow' && n.classList.contains('left')].join(' ') };
    }
    return null;
  };
  let pressDown = null;
  document.addEventListener('mousedown', (e) => {
    pressDown = e.button === 0 ? pressedOn(e.target) : null;
  }, true);
  document.addEventListener('mouseup', (e) => {
    const d = pressDown;
    pressDown = null;
    if (!d || e.button !== 0 || !ui.on || d.node.isConnected) return;
    const up = pressedOn(e.target);
    if (!up || up.key !== d.key) return;
    if (up.node.dataset.act === 'meet-raise') { raiseMeeting(up.node.dataset.channel, up.node.dataset.meeting, pointerOf(e, up.node)); return; }
    e.target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, clientX: e.clientX, clientY: e.clientY, screenX: e.screenX, screenY: e.screenY, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey }));
  }, true);

  document.addEventListener('click', async (e) => {
    // The prompt menu's own clicks, and the click that dismisses it.
    //
    // Handled before anything else so a pick cannot also register as a click on
    // whatever the menu is covering. The button itself is left to the panel's
    // handler, which toggles — catching it here as "outside" would close the
    // menu and immediately reopen it.
    if (ui.prompts) {
      const item = e.target.closest?.('#prompt-menu [data-pick]');
      if (item) {
        const pick = item.dataset.pick;
        closePromptMenu();
        if (pick === 'manage') {
          // app.js owns the dialogs on this page, the same arrangement the pills
          // and the stop sign use. With the board half missing, do nothing
          // rather than half-open a manager.
          window.promptManager?.();
        } else {
          const p = ui.promptList.find((x) => String(x.id) === pick);
          if (p) insertPrompt(p.content);
        }
        return;
      }
      if (!e.target.closest?.('#prompt-menu') && !e.target.closest?.('[data-act="prompts"]')) closePromptMenu();
    }
    // A click anywhere but the "Open in…" control shuts its menu. Its items
    // and its trigger are the panel handler's (which shuts it on a pick).
    if (ui.openIn && !e.target.closest?.('.p-openmenu') && !e.target.closest?.('[data-act="open-in"]')) closeOpenIn();
    // The card's own clicks. Everything else inside it is text, so anything not
    // named here is deliberately swallowed rather than falling through to the
    // desk handlers underneath and re-opening the thing you clicked out of.
    if (e.target.closest?.('#desk-pop')) {
      const openBtn = e.target.closest?.('[data-act="open"]');
      if (openBtn && ui.on) {
        // Dimmed while the desk is in a meeting room (cardRefusal); read off
        // the button, since a dispatched click arrives here regardless.
        if (openBtn.disabled) return;
        ui.details = null;
        renderDetails();
        // In a popout the conversation is the one already open under the card.
        if (!ui.popout) openDesk(openBtn.dataset.channel, openBtn.dataset.agent);
        return;
      }
      // "Move to another floor" (#18). The card closes first, as Hide desk's
      // does: the desk it describes is about to leave this floor, and the
      // dialog would otherwise sit over a card for a desk that has gone. A
      // disabled button is read off the button, because a dispatched click
      // reaches this handler whether or not a person could have pressed it.
      const moveBtn = e.target.closest?.('[data-act="move-desk"]');
      if (moveBtn) {
        if (moveBtn.disabled || typeof window.moveDeskDialog !== 'function') return;
        const c = floor.channels.find((x) => x.channel === moveBtn.dataset.channel);
        const d = c?.desks.find((x) => x.agent === moveBtn.dataset.agent);
        ui.details = null;
        renderDetails();
        window.moveDeskDialog(moveBtn.dataset.channel, moveBtn.dataset.agent,
          { persona: d?.persona ?? null, host: d?.hosted?.host ?? null, folder: d?.hosted?.window ?? null });
        return;
      }
      // "Leave room": the panel's Leave desk dialog, for the desk this card
      // names. The card closes first, as for a move.
      const leaveBtn = e.target.closest?.('[data-act="leave-room"]');
      if (leaveBtn) {
        if (leaveBtn.disabled || typeof window.leaveDeskDialog !== 'function') return;
        const c = floor.channels.find((x) => x.channel === leaveBtn.dataset.channel);
        const d = c?.desks.find((x) => x.agent === leaveBtn.dataset.agent);
        ui.details = null;
        renderDetails();
        window.leaveDeskDialog(leaveBtn.dataset.channel, leaveBtn.dataset.agent, d ? plateName(d) : leaveBtn.dataset.agent, d?.hosted?.scope ?? null);
        return;
      }
      // "Hide desk" (#20). The card closes now rather than on the next poll:
      // it is about to describe a desk that is not drawn, and the click
      // should read as having worked.
      const hideBtn = e.target.closest?.('[data-act="hide-desk"]');
      if (hideBtn && ui.on) {
        if (hideBtn.disabled) return;
        ui.details = null;
        renderDetails();
        setDeskHidden(hideBtn.dataset.channel, hideBtn.dataset.agent, true);
        return;
      }
      // "Edit avatar", from the card that already names this desk. The card
      // closes first: it is positioned against the desk it came from and would
      // otherwise sit under the modal.
      const edit = e.target.closest?.('[data-act="rename"]');
      if (edit && typeof window.renameDialog === 'function') {
        ui.details = null;
        renderDetails();
        window.renameDialog(edit.dataset.channel, edit.dataset.agent);
      }
      return;
    }

    // The building view is navigation, not operation. A storey is one button:
    // click the carpet, a desk, a nameplate, the header — anything on it — and
    // you ride to that floor, where the desks can actually be worked. Ahead of
    // every desk handler below, because in this view a desk is scenery.
    //
    // The arrows are the one exception, and they have to be tested first: they
    // sit inside the storey, so the storey would otherwise swallow the click
    // and take you to the floor you were only trying to look along.
    const scroller = e.target.closest?.('svg.room .deskArrow');
    if (scroller && ui.on) {
      const svg = scroller.closest('svg.room');
      const c = floor.channels.find((x) => x.channel === svg.dataset.channel);
      const ch = svg.dataset.channel;
      ui.scroll[ch] = (ui.scroll[ch] ?? 0) + (scroller.classList.contains('left') ? -1 : 1);
      applyScroll(svg, c ? floorRows(c).drawn.length : 0);
      return;
    }

    // So does the put-away control, for the same reason: it sits inside the
    // storey, and riding to a floor is not what pressing "put away" asked for.
    const put = e.target.closest?.('svg.room .roomPut');
    if (put && ui.on) {
      window.channelDialog?.(put.dataset.channel);
      return;
    }

    // And a hidden desk's pill, which restores it (#20): inside the storey
    // too, and the one way back for a desk put away by hand.
    const deskPillEl = e.target.closest?.('svg.room .deskPill');
    if (deskPillEl && ui.on) {
      setDeskHidden(deskPillEl.dataset.channel, deskPillEl.dataset.agent, false, deskPillEl);
      return;
    }

    // End meeting, on a meeting's box: inside the storey too, and ahead of
    // a selecting room's own handling, because it is a button that does one
    // thing wherever the room stands. Dimmed (the window still opening, or
    // already ending), it does nothing, and the click goes no further: a
    // press on a button must not ride to the floor instead.
    // And "In a meeting" beside it, which brings the room's window to the
    // pointer: a button on the storey for the same reason.
    const raiseCtl = e.target.closest?.('svg.room [data-act="meet-raise"]');
    if (raiseCtl && ui.on) {
      raiseMeeting(raiseCtl.dataset.channel, raiseCtl.dataset.meeting, pointerOf(e, raiseCtl));
      return;
    }
    const endCtl = e.target.closest?.('svg.room [data-act="meet-end"]');
    if (endCtl && ui.on) {
      if (endCtl.getAttribute('aria-disabled') !== 'true') endMeetingHere(endCtl.dataset.channel, endCtl.dataset.meeting);
      return;
    }

    // Bulk selection (issue #23): the room's own control, then everything
    // inside a room that is selecting. Inside the storey, so ahead of the
    // ride, for the reason the arrows are.
    const selCtl = e.target.closest?.('svg.room [data-act="select-room"]');
    if (selCtl && ui.on) {
      toggleSelecting(selCtl.dataset.channel);
      return;
    }
    // The line a finished action left on a room: a click takes it away.
    const seenCtl = e.target.closest?.('svg.room [data-act="bulk-seen"]');
    if (seenCtl && ui.on) {
      settleBulk(seenCtl.dataset.channel);
      render();
      return;
    }
    // While a room is selecting, a click on a desk checks or unchecks it,
    // wherever it lands: the bell, the nameplate, the sign, a pill. Nothing
    // rings, no card or conversation opens, and in the building nothing
    // rides to the floor. A selecting room is being operated on, and one
    // click doing two things there is how a nudge goes out by accident.
    // A click on the carpet or the header does nothing at all.
    const selRoom = e.target.closest?.('svg.room.selecting');
    if (selRoom && ui.on) {
      const ch = selRoom.dataset.channel;
      const ctl = e.target.closest('[data-act^="sel-"]');
      if (ctl?.dataset.act === 'sel-all') { checkAll(ch); return; }
      if (ctl?.dataset.act === 'sel-model') {
        if (ctl.getAttribute('aria-disabled') !== 'true') openModelPick(ch);
        return;
      }
      if (ctl && ['sel-nudge', 'sel-read', 'sel-hide', 'sel-session'].includes(ctl.dataset.act)) {
        if (ctl.getAttribute('aria-disabled') !== 'true') bulkAct(ch, ctl.dataset.act.slice(4));
        return;
      }
      // A meeting room (issue #44): a window, so opened in this click.
      if (ctl?.dataset.act === 'sel-meeting') {
        if (ctl.getAttribute('aria-disabled') !== 'true') openMeetingRoom(ch);
        return;
      }
      const cell = e.target.closest('.desk');
      if (cell) toggleChecked(ch, cell.dataset.agent);
      return;
    }

    const storey = e.target.closest?.('svg.room.collapsed');
    if (storey && ui.on) {
      setFloor(storey.dataset.channel);
      return;
    }

    // The desk and the nameplate both open the details card. They are the two
    // surfaces already carrying words about this agent, so asking them for more
    // words is the obvious move — and the sign in particular is what a reader is
    // looking at when they want to know more.
    //
    // Ahead of the cell test for the same reason the pills are: both sit inside
    // the cell's group, which would otherwise swallow the click and open a
    // conversation instead.
    const infoEl = e.target.closest?.('svg.room .plate[data-act="details"], svg.room svg.face');
    if (infoEl && ui.on) {
      const cell = infoEl.closest('.desk');
      const { channel, agent } = cell.dataset;
      const already = ui.details?.channel === channel && ui.details?.agent === agent;
      ui.details = already ? null : { channel, agent };
      // Anchored to the whole cell, not to what was clicked: the card hangs
      // below its anchor, and anything smaller puts it over this cell's own
      // pill tray. The room SVG is scaled to fit its width, so a fixed pixel
      // offset would clear the pills at one zoom and not another — the cell's
      // own box is the only measure that holds.
      if (ui.details) ui.detailsRect = cell.getBoundingClientRect();
      renderDetails();
      return;
    }
    // Any other click dismisses it, then goes on to do whatever it was for.
    if (ui.details) { ui.details = null; renderDetails(); }

    // The bell rings the agent without opening the conversation panel (it may
    // open the desk's *window*, when there is none). Ahead of the desk test
    // for the same reason the pills are — it sits inside the cell — and it
    // returns even when it refuses, so a click on a bell that cannot ring does
    // not fall through and open the conversation instead.
    const bellEl = e.target.closest?.('svg.room .bell');
    if (bellEl && ui.on) {
      if (!bellEl.classList.contains('blocked') && !bellEl.closest('svg.room.collapsed')) {
        strike(bellEl.dataset.channel, bellEl.dataset.agent);
      }
      return;
    }

    // Before the desk test, because a pill sits inside the desk group and the
    // desk would otherwise swallow the click and just open the panel.
    const pill = e.target.closest?.('svg.room .pill[data-act]');
    if (pill && ui.on) {
      const { channel, agent, act: which } = pill.dataset;
      // app.js owns these dialogs and both scripts share one page. Calling them
      // is deliberate: a second implementation of "mark this backlog read" is
      // how one button comes to mean two things depending on where it was
      // clicked. If the board half is not there, fall back to opening the desk
      // rather than swallowing the click silently.
      if (!openPill(channel, agent, which, pill.dataset.kind ?? null)) openDesk(channel, agent);
      return;
    }

    const deskEl = e.target.closest?.('svg.room .desk');
    if (deskEl && ui.on) {
      // A popout's desk is the chat beneath it, already open.
      if (!ui.popout) openDesk(deskEl.dataset.channel, deskEl.dataset.agent);
      return;
    }

    const pop = e.target.closest?.('#floor-pick [data-floor-pop]');
    if (pop && ui.on) {
      openFloorElsewhere(pop.dataset.floorPop);
      return;
    }

    const pick = e.target.closest?.('#floor-pick [data-floor]');
    if (pick && ui.on) {
      // A chip is a link: ⌘-click and the rest are the browser's to open
      // elsewhere. A plain click rides to the floor in this tab.
      if (opensElsewhere(e)) return;
      e.preventDefault();
      setFloor(pick.dataset.floor || null);
      return;
    }

    const act = e.target.closest?.('[data-act]');
    if (!act || !ui.on) return;

    if (act.dataset.act === 'unarchive') {
      // A pill restores — the board's own restore, then this view's next poll
      // at once, so the room is back before the interval would have asked.
      Promise.resolve(window.restoreChannel?.(act.dataset.channel)).then(() => tick());
    } else if (act.dataset.act === 'open') {
      openDesk(act.dataset.channel, act.dataset.agent);
    } else if (act.dataset.act === 'close-panel') {
      ui.open = null;
      render();
    } else if (act.dataset.act === 'detach') {
      detach(act.dataset.channel, act.dataset.agent, act);
    } else if (act.dataset.act === 'reopen-dismiss') {
      ui.reopenFailed = null;
      renderPanel();
    } else if (act.dataset.act === 'reopen-again') {
      const f = ui.reopenFailed;
      if (!f || act.disabled) return;
      act.disabled = true;
      const from = (floor.channels ?? []).find((c) => c.channel === f.channel)?.desks.find((x) => x.agent === f.agent)?.hosted?.session_id ?? null;
      post('./api/floor/reopen', { channel: f.channel, agent: f.agent, session_id: f.sessionId })
        .then(() => window.floorReopen(f.channel, f.agent, f.sessionId, from), (err) => {
          // Refused by the board this time (working, asking): its words are
          // the reason now.
          ui.reopenFailed = { ...f, why: String(err.message ?? err) };
          const el = document.querySelector('#floor-panel .p-failed');
          if (el) el.dataset.sig = '-';
          renderPanel();
        });
    } else if (act.dataset.act === 'bring-back') {
      bringBack(act.dataset.channel, act.dataset.agent);
    } else if (act.dataset.act === 'open-held') {
      openHeldRoom(Number(act.dataset.meeting));
    } else if (act.dataset.act === 'reattach') {
      endPopout(true);
    } else if (act.dataset.act === 'close-window') {
      window.close();
    } else if (act.dataset.act === 'm-end') {
      endMeeting();
    } else if (act.dataset.act === 'm-pill') {
      const to = targetOf(act);
      if (to) openPill(to.channel, to.agent, act.dataset.which, act.dataset.kind || null);
    } else if (act.dataset.act === 'm-nudge') {
      // The floor's bell, for one participant. A refusal is said in the
      // room: there is no drawn bell here to show it on.
      const to = targetOf(act);
      if (!to || act.disabled) return;
      act.disabled = true;
      const why = await strike(to.channel, to.agent);
      if (why) meetingNote(`${meetPersona(to.agent)} was not nudged: ${why}`, 'bad');
      render();
    } else if (act.dataset.act === 'm-nudge-all') {
      if (!act.disabled) await sendMeeting(NUDGE_WORD, { nudge: true });
    } else if (act.dataset.act === 'm-remove') {
      const to = targetOf(act);
      if (ui.meeting?.movedAt && performance.now() - ui.meeting.movedAt < MEET_MOVED_MS) return;
      if (to) meetingRemove(to.agent, `${meetPersona(to.agent)} went back to the floor.`);
    } else if (act.dataset.act === 'm-show') {
      // A participant's box, clicked outside its buttons: which desks' parts
      // of the transcript are shown, by the To chips' rule (meetingShowClick:
      // with everyone shown, a click is a solo). The redraw keeps focus on
      // the box clicked (renderMeeting), so Enter again is the way back.
      const m = ui.meeting;
      const to = targetOf(act);
      if (m && to) {
        m.hide = meetingShowClick(m.parts.map((p) => p.agent), m.hide, to.agent);
        render();
      }
    } else if (act.dataset.act === 'm-to-all') {
      if (ui.meeting) { ui.meeting.to = null; render(); }
    } else if (act.dataset.act === 'm-to') {
      // Who hears the room's messages. With everyone lit a name is a solo, not
      // a toggle: the rules and why are meetingToClick's.
      const m = ui.meeting;
      if (m) {
        m.to = meetingToClick(m.parts.map((p) => p.agent), m.to, act.dataset.agent);
        render();
      }
    } else if (act.dataset.act === 'read-again') {
      readAgain();
    } else if (act.dataset.act === 'read-back') {
      stopReading();
      ui.stick = true;
      renderPanel();
    } else if (act.dataset.act === 'meetings' || act.dataset.act === 'needs-win') {
      // Meetings and Needs you (0.17.7): a window of their own each, at
      // the press (openListWin). The Recent meeting rooms dialog is gone
      // with it: its list is the Meetings window's lower half.
      const kind = act.dataset.act === 'meetings' ? 'meetings' : 'needs';
      if (!(await openListWin(kind, pointerOf(e, act)))) flash(act, 'the browser blocked the window');
    } else if (act.dataset.act === 'history') {
      // app.js owns the dialogs on this page; a row in it comes back here
      // through window.floorRead.
      window.historyDialog?.();
    } else if (act.dataset.act === 'send') {
      await sendChat();
    } else if (act.dataset.act === 'attach-file') {
      // The picker is the hidden input beside the button; its change event
      // takes the files (below).
      act.closest('.p-compose')?.querySelector('.p-file')?.click();
    } else if (act.dataset.act === 'attach-remove') {
      removeChip(act.dataset.key);
    } else if (act.dataset.act === 'ask-tab') {
      askShow(act.closest('.p-ask'), act.dataset.q);
    } else if (act.dataset.act === 'ask-submit') {
      const form = act.closest('.p-ask');
      const answers = askAnswers(form);
      // A form with a question unanswered is never sent: Submit shows the
      // first one instead. The server refuses the same form by the same rule
      // (`unansweredOf`), so this is the short way round, not the gate.
      const open = askUnanswered(askShape(form), answers);
      if (open.length) {
        askShow(form, open[0]);
        askWarn(form);
        flash(act, 'this one has no answer yet');
        return;
      }
      // The spinner goes up on the POST succeeding, not on the click. Not for
      // caution — because the two waits are wildly different lengths. Queueing
      // the work is a local POST; what takes seconds is the host afterwards,
      // walking back to the first tab and pressing a key per choice.
      //
      // Doing it this way round is also what keeps a refusal cheap: showing the
      // spinner first would mean taking the form down, and putting it back
      // rebuilds it from the payload — so every answer just ticked would be lost
      // to an error that changed nothing.
      const to = targetOf(act);
      if (!to) return;
      for (const b of form.querySelectorAll('button')) b.disabled = true;
      try {
        const r = await fetch('./api/floor/answer', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ channel: to.channel, agent: to.agent, request_id: form.dataset.request, answers }),
        });
        if (r.ok) {
          ui.answeredHere.add(form.dataset.request);
          // The count as it stands now, because what retires the spinner is this
          // desk gaining a turn — the window having taken the answers and moved
          // on. Captured here rather than in renderPanel so a poll landing
          // between the click and the first draw cannot settle it early.
          const now = floor?.channels?.find((c) => c.channel === to.channel)
            ?.desks?.find((x) => x.agent === to.agent);
          ui.answering.set(`${to.channel}|${to.agent}`, { channel: to.channel, agent: to.agent, request_id: form.dataset.request, since: Date.now(), turns: now?.turns ?? 0 });
          render();
        } else {
          const body = await r.json().catch(() => ({}));
          // Somebody else answered it first (0.17.5): said in the form's
          // place as a quiet line, never as an error.
          if (body.code === 'answered') { ui.answeredFirst.set(form.dataset.request, body.by); tick(); return; }
          flash(act, unsentWords(r.status, body.code ?? body.error) ?? String(body.error ?? `that didn't send (${r.status})`).slice(0, 60));
          for (const b of form.querySelectorAll('button')) b.disabled = false;
          // The board found a question unanswered that this page did not —
          // a page older than the server, say. It names which; show it.
          if (body.code === 'unanswered' && Number.isInteger(body.question)) askShow(form, body.question);
        }
      } catch (err) {
        flash(act, unsentWords(null));
        for (const b of form.querySelectorAll('button')) b.disabled = false;
      }
      tick();
    } else if (act.dataset.act === 'deny-open') {
      // Deny does not refuse on its own any more: it opens the box. The window's
      // own "No, and tell Claude what to do differently" is what the floor has
      // been pressing all along, and that choice does not answer the prompt — it
      // asks for the rest of the sentence. Sending nothing left the window
      // holding an empty field.
      const alert = act.closest('.p-alert');
      alert?.querySelector('.p-why')?.classList.remove('hidden');
      alert?.querySelector('.p-decide')?.classList.add('hidden');
      alert?.querySelector('.p-why-text')?.focus();
    } else if (act.dataset.act === 'deny-cancel') {
      const alert = act.closest('.p-alert');
      alert?.querySelector('.p-why')?.classList.add('hidden');
      alert?.querySelector('.p-decide')?.classList.remove('hidden');
    } else if (act.dataset.act === 'decide') {
      // The desk is the one whose box this is (targetOf): the open desk in
      // the panel and a popout, a participant's own box in a meeting room.
      //
      // Every answer goes through one branch — the three that always show and
      // the window's own numbered choices alike. What each one presses is the
      // server's business, decided from the same list the buttons were drawn
      // from; this only says which was clicked.
      //
      // Hold all of them while it is in flight. Clicking again cannot help, and
      // a prompt that looks unresponsive invites exactly that.
      const all = act.closest('.p-alert')?.querySelectorAll('[data-act="decide"]') ?? [act];
      for (const b of all) b.disabled = true;
      try {
        // Empty is a decision too, and is sent as one: the operator opened the
        // box, chose to say nothing, and the window still needs its Enter.
        // Only when a box was actually offered. A prompt whose refusal is a plain
        // "No" has nowhere to put a sentence, and sending an empty one would ask
        // the host to press Enter at a prompt that has already closed.
        const box = act.closest('.p-alert')?.querySelector('.p-why-text');
        const why = act.dataset.choice === 'deny' && box ? box.value : null;
        await decide(act.dataset.request, act.dataset.choice, why, targetOf(act), act);
      } finally {
        for (const b of all) b.disabled = false;
      }
    } else if (act.dataset.act === 'signin') {
      // The desk's Sign in: its host runs Claude Code's own sign-in, and the
      // browser opens on that machine (POST /api/floor/signin). The box shows
      // the wait until the host says Claude Code is signed in again.
      const to = targetOf(act);
      if (!to || act.disabled) return;
      act.disabled = true;
      try {
        await post('./api/floor/signin', { channel: to.channel, agent: to.agent });
        ui.signingIn.set(`${to.channel}|${to.agent}`, Date.now());
        tick();
      } catch (err) {
        act.disabled = false;
        flash(act, String(err.message).slice(0, 60));
      }
    } else if (act.dataset.act === 'stop') {
      // Ask first. Nothing else in this panel throws work away, and a turn
      // three minutes in is worth a sentence of confirmation.
      //
      // app.js owns the dialogs on this page, the same arrangement the pills
      // use. If the board half is missing, do nothing rather than stopping an
      // agent with no prompt — the prompt is the feature.
      const to = targetOf(act);
      if (to && !act.disabled && typeof window.stopDialog === 'function') {
        // This payload's name for the desk, not the board's — both read the same
        // rows, but the panel is open on a desk this one is guaranteed to hold.
        const open = floor.channels.find((c) => c.channel === to.channel)
          ?.desks.find((x) => x.agent === to.agent);
        window.stopDialog(to.channel, to.agent, open?.persona ?? to.agent);
      }
    } else if (act.dataset.act === 'rescan') {
      // One click, one look, by every host on the board. The result is a
      // re-registration the next poll shows; what is said here is only who was
      // asked, or why nobody could be.
      act.disabled = true;
      try {
        const r = await fetch('./api/floor/rescan', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ channel: ui.open?.channel, agent: ui.open?.agent }),
        });
        const body = await r.json().catch(() => ({}));
        ui.rescanSaid = {
          at: Date.now(),
          text: r.ok ? `asked ${body.asked} host${body.asked === 1 ? '' : 's'} — looking…` : (body.error ?? `failed (${r.status})`),
        };
      } catch (err) {
        ui.rescanSaid = { at: Date.now(), text: err.message };
      }
      act.disabled = false;
      renderPanel();
    } else if (act.dataset.act === 'prompts') {
      // A toggle: the second click on the button closes it, which is what a
      // menu button does everywhere else.
      if (ui.prompts) closePromptMenu();
      else await openPromptMenu(act);
    } else if (act.dataset.act === 'open-in') {
      toggleOpenIn(act);
    } else if (act.dataset.act === 'handback' || act.dataset.act === 'openhere') {
      closeOpenIn();
      await moveSeat(act.dataset.act);
    } else if (act.dataset.act === 'attach' || act.dataset.act === 'claude') {
      closeOpenIn();
      await attachTmux(act.dataset.act);
    } else if (act.dataset.act === 'ask-open') {
      // The same door as "Open in Claude" below the box, offered where the
      // unread question is. One implementation: its spinner and its refusals
      // are the link's.
      await attachTmux('claude', targetOf(act), act);
    } else if (act.dataset.act === 'new-team') {
      window.teamWizard?.();
    } else if (act.dataset.act === 'take-desk') {
      // app.js owns the dialogs on this page. The channel comes from the
      // button when a room's control opened it, else from the floor being
      // looked at, else the dialog asks.
      window.deskDialog?.({ channel: act.dataset.channel ?? (ui.floorFilter || null) });
    } else if (act.dataset.act === 'sessions') {
      if (!ui.open) return;
      const open = floor.channels.find((c) => c.channel === ui.open.channel)
        ?.desks.find((x) => x.agent === ui.open.agent);
      window.sessionDialog?.(ui.open.channel, ui.open.agent, open?.persona ?? ui.open.agent);
    } else if (act.dataset.act === 'leave-desk') {
      if (!ui.open) return;
      const open = floor.channels.find((c) => c.channel === ui.open.channel)
        ?.desks.find((x) => x.agent === ui.open.agent);
      window.leaveDeskDialog?.(ui.open.channel, ui.open.agent, open?.persona ?? ui.open.agent, open?.hosted?.scope ?? null);
    } else if (act.dataset.act === 'rename' && !act.disabled) {
      // app.js owns the dialogs on this page — same reason the pills call into
      // it rather than growing a second implementation. A `prompt()` used to do
      // this: it could not show the agent id the name belongs to, could not say
      // what clearing the field would restore, and is styled by the browser.
      // The desk may be named from its popover with no panel open, so take the
      // target from the button rather than from ui.open.
      const channel = act.dataset.channel ?? ui.open?.channel;
      const agent = act.dataset.agent ?? ui.open?.agent;
      if (!channel || !agent) return;
      if (typeof window.renameDialog === 'function') window.renameDialog(channel, agent);
    }
  });


  /**
   * A desk's pill, pressed: its backlog (Mark all read, read to here,
   * reassign, Nudge agent) or its tasks, in app.js's own dialogs. One
   * function for the floor's pills and a meeting room's (issue #44), so a
   * pill means one thing wherever it is clicked. The third argument tells
   * the task dialog which pill was pressed, so it shows claims or
   * assignments rather than both under one heading. The backlog dialog is
   * told the newest message this pill was drawn from, so a board copy older
   * than the pill is read again before it opens (issue #23 Decided 5,
   * backlogBehind in app.js). False when the board half is not loaded.
   */
  function openPill(channel, agent, which, kind = null) {
    const dlg = which === 'unread' ? window.backlogDialog : window.taskDialog;
    if (typeof dlg !== 'function') return false;
    if (which === 'unread') dlg(channel, agent, roomOf(channel)?.desks.find((x) => x.agent === agent)?.board?.unread_max_id ?? null);
    else dlg(channel, agent, kind);
    return true;
  }

  /** A short note on the send button, then back to normal. */
  /**
   * Put a desk away by hand, or bring it back (#20): the server's flag, by
   * the board's admin route, then this view's next poll at once so the storey
   * redraws before the interval would have asked. Two callers — the card's
   * "Hide desk" and the pill — and no third: the auto-hide of an empty desk
   * is a drawing decision (deskRows) and writes nothing anywhere.
   *
   * A refusal is said on the pill, where the click was; the card has already
   * closed by the time a hide could fail, and the next poll draws the desk
   * back, which is the truth of what happened.
   */
  async function setDeskHidden(channel, agent, hidden, at = null) {
    try {
      const r = await fetch(`./api/admin/desk/${hidden ? 'hide' : 'show'}`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ channel, agent }),
      });
      if (!r.ok) {
        const body = await r.json().catch(() => ({}));
        throw new Error(body.error ?? `HTTP ${r.status}`);
      }
    } catch (err) {
      const t = at?.querySelector?.('title');
      if (t) t.textContent = `could not ${hidden ? 'hide' : 'restore'} ${agent}: ${err.message ?? err}`;
    }
    tick();
  }

  /* ---------- bulk selection: the actions ---------- */

  const roomOf = (channel) => floor.channels.find((x) => x.channel === channel) ?? null;
  const checkedHere = (channel) => {
    const c = roomOf(channel);
    return c ? checkedDesks(floorRows(c).drawn, ui.select.get(channel)) : [];
  };
  const post = async (path, body, { within = null } = {}) => {
    const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), ...(within && { signal: AbortSignal.timeout(within) }) });
    const got = await r.json().catch(() => ({}));
    if (!r.ok) {
      // The board's code goes with its words, so a caller can say a refusal
      // in words of its own (a meeting's Resume on a busy desk).
      const e = new Error(got.error ?? `HTTP ${r.status}`);
      if (got.code) e.code = got.code;
      throw e;
    }
    return got;
  };

  /**
   * A room's results are kept while it selects, while a nudge from it is
   * still in line, and while a desk it did not reach is still on the
   * room's line (missedNote). A run that reached every desk leaves nothing.
   */
  function pruneBulk(channel) {
    const b = ui.bulk.get(channel);
    if (!b || ui.select.has(channel)) return;
    if (!b.nudge?.entries.some((e) => e.state === 'line') && !missedNote(b)) ui.bulk.delete(channel);
  }

  /** The operator has seen this room's results: only a nudge still in line is kept (bulkKept). */
  function settleBulk(channel) {
    const kept = bulkKept(ui.bulk.get(channel));
    if (kept) ui.bulk.set(channel, kept); else ui.bulk.delete(channel);
  }

  /**
   * An action has been sent: the room stops selecting and is drawn as it
   * was before select desks was pressed (costmo, 2026-11-14). It used to
   * stay selecting with the same desks checked, so that actions could chain
   * and because the results were drawn on the checkboxes. The operator's
   * reading was that a mode still on after its action looks unfinished.
   * What an action did not reach is said on the room instead (missedNote).
   *
   * `set` is the selection the action started from. A room the operator
   * left and started selecting again while the requests were out has a new
   * Set, and that one is theirs to end.
   */
  function doneActing(channel, set) {
    if (set && ui.select.get(channel) === set) ui.select.delete(channel);
    pruneBulk(channel);
    render();
  }

  function toggleSelecting(channel) {
    // What the last Meeting room click came to is about this selection.
    meetSelNote.delete(channel);
    // Starting or ending by hand is the operator having seen what the last
    // action left: its line goes, and a nudge still in line carries on.
    settleBulk(channel);
    if (ui.select.has(channel)) ui.select.delete(channel);
    else {
      ui.select.set(channel, new Set());
      // The card describes one desk, and the room is about to be about many.
      ui.details = null;
      renderDetails();
    }
    pruneBulk(channel);
    render();
  }

  function toggleChecked(channel, agent) {
    const set = ui.select.get(channel);
    if (!set) return;
    meetSelNote.delete(channel);
    if (set.has(agent)) set.delete(agent); else set.add(agent);
    render();
  }

  /** Check every desk drawn in the room, or, when they all are, uncheck them. */
  function checkAll(channel) {
    const set = ui.select.get(channel);
    const c = roomOf(channel);
    if (!set || !c) return;
    const drawn = floorRows(c).drawn;
    if (drawn.length && drawn.every((d) => set.has(d.agent))) set.clear();
    else for (const d of drawn) set.add(d.agent);
    render();
  }

  /** When each entry first stood at the front of its host's line: where its silence clock may start (bulkWait). */
  function stampFronts(rec) {
    const now = Date.now();
    for (const e of rec.entries) if (e.state === 'line' && e.front == null && !aheadOf(rec.entries, e.agent)) e.front = now;
  }

  /**
   * One of the three, on the checked desks. Each desk gets the request its
   * one-desk control sends today: the chat route the bell posts to, the
   * advance the backlog dialog's Mark all read (operator) posts, the hide
   * the card's Hide desk posts. So each desk gets the same audit row,
   * written by `operator` (src/web.js, src/floor.js). One desk's refusal is
   * that desk's: it is recorded against it, shown on it, and the next desk
   * is sent its own.
   *
   * The mode ends when the action's requests have all answered
   * (doneActing). Until then the checked desks say `marking` or `in line`
   * under their boxes, for the moment that lasts. The one guard is a second
   * Nudge while the first is still in line, which would queue every desk
   * twice: a room selecting again finds its Nudge off until the line clears.
   */
  async function bulkAct(channel, kind) {
    const set = ui.select.get(channel);
    if (!set) return;
    const desks = checkedHere(channel);
    const b = ui.bulk.get(channel) ?? {};
    ui.bulk.set(channel, b);

    if (kind === 'nudge') {
      const plan = nudgePlan(desks);
      if (!plan.send.length || b.nudge?.entries.some((e) => e.state === 'line')) return;
      const rec = {
        kind: 'nudge', at: Date.now(),
        entries: [
          ...plan.send.map((e) => ({ ...e, state: 'line' })),
          ...plan.blocked.map((e) => ({ agent: e.agent, persona: e.persona, host: null, state: 'refused', words: e.reason })),
        ],
      };
      b.nudge = rec;
      render();
      // In plan order, one after another: the host's line is the order the
      // board took them in, and the plan's order is the measured one.
      for (const e of rec.entries.filter((x) => x.state === 'line')) {
        try {
          await post('./api/floor/chat', { channel, agent: e.agent, text: NUDGE_WORD });
          nudged(channel, e.agent, NUDGE_WORD, true);
        } catch (err) {
          // Refused by the board, in its words (deliverable(), src/floor.js),
          // or not answered at all. Either way this desk was not nudged and
          // the rest still are.
          e.state = 'refused';
          e.words = String(err.message ?? err);
        }
      }
      stampFronts(rec);
      doneActing(channel, set);
      tick();
      return;
    }

    if (kind === 'read') {
      const plan = readPlan(desks, floor?.viewer, nudgeKeyOf(channel));
      if (!plan.total) return;
      const rec = { kind: 'read', at: Date.now(), entries: plan.rows.map((r) => ({ ...r, state: 'sending' })) };
      b.read = rec;
      render();
      for (const e of rec.entries) {
        try {
          const got = e.door === 'needs'
            ? await post('./api/floor/needs/read', { keys: [e.key] })
            : await post('./api/admin/agent/advance', { channel, agent: e.agent, up_to_id: e.upTo });
          if (e.door === 'needs' && !got.read?.length) throw new Error(got.skipped?.[0]?.code ?? 'nothing was marked read');
          e.state = 'done';
          e.cleared = got.cleared ?? e.count;
        } catch (err) {
          e.state = 'failed';
          e.words = String(err.message ?? err);
        }
      }
      doneActing(channel, set);
      tick();
      return;
    }

    if (kind === 'hide') {
      if (!desks.length) return;
      const rec = { kind: 'hide', at: Date.now(), entries: desks.map((d) => ({ agent: d.agent, persona: d.persona, state: 'sending' })) };
      b.hide = rec;
      render();
      for (const e of rec.entries) {
        // A desk in a meeting is not hidden, as its card's Hide desk is not
        // (hideRefusal): it is said on the room's line, with nothing sent.
        const why = hideRefusal(desks.find((d) => d.agent === e.agent), !!meetBoxOf(channel, e.agent));
        if (why) { e.state = 'failed'; e.words = why; continue; }
        try {
          await post('./api/admin/desk/hide', { channel, agent: e.agent });
          e.state = 'done';
        } catch (err) {
          e.state = 'failed';
          e.words = String(err.message ?? err);
        }
      }
      doneActing(channel, set);
      tick();
      return;
    }

    // New session (0.17.15): one request for every desk the plan sends to,
    // answered desk by desk (/api/floor/desks/new). A desk the plan already
    // knows the board refuses is said with nothing sent, as Nudge does.
    if (kind === 'session') {
      const plan = sessionPlan(desks);
      if (!plan.send.length) return;
      const rec = {
        kind: 'session', at: Date.now(),
        entries: [
          // The conversation each was on, and its newest turn: the board
          // taking the request is not the new session (desktop-dev's walk:
          // the host refused after the board said ok, and the line said
          // done). followBulk settles each on its conversation moving, or
          // on the host's error turn.
          ...plan.send.map((e) => {
            const d = desks.find((x) => x.agent === e.agent);
            return { ...e, state: 'sending', from: d?.hosted?.session_id ?? null, base: d?.last_turn?.id ?? 0 };
          }),
          ...plan.blocked.map((e) => ({ ...e, state: 'refused', words: e.reason })),
        ],
      };
      b.session = rec;
      render();
      await bulkResults(rec, './api/floor/desks/new', { channel, agents: plan.send.map((e) => e.agent) });
      for (const e of rec.entries) if (e.state === 'done') e.state = 'asked';
      doneActing(channel, set);
      focusSelectRoom(channel);
      tick();
    }
  }

  /** One bulk route's answer onto a record's entries: each desk's own result, or the call's failure on all of them. */
  async function bulkResults(rec, path, body) {
    const out = rec.entries.filter((e) => e.state === 'sending');
    try {
      const got = await post(path, body);
      for (const e of out) {
        const r = (got.results ?? []).find((x) => x.agent === e.agent);
        if (r?.ok) Object.assign(e, { state: 'done', model: r.model ?? null, effort: r.effort ?? null });
        else Object.assign(e, { state: 'failed', code: r?.code ?? null, words: r?.error ?? 'the board did not say' });
      }
    } catch (err) {
      for (const e of out) Object.assign(e, { state: 'failed', words: String(err.message ?? err) });
    }
  }

  /*
   * Model… (0.17.15): the dialog. Two selects and Apply, in the app's own
   * dialog as the Autopilot list is (site-designer's spec, "fewer words"):
   * each select opens on the value every checked desk shares, or "—" when
   * they differ, and "—" means no change; Apply is live once a select differs
   * from what it opened on. What it saves (the default for new sessions) is
   * Apply's title, not a line on the dialog. Each desk's result is said on
   * its tag and the room's line, never in the dialog; a failure of the call
   * itself stays in the dialog, which stays open.
   */
  function modelPickHtml(ch, start) {
    const opts = (rows, v) => [`<option value=""${v ? '' : ' selected'}>—</option>`, ...rows.map((r) => `<option value="${esc(r.value)}"${r.value === v ? ' selected' : ''}>${esc(r.label)}</option>`)].join('');
    const models = floor.models ?? MODEL_CHOICES;
    const efforts = (floor.efforts ?? EFFORT_LEVELS).map((l) => ({ value: l, label: l }));
    return `<div class="mp-pick" data-channel="${esc(ch)}" data-start="${esc(JSON.stringify(start))}"><h3>Model &amp; effort</h3>` +
      `<div class="mp-rows"><label class="mp-row"><span>Model</span><select class="input" id="mp-model" data-mp="pick">${opts(models, start.model)}</select></label>` +
      `<label class="mp-row"><span>Effort</span><select class="input" id="mp-effort" data-mp="pick">${opts(efforts, start.effort)}</select></label></div>` +
      '<div class="dlg-foot"><button type="button" class="btn" data-do="cancel">Cancel</button>' +
      '<button type="button" class="btn primary" id="mp-apply" data-mp="apply" disabled title="Saved as your default for new sessions too">Apply</button></div></div>';
  }
  function openModelPick(ch) {
    const desks = checkedHere(ch);
    if (!desks.length || typeof window.openDialog !== 'function') return;
    window.openDialog(modelPickHtml(ch, modelPickStart(desks, modelSelectValue, effortSelectValue)), { as: 'model-pick' });
  }
  function modelPickNow(box) {
    return { model: box.querySelector('#mp-model')?.value ?? '', effort: box.querySelector('#mp-effort')?.value ?? '' };
  }
  async function modelPickApply(box) {
    const ch = box.dataset.channel;
    const set = ui.select.get(ch);
    const send = modelPickSend(JSON.parse(box.dataset.start), modelPickNow(box));
    const desks = checkedHere(ch);
    if (!set || !send || !desks.length) return;
    const err = box.parentElement?.querySelector('.dlg-err') ?? null;
    if (err) err.hidden = true;
    const b = ui.bulk.get(ch) ?? {};
    ui.bulk.set(ch, b);
    const rec = { kind: 'model', at: Date.now(), model: send.model ?? null, effort: send.effort ?? null, entries: desks.map((d) => ({ agent: d.agent, persona: d.persona, state: 'sending' })) };
    const apply = box.querySelector('#mp-apply');
    if (apply) apply.disabled = true;
    try {
      // The call's own failure (the board unreachable, a refused value) is
      // the dialog's to say; a desk's own refusal is its tag's.
      const got = await post('./api/floor/desks/model', { channel: ch, agents: rec.entries.map((e) => e.agent), ...send });
      for (const e of rec.entries) {
        const r = (got.results ?? []).find((x) => x.agent === e.agent);
        if (r?.ok) Object.assign(e, { state: 'done', model: r.model ?? null, effort: r.effort ?? null });
        else Object.assign(e, { state: 'failed', code: r?.code ?? null, words: r?.error ?? 'the board did not say' });
      }
    } catch (e2) {
      if (err) { err.textContent = String(e2.message ?? e2); err.hidden = false; }
      if (apply) apply.disabled = false;
      return;
    }
    b.model = rec;
    document.getElementById('dlg')?.close();
    doneActing(ch, set);
    focusSelectRoom(ch);
    tick();
  }
  /**
   * Where focus goes once a bulk action has closed selection (QA's #86 Low
   * 3: after Apply or New session it fell to the page's body). The chip
   * that was pressed is gone with the mode, so it is the room's own select
   * control, the one that brings the mode back, as a dialog gives focus back
   * to what opened it.
   */
  function focusSelectRoom(ch) {
    const el = [...document.querySelectorAll('svg.room [data-act="select-room"]')].find((x) => x.closest('svg.room')?.dataset.channel === ch);
    el?.focus?.({ preventScroll: true });
  }
  document.addEventListener('change', (e) => {
    const box = e.target.closest?.('.mp-pick');
    if (!box || e.target.dataset.mp !== 'pick') return;
    const apply = box.querySelector('#mp-apply');
    if (apply) apply.disabled = !modelPickSend(JSON.parse(box.dataset.start), modelPickNow(box));
  }, true);
  document.addEventListener('click', (e) => {
    const t = e.target.closest?.('.mp-pick [data-mp="apply"]');
    if (!t) return;
    e.stopPropagation();
    if (!t.disabled) modelPickApply(t.closest('.mp-pick'));
  }, true);

  /**
   * Each poll, what happened to the nudges still in line: the word on the
   * desk as a turn, an error turn instead, or the window's own note that it
   * holds the word behind a running turn. These are facts, read where they
   * are written, and nothing here goes on a clock (task 267 step 1: a desk
   * can wait 45 s in a line with nothing wrong).
   */
  async function followBulk() {
    for (const [ch, b] of ui.bulk) {
      const rec = b.nudge;
      const c = roomOf(ch);
      // A new session the host was asked for: done when the desk's
      // conversation is another, failed on an error turn after the press.
      await Promise.all((b.session?.entries ?? []).filter((e) => e.state === 'asked').map(async (e) => {
        const d = c?.desks.find((x) => x.agent === e.agent);
        const step = sessionFollow(e, d, b.session.at, Date.now());
        if (step !== 'look') { if (step) Object.assign(e, step); return; }
        e.lookedAt = Date.now();
        try {
          const r = await fetch(`./api/floor/turns?channel=${encodeURIComponent(ch)}&agent=${encodeURIComponent(e.agent)}&since=${e.base}&limit=200`,
            { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(POLL_TIMEOUT_MS) });
          if (!r.ok) return;
          const err = startRefusal((await r.json()).rows ?? [], e.base);
          if (err) Object.assign(e, { state: 'failed', code: /middle of a turn/.test(err.text ?? '') ? 'working' : (err.code ?? null), words: err.text || 'its host did not start it' });
        } catch { /* the next poll asks again */ }
      }));
      const line = rec?.entries.filter((e) => e.state === 'line') ?? [];
      await Promise.all(line.map(async (e) => {
        const d = c?.desks.find((x) => x.agent === e.agent);
        if (e.opens && e.readyAt == null && d?.nudge?.ok && !d.nudge.opens) e.readyAt = Date.now();
        if (d?.delivery && d.delivery.state !== 'done' && bulkSquash(d.delivery.text).includes(NUDGE_WORD)) {
          e.state = 'sent';
          return;
        }
        try {
          const r = await fetch(`./api/floor/turns?channel=${encodeURIComponent(ch)}&agent=${encodeURIComponent(e.agent)}&since=${e.base}&limit=500`,
            { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(POLL_TIMEOUT_MS) });
          if (!r.ok) return;
          const got = nudgeOutcome((await r.json()).rows, NUDGE_WORD);
          if (got) Object.assign(e, got);
        } catch { /* the next poll asks again */ }
      }));
      if (rec) stampFronts(rec);
      pruneBulk(ch);
    }
  }

  /** The open desk's bulk nudge, if it has one in line: what its pending bubble says (bulkWait). */
  function bulkWaitFor(channel, agent) {
    const rec = ui.bulk.get(channel)?.nudge;
    if (!rec) return null;
    const d = roomOf(channel)?.desks.find((x) => x.agent === agent);
    return bulkWait(rec.entries, agent, !!d?.nudge?.opens);
  }

  function flash(btn, text, ms = 2600) {
    if (!btn) return;
    // An item of the shut "Open in…" menu is said on its trigger, which is
    // the thing on screen (0.18.6).
    const openIn = btn.closest?.('.p-links')?.querySelector('[data-act="open-in"]');
    if (openIn && (btn === openIn || btn.closest('.p-openmenu'))) {
      openIn.dataset.flash = '1';
      openIn.textContent = text;
      openIn.classList.add('flashed');
      clearTimeout(Number(openIn.dataset.flashT));
      openIn.dataset.flashT = String(setTimeout(() => {
        delete openIn.dataset.flash;
        openIn.classList.remove('flashed');
        openIn.innerHTML = openIn.dataset.busy ? '<span class="pspin" aria-hidden="true"></span>' : OPEN_IN_HTML;
      }, ms));
      return;
    }
    const was = btn.dataset.label ?? btn.textContent;
    btn.dataset.label = was;
    btn.textContent = text;
    btn.classList.add('flashed');
    setTimeout(() => { btn.textContent = was; btn.classList.remove('flashed'); }, ms);
  }

  /**
   * The board's "Nudge agent" button, told to the floor.
   *
   * Nudge is a shortcut for typing the word, so it has to look like typing the
   * word. The endpoint is the same one `sendChat` posts to, but the button is
   * in a dialog the board owns, so nothing here would otherwise know it had
   * happened until the window echoed the turn back — a poll and a host
   * round-trip later, by which time the operator has clicked something else and
   * credits that instead. The floor's own bell comes through here too
   * (strike()), so a nudge shows as sending, then queued, then a turn,
   * whichever surface struck it.
   *
   * Shown as sending rather than as a turn, for the same reason `sendChat` does
   * it: the board accepting the word is not the window having recorded it.
   */
  /** Land on a desk: the floor it is on, and its panel. Called by app.js
   *  after "Take desk", so the operator watches the desk come up — not
   *  hosted, then hosted, then its window's first question — rather than
   *  hunting for it. */
  /**
   * The picker queued a reopen: spin the link until the desk's conversation
   * is the chosen one. `from` is the id it is leaving, which is how a new
   * conversation — no id until its window registers — is told from the old.
   */
  window.floorReopen = (channel, agent, sessionId, from) => {
    const d = (floor.channels ?? []).find((c) => c.channel === channel)?.desks.find((x) => x.agent === agent);
    ui.reopening = { channel, agent, sessionId: sessionId ?? null, from: from ?? null, since: Date.now(), base: Math.max(0, Number(d?.last_turn?.id) || 0, ...ui.turns.map((t) => Number(t.id) || 0)) };
    ui.reopenFailed = null;
    renderPanel();
    tick();
  };

  // `follow`: go to the desk's floor whatever is being shown, all floors
  // included — the card's move (#18 Decided 3), which is the operator
  // sending an agent somewhere and going with it. The payload is fetched
  // first because the floor may be one this page has not seen yet (a new
  // one by name), and a floor filter naming a floor the payload lacks is
  // dropped back to all floors by render(). Take a desk follows too since
  // 0.18.5: without it a take onto a new floor landed on all floors.
  window.floorOpenDesk = async (channel, agent, { follow = false } = {}) => {
    // A popout has one desk. A move made from its own card lands here once
    // the desk is seated on the new floor; the popout goes with it (#19).
    if (ui.popout) {
      if (agent === ui.popout.agent && channel !== ui.popout.channel) followTo(channel);
      return;
    }
    if (follow) {
      await tick();
      if (ui.floorFilter !== channel) setFloor(channel);
    } else if (ui.floorFilter && ui.floorFilter !== channel) setFloor(channel);
    openDesk(channel, agent);
  };
  /**
   * Open one of a desk's conversations to read, in that desk's panel — from
   * the History dialog. The desk's panel is opened if it is not already (its
   * live conversation loads underneath, as it would), and the reading view
   * goes over it. `find` is what a search was for: the turns that contain it
   * are marked, and the view opens on the first of them.
   */
  window.floorRead = (channel, agent, sessionId, title, { find = null } = {}) => {
    // A desk that is out reads in its popout, which is its panel now (#19).
    // A desk in a meeting room reads here: the room has no reading view.
    if (isOut(channel, agent) && !outMeeting(channel, agent)) {
      say({ t: 'read', channel, agent, sessionId, title: title ?? null, find });
      focusPopout(channel, agent);
      return;
    }
    if (ui.floorFilter && ui.floorFilter !== channel) setFloor(channel);
    if (!ui.open || ui.open.channel !== channel || ui.open.agent !== agent) openDesk(channel, agent);
    else stopReading();
    ui.reading = {
      channel, agent, sessionId, title: title ?? null,
      find: typeof find === 'string' && find.trim() ? find.trim().toLowerCase() : null,
      rows: [], done: false, error: null, heard: false, drawn: 0, settled: false,
    };
    renderPanel();
    readWhole(ui.reading);
  };
  // `bulk` marks a nudge sent from a selecting room, whose pending bubble
  // waits on the line in front of it rather than on the clock alone — see
  // bulkWait.
  function nudged(channel, agent, text, bulk = false, tell = true) {
    // Whichever surface sent it, the desk rings. The board's dialog has already
    // had its "ok" from the same endpoint strike() posts to, so the evidence
    // the ring stands for is the same evidence either way.
    ring(channel, agent);
    // Issue #19. A desk that is out has its chat in its popout, so the
    // pending bubble is drawn there — with this room's record of a bulk
    // nudge's line, which the bubble waits on. A popout's own nudge rings
    // the desk on the floor too: one desk, one ring, wherever it was struck.
    const out = isOut(channel, agent);
    if (out) say({ t: 'nudged', channel, agent, text, bulk, rec: bulk ? ui.bulk.get(channel)?.nudge ?? null : null });
    else if ((ui.popout || ui.meeting) && tell) say({ t: 'rang', channel, agent });
    // In a meeting room, a participant's pending line is drawn in the
    // room's transcript (its bell, or Nudge agent in its backlog dialog).
    if (ui.meeting) meetingNudged(agent, text);
    if (!out && ui.open && ui.open.channel === channel && ui.open.agent === agent) {
      ui.sending = ui.sending.concat([{ text, at: Date.now(), ...(bulk ? { bulk: true } : {}) }]);
      ui.stick = true;
      renderPanel();
    }
    // Even with no panel open on that desk, its sign is about to change.
    tick();
  }
  window.floorNudged = (channel, agent, text) => nudged(channel, agent, text);

  /* ---------- window attention: what the desktop app reads ----------
     The decisions are in "window attention: what the page decides". Main
     calls these through webContents.executeJavaScript (the board's pages
     have no preload, on purpose): get() for the report now, next(v) to wait
     for a version after v (it answers at once when there is one, so main
     long-polls with no timer of its own), and nudgeAll() for the window's
     "nudge all". Contract orchestratinator.consumed, dashboard.attention. */

  /** Which desks this window shows, as attentionDesks takes it. */
  function attentionScope() {
    const m = ui.meeting;
    if (m) return { kind: 'meeting', channel: m.channel, agents: m.phase === 'live' ? m.parts.map((p) => p.agent) : [] };
    if (ui.popout) return { kind: 'popout', channel: ui.popout.channel, agent: ui.popout.agent };
    // The Meetings window is its meetings' desks; Needs you is the board.
    if (ui.listwin?.kind === 'meetings') return { kind: 'meetings', meetings: floor?.meetings ?? [] };
    return { kind: 'floor', floor: ui.floorFilter };
  }
  const attentionInputs = () => ({
    read: floorRead,
    here: onFloor(),
    all: floor.channels ?? [],
    scope: attentionScope(),
  });

  /** Work the report out again, and move its version only when it changed. */
  function publishAttention() {
    const report = attentionReport(attentionInputs());
    const sig = JSON.stringify(report);
    if (sig === attn.sig) return;
    // The first report is version 0 and wakes nobody: nothing changed.
    if (attn.sig !== null) attn.version++;
    attn.sig = sig;
    attn.report = report;
    const now = { version: attn.version, ...report };
    for (const w of attn.waiters.splice(0)) w(now);
  }

  /** Type the nudge into every desk this window shows that has something waiting, the way the floor's bulk Nudge does. */
  async function nudgeAllHere() {
    if (ui.meeting) {
      // The room's own send, so its transcript records the nudge and each
      // desk's delivery under it, as the room's Nudge button does; to every
      // participant with something waiting, whatever the chips choose.
      const s = await sendMeeting(NUDGE_WORD, { nudge: true, all: true });
      const ch = ui.meeting.channel;
      return {
        sent: (s?.entries ?? []).filter((e) => e.state !== 'refused').map((e) => ({ channel: ch, agent: e.agent })),
        refused: (s?.entries ?? []).filter((e) => e.state === 'refused').map((e) => ({ channel: ch, agent: e.agent, reason: e.words ?? '' })),
      };
    }
    const list = attentionDesks(attentionInputs());
    const sent = [];
    const refused = list.filter((x) => nudgeWaiting(x.d) > 0 && !x.d.nudge?.ok)
      .map((x) => ({ channel: x.channel, agent: x.d.agent, reason: x.d.nudge?.reason ?? 'Nothing is known about this desk yet.' }));
    for (const e of attentionNudges(list)) {
      try {
        await post('./api/floor/chat', { channel: e.channel, agent: e.agent, text: NUDGE_WORD });
        sent.push({ channel: e.channel, agent: e.agent });
        nudged(e.channel, e.agent, NUDGE_WORD);
      } catch (err) {
        refused.push({ channel: e.channel, agent: e.agent, reason: String(err.message ?? err) });
      }
    }
    tick();
    return { sent, refused };
  }

  window.orchAttention = {
    get: () => { publishAttention(); return { version: attn.version, ...attn.report }; },
    next: (since) => {
      publishAttention();
      if (attn.version > Number(since ?? -1)) return Promise.resolve({ version: attn.version, ...attn.report });
      return new Promise((resolve) => attn.waiters.push(resolve));
    },
    // One at a time: a second press while the first is still typing gets
    // the same answer, not every desk nudged twice.
    nudgeAll: () => {
      attn.nudging ??= nudgeAllHere().finally(() => { attn.nudging = null; });
      return attn.nudging;
    },
  };

  /**
   * Send: a user turn in the hosted session. The server refuses, with the
   * reason, if nothing is there to receive it — and the reason is shown, not a
   * generic failure, because "the host is offline" is something the person can
   * act on and "failed" is not.
   */
  async function sendChat(given = null, { pick = false } = {}) {
    // A meeting room's composer is #p-text too, so Enter and the saved
    // prompts are this file's; what Send does there is the room's.
    if (ui.meeting) return sendMeeting(given);
    const text = typeof given === 'string' ? given : ($('p-text')?.value ?? '');
    const btn = document.querySelector('#floor-panel [data-act="send"]');
    const fromBox = typeof given !== 'string';
    // The box's files go with what is typed in it, never with a pick or a
    // nudge (issue #31). Said on Send when they cannot go yet.
    const att = fromBox ? attachSendable(text, attachList()) : { ok: !!text.trim(), ids: [] };
    if (!att.ok) { if (att.why && btn) flash(btn, att.why); return; }
    if (!btn || !ui.open || btn.disabled) return;
    // Whose box the files are in, before the await: the panel may be on
    // another desk by the time the board answers.
    const akey = attachKey();
    // The box's own message carries a key (sendKey); a pick does not.
    const deskBox = `desk:${ui.open.channel}:${ui.open.agent}`;
    const key = fromBox ? sendKey(deskBox, [text.trim(), att.ids, null]) : null;
    btn.disabled = true;
    try {
      const r = await fetch('./api/floor/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...ui.open, text, ...(att.ids.length ? { files: att.ids } : {}), ...(key ? { key } : {}) }),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error ?? `send failed (${r.status})`);
      if (key) sendKeys.delete(deskBox);
      // Accepted by the board is not the same as in the conversation, so it
      // shows as sending until the window itself reports it.
      // A select's choice is marked: an error turn hands typed words back to
      // the box, and this was never in it.
      const files = att.ids.length ? takeChips(att.ids, akey) : [];
      ui.sending = ui.sending.concat([{ text, at: Date.now(), ...(pick ? { pick: true } : {}),
        ...(files.length ? { files, match: attachMatch(text, files), key: akey } : {}) }]);
      // They have moved on from a new session that didn't start (site-designer).
      ui.reopenFailed = null;
      if (fromBox) {
        $('p-text').value = '';
        stashDraft();   // handed over: no longer a draft
        drawSlash();
      }
      ui.stick = true;
      renderPanel();
      await tick();
    } catch (err) {
      flash(btn, String(err.message).slice(0, 60));
    } finally {
      btn.disabled = false;
      // As late as the board's answer: the person may have scrolled on since.
      $('p-text')?.focus({ preventScroll: true });
    }
  }

  async function decide(requestId, decision, reason = null, to = ui.open, btn = null) {
    if (!to || !requestId) return;
    const r = await fetch('./api/floor/permission', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ channel: to.channel, agent: to.agent, request_id: requestId, decision,
        ...(typeof reason === 'string' ? { reason } : {}) }),
    }).catch(() => null);
    if (!r?.ok) {
      const body = await r?.json().catch(() => null) ?? {};
      const unsent = unsentWords(r?.status ?? null, body.code ?? body.error);
      if (unsent) flash(btn, unsent);
      else if (body.code === 'answered') ui.answeredFirst.set(requestId, body.by);
      else alert(body.error ?? `That didn't work (${r.status}).`);
    } else ui.answeredHere.add(requestId);
    tick();
  }

  /**
   * The "Open in…" trigger: its label and chevron, or a spinner while the
   * place `busyAct` names is on its way. Only on a change, as setLinkBusy
   * does, so a spinner is not restarted every poll, and never over a flash.
   */
  function openInDraw(btn, busyAct) {
    if (!btn) return;
    const was = btn.dataset.busy ?? '';
    const now = busyAct ?? '';
    if (was === now) return;
    if (now) btn.dataset.busy = now; else delete btn.dataset.busy;
    if (now) {
      btn.setAttribute('aria-busy', 'true');
      btn.setAttribute('aria-label', `${LINK_LABEL[now] ?? 'Open'} — waiting`);
    } else {
      btn.removeAttribute('aria-busy');
      btn.removeAttribute('aria-label');
    }
    if (btn.dataset.flash) return;
    btn.innerHTML = now ? '<span class="pspin" aria-hidden="true"></span>' : OPEN_IN_HTML;
  }

  /** The "Open in…" menu, open or shut as ui.openIn says. */
  function renderOpenIn(wrap) {
    const btn = wrap?.querySelector('[data-act="open-in"]');
    const menu = wrap?.querySelector('.p-openmenu');
    if (!btn || !menu) return;
    const open = !!ui.openIn;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    menu.classList.toggle('hidden', !open);
  }

  /** Open the menu on the panel's desk, its first place focused; or shut it. */
  function toggleOpenIn(btn) {
    if (btn.dataset.busy || btn.dataset.flash) return;
    const wrap = $('floor-panel');
    if (ui.openIn || !ui.open) { ui.openIn = null; renderOpenIn(wrap); return; }
    ui.openIn = { channel: ui.open.channel, agent: ui.open.agent };
    renderOpenIn(wrap);
    openInItems()[0]?.focus();
  }

  function closeOpenIn(refocus = false) {
    if (!ui.openIn) return;
    ui.openIn = null;
    renderOpenIn($('floor-panel'));
    if (refocus) $('floor-panel')?.querySelector('[data-act="open-in"]')?.focus();
  }

  /** The menu's places that are on offer now, in order. */
  const openInItems = () => [...($('floor-panel')?.querySelectorAll('.p-openmenu .pm-item:not(.hidden)') ?? [])];

  /** Swap a seat link for a spinner, and back again. */
  function setLinkBusy(btn, busy) {
    if (!btn) return;
    // Only on the transition. Rewriting the node every poll restarts the CSS
    // animation, and a spinner that jumps back to the top every two seconds
    // reads as a page that keeps starting over rather than one that is working.
    if (busy === (btn.dataset.busy === '1')) return;
    if (busy) {
      btn.dataset.busy = '1';
      btn.innerHTML = '<span class="pspin" aria-hidden="true"></span>';
      btn.setAttribute('aria-busy', 'true');
      // The glyph is decorative, so the name has to carry the whole meaning.
      btn.setAttribute('aria-label', `${LINK_LABEL[btn.dataset.act]} — waiting`);
    } else {
      delete btn.dataset.busy;
      btn.textContent = LINK_LABEL[btn.dataset.act];
      btn.removeAttribute('aria-busy');
      btn.removeAttribute('aria-label');
    }
  }

  /**
   * Move the open desk's conversation between the editor and the floor.
   *
   * A conversation is one process, so this is a change of seat and not a
   * message. `handback` has the host close its own window before opening the
   * editor — the reverse order leaves two live copies — and `open` has it open
   * a window here, refused outright while an editor still holds it, for the
   * same reason.
   *
   * The click is answered long before the work is done: the server queues it,
   * the host picks it up on its next poll, closes or opens a window, and for
   * `open` waits for Claude Code to actually come up. Seconds, sometimes many.
   * The links showed nothing at all for that, so the only thing left to do was
   * click again — and clicking again queued a second move. The spinner is the
   * receipt for the click; the seat arriving is the receipt for the move, and
   * only renderPanel can see that, so that is where this ends.
   */
  async function moveSeat(act) {
    if (!ui.open) return;
    const { channel, agent } = ui.open;
    // One move per desk at a time — both links go to the same host queue, and
    // two in flight is a request to be in two places. A stale move left on some
    // other desk is not a reason to refuse this one; it is simply replaced,
    // since only the open desk's spinner is on screen to settle.
    if (ui.moving && ui.moving.channel === channel && ui.moving.agent === agent) return;
    ui.tmuxNote = null;
    ui.moving = { channel, agent, act, since: Date.now() };
    // Before the fetch, not after. The whole point is that the click is
    // acknowledged while the request is still open.
    renderPanel();
    try {
      const r = await fetch(act === 'handback' ? './api/floor/handback' : './api/floor/open', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ channel, agent }),
      });
      if (!r.ok) {
        const body = await r.json().catch(() => ({}));
        // As attachTmux: the short label on the trigger, the board's whole
        // sentence in the line beneath, where its last part (what to do) fits.
        const short = `couldn't ${act === 'handback' ? 'move' : 'open'} it`;
        ui.tmuxNote = { channel, agent, text: String(body.error ?? `${short} (${r.status})`), since: Date.now() };
        failMove(act, short);
      }
    } catch (err) {
      ui.tmuxNote = { channel, agent, text: String(err.message), since: Date.now() };
      failMove(act, 'could not reach the board');
    }
    tick();
  }

  /**
   * Ask the host to open a terminal attached to its tmux session.
   *
   * Deliberately none of moveSeat's machinery, because this is not a move. A
   * seat change is settled by watching `held` flip, since that is the
   * observable fact it produces. Attaching produces no fact on this board at
   * all — the result is a window on somebody's desktop, which the floor cannot
   * see and must not pretend to.
   *
   * So the spinner ends when the POST is answered, and the receipt says only
   * what is actually known: that the host was asked. If opening the terminal
   * then fails, the host says so in its own error turn on this desk, which is
   * the only place that can honestly report it.
   */
  async function attachTmux(act = 'attach', to = ui.open, clicked = null) {
    if (!to) return;
    const { channel, agent } = to;
    // The link under the box, or — from a box with no links under it, a
    // participant's in a meeting room — the button that was pressed.
    const btn = (to === ui.open ? $('floor-panel').querySelector(`[data-act="${act}"]`) : null) ?? clicked;
    if (!btn || btn.disabled) return;
    // One at a time, like a seat move: the spinner is the receipt for the click,
    // and a second click while it turns would queue a second terminal. Shared
    // across both buttons for the same reason — two clicks, two terminals.
    if (ui.attaching && ui.attaching.channel === channel && ui.attaching.agent === agent) return;
    ui.tmuxNote = null;
    // The count to beat, read before the request. Somebody clicking this often
    // already has a terminal attached, so the test is a rise, not a presence.
    const now = floor?.channels?.find((c) => c.channel === channel)?.desks?.find((x) => x.agent === agent);
    ui.attaching = { channel, agent, act, since: Date.now(), from: now?.hosted?.clients ?? 0 };
    // Before the fetch, not after — the click is acknowledged while the request
    // is still open, same as moveSeat.
    renderPanel();
    try {
      const r = await fetch(act === 'claude' ? './api/floor/claude' : './api/floor/attach', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ channel, agent }),
      });
      if (!r.ok) {
        const body = await r.json().catch(() => ({}));
        // Refused outright: stop waiting now rather than spinning out the full
        // deadline for a terminal nothing ever went to open.
        ui.attaching = null;
        renderPanel();
        // The refusals are sentences carrying the command, so they go in the
        // line beneath rather than the label — flashing one into a 10px
        // uppercase link truncates the only part worth reading.
        flash(btn, 'could not open a terminal');
        ui.tmuxNote = { channel, agent, text: String(body.error ?? `the board refused it (${r.status})`), since: Date.now() };
        // From a box with no seat links under it (a meeting room's), the
        // flash is the only place the refusal can be read.
        if (to !== ui.open) flash(btn, String(body.error ?? 'could not open a terminal').slice(0, 60));
      } else if (to !== ui.open) {
        // Nothing here settles a spinner for a desk that is not the open
        // one (renderPanel watches the open desk's `clients`), so the click
        // is answered by what is known: the host was asked.
        ui.attaching = null;
        flash(btn, 'terminal asked for');
      }
    } catch (err) {
      ui.attaching = null;
      renderPanel();
      flash(btn, 'could not reach the board');
      ui.tmuxNote = { channel, agent, text: String(err.message), since: Date.now() };
    }
    tick();
  }

  /** A move that was refused outright: stop waiting now, and say what came back. */
  function failMove(act, message) {
    ui.moving = null;
    // Puts the label back before flash() borrows it — the spinner has no text
    // to save and restore.
    renderPanel();
    flash($('floor-panel').querySelector(`[data-act="${act}"]`), message);
  }

  // The free-text field is only live while the choice that opens it is ticked —
  // in the window that field does not exist until then either. Delegated,
  // because the form is rebuilt whenever a new question arrives.
  document.addEventListener('change', (e) => {
    const box = e.target.closest?.('.p-q input[type="radio"],.p-q input[type="checkbox"]');
    if (!box) return;
    const q = box.closest('.p-q');
    const other = q.querySelector('input[data-other="1"]');
    const field = q.querySelector('.p-other');
    if (field) {
      field.disabled = !other?.checked;
      if (!field.disabled) field.focus();
      else field.value = '';
    }
    // After the field, not before: whether a free-text choice counts as an
    // answer depends on what is typed in it.
    askWarn(box.closest('.p-ask'));
  });

  // Every keystroke into the box is filed under its desk as it happens, so no
  // moment — a click on another desk, a reload, a closed tab — can be the one
  // that loses it. See the drafts note above stashDraft.
  /** The slash menu, drawn from what the box holds right now. */
  function drawSlash() {
    const box = $('p-text');
    const menu = document.querySelector('#floor-panel .p-slash');
    if (!box || !menu) return;
    const matches = slashMatches(box.value);
    menu.classList.toggle('hidden', !matches.length);
    menu.innerHTML = matches.map((c, i) => `<button type="button" class="p-slash-row${i === 0 ? ' is-first' : ''}" role="option" data-slash="${esc(c.name)}">` +
      `<span class="mono">/${esc(c.name)}${c.args ? ` <i>${esc(c.args)}</i>` : ''}</span><span class="muted">${esc(c.hint)}</span></button>`).join('');
  }
  /** Put a command in the box: `/name ` for one that takes an argument, `/name` for one that does not. */
  function takeSlash(name) {
    const box = $('p-text');
    const c = FLOOR_COMMANDS.find((x) => x.name === name);
    if (!box || !c) return;
    box.value = `/${c.name}${c.args ? ' ' : ''}`;
    stashDraft();
    drawSlash();
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  }
  document.addEventListener('click', (e) => {
    const row = e.target?.closest?.('.p-slash-row');
    if (row) { e.preventDefault(); takeSlash(row.dataset.slash); }
  });
  // The floor's head sticks under the top bar (0.17.14, styles.css
  // .panel-floor > .panel-head), so it needs the bar's height as drawn: the
  // bar wraps its controls under the name on a narrow window.
  (() => {
    // The floor's own head too, which a desk's panel sticks under (0.20.0).
    for (const [sel, name] of [['.topbar', '--topbar-h'], ['#floor > .panel-head', '--floorhead-h']]) {
      const bar = document.querySelector(sel);
      if (!bar) continue;
      const keep = () => document.documentElement.style.setProperty(name, `${bar.offsetHeight}px`);
      keep();
      if (typeof ResizeObserver === 'function') new ResizeObserver(keep).observe(bar);
    }
  })();
  document.addEventListener('change', (e) => {
    const act = e.target?.dataset?.act;
    if (act === 'm-lead' && ui.meeting) {
      meetingSetLead(e.target.value === LEAD_NONE ? null : e.target.value);
      return;
    }
    if (act === 'm-add' && ui.meeting && e.target.value) {
      const m = ui.meeting;
      const agent = e.target.value;
      const again = !!e.target.selectedOptions[0]?.dataset.again;
      e.target.value = '';
      // In another meeting: a new session of it joins, and until it has, the
      // agent is not offered, or a second press would make a second one.
      if (again) { m.twinning.add(agent); render(); }
      (again ? meetingTwin(agent) : meetingJoin(agent))
        .then((ok) => { if (ok) { meetingSave(); openMeetingStream(); } })
        .finally(() => { m.twinning.delete(agent); render(); tick(); });
      return;
    }
    if (act !== 'set-model' && act !== 'set-effort') return;
    const v = e.target.value;
    if (!v) return;
    sendChat(act === 'set-model' ? `/model ${v}` : `/effort ${v}`, { pick: true });
  });

  /* Attachments (issue #31): the picker, a paste, a drop anywhere on the
     panel, and the preview on a chip's hover or focus. */
  document.addEventListener('change', (e) => {
    if (!e.target?.classList?.contains('p-file')) return;
    addFiles(e.target.files);
    e.target.value = '';
  });
  document.addEventListener('paste', (e) => {
    if (e.target?.id !== 'p-text') return;
    const files = [...(e.clipboardData?.files ?? [])];
    if (!pasteTakes(files, e.clipboardData?.getData('text/plain'))) return;
    e.preventDefault();
    addFiles(files);
  });
  const dropPanel = (e) => e.target?.closest?.('#floor-panel') && e.target.closest('#floor-panel').querySelector('.p-compose [data-act="attach-file"]');
  const carriesFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  document.addEventListener('dragover', (e) => {
    if (!carriesFiles(e)) return;
    const pick = dropPanel(e);
    // Anywhere else on the page a dropped file would be opened by the
    // browser in place of the floor, so the drop is refused there.
    e.preventDefault();
    e.dataTransfer.dropEffect = pick && !pick.disabled ? 'copy' : 'none';
    document.querySelector('#floor-panel .p-compose')?.classList.toggle('dropping', !!pick && !pick.disabled);
  });
  document.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget || !e.relatedTarget.closest?.('#floor-panel')) document.querySelector('#floor-panel .p-compose')?.classList.remove('dropping');
  });
  document.addEventListener('drop', (e) => {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    document.querySelector('#floor-panel .p-compose')?.classList.remove('dropping');
    if (dropPanel(e)) addFiles(e.dataTransfer.files);
  });
  for (const [type, on] of [['mouseover', true], ['focusin', true], ['mouseout', false], ['focusout', false]]) {
    document.addEventListener(type, (e) => {
      const chip = e.target?.closest?.('.att-chip');
      if (!chip) return;
      if (on) showPreview(chip);
      else if (!chip.contains(e.relatedTarget)) hidePreview();
    });
  }

  document.addEventListener('input', (e) => {
    // A box emptied by hand has ended its message, so its key goes with it:
    // after a send the board took whose answer was lost, the same words
    // typed again into the cleared box carried the old key, the board
    // answered it as a repeat, and the page said sent with nothing
    // delivered (QA's 0.19.11 round, fix 3).
    if (e.target?.id === 'p-text' && !e.target.value.trim()) sendKeys.delete(sendBox());
    if (e.target?.id === 'p-text') { stashDraft(); drawSlash(); if (ui.meeting?.phase === 'live') render(); }
    // Typing into a free-text choice is what turns it into an answer, so the
    // count under the form follows the words.
    const form = e.target?.classList?.contains('p-other') ? e.target.closest('.p-ask') : null;
    if (form) askWarn(form);
  });

  document.addEventListener('keydown', (e) => {
    if (!ui.on) return;
    // Tab completes the first command the box is the start of.
    if (e.target?.id === 'p-text' && e.key === 'Tab' && !e.shiftKey) {
      const first = slashMatches(e.target.value)[0];
      if (first) { e.preventDefault(); takeSlash(first.name); return; }
    }
    // Enter sends; Shift+Enter is a newline, the way every chat box works.
    if (e.target?.id === 'p-text' && e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendChat();
      return;
    }
    // The "Open in…" menu: Escape shuts it, back on its trigger; the arrows
    // walk its places, as a menu's do.
    if (ui.openIn && e.key === 'Escape') { closeOpenIn(true); return; }
    // Tab leaves a menu, so it shuts it (F4, 0.19.8). From one of its places
    // focus goes back to the trigger first, and the Tab, not prevented, goes on
    // from there to what follows it.
    if (ui.openIn && e.key === 'Tab') { closeOpenIn(!!document.activeElement?.closest?.('.p-openmenu')); return; }
    if (ui.openIn && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && document.activeElement?.closest?.('.p-links')) {
      e.preventDefault();
      const items = openInItems();
      const i = items.indexOf(document.activeElement);
      const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i <= 0 ? items.length - 1 : i - 1);
      items[next]?.focus();
      return;
    }
    // The menu first, then the panel. One Escape should undo one thing, and the
    // menu is the thing most recently opened.
    if (e.key === 'Escape' && ui.prompts) {
      closePromptMenu();
      document.querySelector('[data-act="prompts"]')?.focus();
      return;
    }
    // A popout is its desk's chat; there is no panel in it to close.
    if (e.key === 'Escape' && ui.open && !ui.popout) {
      ui.open = null;
      render();
    }
    if (e.key !== 'Enter' && e.key !== ' ') return;

    // Keyboard has to mean what the pointer means, or the two surfaces teach
    // different things about what a desk is.
    // Bulk selection's controls, and a desk in a selecting room, which the
    // pointer checks rather than opens.
    const selEl = document.activeElement?.closest?.('svg.room [data-act="meet-raise"], svg.room [data-act="meet-end"], svg.room [data-act="select-room"], svg.room [data-act="bulk-seen"], svg.room.selecting [data-act^="sel-"], svg.room.selecting .desk');
    if (selEl) {
      e.preventDefault();
      selEl.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return;
    }
    // A participant's box in a meeting room, when the box itself has focus
    // and not a button inside it.
    const partEl = document.activeElement?.matches?.('.m-part[data-act="m-show"]') ? document.activeElement : null;
    if (partEl) {
      e.preventDefault();
      partEl.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return;
    }
    const arrowEl = document.activeElement?.closest?.('svg.room .deskArrow');
    if (arrowEl) {
      e.preventDefault();
      arrowEl.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return;
    }
    const bellEl = document.activeElement?.closest?.('svg.room .bell');
    if (bellEl) {
      e.preventDefault();
      bellEl.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return;
    }
    const deskPillEl = document.activeElement?.closest?.('svg.room .deskPill');
    if (deskPillEl) {
      e.preventDefault();
      deskPillEl.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return;
    }
    const deskEl = document.activeElement?.closest?.('svg.room .desk');
    if (!deskEl) return;
    e.preventDefault();
    if (deskEl.closest('svg.room.collapsed')) setFloor(deskEl.closest('svg.room').dataset.channel);
    else if (!ui.popout) openDesk(deskEl.dataset.channel, deskEl.dataset.agent);
  });

  /* ---------- view switch ---------- */

  function setView(view) {
    // Three views (0.18.4): the board, the floor, and the Teams view. The
    // Teams view is drawn from the floor's own /api/floor, so the floor's
    // poll runs under it (`ui.on` is "the floor polls"), and its drawing is
    // src/ui/teams.js's in place of the rooms (render).
    ui.view = view === 'team' ? 'team' : view === 'floor' ? 'floor' : 'board';
    ui.on = ui.view !== 'board';
    document.body.classList.toggle('view-floor', ui.view === 'floor');
    document.body.classList.toggle('view-team', ui.view === 'team');
    for (const b of document.querySelectorAll('#view-switch .chip')) {
      b.classList.toggle('on', b.dataset.view === ui.view);
      b.setAttribute('aria-pressed', String(b.dataset.view === ui.view));
    }
    try { localStorage.setItem('orch.view', ui.view); } catch { /* not worth failing over */ }
    if (ui.on) { window.dropLog?.(); stopAttentionPoll(); start(); } else { stop(); startAttentionPoll(); (window.freshState ?? window.tick)?.(); }  // app.js's: the log is read only while it is shown, and a poll already under way isn't reading it
    syncAddress();
    window.teamsShown?.(ui.view === 'team');
    // Draw what is already in hand at once: a switch waits for no poll.
    if (ui.on && floor) render();
  }

  /**
   * A tab on the board view draws nothing of the floor and polls none of
   * it, but in the desktop app it is still a tab whose pulse and badge the
   * app reads (window attention). So there, and only there, it reads
   * /api/floor at the floor's pace for the report alone. A browser's board
   * tab is as it was.
   */
  function startAttentionPoll() {
    // Since 0.18.4 a browser's board tab reads it too: the board view's bells
    // are the board's own needs[] rows (app.js, boardFloorRead).
    if (ui.attnTimer || !ui.floorTab) return;
    const read = async () => {
      try {
        const asked = Date.now();
        const { r, next } = await readFloor();
        if (r.ok && !ui.on) { floor = next; floor.askedAt = asked; floorRead = true; }
        attnFails = r.ok ? 0 : attnFails + 1;
      } catch { attnFails += 1; /* the board's own dot already reports the connection */ }
      attnHeldUntil = Date.now() + (window.pollHold?.(attnFails, !!floor?.viewer?.remote) ?? 0);
      publishAttention();
      if (!ui.on && floor) window.boardFloorRead?.(floor);
    };
    // A bell pressed on the board reads the board again at once, so its fill
    // follows the press rather than the next poll.
    window.floorPollNow = () => { if (!ui.on) read(); };
    // Held like the floor's own poll when a relayed board is away (task 397).
    let attnFails = 0;
    let attnHeldUntil = 0;
    read();
    ui.attnTimer = setInterval(() => { if (Date.now() >= attnHeldUntil) read(); }, POLL_MS);
  }
  function stopAttentionPoll() {
    clearInterval(ui.attnTimer);
    ui.attnTimer = null;
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('#view-switch .chip');
    if (b) setView(b.dataset.view);
  });

  ui.popout = popoutOf(location.search);
  const meetingSpec = meetingOf(location.search);
  const listKind = listWinOf(location.search);
  if (listKind && !ui.popout && !meetingSpec) {
    // Needs you or Meetings in a window of its own (0.17.7): the board's
    // lists, and none of a floor tab's choices or address.
    ui.popout = null;
    // Its name, as a popout names itself: a browser opens it blank and
    // unnamed (openListWin), and the name is what the app and a later
    // window.open from this tab find it by.
    try { window.name = listWinName(listKind); } catch { /* not ours to name */ }
    startListWin(listKind);
  } else if (new URLSearchParams(location.search).get('settings') === '1') {
    // The settings page (app.js's SETTINGS_PAGE): no floor, no popout, and
    // none of a floor tab's choices or address. Only window.floorOpen, above,
    // is used there, by the Open new floors row.
    ui.popout = null;
  } else if (meetingSpec) {
    // A meeting room's window (issue #44): the floor's view, like a
    // popout, and none of the floor tab's remembered choices.
    ui.popout = null;
    document.body.classList.add('popout', 'meeting', 'view-floor');
    document.title = 'Meeting room';
    ui.on = true;
    start();
    startMeeting(meetingSpec);
    if (!LOCKS) setInterval(() => meetingAnnounce(), POP_BEAT_MS);
    setInterval(meetingTouch, MEETING_TOUCH_MS);
    // In a browser, closing the window ends the meeting (the issue's 7), and
    // so does a reload, which then opens the room again from its address.
    // Not when the desktop app said it is quitting (hold, below): then the
    // meeting is kept, and the room comes back at the app's next launch.
    // And in the desktop app, closing a room's window never ends it (costmo,
    // 0.17.8, reversing 2026-11-20 for the app: "When an operator closes a
    // meeting room's window using window controls, the meeting should stay
    // in place and running (uninterrupted)"; only End meeting ends it). The
    // window makes it standing, as a phone's meeting is (standHere), so the
    // app's floor boxes it and opens it on a click, never by itself: held,
    // it would be reopened at once (heldPlan). A browser cannot tell a close
    // from a tab it will never come back to, so the browser is as it was.
    window.addEventListener('pagehide', () => (ui.meeting?.held ? leaveHeld() : ui.reloading ? standHere({ reload: true }) : IN_APP_UA ? standHere() : endMeeting({ closing: true })));
    /*
     * The desktop app's word, before it quits (0.14.4; costmo, 2026-11-20:
     * a meeting outlives a quit of the app, and closing the room's own
     * window still ends it). The app calls `window.orchMeeting.hold()` in
     * every room's window and waits for it, then quits. The board keeps the
     * meeting (`held_at`), and this window then goes without ending it.
     * Resolves false when the room has no record to keep (still starting,
     * failed, ended, or the board would not), and the close then ends it
     * as any close does. Contract `orchestratinator.consumed`,
     * `dashboard.meeting_hold`.
     */
    window.orchMeeting = {
      hold: async () => {
        const m = ui.meeting;
        if (!m?.id || m.phase === 'ended' || m.phase === 'failed') return false;
        try {
          const got = await post('./api/floor/meeting/hold', { id: m.id, window: POP_ID });
          m.held = got?.held === true;
        } catch { m.held = false; }
        return m.held;
      },
    };
  } else if (ui.popout) {
    // A desk's popout (issue #19): the floor's view, always, and none of the
    // floor's remembered choices — a popout writes neither the view nor the
    // floor this browser stands on, which belong to the floor tab.
    document.body.classList.add('popout', 'view-floor');
    document.title = `${ui.popout.agent} · ${ui.popout.channel}`;
    ui.on = true;
    openDesk(ui.popout.channel, ui.popout.agent);
    start();
    // The lock is what keeps this desk out on the floor. The beat is for a
    // browser with no Web Locks only; with them, nothing here runs on a
    // timer that a hidden window would have throttled.
    holdPresence();
    if (!LOCKS) setInterval(announce, POP_BEAT_MS);
    // Closed, or reloaded: either way the draft is filed under the desk and
    // the floor is told. A floor waits REJOIN_MS before taking the chat
    // back, so a reload that says `here` again is not a re-attach.
    window.addEventListener('pagehide', () => {
      if (ui.ended || !ui.popout) return;
      stashDraft();
      say({ t: 'gone', channel: ui.popout.channel, agent: ui.popout.agent, id: POP_ID, open: !fateShown() });
    });
  } else {
    // A floor tab. Its address says which floor and view it is on, when it
    // says (a reload, a chip's link, the ⧉, the desktop app reopening its
    // windows); otherwise the stored choice does (task 315).
    ui.floorTab = true;
    const said = addressOf(location.search);
    try { ui.floorFilter = said.floor !== undefined ? said.floor : (localStorage.getItem('orch.floor') || null); } catch { /* default: all floors */ }
    /* First visit lands on the floor, all floors — the less technical face of the
       board. A stored choice (either one) always wins; only the absence of a
       choice defaults here. */
    let initial = said.view ?? 'floor';
    if (!said.view) try { const v = localStorage.getItem('orch.view') ?? 'floor'; initial = v === 'team' || v === 'board' ? v : 'floor'; } catch { /* default */ }
    setView(initial);
    // Which desks are out, from the popouts themselves: a reloaded floor
    // knows within a moment, without any of them having to be reopened.
    say({ t: 'who' });
  }
})();
