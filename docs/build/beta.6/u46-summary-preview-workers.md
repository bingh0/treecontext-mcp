# Hand-over: u46-summary-preview-workers (beta.6 batch 12), builder

Branch `b6/u46-summary-preview-workers`, from e1f7d67. Docket D1911 to D1913, all `[I]`; D1914 is not used. No migration.

Two fixes, a commit each:

1. The preview of a compaction summary starts at the summary (D1911).
2. A worker's compaction summary is the worker's (D1912, D1913).

Either can be dropped alone. Dropping the second is clean. Dropping the first conflicts only where both add text side by side:
`CHANGELOG.md`, the docket's end, and the list in `tests/journal/steps/journal-orchestration.steps.ts`.

## Where a worker's summary landed before

I ran it on the base: `spawnWorker` started a stand-in process, and the hooks fired as the recorded headless session
`2.1.358/cd-into-worktree-then-compact` did, holding the ticket and the lane the door gave that process.

- **Session:** the child's own Claude Code session, not the worker's lane, where its tool calls and its report were.
- **Stamp:** `claude-code`, source `hook`, no agent id.
- **Who found it:** every session in the main checkout. The registry holds the child's session only as a link of the worker's
  (`client_sessions`), so the rule for sessions it never held read the row as the main lane's. That is also so for a worker a worktree
  started, or one nobody started (read from the rule, not run).
- u41 knew of another path, a worker started with no wrapper. Its session is its own lane, and the summary was found by its starter.

## Built

1. **Where the summary starts.** `notesLengthOf` (`src/compaction-preview.ts:28`): the text begins with `<analysis>`, and `</analysis>` is
   followed by `<summary>` with only white space between. Any other shape gives 0, the entry's start.
2. **What a hit shows.** `summaryPartOf` (`src/flat-store.ts:482`), for a hit and for what retention kept. The marker reads, for example,
   `…[preview; full content 5150 chars via treecontext_export; left out: the 1991 before it, Claude Code's working notes, and 2159 after it]`.
3. **What a window shows.** `windowTextOf` (`src/flat-store.ts:544`): the same start, both sides counted.
4. **The worker's stamp.** `src/server/ingestion.ts:1027`: the drain finds the worker by the session, as for its tool calls.
5. **The starting session's search.** `laneRowsSql` no longer reads it. `laneTrailsSql` counts it (`src/persistence/lane-scope.ts:171`), and
   `composeBreadcrumbs` (`src/search-aside.ts`) gives the workers a group of their own, each by its session and role.
6. **The line on a hit** says "at a compaction of a worker on <date>, not of the session that started it"
   (`src/persistence/session-registry.ts:186`).
7. **A damaged ticket.** Claude Code's summary does not end such a worker; its own first entry does (`src/flat-store.ts:3315`).

The fold of D1784 and D1909 needed no change: it reads the session and the agent id, which are now the worker's.

## One line of the brief is not met

"Found by the worker's trail **and its run's read**." The trail holds it. The run's read does not, and holds no other entry the hooks
captured from a worker either: `treecontext_export` with `run` gives the run's skeleton, and `treecontext_query` with `run` found the run's
open row alone. I ran both. The summary now reads as the worker's other entries do, so I changed nothing there. Fourth question below.

## Codex CLI and Antigravity CLI

- **Codex CLI:** the recording of 0.167.0 (`interactive.ndjson`) holds a PostCompact with no summary, and install wires none. Nothing to build.
- **Antigravity CLI:** no compaction is recorded; the fixtures' README lists it as not recorded. Nothing built.

## Tried and rejected

- **Counting every match in a worker's trail.** It is more use, but it changes what D553's reply counts, and the brief names the summary.
- **Naming a worker by its agent id.** Every worker's is `worker`, so the way to search one would find them all.
- **Starting at the first `<summary>` anywhere.** Notes may quote the tag.

## Choices a reviewer may question

- **Notes that quote the whole pair,** `</analysis>` and then `<summary>`, start the preview inside the notes. The first pair is taken, since the
  other choice fails on a summary that quotes it.
- **A window starts at the summary too.** The brief says "counted truly on both sides" and names the window's count; I read that as both.
- **The group's words** are new text in a reply: `workers`, `session_id`, `search_one_worker`, `read_one_role`.
- **Entries already kept.** One in the child's own session stays the main lane's, as u41 left a subagent's. One in a worker's own session (no
  wrapper) is left out and counted from now on, since the registry says whose it is; its stamp is not changed.
- **A worker's subagent** that was compacted is not counted: nothing of its trail is today.
- **D1912 narrows D1613,** which the owner ratified (D1700), a second time after D1908.
- **Older rows of the mutation table** were re-aimed: in `fx18-reading` 2, `fx5-lane` 1, `fx20-fence` 1, `u41-compaction-summary-lane` 7. Two of
  u41's now say the opposite of what they said, as the behaviour does.

## Surprises

- `docketry` refuses an `[I]` row that amends a row the owner worded, so D1913 stands beside D553 and does not amend it.
- `ingestBatch` takes a limited batch, and a row staged with no index length is indexed to 4,000 characters: both hid rows from my first test.

## Tests

By name, on this machine. No full suite.

| What | Result |
|---|---|
| the 5 new scenario runs, D1640's 2, u41's 4 | pass |
| `tests/summary-preview-workers.test.ts` (24 shapes of the text) | 4 pass |
| `tests/worker-compaction-summary.test.ts` (with the census of 10 recordings) | 18 pass |
| `subagent-compaction-summary`, `client-kinds`, `post-compact-hook`: expectations changed where the behaviour did | pass |
| shards `journal-clients`, `journal-workers`; the scenarios of `journal-orchestration`, `journal-agent-surface`, `journal-workflow-reading` on trails, lanes and compaction | pass |
| `search-aside`, `ticket-door`, `worker-starts`, `forks-followups-events`, `client-text-recovery`, `hooks/subagent-compaction`, `tool-words`, `trail-preview`, `codex-hooks` | pass |
| feature guards, mutation-table guard, release-notes words, readme commands, instructions drift | pass |
| typecheck, lint, release-scan | clean |
| docket lint with the corpus | 213 before, 216 after: one for each `[I]` row |

**Census.** Every recorded PostCompact, found by reading the fixtures' directory: one entry each, in the lane of the agent it names, else its
session's. The worker's is the scenario's, since no recording names a worker.

**Revert check.** With `src/` of the base, the 4 runs of the preview's scenario (all five real summaries, not only the two that showed nothing), D1640's
2 and the worker's are red. With `src/` of the first commit, the worker's scenario and 8 tests are red; the one that stays green, a worker's
subagent, is a control.

**Mutant rows.** 7 in `tests/mutants/u46-summary-preview-workers.json`, 11 in `tests/mutants/u46-worker-summary.json`, and all 19 of u41's with the 4
other re-aimed rows: all red. Run by name, not by `--changed`, which would select a large part of the table.

**Bindings.** Hollow 0. Vacuous 0. Mirror 0.

- **Half-lit: 1.** The worker's scenario: the events are a recorded headless session's, but that session held no ticket.
- **Narrowed: 1.** The run's read, above.
- **Unlit: 1.** A worker with no wrapper (`claimTicket`, or the session-start hook) that is compacted: only a registration written by hand covers it.
- **Absent: 1.** No scenario says where an entry kept before stays; tests and the changelog do.

**Missing recording.** A real `claude -p` worker of `treecontext run` that is compacted. It needs a nested client, which I may not start.

## For the owner

**1. Is it right that the preview starts at the summary and not at the entry's start?** (D1911)

- **Example.** A search finds the summary of a long session. Before, the hit could show 1,000 characters of Claude Code's notes to itself and
  nothing of the plan. Now it opens with "1. Primary Request and Intent".
- **Case against.** It reads the client's tags, which may change. The preview then starts at the entry's start, as before.
- **Recommendation: accept.**

**2. Is it right that a worker's compaction summary is kept as a subagent's is?** (D1912)

- **Example.** You start a worker to write a table, and its conversation is compacted. Your main agent finds the worker's report, and is told that
  one more match lies in that worker's trail.
- **Case against.** Your ruling named subagents, and nobody has reported this one.
- **Recommendation: accept.** Until now any session in your main checkout read it as a summary of its own work.

**3. Should a search also count the other matches in a worker's trail?** (D1913)

- **Situation.** For a subagent the reply counts every match it left out. For a worker it counts the compaction summary alone, and says so.
- **Example.** A worker's test output holds the error you search for. The reply says nothing of it, today and before.
- **Case against changing it.** A machine with many workers gets longer replies, and D553 speaks of subagents.
- **Recommendation: yes, in a later release,** as its own small unit.

**4. Should a run started with `treecontext run` be searchable whole, as a workflow is?**

- **Situation.** A search that names such a run says it searched "every lane of it" and finds only the run's opening line.
- **Case against.** The worker's trail is one call away, by its role.
- **Recommendation: yes, with the third question.** At the least the reply should not claim lanes it did not search.

**5. A worker started with `claude --agent <name>`: should its tool calls be in its lane?** (review, finding 2)

- **Situation.** They are filed under that agent's name, in the worker's own Claude Code session, today and in earlier releases. Its compaction
  summary, its first message and its report are in the lane.
- **Example.** You start a worker with `claude -p --agent reviewer`. The trail of its role shows what it was asked and its report, and none of its commands.
- **Case against changing it now.** It changes where a worker's ordinary captures land, which this unit's brief does not cover.
- **Recommendation: yes,** as a small unit of its own. Until then the changelog names the gap.

## After the review

The review (`review-u46-summary-preview-workers.md`): mergeable with notes. Its three findings and its counts, each reproduced first where I changed something:

| Finding | What I did |
|---|---|
| 1. After a merge, a worker's tool calls are called compaction summaries | **Fixed.** `searchAside` (`src/flat-store.ts`) takes a trail as a worker's only where the registry holds that worker. The rest stand beside the subagents' trails, under their role, as before. D1913 says so |
| 2. `claude --agent <name>`: the summary is in the worker's lane, its tool calls are not | **Reproduced, recorded, not fixed,** as the review asks. D1912, its comment, `AGENTS.md` and the changelog no longer claim more. Fifth question above |
| 3. The run's read does not hold the summary | **No change.** It is the owner's: fourth question. I did not run it again |
| Unlit: a worker with no wrapper | **Lit.** The recorded session, with a ticket and no door, through the hooks: it passed with no change to `src/`. The same test sends a summary that names an agent type |
| Not run: the re-aimed rows of `fx18-reading`, `fx5-lane`, `fx20-fence` | **Run:** 4 of 4 red |

- **Red before the fix.** The new merge test merges two stores with `mergeStores`. Before the fix it read the merged worker's two entries as a worker's
  compaction summaries, with no role. I reproduced this through the library, not through the built program.
- **Dropping a fix alone.** The commit for finding 1 and the test of the worker with no wrapper need the second fix. Drop them with it.
- **Mutants.** One new row, number 19. The 12 rows of `u46-worker-summary.json` and the 4 re-aimed rows: 16 red, controls green. The rows of the preview and
  of u41 were not run again; the guard that they apply is green.
- **Tests by name.** `worker-compaction-summary` (20), `search-aside`, `client-kinds`, `subagent-compaction-summary`, `worker-starts`, `trail-preview`,
  `forks-followups-events`, `tool-words`, the 9 compaction-summary runs of `journal-orchestration`, feature guards, release-notes words, mutation-table guard:
  pass. Typecheck, lint, release-scan: clean. Docket lint with the corpus: 216, as before. No full suite.
- **Bindings now.** Hollow 0, half-lit 1 (the worker's scenario), vacuous 0, narrowed 1 (the run's read), unlit 0, absent 1 (no scenario says where an entry kept
  before stays), mirror 0.
- **Still missing.** A recording of a real `claude -p` worker that is compacted, and one of a worker run with `--agent`: the agent type in the test and in my
  run was put on the recorded events by hand.
