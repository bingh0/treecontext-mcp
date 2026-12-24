# Review of u17-old-lanes, round 1

Branch `b6/u17-old-lanes` at d8c9e14, against `beta.6/scoping` (merge base 563d5bd). Reviewer, round 1. The probes were
two untracked files (`tests/zz-review-probe.test.ts`, `tests/mutants/zz-review-probe.json`), both deleted. At the end
`git status` is clean and HEAD has not moved.

VERDICT: FIX FIRST

The behaviour is right: the rule is C7's, one function serves every reader, and a real store reads as it should. The
three fixes are in the proof and the record, and all are cheap: seven older mutant rows no longer apply, the docket has
four new lint findings the hand-over does not report, and no test holds the new value of the tool's `outcome` filter.

## Fix first

**F1. The diff makes seven mutant rows of other units stale.** Each row's `find` text occurs once in its source file on
`beta.6/scoping` and not at all on the branch. `scripts/mutation-check.mjs` calls such a row UNCLEAR and stops, so the
release's full table stops there, and seven older bindings have no mutant until then. The hand-over says only this
unit's rows were run; it does not say that others broke.

| Row file | Row | Text changed in |
|---|---|---|
| `fx14-tidy.json` | fx14 D491: the packet's line of a run counts one subagent too many not yet ended | `src/packet-runs.ts:102` |
| `fx14-tidy.json` | fx14 D491: the packet names the subagents that ended | `src/packet-runs.ts:69` |
| `fx16-bind.json` | fx16 D608: a resumed subagent whose latest life shows no ending reads as ended without a stop event | `src/subagent-endings.ts:228` |
| `fx17-misc.json` | fx17 r-search-3: the count line says none of the lanes is not yet ended | `src/search-aside.ts:96` |
| `fx17-workflows.json` | fx17 D494: the run read counts one subagent as not yet ended too many | `src/run-read.ts:296` |
| `fx17-workflows.json` | fx17 D494: a subagent ended without a stop event reads with a reason the client never gave | `src/subagent-endings.ts:226-228` |
| `fx9-bind-workflows.json` | D527: a subagent of the saved workflow is registered under no lane of its own (rows 0\|1 and 1\|0) | `src/persistence/session-registry.ts:438` |

- Reproduction: `node scripts/mutation-check.mjs --keep-going --all "fx14 D491: the packet names the subagents that ended" "fx17 D494: the run read counts one subagent as not yet ended too many"`
  prints UNCLEAR for both, "its text is found 0 times". The other five I found by counting each row's `find` text in
  its source file, on the branch and on the base.
- Fix: re-aim each row's `find` and `replace` at the new text, keeping what the mutant does, and run the seven by name.
- Not this unit's: 13 more rows of the table already do not apply on the base (see "For the coordinator").

**F2. The docket lint gives five new findings, not one.** `npx docketry lint features/DOCKET.md --corpus features`: 134
on the main checkout, 139 on the branch. The hand-over reports one (D1781's inferred mark), and the brief allows none
beyond the rows' `[I]` marks. The other four:

- `USER-NEEDS.md` N33 and N35 cite D536, "which neither resolves to nor serves" them. D1780 (`features/DOCKET.md:9386`)
  amends D536 and serves only N1, while D536 serves N33 and N35. Fix: `serves: N1 N33 N35`.
- The first scenario cites D1460, a fence-declined entry (`features/journal-workflow-reading.feature:450`). The note
  drafted that tag, but a scenario may not cite a declined row; batch 2 dropped a tag for the same reason. Fix: drop
  `@D1460` from the scenario. D1780 already touches D1460.
- No ruled tag in `features/DESIGN.md` cites D1781. Fix: a `[ruled: D1781]` tag on the paragraph about outcomes.

I tried the first two on a scratch copy: 136 findings, both of the remaining new ones D1781's.

**F3. Nothing holds the `outcome` value at the tool.** D1780 rules that the reading is a value of the `outcome` filter,
which an agent reaches only through the enum at `src/server/server.ts:1341`. With `OUTCOME_NO_END` taken out of that
enum, `tests/old-lanes.test.ts` stays green (9 passed) and so do both new scenarios (2 passed).
`tests/old-lanes.test.ts:121` calls `laneList` directly, past the tool.

- The behaviour itself works: my probe asked through the MCP tool with each of the four values, and only the new one
  returned the old lane.
- Fix: ask through the tool with that value (the steps file's `query` helper does it in one line), and add the mutant
  row.

## Notes

- **N1. The lane's `/clear` chain is not bound.** With `sessionsOf` in `beforeBeta5Of` (`src/subagent-endings.ts:305`)
  reduced to the lane's own session, every test in `tests/old-lanes.test.ts` passes. That line keeps a lane carried
  across a `/clear` from the label when its later rows sit under the new session, which is the `/clear` case the
  hand-over's choice 1 gives as a reason for D1781. Cheap fix: one unit case with `carried_by` set and a captured row
  under the continuing session, and its mutant row.
- **N2. A subagent running across the upgrade can carry the label for a while.** The probe, through the real hooks:
  - Store with no stamped session, an old lane that has just made a call: reads "no end recorded".
  - Another session starts (the first stamped one): both old lanes read "no end recorded". After its next call one reads
    "not yet ended"; the other, given only a second start event, still reads "no end recorded".

  This is C7 as ruled ("or the store holds no such row") together with the builder's exclusions, which narrow it. I do
  not count it as a deviation, and closing it would need a write to old rows, which the brief excludes. But D1781's
  comment gives the no-stamped-session case only for a beta.4 session resumed under beta.5, and `CHANGELOG.md:5` says "A
  subagent started or seen working since is not given the label". Say in both that a subagent already running when you
  upgrade may read so until its next event after a new session has started.
- **N3. D1780 amends D536 only.** The brief and the note say it amends D536's set of readings and D556's count line.
  D556 is under `touches`. Recent rows amend one entry each, so this may be the grammar's limit; if so, say in the
  comment that D556's line is amended.
- **N4. An imported account's new count is not bound.** Taking out the check at `src/run-read.ts:467` leaves
  `tests/old-lanes.test.ts` green. A damaged count in a handoff file would then be shown as given. Low value; one assertion
  covers it.
- **N5. Form.** `src/subagent-endings.ts:677` pulls the closing bracket of `LANE_READ_COLUMNS` onto the last line, and
  the added lines in `AGENTS.md` are wrapped to a different width from the paragraph around them.

## Boundary inventory (reading only)

- **Doors touched:** the SubagentStart hook (both registration writers), the query tool (count line, list, `outcome`),
  the export tool (run read, export head, the state an export carries), the line beside a workflow's result, the
  packet, the retention gate, and the start-reads instrument.
- **Foreign parties:** an earlier build of treecontext, as the writer of the old rows; Claude Code, as the sender of
  the start events.
- **Stand-ins:** `registeredByAnEarlierBuild` is this build's own registration with `started_schema` emptied, so its
  input is hand-made and the hand-over says so. It is in the header of `tests/journal/standins.ts`, and the guard
  passes. `tests/fixtures/installs/README.md` supports the reason given: the beta.4 `cut-legs` store's legs are retired
  as cut. The hook payloads in the steps are hand-written, and no step claims otherwise.
- **"Every/never" domains:**
  - "Every reader": I searched `src` and `bench` for the outcome constants, `'live'` and the reading functions, and
    found no reader missing from the hand-over's table.
  - "Every subagent registration": the only two INSERTs of a subagent's row are the two changed. The third INSERT is a
    worker's. A fork's move updates rows and keeps a stamp from either side of a merge (`src/fork-move.ts`, `moveRow`).
  - "Reads `agent_id = ''`": every other reader of `started_schema` in `src/session-ends.ts` keeps that condition.

## Rungs

1. **Census against the foreign record: ran.** The builder did not run one. The instrument, on its own copy of this
   project's store on the desktop (old rows written by real earlier builds), gives 683 lanes listed, 3 with no end on
   record, 1 from before beta.5 and 2 since. A separate read-only SQL count agrees: the one is 70 days old, against a
   first stamped session 33 days old, and the two started within the last half hour, inside a workflow, unstamped
   because the installed build is beta.5. So the running subagents of today were not labelled. The u10 baseline also
   gave 1 by the instrument's old rule.
2. **Mutation: ran.** The unit's 10 rows: 10 RED. My 10 probes over 9 changes: 6 RED (no stamped session; a summary
   row counted as work; the run read's count; the result line; `endingOf`; the export's state text) and 4 SURVIVORS
   (the tool's enum against two targets, F3; the `/clear` chain, N1; the imported count, N4).
3. **Executing the built thing: ran**, through the real hooks and the MCP tool (F3, N2).
4. **Not run:** the full suite (the coordinator's); the packet and the result line on a real store with an old lane in
   an open run; the cost of the added queries on a large store.

## Tests run

- The brief's files, with `tests/hooks/session-start-chain.test.ts` and `tests/release-notes-words.test.ts`: 10 files,
  333 passed.
- The other test files that name a changed function, constant or string, with all of `tests/persistence/`: 57 files, 767
  passed; then 24 files, 539 passed.
- Shards `journal-workflows`, `journal-workflow-continuity`, `journal-legs`, `journal-agent-surface`: 258 passed. I did
  not run `journal-forks`; the builder did.
- Typecheck, lint and release-scan: clean. A search of the unit's new files for home paths and names found nothing.

## Against the brief

- The rule matches C7 word for word, and the two exclusions beyond it are marked `[I]` in D1781 and put to the owner.
- Not touched, as asked: `laneReach`, `seatOwnChapter`, `landsAsSideCall`, the instructions card, the status reply's
  counts. No migration, and no write to an old row (`tests/old-lanes.test.ts` compares the registry before and after).
- The status entry still counts an old lane under `not_yet_ended` while the packet counts it apart. The brief leaves
  status to another unit, and the hand-over puts it to the owner.
- `bench/start-reads.ts` now reads the library's outcome, so there is one rule. Its split includes D1781's exclusions,
  so R9's numbers can differ from R0's for that reason alone.
- Section G is answered in the hand-over. I did not check its claims about Codex CLI and Antigravity CLI separately.

## Counts for the new bindings

hollow 0 / half-lit 1 (the scenarios reach the count line and the list only) / vacuous 0 / narrowed 1 (the caller with
no session id) / unlit 3 (F3, N1, N4) / absent 0 / mirror 1 (the stand-in).

The builder counted unlit 0; the rest agree.

## For the coordinator

Thirteen rows of the mutation table do not apply on `beta.6/scoping` either, so the release's full table stops on them
whatever this unit does. By file: `fx14-return.json` 5, `fx17-config.json` 3, `fx18-reading.json` 2 (text found twice),
`fx19-words.json` 2, `fx3-readers.json` 1. No test catches a stale row; a guard that counts each row's `find` text in its
source file would take seconds.
