# beta.6 build batch 8: what holds beside the earlier rules

Read `docs/build/beta.6/batch7/COMMON.md` first, and through it the common files of batches 6, 5 and 2. All hold
for this batch, with these changes.

- Many agents work at once on this machine today: builders of this batch, two fix rounds of batch 7, readers of
  an audit. Run one test command at a time, one test file or one shard, in the foreground, with a time limit. A
  failure that looks like timing or a locked store is run again alone before it is believed, and said in the
  hand-over.
- Batch 7 is NOT merged: u22 (the session rungs, the call record, the drain's heals: `src/server/server.ts`,
  `src/server/ingestion.ts`, `src/persistence/writer-heal.ts`, `src/session-beacon.ts`, `src/dedup-identity.ts`)
  and u23 (Claude Code's `Interrupt`: `src/hooks/interrupt.ts`, `src/interrupted-turn.ts`, the hooks block in
  `src/server/installer.ts`, a new journal-line kind in `src/run-kinds.ts`, `tests/fixtures/`) are in their fix
  rounds on branches of their own. Keep out of those files unless your brief names a function in one, and then
  change that function only.
- Migration 056 is u24's alone. The schema head is 55.
- Docket numbers: only your brief's range. The lint is always run with the corpus:
  `npx docketry lint features/DOCKET.md --corpus features` (144 findings on the base).
- A behaviour the owner ruled on 2026-12-02 is `[V]` citing that ruling with the note's part and item; every
  reading of your own beyond the ruled words goes into a row marked `[I]`, never into the `[V]` row, with a
  `[ruled:]` tag in `features/DESIGN.md`.
- When you edit `README.md`, run the shard `tests/journal/shards/journal-clients.test.ts` too: it reads sentences
  of the README's team section.
- `tests/mutation-table-guard.test.ts` is run after your last change.
