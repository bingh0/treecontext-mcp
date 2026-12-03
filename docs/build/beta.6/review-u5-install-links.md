# Review, round 1: u5-install-links (D1740, D1741)

Branch `b6/u5-install-links`, three commits on `beta.6/scoping` (HEAD `5c696b3`). Reviewer: Opus 5.5, failure ladder.
The worktree was left clean with HEAD unchanged. One probe file was made and then deleted.

VERDICT: FIX FIRST

The D1741 part is right and well bound. The D1740 part is right for the cases the builder tested. But two link shapes
I reproduced break the ruled "install never replaces a link without that line". In one of them the file is also
written somewhere other than where the link points, and nothing is said. Both fixes are a few lines.

## Findings

### F1 (FIX FIRST): a link loop is replaced by a plain file, and nothing is said

`src/server/installer.ts:698-702` (`writeThroughDanglingLink`, the hop loop). With a loop, `realpathSync` throws
ELOOP, so the code takes the dangling branch. The walk stops after 40 hops, and `target` is still a link in the loop.
Its directory exists, so `writeReplacing(target, ...)` renames a plain file over that link. The rename succeeds, so the
fallback and its line never run. The hand-over ("Choices a reviewer may question", the loop bullet) says "the write
fails, so the link is replaced and said". That is wrong.

Reproduction (a probe through the real CLI in a sandbox HOME with `CLAUDE_CONFIG_DIR` set, then deleted):
- `settings.json -> settings.json` (a link to itself): exit 0, `settings.json` is now a plain file, and no
  `was a link to` line is printed.
- `profile/settings.json -> ~/other.json -> profile/settings.json`: exit 0, the profile's link is replaced by a plain
  file (40 hops is even, so the walk ends back at it), `other.json` is still a link, and nothing is said.

Fix: after the loop, `try { if (lstatSync(target).isSymbolicLink()) code = 'ELOOP' } catch {}`, so a chain that
still ends at a link goes to the replace-and-say branch. Add a unit test with a self-loop that expects the line, plus a
mutant row that drops the check.

### F2 (FIX FIRST): a relative link inside a directory reached through a link is resolved by spelling, not as the kernel resolves it

`src/server/installer.ts:701`: `target = resolve(dirname(target), next)`. `path.resolve` folds `..` by spelling, but
the kernel resolves a relative link from the real directory the link sits in. When `CLAUDE_CONFIG_DIR` names a link
to a directory and the profile's `settings.json` is a relative link that climbs with `..`, install creates a file
somewhere else. The profile's link is left pointing at nothing (so Claude Code reads no hooks), and nothing is said.
This is the field report's harm in another shape: the profile is silently cut off.

Reproduction (probe, real CLI): `~/profile-a -> ~/real/profile-a`, `~/real/profile-a/settings.json ->
../shared/settings.json`, and both `~/real/shared` and `~/shared` exist. After `install --yes` (exit 0),
`~/shared/settings.json` exists, `~/real/shared/settings.json` does not, `~/profile-a/settings.json` still points at
nothing, and no line is printed.

Fix: resolve each hop from the real directory: `target = resolve(realpathSync(dirname(target)), next)`. The directory
exists, because the link in it was just lstat'ed. The test from the probe makes a direct unit test; aim a mutant at
the `realpathSync` call.

### N1 (note): a new agy file reached through a dangling link loses its owner-only mode

`writeReplacing(target, content, mode)` decides the mode of a new file with `ownerOnlyWhenNew(filePath)`, which
compares the path against agy's two paths. Through a dangling link, `filePath` is the link's target, so agy's
`mcp_config.json` or `settings.json` would be created with the umask default instead of 0600. The case is rare, since
a launcher's shared link is a Claude Code setup, but D1740 covers every caller. Cheap fix: in
`writeThroughDanglingLink`, pass `mode ?? (ownerOnlyWhenNew(link) ? 0o600 : undefined)`.

### N2 (note): a home-directory path in a committed file

`docs/build/beta.6/u5-install-links.md`, "Wrong claims of the notes", names the coordinator's notes folder by its
path under the home directory. It holds no user name and release-scan passes, but COMMON.md says no home paths.
Write "the coordinator's notes folder" instead.

### N3 (note): the hand-over corrects the brief where the brief was right

The hand-over says `claudeCodeArtifactsIn` "lives in `src/server/agents.ts:504`, not `installer.ts`, as the brief
said". The brief already names `src/server/agents.ts` for it. The builder also did not read the notes, so the list of
"wrong claims" is empty by default rather than checked. That is acceptable here, because nothing built rests on the
notes, but the hand-over should say it that way.

### N4 (note): the Windows symlink case is not skipped

The new scenarios and unit tests call `symlinkSync` without a skip. This matches the existing D1440 link tests in
`claude-config-dir.test.ts` (line 124), and GitHub's Windows runners allow links. The brief asked for "skip with a
reason the guard accepts, as existing install tests do". The existing link tests do not skip, so this follows the
file's own practice. The next three-OS matrix run will confirm it.

## Ladder

1. Boundary inventory (read only).
   - Doors: (a) the filesystem's link resolution (the kernel; the foreign party for D1740); (b) Claude Code reading
     the profile's `settings.json` (not run; its documented claim is cited in the test header); (c) a launcher
     merging `~/.claude/settings.json` (not run; D1741 says so itself).
   - Stand-ins: none from `standins.ts`. The older home block in the D1741 scenario and unit test was written by a
     real install of this build with the variable unset, then hand-edited (one command given an extra argument).
   - Who listed each "every/never": for "every settings file through atomicWrite", the builder listed the callers
     and I re-counted them (16 call sites in `installer.ts`, all through the one branch; the beacon and
     install-state have their own writers, which are not settings). For "never replaces a link without that line",
     the builder listed two shapes: dangling, and D1440's unwritable target. It missed the loop (F1) and the
     link-through-a-linked-directory shape (F2).
2. Each rung's catch.
   - Census against the foreign system: run against the kernel by probe (real links, real CLI). Three shapes the
     builder did not test: a self-loop, a two-link loop, and a relative link through a linked directory. All three
     fail the ruled row (F1, F2).
   - Mutation: run with `scripts/mutation-check.mjs --all --keep-going` on D1740 [1], [2], [3] and D1741 [1], [2].
     All five were RED and none survived. Rows [4], [5] and [6] were not run by me; [5] and [6] mirror [1] and [2]
     against the scenario shard.
   - Executing the built thing: `tests/server/claude-config-dir.test.ts` 21/21; the four new scenarios in
     `journal-install.test.ts` (`-t`) 4/4; `installer.test.ts` 216/216; `install-beside-developer-hooks.test.ts`
     12/12; `feature-guards.test.ts` 20/20. Typecheck held, lint was clean, release-scan was clean. I ran each one
     alone, in the foreground.
3. Not run: Windows and macOS; the full journal-install shard; the full suite; the docket lint (the docket is
   unchanged).

## Counts (the four new scenarios)

hollow 0 / half-lit 4 / vacuous 0 / narrowed 1 / unlit 0 / absent 0 / mirror 0. These agree with the builder.
"Half-lit" means the far side (Claude Code, a launcher) is not run. "Narrowed" means the scenario binds the "cannot be
written" arm only through a missing directory; the mode case is a unit test.

## Other checks

- Brief and ruled rows, word for word. D1741's code matches the row: the take-it-out branch is gone, the block is kept
  current and said, and uninstall clears both files. D1740 matches the row's words for the tested shapes; F1 and F2
  are the gaps. No docket row was added, which is correct.
- Owner's choices. The stderr `[warn]` channel follows the D1440 line, so it is not a new decision. The README and
  CHANGELOG edits fall outside the brief, but they correct text that would otherwise be false, and the hand-over says
  so. Both are acceptable. The "client detected, no block" path is unchanged from D1441, correctly.
- Private content: N2 only.
- Outside the brief: README and CHANGELOG (above). Nothing else.
