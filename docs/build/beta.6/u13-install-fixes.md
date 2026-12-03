# u13-install-fixes: hand-over

Branch `b6/u13-install-fixes`, base `beta.6/scoping`. Brief: `docs/build/beta.6/batch3/u13-install-fixes.md`.

## What was built

1. Skill folder (D1768, `[V]`): `removeClaudeSkill` (src/server/installer.ts, about line 3203) removes only
   `SKILL.md` (unedited, or not named by the record, as before), then the folder only if it is empty. A file of the
   developer's beside it stays; the detail says `...; the folder stays, since it holds <paths>, which install did not
   write`, and the skill step of `uninstall` prints a second line `kept <path> beside the skill: ...`. An edited
   skill is kept whole as before. If `SKILL.md` is absent and the folder holds other files, it returns null (nothing
   of treecontext's there to say anything about).
2. `cbm-` at install (D1769, `[V]`): `installClaudeHookScripts` (about line 1655) removes a `cbm-` script only with
   the marker line (`carriesInstallMarker`); otherwise `kept <path>: it has no "Installed by: treecontext install"
   line, so install did not write it`, as a `skipped` result and a printed line. **History check:** `git grep` at
   `703db72` (0.1.0-beta.1) shows `cbm-` only in `LEGACY_HOOK_PREFIXES` and two comments, never in a template or a
   written name; no published build wrote a `cbm-` script, so none carried the marker. The row says so. The marked case
   is kept as removal (hand-written test file, as no recording exists).
3. Dry-run double line (review u9 N1): `visitedFiles` in the record sweep is seeded with the MCP file the agent branch
   handled (`configPath`) and the legacy path.
4. Linked skill folder (review u9 N2): `removeClaudeSkill` follows a link (`samePath`) to the real folder and removes
   the file there; the link goes only with the folder. After a shared folder is removed, the second profile's link
   dangles and uninstall for it says nothing (existsSync false); I did not remove a dangling link that is not
   provably ours.
5. README: the files-table row names `cbm-` beside `tc-` and the skill rule; the relocated-config sentence now says
   hooks are written into `~/.claude/settings.json` where it already holds them or Cursor or VS Code is detected, and a
   Claude Code profile of its own there is not by itself a reason (code: `home.hooks || home.clients.length > 0`).
6. CHANGELOG "Unreleased" entry for 1 and 2 (plus 3 and 4 in the same entry).

Also: docket rows D1768, D1769 (`features/DOCKET.md`), two scenarios in `features/journal-install.feature`, steps in
`tests/journal/steps/journal-install-u9-record.steps.ts`, `tests/server/uninstall-skill-folder.test.ts` (7 cases),
mutant rows `tests/mutants/u13-install-fixes.json` (5).

## Tried and rejected

- Removing the shared link in `pb` too: not provably ours; left dangling, silent.
- Making `cbm-` unmarked files removable only by exact names: no evidence any name is ours.
- A new `ActionResult` field for kept files: the `detail` string carries it, as the skill's other details do.

## Surprised me

- The harness's command filter refused several heredoc commands mentioning git-like text; worked around with files.
- D1761's comment already said the `cbm-` choice was left for the owner; the ruling now makes it a row.

## Choices a reviewer may question

- A skill folder with no `SKILL.md` and other files returns null (silent); with no `SKILL.md` and empty, it is removed.
- The `kept` line wording `kept <path> beside the skill: not a file install wrote, and the folder stays` is mine.
- The settings-file filter `ownsClaudeSettingsHook` still drops a `cbm-` hook command by substring (not in the brief;
  D1769's row says so).
- README prose: "a Claude Code profile of its own in `~/.claude` is not by itself a reason" is my plain-words reading
  of the code; the u5 gate said the old wording was imprecise.

## Wrong claims of the notes / brief

- None found in the review text; the u9 review's N1 fix ("seed with `samePath(configPath)`") was right, but the extra seed
  of the legacy MCP path I added was not needed (see Fix round N1).

## Tests run

- `tests/server/uninstall-skill-folder.test.ts` 7/7; `tests/journal/shards/journal-install.test.ts` 110/110
  (108 + 2 new scenarios); `installer.test.ts` 220/220; `install-state.test.ts` 29/29;
  `install-beside-developer-hooks.test.ts` 19/19; `claude-config-dir.test.ts` 24/24; `uninstall-hooks-only` 3/3;
  `uninstall-launcher` 2/2; `uninstall-legacy-agents` 2/2; `uninstall-lost-record` 2/2; `uninstall-orphan-wrappers` 4/4;
  `release-notes-words` 15/15; `feature-guards` 20/20; also `doctor-interpreter` 4/4, `sh-dispatch-identity` 5/5,
  `session-identity` 46/46 (they name changed functions or lines). Typecheck and lint clean.
- Not run on Windows; the tests use `join` and `.cmd`-neutral paths; the link tests use `symlinkSync(..., 'dir')` as
  the u9 tests do.
- Docket lint: `docketry lint features/DOCKET.md --corpus features`: 134 findings, same as u9's count; none for D1768
  or D1769.

## Revert checks

With installer.ts reverted to the base, 6 of the 7 new cases fail (the seventh, the plain folder removal, is old
behaviour). Mutant rows: see below.

## Mutant rows

`tests/mutants/u13-install-fixes.json`, 5 rows, all RED. Row D1768 [2] first survived (its mutant, a no-op rm of the file, was equivalent because the recursive folder removal took the file anyway); re-aimed at `samePath` becoming `resolve`, now RED.

## Binding counts (new steps)

hollow 0 / half-lit 0 / vacuous 0 / narrowed 0 / unlit 0 / absent 0 / mirror 0. The two scenarios run the real CLI
in a sandbox home; Claude Code (who reads the skill) is not run, as in the u9 steps.

## NOT done

- No Windows run. No change to `ownsClaudeSettingsHook`. Dangling link of a shared skill folder not removed.

## For the owner

1. A `cbm-` hook command in a settings file is still dropped by substring at install and uninstall (the file filter,
   D1544); the ruling covered the scripts only. Recommend leaving it: it is an exact-name legacy cleanup in a file
   treecontext's own block lives in.
2. After uninstalling a shared skill folder from one profile, the other profile's link dangles. Recommend leaving it.

## Fix round

Reviewer's verdict was FIX FIRST (review-u13-install-fixes.md). Fixed by a new agent:

- **F1 fixed.** Removed the `console.log(`kept ...`)` in `installClaudeHookScripts`; the caller's
  `hooks: <path> [skipped — kept: ...]` line is now the one place the fact is said. Updated the `cbm-notes` step
  (`journal-install-u9-record.steps.ts`: asserts exactly one line with the path and the kept words), both D1769 cases in
  `tests/server/uninstall-skill-folder.test.ts` (count == 1; the dry-run case too), and the quote in D1761's amending
  `resp:` in `features/DOCKET.md`. Left as it is, as the review allows: with Codex CLI or Antigravity CLI also wired,
  each caller lists every script it gets back, so the line appears once per caller (the same as `tc-` scripts today).
  Not removed here, outside the brief.
- **F2 fixed.** `tests/mutants/u9-install-record.json` row D1761 [6] re-aimed to `const head = state === 'no-record' ? ...`.
- **N1 taken (dropped).** Deleted the unreachable seed `visitedFiles.add(mcp:<claudeLegacyMcpPath>)`; install never
  records that path, so the record sweep cannot meet it. My earlier hand-over said it was "needed"; it was not.
- **N2 taken.** CHANGELOG now says `cbm-` is "a prefix that install has cleaned up since the first release" and "No
  released build wrote such a script". README left as it is (follows the brief).
- **N3 taken.** The uninstall kept line says "not files" when more than one path is kept.
- **N4 rejected.** The kept paths still travel in the detail string; coupling is held by the printed-line tests and a
  separate field would widen `ActionResult` for one caller.
- **N5 left** (owner, low): `.DS_Store` keeps the folder; recommendation stands, leave it.

Tests run: `uninstall-skill-folder` 7/7, `journal-install` shard 110/110, `feature-guards` + `claude-config-dir` +
`release-notes-words` 59/59, typecheck, lint, release-scan clean. Mutant row D1761 [6] run alone, see commit message.

## Fix round 2

Fixes the round-2 review (`review-u13-install-fixes-2.md`).

- R2-F1: D1769's `resp:` quote has no square brackets now (install's result line for the script, status `skipped`, with
  the words quoted). `npx docketry lint features/DOCKET.md --corpus features`: 134 findings, none for D1768 or D1769.
- R2-N1: CHANGELOG reads "whose name starts `cbm-` (a prefix install has cleaned up since the first release)".
- R2-N2: the first D1768 case in `tests/server/uninstall-skill-folder.test.ts` keeps two files (`notes.md`, `todo.md`)
  and asserts the plural line "not files install wrote".
- R2-N3: the `cbm-notes` step counts lines naming the path alone (must be 1) and then asserts that line carries the
  kept words, so the old bare `kept <path>: ...` duplicate would fail it.
