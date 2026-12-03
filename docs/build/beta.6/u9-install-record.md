# Unit u9-install-record (beta.6, batch 2)

Branch `b6/u9-install-record`, base `beta.6/scoping`. Docket rows D1758 to D1762, all `[V]`, citing the owner's ruling
of 2026-12-02 (recs-smalls, Part 1 item 2). Rows are dated 2026-12-03 (the date they were written), since the docket lint
holds dates in order and D1749 is of that date.

## What the unit set out to do

Install keeps a record of every file it writes, by real path and by what went there. Uninstall uses it from any shell
(any `CLAUDE_CONFIG_DIR`, or none), keeps a whole file the developer edited, and removes a hooks-folder script only if it
carries install's own marker line. A reinstall over an edited whole file keeps the edited copy.

## What was built, by file

- `src/server/install-state.ts`: `WrittenWhat`, `WrittenFile` (:67), `InstallState.written`, `readWritten`,
  `recordWritten` (one entry per real path, what and client; the newest wins), `forgetWritten`. The record is install's
  own SQLite document, so the new key needs no migration; an older build that rewrites the document keeps the key (it
  spreads the whole document). A record that cannot be read reads as naming no file.
- `src/server/installer.ts`:
  - helpers (:1312 to :1380): `writtenEntry`, `recordInstalled`, `wholeFileRecord`, `wholeFileState` (match, edited or
    no-record), `keepEditedCopy` (D1762), `carriesInstallMarker`.
  - writers record themselves: `installMcpLauncher`, `installClaudeHookScripts`, `installClaudeSkill` (whole files, with
    the SHA-256 of the bytes on disk after the write; a skill already as this build writes it is recorded too, so an
    install from before the record is named from the next install on). `install` collects the MCP entries, hooks blocks
    (main, each CCS instance, the home copy), instruction blocks and approval files it wrote and records them once after
    the agents.
  - `removeClaudeHookScripts` (sweep) and `notInstallsToDelete` (:1790): marker rule and hash rule (D1761). Kept scripts
    are named on the line `kept <path>: <reason>`. `removeAgentHookWrappers`: the hash rule only.
  - `removeClaudeSkill` (:3203): record names it and the hash differs, kept (`status: skipped`, detail `kept: ...`); no
    record, removed with the words "removed without an edit check: install's record does not name it" (W8).
  - `uninstall`: agents named by the record are included in a full uninstall (:4636); `recordedClaude` (:4701) is the
    record's Claude Code files; the D1542 loop runs over the record's hooks-block and approvals files too, and its "left"
    line is said only for what the record does not name; the skill step is `takeSkill` (:4965) with a visited set by real
    path, then a sweep of the record's Claude Code MCP entries and skills in every profile; the line about the MCP entry
    in `~/.claude.json` is said only where the record does not name it (D1543); at the end `forgetWritten` drops entries
    whose file no longer holds what install wrote (`entryStillWritten`, :4537).
- `features/DOCKET.md` D1758 to D1762 (amending D1542, D1543, D1440, D51 and, through D1761, the reinstall rule; D361,
  D413, D1544 are touched); `features/journal-install.feature`: the five scenarios of the brief (the fifth, the reinstall,
  is the one the brief's D section lists as the owner's ruled reinstall rule; its title is mine).
- `README.md`: the paragraph that said an uninstall without the variable leaves the profile's MCP entry and skill, and the
  install record's row in the files table. Not on the brief's list; both statements became false.
- Bindings: `tests/journal/steps/journal-install-u9-record.steps.ts` (new, in the shard), `tests/server/install-beside-developer-hooks.test.ts`
  (D1542 and D1543 tests rewritten, 4 new), `tests/server/installer.test.ts` (4 new), `tests/server/install-state.test.ts`
  (3 new), `tests/server/claude-config-dir.test.ts` (1 new, the record-less case), `tests/mutants/u9-install-record.json`
  (17 rows), and three rows of `fx17-config.json` and `fx19-install.json` re-aimed.

## Tried and rejected

- Recording only in `install()`: the three whole-file writers are also called by the Codex and agy hook paths and by tests
  directly, so they record themselves.
- Deleting by record only (the design's option B): rejected by the ruling.
- A migration of the store: none needed (`readWritten` reads a missing key as empty).
- Putting the kept-script lines into the action results only: the callers print "hooks removed" from the results, so the
  sweep prints its own `kept ...` line and the callers count only what was removed.
- Using the record for Codex, agy, Cursor and VS Code files: their places do not move with the variable, and Codex's and
  agy's have their own records (`codexHooks`, `codexWired`, `agyHooks`). Their MCP entries and instruction blocks are
  recorded, and uninstall does not yet read those entries.

## Surprises

- Hook scripts and the launcher live in `~/.claude/hooks` for every profile; only the settings, the MCP entry and the
  skill move with a profile. So "profile" in the record is empty for the scripts, and the launcher is client `shared`.
- The D1542 loop only ran for a profile whose approvals the record named; with `--no-tool-approvals` nothing named it, as
  the README said. The record now names the hooks block itself.
- `tests/mutants/fx17-config.json` holds three rows already stale before this unit (their `find` text is gone from
  `installer.ts` at the base: "a write to a linked settings.json replaces the link", "install leaves the earlier install's
  block in ~/.claude though nothing reads it", "a fresh install beside Cursor writes no block where Cursor reads"), from u5.
  Not mine; named for the coordinator.
- The docket lint's finding count went from 137 to 134 with my rows, the three `D278` bare-digit findings no longer
  printing; I did not look into why. No finding of mine is new.
- A mutant row aimed at the charter's shared-skills scenario survived at first: both profiles' installs write the same
  bytes, so keying by shown path and by real path read the same until the record is looked at. The Given's binding now
  asserts the record holds one entry for the shared file.

## Choices a reviewer may question

1. **Hash rule for scripts as well as the marker.** The brief gives the marker rule for the sweep (W7) and the hash rule
   for whole files (A). I applied both: a script that carries the marker and that the record names with another hash is
   kept as edited. Without a record, the marker alone decides.
2. **The record sweep is Claude Code's only.** A client's file moves with a variable only for Claude Code.
3. **Kept lines go to stdout as `kept <path>: <reason>`** from inside the sweep functions, and a kept skill as `Claude Code:
   skill kept in <dir> - you edited it after install wrote it`. An uninstall that only keeps files still ends "Uninstall
   complete" and exits 0 (see "For the owner").
4. **`removeClaudeSkill` still removes the skill's directory recursively** where SKILL.md matches the record, so a file the
   developer added beside SKILL.md goes with it, as before.
5. **`keepEditedCopy` covers every whole file install rewrites** (skill, scripts, launcher), not the skill alone; the
   brief says "an edited whole file".
6. **Entry keyed by (real, what, client).** The brief says "keyed by real path, one fingerprint per real file"; one file
   (`settings.json`) holds both a hooks block and approvals, so `what` is part of the key; uninstall groups by real path.
7. **D1762 is `amends D1761`** rather than D361: amending D361 added two ledger findings (N1 and N23 cite D338) and a
   standalone structural row would need a DESIGN.md tag.
8. **Rows dated 2026-12-03**, not the ruling's date, for the docket lint's date order.
9. **Install's own removal of `cbm-` scripts (`installClaudeHookScripts`) is unchanged**: it deletes by prefix without the
   marker. The brief names the sweep only.

## Wrong claims of the notes

- recs-smalls C2 and design-smalls say "the record names the settings files only", true, and that `--no-tool-approvals`
  leaves the hooks; true at the base. Nothing found wrong in the notes' facts.
- The brief says "D1440's last clause"; the row has no clause marked so. I took the last: "uninstall takes the hooks and
  the skill out of both".
- Not verifiable from the repository: that every published build's scripts carry the marker (the notes say they do, citing
  `git show 703db72`); the repository's own templates all do (the sweep test installs every script this build writes and
  the sweep takes all of them). An earlier build's `cbm-` scripts are kept if they lack the marker.

## Tests run, one at a time

- `npm run typecheck`: clean. `npm run lint`: clean. `npm run release-scan`: clean.
- `docketry lint features/DOCKET.md --corpus features`: 134 findings against 137 at the base; none new.
- `tests/server/install-state.test.ts` 29/29; `installer.test.ts` 220/220; `install-beside-developer-hooks.test.ts` 19/19;
  `uninstall-lost-record`, `uninstall-legacy-agents`, `uninstall-orphan-wrappers`, `uninstall-hooks-only`,
  `uninstall-launcher` all green; `claude-config-dir.test.ts` 24/24; `tests/journal/shards/journal-install.test.ts`
  108/108; `tests/feature-guards.test.ts` 20/20; also `gemini-retired-sweep`, `codex-install-shapes`, `claude-detection`,
  `readme-commands` green.
- Not run: the full suite, other operating systems, a real Claude Code, Windows symlink privileges for the shared-skills
  scenario.

## Revert checks and mutant rows

Each row of `tests/mutants/u9-install-record.json` (17) ran RED against its target, which is the revert check for the
behaviour it names: marker rule (unit and charter), hash rule for a script, edited skill kept (unit and charter),
"without an edit check" words, the edited copy (unit, charter, and "nothing edited, nothing kept"), the union with the
record (unit, charter, and the `~/.claude.json` case), keying by real path (unit and charter), the `--no-tool-approvals`
agent, the record forgetting what was taken, the record's one entry per file. The re-aimed rows (fx17 skill in
`~/.claude`; fx19 D1542 [1], [3], D1543 [3]) are RED. All 43 rows aimed at the touched test files and `installer.ts` or
`install-state.ts`: 40 RED, 3 UNCLEAR (the three stale rows above), 0 survivors. Two survived before I strengthened the
tests: the skill in `~/.claude` (the record also took it; a record-less test added) and the copy of an upgraded file (the
folder's contents asserted now).

## Binding counts (new bindings)

hollow 0 / half-lit 0 / vacuous 0 / narrowed 1 / unlit 0 / absent 2 / mirror 0.

- Narrowed: the first scenario's "names each file it changed" checks the profile's three files (MCP entry, settings
  file, skill), not the hook scripts.
- Absent: D1759 and D1760 have no scenario of their own; they are held by tests in `install-beside-developer-hooks.test.ts`
  and `claude-config-dir.test.ts`, as D1543 was.

## Not done, and why

- Uninstall reading the record's MCP entries, hooks blocks or instruction blocks of Codex, agy, Cursor and VS Code.
- Doctor does not read the record.
- A Windows run, and a macOS one.
- A dry run says nothing of the copy a reinstall would keep.

## For the owner

1. An uninstall that only kept an edited file or a script ends "Uninstall complete" and exits 0. I took the narrowest
   choice. Recommendation: keep it, since the keeping is the ruled outcome and the lines name each file.
2. Install's removal of an earlier build's `cbm-` scripts goes by name alone. Recommendation: apply the marker rule there
   as well, in the next build, once you have looked at whether any `cbm-` build wrote the marker.
3. A reinstall's kept copy is named `<folder>-<file>` under `~/.treecontext/replaced/<UTC moment>/` (not ruled).
   Recommendation: keep.
4. A skill directory holding a file of yours beside SKILL.md is removed with SKILL.md where SKILL.md is unedited.
   Recommendation: remove only SKILL.md and the directory if empty.

## Windows fix round

Branch `b6/u9-windows`, base `beta.6/scoping`. CI run 47052869761, Windows lane: three tests failed, all in tests; the
product is right. No file under `src/` changed.

1. `install-beside-developer-hooks.test.ts` D1542/D1758 (record names the profile's files): the test cut the real path
   at the profile folder and compared with `skills/treecontext-reference/SKILL.md`; Windows prints `\`. The record holds
   native real paths (right: they are paths). Test now maps the separator to `/` with `path.sep` before comparing.
2. Same file, D1761/D1762 (script kept and named): on Windows install writes the hook scripts as `tc-stop.cmd`
   (`hookScriptExt`, `claudeHookScriptPaths`). The test appended to `tc-stop`, which made a new marker-less file, so the
   sweep correctly said "no Installed by line" instead of "you edited it". Test now uses `tc-stop.cmd` on win32 for the
   append, the exists check, the kept line and the final listing.
3. `installer.test.ts` D1761 (sweep): `readFileSync(tc-stop)` failed with ENOENT for the same reason; same name fix on
   the file read, the two listings and the `find`.

Windows paths reasoned through (cannot run Windows):
- Marker rule: every Windows template (`.cmd` hook scripts, session reminder, launcher, agent wrappers) has
  `REM Installed by: treecontext install` on its 3rd line; `carriesInstallMarker` reads the first 8 lines split on
  `\r?\n` and uses `includes`, so CRLF and REM prefix match. Product is right.
- Hash rule on `.cmd`: the recorded SHA-256 is of the bytes on disk after the write, so CRLF does not matter; the test's
  appended `# mine\n` changes the bytes, so the file reads as edited. (`#` is not a cmd comment, but the file is never run.)
- The developer's own `tc-notes` and the planted `tc-old-name`/`tc-retired-hook` have no extension on any OS: the sweep
  takes by the `tc-` prefix, not by extension, and the CI log shows `tc-notes` kept and the marker-carrying script gone.
- Kept-line paths use `join(hooks, name)`, native on both sides, so the `\` in printed paths matches.
- Looked for the same class elsewhere in u9: `install-state.test.ts` uses fixed `/p/a/...` strings as opaque keys, never
  built from a real path (fine); `journal-install-u9-record.steps.ts` compares `real` with `realpathSync(join(...))`
  (native both sides) and lists `tc-notes` only after uninstall, when no `.cmd` script remains (fine);
  `claude-config-dir.test.ts` has no printed-path compare. No change needed there.

Run on Linux: both touched files (239 tests pass), typecheck, lint, release-scan clean.
Not run: Windows itself; the full suite.
