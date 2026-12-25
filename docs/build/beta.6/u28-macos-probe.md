# u28-macos-probe: hand-over

Branch `b6/u28-macos-probe`, from `beta.6/scoping`. Brief: `docs/build/beta.6/batch8/u28-macos-probe.md`.
Docket rows D1842 (`[V]`, the ruling) and D1843 (`[I]`, the probe). Nothing under `src/` changed.

## The marker, and where to look

The probe prints one line that starts with this exact text:

```
tc-probe u28-import-letter-case:
```

It is printed by the test `tests/server/import-letter-case-probe.test.ts`, in the step `Run npm test` of every
`test (...)` job of the CI workflow. The job to read is `test (macos-latest, node lts/*)`, which runs only on a
manual dispatch or a tag (the three-system matrix).

- From the job's log: `gh run view <run> --log --job <the macOS test job's id> | grep -F 'tc-probe u28-import-letter-case:'`.
  Without `--job` the same search gives one line per test job; the one to read says `platform=darwin`.
- In the log the line stands alone, right after vitest's own line
  `stdout | tests/server/import-letter-case-probe.test.ts > a probe: ...`.
- On the macOS job of a GitHub Actions run the line is printed as a notice
  (`::notice title=treecontext probe u28 (letter case in an import's path)::tc-probe u28-import-letter-case: ...`), so
  the run's own page, and `gh run view <run>` under its annotations, should list it beside the job without opening
  the log. NOT verified: no Actions run was made. If the runner does not take the line as a notice, it is still in
  the log, with the marker (the log may show it as `##[notice]tc-probe u28-import-letter-case: ...`).

The line, as it will read on macOS if the problem is there (written by hand from the code, not seen on a Mac):

```
tc-probe u28-import-letter-case: platform=darwin node=v24.x fs_folds_case=yes import=found landed=1 from_file=not-given echo=held label=plan.json realpath_native=plan.json realpath_js=Plan.json control_from_file=given answer=problem-shown
```

Its fields:

| field | meaning |
|---|---|
| `fs_folds_case` | `yes` or `no`: a file made in the temp folder was opened by its name in capitals; an error's code otherwise |
| `import` | `found` or `not-found`: whether the import by `Plan.json` found the file `plan.json` |
| `why` | only when not found: the server's reason (`does-not-exist`) |
| `landed` | only when found: the reply's `landed` |
| `from_file` | `given` or `not-given`: whether the reply holds `"from_file": true` |
| `echo` | `held` or `shown`: the call's echo, composed as the PostToolUse hook composes it, judged by `importEchoHolds` |
| `label` | only when found: the name the server recorded for the file |
| `realpath_native` | `realpathSync.native` of the other spelling, relative to the project, or the error's code |
| `realpath_js` | the same of `realpathSync` (Node's own walk) |
| `control_from_file` | the import by the file's own name `plan.json`: `given` when its reply holds the word and its echo is shown |
| `answer` | `problem-shown` (found, word not given), `no-problem` (found, word given), `not-answered` (not found) |

What is decided from the macOS line (D1843): `problem-shown`, the fold of D1842 is built for macOS (letter case
alone, never through a linked folder); `no-problem`, nothing is built; `not-answered`, the lane's volume keeps
letter case apart, the probe says nothing of a volume that folds it, and nothing is built.

## What was built

- `tests/helpers/import-case-probe.ts`: the pure parts. `IMPORT_CASE_PROBE_MARKER` (:12), `ImportCaseSeen` (:16, what
  one run saw), `importCaseAnswer` (:63), `importCaseProbeLine` (:70, the one line), `importCaseProbeOutput` (:96, the
  line as printed: a notice only on the macOS job of a GitHub Actions run), `importCaseBreaches` (:109, what each
  system is held to, the platform an argument).
- `tests/server/import-letter-case-probe.test.ts`: the run. `probe()` (:100) makes a project holding `plan.json`,
  starts the real server over an in-memory transport (the door of `tests/server/handoff-path.test.ts`, unit u2,
  D1725), imports by `Plan.json`, then by `plan.json` as the control. `importBy` (:73) reads the reply and composes
  the echo with `composeToolEntry` (the hook's own composition) and judges it with `importEchoHolds` (the store's
  own rule). `foldsCase` (:53) and `realOf` (:66) are the two direct readings of the file system.
  - The run's test (:129) prints the line first, then asserts the control on every system, then
    `importCaseBreaches(process.platform, seen)` is empty: Linux is held to not found, the reason "does not exist", no
    word, echo held; Windows to found, one entry landed, the word given, echo shown; macOS and any other system to
    nothing.
  - Six tests of the pure parts (:141 to :229), the platform given: each system's rule against observations written
    by hand, the line's exact text for the three macOS outcomes, the notice form, and the server's own comparison
    (`pathNamesFile`) given `win32`, `darwin` and `linux` over the names this system resolved the real file to.
- `features/DOCKET.md`: D1842 (`[V]`, the owner's ruling of 2026-12-02, recs-smalls Part 1 item 5 with Part 2 C9) and
  D1843 (`[I]`, the probe's shape and the three outcomes it is read by). `features/DESIGN.md`: one amendment after
  the D1629 sentence, with `[ruled: D1842]` and `[ruled: D1843]`.
- `tests/mutants/u28-macos-probe.json`: eight rows.

## Proof

All on Linux, one command at a time, in the foreground. No run failed for timing or a locked store.

- `npx vitest run tests/server/import-letter-case-probe.test.ts`: 7 of 7. The line it printed:
  `tc-probe u28-import-letter-case: platform=linux node=v26.15.1 fs_folds_case=no import=not-found why=does-not-exist from_file=not-given echo=held realpath_native=ENOENT realpath_js=ENOENT control_from_file=given answer=not-answered`.
  The same with `CI=true GITHUB_ACTIONS=true`: 7 of 7, the same line, not a notice (Linux).
- The platform forced, in the pure parts: `importCaseBreaches` given `win32`, `darwin`, `freebsd` and `linux`, and
  `pathNamesFile` given `win32`, `darwin` and `linux` over the real resolved names. Under today's rule the two
  things macOS may do with a found file map to the two answers: its real path the name on disk, no word
  (`problem-shown`); its real path the caller's spelling, the word (`no-problem`).
- Where forcing the platform is not possible: the real run. The file system decides whether `Plan.json` is found
  before the server's comparison is reached, and `realpathSync.native` is the system's own, so no platform argument
  reaches either. On Linux the real run can only be refused.
- The found branch, run for real on Linux by hand (not a kept test): a tmpfs mounted with `casefold` in a private
  mount namespace, the temp folder a directory with the fold attribute:
  `unshare -Urm sh -c 'mount -t tmpfs -o casefold tmpfs "$M" && mkdir "$M/d" && chattr +F "$M/d" && TMPDIR="$M/d" npx vitest run tests/server/import-letter-case-probe.test.ts'`.
  The line: `... platform=linux fs_folds_case=yes import=found landed=1 from_file=given echo=shown label=Plan.json realpath_native=Plan.json realpath_js=Plan.json control_from_file=given answer=no-problem`,
  and the Linux assertion went red as it should, naming the fold. So the code a macOS run takes after "found"
  (the entry landed, the echo composed and judged, the two real paths) has run once before the matrix spends a
  macOS job on it.
- The run judged as macOS, by hand (a scratch copy of the test with `'darwin'` in place of `process.platform` in its
  two places, deleted after): green on the plain file system (`answer=not-answered`), green on the case-folding one
  (`answer=no-problem`), and with `GITHUB_ACTIONS=true` the line came out as the notice, at the start of its line.
- Mutants, `node scripts/mutation-check.mjs --changed beta.6/scoping`: 9 selected, 9 RED, 0 survivor (the eight
  rows of this unit and one row of `fx19-words` that reads `features/DESIGN.md`).
  1. macOS held to Linux's outcome: the "holds macOS ... to nothing" test goes red.
  2. Linux held to nothing. 3. Windows held to nothing. 4. the answer's two words swapped. 5. the notice on every
     system's job.
  6. `src/handoff.ts`: the server never gives the word; the real run's control goes red.
  7. `src/persistence/echo-index.ts`: every import echo held; the control goes red.
  8. the same line: no import echo held; the Linux run's refused import reads "shown" and goes red.
- `tests/mutation-table-guard.test.ts` 1 of 1 (after the last change), `tests/mutation-check-selection.test.ts` 5 of
  5, `tests/feature-guards.test.ts` 20 of 20, `tests/release-notes-words.test.ts` 15 of 15 (it reads the design
  file), `npm run typecheck` clean (the ratchet held at 0), `npm run lint` clean, `npm run release-scan` clean.
- Docket lint with the corpus, `npx docketry lint features/DOCKET.md --corpus features`: 144 findings before, 145
  after. The one added is D1843's `[I]` mark (`inferred, unratified`).
- Revert check: there is no behaviour fix to revert. Rows 6 to 8 are the check that the run reads the real door.
- Not run: the full suite, the full mutation table, the matrix, anything on macOS or Windows.

## Tried and rejected

- A marker in square brackets (`[tc-probe ...]`): the docket lint reads square brackets in a row as a provenance tag
  and refuses the file. The marker has none, so every paper can quote it exactly.
- A catch around the whole run on macOS, so that an error there would be printed and the test stay green: rejected.
  A probe that cannot fail hides a broken instrument. Instead the two file-system readings catch their own errors
  and print the code, and a reply that is not JSON is reported in `why`; an error in setting the run up still fails.
- A second place for the line (the job summary file of GitHub Actions): not built. One line in the log was asked
  for; the notice form is the same line.
- An environment variable that forces the platform the run is judged by: rejected. It would be a switch that makes
  the Linux assertion assert nothing. The judged-as-macOS run was done once by hand instead.
- The absolute path in the other spelling, and a path through a linked folder in the other spelling: not probed.
  The decision is taken from the relative spelling; the linked folder matters only if the fold is built, and belongs
  to that unit with its refusal.

## What surprised me

- A case-folding file system can be had on Linux without root (tmpfs with `casefold`, kernel 6.13 or newer, in a
  user namespace). On it the import by `Plan.json` is given the word TODAY, with no fold in the server: Linux's
  real path keeps the caller's spelling, so the name the server resolves equals the path that was sent, and the
  file is recorded under the caller's spelling (`label=Plan.json`), not the name on disk. Whether macOS does the
  same or returns the name on disk is exactly what the probe reads (`realpath_native`, `label`).
- `tests/server/handoff-path.test.ts` already imports by a lower-case absolute path on every system and asserts off
  Windows only that the word is "not true". It passed on the macOS lane before, which fits both a refusal and a
  held echo, and so says nothing here.

## What a reviewer is likely to question

- **The control is asserted on macOS too.** The brief says to assert nothing about the outcome there. The control is
  not the outcome: it is D1629's own-name word, which `handoff-path.test.ts` already asserts on macOS. Without it,
  `from_file=not-given` on macOS could be a broken instrument. If it is unwanted, drop the one `expect` at
  `tests/server/import-letter-case-probe.test.ts:135`; the line still prints `control_from_file`.
- **The notice.** Beyond "one line in the log": the line is written as a GitHub notice on the macOS job only. It is
  still one line, with the marker. Not verified on a runner.
- **"Held" is read from the composition, not from a drained row.** The echo is composed by the hook's own function
  and judged by the store's own rule, in process; no hook process and no drain run. This is narrower than a row in
  SQLite. The word `from_file` in the reply is what the rule reads, and that is read from the real server.
- **The line is printed on every system**, not only on macOS: so the Linux run here proves the print reaches the
  log, and the Windows line is free evidence of D1725 on its lane.
- **Any system the rule does not name is held to nothing**, as macOS is (`freebsd` in the unit test).
- **A third outcome in D1843** (`not-answered`): the ruling names "shows the problem" and not; a lane whose volume
  keeps letter case apart is my reading, in the `[I]` row.
- **Observations of Windows and macOS in the unit tests are written by hand**, said so in the file. They test the
  rule's own logic, not those systems.

## Wrong or stale claims of the notes

- recs-smalls, Part 2 section D: "no `.feature` names `from_file`". Stale: the D1725 scenario of
  `features/journal-orchestration.feature` names it (unit u2 added it after the note).
- recs-smalls, section F row S9, names `tests/read-echo-view.test.ts` and `tests/server/handoff-path.test.ts` as the
  probe's place. The probe is a file of its own, as batch 5's rule for parallel units asks.
- Nothing else of the notes was built on. The claim the probe exists to settle ("`realpathSync.native` returning the
  case on disk" on macOS) is not verified here and is not assumed by the test.

## Binding counts

One run binding and six unit bindings. hollow 0 / half-lit 1 (Windows: its rule runs here only against a
hand-written observation; the real door runs on the Windows lane) / vacuous 1 (macOS, by the ruling: the run
asserts nothing of the outcome there) / narrowed 1 ("held" from the composition and the rule, not a drained row) /
unlit 2 (the macOS and Windows real runs, never executed here) / absent 0 / mirror 1 (the unit tests read
observations written by hand).

## Not done, and why

- No fold for macOS, no change under `src/`: ruled out until the probe has run (D1842).
- No changelog line, no change to `AGENTS.md` or `README.md`: no behaviour a developer or an agent sees changed.
- No scenario in `features/`: the probe is a test that reports, not a behaviour.
- Unicode normalisation of a file's name on macOS (the notes name it as a second difference a fold would not
  cover): not probed.

## For the owner

1. **Read the macOS line at the next matrix run** and decide by its `answer` as D1843 says. Recommendation: if it
   says `problem-shown`, build the fold as ruled (letter case alone, the linked-folder refusal of the notes' W14);
   if it says `not-answered`, check `fs_folds_case` before closing the question, since a hosted runner's volume is
   then not what a developer's Mac is.
2. **D1843 is `[I]`**: the probe's shape, the three outcomes and the control. Recommendation: ratify it with the
   decision, or let it stand as the record of a probe once the decision is made.
3. **On a case-folding folder on Linux the word is given today and the file is recorded under the caller's
   spelling.** Nobody ruled on it and nothing was built. Recommendation: leave it; decide it together with macOS if
   the fold is built, since the same question (which spelling is recorded as the file) arises there.
4. **The Linux assertion fails on a developer's machine whose temp folder folds letter case.** The message names
   the cause. Recommendation: leave it as it is; such a folder is rare and the failure is honest.

## Fix round

After `docs/build/beta.6/review-u28-macos-probe.md` (MERGEABLE WITH NOTES). Where this section and an earlier one
differ, this one holds; line numbers of the test and its helper given above are of the first round.

- **N1, fixed.** The print is now `sayImportCase` in `tests/helpers/import-case-probe.ts`. The run's own test spies on
  `console.log`, passing the call on so that the line still reaches the log, and expects exactly one line, holding
  the marker and this system's name. A ninth mutant row takes the print out: RED. Before this round that binding was
  absent, though the counts above said "absent 0"; they are now absent 0 with the print bound.
- **N2, fixed.** D1843 (still `[I]`) and the design amendment now say that macOS is held to nothing about the outcome
  of the import, and name what can fail there: the probe's setup, its line not printed, its control. The
  test's title and the two files' comments say the same.
- **N3, no change.** The notice form stays unverified until a runner prints it. The log search given above, `grep -F`
  on the marker, finds the line in either form.
- **N4, for the merge.** Keep both sides at the end of `features/DOCKET.md` and after the D1629 sentence of
  `features/DESIGN.md`, then run `tests/mutation-table-guard.test.ts`.

Proof, on Linux, one command at a time: the probe's test file 7 of 7, its line printed once and unchanged;
`node scripts/mutation-check.mjs --all --changed 68830e2` (the branch's base commit, since `beta.6/scoping` has moved)
10 selected, 10 RED, 0 survivor;
mutation-table guard 1 of 1, feature guards 20 of 20, release-notes words 15 of 15; typecheck, lint and
release-scan clean; docket lint with the corpus 145 findings, as before, D1843's `[I]` mark the only one that names
a row of this unit. Not run: the full suite, the full mutation table, anything on macOS or Windows. The new
assertion runs on every system, so on macOS a line that is not printed now fails the job, as intended.
