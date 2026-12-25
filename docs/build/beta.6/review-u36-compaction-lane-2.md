# Review, round 2: u36-compaction-lane

Branch `b6/u36-compaction-lane` at e83e259, against 3ae9928. A fresh reader. The builder's worktree was only read, and is clean.
Base and branch were run from source in scratch copies. I replayed the real client's raw recordings on both with a script of
my own (not the test harness), and made 9 usable new recordings of Claude Code 2.1.358 (throw-away homes, a scripted model on
the machine itself).

VERDICT: FIX FIRST

One finding holds the merge. A session started in a worktree that is then removed is held in the worktree that no longer
exists. The base puts it right at the next compaction. One condition repairs it; I tried it. The other three are notes.

Round 1's findings are all fixed. No session's own start, clear, resume, fork or compaction was taken for a subagent's.

## Findings

### 1. FIX FIRST: a session whose worktree was removed stays registered in it, and is told that it runs there

- **How it happens.** You make a worktree with `git worktree add` and start Claude Code in it. The agent finishes the branch,
  removes the worktree and goes on in the main checkout. The conversation is compacted there.
- **It is the client's own move, not a passing `cd`.** Recorded twice (a worktree beside the project, and one under
  `.claude/worktrees`). The client says to the agent: "Primary working directory: .../work (was .../side). The primary
  working directory is no longer a git worktree." I saw nothing like it after a `cd`, and in a headless session the client takes a `cd` out of the
  start directory back while that directory exists (recorded). But the transcript stays in the old folder, so
  `clientKeepsSessionIn` finds no match and the registration stays.
- **Replayed through the hooks, then a chapter summary written that replaces the main checkout's plan:**

  | | Base | Branch |
  |---|---|---|
  | registered after the compaction | main checkout | the removed worktree |
  | the agent is told | "runs in the main checkout" | "runs in the worktree "side"" |
  | the chapter is stamped | `main` | `worktree:side` |
  | the next session in the main checkout is handed the replaced plan | no | **yes** |

  It lasts until the session is started again.
- **Words that are false for it.** README: "One move is not followed" (this is a second). CHANGELOG, D1884: a compaction moves
  the session where Claude Code itself moved it, "into a git worktree or out of one". `docs/hooks/claude-code.md` and
  the comment on `clientKeepsSessionIn` name the `WorktreeCreate` case alone.
- **Fix, tried:** in `registerAtStart` (`src/hooks/session-start.ts:92`), keep the registration only while its checkout exists:
  `known !== null && (known.toplevel === null || existsSync(known.toplevel)) && ...`. Both recordings then end in the main checkout.
  The `cd` and `EnterWorktree` recordings are as before, the unit's 22 tests and the 4 scenarios of D1884 pass. The words
  above are then true again. Add half a sentence to D1884's `resp` (a checkout that is gone is not kept), a test and a mutant row.
- **Limit.** Sessions started with `--worktree` do not get here: the client refuses commands in the main checkout for them.

### 2. Note: "A `cd` into another worktree does not change the lane" is not true of a `/branch` or a typed `/resume`

- README, the lane paragraph; the sentence is new in this unit. The behaviour is not: base and branch do the same.
- **Recorded, interactive.** The agent runs `cd` into a worktree. Then:
  - `/branch`: the start of the branch (`source` fork) has the worktree as `cwd`. The branch is registered there.
  - `/resume <id>`: the same, though the client then goes back to the main checkout. The next compaction puts it right.
  - `/clear`: the client goes back first. The sentence holds.
- **Fix now: words.** "..., except for a `/branch` or a `/resume` you type while the agent's shell stands there."
- **For a later unit.** The transcript's folder names the right checkout in both events, and at a `--resume` from another
  directory too. The same sign could serve those starts.

### 3. Note: two promises no test holds

- **A session started with `--agent` leaves its own recovery note.** It does (I ran it). But a mutation of
  `src/hooks/pre-compact.ts:17` that skips the note wherever an `agent_type` is named passes the unit's file, the pre-compact file
  and D1883's scenario. D1881 and D1882 hold the same promise for the start and the reminder. Add the case, and the row.
- **"In the registered checkout the branch is read anew".** Comparing the two directories in place of the two checkouts
  (`sameCheckout(known.cwd, self.cwd)`) passes all 22 tests: the test compacts in the registered directory itself. Give it a
  directory below, with a transcript that names neither.

### 4. Note: Codex CLI's hooks that name no client fall under the rule

- An earlier build's block in Codex's file names no client. For such a hook `isCodexHook()` is false, so the session is held.
- **Ran:** Codex's recorded compaction in another worktree, with no `--client`. Base: registered there. Branch: main checkout.
  With `--client codex`: as on the base.
- It ends when `treecontext install` is run again, and doctor already names such a block. Half a sentence in D1884's comment is enough.

## Round 1's findings

| Finding | State |
|---|---|
| 1. A worktree made by a `WorktreeCreate` hook: words | Fixed in every place it named. My replay shows the held session as the words say. The client's worktrees page supports the fixer's change of "resume" to "start" |
| 2. Codex CLI left out of the rule | Fixed. Red without it (its mutant row), and right in my own replay |
| 3. The folder's name held by a copy of itself | Fixed. A name the client wrote; both rows red |
| 4. "Read at its next start" | Fixed |
| 5. A very long path | Stated, with the figure |
| 6. The Windows script and the final newline | Fixed as far as it can be here. Still never run on Windows |

## The sessions I was asked to look for

| Session | Result |
|---|---|
| any start recorded, raw or in the repository | only the five that are a subagent's or an in-process teammate's name an `agent_id` |
| a headless worker: its start and its own compaction | same words, lane and note count as on the base |
| the same worker's subagent compacted | told nothing now; the base told it that it is the worker |
| started with `--agent` | its own: packet, place, note |
| a fork, then its compaction after a `cd` | stays home (base: moved) |
| held through a real write lock and drained: own at home, after a `cd`, after entering a worktree, `--agent`, misplaced earlier | five held, none left, each where it belongs |
| the same lock, a subagent's and a workflow subagent's | not held, nothing written; the base held both and moved both sessions |
| Codex CLI | as on the base when the command names it: finding 4 |
| resumed from another worktree, compacted there (recorded) | stays there, right |
| from one worktree to another with `EnterWorktree` (recorded) | followed |
| `/cd`, `ExitWorktree`, started below the top, `--worktree` (round 1's recordings) | followed, or right from the start |
| its worktree removed (recorded) | **held: finding 1** |

## Per rung

1. **Inventory.** Doors: `session-start` (live, held, at the door), `pre-compact`, the reminder script. Far side: Claude Code
   2.1.358, Codex CLI 0.167.0's recordings. The client's program holds no readable source, so its own words come from its
   documentation, its events and what it sends the model.
2. **Census.** The sign itself, against the client's own record: of the 203 transcripts on this machine, 202 name a directory, and
   all 202 lie in the folder named for the first one. Of 14 compactions of a main agent, 13 were at that directory and one was
   below it. No session on this machine moved the folder, so the moves rest on the recordings.
3. **Replay on both sides.** The five raw recordings of the notes, eleven of round 1's, and mine. The tables above.
4. **Mutation.** The unit's 25 rows and "G-5": 26 red. 11 of my own: 4 red, 7 survive. Four of the seven are finding 3. One
   changes nothing, and one is the wording of the workflow line. The last shows that the unit's file does not hold the
   recording of the client's process at a compaction, which this unit did not change.
5. **Running the thing.** The hooks' commands from source, one process for each event. The reminder script against the 66 raw starts:
   it speaks at 61 and is silent at the 5 subagent ones. **Not run:** `treecontext install` and the scripts it writes for the
   hooks, since the check refused round 1's build of a scratch copy. The builder's `dist` is older than the last code.
6. **Tests by name.** The unit's 16 scenarios, its 22 tests, and the hook and outage tests on compactions, notes and
   placement (51): pass. No full suite. No failure needed a second run.
7. **Checks.** Typecheck, lint, feature guards, mutation-table guard, changelog words, release scan: clean. Docket lint with the corpus:
   162, against 154 on the base: two for each of the four new rows.

Nothing private in the changed files. No row marked `[V]` changed. Part 5 is still left out, rightly.

Counts: hollow 0, half-lit 1 (finding 3, the `--agent` note), vacuous 0, narrowed 0, unlit 1 (Windows), absent 1 (finding 1),
mirror 1 (the Windows pattern).

## For the owner

If finding 1 is not fixed, the hand-over's second question needs this case beside the `WorktreeCreate` one. With the fix it
does not.
