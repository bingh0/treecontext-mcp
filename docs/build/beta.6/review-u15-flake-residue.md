# Review of u15-flake-residue, round 1

Branch `b6/u15-flake-residue` at b34264b, against `beta.6/scoping` (4278f73). Reviewer, round 1. The probes were
copies of the test file (`tests/probe-u15-*.test.ts`) and edits under `src/`, each undone with `git checkout`. At the
end `git status` is clean and HEAD has not moved.

VERDICT: FIX FIRST

One finding needs a fix, and it is cheap: the held clock leaves a window in which the count still depends on the
TTL, and the D1775 row says that cannot happen. Everything else holds. The hook-deadline margin works as briefed, the
flake record's rows match CI, and nothing under `src/` changed.

## Boundary inventory (reading only)

- **Doors touched:** none in the product. The unit changes two test files, `tests/helpers/platform.ts`, the docket
  (D1775), a DESIGN.md tag and a new `docs/flake-record.md`. `git diff beta.6/scoping...HEAD -- src` is empty.
- **Foreign parties:**
  - The wall clock (`Date.now`), read by `newerSchema` in `src/server/server.ts:391-406`.
  - SQLite's busy handling behind `src/hooks/hook-deadline.ts`.
  - GitHub Actions: the hosted runners, and the `CI` variable that the margin keys on.
- **Stand-ins:** none added. The held clock is a mock of `Date.now`. Its value is the test's own real clock at a
  chosen moment, so it is cited and nothing is hand-written.
- **"Every/never" domains:**
  - D1775 says the schema re-read "falls in none of them". The builder enumerated the measured searches, but not the
    stretch from the warm-up's own schema read to `heldAt`. See F1.
  - D1775 names "the three bounds … that allowed a bounded wait a 400 ms margin". I enumerated every `toBeLess*` in
    `tests/hooks/hook-deadline.test.ts`. The 400 ms literal appears only in the three bounds that were changed.

## Rungs

1. **Census against the foreign record: ran.** I checked the three runs with gh, read-only.
   - 47064386507, attempt 1: macOS failed. "the claim's staging write waited 1012 ms with 500 ms left: expected 1012
     to be less than 1000". Attempt 2 was green.
   - 47122449917, attempt 1: Windows failed. "expected 42 to be 41" at `tests/search-aside.test.ts:937:19`. The test
     took 13936 ms. Attempt 2 was green. The notes' `matrix-batch3-win.log` agrees (lines 695 and 5676). The same
     file took 360 s on that runner.
   - 47176806567, attempts 1 and 2: Windows failed both times with `HookTimeoutError: Hook timed out in 10000ms` in
     `tests/workflow-outage.test.ts`. 732378f is the 60 s commit, and its message says "under 1 s on Linux".

   Rows 1 to 3 match CI. Row 4's measurements come from the brief and cannot be checked with gh. The 600 s CI limit
   in row 4 matches `vitest.config.ts:37`.

2. **Mutation: ran.** Each result below is against the branch's test, unless the line says otherwise.
   - **Reproduction, old test:** a 5.3 s wait after the baseline. Result: red, `expected 42 to be 41`
     (baseline 41, first 42).
   - **Same wait, new test:** green (41 and 41).
   - **Does the fix exclude more than the schema read?** With no wait, the old and new tests log the same counts:
     baseline 41, first 41, cached 34, after the write 41. The hold leaves out nothing but the TTL's re-read.
   - **Product probe:** in `src/flat-store.ts` `subagentLanes(sessionId)`, exactly one extra `prepare` per session
     search when the registry holds more than 50 rows. Result: red, `expected 43 to be 42`. Also red with the 5.3 s
     wait. A second probe in `hasSubagentLane` (+2 per search) was red too. Both undone.
   - **Clock restored after a failure:** `client.callTool` made to reject once while the clock is held. After the
     reject, `Date.now()` moved past `heldAt` (`restored: true`). The `finally` releases the hold. An `expect` that
     fails outside `query` never runs with the clock held. The defer's `vi.restoreAllMocks()` covers the rest.
   - **A slow warm-up, new test:** a 5.3 s wait between the warm-up and `heldAt = Date.now()`. Result: red,
     `expected 41 to be 42`. F1.
   - **Hook-deadline, unbounded wait:**
     - `openWriteDeadline` made to return null, so the staging write gets a fresh 7 s.
       - Without `CI`: both 500 ms tests red, "waited 7006 ms … expected 7006 to be less than 1000". The bound is
         1000, as strict as at the base.
       - With `CI=1`: both red, "waited 7002 ms … less than 2100".
     - `retryUntil` made to run 5 s past its deadline, with `CI=1`: the two `SLACK_MS` tests were red, "gave up
       after 6502 ms against 1500 ms: … less than or equal to 3100".
     - All probes undone.

3. **Executing the built thing: ran.** `tests/search-aside.test.ts` with `tests/hooks/hook-deadline.test.ts`, one
   run, unloaded: 65 of 65 in 87.6 s. Also run:
   - `npx docketry lint features/DOCKET.md --corpus features`: 134 findings, the same as the base. With the
     DESIGN.md tag removed in a scratch copy, it gives 135 (`D1775 [not-in-design]`), so the tag is the one the lint
     asks for.
   - `npm run release-scan`: clean.

   Not run: the three-times-with-load series (the builder's), typecheck, lint, and feature-guards (the builder's,
   and no TypeScript under `src/` changed).

## Findings

### F1 (FIX FIRST): the count still depends on the TTL when the warm-up is slow, and D1775 says it never does

Location: `tests/search-aside.test.ts:907-909` (`await query()` then `heldAt = Date.now()`), with D1775's "falls in
none of them" (`features/DOCKET.md`, the D1775 row) and the flake record's row 2.

The warm-up's search reads the schema version at the start of its call, on the real clock, so `schemaReadAt` is set
to that moment. `heldAt` is taken after the warm-up returns. If the rest of the warm-up takes 5 s or more, the
baseline search sees `heldAt - schemaReadAt >= SCHEMA_CHECK_TTL_MS` and prepares `PRAGMA user_version` once more. The
measured searches then do not, because the baseline reset `schemaReadAt` to `heldAt`. This is the same flake, now
confined to the warm-up and with its sign flipped.

The warm-up creates the FTS vocabulary table. On the runner that failed, this file took 360 s and this test took
13.9 s, so a 5 s warm-up there is unlikely but possible.

Reproduction: in a copy of the test, put `await new Promise((r) => setTimeout(r, 5300))` between `await query()` (the
warm-up) and `heldAt = Date.now()`. Result: `expected 41 to be 42` (baseline 42, first 41).

Fix: take `heldAt = Date.now()` before the warm-up, so every search runs at one held moment, the warm-up included. The
warm-up's read then sets `schemaReadAt = heldAt`, and no later search can be 5 s past it, however long anything
takes. I checked this in a probe copy. With the same 5.3 s wait after the warm-up, the counts were baseline 41, first
41 (green), and the other counts did not change.

The fix also needs these edits:

- The comment's "held at the moment the warm-up finished".
- D1775's wording "at the moment its warm-up finished" → for example "at one moment taken before its warm-up". Keep
  the `[V]` and the citation.
- The flake record's row 2 ("held at the end of the warm-up").
- The hand-over.

The fixer should re-run the probe: the wait goes after the warm-up, and the test must stay green.

### N1 (note): the hosted margin lets a partly bounded wait through on CI, and only a local run catches it

`tests/helpers/platform.ts:44`. With `CI` set, a staging write may wait up to 2100 ms where it has 500 ms left, and
still pass. A regression that waits, say, 1.5 s behind a connection with 500 ms left (some budget, not what is left)
is green on CI and red locally (the bound there is still 1000). This is what the brief asked for: the local margin is
unchanged, and an unbounded wait (7 s) fails on both. It is not a defect. It is written here so the matrix is not read
as proof of "what is left" on its own. No change asked.

### N2 (nit): the hand-over's list of bounds left unchanged misses one

`docs/build/beta.6/u15-flake-residue.md`, "Questioned choices". It lists lines 81, 103 and 513 and `DEADLINE_MS * 3`,
but not `tests/hooks/hook-deadline.test.ts:460` (`1000 + HOOK_BUSY_SLICE_MS`, a guard's read that lands after a
release).

I agree with leaving every one of them alone:

- `SCHEDULER_MS` guards a 2x oversleep (about 1200 ms), which a 1500 ms margin would let through.
- Line 460's bound is the narrowed deadline itself, not a deadline plus margin.

Fix: add line 460 to the list, with its shape, in one line.

## Other checks

- **Owner's choices:** none taken. The 1500 ms value is a test tolerance, and the hand-over says so.
- **Brief, word for word:**
  - Items 1 to 4 are present.
  - The D1775 row is `[V]`, touches D1713 and D1720, and cites "the owner's ruling of 2026-12-08, in chat: the
    coordinator's recommendation".
  - The wider inventory, the shared install and S3 are not built.
  - No CHANGELOG entry.
  - `src/server/server.ts` and `src/hooks/hook-deadline.ts` are untouched.
  - The comment names `SCHEMA_CHECK_TTL_MS`.
  - The platform comment says what the bound guards: "a wait that has no bound at all".
- **Private identifiers:** none in the committed files. `release-scan` is clean.
- **Outside the brief:** nothing.

## Counts (changed bindings; no new binding)

hollow 0 / half-lit 0 / vacuous 0 / narrowed 0 / unlit 0 / absent 0 / mirror 0.

- **Not narrowed, search-aside:** the count is the same as before (41) and still red on one extra prepare per
  search.
- **Not narrowed, hook-deadline:** the local bound is unchanged, and an unbounded wait still fails on CI (N1).
- **F1:** a residual dependence on the wall clock, not a hollowing.

VERDICT: FIX FIRST
