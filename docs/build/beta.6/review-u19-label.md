# Review, round 1: u19-label

Branch `b6/u19-label` at `4776e65`, merge base `ea1f298`.

VERDICT: MERGEABLE WITH NOTES

The label is built as ruled, in the three places section C3 names and nowhere else, and selection still reads the
two-valued kind. Six notes, none blocking. N1 is for the owner. N2 to N5 are cheap to fix.

## Findings

### N1. The packet after a `/clear` now contradicts its own heading, and the hand-over tells the owner only half of it

`src/checkpoints.ts:747`, `:771`, `:803`; `src/record-guidance.ts:22`; hand-over, "For the owner".

Reproduction (probe: `buildClearPacket` over a store with one live pointer of kind "decision", one turn, no
bookmark, with the record line the session-start hook passes):

```
Resume pointer (decision), 3 minutes old (id 95ea...): ruling: keep the header row
Since the chapter summary: 1 entry, 1 of them your turns. ...
A chapter summary or bookmark here is the plan to resume. A record tells you what was said and planned. ...
```

- Before this unit the first line said "Chapter summary", so the record line covered it. Now nothing in the packet
  carries the name that line calls the plan to resume. Its purpose (comment above `PACKET_RECORD_LINE`: not to
  disown the chapter the agent is told to resume from) is lost for a pointer with a kind of its own, "plan" included.
- The code is right to leave it: the brief gives `PACKET_RECORD_LINE` to a later unit and limits the label to the
  opening line. The hand-over lists the "Since the chapter summary" line, but not the record line.
- Fix: add the record line to "For the owner" and to the brief of the unit that rewrites it. Recommendation: that
  unit words it for whatever the packet opens with, e.g. "The resume pointer or bookmark here is the plan to resume."

### N2. A kind of blanks only is printed as an empty label

`src/references.ts:265-267`. `pointerLabel({ kind: '   ' })` gives `resume pointer (   )`. D1789 says a kind "empty
once cleaned" is no kind; a reader would expect blanks to count as empty.
Fix: `.trim()` after the `replace`, and one expectation in `tests/pointer-label.test.ts`. It also turns
`resume pointer ( chapter)` into "chapter summary".

### N3. A label is computed that nothing reads

`src/checkpoints.ts:947`. `selfLines` passes `label: pointerLabel(p.metadata)` to `summarizeLanes`, but
`otherLanesLine` (`:958`) prints `pointerKindWords(l.newestKind)`. Hand mutation: the argument removed, 59 of 59 green
in `tests/session-registry.test.ts` and `tests/pointer-label.test.ts`. It reads as if the fresh start used the label,
which D1789 says it does not.
Fix: remove it. `label` is optional and falls back.

### N4. Two comments are no longer true

- `src/checkpoints.ts:85`: `checkpointKindLabel` is "the label status and the packet print for a kind". Status and the
  packet's opening line now print `pointerLabel`; this one serves the "Since the ..." line and the stop hook's request.
- `src/core/types.ts:180`: "every other pointer is a chapter summary". True of what is selected, not of the name.

### N5. The measured worst case is not the worst case

Hand-over, "Packet worst case", and `tests/packet-worst-case.test.ts:36`. The cut is 32 code points; the packet is
measured in UTF-16 units (`packet.length`). 32 characters outside the basic plane make the opening 81 units, not 49:
66 more than "Chapter summary", not 34. By arithmetic, not run in that test: 7799 and 9299, still under 10000, so
nothing overflows.
Fix: use an astral character in the test's second case, or correct the hand-over's figure.

### N6. The skill's restart sentence is true for a new session, not for every restart, and no test holds it

`src/server/instructions.ts:227-229`. For a session resumed under its own id, D1776 gives the place to that session's
own newest pointer before a newer one of the same lane. "Your lane's newest live pointer" is then wrong. README says
it in full. The builder used the brief's own words, and the skill has no byte limit.
Fix: "your own session's newest live pointer, else your lane's, that is not a bookmark ...".
Hand mutation: the old words "your own chapter" put back, 70 of 70 green in the instructions-drift, pointer-label,
feature-guards and agent-surface files. The hand-over says so. The behaviour itself is held by D1776's tests.

## Against the brief and the ruling

- Ruled words: "chapter summary" for "chapter" or no kind, "bookmark", else "resume pointer (decision)" cut to 32: as
  ruled. The packet's opening line uses the same label, with a capital first letter.
- F1, F2, F14: `checkpointKindOf`, `newestLive`, `newestCheckpoint`, the seat's `ownPointers`, the handoff form and
  the lift of D275 are unchanged in the diff.
- The card is unchanged: `instructions-drift` compares it byte for byte. The builder is right that the restart sentence
  is in the reference skill's body, not in the card; the brief's premise was wrong.
- Skill and install block carry the one sentence. No fixture under `tests/fixtures/installs` holds either text.
- D1788 is `[V]` with the citation asked for; `amends D158`, touches D372 and D1712. D1789 is `[I]`.
- Nothing decided that was the owner's: removing format characters, code points, and a non-text kind as no kind are
  marked `[I]` in D1789.
- Nothing outside the brief touched. Nothing private in the diff.

## Boundary inventory

| Door | Far side | Input's provenance |
|---|---|---|
| `treecontext_status` | the agent | scenario: entries written through the real MCP tool, a self registered by the real SessionStart hook. Unit test: hand-written rows, registry's own writer |
| status's block of other lanes | the agent | hand-written rows, two seeded registrations |
| packet after `/clear` | the agent, through Claude Code | scenario: tool-written entries, hooks run with the harness's hand-written payloads. Worst case: a recorded 2.1.327 session |
| a kind from an imported file | another developer's file | hand-written strings, no import run. An imported row's `next_session` stays among the claims, so it is no live pointer by the ordinary road (read, not run) |

Domain of "every live pointer": status's own query; both of its shapes (own lane, scope "all") go through one map.

## Rungs

- Far-side census: not run. No client record holds a pointer's kind; the word is the writer's own.
- Mutation, the unit's rows: 7 of 7 RED, 5 controls green (`--all`, by name).
- Mutation, by hand:

| Mutation | Result |
|---|---|
| the seat takes only what is labelled "chapter summary" | RED, status scenario |
| the packet's chapter chosen by the label | RED, packet scenario |
| a lane's newest label not updated | RED, `session-registry` |
| the cut in UTF-16 units | RED, `pointer-label` |
| the skill's new sentence removed | RED, `pointer-label` |
| the label argument in `selfLines` removed | SURVIVOR (N3) |
| the old restart sentence | SURVIVOR (N6) |

  The first two are worth rows in `tests/mutants/u19-label.json`: they hold "only the label changes".
- Executing the built thing: a probe of the packet, a fresh start's lines and 12 odd kind words. The built CLI in a
  live client: not run.

## Stale mutant rows

A script counted each row's find text at the base and at HEAD: 1283 edits, none changed count except the unit's own 7.
13 do not match exactly once now and did not before; those are u21's.

## Tests run, all green

- 14 files (`pointer-label`, `packet-worst-case`, `session-registry`, `packet-runs`, `checkpoint-cap`,
  `release-notes-words`, `feature-guards`, `instructions-drift`, `installer`, `field-check`, `workflow-brief-packet`,
  `background-subagent`, `session-start-chain`, `send-back-opening`): 517.
- Shards `journal-reorientation`, `-handoff`, `-agent-surface`, `-install`, `-orchestration`, `-recall`: 307.
- `newest-plan-seat`, `session-start-outage`, `packet-client-envelope-turns`, `workflow-handoff`,
  `developer-turn-forgery`, `flat-store`, `flat-store-server`, `echo-heal`, `doctor-interpreter`,
  `uninstall-skill-folder`, `claude-config-dir`, `install-beside-developer-hooks`: 303.
- Shards `journal-forks`, `-workers`, `-workflow-continuity`, `-workflow-reading`, `-workflows`: 343.
- Typecheck, lint, release-scan: clean. Docket lint: 79 findings at the base, 80 now, the new one D1789's `[inferred]`.
- Full suite: not run (the coordinator's).

## Counts

hollow 0 / half-lit 0 / vacuous 0 / narrowed 1 (as the builder says: one plain kind word in each scenario) / unlit 1
(the restart sentence, N6) / absent 0 / mirror 0.

Worktree clean, HEAD unchanged; probe files deleted.
