# Review of u29-status-shape, round 2

Branch `b6/u29-status-shape`, HEAD e79c118, against 984348f. A fresh reader, far side first.

VERDICT: MERGEABLE WITH NOTES

The build does what was ruled, on eight real stores. Every finding of round 1 is fixed or rightly left. Three notes; none holds the merge. Note 1 is one assertion and worth doing before it.

## Notes

### 1. No test holds the age a pointer gives

The age is one of the six ruled facts (D1844), and since the fix round it is the only sign of time on a pointer. Hand mutation in `src/server/server.ts`: `ageText(readAt - 60, readAt)`, so that every plan reads "1 minutes old". Green in `tests/status-shape.test.ts`, `tests/odd-dates.test.ts`, `tests/session-registry.test.ts` and the whole `journal-orchestration` shard. No other test reads a pointer's `age`. The bindings match a pattern only (`/^\d+ minutes? old$/`, `/ old$/`). Before the fix round, `created_at` was held exactly, so the round opened this gap.

The built value is right: 96 pointers of 8 real stores give the age that the base's `created_at` gives, 0 wrong.

Fix: in the flat-list test of `tests/status-shape.test.ts`, or in the scenario, hold one pointer's exact age ("2 hours old" for one written 9000 s ago), and add the mutation as a row.

### 2. D1849 replaces a clause of D1781 and its head does not say so

D1781 still reads "the status reply's entry for a run counts such a lane as it did". D1849's comment says that it replaces that clause, but its head has only `touches: D1781`. D1848 does the same to D1789 and says `amends D1789`. Fix: `D1849 2026-12-25 [I] amends D1781`.

### 3. For the owner: a chapter written with a near spelling is now a "resume pointer" at a fresh start too

One of the eight stores has a main-lane pointer of kind "chapter-summary". Its fresh start now opens "The main lane's own resume pointer (chapter-summary)" and carries the line "A resume pointer or bookmark ...". That follows D1788's rule for labels, which is not this unit's, and status already said it. Case against a change: the label is the writer's own word. Recommendation: leave it here, and decide on near spellings with the label rule.

## Round 1, finding by finding

| # | Then | Now |
|---|---|---|
| 1 | status over 40% on store B | Fixed. `created_at` is gone from a pointer. 37% by the instrument, 37.5% over stdio. Row [19] is RED |
| 2 | the old lanes' count "only where there is one" had no test | Fixed. An assertion on the recorded run. Row [20] is RED |
| 3 | "never their text" beside a writer's kind word | Fixed in README, the skill, AGENTS.md and the code comment. No such sentence is left in `src`, README or AGENTS.md |
| 4 | "Since the chapter summary" after a `/clear` | Rightly left: the brief keeps those lines. Put to the owner |
| 5 | the sizes are the instrument's | Fixed in the hand-over. Over stdio the main lane is 187 bytes heavier on both stores |

The fix took out row "u37 D1888 [13]", whose line no longer exists. D1888's list now names the pending supersessions, which still give a moment.

## The ruled words against the build

| Ruled | Built | Holds |
|---|---|---|
| each pointer: id, label, lane, age, opening words, what it replaced | exactly `node_id`, `kind`, `lane`, `age`, `preview`, `supersedes` in 8 stores | yes |
| no metadata; fetching gives all of it | none; the export gives the metadata and the moment | yes |
| no indentation; up to 20 | one line; 20 | yes |
| `other_lane_pointers`, no old name | equal to the base's `other_lanes` in every store; the old key is only in a code comment | yes |
| beta.3's promise is taken back in the notes | the changelog says so | yes |
| "all": each lane's newest first, then up to 20, says what it listed | store A: 1 lane shown before, 2 now; `lane_count` 2, `pointers_left_out` 18 | yes |
| a search for "all" says it searched the whole store | `{searched: "the whole store, every lane"}` | yes |
| the packet's line, 191 characters | exact, once, in 64 of 72 packets; the other 8 open with a pointer of another kind | yes |
| the full sentence stays in the tool descriptions | yes, and in the AGENTS.md block | yes |
| gate 1: the line names a pointer of another kind | those 8 packets, and only those | yes |
| gate 2: old lanes counted apart in a run's entry | through u17's function; rows [17], [18], [20] RED | yes |
| gate 3: `caller_record` kept | the code that sets it is unchanged | yes |
| at most 10 KB and at most 40% (main checkout, about 25 KB before) | stores A and B: yes, both ways of measuring | yes |

## Far side: the built server over stdio

Base and branch built from `git archive`, a throw-away home, a scratch repository. Copies made with SQLite's backup from stores opened read-only, since deleted. Sessions registered by the real SessionStart hook; then a fresh start and `/clear` over up to 15 real sessions of each store. A and B are round 1's stores.

| Store | Listed | Main lane, before and after | "all", before and after |
|---|---|---|---|
| A | 20 of 37 | 25,383 / 8,827 (35%) | 24,936 / 8,608 |
| B | 20 of 50 | 25,386 / 9,517 (37%) | 25,036 / 9,294 |
| C | 20 of 23 | 22,429 / 8,329 (37%) | 22,147 / 8,244 |
| D | 15 | 13,427 / 6,763 (50%) | 13,145 / 6,663 |
| E | 13 | 12,631 / 5,814 (46%) | 12,349 / 5,714 |
| F | 3 | 4,987 / 2,534 (51%) | 4,705 / 2,434 |
| G | 3 | 4,232 / 2,569 (61%) | 3,950 / 2,469 |
| H | 2 | 3,639 / 2,177 (60%) | 3,357 / 2,077 |

The share is higher on small stores, because the part of the reply that is not pointers weighs more there. All are far under 10 KB, and the mark was set for the heavy one.

- Main lane and a session that cannot be placed: the same pointers in the same order in all 8. No top key is lost.
- "all": one pointer of the main lane gives way in store A to the quiet lane's newest, and `pointers_left_out` counts it.
- 72 packets compared, base and branch, line by line: they differ only in the record line and, in two fresh starts, in the label of the lane's own pointer (one also on its bookmark's line).

## Readers, and what the documents say

- The instructions card, the AGENTS.md block, the reminder, the skill, the README and the tool descriptions: every sentence on the reply is true. "newest N of M" on the card is still what a lane's status says.
- Nothing in `src` parses the status reply but the namespace reader and the fence word. The panes, doctor, the search aside and the hooks do not.

## Rungs

| Rung | Catch | Result |
|---|---|---|
| Census against the far side | 8 real stores, stdio; ages against the base's moments | above |
| Mutation, the unit's rows | all 20 by name, `--all` | 20 RED |
| Mutation, by hand | 8 | 6 RED; 1 is caught by another unit's row; 1 survivor (note 1) |
| Recording | the run's scenario and the assertion of finding 2 take a recorded session | green, whole files |

By hand, RED: the lanes in the wrong order; `lane_count` as the lanes listed; the message calling an "all" list "the newest"; the lane left off a pointer under "all"; the block given the short line; a fresh start's bookmark named as another kind. A status `kind` in the two-valued words is green in `journal-orchestration`, but is unit u19's row on `tests/pointer-label.test.ts`; that row was read, not run.

Bindings: hollow 0, half-lit 1 (more than 20 lanes in a unit test only, as the builder says), vacuous 0, narrowed 1 (the age, by shape and not by value), unlit 0, absent 0, mirror 0.

## Checks

- `journal-orchestration` whole: 95 passed, twice, each time with a hand mutation in place that it does not catch. `journal-workflow-reading` whole with `packet-runs`: 83 passed.
- Table guard, feature guards, release-notes words, tool words, status shape, echo heal, odd dates, pointer label, instructions drift and the three packet files: 232 passed.
- Typecheck, lint, release-scan clean. Docket lint with the corpus: 206, the base's 203 and three `[I]` marks.
- No existing `[V]` row was changed. The worktree is clean, HEAD unchanged, no runner of mine alive.
- Not run: the full suite, the full mutation table, the other shards of the brief (the builder ran them), two more large stores on this machine, the store of the second machine, a worktree's own status over stdio (its packet was read).
