#!/bin/sh
# Take this machine's start-reads baseline (D1763, recs-reads R0) in one command.
#
#   sh bench/start-reads-machine.sh [store-name ...]
#
# Run from a checkout of the branch under test, with its node_modules installed.
# With no names it measures the store named "treecontext-mcp" (the one the
# desktop baseline used). Each store is copied by the tool and the copy is
# opened read-only; the original is never written. Output goes to
# bench/start-reads-out/<host-label>/: <store>.txt (the report) and <store>.json
# (the counts, for a later --baseline). Both hold counts only, no entry text,
# ids or paths; the script checks the report for a home path before it ends.
set -eu
root="${TREECONTEXT_HOME:-$HOME/.treecontext}/stores"
label="${START_READS_LABEL:-this-machine}"
out="bench/start-reads-out/$label"
[ -f bench/start-reads.ts ] || { echo "run this from the treecontext checkout" >&2; exit 2; }
[ "$#" -gt 0 ] || set -- treecontext-mcp
mkdir -p "$out"
for name in "$@"; do
  db="$root/$name/treecontext.db"
  if [ ! -f "$db" ]; then echo "no store named $name under $root" >&2; continue; fi
  echo "== $name"
  npm run -s bench:startreads -- --store "$db" --json "$out/$name.json" | tee "$out/$name.txt"
  if grep -q "$HOME" "$out/$name.txt" "$out/$name.json"; then
    echo "WARNING: $out/$name holds a home path; do not send it before reading it" >&2
  fi
done
echo "done: $out (send the .txt and .json files back)"
