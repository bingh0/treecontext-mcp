# Review: u11 fix round (branch `b6/u11-fix`, head 9362915)

Reviewer: a new agent, following the failure ladder in `batch2/COMMON.md`. Inputs: the brief
`batch3/u11-fix.md`, the hand-over's "Fix round" section, the diff against `beta.6/scoping`, and the recording
`tests/fixtures/claude-code-hooks/2.1.335/sentback-leg-with-checkpoint.ndjson`.

VERDICT: MERGEABLE WITH NOTES

## 1. Boundary inventory

- **Doors touched.** The hooks install wires: SubagentStop (`src/hooks/subagent-stop.ts`, which passes
  `summariesUpTo` to `endAfterHandback`). The store's endings (`src/subagent-endings.ts` `replyAtStopOf`,
  `endAfterHandback`). The MCP server door: `treecontext_query` `key_lookup`. The step reaches it through
  `mcpOver` (`tests/journal/world.ts:87`), which uses the product's `createServer` and the SDK's in-memory
  transport, so the step makes a real handshake and uses the real tool schema.
- **The foreign party.** Claude Code 2.1.335's hook payloads. The new binding's input is **recorded**: the
  checkpoint recording is replayed unchanged, and the fixer's diff does not touch `tests/fixtures`. My census of
  the recording: the brief insert is at event 6, the reviewer's checkpoint insert ("CHECKPOINT: login.ts read,
  one place left to check.", run `login-rework`, key `review`) at events 23 and 24, the first SubagentStop ("Review
  finished, nothing to report.") at 26, the SubagentHandback ("REPORT-TEXT: login looks fine.") at 27 and 28, and
  the second SubagentStop at 31. The checkpoint comes before the first stop, as the README and `openSentback`'s
  guard say.
- **The N1 unit test's input** is partly **hand-written**. The third hand-back is made with the product's
  `recordReply`, and the recorded second-stop payload is fired again. The fixer says so, and says that no
  recording shows this path.
- **N2 and N3** are unit tests on a hand-built registry. The workflow placement is set with plain SQL, as the
  repository's other tests do.
- **"Every/never" domains.** The binding reads "ended once". Its domain is the reviewer's registrations and
  summary rows in one store, and the step lists both in full (`endedOnceWithItsReport`, and the lookup's `legs`
  filtered to the reviewer).

## 2. The catches, one per rung

1. **Census against the foreign record. Ran.** I read the recording event by event (above). The step's expected
   checkpoint text, writer and number match the recorded insert.
2. **Mutation. Ran, against the lookup step, by me:**
   - Row [3]'s mutation (the read of the retired leg in `replyAtStopOf` takes no retired leg, which breaks the
     fix that makes the hand-back the summary). I also turned the plain world's Then into a no-op so that only
     the lookup step could go red. **RED at line 399, the key-lookup step.** The checkpoint world's lane held two
     summaries (`"Review finished, nothing to report."`, `"REPORT-TEXT: login looks fine."`).
   - The same mutation, also with the step's `endedOnceWithItsReport` call swapped for a plain pick of the
     hand-back's row, which leaves only the real lookup's assertions. **GREEN.** This confirms the fixer's own
     note: the lookup's output is the same whether the fix holds or not. See N1 below.
   - A mutation of the product's `legReturnOf` (`src/key-lookup.ts:372-373`: the summary-kind filter widened to
     first-moment rows, oldest first). **RED at the lookup step** (`summary_node_id` wrong). The step does reach
     the real lookup code through the server.
   - New rows [11] to [14], run with `scripts/mutation-check.mjs --all <names>`: **4 RED, 0 SURVIVOR**. The
     controls were green.
   - Rows [1] to [10]: not run by me. The fixer reports a run of the whole table: 14 RED.
3. **Executing the built thing. Ran.** The first scenario of `journal-legs` ran green on the unmutated tree.
   This was the control for the probes above, one scenario, run three times under the mutations and once
   unmutated through the mutation script's controls. I did not run the full shards
   (`journal-workflow-continuity` takes 766 s). The fixer reports them green. Not run by me: typecheck, lint,
   release-scan, and `feature-guards`. The fixer reports each one clean.

## 3. What the brief asked for, checked

- The key-lookup step calls `treecontext_query` with `key_lookup {run, key}` through the server door, on the
  unedited checkpoint recording replayed through the hooks install wires. Its pointer
  (`return.summary_node_id`) names the summary row for the hand-back. **Yes.**
- The scenario's words are unchanged (`git diff` on `features/` is empty). The reason the checkpoint is setup is
  given in the binding's comment (steps.ts, before the lookup step) and in the hand-over. **Yes.**
- The plain recording still binds the Given, the When and the first Then. **Yes.**
- Revert check: the lookup step goes red when the fix is broken. **Yes. I reproduced it myself (above).**
- The mirror (the copy of `legReturnOf`'s SQL, and `runSummaries`) is removed. **Yes.**
- N1 is fixed with option (b) and has a unit test that states no recording shows the path. **Yes.** N2 and N3
  each have a test and a mutant row. **Yes.**
- No docket rows were added. None was needed. No ruled words changed.
- Privacy: the diff holds no home paths, host names or user names. The worktree is clean, and HEAD is unchanged
  after my probes.
- The fixer worked only on what the brief lists.

## 4. Findings

None blocks the merge.

- **N1 (half-lit, count it so). `tests/journal/steps/journal-legs-u11-sentback.steps.ts:312-330`.** The red
  that the broken fix causes comes from `endedOnceWithItsReport`. That helper is a plain-SQL census of the store
  in the checkpoint world, inside the same step. It does not come from the lookup. This follows from the domain.
  `legReturnOf` names the newest summary row, so with or without the fix it names the hand-back's row, and the
  lookup's `legs` shows `retired` at the first stop either way, by W9. Reproduction: section 2, the second probe.
  The census is a census, not a mirror of the lookup's SQL, so the step is honest. But the pointer half on its
  own cannot see the fix, and the fixer's tally of "lit" overstates it. Fix (cheap, optional): read the history
  half through the door as well. For example, call `treecontext_export` on the first stop's row on the same
  client and assert that it is no longer a `subagent-summary`. Or leave it as is and count the clause as
  half-lit in the tally.
- **N2 (note on the N1 fix). `src/subagent-endings.ts:1160`.** For a retired leg, `summariesUpTo` is now
  `reply_at` on its first hand-back too, not only on a third one. For a leg's first hand-back, the window for
  demotion and for the D1362 equal-text read therefore grows from "up to the first stop" to "up to the
  hand-back". I found nothing a leg writes as `subagent-summary` between its first stop and its hand-back. The
  new summary is staged at the second stop's moment, which is after `reply_at`, so the change cannot demote it.
  No action needed. A one-line comment saying that the widened window is empty in the ordinary case would help
  the next reader.
- **N3. `tests/agent-tool-handback-return.test.ts` (the N1 test).** As the hand-over says, D1362's equal-text
  case under the new bound has no test. Leave it for the "five copies" unit's brief, which already holds D1362
  for legs.

## 5. Counts (the four scenarios of u11, after this round)

hollow 0 / half-lit 1 / vacuous 1 / narrowed 0 / unlit 0 / absent 0 / mirror 0

- half-lit 1: the pointer half of the key-lookup clause (finding N1). The fixer counted it lit and flagged the
  question.
- vacuous 1: the equal-text scenario, unchanged from the first review.

## 6. For the owner

Nothing new. The fixer's choice of option (b) for N1 keeps D1765's "the hand-back is its one summary" for every
hand-back, and matches D1360. I agree with the recommendation to keep it.
