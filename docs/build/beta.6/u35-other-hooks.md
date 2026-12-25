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
| Codex CLI's `hooks.json`, and `[hooks]` in its `config.toml` | none lost | none lost; a hook that stands after treecontext's loses Codex's trust at an uninstall (below) |
| Antigravity CLI's `hooks.json` | none lost | none lost |
| Gemini CLI's `settings.json` (the archived sweep) | none lost | none lost |
| Cursor's `hooks.json` | 2 deleted at uninstall | all kept |
| VS Code's Copilot file | 2 deleted at uninstall | all kept |

Codex keys its trust by a hook's place. Another tool's hook that stands after treecontext's moves up when treecontext's go, and Codex does
not run it until the developer trusts it again. Uninstall names each: "taking treecontext's hooks out moved your hook ... to ...: Codex will
ask you to trust it again with /hooks". An upgrade from the copy an earlier release wrote with its flag does the same. The code is as D406
(ratified by D460) has it. See "For the owner", 3.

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
- An adapter entry from before beta.1 in a folder not named `treecontext` or `treecontext-mcp` (a checkout under another name) is no longer
  known. It stays, and neither uninstall nor doctor names it. The base took it out. See "For the owner", 4.
- Fixtures changed: two wrapper stubs without the marker line, which no build wrote; and four paths outside the package folder. Of those,
  the one in `doctor-unmanaged-hooks.test.ts` (`old-checkout/ts/dist/hooks/vscode/`) was a real state, from a tester's field report on a
  build from before beta.1. It was changed because the rule changed, not because no build wrote it. No published build wrote one.
- An uninstall of any client but a hooks-only one now also exits 1 for a developer's line in Gemini CLI's old settings, since that sweep
  runs in each.

## Wrong claims of the notes

- The audit counts six entries in the v0.10.8 layout. Its source writes seven: `PostToolUse` on `Read` as well.

## Tests run

- `installer` 220 and `hook-command-owner` 23. Every `install-*`, `uninstall-*`, `doctor-*` and `claude-*` file, among them
  `install-beside-developer-hooks` 19 and the new `install-other-tools-hooks` 12: 27 files, 286 tests. `codex-hooks`, `codex-install-shapes`,
  `agy-hooks`, `agy-client`, `gemini-retired-sweep`: 164. Four of these failed on the fixtures named above and are green after.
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
3. **Codex's trust of another tool's hook, at an uninstall.** D1877 ("should not affect other hooks") is newer and wider than D460.
   *Example:* codebase-memory-mcp adds its SessionStart hook after treecontext's. Before the uninstall Codex 0.180.0 says
   `session_start:1:0 trusted`; after it, `session_start:0:0 modified`, and the hook does not run until it is trusted again. *Option:* where
   another tool's group stands after treecontext's, leave an empty group in the place of treecontext's. The reviewer tried it with the real
   Codex: the hook stays trusted, with no warning. *Case against:* an uninstall then leaves `{"hooks": []}` in the file, which nobody takes
   out later, and D406's words change. *Recommendation (the reviewer's, and mine):* do it, in a unit of its own. Nothing is built.
4. **Hooks of a build from before beta.1, run from a checkout under another name, are left without a word.** *Example:*
   `node ".../old-checkout/ts/dist/hooks/vscode/session-start.js"` in the Copilot file: uninstall says "Uninstall complete" and doctor's row
   is `[ok]`. *Option:* uninstall and doctor name such a line in Cursor's and VS Code's files as one to look at by hand, and take nothing.
   *Case against:* `dist/hooks/cursor/<name>.js` is as likely another tool's path. Doctor would then call another tool's working hook a
   problem, at each run, and no published build is concerned. *Recommendation:* leave it.

## After the review

By a new agent, on `docs/build/beta.6/review-u35-other-hooks.md` (MERGEABLE WITH NOTES). Nothing under `src/` changed.

- **Note 1, done.** The changelog says builds from before `0.1.0-beta.1` wrote into Cursor's and VS Code's files, and that no release did.
- **Note 2, words only.** `README.md` section 10, `CHANGELOG.md` and the table above say what happens to Codex's trust and quote the line
  uninstall prints. The option is 3 under "For the owner".
- **Note 3, not built.** Naming such a line is not a few lines: it needs a second, looser reading of whose a hook is in uninstall and in
  doctor, which D1878 has just ended, a choice of exit code, and it would name other tools' hooks. The sentence about the fixtures is
  corrected above; the question is 4 under "For the owner".
- **Note 4, the first four, done.** Each has a test and a row, all RED: a reinstall over treecontext's hooks under `startup|clear`
  (D1879 [3]); a wrapper named by `~` and by `"$HOME"`, in each of the three clients' files (D1878 [11]); Codex CLI's old wrapper kept for the
  developer's line (D1878 [12]); doctor's interpreter reading with another tool's `node ...` beside working hooks (D1878 [13]).
- **Note 4, the fifth, left.** `removeFlatHooks` and a file with another's key beside `hooks`: older than this unit, right when run, and
  outside this round's task. Still held by no test.
- **Note 5, done.** The changelog excepts a `settings.json` that does not parse. The question stays 1 under "For the owner".
- **Note 6, done.** The changelog and D1879's note say that since beta.1 a hook added to a group of treecontext's moved, and whole groups
  since beta.2.1. The number formats (`5.0`, above 2^53) are left: nothing claims them.

Binding counts after it: the four unlit are lit; one older behaviour (the fifth) stays unlit.

**Found beside the notes: the branch at `ee0c2df` had a red scenario.** `journal-install`, "the command doctor prints is one that clears
the finding", failed on the reviewed head's code. The builder and the reviewer ran that shard by name and neither ran this one. Its
fixture laid an old VS Code hook in `old-build/dist/hooks/vscode/`, a folder that D1878 no longer reads as treecontext's, so doctor named
nothing. It is the state of note 3 once more. The fixture now lies in the package's own folder, as in `doctor-unmanaged-hooks.test.ts`;
the scenario's words are unchanged. It is the owner's question 4 that decides whether the old path should be named again.

Tests run: `install-other-tools-hooks` 13, `doctor-unmanaged-hooks` 9, `installer` 221, `release-notes-words`, `readme-commands`,
`feature-guards`, `mutation-table-guard`: green. The shards whole: `journal-install` 138 and `journal-clients` 65, green. The four new rows
RED, and the four older ones that aim at the test changed here (D1878 [3] to [6]) still RED. Typecheck, lint, release-scan clean. Docket
lint with the corpus: 160, as before this round. No client was run by this round but the Codex CLI on PATH, by install's own reads. Not
run: the full suite, Windows, macOS.
