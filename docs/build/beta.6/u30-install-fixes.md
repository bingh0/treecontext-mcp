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

- None in the verified reports. My own first dating of D1854 was wrong, and so was its correction in `e3d9eed`. As the second review
  measured it on all seven releases: in `settings.json`, install deleted the `cli.js hook` form from beta.2.1 on;
  uninstall deleted it in beta.5, and anything holding `tc-` up to beta.4. No install deleted a `tc-` line in a group
  of the developer's.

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

## Fix round

By a new agent, on the review `docs/build/beta.6/review-u30-install-fixes.md` (verdict FIX FIRST). Every finding was run
before its fix and again after. No finding is rejected; one part of finding 6 is left to u35.

| Finding | What was done |
|---|---|
| 1, FIX FIRST | `claudeCaptureEventsUnwired` (src/server/installer.ts) counts the event a joined line stands on before it looks for "nothing at all". Doctor names the other events again. It also ends a false alarm the review did not name: a developer's line in the place of treecontext's own Stop entry was said to leave Stop unwired |
| 2, FIX FIRST | Install and uninstall name a joined line in Antigravity CLI's hooks file, with the hook's name and the event (`agyHookCommands`, src/server/agy-hooks.ts, since that file is keyed one level above the events). Uninstall exits 1 and keeps `tc-agy` until the line is changed, then finishes |
| 2, beyond the tried fix | A second uninstall finds the line again, for Codex and Antigravity CLI: with their entries gone neither was selected, and the run said "Nothing to uninstall." And `uninstall --agent claude` names a line in another client's file that keeps a script |
| 3 | Both halves. The runs say that the line "names" the hook, which "may run twice". `echo`, `printf` and a comment that say the words are read as the developer's own, so an uninstall in a home treecontext never saw ends well. `cat`, `git log --grep` and the like stay `joined`: which program runs its arguments cannot be listed. Found beside it: install said that its own entry stands beside a line in Codex's file also where it had been refused the write |
| 4 | A clause in D1859's note and in the changelog, and a case that holds it |
| 5 | A case and a mutant row for each of the five; the launcher has a row for each of its two mutations |
| 6 | The rows of the session start and of the call record read the script's exact name (`namesScript`, src/server/hook-command-owner.ts). The third reader, `removeOwnedHooksMap`, still goes by the letters: it deletes from VS Code's and Cursor's old files, which is item 5 of u35's brief |
| 7 | Nothing to do here. Against `beta.6/scoping` at 3ae9928, `features/DOCKET.md` and the last list of `features/DESIGN.md` conflict; both sides only add lines |

**Tried and rejected.** For finding 6, reading those two rows by `hookOwnership`: its answer depends on the home the reader
runs in, and the scenario "reinstalling converges instead of duplicating" went red. AGENTS.md now says which reading is
for what.

**Rows and texts.** D1854, D1855, D1856 and D1859 (all `[I]`, this unit's own) say what was added. One scenario added to
`features/journal-install.feature`, for Antigravity CLI's file; no step reworded. `CHANGELOG.md`, `AGENTS.md`,
`features/DESIGN.md` follow.

**Tests run.** 41 related files, 776 tests, green (install, uninstall, doctor, Codex, agy, Claude Code, and the ownership
table). `journal-install` whole: 132 of 133, the one red being the rejected try above; after the change, 30 of its scenarios
by name, that one among them, green. `mutation-table-guard`, `feature-guards`, `release-notes-words` green. Typecheck, lint,
release-scan clean; docket lint with the corpus 158, as before. Not run: the full suite, Windows, macOS, and Claude Code itself.

**Mutant rows.** 25 new, 94 in all; three of the older rows re-aimed (D1854 [9] and [15], D1856 [5]). All 94 RED, and so are the
76 rows of other units aimed at the three source files. The runner was given names each time. The rows not touched by the last
small change (finding 6) were run before it, not again after it.

**Binding counts, new steps:** hollow 0, half-lit 0, vacuous 0, narrowed 0, unlit 0, absent 0, mirror 0, by my own reading.

**Limits, for the reviewer.**

- A line that only names a script (`cat ~/.claude/hooks/tc-stop`) counts for its event in doctor, so that one event is not
  said to be unwired. The other events are.
- Another tool's script with the very name of one of treecontext's, in another folder, still passes for it in doctor's rows
  (D1856's own limit).
- Seen and not built, older than this unit: where Antigravity CLI's hooks file does not parse and still holds
  treecontext's named hook, uninstall says so, deletes the scripts and ends with "Uninstall complete." Claude Code's part
  refuses in that case, and Codex's says it is incomplete.

**For the owner:** nothing new. That uninstall exits 1 until the developer edits a joined line now holds for Antigravity CLI
too; it belongs in the design of the choice he asked for on 2026-12-25 (u35).

## After the second review

By a new agent, on `docs/build/beta.6/review-u30-install-fixes-2.md` (MERGEABLE WITH NOTES). One commit for notes 1, 2, 3 with
4, and 5. No row marked `[V]` changed.

| Note | What was done |
|---|---|
| 1 | The condition the review tried, in `claudeHooksNotWired`: a hook counts as wired under whatever home its command spells. Two cases: doctor in a home reached through a link says "hooks installed", and settings copied from another machine say that 23 commands will not run and no longer that the file holds none. Rows D1855 [13] and [14] |
| 2 | The three dates in the changelog, and "Wrong claims of the notes" above, as the review measured them on the seven releases. |
| 3 and 4 | One change took both: `agyCommandsLeft` (src/server/installer.ts). In Antigravity CLI's hooks file every command that names one of treecontext's hooks counts, but for the named hook uninstall takes back; where agy cannot read the file, what its text holds counts. Such a script stays, each command is said, and uninstall exits 1, a second run too. Install names a copy as well. D1853's row and the changelog say it |
| 5 | The sweep that deletes scripts, with Claude Code not wired: a case and row D1853 [17]. Of the others, the four that were run by hand: rows D1854 [31] and [32], D1853 [18], D1855 [15]. The three the review only read have no case: `~/.claude/settings.json` while `CLAUDE_CONFIG_DIR` names another, the key named in every file, a `config.toml` open to others |
| 6 | Nothing changed. See "What the Windows run must show" |

**Found on the way.**

- After an uninstall over a broken Antigravity CLI file, that client's entry is gone. Once the developer corrected the file, the
  next uninstall would not have visited it for the hook in it. It does now (row D1853 [16]).
- The sweep of orphaned scripts runs only with no install record: a record names the scripts as Claude Code's and brings its own
  step in. The first form of note 5's case passed with its mutant in place for that reason; it now drops the record first.

**Limits.**

- An Antigravity CLI hooks file that is broken inside the command's own quotes gives no command to read, so its script goes as
  before, and so it is with a file that may not be read at all.
- With a broken file Antigravity CLI's entry still goes, as before, where Codex's stays draining. If the developer corrects the
  file and does not run uninstall again, the hook stages events that nothing drains. Uninstall's line says to run it again.
- The case of the linked home is not run on Windows.

**What the Windows run must show** (note 6). `writeReplacing` deletes the old file before the rename on Windows, and the launcher
and the 14 hook scripts now go through it, where they were rewritten in place. The run must show an upgrade over an older install,
with a session open and its hooks firing: every script is there afterwards, no `.tmp.` file is left, and what install says when a
rename fails because another program holds the file. It must also show whether Node's rename there replaces a file that exists; if
it does, try the rename first and delete only when it fails.

**Tests run.** `install-u30-fixes` 64; with it every `agy-*`, `uninstall-*` and `doctor-*` file, `installer`, `hook-command-owner`,
`claude-config-dir`, `codex-hooks`, `install-beside-developer-hooks`, the mutation-table guard, `feature-guards` and
`release-notes-words`: 28 files, 571 tests, green. `journal-install`: 26 scenarios by name, green. Typecheck, lint and release-scan
clean; docket lint with the corpus 158, as before. Not run: the full suite, Windows, macOS, a real client.

**Mutant rows.** 11 new, 105 in all; D1853 [4] and D1855 [12] re-aimed. Every row of D1853 to D1856 and u9's D1758 [4] run by name
on the final source: all RED. The rows of D1852 and D1857 to D1859 were not run again: nothing they read was changed.

**For the owner:** nothing new.
