# u26-trail-preview: hand-over

Unit of beta.6 build batch 8. Branch `b6/u26-trail-preview`, base `08f8077`. Brief:
`docs/build/beta.6/batch8/u26-trail-preview.md`. Docket rows: D1835 (`[V]`, the owner's ruling of 2026-12-02,
recs-reads Part 1 item 10), D1836 and D1837 (`[I]`). D1838 is not used.

Two builders: the first was cut off by a usage limit with the work uncommitted; the second owns the result. What
the second changed is marked below.

## What was built

- `src/trail-preview.ts` (new): the rule. `reportsGivenOnce(rows, previewLenOf)` takes the rows a lane read is about
  to return and gives them back, a hand-back call's row as its preview where a summary among the same rows, of the
  same subagent, holds the same report. `handBackRowOf` says which rows are a hand-back call's, `rowHandedBack`
  whether such a row carried a given text, `handBackPreview` writes the line.
- `src/flat-store.ts` `writerTrail`: calls it, and reads the two stored boundaries with the rows. The query, its cap
  and the total are unchanged. No other reader calls it.
- `src/hooks/tool-entry.ts` (new): the composer of a tool row (`composeToolEntry`, `composeToolText`), moved word for
  word out of `src/hooks/post-tool-use.ts`, which exports it on under the same names. See "What the second builder
  changed", 2.
- Three scenarios at the end of `features/journal-workflow-reading.feature`, bound in
  `tests/journal/steps/journal-workflow-reading-u26.steps.ts`. The first is the coordinator's, word for word.
- `tests/trail-preview.test.ts` (new, 24 tests); one test added to `tests/hooks/hook-imports.test.ts`; an optional
  argument on `openSentback` (`tests/journal/steps/journal-legs-u11-sentback.steps.ts`).
- `tests/mutants/u26-trail-preview.json`, 14 rows; one row of `tests/mutants/fx20-fence.json` re-aimed (my change
  moved its text).
- `CHANGELOG.md`, `README.md` (one clause in the team section), `AGENTS.md` (two bullets), `features/DESIGN.md`.

Sizes, composed by the source: the newest two entries of a lane with a report of 16000 characters were 32691
characters of text and are 16842.

## How "the same report" is decided (D1836)

The row is composed again, by the capture's own composer, from the summary's text and the output the row holds. If
the result is the stored row, character for character, the call carried that text. Nothing is read from the registry
and neither row's moment is compared. Any doubt leaves the row whole.

"The lane's summary now" is any row that carries the summary's kind now. A first stop's row that u11 or D1360 turned
into history has lost that kind, so it is never matched. A subagent resumed for a second life has one summary per
life, and each call is held against all of them.

## What the second builder changed

1. **The summary must be in the same reply, not only in the lane.** As I found it, the code looked in the whole lane.
   With a summary written before the call (D1362), a read whose cap fell between the two showed the preview and no
   report at all. Now such a read gives the call whole, so every reply that holds either row holds the report once.
   This also removed a second query and a method on the store. In the usual order (summary after the call) the two
   readings give the same result.
2. **The store no longer loads a hook script.** As I found it, `src/trail-preview.ts` imported the composer from
   `hooks/post-tool-use.ts`, so `src/index.ts` loaded that script. A hook script runs itself when the program's own
   file ends in `hooks/post-tool-use.js` (`isDirectInvocation`). I ran a stand-in library program with that name:
   treecontext's hook read its standard input, made a store in its home, and the program's own code got nothing. At
   the base the library loads no such script. The composer is now a leaf, and a test holds the library's entry to
   loading none of the scripts that run themselves.
3. A redundant test in `rowHandedBack` is gone, and so is a separate check for a shortened row (composing it again
   already says no).

## Tried and rejected

- The note's test, a summary "created at or after" the call (C5, F10). See "Wrong claims".
- Comparing the summary with a text cut out of the row. A structured reply's row holds its fields as text, not the
  JSON the summary holds, and a report with a line "Output:" in it splits in the wrong place.
- Changing `exportJson` or the search. Not in the brief.

## What surprised me

- One recorded hand-back is long enough to have a preview at all (531 characters, `stop-turn-relaunch`, 2.1.332), of
  86 recorded reply calls. It is replayed as recorded. A report under 500 characters is stored once in its call's
  row, so there is nothing to cut and it is given as stored: a short report still appears in both rows.

## Choices a reviewer is likely to question

1. The page rule (above): narrower than "the same lane holds a summary".
2. Dropping the note's "created at or after".
3. Moving the composer. It touches a file the brief does not name. I found no smaller way: the check needs the
   composer, and a second copy of it could drift. Every non-blank line of the old file is in the two new ones
   (checked by a script). An ordinary PostToolUse and Stop fire loads one more small module, about 0.7 ms each at a
   machine load of 32.
4. The preview line says "the report this call carried", not "handed back": a call the client refused reads the same
   way, with its error in the preview above the line.
5. The first scenario's report and test run are a recording's own words replaced by longer ones
   (`recordedSessionWithText`). The test run's row is long by its command, not its output; a run with a long output
   is in `tests/trail-preview.test.ts`, a hand-written payload, said there.

## Wrong claims in the brief and notes

- Note C5 and F10, "only when the same lane holds a summary row created at or after it": not the ruled words and not
  equal to them. It would show a preview beside a later summary of other words, and would give the report twice in
  the recorded case of D1362.
- Brief, "twice in the hand-back tool row": the row holds the report once, whole, and its first 500 characters again
  as the preview. The "about twice the report's size" for the newest two entries is right: the row and the summary.
- F10's line numbers in `flat-store.ts` had moved.

## Tests run

One command at a time, load 15 to 70 on the machine, no full suite.

- `tests/trail-preview.test.ts`: 24 passed, on the final source.
- Shards, whole: `journal-workflow-reading` 53 passed (609 s; a first run was stopped by my 10-minute limit with no
  result), `journal-workers` 83, `journal-legs` 62, `journal-clients` with `tool-event-fidelity` 79.
- `worker-lane-dedup`, `background-subagent`, `read-echo-view`, `recovery-old-quotes`, `client-kinds`,
  `migration-055`, `hooks-door`, and four files of `tests/hooks/`: 170 passed. `session-registry`,
  `workflow-briefs`, `forks-followups-events`, `agent-tool-handback-return`, `workflow-runs`: 139 passed.
  `hook-imports`, `compose-tool-text`, `echo-index`, `agy-echoes`: 46 passed.
- `feature-guards`, `release-notes-words`, `mutation-table-guard`: passed. Typecheck, lint, release-scan: clean.
- Docket lint with the corpus: 144 findings before, 146 after. The two are the `[I]` marks of D1836 and D1837.

## Revert checks

- The rule switched off: scenarios 1 and 3 red ("expected 2 to be 1", the report found twice). Scenario 2 stays
  green: it guards the case that must stay whole, and mutant 3 turns it red.
- The composer imported from the hook script again: the new test of `hook-imports` red.

## Mutant rows

`node scripts/mutation-check.mjs --keep-going <names>`: 14 of 14 RED, controls green, and the re-aimed `fx20` row
RED. The brief's four: no summary in the lane [1], another tool [4, 5], the length [6] and the fetch hint [7], an
export by id cut [8]. The rest: a page without the summary [2], any summary will do [3], order [9], another
subagent's summary [10], the row not composed again [11], a structured reply [12], a row that is no summary [13], the
hook script [14].

Counts for the new bindings: hollow 0 / half-lit 0 / vacuous 1 (scenario 2 is green at the base; mutant 3 holds it) /
narrowed 1 (the 16000 characters are a derived size) / unlit 0 / absent 0 / mirror 1 (the expected line is spelled
again in the steps, with the boundary read by SQL).

## Not done, and why

- The tool's description and the reference skill do not mention the preview. `src/server/server.ts` was another
  unit's, and the line in the reply says what to do.
- The two copies in the main agent's lane: outside the ruling.
- `run-manifest.ndjson`: a filtered run does not write it. The full run on the merged head adds three scenarios.
- Windows and macOS: not run here.

## Merging

Tried with `git merge-tree`, nothing merged. Against `beta.6/scoping` at `cedcc31`: `CHANGELOG.md`,
`features/DESIGN.md` and `features/DOCKET.md` conflict, each where two units added at the same place. Against
`b6/u24-columns-retention` at `df79b8e`: those three, and `tests/hooks/hook-imports.test.ts`, where each unit added one
module to a neighbouring line of the same list. Keep both sides in all four. `src/flat-store.ts` merges by itself.

## For the owner

1. **What counts as the same report (D1836).** Example: a subagent hands back a long report and its summary holds that
   report with one character changed. The call stays whole, so you read both. The case against: the match is strict, so
   a report cut at the store's cap on its way into the summary, or a row an older build wrote another way, still comes
   twice. So does a report whose summary differs from it in spacing alone, though the store's own test for a repeat
   (D1362, D1765) ignores spacing and calls the two the same text. I recommend keeping it. A looser match could show you a preview while the summary beside it says something
   else, and you would not know.
2. **The summary must be in the same reply (D1836).** Example: a subagent closes with its report, is sent back, and
   hands the same words back; its summary is then older than the call. If you read only the newest few entries, the
   summary can fall outside, and the call comes whole. The case against: that read is as large as it was before. I
   recommend keeping it: otherwise that read would hold a pointer and no report.
3. **The words of the line (D1837).** Example: "...[preview; full content 16691 chars via treecontext_export with
   node_id "..."; the report this call carried, 16000 chars, is whole in this lane's summary, entry ...]". The case
   against: it says two lengths, which can confuse. I recommend keeping both, since the entry is longer than the report
   it carries.
4. **The word "whole" in D1835.** It says the same row read by its id is whole. An older rule, D1624, holds part of some
   rows back on every read but the whole export: a call whose text names treecontext's own store files or a shielded
   reply. Example: a report that names the store's file comes back by its id with a line in place of its full text. In
   the store the reviewer read, that was 1 of 238 reply calls. The case against leaving it: your row promises a little
   more than is true. I recommend leaving the row and D1624 as they are; nothing in this unit changed it.

## After the review

The review (round 1) passed the unit with five notes. A third agent fixed four of them.

- **Note 1, fixed.** Where the preview's cut falls inside an emoji, the row is stored with U+FFFD for the half
  character, and the comparison did not know it. `rowHandedBack` now compares the text as the store keeps it. Held by a
  new test for both reply tools (the stored text is read back from SQLite) and mutant row 15. Row 11 is re-aimed, since
  the fix moved its text. The lane read was also tried through the recorded hooks and the server, with the emoji at the
  cut: a preview with the fix, the call whole without it. That trial is not kept as a test.
- **Note 2, the strict comparison kept.** D1836 (`[I]`) and item 1 of "For the owner" now say that texts which differ in
  white space alone are not the same report here, though the store's dedup takes them for one. One test added for it.
- **Note 3, fixed in the changelog.** A report too short to have a preview is in both entries, as before; an export by id
  returns the entry as before. D1835 is `[V]` and unchanged: item 4 of "For the owner" says what D1624 holds back.
- **Note 4, not done here: for the documentation unit.** The reference skill's text in `src/server/instructions.ts`
  ("A subagent's whole trail: treecontext_export with writer") does not mention the preview.
- **Note 5, fixed.** The changelog says that a read through the library (`FlatStore.writerTrail`) gets the same preview.

Tests run, machine load about 40: `trail-preview` 26 passed; `mutation-table-guard`, `feature-guards`,
`release-notes-words`, `import-graph-cycles` 38 passed; mutant rows 11 and 15 RED, controls green (the other 13 rows
were not run again). Typecheck, lint and release-scan clean. Docket lint with the corpus: 146 findings, as before.
