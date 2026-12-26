# Hand-over: s4-the-reply-names (beta.6 batch 13), builder

Branch `b6/s4-the-reply-names`, from de88f8ec. Docket D1925 (`[V]`, the owner's ruling of 2026-12-26, amends D834) and
D1926 to D1929 (`[I]`; D1928 amends D1913). D1930 to D1932 are free. No migration. No page of any search changed.

## What a reply says now

| Before | Now |
|---|---|
| `trails`: how many rows of the subagents' trails share a word with the search, by run and lane | `trails.lanes`: at most three lanes whose best entry holds more of the words than every hit |
| nothing about a word no hit holds | `words_no_hit_holds`: the best entry holding a rare one, and where it lies |
| nothing about words left out | `words_set_aside`: said once, and only beside one of the two above |

Where neither case holds, the reply says nothing of the trails. A lane is given by its id, type, label and run, with its
best entry's id, "2 of the 3 words", and the two calls ready to use. No text of an entry is given.

## Measured

The scout's recorded searches over copies of five real stores, each run as of its moment by this build: every main-agent
search of a placed lane without a filter, repeats left out. Counts only; the copies are deleted.

| | Searches | Speaks | Names a lane | Names a word | More lanes than three |
|---|---:|---:|---:|---:|---:|
| The orientation search | 74 | **0** | 0 | 0 | 0 |
| Topical | 41 | **19** | 10 | 10 | 3 |
| Orientation words and a topic | 3 | 1 | 1 | 0 | 1 |
| Topical, with S5's numbers (a report 0.5, recency 0.1) | 41 | 16 | 8 | 9 | 0 |

- **The census, both ways.** A script counted the words itself, from the index alone. A lane is named in every search where
  a trail's entry holds more of the counted words than every hit (10 of 10, and 1 of 1), and in no other. No named lane
  holds fewer or another number than said. No named word is on the page. No rare word an entry of the store then held is left unsaid.
- By the count of *all* the search's words, 32 of the 74 orientation searches would have named a lane, a median of ten tied.
  That is what D1926 silences. **It also silences one topical search and part of one of the three mixed ones**, where
  a lane holds more only by an orientation word ("For the owner", 1).
- Every word named was lower in the search's own lane (14 of 14). None lay only in a trail or in another lane.
- Cost: median 3 ms, most 41 ms, beside searches of 50 ms. At the 5,000-character limit of a query: 445 ms beside a search of 410 to 660 ms.
- Size: median 609 characters, most 1,741 (the limit is 3,000 with the count line).

## Built

- `src/search-names.ts` (new, no SQL): which words count (`countedWords`, `:47`), what is rare (`rareAtMost`), the decision
  (`whereElse`, `:97`).
- `src/orientation-query.ts` (new): the orientation sentence, once. The handshake, its long form, the reminder script and the
  `AGENTS.md` block read it. Their text is unchanged.
- `src/flat-store.ts`: `searchAside` (`:1225`) rewritten; `namesBeside` (`:1297`), `trailLaneOf` (`:1370`), `waitsForItsRun`
  (`:1385`). The grouping of every matching trail row is gone, and `laneHasHelpers` with it.
- `src/search-aside.ts`: `composeNames` (`:202`) in place of `composeBreadcrumbs` and its halving search. The line on lanes with no
  summary and their list are untouched.
- `src/persistence/lane-scope.ts` `laneTrailsSql` (`:153`): a worker's whole trail, its subagents' too (D1928).
- `src/server/server.ts` `searchAsideOf` (`:619`); `namespace_weights` says what it undoes.
- README (the table, the worked example run again as written), CHANGELOG, AGENTS.md, DESIGN.md, the fence's "Sanctioned changes".

The skill and the handshake never spoke of `trails`, so neither changed.

## Scenarios changed deliberately

The ruling ended these five sentences. No other scenario's text changed.

| Scenario | Was | Is |
|---|---|---|
| D552, a match held only in a trail | "says 1 more match lies in the lane" | "names the lane ..., and says that its best entry holds 1 of the 1 word" |
| D590, who gets the breadcrumbs | searches "CSRF token mismatch" | one word more, "stdout", which only that lane's call holds |
| D646, a caller that cannot be told | the same phrase | one word more, "string" |
| D1905, a subagent's compaction summary | "counts it among that subagent's matches" | "names that subagent's lane as holding more of them than any hit" |
| D1912, a worker's compaction summary | "counts it as that worker's" | "names that worker's lane as holding more of them than any hit" |

In D590 and D646 the recording's developer typed the phrase, so the page holds it whole and the lane no longer qualifies.
Each search is the recorded call, with its record and its moment, and one word added. With the recorded words alone the reply
now names nothing: `tests/search-caller-recorded-3.test.ts` holds that on a third recording.

Four scenarios are new (`@D1925`). The attack's case uses "amber gasket mismatch" and not "CSRF token mismatch": it is the one
recorded phrase the developer never typed (`r-search-3`). Its fourth, on the orientation search, changes one recorded line,
what an echo printed, and says so.

## Surprises

- `_writer_run` is not on a worker's rows. The run comes from the worker's registration.
- The design's "places left over" case is not in the ruling, so it is not built. The design counted on it to keep D590 and D646 as written.

## Choices a reviewer will question

1. **"Filler words" are the orientation search's own**, in whatever search they stand (D1926). No list of common English words.
2. **Rare is one entry in ten** (D1927). A store under 256 entries is read as one of 256.
3. **The search's own lane comes first** for a word, even where a trail's entry holds more of the words.
4. **Only a search that ran in a checkout's lane is told** (D1929), as before.
5. **A worker's subagents are named too** (D1928). A worker's worker is not.
6. **No text of an entry is quoted**, only its id.
7. The three constants stand in `search-names.ts`, not in `SERVED_RULE`: they shape the reply and not the page.

## Tests, one at a time, no whole suite

| What | Result |
|---|---|
| The shards `journal-workflow-reading` (58) and `journal-orchestration` (104) | passed |
| 62 related test files: every one that calls the query tool or reads the instructions, the guards, the release's words, the lanes, the search page | 1,353 passed, 5 skipped |
| The generated journal, 1,438 searches | the page the same in all; 175 records differ, 174 beside the page and the tool's own description; re-recorded |
| Typecheck, lint, release-scan | clean |
| Docket lint with the corpus | 224 (220, and the four `[I]` rows) |

**Mutation.** 36 new rows, 18 of other units re-aimed, 2 dropped with the code they changed; and the rows of other units that touch
this code. All RED. On the first run two lived, and I strengthened both tests: ties going to the rarer words, and
a filter only the sift can judge. **The revert check is those rows:** each new scenario has at least one that turns it red
([2], [3], [10], [15], [24], [25]). I did not run the new scenarios against the base build.

**Not run:** Windows, macOS, the whole mutation table, the two-build check over real stores (`FlatStore.query` is untouched).

## For the owner

1. **An orientation word in a topical search counts for nothing.** Search "migration step": a lane holding both words is not
   named if a hit holds "migration". Seen in one of 41. *Case against:* "step" may be what was asked. *I recommend*
   keeping it: the other way needs a guess at which searches are orientation, and agents add topics to that sentence.
2. **A search with scope "all" is told of no word its hits lack.** D834 speaks of a search "without asking for the whole
   store", so I left it. *I recommend* leaving it until someone misses it.
3. **The line on lanes with no summary** stands on every reply, as ruled. I did not measure whether it is the same noise, so I make no claim.
4. **`trails` changes shape.** A script that read its counts breaks. The changelog names each key that is gone.
5. `namespace_weights` undoing the seat is said, not mended (S1's gate, item 2).

## Bindings

The four new scenarios, the five changed and the new unit tests: hollow 0; half-lit 0; vacuous 0; narrowed 1 (D590 and D646 prove the names
with a word the recorded client did not send); unlit 0; mirror 1 (the word counts of the first new scenario are read
from the same index the build reads). Absent 2: no recording has a word that only another lane holds, or a worker's tool call that
beats a page; both are held by composed rows (`tests/search-names.test.ts`, `tests/worker-compaction-summary.test.ts`).

## After the review

Verdict: mergeable with notes. Each was reproduced before it was fixed, but where the table says otherwise. No page of a search and no word of a reply changed, except
the number in "2 of the 3 words" (the underscore, below).

| Note | Reproduced by | Done |
|---|---|---|
| N1, the changelog's D1905 entry still promised a count | Reading it | It now says the subagent is named, and when |
| N2, the first page of `search_lane` often leaves out `best_entry` | A composed trail: four short entries that repeat one word fill the page of three, the long entry with both words is not on it | README (the table and the worked example) and changelog: fetch `best_entry` first, then search the lane for the rest. No code |
| N3, nothing held the walk past its first 500 entries | The review's own run (its mutant stayed green); I ran it only with the new test, which it turns red | A test with 510 entries of another lane walked before the trail's one, and mutant [37] |
| N4, a lane named for the call that handed in its report | Not run again | Nothing here. **S5 should measure it again** with a report at 0.5: 7 of the reviewer's 24 named lanes |
| N5, a word "no hit holds" can stand in a hit's window | Composed: with `conversation_window` 2 the named entry itself stood in the window, which the review's census did not meet | README says that an entry shown only in a window is not a hit |
| Edges: an underscore alone counts as a word | "csrf _ token __" read "2 of the 4 words" | It counts as no word (`countedWords`); a test and mutant [38] |
| Mutation: a subagent's search of a named run gets nothing beside its hits, held by nothing | The review's own run, as for N3 | A test: the session's own agent gets the count line, a live subagent nothing; mutant [39] |

**Run.** The mutation rows that touch the changed files: 70, all RED (the three new ones among them). Eleven test files, with the
workflow-reading shard, the page differential and the guards: 231 passed. Typecheck, lint and release-scan clean.
No docket row and no scenario changed. **Not run:** the whole suite, the orchestration shard, Windows, macOS, a census on real stores.

**For the owner:** nothing new.

Bindings of the three new tests: hollow 0, half-lit 0, vacuous 0, narrowed 0, unlit 0, mirror 0, absent 0; all on composed rows.
