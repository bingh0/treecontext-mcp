# Hand-over: s1-one-ranking-function (beta.6 batch 13), builder

Branch `b6/s1-one-ranking-function`, from 76a3871. Docket D1915 (`[V]`, the owner's ruling of 2026-12-26) and D1916 to
D1919 (`[I]`, the build's readings). No migration. No scenario text changed. No page changed.

## What it is

Before: what decided a page of a search was spread over `src/flat-store.ts` (the candidates, fusion, chapter over
bookmark, the seat, the adaptive count), `src/server/server.ts` (a second time filter, two re-sorts, the namespace
weights, the defaults) and four homes of served numbers.

Now, for every search:

```
what was asked ──planPage──▶ the plan: how many candidates, which stages, which numbers
the store      ──SQL──────▶ the candidates the plan asks for, in lexical order
the candidates ──rankPage──▶ the page
```

`src/search-page.ts` is a leaf with no SQL. It holds the one table, `planPage` and `rankPage`. The store reads
candidates and hands them over. The query tool hands the store what the call asked and the served table, and does
nothing to what comes back.

**What the next units change, and where.**

| Unit | Change | Place |
|---|---|---|
| S5, a report at 0.5 | one number, and the handshake's words (below) | `SERVED_RULE.weights.summary` (`src/search-page.ts:144`) |
| S5, recency at 0.1 | one number, and the handshake's words (below) | `SERVED_RULE.recency` |
| S4, the reply's words | reads the same eligibility the search reads | `FlatStore.eligibility` (`src/flat-store.ts:3640`) |
| S2, the judge | hands a search another table | `QueryOptions.rule`; the package exports `SERVED_RULE`, `LIBRARY_RULE`, `RankingRule` |

**What S5 reaches beyond the query tool.** `LIBRARY_RULE` is the served table with three numbers changed, so a
report's weight reaches every library caller, the recovery snapshot's quotes after a compaction among them
(`ingestion.ts:892`), and recency reaches none of them (D273). The attack's S4 asked for this to be said.

Each of the first two re-records the generated journal's pages (below), and the diff of that file says which pages
moved. The tool's descriptions read their numbers from the table, so S5 need not touch their words for the numbers
(the sentence about the date recency was lowered is prose and is S5's to reword).

**Corrected after the review (N6).** That is true of the tool's descriptions and not of the handshake's long form:
`src/server/instructions.ts:71` and `:81` spell out "assistant 0.25, tool 0.1" and "recency_weight 0.25" in prose, and
`:72` says a subagent's summary "weighs as assistant". S5 rewords those lines. It cannot ship unseen: with recency at
0.1 three tests go red (run after the review: one scenario of `journal-agent-surface`, two cases of
`tests/server/query-telemetry.test.ts`).

## Built

1. **The table.** `SERVED_RULE` (`src/search-page.ts:143`): the weight of each index column and a report's own, recency,
   the fusion's constant and its tie, the page size, the window, the adaptive ceiling and (after the review) the three
   numbers of where an adaptive page is cut, the five numbers of how many candidates are read, chapter over bookmark,
   the seat, the two numbers of the common words. Each field's comment names the row that rules it. `LIBRARY_RULE`
   (`:163`) is the same with recency 0, a page of five and no window. Both are frozen (after the review).
2. **The plan.** `planPage` (`:231`) settles every default against a rule and says which stages run. `recencyAsked`
   (`:226`): the served recency is not given to an adaptive call nor to a listing by time.
3. **The page.** `rankPage` (`:428`), seven stages in one order, each a function of its own: `fuseRecency` (`:318`),
   `countAdaptive` (`:346`), `placeChaptersAboveBookmarks` (`:363`, moved from `checkpoints.ts`, which does not
   re-export it: see "Surprises"), the cut, `seatLast` (`:388`), `listByTime` (`:399`), `weighNamespaces` (`:412`).
4. **One reading of how new an entry is.** `newnessOf` (`:303`), D1889's rule. The fusion reads a date through it and
   nowhere else.
5. **A report's weight, read from the row.** `scoreSql` and `scoreParams` (`src/persistence/fts.ts:96`, `:108`): the
   prose column's weight is chosen by the row. `summaryRowSql` (`src/persistence/fts-columns.ts:90`) and `toolsDoorSql`
   (`src/persistence/capture-marks.ts:94`) say in SQL what `isSummaryRow` says. No column, no migration.
6. **One assembly of a search's predicates.** `FlatStore.eligibility` (`src/flat-store.ts:3640`): the fence, the scope,
   the time range, the filter's flat keys, and what is sifted after the read. The search, the seat's probe past the
   candidates and the aside (`searchAside`, `:1244`) read it. The aside assembled its own before.
7. **The store's search.** `FlatStore.query` (`:3700`): the plan, the candidates, the seat's pointer, `rankPage` (`:3821`),
   then the hits' text and windows. The windows are claimed in the order the page ranked.
8. **The query tool.** `src/server/server.ts:1507` to `:1552`: what the call asked, and `rule: SERVED_RULE`. The second
   time filter, the two re-sorts, the second namespace exclusion and the namespace re-rank are gone from the handler
   (`:1715`). The schema's defaults and the numbers in its descriptions are read from the table (`said`, `:357`).
9. **The library.** Three new options on `store.query`: `rule`, `listing`, `namespaceWeights`
   (`src/core/types.ts`). `src/index.ts` exports the two rules and the type.
10. **The old names stay as readers of the table:** `DEFAULT_ROLE_WEIGHTS`, `DEFAULT_RECENCY_WEIGHT`,
    `SHADOW_RECENCY_WEIGHT`, `DEFAULT_CONVERSATION_WINDOW`. Ten test and bench files import them.
11. **The benches** `start-reads.ts`, `arms/mature-journal.ts` and `recency-sweep.ts` name the served rule.

## Every caller, and the rule it gets

Listed from the source (`grep "\.query("` over `src`, `bench`, `scripts`). The attack found the design's list short;
this is all of them.

| Caller | Rule | Notes |
|---|---|---|
| The query tool, `server.ts:1715` | `SERVED_RULE` | every option of the call laid over it |
| The telemetry's shadow search, `server.ts` | `SERVED_RULE` | recency turned the other way; no adaptive count, window or namespace weights |
| The recovery snapshot's searches, `ingestion.ts:892` | `LIBRARY_RULE` | twice its quota of hits, the claiming session's lane, no seat session: the seat is the lane's newest pointer |
| A program on the library, `store.query(text)` | `LIBRARY_RULE` | D273 keeps recency at 0 |
| `bench/start-reads.ts:273` | `SERVED_RULE` | no windows |
| `bench/start-reads.ts:277` (does the search match this pointer) | `LIBRARY_RULE` | no placement, so no seat |
| `bench/arms/mature-journal.ts:103`, `:164`, `:165` | `LIBRARY_RULE` | the served recency named, or the sweep's |
| `bench/arms/lme-s-questions.ts`, `lme-v2-goals.ts`, `code-fixture.ts`, `bench/lib/retrievers.ts`, `bench/cap-cost.ts` | `LIBRARY_RULE` | a page size alone |

## The proof that no page changed

**The differential check** was built first (commit f054ab6, on the base's source) and was green at every commit.

- **A generated journal** (`tests/search-page/corpus.ts`): about 800 rows written by hand with the marks each door
  stamps. Three checkouts, a `/clear` chain, helpers and their reports, pointers replaced in chains, bookmarks, briefs,
  the client's own side calls, deliveries, namespaces, files, equal scores at different dates, dates no calendar holds,
  two words most rows hold, and one word whose 110 candidates stand in a known order.
- **1,438 records** (`tests/fixtures/search-page/generated-pages.json`), made by the build at 76a3871: 1,437 searches
  through the query tool (seven callers, two of them subagents told by a call record) and through the library, with
  every option one at a time and mixed; and the query tool as `tools/list` gives it. Each record is the page in short
  and a hash of the whole reply: every hit, its order, score, text and window, the adaptive decision, every aside.
- **The test** (`tests/search-page-differential.test.ts`) holds this build against the recording: 1,438 of 1,438 the
  same. Its second case holds the library under the served rule against the query tool's page (95 pages).
- **The script** (`scripts/search-page-diff.ts`) records and checks the same, and runs two builds over a copy of a real
  store. It prints counts only.

**Is the check sharp?** Before any change to the source I mutated the base's search 21 ways (the seat first, the
fusion's constant, each size of the candidate list, the placement off, the adaptive count after the placement, a
weight, the server's recency, its re-rank reversed, and more). 17 turned it red at once. Four survived, and I
strengthened the journal until three did: the pool's floor, its per-place factor, and the sifted pool's. The fourth is
the same page by another route (the fusion's tie-break is what a stable sort already gives).

**Real stores, two builds, counts only.** The scout's ten copies (made read-only, at schema 56) and its 725 recorded
searches. Each run worked on its own copy of a copy, with the clock held one second after the store's newest entry.
The build at 76a3871 recorded; this build was checked against it.

Each recorded search was run:

- as recorded, as its session's own agent (so in its lane where the registry places the session);
- twice more with other options laid over it, from a cycle of 19 (adaptive, namespace weights, each order by time,
  recency 0 and 0.1, pages of 1, 2, 6 and 20, windows of 0 and 5, role weights, scope "all", filters, a time range);
- as the subagent that made it, where one did (300), told by a call record as the client's hook writes one;
- once through the library (an order by time taken in the store, no option at all, recency in the lane, adaptive).

| Store | Recorded searches | Replies compared | The same | Different | With hits / empty / an error | Seconds, before / now |
|---|---:|---:|---:|---:|---|---|
| A | 70 | 290 | 290 | 0 | 284 / 6 / 0 | 19.5 / 20.0 |
| B | 71 | 287 | 287 | 0 | 287 / 0 / 0 | 14.6 / 15.1 |
| C | 369 | 1,737 | 1,737 | 0 | 1,594 / 143 / 0 | 48.4 / 49.6 |
| D | 68 | 282 | 282 | 0 | 276 / 6 / 0 | 3.9 / 4.0 |
| E | 69 | 276 | 276 | 0 | 265 / 7 / 4 | 3.1 / 3.2 |
| F | 29 | 129 | 129 | 0 | 128 / 1 / 0 | 3.0 / 4.9 |
| four small | 49 | 199 | 199 | 0 | 191 / 8 / 0 | 4.3 / 4.0 |
| **all ten** | **725** | **3,200** | **3,200** | **0** | 3,025 / 171 / 4 | 96.8 / 100.8 |

"The same" is the whole reply: every hit, order, score, text, window and aside. The seconds are one run each on a
shared machine and are not a measurement; the whole came out 4% slower, which fits the score now reading a prose
row's kind (the attack measured 34.9 ms against 29.7 on the widest match).

What these runs do not say: a search is run over the store as it is today, not as it was when the search was made.

**Can this check fail on a real store?** Yes. With the source changed on purpose and then restored: recency at 0.1
made 92 of D's 282 replies differ, and a report's weight at 0.5 made 69 of B's 287 differ (56 of them the page; the
rest the adaptive count's confidence alone). Those are S5's two numbers, so S5 has its before and after here.

**The recorded sessions of the fixtures.** The five recordings of Claude Code 2.1.332 that hold searches were replayed
through the installed hooks into a store each, their recorded inserts made through this build's server
(`tests/search-page-fixtures.test.ts`, on demand: 62 s). Then the same script, the two builds over each store, every
recorded search as above.

| Recording | Rows | Recorded searches | Replies compared | The same | Different | With hits / empty |
|---|---:|---:|---:|---:|---:|---|
| `r-search` | 86 | 8 | 39 | 39 | 0 | 39 / 0 |
| `r-search-2` | 53 | 4 | 19 | 19 | 0 | 19 / 0 |
| `r-search-3` | 74 | 4 | 19 | 19 | 0 | 9 / 10 |
| `r-search-4` | 39 | 3 | 14 | 14 | 0 | 12 / 2 |
| `live-caller` | 26 | 5 | 24 | 24 | 0 | 9 / 15 |
| **all five** | | **24** | **115** | **115** | **0** | 88 / 27 |

These stores are small, so most of what the stages do (the candidates past the page, the seat past the candidates)
does not show in them. They say that the callers a real client makes (a workflow's subagents, an Agent-tool
subagent, a worktree's main agent, each told by its call's record) reach the same reply.

## Tests run

All on this machine, one at a time. No full suite and no run of the whole mutation table, as the brief rules.

| What | Result |
|---|---|
| `tests/search-page-differential.test.ts` | 2 passed: 1,438 of 1,438 records the same; the library under the served rule gives the tool's page on 95 pages |
| `tests/search-page.test.ts` (the stages by hand, the plan) | 28 passed |
| `tests/search-page-weights.test.ts` (a report's weight) | 8 passed: over 2,000 rows, 4 weights and 5 searches, every matching row scores as in a table with a fifth column, to the last digit |
| `tests/server/query-telemetry.test.ts` | 12 passed, 3 of them new; the 3 new pass on the build at 76a3871 too |
| The charter: `journal-recall`, `journal-search-modes`, `journal-orchestration`, `journal-reorientation`, `journal-workflow-reading`, `journal-agent-surface` | 285 scenarios passed, no text changed |
| The design tier: `flat-store-role-weights`, `role-weighted-fts`, `flat-store-conversation-window`, `telemetry-privacy`, `flat-store-c4-read-view`, `fts-dual-cap`, `flat-store-dedup` | passed |
| `newest-plan-seat`, `odd-dates`, `search-placement`, `search-aside`, `client-kinds`, `flat-store`, `search-caller-recorded`, `search-caller-recorded-3`, `live-caller-recorded`, `bench/start-reads`, `server/query-window-default`, `row-columns-by-writer`, `tool-words`, `server/instructions-drift`, `release-notes-words`, `client-text-recovery`, `recovery-old-quotes`, `key-lookup`, `forks-followups-events` | passed (with the design tier: 34 files, 508 tests) |
| `tests/hooks/hook-imports.test.ts` | failed once, see "Surprises"; passes |
| `tests/feature-guards.test.ts`, `tests/import-graph-cycles.test.ts`, `tests/mutation-table-guard.test.ts` | passed |
| `tests/search-page-fixtures.test.ts` | skipped unless asked; run once on demand, 5 passed |
| Typecheck (`tsc` for the build and the benches, the ratchet) | held, 0 errors |
| Lint (`oxlint src tests`) | clean |
| Docket lint with the corpus | 220 findings, 216 on the base: the four `[I]` marks of D1916 to D1919 and nothing else |
| `npm run release-scan`, files staged | 1,593 tracked files clean |
| The whole suite | not run |

## Mutation rows

`tests/mutants/s1-one-ranking-function.json`: 64 rows, all RED.

- 26 on the table: each number, the two switches, and the three numbers the library's rule differs by.
- 15 on a stage's place in the order, most of them twice: on hand-written candidates and through the journal.
- 8 on the plan and on single stages.
- 15 on the wiring (who gets which rule, the windows' order, the aside's words and filters, the telemetry's line and
  its shadow search) and on a report's weight.

Six survived at first. Each was a hole in a test, and each is closed:

- two stage orders the hand-written pages did not tell apart (placement after fusion; the seat after the placement);
- one row of mine that ran a stage twice where it meant to swap two;
- the two numbers of the common words: no word of the first journal was common enough to be set aside;
- the aside's namespace exclusion: no helper's call of the first journal was in a namespace.

Rows of earlier units whose code moved were re-aimed in the same commit: three of `fx20-fence`, one of `fx5-lane`,
three of `u16-seat`, two of `u24-columns-retention`, two of `u37-odd-dates`. I ran those and every other row aimed at
code this unit moved: 28 rows, all RED.

## Revert checks

A refactor has no fix to revert. In its place: every stage and number has a mutation row (above), and the base itself
was mutated before the refactor to show the check can fail.

## Claims of the scout, the design and the attack I found wrong, or could not hold

- **The design, 3.5:** "the server's second filter by `time_range` and its own re-sorts" may be deleted since "the
  order belongs in `rankPage`". Half right. The filters are no-ops and are gone. The re-sorts are not: they are stages
  6 and 7, and the windows are claimed before them. The attack's S3 said so; it held.
- **The attack, S1:** "Add the test for a row through the insert tool (`_door`), the one case the two could differ."
  This build's insert tool cannot write that row: it drops the summary's kind and the capture label, and the row lands
  in the note column (run, `tests/search-page-weights.test.ts`). The case exists only as an earlier build's row or an
  import. The test writes one by the library and holds it.
- **The scout's table of the pool:** "6 x top_k with recency". It is twice the adaptive ceiling, and the ceiling is
  three pages only when the call names none. A library call with recency and a small `adaptiveMax` reads fewer.
- **The brief:** "one reading of how new an entry is ... the only place recency and 'newest' in a ranking read a
  date". Held for recency. Not for the seat: see the first item for the owner.

## Surprises

- **`namespace_weights` undoes the page's order.** It sorts the page by score times weight and by nothing else. So with
  any weight given, even for a namespace no hit is in, the fused order is gone, a chapter placed above a bookmark falls
  back below it, the seat leaves the last place, and a listing by time is no longer by time. Kept, as the brief rules.
  Second item for the owner.
- **A JSON text the store cannot hold.** I guarded the score against metadata that is not JSON, then found that the
  store's own index over the metadata refuses to write any. The guard is gone.
- **The adaptive count says "1" of an empty page.** `_adaptive.returnedK` is 1 where nothing matched. Kept.
- **The stop hook loaded the ranking.** `checkpoints.ts` re-exported the placement from its new home, and the stop
  hook loads `checkpoints.ts` at every fire: two more modules a fire. `tests/hooks/hook-imports.test.ts` caught it. The
  re-export is gone; `tests/search-placement.test.ts` imports the function from `search-page.ts`.
- **A line of mine was a line too early.** The handler read the recency a call is served at before it knew the call
  was adaptive. The reply was right (the store plans its own); the telemetry line of an adaptive call would have said
  0.25. No test saw it, since no test made an adaptive call with telemetry on. Three cases and three rows hold it now.
- **A full-text guard pinned the source's shape:** `tests/client-kinds.test.ts` counted five readers of the index by
  their text. There are two now, both over the one assembly; the guard names them.

## Choices a reviewer may question

- **Two rules, not one with a mode.** `LIBRARY_RULE` is `SERVED_RULE` with three numbers changed. One default rule
  (`recencyAsked`, `planPage`) serves both, so no caller's defaults are settled outside the module.
- **The library gained three options.** The query tool's listing and namespace weights had to move into the function
  to be stages, and the function is the library's. They change no call that exists.
- **The old constant names were kept** as readers of the table. Removing them touches ten files of tests and benches
  for no change of behaviour. They have no number of their own.
- **`placeChaptersAboveBookmarks` moved** to the leaf, since the leaf may not import a module with SQL. `checkpoints.ts`
  does not re-export it (the stop hook loads `checkpoints.ts`; see "Surprises"). `searchCheckpointKindOf` stays there:
  the store tells `rankPage` each candidate's kind.
- **The door is followed through three imports in SQL.** `writtenThrough` follows every one. A capture of an earlier
  build's insert tool, under the summary's kind, imported four times or more, would read as a report. A test pins the
  limit. Unbounded needs `json_tree` on every prose row.
- **The seat's probe stayed in `FlatStore.query`,** line for line. Eight mutation rows of u16 are aimed at those lines.
- **The recording is of Linux.** Scores are compared to twelve digits, so a math library that differs in the last
  digit passes. An order that turns on the last digit would not. The first run of the three-OS matrix will say.
- **A second scratch tree.** The check needs the source of the build before. I unpacked f054ab6 with `git archive`
  into my scratch folder and recorded there; every re-recording of the journal was made by that tree.

## Not done, and why

- **No scenario was added.** Nothing a developer or an agent meets changed.
- **The opt-in telemetry file is not in the differential check.** It is written beside the store only when opted in.
  `tests/server/query-telemetry.test.ts` holds it, with three cases added.
- **The fixtures' searches are not in the suite's differential test.** A replay starts a process for every recorded
  event, and a store made that way differs from run to run (ids, the moment of each row, paths). They run through the
  script, on demand (`tests/search-page-fixtures.test.ts` says how).
- **Antigravity CLI's and Codex CLI's searches:** no recording of one is in the fixtures.
- **Timing was read, not measured:** the wall time of each real-store run is in the table above.

## For the owner

1. **The seat's "newest" does not follow D1889.** The fusion takes a date no calendar holds as the oldest. The seat
   takes its pointers in the store's order of the stored number, so a live pointer dated past every calendar is the
   seat's first choice for ever. Example: a plan written through the library with a date of `9e15` in the main
   checkout holds the last place of every orientation page there. Kept, since changing it changes a page. The case
   against changing it: only a library caller can write such a date today, and the "imported time" design is about to
   rule what an entry's time is. **Recommendation:** let that design decide it, in `newnessOf`.
2. **`namespace_weights` undoes the seat, the placement and a listing by time** (above). Example: a search with
   `namespace_weights: {"other": 2}`, where no hit is in `other`, loses its plan from the last place. The case against
   changing it: no recorded search of ten stores gives `namespace_weights`. **Recommendation:** leave it, and say it in
   the parameter's words when S4 rewords the tool.
3. **A call that weighs an agent's prose weighs the reports with it** (D1916). It is today's behaviour and the attack's
   S2. When S5 gives a report 0.5, `role_weights: {assistant: 0.25}` will put reports back at 0.25. **Recommendation:**
   keep that, and add `summary` to `role_weights` in S5 for a call that wants them apart.
4. **The library's three new options** (D1919). They are additive, but they are public. **Recommendation:** keep them;
   the judge needs `rule`, and the other two keep the library and the tool one search.

## Binding counts

For the new bindings (three test files, three cases of the telemetry's, 64 mutation rows): hollow 0, half-lit 1, vacuous 0, narrowed 1, unlit 2,
absent 2, mirror 2.

- **Half-lit:** the differential test binds every page through the generated journal only. Real stores and the
  recorded sessions go through the script, by hand.
- **Narrowed:** the fixtures' searches run over each session's end state, not at the moment each was made.
- **Unlit:** the telemetry file under options other than the ones its test names; the three-import limit's far side
  (a row imported four times) is pinned as a limit, not prevented.
- **Absent:** a recorded search of Antigravity CLI or Codex CLI; a store larger than the real copies.
- **Mirror:** the generated journal is hand-written, a model of what the doors stamp; and the second case of the
  differential test maps the tool's arguments to the library's by hand, as the handler does.

## A mishap, put right

To unpack the base I first used a folder named `base` in the session's shared scratch folder. Another agent's clone
was already there. I had overwritten its tracked files and added 172 of mine before I saw it. I restored its 1,417
tracked files from its own HEAD and took out the 172 I had added (each by path and by the archive's own timestamp);
`git status` there is clean again. If that clone held uncommitted work in those files, it is lost. I then used a
folder of my own.

## After the review

Review: `docs/build/beta.6/review-s1-one-ranking-function.md`, of head 32961945: MERGEABLE WITH NOTES, seven notes.
Each was reproduced before it was fixed. Six are fixed; N7 is a cost on record and asks for nothing. No page changed
by the fixes: the proof was run again on the fixed head (below). The line numbers above are those of the fixed head.

| Note | Reproduced by | Fix | Commit |
|---|---|---|---|
| N1, three numbers of the adaptive count outside the table | `positionLambda` at 0.3 and `tieDelta` at 0.02 in `src/adaptive-count.ts`: `search-page` and the differential test green | `RankingRule.adaptive` holds the flat gate, the price of a late break and the tie; `countAdaptive` is handed the rule; `src/adaptive-count.ts` holds no number and no default | e7a5774c, d1031ab4 |
| N2, the common words' floor held only far from its value | `commonWords.minRows` at 257: the same two files green | `tests/search-page-common-words.test.ts`: a store of 255 rows against the same store one row larger; a word 128 of 256 rows hold against one 129 hold; a rule that names another floor | c4042862 |
| N3, a rule's weights skip the check | the new test, before the fix: a rule with `user: 50` was served | `validateRuleWeights` in `scoreParams` (`src/persistence/fts.ts:60`): each of the five a number from 0 to 10, none left out | f1c88eae |
| N4, a program can write to the served table | the new test, before the fix: neither table was frozen | both tables frozen with every object in them; `RankingRule` read-only in its type; the changelog's entry says so | ce7a58ff |
| N5, `roleWeightVector` has no caller, and two test helpers score with it | by reading; then the revert check below | the function is gone; `ftsSearch` and `rawOutranking` read `scoreSql` and `scoreParams`; a guard keeps any other bm25 call over the index out of `tests`, `bench` and `scripts` | 1c22fdd6 |
| N6, three statements of this hand-over | recency at 0.1: 3 tests red (one scenario of `journal-agent-surface`, two cases of `query-telemetry`); `checkpoints.ts:60` says "Not re-exported here" | corrected in place above, each marked; every line number brought to the fixed head | this commit |
| N7, the score costs more | not run again | none asked | |

**What N1 changed in a row I did not write alone.** D1915 is `[V]`. Its list in brackets of what the table holds is
the build's reading, as the review says. I added "where an adaptive page is cut" to that list and a line to the row's
comment saying when and why. Nothing else of the docket changed; the docket lint with the corpus still gives 220
findings.

**The tests that hold the three numbers of N1.** Score lists written from their breaks, each number held from both
sides: a first break of 24 and of 26 in a hundred of the range (the gate at 0.25); a second step of 0.93 and of 0.94 of
the first (the tie at 0.08); an early break of 0.97 and of 0.98 of a late one (the price at 0.15, with the tie). Two
lines give two equations in the tie and the price, so 0.14, 0.16, 0.07 and 0.09 each turn a test red, as do the
review's 0.3 and 0.02. One case hands the count another rule and sees it cut by that rule's numbers.

**No page changed: run again on the fixed head.**

- `tests/search-page-differential.test.ts`: 1,438 of 1,438 records the same; the library under the served rule gives
  the tool's page on 95 pages.
- Two builds over the scout's ten copies of real stores, counts only. The build at f054ab6 (the base's source with the
  check) unpacked into a scratch folder of my own and recorded; this head checked against it. Each run works on its own
  copy of a copy; nothing of a store was written and no text of one was printed.

| Store | Replies compared | The same | Different |
|---|---:|---:|---:|
| A | 290 | 290 | 0 |
| B | 287 | 287 | 0 |
| C | 1,737 | 1,737 | 0 |
| D | 282 | 282 | 0 |
| E | 276 | 276 | 0 |
| F | 129 | 129 | 0 |
| four small | 199 | 199 | 0 |
| **all ten** | **3,200** | **3,200** | **0** |

**Tests run on the fixed head.** One at a time; no whole suite, no whole mutation table.

| What | Result |
|---|---|
| `tests/search-page.test.ts` | 33 passed (28 before; four of the adaptive count's numbers, one of the frozen tables) |
| `tests/search-page-common-words.test.ts` (new) | 3 passed |
| `tests/search-page-weights.test.ts` | 13 passed (8 before; two of a rule's weights, three of the helpers) |
| `tests/search-page-differential.test.ts` | 2 passed |
| The charter: `journal-recall`, `journal-reorientation` (their steps use `rawOutranking`), `journal-search-modes`, `journal-orchestration`, `journal-workflow-reading`, `journal-agent-surface` | passed, no text changed |
| The design tier: `role-weighted-fts`, `fts-dual-cap`, `flat-store-role-weights` (they use `ftsSearch`), `flat-store-conversation-window`, `telemetry-privacy`, `flat-store-c4-read-view`, `flat-store-dedup` | passed |
| `tests/persistence/store.test.ts` (uses `ftsSearch`), `bench/start-reads`, `server/query-telemetry`, and the 18 other files of the builder's list | passed |
| `tests/feature-guards.test.ts`, `tests/import-graph-cycles.test.ts`, `tests/mutation-table-guard.test.ts`, `tests/hooks/hook-imports.test.ts` | passed |
| Typecheck, lint, the docket lint with the corpus (220 findings, as before), release-scan with the files staged | held, clean |

**Mutation rows.** 88 rows now (64 before): 9 for N1, 7 for N2, 5 for N3, 3 for N4. Five rows whose text moved were
re-aimed (two on the count's call, three on the library's table). `node scripts/mutation-check.mjs --changed 4cec0795`
(every row whose source or target the fixes touched, the rows of earlier units aimed at `src/search-page.ts` and the
changelog's among them): 90 RED, 0 survivors.

**Revert checks.** N3 and N4: the test was written first and failed on the unfixed source (a weight of 50 served; a
table not frozen). N5: with the helper given back a bm25 call of its own, the helper's test and the guard both fail.
N1 and N2 change no behaviour; their mutants are the check.

**Two lines of mine I took back.** My first tests of N1 and N2 each compared a number of the table with the same
number written out. A mutant of the number then went red by that line alone, with no page cut. Both lines are gone
(d1031ab4, and before c4042862 was committed); the rows are red by what a search does.

**Not done, and why.**

- **A rule's other numbers get no check.** A rule with a page size of 0 or a negative recency is planned as a call
  that names them is: today's behaviour, which the differential check holds. FG-8 rules a range for weights only.
- **The handshake's words were not made to read the table.** They are a charter surface and are held by tests that go
  red when a number moves (above), which is the catch wanted there.
- **`DEFAULT_ROLE_WEIGHTS` and the other old constant names are not frozen.** They are copies read from the table;
  writing to one changes no search.
- **The whole suite and the whole mutation table:** not run, as ruled.

**For the owner, added by the fixes.** Nothing new to decide. Two things to know:

5. **A program that hands a search a rule with a weight out of range is now refused** where it was served for the
   hours this unit has existed. `rule` is new with this unit, so no caller that exists is affected.
6. **An assignment into `SERVED_RULE` or `LIBRARY_RULE` now throws.** A script that tried a number that way must make
   a rule of its own (`{ ...SERVED_RULE, recency: 0.1 }`). The judge (S2) is to be written that way.

**Binding counts, after the fixes.** For the unit's bindings: hollow 0, half-lit 2, vacuous 0, narrowed 1, unlit 2,
absent 2, mirror 2.

- **Closed:** the review's narrowed (the common words' floor, N2), its two unlit (the adaptive count's two shape
  numbers, N1), its absent (a rule's weight out of range, N3) and its mirror (the helpers' own score, N5).
- **Still open, as the builder counted them:** half-lit, the differential test binds through one hand-written journal;
  narrowed, the fixtures' searches run over each session's end state; unlit, the telemetry file under options its test
  does not name, and the three-import limit's far side; absent, a recorded search of Antigravity CLI or Codex CLI, and a
  store larger than the real copies; mirror, the generated journal is a hand-written model of what the doors stamp, and
  the differential test's second case maps the tool's arguments to the library's by hand.
- **New, half-lit:** the common words' two edges are bound through the library alone, with the served rule the query
  tool hands the same call; no case makes the search through the tool at 255 and 256 rows. Its rows are hand-written.
