# Review, round 2: u22-windows-identity

Branch `b6/u22-windows-identity` at 344a6df, against `beta.6/scoping`. Read-only in the builder's worktree. Probes, mutants
and the comparison with the base ran in scratch copies, now deleted. Nothing was run on Windows.

VERDICT: MERGEABLE WITH NOTES

Round 1's three findings and three notes are fixed, each checked by running. I found four small things, none of which
makes a note's session or lane worse than on the base. Notes 1 and 3 are cheap and belong in this unit if a fix round is run;
otherwise the merge gate can take them.

## Round 1's findings

| # | Finding | State | Checked by |
|---|---|---|---|
| 1 | A caller's `_cc_session_prev` is trusted | Fixed: `STORE_SESSION_KEYS` dropped at the insert tool | the new test; the drop removed: RED; one key of the four left in: RED |
| 2 | D1814's "never" | Fixed: "where several sessions were live", the limit named in the row and called the builder's in its comment | read against the "stated limit" test |
| 3 | The reason only in the insert's reply | Fixed: `caller_record` in the scope of status and search, only where the session is a guess among several | ran: no record, too old, other tool, no id; absent when told; 4 mutants RED |
| 4 | The surviving mutant of `filedUnder` | Fixed: the case runs with a `session_id` too | the row is RED |
| 5 | "This was tested on Windows" | Reworded. True as written, see note 4 | read |
| 6 | "since beta.5" | Fixed | read |

## Notes

### 1. A healed note keeps the wrong session's `_worktree` and `_branch`

`src/persistence/writer-heal.ts:394` sets `_worktree` when the echo's session is in a worktree and never clears it, and never
touches `_branch`. Until now both were the row's own session's. Now a row is healed out of another session. Ran, one recent
window (B), the call with no record, then A's echo:

| Case | Base after the echo | Branch after the echo |
|---|---|---|
| B in worktree `wt`, A in main | writer `worktree:wt`, `_worktree` `wt`, `_branch` `wt` | writer `main`, `_worktree` `wt`, `_branch` `wt` |
| both in main, B started on branch `main`, A on `feature` | `_branch` `main` | `_branch` `main` |

The writer and the lane are right now, and nothing in `src/` decides by these two keys: they are shown and can be filtered on.
But the row contradicts itself, and the changelog says such a note "is now corrected whole". The second case needs only two
windows started on different branches. The first needs a marker of the worktree's session under the server's directory, for
which nobody has found an ordinary path.

Fix: where `displaced !== null`, take both keys from the echo's self (delete, then set what it has). One test and one row.

### 2. An echo of a session the registry does not hold names `main` as exact

`writer-heal.ts`, the D376 return (`!self && _writer_src === 'unregistered'`) covers a row stamped unregistered. A row
stamped `self` or `call` under the displaced session passes it, and `selfWriterOf(null)` is `main`. Ran, A registered nowhere and
B in `wt`: the row ends `_writer` `main`, `_writer_src` `echo`. The base left `worktree:wt`, `self`, which is wrong as well. D376
says such an echo names no writer. It needs a session whose start no hook recorded and one recent window, or a wrong
record, so it is rare, and `main` is usually right.

Fix: where the row was displaced and the echo's session has no self, stamp it unregistered. It can wait for a later unit.

### 3. D1811 says the reply gives the reason, without its condition

D1811 `[V]`: past the bound "the call is answered as one with no record, and the reply says the record was too old". Ran, with
one recent window and a record 500 s old: neither the insert's nor the status's reply says anything. That is what D1810 now
describes ("where one is, that one, taken as sure"), and the README agrees. Add "where several sessions are live" to D1811, as
the fix round did to D1810.

### 4. The changelog's sentence on testing

"Tested through the scripts install writes" stands in an entry about Windows, and until the matrix runs those were the
Linux scripts. The coordinator should release the entry only after `session-through-wrappers` is green on the Windows
lane, as round 1 said.

### 5. One claim with no test

`ingestion.ts` says the session heal has a try of its own "so that a failed session heal does not cost the row its writer".
With the error re-thrown, all 30 tests of `session-told-by-call` stay green. The code does what it says (I made the heal throw, and
the writer was still healed). A test and a row would hold it.

## The attack's findings

| # | In the diff | Checked by |
|---|---|---|
| 1 heal order; X1, X2, X6 | Yes | ran; old order RED twice, old order with the gate relaxed RED; the seven files it names are green |
| 2 a wrong `call` session; S3 compares sessions | Yes | ran X3, X5; RED |
| 3 the age bound, used records included | Yes, 120 s | ran; 4 rows RED |
| 4 the Windows lane, none skipped | Yes | the 11 tests green here; round 1 ran them with the process rung off, not repeated |
| 5 question 3 to the tester | Not code | - |
| 6 unit 2 waits | Not built | read: `CLAUDE_PID` is set by the stand-in alone |
| 7 what `call` means; the import | Yes | the import reads through its request, RED without; its guess with no record is a stated limit |

The brief's other items (F7, the README's `/clear` limit, the fence entries, the kept cited line, no route 5, no migration,
nothing of u23's files) stand as round 1 found them. The fix round touched none but the README, one line.

## Rungs

**Boundary inventory (read).** As in round 1. New in the fix round: the insert tool's metadata, a caller's door. Its list of keys
is the builder's; I listed every `_cc_session_*` the source writes. Two are left out, `_cc_session_id` and `_cc_session_src`: the
server's own replace them where it knows a session, and where it knows none a copied source of `pid`, `explicit` or `echo` keeps the
echo out. Ran on both trees: the same result, so it is older than this unit. The hand-over says so for a later one.

**Far side.** `session-through-wrappers`: three windows, both POSIX trees, the control on the parents: green. **Not run:** real
Windows, and any client.

**Base against branch.** Nine more cases. Beside notes 1 to 3: a run's open and close by a guessed session are named at their
echo, where the base left "pending" for good; the same words from two windows are still one entry; a bookmark under a
session with a live subagent is healed, with the stated limit on the bookmark it retired.

**Mutation.** 29 of the unit's 30 rows run from scratch: 29 RED. The wrapper row was not run again; its source is unchanged since
round 1 saw it RED. The three rows of other units this branch re-aimed: RED. Six of my own: 4 RED in the unit's file, one RED in
`session-registry` only, one survivor (note 5).

**Tests.** 98 files, 2447 tests. 81 files outside the shards, 1743 passed, `mutation-table-guard`, `feature-guards`,
`release-notes-words` and `search-aside` among them. 16 charter shards, 701 of 702. The wrapper file, 2 passed. The one failure:
`journal-sidecar`, "the first drain leaves a pane that a schema-blind reader accepts", `database is locked`. Its step opens
the new store with no busy timeout 500 ms after the server creates it, and the machine was loaded. Three runs alone were green,
24 of 24. The step is not this unit's and nothing here changes a server's start. If it shows again on the merged head, that is
where to look.

Typecheck, lint and release-scan clean. Docket lint with the corpus: 144 on the branch, 144 on the base. No full suite.

**Counts.** Hollow 0; vacuous 0; half-lit 1, unlit 1, mirror 1, as the hand-over says; narrowed 2 (his, and D1811's reply, note
3); absent 3 (notes 1, 2 and 5).

## Did the builder decide what was the owner's?

No. The fix round's narrowing of D1810 and D1814 states what the build does; D1814's is marked as his and is under "For the
owner". Nothing private is in the diff, and the tester is not named.

## The matrix

The hand-over's section stands. Item 1 there is still the only proof of the process tree on Windows.
