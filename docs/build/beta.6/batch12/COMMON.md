# beta.6 build batch 12: what the owner ruled on 2026-12-26

Read `docs/build/beta.6/batch10/COMMON.md` first, and through it the common files of batches 8, 7, 6, 5 and 2. All hold
for this batch, with these changes.

- Every unit built before this batch is merged: the base is `beta.6/scoping` at the commit your prompt names. No unit is
  on a branch of its own any more, so the "keep out of" lists of the earlier files are over. The schema head is 56.
- The owner ruled on 2026-12-26, in chat, on the coordinator's recommendations after the case against each was put to
  him. A row for a behaviour your brief names as ruled is `[V]` citing that ruling; every reading of your own beyond the
  ruled words is `[I]`, with a `[ruled:]` tag in `features/DESIGN.md`.
- This is a polish release. Build what the brief lists and nothing beside it. Where a fix turns out to need a choice the
  docket does not settle, take the narrowest choice that can be undone, mark it `[I]`, and write it under "For the owner"
  with an example, the case against and a recommendation.
- Three units are built at the same time. u39 changes `src/server/installer.ts` (the skill's and the hook scripts'
  writes). u40 changes doctor and the session start's told-once lines. u41 changes `src/hooks/post-compact.ts`, the
  compaction summary's row and its reads. A unit that finds it must change another's file changes one function there and
  says so in the hand-over.
- No migration, unless your brief says so. If you find you need one, stop and say so in the hand-over.
- Everything that installs, uninstalls or starts a client runs in a throw-away home (HOME, `CODEX_HOME`, npm's prefix),
  printed and checked before the command. The real home and the real `~/.treecontext` are never written.
- The machine is shared. One test command at a time, in the foreground, with a time limit; no full suite and no run of
  the whole mutation table: your own rows, by `node scripts/mutation-check.mjs --changed <base>`.
- The changelog entry goes under "Unreleased", says what was wrong and since which release, and is held by
  `tests/release-notes-words.test.ts` where that test reads it. A README sentence you change is run as written.
- Hand-over: `docs/build/beta.6/<unit>.md`, with: built (file:line), rejected, surprises, the choices a reviewer will
  question, tests run with results, revert checks, "For the owner", and the binding counts (hollow, half-lit, vacuous,
  narrowed, unlit, absent, mirror).
