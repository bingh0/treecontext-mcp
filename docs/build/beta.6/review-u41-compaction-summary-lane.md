# Review: u41-compaction-summary-lane

Branch `b6/u41-compaction-summary-lane` at 08084a8, against c6e82c5. A fresh reader, in the builder's worktree.

VERDICT: MERGEABLE WITH NOTES

The fix does what was ruled. I ran the built program in a throw-away home, not only its tests. Two notes are worth a small commit
before the release: a window now misstates how much of a summary it left out, and one line of D1910 is held by no test.

## Findings

### 1. A summary beside a hit says that 300 characters were cut, where about 19,000 were

- **Where.** `src/flat-store.ts:399` (`toWindowEntry`), through `indexViewOf` (`:525`). New with this unit.
- **What happens.** A window (`conversation_window`) shows up to 700 characters of each neighbour and says how many it left out. The
  new preview cuts the summary to 1,000 characters first, with no word. The window then counts from those 1,000.
- **Reproduction.** A library store, main lane: a turn with the word "ibex", then a compaction summary of about 20,000 characters.
  Query "ibex" with a window of 3.

  | Neighbour | This branch | With the preview taken out (as the base) |
  |---|---|---|
  | the summary | `…[truncated 300 chars]` | `…[truncated 19320 chars]` |
  | an ordinary reply of that length | `…[truncated 19312 chars]` | the same |

- **Effect.** The agent reads that it has seen most of a text of which it saw 4%. The hit itself is right. A tool call's neighbour has
  counted this way since before; prose had not.
- **Fix.** For a compaction summary, let the window start from the boundary the row itself carries (`stampedDisplayLenOf`), since its own
  700 characters are narrower than the preview. Add a test on the marker and a mutant row.

### 2. No test holds the line "of a subagent" on an export

- **Where.** `src/flat-store.ts:305` (`withWhose`).
- **Reproduction.** Drop the third argument, `n.metadata?.['_writer_agent_id']`. `tests/subagent-compaction-summary.test.ts`,
  `tests/client-kinds.test.ts`, `tests/post-compact-hook.test.ts` (67 tests) and the four scenarios named "a subagent's compaction
  summary" all stay green. The same change on the hit's line (`:3830`) turns three scenarios red.
- **Effect.** The code is right today. If it broke, an export by id or a subagent's trail would show a subagent's plan with the words
  used for the session's. The hand-over's "half-lit 1" is therefore 2.
- **Fix.** In the step "the trail of that subagent holds it, and an export by its id gives it whole", expect `whose` too; one mutant row.

### 3. Two wordings

- `README.md`, the compaction entry: "it is kept as the session's, as every release before did". Only `0.1.0-beta.5` keeps these
  summaries, as the changelog says. Write "as `0.1.0-beta.5` did".
- `features/DOCKET.md`, D1908 narrows D1613, which D1700 ratified. Only its comment says so. Its head could read
  `[I] amends D1613`, so that a reader of D1613 finds it.

## The doors, from the inventory

| Door | Who is behind it | Where the input comes from |
|---|---|---|
| the PostCompact hook | Claude Code | recorded, 2.1.358 (three with an agent, three without) and 2.1.319, 2.1.332 (none with one) |
| the held event's replay | the same event, kept | the recorded event with its text changed |
| the drain's stamp, and the restamp of a lane placed late | this store | the recorded lane; the late placement is written by hand in SQL |
| the fold: drain, restore, handoff, merge | this store; a file | the drain recorded, the file's rows written by hand |
| the search, its windows and its count of trails | the agent | the real server on the recordings; long texts written by hand |
| exports and trails | the agent | the real server |

"Every PostCompact that names an agent" is counted from the fixtures' directory, not from a list. It holds three.

## What ran, rung by rung

- **Far side first: census.** Every recorded PostCompact against the store, by session, agent id and text: pass. No live store was read.
- **Executing the built thing.** Compiled to a scratch folder. `install` in a throw-away home, the recorded session through the commands
  found in the `settings.json` it wrote, then the server over stdio. The summary's text was made 17,677 characters long.
  - SQLite: one row with the subagent's writer and id; the session's own summary of the same words is a second row; each was delivered twice
    and folded in its lane; the summarizer's stop stays fenced.
  - The main search gave the session's own alone, as 1,000 characters and the marker, and counted one match in the lane of
    `general-purpose`. `scope: "all"` gave both, each with its own line. The subagent's trail gave it whole, between its tool calls.
- **A subagent whose start was never registered** (staged by hand): stamped by its type, left out of the main search, counted.
- **Mutation.** The unit's 17 rows run again with no cache: 17 red, each after a green control. Three of my own: finding 1's, the hit's line
  (red), the export's line (survived, finding 2).
- **Tests by name.** The unit's file, post-compact, client-kinds (67); feature guards, mutation-table guard, release-notes words,
  tool words, trail preview, client text recovery (84): pass. Typecheck, lint and release-scan: clean.
- **Not run.** The full suite; the whole orchestration shard; a live Claude Code; Windows; a `/branch` that carries a compacted subagent.

Counts: hollow 0, half-lit 2 (the builder's one, and finding 2), vacuous 0, narrowed 0, unlit 1 (an in-process teammate, as the hand-over says),
absent 2 (the builder's one, and the window's marker of finding 1), mirror 0.

## Whose decisions, and what is in the files

- **The owner's.** The brief orders the subagent's stamp, and what it narrows (D1613) is put to the owner. The other two questions
  are left open, not decided. The 1,000 characters and the added sentence are `[I]`.
- **`[V]` rows.** None changed: the docket's change only adds rows. D1905 to D1907 say what was ruled.
- **Feature steps.** One step added to D1640's scenario, none reworded.
- **Entries already kept.** Not rewritten; the changelog says so.
- **Private names.** None found in the diff.
- **The first question for the owner is real.** In my run the preview was wholly Claude Code's `<analysis>`. It showed nothing of the plan.
