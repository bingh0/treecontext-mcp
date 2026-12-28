# Review of unit r3-launch-kept

Reviewed at 21c198b5, base 56e6ac3f. Probes ran in throw-away copies of the two trees; nothing tracked was changed.

**Verdict: MERGEABLE WITH NOTES.** The fault is there on the base and gone on the head. Nothing I tried put a subagent in
a wrong run, lost a launch without a gap, or wrote an event twice. N1 is worth doing before the merge; the rest can wait.

## Findings

**N1. A subagent that WAITS when it stops is not placed by its launch landing later** (`src/workflow-runs.ts:812`, the
`reg.workflow_run === null` return in `placeAtStop`). The hand-over says so, as the brief asked; what it does not say is
that this is the ordinary case of one workflow. Shown with the real hooks: the subagent starts and stops, then its launch
is refused, kept and replayed. The run is open and the subagent still reads "run not yet known", with no candidate, though
its stop named the run. D1934 says "its subagents are placed in it". It heals at the workflow's result where the client's
run file is there; without the file it never does. The base leaves it unplaced too, so it is no regression. It is rare: the
subagent must start and stop before the launch is kept, since every later event waits behind it. Also, with a second
workflow B open, such a lane is counted in B's "run not yet known" although its stop named another run.
*Fix, tried in a copy:* where the lane waits and its path names a run with no launch on record, add that run to its
candidates (`markWaiting`), read the launches once more as the new code does, and let `placeLanesAwaitingLaunch` match a
candidate list that CONTAINS the run instead of one that equals it. The probes then place the lane, with and without the
file; `workflow-placement`, `workflow-outage` and `workflow-runs` stay green (120). Do not replace the candidates: that
fails the D670 test at `tests/workflow-placement.test.ts:143`. B's count stays as it is with this fix.

**N2. Two conditions of A have no test** (`src/hooks/post-tool-door.ts`, the `if` in `openWorkflowRunAt`'s catch). Without
`OUTAGE_RE.test(error)`, `workflow-outage`, `workflow-runs` and `upgrade-window-ledger` stay green; without
`admitsByWrite()`, `workflow-outage` stays green. The code is right: a launch refused by a trigger's `boom` wrote its gap
and nothing waited. *Fix:* that case as a test (a trigger that raises on `workflow_launches`), and a replay whose open
fails with "database is locked", each with a mutant row.

**N3. Two guards of B have no test** (`src/workflow-runs.ts`): `AND workflow_run = ?` in the clearing update, and the
session list in `placeLanesAwaitingLaunch`. Both mutants survive. The first guards a race, the second an id two sessions
share. *Fix:* a mutant row for each with a small library case, or beta.7.

**N4. The words said while a launch waits are the upgrade's** (`src/hooks/door-hold.ts:144`, `failPendingLine` in
`src/persistence/held-events.ts`). A session's start says "1 event that arrived while this store waited for its upgrade
... is not in searches until then". There was no upgrade, and the call's row is in searches. A launch set aside after five
tries "waited through the upgrade". Doctor's row is right ("could not be written (database is locked)"). The words are
older than this unit and are said of every event an outage held. *Fix:* beta.7.

**N5. The docket row.** D1934 is new, `[V]`, and quotes "fix first A" and no other word of his; the rest of `resp` is the
drafter's wording of option A. No other row and no scenario changed (the diff of `features/` removes no line). If the
coordinator holds to "an accepted recommendation is recorded as a draft accepted", the tag is `[I>V]`. The brief asked for
`[V]`, and the rows of this month use it so.

## The fault, run by me

`two-workflows-at-once`, one event at a time through the installed hooks. A separate process takes the write lock just
after the row lands and lets go by itself after nine seconds (the builder's tests hold it until the hook exits).

| Lock after the row of | Base | Head |
|---|---|---|
| line 4 | 3 of 5 lanes in the wrong run, 1 gap | 5 of 5 right, 0 gaps |
| line 7 | 2 of 5 in the wrong run, 1 gap | 5 of 5 right, 0 gaps |

The launch's hook took 7.2 to 7.3 s on both. Rows and registrations agree in every case.

## Attempts to break it (head)

| Attempt | Result |
|---|---|
| The lock goes on while later events arrive; the drain runs twice under it | The drain gets "database is locked"; everything stays waiting, no attempt counted. Once free: 5 of 5 right |
| Start and stop before the launch is kept, another workflow open | Joined to the wrong run; at its stop no run, that run its one candidate; after the replay in its own run, both rows stamped anew |
| The same, no other workflow open | N1 |
| Both launches refused, the first one's event delivered again before and after the replay | 5 of 5 right; one row, one open and one launch for each |
| A refusal that is no outage | One gap, nothing waits |
| The replay fails each time | 5 attempts, set aside once, one gap; no second copy, no loop; the session's next event then lands |
| A `/clear` while it waits, the stop under the new session | Start, `/clear` and stop wait behind the launch and land in order; the lane is in its run |
| B: the run is never launched in this store; the whole session, the stops again, more drains | The three lanes read "run not yet known", stopped, for ever; two rows each, none lost; nothing changes on repeating. The other run counts none of them. No gap, since this probe left the launch's hook out |
| B: the path names the run it is in; a lane placed by path or file | Unchanged (the builder's tests, read and run) |
| B: a named agent type | Never joined by counting, so B does not touch it; it waits, as N1 |

## C, the size test (Node 24.24.0, two cores)

| | Result | Refused and kept | Gaps | Time |
|---|---|---|---|---|
| Head | passed 3 of 3 | 0, 0, 0 | 0 | 33 to 36 s |
| Head with C reverted | passed 3 of 3 | 12, 10, 7 | 0 | 188 to 190 s |
| Base | failed 1 of 1 | | | 184 s |

- C hides nothing: from source, launches are still refused and every one is kept.
- It runs the tree under test. In a copy with a false `dist/` in place and one source line changed so that no launch is
  opened, it failed with 100 mismatches. `builtPackageRoot` compiles `src/` into the temporary folder per test process and
  never reads `dist/`. CI does the same inside `npm test`; the workflow file is unchanged.

## The changed test of R-3

True, and no weaker except on the gap. The time limit and "the row landed before the lock" stand; "one gap" became one event
waiting, for a lock, of shape `door`, and no gap at all.

## The ladder

- Boundary inventory: Claude Code's events (recorded, 2.1.328); the store's lock (a real second process); the drain
  (this build's). The launches "every" speaks of are the recording's two. Composed: the library cases of B and the mocked
  `close` of "already in the store".
- Far side: each lane compared with the run its own recorded stop names, in the registry and on the rows, by SQL.
- Mutation: the 9 rows of the unit RED, by hand. Six more of mine: 2 RED, 4 survived (N2, N3).
- Executed: the installed hooks, the drain, doctor's command, the compiled package.
- Not run: Windows and macOS, the release matrix, the whole suite, the whole mutation table, a launch made by a subagent.
- Counts: hollow 0, half-lit 1 (a subagent's launch), vacuous 0, narrowed 0 (the lock's length is run above), unlit 0,
  absent 3 (N1, N2, and a launch that no place beside the store takes), mirror 0.

Also green: the feature guards, the mutation-table guard, typecheck, lint; docket lint gives the same count on both trees.
Nothing private in the diff.
