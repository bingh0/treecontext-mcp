# Review, round 3: u22-windows-identity, the second fix round only

Commits 13f81bd and 94bd250, after 344a6df. The builder's worktree was only read. Probes, mutants and tests ran in a scratch
clone at 94bd250, now deleted. Nothing was run on Windows.

VERDICT: MERGEABLE WITH NOTES

**Every condition `gate-batch7.md` sets for merging with no further gate round is met.** The two notes below are small and
block nothing.

## The gate's six items

| # | State | Checked by |
|---|---|---|
| 1. The other window's checkout and branch | Fixed | Both probes through the real server and drain. Old function: `_writer` `main` with `_worktree` `wt`, `_branch` `wt`; and `_branch` `main` for a session on `feature`. New: no `_worktree` and `_branch` `main`; and `feature`. A row that was not displaced keeps its own two keys |
| 2. `main` as exact for a session no hook registered | Fixed inside the function, no fallback | Both probes. Old: `main`, `echo`. New: no `_writer`, `unregistered`, the first stamp in `_writer_stamped`. The row then carries the same writer keys as a direct insert of that session, and the same dedup class |
| 3. D1811's promise | Fixed | Read: "where several sessions are live" |
| 4. The builder's choices | Fixed | Read: each choice the gate lists is in D1822 `[I]` and out of the `resp` lines of D1810, D1811, D1813 and D1814; tagged in `features/DESIGN.md` |
| 5. The README on `/clear` | Fixed | Read: linked by chance to an earlier session, not measured, not repaired yet; the same in the changelog, `docs/session-identity.md`, `AGENTS.md` and D1812's comment |
| 6. The changelog's two clauses | Fixed | Read; "corrected whole" is now the four things that are corrected |

The cheap ones are done too: the failed session heal has a test and a row, `leaveCallRecord` is in `standins.ts` with its line in
the table, and D1811 is a plain structural row, so the lint no longer lists D1240 as de-triggered by it.

## The conditions

| Condition | Result |
|---|---|
| `src/` changed in `healWriterFromEcho` and nowhere else | Yes: one file. Outside the function, only three names on its import lines |
| The 30 rows, the three re-aimed and the new ones RED; the table guard green | 38 of 38 of the unit's rows, the 3 re-aimed, and the 7 other rows on `writer-heal.ts`: all RED, run from scratch. Guard green |
| Docket lint with the corpus: 145 | 144 at 344a6df, 145 now; the one new finding is D1822's `[inferred]` |
| The 19 files and 4 shards | All green, one at a time (session-echo 19, forks 40, orchestration 70, workers 83) |
| Typecheck, lint, release-scan | Clean |
| The hand-over's second "Fix round" section | There: the six items, review 2's notes 1, 2, 3 and 5 in its table, note 4 in the text below it |

Also green: `field-check`, `call-record-read`, `insert-call-record`, `readme-commands`, `import-cycles` (after a build). With the
old function put back, 7 of the 39 tests of `session-told-by-call` fail, all of them new. The branch merges onto
`beta.6/scoping` (502f6d4) with no conflict; I did not merge it beside u23 and ran nothing on a merged tree.

## Beyond the gate's probes

- A bookmark of an unregistered session, filed as sure under the main checkout's: it retires that one at the insert, and the echo
  brings it back.
- A supersession held at the insert, the echo's session unregistered: it retires a target whose writer is unknown too. A direct
  insert of such a session does the same.
- A run opened so stays pending, and is named `main` when the session registers, as the new comment claims.
- Stamped `ambiguous`, or a guess between two windows: ends unknown as well.

## Notes

1. **A note moved out of a headless worker's session keeps more of the worker than the hand-over says.** The hand-over names
   `_parent` and `_cwd`, "read in the source, not run". Ran: the worker's session as the one recent window, a checkpoint with no
   record, then the echo of a session of the main checkout. The row ends `_writer` `main` with `_parent`, `_parent_src`, `_cwd` and
   `_identity` `declared` of the worker. And the key that checkpoint settled on the worker's registration (a ticket with no key)
   stays settled as the worker's own: the undo at `src/persistence/writer-heal.ts:601` looks under the echo's session, not the
   displaced one. Before this unit the row stayed the worker's altogether, so nothing is worse, and I did not trace whether a
   worker's session is ever the one recent marker. D1822's "what it did in the lane it was first filed in is undone" is a little
   wide for it. Fix, in a later unit: `displaced ?? rowSession` at that line, and the worker's trace dropped where the row was
   displaced.
2. **The changelog drops a condition the README has.** "A bookmark written so retires the other window's for good" holds only where
   both windows are in one checkout; from two checkouts the echo brings it back. Three words, at the merge.

The hand-over's own find (a run opened as sure keeps the other window's name) is real, held by a test, and stated in D1822, the
README and the changelog.

## Rungs

**Boundary inventory (read).** No new door. The stand-in moved to `standins.ts` says its input is the test's, and that no
recording holds a call made in a fork. **Far side:** the wrapper test on both POSIX trees, green. **Not run:** Windows, any client.
**Mutation:** above; no survivor. **Execution:** 13 probes, deleted. **Counts for the new bindings:** hollow, vacuous, half-lit,
narrowed, unlit, mirror 0; absent 1 (note 1).

**Not run:** the full suite, the whole mutation table, the three-OS matrix.

**The owner's decisions:** none was taken. D1822 is `[I]` and lists what waits for him. Nothing private is in the diff.
