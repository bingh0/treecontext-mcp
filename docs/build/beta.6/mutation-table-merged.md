# The full mutation table on the merged head

Run 2026-12-25, 13:30 to 15:59 UTC, on 446098b (`node scripts/mutation-check.mjs`, no argument, one mutant at a time).
This is mutation alone, one rung of the ladder (`cino:binding`): it says each row's test sees that row's change, no more.

## Result

| | |
| --- | --- |
| Rows in the table | 1857, in 91 files, aimed at 1028 targets |
| RED | 1857 |
| RED at once | 1856 |
| Stopped the run | 1, by a time-out under another run's load; RED unchanged when run again |
| Survivors | 0 |
| Stale rows (text not in its source exactly once) | 0, counted over the whole table before the run |
| Rows repaired | none |
| Rows left open | none |
| Defects of the product found | none |

Nothing under `src/`, `tests/` or `features/` was changed. The only commit is this file.

## The one stop

`D527: a phase of kind child is a saved workflow the script ran` (`src/subagent-endings.ts`, target the scenario "the inner
workflow's grouping is extra detail") was UNCLEAR, timed out at 60 s. Another agent of this build was then loading the
machine on purpose with 120 busy processes for its own test; the load average passed 56 on 20 threads. Started again when
the load was down, the row was RED in 9.6 s, and again in 8.7 s in the check below.

## Rows judged under load, judged again

A test that fails for want of time also reads as RED, so load can hide a survivor. The load was recorded every 5 s from the
second start on. 14 rows had their RED at a load above 10, or in the first start, where none was recorded. All 14 ran again
with `--all` at a load of 2 to 4: 14 RED, 0 other. For every other row the load stayed below 10.

## Time

- The run: 2 h 28 min by the clock, of which 12 min were the wait for the load to fall. 8149 s (2 h 16 min) in vitest:
  1030 controls and 1858 mutant runs, over both starts. The check of the 14 rows: 103 s more.
- Slow targets the runner names (a control over 30 s): one, `tests/held-events-retention.test.ts`, control 33.2 s, 167 s for
  its 4 rows (`E4` to `E7` in `fx2-tests.json`). They have no filter, so each runs the whole file; a filter on the merge
  and restore tests of the `/clear` carrier would make them cheap. Not changed here: they are RED.
- Next, under the limit: "journal was down or cannot be read" in the shard `journal-workflow-reading`, 22.5 s.

## For whoever runs it next

- The worktree had a `node_modules` folder of its own whose entries link to the main checkout's, so the runner's record of
  RED rows was its own and started empty: no row was skipped on an earlier verdict. With `node_modules` itself linked, that
  record is shared by all worktrees.
- When a mutant times out, the runner kills `npx` and not the vitest under it: one was still running after the runner had
  exited. End it before starting again.
- The run used a throw-away home and an empty environment but for `PATH` and the machine's limits. `dist` was built once,
  unmutated.
