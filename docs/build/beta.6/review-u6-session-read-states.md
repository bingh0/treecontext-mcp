# Review, round 1: unit u6-session-read-states (beta.6 batch 2)

Branch `b6/u6-session-read-states`, one commit `4d4315b` on `beta.6/scoping`. Read: COMMON.md, the brief, the builder's
hand-over, the whole diff (9 files), D1730, D1731, D1739 and the new D1748, D1749, `sessionReadOf` and `registeredPlaceOf`
in `src/session-ends.ts`.

VERDICT: MERGEABLE WITH NOTES

## What the change does

`src/session-ends.ts:821` moves `registeredPlaceOf(db, sessionId)` into the read's `base`, and takes it out of the
`row.pid == null` branch (`:840`). Every return of a registered session's read spreads `base`, so the place is in every
state: ended, gone, no process on record, live, and the forms of "no end recorded" whose process is gone but not yet
noticed or cannot be checked. The worker client read (`workerClientReadOf`) returns before `base` and has no `registered`
key. That is right, since a worker has no registration of its own. The brief and the ruled row D1739 ("in every state of the
read ... in the same words and under the same key") match the code word for word. Nothing else in the read changed. The only
other change is key order: `registered` now comes before the fork keys. No consumer reads key order: I searched src and
tests for whole-shape asserts on the read and found none.

## Boundary inventory (rung 1)

- Doors touched: the export tool's session read (`FlatStore.sessionRead`, `src/flat-store.ts:2525`, served at
  `src/server/server.ts:2185`). The scenarios reach it through the real hooks, `session-start` and `session-end`.
- Foreign party: the client (Claude Code) and its process. Stand-in: `startSessionClient` / `runTestMadeHook` in
  `tests/journal/standins.ts:1732,1779`. These are hand-written stand-ins that already existed, and they are a real
  process that runs the real hook as its child. The payloads are test-made. Their shape is cited: the `SessionEnd`
  `reason: 'prompt_input_exit'` is a recorded value (`tests/fixtures/claude-code-hooks/events.json` and the 2.1.327 and
  2.1.330 recordings). Git is real: `git init` and `git worktree add`.
- Who enumerated "every state": the owner (D1739 names live, gone, ended and no process on record). The code covers the
  domain by construction, because one `base` is spread by every return. A census of the branches is not needed beyond
  reading `sessionReadOf`, and I read all of it.
- Registry rows: the scenarios make every state with the real hooks and never hand-edit a row. The unit test
  (`tests/session-read-place.test.ts`) makes the ended and gone rows by `UPDATE`. That is acceptable at unit level and the
  hand-over says so.

## Each rung's catch (rung 2, rung 3)

- Census against the foreign system's record: not run. There is no recorded foreign output for `registered`. The words
  come from `placeInWords`, and the Then checks them against the real start's own context line ("This session runs
  <words>;"). That is the right cross-check.
- Mutation: RAN. I applied the u6 mutant row by hand (`...(row.pid == null ? registeredPlaceOf(...) : {})` in `base`):
  - `tests/session-read-place.test.ts`: 2 failed, 2 passed. The two new D1739 tests went red.
  - The continuity scenarios by name: 3 failed (live, gone, ended), 4 passed (the three D1730 examples and D1731).
  - I restored the file with `git checkout`. HEAD is unchanged and the tree is clean.
- Executing the built thing: RAN, on Linux only.
  - `tests/session-read-place.test.ts`: 4 passed.
  - The continuity shard by name (`registered with no client process|is read with where it was registered|holds no
    worktree, branch or checkout`): 7 passed, 97 skipped. These are the three D1730 examples, the three D1739 rows and
    D1731.
  - `tests/session-ends.test.ts` and `tests/feature-guards.test.ts`: 94 passed.
  - `npm run release-scan`: 1287 tracked files clean.
  - `docketry lint features/DOCKET.md --corpus features`, diffed against the base docket on the same corpus: the only new
    findings are the two `[inferred]` marks of D1748 and D1749. The base's two `design-cites-missing` findings were caused
    by the new DESIGN.md cites against the old docket, and they are gone.
- Not run: typecheck and lint (the builder reports them clean, and the diff adds no new types beyond a local union),
  Windows and macOS, the whole continuity shard, and the full mutation table.

## Findings

1. Nit: stale section heading. In `features/journal-workflow-continuity.feature:155` the comment still reads "where a
   session with no client process on record was registered (D1730, D1731, D1739; ...)". The section now covers every
   state.
   - Reproduction: read the line.
   - Fix: change it to "where a session was registered, in every state of its read (D1730, D1731, D1739; ...)".
2. Note: the charter is narrowed (the builder says so). Live, gone and ended are shown in the worktree place only. The
   main-checkout wording and the "holds none" wording in those states are held only by the unit test. I agree that this is
   enough, because one function makes the words. The owner question in the hand-over is the right place for it, and no fix
   is needed.
3. Note: D1749 is a builder reading, marked `[I]` and put under "For the owner". It says two things:
   - The "holds none" words of D1731 follow into every state.
   - A registration that cannot be read carries no `registered`.

   Both keep the earlier behaviour of the one function, so this is the narrowest choice and not a new owner decision. It is
   acceptable.
4. Note: the ended row is not skipped on Windows. It is expected to pass there, because there is no process on record and
   the end event alone makes the state "ended". The step guards the pid assert with `process.platform !== 'win32'`. This is
   unproven until the three-OS matrix runs. Watch it at the merge batch's matrix.

## Other checks

- Owner's choices: the builder decided none beyond the two narrow readings above. Both are marked and recommended.
- Scope: the builder touched only what the brief lists, plus DESIGN.md (the ruled paragraph, which is required) and two
  Windows skips in `tests/journal/shard.ts` (required by the new rows). Nothing outside the brief.
- Private data: none. The unit test's `/private/dir` and `host` are made-up values, and release-scan is clean.
- Mutant rows: row 1 now targets the base (its old `find` no longer exists). The new u6 row is equivalent to the revert
  check. Both catch.
- The hand-over has every section COMMON asks for. "Wrong claims of the notes: not read" is acceptable, because the builder
  built on no claim of the notes.

## Counts (the new bindings)

| Class    | Count |
|----------|-------|
| hollow   | 0     |
| half-lit | 0     |
| vacuous  | 0     |
| narrowed | 1     |
| unlit    | 0     |
| absent   | 0     |
| mirror   | 0     |

The narrowed binding: the charter shows the three new states in a worktree only. Not mirror: the Then compares the read with
the outline's literal words and with the real start's context line, not with a value the step computed.

Probe files: none in the worktree. Scratch output went to the session scratchpad. `git status` is clean and HEAD is
`4d4315b`.
