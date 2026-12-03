#!/bin/sh
# Take this machine's start-reads baseline (D1763, recs-reads R0) in one command.
#
#   sh <treecontext checkout>/bench/start-reads-machine.sh [store-name ...]
#
# Runs from any directory: it works in the checkout it belongs to (the branch
# under test, with its node_modules installed). With no names it measures the
# busiest store on this machine (the most entries in `treecontext stores
# list`) and says which. Each store is copied by the tool and the copy is
# opened read-only; the original is never written. Output goes to
# <checkout>/bench/start-reads-out/<label>/: <store>.txt (the report) and
# <store>.json (the counts, for a later --baseline). Both hold counts only,
# no entry text, ids or paths; the script checks them for a home path.
set -eu
cd "$(dirname "$0")/.."
[ -f bench/start-reads.ts ] || { echo "cannot find the treecontext checkout beside this script" >&2; exit 2; }
[ -d node_modules ] || { echo "run npm ci in $(pwd) first" >&2; exit 2; }
root="${TREECONTEXT_HOME:-$HOME/.treecontext}/stores"
label="${START_READS_LABEL:-this-machine}"
out="bench/start-reads-out/$label"
if [ "$#" -eq 0 ]; then
  busiest=$(treecontext stores list 2>/dev/null | awk 'seen && $2 ~ /^[0-9]+$/ { print $2 "\t" $1 } /^NAME/ { seen = 1 }' | sort -rn | head -1 | cut -f2)
  [ -n "$busiest" ] || { echo "could not list the stores; name one: sh $0 <store-name>" >&2; exit 2; }
  echo "no store named: measuring the busiest, $busiest"
  set -- "$busiest"
fi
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
echo "done: $(pwd)/$out (send the .txt and .json files back)"
