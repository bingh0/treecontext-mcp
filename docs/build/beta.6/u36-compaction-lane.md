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
- **Recommendation: keep it.** A real move by Claude Code itself is still followed.
