# Review: u16-seat (beta.6 batch 5), round 1

Branch `b6/u16-seat` at d585981, against `beta.6/scoping`. Reviewed in the builder's worktree; every probe and mutation
was taken out again (`git status` clean, HEAD unchanged).

VERDICT: MERGEABLE WITH NOTES

The seat does what the ruling says, and what C1 says where the ruling is silent. The code has no defect I could find.
Five notes: one ruled condition has no test (N1), one figure the owner accepted needs correcting to him (N2), and three
are small.

## Findings

**N1. The session's own chain first, past the candidate pool: no test holds it (a mutant survives).**
`src/flat-store.ts`, `query`: `const first = preferred.find((id) => past.has(id))`. Replaced by
`const first = [...past.keys()][0]` (the newest of the second match, chain ignored), these all stay green:
`newest-plan-seat` 13, `session-registry` 55, `search-aside` 45, `bench/start-reads` 18, shards `journal-orchestration`
69 and `journal-recall` 31. This is the owner's "your own session's first" in a large store, where both sessions' plans
rank past the pool of 50. The chain tests use 6 turns, so everything is in the pool; the past-pool tests have one session.
The built code is right: a probe with 60 better turns, an own plan 2 h old and another session's 1 h old gives the own
plan at HEAD and the other's under the mutant.
Fix: that probe as a test in `tests/newest-plan-seat.test.ts` (sessions `m` and `n`, `w.turns(60)`, first assert that
the pool of 50 holds neither, then each session gets its own) and the mutation as row 16 of
`tests/mutants/u16-seat.json`.

**N2. "About 2 in 80 ordinary lookups lose their third hit" is not what the build does, and "For the owner" does not say so.**
On the synthetic lane the seat takes the third hit of 80 of 80 lookups. 16 of 80 lose the row they look for against
a page with no seat (66 to 50); 0 of 80 against the rule before. The hand-over's cost section says this. "For the owner"
mentions only 7 of 80, for the fallback, and the comment under D1776 (`features/DOCKET.md`) repeats the "two in eighty"
sentence uncorrected.
Fix: a third item under "For the owner" with the three numbers and what each is measured against, and in the D1776
comment a clause that the figure compares with the old rule's loss of the row looked for. The coordinator's run on the
real store should be put to him in the same terms. Not a reason to hold the merge: the behaviour is the one he ruled.

**N3. The hand-over's "61 of 80" pages changed is an approximation; the real old code gives 69.**
The cost test rebuilds the old rule from a page of 400 (`tests/newest-plan-seat.test.ts`, `deep`), whose pool is 1,600 rows
and not 50, so fusion ranks the pointers differently. I ran the same corpus through the base's own `query`: own row
on the page 66 with no seat, 50 before, 50 now, lost 0, all as reported; third hit changed 69. The builder's 57 of 80
without the fallback is confirmed too. The test's bound (at most 2 lost) is not affected.
Fix: correct the number in the hand-over, and say in the test's comment that `before` is a model of the old rule.

**N4. D1777 names two cases where the packet and the page show different plans; there is a third.**
A `/clear` chain that crosses checkouts. Probe: session `a` in main holds the chapter, `b` continues it in a worktree,
`c` of that worktree holds an older plan. `b`'s search seats `c`'s plan, since the lane rule excludes `a`'s; the packet
reads the chain with no lane condition (`newestLive`, `src/checkpoints.ts:283`, called at `:742`; read, not run). The
behaviour is D374's scope and right. The row, and the hand-over's "with the two exceptions in D1777", are incomplete.
Fix: one clause in D1777.

**N5. Agent-facing words left behind, and one headline too strong.**
- `src/server/instructions.ts:225` still says "after a restart your own chapter is in the orientation search's results".
  It is untrue in the case the owner accepted (a newer decision or constraint takes the place). The builder says so and
  leaves it to the next unit. That unit's brief must name the line, or it will be missed.
- The changelog headline, "now always shows your newest plan", is contradicted by its own later sentence (no shared
  word, no place). Dropping "always" is enough.

## Boundary inventory

| Door | Far side | Provenance of the input | Who listed the domain |
|---|---|---|---|
| `treecontext_query`, the two lane-scoped branches (`server.ts:1553`, `:1581`) | the agent calling the tool | the tool itself, over the in-memory transport, as the session under test | the handler's branches: run, subagent, untold, worker, own agent, scope "all"; only the two that set `lane` set `laneSession` |
| `FlatStore.query` with `lane` | a library caller | `laneSession` omitted: the lane's newest (documented, tested) | - |
| `/clear` links (`store_config`) | the SessionStart hook | scenario 2: the real hook; unit tests: rows written by hand under the store's own prefix | `registryChainOf`, the same walk as the packet's `sessionChain` |
| the workflow's subagent (scenario 1) | Claude Code 2.1.328 | recorded and replayed; the stop's closing text is the test's own, disclosed | - |
| the live pointers | the agent's inserts | the real insert tool in the scenarios; library inserts in the unit tests | the partial index's predicate, unchanged |
| `bench/start-reads.ts` | a copy of a real store | generated stores only | - |

## Rungs

- Census against a foreign record: not run. The change has no foreign record of its own; the real-store run of the
  instrument is the coordinator's, after the merge.
- Mutation: the builder's 15 rows and the re-aimed fx13 row, run again with `--all`: 16 RED, 0 survivors. My own
  hand mutations: 7 that change something. RED: a page shorter than two, the lane rule dropped, chain oldest first,
  chain cut to the session alone, the rest oldest first, the "already on the page" check dropped (caught only by two older
  tests, in `session-registry` and `bench/start-reads`). Survived: chain ignored past the pool (N1). Every row of the
  table aimed at a changed source file still finds its text exactly once.
- Revert check: the branch's tests over the base's sources: both scenarios fail at the seat's own Then, 7 of the 13 unit
  tests fail, as the hand-over says.
- Executing: 80 lookups through the base's and the branch's real `query` (N3); the chain across checkouts (N4); the
  chain past the pool (N1). Also a row labelled `auto-capture` that carries `status: active`: it is seated if newest,
  though the packet would skip it. The predicate is unchanged, and I found no writer in the hooks, the drain or the
  ticket door that makes such a row, so it is not a finding.

Counts, the two scenarios: hollow 0, half-lit 0, vacuous 0, narrowed 1 (the report's words, disclosed), unlit 0, absent 0,
mirror 0. In the unit tests: 1 absent (N1).

## Against the brief

- Ruled wording: D1776 carries it whole. The builder's departure from C1's "fires when no own pointer is on the
  page" is right: the ruling says "not already on the page", and C1's form would keep the first fault.
- The owner's choices: the fallback (D1777) is C1's text, marked `[I]` and put to him. Nothing else was decided for him
  that is not marked.
- Scenarios: they carry three steps the note's sentences do not. All three are disclosed and make the scenarios stronger.
- Scope: the status handler, `src/subagent-endings.ts`, `registerSubagent`, `landsAsSideCall` and the drain are untouched.
  No migration. `fx13-caller.json` changed only to follow the new line.
- The statement bound of `search-aside` is unchanged.
- Private names in the diff: none found; release-scan clean.

## Tests run

One command at a time, by file, all green at HEAD: `newest-plan-seat` 13, `bench/start-reads` 18, `session-registry` 55,
`search-aside` 45, `checkpoint-cap` 39, `search-placement`, shard `journal-orchestration` 69 (seven files, 249); then
`background-subagent`, `client-kinds`, `read-echo-view`, `recovery-old-quotes`, `forks-followups-events`,
`hooks/agy-capture`, `server/call-record-read`, shards `journal-workflow-reading`, `journal-reorientation`,
`journal-recall`, `journal-workers`, `journal-runs`, `feature-guards`, `release-notes-words` (fourteen files, 376); design tier
`flat-store-dedup` 12. Typecheck held at 0, lint clean, docket lint 136 (the two new are the `[inferred]` marks of D1777
and D1778). `search-aside` and `journal-orchestration` passed 150 s once each under a load average near 28 from the
other units, and were green when run again with more time. No full suite.
