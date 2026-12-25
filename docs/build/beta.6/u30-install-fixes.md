# u30-install-fixes: hand-over

Branch `b6/u30-install-fixes`, base `b6/base-u23` (`72e0fda`). Brief: `docs/build/beta.6/batch10/u30-install-fixes.md`.
Source of every finding: the audit of 2026-12-24, subject 3 (install) and subject 1 (upgrade), the verified reports.
Docket rows D1852 to D1859, all `[I]`. No migration. No `[V]` row changed.

## What was built

One commit per fix. The range holds eight ids for nine fixes, so D1859 covers fixes 8 and 9.

1. **D1852 (B1, W1), `accfea6`.** The idle-compaction key is taken back with install's own writer: a linked
   `settings.json` stays a link, a 0600 file stays 0600. `removeIdleCompactionWritten` (src/server/idle-compaction.ts:352)
   takes the writer as an argument.
2. **D1853 (W3), `3c554c2`.** One read of a file's hooks (`hookEntries`, src/server/installer.ts:2137) and one removal
   (`stripOwnedHooks`, 2963) pass over a null group, a group with no `hooks` list and an entry that is no object. A shape
   no write can work with (`hooks` a list, an event an object) is refused before anything of Claude Code's changes
   (`hooksShapeProblem`, 2820). The scripts go last, and only when no settings file names them (`whyHooksStay`, 2862).
3. **D1854 (B2), `7b1a2b5`.** `hookOwnership` (src/server/hook-command-owner.ts:169) reads whose a command is by the
   program it runs: `own`, `joined`, `other`. A **joined line** (the developer's own command and a hook of treecontext's
   in one line) is kept whole: install says it runs treecontext's hook twice; uninstall names file, event and command,
   keeps the script that line runs, and ends as incomplete with exit 1.
4. **D1855 (B3), `d7cb005`.** `claudeHooksNotWired` (installer.ts:2833): doctor's Claude Code row and its indexer row warn
   where no settings file holds treecontext's hooks. Install ends "Install incomplete: ... could not be wired" where an
   agent failed.
5. **D1856 (B4), `e3d9eed`.** Doctor grades only a command that names one of treecontext's scripts
   (`namesHookScript`, hook-command-owner.ts:191), in the CCS copy too.
6. **D1857 (upgrade 2), `6ca2176`.** `Upgrade treecontext: npm install -g treecontext-mcp@beta`, the name read from
   `package.json`.
7. **D1858 (W2, upgrade 4), `a322be6`.** `atomicWrite` (672) compares first and answers whether it wrote; the launcher and
   scripts go through `writeOwnScript` (1660), one rename each (Windows keeps its unlink first). A file that is right
   says `[unchanged]`. Install's record is not rewritten either (`recordWritten`, src/server/install-state.ts:680).
8. **D1859 (W5), `cde0542`.** `installGlobalConfig` (3462): `config.toml.corrupt` while that name is free, a dated name
   after; the run names the copy and says the settings are back at the defaults. A config that could not be set aside is
   now said too (it was skipped in silence). The design scenario's words and its binding are untouched.
9. **D1859 (W4), `4ed7850`.** `noRecordLeftovers` (4876), `installStateAbsent` (install-state.ts:579): with no database, no
   mark and no older `install-state.json`, uninstall names what each settings file really holds of the four rules and the
   key, in the lost-record words, and ends as incomplete. It removes nothing more.

`0b65712` adds one case and re-aims one u9 row (see "Surprised me").

13 scenarios added to `features/journal-install.feature` (no line removed), steps in
`tests/journal/steps/journal-install-u30-fixes.steps.ts`, `tests/server/install-u30-fixes.test.ts` (42 cases),
`tests/server/hook-command-owner.test.ts` (the forms every tag wrote, and the audit's matrix through install and
uninstall). `CHANGELOG.md`, `README.md`, `AGENTS.md`, `features/DESIGN.md` updated.

## Before and after, through the real command line in throw-away homes

| finding | base | this branch |
|---|---|---|
| W3, six shapes | 4 installs of 6 fail halfway, 1 says complete and wires nothing; 5 uninstalls of 6 crash with the scripts gone and 23 commands left | 4 shapes work whole; 2 are refused with nothing changed |
| B2, ten commands of others | all ten deleted, unsaid | none deleted; two joined lines named |
| B3 | "hooks installed" over an emptied file | "no hook wired", with the command |
| B4 | "1 hook command will not run" for a developer's script | nothing |
| W2 | 16 files rewritten; 8 reinstalls: 11 empty reads of a script, 11 of a missing settings file | none written; 0 and 0 |
| W5 | three broken files, one copy (the third), `[created]` | three copies, each named |
| W4 | "Uninstall complete." over the rules and the key | both files named, incomplete |

## Tried and rejected

- `freeBackupPath`'s `.bak` name for `config.toml`: it breaks the design scenario, so the function takes a suffix.
- Naming the key alone wherever it is `false` (fix 9): in a home install never saw it is the developer's own. It is named
  beside one of the four rules or a hook of treecontext's in the same file.
- A summary line "nothing changed" (fix 7): open sessions still need a restart after an upgrade, so `[unchanged]` per
  file is how the run says it.

## Surprised me

- Fix 2 made a second road to Claude Code at uninstall (its hooks in a settings file), so u9's row D1758 [4] came to
  **survive**: its case no longer needed the record. The new case is a profile whose hooks were taken out by hand; the
  row is re-aimed and RED. Found only by running other units' rows; the stale-text check cannot see it.
- After an uninstall with no record, a record exists again (other steps write one), so a second uninstall says "Nothing
  to uninstall." The lost-record case does the same today. The leftovers are said once.

## A mistake of mine, and what I did about it

Late in the work a helper script passed the mutation runner no names, and with no names it runs the whole table. A time
limit then ended the shell and not the runner, and a second runner started beside it in the same tree for about five
minutes. Both worked in this worktree only. I stopped both by process id and restored the three source files they had
left mutated (their mutants, nothing of mine; all work was committed).

The runner's cache of RED verdicts is in `node_modules`, which is **a link shared by the worktrees and the main
checkout**, so false verdicts could have reached other agents. 34 rows were judged in the overlap; 25 had a stamp that
counts on a clean tree. I ran those 25 again, alone, on the clean tree: all RED, so the cache is right. The other nine
carry stamps that fit no clean tree and are simply run again. For the coordinator: the runner's SIGTERM handler never
runs, since `spawnSync` blocks it, and its check for uncommitted changes can pass
between two mutants, so it does not keep a second runner out of one tree. Not changed here.

## Choices a reviewer may question

- An uninstall that leaves a joined line exits 1; one with no record exits 0, as the lost-record case does.
- Until the developer takes a joined line out, it still stages events that nothing drains; uninstall says it is
  incomplete for that reason.
- A script of the developer's with the very name of one of treecontext's, in another folder, is still graded by doctor:
  the limit of the verified report's own fix.
- A dry run says `[dry-run]` also for a file that would not change.
- `codexHooksNamedInText` on a Codex file that does not parse looks for own commands only, not joined ones.
- Two expectations in `tests/server/claude-config-dir.test.ts` went from `[updated]` to `[unchanged]`: that block was
  already right, which is what fix 7 changes. Fixtures in `installer.test.ts`, `doctor-interpreter.test.ts` and
  `install-harness.ts` got a real package path, since a bare `.../dist/hooks/...` is no longer enough to be ours.

## Wrong claims of the notes

- None in the verified reports. My own first dating of D1854 was wrong and is corrected in `e3d9eed`: in `settings.json`
  the `cli.js hook` form was deleted by beta.5 only; earlier releases deleted anything holding `tc-`.

## Tests run

- Whole files, green: `install-u30-fixes` 42, `hook-command-owner` 23; `installer`,
  every `uninstall-*` and `doctor-*` 321 together; every other `install-*`, `idle-*`, `claude-*`, `config-*`,
  `call-record*`, `gemini*`, `capture-platform-guard`, `retention-config`, `hook-client`, `sh-dispatch-identity` 229
  together; `agy-*`, `codex-*`, `config`, `tool-approvals` 199 together; six top-level files that name these modules 43.
- Shards: `journal-install` 132/132, `journal-clients` with `release-notes-words` 80/80; `config-file` design 14/14.
- `feature-guards`, `mutation-table-guard`, `release-notes-words` 36/36. Typecheck, lint, release-scan clean. Docket lint
  with the corpus: 158 (150 on the base, one "inferred" for each of the eight rows).
- `tests/server/install-state.test.ts` "every update lands, and the record is one a serial order of them gives" failed
  once, among nine files side by side at a load of about 50. Alone it passed three times (29/29), and once more in the
  group of 229. I read it as load, and name it because fix 7 changed `recordWritten`.
- Not run: the full suite, so `run-manifest.ndjson` is left for the merge; Windows and macOS.

## Revert checks and mutant rows

`tests/mutants/u30-install-fixes.json`, 69 rows, all RED: D1852 3, D1853 10, D1854 15, D1855 9, D1856 6, D1857 3, D1858 10,
D1859 13. Each fix has rows that put the old behaviour back. Rows of other units re-aimed, all RED: fx19 D1540 [2] and [3], u5 D1740 [1] and [5], u9 D1758 [4] and [6]. Every row of other units
aimed at the four source files, these included, was run at the end: 82, all RED.

## Binding counts (new steps)

hollow 0 / half-lit 0 / vacuous 0 / narrowed 0 / unlit 0 / absent 0 / mirror 0, by my own reading; mutation is one rung.
The clients that read these files are not run; their versions are stand-ins (`tests/journal/standins.ts`).

## NOT done

- The `cbm-` arm and its three tests: as they were. Which client's version install reads: not touched.

## For the owner

1. **`cbm-` hooks.** Install and uninstall still delete, unsaid, any Claude Code hook whose command holds `cbm-`.
   *Example:* another program's `~/.claude/hooks/cbm-code-discovery-gate`, or `notify-send --tag cbm-ok done`. *Case
   against changing it:* it is a cleanup as old as the first release, and u13 recommended leaving it. *Recommendation:*
   stop it. No published build wrote a `cbm-` hook, a tool in wide use does, and D1854 already reads every other
   command by the program it runs.
2. **The package name in the old doctor line** (audit, subject 1, finding 2). Releases up to beta.5 tell people to
   install a package under another name than this one's. *Case against:* a second name to look after. *Recommendation:*
   decide whether to reserve it, since installed copies go on printing that line.
