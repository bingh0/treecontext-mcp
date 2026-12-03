# Hand-over: u5-install-links (D1740, D1741)

Branch `b6/u5-install-links`, base `beta.6/scoping`. Builder: Sonnet 5.5.

## What was built

1. D1740, `src/server/installer.ts`. `atomicWrite` (about line 652) no longer reads a link that resolves nowhere as "no
   link": it hands it to the new `writeThroughDanglingLink` (about line 685). That function follows the chain of links by
   hand (`readlinkSync`, relative targets resolved from the link's own directory, at most 40 hops) to the path that is
   not there, and checks that the path's directory exists. It then writes the file there by the same temporary file and
   rename (`writeReplacing`), so the link stays. If the directory is missing, is not a directory, or cannot be written,
   it replaces the link with a plain file holding the merged content and prints, on stderr:
   `[warn] <link> was a link to <target>, which does not exist and cannot be created there (<CODE>): the link is replaced by a plain file holding the merged content`.
   A link to an existing file is unchanged (the D1440 branch, with its own line).
2. D1741, same file, the Claude branch of install (about line 4210). The branch "home holds the block and nothing is seen
   to read it: take it out" is gone. Now: where `~/.claude/settings.json` holds treecontext's block, or a client
   (Cursor, VS Code) is detected, install writes this build's block there and says so, whatever else is found. The
   say-line's reader list is left out when there is none (it read `— ; Claude Code reads`), and the failure warning
   likewise. Uninstall is unchanged: it already takes the block out of both files (`claudeHomeHooksLeftover`).
3. Scenarios, `features/journal-install.feature` (four, at the end): the link written through; the missing-directory link
   replaced and said; the home block kept current with nothing seen to read it; uninstall clears both. Steps:
   `tests/journal/steps/journal-install-u5-links.steps.ts`, registered in `tests/journal/shards/journal-install.test.ts`.
   Harness: `InstallWorld` gained `iEnv` (variables set for every CLI run, merged by `tcCli`), `iLinkTarget`, `iProfile`
   (`tests/journal/install-harness.ts`). Real symlinks, real files, sandbox HOME, `CLAUDE_CONFIG_DIR` set into it.
4. Unit tests, `tests/server/claude-config-dir.test.ts`: link written through (absolute, a chain, a relative link), link
   into a missing directory replaced and said, link into a directory that cannot be written replaced and said (skipped on
   Windows and as root, as the file's other mode tests are), a fresh D1741 test (block kept current, uninstall clears
   both). One existing test changed: "doctor names the directory ... that command moves them" now expects the home
   block KEPT (it had asserted `took treecontext's out of`), and says so.
5. Mutant rows: `tests/mutants/u5-install-links.json`, six rows (see below).
6. README (the CLAUDE_CONFIG_DIR paragraph: no "takes the hooks out ... where nothing reads that file"; a link to a file
   not made yet) and a CHANGELOG entry under Unreleased. Not in the brief; both said the old behaviour, so left unchanged
   they would have been false.

No docket row was added: D1740 and D1741 hold as written, and no choice needed one. Docket lint not run (no docket change);
`tests/feature-guards.test.ts` passes.

## Callers of `atomicWrite` (all covered by D1740)

By function: `writeTomlKeepingBackup` (Codex `config.toml`; it resolves the link itself through `writeTarget` in
`codex-hooks.ts`, which already follows a chain and writes through into an existing directory, and refuses where the
directory is missing, so it never reaches this branch with a link), `upsertJsonMcp` / `removeJsonMcp` (clients' JSON MCP
configurations, `.claude.json` included), `applyIdleCompaction`, `upsertClaudeSettingsHooks` / `removeClaudeSettingsHooks`
(Claude Code and the clients that share its format), `removeGeminiHooks`, `removeOwnedHooksMap`, `removeCodexHooks`,
`upsertInstructions` / `removeInstructions`, `installClaudeSkill`, `installGlobalConfig` (treecontext's own config, mode
0600), `writeAllowRules` / `removeAllowRules`. All share the one branch. Only Claude Code's settings is exercised by the
new tests (the others are the same function; none re-proved one by one).

## Tried and rejected

- Reusing `writeTarget` (`codex-hooks.ts`): it refuses where `atomicWrite` must replace and say, and it resolves the
  directory by `realpathSync`; I wrote the small chain follower instead. This is a duplicated idea: a reviewer may prefer
  one helper.
- A separate `accessSync(dir, W_OK)` before the write: the mutant for it (F_OK instead of W_OK) survived, because the
  write itself fails with EACCES and the same fallback runs. Removed as redundant; the write asks the directory.
- A new docket row for the "directory is missing" reading: D1740's "exists and can be written, otherwise replace and
  say" already says it.

## What surprised me

- A missing directory is the case every host can make (no modes, root-proof, Windows-proof), so the bound scenario uses it
  and the mode case (directory that cannot be written) lives in the unit test where modes bind. The said line's code is
  `ENOENT` there and `EACCES` in the mode case.
- `openInstallWorld(w, [])` plus a profile directory with `projects/` gives a Claude Code the CLI detects without a
  `~/.claude`; the older-block Given runs a real install with the variable unset first, then removes `~/.claude/projects`
  so nothing is seen to read the home file.

## Choices a reviewer may question

- The replaced-link line goes to stderr with a `[warn]` prefix, like the existing D1440 line; the brief says "SAYS so", the
  existing line's channel and form were followed.
- Windows: symlink creation is used unconditionally in the new scenarios, as `claude-config-dir.test.ts` already does for
  its link tests; not run on Windows here.
- A link whose chain ends in a regular file that exists is not touched by the new code (realpath succeeds): D1440's branch.
- A link loop (more than 40 hops) ends the walk at the 40th path; its directory then exists and the write fails, so the
  link is replaced and said. Not tested.
- The D1741 branch still writes the home block where only a client (Cursor, VS Code) is detected and the file holds none:
  unchanged from D1441 (the ruling is about never taking out, not about writing in).

## Wrong claims of the notes

The coordinator's notes were NOT read, so this list is empty by default, not checked. The brief's own locations were
checked and right; the "branch near line 4145" is in the `agent.hooks.format === 'claude-settings'` block, and
`claudeCodeArtifactsIn` is in `src/server/agents.ts:504` as the brief said. Nothing built rests on the notes.

## Tests run (one at a time, foreground)

- `tests/server/claude-config-dir.test.ts`: 21 passed (after the final source edit, rerun with
  `install-beside-developer-hooks`: 33 passed together).
- `tests/server/installer.test.ts`: 216 passed (before the last small edit to `writeThroughDanglingLink`, which does not
  touch what it tests).
- `tests/server/install-beside-developer-hooks.test.ts`: 12 passed.
- `tests/journal/shards/journal-install.test.ts`, the four new scenarios only (`-t`): pass; the first three ran before the
  last source edit, and the mutant controls ran green after it.
- `tests/feature-guards.test.ts`: 20 passed (one failure of mine fixed first: a `.not.toContain` step line).
- `npm run typecheck`: held, 0 errors. `npm run lint`: clean. `npm run release-scan`: clean.
- NOT run: the full suite; the full journal-install shard; Windows and macOS; `docket` lint (no docket change).

## Revert checks and mutant rows

Each mutant is a revert of one part of the fix, run through `scripts/mutation-check.mjs --keep-going <names>` (the name
argument is the row's whole name): all six RED.

- D1740 [1] link read as no link again; [3] chain not followed past the first link; [2] the said line dropped; [4] an
  unwritable directory throws instead of replacing (unit test; skipped as root and on Windows); [5] and [6] aimed at the
  scenarios for [1] and [2].
- D1741 [1] (unit test) and [2] (scenario): the old take-it-out branch restored.
- First draft of [4] (F_OK for W_OK) was a SURVIVOR: equivalent, since the write's own failure runs the same fallback; the
  access check was removed and the row re-aimed.
- Not mutated: the "ENOTDIR" and "never throw for other codes" arms, the loop bound.

## Binding counts (new scenarios, four)

hollow 0 / half-lit 4 / vacuous 0 / narrowed 1 / unlit 0 / absent 0 / mirror 0.
Half-lit: every scenario proves what install wrote in files and says; the far side (Claude Code reading the file, a
launcher merging `~/.claude/settings.json`) is not run, as the steps' header says. Narrowed: the "cannot be written" arm
of D1740 is bound in the scenario through a missing directory only; the mode case is a unit test, not a scenario.

## Not done, and why

- Install's record for uninstall (u9), launcher detection or opt-out: not in this unit.
- Whether a launcher's merge reports a conflict when the block is taken out of one side: not run (D1741 says so itself).
- Windows run of the new scenarios and unit tests: not available here.

## For the owner

1. The replaced-link line is on stderr beside the hooks line. Recommendation: leave; it matches the D1440 line.
2. The README and CHANGELOG were edited because they said the old D1441 rule. Recommendation: read the CHANGELOG entry's
   wording at the release.
3. `writeTarget` (Codex) and `writeThroughDanglingLink` now both follow link chains. Recommendation: one shared helper in
   a later unit, once the Codex file's "refuse" and Claude's "replace and say" are settled as one policy.

## Fix round

New agent, from `docs/build/beta.6/review-u5-install-links.md` (FIX FIRST).

- F1 (link loop replaced unsaid): after the hop loop, `writeThroughDanglingLink` lstats the end of the chain; a link still
  there sets the code `ELOOP`, so the replace-and-say branch runs. Unit test "a link to itself". The earlier hand-over
  claim that a loop "fails the write and is said" was wrong; the rename succeeded.
- F2 (relative link through a linked directory): each hop is resolved from `realpathSync(dirname(target))` (the spelling
  stands if that directory is gone). Unit test with `CLAUDE_CONFIG_DIR` naming a link to the real profile.
- N1: a new agy file reached through a link now gets 0600 (`mode ?? (ownerOnlyWhenNew(link) ? 0o600 : undefined)`), on both
  the write-through and the replace. Not separately tested (agy paths cannot be the target of the Claude-settings tests).
- N2, N3: hand-over text corrected (no home path; the notes were not read, said so). N4: left as is, as the review says.
- Mutant rows [7] (loop check dropped) and [8] (no realpath) added to `tests/mutants/u5-install-links.json`.
- Run: `claude-config-dir.test.ts` 23/23, typecheck held, lint clean, release-scan clean. Mutant results below.
- Mutants [7], [8]: both RED, no survivor.
