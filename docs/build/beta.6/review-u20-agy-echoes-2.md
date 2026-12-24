# u20-agy-echoes: review, round 2 (the fix round only)

Branch `b6/u20-agy-echoes`, `1bc177c..91fb8bb` (`f75af5a`, `91fb8bb`), read against the section on this unit in
`gate-batch6.md`. Everything was run in scratch clones; the worktree is clean and its HEAD unchanged.

VERDICT: MERGEABLE WITH NOTES

All six of the gate's items are done and its conditions for a merge with no further gate round are met. The two notes
are narrow, fail on the side of finding less or are already near what the hand-over says, and neither needs a change
before the merge.

## The gate's items

| # | Required | Found |
|---|---|---|
| 1 | The heal does not judge a shortened agy row again; test red before; row; words | Done. `healEchoIndex` passes `skipShortenedAgy`; the page leaves out agy rows marked `_demoted`. With `src/` put back to `1bc177c` the test is red (the heal rewrites 2 rows, 1 expected); green with the fix. My own probe through `store.query`: a call to another server is found by its argument before demotion, and after demotion, `healEchoes` and two sweeps. Treecontext's insert and delete keep their narrow boundary. D1795 and the changelog say what is left. |
| 2 | The Input ends at the first `Output:` where agy's head is not found | Done, in `agyInputOf`. Red on the old source (`null`, expected the tool line), green now, with the mirror for another server. |
| 3 | Migration 055 past one page | Done: 501 rows, the last in a handoff lane. Its row is RED. |
| 4 | "At the start of a line" in D1794 | Done: an exported note that quotes the words stays a success. Its row is RED. |
| 5 | The builder's readings in a row of their own | Done: D1795 `[I]`, with the `[ruled: D1795]` tag and the exception of N5. D1792 is back to B line 11's words and points to D1795. |
| 6 | Changelog | Done: the D1793 entry names what stays held, the D1794 headline is right, the empty line that split the list is out. |

## The gate's conditions

- **`src/`:** two files, `echo-reindex.ts` (the heal, and the option it passes to the shared `echoReindexer`) and
  `agyInputOf` in `echo-index.ts`. Nothing else under `src/` changed. With the option unset the SQL is the same as
  before, so migrations 028 and 055 read what they read. The migration file is untouched.
- **Mutant rows, run by name:** the unit's 24 (18, one of them re-aimed, and the six new) and the nine re-aimed of
  `fx18-migration.json` and `fx20-fence.json`: 33 RED, 0 survivors, every control green.
- **Table guard:** green on a scratch merge of the base with the present tips of u19, this unit and u21. On this
  branch alone 13 rows are stale, all in files of other units, the number the first review found at the base.
- **Tests:** `agy-echoes`, all of `tests/persistence` (with `migration-055` and `echo-index`), `read-echo-view`,
  `release-notes-words`, `feature-guards`, `retention-door-rows`, `stores-merge-internals`, and the shards
  `journal-recall`, `journal-clients`, `journal-capture` and `journal-orchestration`: 47 files, 522 tests, green.
  Migration 028, the last re-index migration, has no test file of its own; its cases are in `echo-index.test.ts`.
- **Docket lint with the corpus:** 142 against the base's 139: `[inferred]` of D1793, D1794 and D1795, nothing else.
  On the scratch merge of the three units: 147.
- Typecheck, lint and release-scan clean. No home path, host or account name in the added lines.

## Notes

### M1. An agy echo an older server left whole and THIS build shortens before the heal is not repaired

`src/persistence/echo-reindex.ts`, `skipShortenedAgy`. The hand-over names the case only where the older server also
did the shortening. Executed: a search echo stored with no echo stamp, `retentionSweep()`, then `healEchoes()`: healed
0, and still found by its query and by a word of its reply. Before the fix round the heal would have narrowed it.
It needs an older server's drain after the migration and a demotion before the next heal; a server heals to the end at
its start, and an older server steps aside at its next tick. The gate asked for this rule, nothing held is shown, and the
cost is one noisy search hit. Suggested: correct the sentence in the hand-over, or leave it.

### M2. A call to another server with an empty reply can lose its words

`src/persistence/echo-index.ts`, `agyInputOf`. `AGY_OUTPUT_RE` needs the newline after `Completed At:`, and an entry's
preview is trimmed. So where the reply is empty, the arguments run past the preview and hold a line `Output:` early,
the head is not found, the Input ends at that line, and the call goes to its tool line. Before the fix round it was
indexed whole. Found by comparing the old and the new boundary over 11000 composed calls: 3 of the 5500 with agy's
head differ, all of this shape; the 217 that differ without the head are the change asked for. No recorded result is
empty. It errs to the narrow side. Suggested: leave it.

## For the merge

u19's fix round and this one both add a line at the end of `features/DESIGN.md`, so that file conflicts too, as the
hand-over says, beside `CHANGELOG.md` and `features/DOCKET.md`. Keep both sides, with an empty line between docket rows.

## What ran, per rung

- **Far side:** no new census; the fix round touches no client shape. The first review's census stands.
- **Mutation:** the 33 rows above, and the whole fix under `src/` reverted.
- **Executing the built thing:** the probe through the store's search and the sweep, and the old-to-new comparison.
- **Not run:** the full suite, the full mutation table, the other 20 of the 53 rows the fixer reports, the import of a
  shortened call (read only: the import door stamps from the text it is given, as D1795 says), the three-OS matrix, a
  live agy session.

Counts for the fix round's bindings: hollow 0, half-lit 0, vacuous 0, narrowed 0, unlit 1 (the import of a shortened
call, said in D1795), absent 0, mirror 0.
