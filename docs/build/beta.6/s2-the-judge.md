# Hand-over: s2-the-judge (beta.6 batch 13), builder

Branch `b6/s2-the-judge`, from de88f8ec. Docket D1920 (`[V]`, the owner's ruling of 2026-12-26, amends D1778) and D1921
to D1924 (`[I]`). No migration. Nothing under `src/` changed but a comment. No scenario changed: the unit builds an
instrument, not a behaviour. How to use and read it: `bench/README.md`, "The page judge".

## The two ruled numbers, judged

*Corrected after the review (F1, F2, N5): the first table was read from 80 entries of each set a journal, and said no
set is flagged. This one reads every entry.*

Served against `ruled-2026-12-26` (a report at 0.5, recency 0.1), over read-only copies of five real stores together.
A is the served rule, B the ruled one. "Read" is how many of the set's entries were read, of how many there are.

| set | read | n | on page, A | on page, B | first, A | first, B | left | came | p | outcome |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| P2 developer's turn, six rarest words | 1480 of 1480 | 1280 | 1164 | 1266 | 856 | 1160 | 1 | 103 | <0.0001 | holds |
| N curated note, six rarest | 345 of 345 | 345 | 339 | 343 | 291 | 333 | 0 | 4 | 0.1250 | holds |
| S helper's report, six rarest | 1943 of 1943 | 1888 | 1436 | 1745 | 921 | 1489 | 1 | 310 | <0.0001 | holds |
| V retired pointer, six rarest | 1078 of 1078 | 1078 | 1020 | 1036 | 712 | 835 | 0 | 16 | <0.0001 | holds |
| V14 retired pointer, opening fourteen | 1078 of 1078 | 1078 | 742 | 850 | 415 | 535 | 3 | 111 | <0.0001 | holds |
| **R an entry a note names in `refs`** | 1064 of 1064 | 1710 | 944 | 926 | 451 | 431 | **21** | **3** | **0.0003** | **flagged** |
| U an entry the agent then used | 228 of 228 | 228 | 224 | 224 | 41 | 40 | 0 | 0 | 1.0000 | holds (guard) |
| O1 orientation: the seat's pointer | 75 of 75 | 73 | 73 | 73 | 14 | 13 | 0 | 0 | 1.0000 | holds (guard) |
| O2 orientation: a hit under a day old | 75 of 75 | 75 | 40 | 40 | 15 | 16 | 0 | 0 | 1.0000 | holds |
| L report by its task's name (no real asker) | 366 of 366 | 366 | 15 | 43 | 1 | 9 | 0 | 28 | <0.0001 | holds |

Replies to the searches agents made (characters):

| copy | entries | replies | hits, A / B | windows, A / B | middle reply, A / B | pages changed | entries swapped |
|---|---:|---:|---|---|---|---:|---:|
| A | 22,477 | 68 | 985,274 / 1,011,615 | 270,190 / 274,092 | 18,186 / 18,652 | 31 | 24 |
| B | 20,263 | 69 | 743,614 / 749,716 | 554,950 / 558,274 | 16,662 / 16,750 | 47 | 37 |
| C | 20,724 | 353 | 4,189,185 / 4,185,284 | 868,874 / 870,132 | 10,078 / 10,435 | 55 | 42 |
| D | 5,616 | 67 | 1,036,664 / 1,066,169 | 390,837 / 403,980 | 19,198 / 19,198 | 36 | 23 |
| E | 8,813 | 28 | 440,651 / 476,775 | 162,098 / 155,992 | 19,906 / 17,954 | 9 | 5 |

**R is flagged**, on the five together and on journal A alone (12 left, 2 came, p 0.013). No other set is, and no guard
fails. Eighteen fewer of 944 linked entries are on the page, 2%. **S5 waits for the owner on it** (For the owner, 1).

- **It is recency's.** R alone, every entry, five journals:

  | against the served rule | left | came | p | outcome |
  |---|---:|---:|---:|---|
  | both ruled numbers | 21 | 3 | 0.0003 | flagged |
  | recency 0.1 alone | 21 | 2 | <0.0001 | flagged |
  | a report at 0.5 alone | 1 | 2 | 1.0000 | holds |
  | a report at 0.5, recency 0.15 | 17 | 2 | 0.0007 | flagged |
  | a report at 0.5, recency 0.2 | 5 | 2 | 0.4531 | holds, leaning down |

- **What recency 0.2 would keep of the gains** (left / came, with a report at 0.5): P2 2 / 52, S 6 / 267, N 0 / 3,
  V 0 / 9, V14 1 / 35; at 0.1 they are 1 / 103, 1 / 310, 0 / 4, 0 / 16, 3 / 111. U and O1 lose nothing at either.
- **Where the 21 went.** Asked for a page of twelve under the ruled two, 13 stand third to fifth (a page of three gives its
  last place to the seat), 6 sixth to tenth, 2 eleventh.
- **The other cost, on the generated arm.** At recency 0.1 the orientation slice falls from 53% to 42% (six queries);
  README's table of the arm has it. On real journals the seat's pointer is on every page (O1).
- **U is mostly one store.** 199 of its 228 come from copy C, where helpers mined the journal with filters and listings
  by time; the other four give 29. The guard is thin where it matters most, the main agent's own searches.
- **What the size leaves out.** A reply's asides are the query tool's, not a rule's, and are not counted. S4 changes the
  asides: this judge cannot judge it.

**The migration mode, on five real old copies.** All five live stores are still at schema 54. Each as kept against
migrated to 56, the served rule in both, every entry read (left / came):

| copy | U: n, left | S, reports | P2 | R | outcome |
|---|---|---|---|---|---|
| A | 6, 0 | 75 / 86 | 5 / 9 | 4 / 4 | holds |
| B | 5, 0 | 25 / 46 | 16 / 12 | 0 / 0 | holds |
| C | 199, **2** | 16 / 38 | 3 / 8 | 0 / 0 | **U guard failed** |
| D | 15, **1** | 1 / 0 | 1 / 0 | 2 / 0 | **U guard failed** |
| E | 3, **1** | **18 / 5** (p 0.011) | 3 / 0 | 0 / 0 | **U guard failed, S flagged** |
| together | 228, **4** | 135 / 175 | 28 / 29 | 6 / 4 | **U guard failed** |

That is migrations 055 and 056, already merged; nobody had measured them. Reports gain on the five together and lose
on E.

## Built

- **The judge**, `bench/page-judge.ts`: `judge` (`:128`), one pair of sides over one journal; `judgeRules` (`:206`), two
  rules over each kept copy; `judgeCopies` (`:216`), one rule over two copies; `renderJudgement` (`:256`); the command
  (`run`, `:283`). Every page is `store.query` with the side's rule in it (`pageOf`, `:105`). `npm run bench:judge`.
- **The rules**, `bench/rules.ts`: `served`, `before-2026-12-26`, `ruled-2026-12-26`, and a spelling that lays numbers
  over a name (page size, window, seat and chapter placement included).
- **Kept copies**, `bench/lib/judge-copies.ts`: `keepCopy`, `setsFolder` (refuses this repository and any other,
  links followed), `workOn` (the copy of a copy), `rewindTo` (a private copy taken back to a moment).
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
   the run's time (ten minutes for five stores, every entry read).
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

- `tests/bench/page-judge.test.ts` 34 (26 before the review), `tests/bench/mature-arm.test.ts` 1, `tests/bench/start-reads.test.ts` 18: green,
  with the rest of `tests/bench`, the feature guards, the mutation-table guard, `search-page-weights`, `client-kinds`
  and the `journal-recall` shard (9 files, 170 tests).
- Mutants: `tests/mutants/s2-the-judge.json`, 42 rows, 42 RED (the revert checks); u16's two rows on start-reads, RED.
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

*Items 1 to 3 corrected after the review; the first version asked them on wrong numbers.*

1. **Recency 0.1, now that its cost is known. S5 needs this answered.** The entries a note links to leave the page more
   than chance allows: 21 left, 3 came, of 944. *Example:* a note names the decision it follows; searched by the note's
   own opening as of that day, the decision was on the page of three and now stands fourth. *What is ruled:* a report at 0.5 and recency
   0.1 (2026-12-26), before this was measured.
   - **A.** Keep 0.1. *Weakness:* the loss above stands, and links are how work is traced back.
   - **B.** Recency 0.2. R is then within chance (5 left, 2 came). *Weakness:* half the gain in developer's turns goes
     (52 come on and not 103), two thirds of it in retired pointers by their opening (35, not 111), and 43 of the 310
     reports.
   - *0.15 is no middle way:* R is still flagged (17 left, 2 came).
   - *Recommendation:* A. The loss is 2% of one set; in the others 572 searches gain their entry and 5 lose it, a linked entry is reached by
     its id without a search, and no entry an agent went on to use left a page. *Against it:* those other sets search an
     entry by its own words, which favours less recency by construction; R is the one large set that does not, and U is
     thin.
2. **A loss within chance.** *Example:* at recency 0.2, R loses 5 and gains 2, p 0.45: "holds", leaning down. *Against:*
   a reader may stop at "holds" and miss a small loss; the first version of this page did. *Recommendation:* keep the
   three outcomes, now that every entry is read and a sample is said, and have a change's hand-over name every set that
   leans down.
3. **What the merged migrations took off pages.** Four entries an agent had used, of 228, on three journals of five; and
   on one journal reports lose, 18 against 5, though the five together gain. *Recommendation:* still no change, for
   another reason than before: the migrations put words where D1823 to D1825 rule they belong, reports gain overall,
   and the report weight of S5 brings reports on in every journal (13 on journal E, none lost). *Against:* U's guard may lose
   none, and it lost four; S5's two numbers bring none of them back in the count (224 before and after).
4. **Where kept copies live.** None was left behind: mine are deleted. *Recommendation:* name one folder outside every
   repository and keep a copy of three stores before S5, so that S5 and later changes are judged on the same journals.

## After the review

Review: `docs/build/beta.6/review-s2-the-judge.md`, of head 0026dc67: FIX FIRST, five findings and five nits. Each was
reproduced before it was fixed, on fresh read-only copies of the same five journals (one had grown by 95 entries), deleted
since. All ten are fixed. No finding was judged wrong. Nothing under `src/` changed.

| Finding | Reproduced by | Fix | Commit |
|---|---|---|---|
| F1, a sample decided R | the builder's command: R 10 left, 1 came, p 0.012, flagged; every entry: the table above | no sample unless `--sample` asks; "80 of 742" beside each set, in the table and the JSON; an outcome read on one says "on a sample", and README and the output say what that is worth; this page corrected | c56c8948, this commit |
| F2, the migrations on five journals | the mode on each: the review's counts of U exactly; read whole, E's reports are flagged | this page corrected; no code | this commit |
| F3, copies of different days | journal E as it stood seven days before against now: P2 4 left and 1 came, S 4 and 0, V14 3 and 0, as the review has them | both sides' entries, and how many each holds alone, printed above the table with the words that no outcome is then the change's alone | 4dc58961 |
| F4, a released rule moves | the served table's tool weight and page changed: `before-2026-12-26` changed with it | every number of the two rules written out; the test holds them by a literal | 5a366c6e |
| F5, rules no test held | the reviewed tree with each of the nine mutated in turn: 26 of 26 green every time (a subagent's scope as the judge applies it was held; whom a recorded search is taken for was not) | a case and a mutant for each of the nine | a0a491ee; the second retirement in 876a875b |
| N1, the sample's end | the new test | the last entry is always drawn | 63432bed |
| N2, a clone taken as the folder | a clone of this branch: a copy was kept in it | any folder inside any git repository is refused | d4c1d339 |
| N3, the asides | by reading | said above | this commit |
| N4, an imported entry's moment | the mutant that takes the fix out: the new test red | it counts from its import; a merge leaves no moment, and that is now in "what it cannot say" | 876a875b |
| N5, the arm's orientation slice | README's table | said above | this commit |

**N4 on the real journals.** One holds 13 imported entries. Counting them from their import changed the
characters of its recorded replies (hits 754,614 to 743,614) and one fewer of its 69 pages differs between the rules; its
sets read as of a moment (R, U, O) count exactly as before. The 305 entries another holds came by a merge, which
keeps no moment: they count from their own, as before.

**Two things a next reader should know.**

- *The whole read takes longer.* About ten minutes for the five journals, half of it the largest. `--only` splits a run.
- *Refusing any repository is wider than asked by D1921's first words.* Someone whose home folder is itself a repository
  must name a folder outside it. The rows D1921 to D1923, mine and unread by the owner, were changed to say what is built;
  D1920 was not touched.

**Run after the fixes:** all of `tests/bench`, the feature guards and the mutation-table guard (6 files, 97 tests), the 42
mutants of this unit, typecheck, lint, release-scan, all green; docket lint with the corpus 223, as before. **Not run:**
the whole suite, the whole mutation table, Windows, macOS.

Bindings, of the tests: the review's absent 8 and "as of" are now held. Half-lit 1 (Claude Code's shape alone), narrowed 1
(the tool comparison leaves out one caller), unlit 1 (Windows and macOS). Hollow, vacuous, absent, mirror: none known.
