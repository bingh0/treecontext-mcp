# u39-kept-copy: an edit made before the upgrade is kept as a copy

Branch `b6/u39-kept-copy`, from c6e82c5. Brief: `docs/build/beta.6/batch12/u39-kept-copy.md`. Rows D1890 (`[V]`, the
owner's ruling of 2026-12-26) and D1891 (`[I]`). D1892 to D1894 are not used. No migration.

## Built

- `keepEditedCopy` (src/server/installer.ts:1378): a file install's record does not name is no longer passed over. Where
  its bytes differ from what install is about to write, it is copied to `replaced/<UTC moment>/`, by the code D1762 had,
  and the file's line says: "the file is from an earlier install that left no record of it, so install cannot tell an
  edit of yours from an older build's text: a copy of it as it was is kept at ...". The function now gives the words of
  the line itself, for both reasons.
- Its three callers: the launcher (:1689), the hook scripts (:1759), the skill (:3433). Each asks it in a dry run too,
  which copies nothing and says "would be kept at .../<UTC moment>/..." (D1891).
- README (upgrade notes, and the record's row in the table), CHANGELOG (a new entry; the last sentence of the D1758
  entry), `docs/security.md` (the row of `replaced/`), `AGENTS.md`, `features/DESIGN.md`.

### Every file install writes whole

| File | Copy |
| --- | --- |
| the skill's `SKILL.md`; the 14 hook scripts; the launcher `tc-mcp-serve` | yes. A test holds this list against the whole files install's own record names |
| settings and MCP files, `config.toml` of Codex and of treecontext, Codex's and agy's hooks files | none needed: install changes its own part and keeps the developer's |
| the instruction block in the global `AGENTS.md` and `GEMINI.md` | none: only the text between treecontext's markers is replaced. An edit inside them is lost, as before; see "For the owner" |
| a `cbm-` script with install's marker line; on Windows, a `tc-` script with no `.cmd` | none: install removes these and does not replace them, as before |

## Run against the published 0.1.0-beta.5

In throw-away homes, printed first. beta.5's record holds `idleCompaction` and `toolApprovals`, and no list of files.

| Run | Seen |
| --- | --- |
| beta.5's install, an edit to the skill and to `tc-stop`, then this build's dry run | 15 lines with "would be kept"; no `replaced/` folder |
| this build's install, from the worktree | 15 copies in one folder, each equal to the file before (`cmp`), the skill and `tc-stop` among them; the edits are gone from the files in place |
| the same again | no line, no new copy |
| the build of the base, c6e82c5, over the same start | no line, no copy, the edit in `tc-stop` gone: red without the fix |
| as npm upgrades: one package folder, beta.5's `dist` replaced by this build's, `tc-stop` edited | **three copies**: `tc-stop`, the skill and `tc-session-reminder`. The other scripts are the same text in both releases and read `[unchanged]` |

The 15 copies of the first runs come from the package's path, which every script holds: it differed there, and does not at an
npm upgrade in place. After a change of the Node version under nvm it can.

## Rejected

- Telling an unedited old file by its hash: the brief forbids it.
- One line for all copies: the brief asks for the file's own line.

## Surprises

- D1762's dry run said nothing of a copy, though the brief reads as if it did. The words are D1891's, for both reasons.
- `tests/server/install-u30-fixes.test.ts` ("each is replaced in one step") lays an install with no record and expected a
  bare `[updated]` on 15 scripts. D1890 ends that, so it now expects the new words. Nothing else in it changed.
- Rows re-aimed because the code moved: u9 D1762 [1] to [3], u30 D1858 [11], u38 [13].

## What a reviewer may question

- **"from an earlier install that left no record of it"** is also said where the record was deleted or cannot be read, and of
  a file at that path that treecontext never wrote. The copy is right there; the words are then a guess.
- **The folder is named when each file is copied**, as D1762 has it, so an install that crosses a second makes two folders.
  Each line names its own.
- **A script install cannot read** (mode 000) is replaced with no copy and no word, as before this unit.
- **Going back to beta.5 and forward again**: the record then names the file with this build's hash, so beta.5's text is
  called "edited since install wrote it" and copied. D1762 as built; read in the source, not run.
- The scenario and the tests make the earlier install from this build's own, with the list taken out of its record and other
  text in the files. No test can count on a released version on the machine; the run above is the check against one.

## Tests

- `install-kept-copy` (new, 2), `installer`, `install-u30-fixes`, `install-beside-developer-hooks`, `install-state`,
  `install-state-locked`, `readme-commands`, `claude-config-dir`, `uninstall-lost-record`, `uninstall-skill-folder`: 401 of
  402 passed. The one, "8 processes by 20 coupled updates" of `install-state`, met a locked database; run again alone that
  file passed whole. This unit does not touch `install-state.ts`.
- The shard `journal-install` and `release-notes-words`: 160 passed.
- `node scripts/mutation-check.mjs --changed c6e82c5`: every selected row RED, no survivor. It stopped once, at the u30
  test above, and was run again after the fix. Ten rows are new (`tests/mutants/u39-kept-copy.json`).
- Revert check: rows D1890 [1] and [2] are the old behaviour, RED in the test and in the scenario.
- `feature-guards`, `mutation-table-guard`: passed (the absence guard first refused one step, which now reads the lines it
  expects; the ten new rows were run again after it, all RED). Typecheck, lint, release-scan clean. Docket lint with the corpus: 206
  before, 207 after, the one being D1891's `[I]`.
- Not run: the full suite, Windows, macOS, a live client. `run-manifest.ndjson` lacks the new scenario until a full run.

## For the owner

**An edit inside treecontext's block in a global `AGENTS.md` or `GEMINI.md` is replaced with no copy.** Example: you change a
line between the two markers in `~/.codex/AGENTS.md`; the next install that writes the block puts its own text back and says
`[updated]`. Against changing it: the block is marked as treecontext's, your text outside it is kept, and a copy at every
upgrade is more noise. Recommendation: leave it. It was there before this unit, and nothing here changes it.

## Counts, new bindings

hollow 0, half-lit 0, vacuous 0, narrowed 1 (the earlier install is made from this build's, not a published one), unlit 0,
absent 1 (Windows: the paths and `.cmd` names are written for it, not run), mirror 0.
