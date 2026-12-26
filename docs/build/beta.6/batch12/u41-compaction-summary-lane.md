# Unit u41-compaction-summary-lane: a subagent's compaction summary is its own, in its own lane

Branch `b6/u41-compaction-summary-lane`. Docket range D1905 to D1914.
Rules: `docs/build/beta.6/batch12/COMMON.md` and the files it names. Design and its attack:
`design-subagent-compaction.md` and `design-subagent-compaction-attack.md` in the notes folder your prompt names
(outside the repository, reference, read-only; the trial patch they name is a trial, not a base). Where they disagree
the attack holds. Unit u36 built the lane half (D1881 to D1884: a start that names an `agent_id` is a subagent's
compaction; where a compaction registers a session): read its hand-over, `docs/build/beta.6/u36-compaction-lane.md`,
and its three reviews first. u36 left `src/hooks/post-compact.ts` alone for this unit.

Ruled 2026-12-26: option A. A subagent's compaction summary is found in its own lane; the main agent's search does not
return it and counts it as it counts a subagent's trail; a hit on a compaction summary is a bounded preview. This
narrows D1640 and D1617 (`[V]`), and D374 as ratified by D429: amend them by new rows that cite the ruling, never by
editing their text.

## What is wrong

Since Claude Code 2.1.323 a PostCompact event for a subagent carries the subagent's `agent_id`; the hook ignores it and
files the summary as the session's own. Counted on this machine on 2026-12-25: 48 of 48 such summaries misfiled, over
six sessions. A search by the main agent then gives up to half its reply to one subagent's summary of 18,000 to 31,000
characters, and an out-of-date summary ranks beside the main agent's own notes.

## Fix

- The summary's row is stamped as the lane's other rows are (`agentStampOf`, the one spelling), never as the client's
  with an id beside it, and so reads in the subagent's lane: on its trail, in a search scoped to it, in its run's read.
- The main agent's lane search leaves it out and the reply's `trails` block counts it, by the rule that already keeps a
  helper's trail out (lane-scope.ts). A search with scope "all" finds it.
- A hit on any compaction summary, the session's own too, is a bounded preview with the availability marker, the whole
  by `treecontext_export`. Use the preview/index split that exists; the index still holds the whole text.
- The fold of a summary delivered again (D1784, `compactionSummaryHeld`) holds per lane: a subagent's summary never
  folds into the session's or another subagent's. The attack names the trap: stamping the id alone breaks the fold and
  lets the late restamp overwrite the writer. Bind both.
- No mark that says "the session's or a subagent's" on old rows; rows already filed are not rewritten, and the
  changelog says so. The fenced client-side copy is kept as it is.
- A client below 2.1.323 sends no `agent_id`: as today, and said as a limit.
- Index column: the summary is prose whichever lane holds it (D1824); `attributeColumn` needs no new place unless you
  show it does.

## Proof

- The three recordings the design made (real client 2.1.358; take them into `tests/fixtures/claude-code-hooks/` scrubbed,
  through `recordedSession`) replayed through what install wires: the summary is in the subagent's lane by direct SQLite
  inspection, the main lane's search does not return it and counts it, scope "all" does, the export gives it whole, a
  second delivery folds in its lane alone. Red without the fix.
- A census on the recordings: every PostCompact that names an agent has its row in that agent's lane and none in the
  session's.
- Scenarios where D1640's and D1617's stand; mutant rows; a row in `tests/tool-words.test.ts` if a reply gains a
  word.
- Typecheck, lint, the docket lint with the corpus, release-scan, the mutation-table guard, the test files that name
  what you change.

Hand-over: `docs/build/beta.6/u41-compaction-summary-lane.md`.
