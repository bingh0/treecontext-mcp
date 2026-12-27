# The full mutation table before the release of 0.1.0-beta.6

Run 2026-12-27, 01:01 to 03:23 UTC, on d535db4e (`node scripts/mutation-check.mjs`, no argument, one mutant at a time),
in the trial worktree, beside one whole run of the suite for part of the time. This is mutation alone, one rung of the
ladder (`cino:binding`): it says each row's test sees that row's change, no more.

| | |
| --- | --- |
| Rows in the table | 1898, in 100 files, aimed at 1050 targets |
| RED | 1898 |
| Survivors | 0 |
| Unclear (a time-out, a control not green) | 0 |
| Stopped the run | none |
| Rows repaired | none |
| Defects of the product found | none |
| Time | 8,551 s in controls and mutant runs; 2 h 23 min by the clock |

The run before it (`mutation-table-merged.md`, 446098b) had 1857 rows. Since then: the units of batches 12 and 13.

**One slow target named by the runner:** `tests/held-events-retention.test.ts`, 192 s for 4 mutants with a control of
38 s. To be narrowed before more rows are aimed at it.

**What this does not cover.** Half of the source files have no row at all (111 of 222, counted at the reassessment of
2026-12-26; item 42 of `docs/beta7-list-2026-12-27.md`). The commits after d535db4e change no file under `src/`: the
version, the changelog, the release gate's script with its three tests, and one rule of two steps files.

Nothing under `src/`, `tests/` or `features/` was changed by the run. The only commit is this file.
