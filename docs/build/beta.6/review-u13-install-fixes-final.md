# Review, final round: u13-install-fixes

Branch `b6/u13-install-fixes` at `50fbe42` (fix round 2), base `beta.6/scoping`. This round checked: the round-2
review `docs/build/beta.6/review-u13-install-fixes-2.md`, and the "Fix round 2" section of the hand-over
`docs/build/beta.6/u13-install-fixes.md`. The reviewer worked in the builder's worktree. Two probe edits of
`src/server/installer.ts` were made and restored, so the tree is clean and HEAD is unchanged at `50fbe42`.

VERDICT: MERGEABLE WITH NOTES

All four round-2 items are fixed, and the round did nothing else. The docket lint runs again and gives 134 findings,
none for D1768 or D1769. Both new test assertions fail when the defect they guard is put back. One note is left; it
needs no fix.

## Round-2 items: each checked

| Round 2 | Status | How checked |
|---|---|---|
| R2-F1 (D1769's `resp:` had square brackets, so the lint refused the docket) | **Fixed.** The quote now reads "install's result line for the script, status `skipped`, with the words `kept: it has no "Installed by: treecontext install" line, so install did not write it`, said once". It has no square brackets. The meaning is the same. | `npx docketry lint features/DOCKET.md --corpus features`: exit 0, `findings: 134`. D1768 and D1769 appear only in the info list "visionary-tagged relations", as D1760 and D1761 do. Neither is a finding. |
| R2-N1 (CHANGELOG wording) | **Fixed**, word for word as suggested: "whose name starts `cbm-` (a prefix install has cleaned up since the first release)". | Diff read. `release-notes-words`: passed. |
| R2-N2 (the plural "not files" line was untested) | **Fixed.** The first D1768 case now keeps `notes.md` and `todo.md` beside the skill. It checks that both are unchanged, and it matches `beside the skill: not files install wrote, and the folder stays`. | Mutant probe: the ternary was forced to `'a file'`. The case went red (1 failed of 7). Restored, the case is green. |
| R2-N3 (the `cbm-notes` step's count missed the old duplicate line) | **Fixed.** The step counts the lines that name the path alone and expects 1, then checks that this line carries the "kept" words. | Revert probe: the removed `console.log(\`kept ${scriptPath}: ${why}\`)` was put back after `installer.ts:1668`. The scenario "install keeps a script of the developer's whose name starts "cbm-" and names it" went red with `expected 2 to be 1`. Restored, it is green. |

## Note (no fix needed)

- **N1. The plural case no longer asserts the `kept <path> beside the skill` form.** In
  `tests/server/uninstall-skill-folder.test.ts`, the assertion `kept ${notes.md} beside the skill` became a check that
  the output contains the `notes.md` path. The case also does not check that `todo.md` is named. The plural line's
  ending is still matched. The `kept <path> beside the skill` form is still asserted for one file, in the same file
  (the link case) and in `journal-install-u9-record.steps.ts:209`. So the loss is small: if the line dropped the second
  file's name, no test would see it. Adding `expect(r.out).toContain(join(dir, 'todo.md'))` would close this. It is
  optional.

## Rungs

1. **Census against the foreign record: not re-run.** This round changed no behaviour in `src/`. It changed a docket
   line, the CHANGELOG and two tests.
2. **Mutation: ran, as two probes.** The plural mutant: RED. The duplicate-line revert against the step: RED. The round
   added no mutant row, so no row needed running. The existing rows cover code this round did not touch.
3. **Execution of the built thing: ran.** The tests run the real CLI in sandbox homes (`uninstall-skill-folder`, and
   the `journal-install` shard).
4. **Docket lint: ran.** 134 findings, exit 0.
5. **Windows: not run.** This round changed no path handling.

## Tests run (one at a time, foreground)

| Test file | Result |
|---|---|
| `tests/server/uninstall-skill-folder.test.ts` | 7/7 |
| `tests/release-notes-words.test.ts` + `tests/feature-guards.test.ts` | 35/35 |
| `tests/journal/shards/journal-install.test.ts` | 110/110 |

Also run:
- `npm run typecheck`: held at 0 errors.
- `npm run lint`: exit 0.
- `npm run release-scan`: 1344 files clean.

## Other checks

- **Scope.** The round touched only `CHANGELOG.md`, `features/DOCKET.md` (D1769's `resp:` line only), the two named
  tests and the hand-over.
- **Hand-over.** It has a "Fix round 2" section, and that section lists the docket-lint run and its count. The count
  matches what I got.
- **The owner's decisions.** The round made none.
- **Private data.** None. release-scan is clean, and I read the diff.
- **Commit trailer.** `Claude Sonnet 5.5`. Round 2 already noted this as no finding.
