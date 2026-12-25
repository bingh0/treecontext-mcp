# Review of u24-columns-retention (round 1)

Branch `b6/u24-columns-retention` at 38aa3ec, against `beta.6/scoping` (merge base 08f8077). Reviewed in the builder's
worktree, no tracked file changed, HEAD unchanged. Probes and trial edits ran in a scratch copy.

VERDICT: FIX FIRST

The ruled behaviour is built and it is right: on copies of four real stores (71,338 rows) migration 056 left the index
exactly equal to one built anew from the rows, and no content, metadata or boundary changed. What must change is small:
a merge undoes the move and nobody is told about half of it, the owner is given a wrong cause for the missed pass mark,
one docket sentence is false, and one way to damage the index passes every test.

## FIX FIRST

### 1. Merging a journal that was already put right undoes the move; for the notices, nothing says so

`copyRowsInto` (src/flat-store.ts:5066, the insert at :5227) places each copied row through `attributeColumn`, which
reads metadata alone. A row that 056 moved by reading its text, or by its opening, carries no kind, so the merge files
it by the old rule again. 056 runs once, so it stays there.

Run on copies, each opened by this build first, then `mergeStores` into a new store:

| | before the merge, in the source | after it, in the destination |
|---|---|---|
| store of 22,213 rows: old reports | 434 at tool weight | 434 at the developer's weight |
| the same: old archive notices | 405 at tool weight | 405 at a note's weight, that of a decision |
| store of 8,039 rows: old reports | 13 at tool weight | 13 at the developer's weight |

The byte budget then reads those reports as the conversation (D1828).

What the record says of it:

- D1827 and the changelog say an old report brought in later "keeps" the developer's weight. Here the source had
  already lost it, and the merge gives it back.
- "For the owner" item 4 speaks of restoring an archive from October. It does not name `stores merge`.
- The notices are named nowhere. An old notice in an imported file has the same fate (`attributeColumn` gives
  `note_text` for `{_tombstone: true}` after one import and after two).

Fix:

- Notices, one line: in `isStoreNotice` (src/persistence/fts-columns.ts:92) also take a row with `_tombstone` true and
  `_archived_session` or `_archived_run`, no source and not the insert tool's. Insert, import and merge then agree. Add
  a case to `row-columns-by-writer.test.ts` and a mutant row.
- Reports: say it as it is in D1827, the changelog and item 4, the merge included. A merge need not read any text to do
  better: both stores are at this schema, so it can carry the source row's `index_col` for a captured prompt with no
  kind. That answers the "every import would read text" case against. Whether to build it here is for the gate.

### 2. The owner is told the wrong cause for the missed pass mark, and it is missed on every store

The hand-over (line 62) says the drops likely come from "the ranking's own statistics, which shift when 2.1 million
characters change column". They cannot: FTS5's bm25 averages over the length of the whole row, all columns together, and
counts the rows a word is in. Moving words between columns changes neither.

I ran `bench/start-reads.ts` on frozen copies, base against head, then again with recency fusion off:

| store | dropped / came on, as served (0.25) | dropped / came on, fusion off | own row first, as served |
|---|---|---|---|
| 1 | 3 / 4 | 0 / 1 | 38 to 41 |
| 2 | 3 / 5 | 0 / 0 | 42 to 44 |
| 3 | 3 / 4 | 0 / 1 | 35 to 36 |

So all nine drops come from the fusion with capture time. It works on ranks: when the deliveries leave the upper ranks,
the rows below move up, and a newer row can pass an older one that led it narrowly. By word match alone no lookup lost
its row. Doubled reports went from 1, 1 and 0 to none.

Fix: put this cause and the three stores in the hand-over and in item 2. The recommendation (accept) stands and is
stronger for it. The ruling is the owner's: the mark is his (item 5 of the same note).

### 3. D1827 says a row the insert tool wrote is never re-ranked "whatever kind it gives itself". One is

`_door` exists since `0.1.0-beta.3`. In beta.1 and beta.2 the insert tool stamped nothing, and it took any kind. I wrote
a note with `kind: "subagent-summary"` through beta.2's own insert tool: metadata `{"kind":"subagent-summary"}`, note
column. After this build opened the store it was in the assistant column, a quarter of the weight.

It is rare: none of the four stores holds one. But the row is a stated rule and the code can keep it. Every door since
beta.3 stamps `_door`, and beta.1 and beta.2 captured their summaries with source `auto-capture`.

Fix: `isSummaryRow` (src/persistence/fts-columns.ts:73) also asks for source `auto-capture` or a `_door` (the sender's
one, for an imported row). Or state the limit in D1827. With the test case either way.

### 4. A migration that indexed a row's whole content would pass every test

src/persistence/migrations/056_delivery_and_notice_columns.ts:125. I replaced
`indexTextFor(content, applyLiftedBoundaries(...))` by `content`. The unit's 28 tests and both scenarios stayed green.
On a copy of store 3 that mutant left 1,635 entries of the index wrong, 39 of them words no row has: 7 of its
deliveries are indexed shorter than they are stored. No row in the tests is.

This is the brief's own point (a delete "of the recomputed index text"). The code is right today.

Fix: in "what must stay, stays" add a delivery longer than 2,000 characters whose metadata has no `_index_len`, and one
with a boundary of its own; `expectTotalsTrue` then catches it. Add the mutant as a row, and one for the lifted
boundaries, which also survives.

## Notes

- **N1.** D1827's comment says its clauses are held by "what must stay, stays". Two are not: a report cut before the
  upgrade, and one brought in after it. Both are true. I ran the text test over the 341 recorded prompts: 121 are the
  client's, no other opens like one, and none of 363 cut copies was read as the client's. Add the two rows.
- **N2.** A run an agent closed through the tools becomes a notice on its second import (tool column): the sender's
  door then sits one level deeper than `isToolsDoorRow` looks. Rare; read the claims to the bottom, or say it.
- **N3.** The reference text and the `role_weights` descriptions (src/server/instructions.ts:69, src/server/server.ts:1309)
  do not say that a delivered report is now under `tool` and a subagent's summary under `assistant`. An agent looking for
  a report has no other way to learn which weight to raise. Batch 10's unit u33 has those texts.
- **N4.** src/door-tools.ts:110 still points to `user-prompt-submit.ts` for the scan that moved to `prompt-kind.ts`.
- **N5.** D1823's clause on another session's message comes from the other note (recs-turns, Part 2, B line 5). The
  comment cites recs-reads alone.
- **N6.** For the merge: conflicts are in `CHANGELOG.md`, `features/DESIGN.md` and `features/DOCKET.md` only, with
  `beta.6/scoping` and with u23. The stand-in's rule lists beta.5's two journal-line kinds by name; u23 adds a third. Run
  `tests/persistence/migration-056.test.ts` after u23 is merged.

## The ruled words, one by one

| Words | Built |
|---|---|
| Deliveries rank like tool output | Yes: at insert by the hook's mark, in an old store by the hook's own test. |
| Workflow and worker summaries rank like prose | Yes, whichever door wrote them (item 3 for one old shape). |
| Archive and run notices rank like tool output | Yes. A run an agent opened or closed through the tools stays a note (D1827, `[I]`). |
| An old store is fixed when first opened | Yes. A later merge undoes it (item 1). |
| Gap warnings keep their weight | Yes, at insert and in the migration. |
| No text changed, nothing hidden | Yes: every row hashed before and after. A summary can leave a page of three (choice 1). |
| Old reports not relabelled, packets as before | Yes: no metadata written, packet equal character for character. |
| Tool output, then deliveries, then words | Yes. Archived text is whole in the file the row names. |
| Another session's message keeps its column | Yes, marked or not. |

The three scenarios match the note's sentences word for word. The dropped `@D1570` tag is explained and right. No other
unit's file or function was touched. The prompt test moved without a change of one character.

## Choices for the gate (none may be settled in silence)

1. A summary can fall off the default page of three (hand-over item 1). It turned an existing scenario red
   (`@D646`), and the binding now asks for a page of 20. The feature text is untouched and the change is disclosed, but the
   scenario no longer shows what an agent gets by default.
2. The pass mark: 3 of 80 against 2, on each of three stores (item 2 above).
3. 24 rows on two stores open with `<agent-message` and lack the hand-back line. They stay the developer's.
4. What a merge, an import or a restore brings in later (item 1 above): wider than the hand-over puts it.
5. A harness's `openRun` or `closeRun`, its own optional note included, is a notice. An agent's through the tools is not.
6. A scenario for the notices (D1825 has none).
7. D1827 and D1828 as rows. A report cut before the upgrade keeps the developer's weight and shrinks with his words.
8. New kind `archive-notice`, found by a kind filter; older notices have none.

Not put to the owner, and outside this ruling: the prompt a door composes for a worker (`first-moment`) is still
indexed as the developer's words. On the smallest of the four stores it is 301,000 of the 733,000 characters left there.

## Failure ladder

**Boundaries.** The prompt hook (Claude Code's `UserPromptSubmit`: recorded, 2.1.332 and 2.1.335). The SubagentStop
drain and the hooks door (recorded). The ticket door (rows by shape). The store file an earlier release wrote (stand-in
`indexedAsBeforeTheColumnMove`, hand-written). The archive file. The domain of "the store's notices" was enumerated by
the builder from the source; I counted the note column of four stores by kind and door after the move, and no other
notice of the store's is left in it but gap warnings.

| Rung | Catch that ran | Result |
|---|---|---|
| Far side: the stand-in | Its frozen rule against `index_col` of every row of three real beta.5-era stores | 63,181 of 63,181 agree |
| Far side: the migration | Index against one rebuilt from the rows, per word and column, before and after, four stores | equal, both times |
| Far side: the text test | 341 recorded prompts, whole and cut | as N1 |
| Far side: an older build | beta.5 source opening a store at 56 | refuses, file untouched |
| Binding | 30 rows of the unit by name; 30 re-aimed rows of other tables | 60 red |
| Binding, by hand | 8 of my own | 3 red; 5 green: the two of item 4; one that changes nothing; two on the notice's source and opening, which no writer can reach |
| Executed | Migration, merge, two imports, the bench, beta.2's insert tool | items 1 to 3 |
| Two servers live at once | not run; the builder's run is taken as reported | |

Migration on the four copies (counts only):

| rows | (a) by mark / by text | (b) | (c) runs / archives | time | second run |
|---|---|---|---|---|---|
| 20,340 | 31 / 316 | 120 | 65 / 29 | 1.3 s | none |
| 22,213 | 64 / 434 | 508 | 245 / 405 | 0.7 s | none |
| 20,746 | 134 / 124 | 154 | 125 / 38 | 0.4 s | none |
| 8,039 | 48 / 13 | 101 | 62 / 0 | 0.1 s | none |

Bindings of the three new scenarios and the two new test files: hollow 0, half-lit 1 (the earlier release is a stand-in;
the census above lights it once, by hand), vacuous 0, narrowed 1 (the page of 20), unlit 0, absent 4 (D1825 in the
charter; the two clauses of N1; a row stored longer than it is indexed), mirror 0.

## Tests run

One command at a time, load 5 to 80.

- 101 test files and shards that name a changed function, constant or string, the schema head or the valve, with recall,
  storage, capture, clients, orchestration, workflow-briefs and workflow-reading: all green. Two needed a second run
  alone: `subagent-endings` (one test over its 60 s limit at load 67; then 58 of 58 in 47 s) and
  `journal-workflow-reading` (cut by my own limit of 580 s; then 50 of 50 in 281 s).
- Typecheck, lint, release-scan, mutation-table guard, feature guards, release-notes words: clean.
- Docket lint with the corpus: 144 on the base, 146 here, the two `[I]` rows.
- Not run: the full suite, the full mutation table, the installer's shard, other platforms.
