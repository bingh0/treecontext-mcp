# Unit u15-flake-residue: the two open false reds of 2026-12-03, and a flake record (ruled 2026-12-08)

Branch `b6/u15-flake-residue`. Docket range D1775 to D1777. Base: `beta.6/scoping`.
Rules for builder, reviewer and fixer: `docs/build/beta.6/batch2/COMMON.md` (they hold for this batch unchanged).

Tests only: nothing under `src/` changes. In particular do NOT touch `src/server/server.ts` or
`src/hooks/hook-deadline.ts`: the next units (the reads group) own the first, and no failure seen needs a change to
the second.

The owner ruled on 2026-12-08, in chat ("ok"), on the coordinator's recommendation after an adversarial review of a
wider proposal. The wider proposal (an inventory of every test with a time limit; one install shared between the
continuity scenarios; the clock seam and per-lane timeouts of the notes' S3) was REJECTED: do not build any of it.
A new row is `[V]` citing "the owner's ruling of 2026-12-08, in chat: the coordinator's recommendation".

## What happened

On 2026-12-03 six test results were red with no product bug behind them. They were four causes:

| # | Test | Where | State at the base |
|---|---|---|---|
| 1 | `tests/hooks/hook-deadline.test.ts`, "session-start's snapshot claim is staged within what is left of the connection that read it" (the bound near line 314): waited 1012 ms against 1000 | macOS, CI run 47064386507, attempt 1 | OPEN |
| 2 | `tests/search-aside.test.ts`, "statement preparations for a session search stay constant beside 1,000 unrelated helpers" (near line 937): 42 against 41; the test took 13.9 s where it takes about 1 s | Windows, CI run 47122449917, attempt 1 | OPEN |
| 3 | `tests/workflow-outage.test.ts`, the `afterEach` at vitest's default 10 s hook limit | Windows, CI run 47176806567, both attempts | closed by 732378f (60 s) |
| 4 | `tests/journal/shards/journal-workflow-continuity.test.ts`, the two install scenarios over the local 120 s limit | the local full suite on Linux under Node 24, three times that day; never in CI (600 s there) | closed in practice: about 24 s each alone under Node 26.14.0 (38 to 61 s under Node 24) |

The review's reading of cause 2, from the code and the durations, NOT yet confirmed by forcing it: `server.ts` keeps
the store's schema version for `SCHEMA_CHECK_TTL_MS` (5 s) and reads it again after that, which costs one statement
preparation (`PRAGMA user_version`). The test takes its baseline, registers 1,000 helpers, then measures. When that
takes more than 5 s the measurement holds one more preparation. So a count assertion depends on the wall clock.
Verify this before you build on it: it is the first thing to do.

The review's reading of cause 1: the bound checks a real promise (the wait is bounded: what is left of the
connection, plus one busy slice, plus a margin), and 400 ms of margin is too little on a loaded hosted runner. A test
clock would change what the test proves.

## Build

1. **Cause 2, test side.** First reproduce it: make the stretch between the baseline and the first measurement last
   longer than the TTL (a delay in a probe copy, or a moved clock) and see 42 against 41. If it does not reproduce,
   STOP building item 1, say what you found in the hand-over, and go on with the rest. If it does: make the count
   independent of the TTL, either by holding `Date.now` still over the measured stretch or by leaving the schema
   version's read out of the counted preparations; choose the one that keeps the test's promise whole (a session
   search prepares no more statements beside 1,000 unrelated helpers) and say why. A comment names
   `SCHEMA_CHECK_TTL_MS`. Revert check, the other way round from usual: with the delay, the OLD test is red and the
   NEW test is green; and the new test still goes red when the product really prepares one more statement per search
   (prove it with a probe that adds one, then remove the probe).
2. **Cause 1, test side.** Give the bound a margin for hosted runners in the style of `MOMENT_SLACK_S`
   (`tests/helpers/platform.ts`): the local margin stays as strict as it is today. A comment says what the bound
   guards (a wait with no bound), not the exact oversleep. Look at the other bounds of the same test file: if one has
   the same shape and the same thin margin, give it the same margin and list it; change no other file's limits.
3. **A flake record**, `docs/flake-record.md`: what the record is for (a repeat shows as a pattern), how to add a row,
   and one row per cause above: the test, the system, the CI run id and attempt (or "local full suite"), the class of
   the cause in a few plain words, the state, the commit that closed it. Row 4 carries the two measurements and the
   fallback that was NOT built and waits for the owner's word if the scenarios fail again: fire one recorded event
   per distinct matcher value in place of every recorded event. No home path, host name or account name.
4. **Docket.** One row, `[V]`, touching D1713 and D1720: causes 1 and 2 closed in tests only; the wider inventory, the
   shared install and S3 not built, at the owner's ruling; the rest of u1's list of wall-time bounds stays as listed.
   A tag in `features/DESIGN.md` only if the docket lint asks for one.

No CHANGELOG entry: nothing a developer who installs treecontext sees changes.

Tests: `tests/search-aside.test.ts` and `tests/hooks/hook-deadline.test.ts`, each three times in a row, the third
under load (busy loops on every core for the whole run; u1's hand-over `docs/build/beta.6/u1-timing.md` says how);
`npm run typecheck`, `npm run lint`, `tests/feature-guards.test.ts`, the docket lint (no new finding beyond your
row), `npm run release-scan`. One heavy test command at a time. No mutant row: no `src/` fix.

Hand-over: `docs/build/beta.6/u15-flake-residue.md`.
