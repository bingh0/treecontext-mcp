# Review, round 2: u13-install-fixes

Branch `b6/u13-install-fixes` at `d3d9a9b` (the fix round), base `beta.6/scoping`. Brief
`docs/build/beta.6/batch3/u13-install-fixes.md`, hand-over `docs/build/beta.6/u13-install-fixes.md` (its "Fix round"
section), round 1 `docs/build/beta.6/review-u13-install-fixes.md`. Reviewer worked read-only in the builder's worktree;
one probe edit of `src/server/installer.ts` was made and restored (tree clean, HEAD unchanged at `d3d9a9b`).

VERDICT: FIX FIRST

Both round-1 findings are fixed, and every named test and mutant row passes. But the fix round's new wording of
D1769's `resp:` makes the docket lint refuse the whole docket, where before it ran with 134 findings. The fix is one
line.

## Finding to fix first

### R2-F1. D1769's `resp:` quote now breaks the docket lint (refused, exit 2)

`features/DOCKET.md:9348`. The fix round quoted the install line as
`hooks: <path> [skipped — kept: it has no "Installed by: treecontext install" line, so install did not write it]`.
docketry reads any bracketed group in a `resp:` as a provenance tag, so the lint stops on the whole file:

```
$ npx docketry lint features/DOCKET.md --corpus features
refused (line 9348): D1769 resp: provenance tag [skipped — kept: it has no "Installed by: treecontext install" line, so install did not write it] is outside the set V I>V I+V I ?
exit 2
```

The same command on `d309077:features/DOCKET.md` (the commit before the fix round) gives `findings: 134`, as round 1
recorded. No test or CI step runs the docket lint (`feature-guards` passed), so only running the lint shows this.
The fix-round section of the hand-over does not list a docket-lint run.

Fix: write the quote with no square brackets. For example: `(install's result line for the script, status
`skipped`, with the words `kept: it has no "Installed by: treecontext install" line, so install did not write it`,
said once)`. Then run `npx docketry lint features/DOCKET.md --corpus features` and confirm 134 findings, none for
D1768 or D1769.

## Notes (fix where cheap)

- **R2-N1. The CHANGELOG sentence the fix round reworded does not read correctly.** It now says "every script in
  `~/.claude/hooks` whose name starts `cbm-`, that install has cleaned up since the first release". The words after
  the comma do not attach to anything. Suggested wording: "whose name starts `cbm-` (a prefix install has cleaned up
  since the first release)".
- **R2-N2. The plural "not files" (round-1 N3) is not tested.** The plural line is new in
  `installer.ts:5005-5007`, and no test keeps two files beside the skill. A mutant that always says `'a file'` would
  survive. This is a cosmetic print, so a test is optional. One way: add a second file to the first D1768 case in
  `uninstall-skill-folder.test.ts`, and assert on the plural line.
- **R2-N3. The `cbm-notes` step's "once" count does not catch the old duplicate line.** In
  `journal-install-u9-record.steps.ts:221-223`, the step counts the lines that contain both the path and
  `kept: it has no ...`. The removed bare line read `kept <path>: it has no ...`, which does not contain
  `kept: it has`, so the step would still count 1 if that line came back. The unit test catches the duplicate:
  `count(r.out, join(hooks, 'cbm-notes')) === 1` in `uninstall-skill-folder.test.ts`. I confirmed this with a revert
  probe (below). Optional fix: in the step, count by the path alone, as the unit test does.

## Round-1 findings: each checked

| Round 1 | Status | How checked |
|---|---|---|
| F1 (the `cbm-` kept line said 2 to 4 times) | **Fixed.** The `console.log` was removed at `installer.ts:1669`. The caller's `hooks: <path> [skipped — kept: ...]` line (`installer.ts:4361`) is now the only place the fact is said. The extra copy when Codex or agy is also wired is left, and the hand-over says so (the review allowed this). | Revert probe: I put the `console.log` back, and `uninstall-skill-folder.test.ts -t D1769` went red (1 failed). I restored the file, and the test is green. |
| F2 (u9 mutant row D1761 [6] stale) | **Fixed.** The row was re-aimed at `const head = state === 'no-record' ? ...`. | `mutation-check.mjs --all "u9-install-record D1761 [6]: ..."`: control GREEN, mutant RED. |
| N1 (unreachable legacy-path seed) | **Taken.** The line was dropped, and the hand-over's wrong claim was corrected. | Diff read. The `N1` u13 mutant row is still RED. |
| N2 (CHANGELOG and README wording of `cbm-`) | **Taken**, but the new sentence does not read correctly (R2-N1). The README was left as it is, which round 1 allowed. | Diff read. |
| N3 (plural) | **Taken.** It is untested (R2-N2). | Diff read. |
| N4 (kept paths travel inside the detail string) | **Rejected, with a reason.** A separate field would widen `ActionResult` for one caller. Acceptable. | Hand-over read. |
| N5 (`.DS_Store`) | **Left for the owner**, as recommended. | Hand-over read. |

## Rungs

1. **Census against the foreign record: not re-run.** The fix round did not change the `cbm-` census or the skill
   folder's contents per tag. Round 1's census holds.
2. **Mutation: ran.**
   - The u9 row D1761 [6]: RED.
   - All 5 u13 rows, with `--all`: 5 RED.
   - A revert probe of F1's fix: red, as above.
3. **Execution of the built thing: ran**, through the tests that drive the real CLI in sandbox homes
   (`uninstall-skill-folder` and the `journal-install` shard).
4. **Docket lint: ran.** It refused the file (R2-F1).
5. **Windows: not run.** The fix round changed no path handling.

## Tests run (one at a time, foreground)

I searched `tests/` for every string and function the fix round touched: `cbm-`, `claudeLegacyMcpPath`,
`so install did not write it`, `beside the skill`, `CHANGELOG.md`. The search found the files below, plus
`installer.test.ts`. I also ran the named guard files.

| Test file | Result |
|---|---|
| `server/uninstall-skill-folder` | 7/7 |
| `release-notes-words` | 15/15 |
| `feature-guards` | 20/20 |
| `server/claude-config-dir` | 24/24 |
| `server/install-beside-developer-hooks` | 19/19 |
| `journal/shards/journal-install` | 110/110 |
| `server/installer` | 220/220 |

Also run:
- `npm run typecheck`: held at 0 errors.
- `npm run lint`: clean.
- `npm run release-scan`: clean.
- Docket lint: **refused** (R2-F1).

## Other checks

- **Brief and ruled rows.** They are unchanged apart from D1769's `resp:` quote, which now names the line install
  really prints. That is right in substance, but it is written in a form the lint rejects.
- **The owner's decisions.** The fix round took none.
- **Private data.** There is none: release-scan is clean, and I read the diff.
- **Scope.** The fix round touched only what round 1 named.
- **Commit trailers.** They read `Claude Sonnet 5.5`, where COMMON.md gives the plain `Claude`. Recent commits on the
  base also name the model, so this is no finding.
- **Binding counts** (the two u13 scenarios and their steps): hollow 0 / half-lit 0 / vacuous 0 / narrowed 1 / unlit 0
  / absent 0 / mirror 0. The narrowed one is the `cbm-notes` step's count (R2-N3); the unit test covers what the step
  misses.
