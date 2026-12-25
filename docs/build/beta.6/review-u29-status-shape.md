# Review of u29-status-shape, round 1

Branch `b6/u29-status-shape`, HEAD 6f2c9f1, against 984348f. A fresh reader, far side first.

VERDICT: FIX FIRST

The build does what was ruled. One thing holds it: a pass mark of the ruling fails on a second real store, and a key
the ruling does not name is the whole reason. The fix is one line of code, with its tests and two rows.

## Findings

### 1. FIX. Status is over 40% of its old size on another real store, by the unit's own instrument

The mark (recs-reads, Part 1 item 5, and the brief): the main checkout's status at most 10 KB and at most 40% of before.
The hand-over measured one store and says that every line passes. `bench/start-reads.ts` on copies of two, base then
branch:

| Store | Before | After | 10 KB | 40% |
|---|---|---|---|---|
| A, the builder's (38 live pointers) | 25,190 | 9,439 | PASS | PASS, 37% |
| B (51 live pointers) | 25,193 | 10,130 | PASS | **FAIL, 40.2%** |

The instrument opens the server with no store path, so a real reply is heavier. Over stdio, B's main lane gives about
10,218 bytes with a store path of 60 bytes: 22 bytes under the limit.

Cause: `created_at` on each pointer (`src/server/server.ts`, the `resume_pointers` map), 800 bytes for 20 pointers. The
ruling lists "id, label, lane, age, opening words and what it replaced". The moment comes from the design draft, which had
it where the ruling now has the age. The builder kept both and said so.

Fix: leave `created_at` out of a pointer. Tried on a copy: B gives 9,330 bytes, 37%, and both lines pass. The export of
the entry still gives its moment. What moves with it: the scenario's exact key list, `tests/odd-dates.test.ts` (it still
reads `created_at` on `pending_supersessions`), the row "u37 D1888 [13]", D1850's "and its moment", D1888's mention of
the status's pointers (both rows are `[I]`), the sentence in AGENTS.md, and the changelog's two sizes. If the
coordinator prefers to keep the moment, the owner has to be told that his mark fails on store B; the hand-over must then
say so.

### 2. Note. "The count is there only where there is such a lane" (D1849) has no test

Hand mutation: `runsForStatus` always writes the old lanes' count. Green in `session-ends`,
`workflow-run-imported-state`, `packet-runs`, `old-lanes` and the status scenarios of `journal-workflow-reading`. One
assertion on a run with no old lane closes it.

### 3. Note. Two sentences still say that other lanes are named "never their text"

`README.md` (the main checkout is a lane) and the reference skill. The line of other lanes at a fresh start now prints up
to 32 characters that another lane's writer chose (D1848). The builder put this to the owner (his item 3). If the
owner keeps it, the two sentences should say "their newest pointer's kind, never its text".

### 4. Note, for the owner. After a `/clear` the plan still has two names further down

A packet that opens "Resume pointer (decision)" goes on to say "Since the chapter summary" and "between it and the chapter
summary". The brief keeps the "Since the" lines, and D1848 says so, so this is not a fault of the build. "One name for
the plan" is true of the opening and the record line only.

### 5. Note. The hand-over's sizes are the instrument's, not the client's

The real reply for store A is about 90 bytes heavier (store path and file size). One sentence in the hand-over.

## The ruled words against the build

| Ruled | Built | Holds |
|---|---|---|
| each pointer: id, label, lane, age, opening words, what it replaced | those six, and `created_at` | one key more (finding 1) |
| no metadata; fetching gives all of it | no key of it in 5 stores' replies; the export has it | yes |
| no indentation; still up to 20 | one line; 20 | yes |
| `other_lane_pointers`, no old name | the old key is nowhere in `src`; the notes say that the promise is reversed | yes |
| "all": each lane's newest first, then up to 20, says what it listed | store A: the base listed 1 lane, the branch 2; `lane_count` 2, `pointers_left_out` 18 | yes |
| a search for "all" says it searched the whole store | `{searched: "the whole store, every lane"}`, to a subagent too | yes |
| the packet's line, 191 characters | exact, once, in every packet that opens with a chapter, a bookmark or nothing | yes |
| the full sentence stays in the tool descriptions | the two descriptions end in it, as before | yes |
| gate 1: the line names a pointer of another kind | "A resume pointer or bookmark ...", 198 characters, exactly where the packet opens so | yes |
| gate 2: old lanes counted apart in a run's entry | yes, by u17's function through the census | yes |
| gate 3: `caller_record` kept, same places | the code that sets it is unchanged | yes |
| at most 10 KB and 40% | store A yes, store B no | **no** (finding 1) |

## Far side: the built server over stdio

Five copies of real stores (made read-only with SQLite's backup, since deleted), a throw-away home, base and branch built
from `git archive`. A session registered by the real SessionStart hook in a scratch repository, then `/clear` over up to
12 real sessions of each store. Store paths here were 159 bytes.

| Store | Live | Main lane, before and after | "all", before and after | Lanes shown under "all" |
|---|---|---|---|---|
| A | 38 | 25,383 / 9,626 | 24,936 / 9,407 | 1 / 2 of 2 |
| B | 51 | 25,386 / 10,317 | 25,036 / 10,094 | 2 / 2 of 2 |
| C | 5 | 8,693 / 5,135 | 9,303 / 5,360 | 2 / 2 of 2 |
| D | 3 | 4,645 / 2,885 | 4,992 / 3,111 | 2 / 2 of 2 |
| E | 15 | 13,427 / 7,363 | 13,145 / 7,263 | 1 / 1 of 1 |

- For a lane and for a session that cannot be placed, the same pointers in the same order. Under "all", store A drops one
  pointer of the main lane for the quiet lane's newest, and `pointers_left_out` counts it.
- No top key of the reply is lost.
- Packets: 5 fresh starts and every `/clear` carry the line once: 191 characters after a chapter, a bookmark or nothing,
  198 after a pointer of another kind. Never the old line.

## Readers, and what the documents say

- `other_lanes` is left in the changelog (beta.3's entry and this release's), old build notes, the docket's history and
  one code comment. None describes today's reply.
- The instructions card, the AGENTS.md block and the reminder name `resume_pointers` only. The card's "newest N of M" is
  still what a lane's status says. The skill, the README and the tool description give the new shape.
- Nothing in `src/` parses a status reply except the namespace reader and the fence word. The sidecar panes, doctor, the
  search aside and the stop hook do not. Moving `namespace` behind the pointers turns `tests/status-shape.test.ts` red.

## Rungs

| Rung | Catch | Result |
|---|---|---|
| Census against the far side | five real stores, stdio | above |
| Mutation, the unit's rows | 18, run by name with `--all` | 18 RED |
| Mutation, by hand | 8 | 7 RED, 1 survivor (finding 2) |
| Recording | the run's scenario takes a recorded session; the old lane is a stand-in | read, not run again |
| The 8 re-aimed rows of other units | read; the table guard is green | not run |

Hand mutations that went RED: "all" not said to a subagent; `namespace` behind the pointers; the record line after a
bookmark alone, after a `/clear` (caught in `packet-printed-fields`) and at a fresh start; the rest listed oldest first;
the age left out; the bookmark line saying "chapter summary".

Bindings: hollow 0, half-lit 1 (more than 20 lanes in a unit test only, as the builder says), vacuous 0, narrowed 0,
unlit 1 (finding 2), absent 0, mirror 0.

## Checks

- `journal-orchestration` whole: 95 passed. `journal-workflow-reading` whole: 54 passed, 309 s on a loaded machine; with a
  limit of 200 s it had timed out twice, both under a hand mutation, and those two runs are not counted.
- Table guard, feature guards, release-notes words, tool words, status shape, echo heal, odd dates: 131 passed.
- Typecheck, lint and release-scan clean. Docket lint with the corpus: 206, the base's 203 and three `[I]` marks.
- D1844 to D1847 `[V]` keep to the ruled words. D1848 to D1850 are `[I]`. No existing `[V]` row was changed.
- The two scenarios that were changed (`@D376`, `@D372`) follow from the ruling. Neither is weaker.
- Not run: the full suite, the full mutation table, the store of the second machine.
