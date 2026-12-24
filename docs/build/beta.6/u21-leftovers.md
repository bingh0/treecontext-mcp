# u21-leftovers: stale mutant rows and a guard, two tests u17 left, the docket's text

Branch `b6/u21-leftovers`, from `beta.6/scoping`. No scenario, no migration. One line under `src/`.

## 1. The mutation table

**Count:** 13 stale rows of 1276 at the base, over every file of `tests/mutants/`. Batch 5's merge added none
beyond the reviews' 13 (fx14-return 5, fx17-config 3, fx18-reading 2, fx19-words 2, fx3-readers 1).
**After:** 0 stale of 1277 (12 re-aimed, 1 removed, 2 added in part 2), and the guard holds it at 0.

**Guard:** `tests/mutation-table-guard.test.ts`, a file of its own. It applies the runner's rule
(`source.split(find).length - 1 === 1`, scripts/mutation-check.mjs) and that the source and target files exist. It
was run red on the 13 before any row was touched, then green. It takes under a second. It does not check that a
row's `filter` matches a test; the runner reports that as UNCLEAR.

`AGENTS.md` says in one sentence that a stale row fails it.

### The rows, each run by name (control / mutant seconds)

| row | where the code went, and the new mutation | result |
| --- | --- | --- |
| fx14 D1360 [1] | the after-stop clause now sits inside `((ended IS NULL AND (...)) legAfterStop)`; `AND 0` in the clause, so the bound parameter stays | RED, 3.9 / 2.9 |
| fx14 D1360 [6] | same text, other target | RED, 3.7 / 3.3 |
| fx14 D1360 [8] | `const cols = handback ? tableCols : null` -> `tableCols` | RED, 3.5 / 3.6 |
| fx14 D1360 [9] | `workflow_run IS NULL` moved into `ofNoWorkflow`; the plain clause is given only `COALESCE(workflow_wait, 0) = 0` | RED, (control of [8]) / 3.6 |
| fx14 D1360 [10] | `handback ? registryColumns(db) : null` | RED, 1.0 / 1.1 |
| fx17 D1440, a linked settings.json | the read became `isLink = lstatSync(...)`; taking it out still replaces the link | RED, 2.5 / 1.4 |
| fx17 D1440 fix R3 | the `else if` became an `if` (D1741 took the branch before it) | RED, 1.1 / 1.4 |
| fx18 reading:110, two rows | u11 split the line in two; anchored on the "before its own stop" variant, which the scenario reads | RED, 7.8 / 6.8 and 7.0 |
| fx19 A2-1, the fence cites no row | D1765 moved the entry to Roads not taken; the mutation takes D1583 out of that entry | RED, 1.0 / 0.7 |
| fx19 D1581, the old Deferred entry back | anchored on another Deferred entry's first line | RED, 0.7 / 0.7 |
| C F-11, leg pointer | see below | RED, 3.6 / 3.7 |

**Removed:** `fx17 D1440: install leaves the earlier install's block in ~/.claude though nothing reads it`. It
disabled a branch that took treecontext's hooks out of `~/.claude/settings.json`. D1741 reversed that: install never
takes them out, so what the mutation did is now the ruled behaviour. The new behaviour is held by the two
`u5-install-links D1741` rows. Nothing is left for the old row to hold.

**C F-11, the one choice to look at.** Re-aimed literally (`let reg = sessionId`), the row SURVIVED. u11 added a
second route after the row was written: `stoppedRegistrationAlongChain` (D1765) finds the stopped leg along the
`/clear` chain, and the leg of the C F-11 test has stopped by the time its return is read. The row's name says
"reads the event's session's row only", so it now takes out both reads, and is RED. The first read alone is held by
no test in the six files that exercise the pointer (`workflow-result-line-hook`, `leg-pointer-states`,
`agent-tool-handback-return`, `agent-message-pointer`, `forks-followups`, `hooks-door`: 132 passed with it removed).
It matters only for a carried leg that has not stopped when its report arrives. The design-tier and charter shards
were not run against that probe.

## 2. Two clauses of D1781 (review of u17, round 2, notes 1 and 2)

- Two cases at the end of `tests/old-lanes.test.ts`: a stamped subagent before the first stamped session does not
  move the boundary; a staged row older than the boundary is not work seen since.
- Two rows in `tests/mutants/u17-old-lanes.json`, both RED (1.5 / 1.8 s and 1.6 / 1.6 s). These are the revert
  checks: each mutant takes out the clause and the new case fails.
- `src/subagent-endings.ts`, `beforeBeta5Of`: `tree_id IN (SELECT tree_id FROM trees) AND` in the read for work
  seen since. `EXPLAIN QUERY PLAN` on a freshly migrated, empty store, two sessions:
  - before: `SCAN nodes | USE TEMP B-TREE FOR DISTINCT`
  - after: `SEARCH nodes USING INDEX idx_nodes_session_key (tree_id=? AND session_key=? AND created_at>?) | USING
    ROWID SEARCH ON TABLE trees FOR IN-OPERATOR | USE TEMP B-TREE FOR DISTINCT`
- The review reported the "before" plan as `SCAN nodes USING INDEX idx_nodes_session_key`, on a copy of a real
  store; on an empty store no index is named. Both are a scan. Not timed here.
- `tests/search-aside.test.ts` passes unchanged: the line adds no statement.

## 3. The docket's text

| row | tag | what |
| --- | --- | --- |
| D1797 | I | D595's probe is made; nothing beyond D650 |
| D1798 | I | the server's notice at exit is not built in beta.6; the correction of D1464's "no beacon" premise |
| D1799 | I | D598: answers in, a defect, design in beta.6 |
| D1800 | V | the beta.6 direction on Codex CLI and Antigravity CLI |
| D1801 | I | agy refuses a fourth field (D1712's item) |
| D1802 | I | the import's strict arguments against real clients (D1714's item) |
| D1803 | V | worker skills not released with beta.6, scoped first; amends D1734 |

- **D1733 and D1800:** D1733 holds the evaluation and no promise of a raise. It says nothing of building what the
  recordings find, or of what stays deferred meanwhile. So the row adds something and was written.
- **Left out:** the D1583 pointer (closed by u11, D1765).
- **Fence:** the compaction entry, the Windows entry, the Codex/Antigravity entry and the Declined entry for an
  unregistered run. `features/DESIGN.md` gained one paragraph tagging the seven rows.
- **Lint** (`docketry lint features/DOCKET.md --corpus features`): 139 findings before, 143 after. Five new
  `[inferred]` findings, one per `[I]` row; one older finding gone (D1734 now has a design tag).
- **Tried and rejected:** `amends` headers on D1797 to D1802. An `[I]` row that amends a ruled row is a lint
  finding of its own, and amending a fence-deferred row (D595, D598, D618) un-fences it, which broke the fence
  entries and a ledger row. Only D1803 amends, as the brief says. The others name their rows in `touches`.

## What a reviewer is likely to question

- **[I] on D1797 to D1799.** The notes' items behind them (recs-smalls, Part 1 items 4, 8, 9) were accepted on
  2026-12-02. The brief names only item 3 as ruled, so the rest are `[I]` with the acceptance in the comment.
- **Two reopening conditions are mine.** The compaction entry: "when a user reports a need for more" (its old
  condition is met). The Windows entry: "to the build when that design is put to the owner and accepted".
- **The Declined entry** keeps its old sentence "Reopens in beta.6 when that design is attacked and holds" and adds
  a dated sentence after it that supersedes it, rather than rewriting text a test and a mutant row quote.
- **D1801's words.** The brief says agy refuses "before any hook or server sees it". The recording shows no
  `PostToolUse` and nothing at the server; the transcript, which the hooks do read, holds the refused arguments.
  The row says only what was observed. It is one refused call.

## Claims of the notes and brief checked

- recs-smalls A9 (the prompt hook writes a beacon where none is): true in the source today.
- The brief's 13 stale rows: true.
- The brief's "before any hook or server sees it": slightly more than the recording shows (above).
- recs-smalls E's D1583 row: overtaken by D1765.

## Tests run

- `tests/old-lanes.test.ts`, `tests/subagent-endings.test.ts`, `tests/search-aside.test.ts`,
  `tests/mutation-table-guard.test.ts`: 117 passed.
- `tests/feature-guards.test.ts`, `tests/release-notes-words.test.ts`, the guard: 36 passed.
- Typecheck, lint, release-scan: clean.
- Mutant rows run: the 12 re-aimed, the 2 new, and the 4 that mutate `features/OUT-OF-SCOPE.md` after the fence
  edit (all RED).

**Not run:** the full suite (the coordinator's); the full mutation table (the brief says not to). Rows whose source
is `src/subagent-endings.ts` and were already current were not re-run after the one-line change; the guard shows
they still apply.

No `CHANGELOG.md` line: nothing a developer or an agent sees changes.

## New bindings

hollow 0 / half-lit 0 / vacuous 0 / narrowed 1 (the guard does not check a row's filter) / unlit 1 (the first read
of C F-11, a gap that was there before) / absent 0 / mirror 0.

## For the owner

1. **D1797, D1798, D1799** record items you accepted on 2026-12-02. Recommendation: ratify them with D1801 and D1802
   in one line.
2. **The worker skills (D1803)** have no entry on the fence. Recommendation: add one only if their scope is not
   started before beta.6 is released.
3. **A carried leg with no stop event when its report arrives after a `/clear`:** its line has a test since the fix
   round. The line says the leg "left no summary row in the store; its key lookup says how it ended". In the case
   tested, the same notification has settled the leg as ended without a stop event, so the journal has an ending
   for it, though no stop of the leg's was ever seen. The words are older than this unit. Recommendation: look at
   them in a later unit.

## Fix round

After the review (round 1) and the merge gate (`gate-batch6.md`, section u21-leftovers). Nothing under `src/`.

- **Gate 1 (review N1).** New case `C F-11 with no stop event` in `tests/workflow-result-line-hook.test.ts`:
  composed (the recording without the subagent's `SubagentStop`), and says so. It asserts the line names the leg and
  the run "r1". New row in `fx3-readers.json` with the plain mutation, RED; the wider row is kept, RED. The paragraph
  above saying the first read is held by no test is out of date. The review called the leg "still running"; in the
  journal the notification itself settles it `no-stop`, which the case asserts.
- **Gate 2 (review N2).** The fence's Declined entry: "was open for beta.6 ... and is not built there. Reopens with
  the work on Windows session identity, when that design is attacked and holds, or when a user reports such a run."
  The line the mutant row quotes is kept.
- **Gate 3 (N3, N4).** The Codex and Antigravity entry's `D1800, 2026-12-24` moved into the trailing parenthetical.
  Row totals above corrected to 1276 and 1277.
- **N5, both.** Two cases in `tests/old-lanes.test.ts` and two rows in `u17-old-lanes.json`, both RED: a staged
  event at the first stamped session's own second counts (`>` for `>=`), and captured rows in a second namespace
  count (`SELECT tree_id FROM trees LIMIT 1`).
- **Rejected:** nothing.

**Mutant rows run by name:** 10 selected, 10 RED, 0 SURVIVOR, 0 UNCLEAR, 31 s: the 3 new ones, the wider C F-11,
the 4 rows of `fx19-words.json` that mutate the fence, and the 2 rows part 2 added. The table holds 1280 rows.

**Tests:** `old-lanes`, `workflow-result-line-hook`, `mutation-table-guard`, `release-notes-words` (test 14 reads the
fence's citation), `feature-guards`, `subagent-endings`, `search-aside`: 209 passed. Typecheck, lint, release-scan
clean. Docket lint with the corpus (`npx docketry lint features/DOCKET.md --corpus features`): 143 findings, as
before the fix round. Not run: the full suite, the full mutation table.

New bindings after the fix: hollow 0 / half-lit 0 / vacuous 0 / narrowed 1 (the guard does not check a row's filter)
/ unlit 0 / absent 0 / mirror 0.
