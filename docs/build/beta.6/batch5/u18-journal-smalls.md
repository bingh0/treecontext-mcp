# Unit u18-journal-smalls: a compaction summary delivered again, and an imported summary that names no type (ruled 2026-12-02)

Branch `b6/u18-journal-smalls`. Docket range D1784 to D1787. Base: `beta.6/scoping`.
Rules: `docs/build/beta.6/batch5/COMMON.md`, and through it `docs/build/beta.6/batch2/COMMON.md`.

Two small items D1714 left open. The owner read each as one line in recs-turns, Part 1 ("Decided by the north
star, reported in a line each") and accepted the note as recommended on 2026-12-02. Each gets a row of its own.

## 1. A compaction summary that Claude Code delivers again is one entry, however late (amends D1641)

Today a PostCompact delivered again after the dedup window makes a second `compaction-summary` row. Ruled: one
summary entry per compaction. Build it as recs-turns Part 2 says: section C5 and B line 10 (a
`compaction-summary` folds into an earlier row of the same session, the same kind and the same text fingerprint,
with no time limit, keeping the first moment; two real compactions never write the same text), the `@D1641`
scenario of section D (it replays the recorded session `2.1.332/sidecall-compact` with its PostCompact delivered
a second time an hour after the first, through what install wires), row T5 of section E. The import and the
merge read the same predicate: a file or a merged store that carries the second copy lands one entry. No
migration and no reply key: a store that already holds two keeps two.

Check what the fold does to everything that hangs on the first row: its moment, its fence (D1619 and after), what
refers to it. A second compaction of the same session with a different text stays a second entry: test it.

## 2. An imported summary that names no agent type is fenced unless an agent's lane wrote it (amends D1619)

Today an imported `subagent-summary` row with no type that names the writer `main` lands unfenced (a hand-made
file only: no export writes one). Ruled: an imported summary with no agent type that claims the main lane, a
worktree's lane, Claude Code or the store as its writer, or that names no agent id, lands fenced; workers' and
briefed legs' reports are not fenced. Build it as recs-turns Part 2 says: section C9 and B line 14 (rule B of
the draft, `design-turns.md` in the notes' folder: fenced when the writer is absent, equals its agent id, is
`main`, starts with `worktree:`, is Claude Code's or the store's own writer, or the row names no agent id), in
`landsAsSideCall` (`src/persistence/session-registry.ts`), the `@D1619` scenario of section D, row T9 of
section E. The worker's report in that scenario is written by a real export of a real worker's lane, not by
hand: only then does it prove that no report an export writes is caught.

Enumerate what an export can write as a summary row (a workflow subagent's, a briefed leg's, a ticket-door
worker's of each client, a plain Agent-tool subagent's, an imported one exported again) and show for each that
it lands as before. Say in the hand-over who enumerated the list and from what.

## Not yours

- `laneReach`, `seatOwnChapter` and the search's ranking (unit u16, working now).
- `src/subagent-endings.ts`, `registerSubagent` and the lanes list (unit u17, working now, in the same file as
  `landsAsSideCall`: change that function and what it needs, nothing else there).
- The index of Antigravity CLI's echoes and its migration, the packet's chapter line, peer messages: later units.

## Proof

- The two scenarios; for item 1 also the unit cases above; for item 2 the enumeration.
- Revert checks for both. Mutant rows in `tests/mutants/fx20-postcompact.json` (the fold's time limit put back;
  the fingerprint dropped from the fold, so that a second real compaction folds) and `tests/mutants/fx20-fence.json`
  (each clause of rule B taken out in turn), each red against its target.
- Test files: `tests/post-compact-hook.test.ts`, `tests/client-kinds.test.ts`, the shards `journal-orchestration`
  and `journal-handoff` under `tests/journal/shards/`, the import's and the merge's own test files (find them),
  `tests/feature-guards.test.ts`; and every test file that names a function, constant or reply string you change.
- Typecheck, lint, the docket lint (no new finding beyond your rows), release-scan.

Hand-over: `docs/build/beta.6/u18-journal-smalls.md`.
