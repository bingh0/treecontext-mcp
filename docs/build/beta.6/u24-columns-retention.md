# u24-columns-retention: hand-over

Branch `b6/u24-columns-retention`, from `08f8077`. Docket D1823 to D1826 (`[V]`), D1827 to D1829 (`[I]`). Migration 056. The unit was begun by one builder, cut off by a usage limit, and finished by a second.

## Built

1. **A row's words are searched by whose they are (D1823 to D1825).** `attributeColumn`
   (`src/persistence/fts-columns.ts:139`) sends what Claude Code delivered as a prompt, and the store's own notices, to
   the tool column, and a subagent's or worker's summary to the assistant column, whichever door wrote it. The rules are
   named functions there: `isMarkedDelivery` (:41), `isSummaryRow` (:73), `isStoreNotice` (:104). A row written through
   the insert tool is never one of them (`isToolsDoorRow`, `src/persistence/capture-marks.ts:77`).
   The two archive notices now carry the kind `archive-notice` (`src/flat-store.ts:5755`, `:6022`).
2. **Migration 056** (`src/persistence/migrations/056_delivery_and_notice_columns.ts:77`) moves the rows a store holds.
   An old report with no mark is read whole by the prompt hook's own test. That test moved, unchanged, from
   `src/hooks/user-prompt-submit.ts` to `src/prompt-kind.ts`, so the migration does not load the hooks; the hook hands
   the names on. No content, metadata or boundary is written.
3. **Retention's third class (D1826).** `demoteOverBudget` (`src/flat-store.ts:6169`, `:6218`, `:6224`) shrinks tool
   bulk, then deliveries, then the conversation. A delivery is read by its mark or, for an old one, by the column 056
   put it in (`isDeliveryRow`, `fts-columns.ts:58`).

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
  delivery or a notice. The cause is the fusion with capture time, which works on ranks: when the deliveries leave the
  upper ranks, the rows below move up, and a newer row can pass an older one that led it narrowly. It is not the ranking's
  own statistics, as this file first said: BM25 averages over a row's whole length and counts the rows a word is in, and a
  move between columns changes neither. Measured on three stores in "Fix round".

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
- Reading retention's class from the column alone, or from the mark alone. The mark is the hook's own word,
  and the column is the only sign an old row has (D1828).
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
  files none, and neither can a program on that release's library: its insert is refused (D928). See "After the second
  review".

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

`tests/mutants/u24-columns-retention.json`: 30 rows, 30 red (39 after the fix round). The brief's six are among them, the first and the last also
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
2. **The pass mark is missed: between 2 and 6 of 80 lookups left the page, by the day's sample, and the mark is 2.** That
   is the range of three measurements on three journals each. On every one more came on (4 to 7) than left, and the entry
   looked for stood first more often than before. The cause: the default search gives newer
   entries a small push by their place in the list. When old reports leave the top, the places below close up, and a newer
   entry can pass an older one that was just ahead of it. With that push off, no lookup lost its entry, on any
   journal, in any of the three measurements. Case against accepting: a mark you may pass by explaining is no mark. Recommendation:
   accept. Nothing that was meant to go down displaced them, and more came on than left.
3. **On that store, 22 rows that look like old reports are still searched as your words.** They open like a subagent's
   report but lack the line Claude Code writes at the top of every one we recorded, so the test leaves them yours. They
   hold nearly as much text as all your own prompts there (67,000 characters against 72,000), so a search can still lead
   with one. Case against moving them: no recording says who wrote them, and ranking your words as Claude Code's is the
   worse mistake. Recommendation: record that shape, then teach the test; a later migration can run the same routine.
4. **An old report you bring in later is searched as your words again, even from a journal the upgrade had put right.**
   Example: two of your journals are upgraded, and in one the upgrade moved 434 old reports to the weight of tool output.
   You run `treecontext stores merge` into the other: there all 434 are at your weight again, and over the size limit they
   are shortened with your turns. An archive restored from October and a teammate's file do the same, and so does
   `treecontext_merge_from_agent`, between two agents' namespaces of one journal: the review ran it on three journals, and
   the copies of 434, 316 and 124 old reports all landed at your weight. The merge files a row
   by its metadata, and an old report carries no mark, by your ruling. The changelog and D1827 say so. The options:
   (a) leave it; its weakness is the example. (b) The merge carries the place the other journal had given the report. It
   reads no text, but an import and a restore still bring reports in at your weight. (c) The import, the restore and the
   merge ask the upgrade's own test, once for each unmarked prompt. It covers all three, and these doors then read a
   prompt's text to decide whose it is, as only the prompt hook and the upgrade do now. Recommendation: (c), in a small
   later unit.
5. **A scenario for the notices (D1825).** Proposed, for `journal-recall.feature`:

   ```gherkin
   Scenario: the journal's own notices rank like tool output, and a gap warning keeps its place
     Given a session the store archived to make room, a capture-gap warning, and the agent's note, all mentioning "session archive"
     When the session searches "session archive"
     Then the note and the gap warning rank above the notice that the session was archived, which is still among the hits
   ```

   Case against: three tests already hold it. Recommendation: add it; the ruling is yours, and only a scenario shows it.
6. D1827 and D1828 are this unit's readings and wait for your word, and so does D1829 (the words of the search tool).
7. **Two lines the journal writes about an imported run are still searched like a decision.** When a run is exported, the
   file carries one line on the state the run was in and one line for each agent that worked in it. Example: a teammate
   sends you a run of 14 agents. You import it, and 15 lines such as "treecontext: registration of the ... of the run
   ..." now have the weight of your plans, so a search for the run's name can fill a short page with them. The run's open
   and close lines, in the same file, are at the weight of tool output. You ruled "archive and run notices", and the note
   behind it names only the open and the close, so this unit left the two others out. The options: (a) leave them; its
   weakness is the example. (b) Rank them with the notices. Case against: your words do not name them, the state line is
   the one place that says how an imported run stood, and rows already imported need another pass over the journal.
   Recommendation: (b), in the same small later unit as item 4. Nothing is hidden by it, and until then only journals that
   import runs are touched.

## Fix round

By a third agent, on the first review (`review-u24-columns-retention.md`, FIX FIRST). All four findings are taken, and
notes N1, N2, N4 and N5. Code and tests: 1a6b3fe.

| Finding | What was done |
|---|---|
| 1, notices | An archive notice is known by the store's own mark (`_tombstone` with what was archived, no source), at the insert, in the migration, and on a copy an import, a restore or a merge brings in (`isArchiveNotice`, `fts-columns.ts:83`). All seven tagged releases write that mark, and none of the 486 notices on the four stores lacks it. The migration's second rule, by the notice's opening words, is gone: one rule, so the doors cannot disagree. The kind `archive-notice` stays as a label to filter by. |
| 1, reports | Said as it is, not built: D1827, D1828, the changelog, the design, `AGENTS.md`, and item 4 above, with the choice for the gate. |
| 2 | The cause is corrected above and in item 2. I measured it again rather than copy it (below). |
| 3 | A summary must be the store's capture or name a door other than the insert tool's (`isSummaryRow`). The same hole was open for a note that says it opens or closes a run; `isStoreNotice` now asks for a door too. Run rows came with beta.3, and all their writers stamp one, in each release since. |
| 4 | "What must stay, stays" holds a delivery longer than the cap with no boundary, one with a boundary of its own, and one whose boundary only the column still says. Both mutants are red. |
| N1 | A report cut short, by either limit, and one brought in after the upgrade are held, the second through the real doors. |
| N2 | The door that wrote a row is read through every import (`writtenThrough`, `capture-marks.ts:64`), so a run an agent closed stays that agent's note. |
| N4, N5 | The pointer names `prompt-kind.ts`, and D1823's comment cites recs-turns. |

Not taken:

- **N3.** Batch 10's u33 is merged and says nothing of it, so it is still open. The words belong to the tool's description
  and the reference text, in `server.ts` and `instructions.ts`, which this batch leaves to others and u33 has changed since
  this branch began. Proposed, for the `role_weights` descriptions: tool, "Weight for tool-event text, for what the client
  delivered into the conversation (a subagent's report, a task's result) and for the journal's own notices. Default 0.1.";
  assistant, "Weight for assistant prose, a subagent's summary included. Default 0.25."
- **N6** is for the merge.

**Runs.**

- New test, through the real doors ("what comes into a journal after the upgrade", `row-columns-by-writer.test.ts`): a
  journal with the valve's notice, a run's notice, a run closed by a harness and one by an agent, and two recorded
  deliveries, is put back as an earlier release left it and opened. It then goes through a handoff imported twice, a
  restore, and `mergeStores`. The notices keep their place; the unmarked report ends at the developer's weight each time.
- The insert tool of `0.1.0-beta.2`, from its tag, wrote a note with kind `subagent-summary` and one with `run-close` and a
  run. This build opened that store (29 to 56): both are still in the note column.
- Migration 056 on fresh copies of the four stores, counts only. The door rule changed no row there (none of the rows with
  such a kind lacks a door), and content, metadata and boundaries hash equal:

  | rows | (a) by mark / by text | (b) | (c) runs / archives | time | second run |
  |---|---|---|---|---|---|
  | 20,351 | 32 / 316 | 125 | 67 / 30 | 0.5 s | none |
  | 21,686 | 70 / 434 | 528 | 251 / 414 | 0.9 s | none |
  | 20,715 | 139 / 124 | 157 | 127 / 42 | 0.5 s | none |
  | 8,405 | 52 / 13 | 107 | 66 / 0 | 0.2 s | none |

- `bench/start-reads.ts`, the base against this head, on frozen copies of the three larger stores, as served and with the
  fusion's weight at 0 (a scratch edit of the bench). Dropped / came on:

  | store (rows) | as served | fusion off | own row first, as served |
  |---|---|---|---|
  | 20,715 | 3 / 4 | 0 / 1 | 36 to 37 |
  | 20,351 | 2 / 4 | 0 / 1 | 37 to 40 |
  | 21,690 | 5 / 6 | 0 / 0 | 44 to 45 |

  Doubled reports: 0, 1 and 1 before, none after. The review measured 3 / 4, 3 / 5 and 3 / 4 as served, and none dropped
  with the fusion off. The count moves with the sample; the cause does not.

**Tests** (one command at a time, load 14 to 50): 89 test files, among them all of `tests/persistence`, and the shards
recall, storage, runs, legs, handoff, orchestration, capture, library, workers, workflows, clients, workflow-briefs and
workflow-reading, with stores-merge, retention-demotion and role-weighted-fts of the design tier: all green, no rerun.
Typecheck, lint, feature guards, release-notes words, mutation-table guard, release-scan: clean. Docket lint with the
corpus: 146, as before. Not run: the full suite, the full mutation table, the installer's shard, other platforms.

**Mutants.** Nine new rows and five re-aimed. All 39 rows of the unit are red: 35 run now, and 4 that the runner skips as
already red on unchanged files. Revert checks are rows: the notice known by
its kind alone (finding 1), the doorless summary (3), the whole content and the unread column boundary (4), the sender's
door read one import deep (N2).

**A reviewer may question**

- The opening words are no longer read. The note (recs-reads, C2 (c)) named them; the mark finds the same rows, and it is
  the only thing an insert, which sees no text, can read.
- A program that inserts a row with kind `subagent-summary` or a run's kind straight through the library's `insert`, naming
  no writer, now writes a note. The library's own `openRun`, `closeRun` and leg calls name a door.
- A caller of beta.1 or beta.2 who also labelled his note `auto-capture` cannot be told from the capture (D1827's comment).

Bindings of this round: hollow 0, half-lit 1 (the stand-in for the earlier release, as before; beta.2's real tool ran once,
by hand), vacuous 0, narrowed 0, unlit 0, absent 1 (D1825's scenario, item 5), mirror 0.

## After the second review

By a fourth agent, on `review-u24-columns-retention-2.md` (MERGEABLE WITH NOTES). Only its notes 1 to 6.

| Note | What was done |
|---|---|
| 1 | The false reason is gone from D1828's comment, `isDeliveryRow`'s, the stand-in (its option `writtenAfterUpgrade` too), the test and this file. The rule is unchanged. The test of a state no writer makes is dropped; "reads a delivery by its mark, ..." holds the rule, and the mutant "a delivery is read by its column alone" is red through it. What a program on beta.3's or beta.4's library can write late, an unmarked report, is said in D1827's comment. |
| 2 | Item 2 gives the range, 2 to 6 of 80, and the cause. |
| 3 | The changelog and item 4 name `treecontext_merge_from_agent`. |
| 4 | Item 7 for the owner. No code, and D1827 is not changed: its clause waits for his choice. |
| 5 | The storage scenario's binding asks, at every run of the valve, that the reports shrunk so far are the oldest. The review's mutant is a row, red. The feature file is untouched. |
| 6 | The two descriptions of `role_weights`, as proposed above, under D1829 (`[I]`), with a test and two mutant rows. The reference text (`instructions.ts`) is not changed. |
| 7 | For the merge. D1829 is dated 2026-12-25 and goes with D1823 to D1828, above D1869. |

"Not taken: N3" in the fix round is overtaken by note 6.

**Tests** (load 5 to 9, no rerun): the unit's two test files, the shards storage and agent-surface, the unit's recall
scenarios, instructions-drift, flat-store-server, policy, the design tier's flat-store-role-weights, feature guards,
release-notes words, mutation-table guard: green. Typecheck, lint, release-scan: clean. Docket lint with the corpus: 147,
one more than before, the `[inferred]` mark of D1829. Mutants: the three new rows and the five others of retention's
class, 8 red. The other rows of the unit were not run again. Not run: the full suite.
