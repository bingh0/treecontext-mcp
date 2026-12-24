# Hand-over: u16-seat (beta.6 batch 5), builder

Branch `b6/u16-seat`, from `beta.6/scoping` (563d5bd). Brief: `docs/build/beta.6/batch5/u16-seat.md`. Docket D1776
`[V]`, D1777 and D1778 `[I]`; D1779 is not used. No migration.

## What was built

1. **The seat (D1776, amends D374).** In `src/flat-store.ts`:
   - `laneReach` (`:945`) returns `ownPointers`: the lane's own live pointers that are not bookmarks, newest first, each with
     its session. The predicate (`checkpointKindOf`, `laneOfRow`) is unchanged.
   - `seatOrder` (`:988`) puts the pointers of the searching session's `/clear` chain (`registryChainOf`) first, then the rest.
   - `query` (`:3595`) picks the first pointer in that order that the search matches. Where the candidate pool is full, the
     pointers preferred to the one the pool holds get a match of their own (one statement, under the same filters).
   - `seatOwnChapter` (`:3856`) gives that pointer the last place unless the page already holds it. `SEAT_MIN_PLACES` (`:521`, 2) is the
     one constant behind "never on a page of one".
   - `QueryOptions.laneSession` (`src/core/types.ts:407`) is new. The query handler (`src/server/server.ts:1553`, `:1581`) sets it in
     its two lane-scoped branches (the session's own agent, and a caller answered as the session's own agent, D646).
     The status handler is not touched.
2. **The instrument (D1778).** `bench/start-reads.ts` (`:274`, `:312-341`) differed from the seat as built, so it was changed: the target is
   read for the lane's newest session, its chain first, and is the first pointer that shares a word with the
   orientation search. `preferredUnmatched` counts the pointers passed over because they share none. It asks the store
   pointer by pointer and never reads the seat's own choice. One reading fault is fixed: the seat puts a target ranked
   past the depth last on the deep list, which read as "rank 400"; it now reads as no rank.
3. **Words.** CHANGELOG "Unreleased", README (the lane paragraph), AGENTS.md (the lane-search paragraph), DESIGN.md
   (the D374 constraint and a change-log line), the header of `journal-orchestration.feature`.

## What it costs lookups (section G)

`tests/newest-plan-seat.test.ts`, "of 80 ordinary lookups": 80 generated developer turns, each used as a search in its
own lane, with 40 live pointers. The corpus is SYNTHETIC (the mature-journal vocabulary), not a real store.

| Rule | Own row on the page of three |
|---|---|
| no seat at all | 66 of 80 |
| the rule before D1776 | 50 |
| D1776 as built | 50 |
| D1776 without the fallback of D1777 (computed beside the code, in a probe since deleted) | 57 |

- Against the rule before, 0 of 80 lookups lose the row they look for. The test allows 2, the number the owner accepted.
- Against no seat at all, 16 of 80 do. The seat took the last place of all 80 pages: 44 by the newest pointer and 36 by
  a later one, because the newest shared no word. The note's "2 in 80" is a comparison with the old rule (71 to 69 in
  its table), not the whole cost of keeping a place. In that table the whole cost was 7 of 80 (76 to 69).
- The third hit differed from the old rule's on 69 of 80 pages, run through the base's own `query` (fix round). The
  test prints 61: its `before` is a model of the old rule, built from a page of 400 whose wider pool ranks the
  pointers differently. The bound it holds (at most 2 lost) comes out the same either way: 0.
- The real figure is the coordinator's instrument run after the merge.

Time: over a synthetic store of 20,000 entries and 40 pointers, the median search took 21.7 ms against 15.1 ms with no
seat (orientation), and 25.2 against 16.8 (a lookup). This is the second match. It existed before, but ran only where
the pool held no own pointer; now it runs whenever a preferred pointer is outside a full pool.

Statements: the bound in `tests/search-aside.test.ts` did not move (its lane has no pointers). In a lane with two or
more own pointers a search prepares one more (the chain read) and, as above, more often the second match. The number
does not grow with the pointers (own test, 2 against 40).

## Claims of the notes and the brief found wrong or incomplete

- C1: "`seatOwnChapter` fires when no own pointer is on the page". That contradicts the ruling ("whenever it ... is not
  already on the page") and would keep the first fault. Built as the ruling: it fires when the chosen pointer is not on
  the page.
- C1: the beyond-pool query "first restricted to chain pointers". One query over all preferred pointers, chosen from in
  the seat's order, gives the same answer with one statement.
- "About 2 in 80 ordinary lookups lose their third hit": see above, it is against the old rule only.
- F4: "one start never shows two different plans" holds for the `/clear` chain, with the three exceptions in D1777.

## Tried and rejected

- Reading the chain through a `/branch` too, as the packet does (D891). The ruling names the `/clear` chain.
- Letting the instrument call the seat's own code for its target: it could then never see the seat fail.
- Dating the workflow's session with the hooks' test clock: the stop's summary row does not read it. The scenario dates
  the rows afterwards, as `mcpNote` does.

## Surprises

- `tests/mutants/fx13-caller.json` had a row whose `find` spanned the line added in `server.ts`. It is re-aimed, RED.
- `subagent-stop` takes the wall clock for a workflow lane's summary, unlike `subagent-start`.

## Choices a reviewer is likely to question

- The fallback to the next matching pointer (D1777). C1 has it word for word; the ruling's sentence does not.
- An `ambiguous` pointer the packet may show is never seated (D374's R12, D379, kept).
- The scenario's workflow is a recording (2.1.328, `workflow-1-subagent-1-call`), but its subagent's stop is run with
  the test's own report text, since the ranking needs a long one. The step file says so.
- The second scenario has three steps the note's sentence does not: later turns that match better (without them both
  chapters are on the page and nothing is tested), the packet's chapter, and a session with no chapter of its own.
- Three existing expectations of `tests/bench/start-reads.test.ts` changed with the target: a pointer sharing no word is
  no longer the target where an older one shares one, so the generated main lane now reads the chapter, and the
  "past the cap" findings got a shared word.

## Tests

All green, run by file: `session-registry` 55, `search-aside` 45, `checkpoint-cap` 39, `newest-plan-seat` 13 (new),
`bench/start-reads` 18; shards `journal-orchestration` 69, `journal-reorientation` 48, `journal-recall` 31,
`journal-workers` 83, `journal-runs` 36, `journal-handoff` 19; `feature-guards` 20; eleven more files that search a lane
or read the changelog, 176; the selection, README and instruction tests. Typecheck held at 0, lint clean, release-scan
clean. Docket lint: 134 findings before, 136 after, the two new ones being the `[inferred]` marks of D1777 and D1778.
By mistake two test commands overlapped for about two minutes once; both were green. No full suite was run.

Revert check: with `src/` at the base, both scenarios fail at their first Then, and 7 of the 13 unit tests fail (a decision
on the page, newest against best-ranked, past the pool, the two chain tests, the query tool naming the session, the
fallback). The other 6 hold conditions that did not change, and pass at the base too, the cost test among them.

Mutant rows: `tests/mutants/u16-seat.json`, 15, all RED: best-ranked (unit and scenario), chain not first (unit and
scenario), match not required, `top_k` 1, first place, an older pointer standing in, past-pool only where the pool holds
none, chapters only, bookmarks too, the session not named in either branch of the query tool, and two of the
instrument. `--changed beta.6/scoping` selects most of the table, because `flat-store.ts` and `server.ts` changed; only
these 15 and the re-aimed fx13 row were run.

Bindings (2 scenarios), my own count: hollow 0, half-lit 0, vacuous 0, unlit 0, absent 0, mirror 0, narrowed 1 (the
report's words are the test's, not a recording's).

## Not done

- The instrument on a real store: the coordinator's, after the merge. A baseline taken before this unit read the target
  without a session, so compare lanes where the newest session holds the newest pointer or none.
- `src/server/instructions.ts:225` still says "after a restart your own chapter is in the orientation search's
  results". It is untrue where a newer decision or constraint takes the place (the case the owner accepted). Left to
  the next unit, whose brief must name the line.

## For the owner

1. **When the newest plan shares no word with the search, should an older one take the place (D1777)?** As built, yes,
   as the design you approved has it. In the synthetic lane this costs 7 more of 80 lookups the row they look for (50
   against 57). Recommendation: decide after the coordinator's run on your store; if the difference shows there too,
   drop the fallback, since an older plan is not what you asked to see.
2. **After a `/branch` and then a `/clear`**, the packet can show the original's chapter while the search shows the
   checkout's newest. Recommendation: accept; the ruling names the `/clear` chain, and the case is rare. D1777 names
   two more cases where the two differ: an entry whose writer the journal could not tell apart, and a `/clear` chain
   that crosses from one checkout to another (the packet reads the chain with no lane condition).
3. **The cost you accepted was "about 2 in 80 ordinary lookups lose their third hit".** The build's numbers, on the
   made-up lane of 80 lookups:
   - against the rule before: 0 of 80 lose the entry they were looking for (the figure you accepted compares these two);
   - against a page with no kept place at all: 16 of 80 lose it (66 show it with no place kept, 50 with the old rule
     and with the new one; the note worked out 7);
   - the place itself is taken on all 80 pages, and the third hit differs from the old rule's on 69.
   Recommendation: keep the ruling, and read the real cost from the coordinator's run on your store, in these terms,
   before deciding item 1.

## Fix round (2026-12-24)

A new agent, after `review-u16-seat.md` and the u16 section of `gate-batch5.md`. Nothing under `src/` changed.

- **Gate 1 / review N1.** New test in `tests/newest-plan-seat.test.ts`, "each session of the checkout gets its own":
  two sessions, 60 better turns, the pool of 50 first shown to hold neither plan. Mutant row 16 of
  `tests/mutants/u16-seat.json` (`const first = [...past.keys()][0]`), run by name: RED, control GREEN. This was the
  one absent binding: the builder's count "absent 0" above was 1, and is 0 now.
- **Gate 2 / N5.** "always" is out of the changelog headline.
- **Gate 3 / N2.** The comment under D1776 says what "two in eighty" compares with. The figures are item 3 under
  "For the owner".
- **Gate 4 / N4.** D1777 names the third case, a `/clear` chain that crosses checkouts.
- **Gate 5 / N3.** The cost test's comment says `before` is a model. The 69 was measured again here: the same corpus
  through the base's `src/` in a temporary probe, since deleted (own row 50, third hit changed 69, lost 0; lost
  against no seat 16, the same under the old rule).
- **N5, `src/server/instructions.ts:225`: not changed.** The gate carries it to the next unit; it is agent-facing
  charter wording under `src/`. The line under "Not done" is corrected.

