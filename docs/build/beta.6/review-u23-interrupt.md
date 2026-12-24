# Review of u23-interrupt (round 1)

Branch `b6/u23-interrupt` at b6d7f8c, against `beta.6/scoping`. Reviewed in the builder's worktree; probe files and one
trial edit removed, tree clean, HEAD unchanged.

VERDICT: FIX FIRST

The design holds and the attack's findings are built, two of them with a hole. Three things to fix, all small: a red
scenario, a false "No call was stopped with it.", and a stored list that calls a refused call stopped.

## FIX FIRST

### 1. A charter scenario is red: `journal-workflow-continuity`

"install wires the client's session-end event and its failure event" fails:
`expected '2.1.358' to be '2.1.328'`, tests/journal/steps/journal-workflow-continuity.steps.ts:448. The step pins the
event list's `version`, which this unit moved in `tests/fixtures/claude-code-hooks/events.json`. The hand-over does not
name this shard as run; it is the third reader of `readEventList` (tests/journal/event-list.ts).

Reproduce: `npx vitest run tests/journal/shards/journal-workflow-continuity.test.ts -t "install wires the client's session-end event"`.

Fix: move the pin to `2.1.358`, or better, drop the literal: the scenario compares with "the client's list", and the
list's own test holds its facts. Then run that shard.

### 2. The line can say "No call was stopped with it." when one was, and that call is lost with no trace

src/interrupted-turn.ts:106-108. `startSeen` is true when ANY text-only `user` line of the turn is in the tail, wherever
it stands. It is meant to be the turn's prompt, before the message. The client also writes such lines after a call: the
transcripts of this project on this machine hold 225 `isMeta` text lines with a `promptId` after a call's message. When
more than 4 MiB follows the call's line (a parallel sibling that returned images, say) and one of these lines is in the
window, the message is outside it, `first` is -1, and the read is still `whole`.

Run through the hook and the drain: calls A and B in one message, A's result line 4.3 MiB, a meta text line, B's
`stopped_during_run` line, the closing line. The journal holds A, no entry for B, no gap record, and the line
"No call was stopped with it." with `calls_read` `whole`. This is limit 6 of the design, which asked for the "may be
missing" sentence here; the unit test covers the tail without such a line only. Provenance: the row's shape is seen in
real transcripts, its place in a batch cut by an Esc is my model. The largest distance I measured there was 0.1 MiB, so
it is rare; the statement is false and permanent when it happens.

Fix (tried: the new case goes green and the 13 tests of `tests/hooks/interrupt.test.ts` stay green):

```ts
const startSeen = fromStart
  || (first > 0 && rows.slice(0, first).some((r) => r['type'] === 'assistant'
    || (r['type'] === 'user' && resultsIn(r).length === 0 && text(r['interruptedMessageId']) === null)))
```

Add the case to "a tail that may begin inside the interrupted message", a mutant row, and the 4 MiB bound to the
README's list of what is not covered.

### 3. `stopped_calls` on the line's row lists calls the interrupt did not stop

src/hooks/interrupt.ts:122 stores the id of every call the line names. In a run through the installed hook with a batch
of four (A finished and captured, B running, C refused by a rule, D refused for its input), the text is right and the
metadata says `"stopped_calls": ["B","C","D"]`. The attack's finding 1: name as stopped "only the calls that were
stopped". The text does; the stored field, which an agent also reads, says the opposite of it for C, for good.

Fix: keep only the endings the code itself calls stopped (`running`, `stopped`, `none`; the comment on `GROUPS`), or
store each id with its ending under a name that claims nothing (`calls`). Assert it in a test with a refused call, and
add a mutant row.

## Notes (not blocking)

4. **An Esc in the upgrade's window leaves capture debt for good.** Store at schema 54, this build's hook: the line
   becomes a `[capture gap]` row and `DEAD_LETTER_SQL` counts 1 (run). D1819's own reason for a new kind is that a gap
   row warns for good and Esc is an everyday key. The hand-over names the gap row, not this cost. It lasts from the
   package's upgrade until a server of the new build opens the store. Say it under "For the owner" and in the changelog.
5. **A late second delivery leaves the entry and the line apart.** After a partial first read the entry says "whether
   this call had started is not known" and the completed line says "Stopped while running". Named in the hand-over;
   brief item 5 says "contradicts nothing". One is vaguer than the other, not opposed to it, so I accept it. D1819 or
   D1818 should say it.
6. **D1818's last clause has no binding on Claude Code**: a result that lands later resolves the entry. It holds (run
   with a late `PostToolUse` for call B: `resolved_by` set, both rows kept). A few lines in `interrupt.test.ts`
   would hold it.
7. **A sibling captured more than 24 hours before the Esc** is journaled twice, the second time as "its own event had
   not reached the journal" (run, with the staging purge moved forward). The batch account has the same limit, and a
   batch that long is very unlikely. No change asked.
8. **A ticket-door worker and a subagent payload**, "absent" in the hand-over: both run here and right. The worker's line
   and call land in its lane, the worker stays live, a second delivery adds nothing. A payload with an `agent_id` gives
   one line in that lane and reads no transcript.

## The attack's findings, one by one

| # | Built | How checked |
| --- | --- | --- |
| 1 which calls | yes, but for findings 2 and 3 above | batch of four through hook and drain; the finished one kept as its own event gave it |
| 2 the line not staged | yes | code; the killed-hook test; mutant red |
| 3 a failed write | yes | read-only store and refused row (tests); a lock taken during the wait: exit 0 after 7.1 s, one record with the call's id and input, the line still says a call may be missing |
| 4 nothing waits | yes | killed-hook test; mutant red |
| 5 unreadable version | yes, install says it | CLI run with no `claude` on PATH |
| 6 second delivery | yes, by lane and prompt id | tests; worker's lane run by me |
| 7 scrub list | yes | the three files equal the coordinator's, byte for byte; no home path or name; release-scan clean |
| 8 to 14 | done or said | size read before each read; no `prompt_id`; rewritten input (README); fork pre-step; the two shapes (D1819). `reason` is in the turn's line, not in the call's |

Install, run by hand in a sandbox home over settings the base build wrote (with comments and a developer's own
`Interrupt` hook): one entry added and nothing else changed; a second install byte for byte the same; at 2.1.334 the
entry is taken out and the file equals the base build's; with no `claude` it is left; uninstall leaves the developer's
two hooks. Doctor said the right thing in each case. Codex's block is unchanged.

## Boundaries

| Door | Far side | Provenance of the input |
| --- | --- | --- |
| the `Interrupt` payload, the transcript's lines | Claude Code 2.1.358 | recorded |
| when the lines reach the file | Claude Code | not recorded; a prefix, said so |
| a batch cut by an Esc; the denial kinds | Claude Code | hand-written rows, named a model; string table |
| `claude --version` | Claude Code | the existing stand-in |
| the warning dialog of an old client | Claude Code | the hooks reference |
| "every event the client has" | Claude Code | the reference's table and a recording with all 35 registered |

## What each rung caught

- **Census (far side)**: the scenario runs the census's classifier over the recorded transcript: one call, stored. No
  client was driven by me.
- **Mutation**: the unit's 21 rows run again with `--all`: 21 red. `--changed beta.6/scoping` selects 794 rows; 249 ran red
  before my time limit ended the run (the row it broke off in has a green target, run alone). The rest: not run.
- **Executing the built thing**: the probes above, from source. The built package: not run.
- **Tests**: `tests/mutation-table-guard.test.ts` green. 60 files that name a changed function or string: 1285 of 1286;
  the one red, `codex-turns` under a locked store, needs `dist`, which the worktree has not, and passes in the main
  checkout. 19 shard and design files that read the changed doors: 840 of 841, the red one being finding 1. 9 more
  shard and design files: 249 of 249. Typecheck, lint, release-scan clean.
- **Docket lint with the corpus**: 144 on the base, 149 here, the five being D1817 to D1821's `[I]` marks.

Counts for the new bindings: hollow 0, half-lit 1 (the late file, as the builder says), vacuous 0, narrowed 1 (the tail
test, finding 2), unlit 0, absent 3 (findings 2 and 3, note 6), mirror 1 (as the builder says), and one existing
scenario broken (finding 1).

Scope: only the brief's files and what follows from them; none of u22's four files. Nothing of the owner's was decided:
the unreadable version, D400's trigger and the partial reply are put to him. D1816 matches the ruling.

A note for the coordinator: during one run the real-home guard reported `stores/p4-6d458c`. Its log names a session of
another project's scratch directory, not this suite.
