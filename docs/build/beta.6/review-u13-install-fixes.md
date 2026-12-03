# Review, round 1: u13-install-fixes

Branch `b6/u13-install-fixes` at `d309077`, base `beta.6/scoping`. Brief `docs/build/beta.6/batch3/u13-install-fixes.md`,
hand-over `docs/build/beta.6/u13-install-fixes.md`. Reviewer worked read-only in the builder's worktree; one probe edit
of `src/server/installer.ts` was made and restored (tree clean, HEAD unchanged at the end).

VERDICT: FIX FIRST

Two findings must be fixed first, and both are cheap: install now prints the new `cbm-` "kept" line two to four times
for one file, and the change made one existing mutant row (u9's) stale. The rest of the work matches the brief and the
ruled rows, and every named test passes.

## Findings to fix first

### F1. Install prints the `cbm-` "kept" line twice, or four times when Codex CLI is also installed

`src/server/installer.ts:1669` (`installClaudeHookScripts`) prints `kept <path>: it has no "Installed by: treecontext
install" line, ...` itself, and it also returns the same fact as a `skipped` result. Every caller already prints each
result it gets back: the Claude Code branch prints `  hooks: <path> [skipped — kept: ...]` (line 4362), and the Codex
CLI (line 4176) and Antigravity CLI (line 4190) capture branches call the function again and print their own copy.
Brief item 3 fixes exactly this kind of repeated line on the uninstall side, so this change should not add one on the
install side.

Reproduction (a sandbox home and the real CLI, through `tests/helpers/cli-spawn.ts`): create `~/.claude/projects`,
`~/.claude/hooks/cbm-notes` (text `mine`), run `install --yes`.
- Claude Code only: 2 lines name `cbm-notes`, the bare `kept ...` line and the `  hooks: ... [skipped — kept: ...]`
  line.
- With `~/.codex` present as well: 4 lines, both pairs.

The tests miss it because they assert only `toContain`.

Fix: remove the `console.log` at line 1669, so the result line the caller prints is the one place the fact is said.
Its detail already reads `kept: it has no "Installed by: treecontext install" line, so install did not write it`.
Then update to match:
- the step at `tests/journal/steps/journal-install-u9-record.steps.ts` (the `"cbm-notes" is still there` Then);
- the two `D1769` cases in `tests/server/uninstall-skill-folder.test.ts`;
- the printed line quoted in D1769's `resp:`.

In the Claude-only case, assert that the line appears once (`count(...) === 1`), as the N1 test does. The extra copy
when Codex or agy is also wired follows the existing pattern: each caller lists every script it got back, and today's
`tc-` scripts are listed the same way. Removing that repeat is outside this brief; if the fixer leaves it, they should
say so in the hand-over.

### F2. The change made a mutant row stale: `u9-install-record D1761 [6]`

`tests/mutants/u9-install-record.json`, row `u9-install-record D1761 [6]`: its `find` is
`detail: state === 'no-record' ? "removed without an edit check`. The rewrite of `removeClaudeSkill`'s return moved
that text to `const head = state === 'no-record' ? ...` (installer.ts:3236), so the row now matches 0 times.

Reproduction: `node scripts/mutation-check.mjs "u9-install-record D1761 [6]: a skill the record does not name goes
without the words that it was not checked"` prints `UNCLEAR its text is found 0 times in src/server/installer.ts, not
once: the row is stale`. Before this branch it matched once (I checked against the base's installer.ts).

Fix: re-aim the row. Set `find` to `const head = state === 'no-record' ? "removed without an edit check` and
`replace` to `const head = state === 'never' ? "removed without an edit check`. Then run that row alone and confirm it
is RED against `install-beside-developer-hooks.test.ts -t "an install from before the record"`.

The three `fx17-config` rows that also match 0 times were already stale on the base. They are not this unit's.

## Notes (fix where cheap)

- **N1. The legacy-path seed is unlit and cannot be reached** (`installer.ts:5016`,
  `visitedFiles.add(mcp:${samePath(claudeLegacyMcpPath())})`). A probe mutant that deletes the line survived both
  `uninstall-skill-folder.test.ts` and `claude-config-dir.test.ts` (31 of 31 green). It cannot be lit through the
  record: install never records `~/.claude/.mcp.json` (line 4271 only removes the 0.0.9-beta entry from it, with no
  `wroteIn`), so the record sweep never meets that path. The hand-over says the seed was "needed", which overstates it.
  Either drop the line, or keep it with a comment that says it guards a record no build writes. In both cases, correct
  the hand-over's "Wrong claims" item.
- **N2. The CHANGELOG and README word `cbm-` in slightly different ways.**
  - The CHANGELOG says `cbm-` is a prefix "which an early build once used", then says "No released build wrote a `cbm-`
    script". The two sentences read as contradicting each other.
  - The README files table calls it a prefix "which treecontext also owns", while the CHANGELOG says a `cbm-` script
    "is not treecontext's".

  Suggested CHANGELOG wording: "a prefix that install has cleaned up since the first release, though no released build
  wrote such a script". The README's "owns" follows the brief (review u9 N3), so it is acceptable to leave as it is.
- **N3. The uninstall line reads oddly when more than one file is kept.** It comes out as
  `kept <a>, <b> beside the skill: not a file install wrote, and the folder stays` (installer.ts:5006). Use "not files"
  when there is more than one path.
- **N4. The kept paths travel inside a prose string.** The uninstall print (installer.ts:5004) gets them by splitting
  the result's detail on `'; the folder stays, since it holds '`. The coupling is held today, because the tests check
  the printed kept line. The builder considered a separate field for the kept paths and rejected it, with a reason;
  either way is acceptable.
- **N5 (for the owner, low).** On macOS, Finder's `.DS_Store` inside the skill folder will now keep the folder, and
  uninstall will name `.DS_Store` as a developer's file. This follows the ruling to the letter. Recommendation: leave
  it as it is.

## Boundary inventory

| Door | Foreign party | Stand-in inputs | Who enumerated the "every/never" |
|---|---|---|---|
| `~/.claude/skills/treecontext-reference/` (uninstall) | the developer's files; a launcher that shares one skill folder between profiles through a link; Claude Code, which reads the skill (not run, as in u9) | hand-written `notes.md`; a real `symlinkSync(..., 'dir')`, cited from review u9 N2 | "never says removed while `SKILL.md` stays": the builder, over `removeClaudeSkill`'s branches. I re-walked them: edited means kept whole; absent with other files means null; absent and empty means the empty folder goes; otherwise the file goes, and the folder goes only if it is empty |
| `~/.claude/hooks/cbm-*` (install) | published treecontext builds; the developer's or another tool's scripts | hand-written `cbm-notes` and `cbm-marked`. No recording exists of a marked `cbm-` script, because none was ever written (census below) | "no published build wrote a `cbm-` script": the builder, from `703db72`; I re-ran it over every tag |
| `~/.claude.json` and `~/.claude/.mcp.json` MCP lines (dry-run uninstall) | install's record | a real install in a sandbox home | n/a |
| README and CHANGELOG | the reader; `readme-commands`, `hand-kept-event-lists`, `claude-event-list`, `release-notes-words` | n/a | n/a |

## Rungs

1. **Census against the foreign record: ran.**
   - `git grep cbm- <tag> -- src` over all 7 tags (`v0.1.0-beta.1` to `v0.1.0-beta.5`, including `.2.1` and `.3.1`):
     only `src/server/installer.ts`, 3 to 4 hits each (the prefix constant and comments). `git log -S'cbm-' -- src`
     finds only `703db72`, `2db6677` (fx19, the settings filter) and this branch. The builder's claim holds.
   - Every published tag writes only `SKILL.md` into the skill folder (`skillFilePath`), so no earlier build left
     another file there that uninstall would now wrongly call the developer's.
2. **Mutation: ran.**
   - The 5 u13 rows, with `--all`: 5 RED.
   - u9 row [6]: UNCLEAR, stale (F2).
   - A probe mutant on the legacy seed: survived (N1).
3. **Execution of the built thing: ran.** The real CLI in sandbox homes: install with an unmarked `cbm-` script, with
   Claude Code alone and with Codex CLI added (F1). The new test file's 7 cases also drive the real CLI.
4. **Windows: not run.** The tests use `join`, real paths and `symlinkSync(..., 'dir')`, which has a precedent at
   `install-beside-developer-hooks.test.ts:423`. On Windows, `realDir !== resolve(skillDir)` can differ by drive-letter
   case while the folder is not a link. That is harmless: that branch runs only when the folder is empty, and it
   removes the same folder. The matrix at the merge batch will settle the rest.

## Tests run (one at a time, foreground)

| Test file | Result |
|---|---|
| `uninstall-skill-folder` | 7/7 |
| `installer` | 220/220 |
| `install-beside-developer-hooks` | 19/19 |
| `claude-config-dir` | 24/24 |
| `uninstall-orphan-wrappers` | 4/4 |
| `hooks/sh-dispatch-identity` | 5/5 |
| `journal/shards/journal-install` | 110/110 |
| `readme-commands` | 30/30 |
| `hand-kept-event-lists` | 3/3 |
| `claude-event-list` | 15/15 |
| `release-notes-words` | 15/15 |
| `feature-guards` | 20/20 |
| `mutation-check-selection` | 5/5 |

Also run:
- `npm run typecheck`, `npm run lint`: clean.
- `npm run release-scan`: clean.
- Docket lint (`docketry lint features/DOCKET.md --corpus features`): 134 findings, the same count as the base, none
  for D1768 or D1769.

I found these files by searching `tests/` for the changed functions and strings (`removeClaudeSkill`,
`installClaudeHookScripts`, `removed legacy`, `skill removed from`, `cbm-`, `LEGACY_HOOK`) and for the tests that read
README or CHANGELOG.

## Other checks

- **Brief and ruled rows.**
  - D1768 and D1769 are `[V]` and cite "the owner's ruling of 2026-12-03, in chat", as the brief says.
  - Items 1 to 6 are all built.
  - The README sentence for item 5 matches the code. `home.hooks` comes from `ownedHookView`, so it means
    "treecontext's hooks are in that file", and `clients` means Cursor or VS Code detected.
- **The owner's decisions.** None was taken. Each narrow choice is marked in the code, the row and "For the owner":
  - a `cbm-` script with the marker is still removed;
  - the `ownsClaudeSettingsHook` settings filter is not changed;
  - a dangling shared link is left in place.
- **Private data.** None in the committed files (release-scan is clean, and I read the diff).
- **Scope.** Nothing was touched outside the brief.
- **Binding counts** (the two new scenarios and their steps): hollow 0 / half-lit 0 / vacuous 0 / narrowed 0 / unlit 0
  / absent 0 / mirror 0. In the code, outside the bindings, one line is unlit: N1. The `cbm-` steps assert with
  `toContain` only, which lets F1's repeated line through. F1's fix adds a count assertion.
