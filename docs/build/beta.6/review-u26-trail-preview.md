# Review of u26-trail-preview (round 1)

Branch `b6/u26-trail-preview` at 44c74a0, base 08f8077, against `beta.6/scoping`. Reviewed in the builder's worktree;
one probe test and the mutations removed, tree clean, HEAD unchanged.

VERDICT: MERGEABLE WITH NOTES

The ruled behaviour is built and holds on real data. On a copy of this project's own store, read through the real
server over stdio by the unit's build and by the base, 124 lanes and 14926 entries were compared: 220 entries differ,
all of them hand-back calls. No report was cut wrongly. Every failure I found leaves the call whole, as before the
unit. Notes 1 and 3 are cheap and plainly right; I would fix them before the merge.

## Notes

### 1. A report with an emoji at the cut of the preview is given twice

`src/trail-preview.ts:96`, the last line of `rowHandedBack`. The capture cuts the input's preview at 500 UTF-16 units
(`TOOL_INPUT_PREVIEW_CAP`). Where that cut falls inside a character of two units (most emoji), the composed text holds
half a character, and SQLite stores it as U+FFFD. The lane read composes the row again in memory, where the half is
still a half, so the two texts differ and the call stays whole beside its summary.

Reproduced through the recorded hooks and the server: `agent-foreground-interrupted-clear-2`, the word replaced by a
report of 4002 units with an emoji at offset 490 (the input opens with `message:` and a line break, 9 units). Summary
equal to the report, call whole (4693). The same emoji at offset 100: a preview. In the real store: 0 of 220.

Fix (tried, the case goes to a preview): compare the text as it is stored,
`composeToolEntry(...).content.toWellFormed() === content` (or a round trip through UTF-8). Add the case to
`rowHandedBack`'s tests and a mutant row. The same cut exists for a structured reply.

### 2. The store already has a meaning of "the same text", and the unit uses another without saying so

`D1362` and `D1765` compare a first stop's words with the hand-back's "as the store tells two texts apart", which
ignores white space. When the two differ in spacing only, they keep the first stop's row as the one summary. `D1836`
compares character for character. So in the one case where the store itself says "same report", the lane read gives it
twice. Reproduced: `agent-alone-across-clear`, the first stop's report with doubled line breaks, the hand-back's with
single ones: one summary (4045), the call whole (4691).

This is rare and the strict test is safe. It is still a choice of meaning that the owner has not been shown: neither
`D1836`'s list of doubts nor item 1 of "For the owner" names it. Fix: one clause in `D1836` and one sentence in item 1.
I would keep the strict comparison.

### 3. The changelog promises more than is built

- "Now the report comes whole once": a report of up to about 490 characters is still in both entries. `D1837` and the
  hand-over say so, the changelog does not. In the real store: 7 of 238 reply calls.
- "an export by id always returns the whole entry": not for a call whose text names treecontext's own store files or a
  shielded reply. `D1624` holds its text back on every read but the whole export. That is older than this unit; the
  word "always" is new. In the real store: 1 of 238 reply calls comes back by its id without its full copy. `D1835`
  says the same ("the same row read by its id is whole").

Fix: "a report too short to have a preview is in both entries, as before", and "as before" in place of "always".

### 4. What an agent is told still says "whole trail"

`src/server/instructions.ts:189` (the reference skill install writes): "A subagent's whole trail: treecontext_export
with writer". The tool's `writer` description says nothing of the preview. The hand-over gives a reason for
`server.ts` only; `instructions.ts` was nobody's file in this batch. The line in the reply explains itself, so nothing
breaks. For the gate: a clause here, or a later unit that owns the text.

### 5. The library's read changed too, and only the source says so

`FlatStore.writerTrail` is public. A program that reads a lane through the library now gets the preview, with no way to
ask for the row whole in that read. The brief says "the writer-trail read's alone (`treecontext_export` with
`writer`)" and both are one function, so this is within it. The changelog names only the tool. One clause is enough.

## Ruled words against the build

| Ruled | Built | Held by |
|---|---|---|
| the lane gives its report once | yes, except notes 1 and 2 and a report too short for a preview | scenarios 1 and 3; real store |
| the hand-back call is a preview | yes, both reply tools | scenarios 1 and 3, mutants 5 and 12 |
| with its full length and id | yes; the report's length and the summary's id are added (`D1837`) | mutants 6 and 7; 220 of 220 lines followed |
| only when the summary holds the same report | yes, and narrower: only when that summary is in the same reply | scenario 2, mutants 1, 2, 3, 10, 11, 13 |
| every other tool output whole | yes | mutant 4; 14706 other entries equal to the base's |
| an export by id whole | yes, but for note 3 | mutant 8; 220 of 220 |
| cap and `omitted` unchanged | yes | my H1 and H2; ids, counts and note equal to the base's in 124 lanes |
| nothing stored changes | yes | the test's row count and byte sum; no write in the path |

The first scenario is the coordinator's, word for word.

## Choices for the gate

Nothing was decided in silence except note 2. The builder names 1 to 3 as the owner's; I add the rest.

1. **Same report means the same characters** (`D1836`). See note 2 for the store's other meaning.
2. **The summary must be in the same reply** (`D1836`). It narrows `D1835`, which is `[V]` and says "where the lane's
   summary holds the same report". When a cap cuts between an older summary and the call, the call comes whole. I agree
   with it: the alternative is a pointer and no report. If accepted, the owner should accept it as a narrowing.
3. **The words of the line** (`D1837`).
4. **The accepted note's test is not used** ("a summary created at or after the call", C5, which the brief says to
   build). The builder is right. In the real store 219 of 220 previews name a later summary and 1 an earlier one, which
   the note's test would have given twice.
5. **A call the client refused reads the same way** as one it took, if it carried the same report.
6. **A row from an import or a merge is never cut**, though a merge's copy holds the same two texts. The reason given
   is "any doubt"; here there is none. Harmless.
7. **The composer moved** into `src/hooks/tool-entry.ts`, a file the brief does not name. Every line is unchanged, and
   the reason holds: mutant 14 shows a program using the library losing its input otherwise.

## The ladder

**Boundary inventory.** One door out: `writerTrail`, read by `treecontext_export` with `writer`. The far side is the
agent that reads the reply. The foreign party behind the stored text is Claude Code: its hand-back event, its
structured reply, its stop. Inputs: one recording used as recorded (531 characters), the others recordings with the
model's words replaced, two hand-written events, all said where they are. "Every reply call carries its report and
nothing beside it" is counted against the recordings (86 or more), not assumed.

**Far side first.**
- The real server over stdio, a copy of the real store (SQLite backup from a read-only connection), counts only:
  238 reply calls in 124 lanes, 220 previews (208 hand-backs, 12 structured). For each, the call named in the line was
  made: the length, the report's length and the summary all agree. A check that does not use the composer (the
  summary's words stand in the stored row between Input and Output) agrees 220 of 220.
- The 18 left whole: 7 too short, 4 in a lane with no summary, 6 beside a summary of other words, 1 held back by
  `D1624`. None is a report that should have been cut.
- The newest two entries: 96 of 124 lanes changed, 1049838 characters to 570269.
- Cost: the rule took 14 to 31 ms on a role's trail of 10000 entries, in a read of 0.5 to 1 s.

**Mutation.** The unit's 14 rows and the re-aimed `fx20` row, by name with `--all`: 15 RED, controls green. Mine, all
RED: the total without the previewed call (H1), one row more than the cap (H2), an uncaptured row counted (H3), the
oldest summary named (H4), the wrong length for the report (H5), the wrong entry named (H6), a role's trail left whole
(H7), the call whole with the line added (H8). H1, H2 and H7 have no row in the unit's file and are worth adding.

**Execution.** Odd texts through the recorded hooks: closing line breaks, an opening line break, Windows line ends and
an emoji away from the cut all give a preview; note 1 does not.

**Not run.** The full suite. The shards `journal-workflow-continuity` and `journal-workflow-briefs`. `journal-workflows`
but for its two scenarios that read a lane (a wider filter passed my 10-minute limit with no result). Windows and macOS.
A ticket-door worker that replies through `StructuredOutput`: no test, not said in the hand-over; the strict comparison
leaves such a call whole unless the texts are equal.

**Counts.** hollow 0 / half-lit 1 (the ticket-door worker) / vacuous 1 (scenario 2, green at the base, held by mutant
3) / narrowed 1 (16000 characters is a derived size) / unlit 1 (note 1) / absent 0 / mirror 1 (the expected line is
written again in the steps).

## Tests run

One command at a time, machine load 19 to 70.

- `trail-preview` 24, `mutation-table-guard` 1; `import-graph-cycles`, `forks-guards`, `handback-cut-boundary`,
  `compose-tool-text`, `hook-imports`, `feature-guards`, `release-notes-words`: 157.
- 23 files that name a changed function or read a lane (`agent-tool-handback-return`, `hooks`, `echo-heal`,
  `session-registry`, `worker-lane-dedup`, `background-subagent` among them): 499. Eight workflow and doctor files: 240.
- Shards: `journal-workflow-reading` 52 of 53 in two halves (the last matches neither filter); `journal-legs`,
  `journal-clients` and `tool-event-fidelity` 141; `journal-workers` and `journal-handoff` 103; `journal-orchestration`
  70; `journal-capture` and `journal-runs` 81; `journal-workflows` 2.
- Typecheck, lint, release-scan: clean. Docket lint with the corpus: 146, the two new ones being the `[I]` marks.

No failure in any completed run. `import-graph-cycles`, `forks-guards` and `handback-cut-boundary` name what the unit
moved and are not in the hand-over's list; they pass.

Trial merge with `beta.6/scoping`: conflicts in `CHANGELOG.md`, `features/DESIGN.md` and `features/DOCKET.md` only, as
the hand-over says.
