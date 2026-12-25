# Review, round 1: u36-compaction-lane

Branch `b6/u36-compaction-lane` at 24d4e69, against 3ae9928. The builder's worktree was only read, and is clean. Base and
branch were run from source in scratch copies. I made 15 new recordings of Claude Code 2.1.358 (throw-away homes, a
scripted model on the machine itself). One of them shows only that `/cd` does nothing in a headless session.

VERDICT: FIX FIRST

One finding holds the merge: a session that Claude Code itself moved into a worktree made by a `WorktreeCreate` hook is
now held in the old checkout. The base got this right at each compaction, and the README, the changelog and the hooks
document say the opposite. Changing the words is enough. The other findings are notes.

Everything else the brief asks for works, also under the real client. No session's own start, clear, resume, fork or
compaction was taken for a subagent's.

## Findings

### 1. FIX FIRST: a session in a worktree made by a `WorktreeCreate` hook stays in the old checkout, and is told so

- **The rule's sign.** `clientKeepsSessionIn` (`src/hooks/git-self.ts:63`) reads the folder of `transcript_path`. The client
  moves that folder only for a worktree it can enter with git by itself. Its worktrees page says so: "a worktree that Claude
  Code created with git". A user can have a hook make the worktree, for example to place it somewhere else.
- **Recorded.** The hook ran `git worktree add`, the main agent called `EnterWorktree`, and the session was compacted there.
  `cwd` is the worktree, and the folder still names the main checkout. That is the same payload as after a `cd`.
- **Replayed through the hooks:**

  | Event | Base | Branch |
  |---|---|---|
  | the compaction in the worktree | registered in the worktree | main checkout: "This session runs in the main checkout" |
  | resumed from the main checkout, compacted again | registered in the worktree | main checkout, the same words |

  So on the branch only a start from inside the worktree places it right. The client itself keeps that session out of the
  main checkout.
- **The words that are false for it:**
  - `README.md`, the lane paragraph: "or the worktree Claude Code itself moved it into".
  - `docs/hooks/claude-code.md`: "The client renames that folder when it enters or leaves a worktree itself".
  - The comment on `clientKeepsSessionIn`, D1884's comment (its list of limits), and the sentence in `features/DESIGN.md`.
  - `CHANGELOG.md`, D1884: it does not say that a compaction used to move such a session and no longer does.
- **Fix for this unit: words only.** Name the case in each place. For the changelog: "Where a `WorktreeCreate` hook of yours
  makes the worktree, Claude Code does not say in the event that it moved the session, so the session stays recorded in the
  checkout it was started in. Until now a compaction there moved it. Start or resume Claude Code inside the worktree to
  record it there."
- **A real repair is a later unit's, not tried.** The client does say the move, in the PostToolUse of `EnterWorktree` and
  `ExitWorktree` (`tool_response.worktreePath`, `restoredCwd`, and `cwd`). Install already wires that event. A registration there
  would be right at once, not at the next compaction. It would not cover a resume from the main checkout, where the client
  returns to the worktree with no event.

### 2. Note: rule 4 should not apply to Codex CLI

- Codex's `cwd` is the session's own ("Working directory for the session", its hooks page), not where a shell stands. Its
  transcript's folder is a date. So the rule never finds a match, and a Codex session that changed its directory is held
  until its next start.
- **Ran:** Codex's recorded compaction with another worktree as `cwd`. Base: registered there. Branch: main checkout.
- How often it happens is not known. Codex's app server lets a turn override the directory; I did not record it.
- **Fix, tried:** `if (source === 'compact' && !isCodexHook()) {` in `registerAtStart` (`src/hooks/session-start.ts:85`). Codex is
  then as on the base, and the unit's 20 tests pass. A Codex start is never held through an outage, so the replay needs
  nothing. Add a test and a line in D1884.

### 3. Note: the folder's naming rule is held by a copy of itself

- The unit test builds the folder with `clientFolderName`, which is the same expression as the code's. Two mutations
  survive all 20 tests: keep an underscore, and keep letters outside ASCII. With the first, a repository called `my_app`
  would not match its own folder.
- The code is right. The client wrote `-work-Fr-h-2-x----` for `/work/Früh_2.x é日本`.
- **Fix, tried:** one test with that literal name. Both mutations then fail. Add them as rows.

### 4. Note: "read at its next start" is not true of a resume from the main checkout

- `README.md`, the lane paragraph. **Recorded:** a session that ended in an entered worktree and is resumed from the main
  checkout. The start says the main checkout, then the client goes back to the worktree with no event. The lane is main's
  until the next compaction. The base does the same.
- **Fix:** "read at its next compaction, or when you start Claude Code inside it".

### 5. Note: a very long path is a real case, and is stated

The client cuts the folder's name at 200 characters and adds a short code (recorded with a path of 304). No match, so the
registration stays, as the builder wrote.

### 6. Note: the Windows reminder script

- It is unlit here, as the hand-over says. The test's one-line form of the event has no newline at its end (only its
  spread-out form has one); the real client's one line ends in one. Add that form, so that the Windows run sees what the
  client sends.
- Started by hand, the script now waits for the keyboard. The POSIX one does not. No fix needed.

## The sessions I was asked to look for

| Session | Result |
|---|---|
| any own start in the repository's recordings | 179 of Claude Code, 8 of Codex: none carries `agent_id` |
| started with `--agent`, then compacted (recorded) | its own: packet, place and note |
| an agent team's member as a process of its own (recorded) | its own |
| an agent team's member inside the lead's process (recorded) | the lead's session id and the member's `agent_id`: rightly a subagent's |
| a headless worker's start and own compaction | same words, lane and note count as on the base |
| a fork, its compaction, a `/clear`, a resume | same as on the base |
| held through an outage and replayed | the outage file passes; the replay's rules are held by the unit's tests |
| entered a worktree made by hand, inside or outside `.claude/worktrees` (recorded) | followed |
| `/cd` in an interactive session (recorded) | followed |
| `ExitWorktree` (recorded) | back home; the hand-over had it as not recorded |
| started in a subdirectory, then entered a worktree (recorded) | followed |
| `--worktree`, with and without a hook that makes it (recorded) | right from its start |
| entered a worktree a hook makes (recorded) | **held: finding 1** |
| Codex CLI in another directory | **held: finding 2** |

## Part 5, left out by the builder

The builder is right to leave it. D430 `[V]` ratifies D375, and D375 says "newest first". The batch's rule sends that to the
owner, with an example, the case against and a recommendation, and the hand-over has all three. The coordinator should
know that one of the brief's five parts is not in this merge. D1884's reading of D190 `[I>V]` is the brief's own order, and the
hand-over puts it to the owner. I found no other choice that was the owner's.

## Per rung

1. **Inventory.** Doors: `session-start` (live, held start, start at the door), `pre-compact`, the reminder script. Far side: Claude
   Code 2.1.358 and Codex CLI. The five committed recordings have the same events, fields and ids as the raw ones. Codex below
   its compaction and Claude Code below 2.1.323 are models: recordings with a field taken out or a directory put in.
2. **Census.** Every start in the repository's recordings and in my 15, read by the branch's own two functions. The tables above.
3. **Replay on both sides.** The unit's 16 scenarios on the base: 13 red, and the 3 green are the controls. On the branch: 16
   green.
4. **Mutation.** The unit's 22 rows and the re-aimed "G-5" row: all red. 18 of my own: 11 red, 7 survive. Two of the 7 are
   finding 3. Two are about a session outside git, where I found no effect a user would see. One is the terminal check of the
   reminder, one the wording of the workflow line, one changes nothing on Linux.
5. **Running the thing.** The real client with the hooks from source and the reminder's text:
   - A subagent in a worktree: the session stays registered in the main checkout, no note, and none of the subagent's requests
     to the model holds the packet or the reminder.
   - A workflow's subagent: the same, and its next request holds the one line.
   - The base's hooks: session moved, one note, packet handed to the subagent.
   - **Not run:** `treecontext install` and the scripts it writes for the hooks. The automatic check refused the build of the scratch
     copy, and I did not go around it.
6. **Existing tests, by file:** the outage, chain, restart, placement, fork-outage, clear-in-flight, snapshot and pre-compact files
   pass. The outage file ran out of its 280 s once at a machine load of 45, and passed alone (27).
7. **Checks.** Typecheck, lint, feature guards, mutation-table guard, changelog words and release scan pass. Docket lint with the
   corpus: 162, which is the 154 of the base and two for each of the four new rows. Nothing private in the changed files. The full suite was not run.
8. **Left behind.** The mutation runner keeps its times and results in the cache of the linked `node_modules`, which is the
   main checkout's. My rows (their names begin with `zz`) are in it. They change no result of another row.

Counts: hollow 0, half-lit 0 (the hand-over's one is recorded now), vacuous 0, narrowed 0, unlit 1 (Windows), absent 2
(findings 1 and 2), mirror 2 (the Windows pattern, finding 3).
