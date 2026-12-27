# Gate: the release of 0.1.0-beta.6

Read on 2026-12-27 by the main session on the strongest model. The owner's word for this release: it goes out as
merged, without the ranking re-balance (S5 leads beta.7), with what is known listed, and no review round cut.

## What was run on the way to this head

| Step | Result |
|---|---|
| The whole mutation table (`mutation-table-release.md`) | 1898 rows, all RED, on d535db4e |
| The version, the changelog's heading and "Known in this build" | 0.1.0-beta.6; the release gate, the release scan, typecheck and lint clean |
| The whole suite at the version's bump | 4 failed, one cause: a rule of two steps files refused a scenario that names `0.1.0-beta.5` once the package read beta.6. The rule now accepts an earlier beta of the line; the feature files were not touched |
| Mutants of the files changed since the table | one SURVIVOR: the bump had switched off the check that the upgrade notes name every migration. Repaired; then 177 of 177 RED |
| "Going back" in the README | rewritten to the owner's model (D1931 `[V]`, amends D575), after an attack that ran the published beta.5 against a store this build had opened |
| The outside review (another vendor's model, read-only) | eight claims; each reproduced from source by a second agent before anything was fixed |

## Unit r1-outside-review-fixes

Branch `b6/r1-outside-review-fixes`, built on Opus, reviewed on Opus FIX FIRST (one finding, four notes), fixed by a
third agent. Brief: `release/r1-outside-review-fixes.md`; hand-over and review beside this file.

| Item | Verdict | In one line |
|---|---|---|
| A, a refused rename on Windows | MERGE | No file of the developer's is removed before its replacement is in place, on any system; on Windows a refused rename is tried again for about 0.6 s, then thrown with the old file as it was (`src/server/rename-over.ts`, D1932 `[I]`, amends D1858) |
| B, a worker's lane searched as the reply says | MERGE | A `session_id` filter that names a registered worker's lane is read by the lane's column (D1933 `[I]`, amends D1928); every other filter as before |
| C, a call stopped with Esc | MERGE | The line that says so ends the preview, so a hit shows it and its words find the entry, whatever the input's length |
| D, a worktree's name where it is printed | MERGE | Cleaned as a branch's is |
| E, a session marker's temporary file | MERGE | Removed where its rename is refused |

- **Read:** the three results, the hand-over's "For the owner" and "After the review", and the source of A, B and C
  whole (`rename-over.ts`, `FlatStore.workerLaneNamed` and its use, `withResultLine`). **Not read:** `ccr-pane.ts`,
  the tests.
- **The review's finding:** on one path of `ccr wire --force` the new claim "never neither file" was untrue (run
  through the real CLI: the operator's text was in no file). Fixed: the unreadable configuration is copied aside
  before anything is written.
- **What the review ran:** A with the rename refused once, always and on the second try, for a settings file, an
  instruction file and Codex's hooks file; B through the real ticket door (4 of 4 and 3 of 3 entries found, 1 of 5 and
  0 of 4 before), the recorded pages passing with the fixture untouched; C for inputs of 499 to 9000 characters; D
  with real worktrees; E.
- **Merged** in the trial worktree with no conflict (head a31b5f42). Typecheck, lint, release scan and release gate
  clean. **The whole suite: 357 files passed and 1 skipped (it runs only when asked), 6261 tests passed and 6 skipped,
  0 failed**, in 761 s. **Mutants of the unit's files and of every file a target depends on: 683 of 683 RED.**
- **History.** The brief's first commit held a home path (the coordinator's mistake: that one commit was not
  scanned). It was on no remote. The commit was rewritten and the unit's branch replayed onto it; the unpushed history
  holds no such path. Hashes named in the hand-over and the review from before the replay are therefore gone.
- **Not run by anyone:** Windows and macOS. Every Windows statement of item A rests on a forced platform; the Windows
  lane of the matrix is its first real run. What only that lane can show: whether a file a client or a scanner holds
  is released within the wait, and how a copy of a held file behaves.

## Left as it is, and where it is written

| What | Where |
|---|---|
| A `worker-...` session is not found by its id | "Known in this build" in the changelog; row 19c of the beta.7 list |
| The interrupted turn's reader on a transcript shape never recorded; a rewrite a locked store refuses | beta.7 list, section 2 |
| A link whose target stays held is replaced by a plain file, with a warning (D1440) | D1932's note; row 19d |
| A worker brought by a merge with no registration is still searched by metadata alone | row 19e; a sentence of the changelog |
| A developer's redirection or variable on treecontext's own hook line is dropped at a reinstall (D1854) | for the owner, below |

## For the owner

1. **Should install say so when it replaces a line of its own that the developer edited** (a log redirection, a
   variable)? Today it says `[updated]`. D1854 calls the line treecontext's. *The builder recommends* saying it, as
   install does for an edited script, in beta.7. Not attacked.
2. **D1932 and D1933** are `[I]`: the builder's, his to ratify. D1931 is his own.
3. **The eleven items of "Known in this build"** and the rest of `docs/beta7-list-2026-12-27.md` ship as they are.

**The docket.** `[V]`: D1930 (what `0.1` promises), D1931 (going back). `[I]`: D1932, D1933.
