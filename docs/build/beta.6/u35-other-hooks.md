# u35-other-hooks: hand-over

Branch `b6/u35-other-hooks`, base `1c76f37` (u30 with its review's notes). Brief: `docs/build/beta.6/batch10/u35-other-hooks.md`.
Rows D1877 `[V]` (the owner's words whole), D1878 and D1879 `[I]`. D1880 is not used. No migration. D1544, D1601 and D1769 stand
as they were.

**One path still takes another tool's hooks out of a live file, and is not fixed here** (item 5 of the brief asks for it first):
a Claude Code `settings.json` that does not parse. See "For the owner", 1.

## What was built

1. **D1877, `93a844d`.** The `cbm-` arm is gone. `ownsClaudeSettingsHook` is deleted, and the merge, uninstall and the list of what
   is left all go through `stripOwnedHooks` (src/server/installer.ts:2986), which asks `hookOwnership` and nothing else. The prefix
   stays only for the scripts folder, under a name that says so (`LEGACY_SCRIPT_PREFIXES`, 1436): D1769's words and behaviour are
   untouched. The three old tests now hold the ruling. Scenario `@D1877`.
2. **D1878, `5f41cd1`, `c44eb78`.** Uninstall's remover for Cursor's and VS Code's (Copilot's) files went by letters: `tc-cursor-` or
   `hooks/cursor/` anywhere in a command. It now goes by `hookOwnership` too (`stripOwnedFlatHooks`, 3162; `removeFlatHooks`, 3185),
   which knows those builds' wrappers and adapters by exact name (src/server/hook-command-owner.ts:51, 59). A developer's line that
   names such a wrapper is kept and said, its wrapper too, in those two files and in Gemini CLI's old settings (`hookCommandsLeft`,
   2933), as D1854 has it elsewhere. A wrapper goes only with install's marker line in it (D1761). Doctor's row for the two files names
   only what its command takes out (`unmanagedHookState`, 6018). Scenario outline `@D1878`.
3. **D1879, `fb46b9b`.** A reinstall with nothing of treecontext's to change writes nothing (`upsertClaudeSettingsHooks`, 2761). It used
   to take its hooks out and append them, so hooks another tool had added since changed place and got treecontext's in their groups.
   Scenario `@D1879`.

`CHANGELOG.md`, `README.md` (section 10), `AGENTS.md`, `features/DESIGN.md` follow.

## Every path that writes a client's hooks (item 5)

One home with 18 commands of other tools in seven files, through install, install, uninstall, with the real command line:

| File | Before | After |
|---|---|---|
| Claude Code's `settings.json` | 7 deleted at install, all `cbm-` | all kept |
| a profile's that install's record names, one of CCS's | same function | all kept |
| Codex CLI's `hooks.json`, and `[hooks]` in its `config.toml` | none lost | none lost |
| Antigravity CLI's `hooks.json` | none lost | none lost |
| Gemini CLI's `settings.json` (the archived sweep) | none lost | none lost |
| Cursor's `hooks.json` | 2 deleted at uninstall | all kept |
| VS Code's Copilot file | 2 deleted at uninstall | all kept |

The audit's table, whole, is now a test in each of them (`tests/server/install-other-tools-hooks.test.ts`). codebase-memory-mcp's own
layout (v0.10.8, seven entries): none of seven left before, seven of seven now.

## codebase-memory-mcp's commands

Transcribed from its source at tags v0.5.6, v0.10.8 and v0.13.0 (`src/cli/cli.c`, `src/cli/config_toml_edit.c`) into
`tests/helpers/other-tools-hooks.ts`, each with the function that writes it. The tool was not built or run.

## Tried and rejected

- Install in a group of its own always, as on Codex CLI: existing tests and the brief have shared groups.
- Text edits for Claude Code's settings, as for Codex's file: a different writer, not a few lines.
- A looser rule for Cursor's old adapters (`dist/hooks/cursor/<name>.js` of any folder): that is another tool's path as well.

## Surprised me

- The reinstall's moves (D1879) were in no finding. The scenario showed them once the other tool's hooks were added after ours.
- Codex refuses `"timeout": 5.0` in `hooks.json`, so the byte-for-byte case uses an escape instead.

## Choices a reviewer may question

- "In its place" is exact (event, group, index) for hooks that were there before install, and at a reinstall that changes nothing.
  At an upgrade or an uninstall, hooks that stand after treecontext's move up; their event, group and order among themselves stay.
- "Byte for byte" is of each hook in a file laid out with two spaces, as install writes. A `settings.json` laid out by hand is laid
  out anew when install changes it, and its comments go. That is as before.
- Doctor's reading was changed too, or its command would have cleared nothing.
- An adapter entry from before beta.1 in a folder not named `treecontext` or `treecontext-mcp` is no longer known. It stays.
- Fixtures changed because no build wrote them so: two wrapper stubs without the marker line, and four paths outside the package folder.
- An uninstall of any client but a hooks-only one now also exits 1 for a developer's line in Gemini CLI's old settings, since that sweep
  runs in each.

## Wrong claims of the notes

- The audit counts six entries in the v0.10.8 layout. Its source writes seven: `PostToolUse` on `Read` as well.

## Tests run

- `installer` 220 and `hook-command-owner` 23. Every `install-*`, `uninstall-*`, `doctor-*` and `claude-*` file, among them
  `install-beside-developer-hooks` 19 and the new `install-other-tools-hooks` 12: 27 files, 286 tests. `codex-hooks`, `codex-install-shapes`,
  `agy-hooks`, `agy-client`, `gemini-retired-sweep`: 164. Four of these failed on fixtures no build wrote (above) and are green after.
- By name: 94 runs of `journal-install` scenarios (uninstall, hook, reinstall, Gemini), some in both groups; 37 of `journal-clients`.
- `feature-guards`, `mutation-table-guard`, `release-notes-words`, `readme-commands`, the two event-list files: green. Typecheck, lint,
  release-scan clean. Docket lint with the corpus: 158 before, 160 after (the two `[I]` rows).
- Codex CLI is the real 0.180.0 with its version line stood in for. Claude Code, Cursor, VS Code, Gemini CLI and codebase-memory-mcp
  did not run. Not run: the full suite, so `run-manifest.ndjson` is left for the merge; Windows; macOS.

## Mutant rows and revert checks

`tests/mutants/u35-other-hooks.json`, 17 rows, all RED: D1877 5, D1878 10, D1879 2. The first row of each puts the old behaviour back and
turns that row's scenario red. Re-aimed, all RED: seven of fx19, four of u30. Also run and RED: every other row of fx19, u13 and u30's
D1853 to D1856 and D1858, and those of u5 and u9 aimed at the installer.

## Binding counts (new steps)

hollow 0 / half-lit 0 / vacuous 0 / narrowed 0 / unlit 0 / absent 0 / mirror 0, by my own reading.

## Not done

- The second sentence of the ruling: nothing built, and no message speaks of it.
- Older, and about treecontext's own hooks only: a full uninstall passes Cursor or VS Code over when its MCP entry's file is gone. It takes
  the wrappers, leaves the entries that name them in the hooks file, and says "Uninstall complete" (run: four entries in Cursor's file).
- Install rewrites Codex's `config.toml` without its comments (it says where the copy is), so the two comment lines round
  codebase-memory-mcp's hooks go. Their text stays byte for byte, and its source also finds them by that text; not run.
- A wrapper that is kept for want of the marker line is named twice by a full uninstall that also visits its client.

## For the owner

1. **A `settings.json` that does not parse.** Install sets it aside as `settings.json.bak`, says so, and writes a fresh one, so every other
   tool's hook is out of the file Claude Code reads. *Example:* one missing bracket and another tool's Stop hook: the run ends "Install
   complete" and the hook is only in the copy. *Why it was left:* the charter has it ("a corrupt config file is backed up, not destroyed"),
   and nothing is lost. *Case against changing it:* an install then stops until the developer corrects the file. *Recommendation:* for this
   file, refuse and name it, as install does for Codex CLI's and Antigravity CLI's hooks files and uninstall does for this one.
2. **D1769's line about `cbm-` scripts.** Install prints "kept: it has no "Installed by: treecontext install" line, so install did not write
   it" for each of codebase-memory-mcp's scripts, at every run, and uninstall says the same: three lines each in the layout above. *Case
   against changing it:* it is your ruling, and it is true. *Recommendation:* drop the `cbm-` prefix from the scripts folder too. No build
   wrote such a script, so the lines tell the developer nothing. One case is worse than noise: a `cbm-` script that carries treecontext's
   line, copied from one of ours, is still deleted while the hook that runs it now stays.
