# Unit u6-session-read-states: the session read names its place in every state (D1739, ruled 2026-12-02)

Branch `b6/u6-session-read-states`. Docket range D1748 to D1749. Base: `beta.6/scoping`.

Spec: docket row D1739 (`[V]`, amends D1730). Batch 1's unit u4 built the place line only in the state with no
client process on record (`src/session-ends.ts` `registeredPlaceOf`, called from the `row.pid == null` branch of
`sessionReadOf`; shared words `placeInWords` in `src/persistence/session-registry.ts`). Its hand-over,
`docs/build/beta.6/u4-session-read.md`, "Tried and rejected" and "For the owner" item 1, says what is left: move the
call into the read's `base` so a session found live, gone or ended says its place too, in the same words and under
the same key (`registered`).

Build: that move; the scenarios of D1730 and D1731 in `features/journal-workflow-continuity.feature` extended (or
an outline added) so each state is shown: live (a real process), gone, ended, and no process on record. Same words,
same key in all four. Nothing else changes in the read. Revert check: put the call back in the one branch, see the
new examples fail. Update `tests/mutants/u4-session-read.json` rows if they target the branch.

Tests: `tests/session-read-place.test.ts`, `tests/session-ends.test.ts`, the continuity scenarios you touch (run by
name: the full continuity shard exceeds the foreground limit under load), `tests/feature-guards.test.ts`.

Hand-over: `docs/build/beta.6/u6-session-read-states.md`.
