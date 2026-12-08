# Review of u15-flake-residue, round 2

Branch `b6/u15-flake-residue` at cbca84d, against `beta.6/scoping` (4278f73). Reviewer, round 2.

The probes were copies of the old and new test (`tests/probe-u15r2-*.test.ts`) and one-line edits under `src/`. Each
`src/` edit was undone with `git checkout`, and the probe files were deleted. At the end `git status` is clean and
HEAD has not moved.

VERDICT: MERGEABLE WITH NOTES

F1 is fixed. N2 is fixed. N1 needed no change, and none was made. Neither changed test lets through a regression the
old test caught. The two notes below are cosmetic, and neither needs a fix round.

## Round 1's findings

- **F1, fixed.** `heldAt = Date.now()` is now taken before the warm-up (`tests/search-aside.test.ts:901`). Every
  search runs at that one moment, the warm-up included. The wording that followed it was fixed too:
  - D1775 says "at one moment taken before its warm-up".
  - The flake record's row 2 says the same.
  - The comment no longer says "the moment the warm-up finished".
- **N1, no change.** This is right: the brief asked for the hosted margin.
- **N2, fixed.** The hand-over's fix-round section lists line 460 and its shape.

## The first question: what could the changed tests now let through?

### search-aside

The only change is that `Date.now` is held during each `treecontext_query` call. In a normal run the old test also
saw the clock stand nearly still: the whole test takes about 1 s. So the hold changes nothing unless a stretch of the
test passes a time threshold. The only such threshold on the search path is the schema TTL. I measured this instead
of arguing it. Each probe below recorded, for every measured search, the SQL text of each `prepare` call.

- **No wait, old test against new test.** The counts are the same: baseline 41, first 41, cached 34, after the
  write 41. The prepared SQL, as multisets, is the same in all four measured searches. The hold leaves out no
  preparation.
- **Old test, a 5.3 s wait after the baseline.** Red: `expected 42 to be 41`. Against the run with no wait, the only
  difference is one `PRAGMA user_version`, in the first measurement. This confirms the cause, and it shows that the
  only statement that depends on the clock is the schema version's read.
- **New test, three 5.3 s waits.** The waits were after the warm-up, after the baseline, and between the cached
  repeat and the write. Green, with counts 41, 41, 34 and 41, and the SQL the same as in the run with no wait. The
  measured stretch crossed the TTL three times, and the count did not move.
- **Product probe, one more `prepare` per session search beside many helpers.** In `src/flat-store.ts`
  `subagentLanes(sessionId)`, when `session_registry` holds more than 50 rows, it prepares one more statement. The
  results:
  - No wait: red, `expected 43 to be 42`.
  - The three 5.3 s waits: red, the same message.
  - The real test file: red, the same message.

  The probe was undone.
- **One extra `prepare` on every search, whatever the helpers.** I did not run this. Both tests read it the same
  way: it is in the baseline too, so the count stays constant. The test's promise is "no more beside 1,000
  helpers", not "no more than 41", so this is not a loss.
- **Is the frozen clock restored when the test fails?** This failure was deliberate. `client.callTool` was made to
  reject inside the held `query`, and the test failed with `probe reject`. Right after the reject, inside the same
  test, `vi.isMockFunction(Date.now)` was `false`, and the clock moved 31 ms across a 30 ms sleep. The next test in
  the file found a real clock as well. The `try`/`finally` around each call releases the hold. The `expect`s all run
  outside `query`, so a failed assertion never runs with the clock held. If a call hangs past the test's timeout,
  the defer's `vi.restoreAllMocks()` covers it.

The hold also covers any other `Date.now` read inside a search, such as the sweeps gated by
`STRANDED_SWEEP_EVERY_SECS`. Nothing is lost here. In the old test such a gate would also stay shut, because 1 s
passes between searches, and the SQL comparison above shows no such statement in any measured search.

### hook-deadline

- **The local margin is as strict as before.** `CI` was unset. `HOOK_WAIT_MARGIN_MS` is 400 there, and the bounds
  are 1000 (500 + 100 + 400) and `DEADLINE_MS + SLACK_MS` = 2000. The base has the same values.
- **The hosted margin still bounds the wait.** Two probes, each run with and without `CI=1`:
  - **`openWriteDeadline` returns null.** The staging write then gets a fresh 7 s. Both "500 ms left" tests were red
    in both runs.
    - Local: "waited 7005 ms … less than 1000".
    - `CI=1`: "waited 7006 ms … less than 2100".
    - The floor test is red too: `expected 7000 to be less than or equal to 2000`. That bound did not change.
  - **`setBusy` is a no-op.** The connection's 10 s `busy_timeout` then stands, an unbounded wait in practice.
    - Local: red, "gave up after 10032 ms … less than or equal to 2000".
    - `CI=1`: red, "10030 ms … less than or equal to 3100".

  Both probes were undone.
- **No other limit moved.** The test file's diff has three changes, at lines 288, 315 and 358, plus the import.
  `HOOK_WAIT_MARGIN_MS` is used nowhere else (grep over `src` and `tests`). `platform.ts` only gained the constant.
  The other bounds keep their values: lines 82, 104, 156, 256, 265, 388 (`DEADLINE_MS * 3` does not use
  `SLACK_MS`), 460, 480, 486 and 513.

## Boundary inventory (reading only)

The same as round 1. Nothing in the product is touched. The foreign parties are:

- the wall clock read by `newerSchema` (`src/server/server.ts:391-406`; also line 422, which is on the error path
  and not reached here);
- SQLite's busy handling;
- the `CI` variable of GitHub Actions.

No stand-in was added. The "every/never" in D1775 ("falls in none of them") now holds for every search. Each one,
the warm-up included, reads the clock as `heldAt`. Writes between searches go straight to `store` and `db`, never
through the server, so nothing moves the server's `schemaReadAt` past `heldAt`.

## Rungs

1. **Census against the foreign record: ran** (`gh run view`, read-only, with `--log-failed` per attempt).
   - 47064386507, attempt 1: macOS failed. "the claim's staging write waited 1012 ms with 500 ms left: expected
     1012 to be less than 1000". The run ended green on attempt 2.
   - 47122449917, attempt 1: Windows failed. "expected 42 to be 41". The notes' `matrix-batch3-win.log` gives 13936
     ms for the test (line 695) and `search-aside.test.ts:937:19` (line 5684). The run ended green on attempt 2.
   - 47176806567: Windows failed on both attempts with `HookTimeoutError: Hook timed out in 10000ms` in
     `tests/workflow-outage.test.ts`. 732378f is the 60 s commit and is in the base.

   Rows 1 to 3 match. Row 4 cannot be checked with gh, and its 600 s CI limit matches `vitest.config.ts:37`.
2. **Mutation: ran.** See above:
   - the TTL crossed in the old test (red) and in the new test (green);
   - the product prepares one more statement (red, with and without the waits);
   - two unbounded hook waits (red, with and without `CI`);
   - the clock restored after a failure.
3. **Executing the built thing: ran.**
   - `tests/search-aside.test.ts` with `tests/hooks/hook-deadline.test.ts`, one run without load: 65 of 65 in 88 s.
   - `npm run typecheck`: the ratchet held.
   - `npm run lint`: no findings.
   - `npx docketry lint features/DOCKET.md --strict --corpus features`: 134 findings, none naming D1775. This is the
     same as the base.
   - `npm run release-scan`: 1355 files clean.

   Not run: the series of three runs, one under load (the builder's), and `tests/feature-guards.test.ts`. No
   feature file or binding changed.

## Other checks

- **`src/`:** `git diff beta.6/scoping...HEAD -- src` is empty.
- **The brief, word for word:**
  - Items 1 to 4 are present, and nothing outside them was built.
  - D1775 is `[V]`, touches D1713 and D1720, and cites the owner's ruling of 2026-12-08 in the brief's words.
  - The comment names `SCHEMA_CHECK_TTL_MS`.
  - There is no CHANGELOG entry.
- **Owner's choices:** none taken.
- **Private identifiers:** none. `release-scan` is clean, and the diff holds no home path, host name or account
  name.

## Notes (no fix round needed)

### n1 (nit): the comment's rewrite is not rewrapped

`tests/search-aside.test.ts:898-899`: two lines of the rewritten comment run to about 130 and 160 characters, while
the lines around them wrap at 120. The file already has many longer lines, and lint does not complain. Fix if
touched again: rewrap the comment.

### n2 (nit): an optional chain that is never needed

`tests/search-aside.test.ts:904`: in `hold?.mockRestore()`, `vi.spyOn` always returns a spy. Fix if touched again:
`hold.mockRestore()`.

## Counts (changed bindings; no new binding)

hollow 0 / half-lit 0 / vacuous 0 / narrowed 0 / unlit 0 / absent 0 / mirror 0.

- **Not narrowed, search-aside:** the same prepared SQL as the old test in a fast run, and still red on one more
  prepare per search beside the helpers.
- **Not narrowed, hook-deadline, locally:** the bounds are unchanged.
- **Not narrowed, hook-deadline, on CI:** wider by 1100 ms, as briefed. Waits of 7 s and 10 s still fail.

VERDICT: MERGEABLE WITH NOTES
