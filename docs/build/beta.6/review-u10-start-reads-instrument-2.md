# Review, round 2: u10-start-reads-instrument

Branch `b6/u10-start-reads-instrument`: two commits over `beta.6/scoping` (48cc0ab, then the fix round, cddd764). The
reviewer is a fresh agent. I read COMMON.md, the brief, the round 1 review, the hand-over with its "Fix round" section,
and the fix commit in full. Everything was run in the builder's worktree. The tree was clean at the end, HEAD stayed at
cddd764, and nothing under `src/` changed.

VERDICT: MERGEABLE WITH NOTES

Both FIX FIRST findings are fixed, and a mutation kills each fix. The three notes from round 1 were either deferred
with a reason or rightly left as they were. What remains is stale wording in the committed record and two small test
and SQL nits.

## Round 1 findings, one by one

| Round 1 | State | Evidence |
|---|---|---|
| FIX FIRST 1: pointers read through status's cap of 20 | Fixed | `livePointersOf` (`bench/start-reads.ts:237-257`) uses the same pointer SQL, client fence, order and lane key (`placementsOf`, `laneOfRow`, `laneWriterOf`) as `FlatStore.status` (`src/flat-store.ts:3890-3920`), with no cap. New tests: 22 pointers with the no-kind one 22nd (count 22, `olderChapterLike` true), and the target behind 25 newer bookmarks (count 26, target found). Mutant `return out.slice(0, 20)`: 2 tests red. The baseline was re-taken: main lane 36, store 37. This matches the 36 that round 1 counted. |
| FIX FIRST 2: `onPage` and `rank` unlit | Fixed | New test "the seat target, on and off the page": an exact match gives rank 1 and on the page; a pointer with none of the orientation words gives rank null and off the page. Mutant `onPage: true`: 2 red. Mutant `rank: 1`: 2 red. |
| NOTE 3: synthetic arm, workflow leg | Deferred to the owner, with the reason stated | The fixer agrees the stated blocker is unverified and recommends a follow-up unit. That is acceptable for a note. The committed record still asserts the old reason, though; see note A. |
| NOTE 4: before and after on a live store | Deferred to R9's brief | Recorded in the Fix round section with a recommendation (`--keep-copy <dir>`). Acceptable. |
| NOTE 5: target is newest in the lane, not chain first | Left as is, rightly | That was record only; the brief's wording is what was built. |

## Notes

### A. The docket comment and the hand-over body still state what the fix round withdrew

- `features/DOCKET.md:9236` (D1763's `#` comment) still ends with "not a workflow leg's, because a workflow's result is
  read from the client's run files, which the generator does not make". The Fix round section says this reason is
  unverified, and round 1 found code that contradicts it: `src/hooks/subagent-stop.ts:595-597` and
  `workflowRunOfTranscriptPath` (`src/workflow-runs.ts:643`), which reads the path string only. The docket is the
  committed public record.
  - Fix: replace the clause with "not a workflow leg's (not tried; whether the generator can drive one is open)".
- Other parts of the hand-over are stale, and only the appended Fix round corrects them:
  - "What was built" still says the target comes "from `FlatStore.status({lane})`".
  - It still says "(13 tests)"; there are now 16.
  - "Wrong claims", second bullet, still says "20 in the main lane ... where the other 16 sit I did not look".
  - "For the owner" item 2 still gives the run-files reason.
  - Fix: one line at the head of each stale passage that points to the Fix round.

  COMMON.md asks fixers only to append, so this is a note and not a defect. The coordinator can make both edits at
  merge.

### B. `livePointersOf` drops status's `tree_id = ?`

`bench/start-reads.ts:243` reads every tree's pointers. `status` reads only its own tree (`src/flat-store.ts:3893`).

- Census, read-only, counts only: every store under the install's `stores` folder holds one tree or none. So this
  changes nothing today.
- Fix (cheap): add `tree_id = (SELECT MIN(tree_id) FROM nodes)`, or the store's tree id, so that "the same rows as
  status" holds by construction.

### C. One block of the new seat test is a mirror

The middle block, the `unranked` store (`tests/bench/start-reads.test.ts`, in "reads rank and onPage"), asserts
`onPage === (rank !== null && rank <= 3)`. That is the instrument's own relation, and it pins no value. The line added
at `:90` in the generated-store test has the same form. That line is not useless: mutants A and B still turn it red,
because the generated store's real rank and page decide it.

- Fix: pin the middle block's `rank` (or delete the block; the `off` block already covers off the page).

## Boundary inventory (reading only)

The fix round adds no new door. It replaces one path into the store (`FlatStore.status`) with a raw read of the same
table on the same copy. That read is read-only, and it uses the same SQL fragments (`clientFenceSql`) and lane helpers
that `src/` uses. The new test stores are hand-written rows: `smallStore` registers 26 sessions in the main checkout,
so bookmarks in different sessions stay live. The round 1 inventory holds for everything else.

Who listed the domain of each "every" or "never":

- "Every live pointer": the status SQL, which the fixer took over, minus `tree_id` (note B).
- "Never entry text, ids, paths": unchanged from round 1. The re-taken baseline in the hand-over holds no ids, paths
  or text; I read it line by line.

## Rungs

1. Census against the foreign record:
   - Ran, read-only: the tree count of every store in the install's `stores` folder. Each holds 0 or 1 trees (note B).
   - The pointer count of 36 in the main lane was taken in round 1, and the new baseline matches it.
   - Not run: the laptop store.
2. Mutation, against `-t "seat target|cap of twenty|generated store"`, one at a time, each restored afterwards:
   - `onPage: true`: killed (2 red).
   - `rank: 1`: killed (2 red).
   - `livePointersOf` returns `out.slice(0, 20)`: killed (2 red).
   - `olderChapterLike` counts only `k === 'chapter'` (no-kind dropped): killed (2 red).
   - Not run: the mutation table, which covers `src/`; nothing changed there.
3. Executing the built thing:
   - Ran: `npx vitest run tests/bench/start-reads.test.ts`: 16 of 16 passed, 35 s, including the synthetic arm through
     the real hooks.
   - Not run: `npm run bench:startreads -- --store` on the real store. The fixer's re-taken baseline is consistent with
     round 1's census.

Other checks, run one at a time:

- `tests/bench/detector.test.ts`: 23 of 23 passed.
- `npm run typecheck`: held at 0.
- `npm run lint`: exit 0.
- `tests/feature-guards.test.ts`: 20 of 20 passed.
- `npm run release-scan`: 1289 files clean.
- `npx docketry lint features/DOCKET.md --corpus features`: 133 findings on base 1a94ac6 and 135 on this branch. The
  only new findings are D1763's `[inferred]` and `[not-in-design]`, as the hand-over says.

## Counts

| Count | Number | Detail |
|---|---|---|
| hollow | 0 | |
| half-lit | 0 | |
| vacuous | 0 | |
| narrowed | 0 | |
| unlit | 0 | |
| absent | 0 | |
| mirror | 1 | The `unranked` block, note C |

These are plain vitest files, with no step definitions or stand-ins.

## Other checks

- Owner's decisions: none were taken in the fix round. NOTE 3 and NOTE 4 went to "For the owner" and to R9, with
  recommendations.
- Match with the brief and the ruled wording: unchanged from round 1, and right.
- Private content: none. release-scan is clean, and the baseline holds counts and a six-hex lane hash only.
- Outside the brief: nothing. The fix commit touches only `bench/start-reads.ts`, the test, D1763's `#` comment and
  the hand-over.
