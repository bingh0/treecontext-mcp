# u25-packet-chapter: a session's packet keeps its own chapter when another session retired it

Branch `b6/u25-packet-chapter`, from `beta.6/scoping` at 08f8077. Brief: `docs/build/beta.6/batch8/u25-packet-chapter.md`.
Docket D1830 (`[V]`, the owner's ruling of 2026-12-02), D1831 to D1833 (`[I]`). D1834 is not used. Two builders: the
first was stopped by a usage limit with the work uncommitted; the second reviewed the tree, changed what is listed
below, proved it and wrote this. A fix round after the first review changed the rule, what gives way at the limit and
the size table. Its section at the end says what; where it differs from a line above it, the section holds.

## What was built

- `src/checkpoints.ts:347` `newestOwn(db, chain, kind)`: the chain's newest pointer of a kind that is live, or that
  only entries of sessions outside the chain retired, with the id of the entry that retired it last. Read by the
  packet after a `/clear` alone (`buildClearPacket`). `newestLive` is unchanged; a fresh start, status and the
  search do not read `newestOwn`.
- `src/checkpoints.ts:702` `replacedByLine`: the line after the chapter's or bookmark's own line, ahead of its
  "referenced by" line:
  `  replaced in the lane's list by: chapter summary <id>, main, 60 minutes old: "<first line>". Read it before you resume.`
- `src/checkpoints.ts:977`: where the packet would pass its limit, each such line becomes the entry's id and the ask;
  `:985`, where it still would, the handoffs give way to their count (the fix round).
- `src/references.ts:403` `retirementsOf`: the retirements a row carries since it was last a live pointer.
  `:428` `entryNamed`, `:381` `writerNamedOf`: an entry's label, writer (never a session id), age and first line.
- Charter: one scenario in `features/journal-reorientation.feature` (`@D1830 @D169`), its steps in
  `tests/journal/steps/journal-reorientation-own-chapter.steps.ts`, registered from the shard.
- Tests: `tests/packet-own-chapter.test.ts` (22; 38 after the fix round), a third case in
  `tests/packet-worst-case.test.ts`, 19 mutant rows (30 after it).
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
  other sessions (D1833). The handoffs give way after them (the fix round).
- The scenario's Then-steps read the whole line, so any change of its words turns them red.

## The packet's size, measured (corrected in the fix round)

"Every line at its clip" below holds the chapter, the bookmark, a referrer of each, twelve turns since and the record
line, under the shortest label ("Chapter summary") and with no message from another session, unless the row says so.

| packet | characters | limit |
|---|---|---|
| every line at its clip, both lines whole, no handoff | 2848 | 3000 |
| the same with two handoffs named, both lines as ids | 2983 | 3000 |
| the same with two handoffs named, both lines whole (counted from the line lengths; never sent) | 3345 | 3000 |
| the longest label, both lines as ids, one handoff named | 2820 | 3000 |
| the same with the one line on other sessions' messages | 2966 | 3000 |
| the same with the handoffs stamped ahead of this clock, none named | 2760 | 3000 |
| both lines, one open run, no handoff, both as ids | 2989 | 3000 |
| both lines, one open run, two handoffs, both as ids | 3268 (3078 without the two lines) | 3000, passed uncut, as before the unit |
| the same under the longest label | 3334 (3144 without the two lines) | the same |

Through the real session-start hook, with every line on findings, runs and briefs at its longest, against the client's
cap of 10000 on a hook's added context:

| case of `tests/packet-worst-case.test.ts` | the test | with twelve turns, two referrers and three handoffs added |
|---|---|---|
| chapter summary | 9233 | 10724 |
| longest label | 9299 | 10790 |
| longest label, both pointers replaced | 9853 | 10751 |

**That test is not the longest packet there can be, and no room is left under the client's cap.** The right column is a
probe of the fix round, not a committed test. The first two rows touch no code of this unit, so the overrun is older
than it. It takes every line that never gives way at its longest at once, so it is remote. A later unit has to say
which of those lines give way.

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
6. **An older plan after a newer one is closed (D1832).** Example: session A writes plan ONE, and session B tidies it
   away. A writes plan TWO and does not say that it replaces ONE. Later A closes TWO. After the next `/clear` ONE opens
   the packet again, with the line. It would have come back live had nobody tidied it. The case against: A has moved on,
   and the packet opens with a plan of days ago. I recommend keeping it: the store cannot tell this from two plans held
   side by side, and one `supersedes` settles it.
7. **A tidied decision ahead of the session's live chapter (D1832).** Example: A has a live chapter summary and a newer
   pointer of kind "decision". B tidies the decision. A's packet opens with the decision and its line, and the chapter is
   not in it. Had nobody tidied, the packet would open with the decision too: it takes the newest pointer that is no
   bookmark, whatever its kind. The reviewer holds the other view: a live chapter should not give way to a retired
   pointer of another kind. No case of it was found in 14 real stores. I recommend keeping it, and taking up the older
   question on its own: should the packet show a chapter and a decision both?
8. **The line does not say that the replacing entry was itself replaced since (D1831).** The agent is sent to an entry
   that may be out of date. It sees that when it fetches the entry, whose metadata names what replaced it. The case
   against: one more fetch, and an agent may not look. Both real cases of a session still at work were like this. I
   recommend a few words on the line in a later unit ("itself replaced since").
9. **Pointers retired before `0.1.0-beta.1` (D1832).** They carry no record of having been one, so the packet never
   keeps them. Only journals from before the first public beta hold such rows. I recommend leaving it.
10. **What gives way at the client's cap** (the second table above). Older than this unit. I recommend a unit of its own.
11. **A session's own plan leaves its packet when the session closes the other session's entry (D1832; the second
    review's N1).** Example: session A writes plan ONE. Session B replaces it with Z, B's plan for other work. A later
    tidies the lane's list, as status asks, and closes Z among the old pointers. A never closed ONE, yet after its next
    `/clear` the packet says "No chapter summary or bookmark exists for this session", with no word on why. That is the
    rule's cost: the store cannot tell a tidy from A having gone on from Z and finished, and it takes the second. The way
    back: A writes ONE's text again as its plan, and it opens the packet. The case against: the loss is silent, which is
    what the ruling is about. I recommend keeping it: going on from Z and closing it is the ordinary road, and there a
    plan ONE that comes back is wrong. No real chain the review read is a case of either.

## Fix round

A new agent, after `docs/build/beta.6/review-u25-packet-chapter.md` (VERDICT: FIX FIRST). Everything asked for is fixed;
nothing is rejected.

- **F1, a pointer the session has itself moved past came back.** Fixed as the review proposes, and one step wider
  (`src/checkpoints.ts`, `newestOwn`):
  - Of the chain's bookmarks only the newest, live or retired, can be the one shown.
  - A pointer stays retired where the chain has since retired the entry that replaced it, **or the entry that replaced
    that one, and so on**. The wider step is mine. Without it plan ONE came back where B had replaced its own entry once
    before A closed it; the test for that was red with the one-step rule.
  - Only a retirement made after the one it follows counts. An entry A had put aside earlier, which B's repeated note
    then made the replacement of A's plan, closes nothing.
  - Six new tests (one of them for two cases), mutant rows 21 to 25; D1832 says it; the changelog's sentence is now true
    and names both cases.
- **F2, "its own chain" across a `/clear`.** A test (chapter by `a`, closed by a plain note of `a2`, packet of `a3`,
  `a2`, `a`) and row 20. The rule was held twice, by the statement and by the loop, so neither one's loss showed. The
  statement no longer asks it: the loop alone does.
- **F3, the cut under a long label.** The two lines still give way to their ids first. Where the packet would still be
  cut, the handoffs give way to their count, one at a time. The review's label of 19 letters gives 2775, whole. I found
  a second way into the same cut: the one line on other sessions' messages, which no measurement held. Four tests, rows
  28 and 29. The step is taken only where one of the two lines stands, since the brief allows no other change; a packet
  without them can still be cut by handoffs stamped ahead of the clock, as before. To give it to every packet, take it
  out of the block that asks for one of the two lines.
- **F4.** The size section above is corrected and the test's header says what it does not hold.
- **F5.** Two tests: which of two outside retirements is named (row 26), and an entry Claude Code wrote by itself (row
  27).
- **F6.** D1833 and the table say what an open run with two handoffs measures, held by two tests and row 30. The comment
  of `newestCheckpoint` now says what is true.
- **The gate's list.** Item 4: the bookmark, "what the chain retired stays retired" and "the insert's answer does not
  change" left the `[V]` row D1830 for D1831 and D1832, since the owner was asked about a plan. Items 1, 2, 3 and 5 are
  7, 6, 8 and 9 under "For the owner".

Proof, on the final source, one command at a time (load 15 to 73):

- Red first: the F1 tests for the bookmark, for a replacement closed with a note and for one B had replaced itself, and
  the first two F3 tests, failed on the source as the review read it. The F2 and F5
  tests passed there, as the review said they would; their mutant rows show that they bite. Two tests have neither (the
  newer of two bookmarks others retired, an entry further on that was deleted): they hold what already worked.
- `packet-own-chapter` 38, `packet-worst-case` 3, `packet-runs` 29, `developer-turn-forgery` 23, `references` 17,
  `checkpoint-kinds` 1, `checkpoint-cap` 39, `client-kinds` 34, `pointer-label` 5, `packet-client-envelope-turns` 60,
  `fork-start-outage` 11, `background-subagent` 14, `hooks/session-start` 14, `-chain` 5, `-restart` 7,
  `release-notes-words` 15, `feature-guards` 20, `mutation-table-guard` 1: all passed.
- Shards whole: `journal-reorientation` 51, `journal-orchestration` 70: all passed.
- Shards by name, the scenarios whose titles name a packet or a `/clear`: `journal-forks` 5 of 40,
  `journal-workflow-reading` 7 of 50, `journal-workflow-continuity` 13 of 106: all passed.
- Mutants: the unit's 30 rows and the 8 rows of other units in the functions I changed, 38 RED. Row 30 was a survivor at
  first: its test had the short label, where the condition is never reached. It holds both labels now.
- Census on copies of the 14 largest real stores, counts only, the copies deleted: 242 sessions with a pointer, 139
  pointers kept by the first form of the rule, the same 139 by this one; no packet changed, none over the limit, the
  longest 2550. `newestOwn` is a little faster than before (768 ms against 953 over all of them; `newestLive` 417).
- Typecheck, lint, release-scan clean. Docket lint with the corpus: 147, as before the round.
- **Not run:** the full suite, a driven Claude Code session, `journal-clients` (the README is unchanged by the round), and
  whole, `journal-workflow-reading`, `journal-workflow-continuity` and `journal-forks`. The last was started whole and
  ended by its limit of 580 s with no verdict (load 40 to 70); the builder had it green whole. The full suite on the
  merged head has to cover them.

Counts for the bindings after the round: hollow 0 / half-lit 0 / vacuous 0 / narrowed 2 (as above) / unlit 0 / absent 1
(the packet past the client's cap, item 10) / mirror 0.

**What a reviewer should look at:** the wider step of F1 (a plan stays retired however many entries on the session closed
its replacement), and the handoffs' step in `buildClearPacket`, the one place where another line of the packet changes.

## After the review

The second review passed the unit with notes (MERGEABLE WITH NOTES). A new agent fixed N1 to N4. No source file changed.

- **N1.** Item 11 under "For the owner": what the rule of D1832 costs, with its example and the way back.
- **N2.** The changelog says the search's last place goes to "your newest live one", no longer to the one the packet shows.
  D1831 says that the search's place is unchanged and goes to a live pointer alone, and touches D1776 (a `[V]` row, not
  changed).
- **N3.** The test for a guessed session now makes the call through a server that is told no session and finds one live
  marker, the other session's. The store stamps the row `beacon-unanimous`, `main`, `self`; nothing is set by hand. This
  replaces what "Revert checks and mutants" says of the guessed session: of its two narrowed bindings one is left.
- **N4.** Five tests and mutant rows 31 to 35: the handoffs of a packet with live pointers stay named at its limit; a live
  pointer of the same moment stands; the messages from other sessions give way before the two lines; the briefs' one
  line, and the lines that never give way, are counted beside a run.
- **Left, exotic:** N5 (the walk reaches one entry twice, by the later moment first) and N6 (a bookmark written again word
  for word). Both are in the review with their cases.

Proof, one command at a time (load 20 to 44): `packet-own-chapter` 43, `release-notes-words` 15, `feature-guards` 20,
`mutation-table-guard` 1, all passed. The unit's 30 rows aimed at `packet-own-chapter`: 30 RED, 28 controls green; the
other five rows were not run again (nothing they read changed). Typecheck, lint and release-scan clean. Docket lint with
the corpus: 147, as before. Not run: the charter shards and the full suite.

Counts for the bindings: hollow 0 / half-lit 0 / vacuous 0 / narrowed 1 / unlit 0 / absent 1 (item 10) / mirror 0.
