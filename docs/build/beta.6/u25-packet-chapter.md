# u25-packet-chapter: a session's packet keeps its own chapter when another session retired it

Branch `b6/u25-packet-chapter`, from `beta.6/scoping` at 08f8077. Brief: `docs/build/beta.6/batch8/u25-packet-chapter.md`.
Docket D1830 (`[V]`, the owner's ruling of 2026-12-02), D1831 to D1833 (`[I]`). D1834 is not used. Two builders: the
first was stopped by a usage limit with the work uncommitted; the second reviewed the tree, changed what is listed
below, proved it and wrote this.

## What was built

- `src/checkpoints.ts:336` `newestOwn(db, chain, kind)`: the chain's newest pointer of a kind that is live, or that
  only entries of sessions outside the chain retired, with the id of the entry that retired it last. Read by the
  packet after a `/clear` alone (`buildClearPacket`). `newestLive` is unchanged; a fresh start, status and the
  search do not read `newestOwn`.
- `src/checkpoints.ts:678` `replacedByLine`: the line after the chapter's or bookmark's own line, ahead of its
  "referenced by" line:
  `  replaced in the lane's list by: chapter summary <id>, main, 60 minutes old: "<first line>". Read it before you resume.`
- `src/checkpoints.ts:946`: where the packet would pass its limit, each such line becomes the entry's id and the ask.
- `src/references.ts:398` `retirementsOf`: the retirements a row carries since it was last a live pointer.
  `:423` `entryNamed`, `:381` `writerNamedOf`: an entry's label, writer (never a session id), age and first line.
- Charter: one scenario in `features/journal-reorientation.feature` (`@D1830 @D169`), its steps in
  `tests/journal/steps/journal-reorientation-own-chapter.steps.ts`, registered from the shard.
- Tests: `tests/packet-own-chapter.test.ts` (22), a third case in `tests/packet-worst-case.test.ts`, 19 mutant rows.
- `CHANGELOG.md`, `README.md` (the "checkpoint" item), `AGENTS.md`, `features/DESIGN.md`.

## What the second builder changed

1. **A plan taken up again was lost.** A session closes its chapter with a note, later writes the same text again as
   its plan (the store arms the one row it has, the old retirement still on it), and another session retires it. The
   first form counted the old retirement, so the packet had no chapter. `retirementsOf` now stops at the record that
   says the row was live. Mutant 17 is the first form.
2. **With a workflow run open the packet passed its limit.** The first form did not count the least the section on
   runs takes: 3133 characters measured against 3000. It is counted now (2989). Mutant 18 is the first form.
3. **The label.** The brief says "Your line and the chapter it follows use the label as the opening line does". The
   line had none. It now has the label where the replacing entry is or was a pointer, and none for a plain note.
4. Docket numbers in code comments, test names and one mutant row pointed at the wrong row of D1831 to D1833.

## Tried and rejected

- The rule as the note's C4 words it (the latest `superseded_by` alone): a chapter the session closed comes back when
  another session tidies it as well. The rule asks every retirement since the row was last live.
- `writerOf` for the line's writer: its last resort is the session id, which B8 forbids on this line.
- The label uncut on the line: with two all-emoji kind words it leaves 65 characters under the client's cap. It is
  cut at 40, as the writer is.

## What surprised me

- The note's SQL had never been run. It works, and it costs little: on a chain of 40,000 rows with 1,000 retired
  bookmarks `newestLive` takes about 20 ms and `newestOwn` about 9 ms more (a loaded machine, ten reads each).
- `newestCheckpoint`'s comment says that whatever superseded a chapter is newer, "so the newest is never missed".
  That is false when the entry is another session's. See "For the owner", item 1.

## Claims of the notes found wrong or moved

- C4's line numbers (`checkpoints.ts:282-291`, `:658-659`) have moved.
- C4's rule on `superseded_by` alone does not keep its own sentence "a chapter the chain itself retired stays
  retired" (above).
- C4 and B9 say the line is built like `referencedByLine`; that function's writer can be a session id (above).
- Section F puts the mutant row in `tests/mutants/fx13-clear.json`; by batch 5's rule it is in this unit's file.

## Choices a reviewer is likely to question

- The label, which the note's form of the line does not have (D1831). It is one constant and one mutant row to remove.
- A pointer whose retiring entry was deleted stays retired (D1832). Item 2 below.
- An outside retirement newer than an older live chapter of the same session: the packet shows the newer one with the
  line, and the older live one is not shown (D1832). C4 takes the newest of both.
- The two lines give way before the turns, the handoffs and the record line, and after the group of messages from
  other sessions (D1833).
- The scenario's Then-steps read the whole line, so any change of its words turns them red.

## The packet's size, measured

| packet | characters | limit |
|---|---|---|
| every line at its clip, both lines whole, no handoff | 2848 | 3000 |
| the same with two handoffs, both lines as ids | 2983 | 3000 |
| the same with two handoffs, both lines whole (counted from the line lengths; never sent) | 3345 | 3000 |
| both lines, one open run, no handoff, both as ids | 2989 | 3000 |
| through the real hook, with every line that never gives way | 8353 | |
| the same with the stale briefs at 1500 | 9853 | 10000 (the client's) |

The last row was 9299 before this unit. 147 characters are left; a later unit that lengthens the packet should run
`tests/packet-worst-case.test.ts` first.

## Tests run

All on the final source, one command at a time, on a loaded machine (load 15 to 55).

- `packet-own-chapter` 22, `packet-worst-case` 3, `packet-runs` 29, `developer-turn-forgery` 23, `references` 17,
  `checkpoint-kinds` 1, `checkpoint-cap` 39, `client-kinds` 34, `pointer-label` 5, `packet-client-envelope-turns` 60,
  `hooks/session-start-chain` 5, `release-notes-words` 15, `feature-guards` 20, `mutation-table-guard` 1: all passed.
- Shards whole: `journal-reorientation` 51, `journal-orchestration` 70, `journal-clients` 65, `journal-forks` 40: all
  passed. `journal-forks` first ran into a limit of 190 s I had set; it takes 324 s here.
- **Not run whole:** `journal-workflow-reading` and `journal-workflow-continuity`, whose steps call the packet. Each
  was ended by its limit of 590 s with no verdict. Their packet scenarios were run by name: 8 of 50 and 4 of 106,
  passed. The full suite on the merged head has to cover the rest.
- Typecheck, lint, release-scan (files staged): clean. No full suite.
- Docket lint with the corpus: 144 on the base, 147 now; the three are D1831 to D1833's `[inferred]` marks.

## Revert checks and mutants

`tests/mutants/u25-packet-chapter.json`: 19 rows run by name with `--all`: 19 RED, 0 survivor, 13 controls green. The
brief's four are rows 4 (a pointer its own chain retired shown again), 1 and 2 (the line missing), 6 (a session named),
7, 8 and 9 (the rule applied to the fresh start and to status). Row 3 is the source before this unit. The four rows of
other units in the code I touched (three of D1767, one of D1788) were run again: RED.

The test for the open run was seen red before its fix. Row 17 stands for the same check of the plan taken up again.

Counts for the new bindings: hollow 0 / half-lit 0 / vacuous 0 / narrowed 2 / unlit 0 / absent 0 / mirror 0.
Narrowed: the scenario takes a chapter in the main checkout (a bookmark, and every other edge, is held by the unit
tests alone; no test puts the two sessions in a linked worktree). The guessed session is a stamp set on a stored row,
not a call the server resolved by a guess.
Provenance: the scenario's hook payloads are the harness's, not a recording's; the worst case starts from a recorded
session (2.1.327).

## Not done

- Nothing of `PACKET_RECORD_LINE`, a fresh start's lines, the status reply, columns or retention.
- `ARCHITECTURE.md`, `docs/hooks/architecture.md` and `src/hooks/README.md` describe the packet in one sentence each
  that is still true; not changed.

## For the owner

1. **The bookmark request does not follow the rule yet (found, not changed).** Example, run: a session wrote its
   chapter 5 minutes ago and is not due for a bookmark. Another session tidies that chapter away. At its next stop the
   first session is asked for a bookmark at once: "120 minutes since this session began, with no checkpoint yet". It
   was so before this unit. The case against a change: the request is harmless and gives one more bookmark. I
   recommend a small fix in a later unit: the interval counts a chapter another session retired as the checkpoint it
   was.
2. **A deleted replacement (D1832).** Example: B retires A's chapter with a note, and someone deletes the note. A's
   packet then shows no chapter, since the store cannot say whose entry it was. The case against: A's plan is gone
   from its packet without a word, which is what the ruling prevents. The other way, a plan A closed itself would come
   back when A's own closing note is deleted. I recommend keeping it: a delete is rare and deliberate.
3. **A plan the session closed itself, then named by another session too (D1832).** It stays closed. The case against:
   none I found; the words of the ruling cover it. I recommend ratifying it.
4. **The kind of the replacing entry on the line (D1831).** "chapter summary <id>" tells a takeover from a note that
   tidied the list. The case against: it is one thing more than the ruled "id, writer, age and first line", and makes
   the line 16 to 41 characters longer. I recommend keeping it.
5. **What gives way at the limit (D1833).** The two lines shrink to the id and the ask. The case against: the agent
   then has to fetch the entry to learn whose it is; it is asked to read it anyway. I recommend keeping it.
