# beta.6 build batch 5: what holds beside batch 2's rules

Read `docs/build/beta.6/batch2/COMMON.md` first: its rules for builder, reviewer and fixer hold for this batch,
with these changes.

- Nobody answers questions while a unit runs. A choice that is the owner's is not decided: make the narrowest
  choice that keeps the brief's ruled behaviour, mark it in the code comment and the hand-over, and write it under
  "For the owner" with a recommendation.
- The owner ruled on the three notes on 2026-12-02 (recs-reads, recs-turns, recs-smalls: every item as the
  coordinator recommended). A docket row for a behaviour your brief names as ruled is written `[V]`, citing "the
  owner's ruling of 2026-12-02, by a structured question: the option he chose, in the coordinator's wording", with
  the note's part and item. Anything else you add is `[I]`. Follow the grammar of the rows D1750, D1765 and D1772.
- The notes are outside the repository; their folder is in your prompt. They are reference, read-only, written on
  2026-12-01: line numbers in them have moved. Verify every claim you build on against the source, and list each
  one you found wrong.
- Three builders work at the same time, each in a worktree of its own. Run one test command at a time, in the
  foreground, with a time limit. No full suite: the coordinator runs it once on the merged head.
- No unit of this batch takes a migration. The next free number is 055 and belongs to a later unit. If you find
  you cannot build the ruled behaviour without one, stop, and say so in the hand-over.
- Each brief names the functions the other two units change. Keep out of them. Add tests at the end of a test
  file, or in a new file, so that two units' tests merge without a conflict.
- A behaviour a developer or an agent sees gets a line under "Unreleased" in `CHANGELOG.md`, in words a developer
  understands without the docket, and the paragraph of `AGENTS.md` or `README.md` that describes it is brought
  up to date. `tests/release-notes-words.test.ts` reads the changelog: run it.
- A hand mutation goes into the mutation table as a row in a file of your unit under `tests/mutants/`
  (`node scripts/mutation-check.mjs --changed beta.6/scoping`), not into a scratch script.
