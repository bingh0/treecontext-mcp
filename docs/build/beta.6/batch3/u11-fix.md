# Unit u11, fix round: the key-lookup clause on a recording, and the review's notes

Branch `b6/u11-fix`. Base: `beta.6/scoping` (u11 is merged into it). Docket range D1766 to D1769, only if a row is
needed. Rules: `docs/build/beta.6/batch2/COMMON.md`, Fixer section, with the Builder's proof rules.

Read first: the brief `docs/build/beta.6/batch3/u11-sentback-leg.md`, the hand-over `docs/build/beta.6/u11-sentback-leg.md`,
the review `docs/build/beta.6/review-u11-sentback-leg.md` and the gate `docs/build/beta.6/gate-batch3-u11-sentback-leg.md`
(section 7).

1. **The key-lookup Then of the first scenario** ("And the key lookup's pointer to the leg's return names that summary
   row, and the leg ended once") is bound today by a copy of the lookup's own SQL (narrowed, mirror). The owner chose
   the recording over a reword ("if you need another recording to settle things, go ahead", 2026-12-03). It now
   exists: `tests/fixtures/claude-code-hooks/2.1.335/sentback-leg-with-checkpoint.ndjson` (README, last paragraph):
   the reviewer writes a checkpoint under the brief's run and key before its first stop, then is sent back. Rebind
   that Then to the real key lookup (`treecontext_query` with `key_lookup`, through the server door), replaying this
   recording through the hooks install wires: its pointer to the leg's return must name the hand-back's summary row.
   The scenario's words stay as ruled. If the Given no longer describes what is replayed (a leg that also wrote a
   checkpoint), keep the scenario's words and say in the binding and hand-over why the checkpoint is setup the Then
   needs; do not reword ruled text. Keep the plain recording's binding for the scenario's other clauses if that is
   the more faithful replay. Revert check: break the hand-back-as-summary fix, see the lookup step go red.
2. **N1**: a further hand-back after the second stop, with no resume between, is held again, and at its stop the
   first-stop cutoff leaves the second stop's summary row as the summary, so a second summary row is written beside
   it. Fix as the review proposes, with a unit test. No recording shows this path; say so.
3. **N2, N3**: one test each for the `reply IS NULL` condition and the "not in a workflow" condition of the leg
   clause in `recordReply`, each with a mutant row in `tests/mutants/u11-sentback-leg.json`, run.

Tests: the shards `tests/journal/shards/journal-legs.test.ts` and `journal-workflow-continuity.test.ts`, the test
files you touch, `tests/legs-and-runs.test.ts`, `tests/feature-guards.test.ts`, typecheck, lint, the mutant rows you
add. One heavy test command at a time.

Append a "Fix round" section to `docs/build/beta.6/u11-sentback-leg.md` on your branch: the binding counts again,
what changed, revert checks, mutants.
