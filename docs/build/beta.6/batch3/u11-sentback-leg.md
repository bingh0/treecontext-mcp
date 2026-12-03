# Unit u11-sentback-leg: a briefed leg the client sends back has its hand-back as its one summary (D1583, ruled)

Branch `b6/u11-sentback-leg`. Docket range D1765 to D1769. Base: `beta.6/scoping`.
Rules for builder, reviewer and fixer: `docs/build/beta.6/batch2/COMMON.md` (they hold for this batch unchanged).

The owner accepted D1583 on 2026-11-29 (D1608: "the fix open for beta.6 from one driven recording") and on
2026-12-02, by structured question, item 7 of recs-smalls (the coordinator's notes), accepted as a group with items 8
to 12: "two driven recordings first, then the fix". The spec is recs-smalls Part 2: A10 and A12 (section A), W9 and
W10 (section B), C4, the four D1583 scenarios of section D, the D1583 row of section E, and unit S5 of section F (its
test files and mutants). Read those; they are the spec. In short:

1. `recordReply` also holds a hand-back for a leg whose `ended` was set by its own first stop (not by a run close, not
   by a session settle) and whose reply is empty.
2. The prompt hook's leg line: a retired leg holding a reply reads "handed back, not stopped yet; its summary is
   written at its stop" (D1363's branch, extended to it), and names no row.
3. The stop door: `atStopOn` accepts a retired leg holding a reply. At that second stop the first stop's summary row
   becomes history (as `endAfterHandback` does), the hand-back is staged as the summary; if the two texts are equal,
   the first row stays the summary and nothing is staged (D1362 carried to legs). `ended` keeps the first stop's
   moment (W9): a leg a reader has seen as ended never reads live again.
4. Across `/clear`: the hand-back and the second stop arrive under the NEW session id. Find the stopped registration
   by agent id along the `/clear` chain (`carryHeldWork` carries only unstopped ones today).

The recordings exist and are committed (Claude Code 2.1.335): `tests/fixtures/claude-code-hooks/2.1.335/`
`sentback-leg-plain.ndjson` and `sentback-leg-across-clear.ndjson`, described in that folder's README (last section).
Bind the scenarios by replaying them through the hooks install wires, as the 2.1.332 `r-legs` bindings do; never edit a
payload's shape. Order the recordings show: first `SubagentStop` (`stop_hook_active` false, closing text) ->
`SubagentHandback` PreToolUse/PostToolUse -> main's `UserPromptSubmit` with the `<agent-message>` hand-back ->
`PostToolBatch` -> second `SubagentStop` (`stop_hook_active` true, no `last_assistant_message`). Where a scenario
needs a shape the recordings do not hold (the equal-text case: the recorded texts differ), derive it from a recording
by changing only the text, say so in the binding, and count it in your hand-over.

Docket: one row ending D1583's deferral (fence-deferred -> built), amending D1363 (a retired leg's held reply) and
carrying D1360/D1362 to legs; touches D1608, D492, D1361. It is `[V]`, citing the owner's ruling of 2026-12-02 by a
structured question (item 7 of the coordinator's recommendations, recs-smalls, accepted as a group) and D1608. Take
D1583's fence entry `agent-subagent-sent-back-briefed-or-across-clear` off the fence as the docket's grammar does for a
deferral that is built (find an earlier example). Scenarios: the first three in `features/journal-legs.feature`, the
`/clear` one in `features/journal-workflow-continuity.feature` beside @D1360.

Conflict to know: design-reads' "one report stored about five times" unit (not built yet) touches the same stop door
and hand-back rows. Do not build any of it; say in the hand-over what it will meet.

Tests: `tests/agent-tool-handback-return.test.ts`, `tests/hooks/handback-report.test.ts`,
`tests/leg-pointer-states.test.ts`, `tests/legs-and-runs.test.ts`, `tests/journal/shards/journal-legs.test.ts`,
`tests/journal/shards/journal-workflow-continuity.test.ts`, `tests/feature-guards.test.ts`, plus any test file you
touch. Mutation rows (add, run only those): the leg clause in `recordReply`, the retired-leg read in `atStopOn`, the
chain search, equal-text for legs. One heavy test command at a time.

Hand-over: `docs/build/beta.6/u11-sentback-leg.md`.
