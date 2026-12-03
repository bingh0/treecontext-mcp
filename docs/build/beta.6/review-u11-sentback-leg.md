# Review of u11-sentback-leg, round 1

Unit: beta.6 build batch 3, u11-sentback-leg (D1765, which ends D1583's deferral). Branch `b6/u11-sentback-leg`,
HEAD `026cfcf`, base `beta.6/scoping` (`18fba32`). Two commits: the build, and the hand-over.
The review was done in the builder's worktree. My probe files are deleted, `git status` is clean, and HEAD is
unchanged.

VERDICT: MERGEABLE WITH NOTES

## 1. Boundary inventory

| Door | Foreign party | What crosses it | Stand-in input, provenance |
|---|---|---|---|
| SubagentStop hook (`atStopOn`, `subagent-stop.ts`) | Claude Code 2.1.335 | first stop (`stop_hook_active` false, closing text) and second stop (`stop_hook_active` true, no message), typed `reviewer` | **recorded**: `sentback-leg-plain.ndjson` and `sentback-leg-across-clear.ndjson` |
| PostToolUse hand-back (`recordReply`) | Claude Code | `SubagentHandback` call with `message` | **recorded** |
| UserPromptSubmit `<agent-message>` (`legPointerFor`, `post-tool-door.ts`) | Claude Code | the hand-back delivered to the main agent | **recorded** |
| `/clear` chain (`stoppedRegistrationAlongChain`) | Claude Code SessionStart `source: clear` | a new session id, the same agent id | **recorded** (across-clear) |
| Drain stamp (`legReturnStamp`) | own staging table | the staged summary | internal |
| MCP insert of the brief | the recorded main agent | `treecontext_insert` brief metadata | **recorded** tool input, made through this build's server at its recorded place |
| Equal-text case | none | both texts set to "done" | **derived** from the plain recording by text replacement only (`recordedSessionWithText`). This is said in the binding and counted in the hand-over. |
| `legs-and-runs` key-lookup unit | none | `store.insert` playing the drain's landing | **hand-written** (one act), declared |

Domains of "every/never" claims:
- "Only the stop door writes `retired` on a subagent leg." I checked this by grep. `retireLeg` is called with
  `'retired'` from `subagent-stop.ts:186` and from `retireHooksLeg` (`flat-store.ts:2124`). The other two callers are
  `ticket-door` (workers) and `'invalid'`. Run close and session settle write `ended` with `noticed_at`/`noticed_by`
  (`subagent-endings.ts:832-868`). `retirePhantoms` reads `kind = 'worker'` only, so a subagent leg never becomes
  `phantom`→`retired` with a noticer. The `noticed_at IS NULL` discriminator is therefore exact today. It is also
  redundant against `no-stop`.
- "Untyped stops pay nothing" (D1612). The chain search sits behind `agentType ?` (`subagent-stop.ts:226`).
  Confirmed.

## 2. Each rung's catch

### Census, far side first: RAN

I replayed both 2.1.335 recordings, and the derived equal-text form, through the install wires with a probe test that
reused the binding's `openSentback`. I dumped the reviewer's lane, the registry, and every hook's stdout at stop1, at
the hand-back, at the report, and at the end. I then queried `key_lookup` and `treecontext_status` over MCP from the
last session.

- **plain**: after stop1, one summary row ("Review finished, nothing to report."), and `ended='retired'`,
  `stopped_at=stop1`. The hand-back is held (`reply_at` > `stopped_at`). The line at the report reads "...handed
  back this report after its first stop and has not stopped again: its summary row, these words, is not written yet;
  it is written at its stop (writer "reviewer", run "login-rework", key "review")..." and names no row id. At the
  end, the first row's `kind` is removed (history), there is one `subagent-summary` row "REPORT-TEXT: login looks
  fine." with writer `reviewer` and run `login-rework`, the reply is released, `stopped_at` is still stop1 (W9), and
  there is one registration. The second stop emits no block.
- **across-clear**: the same outcome. The new summary sits under the new session's key. The single registration
  stays under the first session, and nothing is registered under the new one. The line at the report is the same.
- **equal text (derived)**: the first "done" row stays the summary at stop1's moment. The hand-back call row is the
  only other row with "done" in it, and it has no `kind`. Nothing was staged beside it.
- `key_lookup` (all three): `legs[0].state = 'retired'`, `stopped_at` = stop1, and `checkpoints: []`. As the
  builder says, there is no `legReturn` because the recorded leg wrote no checkpoint. Status shows nothing wrong.
- I confirmed that `legSessionsOf`, through `sessionsContinuing`, follows the `/clear` chain forward. So
  `legReturnOf`, for a checkpointing leg sent back across a `/clear`, would find the new row under the new session.
  I did not execute this (no recording).

The census matches every claim in the hand-over.

### Mutation: RAN

- The builder's 10 rows in `tests/mutants/u11-sentback-leg.json`, run with `--all`: **10 RED, 0 SURVIVOR** (84 s,
  7 controls green).
- My own 4 probe rows. The table was deleted afterwards.
  - R1, W9: dropping `AND ended IS NULL` from `endAfterHandback`'s `stopped_at` UPDATE → **RED**. W9 holds.
  - R9: the chain search taking only a retired leg, not a plain subagent → **RED**. The non-leg across-`/clear` case
    holds.
  - R2: removing `reply IS NULL` from the leg clause of `recordReply` → **SURVIVOR**. See note N2.
  - R7: removing the no-workflow test from the leg clause → **SURVIVOR**. See note N3.

### Executing the built thing: RAN

- The census above executes the built hooks and the MCP server.
- An extra probe at the function level: a further hand-back after the second stop. See N1.
- Named tests, one command: `tests/feature-guards.test.ts`, `tests/leg-pointer-states.test.ts`,
  `tests/agent-tool-handback-return.test.ts`, `tests/legs-and-runs.test.ts`: 4 files, **74 passed**.
- The journal-legs and continuity scenarios of this unit ran green as the mutation controls. I did not rerun the
  whole shards. The continuity shard is 788 s, and the builder ran it.
- `npm run release-scan`: clean (1323 tracked files). Grep of the diff for home paths, user name and host: nothing.
- `docketry lint`: 134 findings, the same as at base. A diff of the full lint output shows only D1583 "reversed by
  D1765", D1765 listed as a "reverses entry" (informational, as D511 and D1584 are), one more de-trigger, and one
  Named-assumption finding whose line number shifted. There is no new finding.
- Not run: the full journal-legs and journal-workflow-continuity shards, typecheck and lint (the builder ran them,
  and the tree is unchanged since), and Windows/macOS.

## 3. Brief and ruled rows, word for word

- The four scenarios match recs-smalls section D word for word, and they are placed as the brief says: three at the
  end of `journal-legs.feature`, and the `/clear` one right after @D1360 in `journal-workflow-continuity.feature`.
- D1765 is `[V]`. It cites the owner's ruling of 2026-12-02 (item 7, accepted as a group with items 8 to 12, in the
  coordinator's wording) and D1608. It `reverses D1583`, as D511 reverses D392 for a deferral taken up. It touches
  D1608, D492 and D1361 as the brief requires, plus D1360, D1362, D1363 and D1261. The fence entry
  `agent-subagent-sent-back-briefed-or-across-clear` is moved from Deferred to the roads not taken ("a deferral
  taken up"), with a history line, following the D392/D511 pattern.
- Brief items 1 to 4: all built as specified. The equal-text case is derived by changing only the text, and the
  binding and hand-over say so.
- Owner's decisions made by the builder. All are narrow, marked, and listed under "For the owner":
  - the wording of the sent-back line;
  - holding a plain subagent across `/clear`. This is within D1583's own fence text, so it is not scope creep;
  - the narrowed key-lookup clause.
  I agree with all three recommendations.
- Nothing was touched outside the brief. design-reads' five-copies unit was not built, and the hand-over lists where
  it will meet this unit.

## 4. Counts for the new bindings (reviewer's reading)

hollow 0 / half-lit 0 / vacuous 1 / narrowed 1 / unlit 2 / absent 0 / mirror 1

- vacuous 1: the equal-text scenario is green at base (the builder says so). Mutant [8] holds it.
- narrowed 1 and mirror 1: "the key lookup's pointer to the leg's return names that summary row" is bound by a copy
  of `legReturnOf`'s SQL. The real `lookupKey` is checked only in the `legs-and-runs` unit test, and that test uses
  one hand-written insert. The builder discloses this and puts it to the owner.
- unlit 2: two clauses of the new SQL in `recordReply` that no test reaches (R2, R7).

## 5. Findings

There is no FIX FIRST finding. Notes, most important first:

**N1 (correctness, plausible, unrecorded path): after W9, a further hand-back after the second stop is held again, and
its stop's demotion window misses the second summary.**
`src/subagent-endings.ts:1000`, together with `:1042-1053`.
- The cause: the second stop releases the reply and leaves `stopped_at` at stop1 (W9). The leg clause accepts any
  later hand-back again, because `reply IS NULL` and `stopped_at <= at`. `replyAtStopOf` then returns
  `stopBeforeHandback = stop1`. `demoteEarlierSummary` demotes only rows with `created_at <= earlierStop`, which is
  stop1, so the second stop's summary row is not demoted. A further stop would stage a second summary beside it.
  - For a plain subagent (D1360), `stopped_at` moves to the second stop, so the window covers that stop's row.
- Reproduction (probe): replay `sentback-leg-plain` to its end, then call `recordReply(ref, SubagentHandback
  'THIRD', at = second summary + 5)` → `true`. Then call `replyAtStopOf` → `stopBeforeHandback` = stop1. Then call
  `endAfterHandback` with that value → `demoted: 0`, and the stop2 row is still `subagent-summary`.
- Reach: the client sends back only a subagent that stopped without handing back. A third hand-back therefore needs
  a resumed agent, which no recording shows. That is why this is a note.
- Fix, either of:
  - (a) in the leg clause, refuse when the lane already holds a summary written after `stopped_at` (it was sent back
    once already);
  - (b) for a retired leg, give `endAfterHandback` an upper bound for the demotion of the hand-back's `reply_at`
    rather than `earlierStop`.
  Add a unit test either way.

**N2 (test coverage): the `reply IS NULL` clause of the leg clause is unlit.**
`src/subagent-endings.ts:1000`.
- Mutant R2 (clause removed) survives `tests/agent-tool-handback-return.test.ts -t D1765`.
- The behaviour it guards: a second hand-back before the second stop is refused for a leg, and the first is kept.
  The plain-subagent clause on the line above has no such check, so for a plain subagent the later hand-back
  overwrites the earlier one.
- C4 asks for "whose reply is empty", so the clause matches the spec. But the asymmetry is untested and unstated.
- Fix: add a case in `tests/leg-pointer-states.test.ts` with two hand-backs after the first stop, and say which one
  wins. Or, if the overwrite of D1360 is wanted, drop the clause and say so in the hand-over.

**N3 (test coverage): the leg clause's no-workflow test is unlit.**
`src/subagent-endings.ts:1000` (`AND ${ofNoWorkflow}`).
- Mutant R7 survives `tests/leg-pointer-states.test.ts -t D1765`.
- The guard keeps T5 ("nothing would read it"): `subagent-stop.ts` takes the after-hand-back path only for
  `workflowRun === null`.
- Fix: one case in `leg-pointer-states.test.ts`. Retire a leg whose lane is placed in a workflow run at its own
  stop, call `recordReply` with the hand-back tool, and expect `false`.

**N4 (binding honesty, for the owner): the key-lookup Then is narrowed and mirrored.**
`tests/journal/steps/journal-legs-u11-sentback.steps.ts`, the "key lookup's pointer" step.
- The builder discloses this and recommends rewording the Then (hand-over, "For the owner" item 1). I agree. The
  only other honest route is a third recording in which the leg writes a checkpoint, because adding an event to a
  recording would break the "never edit a payload's shape" rule.
- No fixer action until the owner rules.

**N5 (record): two claims of the notes, both confirmed wrong as the builder says.**
- C4 says "the key lookup's return is computed at read time ... so it follows the new row". This holds only through a
  checkpoint (`key-lookup.ts` `legReturnOf` is reached from a checkpoint in effect).
- C4 says "the hand-back is staged as the summary". This held only after the retired leg was routed off
  `retireHooksLeg`.
- My census confirms both: `checkpoints: []`, and no `legReturn` for the recorded leg.

## 6. Private information

None. `release-scan` is clean. The steps file carries the recorded session and agent ids only inside the committed
fixtures, which were read for privacy before their own commit (`3e54337`).
