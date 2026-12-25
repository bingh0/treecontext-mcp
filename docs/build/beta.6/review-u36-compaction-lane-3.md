# Review, round 3: u36-compaction-lane

Branch `b6/u36-compaction-lane` at 6b0a5a3, against e83e259 (the round) and 3ae9928 (the unit). A fresh reader. The
builder's worktree was only read, and is clean. The base, the last round and this one were run from source in scratch clones.

VERDICT: MERGEABLE WITH NOTES

All four findings of round 2 are fixed. A removed worktree no longer holds its session. The fix leaves one narrow case that
the base had right (finding 1). It needs a removed worktree and a compaction in a second one. It ends by itself when that second
worktree is removed, or when the session is started again. A small fix is tried below. The other two findings are small.

## Findings

### 1. Note: after its worktree is removed, a compaction in a second worktree holds the session there

- **How it happens.** Claude Code is started in the worktree `feat`. The agent removes `feat` and goes on in the main checkout.
  It then changes directory into the worktree `next`, and the conversation is compacted there. Later it goes back, and is compacted
  in the main checkout.
- **Why.** At the first compaction `feat` is gone, so the session is registered where the event is: in `next`, by a `cd`.
  At the second, `next` still stands, and the transcript's folder is still named for `feat`. It never names the main checkout, so
  nothing puts the session right.
- **Recorded for this review** (Claude Code 2.1.358, a throw-away home, a scripted model on the machine), then replayed:

  | Registered after | Base | e83e259 | This round |
  |---|---|---|---|
  | the compaction in `next` | `next` | `feat`, which is gone | `next` |
  | the compaction back in the main checkout | main checkout | `feat`, which is gone | **`next`** |

  By the code, a subagent's compaction on a client below 2.1.323 does the same, if it is the first one after the removal. I did not run that.
- **Not affected:** a session compacted in the main checkout first. A later `cd` into `next` leaves it there (run).
- **Words that are not true of it.** README: "A `cd` into another worktree does not change the lane". CHANGELOG, D1884: a session
  recorded in the wrong checkout "is put right at its next compaction in its own directory".
- **Fix, tried in a scratch clone.** In `registerAtStart`, where the registered checkout is gone and the folder does not name the event's
  checkout, register the main checkout of the gone one (`dirname(known.commonDir)`, where that is a `.git` that stands), else the event's
  place as now. Both compactions above then end in the main checkout. Round 2's two recordings stay right, and the unit's 25 tests pass.
  It costs one more read of git, in this case alone.
- **Two things to know about that fix.** After a `git worktree move`, a compaction at the new path would register the main checkout, where
  this round registers the new path. I have no recording of what the client does there. And a worktree removed and made again
  at the same path still holds its session, with the fix or without it (run).
- **If it is not built now:** add the case to D1884's comment, and half a sentence to the changelog.

### 2. Note: no test holds "a registration outside git names no checkout that could be gone"

Turning `toplevel === null ||` into `toplevel !== null &&` in `checkoutStands` passes the unit's 25 tests and D1884's scenario. It matters
little: a directory outside git and a repository normally have stores of their own, so the two meet only where one store is set for both.
Add a line to a test, or leave it.

### 3. Note: "gone" also means "could not be read"

`existsSync` answers false for a directory it may not enter, or a disk that is not mounted. Run: the worktree's parent made
unreadable, then a compaction in the main checkout after a `cd`. The session is registered in the main checkout, as on the base. Its next
compaction at home, with the directory readable again, puts it right, since the transcript's folder names it. So nothing lasts. One
sentence beside the hand-over's two limits is enough.

## Round 2's findings

| Finding | State |
|---|---|
| 1. A removed worktree holds its session | Fixed. Table below |
| 2. The `cd` sentence in the README | Fixed: it names `/branch` and `/resume` |
| 3. Two promises no test held | Fixed. Both tests are there, and round 2's two mutations are rows now, both red |
| 4. A Codex hook that names no client | Fixed: in D1884's comment and in the code's |

Round 2's recording beside the project (`gone`), and the one under `.claude/worktrees` that I found in the scratch folder of this round
(`rmin`; round 2 does not say where its second one is), replayed through the hooks from source:

| | Base | e83e259 | This round |
|---|---|---|---|
| registered after the compaction | main checkout | the removed worktree | main checkout |
| the agent is told | main checkout | the worktree | main checkout |

The chapter's stamp and the next session's packet are held by the fixer's test, which passes. Without the condition it is red.

**The fixer's change of the fix** (a `.git` at the top, not the directory alone) is right.

## What the new condition could break

| Case | Result |
|---|---|
| a standing worktree, a `cd` to the main checkout, compacted | stays, live and through a real write lock and the drain |
| the same, reached through a symlink; the symlink then removed | stays: the registration holds the real path |
| the directory unreadable for a moment | finding 3 |
| `git worktree remove` that fails part way (a build directory it may not delete), leaving a `.git` file that git no longer accepts | **recorded with the client**: it stays in what is left of the directory, and is registered in the main checkout as on the base |
| a worktree moved with `git worktree move`, compacted at the new path (modelled) | registered at the new path |
| the removal and compaction held by a lock, then drained | main checkout |
| Codex CLI's recorded compaction, `--client codex`, worktree standing or removed | main checkout, as on the base |
| the same with no client named | standing: held, as D1884's comment says. Removed: main checkout |
| `EnterWorktree`, `ExitWorktree` and a `cd` (round 1's recordings) | as before |

Modelled, not recorded: the symlink, the unreadable directory, the move, the lock. Their events have the recorded fields that the hook reads.

## Per rung

1. **Inventory.** The round changes one condition in one function, reached live and at a held start's replay. Both were run.
2. **Replay on both sides.** Eight raw recordings of the client, two of them new.
3. **Mutation.** The unit's 29 rows and the two "G-5" rows, all run again: 31 red. Three of my own on the new condition: two red, one
   survives (finding 2).
4. **Tests by name.** The compaction scenarios (20), the README's (8), feature guards, the mutation-table guard and the event list (36):
   pass. No full suite. No failure needed a second run.
5. **Checks.** Typecheck, lint, release scan: clean. Docket lint with the corpus: 162, as before this round.
6. `tests/row-integrity.test.ts`, which the fixer stopped, was not run here either. It reads recordings of 2.1.328 alone.

**Not run:** `treecontext install`, and the reminder script on Windows.

Nothing private in the changed files. No row marked `[V]` changed. Part 5 is still left out.

Counts: hollow 0, half-lit 0, vacuous 0, narrowed 0, unlit 2 (Windows; finding 2), absent 1 (finding 1), mirror 1 (the Windows pattern).

## For the owner

Nothing new.
