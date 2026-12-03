# Review, round 2: u5-install-links (D1740, D1741)

Branch `b6/u5-install-links`. The fix round added two commits on top of round 1's HEAD `5c696b3`: `6aa1ca9` (the fix)
and `199cd5d` (mutant results). Reviewer: Opus 5.5, failure ladder. The worktree was left clean with HEAD unchanged at
`199cd5d`. One probe test file was made under `tests/server/`, run, and then deleted.

VERDICT: MERGEABLE WITH NOTES

Both FIX FIRST findings are fixed. Each has a unit test that the mutation run turns red. I probed shapes beyond the
builder's tests (a two-link loop, a three-link loop, two relative hops through linked directories, and a link into a
directory behind a dangling directory link). All of them now behave as D1740 says. The notes below are text only.

## Round 1 findings

- F1 (a link loop was replaced and nothing was said): FIXED. `src/server/installer.ts:712-714`: after the hop loop,
  if the chain still ends at a link, the code is set to `ELOOP`, so the replace-and-say branch runs. The test is in
  `tests/server/claude-config-dir.test.ts:180` (a self-loop: the link is replaced, the hooks are written, and the
  `(ELOOP)` line is printed). Mutant [7] is RED. My probes: with a two-link loop (an even hop count) and a three-link
  loop (the walk ends at a middle link), the profile's link is replaced and the line is printed. The other links in
  the loop are left as links.
- F2 (a relative link was resolved by spelling): FIXED. `src/server/installer.ts:700-704`: each hop is resolved from
  `realpathSync(dirname(target))`. The test is in `claude-config-dir.test.ts:190`, and its shape is the round-1 probe.
  Mutant [8] is RED. My probe used two relative hops, each through a linked directory: the file was created at the
  kernel's target, the link was kept, and `realpathSync` of the profile's link now resolves to it.
- N1 (agy's file lost its owner-only mode through a link): FIXED at `installer.ts:719` and `:724`. No test, and the
  hand-over says so. That is acceptable, because the rule is the same `ownerOnlyWhenNew` already used, now asked of
  the link path. On `:724` the change does nothing new: `writeReplacing(link)` would reach the same answer through its
  own `statSync` catch. It is harmless.
- N2 (a home path in the hand-over): FIXED. There is no home path in the hand-over now, and release-scan is clean.
- N3 (the brief corrected where the brief was right; the notes not read): FIXED. The hand-over now says the notes
  were not read and that the list is empty by default.
- N4 (Windows links not skipped): left as round 1 accepted it.

## Notes (new)

### R2-N1 (note): a stale sentence in the hand-over

`docs/build/beta.6/u5-install-links.md:75`, in "Choices a reviewer may question", still says that a link loop "ends
the walk at the 40th path; its directory then exists and the write fails, so the ...". That has not been true since
the fix. The "Fix round" section (line 137) corrects it, but a reader who stops at line 75 is misled. Fix: rewrite
the bullet to say the end of the chain is lstat'ed and a remaining link goes to the `ELOOP` replace-and-say branch.
Alternatively, strike the bullet through and point to the fix round.

### R2-N2 (note): which link the `ELOOP` line names

In a loop of three or more links, the warning reads "`<profile link>` was a link to `<some middle link>`". The middle
link is wherever the 40th hop ended, which is not the profile link's own first target. The line still names the link
and a path in its chain, so D1740's "naming the link and where it pointed" is met in substance. Saying where the link
pointed by `readlinkSync(link)` would be clearer. This is cosmetic, and I do not ask for a fix in this unit.

## Ladder

1. Boundary inventory (read only). It is unchanged from round 1. The doors are: the kernel's link resolution (the
   foreign party for D1740); Claude Code reading the profile's settings (not run, cited); and a launcher merging
   `~/.claude/settings.json` (not run). The fix round adds no stand-in. Who listed the "never replaces a link without
   that line" domain: the builder listed dangling links and D1440's unwritable target; round 1 added loops and
   relative links through linked directories; I added multi-link loops, multi-hop relative chains, and a dangling
   directory link in the chain. No remaining shape I could think of renames over a link without the line.
2. Each rung's catch.
   - Census against the foreign system: run against the kernel by a probe with real links and the real CLI in a
     sandbox HOME with `CLAUDE_CONFIG_DIR` set. There were four shapes, and all four passed (see above). The probe
     was deleted afterwards.
   - Mutation: `scripts/mutation-check.mjs --all --keep-going` on D1740 [7] and [8]. Both controls were GREEN, both
     mutants were RED, and none survived. Rows [1] to [6] were not run again, because the fix does not touch their
     find strings.
   - Executing the built thing: `tests/server/claude-config-dir.test.ts` passed 23/23. Typecheck held (the ratchet
     reported 0 errors), lint exited 0, and release-scan was clean (1289 files). I ran each one alone, in the
     foreground.
3. Not run: Windows and macOS; `installer.test.ts`, `install-beside-developer-hooks.test.ts`, the journal-install
   shard and `feature-guards.test.ts` (the fix round touched only `installer.ts`'s link function, its unit test file
   and the mutant table, and round 1 ran all four green); the full suite; the docket lint (the docket is unchanged).

## Counts (the four scenarios plus the two new unit tests)

Scenarios: hollow 0 / half-lit 4 / vacuous 0 / narrowed 1 / unlit 0 / absent 0 / mirror 0 (as in round 1). The two
new unit tests run the real CLI against real links and are not counted as scenario bindings. The N1 mode rule is
absent from the tests (said in the hand-over).

## Other checks

- Owner's choices: none were added in the fix round.
- Brief and ruled rows: the fix brings the code to D1740's words for the shapes found. D1741 is untouched.
- Private content: none. release-scan is clean, and no home path appears in the hand-over.
- Outside the brief: none in the fix round.
