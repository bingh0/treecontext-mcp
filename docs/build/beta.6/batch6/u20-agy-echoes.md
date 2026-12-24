# Unit u20-agy-echoes: Antigravity CLI's records of treecontext calls are read and indexed as Claude Code's are (ruled 2026-12-02; a defect found 2026-12-24)

Branch `b6/u20-agy-echoes`. Docket range D1792 to D1796. Base: `beta.6/scoping`. Migration 055 is yours.
Rules: `docs/build/beta.6/batch6/COMMON.md` and the files it names.

Three items on one door: what the journal does with the row Antigravity CLI (agy) leaves for a treecontext call
(`call_mcp_tool`, read from agy's transcript; `src/hooks/agy.ts`, `src/persistence/echo-index.ts`).

## 1. agy's echoes in the index (D269 carried to agy; recs-turns, Part 1, "Decided by the north star", and Part 2 C6a)

Today an agy echo of a treecontext read is indexed whole, so a search finds the echo by the words of the search
it records and by the results it was given. Ruled: agy's records of treecontext calls are indexed the way Claude
Code's are (D269): searches, inserts, exports, status and imports by their tool line only; deletes, merges and
clears by what they were given; replies never; records already stored are re-indexed. Build it as recs-turns
Part 2 says: C6a, B lines 11 and 12 (any doubt goes to the first line; the re-index pass widens
`echo-reindex.ts`'s pre-filter in a new additive migration, also run by the echo heal, D265), the `@D269 @D1624`
scenario of section D, row T6 of section E. The migration follows the shape and the tests of the last re-index
migration: idempotent, behind the backup, content bytes untouched, and a store with no agy row is not rewritten.

## 2. agy never gets the reply's word (a defect, found by the recordings of 2026-12-24)

agy's Output, as its transcript holds it, begins with two lines of its own before the reply:

    Output:
    Created At: <moment>
    Completed At: <moment>
    {

`replyTopOf` parses everything after `Output:` as the reply and gives up. So every agy echo of a treecontext
read or import is held: a read whose reply says the fence is closed is not shown (D1622, D1623 promise it is),
and an import by path whose reply says `from_file` is held like a pasted one (D1628). It fails on the safe
side, and it has since agy 1.5.3: the fixtures the repository holds carry the same two lines
(`recordings-clients.md` in the notes folder, "Defect: agy never gets the reply's word").

No new ruling is needed: D1622, D1623 and D1628 already promise the behaviour for every client, and the build
fails them on agy. Fix the reader so that agy's two lines are stepped over, and nothing else: this loosens what
is hidden, so the step is exact (those two lines, in that order, in agy's row only, each matching its whole
shape). Any other text before the reply leaves the echo held, as today. A docket row records the defect and the
exact shape, `[I]`.

The binding that should have caught it is hollow: `tests/read-echo-view.test.ts` stages agy echoes with the bare
reply text, a shape agy does not produce. Rebind every agy case of that file, and of any other test of an agy
echo, to the row as agy's recorded transcript gives it (the repository's agy fixtures; find them), and count in
the hand-over how many agy cases were hollow.

## 3. A treecontext call agy refuses is classed a success (minor)

The recordings' account ("Smaller: an agy MCP refusal is classed `success`") saw a refused MCP call journaled
with the `success` exit class. Find out why from the source (agy is not a client whose events state how a call
ended, so the text decides: `classifyExit`). If the fix is a line in the text rule for the refusal's own words
as the fixtures hold them, make it, with a test from a fixture. If it needs a new rule about agy's events or a
shape only the new recordings show, do not build it: write what you found under "For the owner".

## Not yours

- The label of a resume pointer, the instructions card, install's AGENTS.md block (unit u19, working now in
  `src/server/server.ts`, `src/checkpoints.ts`, `src/server/installer.ts`).
- The mutation table's stale rows, `src/subagent-endings.ts`, the docket's fence text (unit u21, working now).
- agy's outer field on an import (recs-turns C6b): the recordings showed agy refuses a fourth field, so nothing
  is built; u21 writes the docket's line.
- Anything that makes agy's hooks stage more or other rows than today.

## Proof

- The scenario of item 1; the migration's test (per-row, as the last re-index migration's); the echo heal's path.
- Item 2 against recorded transcripts: a closed read shown, an open read held, an import by path shown, an
  import by `data` held; and held still when the two lines are missing, reordered, one of them malformed, or
  followed by a third line. A reply text that itself begins "Created At:" (a note's content can say anything)
  must not be stepped into.
- Mutant rows, each red against its target: the agy branch of the index boundary removed; a delete indexed by
  its first line only; the header step made loose (any two lines); the header step applied to another client's
  row; the migration's pre-filter not widened.
- Test files: `tests/persistence/echo-index.test.ts`, `tests/read-echo-view.test.ts`, the migration's new test
  and the last re-index migration's, the agy hook's test files (find them), the shards `journal-recall`,
  `journal-orchestration` and `journal-clients` under `tests/journal/shards/`, `tests/feature-guards.test.ts`;
  and every test file that names a function, constant or reply string you change.
- Typecheck, lint, the docket lint (no new finding beyond your rows), release-scan. `AGENTS.md` names the
  migrations by number: add yours.

Hand-over: `docs/build/beta.6/u20-agy-echoes.md`.
