# u17-old-lanes: a subagent lane from before beta.5 with no end on record is said to be so

Branch `b6/u17-old-lanes`, base `beta.6/scoping`. Docket D1780 (`[V]`), D1781 (`[I]`). No migration.

## What was built

- The reading: `OUTCOME_NO_END`, "no end recorded (from before 0.1.0-beta.5)" (`src/subagent-endings.ts:66`).
  `subagentOutcomeOf` returns it in place of "not yet ended" where the evidence says `fromBeforeBeta5`.
- The one rule: `beforeBeta5Of` (`src/subagent-endings.ts:297`). `endingOf`, the store-wide and session-scoped lane
  reads and `lanesOfRun` call it. It reads nothing more where every registration is stamped. Nothing is written.
- The stamp: `registerSubagent` (`src/persistence/session-registry.ts`) and `registerSubagentLeg`
  (`src/persistence/leg-registry.ts`) write `started_schema = SCHEMA_HEAD` at the first registration only.
- Charter: two scenarios at the end of `features/journal-workflow-reading.feature`, steps in
  `tests/journal/steps/journal-workflow-reading-u17.steps.ts`, the stand-in `registeredByAnEarlierBuild` at the end of
  `tests/journal/standins.ts`.
- `CHANGELOG.md`, `README.md` and `AGENTS.md`.

## Every reader of a lane's outcome

Changed:

| Reader | Change |
|---|---|
| count line (`src/search-aside.ts` `countLine`) | counted apart, said only where there are any; existing sentences unchanged |
| list of lanes (`laneList`, the tool's `outcome` enum in `src/server/server.ts`) | on the list; a value of `outcome` |
| run read counts (`src/run-read.ts` `runReadOf`) | a count of its own, the key present only where above 0 |
| export head (`lanesReadingOf`, `outcomeCounts`) | the same, with no code change beyond the reading |
| state an export carries (`runStateFactsOf`, `runStateFactsFrom`, `runStateText`) | a count of its own where above 0; not named among the not yet ended |
| line beside a result (`src/workflow-result-line.ts`, `laneOutcomeOf`) | `no-end`, counted apart. Without this it would have read "ended without a stop event" |
| packet's run line (`src/packet-runs.ts`) | counted apart, not named as not yet ended |
| retention gate (`src/flat-store.ts` `launchGate`) | no behaviour change: such a lane still holds its launch |
| `bench/start-reads.ts` | its own copy of C7 removed; it reads the library's outcome |

No change needed or made:

- The status reply's run entry (`runsForStatus`): not this unit's. It counts such a lane as not yet ended, as before
  (see "For the owner").
- `src/worker-starts.ts` `workerOutcomeOf`: a worker is no subagent lane and never gets the label.
- `src/key-lookup.ts`: reads a leg's state from the registration, not the outcome, so it still says "it is live" of an
  old leg (see "For the owner").
- The breadcrumbs, the line of a run stopped unfinished, `latestLifeActed` and the settling functions read no outcome
  word that this changes.

## Codex CLI and Antigravity CLI (note, section G)

A Codex session start runs the same `session-start` hook and writes `started_schema`; its `SubagentStart` runs
`subagent-start`, so its lanes are stamped too. Antigravity CLI registers no self and no subagent
(`CLIENTS_REGISTERING_NO_SELF`), so it has no lane to label and never sets the first stamped moment.

## Tried and rejected

- The session's stamp: a session from before, resumed now, would have its new subagents read as old.
- Writing a mark onto the old registration when it starts again: a write to an old row, which the brief excludes. The
  read looks for the lane's own rows instead.
- Changing the status entry's counts: the status reply is another unit's.

## What surprised me

- A resume retires the resumed session's live subagents (`retireLeftLive`), so the lanes that stay "not yet ended"
  are those of sessions never resumed. A new session's count line covers only its own `/clear` chain, so the
  store-wide count of the first scenario is what a caller the journal cannot tell gets (D646).
- No published build's recorded store under `tests/fixtures/installs/` holds a subagent left live (the beta.4
  `cut-legs` store's three are cut), so the stand-in was needed.

## Choices a reviewer is likely to question

1. **Two exclusions beyond C7** (D1781, `[I]`): a resumed lane, and a lane with a captured or staged event of its own
   since the first stamped session, never read as old. C7 alone would label a lane that an earlier build registered
   and that works across the upgrade or a `/clear`, against the ruled "a subagent that is running now is never given
   this label". The cost is at most two queries per lane read, only where unstamped open lanes exist.
2. **What the exclusions still miss:** a lane an earlier build registered, started again while still on record as
   live, reads as old until its first event (`startOrResume` answers "again" and writes nothing).
3. **The first scenario is bound through a caller with no session id**, so the count is store-wide.
4. **The stand-in** is this build's registration with `started_schema` emptied, not an earlier build's output.
5. **The stamp's value** is `SCHEMA_HEAD`; only its presence is read.

## The notes' claims found wrong or incomplete

- C7 says its two conditions are the rule. Alone they do not keep a running subagent from the label (choice 1).
- F5 cites `session-registry.ts:370-374` for the stamp; the lines have moved (now about 400 to 420).

The residual the note names is as described: with a stamped session in the store, a lane's own events after it keep it
from the label.

## Tests run

- Every test file that names a changed function or string (57 files, plus `tests/feature-guards.test.ts`), in two
  batches: all passed after one allowlist line in `tests/hooks/session-start-chain.test.ts` (its guard lists every
  line of `src` naming `stopped_at`; the new one only reads it).
- `tests/old-lanes.test.ts`, `tests/bench/start-reads.test.ts`, `tests/subagent-endings.test.ts`,
  `tests/subagent-endings-census.test.ts`, `tests/search-aside.test.ts`, `tests/session-ends.test.ts`: passed.
- Shards `journal-workflow-reading`, `journal-workflow-continuity`, `journal-workflows`, `journal-forks`,
  `journal-agent-surface`, `journal-legs`: passed.
- Typecheck, lint, release-scan: clean. Docket lint: one new finding, D1781's inferred mark.
- Some runs ended with the real-home guard naming new stores `rec-b6c-agy-*` under the real `~/.treecontext`. The
  names are of no test in this repository; they look like another live session's recording work. All tests in those
  runs passed.
- No full suite.

## Mutant rows and revert checks

`tests/mutants/u17-old-lanes.json`, 10 rows, all RED, among them the four the brief names: the comparison turned
round; the session's stamp read; a subagent's registration not stamping; the new reading counted as not yet ended.
The others: the resumed, captured-row and staged-event exclusions; a leg's stamp; the packet's names; the valve. These
are the revert checks. `--changed beta.6/scoping` selects rows across the whole table for the changed files; only this
unit's rows were run.

No row for: the run read's and the export's counts and the result line (held by assertions in
`tests/old-lanes.test.ts`, not mutated).

## Counts for the new bindings

hollow 0 / half-lit 1 (the charter scenarios cover the count line and the list; the run read, export, packet and
result line are held by unit tests only) / vacuous 0 / narrowed 1 (choice 3) / unlit 0 / absent 0 / mirror 1
(choice 4).

## Not done

- No census against a real store: no store with pre-beta.5 lanes was read. The instrument will give the split.
- The status reply and the key lookup (below). No migration, no write to old rows.

## For the owner

1. **The status reply's run entry** still counts such a lane under `not_yet_ended`. It can only happen in the residual
   case (an open run holding an old lane). Recommendation: let the unit that reshapes status add the separate count.
2. **The key lookup** says of a leg from before beta.5 with no end "it is live". The ruling names the lanes list, run
   reads, export heads and the count line. Recommendation: leave it unless a report shows it; then give it the same
   words.
3. **The two exclusions (D1781)**: recommendation, ratify.

## Fix round

After the review's round 1 (FIX FIRST). No finding rejected.

- F1: the seven rows of other units this diff made stale are re-aimed at the new text, keeping what each does
  (`fx14-tidy.json` two, `fx16-bind.json`, `fx17-misc.json`, `fx17-workflows.json` two, `fx9-bind-workflows.json`).
  All seven run RED.
- F2: D1780 serves N1, N33 and N35; `@D1460` is off the scenario; `features/DESIGN.md` has a ruled tag for D1780 and
  D1781. Docket lint: one finding more than the base, D1781's inferred mark.
- F3: `tests/old-lanes.test.ts` asks for the lanes through the MCP tool with the new `outcome` value; mutant row.
- N1: a unit case for a carried lane seen at work under the session that continues it; mutant row.
- N2: the changelog and D1781's comment say that a subagent already running across the upgrade may read so until its
  next event after a new session has started. The behaviour is unchanged.
- N3: D1780's comment says it amends D536 and D556's count line.
- N4: an assertion that a damaged count in a handoff file is refused; mutant row.
- N5: the column list's bracket and the `AGENTS.md` wrap.

`tests/mutants/u17-old-lanes.json` now has 13 rows. With the seven, 20 RED, 0 SURVIVOR, 0 UNCLEAR. Counts for the
new bindings: unlit 0 (F3, N1 and N4 are now held); the rest as the review gave them.

For the coordinator: the review found 13 rows of the mutation table that do not apply on `beta.6/scoping` either
(`fx14-return.json` 5, `fx17-config.json` 3, `fx18-reading.json` 2, `fx19-words.json` 2, `fx3-readers.json` 1). They
are not this unit's and are not changed here.
