# Unit u36-compaction-lane: a subagent's compaction never moves the session, and is not told it is the session

Branch `b6/u36-compaction-lane`. Docket range D1881 to D1886. Base: `beta.6/scoping` at the commit your prompt names.
Rules: `docs/build/beta.6/batch10/COMMON.md` and the files it names. Design: `design-subagent-compaction.md` and, where the two differ,
`design-subagent-compaction-attack.md` (the coordinator's notes folder; reference, outside the repository). The recordings of the real client
2.1.358 the two notes speak of are beside them: re-record or copy what the tests need into `tests/fixtures/claude-code-hooks/` after
the private-identifier check of the fixtures' own rules.

## What is wrong

When a subagent's conversation is compacted, Claude Code (2.1.323 and later) sends PreCompact, SessionStart (`source: compact`) and
PostCompact with the session's own id and the subagent's `agent_id` and directory. The hooks do not read `agent_id`. So the whole session is
registered in the subagent's worktree until its next start; its searches miss its own lane, its notes are stamped with the wrong one, and
subagents started meanwhile are registered there too. The subagent is handed the session's packet and told to run the session-start
routine. Each such compaction leaves a recovery note that a later fresh start claims. Older than beta.6: since beta.2 at the latest.

## Build

1. **`session-start`: an event with an `agent_id` is not the session's start.** It leaves before the ticket branch, the marker, the
   registration, the packet and the told-once notices; the same in the held start's replay and at the door. A default workflow subagent gets
   the one line the design proposes, for `source: compact` alone; any other subagent is told nothing.
2. **The reminder script** (`tc-session-reminder`) is silent for such an event, on POSIX and in the Windows form, with and without a
   space after the colon. `agent_type` alone is no sign (a session started with `--agent` has it).
3. **`pre-compact`: no recovery note** for such an event.
4. **The main agent's own compaction, or a client below 2.1.323:** a compaction registers another checkout only where the client moved
   there itself: the folder of `transcript_path` is named for a directory of the event's checkout (the attack's finding 3, with its limits).
   Otherwise the registration stays. In the same checkout the branch is refreshed as today. So a session a passing `cd` or a subagent
   misplaced is put right at its next compaction at home, and one that entered a worktree on purpose moves with it.
5. **A start that claims a recovery note settles the lane's older unclaimed ones** (the attack's finding 4), so notes already left behind mislead
   one start and not every later one.

## Not yours

- The compaction summary's own row: whose lane it is in, its line, a preview, the fold (D1784). The owner is deciding it. `post-compact.ts` is
  not changed. Say in the hand-over what the next unit has to know.
- Which journal an event sent from another directory belongs to (the audit's capture finding): with the owner.
- `installer.ts` is changed by unit u30 on a branch of its own: touch the reminder script's text alone.

## Proof

- The recordings (a subagent in a worktree, one in the main checkout, a workflow subagent) replayed through the hooks install wires: the
  session's registration, a note's stamp, a main-lane search and the next fresh start are as if the subagent had not compacted. The same with
  `agent_id` removed, for rule 4. The main agent's own compaction at home, after a `cd` into a worktree, and after `EnterWorktree`.
- A scenario in the feature file that holds a session's lane, tagged with your row. Mutant rows, one for each rule.
- The test files and scenarios that name a function you change, by name. Typecheck, lint, the docket lint with the corpus (154 on this base),
  release-scan, the mutation-table guard.

Hand-over: `docs/build/beta.6/u36-compaction-lane.md`.
