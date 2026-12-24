# Review of u23-interrupt (round 2)

Branch `b6/u23-interrupt` at dfe3c1f, against `beta.6/scoping`. Reviewed in the builder's worktree; one probe file and one
trial edit removed, tree clean, HEAD unchanged.

VERDICT: FIX FIRST

The three findings of round 1 are fixed. What is left came from a check nobody had run: the reader against the turns
that were really ended with Esc in Claude Code's own transcripts on this machine (25 of the main agent's, client
2.1.330 to 2.1.358). It finds the right calls in every one, parallel batches included. But it writes a false sentence in
two everyday cases, and an entry is permanent. Both fixes are a few lines, and I tried them.

## FIX FIRST

### 1. A call the client says never ran is journaled as "does not say whether it had started"

src/interrupted-turn.ts:127-138 (`endingOf`) and :147 (`interruptedCallLine`). `toolCallEnded` has a second value,
`stopped_before_run`. The code knows only `stopped_during_run` and files every other word under `stopped`. The entry
then reads:

> Result: none. The turn was interrupted; Claude Code's transcript marks this call "stopped_before_run" and does not say
> whether it had started.

It denies the word it quotes. The turn's line says the same: "Stopped with it, whether it had started not known". The
difference matters to a reader: a command that never ran has changed nothing.

Evidence, all on 2.1.358:

- 5 result lines with that value in this project's transcripts, in the two turns of 2026-12-24 where one message made
  several calls (3 beside a running one, 2 beside a refused `Write`).
- The value stands in the client's own string table.
- Run through the hook, on those turns' lines with the text masked: five entries, all with the false sentence.

So any batch in which calls wait for one another gets it. Brief item 1 asks that each call be worded by what its
result line shows.

Fix (tried): an ending of its own, `before`, tested ahead of the denial kinds; its words, "Result: none. The turn was
interrupted before this call ran (Claude Code's transcript says so)."; its group, "Stopped before it ran"; and a place in
`STOPPED`. Add it to D1818, the README and docs/hooks/claude-code.md, to the reader's test, and as a mutant row.

### 2. The line says the transcript "did not show the end of the turn" when it did

src/interrupted-turn.ts:100-108 and :199. The sentence is written whenever the reading is not `whole`. In 9 of the 25
real turns the closing line was in what was read, and the line denies it. In those cases the hook also waits its
full 2 s for something already on disk (2.2 s against 0.2 s, run).

- **The closing line has no `interruptedMessageId`: 7 of 25, 2 of the 7 at 2.1.358.** All 7 end a turn whose last
  message holds a call marked `user-rejected`: the shape of a call declined at its prompt. The hooks reference says the
  event fires there ("`permission_denied`: a denial ends the turn, including `Esc` at a permission prompt"); that it
  does is not recorded. The line is the same harness line, `rowSource` `harness`, its text beginning
  `[Request interrupted by user`.
- **The closing line names a message that has no line in the file, and the transcript is over 4 MiB: 2 of 25** (4 of 25
  have no such line; the other 2 were under 4 MiB and came out right). This is an Esc before the reply wrote anything.
  In a long session every such Esc says that a call may be missing.

The sentence errs on the safe side, so nothing is lost by it. It is still a false statement, kept for good, on an
everyday key, and it makes "may be missing" worth nothing where it is true. `calls_read` `partial` says the same.

Fix (tried; all 25 turns then read `whole` with the same calls, and the 16 tests of `tests/hooks/interrupt.test.ts`
stay green):

```ts
// closing: the harness line, with or without the id
const closing = turn.filter((r) => r['type'] === 'user' && (text(r['interruptedMessageId']) !== null
  || blocksOf(r).some((b) => b['type'] === 'text' && String(b['text']).startsWith('[Request interrupted by user')))).at(-1)
const target = text(closing?.['interruptedMessageId']) ?? messageOf(turn.filter((r) => callsIn(r).length > 0).at(-1) ?? {})
// a message named but absent stands nowhere: another message's line in what was read shows it was not cut off
const startSeen = fromStart || rows.slice(0, first === -1 ? rows.length : first).some((r) => r['type'] === 'assistant')
```

Also require `rowSource` `harness` in the second half of `closing`: every such line since 2.1.332 has it, and a
developer could type the words. Where the closing line is there and only the message's beginning is cut off, the words
must fit too, for example "What was read of Claude Code's transcript did not show the whole of the turn's end". Add a
test for each case and a mutant row for each.

**Provenance for both.** The committed fixture holds neither shape, and the brief forbids writing one by hand as if it
were recorded. Either name the test rows a model, as the batch test does, or let the coordinator take the lines of the
two turns of 2026-12-24 (15:12 and 18:56 UTC, this project's own sessions) out of the transcripts and mask them. The
second is better: it would also replace the hand-written batch.

## Notes (not blocking)

3. **"No recording holds a parallel batch cut by an Esc" can now be narrowed**: the hook's payloads are not recorded,
   but the client's transcript of such turns exists, and the rule holds on it. This touches D1818's comment, the fence,
   the header of `tests/hooks/interrupt.test.ts` and the comment in `journal-capture.feature`.
4. **Two interrupts under one prompt id** (the hand-over's third questioned choice): 0 of the 25 turns. If it did
   happen, the first closing line would still be the one read until the second landed. No change asked.
5. The upgrade's window (round 1, note 4) is now in the changelog and put to the owner.

## Round 1's findings

| # | State | How checked |
| --- | --- | --- |
| 1 the red continuity scenario | fixed: the pin is out | the whole shard run, green |
| 2 a false "No call was stopped with it." | fixed, more strictly than proposed, and rightly: a call's result does stand before the next call's line of the same message | read; the new test; two mutant rows red. The strictness costs nothing in the 25 real turns |
| 3 `stopped_calls` | fixed | the new test with six calls; mutant red |
| 4 to 8 | done or said; the worker's lane has no test, as the hand-over says | read; tests run |

## The attack's findings

| # | State now |
| --- | --- |
| 1 which calls | the choice of calls is right on all 25 real turns; the wording is not (finding 1) |
| 2 the line not staged; 4 nothing waits | built; mutants red |
| 3 a failed write | built; tests green, mutants red |
| 5 the unreadable version | built; the six rows of the install scenario green, three mutants red |
| 6 a second delivery | built, by lane and prompt id; three mutants red |
| 7 the scrub list | the three fixture files equal the coordinator's, byte for byte |
| 8, 9 the wait | bounded, and the size is looked at before each read; spent for nothing in finding 2's cases |
| 10 no `prompt_id`; 12 to 14 | built or said |
| 11 `reason` | in the turn's line only; finding 2's first case is the one it speaks of |

## Boundaries

| Door | Far side | Provenance of the input |
| --- | --- | --- |
| the `Interrupt` payload | Claude Code 2.1.358 | recorded |
| the transcript's lines | Claude Code | recorded for a single call and a reply; the batch's rows are hand-written; mine are the client's own, not committed |
| when the lines reach the file | Claude Code | not recorded; a prefix, said so |
| the event at a permission prompt | Claude Code | the hooks reference only |
| `claude --version` | Claude Code | the existing stand-in |

## What each rung caught

- **Census (far side)**: every main-agent `[Request interrupted by user` line in this machine's Claude Code transcripts,
  read by the unit's reader, and the 25 turns run through the hook and the drain at each file's real size, text masked,
  marks kept. Findings 1 and 2. No client was driven.
- **Mutation**: the unit's 24 rows with `--all`: 24 red. The table's other rows: not run.
- **Executing the built thing**: the hook from source, as above. The built package: not run. Install and doctor by hand:
  not run again (round 1 did, and that code has not changed since).
- **Tests**: `tests/hooks/interrupt.test.ts`, `tests/mutation-table-guard.test.ts` and the shard
  `journal-workflow-continuity`: 123 of 123. The shards `journal-capture`, `journal-install`, `journal-clients`: 231 of
  231. 49 files that name a changed function or string: 1186 of 1187; the red one is `codex-turns` under a locked store,
  which needs `dist` ("run npm run build first"), as in round 1. Seven more shards (forks, legs, orchestration,
  workflow-briefs, workflows, workers, workflow-reading) and three design files: 447 of 447. No full suite.
- Typecheck, lint, release-scan clean. Docket lint with the corpus: 149, the five beyond the base being D1817 to D1821's
  `[I]` marks.

Counts for the new bindings: hollow 0, half-lit 1 (the late file, as the builder says), vacuous 0, narrowed 1 (the batch
test's model leaves out a value the client writes), unlit 0, absent 3 (findings 1 and 2, the worker's lane), mirror 1 (as
the builder says).

Scope: only the brief's files and what follows from them; none of u22's four files. Nothing of the owner's was decided.
Nothing private in a committed file.
