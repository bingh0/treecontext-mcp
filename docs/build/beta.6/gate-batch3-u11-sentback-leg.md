# Gate of beta.6 build batch 3: u11-sentback-leg

Gate read of 2026-12-03, a fresh reader. Branch `b6/u11-sentback-leg`, HEAD `026cfcf` (two commits), base
`beta.6/scoping` at `18fba32`. Read: the brief, the batch rules, the review (round 1, MERGEABLE WITH NOTES), the
builder's hand-over, the whole diff, D1583, D1608 and D1765 in the docket, and recs-smalls item 7, W9, W10, C4,
section D and section E (the coordinator's notes, outside the repository).

VERDICT: MERGE

No finding stops the merge. One question goes to the owner (the key-lookup Then), and three notes go to a later fix
round.

## 1. Does it build what the ruled rows say, word for word

Yes.

- The four scenarios are the sentences of recs-smalls section D, character for character, in the places the brief
  names: three at the end of `features/journal-legs.feature`, the `/clear` one right after `@D1360` in
  `features/journal-workflow-continuity.feature`.
- D1765 is `[V]`, `reverses D1583`, cites the ruling of 2026-12-02 (item 7, "two driven recordings first, then the
  fix", accepted as a group with items 8 to 12) and D1608, and touches D1608, D492 and D1361 as section E asks. Its
  `pre` and `trig` are D1583's with the client version moved to `2.1.335`. One number of the range D1765 to D1769 is
  used.
- The fence entry `agent-subagent-sent-back-briefed-or-across-clear` left Deferred and entered the roads not taken as
  "a deferral taken up", with a history line, as D392/D511 did.
- C4 items 1 to 4, read against the code:
  1. `recordReply` (`src/subagent-endings.ts`, leg clause): `ended = 'retired'`, `kind = 'subagent'`,
     `noticed_at IS NULL` (its own stop, never a run close or a settle), `reply IS NULL` (its reply empty), no
     workflow. Hand-back tool only.
  2. `legPointerFor` (`src/hooks/post-tool-door.ts`): a leg so retired holding a hand-back made after its stop gets
     the held-reply line and no row id. D1363's own line is byte for byte unchanged.
  3. `atStopOn` and `replyAtStopOf`: the retired leg holding a reply takes D1360's path, the first row becomes
     history, the hand-back is staged, the D1362 equal-text check runs on that path. `endAfterHandback`'s
     `stopped_at` UPDATE keeps `ended IS NULL`, so the end stays at the first stop (W9).
  4. `stoppedRegistrationAlongChain` (`src/persistence/session-registry.ts`): by agent id along the `/clear` chain,
     read only where the ordinary lookup found nothing, and at a stop only for a typed one (D1612 untouched).
- D1608 ("the fix open for `beta.6` from one driven recording"): the fix is bound from two.
- Nothing outside the brief was built. The "one report stored about five times" unit is not touched; the hand-over
  says where it will meet this one.

## 2. Did the builder decide anything that was the owner's

Three choices, each narrow, marked in the code or the docket comment, and written under "For the owner". None is a
silent decision.

1. **The wording of the sent-back line.** W10 and C4 give "handed back, not stopped yet; its summary is written at
   its stop". The builder wrote "handed back this report after its first stop and has not stopped again: its summary
   row, these words, is not written yet; it is written at its stop (...)". D1363's own "before its own stop" would be
   false for a leg that stopped once, and the owner's item 7 asks that the line "says honestly that this summary is
   written when the leg stops". The words meet that. Recommended: keep.
2. **A plain subagent across `/clear` is held along the chain too.** D1583's `pre` names both cases ("a briefed leg,
   or a `/clear` coming between its two stops"), and D1765 carries that `pre`. Within the ruled row. Recommended:
   keep.
3. **The key-lookup clause is bound narrowed.** See section 3. This is the one real question.

## 3. Are the bindings honest, and do they replay the recordings unedited

- The diff touches no file under `tests/fixtures/`. Both recordings are read through `recordedSession` and replayed
  through the install wires (`replayRecordedSession`); the one brief insert is made through this build's server at
  its recorded place. The binding first asserts the recorded order (first stop with `stop_hook_active` false and the
  closing text, hand-back, report, second stop with `stop_hook_active` true and no message), so a changed recording
  fails loudly.
- One derived shape: the equal-text case, by `recordedSessionWithText`, which replaces only text inside string
  values, adds or drops no key or event, writes no file, and throws when a text is absent. Listed in the stand-ins
  table, said in the binding and the hand-over, and named in D1765's comment.
- The Thens read the store by plain SQL and the hooks' own stdout, not a composer of this build. Not hollow: the
  revert check turned three of four scenarios red, and the reviewer's run of the ten mutant rows was 10 RED.
- My reading of the counts agrees with the reviewer's: hollow 0 / half-lit 0 / vacuous 1 / narrowed 1 / unlit 2 /
  absent 0 / mirror 1.
  - vacuous 1: the equal-text scenario is green at base (the hand-back was refused, so "done" stayed the summary).
    Mutant [8] holds the fix's branch.
  - narrowed 1, mirror 1: "the key lookup's pointer to the leg's return names that summary row" does not call the
    key lookup. It runs a copy of `legReturnOf`'s query. For the recorded leg the real lookup has no such pointer at
    all (`checkpoints: []`, the leg wrote no checkpoint), so the sentence as written is not true of the recording.
    The cause is a wrong claim in C4, which the builder found and reported, and D1765's comment says it in the
    docket. The real `lookupKey` is exercised in `tests/legs-and-runs.test.ts` with one hand-written insert.
  - unlit 2: `reply IS NULL` and the no-workflow test of the new leg clause (the reviewer's surviving probes R2, R7).

## 4. Is anything private committed

No. `npm run release-scan` on the branch: 1323 tracked files clean. My grep of the diff for home paths, user, host
and account names found nothing. The commits carry the repository's usual no-reply author.

## 5. Will it merge cleanly onto beta.6/scoping

Yes. The merge base is the tip of `beta.6/scoping` (`18fba32`), so it is a fast-forward; `git merge-tree` reports no
conflict. The worktree is clean. The review file, untracked in the main checkout, has another name than any file of
the branch.

## 6. What I ran

- `tests/leg-pointer-states.test.ts`, `tests/agent-tool-handback-return.test.ts`, `tests/legs-and-runs.test.ts`,
  `tests/feature-guards.test.ts`, one command: 4 files, 74 passed.
- `npm run release-scan`: clean. `git merge-tree`: clean.
- Not run by me: the two journal shards (the builder ran both whole, 62 and 106 passed), the mutant rows (the
  reviewer ran all ten), typecheck and lint (the builder), Windows and macOS. The three-OS matrix is due with this
  merge batch.

## 7. Carried forward

For the owner (one question):

- The key-lookup Then of the first scenario. Either reword it to what the recording can show (the builder's
  proposal: "And the run's export holds that summary row as the leg's one summary, and the leg ended once"), or drive
  a third recording in which the reviewer writes a checkpoint before its first stop and bind the real lookup.
  Until then the clause counts as narrowed and mirrored in this unit's tally.

For a fix round (notes of the review, none blocks):

- N1: after the second stop a further hand-back with no resume between is held again, and its stop would not demote
  the second summary (`stopped_at` stays at the first stop). I checked the reach: a resume clears `ended`
  (`src/subagent-endings.ts`, the resume UPDATE), so a resumed leg leaves this clause; only a third hand-back with no
  resume reaches it, which no recording shows. Fix as the review proposes, with a unit test.
- N2, N3: one test each for `reply IS NULL` and for the no-workflow test of the leg clause.

For the "five copies" unit's brief: keep W9 (`ended` and `stopped_at` at the first stop), the D1362 equal-text case
for legs, and the chain search across `/clear`.
