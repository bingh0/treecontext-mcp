# Unit u14-journal-fixes: journal leftovers of u7, u8 and u12 (ruled 2026-12-03)

Branch `b6/u14-journal-fixes`. Docket range D1772 to D1775. Base: `beta.6/scoping`.
Rules for builder, reviewer and fixer: `docs/build/beta.6/batch2/COMMON.md` (they hold for this batch unchanged).

The owner ruled on 2026-12-03, in chat, after the coordinator put each item to him in plain words with a
recommendation ("agree with the rest"; and "agree with all three, go ahead with the fixes unit" for item 3). New rows
are `[V]` citing "the owner's ruling of 2026-12-03, in chat".

1. **Deleting an id the store does not hold answers `deleted: true`.** Ruled: the reply says the id was not found
   (and deletes nothing). Restore the sentence u7 cut from its scenario ("the reply says the id was not found";
   `docs/build/beta.6/u7-prefix-ids.md`, `docs/build/beta.6/gate-batch2-run-b.md` question 1). Check every caller and
   test that reads the delete reply's shape.
2. **Task notifications Claude Code builds with no task id are read as turns the developer typed** (u8's R2-N2;
   `docs/build/beta.6/gate-batch2-run-b.md`, notes item 4 and question 5; `docs/build/beta.6/u8-notification-end.md`).
   Claude Code 2.1.333 builds some with no task id (a log watch with no watch id, the artifact-room notices);
   `readTaskNotificationOf` needs one. Ruled: fix it, so these read as Claude Code's. Read them as the client's only
   in the shapes the client's builders write (cite the binary version and builder as `tests/journal/standins.ts`
   `builtTaskNotifications` does; check the installed client binary, as u8's fixer did), and correct the stand-in's
   comment (gate notes item 3). This parser is adversarial (D1669, D1754): typed text mixed with a notification stays
   the developer's (D1570); think about a developer who types the tags. Extend the catalogue test (D1755) so these
   shapes are covered.
3. **"Recent user messages" after a compaction lists a message from another Claude session as the developer's**
   (D1571; `src/hooks/shared.ts` near 835 and 908; D1767 left it, "until the owner rules"). Ruled: such a message is
   not listed as the developer's there; say what it is instead or leave it out, whichever matches how the packet
   treats it (D1767: its own group); choose the narrowest and mark it.
4. **The `fork` label of a session candidate has no test** (review u7 note 1; `src/id-prefix.ts:73`): in
   `tests/server/export-prefix.test.ts`, register a fork link for one self session and assert its candidate's kind is
   `fork`, with a mutant row.
5. A CHANGELOG "Unreleased" entry for 1, 2 and 3, in plain words a developer understands without the docket.

Tests: `tests/server/export-prefix.test.ts`, the delete tool's tests (find them), `tests/client-tag-catalogue.test.ts`,
`tests/packet-client-envelope-turns.test.ts`, `tests/developer-turn-forgery.test.ts`, `tests/post-compact-hook.test.ts`,
`tests/journal/shards/journal-reorientation.test.ts`, `tests/journal/shards/journal-recall.test.ts`, the target rows of
`tests/mutants/fx21-turns.json` plus rows you add, `tests/release-notes-words.test.ts`, `tests/feature-guards.test.ts`;
AND search `tests/` for every function, constant and reply string you change and run each file that names them (u11's
lesson). Typecheck, lint, docket lint (no new finding beyond your rows), release-scan. One heavy test command at a time.

Hand-over: `docs/build/beta.6/u14-journal-fixes.md`.
