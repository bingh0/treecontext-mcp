# Gate: beta.6 build batch 6 (u19-label, u20-agy-echoes, u21-leftovers)

Read on 2026-12-24 by a fresh reader, against `beta.6/scoping` at ece80d5. Branch tips: `b6/u19-label` 4776e65,
`b6/u20-agy-echoes` 1bc177c, `b6/u21-leftovers` 6fcce56. All three branch from ea1f298; the base has since moved by
two commits of briefs only. Each unit has one review, "MERGEABLE WITH NOTES", and none has had a fix round.

| Unit | Verdict | In one line |
|---|---|---|
| u19-label | FIX FIRST | Built as ruled. It adds two docket-lint findings the rules do not allow (the lint was run without the corpus), the design document was not brought up to date, and the sentence the brief asked to be made true is still untrue for a resumed session. |
| u20-agy-echoes | FIX FIRST | The three items are built as briefed and nothing held is shown. One standing loss the ruling does not ask for (a call to another MCP server drops out of search after retention shortens it), one place where the tool can be read from a reply, two unbound clauses, and words. |
| u21-leftovers | FIX FIRST | All three parts done, no behaviour changed. One re-aimed row no longer makes the mutation the brief asked to keep, so a ruled read has no test; one fence entry now says two opposite things. |

No unit shows held text, loses a stored byte or decides a ruled behaviour differently from the ruling. Each fix
round is small. Each unit can merge on its fixer's hand-over with no further gate round, on the conditions written
under it. If a fixer needs a change under `src/` that is not named here, that unit comes back.

## What I ran, and what I did not

In a scratch clone outside the repository. The repository's branches, index and working trees were not changed.

- **Merge.** Each branch alone merges onto `beta.6/scoping` (ece80d5) with no conflict. Together: u19 with u20
  conflict in `CHANGELOG.md` and `features/DOCKET.md`; u19 with u21 and u20 with u21 in `features/DOCKET.md` only.
  Every conflict is two units adding lines at the same place. Keeping both sides resolves them.
- **On the merged tree** (order u19, u20, u21): typecheck held at 0, lint clean, release-scan clean (1397 tracked
  files). No home path, host name, account or user name in the added lines (my own search as well).
- **Docket lint, with the corpus** (`docketry lint features/DOCKET.md --corpus features`): 139 findings on the
  base, 148 merged. Eight are the `[inferred]` marks of the new `[I]` rows (D1789, D1793, D1794, D1797 to D1799,
  D1801, D1802), one older finding is gone (D1734 has a design tag now), and **two are not allowed**, both
  u19's: see that unit.
- **Mutation table, counted and not run:** 1302 rows on the merged tree, each `find` text counted in its source
  file by the runner's rule: 0 stale, no name used twice. No unit makes another unit's row stale.
- **Tests on the merged tree,** two commands, one at a time: fourteen test files that hold the new behaviour or
  that two units touch (`mutation-table-guard`, `pointer-label`, `agy-echoes`, `old-lanes`, `migration-055`,
  `echo-index`, `read-echo-view`, `release-notes-words`, `feature-guards`, `instructions-drift`,
  `packet-worst-case`, `search-aside`, `workflow-result-line-hook`, `session-registry`): 274 of 274. The shards
  `journal-reorientation`, `journal-recall` and `journal-agent-surface`: 108 of 108.
- **Read:** the three briefs, the three reviews, the three hand-overs, the three diffs, the three rule files, the
  parts of the coordinator's notes the briefs cite (recs-reads Part 1 item 2 and Part 2 C3 and D; recs-turns Part 1
  "Decided by the north star", Part 2 B lines 11 and 12, C6a and D; recs-smalls Part 1 item 3; the recordings'
  account), and batch 7's briefs where they touch the same text.
- **By reading the code, not by running it:** u20's N1 and N4 and u19's N3 and N6 hold as the reviews say.
- **Not run:** the full suite, the full mutation table, any mutant row, the three-OS matrix, any client. I rely on
  the reviews for every RED and every survivor.

## Files two or more units changed

| File | Units | Merge |
|---|---|---|
| `features/DOCKET.md` | all three | conflict, keep both sides in id order, **with an empty line between rows** (a union merge drops it at both joins) |
| `CHANGELOG.md` | u19, u20 | conflict, keep both sides; u20 leaves an empty line after its three entries that splits the list: take it out |
| `AGENTS.md` | all three | clean (three different paragraphs) |
| `README.md` | u19, u20 | clean |
| `features/DESIGN.md` | u20, u21 | clean (u19 should have changed it too, see below) |

No mutant file is changed by two units. u20 re-aimed the nine rows its own change made stale (`fx18-migration.json`,
`fx20-fence.json`); u21 re-aimed the 13 that were stale before.

## u19-label: FIX FIRST

**Built what was ruled.** `pointerLabel` gives "bookmark", "chapter summary" for kind "chapter" or no kind, and
"resume pointer (<word>)" cut to 32, to the three readers section C3 names and to no other. What is listed, given
the search's kept place, handed off and chosen for the packet still reads the two kinds; the diff does not touch
those functions, and the review's two hand mutations of selection are RED. The card is byte for byte as it was. The
status scenario is the note's, word for word, with one Given added so that its last step proves something.

**Bindings.** Honest. Hollow 0, half-lit 0, vacuous 0, narrowed 1 (one plain kind word per scenario; the cut and
the cleaning are held by the unit test), unlit 1 (the restart sentence).

**What must be fixed before the merge.**

1. *Two docket-lint findings beyond the row's own mark.* The builder and the reviewer ran the lint without
   `--corpus features` (79 and 80). With it, as the other two units ran it, the branch has 142 against 139:
   - `USER-NEEDS.md N24 [ledger-mis-cite]`: D1788 amends D158, D158 serves N1, N24 and N23, and D1788 serves N1,
     N21 and N23. The ledger row of N24 cites D158 and no longer resolves. D1788 is "D158 as it stands, with ...",
     so it carries N24.
   - `D1789 [not-in-design]`: no tag in `features/DESIGN.md` cites it.
   The design document still says "Two kinds of checkpoint, distinguishable everywhere" and nothing of a third
   name. Add one dated sentence to that constraint (a live pointer is named by its writer's kind word in status
   and the packet's opening line; what is selected reads the two kinds) with `[ruled: D1788, D1789]`, and the dated
   line at the end of the document, as u20 and u21 wrote theirs. After the fix the lint with the corpus shows, against
   the base, D1789's `[inferred]` and nothing else.
2. *The restart sentence is still untrue in one case* (review N6). The brief said "make the sentence true". For a
   session resumed under its own id the place goes to that session's own newest pointer before a newer one of the
   lane (D1776), and the skill says "your lane's newest". Word it as the README does: your own session's newest
   live pointer that is not a bookmark, else your lane's. Hold the words by one expectation, since no test reads
   them today.
3. *The changelog entry.* Add one sentence: the packet's other lines and the lines of a fresh start still say
   "chapter summary" for such a pointer. A developer will see both names in one packet (below, "For the owner").

Cheap and plainly right, in the same round: review N2 (`.trim()`, so a kind of blanks is no kind, with D1789
saying so), N3 (the label passed in `selfLines` is read by nothing: take it out), N4 (two comments), N5 (the worst
case with a character outside the basic plane, or the hand-over's figure corrected: 66 more, not 34), and the
review's two hand mutations of selection as rows of `tests/mutants/u19-label.json`.

**Merge after the fix with no gate round if:** the changes under `src/` are those named here and no other; the
unit's rows and the new ones are RED; the lint with the corpus is as item 1 says; `pointer-label`,
`instructions-drift`, `installer`, `packet-worst-case`, `feature-guards`, `release-notes-words` and the shards
`journal-reorientation`, `journal-agent-surface` and `journal-install` are green.

## u20-agy-echoes: FIX FIRST

**Built what was briefed.** Item 1: every `call_mcp_tool` row goes through one boundary; a search, insert, export,
status and import end at the tool line, a delete, merge and clear at what they were given; migration 055 reads
agy's rows only, in every lane, behind the copy, content untouched, and a store with none is not written (a test
compares every row and the FTS vocabulary). The scenario is the note's, word for word. Item 2: the step over agy's
two lines is exact (whole shape, in order, once, the reply's `{` right after, agy's rows only); the builder's 14
malformed shapes and the reviewer's attacks all stay held. Item 3: one line in the text rule, held by the recorded
refusal. The shapes agree with the recordings' account of agy 1.6.4, which is cited and not copied.

**The hollow binding the brief named** is counted honestly: 4 of 20 agy cases in 2 tests were hollow, and the
mutants agree (the step-over removed turns exactly those two tests red). All 20 now carry agy's head, copied from the
recording by a helper that throws if the recording changes. The cases are derived, not recorded, and say so.

**Bindings.** Hollow 0, half-lit 1 (the scenario drives a search; the other tools are unit cases), vacuous 0,
narrowed 1, unlit 1, absent 1. The last three are items 3, 2 and 1 below.

**What must be fixed before the merge.**

1. *A call agy made to another MCP server drops out of search after retention shortens it* (review N1). Its
   arguments run past 500 characters, agy names the tool last, the shortened row has lost the name, and at the
   next server start the heal reads that as a doubt and narrows the index to `Tool: call_mcp_tool`. The ruling is
   about treecontext's own calls, and D1792 says another server's call is indexed whole, as before. This build had
   already judged the row with its whole text. Fix as the review says, or to the same result: the heal (not the
   migration) does not judge again, from less text, an agy row retention has shortened. A test that demotes and then
   heals, red before the fix; a mutant row; D1792 (or the new row of item 5) and the changelog sentence corrected
   to what is left: rows shortened before the upgrade, and a call cut at the store's cap.
2. *The tool can be read from the reply when agy's two lines are missing* (review N4): with arguments past the
   preview and no head, the "Input" runs through the Output. D1792 says "never from its reply". No recorded result
   lacks the head, so this waits for an agy that changes; the fix is the review's (end the Input at the first
   `Output:` where the head is not found), with the review's composed row as a test and a mutant row.
3. *Migration 055's page loop has no test* (review N2): stop after the first page and everything is green. A store
   with more than 500 agy MCP calls is the store the migration is for. One case past `ECHO_REINDEX_PAGE`, one row.
4. *"At the start of a line" in D1794 has no test* (review N3): one negative case, one row.
5. *The `[V]` row carries the builder's own readings.* B line 11 calls "more than one `ToolName:` line" a doubt;
   D1792 says "with a treecontext tool among them". Reading a cut Input from the full tail is the builder's too,
   and so is the exception the review found (N5: an insert whose note quotes a whole agy call to another server is
   indexed whole, its quoted reply included, against "replies never"). All three are sound and all three are in
   the hand-over, but under "choices", not in the docket's own marks. Move them out of D1792's `resp` into an `[I]`
   row (D1795 is free), as D1789 and D1777 do for their units, with a `[ruled: D1795]` tag in the design document so
   the lint gains its `[inferred]` mark and nothing else.
6. *Changelog.* The D1793 entry reads as if every record were shown: add that a search or export recorded before
   the upgrade stays held, and only imports from a file are shown for the past (review N6). The D1794 headline
   says "Antigravity CLI's MCP server"; it is a call from Antigravity CLI that an MCP server refused.

**Merge after the fix with no gate round if:** the changes under `src/` are in the heal (`echo-reindex.ts`) and in
`agyInputOf` (`echo-index.ts`) and nowhere else, and the migration file is untouched; the unit's 18 rows, the nine
re-aimed rows and the new rows are RED and the table guard is green; `agy-echoes`, `migration-055`, `echo-index`,
`read-echo-view`, the last re-index migration's test and the shards `journal-recall`, `journal-clients` and
`journal-capture` are green; the lint with the corpus gains only `[inferred]` marks.

## u21-leftovers: FIX FIRST

**Did what was briefed.** 13 stale rows counted, 12 re-aimed and RED by name on the reviewer's own run, one removed
with a reason that holds (D1741 made its mutation the ruled behaviour, and two rows hold that). The guard applies
the runner's own rule, was red on the 13 first, and runs in under a second. The two cases and rows the review of
u17 asked for are in and RED. The one line under `src/` returns the same rows and takes the read from a scan to the
session index (15.2 ms to 0.8 ms on a copy of a real store, the reviewer's measure). The docket rows say what the
brief says: D1800 and D1803 are the ruled wording, D1801 says only what the recording shows, and D1733 did not
already say what D1800 says.

**Bindings.** Hollow 0, half-lit 0, vacuous 0, narrowed 2 (the guard does not check a row's filter; the tree
clause is read on one tree), unlit 1.

**What must be fixed before the merge.**

1. *The row "C F-11" no longer makes its mutation* (review N1). The brief asks for the same mutation, RED. Made
   literally it survives, because a later unit added a second read; the re-aimed row takes out both reads, so the
   first read alone is held by nothing. The behaviour is real: a leg carried across a `/clear` and still running
   when its report arrives gets its line only through that read (the reviewer ran it). Add the review's case to
   `tests/workflow-result-line-hook.test.ts` (the recording without the subagent's stop, asserting the line names
   the leg and the run; composed, and saying so) and a row with the plain mutation aimed at it. Keep the wider row.
2. *The fence's Declined entry says two opposite things* (review N2): "open for beta.6 ... Reopens in beta.6 when
   that design is attacked and holds", then "Not built in beta.6". Reword the sentences before the cited line and
   keep that line; run the row "fx19-words D1581: the Declined entry cites no row" and the test that reads the
   citation.
3. *Small:* the new citation of the Codex and Antigravity entry goes to the end of the entry (N4); the hand-over's
   totals are 1276 and 1277 (N3).

Cheap, in the same round: the two gaps of review N5 as rows (a lane whose work is in a second namespace; `>` for
`>=` on the staged check).

**Merge after the fix with no gate round if:** nothing under `src/` changes; the new rows and the rows that quote
the fence are RED; the guard is green; the lint with the corpus is where it is now for this unit (the five
`[inferred]` marks, less D1734's old finding).

## For the owner

Every question the three units left for you, and four they did not put under that heading. Each has a
recommendation.

**u19: names in status and the packet**

1. **A packet can now call the same entry two things.** When your newest plan was written with a kind of its own,
   the packet after `/clear` opens "Resume pointer (decision), ..." and a few lines on says "Since the chapter
   summary: ..." and "A chapter summary or bookmark here is the plan to resume." Status says "resume pointer
   (decision)" and a fresh start says "chapter summary". The unit changed only the opening line, as ruled.
   Recommendation: the next unit words the line about the plan for whatever the packet opens with ("The resume
   pointer or bookmark here is the plan to resume"), and a fresh start's lines use the same name as status; the
   "Since the ..." lines can stay.
2. **What is taken out of a kind word (D1789).** Control characters, as you ruled; also invisible formatting
   characters, so a word from an imported file cannot reorder the line (this also drops the joiner inside some
   emoji); a kind that is a number or a list counts as no kind; the 32 are whole characters. Recommendation:
   ratify.
3. **A second scenario was added** beside the one in the note: the packet after `/clear` opens with the label. It
   holds your sentence "the packet's opening line uses the same label". Recommendation: keep it.

**u20: Antigravity CLI's records of treecontext calls**

4. **A cost of the ruling you were not told.** To index agy's records "the way Claude Code's are", the journal must
   read from the text which tool was called, and agy writes the tool's name last. Where the name is cut away the
   journal cannot tell a treecontext call from a call to another MCP server, and the ruled "any doubt" makes it
   searchable by its tool line only. After the fix round this reaches: calls to other servers with long arguments
   that the size limit had already shortened before you upgrade, and calls of over a quarter of a million
   characters. Nothing is removed from the store. Recommendation: accept; the other choice would leave some
   treecontext calls findable by their own words.
5. **Reading past agy's two lines shows more than before (D1793).** The brief took it as a defect that needs no
   ruling, since your rows already promise a closed search and a file import are shown on every client. It is
   exact and it was attacked. Recommendation: ratify.
6. **An agy status call's record stays held.** Its reply says it holds none of the client's own text, but it also
   names the store's own file, and the rule about such files exempts treecontext's own calls by a name agy does not
   use. A closed search whose results quote such a path is held for the same reason. Recommendation: exempt an agy
   record whose own reply gave the word, and only that, in a later unit.
7. **agy says itself when a call failed** (a field on its event, a status on the step). Recommendation: leave it;
   the text now gives the right class for the recorded refusal (D1794: ratify).
8. **agy cuts a reply of about 10,000 characters in its own transcript,** so a large search or export on agy stays
   held and the journal never has the whole reply. Recommendation: nothing in beta.6; one line in the README's
   known limits for agy.
9. **Three readings in the build of your ruling** (they move to an `[I]` row in the fix round): two `ToolName:`
   lines are a doubt only if one names a treecontext tool; arguments too long for the preview are read from the
   full text; an insert whose note quotes a whole agy call to another server is indexed whole. Recommendation:
   ratify.

**u21: the record**

10. **D1797, D1798, D1799** record three items you accepted on 2026-12-02 (a compaction while a workflow runs is
    recorded and nothing more is promised; the server's notice at exit is not built in beta.6; the Windows report
    is a defect whose design is made in beta.6). **D1801 and D1802** record what the recordings of 2026-12-24
    settled (agy refuses a fourth field; the import's strict arguments held against real sessions). Recommendation:
    ratify the five in one line.
11. **Two reopening conditions on the fence are the builder's words.** A compaction while a workflow runs: "when a
    user reports a need for more" (its old condition was met). The Windows entry: "when that design is put to the
    owner and accepted". Recommendation: accept the first; the second is already met by your ruling of 2026-12-24
    and the next unit ends that deferral.
12. **The worker skills (D1803) have no entry on the fence.** Recommendation: add one only if their scope has not
    started when beta.6 is released.
13. **A leg carried across a `/clear` and still running when its report arrives** had no test of its line. The fix
    round adds one. The line then says the leg "left no summary row in the store; its key lookup says how it
    ended" of a leg that has not ended; those words are older than this unit. Recommendation: reword in a later
    unit.

## For the coordinator

- **Order and conflicts.** Merge in the order u19, u20, u21. Resolve `features/DOCKET.md` by keeping both sides in
  id order with an empty line between rows, and `CHANGELOG.md` by keeping both sides with no empty line inside the
  list. Nothing else conflicts.
- **Run the docket lint with the corpus** in every brief and review from now on, and say the command. u19's two
  findings passed a builder and a reviewer because both ran it without. Expected on the merged head after the fix
  rounds: 139 on the base, plus D1789, D1793, D1794, D1795 (if written), D1797 to D1799, D1801 and D1802, less
  D1734: 147.
- **Batch 7 touches u21's text.** u22's brief ends D598's deferral and rewords the fence's reason for the exit
  notice: the same two fence entries u21 changes, and the Declined entry u21's fixer rewords. Build u22 on a base
  that holds u21, and tell it how the two entries stand. D1799's fence sentence ("reopens when that design is put
  to the owner and accepted") was met the day it was written; u22 replaces it.
- **The next unit's brief** (the status reply, `PACKET_RECORD_LINE`) must name: the record line, which now
  disowns a packet that opens "Resume pointer (...)" (review of u19, N1); and a fresh start's own lines and its
  line of other lanes, which still say the two-valued words.
- **Schema head is 55** after u20. A unit of batch 7 that needs a migration takes 056. `AGENTS.md` now names 053
  and 054 as well.
- **The full run will change `run-manifest.ndjson`:** three new scenarios (two of u19, one of u20).
- **The table.** 1302 rows on the merged tree, 0 stale, and `tests/mutation-table-guard.test.ts` holds it from
  now on. The review of u21 found 27 rows whose filter it could not match to a test name by reading (four files
  whose test names are put together at run time); the runner would report those as UNCLEAR. Not checked here; one
  run of those 27 before the release's full table would settle it.
- **Not run on the merged head by anyone:** the full suite, the full mutation table, the three-OS matrix, a live
  agy session. A recorded 1.6.4 closed search and import by path, once read for private text, would replace u20's
  derived cases.
- **Carried, no unit's to fix now:** the old `@D158` scenario still says "chapter summary or bookmark" and is true
  of its own pointers; the 191-character packet line; the words of the leg pointer in owner item 13.
