# beta.6 unit u1-timing: tests that do not depend on the machine's load (D1713, D1720)

Branch `b6/u1-timing`, from `beta.6/scoping`. Tests only: nothing under `src/` changed. Two commits: the builder's,
and the fixer's after the review. The brief, the scout's map, the builder's report and the review are in the prep
folder.

## What the unit set out to do

D1713 says a test must not fail because the machine is busy. The brief asked, tests only:

1. Tests that name a moment freeze the hook clock (`TC_HOOK_CLOCK_FROZEN`, `tests/helpers/hook-clock.mjs`), so the
   store holds exactly the moment given, and those assertions lose their slack.
2. One shared `MOMENT_SLACK_S` (`tests/helpers/platform.ts`). Where slack stays, a comment at the site says why.
3. `tests/session-start-outage.test.ts`: the stand-in client writes to a temporary file and renames it.
4. Fixed boot sleeps become a ready signal, where the change is local.
5. Wall-time bounds that only say "not much slower" stay, and are listed.

Not allowed: a clock seam in `src/hooks`, a change to `testTimeout`, a weaker assertion.

## What was built, by file

- `tests/helpers/hook-clock.mjs`: the comment now says which tests freeze the clock and which run it.
- `tests/helpers/platform.ts`: one `MOMENT_SLACK_S`, 1 s on a developer's machine and 8 s on CI.
- `tests/helpers/barrier.ts` (new): a ready/go barrier through files. Used by `tests/legs-and-runs.test.ts` and
  `tests/persistence/concurrent-open.test.ts`, and by their children (`checkpoint-writer`, `run-opener`,
  `concurrent-opener`). Each child writes `ready-<who>`, then waits for `go`. The guard against a hang is 120 s.
- Frozen clock and exact moments (`toBe`, no slack, no `Math.floor`):
  - `clockAt` in `journal-workflow-continuity-ends.steps.ts` (exported, so it covers fx8, fx9, fx13, fx13-clear,
    fx14, fx15, fx18 and run-by), `journal-forks.steps.ts`, `journal-workflow-continuity-close.steps.ts`,
    `journal-workflow-reading.steps.ts` (two sites), `tests/forks-recordings.test.ts`.
  - `tests/post-compact-hook.test.ts`, `tests/agent-subagent-across-clear.test.ts`,
    `tests/agent-tool-handback-return.test.ts` (its private 2 s `held()` tolerance is gone).
  - Fixer: `journal-workflows.steps.ts` (the "event time apart from stored time" step, and the two
    `Math.floor` sites in the rebuild check), `journal-workflows-fx9.steps.ts` (`replayClocked`, the r9 replay,
    the silent-leg step and its three floors), `journal-workflows-fx13-text.steps.ts` (the killed-reviewer replay
    and its floor).
- Running clock kept, with the shared slack and a comment at the site, because a hook meets a locked store there:
  `journal-workflow-outage.steps.ts` (its private slack copy is gone; it imports the shared one) and
  `tests/run-by-pass.test.ts`, both hooks-against-a-held-store cases. Both assert the moment as at least the moment
  given and less than the moment given plus `MOMENT_SLACK_S`.
- Running clock kept, no moment asserted: `forks-recordings.test.ts` R-4 (an outage, `runningClockAt`) and
  `tests/stop-across-clear.test.ts`.
- `tests/session-start-outage.test.ts`: the stand-in client writes `.tmp` and renames it.
- `features/DOCKET.md`: D1720 `[I]`. `features/DESIGN.md`: a `[ruled: D1720]` tag next to D1713's.

## Tried and rejected

- Freezing the clock everywhere, as the scout advised (also in run-by-pass and `session-start-outage.test.ts:101`).
  A hook's deadline (`src/hooks/hook-deadline.ts`, and the budget in `src/hooks/shared.ts`) is read from `Date.now`.
  A frozen clock never reaches it, so a hook on a locked store waits as long as the lock is held. The builder saw
  forks-recordings R-4 hang ("hook user-prompt-submit for line 19 exited null").
- The builder froze run-by-pass's "released inside the budget" case. It passed, but proved less: see F1 below.
- Narrowing fx8's `+1.5` windows: they are absence checks, so narrowing them would loosen them.
- A deadline-clock seam in `src/` would remove all remaining slack. The brief excluded it.

## What surprised us

- The frozen-clock hang above.
- Hidden tolerances that the scout did not list: `Math.floor` on moments, `toBeCloseTo`, a private 2 s `held()`.
  Several `Math.floor` sites ran on a running clock, so a load of more than a second would have moved the moment
  to the next second.
- With no load, the running clock reads 0.25 to 0.29 s after the moment given.

## The review's findings and what became of each

- F1 (FIX FIRST, narrowed): run-by-pass "a store released inside the hooks' budget" froze the clock, so a hook
  waited for any release, whatever its budget. Fixed: the clock runs in both held-store cases, and the moment is
  asserted as `>= given` and `< given + MOMENT_SLACK_S`. Proved with the reviewer's reproduction:
  `HOOK_DB_TIMEOUT_MS = 1000` in `src/hooks/shared.ts` makes the test fail (`expected [1, 1, 0, 0, 2] to deeply
  equal [1, 1, 0, 0, 0]`). `src/` was then restored; `git diff src` is empty. The held-past case's bound also went
  from 5 s to the shared slack, which is stricter.
- F2 (FIX FIRST, no builder report): the harness kept the builder from writing the file; the builder returned the
  report as text, and it is saved in the prep folder. This hand-over carries its content, including the residual
  list (brief item 5).
- F3 (unreported residue):
  - `journal-workflows.steps.ts` floors (rebuild check, two sites): made exact; the clock was already frozen.
  - `journal-workflows.steps.ts` "event time apart from stored time" (the review listed it as frozen; it ran the
    clock): frozen, and made exact.
  - Found by the fixer, same class: `journal-workflows-fx9.steps.ts` (three floors) and
    `journal-workflows-fx13-text.steps.ts` (one floor) ran the clock. Frozen, and made exact. No locked store there.
  - `tests/session-start-outage.test.ts:100-101` (`started_at < t0 + 15`): stays. The store is locked, and the
    session start is stamped by the hook's own wall clock, not the hook clock.
  - `tests/hooks/held-events.test.ts:86-87`: stays. Both bounds are measured around the same run, so load does not
    break it.
  - `tests/stop-across-clear.test.ts:64`: stays. It runs the clock and asserts no moment.
- F4 (wording): `hook-clock.mjs` said every test that names a moment freezes the clock. It now names the tests
  that run the clock. D1720's text ("runs on only where a hook meets a locked store") is true after F1; its `#`
  comment now names those tests and the F1 fix.

## Tests run and results

- Builder: 10 test files (156 tests) and the shards forks, workflow-continuity and workflow-reading (185 tests),
  three times; the third time under 16 busy loops, load average 20 to 24. All green. Revert check: removing the
  freeze from the ends `clockAt` failed 10 tests. Mutation rows D610 x3, D524, D1640 x2: 6 red, 0 survivors.
- Reviewer: the same files and shards, green; one run under load.
- Fixer:
  - `tests/run-by-pass.test.ts`: whole file 24/24; the two budget cases three times, once under 16 busy loops
    (load average up to about 19). The F1 reproduction: red with the mutant, green restored.
  - `tests/journal/shards/journal-workflows.test.ts`: whole shard 64/64 once; the 6 touched scenarios plus the
    legs shard's "silent leg" scenario three times, once under the same load.
  - `npm run typecheck`: held at 0. `npm run lint`: exit 0. `tests/feature-guards.test.ts`: 20/20.
  - `npx docketry lint`: the same findings before and after the fixer's changes.
- No full suite was run (the batch's rule).

## Not done (residual)

- Upper wall-time bounds, left as the brief said: subagent-endings:153,597; worker-starts-review:302;
  project-root-shape:90,105; packet-client-envelope-turns:353; field-check:573,666; idle-compaction:269;
  install-state:127; bindings-files:256; codex-install-shapes:201,248; failed-refused-calls:233,239;
  run-by-pass:111,327,598; user-prompt-notification-gap:65; journal-reorientation.steps:995;
  store-bindings.steps:416; the hook-budget family (hook-deadline, hook-budget-locked, hook-store-budget,
  codex-turns:342, ticket-door, workflow-outage:505/545/556, session-start-outage:429).
- `ticket-door:463-465`: a 200 ms sleep that may stand for the leader's process group being set up; its shell
  scripts need reading first.
- Sleeps that only keep moments apart: workflow-run-imported-relist, field-check:464, journal-capture.steps,
  session-identity, query-window-default, agy-capture, as-is-capture-drain.
- `journal-workflows-fx9.steps.ts:575-576`: ages compared with the lookup's real time, within 60 s. Left: the
  bound is wide and is not about the hook's moment.
- No revert check for the rename (item 3) or the barrier (item 4): they fix races that a revert does not make
  fail on demand.
- No new mutation-table row: no `src/` fix.

## Choices a later reviewer may question

- The held-store cases in run-by-pass now allow 1 s locally (8 s on CI), where they allowed 5 s. This is stricter,
  and the running clock reads about 0.3 s late at rest. Under 16 busy loops they passed. If a slow machine fails
  them, the shared value is the place to change, not the site.
- Running the clock in the held-store cases means their moment has slack. Freezing it would make the budget
  untestable (F1). Only a clock seam in `src/` removes both problems.
- The fixer froze more sites than the review listed (fx9, fx13-text, the event-time step). They are the brief's
  item 1 in the same class, and no locked store is involved; each scenario was run three times, once under load.

## For the owner

1. Accept the frozen clock as what "the moment the hook received it" means in tests (D1720 `[I]`). Recommend: yes.
2. Accept the running clock plus the shared slack where a hook meets a locked store. A deadline-clock seam in
   `src/hooks` would remove the slack; it was outside this unit. Recommend: accept now; consider the seam only if
   a matrix run fails on one of these sites.
3. `MOMENT_SLACK_S` is 1 s locally, 8 s on CI. Recommend: keep, and watch the outage scenarios and run-by-pass's
   held-store cases in the next three-OS matrix run.
4. The wall-time bounds and sleeps in "Not done": a later unit, or leave them. Recommend: a small later unit for
   the ticket-door sleep only; leave the rest, since they say "not much slower" and have not failed.
