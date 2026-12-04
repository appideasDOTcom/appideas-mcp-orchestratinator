#!/bin/sh
# A meeting room's touches on costmo's app board, read-only: live_at and
# ended_at every 2 s for 10 minutes, one line per change. A "left" goes out
# after ~240 s with no touch (roomHolds). Run it detached (nohup … &): a
# watch run as a harness background command was cut off at 1.5 min once.
#   room-watch.sh <room id> <out file>
DB="$HOME/Library/Application Support/Orchestratinator/board/orchestratinator.db"
ROOM="$1"; out="$2"; : > "$out"; end=$(( $(date +%s) + 600 )); last=""
while [ $(date +%s) -lt $end ]; do
  v=$(sqlite3 -readonly "$DB" "select coalesce(live_at,'')||'|'||coalesce(ended_at,'') from meeting_rooms where id=$ROOM;" 2>/dev/null)
  if [ "$v" != "$last" ]; then echo "$(date -u +%H:%M:%S) $v" >> "$out"; last=$v; fi
  sleep 2
done
echo DONE >> "$out"
