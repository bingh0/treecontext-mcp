# Review, round 2: u30-install-fixes

Branch `b6/u30-install-fixes` at a98dd46, against `b6/base-u23` (72e0fda). A fresh reader. The builder's worktree was only read
and is clean at that commit. Base, branch and the seven released versions were built in scratch copies and run in throw-away
homes. No full suite was run.

VERDICT: MERGEABLE WITH NOTES

Every finding of round 1 is fixed. Every defect of the audit shows on the base and is gone on the branch. Nothing found here
loses a developer's data. Notes 1 and 2 are new, small, and should go in before the merge: one clause in doctor, and three
sentences of the changelog that date a defect wrongly.

## Findings

### 1. Note, before the merge: doctor says "no hook wired" over hooks that run, where the home has a second spelling

- **Where.** `src/server/installer.ts:2838` (`claudeHooksNotWired`) asks `hookOwnership`, which knows a script only under the
  home this run sees. D1856 grades a script "under whatever home"; D1855's test does not.
- **Ran.** Install in a home, then doctor with `HOME` set to a link to the same folder (a system where `/home` is a link to
  `/var/home` has both spellings). Claude Code runs every one of these hooks.

  | | Claude Code's row | Indexer's row |
  |---|---|---|
  | base | ok, "hooks installed" | ok |
  | branch | warn: "no hook wired (... holds none of treecontext's): nothing of Claude Code's sessions is captured" | warn |

  The command doctor then gives writes the block a second time under the other spelling: 46 commands, so each hook runs twice.
  The base's install doubles them too, but the base's doctor did not send anybody there.
- With settings copied from another machine, the branch's row says "holds none of treecontext's" and "23 hook commands will not
  run" in one line. Those contradict each other.
- **Fix, tried.** In that condition: `hookOwnership(entry.command) !== 'other' || namesHookScript(entry.command)`. The first case
  is ok again, the second reads as on the base, and 14 test files pass (381 tests).
- **Test to add.** Doctor under a link to the home. No test of the unit has a second spelling with the scripts there.

### 2. Note, before the merge: the changelog dates two defects wrongly

The batch's rule is that the changelog says since when. I ran all seven releases, install and uninstall apart.

| Entry | It says | What the releases do |
|---|---|---|
| D1854 | `cli.js hook stop`, `my-treecontext hook stop` and the `echo` were deleted from `settings.json` in beta.5; earlier releases deleted there "any command that held the letters `tc-`" | **install** deleted those three from beta.2.1 on; **uninstall** deleted them in beta.5, and `tc-` lines up to beta.4. No install deleted a `tc-` line in a group of the developer's |
| D1852, the link | uninstall cut it "in every release up to beta.5" | beta.5 alone; up to beta.4, install itself had already replaced the link |
| D1852, the mode | uninstall opened a 0600 file "in every release up to beta.5" | beta.4 and beta.5; up to beta.3.1, install had already done it |

- The first matters most: a developer whose hook went at an install of beta.3 or beta.4 reads that it was not this.
- The hand-over's "Wrong claims of the notes" repeats the first error (line 103).
- The other "every release" statements (D1853, D1855, D1856, D1857, both of D1859) hold on all seven.

### 3. Note: a copy of treecontext's own command under another name in Antigravity CLI's file loses its script, unsaid

- **Ran.** The developer's named hook `mine` holds exactly the command install writes. Uninstall exits 0 with "Uninstall
  complete."; the line stays, `tc-agy` is deleted, and nothing is said. The base does the same.
- **Cause.** `hookCommandsLeft` (`installer.ts:2925`) keeps only `joined` lines of that file. This one is `own`, and uninstall takes
  only the hook named `treecontext`. So a line with a script of the developer's beside ours is protected, and the plain copy is
  not. D1853 says that a script a file still names stays and is said.
- **Fix, not tried.** For that file, keep every command that is not `other` under a name that is not treecontext's, with words of
  its own (the present ones for an `own` line speak of "a group with no list of hooks").

### 4. Note: a broken Antigravity CLI hooks file still ends as "Uninstall complete."

- Ran on both builds: the file does not parse and holds treecontext's hook; uninstall says that the hook "runs again once the file
  parses", deletes the script it runs, and exits 0. Claude Code's part refuses in this case, and Codex's says it is incomplete.
- The hand-over names it, older than the unit and not in the brief. Put it in the record with note 3: one small change can take both.

### 5. Note: behaviours that are right, with no test that holds them

Fourteen hand mutations of mine: 5 RED, 1 that changes nothing, 8 lived.

| Mutation that lived | Is the behaviour right? |
|---|---|
| with Claude Code not wired, uninstall deletes a script a line in Codex's file names | yes, run by hand: script kept, exit 1, twice |
| install names a line in Antigravity CLI's file where it could write nothing there | yes, run by hand: not said |
| install does not name a line in a CCS settings file | yes, run by hand: named |
| install does not name a line in `~/.claude/settings.json` while `CLAUDE_CONFIG_DIR` names another | read only |
| a settings file that does not parse and holds only a developer's joined line is no reason to refuse | yes, run by hand: refused, 15 scripts kept |
| the re-orientation row is said again beside "no hook wired" | yes, seen: said once |
| the key is named in every file, not only the one Claude Code reads | read only |
| a `config.toml` open to others counts as already right | read only |

The first matters most: it is the sweep that deletes scripts. **Fix:** a case and a mutant row for it, at least.

### 6. Note, for the Windows run: 15 more files now go through "delete, then rename"

- Read, not run. `writeReplacing` deletes the old file first on Windows. The hook scripts and the launcher now go through it; before,
  they were rewritten in place. An upgrade changes all of them. If the rename then fails (a virus scanner that holds the new file, say),
  the old script is already gone while the settings name it. The brief keeps Windows' own rule, so this is no defect of the unit.
- **Suggestion.** Try the rename first and delete only if it fails: as far as I know Node's rename on Windows replaces a file that is
  there. Decide it with a Windows run.

## Round 1's findings, each checked

| Finding | State |
|---|---|
| 1, FIX FIRST: doctor lost the capture-events warning | fixed. Both states run again: the other events are named. Three mutant rows RED |
| 2, FIX FIRST: Antigravity CLI's joined line unsaid | fixed. Install names it; uninstall names it and exits 1, twice; after the line is changed the next run finishes and takes the script |
| 3: "runs" said of a line that only names | fixed: "names", "may run twice"; `echo` of the words and a comment are the developer's own. `echo` of a script's path still counts as a name, which is the safe side |
| 4: a linked `config.toml` | said in D1859's note and the changelog, and held |
| 5: five behaviours with no test | each has a case and a row, all RED |
| 6: doctor read two rows by letters | fixed; the third reader is item 5 of u35's brief |
| 7: the merge | against `beta.6/scoping` at 74e64db only `features/DOCKET.md` and the last list of `features/DESIGN.md` conflict; both sides only add lines, and the merged source passes the type check |

## For the gate: choices made in the unit

None is ruled; every row is `[I]`. The nine choices round 1 listed stand as they were, with two changes:

1. A joined line now makes uninstall exit 1 until the developer edits it in Antigravity CLI's file too, and at every later run
   (choice 1). It belongs in the design the owner asked for on 2026-12-25. u35's brief says to promise nothing of that yet; these
   messages promise nothing.
2. New: `uninstall --agent claude` exits 1 for a line in another client's file that keeps one of the scripts.
3. New: `echo` and `printf` are read as running nothing, also where their output is piped into a shell. Such a line stays and is
   not named.

No `[V]` row was changed. `DOCKET.md` only gains lines at its end and the feature file only gains scenarios. The `cbm-` tests are as
they were, and five `cbm-` commands of my matrix are still taken out, as the brief has it until u35.

## Boundary inventory

| Door | Far side | Where the input came from |
|---|---|---|
| Claude Code's `settings.json`, `.claude.json` | Claude Code | shapes written by hand from the audit; the real client read none of them |
| Codex's `hooks.json`, `config.toml` | Codex CLI | the real Codex 0.180.0 on this machine; the lines were mine |
| Antigravity CLI's `hooks.json` | Antigravity CLI | the real `agy` 1.6.4 for its version; the lines were mine |
| hook commands of earlier builds | installs already made | beta.1, beta.3.1, beta.4 and beta.5, each run to make the install |
| the changelog's "since when" | the released versions | all seven tags, built and run |
| the hook scripts during an install | a hook that starts then | a reader looping over two files during five installs |
| Windows | `cmd.exe`, PowerShell | the ownership test's simulation only |

## The audit's reproductions, base against branch

| Fix | Base | Branch |
|---|---|---|
| D1852 linked settings | link replaced, key left in the shared file | link and mode 0600 kept, key gone |
| D1853 ten odd shapes | six installs fail halfway and one says complete over nothing; seven uninstalls stop with 22 or 23 commands left and no script | six work and stay as they were; four are refused, with every script there |
| D1854 32 commands of the audit and 5 of mine | 19 deleted, and the empty group and event | 5 deleted, all `cbm-`; 4 named |
| D1855 no hook wired | "hooks installed", indexer ok | both rows warn, with the file named (but see note 1) |
| D1856 three `tc-` hooks of a developer's | "capture records nothing" | no word of it |
| D1857 newer store | `treecontext@latest`, in all seven releases | `treecontext-mcp@beta` |
| D1858 second install, three clients | 17 files of install's written and its record; 44 `updated` | none; 47 `unchanged`; the same with `--force` |
| D1858 reader during five installs | a script empty 19 times, settings gone 17 times | 0 and 0 |
| D1859 three broken `config.toml` | one copy left | three, each named |
| D1859 no record | "Uninstall complete." | the file and what it holds named, incomplete |

**Setups that worked before.** Installs by beta.1, beta.3.1, beta.4 and beta.5, with Codex, Antigravity CLI and two hooks of the
developer's: the branch upgrades each to 23 commands and nine Codex hooks with exit 0, and uninstall leaves the two hooks and no
script. A direct uninstall over each old install is complete too. Also run: an edited script and launcher, a script that lost its
executable bit, a script that is a link, a read-only hooks folder, settings with a byte-order mark and with comments, settings that
do not parse, `--hooks-only`, dry runs, and CCS. All as on the base or better.

## Rungs

| Rung | What ran |
|---|---|
| binding | the unit's 94 mutant rows by name: 94 RED. The six re-aimed rows of fx19, u5 and u9: 6 RED. Fourteen of mine: 5 RED, 1 equivalent, 8 lived (note 5) |
| suites | 48 test files that name what changed: 798 tests, green. The unit's two files with the guards and the changelog's words: 115, green. `journal-install` and `journal-clients` whole (README changed), 198, green. `config-file` is in the 48 |
| guards | mutation-table guard and feature guards green. Docket lint with the corpus: 158, the base's 150 and one for each new row. Typecheck, lint, release-scan clean |
| replay | not run: no recording holds a settings file or an install |
| observer | file trees, modes, links, inodes and times compared before and after; doctor's rows read from its output |
| real client | Codex and `agy`, for the parts above. Claude Code: not run |
| full suite, Windows, macOS | not run |

Counts: hollow 0, half-lit 1 (note 3: a script a file still names, bound for joined lines and not for a plain copy), vacuous 0,
narrowed 0, unlit 1 (note 1), absent 8 (note 5), mirror 0.

**Outside the brief:** nothing. **Private names in committed files:** none found.
