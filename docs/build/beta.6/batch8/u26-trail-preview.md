# Unit u26-trail-preview: reading a subagent's lane gives its report once (ruled 2026-12-02)

Branch `b6/u26-trail-preview`. Docket range D1835 to D1838. Base: `beta.6/scoping`.
Rules: `docs/build/beta.6/batch8/COMMON.md` and the files it names.

## What is wrong today

One subagent report is stored about five times (D1717's smoke test): twice in the hand-back tool row, once as
the subagent's summary, twice in the main lane. Reading the newest two entries of a subagent's lane returns
about twice the report's size. Every copy stays stored: each is a different party's record.

## What the owner ruled (recs-reads, Part 1 item 10, accepted in the group 6 to 12)

Reading a subagent's lane gives its report once. The hand-back call shows as a preview with its full length and
id, but only when the summary holds the same report. Every other tool output in the lane stays whole.

Build it as the note's Part 2 says: section C5 (the writer-trail export shows a captured row of
`REPLY_TOOL_NAMES` as its display preview plus its full length and how to fetch the whole, only when the same
lane holds a `subagent-summary` row created at or after it; an export by id returns the row whole; the writer
cap and the `omitted` count unchanged), finding F10, the `@D148` scenario of section D, the "Trail" row of
section E.

Since the note was written, unit u11 changed how a leg's hand-back becomes its summary (D1765, D1766: a briefed
leg sent back; the first stop's row becomes history): read `docs/build/beta.6/u11-sentback-leg.md` and make sure
"the summary holds the same report" is judged against the row that is the lane's summary now. The ruled words
are "only when the summary holds the same report": say exactly how you decide "the same", and put that reading
in an `[I]` row.

## Not yours

- The files of batch 7's two units (`batch8/COMMON.md`).
- Any change to what is stored, to the search, to a run's read or export, to the handoff file. The preview is
  the writer-trail read's alone (`treecontext_export` with `writer`).
- Columns, the migration and retention (unit u24, working now, elsewhere in `src/flat-store.ts`); the packet
  (unit u25, working now).

## Proof

- The scenario, replaying a recorded hand-back through what install wires where the fixtures hold one.
- A lane whose summary differs from the hand-back (both whole); a lane with no summary (whole); a test run in
  the same lane (whole); an export by id (whole); the cap and `omitted` unchanged.
- Mutant rows, each red against its target: the preview given with no summary in the lane; given for a tool
  other than the reply tools; the full length or the fetch hint missing; an export by id cut.
- Test files: `tests/worker-lane-dedup.test.ts`, `tests/background-subagent.test.ts`, the shards
  `journal-workflow-reading`, `journal-workers` and `journal-legs`, and every test file that names a function you
  change.
- Typecheck, lint, the docket lint with the corpus, release-scan, the mutation-table guard.

Hand-over: `docs/build/beta.6/u26-trail-preview.md`.
