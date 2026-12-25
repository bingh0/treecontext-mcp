# Review, round 1: u30-install-fixes

Branch `b6/u30-install-fixes` at b4075fc, against `b6/base-u23` (72e0fda). The builder's worktree was only read, and is
clean at that commit. Base and branch were each built in a scratch copy and run in throw-away homes. No full suite was run.

VERDICT: FIX FIRST

Two findings hold the merge. Both are a few lines, and I tried a fix for each in the scratch copy. Every defect the audit
found is reproduced on the base and gone on the branch. An install by beta.1, beta.4 or beta.5 upgrades and uninstalls clean.

## Findings

### 1. FIX FIRST: doctor lost a warning the base gave, for a settings file that wires almost nothing

- **Where.** `src/server/installer.ts:2835` (`claudeHooksNotWired`) counts a `joined` command as wired. `:2416`
  (`claudeCaptureEventsUnwired`) sees `own` commands only, and says nothing when it finds none. Its comment says "doctor's own
  row says that". For a joined line, that row says "hooks installed".
- **Ran.** Install, then a `settings.json` whose only hook is `~/bin/after.sh && treecontext hook stop`, then doctor:

  | Row | Base | Branch |
  |---|---|---|
  | capture events | warn: "not wired: SessionStart ..., PostToolUse (no tool call is journaled) ..." | no row |
  | Claude Code: MCP | hooks installed | hooks installed |
  | Conversation indexer | ok | ok |

  Only the re-orientation row still warns, and it speaks of `/clear` alone. No tool call is journaled in this state.
  With `cat ~/.claude/hooks/tc-stop` as the only hook, the branch says the same "hooks installed" and "ok", though
  nothing at all is wired.
- **Fix, tried.** In `claudeCaptureEventsUnwired`, count the events that joined lines cover before the empty check:
  `for (const { event, entry } of hookEntries(settings['hooks'])) if (hookOwnership(entry.command) === 'joined') view[event] ??= []`.
  The warning comes back in both cases, the "no hook wired" case is as before, typecheck is clean, and the five related
  test files pass (123 tests).
- **Test to add.** The state above. Today no test tells `joined` from `own` in line 2835: with `=== 'own'` there, the unit's
  42 tests stay green.

### 2. FIX FIRST: Antigravity CLI's joined line is left without a word, and uninstall says it is complete

- **What is promised.** D1854: uninstall "keeps it and the script it names, says so and does not say it is complete". The
  changelog and AGENTS.md ("kept whole and said, its script kept", for "the Codex and agy removers") say the same.
- **Ran.** Install with Antigravity CLI present, add a hook of the developer's to its `hooks.json` with the command
  `"<hooks folder>/tc-agy" Stop --client agy; ~/bin/mine.sh`, then:

  | Step | Result |
  |---|---|
  | install again | does not name the line, so nothing says the hook runs twice |
  | uninstall | exit 0, "Uninstall complete."; the line and the script `tc-agy` stay, and neither is named |
  | uninstall again | exit 0, "Nothing to uninstall."; both still there |

  The base deleted the script and said nothing either. Keeping it is better; the missing words are the defect.
- **Cause.** `hookCommandsLeft` reads agy's file, but only to decide which scripts stay (`installer.ts:5189`, `:5397`). The
  Claude Code and Codex branches print the lines and set `refused`; the agy branch (`:5058`) does neither. At install,
  `joinedCommandLines` is called for Claude Code and Codex only.
- **Fix, tried for uninstall.** In the agy branch, the same three lines as Codex's (`:5236` to `:5238`), with `slug === 'agy'`.
  Uninstall then names the line and exits 1, and once the line is taken out by hand the next run removes the script. Four
  related test files pass (56 tests). Install needs its line too; note that agy's file is keyed by hook name, one level
  above the events, so `hookEntries` does not read it as it stands.
- **Test to add.** Both runs. With agy left out of `hookCommandsLeft`, the unit's 42 tests stay green.
- The hand-over does not mention this gap.

### 3. Note: "it runs treecontext's hook" is said of lines that only name it

- `echo treecontext hook stop` (no quotes), `git log --grep treecontext hook stop`, `# treecontext hook stop`, and
  `cat` or `test -x` on one of the scripts all read `joined`.
- **Ran:** in a home where treecontext was never installed, uninstall with only that `echo` hook exits 1: "it runs
  treecontext's hook ... take treecontext's part out of it by hand". Install says that the hook "runs twice".
- Nothing is lost, and keeping the line is right. **Fix:** say "it names treecontext's hook", and "may run twice". Or read
  `echo`, a comment and a plain argument as `other`.

### 4. Note: a linked `~/.treecontext/config.toml` that does not parse is now replaced at its target

- The base renamed the link and left the target alone. The branch writes the fresh template through the link into the
  target, with the old text kept as `config.toml.corrupt`. This follows D1440's rule for links, and nothing is lost, but
  neither D1859 nor the hand-over says it. **Fix:** one clause in the row's note.

### 5. Note: five behaviours that are right, with no test that holds them

Eleven hand mutations; three RED, eight lived. Two of the eight belong to findings 1 and 2. For the others:

| Mutation that lived | Is the behaviour right by hand? |
|---|---|
| a settings file that cannot be read is no reason to refuse | yes: refused, exit 1, 23 commands and 15 scripts kept |
| uninstall asks only the shell's own settings, not CCS's or the record's | yes: a broken recorded profile refuses |
| a script a line names by `~` or `$HOME` is deleted | yes: both scripts kept, exit 1 |
| the launcher's kept copy is not reported (two mutations) | yes: "your edited copy is kept at ..." |
| an instructions file that did not change is said to be `updated` | read, not run alone |

The third matters most: without its test, a change could bring back a hook that runs a deleted script. **Fix:** a case and
a mutant row for each; all fit in `tests/server/install-u30-fixes.test.ts`.

### 6. Note: three doctor readers still go by letters in the command

- `installer.ts:2397` (session start) and `:2444` (call record) use `includes('tc-session-start')` and
  `includes('tc-call-record')`. A developer's line that only names the script hides the "not wired" row. AGENTS.md's new
  rule, "Whose a command is is `hookOwnership`'s answer alone", does not hold there. `:3162` does the same for the retired
  adapters. All three are older than the unit. **Fix here or put it in the record.**

### 7. Note: the merge

- A trial merge with `beta.6/scoping` (74d9c8a) conflicts in `features/DOCKET.md` only: rows added at the end on both sides.

## For the gate: choices made in the unit

None of these is ruled, and all the rows are `[I]`. The first four change what a developer meets.

1. A joined line is kept, and uninstall then exits 1 until the developer edits it. The owner's ruling of 2026-12-25 (u35)
   asks for a way to choose when another hook interferes. This message gives one way only, so it belongs in that design.
2. One odd event, or a file that does not parse, in any CCS instance or recorded profile refuses all of Claude Code's part,
   at install and at uninstall. The base wired the main profile first and then failed.
3. An event that is not a list fails install even where install does not wire that event.
4. The forms older than `0.1.0-beta.1` (`cli.js hook`, the adapters) count as treecontext's only in a folder named
   `treecontext` or `treecontext-mcp`. A hook from a checkout under another name now stays, unsaid, beside the new block, so
   its events may be captured twice. Fixtures in three existing files (`installer.test.ts`, `doctor-interpreter.test.ts`,
   `install-harness.ts`) were moved to such a folder to fit. No
   published build wrote these forms (I read the tags).
5. An uninstall with no install record says "incomplete" and exits 0, as D390's note has it for a record that cannot be
   read. A second run says "Nothing to uninstall." The hand-over says so.
6. Hooks in the managed or the project's settings count as wired.
7. `.claude.json.treecontext-backup` is taken only before a write that changes the file.
8. Doctor's command uses the `@beta` tag; it needs a change when a stable version ships.
9. From the hand-over's "For the owner": the `cbm-` hooks (since ruled; u35 builds it), and whether to reserve the npm name
   `treecontext`, which installed copies up to beta.5 still tell people to install.

No `[V]` row was changed. `DOCKET.md` only gains lines at its end, and the feature file only gains scenarios. In `DESIGN.md`
one constraint is longer and one entry is new. The `cbm-` tests are as they were.

## Boundary inventory

| Door | Far side | Where the input came from |
|---|---|---|
| Claude Code's `settings.json`, `.claude.json` | Claude Code | shapes written by hand from the audit; the real client did not read the result |
| Codex's `hooks.json`, `config.toml` | Codex CLI | the real Codex on this machine, and a stand-in that reports 0.160.0 |
| Antigravity CLI's `hooks.json` | Antigravity CLI | the real `agy` for its version; install's own block, plus a line of mine |
| hook commands of earlier builds | installs already made | beta.1, beta.4 and beta.5, each run to make the install; the tags read for the rest |
| the hook scripts during an install | a hook that starts then | a reader looping over the files while install ran |
| Windows | `cmd.exe`, PowerShell | simulated in the ownership test only; no Windows run |

"Every command a published build wrote" was listed from the tags. The hook shapes were listed by the audit and by me, not
from the client's schema.

## The audit's reproductions, base against branch

| Fix | Base | Branch |
|---|---|---|
| D1852 linked settings, file mode | link replaced, key left in the shared file | link and mode kept, key gone |
| D1853 ten odd shapes | crash or half install; uninstall leaves 23 commands and no script | five work and stay as they were; the refused ones change nothing of Claude Code's |
| D1854 37 commands, and Codex's file | foreign commands and empty groups deleted | all kept, but for two `cbm-` ones, as told |
| D1855 no hook wired | "hooks installed", indexer ok | warned, with the file named (except finding 1) |
| D1856 a developer's `tc-` hook | "capture records nothing" | no word of it |
| D1857 newer store | `treecontext@latest` | `treecontext-mcp@beta` |
| D1858 second install | 18 files written | none written, 17 `unchanged` |
| D1858 reader during an install | script empty 63 times, settings gone 12 times | 0 and 0 |
| D1859 three broken `config.toml` | one copy left | three copies, each named |
| D1859 no install record | "Uninstall complete", nothing named | files named, incomplete |

**Setups that worked before.** Installs by beta.1, beta.4 and beta.5, with Codex, agy and a developer's hook in two files: the
branch upgrades each to 23 commands and nine Codex hooks. Uninstall then leaves the developer's hook as it was, and no
script. A direct uninstall over each old install is complete too. JSONC settings, a read-only link target and a Codex below
the floor behave as on the base or better.

## Rungs

| Rung | What ran |
|---|---|
| binding | the unit's 69 mutant rows by name: 69 RED. The six rows of fx19, u5 and u9 re-aimed by the unit: 6 RED. Eleven of my own: 3 RED, 8 lived |
| suites | 34 test files that name what changed, all green: the unit's own, install, uninstall, doctor, Codex, agy, approvals, `journal-clients` whole (README changed) and `config-file` whole; the unit's scenarios in `journal-install` by name (16) |
| guards | mutation-table guard, feature guards, release-notes words: green. Docket lint with the corpus: 158, which is the base's 150 and one for each new `[I]` row. Typecheck, lint, release-scan: clean |
| replay | not run: no recording holds a settings file or an install |
| observer | file trees, modes and links compared before and after each run; doctor's rows read from its output |
| real client | Codex and agy, for the parts above. Claude Code itself: not run |
| full suite, Windows, macOS | not run |

Counts: hollow 0, half-lit 1 (finding 2: the joined line bound through Claude Code and Codex, not agy), vacuous 0,
narrowed 0, unlit 1 (finding 1), absent 5 (finding 5), mirror 0.

**Outside the brief:** nothing of weight. **Private names in committed files:** none found.
