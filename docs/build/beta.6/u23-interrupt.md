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
