# Review of u39-kept-copy

Branch `b6/u39-kept-copy` at 96f177e, base c6e82c5. Verdict: **MERGEABLE WITH NOTES**. No finding must be fixed before
the merge. Notes 1 and 2 are false or misleading words, not lost edits.

## Notes

1. **After a return to `0.1.0-beta.5` and a second upgrade, install calls every file edited by the developer.**
   src/server/installer.ts:1385. The record of the first beta.6 install survives beta.5's install, so beta.5's own text no
   longer matches it. Run: beta.5, this build, beta.5, this build, with no edit by hand. The last install says "the file had
   been edited since install wrote it: your edited copy is kept at ..." of 15 files, and makes 15 more copies. The README
   documents this way back (line 193). `CHANGELOG.md` says "The next install has a record, and copies only what you
   edited", which is then false. No text is lost, and the behaviour is D1762's; the hand-over names it as read, not run.
   *Fix:* in the changelog, end that sentence with "unless you went back to an older release between the two". Changing
   the line install prints is D1762's wording, so it is the owner's.
2. **A dry run with three clients lists each script three times.** src/server/installer.ts:1759, called from :4428, :4443
   and :4608. Run with Claude Code, Codex CLI and Antigravity CLI: 41 lines say "would be kept", for 15 files. The install
   itself prints 15 and makes 15 copies. The dry run repeated the script lines before this unit; the long reason makes it
   more visible, and a reader who counts lines expects 41 copies. *Fix, optional and later:* say the reason once per path.
3. **An install that cannot make the copy stops with a raw error.** src/server/installer.ts:1390. Run: a plain file at
   `~/.treecontext/replaced`. Where the launcher differs, the run ends at once with `ENOTDIR ... mkdir`. Where only a
   script differs, it ends with "could not wire Claude Code". The edited file is still in place in both cases, which is
   the safe side. D1762 had this too, but a first upgrade now always reaches this code. *Fix, optional:* a message that names the
   file and says it was left as it was.
4. **The copy folder's mode (0700) is held by no test.** src/server/installer.ts:1391. Taking `mode: 0o700` out leaves the
   new test and the scenario green. It was so under D1762. *Fix:* one `statSync` line in
   tests/server/install-kept-copy.test.ts, outside Windows, and a mutant row.
5. **An unreadable script (mode 000) is replaced with a bare `[updated]`**, no copy and no word. Run and confirmed as the
   hand-over says. It was so before. *Fix:* none needed for this unit.

## Boundary inventory

| Door | Far side | Where the input came from |
|---|---|---|
| the files an earlier install left | the published `0.1.0-beta.5` | in the tests: made from this build's install, its record's list taken out. In this review: the published package, run |
| install's record | beta.5's own `install-state.db` | same; run for real here |
| the developer's edit | the developer | appended lines, by hand |
| "every file install writes whole" | the source | the test compares the folder with the whole files of install's own record. I read every `atomicWrite` and `writeOwnScript` call in installer.ts: the three callers are the only ones for files that are treecontext's whole. A new file written whole with neither a record nor this call would not be seen by the test |
| the hook scripts' reader | Claude Code | not run; the scripts' content is not changed here |
| Windows, macOS | their file systems | not run |

## What was run

All in throw-away homes, with HOME, `CODEX_HOME` and PATH set and printed first; dist rebuilt from the head.

| Run | Seen |
|---|---|
| beta.5, an edit to the skill and `tc-stop`, dry run | 15 lines, no `replaced/` |
| this build's install | 15 copies, each `cmp`-equal to the file before, one folder, mode 0700; new files in place |
| again | nothing said, still 15 copies |
| upgrade in one package folder, as npm does it | 3 copies: `tc-stop`, the skill, `tc-session-reminder` |
| corrupt install record | set aside; copies made once; a later edit is copied beside them under `-2`, none overwritten |
| the skill is a link to a file elsewhere | link kept, the target's text copied, no second copy |
| `replaced/` a file, or not writable | the install fails, the edit is still in place (note 3) |
| three clients; back to beta.5 and forward | notes 2 and 1 |

## The rungs

- **Far side first:** the published beta.5, run as above. The hand-over's counts (15, and 3 in place) are right.
- **Mutation, by hand, in a copy of the tree,** each against `install-kept-copy` and the scenario, after a green control:
  no copy without a record, equal bytes copied, the two reasons swapped, a dry run that copies, a dry run that is silent,
  no copy of the launcher, of the scripts, of the skill, a copy that holds the new text, a skill not recorded after: ten,
  all RED in at least one. The README sentence: RED. The folder's mode: survived (note 4).
- **Tests:** `install-kept-copy`, `install-u30-fixes`, `install-beside-developer-hooks`, `release-notes-words`,
  `readme-commands`, shard `journal-install`: 278 passed. `feature-guards`, `mutation-table-guard`, `installer`,
  `install-state`: 271 passed; the failure the hand-over met in `install-state` did not return. Typecheck and lint clean.
- **Not run:** the full suite, the mutation table, Windows, macOS, a live client.

## The owner's side

- D1890 `[V]` carries the ruling and says whose words they are. D1891 is `[I]`, and the brief asks for it.
- No line of `DOCKET.md` or of the feature file was removed or changed: D1762's text stands, amended by a new row. No step
  was reworded. The one changed expectation, in `install-u30-fixes`, follows from D1890 and still counts 15.
- The item under "For the owner" (the instruction block) is not built. I agree with leaving it.
- No private name, path or address in what is committed.

## Counts, the new bindings

hollow 0, half-lit 0, vacuous 0, narrowed 1 (the earlier install is a model of beta.5's; the run stands in for it), unlit 1
(the folder's mode, from D1762), absent 1 (Windows), mirror 0.
