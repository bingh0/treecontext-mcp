# Review of u23-interrupt (round 3)

Branch `b6/u23-interrupt` at e41ca6e, against `beta.6/scoping`; the second fix round is bc22c92 and e41ca6e. Reviewed in
the builder's worktree. One probe file and one trial edit removed, tree clean, HEAD unchanged.

VERDICT: MERGEABLE WITH NOTES

Both findings of round 2 are fixed, and the code as built was run over the 25 real turns, which the fixer had not done.
24 read true, among them all 15 from a client at or above the floor (2.1.335). The other is below it and never reaches
the hook. No new defect found.

## The real turns

Every main-agent `[Request interrupted by user` line in Claude Code's transcripts on this machine: 25 turns, clients
2.1.330 to 2.1.358, the same number as in round 2. Each was run through the installed hook command from source and the
drain, the transcript at its real size up to the closing line, text masked and marks kept. For a call of the last message
with an ordinary result I first fired a `PostToolUse`, as the client would have. The event itself is the recorded
one with the session, prompt and paths changed. Then it was delivered again, with the whole file as it later grew.

- **24 of 25**: `calls_read` `whole`, the calls equal to an independent reading of the message, no false sentence, 0.17 to
  0.24 s, no gap record.
- **All five `stopped_before_run` calls** now read "The turn was interrupted before this call ran", and "Stopped before
  it ran" in the line. The one `stopped_during_run` beside three of them reads "while this call was running".
- **The 25th** is a 2.1.330 turn whose closing line has neither `interruptedMessageId` nor `rowSource`: the line still
  says that the turn's end was not shown, after the full wait. 2.1.330 is below the floor (2.1.335) and never sends the
  event; every closing line from 2.1.332 on has `rowSource` `harness`. No change asked.
- **The second delivery** added nothing and changed nothing in all 25.
- **The two turns** over 4 MiB whose closing line names a message with no line read `whole`, "No call was stopped with it."
- **300 prefixes** cut before the closing line: none claimed the end. **1,492 tails** starting inside or near those turns:
  none said `whole` with other calls than the full reading.

## Round 2's findings

| # | State | How checked |
| --- | --- | --- |
| 1 a call that never ran | fixed: ending `before`, its words, its group, in `stopped_calls`; D1818, README, hooks page, changelog | real turns; three mutant rows red |
| 2 an end that was read, denied and waited for | fixed: the closing line with or without the id, `closed` beside `whole`, the wait ends at `closed` | real turns and times; seven mutant rows red |
| 3 the batch's provenance | fixed in D1818's comment, the fence, the scenario, the fixtures' README, the test header | read |
| 4, 5 | nothing asked | |

The fixer's two departures from my predecessor's trial are both right. An assistant line counts only before the closing
line, so a later turn's line proves nothing. With no id and no call seen, the message is the turn's last assistant
message, so a tail holding only its text is not called whole. Round 1's three findings stay fixed (the four shards,
their mutant rows).

## The attack's findings

| # | State now |
| --- | --- |
| 1 which calls, and their words | built; right on the real turns, two parallel batches of 2.1.358 among them |
| 2 the line not staged; 4 nothing waits | built; mutants red |
| 3 a failed write | built; two tests green, mutants red |
| 5 the unreadable version | built; six rows of the install scenario green, mutants red; put to the owner |
| 6 a second delivery | built, by lane and prompt id; mutants red; 25 of 25 real turns |
| 7 the scrub list | the three fixture files equal the coordinator's, byte for byte; release-scan clean |
| 8, 9 the wait | bounded, the size looked at before each read, ended by the closing line |
| 10 no `prompt_id`; 12 to 14 | built or said |
| 11 `reason` | in the turn's line only; the hand-over asks for the recording that settles it |

## Notes (not blocking)

1. **The closing line's words are bound by no test** (src/interrupted-turn.ts, `closes`). With the
   `startsWith('[Request interrupted by user')` condition taken out, so that any text line of the client's own closes the
   turn, all 19 tests stay green. In the transcripts here all 23 main-agent `user` lines with `rowSource` `harness` and a
   text block are closing lines, so nothing is wrong today. It matters if the client starts to write other such lines:
   the hook would stop waiting too early and claim the whole. Fix, a few lines: a harness text line with other words
   in "a closing line that names no message", expecting `closed` false, and a mutant row.
2. **The ticket-door worker's lane** still has no test, as the hand-over says; round 1 ran it by hand and it was right.
3. **"Whether it had started is not known" for a declined `Write` or `AskUserQuestion`** is what the client's marks allow.
   The recording the hand-over asks for (a call declined at its prompt) may let it say more, by `reason`.
4. **For the merge**: the branch merges with `beta.6/scoping` without a conflict. With `b6/u22-windows-identity`, not yet
   merged, `features/DESIGN.md` and `features/DOCKET.md` conflict.
5. **The owner's question 8** (the `claude` on PATH is not always the client in use) is a real hole in D1821's floor and is
   rightly put to him, not built.

## Boundaries

| Door | Far side | Provenance of the input |
| --- | --- | --- |
| the `Interrupt` payload | Claude Code 2.1.358 | recorded |
| the transcript's lines | Claude Code | recorded for a single call and a reply; the other shapes hand-written and named a model; mine are the client's own, not committed |
| when the lines reach the file | Claude Code | not recorded; a prefix, said so |
| the event at a permission prompt | Claude Code | the hooks reference only |
| `claude --version` | Claude Code | the existing stand-in |

## What each rung caught

- **Census (far side)**: the real turns above. Nothing wrong. No client was driven, so whether `Interrupt` fires for each of
  those turns is not shown by this.
- **Mutation**: the unit's 34 rows with `--all`: 34 red. One hand mutation: survived (note 1). The table's other rows: not
  run.
- **Executing the built thing**: the hook from source, as above. The built package: not run. Install and doctor by hand:
  not run again (round 1 did; that code has not changed since).
- **Tests**: `tests/hooks/interrupt.test.ts`, `tests/mutation-table-guard.test.ts` and the four shards (`journal-capture`,
  `journal-install`, `journal-clients`, `journal-workflow-continuity`): 357 of 357. 21 more files, those that name a
  changed function or string and the shard `journal-workflows`: 712 of 713; the red one is `codex-turns` under a locked
  store, which needs `dist` ("run npm run build first"), as in rounds 1 and 2. No full suite.
- Typecheck, lint, release-scan clean. Docket lint with the corpus: 149, the five of this unit being D1817 to D1821's
  `[I]` marks.

Counts for the new bindings: hollow 0, half-lit 1 (the late file, as the builder says), vacuous 0, narrowed 0, unlit 1
(note 1), absent 1 (the worker's lane), mirror 1 (as the builder says).

Scope: only the brief's files and what follows from them; none of u22's four files. Nothing of the owner's was decided.
Nothing private in a committed file.
