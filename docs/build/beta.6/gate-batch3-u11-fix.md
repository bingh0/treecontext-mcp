# Gate of beta.6 build batch 3: u11's fix round

Gate read of 2026-12-03, a fresh reader. Branch `b6/u11-fix`, HEAD `9362915` (two commits), base `beta.6/scoping`
at `0d16b55`. Read: the batch rules, the brief (`batch3/u11-fix.md`), the review (`review-u11-fix.md`, MERGEABLE
WITH NOTES), the earlier gate (section 7), the hand-over's "Fix round", and the whole diff.

VERDICT: MERGE

No finding stops the merge. One choice is written up for the owner (N1, option (b)); two small notes are carried
forward.

## 1. Ruled scenario words

Unchanged. The diff touches no file under `features/` and adds no docket row; the range D1766 to D1769 is unused,
and none was needed. The key-lookup Then keeps its ruled sentence and is rebound, as the owner chose on 2026-12-03
("if you need another recording to settle things, go ahead").

## 2. Bindings: honest, and the recordings unedited

- The diff touches no file under `tests/fixtures/` and not `tests/journal/standins.ts`. The checkpoint recording
  is the one committed at `0b6741a`, read by `recordedSession` and replayed through the install wires.
- The two recorded inserts (the brief, the reviewer's checkpoint) are made through this build's server at their
  recorded places, with the recorded `tool_input` unchanged and the recorded `tool_use_id`
  (`journal-legs-u11-sentback.steps.ts`, `openSentback`'s `upTo`). `openSentback` asserts the recorded shape first:
  exactly these two inserts, the checkpoint the reviewer's and before its first stop, so a changed recording fails
  loudly.
- The key-lookup step calls `treecontext_query` with `key_lookup {run, key}` on the MCP client over the product's
  server, and asserts checkpoint 1's text and writer, `return.summary_node_id` equal to the hand-back's summary
  row, the line, the leg `retired`, and one leg in `legs` with `stopped_at` at the first stop. The copy of
  `legReturnOf`'s SQL and `runSummaries` are gone.
- The Given describes both replays: each recording's reviewer stops with the closing sentence and no hand-back.
  The checkpoint is setup the Then needs (the lookup points to a leg's return only from a checkpoint the leg
  wrote); the binding's comment and the hand-over say so. The plain recording keeps the Given, the When and the
  first Then.
- Counts, agreeing with the reviewer and not with the fixer: hollow 0 / half-lit 1 / vacuous 1 / narrowed 0 /
  unlit 0 / absent 0 / mirror 0.
  - half-lit 1: with the fix broken, the lookup's pointer still names the hand-back's row (it is the newest
    summary either way). The step goes red through `endedOnceWithItsReport`, a plain-SQL census in the same step,
    which is the "ended once" and one-summary half. The fixer said this himself and counted it lit; the reviewer
    reproduced it. The clause as written is true of the real lookup on the recording, so it is honest; the tally
    is 1 half-lit.
  - vacuous 1: the equal-text scenario, unchanged.
- N1's unit test is partly hand-made (a third hand-back by `recordReply`, then the recorded second stop fired
  again). It is a unit test, not a binding, and it says in its name and comment that no recording shows the path.
- N2 and N3: unit tests on a hand-built registry, each with a mutant row. Rows [11] to [14]: 4 RED by the
  reviewer.

## 3. Did the fixer decide anything that was the owner's

One choice, not silent: **N1, option (b)**. A further hand-back after a sent-back leg's second stop, with no
resume between, becomes its one summary, and the second stop's summary becomes history
(`src/subagent-endings.ts`, `replyAtStopOf`'s `summariesUpTo`). The brief said "fix as the review proposes"; the
first review offered (a) refuse or (b) widen the window. The choice is marked in the code comment, in the
hand-over's "For the owner" with a recommendation, and the reviewer agrees. It keeps D1765's "the hand-back is its
one summary" and matches D1360 for a plain subagent. No recording shows the path. Recommended: keep.

Reach of the change, read in the code: for a plain subagent (`ended` null) the bound is `stopped_at`, as before.
For a retired leg it is `reply_at` on every hand-back, the first one too. `demoteEarlierSummary` and
`earlierSummaryTextsOf` both read `created_at <= bound`, and the new summary is staged at the second stop's
moment, after `reply_at`, so the wider window cannot demote it. Nothing else of the leg's is a summary row between
its first stop and its hand-back.

## 4. Anything private

No. `npm run release-scan` on the branch: 1327 tracked files clean. My grep of the added lines for home paths,
user, host and account names found nothing. The commits carry the repository's usual no-reply author.

## 5. Merges cleanly

Yes. The merge base is the tip of `beta.6/scoping` (`0d16b55`), so it is a fast-forward; `git merge-tree` exits 0.
The worktree is clean, before and after my test run. The main checkout's uncommitted `run-manifest.ndjson` and the
untracked review file are not files of the branch.

## 6. What I ran

- `tests/legs-and-runs.test.ts`, `tests/feature-guards.test.ts`, `tests/leg-pointer-states.test.ts`,
  `tests/agent-tool-handback-return.test.ts`, one command: 4 files, 77 passed.
- `npm run release-scan`: clean. `git merge-tree`: clean.
- Not run by me: the two journal shards (the fixer: 62 and 106 passed; the reviewer ran the first journal-legs
  scenario green, and red under three mutations), the mutant rows (the reviewer: [11] to [14] RED; the fixer: all
  14 RED), typecheck and lint (the fixer; my vitest run reported no type errors), Windows and macOS. The three-OS
  matrix and the full suite are due with this merge batch.

## 7. Carried forward

For the owner (one item, no question open): N1's option (b), above. Keep unless he prefers refusing a third
hand-back.

Notes, none blocks:

- The half-lit pointer half. Cheap way to light it, if wanted: read the history half through the door too (an
  export of the first stop's row on the same client, asserting it is no longer a `subagent-summary`). Otherwise
  keep the count at half-lit 1 in the unit's tally, not the hand-over's 0.
- A one-line comment at `replyAtStopOf`'s `summariesUpTo` that the wider window is empty for a leg's first
  hand-back.

For the "five copies" unit's brief (already holds D1362 for legs): the equal-text case of a third hand-back under
the new bound has no test.
