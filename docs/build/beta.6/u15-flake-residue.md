# beta.6 unit u15-flake-residue: hand-over

Branch `b6/u15-flake-residue`, from `beta.6/scoping` (4278f73). Tests and documents only: nothing under `src/` changed
(a probe edit of `src/flat-store.ts` was made for one revert check and undone; `git diff` shows none).

## Built

- Cause 2 (`tests/search-aside.test.ts`, the "statement preparations for a session search" test, `query` helper and
  the `heldAt` line before the warm-up; see Fix round): each search runs with `Date.now` held at one moment
  (`vi.spyOn(Date, 'now').mockReturnValue(heldAt)`, restored after the call). A comment names `SCHEMA_CHECK_TTL_MS`.
  Reproduced first: a real 5.3 s wait between baseline and the first measurement gave `expected 42 to be 41` (line
  938 of the old file). The review's reading was right: no wrong claim.
- Cause 1 (`tests/hooks/hook-deadline.test.ts`): `HOOK_WAIT_MARGIN_MS` in `tests/helpers/platform.ts` (400 locally,
  1500 where `CI` is set), replacing the literal 400 in three bounds: the staging write behind an open connection
  (line 288), the snapshot claim's (the failing one, 315), and `SLACK_MS` of the real-store describe (358). The comment
  says the bound guards a wait with no bound.
- `docs/flake-record.md`: purpose, how to add a row, four rows. Row 4 carries the two measurements and the unbuilt
  fallback.
- D1775 `[V]` (last row of `features/DOCKET.md`), touching D1713 and D1720; a tag `[ruled: D1775]` in
  `features/DESIGN.md` (the docket lint asked for it).

## Chosen and why

Holding the clock inside each search, rather than over the whole stretch or leaving the schema read out of the count:
the test's promise (a search prepares no more statements beside 1,000 helpers) stays whole, because every statement
the search prepares is still counted, and the inserts and registry writes keep the real clock. Leaving the schema
read out would need the test to tell that statement apart by its text, which hides a real regression of that shape.

## Rejected / surprised

- Moving the clock with a mock (`Date.now` plus 6 s) reproduced it too, but a second `vi.spyOn(Date,'now')` over it
  would be undone by `mockRestore`; I used a real 5.3 s wait for the revert checks.
- My first product probe (one extra `prepare` per `searchAside`) did not go red: it ran in the baseline too (a
  constant), and `searchAside` is only reached on a cut. The working probe adds one prepare in `hasSubagentLanes` only
  when the registry holds more than 50 rows.

## Questioned choices

- 1500 ms on CI: a judgment (about 1.5 s on top of the 500 ms plus slice), still far from the 7 s a bound-less wait
  gives. Not an owner's choice.
- Left unchanged: the `SCHEDULER_MS = 150` bounds (lines 81, 103) and the `+ 1000` bound of the `writeStaging` case
  (line 513): they have a different shape (their comment says same on every OS; the other is already 1 s wide). Also
  `toBeLessThan(DEADLINE_MS * 3)`.
- The D1775 row uses backticks for literals, since braces need spread lines.

## Tests run

- `tests/search-aside.test.ts` with `tests/hooks/hook-deadline.test.ts`: 65 of 65, three times, the third under 16
  busy loops (load average 15).
- Revert checks: old test with the 5.3 s wait red (42 against 41); new test with the wait green; new test with the
  probe in `hasSubagentLanes` red (43 against 42); probe removed.
- `npm run typecheck` (ratchet held), `npm run lint` (no output of findings), `tests/feature-guards.test.ts` 20 of 20,
  docket lint (`--strict --corpus features`): 134 findings before and after, none new, `npm run release-scan` clean.
- Not run: full suite, mutants (no `src/` fix).

## Not done

The wider inventory, the shared install, the clock seam of S3 (rejected by the owner's ruling). No CHANGELOG entry.

## For the owner

Nothing open. If the continuity scenarios fail again, the fallback in the flake record's row 4 waits for your word.

Counts for new bindings (none added): hollow 0 / half-lit 0 / vacuous 0 / narrowed 0 / unlit 0 / absent 0 / mirror 0.

## Fix round

Review: `docs/build/beta.6/review-u15-flake-residue.md` (FIX FIRST, F1; N1 no change; N2 a nit).

- F1 fixed: `heldAt = Date.now()` is now taken before the warm-up and the warm-up runs on the held clock too
  (`tests/search-aside.test.ts`, the comment rewritten; `query` always holds). A slow warm-up can no longer put the
  schema re-read into a later search. D1775's wording ("at one moment taken before its warm-up") and the flake
  record's row 2 follow.
- N2 fixed: also left unchanged, `tests/hooks/hook-deadline.test.ts:460` (`1000 + HOOK_BUSY_SLICE_MS`), a guard's read
  that lands after a release; its bound is the narrowed deadline itself, not a deadline plus margin.
- N1: no change, as the review says (the brief asked for it).
- Probe: a 5.3 s wait after the warm-up, before the baseline: green (was red, 41 against 42). Then the two test files: 65 of 65; typecheck held; docket lint 134 (unchanged); release-scan clean.
