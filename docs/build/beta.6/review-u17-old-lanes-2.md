# Review of u17-old-lanes, round 2

Branch `b6/u17-old-lanes` at 6c2f3de, against `beta.6/scoping` (merge base 563d5bd; the base has since moved by one
commit of documents only). My probes were one untracked mutant file in the worktree and scripts outside the repository,
all deleted. At the end `git status` is clean and HEAD has not moved.

VERDICT: MERGEABLE WITH NOTES

Every finding of round 1 is fixed; none was rejected. The fix round changed no behaviour: in `src` it only moved a
bracket. The three notes below are small and none blocks the merge.

## Round 1's findings

| Finding | State | How I checked |
|---|---|---|
| F1, seven stale mutant rows | fixed | All seven run RED. I also counted every row's `find` text in its source file, on the branch and on the main checkout: the same 13 rows fail to apply on both, so the unit adds none. Each re-aimed row still does what its name says. |
| F2, docket lint | fixed | 134 findings on the main checkout, 135 on the branch. The one more is D1781's inferred mark, which the brief allows. |
| F3, the `outcome` value at the tool | fixed | `tests/old-lanes.test.ts:142` asks through the MCP tool. The row that takes the value out of the enum is RED. |
| N1, the lane's `/clear` chain | fixed | New unit case, and its row is RED. |
| N2, a subagent running across the upgrade | fixed as words | `CHANGELOG.md:5` and D1781's comment both say it. The behaviour is unchanged, as round 1 accepted. |
| N3, D556's count line | fixed | D1780's comment says it is amended, and why it stands under `touches`. |
| N4, a damaged imported count | fixed | New assertion, and its row is RED. |
| N5, form | fixed | The bracket and the `AGENTS.md` wrap. |

## Notes

**N1. Two clauses of the rule are held by no test.** Both are named in D1781. Changing either leaves all 11 tests of
`tests/old-lanes.test.ts` green:

- *"the store's first session self row"*: `WHERE agent_id = ''` taken out of `firstStampedSessionAt`
  (`src/subagent-endings.ts:282`). From beta.6 subagents carry a stamp too, so the condition now matters: a stamped
  subagent of a resumed old session, registered before the store's first stamped session, would move the boundary
  earlier.
- *"a staged event of its own at or after the first stamped session"*: the moment check on the staging read (in
  `beforeBeta5Of`). The captured-row half has a case with an older row (`quiet`); the staged half has none.

Fix: one unit case with a stamped subagent at 900, an unstamped one at 950 and the first stamped session at 1000 (the
second must read "no end recorded"); one old lane with a staged row at 500; two mutant rows. The code is right today.

A third probe also survived: taking out `r.kind !== 'worker'` in `beforeBeta5Of`. I found no caller in `src` that hands
that function a worker (the store reads exclude them, and `endingOf` has no caller in `src`), so it is a guard, not a gap.

**N2. The read for work seen since does not use the session index.** The query in `beforeBeta5Of` gives no `tree_id`,
and `idx_nodes_session_key` starts with it, so SQLite scans the whole index (`EXPLAIN QUERY PLAN`: `SCAN nodes USING
INDEX idx_nodes_session_key`). `newestSummariesOf` in the same file goes tree by tree for this reason, and says so.

- The cost today is small: 0.6 ms median on a copy of this project's store (22,146 rows, one old lane), and only when
  the store has changed since the last read. It grows with the store.
- Fix, one line: add `tree_id IN (SELECT tree_id FROM trees) AND` to the `WHERE`. With it the plan is a `SEARCH` on all
  three columns, and the time was under 0.05 ms.

**N3. The new tag in `features/DESIGN.md` splits another ruling's paragraph.** The sentence and `[ruled: D1780, D1781]`
sit between the three outcomes and their own tag, `[ruled: D536, D607, D608, D611]`, so the three outcomes now read as
ruled by D1780. Fix: move the sentence and its tag to after the D536 tag. The re-wrapped line after it is also longer
than the lines around it.

## Boundary inventory

Unchanged from round 1, whose list I checked against the diff. Three additions:

- **The kept reading.** `FlatStore.subagentLanes` keeps its answer between calls. The new rule also reads `nodes` and
  `staging`, so I checked the key: it moves on any change to the store, by this connection or another, so a lane that
  starts working again is not served its old label.
- **Readers.** I searched `src` and `bench` again for the outcome constants and the words "not yet ended". Every reader
  is in the hand-over's table or its list of those that need no change. An imported account passes its counts through
  whole (`src/run-read.ts:542`), so the new count shows there too.
- **The first stamped session.** The only deletion of a registration in `src` is a branch's merge, which keeps a stamp,
  so the boundary does not move later as a store ages.

## Rungs

1. **Census against the foreign record: not run again.** Round 1 ran it, and the rule has not changed. My copy of the
   same store again gave 1 old lane.
2. **Mutation: ran.** The unit's 13 rows and the seven re-aimed: 20 RED, 0 SURVIVOR, 0 UNCLEAR. My 7 probes: 4 RED (the
   count line without the old lanes; a later registration stamping an old row; the run read without the count;
   `lanesOfRun` not asking) and 3 SURVIVORS (N1).
3. **Executing the built thing: ran**, on a migrated copy of this project's store (the outcome read, the query plans and
   the timings in N2). The MCP tool and the real hooks ran through the unit test and the two scenarios.
4. **Not run:** the full suite (the coordinator's); the packet and the result line on a real store with an old lane in an
   open run; the hand-over's claims about Codex CLI and Antigravity CLI.

## Tests run

- Every test file that names a changed module, function, constant or string, with `tests/feature-guards.test.ts` and
  the shard `journal-workflow-reading`: 74 files in two runs, 743 and 932 passed.
- Shards `journal-workflows`, `journal-workflow-continuity`, `journal-legs`, `journal-agent-surface`, `journal-forks`:
  298 passed.
- Typecheck, lint, release-scan: clean. No home path, host name or user name in the added lines.

## Against the brief

- The rule is C7's, and D1780 matches the ruling. The two exclusions beyond C7 stay `[I]` in D1781 and are put to the
  owner, as are the status reply and the key lookup.
- No migration, no write to an old row, and none of the other units' functions touched.

## Counts for the new bindings

hollow 0 / half-lit 1 (the scenarios reach the count line and the list only) / vacuous 0 / narrowed 1 (the caller with
no session id) / unlit 2 (N1) / absent 0 / mirror 1 (the stand-in).

## For the coordinator

The 13 mutant rows round 1 listed still do not apply on `beta.6/scoping`, so the release's full table stops on them
until someone re-aims them.
