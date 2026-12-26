# Hand-over: u41-compaction-summary-lane (beta.6 batch 12), builder

Branch `b6/u41-compaction-summary-lane`, from c6e82c5. Docket D1905 to D1910: D1905 to D1907 are `[V]` (the ruling of
2026-12-26, option A), D1908 to D1910 are `[I]`. D1911 to D1914 are not used. No migration.

Commits: 4e50c65 (the lane, the stamp and the fold), 8130c1f (the preview, which can be dropped alone), then one for the
mutant rows and one test, then this file.

## Built

1. **The hook stages the subagent the event names (D1905).** `stageCompactionSummary` (`src/hooks/post-compact.ts:51`). The
   agent type goes with the id only: a session started with `--agent` has a type on its own events. A held event is replayed
   through the same function.
2. **The drain stamps the row as the subagent's other rows are (D1908).** `src/server/ingestion.ts:1000`: a compaction summary that
   names an agent takes the branch that calls `agentStampOf`. `restampPlacedLanes` is not changed and is right.
3. **The lane's search leaves it out and the reply counts it (D1907).** `LANE_OWN_KINDS` (`src/persistence/lane-scope.ts:67`).
4. **The fold holds within a lane (D1909).** `compactionSummaryHeld` (`src/flat-store.ts:882`) reads by the session and the agent id
   (`agentNamed`, `:453`), for the drain, an import and a merge.
5. **A hit on any compaction summary is a bounded preview (D1906, D1910).** `displayLenOf` (`src/flat-store.ts:466`), 1,000
   characters (`COMPACTION_SUMMARY_PREVIEW_CAP`, `src/persistence/capture-constants.ts:89`).
6. **The line on a subagent's says it is a subagent's (D1910).** `clientKindLine` (`src/persistence/session-registry.ts:182`).

Also: `features/DESIGN.md`, two entries in `CHANGELOG.md`, README, AGENTS.md, ARCHITECTURE.md, `docs/security.md`, the two hooks
documents, `src/hooks/README.md`, and one sentence of the reference skill. `attributeColumn` needed no change; the census test
reads the column.

## Tried and rejected

- **Stamping `_preview_len` at capture.** Entries already kept would stay unbounded, and retention would cut a summary to 1,000
  characters where it keeps 4,000 today (`demotionTextFor`).
- **The writer `claude-code` with the subagent's id beside it** (the design's trial). The attack's second finding.
- **The subagent's id in the line.** The entry carries it, and a printed id needs cleaning (D1860).

## Surprises

- The three recordings were already in the repository: u36 brought them in, scrubbed. None is added.
- They hold summaries of 136 characters, the scripted model's. The preview is bound on the real summaries of 2.1.332 (1,738 to 5,150
  characters) and on staged rows of about 20,000.
- The mutation runner refuses a row with an empty replacement, and `tests/mutation-table-guard.test.ts` does not see one.

## Choices a reviewer may question

- **The preview is the first 1,000 characters**, which in real summaries is mostly the client's `<analysis>`. First question below.
- **A demoted summary** is cut to the preview too, and its marker says how much is kept and how much is archived. That marker is new
  text. "Any compaction summary" is the ruling's word.
- **The added sentence on the line** is not in the brief's list. The attack asks for it, and without it a hit from `scope: "all"`
  reads as the session's plan. It is `[I]`.
- **A worker's own summary** is still found by the session that started the worker. Third question.
- **A step was added to D1640's scenario** (the opening, the length, the whole by export). No step was reworded.
- **The `claude-code` trail** no longer holds a subagent's summary. It holds the session's, and the summarizer's fenced stop.
- **A restored, imported or merged copy** lands as a fenced side call, whoever's it was (D1619). Not changed.
- **`CLAIMS_TODAY`** in `tests/feature-guards.test.ts` goes from 15 to 17: two scenarios reuse u36's recorded step.

## Wrong claims in the notes

- The design's "the drain already keeps an id if given one" is true, and is the trap the attack names.
- The brief asks for a row in `tests/tool-words.test.ts` if a reply gains a word. None does.

## Tests

By name, on this machine, one at a time. No full suite.

| What | Result |
|---|---|
| the unit's 4 scenarios, and D1640's 2 | pass |
| `tests/subagent-compaction-summary.test.ts` (with the census over every recording that names an agent) | 19 pass |
| `tests/post-compact-hook.test.ts` | pass, with one expectation changed to the preview |
| `client-kinds`, `client-text-recovery`, `read-echo-view`, `odd-dates`, `recovery-old-quotes`, `tool-words`, `hooks/subagent-compaction` | pass |
| 29 scenarios of `journal-orchestration` on compaction, lanes, side calls and the orientation search | pass |
| `journal-agent-surface` (27), the README scenarios of `journal-clients` (8), the summary scenarios of `journal-handoff` (3), the compaction in `journal-workflow-continuity` (1) | pass |
| feature guards, mutation-table guard, release-notes words, readme commands, instructions drift | pass |
| typecheck, lint, release-scan | clean |
| docket lint with the corpus | 206 before, 209 after: one for each `[I]` row |

**Revert check.** With `src/` as it was at c6e82c5, all 4 scenarios and 13 of the 19 tests are red. The 6 that stay green are controls:
what was right before and must stay so.

**Mutant rows.** 17 in `tests/mutants/u41-compaction-summary-lane.json`, all red. One survived at first (an agent type alone): its
test now reads staging too. Nine older rows (`fx20-fence`, `fx20-postcompact`) were re-aimed because their text changed; they and
the other rows on this code, 15 in all, are red. I ran them by name, not by `--changed`: the unit touches `src/flat-store.ts` and the
steps of the largest shard, which select a large part of the table.

**Bindings.** Hollow 0. Vacuous 0. Narrowed 0. Mirror 0.

- **Half-lit: 1.** The second subagent of D1909's scenario is the recorded event with its id changed; no recording holds two compacted
  subagents.
- **Unlit: 1.** An in-process teammate's compaction. The hooks reference says its events name it as a subagent's do; nobody recorded one.
- **Absent: 1.** No scenario says what a client below 2.1.323 gets. A unit test holds it, on the recording with the two fields taken
  out, and the documents state it.

## Not done

- Entries already filed as a session's: not rewritten and not marked, as briefed. The changelog says so.
- `treecontext install` was not run. The replay runs the commands that install writes, in the tests' own home.

## For the owner

**1. Should the preview start at the summary itself, and not at Claude Code's notes before it?**

- **Situation.** Claude Code writes `<analysis>`, its working notes, and then `<summary>`. A hit shows the first 1,000 characters.
- **Example.** In the five real summaries in our recordings the summary begins after 564 to 1,981 characters. In two of the five the preview ends
  before it begins.
- **Case against.** It would be the first preview that is not the start of the entry, and it reads the client's tags, which may change.
- **Recommendation: yes, in a later unit,** falling back to the start where the tag is missing. What is built is the simpler choice and
  is easy to change: nothing is stored.

**2. Is it right that a subagent's summary carries the subagent's name as its writer?**

- **Situation.** D1613, which you ratified (D1700), has every compaction summary written by `claude-code`. For a subagent's, that would keep it
  out of the subagent's own search, so it is stamped as the subagent's other entries are (D1908).
- **Example.** A `tester` that was compacted finds its summary again when it searches. The hit says that Claude Code wrote it.
- **Case against.** Its writer is not who wrote the words, and another `tester`'s search finds it too, as it finds that role's other entries.
- **Recommendation: accept D1908.** Without it "in its own lane" would not be true.

**3. Should the summary of a headless worker's own compaction also stay out of the search of the session that started it?**

- **Situation.** Your ruling is about subagents. A worker started with `treecontext run` is a session of its own; its report and its
  compaction summary are found by the session that started it. I left that as it is.
- **Example.** You start a worker to write a table and its conversation is compacted. Your main agent's search can return both the worker's report
  and its half-way summary.
- **Case against changing it.** No case has been seen, and the preview now bounds it.
- **Recommendation: treat it as a subagent's,** in a later unit, for the same reason as option A.

## After the review

The review (`review-u41-compaction-summary-lane.md`): mergeable with notes, three findings. Each was run before it was fixed, and all three were
right. One commit for each.

| Finding | Seen before the fix | Fix |
|---|---|---|
| 1. A window beside a hit said that 300 characters of a summary were left out, where about 19,300 were | the reviewer's case run again, then a new test, red | `indexViewOf` (`src/flat-store.ts`) starts from the boundary the row itself carries. A neighbour is still 700 characters. `D1910` says it |
| 2. No test held the line "of a subagent" on an export or a trail | with the agent's id dropped from `withWhose`, 4 scenarios and 19 tests stayed green | the step "the trail of that subagent holds it, and an export by its id gives it whole" expects the line at both doors. The step's words are unchanged |
| 3. Two wordings | read | the README says "as `0.1.0-beta.5` did"; the head of `D1908` says `[I] amends D1613` |

- **Mutant rows.** Two new, [18] for the window and [19] for the export. All 19 of the unit are red: 15 run now, 4 cached on unchanged files.
- **Tests.** 271 in 17 files by name pass: the unit's, the windows', the read view's, `client-kinds`, `post-compact-hook`, feature guards,
  mutation-table guard, release-notes words. The 4 scenarios of a subagent's compaction summary pass. Typecheck, lint and release-scan are
  clean. The docket lint with the corpus is at 209, as before. No full suite.
- **Bindings now.** Half-lit 1 and absent 1, as first counted: the reviewer's second of each is closed. Unlit 1, unchanged.
- **The tree.** The reviewer's probe, `tests/zz-probe.test.ts`, was left untracked in this worktree. It is moved out.

**For the owner: no new question; the first one is stronger.** In the reviewer's run of the built program, the preview of a summary of 17,677
characters was wholly Claude Code's `<analysis>` and showed nothing of the plan. The recommendation stands. The second question is now also what
settles the head of `D1908`: it amends a row you ratified, and stays `[I]` until you accept it.
