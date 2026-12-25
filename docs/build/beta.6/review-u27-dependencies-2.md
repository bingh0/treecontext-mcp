# Review of u27-dependencies, round 2

Branch `b6/u27-dependencies` at 46656fb. By a fresh reader. Everything was run in scratch clones with a throw-away home;
the unit's worktree was only read.

VERDICT: MERGEABLE WITH NOTES

F1 is fixed, and the `typescript` step is sound. The three notes below are small. The owner's choice on the MCP SDK
(keep, drop or pin) is still open; the branch as it stands is choice A.

## Round 1, finding by finding

| finding | state | checked by |
| --- | --- | --- |
| F1, dropping the commit does not hold users at 2.4.0 | fixed in the hand-over, the changelog and D1841 | `0.1.0-beta.5` from the registry into an empty folder: SDK server 2.6.0, `@opentelemetry/api` 1.9.1. The sizes given are right too: 17148 kB with the SDK at 2.4.0 and 21912 kB with 2.6.0, treecontext itself left out |
| N1, `-32603` to `-32602` does show | fixed | read |
| N2, two release notes that touch Windows | fixed | every `StdioClientTransport` in `tests/` starts `process.execPath`; `bench/` and `scripts/` have none. Not run on Windows |
| N3, ages | fixed | registry: `vite` 8.4.6 2026-12-24, `rolldown` 1.6.0 2026-12-23, `typescript` 7.1.2 and SDK 2.6.0 2026-12-17, SDK 2.5.0 2026-12-08 |
| N4, dropping a step | fixed | I reverted each of the nine steps from 541aef5: the clean ones and the conflicts are those the hand-over lists. From HEAD, 541aef5 reverts cleanly; 796508a then 6c3e474 conflicts in `features/DOCKET.md` only, as said |
| N5, merging needs a hand | left to the coordinator, rightly | see note 1 |

## The `typescript` commit (541aef5)

- **Lock file:** against 6c3e474, only the declared range, `typescript` and its 20 per-system packages moved, all to
  7.1.2, and one is new, `@typescript/typescript-android-arm64`, which 7.1.2 lists as optional. All come from
  `registry.npmjs.org`; no install script is new.
- **Registry:** 7.1.2 is `latest`, published 2026-12-17, eight days old. `npm audit signatures` verifies all 85
  installed packages, `npm audit` finds nothing, and `npm outdated` lists nothing.
- **Clean `npm ci`** in a scratch clone passes, with `legacy-peer-deps` off as well.
- **Built output, compared by me:** the parent commit built with 7.0.2 against HEAD built with 7.1.2 (no source
  differs). All 212 `.js` and 212 `.d.ts` files are byte for byte the same. The 424 source maps differ: the empty
  `sourceRoot` is gone from all, 55 differ in their mappings, and nothing else in them differs. `npm pack` ships no map.
- **There, with 7.1.2:** build, typecheck and lint green; the ratchet holds at 0 errors; docket lint with the corpus 146.
- **Release notes** (the 7.1 announcement): one breaking change, the stricter check of distributive type parameters, and
  the DOM types. No change of emitted code is named beyond a new option that is not set here. The hand-over says the same.

## Tests run

`feature-guards` 20 of 20, `mutation-table-guard` 1 of 1, `tsc-ratchet` 11 of 11, `release-notes-words` 15 of 15,
`as-is-capture-drain` 3 of 3. No failure. `npm run release-scan` is clean.

## Does a text claim more than was run?

I found none. The hand-over says that the 114 files of `tests/server/` and `tests/hooks/` were not run on step 9, and why
(the same built bytes). That reason covers the built code only: those tests run the source through `tsx` and `vitest`,
which do not use `typescript` to compile, so the conclusion holds for them as well.

## Notes

1. **Merge conflicts** with today's `beta.6/scoping`, in `CHANGELOG.md` and `features/DOCKET.md`; `package.json` and the
   lock file merge cleanly.
2. **`features/DESIGN.md:698`** still says "the MCP SDK the package ships, at `2.6.0`". After F1 it is the lowest version
   accepted; D1841 says so and this line does not. One phrase, at the merge.
3. **The hand-over's section "What a reviewer is likely to question"** predates step 9: "Seven commits" and "No changelog
   line for steps 1 to 7" leave `typescript` out. Nothing rests on it.

## By rung

- **Far-side census:** the lock file against the registry, real installs from the registry.
- **Execution:** two builds compared, five test files.
- **Mutation:** not run; no source or binding changed.
- **Not run:** the full suite, `npm run install-smoke`, the 114 files, macOS, Windows. The two tests that failed once under
  load in round 1 (`install-state`, `sandboxed-workers`) were not run again: look at them in the full suite.
- hollow / half-lit / vacuous / narrowed / unlit / absent / mirror: 0 / 0 / 0 / 0 / 0 / 0 / 0 (no new binding).
