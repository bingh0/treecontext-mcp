# Unit u34-test-debt: tests that pass over a wrong answer, tests that read too early, and a census that skips subagents (audit subjects 2 and 6, the flake record)

Branch `b6/u34-test-debt`. Docket range D1874 to D1876. Base: `beta.6/scoping`.
Rules: `docs/build/beta.6/batch10/COMMON.md` and the files it names. Findings: `6-bindings-verified.md` (2, 3, and the note left
of 4), `6-bindings.md` (notes 5 to 9), `2-capture-verified.md` (3), `docs/flake-record.md` rows 5, 7, 8 and 9.

Nothing under `src/` changes and no scenario's text changes. If a binding made honest shows a defect of the product, do not
fix it: leave the test red on a branch of its own, and say so first in the hand-over.

## Do, one commit each

1. The age an ambiguous id is answered with (6, finding 3): the verified report's two assertions and two mutant rows.
2. The count line asked as the main agent (6, finding 2): the binding the verified report ran (the old lanes in the session
   the main agent cleared from, asked with its session id and call record), its mutant as a row, and the word in the
   changelog's line on it.
3. The bindings' notes: where note 5 to 9 name an assertion that cannot fail or a clause nothing reads, make it able to
   fail if that is a few lines; else write it in the hand-over. The mutation rows note 6 asks for, for the scenarios
   that have none.
4. D1765's stale comment in `features/DOCKET.md` (a comment, not the row).
5. The census reads workflow subagents' transcripts (`scripts/capture-census.ts`), and counts a call in an archived
   session as archived, not lost. A test of the files it finds, from a made folder of the client's shape.
6. Flake rows 7 and 8. Row 7: wait, bounded, for the text as the test waits for the file. Row 8: first show the cause
   (hold the door's write, see the same failure), then fix the test by a bounded wait; if the cause is the door's and not
   the test's, stop and say so. Update both rows.
7. Flake row 9 (`tests/server/install-state.test.ts`, one of eight processes ends with exit code 1): make the test say the process's
   stderr, show the cause under a load of your own making (short, a few seconds), and fix it only if it is the test's. If it is the
   product's wait for the lock, change nothing under `src/`: say it first in the hand-over, with what a developer would see.
8. Flake row 5 (Codex CLI replaced during a suite): show whether a test's own run of the real client can start its self-update
   (its documentation and its configuration key first; never by updating the real global install). If it can, switch that off in the
   throw-away homes the tests give it. If it cannot, say so in the row.

## Proof

- Each changed test red on its mutant and green without it, run three times alone.
- `tests/capture-census.test.ts`, `tests/ticket-door.test.ts`, `tests/sandboxed-workers.test.ts`, `tests/old-lanes.test.ts`,
  `tests/search-aside.test.ts`, `tests/server/export-prefix.test.ts`, the scenarios you rebind by name, the guards.
- Typecheck, lint, the docket lint with the corpus (145 on this base), release-scan, the mutation-table guard.

Hand-over: `docs/build/beta.6/u34-test-debt.md`.
