# u37-odd-dates: one entry with an impossible date never makes a search or an export fail

Branch `b6/u37-odd-dates`, from `b6/u31-packet-lines` at faa381f; merges after u31. Brief:
`docs/build/beta.6/batch10/u37-odd-dates.md`. Finding: note 3 of `review-u31-packet-lines.md`.
Docket D1887 to D1889, all `[I]`. No `[V]` row changed, no migration. One commit for each fix, then this file:

| row | fix | asked by the brief |
|---|---|---|
| D1888 | a moment no calendar holds is written as unknown, beside its number | yes |
| D1887 | an integer past 2^53 is read rounded, under every connection | yes |
| D1889 | such an entry is not the newest in a search's ranking, nor in the retention sweep | the ranking yes ("only if a few lines"); the sweep is mine |

They can be dropped from the last to the first. Not D1889 alone, though, while D1887 stays: see "What surprised me".

## What was wrong: two faults, not one

1. The date column takes `1e18` as an integer, and node:sqlite throws when it hands over an integer past 2^53. Every read
   that met the row failed, whatever it did with the date. A number that large in the metadata does the same through
   `json_extract`.
2. A date below 2^53 but past the calendar's end (`8.64e12` seconds), or one stored as a real (`1e300`, `1e999`), is
   handed over, and then `toISOString` throws where it is written as text.

## What was built

- `src/persistence/node-sqlite.ts` `roundedRead`: a read that throws `ERR_OUT_OF_RANGE` is run once more with its integers
  whole, and they are rounded. A number in a JSON file was a JavaScript number to begin with, so this gives back exactly
  what the file held. A read that meets no such integer pays nothing. It is under both ways to open a store:
  `RawConnection` (what `openRaw` returns: hooks, doctor, `stores`, backups) and the wrapper (`openNodeSqlite`).
  Rows read one at a time (`iterate`, two readers) are read with whole integers from the start.
  A write that returns such an integer (`RETURNING`) has been done; it throws as before and is never run again.
- `src/packet-limit.ts` `isoMoment` and `onCalendar`: "unknown (no calendar holds 1000000000000000000 seconds)". In that
  module because every hook already loads it.
- `src/flat-store.ts`: the recency rank in `query`, and the order of sessions in `runRetentionSweep`.
- Charter: scenario "an entry dated past any calendar stops no search and no export" in `features/journal-handoff.feature`.
  `features/DESIGN.md`, `CHANGELOG.md` (two lines new; the sentence of D1863's line that said a search can still fail is gone),
  `AGENTS.md` (one bullet).

### The readers, from the source

I listed every `toISOString` and every read of `created_at` in `src`.

| reader | writes a stored entry's moment as | now |
|---|---|---|
| status: resume pointers, pending supersessions (`server.ts`) | text | `isoMoment` |
| read of a run: opened, closed, launched, last heard, archived; an imported account's `held_at`, which is the file's own field (`run-read.ts`, `heard-at.ts`) | text | `isoMoment` |
| a leg's first message: briefs and checkpoints (`first-moment.ts` `momentText`) | text | `isoMoment` |
| the line beside a workflow's result (`workflow-result-line.ts`) | text | `isoMoment` |
| the entries the retention sweep leaves for a session and for a run's calls, and its archive's note (`flat-store.ts`) | text | `isoMoment` |
| a compaction summary's line on a hit (`session-registry.ts` `clientKindLine`) | a day | "an unknown date"; the hit gives the number |
| search hits, exports, exports to a file, key lookup, a run's rows, both merges | the number | the number, read rounded |
| "referenced by", an id's candidates, briefs, lanes, the packet's pointers, the sidecar | an age | unchanged: it throws on no number (D1863) |
| the packet's handoff line (`checkpoints.ts`) | text | unchanged: D1863 says "its date unreadable" |

Read and left, since this machine's own clock writes them and no file does: forks and fork moves, session ends and starts,
the lanes of `search-aside.ts`, field checks, the gap ledger, held and staged events, leases, late runs, resumed and failed turns,
install's record, the bindings.

## What the order by time does with such an entry

- **The ranking.** Before, an entry dated in the future of everything had recency rank 0 for good. At weight `0.25` that
  puts it ahead of an equal match, and of a slightly better one that enough newer entries precede. Now it ranks as the oldest.
- **`sort_by`** orders by the numbers, as before: `1e18` is first in "newest first".
- **A date a calendar holds, ahead of this clock** (the year 2096), still ranks as the newest: "For the owner", item 1.

## An entry whose id cannot be typed

It can be deleted by the id a search gives. The reply is JSON, so the id is whole and its breaks are escaped, and
`treecontext_delete` takes it back. Tested with line breaks, 5,000 characters, a NUL and half a surrogate pair, and with
the built server over stdio. The id as a packet line prints it still deletes nothing where it was cleaned or cut (D1860).

## Tried and rejected

- `CAST(created_at AS REAL)` in every read, as D1863 does in three: some hundred places, the next one is forgotten, and a
  number in the metadata still fails. The three casts stay; they are u31's.
- Reading every integer whole always: it would cost each read, for a case no real file is known to hold.
- A field in words beside a hit's `createdAt`: a caller reads that field as a number, and the number is there.

## What surprised me

- **Mending the sweep made something worse reachable.** A restored archive's entry dated `1e18` made the sweep fail.
  Mended, the sweep took that entry's session as the present one and moved the real present session to the archive (run).
  So D1889 covers the sweep too, in one line. A handoff's lane was never affected: it is ordered by its import (D221).
- An imported account of a workflow's run has a date of its own inside the metadata (`held_at`), and its read failed too.

## Choices a reviewer is likely to question

- The read is mended under the connection, for every column, not for dates alone. No integer treecontext itself writes passes 2^53.
- `1e999` in a file is Infinity. JSON has no such number, so a hit gives its date as `null`, and so does an exported file:
  imported again, that entry gets the moment of the import. The status says "no calendar holds Infinity seconds".
- D1863's row is left as it stands, and D1887 `amends` it: its last clause no longer holds.

## Claims of the notes found wrong

- None. The review's "nearly every search" holds: "rework the importer" fails on the base, through the built server.

## Tests run

On the final source unless said, load 5 to 12; the last mutants ran at 30 to 40.

- `tests/odd-dates.test.ts` 31, on Node 26.15.1; 30 of them on Node 24.24.0 (the last was written after). Fifteen numbers through every reader; the
  finding's file through the real import tool and the real hooks; 2,000 numbers over `isoMoment`.
- Scenarios by name: the new one, 20 of 22 of `journal-handoff`, the recency one of `journal-search-modes`: passed.
- Before D1889's line on the sweep and otherwise on the final source: 45 files that open, wrap, back up or migrate a store
  (358 tests), and 22 that name the search, the status, the runs, the sweep, the packet or a merge (649): passed. After it: `retention-archive`,
  `retention-door-rows`, `retention-config`, `search-placement`, `feature-guards`, `mutation-table-guard`, `release-notes-words`,
  `hook-imports` (89): passed.
- The built server over stdio and the built command, in a throw-away home, the base beside the branch: on the base the search
  "rework the importer", the whole export and `treecontext export` fail; on the branch all work, and the entry is deleted
  by the id the search gave.
- Typecheck, lint, release-scan: clean. Docket lint with the corpus: 151 on the base, 154 now, the three `[inferred]` marks.
- One failure looked like load: the control of D1767's mutant did not load at a load of 36. Run again alone: green, and
  the mutant RED.

## Revert checks and mutants

- The probe over the readers was run on the base first: every search, export, status, key lookup, store merge and sweep failed for
  `1e18`, and the status alone for `9e15`, `1e300` and `1e999`.
- `tests/mutants/u37-odd-dates.json`: 28 rows, all RED: one for each place a moment is written, and each rule of the read.
- Other units' rows within 12 lines of a line I changed: 37, all RED, and u31's four of D1863. One was re-aimed to the new text
  (`fx9-bind-reading.json`, D642). The other rows in the files I changed were not run.

Counts for the new bindings: hollow 0 / half-lit 0 / vacuous 0 / narrowed 1 / unlit 1 / absent 0 / mirror 1.
Narrowed: a workflow run's `opened_at` is read from a census built by hand. Unlit: the other moments of a run's read (closed,
noticed, archived, launched) have no odd date of their own under test; they call the same helper. Mirror: the property over
`isoMoment` restates the calendar's end; three literal texts beside it do not.
Provenance: the files are written by the tests, as someone who edits one would.

## Not done

- Refusing or changing anything at the import (the brief).
- The full suite, the whole shards, a driven Claude Code session, Windows and macOS.
- `new DatabaseSync` in `install-state.ts`: install's own record, no journal.

## For the owner

1. **A date ahead of the clock that a calendar holds still counts as the newest (found, not changed).** Example, run: an entry
   dated 2096 ranks ahead of an equal match from today. In a restored archive (not a handoff) it also makes its session
   the present one, and the retention sweep then moves the real present session to the archive; nothing is lost, but
   it leaves the journal. Released builds do both. The case against a change: a clock a few minutes ahead is ordinary, and D184
   says a sender's clock is disclosed, never corrected. I recommend that the ranking and the sweep take a date more than
   five minutes ahead (the slack D184's line already uses) as the moment the entry was imported, and that the date shown stays as written.
   **The lists that give the newest first still take a date no calendar holds as the newest (the review ran it, on base and
   branch).** Example: a checkout has a real brief, then a file brings a brief and a chapter summary dated `1e18`. A fresh start's
   packet shows only the file's brief, as "0 minutes old", for good, and the handoff's line names the entry dated `1e18` as the
   file's newest chapter summary, ahead of one with a real date. The packet's pointers and the status's list order by the same
   number, so they begin with such an entry too. The case against a change: it touches how the packet picks its lines, item 2 of u31's
   hand-over already asks about the brief, and D1889 rules on the ranking and the sweep alone. I recommend that these lists take such a
   date as the oldest, as D1889 does, in one change with the answer to u31's item 2.
2. **A file whose date is not a number is refused whole, with words nobody can use (found, not changed).** Example, run:
   `"createdAt": "abc"` on one entry of ten, and the import tool says "NOT NULL constraint failed: nodes.created_at"; none of
   the ten lands. The case against: nothing wrong lands, and no exporter writes such a file. I recommend that the entry is
   counted as malformed and the others land, as an entry that is not an object already is (D221).
3. **D1887 to D1889 as rulings.** The case against: D1889 gives up a date's place in the ranking on this build's word alone. I
   recommend ratifying all three: each only takes effect on a date that cannot be true.

## After the review

Review: `docs/build/beta.6/review-u37-odd-dates.md` (mergeable with notes). By another agent than the builder.

| note | what was done |
|---|---|
| 1 | "since `0.1.0-beta.3`" for D1887 in `CHANGELOG.md`, the row's comment in `features/DOCKET.md` and `features/DESIGN.md`. The releases before it read with better-sqlite3, which rounds such an integer. D1889's "since `0.1.0-beta.1`" stands. No row's text changed |
| 2 | the lists that give the newest first are in item 1 of "For the owner", with the review's example. No code |
| 3 | `src/field-check.ts` writes its moments with `isoMoment`: one import for the helper it had. A restored archive gives a launch its `unlisted_at`, so the doctor lost its rows "Workflow runs" and "Session ends" |
| 4 | a third, older entry in the ranking's test, and the review's mutation as a row |
| 5 | `noticed_at` and `launched_at` of a run's read, through the restore and the real export tool, in the test of note 3 |

**A sentence above is wrong.** "Read and left, since this machine's own clock writes them and no file does" does not hold for
field checks and for workflow launches: `restoreArchivedHeldRows` takes a launch's moments from the archive. The rest of that list the review
read and agrees with. No changelog line for note 3: only the library's plain import restores an archive, no tool or command does.

**Found beside it, not this unit's, not changed.** A restored checkpoint whose number is `1e18` makes every later checkpoint under that
key fail: on the base with "Value is too large", on this branch with "UNIQUE constraint failed", since one past `1e18` is `1e18` again
(the review ran it). A handoff file cannot do it, its number being a claim, and D1887 promises no insert.

**Run**, at a load of 5 to 10, no failure that looked like load: `tests/odd-dates.test.ts` (32), `field-check`, `release-notes-words`,
`feature-guards`, `mutation-table-guard`, `import-cycles`, `import-graph-cycles`: passed. Typecheck, lint, release-scan: clean. Docket lint with the corpus: 154, as before.
Mutants: the four new rows (29 to 32) and D1889's two (26, whose filter follows the test's new name, and 28): 6 RED. Row 30 is note
3's fix undone, so it is its revert check too. The built `doctor`, in a throw-away home, after a restore
whose launch has `unlisted_at` of `1e18`: both rows are there. (`import-cycles` starts the built command: it failed until this worktree was
built.) Not run: the full suite, the other rows of the changed files.

Counts for the new bindings: hollow 0 / half-lit 0 / vacuous 0 / narrowed 1 (the test reads the doctor's row by its own two functions, not by the command) / unlit 0 /
absent 0 / mirror 0. Still unlit from before: `closed_at`, `archived_at`, `imported_at` and the client's words of a run's read.
