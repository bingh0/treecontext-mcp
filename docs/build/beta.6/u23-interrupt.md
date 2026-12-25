# u23-interrupt: a call or a reply the developer stops with Esc is kept

Branch `b6/u23-interrupt`, from `beta.6/scoping`. Brief: `docs/build/beta.6/batch7/u23-interrupt.md`. Docket D1816
(`[V]`, the owner's ruling of 2026-12-24) and D1817 to D1821 (`[I]`). No migration. Nothing of u22's was touched
(server.ts, ingestion.ts, writer-heal.ts, session-beacon.ts).

## Built

- **The hook**, `src/hooks/interrupt.ts` (`handleInterrupt`), script `tc-interrupt`, dispatched after the fork
  pre-step as `stop` is. In order: the turn's line, written at once by the hook's own door; the client's
  transcript through `readClientFile` (its last 4 MiB), read again only when the file's size changed, until it shows
  the turn's closing line or 2 s are over; the calls staged; the line completed.
- **The reader and the words**, `src/interrupted-turn.ts` (pure). `readInterruptedTurn`: every call of the message
  the closing line names, else of the turn's last message with a call. `whole` is false when the closing line is
  absent or the tail read may begin inside that message; the line then says that a call may be missing.
- **The line**, `FlatStore.recordInterruptedTurn` (src/flat-store.ts:2491), kind `interrupted-turn` in
  `JOURNAL_LINE_KINDS`. One per lane and prompt id. A second delivery rewrites it only if it knows more
  (`calls_read`: `not-yet`, `never` or `partial`, `whole`). The lane is `mainAgentLaneOf`, taken out of
  `landHeldEvent`, unchanged. `Persistence.rewriteContentPrefixInTxn` lost its `private`.
- **The calls**, through `stageBatchAccount` (src/hooks/shared.ts), which now takes a deadline and the caller's gap
  words. With its own words each call has a gap record with the call's id and the start of its input, whether or not
  the lookup answered. The batch hook's own words and behaviour are as they were.
- **Install and doctor**, `src/server/claude-event-floors.ts` and installer.ts: floor 2.1.335; `claude --version` is
  read once, before the write. `claudeHooksBlock()` stays the whole block (14 events). Doctor's row is "Interrupted
  turns", beside "Idle compaction"; on a client that has the event the "capture events" row names it when missing.
- **Fixture** `2.1.358/`, byte for byte as the coordinator made it; the fixtures' README; `events.json` at 35 events.
  The README, docs/hooks, security.md, ARCHITECTURE, AGENTS, DESIGN, the fence and the changelog follow.

## Where I departed from the design or the attack

- **More than the brief's three wordings.** A denial with a word that does not say whether the call had started, an
  error with no mark, and an ordinary result are each said as what they are. "Refused before it ran" is said only for
  the four kinds the client's own string table lists for rules and auto mode. A call refused for its input cannot be
  told from one that failed and whose own event never came, so its entry says both.
- **The wait stays 2 s**, not the attack's few hundred ms: the line no longer waits for it. What remains at risk is
  the call's entry, when the client exits inside the wait and the closing line was not there at the first read; the
  line then says that a call may be missing.
- **The parallel batch has a unit test on rows written by hand**, named a model in the test's header, its title and
  D1818's comment. The brief says no shape is written by hand; the attack's first finding cannot be shown without
  one. No fixture and no scenario holds them.

## Claims of the notes that were wrong or needed care

- Design 2.2, "it is staged like any row": replaced, as the attack says.
- Design 6.2, scenario 4 on this recording alone: its first turn's `Stop` lists no background tasks and settles a
  workflow planted before it. The scenario replays the two interrupted turns only, after another recording's workflow
  launch (2.1.327) put in the same session.
- Design 4.1, doctor's line under the client's own name: two readers of the doctor's output take the first
  "Claude Code: " line as the client's row, so the row has a name of its own.

## Tried and rejected

- One text for the line, never rewritten: it could not say whether the calls were known.
- `amends D400` and `amends D402` under `[I]`: the docket lint calls that a rewrite of a `[V]` row. Both are `touches`.

## Choices a reviewer may question

- The event does not wait beside the store in an outage (design section 3): the released beta.5 drain knows no replay
  for it and would set it aside. It leaves gap records.
- In the upgrade's window (a store below schema 55) the line is a gap row: the hook's door writes only at this build's
  schema. The call is staged as usual from schema 034.
- Two interrupts under one prompt id are one line. The calls of the second are still kept, by their ids; the line
  does not name them if it was already whole.
- A second delivery after a partial first leaves the call's entry as it was ("no result on record") while the line
  says it was running: a staged row is not changed.

## Boundary inventory

| Door | Far side | Where the input comes from |
|---|---|---|
| `Interrupt` payload | Claude Code 2.1.358 | recorded |
| the transcript's lines | Claude Code 2.1.358 | recorded; cut to seven lines by a script |
| when those lines reach the file | Claude Code | NOT recorded: a prefix of the file, and a writer process |
| a parallel batch cut by an Esc | Claude Code | NOT recorded: hand-written rows, in one unit test |
| the denial kinds of a refused call | Claude Code | the binary's string table, cited in the attack |
| `claude --version` | Claude Code | the existing stand-in |
| the unknown-event dialog of an old client | Claude Code | the hooks reference, cited |
| a payload with no `prompt_id`, or another source | Claude Code | the reference; the recorded event with a field changed, said in the test |

## Proof

- Shards `journal-capture`, `journal-install`, `journal-clients`: 231 passed.
- `tests/hooks/interrupt.test.ts` 13; `tests/hooks/hook-budget-locked.test.ts` with an interrupt case: under the 14 s
  rule. About thirty other test files that name what changed (installer, claude-config-dir, call-record-install, the event
  lists, release-notes-words, hook-client, hook-imports, failed-refused-calls, feature-guards, idle-compaction and
  its CLI, install-state, tool-approvals, uninstall-lost-record, readme-commands, capture-census, subagent-endings,
  held-events-recovery, the sidecar shard and others): all passed. No full suite.
- Typecheck, lint, release-scan: clean. Docket lint with the corpus: 144 findings before, 149 after, the five being
  D1817 to D1821's `[I]` marks.
- Mutants (`tests/mutants/u23-interrupt.json`): 21 rows, 21 RED; they stand for the revert checks. Re-aimed because
  of my change, and RED: one row of fx17-config, two of fx19-words.
- Census: the scenario runs the census's own classifier over the recorded transcript: the one call, `stored`.

Counts for the new bindings: hollow 0, half-lit 1 (the late file: that a line is late is the binding's own claim),
vacuous 0, narrowed 0, unlit 0, absent 2 (an interrupt in a ticket-door worker's `claude -p` session; a payload naming
a subagent), mirror 1 (the entry's result line in the "late" rows is compared with the product's own function; the
first scenario holds the running one as a literal).

## Not done

- `run-manifest.ndjson`: written by the coordinator's full run. The new scenarios are 5 (11 rows).
- No client was driven. The built package was not installed for a real client.

## For the owner

1. **What install does where Claude Code's version cannot be read** (the editor extension alone, no `claude` on PATH).
   Built: as for the idle-compaction key, nothing is written; an entry already there stays. Cost: such a developer
   never gets this hook, and is told so by install and doctor. The other answer, writing it anyway: a client older
   than 2.1.335 shows a warning dialog at every start. Recommendation: keep what is built for beta.6, and look for a
   way to read the extension's version later.
2. **D1817 to D1821 are the builder's** and need your word; D400's trigger still names a call the developer
   interrupts, which only you can amend.
3. **The partial reply** is in the transcript when the closing line is, so keeping it is possible. It is not kept.
4. **Codex CLI's interrupted turns raise a warning that never goes.** Its line is a capture-gap row, and doctor's
   "Capture debt" counts every such row (`DEAD_LETTER_SQL`, src/server/store-audit.ts), so one Esc in Codex warns for
   good. Not touched. Recommendation: give Codex's line the kind built here, in a later unit.
5. **Recordings that would settle what is inferred**, in order of value: parallel calls with an Esc, one finished, one
   refused and one running; a hook that copies the transcript at the event and after 50, 200 and 1,000 ms; a client
   that exits while the hook runs; Esc at a permission prompt; Esc while a subagent works.
6. **Going back to an older package**: that build does not know `tc-interrupt` and leaves the entry in the settings.
   The changelog says to run this build's uninstall first.

## Fix round

By a new agent, on `docs/build/beta.6/review-u23-interrupt.md` (round 1, FIX FIRST). All three findings are fixed.

1. **The red continuity scenario.** The step's pin of the event list's version is taken out; the step compares with the
   list, and `tests/server/claude-event-list.test.ts` holds the list. `journal-workflow-continuity`: 106 passed.
2. **"No call was stopped with it." when one was.** Fixed more strictly than the review proposed. With a tail, the
   message now counts as whole only where an earlier message's assistant line stands before it in what was read. The
   review's version also took a text-only `user` line before the message's first line seen. That leaves a hole: Claude
   Code writes one call's result before the next call's line of the same message (counted, shapes only, in this
   project's transcripts on this machine: 106 times), so such a line can stand between two calls of one message with
   the first call cut off. The cost: in a transcript over 4 MiB whose earlier messages are all out of reach, the line
   says that a call may be missing when none is. Bound by the unit test and by a run through the hook, the call's
   lines out of reach.
3. **`stopped_calls`** holds only the endings `running`, `stopped` and `none` (`stoppedCallsOf`,
   src/interrupted-turn.ts). The text still names every call kept. Bound through the hook with six calls, a refused
   one among them; the transcript is a hand-written model, said in the test's title.

Notes of the review:

- 4, the upgrade's window: in the changelog, and below for the owner.
- 5, the entry that says less than the line: said in D1819. D1819 also says what `stopped_calls` holds, and D1820
  that the last 4 MiB are read. The README and the fence name that bound.
- 6, a later result resolves the entry: a test (a recorded success with its session and call id changed).
- 7, a sibling captured more than a day before: no change, as the review says.
- 8: a payload that names a subagent has a test now. The ticket-door worker's lane was run by the reviewer and has none.

Tests: `tests/hooks/interrupt.test.ts` 16; the shards `journal-capture`, `journal-install`, `journal-clients` 231;
the mutation table's guard, feature-guards, release-notes-words, the event list, hook-imports and hook-budget-locked
69; the hand-kept event lists, readme-commands and forks-recordings 36: all passed. Typecheck, lint and release-scan
clean; docket lint with the corpus 149, as before the round. Mutants: 3 rows added, the unit's 24 run again with
`--all`: 24 RED. They stand for the revert checks. No full suite, and the table's other rows were not run.

Counts now: hollow 0, half-lit 1, vacuous 0, narrowed 0, unlit 0, absent 1 (the worker's lane), mirror 1.

**For the owner, 7: an Esc in the upgrade's window warns for good.** From the package's upgrade until a server of the
new build has opened the store, a hook may not write this line in the store, so it becomes a capture-gap entry, and
doctor's "Capture debt" counts it from then on. Recommendation: accept it for beta.6; the window is short and the
changelog says it.

## Fix round 2

By a new agent, on `docs/build/beta.6/review-u23-interrupt-2.md` (round 2, FIX FIRST). Both findings are fixed.

1. **A call the client marks `stopped_before_run`** has an ending of its own, `before` (src/interrupted-turn.ts): "Result:
   none. The turn was interrupted before this call ran (Claude Code's transcript says so)."; in the turn's line, "Stopped
   before it ran"; and a place in `stopped_calls`. In D1818, the README, docs/hooks/claude-code.md and the changelog.
2. **The turn's end that was read is not denied, and not waited for.**
   - The closing line counts with or without `interruptedMessageId`. Without it, only the client's own line does
     (`rowSource` `harness`), since a developer can type the words.
   - A message the closing line names that has no line counts as not cut off when an assistant line stands before the
     closing line in what was read. The review's version took one from anywhere in the file; a later turn's line, there
     on a second delivery, would then have counted.
   - With no id and no call seen, the message is the turn's last assistant message. Without that, a tail that held only
     a text line of the message, its calls cut off, would have read as whole.
   - The reader now says `closed` beside `whole`, and the hook stops waiting at `closed`: a message whose beginning lies
     before the 4 MiB does not come with time. The line then says "What was read of Claude Code's transcript, its end,
     may not hold the whole of the interrupted message, so a call it stopped may be missing here." In D1820.

**Provenance.** The fixture holds neither shape, and no recording in the repository does. The new test rows are a MODEL,
hand-written and named so in the test's header and titles: they show what the reader does with such rows, never what the
client writes. The only evidence for the shapes is the second review's reading of the client's transcripts (counts). **A
driven recording is asked for: an Esc during a parallel batch, and a call declined at its prompt.** It would also show
whether `Interrupt` fires at a declined prompt, which only the hooks reference says. I took no line from any transcript
on this machine and read none. So the review's 25 real turns were not read again with the code as built, which differs
from its trial in the two points above.

A reviewer may question:

- A line first written because the turn's end was not there is not rewritten by a second reading that shows the end but
  not the message's beginning: both are `calls_read` `partial`, which counts as knowing no more.
- That the hook does not wait is bound by time: the wait is called in the test's process and must return in less than its
  2 s. The mutant that waits is RED.
- Note 3 of the review: D1818's comment, the fence, the scenario's comment and the fixtures' README now say that the
  rule was checked once against the client's transcripts and is in no recording kept here.

Tests: `tests/hooks/interrupt.test.ts` 19; with it the mutation table's guard, feature-guards, release-notes-words,
hook-imports, hook-budget-locked, readme-commands, the event lists, the forks' recordings and guards,
failed-refused-calls, derive-transcript-ends, installer and flat-store-server: 468 of 468. The shards `journal-capture`,
`journal-install`, `journal-clients`, `journal-workflow-continuity`: 337 of 337. Typecheck, lint and release-scan clean;
docket lint with the corpus 149, as before the round. Mutants: 10 rows added, 3 re-aimed, the unit's 34 run with `--all`:
34 RED; they stand for the revert checks. No full suite, no client driven, and the table's other rows were not run.

Counts now: hollow 0, half-lit 1, vacuous 0, narrowed 0, unlit 0, absent 1 (the worker's lane), mirror 1.

**For the owner, 8: the `claude` on PATH may not be the Claude Code the developer runs.** Found on 2026-12-24 on the
tester's Windows machine (counts only, from a read-only collector): `claude --version` on his PATH says 2.1.299, while
the client he runs is the editor extension at 2.1.357. Install and doctor read the first. So install would not wire
`Interrupt` for a client that has it, would take out an entry that is there, and says that Claude Code 2.1.299 has no
such event. The idle-compaction key's floors are read from the same number: at 2.1.299 the key is still written (floor
2.1.290) and only the words on how to turn it back on are the older client's (2.1.302); with a PATH version below
2.1.290 the key would not be written at all. Nothing is built for this. One thing bears on every answer: if both clients
read the same settings file, which I did not check, an entry written for the extension also reaches the older `claude`,
which then shows its warning dialog at every interactive start.

| Answer | What it costs |
|---|---|
| Keep it as built | Such a developer gets no `Interrupt` hook and is told so of the wrong client. The way out is his: upgrade the `claude` on PATH, then run install again |
| Keep it, and say in install's and doctor's lines that the version is that of the `claude` on PATH, and that an editor extension has its own | A few words and their tests. He still gets no hook until he upgrades |
| An option by which he tells install his client's version | An option to document and keep; only a developer who has read of it is helped |
| Take the version from the client's own transcripts (`clientVersionOf`, src/field-check.ts, reads one) and keep it for install and doctor | An undocumented field, and a new stored fact. The first install still knows nothing, so install must be run twice. Where two clients differ, a rule for which one counts |
| Look for the extension's folder | An undocumented layout, different per editor and for remote hosts; folders of removed versions can mislead |
| Write the entry whatever the version | Every developer on a client older than 2.1.335 gets the warning dialog at every start; it takes back the floor of D1821 |

Recommendation: the second for beta.6, if you want anything there; the fourth is the one that would solve it, later.
This also bears on question 1 above, the extension with no `claude` on PATH.

## After round 3

By a new agent, on note 1 of `docs/build/beta.6/review-u23-interrupt-3.md` only: a line of the client's own with other
words is no closing line. One case in "a closing line that names no message" (a hand-written model, as the rest of that
test) and one mutant row, RED. Nothing under `src/` changed; the unlit count is 0 again.
