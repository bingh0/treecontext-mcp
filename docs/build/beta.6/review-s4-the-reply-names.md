# Review: s4-the-reply-names (beta.6 batch 13)

Head reviewed 06d5e3dd, base de88f8ec. **Verdict: MERGEABLE WITH NOTES.**

The rule does what the ruling says, on real journals and over stdio. One sentence of the changelog is now false (N1).
The other notes are small.

## Findings

**N1. The changelog still promises a count.** `CHANGELOG.md:49` (D1905, the unreleased section): "Your main agent's search
leaves it out and says how many matches lie in that subagent's lane". No reply says that now. The builder corrected the
same sentence for workers, two entries lower, and missed this one.
*Reproduce:* read line 49 beside line 51. *Fix:* "leaves it out, and names that subagent and how to search it where its lane
holds more of your words than any hit (D1925, below)".

**N2. The call in `search_lane`, made with the same words, usually does not show the entry the lane was named for.** Over
stdio, 3 of 13 named lanes gave `best_entry` back in their default page of three. In my census it was 10 of 24. bm25 and
recency choose the page; the name was chosen by how many words an entry holds. The id is in the reply, so nothing is lost,
but `README.md:1076` puts the search first and the entry second. *Fix:* in that row, say to fetch `best_entry` first and
to make the call in `search_lane` for the rest of the lane. No code.

**N3. No test holds the walk past its first 500 entries.** `src/flat-store.ts:1330`. Reading only the first 500 left
`search-names`, `search-aside`, `client-kinds`, `subagent-compaction-summary` and `search-page-differential` green. The
code is right: my census goes past it on real stores without a mismatch. *Fix:* one row in `tests/search-names.test.ts`,
over 500 better entries of the search's own lane and one entry of a trail behind them, and a mutant for it.

**N4. A lane is sometimes named for the call that handed in its report.** 7 of 24 named lanes (`SubagentHandback`). That
report is also the subagent's summary, which the search does return, only below the page. The name is true and leads to
the right text. S5's weight for reports should lift more of them onto the page: measure this again there. Nothing to do here.

**N5. A word "no hit holds" can stand on the page, in a neighbour of a hit.** 6 of 23 such words stood in the text of a
window. None stood in a hit's own text, and no entry named was itself in a window. The key says "hit", so it is
true. For the record only.

## Boundary inventory

| Door | Far side | Where the input comes from |
|---|---|---|
| The query tool's reply | The agent that reads it | Four new scenarios on a recording (2.1.332, `r-search-3`); the main agent's notes are composed, and one line of the orientation scenario is changed and said to be |
| D590 and D646 | The same | The recorded calls with one word added; disclosed |
| A worker's trail | The ticket door's registry rows | A recording for the compaction summary; composed rows for the rest |
| "Every lane that holds more", "no lane that holds fewer" | The index | The builder's census; mine below |

## Each rung

- **Census (far side: five real stores, read-only copies, deleted).** My own script and my own SQL, each search as of its
  moment. 123 searches of a placed lane, repeats left out:

  | | Searches | Speaks | Names a lane | Names a word |
  |---|---:|---:|---:|---:|
  | The orientation search | 71 | 0 | 0 | 0 |
  | Topical | 48 | 23 | 11 | 15 |
  | Mixed | 4 | 1 | 1 | 0 |

  A lane was named exactly where a trail's entry holds more of the counted words than every hit: 0 mismatches either way.
  No count of words was wrong. All 22 entries named for a word lie in the search's own lane. Slowest: 40 ms.
  My totals differ a little from the builder's, since I leave out repeats differently. The shape is the same.
  By all the words, one topical and one mixed search are silenced by D1926, as the hand-over says.
- **The built thing.** `serve` over stdio in a throw-away home, a session registered by the session-start hook, 15 recorded
  searches over a copy of a real store. The orientation search said nothing. I then did what the reader is told: 13 lanes
  searched by the call given (13 answered), every `best_entry` exported (all there), 3 runs read (3 of 3), and every
  named word found in the entry named for it (all).
- **Edges, on composed rows.** A row of an undetermined writer reads "writer unknown", a worker's own worker by its role,
  both as another lane. The summary of a worker's subagent is in the search's own lane. An underscore alone counts as a
  word nothing holds, so "of the 3 words" can be one high; not worth a change.
- **Mutation, 16 of my own by hand, in a separate copy.** 13 red, two of them only outside the
  tests I first aimed at: a report counted as a trail (`client-kinds`, `search-page-differential`) and rarity read without
  the store's size (`search-page-differential` alone). Three stayed green. One changes nothing (`nothing_matched` beside a
  name cannot occur). One is in code this unit did not write (a subagent's search of a named run gets no aside; I aimed
  one scenario at it). One is N3. I did not run the builder's own 36 rows again.
- **Named tests.** The workflow-reading shard and the page differential 60 passed; seven related files 105 passed.
  Typecheck, lint and release-scan clean. Docket lint 224, as said.
- **Not run:** the orchestration shard whole, Windows, macOS, the README's worked example, the whole suite, the limit case of
  a 5,000-character query.

Hollow 0, half-lit 0, vacuous 0, narrowed 1 (D590 and D646, disclosed), unlit 1 (N3), absent 2 (as the hand-over says), mirror 1
(the same).

## The other questions

- **Did the builder decide what was the owner's?** No. What was read into the ruling is `[I]` (D1926 to D1929), and the two
  with a cost to a reader are put to the owner: orientation words count for nothing in every search, and scope "all" is
  told of no missing word. "One entry in ten" is marked as the builder's number.
- **A `[V]` row's text changed?** No. The docket has 40 lines added and none removed. D1925 amends D834 and says what was given up.
- **A scenario reworded down?** No. The five changed sentences are the ones the ruling ended. They are listed in the
  hand-over and on the fence, and D590 and D646 still demand the lane by name.
- **Anything past the fence or the scope?** No. Every named entry goes through the search's own predicates and sift. No
  text of an entry is given. Lanes, types, runs, ids and words are printed through `printedName` or `printedId`.
- **Anything private in a committed file?** None found.
