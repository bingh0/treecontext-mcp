# Unit s2-the-judge: a change to ranking is judged by what real journals record, through the search's own code

Branch `b6/s2-the-judge`. Docket range D1920 to D1924. Base: the commit your prompt names (S1 is merged: `src/search-page.ts`).
Rules: `docs/build/beta.6/batch13/COMMON.md`. Design: section 3.3 of `design-search-page.md`; attack: should-fix S7 and S8
and "Too timid" of `attack-search-page.md`; the measurement `measure-one-report.md`. Ruled 2026-12-26 (item 2 of COMMON).

## Why

The pass mark of 2 (`bench/start-reads.ts`, D1763, D1778) judged a ranking change by whether a prompt searched by its own
words stayed on a page of three, on a store that grows: seven days of new entries alone move 0 to 9 of 80 off the page.
It leans toward word match, sees one family of entries, and cannot see a change that moves words between index columns,
which is the change that last broke it. The next unit changes two served numbers; it must be judged by something better.

## What is built

- `bench/page-judge.ts` and `bench/rules.ts`. It reports counts only, never an entry's text or id, and writes nothing to
  a store it reads. Two modes: **two rules over one kept copy** (a rule is a `RankingRule` of `src/search-page.ts`, run
  through `rankPage` and the store's own `query`: no second implementation of the search exists anywhere), and **one rule
  over two copies** (before and after a migration or a build: the mode the mark of 2 lacked).
- **Kept copies:** a folder the developer names (`--sets <dir>`, or an environment variable), outside the repository,
  each copy made read-only with SQLite's own backup, with a small manifest (when, from which store, schema, counts). A
  kept copy is never opened by a build that would migrate it: the judge opens read-only and, for the second mode, works
  on a copy of the copy. A command makes a kept copy; none is made without being asked. The repository holds no copy and
  no name of a developer's store.
- **The sets**, each with what must be found and what judges it (the design's table), with these from the attack and the
  measurement: P2 a developer's turn, N a curated note, S a helper's report, each by its six rarest words; **V and V14, a
  retired pointer by its six rarest words and by its opening fourteen** (without them a rule that folds a lane's history
  looked free); R the entry a note names in `refs`, as of the note's moment; U the entry an agent opened or named within
  30 minutes of a search whose page first showed it, as of that search; O the orientation searches as of their moment
  (the seat's pointer on the page; a hit under a day old); L a report sought by the words of its task (the measurement's
  set, marked as having no real asker); Size, the characters of a reply by part. A rule also carries the page size and the
  window, so those defaults can be judged.
- **The mark:** for each set, the entries that left the page against those that came on, one by one, with the exact sign
  test. Three outcomes and only three, defined in the code and the README in the same words: a set **holds** (loses no
  more than it gains), is **flagged** (loses more, p below 0.05), or is a **guard that failed** (U may lose none; O's
  first line must be all). The same rule against itself moves nothing: assert it. Leanings are shown, never averaged.
- The synthetic arm (`bench/arms/mature-journal.ts`) gains a slice whose gold is a report and passes a lane so that the
  seat runs. `bench/start-reads.ts` keeps its lines on the status reply and the packet and hands its prompt mark to the
  judge; the mark of 2 and its comparison by count are deleted, with the docket row that withdraws them (amends D1763
  and D1778, `[V]` on the ruling).
- Run it once: the served rule against the two ruled numbers (a report at 0.5, recency 0.1), on read-only copies of at
  least three real stores (the scout's folder says how), and put the table, counts only, in the hand-over.

## Proof

- On a generated store with planted entries: each set finds what was planted, a planted loss is flagged, a planted loss
  in U fails the guard, identical rules move nothing. A property: no line of output holds a word or an id of the store.
- The judge's order of a page equals `store.query`'s on every search of the generated store (it must, being the same code).
- Mutant rows; typecheck, lint, the docket lint with the corpus, release-scan, the mutation-table guard.

Hand-over: `docs/build/beta.6/s2-the-judge.md`.
