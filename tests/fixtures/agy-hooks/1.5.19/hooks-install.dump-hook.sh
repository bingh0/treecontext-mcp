#!/bin/sh
# Dump hook for agy: one file per event, {"event": ..., "payload": <stdin as agy wrote it>}; decides nothing.
d="$(dirname "$0")/dump"
f="$d/$(date +%s.%N)-$$-$1.json"
{ printf '{"event":"%s","pwd":"%s","payload":' "$1" "$(pwd)"; cat; printf '}'; } > "$f"
printf '{}'
exit 0
