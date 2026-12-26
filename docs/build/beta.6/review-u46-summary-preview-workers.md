# Review: u46-summary-preview-workers

Branch `b6/u46-summary-preview-workers` at c416792, against e1f7d67. A fresh reader, in the builder's worktree.

VERDICT: MERGEABLE WITH NOTES

Both fixes do what the brief asks. I ran the built program in throw-away homes, on the base and on the branch. Finding 1 is a false sentence in
a search's reply after a store merge. It is new with this unit and should be fixed before the release; the fix is one condition.

## Findings

### 1. In a merged or restored store, a worker's tool calls are counted as "compaction summaries" (new, medium)

- **Where.** `src/flat-store.ts:1303`: every group whose agent id is `worker` goes to the workers' group.
- **Why it is wrong.** The first half of `laneTrailsSql` (`src/persistence/lane-scope.ts:178`) also gives rows with that agent id, in sessions the
  registry never held. `stores merge` and an import bring a worker's rows and not its registration, so all its rows arrive there.
- **Reproduction, built program.** Run a worker in each of two stores. `stores merge <src> <dst> --yes`. Give the main session of `<dst>` one
  ended subagent. Search the main lane for "echo three interrupted", words of the workers' tool calls.
  - Branch: "5 more matches lie in workers' trails ...: 5 in the compaction summaries of workers." The merged worker holds 4 of the 5: they are its
    tool calls, and the store holds no compaction summary of it (the merge files it as a side call). Its role is missing too.
  - The base's grouping gives those rows under "outside any workflow run", with the role "builder" (run through the library, by an import).
- **Limits.** Only where a session of the lane has, or had, a subagent or worker of its own; else the trails are not read.
- **Fix.** Take a group as a worker's only where its agent is null, or is `worker` and `legOf(session, worker)` is not null; leave the rest with the
  subagents, as before. I tried it in a copy: 4 "outside any workflow run" with the role, 1 in the workers' group, and the four test files that
  read trails stay green (117). Add a test that imports a worker's rows with no registration, and a mutant row.

### 2. A worker started with `claude --agent <name>`: its summary is in its lane, its tool calls are not (older than this unit, low)

- **Where.** `src/server/ingestion.ts:1030`: a row with an agent type and no agent id is never the worker's. The PostCompact hook drops such a type;
  the tool hook keeps it.
- **Reproduction.** The recorded session with `agent_type: "reviewer"` put on each event by hand, through `treecontext run`. The summary lands in the
  worker's lane; the four tool calls land in the child's own session, written by `reviewer`.
- **Effect.** The summary is right. D1912's "stamped as the worker's other captured entries are" does not hold for such a worker.
- **Fix.** Not in this unit. Record it as a known gap, for a unit of its own.

### 3. One line of the brief is not met, and the hand-over says so

"Found by ... its run's read" is not so, and I confirm it: a search with `run` gives the run's opening row alone, while its scope says "every lane of
it". That was so before. The builder put it to the owner (fourth question) and did not decide it. That is right.

## The doors, from the inventory

| Door | Who is behind it | Where the input comes from |
|---|---|---|
| the PostCompact hook of a worker | a headless Claude Code | recorded, 2.1.358, a session that held no ticket; the ticket and lane are the real door's |
| the ticket door | the process it starts | a stand-in, in the tests and in my run |
| the preview's shape | Claude Code's summarizer | five real summaries recorded, 2.1.319 and 2.1.332; other shapes written by hand |
| the search, its window, its trails | the agent | the real server |
| merge, import | another store | the tests give none with a worker (finding 1) |

"Every recorded PostCompact" is read from the fixtures' directory. The list of shapes is the builder's.

## What ran, rung by rung

- **Far side first: census.** Every recorded PostCompact against the store, by session, agent id and text: pass.
- **Executing the built thing.** `install`, the recorded events through the commands found in the settings file it wrote, `treecontext run` with a
  stand-in child, the server over stdio, SQLite read directly. The summary was made 12,225 characters long, 1,775 of them notes.
  - Base: the row lies in the child's own session as `claude-code`. The starting session finds it, and the preview is all notes.
  - Branch: one row in the worker's lane, stamped as its tool calls. The starting session does not find it and is told of one match. `scope: "all"`
    finds it, says "of a worker", and opens with "1. Primary Request". 1,775 before, 1,000 shown and 9,450 after make 12,225. The window's
    1,775 and 9,750 with its 700 do too.
  - **The worker's report is found by the starting session, as before.** Its text and stamp are not changed.
- **Mutation, by hand in a copy.** The unit's 18 rows, u41's 19 and 8 of my own (the report no longer found, the export's line, the window's count, the
  retained copy, the mixed sentence, subagents left out of the gate, the fold's agent, the search's own clause): all red, controls green.
- **Tests by name.** Ten files, 193 tests: pass. Typecheck, lint, release-scan: clean. Docket lint with the corpus: 216, three of them this unit's `[I]`.
- **Dropping a fix alone.** Reverting the second is clean, compiles, and 59 related tests pass. Reverting the first conflicts in the three files the
  hand-over names.
- **Not run.** The full suite; a real compacted worker (no recording, and no nested client allowed); a worker with no wrapper; Windows; the 4 re-aimed
  rows of `fx18-reading`, `fx5-lane` and `fx20-fence` (the guard that they apply is green).

Counts: hollow 0, half-lit 1 (the worker's scenario), vacuous 0, narrowed 1 (the run's read), unlit 1 (a worker with no wrapper), absent 2 (the
builder's one, and finding 1), mirror 0.

## Whose decisions, and what is in the files

- **The owner's.** None taken. Both readings are `[I]`, say "not ruled in these words", and are put to him.
- **`[V]` rows.** None changed: the docket's change only adds D1911 to D1913.
- **Feature steps.** Two scenarios added; no line of the file changed or removed.
- **Re-aimed mutant rows.** Two of u41's now say the opposite, as D1912 asks. No other row lost its aim.
- **Private names.** None in the diff.
