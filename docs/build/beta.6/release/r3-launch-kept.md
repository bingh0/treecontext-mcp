# Unit r3-launch-kept: a workflow's launch is never lost between its hook's two writes

Base: 77b0ad76 on `beta.6/scoping`. Branch `b6/r3-launch-kept`. Hand-over: `docs/build/beta.6/r3-launch-kept.md`.

## Where this comes from

The release matrix failed one test on one job, Linux under Node 24.16.0, in three runs of five:
`tests/row-integrity.test.ts`, "best effort at size (D665): every 2.1.328 recording's session writing at once into one
store". It was reproduced locally and diagnosed by a second agent. The diagnosis is in the notes folder
`reassess-2026-12-26/`, outside the repository (read-only for you): `DIAGNOSE-size-race.md`. Read it whole first; it
has the mechanism, the commands, and two fixes tried in a worktree and thrown away. `docs/flake-record.md` row 13 and
item 19f of `docs/beta7-list-2026-12-27.md` say the same in short.

**The fault, in the product, also in `v0.1.0-beta.5`.** A workflow launch's `PostToolUse` hook writes twice: the
call's own row, then, through `openWorkflowRunAt` (`src/hooks/post-tool-door.ts`), the run's open row and the
`workflow_launches` row. Its deadline (the hook's start plus 7 seconds) is set before the journal's code is loaded;
where the load ends past it, the second write gets one try, and a lock held at that instant fails it. The first row
having landed, the event is not kept beside the store: a capture gap is written and the launch is dropped for good.
Its subagents then wait with no run; where the session has a second workflow open they are joined to that one by
counting, and `placeAtStop` ignores their stop's path because the right run has no launch on record. That last case is
against D669: a run is never guessed.

**The owner's word** (2026-12-28, on the choice "fix first, or release with that job red"): "fix first A". It covers
the change of the decision that one test pins (R-3, made under D878's delegation: a launch and its call's row "share
one budget", and what the second write does when the budget is spent).

## What to build, in this order, test first, one commit each

**A. A refused launch is kept beside the store and replayed.** In `openWorkflowRunAt`'s catch: where the event is live
(not a replay) and the error is an outage's (the store could not be written: `OUTAGE_RE`), keep the event beside the
store as the door's events are kept during an outage (`waitAtDoor`, shape `door`: its own row is staged already) and
mark the session's outage, instead of writing the gap. The drain's replay already handles that shape, and the
session's later events wait behind it, so the launch's subagents meet their launch. Any other error keeps today's
gap. Check what else is written after a call's row by the same rule (`noteOnRegistry`: a held reply, a settlement) and
say in the hand-over whether each can be lost the same way; fix only the launch unless one of them is the same two
lines.
- Tests, in `tests/workflow-outage.test.ts`, with its own helper for a lock placed after a row is staged
  (`firedAfterRow`): `two-workflows-at-once` one event at a time through the real hooks, a write lock of 9 seconds
  begun just after line 4's row is staged, and again just after line 7's: every one of the five lanes ends in the
  run the recording names, and no gap row says a run was not opened. And the case that already works (the lock
  begun before the hook): unchanged.
- The test "R-3: a workflow's launch ... share one budget" pins today's gap. Change it to what is now true, keep its
  other assertions, and say exactly what changed in the hand-over. One docket row, `[V]` on the owner's word above,
  that amends the decision; find where R-3 stands in `features/DOCKET.md` (grep `R-3`, and D878's delegated rows) and
  amend by a new row, never by an edit.

**B. A lane's own stop is believed over a join by counting.** In `placeAtStop` (`src/workflow-runs.ts`): where the
stop's transcript path names a run with no launch on record, and the lane stands in a DIFFERENT run by its start or by
a launch's join, clear that run and mark the lane waiting, with the path's run as its candidate; its rows are stamped
anew as for every placement change. A lane whose path agrees with its run, or names no run, is as today.
- Tests, in `tests/workflow-placement.test.ts`: the launch absent and the stop contradicting: the lane waits, reads
  "run not yet known", and its rows lose the wrong run; the launch arriving later places it; a stop that agrees
  changes nothing. D669 `[V]` already rules this; a row only if the words of what waits change.

**C. The size test's rig runs what users run.** `replayEventsAtOnce` (find it in `tests/journal/standins.ts` or the
helper it calls) runs the hooks from TypeScript source, five times slower under Node 24 than the built package.
`tests/hooks/hook-budget-locked.test.ts` already prefers built hooks, through `tests/helpers/built-package.ts`
(`builtPackageRoot()`): follow that pattern for the size test, with the same events, the same barrier and the same
census. Read how that helper gets a build in CI and locally and say so; do not add a build step to the workflow file
without saying it in the hand-over. This lands only with A's tests: alone it would turn the matrix green and hide the
fault.

**D. The record.** The changelog's `0.1.0-beta.6` section: one entry in a user's words (a workflow's subagents are no
longer filed under no run, or under another workflow's, when the journal was busy at the moment the workflow started;
which releases had it). Take the matching bullet out of nowhere it is not: it was never under "Known in this build".
`docs/flake-record.md` row 13: its state, closed, with your commits. `docs/beta7-list-2026-12-27.md` item 19f: what is
done, what is left (a launch can still be lost where its hook is killed or has nowhere to write). `AGENTS.md`: the
entry on `src/workflow-runs.ts` and on the hooks door gain one clause each, true to what you built.

## Proof you owe before the hand-over

- The local recipe that fails 3 of 3 before your change:
  `PATH=<node 24's bin>:$PATH taskset -c 0,1 npx vitest run tests/row-integrity.test.ts -t "best effort at size"`
  (Node 24.24.0 is installed under the user's nvm). With A and B and WITHOUT C it passes, three runs of three: say the
  count of launches refused and kept in each. With C as well: three of three.
- `tests/workflow-outage.test.ts`, `tests/workflow-placement.test.ts`, `tests/row-integrity.test.ts` whole, the
  `journal-workflows` and `journal-workflow-continuity` shards, the feature guards, the mutation-table guard,
  typecheck, lint, release-scan with your files staged, docket lint. Target-only mutants for what you changed, a row
  for each new rule (A: "the refused launch writes a gap again"; B: "the contradicting stop is ignored again").
- Never the whole suite or the whole table: the gate runs those.

## Rules

`docs/build/beta.6/batch13/COMMON.md` and the BUILDER rules it names hold, except its notes folder. No scenario's words
change; if one must, stop and put it under "For the owner". Nothing private in a committed file: no home path, user
name or host name (write `<repo>` and `<home>`). The hand-over: built, left as it is, surprises, choices a reviewer
will question, what was run, "For the owner".
