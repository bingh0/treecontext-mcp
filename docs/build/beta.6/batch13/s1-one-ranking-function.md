# Unit s1-one-ranking-function: every search's page is decided in one place, and no page changes

Branch `b6/s1-one-ranking-function`. Docket range D1915 to D1919. Base: the commit your prompt names.
Rules: `docs/build/beta.6/batch13/COMMON.md` and the files it names. Design: section 3.1, 3.4 and 3.5 of
`design-search-page.md`; attack: should-fix S3, S4 and S6 of `attack-search-page.md`.

## Why

What decides a page of a search is spread over `src/flat-store.ts` (the pool, fusion, chapter over bookmark, the seat,
adaptive counting), `src/server/server.ts` (a second time filter, re-sorts, `namespace_weights`), and four homes of
served defaults (the tool's schema, `query-telemetry.ts`, `core/types.ts`, `persistence/fts.ts`). A measuring script must
re-write the search to try a number, and the last two changes to ranking were judged by an instrument that could not see
what they did. The units after this one change the numbers and what the reply says; each must be one small change to
one table, judged through the same code the server runs.

## What is built: a refactor, with no change to any page

- A leaf module with no SQL (`src/search-page.ts`): the served rule as ONE table (every number that shapes a page, each
  beside the docket row that rules it: the column weights, recency, the pool, the seat, chapter over bookmark, the page
  size and the window's default), and one pure function that takes candidates in lexical order and gives the page. The
  stages stand in today's order and do today's work. No stage for versions sharing a place, and no field for one.
- The weight of a subagent's report is a field of the table whose value today equals an agent's prose (0.25), read from
  the row's own marks (`index_col` and the row's kind, as `isSummaryRow` reads them): so S5 changes one number. Prove
  the score equals today's on a copied store, and equals what a fifth index column would give (the attack did, on 2,000
  rows: repeat it as a test).
- One reading of how new an entry is (`newnessOf`: today's rule, D1889), the only place recency and "newest" in a
  ranking read a date.
- One assembly of a search's predicates (the fence, the scope, time, filters), read by the query, by the seat's probe
  past the pool and by the reply's aside, which assemble it twice today.
- The server reads its defaults from the table and nowhere else. What the server did after the store returned moves
  into the function ONLY where the page is the same: `namespace_weights` re-ranks after the seat today and must still;
  a listing by time (`sort_by`) is today the strongest matches, then sorted (D1872), and which entries are listed must
  not change; adaptive counting reads the scores where it reads them today.
- Every caller named, each with what rule it gets: the query tool, the library's plain `store.query` (D273 keeps the
  library's recency at 0), the recovery snapshot's own searches (`src/server/ingestion.ts`, a lane and no seat session),
  the benches (`bench/start-reads.ts`, `bench/arms/mature-journal.ts`), the opt-in telemetry's shadow search. List them
  from the source; the attack found the design's list short.

## Proof: the pages are the same

- A differential check, kept as a test and as a script: over the recorded searches of the repository's fixtures and a
  generated store, and, run by you once and reported as counts only, over the replay sets the scout made from real
  stores (its folder holds the queries and how to copy the stores read-only), every page before and after is the same
  entries in the same order with the same scores, for every option a caller can give (scope, lane, filters, time range,
  role weights, namespace weights, sort, adaptive, page size, window). Any difference is a finding, never a "close enough".
- The charter's search features and the seat's tests, unchanged and green; no scenario text changes.
- Mutant rows on each stage's place in the order and on each number of the table.
- Typecheck, lint, the docket lint with the corpus, release-scan, the mutation-table guard, the test files that name what
  you change. AGENTS.md's architecture list gains the module.

## Not yours

Any change of behaviour: the numbers (S5), the reply's words (S4), the judge (S2), the telemetry file's fate. If the
refactor shows a fault in today's behaviour, keep the behaviour, write the fault under "For the owner".

Hand-over: `docs/build/beta.6/s1-one-ranking-function.md`.
