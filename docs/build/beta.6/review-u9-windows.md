# Review: u9 Windows fix round (`b6/u9-windows`)

Base `beta.6/scoping`, one commit (8306905). CI run 47052869761, Windows lane, three failures. Diff: two test files and
the hand-over. No file under `src/` changed.

Verdict: **MERGEABLE**.

## Each failure, read for Windows

1. **D1542/D1758, record names the profile's files** (`install-beside-developer-hooks.test.ts:201`). The test cut the
   record's real path at the profile folder and expected `skills/treecontext-reference/SKILL.md`. Windows gave `\`. The
   fix maps `path.sep` to `/` on the relative part only. All four expected names are unchanged. The CI log shows the
   only difference was the separator, and on Windows `sep` is `\`, so the test now passes there. The record keeps
   native paths, which is right for the product. The assertion is no weaker.
2. **D1761/D1762, edited script kept and named** (same file, :456). The CI output shows `tc-stop` "has no Installed by
   line". The test appended to `tc-stop`, but on Windows install writes `tc-stop.cmd` (`hookScriptExt`,
   `claudeHookScriptPaths`, installer.ts:1385–1409), so the append made a new file with no marker. The fix uses
   `tc-stop.cmd` on win32 for the append, the exists check, the kept line and the listing. Read through:
   - `carriesInstallMarker` reads the first 8 lines, split on `\r?\n`, with `includes`. That finds the `REM Installed by:`
     line on the `.cmd` template.
   - `writtenEntry` hashes the bytes read back from disk, and `wholeFileRecord` keys on `samePath` both when it records
     and when it looks up. So the appended bytes give `edited`, and the "you edited it" line prints with
     `join(hooksDir, name)`. The test builds the line the same way.
   - Sorted listing: `['tc-notes', 'tc-stop.cmd']` is in order.
   - `tc-retired-hook` has no extension and is still taken by its marker. The CI log showed it taken on Windows.
3. **D1761 sweep, ENOENT** (`installer.test.ts:2680`). Same cause: `readFileSync` of the bare `tc-stop`. The fix uses
   the same `stopName` for the read, both listings and the `find` on `detail`. `['cbm-own', 'tc-notes', 'tc-stop.cmd']`
   is in sorted order. `cbm-own` and `tc-old-name` have no extension on any OS, so they are unaffected.

## Weakening or skips

None. No `skipIf`, no assertion removed, no expected value loosened. Each changed assertion checks the same fact
under the name the platform writes.

## Same class elsewhere in u9

I checked every test file the u9 merge (714b70a) touched:
- `journal-install-u9-record.steps.ts`: it builds paths with `join`/`realpathSync` (native on both sides) and matches
  the record with `endsWith(join(...))`. It lists `tc-notes` only after a full uninstall, when no `.cmd` script is left.
  No literal `tc-stop` and no `/`-joined relative path.
- `install-state.test.ts`: it uses fixed `/p/a/...` strings as opaque keys and builds none from a real path. Fine.
- `claude-config-dir.test.ts`: its Windows skips (read-only directory links) date from before u9 and have a stated
  cause. u9 adds no printed-path compare there.
- The two fixed files: no other literal `tc-<script>` name or `slice(...length)` path compare is left.
This matches the hand-over's own sweep.

## Run here (Linux)

`vitest run` on the two touched files, filtered to the D1761 and D1542/D1758 blocks: 9 passed, typecheck clean.
Not run: the Windows lane (not possible here), the full suite. The next matrix run is what confirms the fix.

## Note (not blocking)

- In the `.cmd` case the test appends `# my change` (a bash comment) to the script. That is harmless because the file is
  only hashed and never run, as the hand-over says.
