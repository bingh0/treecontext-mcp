# Review: s1-one-ranking-function (beta.6 batch 13)

Head reviewed 32961945, base 76a3871. **Verdict: MERGEABLE WITH NOTES.**

The claim holds: I could not make one page differ. One thing the brief and D1915 say is not so (N1): three numbers that
shape an adaptive page are not in the table. The other notes are small.

## The claim, attacked

My own generator of stores and of searches, not the builder's. Both builds unpacked side by side; each run on its own
copy of the same store file, the clock held, the calls the same. What is compared is the whole reply as text, scores at
full precision (the builder's check rounds to twelve digits), and an error's words too.

| Store | Replies | Telemetry lines | Different |
|---|---:|---:|---:|
| empty | 300 | 189 | 0 |
| one row | 300 | 171 | 0 |
| two rows; three rows | 600 | 374 | 0 |
| 42 rows | 2,500 | 1,539 | 0 |
| 701 rows | 5,000 | 3,059 | 0 |
| 2,500 rows | 4,000 | 2,475 | 0 |
| seven copies of real stores | 3,200 | not run | 0 |
| **all** | **15,900** | **7,807** | **0** |

- **Options, each at random and together:** page 1 to 20, window 0 to 10, recency 0 to 2, adaptive with a ceiling of 1 to
  50, each sort, role weights with zeros and one out of range, namespace weights (0, and a namespace named
  `constructor`), namespaces left out, metadata filters (flat, nested, a list, null, a key no SQL carries, each fenced
  kind), media filters, time ranges put on rows' own moments, scope "all", a run known and unknown. Through the library
  also: a page of 0, 2.5, -1 and 500, an undefined weight, a negative recency, a ceiling of 0, no placement, a lane that
  does not exist, a writer's scope.
- **Callers seen in the replies (701 rows):** main lane 515, worktree lane 259, a subagent 800, a worker of the ticket
  door 238, a run 149, unplaced 512, scope "all" 586; helpers' trails 530, nothing matched anywhere 315, adaptive 706.
- **Rows:** equal texts at different moments and equal moments, dates outside the calendar, live and retired pointers,
  bookmarks beside chapters, briefs, the fenced kinds, deliveries, summaries by each door, rows in a `handoff:` lane, a
  namespace that is a number. The imported rows are hand-written with an import's marks; I ran no import.
- Real copies: made with `.backup`, read by both builds, deleted. About 12% of the replies there were empty and 8% an
  error (the out-of-range weight and unknown runs, given on purpose).

**A report's marks as SQL against `isSummaryRow`:** 5,451 prose rows of one generated and three real stores, 1,694
summaries, 0 disagreements. No row of them had null metadata or no column. Metadata that is not JSON is refused at the write, as the
hand-over says.

## Every caller, from the source

`grep` for `.query(` and for readers of `nodes_fts` over `src`, `bench`, `scripts`: the query tool and its shadow search,
the recovery snapshot, six bench files. The list in the module's header and the hand-over is complete, and each gets the
rule named. Broken on purpose: the recovery snapshot given the served recency turns `journal-recall` red;
`bench/start-reads.ts` without the served rule turns its test red.

**The server's defaults.** I put odd numbers in the table (weights 0.7/2.0/0.6/0.35, recency 0.9, page 7, window 4,
ceiling 2 pages) and called the tool naming nothing: 15 of 15 replies equal the base's where the call spells those
numbers out, and every default in the tool's words moved. The handler reads no default from elsewhere.

## Mutations

18 of mine on the three test files, most on lines the builder's table does not touch, then 9 more runs over other tests.

- Red: `seat.minPlaces` at 1 and 3, `commonWords.share` 0.55, `fusionTie` 1e-3, each `sifts` term, fusion dropped before
  the count, ties by position in the age ranking, a listing read by `newnessOf`, the listing's order, the fence taken
  out, the media sift, the adaptive count's `minConfidence`.
- **Green: `commonWords.minRows` at 257 and 700, `positionLambda` 0.3, `tieDelta` 0.02** (N1, N2).

The builder's 64 rows: read, not run again. Each stage and each number of the table has one.

## Findings

**N1 (should fix; before S2 at the latest). Three numbers that shape a page are not in the table.**
`src/adaptive-count.ts:56-58`: 0.25, 0.15 and 0.08 decide where an adaptive page is cut. The brief asks for "every number
that shapes a page"; D1915 says the table "holds each number that shapes a page"; `src/search-page.ts` and AGENTS.md
("lives in `SERVED_RULE` ... and nowhere else") say the same. So a judge that is handed another table cannot try them, and
two of them no test holds. Reproduction: set `positionLambda` to 0.3 or `tieDelta` to 0.02: every test I ran stays green.
Fix: a field `adaptive: { minConfidence, positionLambda, tieDelta }` in `RankingRule`, passed by `countAdaptive` (the
function already takes them as options), and two hand-written score lists that tell the values apart. No page changes.

**N2 (small). `commonWords.minRows` is held only far from its value.** `src/search-page.ts`, the `commonWords` line. The
builder's row moves 256 to 100,000. At 700 the differential test, `flat-store`, `journal-recall`,
`journal-search-modes`, `journal-orchestration` and the seat's tests are green. At 10 one scenario is red. Fix: a test
with a store of 255 rows and one of 256. The hole is older than this unit; the claim "a mutant on each number" is not.

**N3 (small, a public door). A rule's weights skip the check `roleWeights` gets.** `src/persistence/fts.ts`, `scoreParams`
validates the call's weights only. `store.query('x', { rule: { ...LIBRARY_RULE, weights: { ..., user: 50 } } })` is
served, so are -5 and NaN; `roleWeights: { user: 50 }` throws. Fix: validate the rule's five weights there too.

**N4 (small, a public door). A program can write to the served table.** `SERVED_RULE` and `LIBRARY_RULE` are exported,
not frozen, and share their inner objects: `SERVED_RULE.pageSize = 9` changed the served page in my run, and
`LIBRARY_RULE.weights.user = 0` set the query tool's. Someone trying a number by assignment changes the server in the
same process. Fix: `Readonly` types and a deep freeze.

**N5 (small). `roleWeightVector` has no caller in `src` any more**, and its comment still calls it "the ONE place that
builds the bm25 weight vector" (`src/persistence/fts.ts`). `tests/helpers/fts-search.ts` and
`tests/helpers/mature-journal.ts` score with it, so from S5 on they give a report 0.25 where the search gives 0.5, with
nothing red. Fix: have the helpers use `scoreSql` and `scoreParams`, and drop it or correct the comment. S5's brief
should name it if this unit does not.

**N6 (the hand-over). Three statements to correct.**
- "S5 ... one number", and that S5 need not touch words for the numbers: true of the tool's descriptions, not of
  `src/server/instructions.ts:71` and `:81`, which spell out "assistant 0.25, tool 0.1" and "recency_weight 0.25". With
  recency at 0.1, `journal-agent-surface` and `tests/server/query-telemetry.test.ts` go red (3 tests), so it cannot ship
  unseen.
- Built item 3 and "Choices" say `checkpoints.ts` re-exports the placement; "Surprises" says it does not. It does not.
- `SERVED_RULE` and `LIBRARY_RULE` stand two lines below the lines given.

**N7 (a cost, disclosed, for the record).** The score alone, on the widest match, median of nine: 32.3 ms to 40.2,
29.2 to 36.1 and 6.6 to 7.6 on three real copies. Over the real copies a whole search was between 1% faster and 5% slower, one run each. No action.

## The docket, the features, the owner

- No docket row was changed or removed; D1915 to D1919 are added. No scenario text changed (the diff of `features/`
  is DESIGN.md and DOCKET.md).
- D1915 is `[V]`. The owner ruled "one ranking function that every search goes through, with one table of the served
  numbers". "No page changes" and the list of what the table holds are the brief's and the builder's; the comment says so
  for the first. With N1 unfixed the row states as ruled something the build does not do.
- Decided by the builder, disclosed, additive: three public options of the library (D1919, `[I]`). They stand under "For
  the owner", as do the seat's "newest", what `namespace_weights` undoes, and what `role_weights.assistant` reaches. I agree
  with leaving each as it is.
- The attack's S3 (the namespace re-rank and the listing), S4 (the readers) and S6 (the count before anything folds) are
  each met. S6 has nothing to act on, since no fold is built.

## The failure ladder

1. **Boundary inventory.** Doors: the query tool, `store.query`, the recovery snapshot, the telemetry file. The foreign
   party is the client that names the caller by a call record; its record is written by the build's own writer, not
   replayed. The generated journals, the builder's and mine, are hand-written. The list of callers was made from source,
   twice.
2. **Far side first.** The far side of a refactor is the build before it: two builds over real stores and generated ones
   (above). The recorded sessions of the fixtures: not run again by me.
3. **Mutation.** Above.
4. **Executed.** `search-page`, `search-page-differential`, `search-page-weights`, the guards, the mutation-table guard,
   `client-kinds`, `newest-plan-seat`, `query-telemetry`, `hook-imports`, `search-placement`: green. Typecheck held, lint
   clean. The whole suite and the whole mutation table: not run, as ruled.

Counts for the unit's bindings: hollow 0, half-lit 1 (the differential test, one hand-written journal), vacuous 0,
narrowed 1 (the common words' floor, N2), unlit 2 (the adaptive count's two shape numbers), absent 1 (a weight in a
`rule` out of range, N3), mirror 1 (the test helpers' own score, N5).
