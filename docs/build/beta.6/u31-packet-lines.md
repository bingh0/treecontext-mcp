# u31-packet-lines: nothing an imported file says adds a line to the packet

Branch `b6/u31-packet-lines`, from `b6/u25-packet-chapter` at af0c33c; merges after u25. Brief:
`docs/build/beta.6/batch10/u31-packet-lines.md`. Finding: the audit of 2026-12-24, subject 5, finding 2.
Docket D1860 to D1863, all `[I]`. No `[V]` row changed, no migration. One commit for each fix, then this file:

| commit | row | fix | asked by the brief |
|---|---|---|---|
| aa8bcee | D1860 | a name or an id adds no line | yes |
| 19769bd | D1861 | the first line quoted of an entry ends at any line end | its proof ("adds no line"); the finding names names and ids alone |
| 9c50b62 | D1862 | the packet's cut leaves the line that a record authorises nothing | yes ("survives the packet's cut whatever an entry holds"); it did not, so it is a fix and a test |
| 54456b8 | D1863 | a date no calendar holds costs the packet only the date | my reading of the same sentence |

Each later commit can be dropped alone, with its rows, its changelog line and its tests (the D1863 case in
`tests/developer-turn-forgery.test.ts` too).

## What was built

- `src/packet-limit.ts:14` the character set (`Cc`, `Cf`, `Zl`, `Zp`, as D1789), `onOneLine`, `:33` `printedName(value, most)`,
  `:41` `printedId` (64), `PRINTED_NAME_CHARS` (100). Every hook already loads this module, so no start gets slower.
- `src/references.ts:321` `firstLineOf` ends at LF, VT, FF, CR, NEL, LS or PS. `src/checkpoints.ts` had a copy; it is gone.
- `src/checkpoints.ts:995` the last-resort cut takes the end of what stands before the record line: the handoffs' lines,
  then the one line on other sessions' messages.
- `src/references.ts:315` `CREATED_AT_READ`, and `src/checkpoints.ts:775` "its date unreadable".
- Charter: scenario "a file edited to hold lines of its own puts none of them into the packet" in
  `features/journal-handoff.feature` (`@D1860 @D165 @D184`). `features/DESIGN.md`, `CHANGELOG.md` (four lines), `AGENTS.md`
  (one bullet). README says nothing of these lines; not changed.

### Every place printed, from the source

| where | what | file |
|---|---|---|
| packet, fresh start | id in the export hint of a long entry | `checkpoints.ts` `checkpointBody` |
| packet, fresh start | "referenced by": id, writer | `referencedByLine` |
| packet | u25's line: id and writer of the entry that replaced a pointer; the short form's id | `replacedByLine`, `replacedByIdLine` |
| packet | name of the session that sent a message | `peerMessageLines` |
| packet | a handoff's sender, file, chapter id | `handoffLines` |
| packet | chapter id, bookmark id | `buildClearPacket` |
| fresh start | chapter id, two bookmark lines' ids, brief's writer and id | `selfLines` |
| fresh start, status | another lane's name | `references.ts` `laneLabelOf` |
| packet, open runs (the audit did not read it) | run, subagent id | `packet-runs.ts` `runLine`, `pointer` |
| packet, stopped runs | run (twice), what noticed the stop | `packet-runs.ts` |
| packet, status, doctor | a brief's role, run, key and writer | `brief-policy.ts` |
| beside a tool result | a leg's role, summary id, writer, run, key; the same with no summary row yet, and its agent id | `first-moment.ts` `returnPointerLine`, `hooks/post-tool-door.ts` `legWords` |
| beside a workflow's result | every quoted name: the set now has C1 and format characters too | `workflow-result-line.ts` `q` |
| a fork's start | runs that stay or went with it, the original's chapter id | `forks.ts`, `hooks/session-start.ts` |

### Places read and left

- A worktree, the store's name and path, a client's version: this machine's own directory, the install or the client
  sets them, not a row. (A branch was here too; it is cleaned since the review.)
- A worker's role, run, key and session in what tells it who it is (`hooks/session-start.ts` `workerIdentityLine` and
  `workerStart`), in the line on a ticket that could not be read (`hooks/stop-worker.ts` `invalidStopLine`) and in the
  ticket door's lines on stderr (`ticket-door.ts` `exitLine`): they come from the ticket through the registration, never
  from a stored row, and whoever writes a ticket writes the worker's whole prompt.
- The session ids and the sign in a fork's lines (`forks.ts` `forkStartLine`): the client's payload and transcript.
- First moments, the send-back and the key lookup: the entry's own text is what they hand over, on purpose.
- The fields of a status, search or export reply: JSON, where a line break is escaped. NEL, LS, PS and direction marks
  are not escaped there.
- `peerMessageLine` in `hooks/shared.ts` and the recent activity after a compaction (`buildRehydrationPayload`): the
  session's own staged events; no import, merge or caller writes them. They are printed raw.
- `workers.unchecked` in status and a finding's run in doctor: from the ticket and the registry.

## The reproduction, before and after

One session, one chapter, one typed prompt ("wire the login form"), a real file through the real `treecontext_import`, then
the real session-start hook.

| file | before | after |
|---|---|---|
| case A, a forged id | a forged heading and turn in the packet | the packet's 7 lines, his turn alone |
| case B, a long forged id of a referrer | none of his turns, no record line, 60 forged lines at a fresh start too | the same 7 lines |
| the first reader's: sender; file name | a forged turn | the same |
| an entry dated `1e18` | the whole packet is one line on a number too large | "its date unreadable", all else there |
| text with a lone CR or LS | a second line in "referenced by" and in the handoff's quote | one line |

## Tried and rejected

- Cleaning inside `clip`: it would take the joiners out of a developer's emoji. A test and mutant 48 hold that.
- Giving the handoffs' step of D1833 to every packet, so that no cut is needed: it changes what a packet at its limit
  names, which u25's test holds, and D1833 is not mine.
- FS, GS and RS (U+001C to U+001E) as line ends in an entry's text: Python splits there, Unicode's rule does not.

## What surprised me

- No forged name was needed to lose the record line. Two handoffs stamped ahead of the clock and one message from
  another session, beside a chapter, a bookmark and turns at their clips, passed the limit, and the cut took the
  packet's end. That line has stood at the end since beta.5, so the changelog dates this from beta.5, the others from
  beta.1.
- The date: SQLite hands an integer above 2^53 to JavaScript as an error.

## Choices a reviewer is likely to question

- D1861 and D1863 go past the finding's words. Both came from running the brief's proof.
- An id over 64 characters, or with such a character in it, cannot be fetched by the text printed. The changelog says so.
- Status and doctor print a brief's names and a lane's name cleaned but whole, since a developer types them.
- A run's name on a packet line goes through `quoteClientText`, as its label does: double quotes become single ones.
- A sender whose name is empty once cleaned is "an unnamed sender".
- The mark "(packet cut at its budget)" now stands third from the end, where the cut was made.
- Three other reads of a date (the session's own pointers, the lane's live pointers, the turns) keep the integer: every
  file comes in as a handoff, and a handoff's entries never reach those reads.

## Claims of the notes found wrong

- The brief: "hold it with a test at the worst case" reads as if the line survived already. It did not (above).

## Tests run

On the final source, most with the load between 12 and 30; an earlier round of D1860 ran at 46 to 52. No timing failure.

- `packet-printed-fields` 30, `developer-turn-forgery` 28, `packet-own-chapter` 43, `packet-worst-case` 3, `packet-runs` 29,
  `references` 17, `checkpoint-kinds` 1, `checkpoint-cap` 39, `client-kinds` 34, `pointer-label` 5,
  `packet-client-envelope-turns` 60, `hooks/session-start` 14, `hooks/session-start-chain` 5, `hooks/hook-imports` 3,
  `workflow-result-line` 38, `workflow-result-line-hook` 55, `workflow-brief-packet` 22, `leg-pointer-states` 10,
  `agent-message-pointer` 5, `forks-guards` 92, `forks-followups` 18, `fork-start-outage` 11, `hooks-door` 31,
  `session-registry` 55, `release-notes-words` 15, `feature-guards` 20, `mutation-table-guard` 1: all passed.
- Scenarios by name: `journal-handoff` 9 of 21, `journal-reorientation` 20 of 51, and of `journal-workflow-reading` (50)
  and `journal-forks` (40) the 33 whose titles name a packet, a `/clear`, a branch or a copy: all passed.
- Typecheck, lint, release-scan (files staged): clean. Docket lint with the corpus: 147 on the base, 151 now, the four
  `[inferred]` marks.
- **Not run:** the full suite, the whole shards, a driven Claude Code session, Windows and macOS.

## Revert checks and mutants

- D1860: with `src` at the base, all printed-fields tests then written (11), the four forgery cases and the scenario fail.
- D1861: 8 of its 9 line-end cases failed before the code (CR LF passed, rightly); two were taken out with FS and RS.
- D1862: 3 of the 4 cases failed before the code for their subject. The fourth (a bookmark alone) is a packet that is not
  cut; it holds that the end stays as it was.
- D1863: all 5 dates failed before the code, and the forgery case fails with the two files at the commit before.
- `tests/mutants/u31-packet-lines.json`: 54 rows (55 since the review), one for each place printed and the rules: 54 RED. Row 42 was a survivor
  first: the property's hostile value had its direction mark past the cut. The value was changed, and rows 2 and 8, whose
  filters matched no test, re-aimed; the five rows were run again.
- Other units' rows within 12 lines of a line I changed: 31, all RED. Four had to be re-aimed to the new source text: one in
  `fx14-tidy.json`, three in `fx18-reading.json`. The other 155 rows in the files I changed were not run.

Counts for the new bindings: hollow 0 / half-lit 0 / vacuous 0 / narrowed 1 / unlit 0 / absent 1 / mirror 1.
Narrowed: the ids no import sets (a subagent's, a run's) are written on the registry's rows by the property test.
Absent: the packet past the client's own cap of 10000 characters (u25's item 10); not this unit.
Mirror: the property restates the character set and the cuts, so it cannot say that they are the right ones. The scenario
and the forgery tests compare with literal lines and do not.
Provenance: the handoff files are written by the tests, as someone who edits one would.

## After the review

The review (round 1) passed the unit with six notes. What was done, in one commit:

- Note 1: item 2 of "For the owner" corrected: no record line at a resume or a compaction, and a brief dated ahead hides
  the real one.
- Note 2: the branch goes through `printedName` in `placeInWords` (`src/persistence/session-registry.ts`), cut at 100. A
  `branch` field in the property test of a fresh start's lines, and mutant 55. The session read prints it by the same function.
  The worktree's name is left: it is this machine's own directory, and nobody can push it.
- Note 3: item 1, D1863's row and the changelog say when a delete does not reach the entry.
- Note 4: the row's promise is narrowed, no code: D1862 and the changelog no longer say that the turns are whole whatever an
  entry holds. Bounding the age would need code, a test and a mutant for a shape no file can make.
- Note 5: the places are under "Places read and left", with the reason.
- Note 6: D1860 names the `lane` field as the exception.

The small unit for an imported entry whose date makes a search fail is not built here: it gets a brief of its own.

Run after the last change to the source, load about 10: `packet-printed-fields`, `developer-turn-forgery`, `packet-own-chapter`,
`session-read-place` and `session-registry` (160 tests), `release-notes-words`, `feature-guards`, `mutation-table-guard` and
`hooks/hook-imports` (39), and the unit's scenario of `journal-handoff`: all passed. Mutant 55: RED. Typecheck, lint and
release-scan: clean. Docket lint with the corpus: 151, as before. The unit's other mutant rows and the full suite were not run.

## Not done

- Refusing or renaming an odd id at the import (D164, D165), as the brief says.
- The audit's finding 1 (an address that begins with `bridge:`, D1767): not in this batch.

## For the owner

1. **One imported entry can stop every search (found, not changed).** Example, run: a file holds an entry dated `1e18`. After
   the import a search that meets it, and an export of the whole journal, fail with "Value is too large to be represented as
   a JavaScript number". One common word shared with
   the entry's text is enough ("rework the importer" failed on "the"), so one file can stop nearly every search. A merge
   of a namespace that holds such an entry fails too, and a caller's metadata number that large makes the retention sweep
   after an insert fail, though the insert stands (the review's runs). Deleting the entry mends it, but only by its id as
   the file wrote it: where that id holds a line break or passes 64 characters, the id as printed deletes nothing, and the
   search that should give the real one is what fails. The case against a change: no real file is known to hold one, and
   the import promises to keep a file's dates as written (D184). I recommend a small unit: the store's reads take the date
   as D1863's do, and nothing is refused or changed at the import.
2. **A brief from a file is shown as this checkout's own (found, not changed).** Example, run: an entry in a handoff file says
   `brief_for: "main"`. A fresh start then shows "Brief for this checkout from an unnamed writer", with no word that a file
   brought it. It is one clean line. At a fresh start the record line stands after
   it; a resume and a compaction show the same brief with no record line (D1644 leaves it out there). And a file's brief
   dated ahead of the clock is always the newest, so it hides the checkout's real brief: with one dated 2096, only the
   file's was shown, as "0 minutes old" (the review's run; the base does the same). The case against a change: a teammate may send
   a brief this way on purpose. I recommend that the line names the file, as "referenced by" does.
3. **D1861 and D1863 as rulings.** Both are my reading of the brief. The case against: neither is in the audit's finding. I
   recommend ratifying both: each was a way for a file to change what the packet shows.
4. **What the cut takes (D1862).** At the limit your agent may lose the name of a second handoff, so that it keeps the line
   that tells it to ask you first. The case against: the handoff's name is news, and the line is the same every time. I
   recommend keeping it.
