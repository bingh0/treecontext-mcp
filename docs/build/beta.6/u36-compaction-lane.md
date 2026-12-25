# Hand-over: u36-compaction-lane (beta.6 batch 10), builder

Branch `b6/u36-compaction-lane`, from 3ae9928. Docket D1881 to D1884, all `[I]`. D1885 was built and taken out again; D1886
is not used. The brief is `docs/build/beta.6/batch10/u36-compaction-lane.md`. One commit for each part: cc2cd74 (the
recordings), fd3b28a (part 1), e27f479 (part 2), 91b32bf (part 3), 6e8f0a0 (part 4), 42db6e5 and its removal c9678e0
(part 5).

**Read first: part 5 is not in this build.** The brief and the attack take D375 for an `[I]` row. D430 (2026-11-11, `[V]`)
ratifies it, and it says that a fresh session claims a note "newest first". By the batch's rule I left the change out. It
is built, tested and committed as 42db6e5; `git revert c9678e0` brings it back. It is the first question under "For the
owner".

## What was built

1. **A subagent's compaction is not its session's start (D1881).** `isSubagentsStart` (`src/hooks/session-start.ts:64`): the
   event names an `agent_id`. The live hook (`:550`), the replay of a held start (`:364`) and the replay at the door (`:472`)
   then change nothing: no registration, marker, packet or line that is told once, and no worker's start. A default
   workflow subagent is told one line, after a compaction alone (`WORKFLOW_SUBAGENT_COMPACTED_LINE`, `:53`).
2. **The reminder script says nothing there (D1882).** `sessionReminderContent` (`src/server/installer.ts:1550`): `grep` on
   the event for POSIX, `findstr` for Windows, with or without a space after the colon. Nothing else in that file changed.
3. **No recovery note of a subagent's compaction (D1883).** `src/hooks/pre-compact.ts:17`.
4. **A compaction moves a session only where the client did (D1884).** `registerAtStart` (`src/hooks/session-start.ts:84`)
   serves the live start and the held one. For another checkout than the registered one it asks `clientKeepsSessionIn`
   (`src/hooks/git-self.ts:63`): is the transcript's folder named for a directory from the event's own up to its
   checkout's top? If not, the registration stays, and the packet names the registered place.

Also: five recordings of Claude Code 2.1.358 (`tests/fixtures/claude-code-hooks/2.1.358/`), `features/DESIGN.md`, one
sentence in `features/OUT-OF-SCOPE.md`, four entries in `CHANGELOG.md`, README, AGENTS.md, ARCHITECTURE.md and the two hooks
documents. A user gets the new reminder script only from the next `treecontext install`; the changelog says so.

## Tried and rejected

- **Comparing the folder by its first characters.** A worktree's folder name begins with the main checkout's, so every
  worktree would read as home. The names are compared whole, one directory at a time (mutant D1884 [6]).
- **Reading directories above the checkout's top.** A worktree lies under the main checkout, so a `cd` into one would match.
- **A quote in the `findstr` pattern.** It changes how cmd reads the rest of the line. The pattern has a class of characters
  in its place.
- **Calling part 5 "not an amendment"** so that the lint would pass. The packet of the second and third start changes, and
  a test pinned the old count.

## Surprises

- **It happened to me.** This conversation was compacted while it was built. The installed release handed me the session's
  packet and the orientation routine, and said "This session runs in the worktree" of this build. So the session that
  started this build is registered in this worktree until its next start. It is worth a restart or a resume at home. I read
  that in the packet; I did not open the real store.
- **Rule 4 also covers rule 1's first scenario.** With rule 1 taken out, "leaves its session in the checkout it runs in"
  stays green, because the transcript's folder keeps the session home. I measured it. Rule 1 is held by "is handed nothing of
  its session's" (three red) and by the unit tests.
- A subagent's `cwd` had been the only thing that placed the session. In the main checkout the fault showed as the packet and
  the note alone.

## Choices a reviewer may question

- **"No match" keeps the registration.** The folder's name is the client's habit, not its promise. No match can mean a very
  long path, or a session started in a directory beside the event's. The session then stays until its next start.
- **A session with no registration is registered where the event is,** as before, even at a compaction after a `cd`.
- **An event with a subagent's id and a source other than `compact`** writes and says nothing. No recording has one.
- **The marker still takes the event's directory** at the session's own compaction after a `cd`. Only the last guess of whose
  session a server serves reads it. I left it.
- **D1881 and D1884 read "a session starts"** in D190 (`[I>V]`) and D373 (ratified) as the session's own start in its own
  checkout. No word of those rows changes, and the lint names no conflict. If the owner reads D190 as "wherever the event
  is", part 4 is the one to stop.
- **The sentence on the fence** ("whose compaction leaves a snapshot is in the charter") is mine, not the brief's. A
  scenario now holds what the fence called unspecified.

## Wrong claims in the notes

- "D375 [I]" (the brief, part 5, and the attack's finding 4): ratified by D430.
- The attack's pattern `"agent_id": "` with a space: the client writes none. Both are allowed, as the brief says.

## Tests

All by name, on the final code unless said. No full suite was run.

| What | Result |
|---|---|
| my scenarios: D1881 (6), D1882 (3), D1883 (3), D1884 (4) | pass |
| the claim's lane (D375), the Codex recovery note (D409) | pass |
| 13 more lane, compaction and Codex scenarios of the same feature, at 6e8f0a0's code | pass |
| `tests/hooks/subagent-compaction.test.ts` | 20 pass |
| the files that name session start, git-self, the claim and the forks' late registration | pass |
| `tests/server/installer.test.ts` (220) and the install scenarios on hook scripts (8) | pass, at e27f479 |
| the README scenarios of `journal-clients` (8) | pass |
| feature guards, mutation-table guard, release-notes words, import cycles after a build | pass |
| typecheck, lint, release-scan | clean |
| docket lint with the corpus | 154 before, 162 after: two for each of my four `[I]` rows |

**Side by side.** One unit test replays the recording of a subagent in a worktree twice, with and without its compaction. The session's place, a
note's stamp, a search and the next fresh start's packet are equal.

**Revert checks.** Each fix was taken out and its tests went red: D1881 (3 of 6 scenarios on the final code, the other three
held by D1884 as said above), D1882 (3 of 3), D1883 (3 of 3), D1884 (2 of 4). The two others of D1884, at home and after
`EnterWorktree`, are controls: they were right before.

**Mutant rows.** 22 in `tests/mutants/u36-compaction-lane.json` (7, 5, 2, 8), all red. One row of
`tests/mutants/fx4-hold.json` ("G-5: registration and process not one write") was re-aimed, because the text it finds changed;
it is red.

**A run that should not have been.** I once gave the mutation runner an empty selection, and it started the whole table. It ran
about ten minutes on the shared machine, one mutant at a time. I stopped my own processes and restored the one source file it had changed.
Two notes for whoever owns the runner: an empty list of names runs everything, and SIGTERM does not stop it, because its
loop never gives the handler a turn. Its record of finished rows lives under the linked `node_modules/.cache`, so it
is in the main checkout's folder.

**Bindings.** Hollow 0. Vacuous 0. Narrowed 0.

- **Unlit: 1.** The Windows script was never run on Windows here. The same test runs it there, in the test workflow.
- **Mirror: 1.** On Linux the Windows pattern is read as a JavaScript pattern, not by `findstr`.
- **Half-lit: 1.** Leaving a worktree (`ExitWorktree`) was not recorded. The client's documentation says that the transcript
  follows; the rule then moves the session home.
- **Absent: 1.** No scenario says what a subagent is told on a client below 2.1.323, a limit the documents state.

## Not done, and why

- **Part 5:** see the first question.
- **The compaction summary's own row** (`src/hooks/post-compact.ts`): not mine. The next unit has to know:
  - The payload carries `agent_id` and `agent_type`; the hook stages neither, so a subagent's summary is the session's.
  - Once the id is stamped, `compactionSummaryHeld` compares a key that includes the agent with a column that holds the
    session alone, and would fold nothing. The attack's section 6 has the way out: read by session.
  - `restampPlacedLanes` stamps a workflow lane's rows anew once its run is known. Check that it leaves the summary's
    writer the client's, never the subagent's. I did not test it.
  - A summary from a client below 2.1.323 has no id. A mark "the session's" would record a guess (the attack, section 5).
- **Which journal an event from another directory goes to:** with the owner.
- **A fork whose start was never seen** is registered from the event's directory (`src/hooks/fork-event.ts:532`, `:585`). On a
  subagent's event that is the subagent's directory. I read this and did not test it. It is not a compaction, so I left it.
- **A client below 2.1.323:** the session stays home, but the subagent still gets the packet, the reminder and a note.

## For the owner

**1. When a new session is handed a recovery note, may it settle the older ones?**

- **Situation.** When a session is compacted, it leaves a note. The next new session in that checkout is handed the newest
  one as its "Prior session".
- **Problem.** The older ones wait, and each later new session is handed the next, with no limit of age. Earlier releases left
  a note for each compacted subagent. The attack counted up to 31 in one checkout.
- **Example.** The attack counted 11 such notes for this project's main checkout. The next eleven new sessions are each
  told of a "Prior session", the last of them about the oldest.
- **Already ruled.** D375, which you ratified (D430): only in its own checkout, "newest first".
- **A. Settle them.** The new session is handed the newest, and the older ones are marked as claimed with it. They stay in the
  store. It is built (42db6e5). *Weakness:* two sessions compacted side by side leave two notes, and the second one's
  reader gets none.
- **B. Leave it.** The notes run out by themselves, one for each start. *Weakness:* each misleads one session and costs a
  search and an entry.
- **Recommendation: A.** A note holds three fixed questions and nothing of the work, so nothing is lost.

**2. Is a session's checkout the one Claude Code keeps it in, and not where its shell stands?** Part 4 is built that way.

- **Example.** Your agent runs `cd` into another worktree to look at something, and the conversation is compacted there. Before, its
  notes became that worktree's. Now they stay the main checkout's.
- **Case against.** An agent that moves by `cd` and really works there keeps writing under the old checkout until it is
  restarted.
- **One real move is lost with it** (found by the review). Claude Code moves the session into a worktree that your own
  `WorktreeCreate` hook made. Its event then looks like that of a `cd`, so the session stays in the main checkout's lane.
  Before, the first compaction there moved it. You have to start Claude Code inside the worktree to get its lane.
- **Recommendation: keep it.** Claude Code's other moves are still followed at the next compaction, save for a very long path. Question 3
  is the repair.

**3. Should a later unit register a session's move at once, from the `EnterWorktree` and `ExitWorktree` calls?**

- **Situation.** Both calls' results name the directory the session is now in, and install already wires the event that carries them. Nothing
  reads them for the session's place today.
- **Example.** Your agent enters a worktree at nine and is first compacted at eleven. The notes of those two hours are the main
  checkout's. With a `WorktreeCreate` hook they stay so after eleven too.
- **Case against.** It does not help a session resumed from the main checkout: Claude Code returns it to the worktree with
  no event. It is also one more thing that depends on a tool's result, which the client may change.
- **Recommendation: yes, in a unit of its own.** The compaction rule stays as the net under it.

## Fix round (2026-12-25, a new agent)

The review is `docs/build/beta.6/review-u36-compaction-lane.md` (24d4e69: FIX FIRST, one finding and five notes). Nothing
was rejected. Three commits: 658cc76 (tests), 5a07969 (Codex CLI), cea2974 (words).

**1. FIX FIRST, a worktree made by a `WorktreeCreate` hook: words, as the review asks.** I read the review's raw recording: after
`EnterWorktree`, and again after a resume, `cwd` is the worktree and the transcript stays in the main checkout's folder.
That is a `cd`'s event, so the rule cannot tell the two apart. The case is now named in the changelog, the README, the hooks
document, `src/hooks/README.md`, ARCHITECTURE.md, AGENTS.md, `features/DESIGN.md`, D1884's comment, the scenario's comment, the
fixtures' README and the comments on `clientKeepsSessionIn` and `registerAtStart`.

- **One change to the review's text.** It says "start or resume Claude Code inside the worktree". I wrote "start", or `--worktree`. The
  client's worktrees page says that a resume launched from inside a worktree it did not make can be declined, and no recording
  shows one.
- **No scenario of its own.** The second row of D1884's scenario replays the same shape. Pinning the limit as wanted behaviour
  would stand in the way of question 3.

**2. Codex CLI is left out of rule 4.** `registerAtStart` (`src/hooks/session-start.ts:89`) asks `isCodexHook()`. Codex's hooks page
says that `cwd` is the "working directory for the session", and that only a root session's compaction starts it again. The new
test replays Codex's recorded compaction in another worktree: red before the change, green after. D1884's `resp` and
comment say it.

**3. The folder's naming rule has a name the client wrote.** `Früh_2.x é日本` becomes `-Fr-h-2-x----`, read from the review's
recording. The stand-in's own rule is held to it as well.

**4. "Read at its next start" is gone from the README.** The lane follows at the session's next compaction, or when you
start Claude Code inside the worktree.

**5. A very long path:** nothing to do. The figure of 200 characters is now in D1884's comment.

**6. The Windows reminder script:** the tests now also give it the event on one line with a newline at its end, as the client
writes it (checked in a raw recording). The Windows run of the test workflow is still the first to run the script itself.

| Run | Result |
|---|---|
| `tests/hooks/subagent-compaction.test.ts` | 22 pass |
| the unit's 16 scenarios; the Codex and recovery-note scenarios of the same feature (7) | pass |
| git-self placement, session chain, hook imports, the kept event lists | pass |
| `journal-clients`, for the README (my filter took the whole shard) | 63 pass, 2 skipped |
| feature guards, mutation-table guard, release-notes words | pass |
| typecheck, lint, release-scan | clean |
| docket lint with the corpus | 162, as before this round |
| mutants: the unit's 25 rows (3 new, "[1]" of D1884 re-aimed) and "G-5" | all red: 23 run, 3 red before on files that did not change |

No full suite, no failure that needed a second run. No `[V]` row changed. Part 5 is still left out.

**Bindings now.** Hollow 0, half-lit 0, vacuous 0, narrowed 0. Unlit 1 (the Windows script). Mirror 1 (its pattern, read here
as a JavaScript pattern). Absent 1 (what a subagent is told on a client below 2.1.323). `ExitWorktree` is recorded now, by the
review; the recording is not in the repository.

## Fix round 2 (2026-12-25, a new agent)

The review is `docs/build/beta.6/review-u36-compaction-lane-2.md` (FIX FIRST: one finding, three notes). Nothing was
rejected. Three commits: b0fd1f7 (finding 1), 0108531 (the notes), 611d3df (one mutant row's text).

**1. FIX FIRST, a removed worktree.** `registerAtStart` (`src/hooks/session-start.ts`) keeps a registration only while its
checkout is there: `checkoutStands` (`src/hooks/git-self.ts`). When the worktree is gone, the next compaction registers the
session where Claude Code went on.

- **One change to the fix the review tried.** It asked whether the directory exists. I ask whether a `.git` is at its top. A
  build or a watcher can leave a `dist` where the worktree was, and such a directory is no checkout. A test and a mutant row
  hold it.
- **Recorded again.** The review's recordings are not in the repository, and the replay takes only directories under the
  project. I recorded the move once more with its scripts (Claude Code 2.1.358, a throw-away home, a scripted model on the
  machine), with the worktree under `.claude/worktrees`. The same thing happened: `cwd` moves to the main checkout, the
  transcript stays in the worktree's folder, and the client says "no longer a git worktree". It is
  `worktree-removed-then-compact.ndjson`.
- **The test** replays it through the hooks: the registration, the packet's first line, the stamp of the chapter written then,
  and the next session in the main checkout, which is handed that chapter and not the plan it replaced.
- **Words:** D1884 (`resp` and comment), the changelog, README, AGENTS.md, ARCHITECTURE.md, `features/DESIGN.md`, both hooks
  documents, the fixtures' README.

**2. The `cd` sentence** in the README now names its exception, a `/branch` or a `/resume` typed while the agent's shell stands
in the other worktree. That behaviour is older than this unit and is not changed. The review's idea for a later unit stands: the
transcript's folder names the right checkout at those starts too.

**3. Both tests are added,** a few lines each: a session started with `--agent` leaves its own recovery note, and the branch is
read anew in a directory below the registered checkout's top. Each has its mutant row.

**4. A Codex hook that names no client** is named in D1884's comment and in the comment on `registerAtStart`.

| Run | Result |
|---|---|
| `tests/hooks/subagent-compaction.test.ts` | 25 pass (22 before) |
| the unit's 16 scenarios, and 3 on recovery notes and snapshots | pass |
| the README scenarios of `journal-clients` (8) | pass |
| `tests/server/claude-event-list.test.ts`, `tests/session-registry.test.ts`, `tests/live-caller-recorded.test.ts`; the outage test of a held compaction | pass |
| feature guards, mutation-table guard, release-notes words | pass |
| typecheck, lint, release-scan | clean |
| docket lint with the corpus | 162, as before this round |
| mutants: the unit's 29 rows (4 new) and the two "G-5" rows | all red: 28 run, 3 red before on files that did not change |

The new row for finding 1 is the revert check: without the condition both cases of the test are red.

**Not finished:** `tests/row-integrity.test.ts` did not end within 130 seconds on the loaded machine, and I stopped it. It replays
a fixed list of workflow recordings and does not read the new one. No full suite was run.

**Limits.**

- A checkout whose `.git` is not at its top (a `core.worktree` set by hand) counts as gone, so a compaction there
  registers the session where the event is, as every release before did.
- A held start is judged when it is replayed. If its worktree was removed in between, it counts as gone.

No `[V]` row changed. Part 5 is still left out. Nothing is added to "For the owner": with the fix, its second question needs no
second case.

**Bindings now.** Hollow 0, half-lit 0, vacuous 0, narrowed 0. Unlit 1 (the Windows script). Mirror 1 (its pattern). Absent 1
(what a subagent is told on a client below 2.1.323).

## After the third review (2026-12-25, a new agent)

The review is `docs/build/beta.6/review-u36-compaction-lane-3.md` (MERGEABLE WITH NOTES: three notes). No source file changed: one
test, one mutant row and words.

**1. A compaction in a second worktree, after the session's own was removed: stated as a limit, not fixed.** This is the coordinator's
ruling. The fix the review tried also changes what happens after `git worktree move`, and no recording shows that.

- **Example.** Claude Code is started in the worktree `feat`. Its agent removes `feat` and goes on in the main checkout. It then
  changes directory into the worktree `next`, and the conversation is compacted there. The session is now registered in `next`. A later
  compaction in the main checkout leaves it there, and every release before this unit put it right at that point.
- **How it ends.** You start, resume or `/clear` the session in the main checkout, or `next` is removed and the conversation is compacted
  again. A session that was compacted in the main checkout first is not affected.
- **I ran it** in a throw-away test on the recorded compaction event, with the directories changed: both compactions, then the resume, the
  removal of `next`, and the session that was compacted at home first. Each did what is said here. I did not run the `/clear`.
- **Words:** D1884's comment, the changelog, and the README after its sentence on `cd`. I left AGENTS.md, ARCHITECTURE.md, `features/DESIGN.md`
  and the two hooks documents as they are: they say when a compaction registers a session anew, and that is still true.
- **No scenario,** for the reason given in the first fix round: it would pin the limit as wanted behaviour.

**2. A registration outside git** names no checkout that could be gone. A test holds it now, "of a session registered outside git", and
the row "u36 D1884 [15]" is the review's mutation.

**3. "Gone" also means "could not be read".** A worktree whose directory may not be entered, or whose disk is not mounted, counts as gone at
that moment; the next compaction at home, with the directory readable again, puts the session right.

**One more limit from the review:** a worktree that is removed and made again at the same path still holds its session.

| Run | Result |
|---|---|
| `tests/hooks/subagent-compaction.test.ts` | 26 pass (25 before) |
| D1884's scenario, by name | 4 pass |
| the README scenarios of `journal-clients` | 8 pass |
| `tests/server/readme-commands.test.ts` | 30 pass |
| feature guards, mutation-table guard, release-notes words | 36 pass |
| typecheck, lint, release-scan | clean |
| docket lint with the corpus | 162, as before this round |
| mutants: "u36 D1884 [15]", new, and "[13]" on the same function | both red |

No full suite was run, and no failure needed a second run. The unit's other rows were not run again: no source file changed.

No `[V]` row changed. Part 5 is still left out.

**Bindings now.** Hollow 0, half-lit 0, vacuous 0, narrowed 0. Unlit 1 (the Windows script). Mirror 1 (its pattern). Absent 2 (what a subagent
is told on a client below 2.1.323; the limit in note 1).

### For the owner

This comes after the three questions above, and is for a later unit.

**4. When a session's worktree is gone, should a compaction register the session in the main checkout, wherever the agent's shell stands?**

- **Situation.** Claude Code goes on in the main checkout when the worktree it was started in is removed. Today the next compaction registers
  the session where that compaction happens.
- **Problem.** The agent's shell may stand in another worktree at that moment. In the example of note 1, the session's notes and searches are
  `next`'s from then on, though it works in the main checkout.
- **The fix the review tried.** If the registered checkout is gone and the transcript's folder does not name the event's checkout,
  register the main checkout that the gone worktree belonged to. If that is not there either, register the event's place, as now. The review
  ran it: both compactions of the example end in the main checkout, and the unit's 25 tests of that round pass. It costs one more read of git, in this
  case alone.
- **Case against.** Say you move the worktree with `git worktree move` while Claude Code runs in it, and go on at the new path. The old
  path is gone, so the fix would register the main checkout, where this build registers the new path. That would be wrong if the client stays
  with the moved worktree, and nobody has recorded what it does. The case it repairs is also narrow, and ends by itself at the next
  resume at home.
- **Recommendation: record a `git worktree move` first.** If Claude Code goes on in the main checkout there too, build the fix. If it follows the
  move, build it only with a way to tell the two apart, for example by asking git whether the worktree is still listed at a new path.
