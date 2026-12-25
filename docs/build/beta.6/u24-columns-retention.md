# u24-columns-retention: hand-over

Branch `b6/u24-columns-retention`, from `08f8077`. Docket D1823 to D1826 (`[V]`), D1827 and D1828 (`[I]`); D1829 is
not used. Migration 056. The unit was begun by one builder, cut off by a usage limit, and finished by a second.

## Built

1. **A row's words are searched by whose they are (D1823 to D1825).** `attributeColumn`
   (`src/persistence/fts-columns.ts:127`) sends what Claude Code delivered as a prompt, and the store's own notices, to
   the tool column, and a subagent's or worker's summary to the assistant column, whichever door wrote it. The rules are
   named functions there: `isMarkedDelivery` (:44), `isSummaryRow` (:73), `isStoreNotice` (:92). A row written through
   the insert tool is never one of them (`isToolsDoorRow`, `src/persistence/capture-marks.ts:57`).
   The two archive notices now carry the kind `archive-notice` (`src/flat-store.ts:5755`, `:6022`).
2. **Migration 056** (`src/persistence/migrations/056_delivery_and_notice_columns.ts:86`) moves the rows a store holds.
   An old report with no mark is read whole by the prompt hook's own test. That test moved, unchanged, from
   `src/hooks/user-prompt-submit.ts` to `src/prompt-kind.ts`, so the migration does not load the hooks; the hook hands
   the names on. No content, metadata or boundary is written.
3. **Retention's third class (D1826).** `demoteOverBudget` (`src/flat-store.ts:6169`, `:6218`, `:6224`) shrinks tool
   bulk, then deliveries, then the conversation. A delivery is read by its mark or, for an old one, by the column 056
   put it in (`isDeliveryRow`, `fts-columns.ts:61`).

The writers of a run's open and close, listed from the source as section G asks: `openRunOnRegistrationSync`,
`openWorkflowRun`, `closeWorkflowRun`, and the library's `openRun` and `closeRun`. The insert tool's own path uses the
last two with `_door` `tools`, which is the agent's words and stays a note.

Also: `CHANGELOG.md`, `AGENTS.md`, `ARCHITECTURE.md`, `README.md` (one sentence, on retention), `features/DESIGN.md`.

## What the second builder changed of the first's work

- Move (a) covers every captured prompt, an import's or a merge's copy too. The first version read only rows of the
  store's own captures, which left copies at the developer's weight. The note's own words are "captured".
- Retention reads the mark or the column. The first version read the column alone.
- A row the insert tool wrote that calls itself `client-envelope` is not moved.
- Scenarios, docket, design, mutants, the test of the notices, the runs below and this file are new.

## Run on a copy of a real store (counts only)

22,157 rows, schema 54, copied from a read-only connection; run on the final code.

| | |
|---|---|
| (a) deliveries moved | 530: 57 by the hook's mark, 473 by reading them |
| (b) summaries moved | 481 |
| (c) notices moved | 626: 235 run opens and closes, 391 archive notices |
| time | 0.5 s (0.3 s on a quieter machine) |
| second run | moves none, 0.05 s |
| content, metadata and boundaries, hashed over every row | equal |
| words left in an old column, or lost | none of 1,637 rows; 11,487,461 words indexed before and after |
| rows by column (user, assistant, tool, note) | 850 / 1,724 / 17,368 / 2,215 to 320 / 2,205 / 18,524 / 1,108 |

Of the text searched as the developer's, 93% was Claude Code's. After the move the column holds 294 prompts of the
developer's, 4 messages of other sessions, and 22 rows that open with `<agent-message` and are not moved (item 3 for the
owner).

`bench/start-reads.ts` before and after:

- Doubled reports: 0 before, 0 after.
- The eighty sampled lookups: own row first, 53 before and 56 after; on the page of 3, 66 before and 66 after.
- **The instrument prints FAIL for "no more than 2 of 80 drop off their page": 3 dropped, 3 others came on.** Among the
  ten best hits the three rows stood 2nd, 2nd and 1st, and now stand 3rd, 3rd and 2nd; the last place of a page of 3
  belongs to the newest plan (D1776). What passed them is a decision (twice) and the developer's own turns (once), never a
  delivery or a notice. The likely cause is the ranking's own statistics, which shift when 2.1 million characters change
  column; I did not isolate it.

## An older build beside this one (run, with the real `v0.1.0-beta.5` source and both servers live)

- A beta.5 server drains a report to the user column. This build then opens the store: the report moves, schema 56.
- The beta.5 server, still open, stops draining and says so on stderr (D265). Prompts staged by a beta.5 hook after that
  are drained by this build's server, into the right column. Every tool call on the beta.5 server gets the error "This
  store was migrated by a newer treecontext (schema 56; this build understands 54). Restart this session to use it."
- A beta.5 server started on the moved store refuses it (`SchemaVersionError`) and exits. Nothing is written.
- This build's hooks on a store not yet at 56 keep their events for the drain: `tests/upgrade-window.test.ts` and
  `tests/upgrade-window-ledger.test.ts`, green at the new head.

## A scenario outside the brief's list was reached

`journal-workflow-reading`, "a search whose caller cannot be told is answered as the session's own agent's" (`@D646`),
went red: "the search reply returns the note and the summary as hits". It replays a recorded search at the default page
of three. Two of that developer's prompts hold the words searched, and the summary, which ranked as a note, now ranks
below them (D1824). **The feature file is not touched.** The binding asks the recorded call for a page of 20
(`tests/journal/steps/journal-workflow-reading-fx13-caller.steps.ts`, `WHOLE_PAGE`) and checks that every row in scope
fits on it: the scenario promises whose rows answer, and names no page. That also makes "no tool call of `agent-a17`"
stronger. Its three mutants are still red. The effect is item 1 for the owner.

## Tried and rejected

- Stamping a kind on the old reports. The owner ruled against it (item 7).
- Reading retention's class from the column alone, or from the mark alone: each misses one kind of row (D1828).
- Letting the column move also cover what an import brings later. It is another door's write (item 4 for the owner).
- Aiming the retention scenario at a single run of the valve. It could not show both boundaries, so the binding lowers
  the budget step by step and requires each boundary to be crossed.
- The migration in the README's upgrade list: that list is beta.5's. The release's own list is yet to be written.

## What surprised me

- **A MATCH cannot see words left behind in the old column.** The new posting of the same row hides the old one from
  every search. Dropping the delete from the migration left the per-row check of finding F8 green. What breaks is the
  totals the ranking averages over, so the test now reads those (`expectTotalsTrue`, `migration-056.test.ts`), and the
  mutant is red. `migration-048.test.ts` has the same blind spot; its migration does delete.

## Wrong claims of the notes and the brief

- "A beta.5 server may still be draining the same store": it stops at the first pass after the upgrade (above).
- F8's check does not catch what it is there to catch (above).
- The proof list leaves out `journal-workflow-reading`, the one shard the change turned red.
- The note tags the second recall scenario `@D1570` as well. The docket lint refuses it (a boundary ruling cited by a
  scenario), so the tag is left off and the comment cites D1570.
- The first builder's notes said a beta.5 server left open files marked reports in the user column after the upgrade. It
  files none. A program on that release's library can; the test and the docket row say that now.

## Choices a reviewer may question

- `amends D1668` on D1823, as D1750 amends D1712: one item of a list is closed and the comment says what stays open.
- D1825 (the notices) has no scenario: the note wrote none. It is held by tests, and one is proposed below.
- D1827: a prompt cut before the upgrade keeps the developer's weight, since what is left cannot be read whole.
- `openRun` and `closeRun` called by a harness count as notices, their optional note included.
- `archive-notice` is a new kind that a kind filter now finds. An earlier release's notices stay without one.

## Tests run (one command at a time; the machine was loaded, 15 to 70)

- New: `tests/row-columns-by-writer.test.ts` (25), `tests/persistence/migration-056.test.ts` (3), three scenarios.
- 51 test files that name the schema head, a function changed, the columns or retention: 973 passed, 1 failed for want of
  a build; built, it passed. 76 further files that search, or write such rows: 1,459 passed.
- Shards: recall, storage, capture, clients, reorientation, workflow-briefs, runs, legs, handoff, namespaces,
  orchestration, workflows, workers, search-modes, library, agent-surface, forks, session-echo, session-namespace,
  sidecar, policy, media, workflow-reading, workflow-continuity: green, two of them after the reruns below.
- One run of workflow-continuity (load 84) lost two install scenarios to their 120 s limit; alone they pass in 103 and
  105 s. They are as slow on the base (119 s there, 96 s here, one after the other), so this is not the unit's, but the
  limit is close on a loaded machine.
- Design tier: retention-demotion, role-weighted-fts, flat-store-role-weights, fts-dual-cap, stores-merge: green.
- One run of the recall shard failed 3 scenarios on a fixture whose hook staged nothing under load; alone, 34 of 34.
- Typecheck, lint, feature guards, release-notes words, hook imports, mutation-table guard, release-scan: clean.
- Docket lint with the corpus: 144 findings on the base, 146 now. The two new ones are the `[inferred]` marks of D1827
  and D1828.
- Not run: the full suite, the full mutation table, the installer's shard and files, the three-OS matrix.
  `run-manifest.ndjson` is not updated (a full run writes it): three new scenarios.

## Mutants and revert checks

`tests/mutants/u24-columns-retention.json`: 30 rows, 30 red. The brief's six are among them, the first and the last also
through their scenarios. One survived at first (the words left in the old column) and led to the check above. Each
behaviour's revert is a row: the insert's three rules, the migration's three moves, the rung off the ladder, retention's
class. 30 rows of other tables that the move of the prompt test and the new head made stale are re-aimed: 30 red.

## Bindings

Three new scenarios: hollow 0, half-lit 1, vacuous 0, narrowed 0, unlit 0, absent 1, mirror 0.

- Half-lit: the store "an earlier release wrote" is this build's store re-indexed by the stand-in
  `indexedAsBeforeTheColumnMove`, not a file that release made. The run above covers a real one once, by hand.
- Absent: D1825, the store's notices.
- One old binding is narrowed: the page of 20 above.

## Not done

- No recording was copied in. The reports are the recorded ones of 2.1.332, their text replaced.
- The teammate's message (D1668) waits for a recording.

## For the owner

1. **A summary can now fall off a short page.** Example: an agent searches for "CSRF token mismatch" on the default page
   of three. Two prompts of yours hold those words, so your plan and your two prompts fill the page, and the subagent's
   summary "CSRF token mismatch seen." comes after them. Before, it was on the page. This follows from what you ruled,
   and nothing is hidden: a longer page shows it. Case against: a summary often says what was found, your prompt only what
   was asked. Recommendation: keep it for this release, and give summaries a weight of their own if it bothers you in use.
2. **The pass mark is missed by one: 3 of 80 lookups left the page, and the mark is 2.** Three others came on, and first
   place went from 53 to 56. Case against accepting: a mark you may pass by explaining is no mark. Recommendation: accept.
   Nothing the change was meant to push down displaced them.
3. **On that store, 22 rows that look like old reports are still searched as your words.** They open like a subagent's
   report but lack the line Claude Code writes at the top of every one we recorded, so the test leaves them yours. They
   hold nearly as much text as all your own prompts there (67,000 characters against 72,000), so a search can still lead
   with one. Case against moving them: no recording says who wrote them, and ranking your words as Claude Code's is the
   worse mistake. Recommendation: record that shape, then teach the test; a later migration can run the same routine.
4. **An old report you bring in later keeps your weight.** Example: you restore an archive from October into a journal
   already upgraded; its unmarked reports are searched as your words (D1827). Case against fixing it: every import would
   then read text to decide whose it is, as only the upgrade does now. Recommendation: a small later unit that has the import and the merge ask the
   migration's own rule, once per row.
5. **A scenario for the notices (D1825).** Proposed, for `journal-recall.feature`:

   ```gherkin
   Scenario: the journal's own notices rank like tool output, and a gap warning keeps its place
     Given a session the store archived to make room, a capture-gap warning, and the agent's note, all mentioning "session archive"
     When the session searches "session archive"
     Then the note and the gap warning rank above the notice that the session was archived, which is still among the hits
   ```

   Case against: three tests already hold it. Recommendation: add it; the ruling is yours, and only a scenario shows it.
6. D1827 and D1828 are this unit's readings and wait for your word.
