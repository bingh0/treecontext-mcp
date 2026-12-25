# Review of u28-macos-probe, round 1

Branch `b6/u28-macos-probe` at 24c165f, against `beta.6/scoping` (merge base 68830e2; the base has since moved by
one commit of build papers). My probes were one untracked copy of the test file, deleted, and two preload scripts and
a private mount, both outside the worktree. `git status` is clean and HEAD has not moved.

VERDICT: MERGEABLE WITH NOTES

The unit is what the brief asks: a probe and nothing else. Nothing under `src/` changed. The test asserts nothing of
the outcome on macOS, prints its marker, and I ran it as macOS for all three outcomes it can report: green each time,
the line as the hand-over predicts. Four notes, none blocking. N1 is cheap and worth a fix before the matrix spends a
macOS job on the probe.

## What was checked against the brief

| the brief asks | found |
|---|---|
| no change under `src/` | `git diff beta.6/scoping...HEAD --stat -- src package.json package-lock.json .github` is empty. Six files: the test, its helper, the mutant rows, two docket rows, one design amendment, the hand-over |
| `plan.json` imported as `Plan.json` through the real tools door, u2's door | `tests/server/import-letter-case-probe.test.ts:100-126`: `createServer` over `InMemoryTransport`, as `tests/server/handoff-path.test.ts:35-43` |
| Linux: the import finds no file, asserted | `tests/helpers/import-case-probe.ts:111-118`; the run here is green and says `import=not-found why=does-not-exist` |
| Windows: D1725's fold, asserted | `import-case-probe.ts:119-124`. Run here only against a hand-written observation (said by the builder) |
| macOS: nothing asserted of the outcome | `importCaseBreaches` returns `[]` for `darwin` (and any system it does not name). See "macOS" below for the one assertion that does run there |
| one line with a fixed marker: found or not, `from_file` given or held, whether the temp folder folds case (tested by making a file and opening it under another case), `realpathSync.native` of the other spelling | `import-case-probe.ts:70-87`, `import-letter-case-probe.test.ts:53-68`. All four are in the line |
| the hand-over says the marker and where to look | yes: `tc-probe u28-import-letter-case:`, the step `Run npm test` of `test (macos-latest, node lts/*)` |
| a docket row, `[I]`, for the probe and what is decided from it | D1843 `[I]`; D1842 `[V]` holds the ruled words |
| proof: green on Linux; the platform forced in the pure parts; said where it cannot be | done, and said |

D1842 against the ruled words (recs-smalls Part 1 item 5, Part 2 C9): the probe first, on the macOS lane; only if it
shows the problem does letter case alone count as the same name, as on Windows; never through a linked folder;
nothing until the probe runs. The row says that and no more. The third outcome ("not found": the lane's volume keeps
letter case apart, nothing built) is the builder's reading and sits in the `[I]` row, as the batch rule asks. The
builder decided nothing that was the owner's.

## Boundary inventory

- **The tools door** (`treecontext_import` of the real server, in process). Real, not a stand-in.
- **The file system of the temp folder.** Real. It decides "found" before the server's comparison is reached, and no
  platform argument reaches it. On this machine it keeps letter case apart.
- **`realpathSync.native`.** The system's own. On Linux, on a case-folding folder, it keeps the caller's spelling. What
  macOS returns is the thing the probe exists to read; nothing in the test assumes it.
- **The echo.** Composed in process with `composeToolEntry` and judged with `importEchoHolds`. No hook process, no
  drain, no row in SQLite. The builder counts it as narrowed. Rows 7 and 8 show the judgement is the store's own.
- **GitHub's runner** (the notice form). Not exercised by anyone. The marker is in the line either way.
- **The observations of Windows and macOS in the six unit tests.** Hand-written, said so in the file (`:142-144`).
- **"Any other system is held to nothing".** The domain is two names in a loop (`darwin`, `freebsd`); the code is an
  `if / else if` with no third branch, so the claim holds by construction.

## What ran, by rung

- **Far-side census:** not run. There is no macOS or Windows record to count against; the matrix run is that record.
- **Executing the built thing, on Linux:** `npx vitest run tests/server/import-letter-case-probe.test.ts`, 7 of 7. The
  line: `tc-probe u28-import-letter-case: platform=linux node=v26.15.1 fs_folds_case=no import=not-found
  why=does-not-exist from_file=not-given echo=held realpath_native=ENOENT realpath_js=ENOENT control_from_file=given
  answer=not-answered` (one line in the output; wrapped here).
- **The found branch, on a case-folding folder** (the builder's command, tmpfs with `casefold` in a private mount
  namespace): reproduced. The Linux assertion goes red with its three sentences, the first naming the fold.
- **The run judged as macOS, three outcomes, with `CI=true GITHUB_ACTIONS=true`.** Not by a copy of the test: a preload
  (`NODE_OPTIONS=--import`) that makes `process.platform` read `darwin` only for the probe's test file and the server's
  handoff code, every other reader seeing the real value (a plain override breaks vitest's own native binding).
  1. plain folder: 7 of 7, `import=not-found ... answer=not-answered`.
  2. case-folding folder: 7 of 7, `import=found landed=1 from_file=given echo=shown label=Plan.json
     realpath_native=Plan.json realpath_js=Plan.json control_from_file=given answer=no-problem`.
  3. case-folding folder, and `realpathSync.native` wrapped to give the last segment as the folder lists it (what
     macOS is said to do): 7 of 7, `import=found landed=1 from_file=not-given echo=held label=plan.json
     realpath_native=plan.json realpath_js=Plan.json control_from_file=given answer=problem-shown`. This is, field for
     field, the line the hand-over wrote by hand. The builder had not run this outcome.
  In all three the line came out as `::notice title=treecontext probe u28 (letter case in an import's path)::tc-probe
  ...` at the start of its own line. This is composed evidence, not macOS.
- **Mutation:** `node scripts/mutation-check.mjs --all --changed beta.6/scoping`: 9 selected, 9 RED, 0 survivor (the
  eight rows of the unit and one row of `fx19-words` that reads the design file). Without `--all` the run selects none
  (all cached RED), so the builder's count is from the first run. One hand mutation of mine survives: N1.
- **Guards and the rest, one at a time:** `tests/mutation-table-guard.test.ts` 1 of 1, `tests/feature-guards.test.ts`
  20 of 20, `tests/release-notes-words.test.ts` 15 of 15, `tests/mutation-check-selection.test.ts` 5 of 5,
  `tests/server/handoff-path.test.ts` 19 of 19, `npm run typecheck` clean (ratchet held at 0), `npm run lint` exit 0,
  `npm run release-scan` clean. Docket lint with the corpus: 145 findings, the one that names a new row is D1843's
  `[I]` mark. No private identifier in the diff.
- **Not run:** the full suite, the full mutation table, the matrix, anything on macOS or Windows, the base's lint
  count (144 is taken from the batch's common file).

## macOS: what can still fail the lane

Three things, none of them the outcome:

1. The control, `import-letter-case-probe.test.ts:135`: the import by the file's own name is given the word and its
   echo is shown. It is D1629's own-name word, which `tests/server/handoff-path.test.ts:245` already asserts on every
   system, so it adds no new way to fail. It runs after the `Plan.json` import; in my runs 2 and 3 the first import had
   landed the entry and the control still passed. I would keep it: without it `from_file=not-given` could be a broken
   instrument.
2. An error in setting the run up (the store, the server, the temp folder). The builder left that loud on purpose.
3. The six unit tests, which take the platform as an argument and read nothing of macOS but the name `plan.json` as
   it was written.

## Notes

**N1. No test holds the print.** The marker in the log is the unit's whole product, and the run's print
(`tests/server/import-letter-case-probe.test.ts:132`) is bound by nothing.

- Reproduction: a copy of the test file without line 132 runs 7 of 7, and no row of
  `tests/mutants/u28-macos-probe.json` touches the line. The unit tests bind the line's text and the notice form, never
  that the run says it.
- Why it matters: if the print is lost, the macOS job stays green and says nothing, and that is found only after a
  matrix run was spent.
- Fix: in the run's test, `const said = vi.spyOn(console, 'log')` before the print (the spy passes the call on, so the
  line is still printed), then expect exactly one call whose text holds `IMPORT_CASE_PROBE_MARKER`; restore the spy.
  Add a ninth row that takes the print out. If the table should not mutate a test file, move the print into the helper
  (a function given the observation, the platform, the environment and the writer) and aim the row there.
- The hand-over's binding counts should then list this one as absent before the fix.

**N2. D1843 says "so the probe cannot fail the macOS lane", and the test can** (`features/DOCKET.md`, the row's
`resp`). The control is asserted on macOS and a set-up error fails there; the row's own comment names the control.
The design amendment's "macOS to nothing" has the same shortcut.

- Fix, either: reword to "macOS to nothing about the outcome, so no outcome of the import can fail the macOS lane";
  or leave it and reword when the owner ratifies the row. It is an `[I]` row; the hand-over says the truth plainly.

**N3. The notice form is unverified on a runner**, as the builder says. Two things I could check from here and did:
the command starts its own line under vitest's default reporter with output piped and `GITHUB_ACTIONS=true`, and its
title holds no comma, colon or `::`, which would end a property early. If the runner does not take it, the marker
is still in the log. Where the hand-over says to search: with `gh run view <run> --log`, the notice line shows as
`##[notice]tc-probe u28-import-letter-case: ...`, so `grep -F` on the marker finds it either way.

**N4. For the merge gate.** The branch appends to the end of `features/DOCKET.md` and adds an amendment in
`features/DESIGN.md` right after the D1629 sentence, before the D1793 amendment. Other units of this batch append to
the same places; the conflicts are textual and both sides are kept. After the merge run
`tests/mutation-table-guard.test.ts`: rows 6 to 8 quote one line of `src/handoff.ts` and one of
`src/persistence/echo-index.ts`.

## The hand-over

Accurate where I checked it: the line printed here is the one it quotes, the case-folding run reproduces, the mutant
count holds on a fresh run, the lint count holds, the stale claim of the notes is stale
(`features/journal-orchestration.feature` names `from_file`), and what `handoff-path.test.ts:252-254` asserts off
Windows is as it says. Its four items for the owner are the right ones. On item 1 I agree with the recommendation,
and add what run 3 shows: if macOS gives the name on disk as the real path, the line will read `problem-shown` with
`label=plan.json realpath_native=plan.json realpath_js=Plan.json`.

## Binding counts

As the builder's, with one more: hollow 0 / half-lit 1 (Windows) / vacuous 1 (macOS, by the ruling) / narrowed 1 (the
echo from the composition, not a drained row) / unlit 2 (the real macOS and Windows runs) / absent 1 (the print, N1) /
mirror 1 (the hand-written observations).

## The review's preloads

Kept here because the scratch folder is not. The first is run 1 and 2; the second adds the wrap of run 3.

```js
const real = process.platform
Object.defineProperty(process, 'platform', { configurable: true, get() {
  const top = (new Error().stack ?? '').split('\n').slice(2, 4).join('\n')
  return /import-letter-case-probe\.test|src\/handoff\.ts|src\/server\/server\.ts/.test(top) ? 'darwin' : real
} })
```

```js
import fs from 'node:fs'
import path from 'node:path'
const native = fs.realpathSync.native
fs.realpathSync.native = (p, o) => {
  const out = native(p, o)
  try {
    const base = path.basename(out)
    const hit = fs.readdirSync(path.dirname(out)).find((e) => e.toLowerCase() === base.toLowerCase())
    return hit ? path.join(path.dirname(out), hit) : out
  } catch { return out }
}
```

Used as `CI=true GITHUB_ACTIONS=true NODE_OPTIONS="--import <file>" TMPDIR=<folder> npx vitest run
tests/server/import-letter-case-probe.test.ts`, the case-folding folder made as the hand-over's command makes it.
