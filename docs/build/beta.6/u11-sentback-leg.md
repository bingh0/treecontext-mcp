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

## Fix round

A new agent. Branch `b6/u11-fix`, base `beta.6/scoping` (u11 merged, with the 2.1.335 checkpoint recording and
this round's brief `docs/build/beta.6/batch3/u11-fix.md`). Inputs: the brief, this hand-over, the review
(`review-u11-sentback-leg.md`, MERGEABLE WITH NOTES) and the gate's section 7. No docket row was needed: D1765
already says the hand-back is the leg's one summary, and nothing here changes a ruled word.

### What changed

1. **The key-lookup Then on a recording** (the owner's choice of 2026-12-03, "if you need another recording to
   settle things, go ahead"). `tests/journal/steps/journal-legs-u11-sentback.steps.ts:252`. The first scenario now
   replays two recordings, step for step, in two worlds: `sentback-leg-plain` (in the scenario's world) and
   `sentback-leg-with-checkpoint` (a second world with its own home, project, store and hooks, the pattern of
   journal-runs' `otherMachine`). The Given and the When advance both worlds (:221, :233). The Then
   ("the store holds one summary row ...") reads the plain world. The key-lookup And plays the checkpoint
   recording to its exit, then:
   - reads the same outcome as the plain one by plain SQL (`endedOnceWithItsReport`: one summary, the hand-back,
     its first stop's text as history, one registration, `retired` at the first stop, the reply released);
   - asks the real lookup: `treecontext_query` with `key_lookup {run "login-rework", key "review"}`, through this
     build's server, on the main agent's MCP client. Checkpoint 1 is the reviewer's own ("CHECKPOINT: login.ts
     read, ..."), its `return.summary_node_id` is the hand-back's summary row, its line names that row with
     writer "reviewer" and run "login-rework", its leg is the reviewer, `retired`, and the lookup's `legs` holds
     the reviewer once, `retired`, `stopped_at` the first stop.
   The mirror (the copy of `legReturnOf`'s SQL, and `runSummaries`) is removed.
   - Why the checkpoint is setup, not a change of the Given: the lookup points to a leg's return only from a
     checkpoint the leg wrote (`legReturnOf` is reached through a checkpoint in effect). The Given says nothing of
     a checkpoint, and the scenario's words stay as ruled. The plain recording, which is the Given word for word,
     keeps the scenario's other clauses. This is said in the binding's comment.
   - The reviewer's checkpoint insert is made through this build's server at its recorded place, with its
     recorded `tool_use_id` (D802's bridge, as the brief insert). The store answered writer "reviewer" and
     checkpoint number 1, as the recording's own reply did. `openSentback` checks that the checkpoint recording
     holds exactly the brief and the reviewer's checkpoint, the checkpoint before the first stop.
2. **N1** (`src/subagent-endings.ts:1160`, `src/hooks/subagent-stop.ts:146`, `:155`, `:643`). I took the review's
   option (b). `replyAtStopOf` returns `summariesUpTo`: for a leg its own stop retired, the held hand-back's moment
   (`reply_at`); for a plain subagent (D1360), its `stopped_at`, as before. The stop reads the earlier summary
   texts (D1362) and `endAfterHandback` makes summaries history up to that moment. So a further hand-back after
   the second stop, with no resume between, makes the second stop's summary row history and becomes the one
   summary. The leg's end stays its first stop's (W9). `earlierStop` is unchanged, so the W9 `stopped_at`
   UPDATE is unchanged.
   - I rejected option (a), refusing the further hand-back: the client's latest report would then reach no
     summary, while a plain subagent's latest hand-back does (D1360). (b) keeps "the hand-back is its one
     summary" for every hand-back.
   - Test: `tests/agent-tool-handback-return.test.ts:350`. **No recording shows this path.** The test replays
     `sentback-leg-plain` to its exit, holds a third hand-back with the product's `recordReply` (the review's
     probe), then fires the recorded second stop's payload once more, unchanged, through the install wires.
     The equal-text case of a third hand-back (D1362 with the new bound) has no test; the code path is the same
     `earlierSummaryTextsOf` call with the new bound.
3. **N2** (`tests/leg-pointer-states.test.ts:109`): a second hand-back before the leg's second stop is refused; the
   first one held, its text and its moment, is what the stop reads. The case that existed already held this
   (its "One reply held" line); the review's mutant R2 survived because it ran against
   `agent-tool-handback-return.test.ts`. The new case names the rule and is the row's target. The asymmetry the
   review names is stated in the test's comment: a leg keeps its first hand-back (C4, "whose reply is empty"); a
   plain subagent before its one stop has its later hand-back replace the earlier.
4. **N3** (`tests/leg-pointer-states.test.ts:125`): a leg its own stop retired whose lane is in a workflow run
   (`workflow_run` set), or waits to learn whether it is a workflow's (`workflow_wait` 1), refuses a hand-back after
   that stop, and its line does not say "handed back". The placement is set by plain SQL, as other tests of the
   repo do (`forks-followups*.test.ts`); no product function places an already-stopped lane.

### Revert checks

- Item 1: I broke the hand-back-as-summary fix (the retired-leg read in `replyAtStopOf`, row [3]'s mutation) and
  made the plain world's Then a no-op, so that the first red had to be the lookup step. Red at the lookup step
  (`journal-legs-u11-sentback.steps.ts`, in `endedOnceWithItsReport` called from it): the reviewer's lane held two
  summaries. Restored.
  - What a reviewer should know: with that revert, the lookup's pointer alone still names the newest summary, the
    hand-back's (it is a second summary written beside the first). The step goes red on "and the leg ended once"
    and the one-summary read in the same world, not on the pointer. I checked this by a second run with only the
    pointer assertions: green under the revert.
- N1: `summariesUpTo` set to the first stop (the old bound): the new test red, the lane holding
  `["REPORT-TEXT: login looks fine.", "THIRD-REPORT"]` as summaries, which is the review's finding. Restored.
- N2, N3: they are tests of code that already exists. Their mutants (below) are the revert checks.

### Mutant rows (`tests/mutants/u11-sentback-leg.json`)

New: [11] `reply IS NULL` dropped (N2), [12] the no-workflow test dropped (N3), [13] `summariesUpTo` the first stop
(N1), [14] `endAfterHandback` ignoring `summariesUpTo` (N1). I ran the whole u11 table once with `--all`
(rows [1] to [10] share files I changed, and row [3]'s target scenario now replays two worlds):
**14 RED, 0 SURVIVOR, 0 UNCLEAR** (195 s, 10 controls green).

### Tests run (one heavy command at a time, foreground, with a timeout)

- `tests/legs-and-runs.test.ts`, `tests/feature-guards.test.ts`, `tests/leg-pointer-states.test.ts`,
  `tests/agent-tool-handback-return.test.ts` (one command): 77 passed.
- `tests/journal/shards/journal-legs.test.ts`: 62 passed (123 s).
- `tests/journal/shards/journal-workflow-continuity.test.ts`: 106 passed (766 s).
- `npm run typecheck`: held (ratchet 0). `npm run lint`: clean. `npm run release-scan`: clean (1327 tracked files).
- No docket change, so no docketry lint run.

### Binding counts, again (the 4 scenarios)

hollow 0 / half-lit 0 / vacuous 1 / narrowed 0 / unlit 0 / absent 0 / mirror 0.

- vacuous 1: the equal-text scenario, unchanged (green at base, held by mutant [8]).
- narrowed and mirror are now 0: the key-lookup clause reads the real lookup through the server, on a recording.
  A reviewer may count its pointer half as half-lit, since under the revert above the pointer alone stays green
  and its "ended once" half goes red. I count it lit: the clause is one step, and it goes red.
- unlit is now 0: N2 and N3 are lit (rows [11], [12]).
- Recordings: 1 more (`sentback-leg-with-checkpoint`, replayed unchanged). Derived shapes: still 1. Hand-made
  acts: 1, in the N1 unit test (the third hand-back by `recordReply`; not a binding).

### Wrong claims in the notes

I read none of the coordinator's notes beyond what the brief, the review and the gate quote. I found nothing wrong
in those quotes. The review's N2 reproduction was against a file that does not hold the case; the case was in
`leg-pointer-states` (item 3 above).

### Not done

- Windows and macOS: not run. Nothing here is platform-specific.
- The full suite: not run, per the rules.

### For the owner

1. **N1's choice** (option (b)): a further hand-back after a sent-back leg's second stop, with no resume between,
   becomes its one summary, and the second stop's summary becomes history. Recommendation: keep it. It matches a
   plain subagent (D1360) and D1765's "the hand-back is its one summary". The other choice, refusing it, would
   leave the latest report out of the summary. No recording shows the path.
2. Earlier items 2 and 3 stand as written. Item 1 is settled by the recording: the Then keeps its ruled words and
   is bound to the real lookup.

## Suite round

A new agent. Branch `b6/u11-suite`, base `beta.6/scoping` (u11 and its fix round merged). Brief:
`docs/build/beta.6/batch3/u11-suite.md`. The full suite on the merge failed two tests outside u11's named list;
both were tests that read the source and the papers, not product behaviour. No product code changed, and no
docket row was needed. The third failure (the continuity shard's doctor-on-an-old-install scenario, timed out at
120 s under load) is D1713's known class and was not touched.

### 1. `tests/release-notes-words.test.ts` check 12

What it guards: the release notes' words about the hand-back promise (D1360) must not say more than the build does,
and the papers must fence what it does not reach. Before u11, the fence was the beta.5 "Not in this build yet"
entry plus D1583's entry under Deferred in `features/OUT-OF-SCOPE.md`. u11 moved that entry to the roads not taken,
so the check failed.

What changed:

- `CHANGELOG.md`, Unreleased: a new entry, "A briefed leg that Claude Code sends back to hand back its report, and
  an Agent-tool subagent with a `/clear` between its two stops, have that report as their one summary (D1765,
  ending D1583's deferral)". It says what D1765 built, in D1765's terms. It ends by saying what is still not held.
- The beta.5 section is unchanged. It describes the build that shipped on 2026-11-30, and what it says is still
  true of that build.
- Check 12 (renamed "...is said as far as it reaches, and fenced where it does not (..., D1765)") now does four
  things:
  - It keeps every beta.5 assertion.
  - It asserts that D1583's entry is NOT under Deferred (by its title words and by `(D1583,`). It also asserts
    that the entry IS under Roads not taken, with "(D1583 reversed by D1765, 2026-12-03)".
  - It pins the two source clauses the promise's limit rests on: `recordReply`'s leg clause and its
    no-workflow condition.
  - It asserts that the Unreleased entry carries its title, "ended once, at its first stop", the `/clear` sentence,
    and the whole sentence of what remains fenced. It also asserts that the Unreleased notes never say "every
    subagent sent back".

The promise that remains fenced (from `recordReply`, `src/subagent-endings.ts:982`, its leg clause at :1000, and
the N3, settle and cut cases in `tests/leg-pointer-states.test.ts`):

- The hand-back is not held for a leg that ended other than by its own stop: a run's close or a session's settle
  (`no-stop` with a noticer), a cut, or a phantom pass.
- It is not held for a subagent in a workflow's run, or one waiting to learn whether it is in one.

There, the first stop's text stays the summary, as in beta.5. A structured reply (StructuredOutput) is not a
hand-back, so it is still refused. I left it out of the notes because beta.5's entry never promised it.

Revert checks (probe edits, each restored from a scratch copy; `git status` was clean of them afterwards):
- Dropped the "still not held" sentence from the Unreleased entry: red ("the notes over-promise: the fence of what
  the hold misses is gone").
- Put an entry titled "An Agent-tool subagent sent back to hand back its report, when it is a briefed leg" with
  `(D1583, ...` back under Deferred: red ("D1583's fence entry is back under Deferred").
- Added an Unreleased entry "Every subagent sent back now has its report as summary.": red ("the notes
  over-promise: every subagent sent back").

### 2. `tests/hooks/session-start-chain.test.ts`, the D396 guard

The per-statement verdict (the statement verdict test, `stoppedAtVerdict`, already passed: no new statement
writes `stopped_at` to a moment). Each line the allowlist did not cover:

| Statement | Reads or sets `stopped_at` | Can it set a self's? |
|---|---|---|
| `post-tool-door.ts:146` `SELECT reply_at, stopped_at ... AND reply IS NOT NULL` (`sentBackHolding`) | reads | no, it is a SELECT |
| `post-tool-door.ts:147` the same read's type | neither (type) | no |
| `post-tool-door.ts:148` `return ... r.reply_at >= r.stopped_at` | reads | no |
| `session-registry.ts:1057` `SELECT stopped_at, ended, kind, noticed_at, workflow_run, workflow_wait` (`stoppedRegistrationAlongChain`) | reads | no. The function returns null for the self's agent id (`SELF_AGENT_ID`) before it reads, and never answers the event's own session |
| `session-registry.ts:1059` `type Raw = { stopped_at ... }` | neither (type) | no |
| `session-registry.ts:1066` `return r.stopped_at !== null && ofNoWorkflow && ownStop ? s : null` | reads | no |
| `subagent-endings.ts:1000` the leg clause `` ? ` OR (ended = 'retired' AND kind = 'subagent' ... stopped_at <= ? ...` `` | reads (a WHERE fragment) | no. It is part of the reply UPDATE's WHERE, which sets only `reply` and `reply_at` |
| `subagent-endings.ts:1003` `AND ((ended IS NULL AND (stopped_at IS NULL${afterStop}))${legAfterStop})` | reads (the WHERE's second line) | no. The statement sets `reply` and `reply_at`, and its first line has `agent_id != ''` |
| `subagent-endings.ts:1143` `SELECT reply, reply_at, started_at, resumed_at, stopped_at, ended, kind, noticed_at` | reads | no, it is a SELECT |

The two unused entries were u11's changes to lines that already existed:
- The reply UPDATE's WHERE moved to a second line, so the `UPDATE ... SET reply = ?, reply_at = ?` line no longer
  names `stopped_at`. Its entry was replaced by the entry for the second line (:1003), with the reason carried over.
- The stop's read gained `kind, noticed_at`. Its entry was replaced by the widened prefix.

One statement that sets `stopped_at` was unchanged in text but changed in reach. It is the D1360 move of a
subagent's stop (`subagent-endings.ts:1057`, `UPDATE ... SET stopped_at = ? WHERE ... AND agent_id != '' AND
stopped_at = ? AND ended IS NULL`). Since D1765, its session may be one found along the `/clear` chain
(`handbackRegistrationOf`). Its agent id is still the subagent's, and `agent_id != ''` still excludes the self. I
added this to the entry's reason. **No statement can set `stopped_at` on a self, so there is no FIX FIRST.**

Revert check: the suite log is the red; with the allowlist as it stood at base, the same test fails on these nine
unlisted lines and two unused entries. The guard's own `sneaky` and verdict pins are unchanged and pass.

### Tests run (one command at a time, foreground, with a timeout)

- `tests/release-notes-words.test.ts`: 15 passed.
- `tests/hooks/session-start-chain.test.ts`: 5 passed.
- `tests/feature-guards.test.ts`: 20 passed.
- `npm run typecheck`: held (ratchet 0). `npm run lint`: clean. `npm run release-scan`: clean (1330 tracked files).

### Counts

No new bindings (no scenario was touched): hollow 0 / half-lit 0 / vacuous 0 / narrowed 0 / unlit 0 / absent 0 /
mirror 0. One thing a reviewer may count as a mirror: check 12 pins two source strings of `recordReply`, the same
way check 1 pins `takeCall(`. I added them so that a change to the clause's limits makes the notes be read again.
They do not stand in for a behaviour test; `tests/leg-pointer-states.test.ts` holds the behaviour.

### For the owner

1. **The Unreleased entry's wording of what is still not held** (a leg ended other than by its own stop, and a
   subagent in or waiting on a workflow's run). It is the narrowest true statement I could read from the code and
   tests. Recommendation: keep it. The alternative is to leave the remainder out of the notes, but then the check
   could not tell an over-promise from an honest note.
