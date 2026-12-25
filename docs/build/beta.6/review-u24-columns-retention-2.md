# Review of u24-columns-retention (round 2)

Branch `b6/u24-columns-retention` at 125f5ed, against `beta.6/scoping` (merge base 08f8077). A fresh reader. No tracked
file changed, HEAD unchanged. Mutations, probes and trial merges ran in scratch clones, now without the store copies.

VERDICT: MERGEABLE WITH NOTES

All four findings of round 1 are fixed, and I saw each fix work. The ruled behaviour is right on copies of real stores (144 of them).
Seven notes are left. None changes what the build does. Note 1 is a false sentence in a docket row the owner is asked to
ratify, so correct it before he reads it.

## The findings of round 1

| Finding | Now |
|---|---|
| 1, notices lost by a merge | Fixed. Notices are known by the store's own mark. On the four largest stores the mark and the notice's opening words name the same 486 rows, none by one alone. A merge of two real stores kept every run notice it copied at tool weight, and the unit's test holds the archive notices. |
| 1, reports | Said in D1827, the changelog and item 4. One door is missing (note 3). |
| 2, the cause of the missed mark | Fixed, and I measured it again (note 2). |
| 3, a note that calls itself a summary | Fixed. I read the door stamps in every tagged release. Of the summaries and run rows on the 80 stores, none lacks both a door and the capture's source. |
| 4, a migration that indexes the whole content | Fixed. Both mutants are red. |
| N1, N2, N4, N5 | Done. |
| N3, the words on `role_weights` | Rightly left out of this branch, but nobody owns it now (note 6). |
| N6 | For the merge (note 7). |

## Notes

### 1. D1828 gives a reason that is false: a program on beta.5's library cannot write to an upgraded store

D1828's comment says the mark is read beside the column because of "a marked one that a program still holding the store
open through an earlier release's library filed among the developer's words after the upgrade". I ran three releases'
own source beside this build on one store:

| Release | Its library's `insert` after the upgrade | Its drain | Knows the mark `client-envelope` |
|---|---|---|---|
| beta.5 | refused, `SchemaVersionError` (D928) | stops | yes |
| beta.4 | goes through, user column | stops | no |
| beta.3 | goes through, user column | stops | no |

The one release that writes the mark refuses the write. The ones that can write have no mark to write. So no release
makes the row the sentence describes.

It stands in five places:

- `features/DOCKET.md`, the comment of D1828
- `src/persistence/fts-columns.ts:52-58`
- `tests/journal/standins.ts`, the header row and the option `writtenAfterUpgrade`
- `tests/row-columns-by-writer.test.ts`, "a delivery a program still on an earlier release's library filed..."
- the hand-over, "A program on that release's library can"

The rule itself is right and is the note's own (Part 2, B): keep `isDeliveryRow` as it is.

Fix: give the true reason, that the mark is the hook's own word and the column is the only sign an old row has. Drop the
option and that test, or say the test holds the rule and no writer. The mutant "a delivery is read by its column alone"
stays red through the last test of the file. What a program on beta.4's library does write late, an unmarked report, stays
at the developer's weight. D1827 can say so in half a line.

### 2. The number the owner is given for the missed mark is one of three measurements

Item 2 opens with "3 of 80 lookups left the page on each of three journals". On frozen copies of the three largest stores,
base against head:

| | As served: left / came on | Fusion off: left / came on | Own row first, as served |
|---|---|---|---|
| store 1 | 6 / 7 | 0 / 0 | 45 to 46 |
| store 2 | 2 / 4 | 0 / 1 | 37 to 40 |
| store 3 | 2 / 4 | 0 / 1 | 35 to 38 |

With round 1 and the fix round, the range is 2 to 6 a store. The cause holds: with the fusion off nothing left, in any of
the three measurements. Of the rows that came onto the ten pages, none is a delivery and none is in the tool column.
Doubled reports went from 1, 1 and 0 to none.

Fix: say "between 2 and 6 of 80, by the day's sample" in item 2. The recommendation (accept) stands.

### 3. A merge between two namespaces of one store also gives old reports the developer's weight

The changelog and item 4 name an import, a restore and `treecontext stores merge`. `treecontext_merge_from_agent` goes
through the same code (`copyRowsInto`). Run on three stores after the upgrade: the copies of 434, 316 and 124 old reports
all landed at the developer's weight, while their sources kept tool weight. D1827's "a merge" covers it.

Fix: name it in the changelog and in item 4. Option (c) there covers this door too.

### 4. Two lines the store composes about an imported run keep a decision's weight, and the hand-over does not say so

A run's export carries one `workflow-run-state` row and a `leg-registration` row for each leg (`src/run-export.ts:342`,
`:470`). The store writes both. After an import they are in the note column. I imported a real run: its open and close
went to the tool column, its 14 summaries to the assistant column, its state row to the note column. That run had no
registration row; by `attributeColumn` one lands as a note too.

The ruled words are "archive and run notices", and the note's section G names only open and close, so leaving these out is
the narrow reading. It was made without a word.

Fix: one clause in D1827, and it is choice 9 for the gate below.

### 5. "Oldest first" among the deliveries has no test

`features/DESIGN.md`, `ARCHITECTURE.md` and the comment on `demoteOverBudget` say each of the three classes is shortened
oldest first. I turned the order of the deliveries round (`src/flat-store.ts:6224`): the two test files of the unit, the
three retention files and the storage scenarios stayed green. The code is right.

Fix: one assertion in the storage scenario's binding (the reports shrunk so far are the oldest ones) and a mutant row.

### 6. The words an agent reads on `role_weights` are still the old ones, and no unit has them

u33 is merged without them. On the current base, `treecontext_query` says "Weight for tool-event text" and the reference
text says "captured tool output". An agent that looks for a report cannot learn that it must raise `tool`, or `assistant`
for a summary. The hand-over has the two sentences ready.

Fix: give them to a unit of batch 10, or put them in at the merge.

### 7. For the merge

I merged the branch into today's `beta.6/scoping` in a scratch clone, then added `b6/u23-interrupt`.

- Conflicts with the base: `CHANGELOG.md`, `features/DESIGN.md`, `features/DOCKET.md` and
  `tests/journal/shards/journal-storage.test.ts` (keep both definers). With u23: the first three.
- D1823 to D1828 are dated 2026-12-24 and must stand above D1869 (2026-12-25). Set below it, the lint gives one more
  finding, `date-order`: 157, where the base has 154 and the two `[I]` rows account for 156.
- With both sides kept, typecheck is clean and 794 of 795 tests of 76 files passed. The one failure was for want of a
  build; built, it passed.
- With u23 added, the unit's tests, the recall and storage shards and the mutation-table guard are green, its new
  journal-line kind included. No other open branch takes migration 056.
- `run-manifest.ndjson` waits for the full run: three new scenarios.

## The ruled words, one by one

| Words | Built |
|---|---|
| Reports and task results Claude Code delivered rank like tool output | Yes, at insert and in the migration. |
| Workflow and worker summaries rank like prose | Yes, from the drain, the hooks door and the ticket door. |
| Archive and run notices rank like tool output | Yes. Note 4 on two further lines. |
| An old store is fixed when first opened | Yes, from schemas 24, 27, 29, 37, 48 and 54. |
| Gap warnings keep their weight | Yes. On three stores I counted what is left at a note's weight: of the lines the store writes, only these. |
| No text is changed, nothing is hidden | Yes. 144 stores opened by the base build first, then by this one: of 95,156 rows, 3,605 changed column and nothing else of any row changed. |
| Re-ranked, not relabelled; packets as before | Yes. |
| Tool output, then deliveries, then words | Yes. |
| Archived text stays readable | Yes. |
| Another session's message keeps its column | Yes. |

The fix round touched no feature file. No `[V]` row changed its meaning. The text of the prompt test is unchanged.

## Choices for the gate

1 to 8 are those of round 1; each is now in the hand-over or in D1827 and D1828:

1. A summary can fall off the default page of three (item 1; one old scenario's binding asks for a page of 20).
2. The missed mark (item 2, with the range of note 2).
3. The 24 reports without the hand-back line (item 3; I counted the same 22 and 2).
4. What an import, a restore or a merge brings in (item 4, with note 3).
5. A harness's `openRun` or `closeRun`, its own note included, is a notice.
6. A scenario for the notices (item 5).
7. D1827 and D1828 as rows.
8. The new kind `archive-notice`.

New:

9. The two lines of an imported run (note 4).
10. A program that inserts a summary or a run's row through the library's `insert` and names no writer now writes a note
    (the hand-over says it under "A reviewer may question", not to the owner).

## Failure ladder

**Boundaries.** The prompt hook, the SubagentStop drain and the hooks door (recorded sessions of 2.1.332 and 2.1.335). The
ticket door and the library (rows by shape). The store file of an earlier release (stand-in, hand-written; real files
below). The file another store exports. An earlier release's program on the same store (run). The list of the store's
notices is the builder's, from the source; I counted what is left in the note column by kind and door.

| Rung | Catch that ran | Result |
|---|---|---|
| Far side: real stores | Migration on copies of the 80 largest stores, 94,865 rows; index compared with one built anew from the rows, word by word, and its totals | equal on all 80; second run moves none |
| Far side: migration 056 alone | 144 stores at 55 (by the base build), then this build; every column of every row compared | 3,605 rows moved, nothing else changed, none lost |
| Far side: earlier releases | beta.3, beta.4 and beta.5 source, open on the store while this build upgrades it | note 1 |
| Far side: the archive mark | every archive-notice writer in all seven tags (one to beta.4, two in beta.5) | each sets it, with no source |
| Binding | 39 rows of the unit, 30 re-aimed rows of other tables, all run anew | 69 red |
| Binding, by hand | 9 of my own | 5 red; 4 green: note 5, and three that change nothing |
| Executed | the insert tool with seven forged kinds; two store merges, three namespace merges, a run's export and import; the bench, twice on three stores | notes 2 to 4; no forged kind moved a row |
| Two server processes live at once | not run; library and drain in one process were | |

The four largest stores (counts only):

| rows | (a) by mark / by text | (b) | (c) runs / archives | open and migrate |
|---|---|---|---|---|
| 22,114 | 71 / 434 | 531 | 252 / 414 | 2.8 s |
| 20,441 | 32 / 316 | 125 | 67 / 30 | 1.5 s |
| 20,752 | 142 / 124 | 157 | 127 / 42 | 2.6 s |
| 8,405 | 52 / 13 | 107 | 66 / 0 | 0.6 s |

The time includes migration 055: these stores were at 54.

Bindings: hollow 0, half-lit 1 (the stand-in for the earlier release), vacuous 1 (the test of note 1: a state no writer
makes), narrowed 1 (the page of 20), unlit 0, absent 2 (D1825 in the charter; note 5), mirror 0.

## Tests run

One command at a time, load 4 to 11, in a clone with a fresh build.

- 104 test files that name a changed function, constant or string, the schema head or the valve, all of
  `tests/persistence` among them: 1,574 tests, all green, no rerun.
- 23 of the 25 charter shards and 5 design-tier features: all green, no rerun. The page of 20 is still the only change to
  an old binding.
- Typecheck, lint, release-scan, mutation-table guard, feature guards, release-notes words: clean. Docket lint with the
  corpus: 146, as the hand-over says.
- Not run: the full suite, the full mutation table, the shards install and workflow-continuity, other platforms.
