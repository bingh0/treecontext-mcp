# Unit r3-launch-kept: hand-over

Branch `b6/r3-launch-kept`, base 56e6ac3f. Brief: `docs/build/beta.6/release/r3-launch-kept.md`. One docket row, D1934
`[V]` (amends D1010, on the owner's word "fix first A"). No migration, no scenario's words changed.

## Built

| Item | What | Where | Commit |
|---|---|---|---|
| A | A launch the store refuses with an outage's error, after its call's row landed, waits beside the store (shape `door`) with its session marked, and the drain opens its run. Any other error is a gap as before | `openWorkflowRunAt` (`src/hooks/post-tool-door.ts`), `holdAtOutage` with a `shape` (`src/hooks/door-hold.ts`) | b7474326 |
| B | A stop whose path names a run with no launch on record undoes a join made by counting: no run, waiting, that run its one candidate, its rows stamped anew. The run's first launch, recorded later, places it | `placeAtStop`, `placeLanesAwaitingLaunch` (`src/workflow-runs.ts`), one call in `FlatStore.openWorkflowRun` | 68500eaa |
| C | The size test runs the compiled CLI, and prints how many launches were refused and kept, and how many gaps | `replayEventsAtOnce`'s `cli` (`tests/journal/standins.ts`), `tests/row-integrity.test.ts` | 3507f4a4 |
| D | Changelog, flake record row 13, beta.7 item 19f, `AGENTS.md` | | the commit after |

**The test of R-3 that changed** ("a workflow's launch ... share one budget"): its last assertion was one gap, "Its
workflow's run was not opened". It is now: one event waiting, of the post-tool-use hook, for a locked store, of shape
`door`; and no gap. The time limit and the check that the row landed first are kept. Its title gained "and the launch
it could not record waits beside the store". `firedAfterRow` moved out of its `describe`, unchanged.

**R-3's decision stands in D1010**, ratified by D1118 `[V]`. D1010 speaks of the notes, not of the launch by name;
D1934 takes the launch out of it and leaves the notes.

**The build in C:** `builtPackageRoot()` compiles the sources with `tsc` into the OS's temporary folder, once per test
process, in CI and locally alike. It never reads `dist/`, and no workflow file changed. The brief says
`hook-budget-locked.test.ts` uses that helper; it does not, it takes `dist/` where that is newer than the sources.

## Proof: the size test, Node 24.24.0, two cores

| | Result | Launches refused at the second write | Gaps | Time |
|---|---|---|---|---|
| Before (base `src/`, hooks from source) | failed 3 of 3: 44, 49, 38 mismatches | not kept | not counted, 8, 9 | 184 s |
| A and B, without C | passed 3 of 3 | 9, 10, 9, all kept | 0, 0, 0 | 190 s |
| A, B and C | passed 3 of 3 | 0, 0, 0 | 0, 0, 0 | 33 s |

## Left as it is: what else is written after a call's row

Each of these can be lost the same way (one try once the budget is spent, then a gap). None was changed: the owner's
word covers the launch, and D1010 with D1118 `[V]` rule that the first three are gaps.

| Write | Lost, it leaves |
|---|---|
| A reply given through a tool | the stop has no reply to write as its summary; the call's row holds it |
| A worker's starting call | the worker is not tied to the call that started it |
| The Agent tool's naming, and settlement, of a subagent | it reads as waiting for a run, or as live until the session's next start |
| The field check at a launch or a result | a debug line alone, no gap |
| **A workflow's result** (`closeWorkflowRunAt`, `src/hooks/user-prompt-door.ts`) | the run stays open and its lanes unsettled; a gap, and the line says the journal is unavailable |

Also left:
- A launch is still lost where its hook is killed between the two writes, or no place beside the store takes it.
- A launch already in the store when a later step of its hook fails is a gap, as before, and the gap's words ("was not
  opened") are then untrue, as they were.
- A lane that already WAITS (no run) and whose stop names a run with no launch on record keeps the candidates it had, as
  the brief says. So a late launch does not place it by that stop; the client's run file still can.
- The comment in `hook-store.ts` that the journal's load "waits on no budget" is not true in effect (the diagnosis).

## Surprises

- "The launch arriving later places it" needed code. An open looks only at live subagents, and this lane has stopped.
- The first form of B's test did not see the wrong run on the rows: the three lanes had none before the first stop. A
  mutant survived and showed it; the test now drains between events and checks the wrong run was there first.

## Choices a reviewer will question

1. **The lock in A's tests is held until the hook exits, not for 9 seconds.** That is what `firedAfterRow` does. The
   hook outwaits its budget either way; the later events meet the session's mark, not the lock.
2. **A join with no word of how it was made** (an earlier build's) counts as made by counting, as `openWorkflowRun`
   already reads it. A lane placed by its stop's path or by the client's run file is never cleared.
3. **A late launch places a lane only where it is the run's first on record and the lane's one candidate.** Every other
   candidate comes from counting runs that have a launch, so such a candidate was named by a stop.
4. **B reads the launches once more after its write**, for a launch landing beside the stop, in place of a write lock.
5. **`landed` in A:** a replay of a launch already in the store would do nothing and hide the later step's failure.

## What was run

- Whole files, Node 26.15.1, all green: `workflow-outage` and `workflow-placement` (89), `row-integrity` (46),
  `journal-workflows` (64), `journal-workflow-continuity` (110); `feature-guards`, `mutation-table-guard`,
  `upgrade-window-ledger` and `hook-imports` (72); `release-notes-words`.
- Typecheck, lint, release scan with the files staged before each commit; docket lint 235 findings, as on the base.
- Mutants: the 9 new rows of `tests/mutants/r3-launch-kept.json` RED (revert checks of A and B among them), and 38
  earlier rows on the code touched RED. Not run: the other rows `--changed` selects, the whole table, the whole suite,
  the release matrix.
- Bindings, by my own count: hollow 0, half-lit 1 (a launch made by a subagent goes through the same code and has no
  case of its own), vacuous 0, narrowed 1 (the lock's length, choice 1), unlit 0, absent 1 (a launch that no place
  beside the store takes), mirror 0. Two of B's five cases, and A's "already in the store", are at library level with a
  staged moment; the others run the recording through the installed hooks.

## For the owner

**Should a workflow's result wait beside the store too, when the store is busy at its second write?** Example: the
workflow finishes, the prompt's row lands, and a lock is met before the run is closed. Today a gap is written, the run
stays open for good and its subagents may read as live. The replay already knows this event's shape. Against it: the
line beside the result has by then said the journal is unavailable, and D1010's rule stays simpler with one exception
than with two. Recommendation: yes, in beta.7 (item 19f), not in this release. The other notes are worth less and can
stay gaps.
