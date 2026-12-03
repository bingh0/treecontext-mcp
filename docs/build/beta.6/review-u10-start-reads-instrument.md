# Review, round 1: u10-start-reads-instrument

Branch `b6/u10-start-reads-instrument` (one commit, 48cc0ab, over `beta.6/scoping`). The reviewer is a fresh agent.
I read the brief, COMMON.md, the hand-over, the spec (design-reads sections 0, 4 and 7; recs-reads Part 1 item 5 and
Part 2 sections A, B, C1, C4, C7, E, F and G; attack findings F1 and F12) and the whole diff. The worktree was left
clean and HEAD did not move. I deleted every probe file.

VERDICT: FIX FIRST

The instrument is careful and mostly right. It copies the store and never writes it, prints counts only, applies C7's
marker as ruled, and holds the acceptance thresholds at their boundaries. Two defects must be fixed before the
laptop run, because that run is one-shot and is done by the owner's agent:

1. The lane's pointer list is capped at 20, so the count and the "older chapter" answer are wrong.
2. The headline measurement, whether the seat's pointer is on the page, is not tested.

## Findings

### FIX FIRST 1: the lane's pointers are read through status's cap of 20

`bench/start-reads.ts:275-295` reads the lane's pointers from `store.status({ lane }).resumePointers`. That list is cut
to `FlatStore.MAX_RESUME_POINTERS = 20` (`src/flat-store.ts:3871`, applied at `:3921`). The real count is in
`resumePointerTotal`, which the instrument never reads. This causes three problems:

- `livePointers` prints at most 20. Reproduction: on a copy of this machine's store, taken during the review,
  `status({lane: main})` gave `resumePointers.length` 20 and `resumePointerTotal` 36. The hand-over's baseline line
  `lane main: 20 live pointers` is therefore the cap, not the count. The hand-over's second "wrong claim of the notes"
  says the other 16 pointers sit somewhere it did not look. They are in the main lane, behind the cap.
- `olderChapterLike` looks only at pointers in places 2 to 20. On this store it happens to give the right answer:
  none of the 36 has no kind or kind "chapter" apart from the target. On the laptop it may not. That store's main lane
  had 33 live pointers, 26 of them "user-constraint" (design-reads section 0). recs-reads G says the laptop run must
  settle whether a constraint takes the seat over the chapter. If the chapter sits past place 20, the instrument
  answers "no older chapter", which is the opposite of the truth. This is the same blind spot that attack F1 names
  (an acceptance that cannot see the lost chapter).
- If the 20 newest pointers are all bookmarks, the target is reported as `none`, but a non-bookmark target exists.

Fix: read the lane's live pointers without the cap. Use the same SQL as `status` (`next_session = 1 OR status =
'active'`, the client fence, `ORDER BY created_at DESC, rowid DESC`), and get each row's lane from `placementsOf` and
`laneOfRow`, which the file already imports. Alternatively, take `resumePointerTotal` for the count and run an uncapped
query for the scan. Add a test in which the main lane holds more than 20 newer non-bookmark pointers and the only
no-kind pointer is the 22nd (`olderChapterLike` must be true, `livePointers` must be 22 or more). Add a second test in
which the target sits behind 20 newer bookmarks. Then re-take the desktop baseline, and correct the hand-over and
D1763's `#` comment.

### FIX FIRST 2: `onPage` and `rank` are unlit

Two mutations leave all 13 tests in `tests/bench/start-reads.test.ts` green:

- `onPage: page.some(...)` changed to `onPage: true` (`bench/start-reads.ts:291`).
- `rank: rank >= 0 ? rank + 1 : null` changed to `rank: 1` (`:290`).

I ran `-t "generated store"`: 5 passed with each mutant. The test at `tests/bench/start-reads.test.ts:135-142` forces
`onPage` into a report, so it tests `acceptanceOf` but never the measurement. `onPage` is the only input to the first
acceptance line. Fix: in the generated store, assert `target.onPage` and `target.rank` for an arrangement whose
answer is known. Also add one lane whose target is off the page, for example a newest non-bookmark pointer that shares
no word with the orientation query, so that `rank` is `null` and `onPage` is `false`. Do a revert check on each.

### NOTE 3: the synthetic arm cannot see the defect it exists for, and the reason given for skipping a workflow leg is doubtful

design-reads 4.4 asks for one workflow per session so that `npm run bench` sees a return of the defect on the
capture side. The arm as built differs in three ways:

- It uses an Agent-tool subagent, so its summary is in the assistant column. The laptop's doubling came from a
  workflow summary in the note column (design-reads section 0).
- It is reachable only through `--synthetic`, not `npm run bench`.
- By the hand-over's own account, it does not reproduce the doubled report.

The builder marked this for the owner, which was correct. However, the stated blocker ("a workflow's report reaches
the store from the client's run files") looks at least partly wrong:

- The stop hook takes the workflow path when the lane's registration names a run (`src/hooks/subagent-stop.ts:595-597`).
- `workflowRunOfTranscriptPath` (`src/workflow-runs.ts:643`) gets the run from the payload's `agent_transcript_path`
  string alone (`.../subagents/workflows/<run>/...`), with no file read.
- Recorded payloads of this shape are in `tests/fixtures/claude-code-hooks/2.1.327/workflow-*.ndjson`.

I did not verify the route end to end (`hookStoreOn` can still refuse it). Recommendation: the fixer tries one workflow
leg built from a recorded workflow SubagentStart and SubagentStop shape. If the door refuses, write the concrete
refusal in the hand-over in place of the current reason.

### NOTE 4: before and after on a live store compare two different stores

Between two runs the store changes: the hand-over saw 21965, then 21798 entries. When new developer turns change the
sampling step, `sampleHash` changes and "drop off their page" falls back to a net count
(`bench/start-reads.ts:432`). A net count lets gains hide drops. The 40% status line also mixes the build's effect with
store growth. Recommendation: add `--keep-copy <dir>` or `--copy-only`, so that the R9 re-run measures the same frozen
snapshot with the base build and with the new build. At least, say in the hand-over and the README that R9 must do
this.

### NOTE 5: the target is the newest pointer in the lane, not chain first

C1's seat chooses the newest pointer of the caller's chain first, then the newest of the lane, and only among pointers
the search matched. The brief's parenthesis ("the newest live non-bookmark pointer") is what was built. For a startup
with no chain the two are the same. The difference matters only after a /clear, so this line is for the record, with
no change asked.

## Boundary inventory (reading only)

| Door | The party behind it | Input provenance |
|---|---|---|
| The store file given by `--store` | The owner's real store | `DatabaseSync.backup` from a read-only connection (`:202-210`); the copy is opened with this build's migrations |
| `FlatStore.query` / `status` / `subagentLanes` | The build under test | Served defaults: fusion 0.25 and lane scope as `server.ts:1433` sets them. `conversationWindow: 0` differs from the served 2, but it only attaches windows and does not change which hits are returned or their order (`flat-store.ts:3675`) |
| MCP `treecontext_status` over InMemoryTransport | The server under test | The bytes of the real reply |
| `selfLines`, `buildRehydrationPayload(readOnly)`, `buildClearPacket`, `openRunsOf` | Packet builders | Read-only on the copy; the parts the hand-over says it leaves out are left out |
| The mature-journal generator through the real hook subprocesses | Claude Code hook payloads | Hand-written payloads in shapes taken from recordings: the `<agent-message>` frame (door-tools.ts:81-90, from the recordings it lists) and SubagentStop's `last_assistant_message` (present in the 2.1.327 recordings). The model name and agent id are invented. |
| Generated test store | none | Hand-written rows, including a summary carrying `_writer_agent_id` |

Who enumerated each "every/never":

- "Never writes the original": the test's hash, size and mtime. I also confirmed that `~/.treecontext` install-state
  and bindings files were not touched by the test runs (their mtimes predate the review).
- "Never entry text, ids, paths": the test's FORBIDDEN list, plus a UUID regex. The render paths print only
  slug-checked kinds, a six-hex hash of the lane and numbers. Minor: `main()` prints `err.message` to stderr, which
  could name the temporary copy's path, but never the original's.

## Rungs

1. Census against the foreign record (this machine's store, copy only):
   - Ran: pointers per lane, uncapped. Main lane 36, shown 20: finding 1.
   - Ran: `subagent-summary` rows carrying `_writer_agent_id`, which is `doubledOn`'s key. 801 of 801 carry it; 396
     carry `run`.
   - Ran: captured `<agent-message>` and notification rows, to see whether a hit's display view cuts them. 217 and
     325 rows, 0 cut, 0 demoted, so `agentMessageFromOf` (which needs the closing tag at the end) sees the whole
     envelope on this store.
   - Not run: the laptop store.
2. Mutation:
   - Ran: `onPage` changed to `true`. Survived.
   - Ran: `rank` changed to `1`. Survived.
   - Ran: target index changed to `0` (bookmark not skipped). Killed by "reports the lanes...".
   - Not run: the mutation table, which covers `src/`; this unit changes nothing there.
3. Executing the built thing:
   - Ran: `npx vitest run tests/bench/start-reads.test.ts`: 13 of 13 passed, 30 s, including the synthetic arm through
     the real hooks.
   - Ran: the instrument's `copyStore` on the real store, through my probes.
   - Not run: the full `npm run bench:startreads -- --store` command. Its output would only repeat the builder's,
     with the capped count.

Other checks, run one at a time:

- `tests/bench/detector.test.ts`: 23 of 23 passed.
- `npm run typecheck`: held at 0.
- `npm run lint`: exit 0.
- `tests/feature-guards.test.ts`: 20 of 20 passed.
- `npm run release-scan`: clean.
- `npx docketry lint features/DOCKET.md --corpus features`: 575 lines before (main checkout) and 577 after. The only new
  findings are D1763's `[inferred]` and the provenance count, as the hand-over says.

## Counts

hollow 0 / half-lit 0 / vacuous 0 / narrowed 0 / unlit 2 (`onPage`, `rank`) / absent 1 (pointers past the cap of 20)
/ mirror 0. There are no step definitions or stand-ins: these are plain vitest files.

## Other checks

- Owner's decisions: none were taken. The baseline reading of "drop off" and "today's size", the workflow-leg
  substitution and the missing DESIGN.md citation are all marked under "For the owner" with recommendations. The
  baseline reading follows design-reads 4.3 ("below the baseline").
- Match with the brief and the ruled wording: the acceptance lines are word for word as Part 1 item 5 states them.
  The thresholds are 10 KB = 10240 bytes and 40%. The D1763 row is `[I]`, touches D1717 (plus D1712 and D1719), and has
  no behaviour.
- Private content: none in the committed files. The test's `/home/someone` paths are invented, and release-scan is
  clean. The baseline output holds no ids, paths or text.
- Outside the brief: nothing. The generator change is the brief's synthetic arm. It is off by default, the default
  build's `spawnAll` is the same as before (the ordered queue is empty), and the corpus is unchanged.
