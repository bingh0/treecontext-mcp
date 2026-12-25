# Gate: beta.6 build batch 9, unit u29-status-shape

Read on 2026-12-25 by the main session on the strongest model, with no agent. Branch `b6/u29-status-shape` at
0a6462b, built on `beta.6/scoping` at 984348f (every other unit merged). Two reviews: FIX FIRST, fixed; MERGEABLE
WITH NOTES, whose notes 1 and 2 this gate did itself (below).

| Unit | Verdict | In one line |
|---|---|---|
| u29-status-shape | MERGE | Built as ruled on 2026-12-02 (items 3, 4, 8, 12): the status reply is about a third of its size on real stores, says what it listed, and the packet's line is the ruled 191 characters. Six items for the owner, none holding the merge. |

Like the gate of batch 10, this one is thin and says so: I read both reviews' results, the hand-over's questions and
the whole diff of the feature files, not the source diff.

## What I ran, and what I did not

- **The second review's note 1, done here:** no test held the value of a pointer's age, which since the fix round
  is the only sign of time a pointer carries. One test (a pointer written 9,000 s ago reads "2 hours old", one of
  three days "3 days old") and a mutant row; the row's mutation run by hand turns the test red. **Note 2:** D1849's
  head now says that it amends D1781. Docket lint with the corpus 206, as before.
- **The merge** into `beta.6/scoping`: no conflict. Typecheck, lint and build clean. The whole suite on the merged
  tree: see the last line of this section.
- **Relied on:** the second review's far side, the built server over stdio on copies of 8 real stores, base
  against branch: the main lane's reply 25,383 to 8,827 bytes and 25,386 to 9,517 on the two largest; the same
  pointers in the same order for a lane and for an unplaced session; under "all" a quiet lane's newest now shows
  and the one it displaces is counted; 72 packets compared line by line; nothing under `src/` parses the old shape;
  no sentence of the card, the skill, the README, the AGENTS.md block or a tool description is false. The unit's
  20 mutant rows RED.
- **Not run by anyone:** a worktree's own status over stdio, the second machine's store, the three-OS matrix.
- **The suite on the merged tree** (`suite-u29-merge.log` in the notes folder): written into the state file with
  the merge.

## The feature files

Read whole. They change what the ruling changes and nothing beside it:

- `@D372`, "asking for every lane lists them flat" becomes "shows each lane's newest pointer first, so a quiet
  lane is not crowded out" (item 8).
- `@D1643 @D1644`: the packet's line is the ruled sentence; the AGENTS.md block keeps the older sentence with the
  tools' sentence, as item 12 leaves it.
- `@D376`: "its other metadata readable" becomes "fetching it gives its metadata" (item 3).
- New: a search of the whole store says so; status names each pointer without its metadata; the packet's line and
  opening name the plan by one name (D1848, the builder's); status counts an open run's lanes from before beta.5
  apart (D1849, from the gate of batch 5).

## For the owner

Each with its example in the hand-over. The gate's views are its own; none was put to a second reader.

1. **A session the server cannot place, and a headless worker, still get the old newest-first list** (D1850), so
   a busy lane hides a quiet one there. *The hand-over recommends* the list by lane there too. *The gate's view:*
   yes; it is the same harm item 8 was ruled against, for the clients that have no hooks.
2. **A pointer no longer gives its moment, only its age** (the fix round, to stay under the measure). The ruling
   names an age; an agent that wants the moment fetches the entry. *The gate's view:* accept. Know that an age read
   later is stale: a status reply kept in a transcript says "2 hours old" for good.
3. **"A resume pointer or bookmark is a plan to resume"** where the packet opens with a pointer of another kind
   (D1848): keep.
4. **The line of other lanes shows the kind word another lane wrote**, up to 32 characters, where you ruled that it
   never carries another lane's text: keep, as status has shown it since D1788; or rule the word out of both.
5. **After a `/clear`, a packet that opens on a decision still says "Since the chapter summary" further down:** a
   later unit, as the hand-over.
6. **10 KB is a measure, not a limit.** The two largest stores are 1,173 and 483 bytes under it over stdio; 20 plans
   in Japanese would be about 17 KB (computed). *The gate's view:* no limit, as the hand-over; measure the second
   machine's store before the release.
7. **The docket:** D1848 to D1850 are `[I]`. D1844 to D1847 hold your ruling. The release notes say that
   `other_lanes` is renamed with no old name kept, taking back what beta.3's notes promised.
