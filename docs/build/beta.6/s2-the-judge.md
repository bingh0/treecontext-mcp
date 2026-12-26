# Hand-over: s2-the-judge (beta.6 batch 13), builder

Branch `b6/s2-the-judge`, from de88f8ec. Docket D1920 (`[V]`, the owner's ruling of 2026-12-26, amends D1778) and D1921
to D1924 (`[I]`). No migration. Nothing under `src/` changed but a comment. No scenario changed: the unit builds an
instrument, not a behaviour. How to use and read it: `bench/README.md`, "The page judge".

## The two ruled numbers, judged

Served against `ruled-2026-12-26` (a report at 0.5, recency 0.1), over read-only copies of five real stores together.
A is the served rule, B the ruled one.

| set | n | on page, A | on page, B | first, A | first, B | left | came | p | outcome |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| P2 developer's turn, six rarest words | 332 | 303 | 331 | 228 | 304 | 0 | 28 | <0.0001 | holds |
| N curated note, six rarest | 189 | 186 | 188 | 162 | 184 | 0 | 2 | 0.5000 | holds |
| S helper's report, six rarest | 348 | 274 | 321 | 170 | 287 | 1 | 48 | <0.0001 | holds |
| V retired pointer, six rarest | 342 | 314 | 322 | 205 | 245 | 0 | 8 | 0.0078 | holds |
| V14 retired pointer, opening fourteen | 342 | 234 | 268 | 107 | 140 | 1 | 35 | <0.0001 | holds |
| **R an entry a note names in `refs`** | 397 | 238 | 232 | 131 | 122 | **7** | **1** | 0.0703 | holds, leaning down |
| U an entry the agent then used | 226 | 222 | 222 | 41 | 39 | 0 | 0 | 1.0000 | holds (guard) |
| O1 orientation: the seat's pointer | 73 | 73 | 73 | 14 | 13 | 0 | 0 | 1.0000 | holds (guard) |
| O2 orientation: a hit under a day old | 75 | 40 | 40 | 15 | 16 | 0 | 0 | 1.0000 | holds |
| L report by its task's name (no real asker) | 282 | 13 | 32 | 0 | 8 | 0 | 19 | <0.0001 | holds |

Replies to the searches agents made (characters):

| copy | entries | replies | hits, A / B | windows, A / B | middle reply, A / B | pages changed | entries swapped |
|---|---:|---:|---|---|---|---:|---:|
| A | 22,382 | 69 | 924,893 / 949,414 | 213,294 / 217,096 | 16,925 / 17,794 | 32 | 25 |
| B | 20,263 | 69 | 754,614 / 760,716 | 561,109 / 564,433 | 16,750 / 16,944 | 48 | 37 |
| C | 20,724 | 353 | 4,189,187 / 4,185,286 | 868,874 / 870,132 | 10,078 / 10,435 | 55 | 42 |
| D | 5,616 | 67 | 1,036,664 / 1,066,169 | 390,837 / 403,980 | 19,198 / 19,198 | 36 | 23 |
| E | 8,813 | 28 | 440,651 / 476,775 | 162,098 / 155,992 | 19,906 / 17,954 | 9 | 5 |

No set is flagged and no guard fails, on the five together or on any one. The one cost is R: the smaller push for newer
entries lets a note's neighbours in time go, two each on B, C and E and one on D. S5 can build on this.

- **U is mostly one store.** 199 of its 226 come from copy C, where helpers mined the journal with filters and listings
  by time; the other four give 27. The guard is thin where it matters most, the main agent's own searches.
- **The migration mode, on a real old copy.** One live store (5,616 entries, the journal of copy D) is still at schema
  54. As kept against migrated to 56, the served rule in both: U **guard failed** (1 of 15 left), R 2 left and 0 came, S
  1 left and first places 17 to 21, P2 1 left, V14 1 came; the seat's pointer first on 0 pages before and 3 after.
  That is migrations 055 and 056, already merged. One entry on one store; nobody had measured it.

## Built

- **The judge**, `bench/page-judge.ts`: `judge` (`:124`), one pair of sides over one journal; `judgeRules` (`:200`), two
  rules over each kept copy; `judgeCopies` (`:210`), one rule over two copies; `renderJudgement` (`:239`); the command
  (`run`, `:264`). Every page is `store.query` with the side's rule in it (`pageOf`, `:101`). `npm run bench:judge`.
- **The rules**, `bench/rules.ts`: `served`, `before-2026-12-26`, `ruled-2026-12-26`, and a spelling that lays numbers
  over a name (page size, window, seat and chapter placement included).
- **Kept copies**, `bench/lib/judge-copies.ts`: `keepCopy`, `setsFolder` (refuses this repository and any checkout of
  it, links followed), `workOn` (the copy of a copy), `rewindTo` (a private copy taken back to a moment).
- **The sets**, `bench/lib/judge-sets.ts`, and **the mark**, `bench/lib/judge-mark.ts`.
- **What both instruments read of a journal**, moved out of `start-reads.ts` into `bench/lib/journal-reads.ts`.
- **`bench/start-reads.ts`**: the mark of 2, its comparison by count and the own-row counts are gone. It still samples
  80 prompts, only to count pages that show a report twice. The sample is now spread evenly to the newest prompt (it
  took the oldest 80 of any list shorter than 160) and leaves out what the client delivered, by the product's reader.
- **The synthetic arm**, mapping 5: a report a session, the slice `report-lookup` (12), asked from the main lane.
  `history.jsonl` got no new line.

## Choices a reviewer will question

1. **"As of" a moment is a private copy taken back to it,** newest first, by the store's own delete. So the store's own
   search answers, word counts and common words of the day included, and no search is written again. It costs most of
   the run's time (five minutes for five stores).
2. **A copy judged "as kept" has its private copy marked with this build's schema number,** because this build opens no
   older store without migrating it. The kept file is not touched. Where a migration not run made something the search
   reads, the searches fail and the judge stops and says so.
3. **A loss within chance is "holds" with a leaning.** The brief's words leave it without an outcome.
4. **O1 is asked of the store pointer by pointer,** the way start-reads does, never read from the seat.
5. **Recorded searches are read from the captured call's text.** A test sends every search of S1's generated journal
   through the composer, the reader and the store, and holds the page to the real query tool's.
6. **L reads the task's name from the Agent call's own row,** so a workflow's helpers, whose names are only in the
   client's files, are not in it.
7. **An unforeseen error prints its kind alone,** since a message may quote a search.

## Surprises

- `U` in the first design held 39 pairs over six stores; it left out filtered, adaptive and time-ordered searches. The
  judge runs every search as asked, so it needs no such cut.
- A mutant of the refusal wrote a generated copy into `bench/`; the test now removes it. None was committed.

## Tests

- `tests/bench/page-judge.test.ts` 26, `tests/bench/mature-arm.test.ts` 1, `tests/bench/start-reads.test.ts` 18: green,
  with the rest of `tests/bench`, the feature guards, the mutation-table guard, `search-page-weights`, `client-kinds`
  and the `journal-recall` shard (9 files, 170 tests).
- Mutants: `tests/mutants/s2-the-judge.json`, 24 rows, 24 RED (the revert checks); u16's two rows on start-reads, RED.
- `bench:falsify` on the arm: all eight right. Typecheck, lint, release-scan clean. Docket lint with the corpus: 223
  (220, four new `[I]`, one fewer since D1778 is amended).
- **Not run:** the whole suite, the whole mutation table, Windows, macOS.

**What the property test covers:** every invented word, every entry's id, every path and session name of the generated
journal, against every line and the JSON. It is a generated journal; on the five real copies I read the output by eye.

Bindings: no scenario is bound here, so the charter counts are all 0. Of the tests: half-lit 1 (only Claude Code's
captured shape is read; Codex's under treecontext's tool name is unproven, Antigravity CLI's is not read), narrowed 1
(the tool comparison leaves out the generated caller whose scope depends on a live helper), unlit 1 (Windows and
macOS). Hollow, vacuous, absent, mirror: none found by me.

## For the owner

1. **A loss within chance.** *Example:* R loses 7 and gains 1, p 0.07. It reads "holds", leaning down. *Against:* a
   reader may stop at "holds" and miss a real small loss; six lost and none gained would be flagged. *Recommendation:*
   keep it, and have a change's hand-over name every set that leans down, as this one does.
2. **R's lean under the two ruled numbers.** *Against accepting it:* a note's links are how work is traced back.
   *Recommendation:* accept it. The same change brings on 28 prompts, 48 reports and retired pointers (8 and 35, by two sets of words), and no entry an
   agent used left a page.
3. **The entry the merged migrations took off a page an agent used.** *Recommendation:* no change; one entry on one
   store. Run the migration mode on two more old stores before the release, while some are still at schema 54.
4. **Where kept copies live.** None was left behind: mine are deleted. *Recommendation:* name one folder outside every
   repository and keep a copy of three stores before S5, so that S5 and later changes are judged on the same journals.
