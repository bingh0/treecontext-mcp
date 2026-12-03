# Review: u14-journal-fixes (beta.6 batch 3), fix round 2 (final)

Branch `b6/u14-journal-fixes` at 6e8053c (2 commits over 9db9307, the commit the first review and the gate read:
defe156 the fix, 6e8053c the hand-over's "Fix round 2"). Reviewer worked read-only in the builder's worktree; the
lint output stayed in the session scratchpad. `git status` clean, HEAD unchanged.

VERDICT: MERGEABLE

The round does exactly what the review (`review-u14-journal-fixes.md`, N1 to N4) and the gate
(`gate-batch3-fixes.md`, u14 items 1 to 4) asked, and nothing else. The diff touches 8 files: `src/door-tools.ts`,
`src/hooks/shared.ts`, `features/DOCKET.md` (D1774's `#` line only), `tests/journal/standins.ts` (a comment),
the two test files, the mutant table and the hand-over.

## Item by item

- **N1 / gate item 1: fixed.** `src/door-tools.ts:187` adds
  `HEAD_FIELD_AFTER_HEAD = /^\n<(?:task-id|tool-use-id|task-type|output-file|status|summary)>/`, and
  `clientNotificationWithoutTaskIdOf` returns null when `rest` matches it (`:213`), after the existing new-line check
  and before the task-type and log-watch reads. The six field names are the gate's. The function's comment says so.
  Near misses in `tests/client-tag-catalogue.test.ts:233-238`: the gate's third shape (tool-use id after the task
  type), the reviewer's second shape (status after a log watch's summary, then its event), and one more (a task type
  after a log watch's summary). The gate's first shape (`<task-type>tool_call</task-type>` then `<task-id>x</task-id>`)
  is its own test (`:251`): the no-task-id reader turns it down, and D1754's reader reads the task id `x`. The
  fixer's reasoning holds: that shape carries a task id, so it was never a D1774 shape; whether D1754 should demand
  the builder's order is a change to D1754 and is correctly put under "For the owner", not decided. This closes the
  review's "narrowed 1".
- **N2 / gate item 2: fixed.** A near miss whose summary is only `Monitor event: "` (`:233`).
- **N3 / gate item 3: fixed.** D1774's `#` line (`features/DOCKET.md:9361`) now says `artifact-room-view` is cited
  from the prefix the client tests its own notices by, not from a builder call, and that it and `artifact-changed`
  have no built shape in `builtTaskNotifications`. The same is said above `BUILT_NOTIFICATIONS_READ_FROM`
  (`tests/journal/standins.ts:1243`) and in the hand-over, with a correction of "What was built" item 2. Wording
  only; no code change, as asked.
- **N4 / gate item 4: fixed** (the gate allowed leaving it). `src/hooks/shared.ts:963` pushes
  "[Continuation from prior context]" before the group when `staging` is empty, for the same three sources as the
  line at `:932`. The branch is reachable: `getRecentStaging` leaves out rows of kind `peer-message` (`:839`), so a
  window holding only messages is empty. Test: "only messages staged" in `tests/packet-client-envelope-turns.test.ts`,
  on the recorded 2.1.335 session with every other staged row deleted; it first asserts the staged messages are
  there, then that the line directly above the group's heading is the continuation line.

## Rungs

1. **Census: not re-run.** The first review's census of the 2.1.333 builder `ca` stands; the round adds no shape
   and no task type. I checked the fix against it by reading: every body the census found opens with `<event>`,
   `<result>`, the tool-use prefix, free text or the queued notices' sentence, none with a head field, so the new
   check refuses no built shape (the catalogue's built shapes still pass).
2. **Mutation: ran**, the three new rows with `--all`: D1774 [8] RED (4 failed: the three near misses and the
   task-id test), D1774 [9] RED (1 failed), D1773 "a group of messages alone has no continuation line" RED
   (1 failed). Controls GREEN. 3 RED, 0 survivors.
3. **Execution: ran**, one command at a time: `tests/client-tag-catalogue.test.ts` 39 of 39;
   `tests/packet-client-envelope-turns.test.ts` 60 of 60. `tsc --noEmit` clean, `npm run release-scan` clean.
   `docketry lint features/DOCKET.md --corpus features`: **134 findings**, as expected (no new finding).
   Not run: the full suite, the journal shards (the round changes no step definition and no feature file).

## Other checks

- **Owner's decisions.** None taken. The one new question (D1754 accepting a typed task-id notification in any field
  order) is written under "For the owner" with a recommendation.
- **Outside the brief.** Nothing.
- **Private data.** None (release-scan clean; the diff holds no paths or names).
- **Commits.** Repo style, `Co-Authored-By: Claude <noreply@anthropic.com>` per COMMON.md.

## Counts for the new bindings

hollow 0 / half-lit 0 / vacuous 0 / narrowed 0 / unlit 0 / absent 0 / mirror 1 (D1774, cited not recorded,
unchanged). Agrees with the hand-over.
