# u11-sentback-leg: hand-over

Unit of beta.6 build batch 3. Branch `b6/u11-sentback-leg`, base `beta.6/scoping` (18fba32). Brief:
`docs/build/beta.6/batch3/u11-sentback-leg.md`. Docket row: D1765 (`[V]`, reverses D1583). One number of the
range D1765 to D1769 used.

## What was built

A briefed leg that Claude Code (2.1.335) sends back to hand back its report now has that report as its one
summary. The first stop's row becomes history. The leg's end stays at its first stop (W9). The same holds across
a `/clear` typed between the two stops.

- `recordReply` leg clause: `src/subagent-endings.ts:982` (the clause is at :999). It holds a hand-back for a
  registration where all of these are true: `ended = 'retired'`, `kind = 'subagent'`, `noticed_at IS NULL`,
  `reply IS NULL`, `stopped_at <= at`, and no workflow. Only the stop door writes `retired` on a subagent leg
  (`retireHooksLeg`, and the `retire` fallback in subagent-stop.ts). A run close or a session settle writes
  `no-stop` with a noticer, and a phantom pass writes `phantom`, so none of those passes the clause. The rule
  applies only to the hand-back tool; StructuredOutput is still refused.
- The retired-leg read at the stop: `replyAtStopOf` (`src/subagent-endings.ts:1133`, condition at :1150).
  `atStopOn` calls it, and it now returns `stopBeforeHandback` for a leg that its own stop retired
  (`retiredByOwnStop`, :1018). `atStopOn` (`src/hooks/subagent-stop.ts:137`) passes in the registration session
  it found, so `replyAtStopOf` does not read it a second time.
- The stop path: a retired leg that holds a reply does NOT go through `legStop` / `retireHooksLeg` again. It takes
  the D1360 plain path (`subagent-stop.ts` around :622). The hand-back is staged as the summary.
  `endAfterHandback` (:1042) turns the first stop's summary row (staged or drained) into history, then releases
  the reply. Its `stopped_at` UPDATE has `ended IS NULL`, so it moves nothing for a retired leg (W9, comment at
  :1052). D1362 equal text: that check (`keepSummary`) already runs on this path and needed no change.
- The drain stamps the staged summary's run from the registration (`legReturnStamp`,
  `src/persistence/leg-registry.ts:802`). Across a `/clear` it now finds the stopped registration through the
  chain search.
- Chain search: `stoppedRegistrationAlongChain` (`src/persistence/session-registry.ts:1050`). It walks
  `registryChainOf` newest first and takes the first session that registers the agent id. It returns that
  session only when the registration stopped by its own stop and belongs to no workflow (a plain subagent with
  `ended` NULL, or a leg that its own stop retired). It never returns the event's own session. It runs only after
  the existing lookup (`laneRegistrationOf`) found nothing. Callers: `recordReply` (hand-back tool only),
  `endAfterHandback` (`handbackRegistrationOf`, :1012), `atStopOn` (typed stops only, so untyped side-call stops,
  D1612, pay nothing), `legReturnStamp`, and `legPointerFor`.
- The line beside the report: `legPointerFor` (`src/hooks/post-tool-door.ts:73`). For a leg that its own stop
  retired and that holds a hand-back made after that stop (`sentBackHolding`, :144), it returns
  `heldReplyLine(..., 'sent back')` (:135) and names no row. The text is: "...handed back this report after its
  first stop and has not stopped again: its summary row, these words, is not written yet; it is written at its
  stop (writer ..., run ...); fetch it then with treecontext_export." D1363's own line for a leg before its one
  stop is unchanged, byte for byte (`leg-pointer-states` holds it). The extra statement runs only for a leg with
  `ended = 'retired'`. Across a `/clear` the leg is found through the chain search, and only when no registration
  of the agent id was found.
- Docket: D1765 at the end of `features/DOCKET.md`. The fence entry moved from Deferred to the roads not taken as
  "a deferral taken up", with a line in the history section, following the pattern of D392/D511.
- Scenarios: three in `features/journal-legs.feature` (end of file), and one in
  `features/journal-workflow-continuity.feature` right after the @D1360 scenario. Bindings are in
  `tests/journal/steps/journal-legs-u11-sentback.steps.ts`, wired from `journal-legs.steps.ts` and
  `journal-workflow-continuity.steps.ts`.
- Stand-in: `recordedSessionWithText` (`tests/journal/standins.ts`, with a row in the header table) handles the
  equal-text derivation.
- Tests added:
  - `tests/agent-tool-handback-return.test.ts`: 4 cases (plain, across-clear, derived equal text, and a non-leg
    subagent across `/clear`).
  - `tests/leg-pointer-states.test.ts`: 4 cases (held plus the line; StructuredOutput refused; settled refused;
    cut refused).
  - `tests/legs-and-runs.test.ts`: 1 case (the key lookup's pointer follows the hand-back summary).
- Mutation rows: `tests/mutants/u11-sentback-leg.json` (10 rows).

## Tried and rejected

- Sending the second stop through the door (`legStop`, using a new FlatStore method to demote the first row and
  insert the new summary in one transaction). I rejected it because the brief says the hand-back is *staged* as
  the summary, and the D1360 path already does the demotion, the D1362 equal-text check and the release. The
  door path would duplicate all of that. The cost: the new summary row is stamped by the drain (`_writer`, `run`)
  rather than by the door (no `hooksDoorStamp`, and no `key` because the leg's key is inferred, the same as the
  first stop's row). The test checks writer and run.
- Making `laneRegistrationOf` / `registrationSessionOf` search the chain for everyone. I rejected it as too wide:
  those functions sit under every event of every subagent. The search is a fallback at the few hand-back doors
  only.
- Carrying stopped registrations at `/clear` (`carryHeldWork`). I rejected it because the brief says to search
  the chain, and carrying would change what a `/clear` hands to the new session for every stopped subagent.
- An `else if` in `atStopOn` that set `registered = true` for a retired leg. It was dead code (typed stops are
  never fenced, and untyped stops re-read `subagentOf`), so I removed it and left a comment there.

## What surprised me

- At base, the equal-text scenario is green: the hand-back is refused, so the first stop's "done" stays the
  summary. That scenario guards the fix's D1362 branch (mutant 8), not the base defect.
- The key lookup has no pointer to a leg's return unless the leg wrote a checkpoint (`legReturnOf` starts from a
  checkpoint). The recorded reviewer writes none. See "Wrong claims" and "For the owner".
- The chain link (`session_chain:`) and the leg's single registration under the first session were exactly as
  the README says. Nothing of the leg is registered under the new session.

## Choices a reviewer is likely to question

1. **The scenario's "key lookup's pointer" clause is bound narrowed.** The step reads the newest summary-kind row
   of the leg's lane with the same query that `legReturnOf` uses (a mirror of that query, by plain SQL), and
   checks that the run's skeleton holds exactly that one summary of the leg. The real `lookupKey` is exercised
   only in `tests/legs-and-runs.test.ts`. That test is a unit test whose second-stop acts are made by the
   product's functions plus one `store.insert` that plays the drain's landing of the staged row. I kept the
   coordinator's sentence word for word rather than rewording it. This is under "For the owner".
2. **The wording of the sent-back line** ("after its first stop and has not stopped again"). D1363's own wording,
   "before its own stop", would be false for a leg that already stopped once. The substrings the scenarios check
   ("its summary row, these words, is not written yet; it is written at its stop") are shared with D1363. This is
   an owner's choice that I made as narrowly as I could. See "For the owner".
3. **The chain search also serves a plain subagent across `/clear`, not only a leg.** D1583's fence entry covered
   both ("a briefed leg, or a `/clear` coming between its two stops"), and brief item 4 does not limit it to legs.
   The plain case is tested with the across-clear recording replayed with the recorded brief insert *not made*
   through this build's server, so the reviewer is no leg. No payload is edited. The recorded insert's echo then
   names a node id that this store does not hold, which the drain ignores.
4. **`replyAtStopOf` selects `kind, noticed_at` unconditionally.** Migration 031 adds both before 041 (the ending
   columns, which `hasEndingColumns` checks), so any store that reaches this SELECT has them.
5. **The scenario tags leave out `@D1583`**, because the docket lint reports a scenario that cites a reversed
   row. The `@D1765` row cites D1583 in `touches`.

## Wrong claims in the notes (recs-smalls)

- C4: "The key lookup's return is computed at read time as the newest summary-kind row in the leg's lane
  (key-lookup.ts:357-395), so it follows the new row." This is true only for a leg that wrote a checkpoint:
  `legReturnOf(db, treeId, cp)` is reached only through a checkpoint in effect (key-lookup.ts:497). The recorded
  leg wrote none, so the lookup shows it only under `legs`, with state `retired`.
- C4: "the hand-back is staged as the summary". This held, but only once the retired leg was routed off the door
  path: today `atStopOn` sends any live leg to `retireHooksLeg`, which writes, not stages.
- A10 and C4's line numbers (`subagent-endings.ts:981-984`, `subagent-stop.ts:147`, `session-registry.ts:568`)
  were close but off by a few lines at this base. The substance held.

## Tests run (one heavy command at a time, foreground, with a timeout)

- `tests/journal/shards/journal-legs.test.ts`: 62 passed (whole shard).
- `tests/journal/shards/journal-workflow-continuity.test.ts`: 106 passed (whole shard, 788 s).
- `tests/agent-tool-handback-return.test.ts`: 13 passed.
- `tests/leg-pointer-states.test.ts`: 8 passed.
- `tests/legs-and-runs.test.ts`: 33 passed (with `tests/hooks/handback-report.test.ts`: 39 in the two files).
- `tests/hooks/handback-report.test.ts`: passed (above); unchanged, it reads transcripts and no path of this unit.
- `tests/agent-message-pointer.test.ts`, `tests/subagent-endings.test.ts`: passed, with `tests/leg-pointer-states.test.ts` (71 in the three files).
- `tests/feature-guards.test.ts`: 20 passed. Its step-source lint flagged one absence with a literal needle in my
  steps; I removed it.
- `npm run typecheck`: held (ratchet 0). `npm run lint`: clean.
- `docketry lint features/DOCKET.md --corpus features`: 134 findings, the same as base, with no new finding.
  D1583's "resolved; trigger is the reopening condition" entry is gone, and "D1583: reversed by D1765" was added.

## Revert check

I undid all of `src/` and ran the new scenarios:

- legs "has that report as its one summary": red. The lane held the first stop's summary and the hand-back only
  as its call row.
- legs "told it is written at that stop": red. The line named the first stop's row.
- continuity `/clear` scenario: red.
- legs equal text: green at base (see "What surprised me"). Mutant 8 holds it.

I then restored `src/`.

## Mutant rows (`tests/mutants/u11-sentback-leg.json`, run alone)

`node scripts/mutation-check.mjs --keep-going <the ten names>`: 10 RED, 0 SURVIVOR, 0 UNCLEAR (84 s, 7 controls
green). [1] leg clause off, [2] leg clause taking any ending, [3] the retired-leg read at the stop, [4] the chain
search, [5] its use at the hold, [6] its use at the second stop's retire, [7] its use in the drain's stamp,
[8] equal text for legs, [9] the sent-back line, [10] the line's chain search.

## Counts for the new bindings (4 scenarios, 11 Thens/Givens with assertions)

hollow 0 / half-lit 0 / vacuous 1 (the equal-text scenario is green at base, but held by mutant 8) / narrowed 1
(the key lookup clause, see choice 1) / unlit 0 / absent 0 / mirror 1 (the same clause's read copies
`legReturnOf`'s query). Derived shapes: 1 (`plain-equal-text`, two texts replaced, through
`recordedSessionWithText`).

## Not done, and why

- design-reads' "one report stored about five times" unit: not built (the brief says not to). It will meet this
  unit in three places:
  - the D1360 path of `subagent-stop.ts`, which sent-back legs now take;
  - `endAfterHandback` / `demoteEarlierSummary`, which now also handle a leg's first row, a door-written row
    with `run` and `_cc_session_id`;
  - the hand-back call row, which stays in the lane beside the summary (that is the same report text again).
  If that unit removes or merges the call row, or moves the summary write to the door, it must keep: the leg's
  `ended` and `stopped_at` at the first stop (W9), the D1362 equal-text case, and the chain search across
  `/clear`.
- A key lookup bound from a recording of a leg that writes a checkpoint and is then sent back: no such recording
  exists.
- Windows and macOS: not run here. Nothing in the change is platform-specific.

## For the owner

1. **The key lookup clause of the first scenario.** Recommendation: reword that Then to "And the run's export
   holds that summary row as the leg's one summary, and the leg ended once". That is what the recording can show.
   The alternative is to drive one more recording in which the reviewer writes a checkpoint before stopping.
   Today the clause is bound narrowed (choice 1).
2. **The wording of the line for a sent-back leg** ("handed back this report after its first stop and has not
   stopped again: ..."). Recommendation: keep it. D1363's "before its own stop" would be false here.
3. **The plain subagent across `/clear`** (choice 3) is now held along the chain as well. Recommendation: keep it.
   It is the other half of D1583's fence, and D1765's text says so.
